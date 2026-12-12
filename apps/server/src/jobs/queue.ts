import {
  DEFAULT_LOCALE,
  DREAM_QUEUE_LIMIT,
  dreamTaskSignature,
  normalizeDreamRunParams,
  type DreamEnqueueStatus,
  type DreamMode,
  type DreamProgress,
  type DreamScope,
  type DreamTrigger,
  type EmbeddingBackfillRunSummary,
  type EmbeddingBackfillState,
  type Locale,
  type QueuedDreamTask,
} from '@kioku/contracts'
import { PgBoss } from 'pg-boss'
import postgres from 'postgres'

import type { MasterKey } from '../crypto/keyring'
import { loggableError, postgresOptions, type Db } from '../db/client'
import type { ServerLogger } from '../http/logger'
import { runBackfillEmbeddings, runEmbedBatch, type EmbedJobTarget } from '../embedding/jobs'
import { EMBED_BATCH } from '../embedding/worker'
import { extractionSingletonKey, type BufferedBucket } from '../extraction/buffer'
import { runDream } from '../extraction/dream'
import {
  checkDreamEnqueueConflict,
  planScheduledDreamRuns,
  resolveDreamTargetCount,
  toQueuedDreamTask,
  trackedTaskFromJobData,
  type DreamJobData,
  type TrackedDreamTask,
} from '../extraction/dreamCatchup'
import { extractEpisodeBatch } from '../extraction/extract'
import { safeLoadInstanceLocale } from '../extraction/prompt'
import { t } from '../i18n'
import { EntryService } from '../memory/service'
import {
  clearDreamRunRetriedBy,
  isModelSlotEnabled,
  recordDreamRun,
  recordDreamRuns,
} from '../models/store'
import { runScheduledCleanup } from './cleanup'

const EMBED_ENTRY = 'embed-entry'
const EMBED_BACKFILL = 'embed-backfill'
const EXTRACT_EPISODE = 'extract-episode'
const DREAM = 'dream'
const DREAM_CRON_QUEUE = 'dream-cron'
const CLEANUP_EXPIRED = 'cleanup-expired'

const DREAM_CRON = '41 * * * *'
const CLEANUP_CRON = '17 * * * *'
const EMBED_EXPIRE_SECONDS = 5 * 60
const DEFAULT_SEND_RETRY_DELAY_SECONDS = 5
const EXTRACT_EPISODE_RETRY_LIMIT = 1
const EXTRACT_EPISODE_RETRY_DELAY_SECONDS = 15
const DREAM_JOB_EXPIRE_SECONDS = 3600
const DREAM_SINGLETON_KEY = 'dream'
const DREAM_PENDING_WINDOW_MS = 15_000

export type PostgresSsl = false | string | boolean | object

// pg-boss 底层使用 node-postgres，会把 sslmode=require 当作 verify-full，此处统一换算为与 postgres.js 一致的行为
export function pgBossSsl(ssl: PostgresSsl, serverUsesSsl: boolean): boolean | object {
  if (ssl === false || ssl === 'disable' || ssl === 'false') return false
  if (ssl === 'require' || ssl === 'no-verify') return { rejectUnauthorized: false }
  if (ssl === 'prefer' || ssl === 'allow') {
    return serverUsesSsl ? { rejectUnauthorized: false } : false
  }
  if (ssl === 'verify-ca' || ssl === 'verify-full' || ssl === true) return {}
  if (typeof ssl === 'object') return ssl
  return {}
}

export interface PgBossConnection {
  host: string
  port: number
  database: string
  user: string
  password: string
  ssl: boolean | object
}

export async function pgBossConnection(url: string): Promise<PgBossConnection> {
  const { options } = postgres(url, postgresOptions({ max: 1 }))
  const ssl = options.ssl as PostgresSsl
  let serverUsesSsl = false
  if (ssl === 'prefer' || ssl === 'allow') {
    const client = postgres(url, postgresOptions({ max: 1 }))
    try {
      const [row] = await client<{ ssl: boolean }[]>`
        select coalesce((select ssl from pg_stat_ssl where pid = pg_backend_pid()), false) as ssl`
      serverUsesSsl = row?.ssl === true
    } finally {
      await client.end({ timeout: 1 })
    }
  }
  return {
    host: String(options.host[0] ?? 'localhost'),
    port: Number(options.port[0] ?? 5432),
    database: String(options.database ?? ''),
    user: String(options.user ?? ''),
    password: typeof options.pass === 'string' ? options.pass : '',
    ssl: pgBossSsl(ssl, serverUsesSsl),
  }
}

export interface DreamEnqueueOptions {
  mode?: DreamMode | undefined
  isCatchup?: boolean | undefined
  scope?: DreamScope | undefined
  limit?: number | undefined
  all?: boolean | undefined
  pinnedFirst?: boolean | undefined
  targetShortIds?: string[] | undefined
  forceRegenerate?: boolean | undefined
  targetCount?: number | undefined
  locale?: Locale | undefined
  onEnqueued?: ((jobId: string) => Promise<void>) | undefined
}

export interface DreamEnqueueResult {
  started: boolean
  status: DreamEnqueueStatus
  position: number
  jobId: string | null
  runId: string | null
  reason?: string | null | undefined
}

export interface DreamQueueSnapshot {
  running: boolean
  activeJobId: string | null
  activeTask: QueuedDreamTask | null
  progress: DreamProgress | null
  queued: QueuedDreamTask[]
  queueLimit: number
}

export interface BackfillEnqueueOptions {
  total?: number | undefined
  model?: string | null | undefined
}

export interface Jobs {
  enqueueEmbed(entryId: string): void
  enqueueBackfill(options?: BackfillEnqueueOptions): Promise<boolean>
  getEmbeddingBackfillState?(): EmbeddingBackfillState
  cancelEmbeddingBackfill?(): Promise<boolean>
  enqueueExtraction(target: BufferedBucket, delaySeconds: number): Promise<void>
  enqueueDream(options?: DreamEnqueueOptions): Promise<DreamEnqueueResult>
  getDreamQueueSnapshot?(): DreamQueueSnapshot
  cancelDream?(): Promise<boolean>
  removeQueuedDream?(jobId: string): Promise<boolean>
  clearDreamQueue?(): Promise<number>
  triggerScheduledDreamProbe?(): Promise<number>
}

export async function startJobs(options: {
  connectionString: string
  db: Db
  masterKey: MasterKey | null
  logger?: ServerLogger | null | undefined
  dreamPollingIntervalSeconds?: number | undefined
}): Promise<Jobs & { stop: () => Promise<void> }> {
  const boss = new PgBoss({
    ...(await pgBossConnection(options.connectionString)),
    schema: 'pgboss',
    useListenNotify: true,
    max: 3,
    cronWorkerIntervalSeconds: 30,
  })
  boss.on('error', (err) => console.error('后台任务出错', err))
  await boss.start()

  // createQueue 遇已存在队列会跳过更新，启动时顺带 updateQueue 确保老库收敛到最新超时、重试与通知参数
  interface MutableQueueOptions {
    expireInSeconds?: number
    retryLimit?: number
    retryDelay?: number
    retryBackoff?: boolean
    notify?: boolean
  }
  const ensureQueue = async (
    name: string,
    queueOptions: MutableQueueOptions & { policy?: 'standard' | 'short' | 'singleton' | 'stately' },
  ) => {
    await boss.createQueue(name, queueOptions)
    const mutable: MutableQueueOptions = {}
    if (queueOptions.expireInSeconds !== undefined) {
      mutable.expireInSeconds = queueOptions.expireInSeconds
    }
    if (queueOptions.retryLimit !== undefined) mutable.retryLimit = queueOptions.retryLimit
    if (queueOptions.retryDelay !== undefined) mutable.retryDelay = queueOptions.retryDelay
    if (queueOptions.retryBackoff !== undefined) mutable.retryBackoff = queueOptions.retryBackoff
    if (queueOptions.notify !== undefined) mutable.notify = queueOptions.notify
    if (Object.keys(mutable).length > 0) {
      await boss.updateQueue(name, mutable)
    }
  }

  await ensureQueue(EMBED_ENTRY, {
    expireInSeconds: EMBED_EXPIRE_SECONDS,
    retryLimit: 5,
    retryDelay: DEFAULT_SEND_RETRY_DELAY_SECONDS,
    retryBackoff: true,
    notify: true,
  })
  await ensureQueue(EMBED_BACKFILL, {
    policy: 'singleton',
    expireInSeconds: 3600,
    retryLimit: 0,
    notify: true,
  })
  await ensureQueue(EXTRACT_EPISODE, {
    policy: 'stately',
    retryLimit: EXTRACT_EPISODE_RETRY_LIMIT,
    retryDelay: EXTRACT_EPISODE_RETRY_DELAY_SECONDS,
    retryBackoff: true,
    notify: true,
  })
  await ensureQueue(DREAM, {
    policy: 'singleton',
    expireInSeconds: DREAM_JOB_EXPIRE_SECONDS,
    retryLimit: 0,
    notify: true,
  })
  await ensureQueue(DREAM_CRON_QUEUE, {
    policy: 'singleton',
    expireInSeconds: 300,
    retryLimit: 0,
    notify: false,
  })
  await ensureQueue(CLEANUP_EXPIRED, {
    policy: 'singleton',
    expireInSeconds: 3600,
    retryLimit: 5,
    retryDelay: DEFAULT_SEND_RETRY_DELAY_SECONDS,
    retryBackoff: true,
    notify: false,
  })

  const send = (name: string, data: object, startAfter?: number): Promise<string | null> =>
    boss
      .send(name, data, {
        retryLimit: 5,
        retryDelay: DEFAULT_SEND_RETRY_DELAY_SECONDS,
        retryBackoff: true,
        ...(startAfter ? { startAfter } : {}),
      })
      .then(
        (id) => id,
        (err: unknown) => {
          console.error('任务入队失败', loggableError(err))
          return null
        },
      )

  let dreamRunning = false
  let activeDream: TrackedDreamTask | null = null
  let activePendingUntil = 0
  const dreamQueue: TrackedDreamTask[] = []
  let dreamProgress: DreamProgress | null = null
  let dreamAbortController: AbortController | null = null
  let dreamRunPromise: Promise<void> | null = null
  let dreamWorkerId: string | null = null
  const handledDreamIds = new Set<string>()
  const cancelledDreamIds = new Set<string>()

  let dreamLockTail: Promise<void> = Promise.resolve()
  const withDreamLock = <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = dreamLockTail
    let release!: () => void
    dreamLockTail = new Promise<void>((resolve) => {
      release = resolve
    })
    return prev.then(fn).finally(release)
  }

  const pruneStalePendingActive = () => {
    if (
      !dreamRunning &&
      activeDream !== null &&
      activePendingUntil > 0 &&
      Date.now() >= activePendingUntil &&
      dreamQueue.length === 0
    ) {
      activeDream = null
      activePendingUntil = 0
    }
  }

  const RECENT_BACKFILL_RUNS_LIMIT = 20
  let backfillRunning = false
  let backfillPendingId: string | null = null
  let backfillPendingUntil = 0
  let backfillAbortController: AbortController | null = null
  let backfillRunPromise: Promise<void> | null = null
  const handledBackfillIds = new Set<string>()
  const cancelledBackfillIds = new Set<string>()
  let backfillProgress: { processed: number; total: number; model: string | null } = {
    processed: 0,
    total: 0,
    model: null,
  }
  let backfillLast: {
    finishedAt: string | null
    outcome: 'ok' | 'cancelled' | 'failed' | null
    updatedCount: number
    error: string | null
  } = {
    finishedAt: null,
    outcome: null,
    updatedCount: 0,
    error: null,
  }
  const backfillRecentRuns: EmbeddingBackfillRunSummary[] = []

  const recordBackfillRun = (run: EmbeddingBackfillRunSummary) => {
    backfillLast = {
      finishedAt: run.finishedAt,
      outcome: run.outcome,
      updatedCount: run.updated,
      error: run.error,
    }
    backfillRecentRuns.unshift(run)
    if (backfillRecentRuns.length > RECENT_BACKFILL_RUNS_LIMIT) {
      backfillRecentRuns.length = RECENT_BACKFILL_RUNS_LIMIT
    }
  }

  const stopController = new AbortController()

  const trackIdSet = (set: Set<string>, id: string) => {
    set.add(id)
    if (set.size > 64) {
      const oldest = set.values().next().value
      if (oldest) set.delete(oldest)
    }
  }

  const waitBriefly = (promise: Promise<void> | null, ms = 500) =>
    promise
      ? Promise.race([
          promise.catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, ms)),
        ])
      : Promise.resolve()

  // 启动时从 pg-boss 恢复未开始执行的整理队列镜像，避免日常轮询反复扫描任务表
  const existingDreamJobs = await boss
    .findJobs<DreamJobData>(DREAM, { queued: true, limit: 100 })
    .catch(() => [])
  for (const job of existingDreamJobs) {
    if (job.state !== 'created' && job.state !== 'retry') continue
    const enqueuedAt =
      job.createdOn instanceof Date
        ? job.createdOn.toISOString()
        : new Date(job.createdOn).toISOString()
    const tracked = trackedTaskFromJobData(job.id, job.data, enqueuedAt)
    if (!activeDream) {
      activeDream = tracked
      activePendingUntil = Date.now() + DREAM_PENDING_WINDOW_MS
    } else {
      dreamQueue.push(tracked)
    }
  }

  const enqueueDreamInternal = (
    opts: DreamEnqueueOptions | undefined,
    trigger: DreamTrigger,
    guardOptions: { deferIfManualActive?: boolean } = {},
  ): Promise<DreamEnqueueResult> =>
    withDreamLock(async () => {
      const loc = opts?.locale ?? DEFAULT_LOCALE
      pruneStalePendingActive()
      if (
        guardOptions.deferIfManualActive &&
        (activeDream?.trigger === 'manual' || dreamQueue.some((item) => item.trigger === 'manual'))
      ) {
        return {
          started: false,
          status: 'rejected',
          position: 0,
          jobId: null,
          runId: null,
          reason: t(loc, 'agent.dream.queueDeferredByManual'),
        }
      }

      const mode: DreamMode =
        opts?.mode === 'tidy' || opts?.mode === 'cross_memory' ? opts.mode : 'standard'
      const params = normalizeDreamRunParams(
        trigger === 'scheduled' && opts ? { ...opts, forceRegenerate: undefined } : opts,
      )
      const signature = dreamTaskSignature({ mode, ...params })

      const existingTasks = activeDream ? [activeDream, ...dreamQueue] : dreamQueue
      const conflict = checkDreamEnqueueConflict(existingTasks, { mode, params, signature })
      if (conflict) {
        const reasonKey =
          conflict === 'covered_by_all'
            ? 'agent.dream.queueCoveredByAll'
            : 'agent.dream.queueDuplicate'
        return {
          started: false,
          status: 'rejected',
          position: 0,
          jobId: null,
          runId: null,
          reason: t(loc, reasonKey),
        }
      }

      const hasActive = activeDream !== null
      if (hasActive && dreamQueue.length >= DREAM_QUEUE_LIMIT) {
        return {
          started: false,
          status: 'rejected',
          position: 0,
          jobId: null,
          runId: null,
          reason: t(loc, 'agent.dream.queueFull', { limit: DREAM_QUEUE_LIMIT }),
        }
      }

      const targetCount = resolveDreamTargetCount(mode, params, opts?.targetCount)
      const data: DreamJobData = {
        trigger,
        mode,
        ...(opts?.isCatchup ? { isCatchup: true } : {}),
        ...(params?.scope !== undefined ? { scope: params.scope } : {}),
        ...(params?.limit !== undefined ? { limit: params.limit } : {}),
        ...(params?.all !== undefined ? { all: params.all } : {}),
        ...(params?.pinnedFirst !== undefined ? { pinnedFirst: params.pinnedFirst } : {}),
        ...(params?.targetShortIds?.length ? { targetShortIds: params.targetShortIds } : {}),
        ...(params?.forceRegenerate ? { forceRegenerate: true } : {}),
        ...(targetCount !== undefined ? { targetCount } : {}),
        ...(opts?.locale ? { locale: opts.locale } : {}),
      }

      let id: string | null = null
      try {
        id = await boss.send(DREAM, data, { singletonKey: DREAM_SINGLETON_KEY })
      } catch (err) {
        console.error('整理任务入队失败', loggableError(err))
      }

      if (id === null) {
        return {
          started: false,
          status: 'rejected',
          position: 0,
          jobId: null,
          runId: null,
          reason: t(loc, 'agent.dream.queueEnqueueFailed'),
        }
      }

      const tracked: TrackedDreamTask = {
        id,
        mode,
        trigger,
        ...(opts?.isCatchup ? { isCatchup: true } : {}),
        ...(params ? { params } : {}),
        ...(targetCount !== undefined ? { targetCount } : {}),
        enqueuedAt: new Date().toISOString(),
        signature,
      }

      let enqueueResult: DreamEnqueueResult
      if (!handledDreamIds.has(id)) {
        if (!hasActive) {
          activeDream = tracked
          activePendingUntil = Date.now() + DREAM_PENDING_WINDOW_MS
          enqueueResult = {
            started: true,
            status: 'started',
            position: 0,
            jobId: id,
            runId: id,
          }
        } else {
          dreamQueue.push(tracked)
          enqueueResult = {
            started: true,
            status: 'queued',
            position: dreamQueue.length,
            jobId: id,
            runId: id,
          }
        }
      } else {
        enqueueResult = {
          started: true,
          status: hasActive ? 'queued' : 'started',
          position: hasActive ? Math.max(1, dreamQueue.length) : 0,
          jobId: id,
          runId: id,
        }
      }
      if (opts?.onEnqueued) {
        try {
          await opts.onEnqueued(id)
        } catch (err) {
          console.error('整理任务入队回调失败', loggableError(err))
        }
      }
      return enqueueResult
    })

  // 独立周期探测：已有整理任务运行或排队时自动顺延至下一周期，避免定时任务插队或污染等待队列
  const runScheduledDreamProbe = async (): Promise<number> => {
    if (stopController.signal.aborted) return 0
    const busy = await withDreamLock(async () => {
      pruneStalePendingActive()
      return dreamRunning || activeDream !== null || dreamQueue.length > 0
    })
    if (busy) return 0

    const organizeEnabled = await isModelSlotEnabled(options.db, 'organize')
    if (!organizeEnabled) return 0

    const plans = await planScheduledDreamRuns(options.db)
    if (!plans.length) return 0

    let enqueued = 0
    for (const plan of plans) {
      if (stopController.signal.aborted) break
      const res = await enqueueDreamInternal(plan, 'scheduled', { deferIfManualActive: true })
      if (res.started) enqueued++
      else break
    }
    return enqueued
  }

  const getDreamQueueSnapshot = (): DreamQueueSnapshot => {
    pruneStalePendingActive()
    const running =
      dreamRunning ||
      (activeDream !== null &&
        (dreamQueue.length > 0 || activePendingUntil === 0 || Date.now() < activePendingUntil))
    return {
      running,
      activeJobId: running && activeDream ? activeDream.id : null,
      activeTask: running && activeDream ? toQueuedDreamTask(activeDream) : null,
      progress: dreamRunning ? dreamProgress : null,
      queued: dreamQueue.map(toQueuedDreamTask),
      queueLimit: DREAM_QUEUE_LIMIT,
    }
  }

  const jobsApi: Jobs = {
    enqueueEmbed: (entryId) => void send(EMBED_ENTRY, { entryId } satisfies EmbedJobTarget),
    enqueueBackfill: async (opts) => {
      if (backfillRunning || backfillPendingUntil > Date.now()) return false
      const id = await boss.send(EMBED_BACKFILL, {}, { singletonKey: 'embed-backfill' }).then(
        (jobId) => jobId,
        (err: unknown) => {
          console.error('向量补齐入队失败', loggableError(err))
          return null
        },
      )
      if (id !== null && !handledBackfillIds.has(id)) {
        backfillPendingId = id
        backfillPendingUntil = Date.now() + 15_000
        backfillProgress = {
          processed: 0,
          total: Math.max(0, opts?.total ?? 0),
          model: opts?.model ?? null,
        }
      }
      return id !== null
    },
    getEmbeddingBackfillState: () => {
      const running = backfillRunning || backfillPendingUntil > Date.now()
      return {
        running,
        processed: running ? backfillProgress.processed : 0,
        total: running ? backfillProgress.total : 0,
        model: running ? backfillProgress.model : null,
        lastFinishedAt: backfillLast.finishedAt,
        lastOutcome: backfillLast.outcome,
        lastUpdatedCount: backfillLast.updatedCount,
        lastError: backfillLast.error,
        recentRuns: [...backfillRecentRuns],
      }
    },
    cancelEmbeddingBackfill: async () => {
      if (backfillRunning && backfillAbortController) {
        backfillAbortController.abort('user_cancelled')
        await waitBriefly(backfillRunPromise)
        return true
      }
      if (backfillPendingId !== null && !handledBackfillIds.has(backfillPendingId)) {
        const pendingId = backfillPendingId
        const pendingTotal = backfillProgress.total
        const pendingModel = backfillProgress.model
        trackIdSet(cancelledBackfillIds, pendingId)
        backfillPendingId = null
        backfillPendingUntil = 0
        await boss.cancel(EMBED_BACKFILL, pendingId).catch(() => undefined)
        const nowIso = new Date().toISOString()
        recordBackfillRun({
          id: pendingId,
          outcome: 'cancelled',
          processed: 0,
          total: pendingTotal,
          updated: 0,
          model: pendingModel,
          error: null,
          startedAt: nowIso,
          finishedAt: nowIso,
        })
        return true
      }
      return false
    },
    enqueueExtraction: async (target, delaySeconds) => {
      try {
        await boss.upsert(EXTRACT_EPISODE, target, {
          singletonKey: extractionSingletonKey(target),
          startAfter: delaySeconds,
          retryLimit: EXTRACT_EPISODE_RETRY_LIMIT,
          retryDelay: EXTRACT_EPISODE_RETRY_DELAY_SECONDS,
          retryBackoff: true,
        })
      } catch (err) {
        console.error('摘要抽取入队失败', loggableError(err))
      }
    },
    enqueueDream: (opts) => enqueueDreamInternal(opts, 'manual'),
    getDreamQueueSnapshot,
    cancelDream: async () => {
      const outcome = await withDreamLock(async () => {
        if (dreamRunning && dreamAbortController) {
          dreamAbortController.abort('user_cancelled')
          return { cancelled: true, runPromise: dreamRunPromise }
        }
        pruneStalePendingActive()
        if (activeDream !== null && !dreamRunning && !handledDreamIds.has(activeDream.id)) {
          const pending = activeDream
          trackIdSet(cancelledDreamIds, pending.id)
          const next = dreamQueue.shift() ?? null
          activeDream = next
          activePendingUntil = next ? Date.now() + DREAM_PENDING_WINDOW_MS : 0
          await boss.cancel(DREAM, pending.id).catch(() => undefined)
          await clearDreamRunRetriedBy(options.db, [pending.id]).catch(() => undefined)
          if (next && !stopController.signal.aborted && dreamWorkerId) {
            boss.notifyWorker(dreamWorkerId)
          }
          await recordDreamRun(options.db, {
            id: pending.id,
            trigger: pending.trigger,
            mode: pending.mode,
            outcome: 'cancelled',
            considered: 0,
            suggested: 0,
            error: null,
            abortedReason: t(await safeLoadInstanceLocale(options.db), 'agent.dream.manualCancel'),
            ...(pending.params ? { params: pending.params } : {}),
            createdAt: new Date().toISOString(),
          }).catch(() => undefined)
          return { cancelled: true, runPromise: null }
        }
        return { cancelled: false, runPromise: null }
      })
      if (outcome.runPromise) {
        await waitBriefly(outcome.runPromise)
      }
      return outcome.cancelled
    },
    removeQueuedDream: (jobId) =>
      withDreamLock(async () => {
        const idx = dreamQueue.findIndex((item) => item.id === jobId)
        if (idx === -1) return false
        const [removed] = dreamQueue.splice(idx, 1)
        trackIdSet(cancelledDreamIds, removed!.id)
        await boss.cancel(DREAM, removed!.id).catch(() => undefined)
        await clearDreamRunRetriedBy(options.db, [removed!.id]).catch(() => undefined)
        return true
      }),
    clearDreamQueue: () =>
      withDreamLock(async () => {
        if (!dreamQueue.length) return 0
        const removedItems = dreamQueue.splice(0, dreamQueue.length)
        const ids = removedItems.map((item) => item.id)
        for (const id of ids) trackIdSet(cancelledDreamIds, id)
        await boss.cancel(DREAM, ids).catch(() => undefined)
        await clearDreamRunRetriedBy(options.db, ids).catch(() => undefined)
        return ids.length
      }),
    triggerScheduledDreamProbe: runScheduledDreamProbe,
  }

  const entryService = new EntryService(options.db, options.masterKey, jobsApi)

  await boss.work<EmbedJobTarget>(
    EMBED_ENTRY,
    { batchSize: EMBED_BATCH, burstWhenBatchFull: true },
    async (batch) => {
      await runEmbedBatch(
        options.db,
        options.masterKey,
        batch.map((job) => job.data),
        stopController.signal,
        batch[0]?.id,
      )
    },
  )

  await boss.work(EMBED_BACKFILL, async ([job]) => {
    if (!job) return
    trackIdSet(handledBackfillIds, job.id)
    if (cancelledBackfillIds.delete(job.id)) return
    if (backfillPendingId === job.id || backfillPendingId === null) {
      backfillPendingId = null
      backfillPendingUntil = 0
    }
    const runAbort = new AbortController()
    backfillAbortController = runAbort
    const combinedSignal = AbortSignal.any([stopController.signal, runAbort.signal])
    backfillRunning = true
    backfillProgress = {
      processed: 0,
      total: backfillProgress.total,
      model: backfillProgress.model,
    }
    let reportedProgress = false
    const startedAt = new Date().toISOString()
    const run = (async () => {
      try {
        const updated = await runBackfillEmbeddings(
          options.db,
          options.masterKey,
          combinedSignal,
          (progress) => {
            reportedProgress = true
            backfillProgress = progress
          },
          job.id,
        )
        if (updated > 0) console.log(`向量补齐完成：更新 ${updated} 条`)
        recordBackfillRun({
          id: job.id,
          outcome: runAbort.signal.aborted ? 'cancelled' : 'ok',
          processed: reportedProgress ? backfillProgress.processed : updated,
          total: reportedProgress ? backfillProgress.total : updated,
          updated,
          model: backfillProgress.model,
          error: null,
          startedAt,
          finishedAt: new Date().toISOString(),
        })
      } catch (err) {
        if (runAbort.signal.aborted) {
          recordBackfillRun({
            id: job.id,
            outcome: 'cancelled',
            processed: reportedProgress ? backfillProgress.processed : 0,
            total: reportedProgress ? backfillProgress.total : 0,
            updated: reportedProgress ? backfillProgress.processed : 0,
            model: backfillProgress.model,
            error: null,
            startedAt,
            finishedAt: new Date().toISOString(),
          })
        } else {
          const message = err instanceof Error ? err.message : String(err)
          console.error('向量补齐失败', loggableError(err))
          recordBackfillRun({
            id: job.id,
            outcome: 'failed',
            processed: reportedProgress ? backfillProgress.processed : 0,
            total: reportedProgress ? backfillProgress.total : 0,
            updated: reportedProgress ? backfillProgress.processed : 0,
            model: backfillProgress.model,
            error: message.slice(0, 300),
            startedAt,
            finishedAt: new Date().toISOString(),
          })
        }
      } finally {
        backfillRunning = false
        backfillAbortController = null
        backfillRunPromise = null
        backfillPendingId = null
        backfillPendingUntil = 0
      }
    })()
    backfillRunPromise = run
    await run
  })

  let extractWorkerId: string | null = null
  extractWorkerId = await boss.work<BufferedBucket>(EXTRACT_EPISODE, async (batch) => {
    for (const job of batch) {
      if (stopController.signal.aborted) break
      await extractEpisodeBatch(
        options.db,
        options.masterKey,
        entryService,
        job.data,
        stopController.signal,
        job.id,
      )
    }
    if (!stopController.signal.aborted && batch.length > 0 && extractWorkerId) {
      boss.notifyWorker(extractWorkerId)
    }
  })

  dreamWorkerId = await boss.work<DreamJobData>(
    DREAM,
    options.dreamPollingIntervalSeconds !== undefined
      ? {
          pollingIntervalSeconds: options.dreamPollingIntervalSeconds,
          notifyPollingIntervalSeconds: options.dreamPollingIntervalSeconds,
        }
      : { pollingIntervalSeconds: 1 },
    async ([job]) => {
      if (!job) return
      const claimed = await withDreamLock(async () => {
        trackIdSet(handledDreamIds, job.id)
        if (cancelledDreamIds.delete(job.id)) {
          if (activeDream?.id === job.id) {
            const next = dreamQueue.shift() ?? null
            activeDream = next
            activePendingUntil = next ? Date.now() + DREAM_PENDING_WINDOW_MS : 0
          }
          if (
            (activeDream !== null || dreamQueue.length > 0) &&
            !stopController.signal.aborted &&
            dreamWorkerId
          ) {
            boss.notifyWorker(dreamWorkerId)
          }
          return null
        }

        let task: TrackedDreamTask
        if (activeDream?.id === job.id) {
          task = activeDream
        } else {
          if (
            activeDream !== null &&
            !handledDreamIds.has(activeDream.id) &&
            !cancelledDreamIds.has(activeDream.id) &&
            !dreamQueue.some((item) => item.id === activeDream!.id)
          ) {
            dreamQueue.unshift(activeDream)
          }
          const nextIdx = dreamQueue.findIndex((item) => item.id === job.id)
          if (nextIdx >= 0) {
            task = dreamQueue.splice(nextIdx, 1)[0]!
          } else {
            task = trackedTaskFromJobData(job.id, job.data, new Date().toISOString())
          }
          activeDream = task
        }
        activePendingUntil = 0
        dreamRunning = true
        dreamProgress = null
        const runAbort = new AbortController()
        dreamAbortController = runAbort
        return { task, runAbort }
      })

      if (!claimed) return

      const { task, runAbort } = claimed
      const expireTimer = setTimeout(() => {
        runAbort.abort(new DOMException('整理任务执行超时', 'TimeoutError'))
      }, DREAM_JOB_EXPIRE_SECONDS * 1000)
      expireTimer.unref?.()
      const combinedSignal = AbortSignal.any([stopController.signal, runAbort.signal])
      let fatalReason: string | null = null
      const dreamLocale = job.data?.locale ?? (await safeLoadInstanceLocale(options.db))
      const onProgress = (progress: DreamProgress) => {
        dreamProgress = progress
      }
      const fallbackFatal = () => t(dreamLocale, 'agent.dream.upstreamUnavailable')

      const run = (async () => {
        try {
          const result = await runDream(options.db, options.masterKey, {
            runId: job.id,
            jobId: job.id,
            trigger: task.trigger,
            mode: task.mode,
            ...(task.isCatchup ? { isCatchup: true } : {}),
            locale: dreamLocale,
            scope: task.params?.scope,
            limit: task.params?.limit,
            all: task.params?.all,
            pinnedFirst: task.params?.pinnedFirst,
            targetShortIds: task.params?.targetShortIds,
            forceRegenerate: task.trigger === 'manual' && task.params?.forceRegenerate === true,
            signal: combinedSignal,
            onProgress,
          })
          if (result.outcome === 'failed' || result.outcome === 'partial') {
            console.error('记忆整理出错', result.error)
          }
          if (result.fatalAbort) {
            fatalReason = result.abortedReason ?? result.error ?? fallbackFatal()
          }
        } finally {
          clearTimeout(expireTimer)
          await withDreamLock(async () => {
            dreamAbortController = null
            dreamRunPromise = null
            dreamRunning = false
            dreamProgress = null

            if (fatalReason && dreamQueue.length > 0) {
              const abortedItems = dreamQueue.splice(0, dreamQueue.length)
              const ids = abortedItems.map((item) => item.id)
              for (const id of ids) trackIdSet(cancelledDreamIds, id)
              await boss.cancel(DREAM, ids).catch(() => undefined)
              await clearDreamRunRetriedBy(options.db, ids).catch(() => undefined)
              const nowIso = new Date().toISOString()
              const abortText = t(dreamLocale, 'agent.dream.queueAbortedByUpstream', {
                reason: fatalReason,
              }).slice(0, 300)
              const abortedSummaries = abortedItems.map((item) => ({
                id: item.id,
                trigger: item.trigger,
                mode: item.mode,
                outcome: 'cancelled' as const,
                considered: 0,
                suggested: 0,
                error: null,
                abortedReason: abortText,
                ...(item.params ? { params: item.params } : {}),
                createdAt: nowIso,
              }))
              await recordDreamRuns(options.db, abortedSummaries, {
                preserveLastOutcome: true,
              }).catch(() => undefined)
              console.error(
                `整理队列触发上游故障熔断，已中止剩余 ${abortedItems.length} 项等待任务：${fatalReason}`,
              )
              activeDream = null
              activePendingUntil = 0
              return
            }

            if (activeDream?.id === job.id) {
              if (!stopController.signal.aborted && dreamQueue.length > 0) {
                activeDream = dreamQueue.shift()!
                activePendingUntil = Date.now() + DREAM_PENDING_WINDOW_MS
                if (dreamWorkerId) boss.notifyWorker(dreamWorkerId)
              } else {
                activeDream = null
                activePendingUntil = 0
              }
            }
          })
        }
      })()
      dreamRunPromise = run
      await run
    },
  )

  await boss.work(DREAM_CRON_QUEUE, { pollingIntervalSeconds: 60 }, async () => {
    await runScheduledDreamProbe()
  })

  await boss.work(CLEANUP_EXPIRED, { pollingIntervalSeconds: 60 }, async () => {
    await runScheduledCleanup(
      options.db,
      jobsApi.enqueueExtraction,
      options.logger,
      stopController.signal,
    )
  })

  // 清除旧版直接挂在 dream 队列上的定时计划，改由独立的轻量探测队列按需入队
  await boss.unschedule(DREAM).catch(() => undefined)
  await boss.schedule(DREAM_CRON_QUEUE, DREAM_CRON, {})
  await boss.schedule(CLEANUP_EXPIRED, CLEANUP_CRON)

  return {
    ...jobsApi,
    stop: async () => {
      stopController.abort()
      await boss.stop({ graceful: true })
    },
  }
}
