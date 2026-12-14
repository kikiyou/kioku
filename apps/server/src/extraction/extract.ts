import { normalizeSlugList, parseEpisodeSignals, type Locale } from '@kioku/contracts'
import { and, asc, eq, inArray } from 'drizzle-orm'

import { resolveAllowedRealmsWithFocus, type AccessScope } from '../access/scope'
import { scrubAutoCaptureText } from '../credential/secretScrubber'
import type { MasterKey } from '../crypto/keyring'
import type { Db } from '../db/client'
import { apiKeys, turnBuffer } from '../db/schema'
import { t } from '../i18n'
import type { EntryService } from '../memory/service'
import { chatComplete, type ChatMessage, type ModelConnection } from '../models/client'
import { loadResolvedModelForSlot } from '../models/store'
import type { BufferedBucket } from './buffer'
import { detectDirectiveConflicts, type DetectDirectiveConflictsParams } from './directiveConflict'
import { buildSemanticRepairMessages } from './dreamPrompt'
import {
  buildEpisodeMessages,
  buildRollingEpisodeMessages,
  evaluateEpisodeResponse,
  safeLoadInstanceLocale,
  scrubEpisodeSignalList,
  type EpisodeParseResult,
  type EpisodePromptContext,
} from './prompt'
import {
  EXTRACT_RECALLED_SHORT_IDS_MAX,
  loadReadableRecalledEntries,
  normalizeRecalledShortIds,
  recordRecallAttribution,
} from './recallAttribution'
import {
  commitRollingEpisodeUpdate,
  computeTurnHash,
  consumeSkippedTurnGroup,
  findActiveRollingAnchor,
  loadConsumedSessionTurnHashes,
  normalizeSessionId,
  rememberRecentTurnHashes,
  RollingEpisodeConflictError,
} from './rollingEpisode'

export interface ExtractionOutcome {
  turns: number
  createdShortId: string | null
  createdShortIds?: string[]
  skippedReason?: string
}

type TurnBufferRow = typeof turnBuffer.$inferSelect

const TRIVIAL_ACK_REPLY_MAX_NON_WS_CHARS = 24
const TRIVIAL_NON_MEANINGFUL_RE = /[\s\p{P}\p{S}]+/gu
const TRIVIAL_OUTER_PUNCT_RE = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu
const TRIVIAL_ACK_UNIT =
  '(?:thank\\s+you|got\\s+it|no\\s+problem|sounds\\s+good|all\\s+good|looks\\s+good|makes\\s+sense|好的|好呀|好吧|好嘞|好哒|行吧|嗯+|哦+|噢+|啊+|收到|明白了|明白|了解|瞭解|知道了|没问题|沒問題|谢谢你|谢谢|謝謝你|謝謝|多谢|多謝|感谢|感謝|辛苦了|辛苦|不客气|不客氣|拜拜|再见|再見|你好|您好|嗨|哈喽|哈囉|在吗|在嗎|okay|ok|sure|thanks|thx|ty|hi|hello|hey|lgtm|cool|nice|great)'
const TRIVIAL_ACK_SEP = '[\\s,.!?;:~\'"`()\\[\\]{}，。！？；：、～…·—\\-_/\\\\]+'
const TRIVIAL_ACK_TEXT_RE = new RegExp(
  `^${TRIVIAL_ACK_UNIT}(?:${TRIVIAL_ACK_SEP}${TRIVIAL_ACK_UNIT}){0,3}$`,
  'i',
)
const SUBSTANTIVE_REPLY_HINT_RE = /```|:\/\/|\[\[m-[2-9a-hjkmnp-tv-z]{6,8}|\{\{cred:/i

const REDACTED_TOKEN_RE = /\[REDACTED_(?:CREDENTIAL|SECRET)\]/g

function countEffectiveChars(text: string): number {
  return text.replace(REDACTED_TOKEN_RE, '').replace(TRIVIAL_NON_MEANINGFUL_RE, '').length
}

function isPureAckOrGreetingText(text: string): boolean {
  const cleaned = text.trim().replace(TRIVIAL_OUTER_PUNCT_RE, '').replace(/\s+/g, ' ')
  if (!cleaned) return true
  return TRIVIAL_ACK_TEXT_RE.test(cleaned)
}

// 聚批结算时若全组仅含 1 轮且属近空输入或纯礼貌寒暄短回复，则跳过以节省模型调用，避免误删简短中文偏好与指令
export function isTrivialSingleTurnBucket(
  rows: readonly { userText: string; replyText: string }[],
): boolean {
  if (rows.length !== 1) return false
  const turn = rows[0]!
  const userEffective = countEffectiveChars(turn.userText)
  const replyEffective = countEffectiveChars(turn.replyText)
  if (userEffective === 0 || (userEffective <= 2 && replyEffective <= 4)) {
    return true
  }
  if (isPureAckOrGreetingText(turn.userText)) {
    const replyNonWs = turn.replyText.replace(/\s+/g, '').length
    if (
      replyNonWs <= TRIVIAL_ACK_REPLY_MAX_NON_WS_CHARS &&
      !SUBSTANTIVE_REPLY_HINT_RE.test(turn.replyText)
    ) {
      return true
    }
  }
  return false
}

interface TurnGroup {
  sessionId: string
  realms: string[]
  rows: TurnBufferRow[]
  envs: string[]
  deviceName: string
  apiKeyId: string
}

const EXTRACT_CHAT_TIMEOUT_MS = 90_000
const EXTRACT_HTTP_MAX_RETRIES = 1
const EXTRACT_HTTP_RETRY_BASE_MS = 2_000

async function recordAttributionFailOpen(
  db: Db,
  injectedShortIds: readonly string[],
  usedShortIds: readonly string[] | undefined,
): Promise<void> {
  if (!injectedShortIds.length) return
  try {
    await recordRecallAttribution(db, injectedShortIds, usedShortIds ?? [])
  } catch (err) {
    console.warn(
      '记录召回使用归因失败，已忽略以保障会话摘要落盘',
      err instanceof Error ? err.message : err,
    )
  }
}

async function detectDirectiveConflictsFailOpen(
  db: Db,
  masterKey: MasterKey | null,
  fastConn: ModelConnection,
  params: DetectDirectiveConflictsParams,
  signal?: AbortSignal,
): Promise<void> {
  if (!params.directives.length || !params.scopes.length || signal?.aborted) return
  try {
    await detectDirectiveConflicts(db, masterKey, fastConn, params, signal)
  } catch (err) {
    console.warn(
      '写入时指令冲突检测失败，已忽略以保障会话摘要落盘',
      err instanceof Error ? err.message : err,
    )
  }
}

async function callFastEpisodeModel(
  conn: ModelConnection,
  messages: ChatMessage[],
  locale: Locale,
  baseCallContext: {
    purpose: 'extract_episode'
    triggerSource: 'agent_lifecycle'
    apiKeyId: string
    jobId?: string
  },
  signal?: AbortSignal,
): Promise<EpisodeParseResult> {
  const result = await chatComplete(conn, messages, {
    temperature: 0.2,
    jsonMode: true,
    stream: true,
    timeoutMs: EXTRACT_CHAT_TIMEOUT_MS,
    taskKind: 'fast',
    maxRetries: EXTRACT_HTTP_MAX_RETRIES,
    retryBaseMs: EXTRACT_HTTP_RETRY_BASE_MS,
    ...(signal ? { signal } : {}),
    callContext: baseCallContext,
    locale,
  })
  let evaluated = evaluateEpisodeResponse(result.content, locale, { scrubSecrets: true })
  if (evaluated.status === 'invalid' && !signal?.aborted) {
    const repairMessages = buildSemanticRepairMessages(
      messages,
      t(locale, 'agent.prompt.episodeRepairFeedback', { reason: evaluated.reason }),
      locale,
    )
    const retryResult = await chatComplete(conn, repairMessages, {
      temperature: 0,
      jsonMode: true,
      stream: true,
      timeoutMs: EXTRACT_CHAT_TIMEOUT_MS,
      taskKind: 'fast',
      maxRetries: 0,
      ...(signal ? { signal } : {}),
      callContext: { ...baseCallContext, subStage: 'repair_json' },
      locale,
    })
    evaluated = evaluateEpisodeResponse(retryResult.content, locale, { scrubSecrets: true })
  }
  return evaluated
}

// 从指定缓冲桶按 (sessionId, realms) 严格安全拆组生成或滚动更新会话摘要（episode），并同事务清理已消费轮次
export async function extractEpisodeBatch(
  db: Db,
  masterKey: MasterKey | null,
  entryService: EntryService,
  bucket: BufferedBucket,
  signal?: AbortSignal,
  jobId?: string,
): Promise<ExtractionOutcome> {
  const conn = await loadResolvedModelForSlot(db, masterKey, 'fast')
  if (!conn) return { turns: 0, createdShortId: null, skippedReason: 'no_chat_model' }

  const scopedSessionId =
    bucket.sessionId !== undefined ? normalizeSessionId(bucket.sessionId) : undefined
  const bucketFilter =
    scopedSessionId !== undefined
      ? and(
          eq(turnBuffer.deviceKey, bucket.deviceKey),
          eq(turnBuffer.projectSlug, bucket.projectSlug),
          eq(turnBuffer.sessionId, scopedSessionId),
        )
      : and(
          eq(turnBuffer.deviceKey, bucket.deviceKey),
          eq(turnBuffer.projectSlug, bucket.projectSlug),
        )

  const rows = await db.select().from(turnBuffer).where(bucketFilter).orderBy(asc(turnBuffer.id))

  if (!rows.length) return { turns: 0, createdShortId: null, skippedReason: 'empty' }

  // 查全桶 distinct keyId（不过滤 revokedAt），逐行计算 effectiveRealms，彻底杜绝跨场域或跨会话混入同一提示词
  const distinctKeyIds = [...new Set(rows.map((r) => r.keyId))]
  const keyRows = await db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      envs: apiKeys.envs,
      allowedRealms: apiKeys.allowedRealms,
      focusRealms: apiKeys.focusRealms,
    })
    .from(apiKeys)
    .where(inArray(apiKeys.id, distinctKeyIds))

  const keyById = new Map(keyRows.map((k) => [k.id, k]))
  const orphanedIds: number[] = []
  const groupMap = new Map<string, TurnGroup>()
  const groupEnvSets = new Map<string, Set<string>>()

  for (const row of rows) {
    const keyRow = keyById.get(row.keyId)
    if (!keyRow) {
      orphanedIds.push(row.id)
      continue
    }
    const sessionId = normalizeSessionId(row.sessionId)
    const effectiveRealms = normalizeSlugList(
      resolveAllowedRealmsWithFocus(keyRow.allowedRealms, keyRow.focusRealms),
    )
    const groupKey = `${sessionId}\0${effectiveRealms.join(',')}`
    let group = groupMap.get(groupKey)
    let envSet = groupEnvSets.get(groupKey)
    if (!group || !envSet) {
      group = {
        sessionId,
        realms: effectiveRealms,
        rows: [],
        envs: [],
        deviceName: '',
        apiKeyId: row.keyId,
      }
      envSet = new Set<string>()
      groupMap.set(groupKey, group)
      groupEnvSets.set(groupKey, envSet)
    }
    group.rows.push(row)
    group.apiKeyId = row.keyId
    group.deviceName = keyRow.name?.trim() ?? ''
    for (const env of keyRow.envs ?? []) {
      if (!envSet.has(env)) {
        envSet.add(env)
        group.envs.push(env)
      }
    }
  }

  if (orphanedIds.length > 0) {
    await db.delete(turnBuffer).where(inArray(turnBuffer.id, orphanedIds))
  }

  const groups = [...groupMap.values()]
  if (!groups.length) {
    return { turns: rows.length, createdShortId: null, skippedReason: 'key_missing' }
  }

  let cachedLocale: Locale | null = null
  const getLocale = async (): Promise<Locale> => {
    if (cachedLocale === null) {
      cachedLocale = await safeLoadInstanceLocale(db)
    }
    return cachedLocale
  }

  const createdShortIds: string[] = []
  let lastSkippedReason: string | undefined

  for (const group of groups) {
    if (signal?.aborted) break

    const groupRowIds = group.rows.map((r) => r.id)
    const seenHashes = new Set<string>()
    const dedupedRows: Array<{ row: TurnBufferRow; hash: string }> = []
    for (const row of group.rows) {
      const hash = row.turnHash?.trim() || computeTurnHash(row.userText, row.replyText)
      if (seenHashes.has(hash)) continue
      seenHashes.add(hash)
      dedupedRows.push({ row, hash })
    }
    const allGroupHashes = [...seenHashes]

    // 喂模型前按近 24h episode_turn_hashes 做二次复核，并发双发或跨 flush 重放直接跳过模型调用
    const consumedHashes = group.sessionId
      ? await loadConsumedSessionTurnHashes(
          db,
          bucket.deviceKey,
          bucket.projectSlug,
          group.sessionId,
          allGroupHashes,
        )
      : new Set<string>()
    const freshRows = dedupedRows.filter((item) => !consumedHashes.has(item.hash)).map((i) => i.row)

    if (!freshRows.length) {
      await consumeSkippedTurnGroup(db, {
        deviceKey: bucket.deviceKey,
        projectSlug: bucket.projectSlug,
        sessionId: group.sessionId,
        consumeTurnBufferIds: groupRowIds,
        turnHashes: [],
      })
      rememberRecentTurnHashes(
        bucket.deviceKey,
        bucket.projectSlug,
        group.sessionId,
        allGroupHashes,
      )
      lastSkippedReason = 'duplicate_turn'
      continue
    }

    if (isTrivialSingleTurnBucket(freshRows)) {
      await consumeSkippedTurnGroup(db, {
        deviceKey: bucket.deviceKey,
        projectSlug: bucket.projectSlug,
        sessionId: group.sessionId,
        consumeTurnBufferIds: groupRowIds,
        turnHashes: [],
      })
      rememberRecentTurnHashes(
        bucket.deviceKey,
        bucket.projectSlug,
        group.sessionId,
        allGroupHashes,
      )
      lastSkippedReason = 'trivial_turn'
      continue
    }

    const locale = await getLocale()
    const rawRecalledShortIds: string[] = []
    const groupScopes: AccessScope[] = []
    const seenScopeKeyIds = new Set<string>()
    let hasMissingScopeKey = false
    for (const row of freshRows) {
      if (row.recalledShortIds?.length) {
        rawRecalledShortIds.push(...row.recalledShortIds)
      }
      if (!seenScopeKeyIds.has(row.keyId)) {
        seenScopeKeyIds.add(row.keyId)
        const keyRow = keyById.get(row.keyId)
        if (!keyRow) {
          hasMissingScopeKey = true
          break
        }
        groupScopes.push({
          kind: 'key',
          keyId: keyRow.id,
          name: keyRow.name?.trim() ?? '',
          prefix: '',
          runtimeFamily: 'generic',
          envs: keyRow.envs ?? [],
          allowedRealms: keyRow.allowedRealms,
          focusRealms: keyRow.focusRealms ?? null,
          canWrite: true,
          canResolveCredentials: false,
          canRevealCredentials: false,
        })
      }
    }
    const candidateRecalledShortIds = hasMissingScopeKey
      ? []
      : normalizeRecalledShortIds(rawRecalledShortIds, EXTRACT_RECALLED_SHORT_IDS_MAX)
    const recalledEntries = candidateRecalledShortIds.length
      ? await loadReadableRecalledEntries(db, candidateRecalledShortIds, groupScopes)
      : []
    const injectedShortIds = recalledEntries.map((item) => item.shortId)

    const promptContext: EpisodePromptContext = {
      ...(bucket.projectSlug ? { projectSlug: bucket.projectSlug } : {}),
      ...(bucket.deviceKey ? { deviceKey: bucket.deviceKey } : {}),
      ...(group.deviceName ? { deviceName: group.deviceName } : {}),
      ...(recalledEntries.length ? { recalledEntries } : {}),
    }
    const baseCallContext = {
      purpose: 'extract_episode' as const,
      triggerSource: 'agent_lifecycle' as const,
      apiKeyId: group.apiKeyId,
      ...(jobId ? { jobId } : {}),
    }

    // 拼提示词（inlineText 折叠多行）前再次幂等脱敏，兜住存量缓冲与「先对话后存凭据」场景
    const scrubbedRows = freshRows.map((row) => ({
      ...row,
      userText: scrubAutoCaptureText(row.userText),
      replyText: scrubAutoCaptureText(row.replyText),
    }))

    const anchor = group.sessionId
      ? await findActiveRollingAnchor(
          db,
          bucket.deviceKey,
          bucket.projectSlug,
          group.sessionId,
          group.realms,
        )
      : null

    if (anchor) {
      const existingSignals = parseEpisodeSignals(anchor.disclosure)
      const scrubbedExistingFacts = scrubEpisodeSignalList(existingSignals.facts)
      const scrubbedExistingDirectives = scrubEpisodeSignalList(existingSignals.directives)
      const rollingMessages = buildRollingEpisodeMessages(
        {
          title: scrubAutoCaptureText(anchor.title),
          summary: scrubAutoCaptureText(anchor.content),
          facts: scrubbedExistingFacts,
          directives: scrubbedExistingDirectives,
        },
        scrubbedRows,
        promptContext,
        locale,
      )
      const evaluated = await callFastEpisodeModel(
        conn,
        rollingMessages,
        locale,
        baseCallContext,
        signal,
      )
      if (evaluated.status === 'invalid') {
        throw new Error(t(locale, 'agent.dream.extractInvalidOutput', { reason: evaluated.reason }))
      }
      if (evaluated.status === 'empty') {
        await consumeSkippedTurnGroup(db, {
          deviceKey: bucket.deviceKey,
          projectSlug: bucket.projectSlug,
          sessionId: group.sessionId,
          consumeTurnBufferIds: groupRowIds,
          turnHashes: allGroupHashes,
          anchorId: anchor.id,
        })
        rememberRecentTurnHashes(
          bucket.deviceKey,
          bucket.projectSlug,
          group.sessionId,
          allGroupHashes,
        )
        await recordAttributionFailOpen(db, injectedShortIds, evaluated.usedShortIds)
        lastSkippedReason = 'no_summary'
        continue
      }

      const committed = await commitRollingEpisodeUpdate(db, {
        anchorId: anchor.id,
        expectedVersion: anchor.version,
        deviceKey: bucket.deviceKey,
        projectSlug: bucket.projectSlug,
        sessionId: group.sessionId,
        realms: group.realms,
        envs: group.envs,
        title: evaluated.data.title,
        content: evaluated.data.summary,
        facts: evaluated.data.facts,
        directives: evaluated.data.directives,
        turnHashes: allGroupHashes,
        consumeTurnBufferIds: groupRowIds,
        locale,
      })

      if (committed.status === 'updated') {
        rememberRecentTurnHashes(
          bucket.deviceKey,
          bucket.projectSlug,
          group.sessionId,
          allGroupHashes,
        )
        await recordAttributionFailOpen(db, injectedShortIds, evaluated.data.usedShortIds)
        if (committed.shouldEmbed) {
          entryService.enqueueEmbed(committed.row.id)
        }
        if (!hasMissingScopeKey && groupScopes.length > 0 && !signal?.aborted) {
          const existingSet = new Set(scrubbedExistingDirectives.map((d) => d.trim().toLowerCase()))
          const newDirectives = evaluated.data.directives.filter(
            (d) => !existingSet.has(d.trim().toLowerCase()),
          )
          if (newDirectives.length > 0) {
            await detectDirectiveConflictsFailOpen(
              db,
              masterKey,
              conn,
              {
                episodeShortId: committed.row.shortId,
                directives: newDirectives,
                realms: group.realms,
                envs: group.envs,
                projectSlug: bucket.projectSlug,
                deviceKey: bucket.deviceKey,
                scopes: groupScopes,
                apiKeyId: group.apiKeyId,
                ...(jobId ? { jobId } : {}),
                locale,
              },
              signal,
            )
          }
        }
        createdShortIds.push(committed.row.shortId)
        continue
      }

      if (committed.status === 'version_drifted') {
        throw new RollingEpisodeConflictError(
          `rolling episode anchor version drifted (${committed.expectedVersion} -> ${committed.actualVersion})`,
        )
      }

      // 锚点在模型调用期间已被软删、转正或过期：严禁复活或直接复用融合旧文本，回落下方逻辑仅用本批新轮次重抽 1 次新建独立摘要
      if (signal?.aborted) break
    }

    const standaloneMessages = buildEpisodeMessages(scrubbedRows, promptContext, locale)
    const evaluated = await callFastEpisodeModel(
      conn,
      standaloneMessages,
      locale,
      baseCallContext,
      signal,
    )
    if (evaluated.status === 'invalid') {
      throw new Error(t(locale, 'agent.dream.extractInvalidOutput', { reason: evaluated.reason }))
    }
    if (evaluated.status === 'empty') {
      await consumeSkippedTurnGroup(db, {
        deviceKey: bucket.deviceKey,
        projectSlug: bucket.projectSlug,
        sessionId: group.sessionId,
        consumeTurnBufferIds: groupRowIds,
        turnHashes: [],
      })
      rememberRecentTurnHashes(
        bucket.deviceKey,
        bucket.projectSlug,
        group.sessionId,
        allGroupHashes,
      )
      await recordAttributionFailOpen(db, injectedShortIds, evaluated.usedShortIds)
      lastSkippedReason = 'no_summary'
      continue
    }

    const hasSignals = evaluated.data.facts.length > 0 || evaluated.data.directives.length > 0
    const created = await entryService.writeEpisode({
      title: evaluated.data.title,
      content: evaluated.data.summary,
      deviceKey: bucket.deviceKey,
      projectSlug: bucket.projectSlug,
      ...(group.sessionId ? { sessionId: group.sessionId } : {}),
      episodeTurnHashes: allGroupHashes,
      envs: group.envs,
      realms: group.realms,
      projects: bucket.projectSlug ? [bucket.projectSlug] : [],
      ...(hasSignals ? { facts: evaluated.data.facts, directives: evaluated.data.directives } : {}),
      autoCheckedWhenNoSignals: true,
      consumeTurnBufferIds: groupRowIds,
      guardConcurrentAnchor: Boolean(group.sessionId),
      locale,
    })
    rememberRecentTurnHashes(bucket.deviceKey, bucket.projectSlug, group.sessionId, allGroupHashes)
    await recordAttributionFailOpen(db, injectedShortIds, evaluated.data.usedShortIds)
    if (
      !hasMissingScopeKey &&
      groupScopes.length > 0 &&
      evaluated.data.directives.length > 0 &&
      !signal?.aborted
    ) {
      await detectDirectiveConflictsFailOpen(
        db,
        masterKey,
        conn,
        {
          episodeShortId: created.shortId,
          directives: evaluated.data.directives,
          realms: group.realms,
          envs: group.envs,
          projectSlug: bucket.projectSlug,
          deviceKey: bucket.deviceKey,
          scopes: groupScopes,
          apiKeyId: group.apiKeyId,
          ...(jobId ? { jobId } : {}),
          locale,
        },
        signal,
      )
    }
    createdShortIds.push(created.shortId)
  }

  const createdShortId = createdShortIds.at(-1) ?? null
  return {
    turns: rows.length,
    createdShortId,
    ...(createdShortIds.length > 1 ? { createdShortIds } : {}),
    ...(createdShortId === null && lastSkippedReason ? { skippedReason: lastSkippedReason } : {}),
  }
}
