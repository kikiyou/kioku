import { TRASH_RETENTION_DAYS } from '@kioku/contracts'
import { and, eq, isNotNull, lt, lte, ne, or, sql } from 'drizzle-orm'

import { momentSql } from '../access/scope'
import { AUDIT_LOG_RETENTION_DAYS } from '../audit/service'
import { withTx, type Db } from '../db/client'
import {
  auditLogs,
  deviceGrants,
  dreamSuggestions,
  entries,
  entryEmbeddings,
  modelCallLogs,
  modelUsageDaily,
  sessions,
  settings,
  turnBuffer,
} from '../db/schema'
import { pruneIdleTurnBuffers, type BufferedBucket } from '../extraction/buffer'
import type { ServerLogger } from '../http/logger'
import {
  DREAM_FAILED_COOLDOWN_SETTING_KEY,
  isModelSlotEnabled,
  parseDreamFailedCooldown,
  TIDY_CHECKED_SETTING_KEY,
} from '../models/store'
import { loadModelUsageConfig, MODEL_USAGE_DAILY_RETENTION_DAYS } from '../models/telemetry'

const EXPIRED_EPISODE_PURGE_DAYS = 30
const SUGGESTION_RETENTION_DAYS = 30
export const REJECTED_TOMBSTONE_RETENTION_DAYS = 180
export const STALE_EXTRACTION_IDLE_MS = 20 * 60 * 1000
// 指数退避补抽窗口（左闭右开，各宽 60 分钟，与每小时定时任务一一对应，单桶 24 小时内最多补抽 3 轮）
export const STALE_EXTRACTION_RETRY_WINDOWS_MINUTES = [
  [20, 80],
  [180, 240],
  [720, 780],
] as const
const MODEL_LOG_CLEANUP_BATCH_LIMIT = 2_000
const MODEL_LOG_CLEANUP_MAX_BATCHES = 5
const AUDIT_LOG_CLEANUP_BATCH_LIMIT = 2_000
const AUDIT_LOG_CLEANUP_MAX_BATCHES = 5
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// 单参数绑定 PostgreSQL uuid[]，消除大集合 inArray 的 65,535 绑定参数上限
function uuidArrayParam(ids: readonly string[]) {
  return sql`${sql.param(ids)}::uuid[]`
}

export interface CleanupCounts {
  sessions: number
  deviceGrants: number
  turnBuffer: number
  entries: number
  suggestions: number
  modelCallLogs: number
  modelUsageDaily: number
  auditLogs: number
}

// 按 ctid 分批删除超期安全审计记录，限制每轮批数与单批上限避免长事务与锁表
async function purgeExpiredAuditLogs(db: Db): Promise<number> {
  let deletedTotal = 0
  for (let batch = 0; batch < AUDIT_LOG_CLEANUP_MAX_BATCHES; batch++) {
    const deleted = await db.execute<{ id: string }>(sql`
      delete from ${auditLogs}
      where ctid in (
        select ctid from ${auditLogs}
        where ${auditLogs.createdAt} < now() - make_interval(days => ${AUDIT_LOG_RETENTION_DAYS}::int)
        limit ${AUDIT_LOG_CLEANUP_BATCH_LIMIT}
      )
      returning ${auditLogs.id}::text as id
    `)
    const count = [...deleted].length
    deletedTotal += count
    if (count < AUDIT_LOG_CLEANUP_BATCH_LIMIT) break
  }
  return deletedTotal
}

// 按 ctid 分批删除超期模型调用明细，限制每轮批数与单批上限避免长事务与锁表
async function purgeExpiredModelCallLogs(db: Db): Promise<{ logs: number; daily: number }> {
  const config = await loadModelUsageConfig(db)
  const retentionDays = config.retentionDays
  let deletedLogs = 0

  for (let batch = 0; batch < MODEL_LOG_CLEANUP_MAX_BATCHES; batch++) {
    const deleted = await db.execute<{ id: string }>(sql`
      delete from ${modelCallLogs}
      where ctid in (
        select ctid from ${modelCallLogs}
        where ${modelCallLogs.createdAt} < now() - make_interval(days => ${retentionDays}::int)
        limit ${MODEL_LOG_CLEANUP_BATCH_LIMIT}
      )
      returning ${modelCallLogs.id} as id
    `)
    const count = [...deleted].length
    deletedLogs += count
    if (count < MODEL_LOG_CLEANUP_BATCH_LIMIT) break
  }

  const deletedDailyRows = await db.execute<{ day_utc: string }>(sql`
    delete from ${modelUsageDaily}
    where ${modelUsageDaily.dayUtc} < ((now() at time zone 'UTC')::date - ${MODEL_USAGE_DAILY_RETENTION_DAYS}::int)
    returning ${modelUsageDaily.dayUtc}::text as day_utc
  `)

  return { logs: deletedLogs, daily: [...deletedDailyRows].length }
}

// 严格按全局无环锁序清理回收站超期词条：先按 entries.id ASC 锁待清理行 -> 按 dream_suggestions.id ASC 锁并物理删除引用它们的 pending 建议（禁标 rejected）-> 物理删除词条
async function cleanupExpiredTrashEntries(
  db: Db,
): Promise<{ purgedEntries: number; deletedSuggestions: number }> {
  return withTx(db, async (tx, now) => {
    const nowRef = momentSql(now)
    const lockedEntries = await tx.execute<{ id: string }>(sql`
      select e.id::text as id
      from entries e
      where e.deleted_at is not null
        and e.deleted_at < ${nowRef} - make_interval(days => ${TRASH_RETENTION_DAYS}::int)
      order by e.id asc
      for update of e
    `)

    const purgeIds = [...lockedEntries].map((r) => r.id)
    if (!purgeIds.length) return { purgedEntries: 0, deletedSuggestions: 0 }

    const purgeIdArray = uuidArrayParam(purgeIds)
    const lockedSuggestions = await tx.execute<{ id: string }>(sql`
      select id::text as id
      from dream_suggestions
      where status = 'pending'
        and entry_ids && ${purgeIdArray}
      order by id asc
      for update
    `)
    const suggestionIds = [...lockedSuggestions].map((r) => r.id)

    if (suggestionIds.length) {
      await tx
        .delete(dreamSuggestions)
        .where(sql`${dreamSuggestions.id} = any(${uuidArrayParam(suggestionIds)})`)
    }

    await tx.delete(entries).where(sql`${entries.id} = any(${purgeIdArray})`)

    return {
      purgedEntries: purgeIds.length,
      deletedSuggestions: suggestionIds.length,
    }
  })
}

// 兜底清理引用已物理删除词条的残留 pending 建议（仅清理 entries 中已不存在的行，回收站软删可恢复期内保持 target_deleted 语义）
async function cleanupOrphanedPendingSuggestions(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const locked = await tx.execute<{ id: string }>(sql`
      select ds.id::text as id
      from dream_suggestions ds
      where ds.status = 'pending'
        and exists (
          select 1
          from unnest(ds.entry_ids) as eid(entry_id)
          where not exists (
            select 1 from entries e where e.id = eid.entry_id
          )
        )
      order by ds.id asc
      for update of ds
    `)
    const ids = [...locked].map((r) => r.id)
    if (!ids.length) return 0

    await tx
      .delete(dreamSuggestions)
      .where(sql`${dreamSuggestions.id} = any(${uuidArrayParam(ids)})`)
    return ids.length
  })
}

// 严格按全局无环锁序清理过期会话摘要：仅锁待处理摘要 -> 锁并物理删除引用它们的 pending 建议（禁标 rejected）-> 清信号向量 -> 满 30 天物理删除
async function cleanupExpiredEpisodes(
  db: Db,
): Promise<{ purgedEpisodes: number; deletedSuggestions: number }> {
  return withTx(db, async (tx, now) => {
    const nowRef = momentSql(now)
    const lockedEpisodes = await tx.execute<{ id: string; should_purge: boolean }>(sql`
      select
        e.id::text as id,
        (e.valid_to < ${nowRef} - make_interval(days => ${EXPIRED_EPISODE_PURGE_DAYS}::int)) as should_purge
      from entries e
      where e.kind = 'episode'
        and e.deleted_at is null
        and e.valid_to <= ${nowRef}
        and (
          e.valid_to < ${nowRef} - make_interval(days => ${EXPIRED_EPISODE_PURGE_DAYS}::int)
          or exists (
            select 1 from entry_embeddings ee where ee.entry_id = e.id
          )
          or exists (
            select 1 from dream_suggestions ds
            where ds.status = 'pending' and e.id = any(ds.entry_ids)
          )
        )
      order by e.id asc
      for update of e
    `)

    const rows = [...lockedEpisodes]
    if (!rows.length) return { purgedEpisodes: 0, deletedSuggestions: 0 }

    const expiredIds = rows.map((r) => r.id)
    const purgeIds = rows.filter((r) => r.should_purge).map((r) => r.id)
    const expiredIdArray = uuidArrayParam(expiredIds)

    const lockedSuggestions = await tx.execute<{ id: string }>(sql`
      select id::text as id
      from dream_suggestions
      where status = 'pending'
        and entry_ids && ${expiredIdArray}
      order by id asc
      for update
    `)
    const suggestionIds = [...lockedSuggestions].map((r) => r.id)

    if (suggestionIds.length) {
      await tx
        .delete(dreamSuggestions)
        .where(sql`${dreamSuggestions.id} = any(${uuidArrayParam(suggestionIds)})`)
    }

    await tx.delete(entryEmbeddings).where(sql`${entryEmbeddings.entryId} = any(${expiredIdArray})`)

    if (purgeIds.length) {
      await tx.delete(entries).where(sql`${entries.id} = any(${uuidArrayParam(purgeIds)})`)
    }

    return {
      purgedEpisodes: purgeIds.length,
      deletedSuggestions: suggestionIds.length,
    }
  })
}

// 裁剪 settings.tidy_checked_versions 中已物理消失于 entries 的失效键
async function pruneStaleTidyCheckedVersions(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, TIDY_CHECKED_SETTING_KEY))
      .for('update')
    if (!row || !row.value || typeof row.value !== 'object' || Array.isArray(row.value)) return 0
    const raw = row.value as Record<string, unknown>
    const allKeys = Object.keys(raw)
    if (!allKeys.length) return 0

    const validUuidKeys = allKeys.filter((k) => UUID_RE.test(k))
    const existingRows = validUuidKeys.length
      ? await tx
          .select({ id: entries.id })
          .from(entries)
          .where(sql`${entries.id} = any(${uuidArrayParam(validUuidKeys)})`)
      : []
    const existingSet = new Set(existingRows.map((r) => r.id))

    const next: Record<string, number> = {}
    for (const [key, val] of Object.entries(raw)) {
      if (!existingSet.has(key)) continue
      if (typeof val === 'number' && Number.isInteger(val) && val >= 1) {
        next[key] = val
      }
    }
    const removed = allKeys.length - Object.keys(next).length
    if (removed <= 0) return 0

    await tx
      .update(settings)
      .set({ value: next, updatedAt: sql`now()` })
      .where(eq(settings.key, TIDY_CHECKED_SETTING_KEY))
    return removed
  })
}

// 裁剪 settings.dream_failed_cooldown 中已过期的冷却键，避免无新失败时滞留 JSONB
async function pruneExpiredDreamFailedCooldown(db: Db): Promise<number> {
  return withTx(db, async (tx, now) => {
    const [row] = await tx
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, DREAM_FAILED_COOLDOWN_SETTING_KEY))
      .for('update')
    if (!row || !row.value || typeof row.value !== 'object' || Array.isArray(row.value)) return 0
    const rawCount = Object.keys(row.value as Record<string, unknown>).length
    if (rawCount === 0) return 0

    const cleaned = parseDreamFailedCooldown(row.value, now.getTime())
    const removed = rawCount - Object.keys(cleaned).length
    if (removed <= 0) return 0

    await tx
      .update(settings)
      .set({ value: cleaned, updatedAt: sql`now()` })
      .where(eq(settings.key, DREAM_FAILED_COOLDOWN_SETTING_KEY))
    return removed
  })
}

// 清理已处理历史建议：applied 满 30 天物理删除；rejected 满 30 天清空大文本载荷保留轻量指纹墓碑防复活，满 180 天后物理删除
async function cleanupDecidedSuggestions(db: Db): Promise<{ deleted: number; compacted: number }> {
  const deleted = await db
    .delete(dreamSuggestions)
    .where(
      and(
        isNotNull(dreamSuggestions.decidedAt),
        or(
          and(
            eq(dreamSuggestions.status, 'applied'),
            lt(
              dreamSuggestions.decidedAt,
              sql`now() - make_interval(days => ${SUGGESTION_RETENTION_DAYS}::int)`,
            ),
          ),
          and(
            eq(dreamSuggestions.status, 'rejected'),
            lt(
              dreamSuggestions.decidedAt,
              sql`now() - make_interval(days => ${REJECTED_TOMBSTONE_RETENTION_DAYS}::int)`,
            ),
          ),
        ),
      ),
    )
    .returning({ id: dreamSuggestions.id })

  const compacted = await db
    .update(dreamSuggestions)
    .set({
      proposedTitle: null,
      proposedSummary: null,
      proposedContent: null,
      proposedDisclosure: null,
      proposedChangeSummary: null,
      archivedNotes: null,
      proposedLinks: null,
      proposedPatch: null,
      secretWarnings: null,
      reason: '',
    })
    .where(
      and(
        eq(dreamSuggestions.status, 'rejected'),
        isNotNull(dreamSuggestions.decidedAt),
        lt(
          dreamSuggestions.decidedAt,
          sql`now() - make_interval(days => ${SUGGESTION_RETENTION_DAYS}::int)`,
        ),
        or(
          isNotNull(dreamSuggestions.proposedTitle),
          isNotNull(dreamSuggestions.proposedSummary),
          isNotNull(dreamSuggestions.proposedContent),
          isNotNull(dreamSuggestions.proposedDisclosure),
          isNotNull(dreamSuggestions.proposedChangeSummary),
          isNotNull(dreamSuggestions.archivedNotes),
          isNotNull(dreamSuggestions.proposedLinks),
          isNotNull(dreamSuggestions.proposedPatch),
          isNotNull(dreamSuggestions.secretWarnings),
          ne(dreamSuggestions.reason, ''),
        ),
      ),
    )
    .returning({ id: dreamSuggestions.id })

  return { deleted: deleted.length, compacted: compacted.length }
}

// 查找落入指数退避补抽窗口（[20m,80m)、[3h,4h)、[12h,13h)）的遗留对话缓冲桶，既防失败后 24 小时静默丢轮，又避免上游持续故障时每小时反复重试
export async function findStaleUnextractedBuckets(db: Db, now?: Date): Promise<BufferedBucket[]> {
  const nowRef = momentSql(now)
  const idleAge = sql`(${nowRef} - max(${turnBuffer.createdAt}))`
  const windowClauses = STALE_EXTRACTION_RETRY_WINDOWS_MINUTES.map(
    ([minMinutes, maxMinutes]) =>
      sql`(${idleAge} >= make_interval(mins => ${minMinutes}::int) and ${idleAge} < make_interval(mins => ${maxMinutes}::int))`,
  )
  const rows = await db.execute<{
    device_key: string
    project_slug: string
    session_id: string
  }>(sql`
    select
      ${turnBuffer.deviceKey} as device_key,
      ${turnBuffer.projectSlug} as project_slug,
      ${turnBuffer.sessionId} as session_id
    from ${turnBuffer}
    group by ${turnBuffer.deviceKey}, ${turnBuffer.projectSlug}, ${turnBuffer.sessionId}
    having ${sql.join(windowClauses, sql` or `)}
    order by min(${turnBuffer.id}) asc
  `)
  return [...rows].map((row) => ({
    deviceKey: row.device_key,
    projectSlug: row.project_slug,
    sessionId: row.session_id,
  }))
}

export async function requeueStaleExtractionBuckets(
  db: Db,
  enqueueExtraction: (target: BufferedBucket, delaySeconds: number) => Promise<void>,
  options: { now?: Date; signal?: AbortSignal } = {},
): Promise<number> {
  if (options.signal?.aborted) return 0
  if (!(await isModelSlotEnabled(db, 'fast'))) return 0
  const staleBuckets = await findStaleUnextractedBuckets(db, options.now)
  let enqueued = 0
  for (const bucket of staleBuckets) {
    if (options.signal?.aborted) break
    await enqueueExtraction(bucket, 0)
    enqueued++
  }
  return enqueued
}

// 定期清理过期会话、过期设备授权、超时对话缓冲、回收站超期词条、过期会话摘要、历史建议、超期模型调用日志及失效设置键
export async function cleanupExpired(db: Db): Promise<CleanupCounts> {
  const [
    expiredSessions,
    expiredGrants,
    prunedTurns,
    trashCleanup,
    decidedSuggestions,
    episodeCleanup,
    ,
    purgedModelUsage,
    purgedAuditLogs,
  ] = await Promise.all([
    db
      .delete(sessions)
      .where(lte(sessions.expiresAt, sql`now()`))
      .returning({ id: sessions.id }),
    db
      .delete(deviceGrants)
      .where(lte(deviceGrants.expiresAt, sql`now()`))
      .returning({ id: deviceGrants.id }),
    pruneIdleTurnBuffers(db),
    cleanupExpiredTrashEntries(db),
    cleanupDecidedSuggestions(db),
    cleanupExpiredEpisodes(db),
    // 回收软删会话摘要残留的信号向量
    db.execute(sql`
      delete from ${entryEmbeddings}
      where ${entryEmbeddings.entryId} in (
        select ${entries.id}
        from ${entries}
        where ${entries.kind} = 'episode'
          and ${entries.deletedAt} is not null
      )
    `),
    purgeExpiredModelCallLogs(db),
    purgeExpiredAuditLogs(db),
  ])

  const [, , orphanedSuggestions] = await Promise.all([
    pruneStaleTidyCheckedVersions(db),
    pruneExpiredDreamFailedCooldown(db),
    cleanupOrphanedPendingSuggestions(db),
  ])

  return {
    sessions: expiredSessions.length,
    deviceGrants: expiredGrants.length,
    turnBuffer: prunedTurns,
    entries: trashCleanup.purgedEntries + episodeCleanup.purgedEpisodes,
    suggestions:
      decidedSuggestions.deleted +
      decidedSuggestions.compacted +
      episodeCleanup.deletedSuggestions +
      trashCleanup.deletedSuggestions +
      orphanedSuggestions,
    modelCallLogs: purgedModelUsage.logs,
    modelUsageDaily: purgedModelUsage.daily,
    auditLogs: purgedAuditLogs,
  }
}

// 每小时定时清理入口：先清理超期数据，再对滞留未抽桶补发摘要抽取任务
export async function runScheduledCleanup(
  db: Db,
  enqueueExtraction: (target: BufferedBucket, delaySeconds: number) => Promise<void>,
  logger?: ServerLogger | null,
  signal?: AbortSignal,
): Promise<{ counts: CleanupCounts; requeuedBuckets: number }> {
  const counts = await cleanupExpired(db)
  const requeuedBuckets = await requeueStaleExtractionBuckets(db, enqueueExtraction, {
    ...(signal ? { signal } : {}),
  })
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
  if (total > 0 || requeuedBuckets > 0) {
    if (logger) {
      logger.job({
        job: 'cleanup.completed',
        total,
        counts: { ...counts, ...(requeuedBuckets > 0 ? { requeuedBuckets } : {}) },
      })
    } else {
      console.log(
        requeuedBuckets > 0
          ? `定期清理完成：清理 ${total} 条过期记录，补抽重入队 ${requeuedBuckets} 个遗留缓冲桶`
          : `定期清理完成：清理 ${total} 条过期记录`,
      )
    }
  }
  return { counts, requeuedBuckets }
}
