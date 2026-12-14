import { normalizeProjectSlug, type TurnEndEvent } from '@kioku/contracts'
import { and, count, eq, sql } from 'drizzle-orm'

import { scrubAutoCaptureText } from '../credential/secretScrubber'
import type { Db, Tx } from '../db/client'
import { turnBuffer } from '../db/schema'
import type { Deps, KeyPrincipal } from '../http/env'
import { isModelSlotEnabled } from '../models/store'
import { clearPendingRecalledShortIds, peekPendingRecalledShortIds } from './recallAttribution'
import {
  computeTurnHash,
  extractionSingletonKey,
  hasConsumedSessionTurnHash,
  hasRecentTurnHash,
  lockEpisodeSession,
  normalizeSessionId,
} from './rollingEpisode'

export { extractionSingletonKey }

export const BATCH_TURNS = 10
export const IDLE_SECONDS = 10 * 60
export const MAX_BUFFERED_TURNS = 100
export const MAX_SCOPE_BUFFERED_TURNS = 500
export const BUFFER_IDLE_HOURS = 24

export interface BufferedBucket {
  deviceKey: string
  projectSlug: string
  sessionId?: string | undefined
}

async function trimBucket(
  tx: Tx,
  deviceKey: string,
  projectSlug: string,
  sessionId: string,
): Promise<number> {
  const inSessionBucket = and(
    eq(turnBuffer.deviceKey, deviceKey),
    eq(turnBuffer.projectSlug, projectSlug),
    eq(turnBuffer.sessionId, sessionId),
  )
  await tx.execute(sql`
    delete from ${turnBuffer}
    where ${inSessionBucket} and ${turnBuffer.id} <= (
      select ${turnBuffer.id} from ${turnBuffer}
      where ${inSessionBucket}
      order by ${turnBuffer.id} desc
      offset ${MAX_BUFFERED_TURNS}
      limit 1
    )`)

  // 单 (deviceKey, projectSlug) 总量保护帽，防止异常随机 sessionId 刷爆缓冲表
  const inScope = and(eq(turnBuffer.deviceKey, deviceKey), eq(turnBuffer.projectSlug, projectSlug))
  await tx.execute(sql`
    delete from ${turnBuffer}
    where ${inScope} and ${turnBuffer.id} <= (
      select ${turnBuffer.id} from ${turnBuffer}
      where ${inScope}
      order by ${turnBuffer.id} desc
      offset ${MAX_SCOPE_BUFFERED_TURNS}
      limit 1
    )`)

  const [row] = await tx.select({ n: count() }).from(turnBuffer).where(inSessionBucket)
  return row?.n ?? 0
}

export function extractionDelaySeconds(bufferedCount: number): number {
  return bufferedCount >= BATCH_TURNS ? 0 : IDLE_SECONDS
}

// 缓冲对话轮次供后台摘要抽取；未启用快速任务模型、cron/subagent 或命中去重防线时直接跳过
export async function bufferTurn(
  deps: Deps,
  key: KeyPrincipal,
  input: TurnEndEvent,
): Promise<boolean> {
  const chatType = input.context?.chatType
  if (chatType === 'cron' || chatType === 'subagent') return false
  if (!key.canWrite) return false

  const fastEnabled = await isModelSlotEnabled(deps.db, 'fast')
  if (!fastEnabled) return false

  const deviceKey = (input.deviceKey ?? '').trim()
  const projectSlug = normalizeProjectSlug(input.project) ?? ''
  const sessionId = normalizeSessionId(input.sessionId)
  const turnHash = computeTurnHash(input.user, input.reply)
  const recallTarget = {
    keyId: key.keyId,
    deviceKey: input.deviceKey,
    project: input.project,
    sessionId: input.sessionId,
  }

  if (hasRecentTurnHash(deviceKey, projectSlug, sessionId, turnHash)) {
    return false
  }

  const buffered = await deps.db.transaction(async (tx) => {
    await lockEpisodeSession(tx, deviceKey, projectSlug, sessionId)

    if (hasRecentTurnHash(deviceKey, projectSlug, sessionId, turnHash)) {
      return null
    }

    const [dupInBuffer] = await tx
      .select({ id: turnBuffer.id })
      .from(turnBuffer)
      .where(
        and(
          eq(turnBuffer.deviceKey, deviceKey),
          eq(turnBuffer.projectSlug, projectSlug),
          eq(turnBuffer.sessionId, sessionId),
          eq(turnBuffer.turnHash, turnHash),
        ),
      )
      .limit(1)
    if (dupInBuffer) return null

    if (sessionId) {
      const alreadyConsumed = await hasConsumedSessionTurnHash(
        tx,
        deviceKey,
        projectSlug,
        sessionId,
        turnHash,
      )
      if (alreadyConsumed) return null
    }

    const recalledShortIds = peekPendingRecalledShortIds(recallTarget)
    // turnHash 按原文计算以保持重启去重一致；入库文本则并行回洗托管凭据明文与高置信密钥模式
    const scrubbedUser = scrubAutoCaptureText(input.user)
    const scrubbedReply = scrubAutoCaptureText(input.reply)
    await tx.insert(turnBuffer).values({
      keyId: key.keyId,
      deviceKey,
      projectSlug,
      sessionId,
      turnHash,
      userText: scrubbedUser,
      replyText: scrubbedReply,
      recalledShortIds,
    })
    const countInBucket = await trimBucket(tx, deviceKey, projectSlug, sessionId)
    return { countInBucket, hadRecalled: recalledShortIds.length > 0 }
  })

  if (buffered === null) return false

  if (buffered.hadRecalled) {
    clearPendingRecalledShortIds(recallTarget)
  }

  await deps.jobs?.enqueueExtraction(
    { deviceKey, projectSlug, sessionId },
    extractionDelaySeconds(buffered.countInBucket),
  )
  return true
}

export async function pruneIdleTurnBuffers(db: Db): Promise<number> {
  const [row] = await db.execute<{ removed: number }>(sql`
    with idle as (
      select ${turnBuffer.deviceKey} as device_key,
             ${turnBuffer.projectSlug} as project_slug,
             ${turnBuffer.sessionId} as session_id
      from ${turnBuffer}
      group by ${turnBuffer.deviceKey}, ${turnBuffer.projectSlug}, ${turnBuffer.sessionId}
      having max(${turnBuffer.createdAt}) < now() - make_interval(hours => ${BUFFER_IDLE_HOURS}::int)
    ),
    gone as (
      delete from ${turnBuffer} t using idle
      where t.device_key = idle.device_key
        and t.project_slug = idle.project_slug
        and t.session_id = idle.session_id
      returning 1
    )
    select count(*)::int as removed from gone`)
  return row?.removed ?? 0
}
