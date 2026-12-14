import { createHash } from 'node:crypto'

import {
  buildSearchTags,
  DEFAULT_LOCALE,
  deriveEntryTitle,
  EPISODE_SIGNAL_ITEMS_MAX,
  normalizeSlugList,
  parseEpisodeSignals,
  serializeEpisodeSignals,
  type EntryDiffMeta,
  type EpisodeSignals,
  type Locale,
} from '@kioku/contracts'
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'

import { momentSql, stillValidSql, textArraySql } from '../access/scope'
import { scrubAutoCaptureText } from '../credential/secretScrubber'
import { withTx, type Db, type Tx } from '../db/client'
import { dreamSuggestions, entries, entryEmbeddings, entryEvents, turnBuffer } from '../db/schema'
import { t } from '../i18n'
import { toSnapshot } from '../memory/entryViews'
import { insertWithAllocatedShortId } from '../memory/shortId'
import { sameRealms } from './dreamPrompt'
import { cleanEpisodeSignalList, isRedactedOnlyText, scrubEpisodeSignalList } from './prompt'

export type EntryRow = typeof entries.$inferSelect

export const EPISODE_TTL_DAYS = 14
export const EPISODE_TURN_HASHES_MAX = 32
export const ROLLING_ANCHOR_MAX_AGE_HOURS = 24
export const ROLLING_ANCHOR_MAX_IDLE_HOURS = 12
export const TURN_HASH_REPLAY_WINDOW_HOURS = 24
export const RECENT_TURN_HASH_CACHE_MAX = 2_000
export const RECENT_TURN_HASH_CACHE_TTL_MS = 6 * 60 * 60 * 1000
export const HABIT_LEGACY_SESSION_GAP_MS = 2 * 60 * 60 * 1000
export const HABIT_SAME_SESSION_ROLLOVER_GAP_MS = 24 * 60 * 60 * 1000

const PLACEHOLDER_SESSION_IDS = new Set([
  'unknown',
  'default',
  'none',
  'null',
  'undefined',
  'n/a',
  '-',
])

const recentTurnHashCache = new Map<string, number>()

export class RollingEpisodeConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RollingEpisodeConflictError'
  }
}

export function normalizeSessionId(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed || PLACEHOLDER_SESSION_IDS.has(trimmed.toLowerCase())) return ''
  return trimmed
}

export function computeTurnHash(user: string, reply: string): string {
  return createHash('sha256').update(`${user.trim()}\0${reply.trim()}`).digest('hex').slice(0, 16)
}

export function extractionSingletonKey(target: {
  deviceKey: string
  projectSlug: string
  sessionId?: string | undefined
}): string {
  return createHash('sha256')
    .update(`${target.deviceKey}\0${target.projectSlug}\0${normalizeSessionId(target.sessionId)}`)
    .digest('hex')
}

function cacheKey(
  deviceKey: string,
  projectSlug: string,
  sessionId: string,
  turnHash: string,
): string {
  return `${deviceKey}\0${projectSlug}\0${sessionId}\0${turnHash}`
}

export function hasRecentTurnHash(
  deviceKey: string,
  projectSlug: string,
  sessionId: string,
  turnHash: string,
  nowMs = Date.now(),
): boolean {
  const key = cacheKey(deviceKey, projectSlug, sessionId, turnHash)
  const expiresAt = recentTurnHashCache.get(key)
  if (expiresAt === undefined) return false
  if (expiresAt <= nowMs) {
    recentTurnHashCache.delete(key)
    return false
  }
  return true
}

export function rememberRecentTurnHashes(
  deviceKey: string,
  projectSlug: string,
  sessionId: string,
  hashes: readonly string[],
  nowMs = Date.now(),
): void {
  if (!hashes.length) return
  const expiresAt = nowMs + RECENT_TURN_HASH_CACHE_TTL_MS
  for (const hash of hashes) {
    if (!hash) continue
    const key = cacheKey(deviceKey, projectSlug, sessionId, hash)
    recentTurnHashCache.delete(key)
    recentTurnHashCache.set(key, expiresAt)
  }
  if (recentTurnHashCache.size <= RECENT_TURN_HASH_CACHE_MAX) return
  for (const [key, exp] of recentTurnHashCache) {
    if (exp <= nowMs) recentTurnHashCache.delete(key)
  }
  while (recentTurnHashCache.size > RECENT_TURN_HASH_CACHE_MAX) {
    const oldest = recentTurnHashCache.keys().next().value
    if (oldest === undefined) break
    recentTurnHashCache.delete(oldest)
  }
}

export function resetRecentTurnHashCacheForTest(): void {
  recentTurnHashCache.clear()
}

export function mergeEpisodeTurnHashes(
  existing: readonly string[] | null | undefined,
  incoming: readonly string[],
  limit = EPISODE_TURN_HASHES_MAX,
): string[] {
  const incomingUnique: string[] = []
  const incomingSet = new Set<string>()
  for (const raw of incoming) {
    const h = raw.trim()
    if (!h || incomingSet.has(h)) continue
    incomingSet.add(h)
    incomingUnique.push(h)
  }
  const keptExisting: string[] = []
  const seenExisting = new Set<string>()
  for (const raw of existing ?? []) {
    const h = raw.trim()
    if (!h || incomingSet.has(h) || seenExisting.has(h)) continue
    seenExisting.add(h)
    keptExisting.push(h)
  }
  const combined = [...keptExisting, ...incomingUnique]
  return combined.length > limit ? combined.slice(-limit) : combined
}

// 滚动融合保底合并：模型某槽漏抄返回空数组时保留旧信号；非空时新信号优先，重复项刷新到末尾，超出上限淘汰最旧项
function mergeSignalSlot(prev: readonly string[], next: readonly string[]): string[] {
  const prevClean = cleanEpisodeSignalList(prev)
  const nextClean = cleanEpisodeSignalList(next)
  if (!prevClean.length) return nextClean
  if (!nextClean.length) return prevClean
  const incomingKeys = new Set(nextClean.map((item) => item.toLowerCase()))
  const keptOld = prevClean.filter((item) => !incomingKeys.has(item.toLowerCase()))
  const combined = [...keptOld, ...nextClean]
  return combined.length > EPISODE_SIGNAL_ITEMS_MAX
    ? combined.slice(-EPISODE_SIGNAL_ITEMS_MAX)
    : combined
}

export function mergeRollingSignals(
  existing: EpisodeSignals,
  incoming: EpisodeSignals,
): EpisodeSignals {
  return {
    facts: mergeSignalSlot(existing.facts, incoming.facts),
    directives: mergeSignalSlot(existing.directives, incoming.directives),
  }
}

export interface HabitSessionLike {
  deviceKey: string | null
  projectSlug: string | null
  sessionId?: string | null | undefined
  createdAt: Date
}

// 精确统计独立会话次数：带有效 sessionId 时按 (deviceKey, sessionId) 分桶（同 session 跨 >= 24h 计新会话），历史空 sessionId 回退既有 2h 启发式
export function countDistinctHabitSessions(rows: readonly HabitSessionLike[]): number {
  if (!rows.length) return 0
  const bySession = new Map<string, number[]>()
  const byLegacyBucket = new Map<string, number[]>()

  for (const row of rows) {
    const dev = row.deviceKey?.trim().toLowerCase() ?? ''
    const sid = normalizeSessionId(row.sessionId)
    if (sid) {
      const key = `${dev}\0${sid}`
      let list = bySession.get(key)
      if (!list) {
        list = []
        bySession.set(key, list)
      }
      list.push(row.createdAt.getTime())
    } else {
      const proj = row.projectSlug?.trim().toLowerCase() ?? ''
      const key = `${dev}\0${proj}`
      let list = byLegacyBucket.get(key)
      if (!list) {
        list = []
        byLegacyBucket.set(key, list)
      }
      list.push(row.createdAt.getTime())
    }
  }

  let total = 0
  for (const timestamps of bySession.values()) {
    timestamps.sort((a, b) => a - b)
    let anchor = timestamps[0]!
    total++
    for (let i = 1; i < timestamps.length; i++) {
      const ts = timestamps[i]!
      if (ts - anchor >= HABIT_SAME_SESSION_ROLLOVER_GAP_MS) {
        total++
        anchor = ts
      }
    }
  }

  for (const timestamps of byLegacyBucket.values()) {
    timestamps.sort((a, b) => a - b)
    let prev = timestamps[0]!
    total++
    for (let i = 1; i < timestamps.length; i++) {
      const ts = timestamps[i]!
      if (ts - prev >= HABIT_LEGACY_SESSION_GAP_MS) {
        total++
      }
      prev = ts
    }
  }

  return total
}

// 事务级会话咨询锁：先对三元组做 SHA-256 十六进制摘要，避免 NUL 字节进入 PostgreSQL 文本参数并杜绝分隔符碰撞
export async function lockEpisodeSession(
  tx: Tx,
  deviceKey: string,
  projectSlug: string,
  sessionId: string,
): Promise<void> {
  const digest = createHash('sha256')
    .update(`${deviceKey}\0${projectSlug}\0${sessionId}`)
    .digest('hex')
  const lockKey = `kioku.episode.session:${digest}`
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`)
}

// 检查近 24 小时内同会话任意摘要（含已提炼软删行）是否已消费该 turnHash，命中 entries_episodes_session_idx
export async function hasConsumedSessionTurnHash(
  dbOrTx: Db | Tx,
  deviceKey: string,
  projectSlug: string,
  sessionId: string,
  turnHash: string,
): Promise<boolean> {
  if (!sessionId || !turnHash) return false
  const [hit] = await dbOrTx
    .select({ id: entries.id })
    .from(entries)
    .where(
      and(
        eq(entries.kind, 'episode'),
        isNotNull(entries.sessionId),
        eq(entries.deviceKey, deviceKey),
        eq(entries.projectSlug, projectSlug),
        eq(entries.sessionId, sessionId),
        sql`${entries.updatedAt} >= ${momentSql()} - make_interval(hours => ${TURN_HASH_REPLAY_WINDOW_HOURS}::int)`,
        sql`${entries.episodeTurnHashes} @> ${textArraySql([turnHash])}`,
      ),
    )
    .limit(1)
  return Boolean(hit)
}

export async function loadConsumedSessionTurnHashes(
  dbOrTx: Db | Tx,
  deviceKey: string,
  projectSlug: string,
  sessionId: string,
  hashes: readonly string[],
): Promise<Set<string>> {
  const consumed = new Set<string>()
  if (!sessionId || !hashes.length) return consumed
  const rows = await dbOrTx
    .select({ hashes: entries.episodeTurnHashes })
    .from(entries)
    .where(
      and(
        eq(entries.kind, 'episode'),
        isNotNull(entries.sessionId),
        eq(entries.deviceKey, deviceKey),
        eq(entries.projectSlug, projectSlug),
        eq(entries.sessionId, sessionId),
        sql`${entries.updatedAt} >= ${momentSql()} - make_interval(hours => ${TURN_HASH_REPLAY_WINDOW_HOURS}::int)`,
        sql`${entries.episodeTurnHashes} && ${textArraySql(hashes)}`,
      ),
    )
  const wanted = new Set(hashes)
  for (const row of rows) {
    for (const h of row.hashes ?? []) {
      if (wanted.has(h)) consumed.add(h)
    }
  }
  return consumed
}

// 查找同一会话可滚动复用的活跃锚点摘要：同时满足 24h 硬生命周期与 12h 静默切段，并在代码层强校验 realms 一致
export async function findActiveRollingAnchor(
  dbOrTx: Db | Tx,
  deviceKey: string,
  projectSlug: string,
  sessionId: string,
  incomingRealms: readonly string[],
  at?: Date,
): Promise<EntryRow | null> {
  const sid = normalizeSessionId(sessionId)
  if (!sid) return null
  const nowRef = momentSql(at)
  const candidates = await dbOrTx
    .select()
    .from(entries)
    .where(
      and(
        eq(entries.kind, 'episode'),
        isNull(entries.deletedAt),
        stillValidSql(at),
        isNotNull(entries.sessionId),
        eq(entries.deviceKey, deviceKey),
        eq(entries.projectSlug, projectSlug),
        eq(entries.sessionId, sid),
        sql`${entries.createdAt} >= ${nowRef} - make_interval(hours => ${ROLLING_ANCHOR_MAX_AGE_HOURS}::int)`,
        sql`${entries.updatedAt} >= ${nowRef} - make_interval(hours => ${ROLLING_ANCHOR_MAX_IDLE_HOURS}::int)`,
      ),
    )
    .orderBy(desc(entries.updatedAt), desc(entries.id))
    .limit(10)

  for (const candidate of candidates) {
    if (sameRealms(candidate.realms, incomingRealms)) {
      return candidate
    }
  }
  return null
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

export interface WriteEpisodeRecordInput {
  title: string
  content: string
  deviceKey?: string | undefined
  projectSlug?: string | undefined
  sessionId?: string | null | undefined
  episodeTurnHashes?: readonly string[] | undefined
  envs?: readonly string[] | undefined
  realms?: readonly string[] | undefined
  projects?: readonly string[] | undefined
  facts?: readonly string[] | undefined
  directives?: readonly string[] | undefined
  ttlDays?: number | undefined
  autoCheckedWhenNoSignals?: boolean | undefined
  consumeTurnBufferIds?: readonly number[] | undefined
  guardConcurrentAnchor?: boolean | undefined
  locale?: Locale | undefined
}

export async function writeEpisodeRecord(
  db: Db,
  input: WriteEpisodeRecordInput,
): Promise<{ row: EntryRow; shouldEmbed: boolean }> {
  const locale = input.locale ?? DEFAULT_LOCALE
  const ttlDays = input.ttlDays ?? EPISODE_TTL_DAYS
  const envs = normalizeSlugList(input.envs)
  const realms = normalizeSlugList(input.realms)
  const projectSlug = (input.projectSlug ?? '').trim()
  const deviceKey = (input.deviceKey ?? '').trim()
  const normalizedSessionId = normalizeSessionId(input.sessionId)
  const projects = normalizeSlugList([
    ...(input.projects ?? []),
    ...(projectSlug ? [projectSlug] : []),
  ])
  const disclosure = serializeEpisodeSignals({
    facts: input.facts,
    directives: input.directives,
  })
  const storedHashes = input.episodeTurnHashes?.length
    ? mergeEpisodeTurnHashes(null, input.episodeTurnHashes)
    : null
  const dreamCheckedVersion = !disclosure && input.autoCheckedWhenNoSignals === true ? 1 : 0
  const consumeIds = input.consumeTurnBufferIds ?? []

  const row = await withTx(db, async (tx, now) => {
    if (consumeIds.length > 0 || input.guardConcurrentAnchor) {
      await lockEpisodeSession(tx, deviceKey, projectSlug, normalizedSessionId)
    }
    if (input.guardConcurrentAnchor && normalizedSessionId) {
      const concurrentAnchor = await findActiveRollingAnchor(
        tx,
        deviceKey,
        projectSlug,
        normalizedSessionId,
        realms,
        now,
      )
      if (concurrentAnchor) {
        throw new RollingEpisodeConflictError('concurrent rolling episode anchor created')
      }
    }

    const validTo = new Date(now.getTime() + ttlDays * 86_400_000)
    const { value: inserted } = await insertWithAllocatedShortId(tx, async (sp, shortId) => {
      const title = deriveEntryTitle(input.title, input.content, shortId)
      const searchTags = buildSearchTags({ shortId, envs, realms, projects })
      const [created] = await sp
        .insert(entries)
        .values({
          shortId,
          kind: 'episode',
          title,
          summary: null,
          content: input.content,
          disclosure,
          isPinned: false,
          bootMode: 'none',
          envs,
          realms,
          projects,
          runtimes: [],
          topics: [],
          deviceKey,
          projectSlug,
          sessionId: normalizedSessionId || null,
          episodeTurnHashes: storedHashes,
          searchTags,
          validTo,
          verifiedAt: now,
          lastChangeSummary: null,
          version: 1,
          dreamCheckedVersion,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
      return created!
    })

    await tx.insert(entryEvents).values({
      entryId: inserted.id,
      eventType: 'create',
      actor: 'extraction',
      changeSummary: t(locale, 'memory.autoExtractEpisodeSummary'),
      snapshot: toSnapshot(inserted),
      createdAt: now,
    })

    if (consumeIds.length > 0) {
      await tx.delete(turnBuffer).where(inArray(turnBuffer.id, consumeIds))
    }

    return inserted
  })

  return { row, shouldEmbed: Boolean(disclosure) }
}

export interface CommitRollingUpdateInput {
  anchorId: string
  expectedVersion: number
  deviceKey: string
  projectSlug: string
  sessionId: string
  realms: readonly string[]
  envs: readonly string[]
  title: string
  content: string
  facts: readonly string[]
  directives: readonly string[]
  turnHashes: readonly string[]
  consumeTurnBufferIds: readonly number[]
  locale?: Locale | undefined
}

export type RollingUpdateCommitResult =
  | { status: 'updated'; row: EntryRow; shouldEmbed: boolean }
  | { status: 'anchor_gone' }
  | { status: 'version_drifted'; expectedVersion: number; actualVersion: number }

// 按全局无环锁序提交同 Session 滚动重写：咨询锁 -> entries.id FOR UPDATE -> dream_suggestions.id ASC FOR UPDATE -> DELETE 失效建议 -> 更新摘要与清理 turn_buffer
export async function commitRollingEpisodeUpdate(
  db: Db,
  input: CommitRollingUpdateInput,
): Promise<RollingUpdateCommitResult> {
  const locale = input.locale ?? DEFAULT_LOCALE
  return withTx(db, async (tx, now) => {
    await lockEpisodeSession(tx, input.deviceKey, input.projectSlug, input.sessionId)

    const [locked] = await tx
      .select()
      .from(entries)
      .where(eq(entries.id, input.anchorId))
      .for('update')
      .limit(1)

    if (
      !locked ||
      locked.kind !== 'episode' ||
      locked.deletedAt !== null ||
      (locked.validTo !== null && locked.validTo <= now) ||
      !sameRealms(locked.realms, input.realms)
    ) {
      return { status: 'anchor_gone' }
    }

    if (locked.version !== input.expectedVersion) {
      return {
        status: 'version_drifted',
        expectedVersion: input.expectedVersion,
        actualVersion: locked.version,
      }
    }

    const staleSuggestions = await tx
      .select({ id: dreamSuggestions.id })
      .from(dreamSuggestions)
      .where(
        and(
          eq(dreamSuggestions.status, 'pending'),
          sql`${locked.id}::uuid = any(${dreamSuggestions.entryIds})`,
        ),
      )
      .orderBy(asc(dreamSuggestions.id))
      .for('update')

    if (staleSuggestions.length > 0) {
      await tx.delete(dreamSuggestions).where(
        inArray(
          dreamSuggestions.id,
          staleSuggestions.map((s) => s.id),
        ),
      )
    }

    const existingSignals = parseEpisodeSignals(locked.disclosure)
    // 合并前对历史锚点与新增信号统一执行幂等脱敏与纯占位符清理，防止存量或后入 LRU 的旧明文随滚动合并留存并重新入队嵌入
    const mergedSignals = mergeRollingSignals(
      {
        facts: scrubEpisodeSignalList(existingSignals.facts),
        directives: scrubEpisodeSignalList(existingSignals.directives),
      },
      {
        facts: scrubEpisodeSignalList(input.facts),
        directives: scrubEpisodeSignalList(input.directives),
      },
    )
    const nextDisclosure = serializeEpisodeSignals(mergedSignals)
    const nextContent = scrubAutoCaptureText(input.content)
    const scrubbedTitle = scrubAutoCaptureText(input.title).trim()
    const nextTitle = deriveEntryTitle(
      isRedactedOnlyText(scrubbedTitle) ? '' : scrubbedTitle,
      nextContent,
      locked.shortId,
    )
    const nextEnvs = normalizeSlugList([...locked.envs, ...input.envs])
    const nextProjects = normalizeSlugList([
      ...locked.projects,
      ...(input.projectSlug ? [input.projectSlug] : []),
    ])
    const nextVersion = locked.version + 1
    const nextDreamCheckedVersion = nextDisclosure ? locked.dreamCheckedVersion : nextVersion
    const nextValidTo = new Date(now.getTime() + EPISODE_TTL_DAYS * 86_400_000)
    const nextHashes = mergeEpisodeTurnHashes(locked.episodeTurnHashes, input.turnHashes)
    const searchTags = buildSearchTags({
      shortId: locked.shortId,
      topics: locked.topics,
      envs: nextEnvs,
      realms: locked.realms,
      projects: nextProjects,
      runtimes: locked.runtimes,
    })
    const changeSummary = t(locale, 'memory.autoUpdateEpisodeSummary')

    const changedFields: string[] = []
    if (locked.title !== nextTitle) changedFields.push('title')
    if (locked.content !== nextContent) changedFields.push('content')
    if ((locked.disclosure ?? null) !== (nextDisclosure ?? null)) changedFields.push('disclosure')
    if (!sameList(locked.envs, nextEnvs)) changedFields.push('envs')
    if (!sameList(locked.projects, nextProjects)) changedFields.push('projects')
    if ((locked.validTo?.getTime() ?? null) !== nextValidTo.getTime()) {
      changedFields.push('validTo')
    }
    const diffMeta: EntryDiffMeta = {
      changedFields,
      contentCharsBefore: locked.content.length,
      contentCharsAfter: nextContent.length,
    }

    const [updated] = await tx
      .update(entries)
      .set({
        title: nextTitle,
        content: nextContent,
        disclosure: nextDisclosure,
        envs: nextEnvs,
        projects: nextProjects,
        searchTags,
        validTo: nextValidTo,
        verifiedAt: now,
        lastChangeSummary: changeSummary,
        version: nextVersion,
        dreamCheckedVersion: nextDreamCheckedVersion,
        episodeTurnHashes: nextHashes,
        updatedAt: now,
      })
      .where(and(eq(entries.id, locked.id), eq(entries.version, locked.version)))
      .returning()

    if (!updated) {
      return {
        status: 'version_drifted',
        expectedVersion: input.expectedVersion,
        actualVersion: locked.version,
      }
    }

    if (!nextDisclosure) {
      await tx.delete(entryEmbeddings).where(eq(entryEmbeddings.entryId, updated.id))
    }

    await tx.insert(entryEvents).values({
      entryId: updated.id,
      eventType: 'update',
      actor: 'extraction',
      changeSummary,
      diffMeta,
      snapshot: toSnapshot(updated),
      createdAt: now,
    })

    if (input.consumeTurnBufferIds.length > 0) {
      await tx.delete(turnBuffer).where(inArray(turnBuffer.id, input.consumeTurnBufferIds))
    }

    return { status: 'updated', row: updated, shouldEmbed: Boolean(nextDisclosure) }
  })
}

// 消费无实质结论或纯寒暄轮次：仅删除对应 turn_buffer 行并记录去重哈希，不改摘要正文/信号/版本，不刷新 updated_at
export async function consumeSkippedTurnGroup(
  db: Db,
  input: {
    deviceKey: string
    projectSlug: string
    sessionId: string
    consumeTurnBufferIds: readonly number[]
    turnHashes: readonly string[]
    anchorId?: string | null | undefined
  },
): Promise<void> {
  await withTx(db, async (tx, now) => {
    await lockEpisodeSession(tx, input.deviceKey, input.projectSlug, input.sessionId)
    if (input.anchorId && input.turnHashes.length > 0) {
      const [locked] = await tx
        .select({
          id: entries.id,
          kind: entries.kind,
          deletedAt: entries.deletedAt,
          validTo: entries.validTo,
          episodeTurnHashes: entries.episodeTurnHashes,
        })
        .from(entries)
        .where(eq(entries.id, input.anchorId))
        .for('update')
        .limit(1)
      if (
        locked &&
        locked.kind === 'episode' &&
        locked.deletedAt === null &&
        (locked.validTo === null || locked.validTo > now)
      ) {
        await tx
          .update(entries)
          .set({
            episodeTurnHashes: mergeEpisodeTurnHashes(locked.episodeTurnHashes, input.turnHashes),
          })
          .where(eq(entries.id, locked.id))
      }
    }
    if (input.consumeTurnBufferIds.length > 0) {
      await tx.delete(turnBuffer).where(inArray(turnBuffer.id, input.consumeTurnBufferIds))
    }
  })
}
