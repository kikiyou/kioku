import {
  doesDreamTaskCover,
  dreamTaskSignature,
  normalizeShortId,
  type DreamFailedItem,
  type DreamMode,
  type DreamOutcome,
  type DreamRunParams,
  type DreamRunSummary,
  type DreamState,
  type EmbeddingBackfillRunSummary,
  type EmbeddingBackfillState,
} from '@kioku/contracts'

import type { InjectionKey } from 'vue'

import { t } from './i18n'
import { icons } from './icons'
import { dreamModeLabels } from './labels'

export const OPEN_BACKGROUND_TASKS: InjectionKey<() => void> = Symbol('open-background-tasks')

export const TASK_HISTORY_LIMIT = 20
export const CASCADE_ABORT_REASON_PREFIX = '因前序任务触发上游故障已中止'
const CASCADE_ABORT_PREFIXES = [
  CASCADE_ABORT_REASON_PREFIX,
  '因前序任務觸發上游故障已中止',
  'Aborted due to upstream failure',
  'Cancelled due to upstream failure',
] as const
const DISMISSED_ISSUES_LIMIT = 60

export type TaskSource = 'dream' | 'backfill'

export interface TaskHistoryItem {
  key: string
  id: string
  source: TaskSource
  mode?: DreamMode
  title: string
  icon: string
  trigger: 'manual' | 'scheduled'
  outcome: DreamOutcome
  summary: string
  error: string | null
  errorDetail?: string | null
  failedItems?: DreamFailedItem[]
  params?: DreamRunParams
  abortedReason?: string | null
  considered?: number
  retriedByRunId?: string | null
  supersededByRunId?: string | null
  finishedAt: string
  routeTarget: 'inbox' | 'models' | null
}

export interface TaskIssueGroup {
  groupKey: string
  latest: TaskHistoryItem
  items: TaskHistoryItem[]
  count: number
  firstFinishedAt: string
  keys: string[]
}

export type IssueRetryConflictState = 'running' | 'queued' | null

export function isTaskIssueOutcome(outcome: DreamOutcome): boolean {
  return outcome === 'failed' || outcome === 'partial'
}

export function isActiveTaskIssue(
  item: Pick<TaskHistoryItem, 'key' | 'outcome' | 'retriedByRunId' | 'supersededByRunId'>,
  dismissedKeys?: ReadonlySet<string>,
): boolean {
  if (!isTaskIssueOutcome(item.outcome)) return false
  if (item.retriedByRunId || item.supersededByRunId) return false
  if (dismissedKeys?.has(item.key)) return false
  return true
}

export function taskIssueGroupKey(
  item: Pick<
    TaskHistoryItem,
    'id' | 'source' | 'mode' | 'outcome' | 'params' | 'failedItems' | 'abortedReason'
  >,
): string {
  if (item.source === 'backfill') return 'backfill'
  const base = dreamTaskSignature({
    mode: item.mode ?? 'standard',
    ...item.params,
    forceRegenerate: Boolean(item.params?.forceRegenerate),
  })
  if (item.outcome === 'partial') {
    if (item.abortedReason) return `dream:partial-aborted:${item.id}`
    if (item.failedItems?.length) {
      const failedIds = [
        ...new Set(item.failedItems.map((entry) => normalizeShortId(entry.shortId))),
      ].sort()
      return `dream:partial:${base}|failed=${failedIds.join(',')}`
    }
    return `dream:partial:${base}`
  }
  return `dream:full:${base}`
}

export function groupTaskIssues(issues: readonly TaskHistoryItem[]): TaskIssueGroup[] {
  const byKey = new Map<string, TaskHistoryItem[]>()
  for (const item of issues) {
    const groupKey = taskIssueGroupKey(item)
    const list = byKey.get(groupKey)
    if (list) list.push(item)
    else byKey.set(groupKey, [item])
  }
  const groups: TaskIssueGroup[] = []
  for (const [groupKey, items] of byKey) {
    const latest = items[0]!
    const oldest = items[items.length - 1]!
    groups.push({
      groupKey,
      latest,
      items,
      count: items.length,
      firstFinishedAt: oldest.finishedAt,
      keys: items.map((i) => i.key),
    })
  }
  return groups
}

function resolveRetryParamsForItem(
  item: Pick<TaskHistoryItem, 'mode' | 'outcome' | 'trigger' | 'params' | 'failedItems'>,
  scope?: 'failed_only' | 'full',
): DreamRunParams | undefined {
  const mode: DreamMode = item.mode ?? 'standard'
  const failedShortIds = [
    ...new Set((item.failedItems ?? []).map((entry) => normalizeShortId(entry.shortId))),
  ]
  const effectiveScope =
    scope ?? (item.outcome === 'partial' && failedShortIds.length > 0 ? 'failed_only' : 'full')
  if (effectiveScope === 'failed_only' && failedShortIds.length > 0) {
    return {
      targetShortIds: failedShortIds,
      ...(mode === 'tidy' && item.params?.pinnedFirst !== undefined
        ? { pinnedFirst: item.params.pinnedFirst }
        : {}),
      ...(item.trigger === 'manual' && item.params?.forceRegenerate
        ? { forceRegenerate: true }
        : {}),
    }
  }
  if (item.params) return item.params
  if (mode === 'cross_memory') return { scope: 'full_corpus' }
  if (mode === 'tidy') return { limit: item.trigger === 'scheduled' ? 20 : 10, pinnedFirst: true }
  return undefined
}

export function resolveIssueRetryConflict(
  dreamState: DreamState | null,
  item: Pick<TaskHistoryItem, 'source' | 'mode' | 'outcome' | 'trigger' | 'params' | 'failedItems'>,
  scope?: 'failed_only' | 'full',
): IssueRetryConflictState {
  if (!dreamState || item.source !== 'dream') return null
  const mode: DreamMode = item.mode ?? 'standard'
  const params = resolveRetryParamsForItem(item, scope)
  const retrySig = dreamTaskSignature({ mode, ...params })
  const matches = (task: { mode: DreamMode; params?: DreamRunParams | undefined }) =>
    dreamTaskSignature({ mode: task.mode, ...task.params }) === retrySig ||
    doesDreamTaskCover(task, { mode, params })

  if (dreamState.running) {
    if (dreamState.activeTask && matches(dreamState.activeTask)) return 'running'
    if (
      !dreamState.activeTask &&
      dreamState.progress &&
      matches({ mode: dreamState.progress.mode })
    )
      return 'running'
  }
  for (const queued of dreamState.queued ?? []) {
    if (matches(queued)) return 'queued'
  }
  return null
}

export function parseDismissedIssueKeys(raw: string | null): Set<string> {
  if (!raw) return new Set()
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    const keys = parsed.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0,
    )
    return new Set(keys.slice(-DISMISSED_ISSUES_LIMIT))
  } catch {
    return new Set()
  }
}

export function serializeDismissedIssueKeys(
  keys: ReadonlySet<string> | readonly string[],
): string | null {
  const list = [...new Set([...keys].filter((item) => item.trim().length > 0))].slice(
    -DISMISSED_ISSUES_LIMIT,
  )
  return list.length > 0 ? JSON.stringify(list) : null
}

export function splitTaskHistory(
  items: readonly TaskHistoryItem[],
  dismissedKeys?: ReadonlySet<string>,
): { issues: TaskHistoryItem[]; issueGroups: TaskIssueGroup[]; recent: TaskHistoryItem[] } {
  const issues: TaskHistoryItem[] = []
  const recent: TaskHistoryItem[] = []
  for (const item of items) {
    if (isActiveTaskIssue(item, dismissedKeys)) issues.push(item)
    else recent.push(item)
  }
  return { issues, issueGroups: groupTaskIssues(issues), recent }
}

const PLAIN_CANCEL_REASON = /^(?:已(?:手动|手動)?取消|(?:manually )?cancell?ed)$/i

export function isPlainCancelReason(reason: string | null | undefined): boolean {
  return Boolean(reason && PLAIN_CANCEL_REASON.test(reason.trim()))
}

export function isCascadeAbortedRun(
  run: Pick<DreamRunSummary, 'outcome' | 'abortedReason'>,
): boolean {
  const reason = run.abortedReason
  return (
    run.outcome === 'cancelled' &&
    Boolean(reason && CASCADE_ABORT_PREFIXES.some((prefix) => reason.startsWith(prefix)))
  )
}

// 按时间先后提取位于 lastSeenRunId 之后的新增完成记录；当游标滑出保留窗口或无游标时退回时间水位防历史导入轰炸
export function collectNewDreamRuns(
  recentRuns: readonly DreamRunSummary[],
  lastSeenRunId: string | null,
  lastSeenAt: string | null = null,
): DreamRunSummary[] {
  if (!recentRuns.length) return []
  if (lastSeenRunId) {
    const idx = recentRuns.findIndex((run) => run.id === lastSeenRunId)
    if (idx === 0) return []
    if (idx > 0) return recentRuns.slice(0, idx).reverse()
  }
  const filtered = lastSeenAt
    ? recentRuns.filter((run) => isAfterWatermark(run.createdAt, lastSeenAt))
    : recentRuns
  return [...filtered].reverse()
}

export function formatDreamTaskScope(
  mode: DreamMode,
  params?: DreamRunParams,
  targetCount?: number,
): string {
  const targeted = params?.targetShortIds?.length ?? 0
  if (targeted > 0) return t('taskCenter.scope.targetedRetry', { count: targeted })
  if (mode === 'tidy') {
    if (params?.all) return t('taskCenter.scope.tidyAll')
    const count = params?.limit ?? targetCount
    if (count && count > 0) {
      return params?.pinnedFirst === false
        ? t('taskCenter.scope.tidyBatch', { count })
        : t('taskCenter.scope.tidyBatchPinnedFirst', { count })
    }
    return t('taskCenter.scope.tidyDefault')
  }
  if (mode === 'cross_memory') {
    return params?.scope === 'incremental'
      ? t('taskCenter.scope.crossIncremental')
      : t('taskCenter.scope.crossFull')
  }
  if (params?.all) return t('taskCenter.scope.standardAll')
  const count = params?.limit ?? targetCount
  if (count && count > 0) return t('taskCenter.scope.standardBatch', { count })
  return t('taskCenter.scope.standard')
}

function dreamIconFor(mode: DreamMode | undefined): string {
  if (mode === 'tidy') return icons.tidy
  if (mode === 'cross_memory') return icons.links
  return icons.sparkles
}

function resolveDreamErrorDetail(run: DreamState['recentRuns'][number]): string | null {
  const rawError = run.error?.trim()
  if (rawError) return rawError
  const firstFailed = run.failedItems?.find((item) => item.reason.trim().length > 0)
  if (firstFailed) {
    const label = firstFailed.title.trim() || firstFailed.shortId
    return t('taskCenter.failedItemDetail', { label, reason: firstFailed.reason.trim() })
  }
  if (isTaskIssueOutcome(run.outcome)) {
    return run.abortedReason?.trim() || null
  }
  return null
}

function summarizeDreamRun(run: DreamState['recentRuns'][number]): string {
  if (run.outcome === 'failed') {
    return resolveDreamErrorDetail(run) || t('taskCenter.dream.failedDefault')
  }
  if (run.outcome === 'cancelled') {
    if (run.suggested > 0) {
      return t('taskCenter.dream.cancelledWithSuggestions', { count: run.suggested })
    }
    const reason = run.abortedReason?.trim()
    return !reason || isPlainCancelReason(reason) ? t('taskCenter.dream.cancelled') : reason
  }
  if (run.outcome === 'skipped') {
    return run.error?.trim() || t('taskCenter.dream.skippedDefault')
  }
  const bits: string[] = []
  if (run.considered > 0) bits.push(t('taskCenter.dream.considered', { count: run.considered }))
  if (run.suggested > 0) bits.push(t('taskCenter.dream.suggested', { count: run.suggested }))
  else bits.push(t('taskCenter.dream.noNewSuggestions'))
  if (run.failedItems?.length) {
    bits.push(t('taskCenter.dream.failedItems', { count: run.failedItems.length }))
  }
  return bits.join(' · ')
}

function summarizeBackfillRun(run: EmbeddingBackfillRunSummary): string {
  if (run.outcome === 'failed') {
    return run.error?.trim() || t('taskCenter.backfill.failedDefault')
  }
  if (run.outcome === 'cancelled') {
    return run.updated > 0
      ? t('taskCenter.backfill.cancelledWithUpdated', { count: run.updated })
      : t('taskCenter.dream.cancelled')
  }
  if (run.updated > 0) {
    return run.model
      ? t('taskCenter.backfill.updatedWithModel', { count: run.updated, model: run.model })
      : t('taskCenter.backfill.updated', { count: run.updated })
  }
  return t('taskCenter.backfill.upToDate')
}

function timestampMs(iso: string | null | undefined): number {
  if (!iso) return 0
  const parsed = Date.parse(iso)
  return Number.isFinite(parsed) ? parsed : 0
}

export function isAfterWatermark(iso: string, watermark: string | null): boolean {
  if (!watermark) return true
  const markMs = timestampMs(watermark)
  if (markMs <= 0) return true
  const itemMs = timestampMs(iso)
  if (itemMs <= 0) return false
  return itemMs > markMs
}

export function mergeTaskHistory(
  dreamState: DreamState | null,
  embeddingBackfill: EmbeddingBackfillState | null,
  limit = TASK_HISTORY_LIMIT,
): TaskHistoryItem[] {
  const seen = new Set<string>()
  const merged: TaskHistoryItem[] = []

  const dreamRuns = dreamState?.recentRuns
  if (dreamRuns && dreamRuns.length > 0) {
    for (const run of dreamRuns) {
      const key = `dream:${run.id}`
      if (seen.has(key)) continue
      seen.add(key)
      const mode = run.mode ?? 'standard'
      merged.push({
        key,
        id: run.id,
        source: 'dream',
        mode,
        title: dreamModeLabels[mode],
        icon: dreamIconFor(mode),
        trigger: run.trigger,
        outcome: run.outcome,
        summary: summarizeDreamRun(run),
        error: run.error,
        errorDetail: resolveDreamErrorDetail(run),
        ...(run.failedItems?.length ? { failedItems: run.failedItems } : {}),
        ...(run.params ? { params: run.params } : {}),
        ...(run.abortedReason !== undefined ? { abortedReason: run.abortedReason } : {}),
        considered: run.considered,
        ...(run.retriedByRunId ? { retriedByRunId: run.retriedByRunId } : {}),
        finishedAt: run.createdAt,
        routeTarget: run.suggested > 0 || isTaskIssueOutcome(run.outcome) ? 'inbox' : null,
      })
    }
  } else if (dreamState?.lastRunAt && dreamState.lastOutcome) {
    const fallback: DreamState['recentRuns'][number] = {
      id: dreamState.lastRunAt,
      trigger: 'manual',
      mode: 'standard',
      outcome: dreamState.lastOutcome,
      considered: 0,
      suggested: 0,
      error: dreamState.lastError,
      createdAt: dreamState.lastRunAt,
    }
    const key = `dream:${fallback.id}`
    if (!seen.has(key)) {
      seen.add(key)
      merged.push({
        key,
        id: fallback.id,
        source: 'dream',
        mode: 'standard',
        title: t('taskCenter.dream.fallbackTitle'),
        icon: icons.sparkles,
        trigger: fallback.trigger,
        outcome: fallback.outcome,
        summary:
          fallback.outcome === 'partial'
            ? t('taskCenter.dream.fallbackPartial')
            : fallback.outcome === 'ok'
              ? t('taskCenter.dream.fallbackOk')
              : summarizeDreamRun(fallback),
        error: fallback.error,
        errorDetail: resolveDreamErrorDetail(fallback),
        finishedAt: fallback.createdAt,
        routeTarget: isTaskIssueOutcome(fallback.outcome) ? 'inbox' : null,
      })
    }
  }

  const backfillRuns = embeddingBackfill?.recentRuns
  if (backfillRuns && backfillRuns.length > 0) {
    for (const run of backfillRuns) {
      const key = `backfill:${run.id}`
      if (seen.has(key)) continue
      seen.add(key)
      merged.push({
        key,
        id: run.id,
        source: 'backfill',
        title: t('taskCenter.backfill.title'),
        icon: icons.database,
        trigger: 'manual',
        outcome: run.outcome,
        summary: summarizeBackfillRun(run),
        error: run.error,
        errorDetail: run.error?.trim() || null,
        finishedAt: run.finishedAt,
        routeTarget: run.outcome === 'failed' ? 'models' : null,
      })
    }
  } else if (embeddingBackfill?.lastFinishedAt && embeddingBackfill.lastOutcome) {
    const fallback: EmbeddingBackfillRunSummary = {
      id: embeddingBackfill.lastFinishedAt,
      outcome: embeddingBackfill.lastOutcome,
      processed: embeddingBackfill.lastUpdatedCount,
      total: embeddingBackfill.lastUpdatedCount,
      updated: embeddingBackfill.lastUpdatedCount,
      model: embeddingBackfill.model,
      error: embeddingBackfill.lastError,
      startedAt: embeddingBackfill.lastFinishedAt,
      finishedAt: embeddingBackfill.lastFinishedAt,
    }
    const key = `backfill:${fallback.id}`
    if (!seen.has(key)) {
      seen.add(key)
      merged.push({
        key,
        id: fallback.id,
        source: 'backfill',
        title: t('taskCenter.backfill.title'),
        icon: icons.database,
        trigger: 'manual',
        outcome: fallback.outcome,
        summary: summarizeBackfillRun(fallback),
        error: fallback.error,
        errorDetail: fallback.error?.trim() || null,
        finishedAt: fallback.finishedAt,
        routeTarget: fallback.outcome === 'failed' ? 'models' : null,
      })
    }
  }

  merged.sort((a, b) => {
    const diff = timestampMs(b.finishedAt) - timestampMs(a.finishedAt)
    if (diff !== 0) return diff
    return b.finishedAt.localeCompare(a.finishedAt)
  })

  // 结合较新有效完成记录派生已恢复标记，确保升级前已滞留的历史失败项在同类成功后自动退出异常置顶
  const dreamRecoveries: TaskHistoryItem[] = []
  let latestBackfillOkId: string | null = null
  for (const item of merged) {
    if (item.source === 'backfill') {
      if (item.outcome === 'ok' && !latestBackfillOkId) {
        latestBackfillOkId = item.id
      } else if (isTaskIssueOutcome(item.outcome) && latestBackfillOkId) {
        item.supersededByRunId = latestBackfillOkId
      }
      continue
    }
    if (isTaskIssueOutcome(item.outcome) && !item.retriedByRunId) {
      const covering = dreamRecoveries.find((rec) => doesDreamTaskCover(rec, item))
      if (covering) item.supersededByRunId = covering.id
    }
    const isEffectiveDreamRecovery =
      item.outcome === 'ok' ||
      (item.outcome === 'skipped' && !item.error && !item.params?.targetShortIds?.length)
    if (isEffectiveDreamRecovery) {
      dreamRecoveries.push(item)
    }
  }

  return merged.slice(0, limit)
}

export function filterVisibleHistory(
  items: readonly TaskHistoryItem[],
  clearedBefore: string | null,
): TaskHistoryItem[] {
  if (!clearedBefore) return [...items]
  return items.filter((item) => isAfterWatermark(item.finishedAt, clearedBefore))
}

export function latestFailedTimestamp(
  items: readonly TaskHistoryItem[],
  dismissedKeys?: ReadonlySet<string>,
): string | null {
  for (const item of items) {
    if (isActiveTaskIssue(item, dismissedKeys)) return item.finishedAt
  }
  return null
}

// 定位整理页最近一条真实的失败/部分失败记录，跳过因前序上游故障熔断而压在头部的联动取消记录
export function findLatestInboxFailureRun(dreamState: DreamState | null): DreamRunSummary | null {
  if (!dreamState) return null
  if (dreamState.lastOutcome !== 'failed' && dreamState.lastOutcome !== 'partial') return null
  for (const run of dreamState.recentRuns) {
    if (isCascadeAbortedRun(run)) continue
    return isTaskIssueOutcome(run.outcome) ? run : null
  }
  return null
}

export function latestInboxFailureTimestamp(dreamState: DreamState | null): string | null {
  if (!dreamState) return null
  const failureRun = findLatestInboxFailureRun(dreamState)
  return (
    failureRun?.createdAt ?? dreamState.recentRuns[0]?.createdAt ?? dreamState.lastRunAt ?? null
  )
}

export function shouldShowInboxFailureBanner(
  dreamState: DreamState | null,
  dismissedAt: string | null,
  clearedBefore: string | null,
): boolean {
  if (!dreamState || dreamState.running) return false
  if (dreamState.lastOutcome !== 'failed' && dreamState.lastOutcome !== 'partial') return false
  const failureRun = findLatestInboxFailureRun(dreamState)
  if (dreamState.recentRuns.length > 0 && !failureRun) return false
  if (failureRun?.retriedByRunId) return false
  const hasFailedItems = (failureRun?.failedItems?.length ?? 0) > 0
  const hasError = Boolean(failureRun?.error || dreamState.lastError)
  if (!hasFailedItems && !hasError) return false

  const failureAt = latestInboxFailureTimestamp(dreamState)
  if (!failureAt) return true
  if (dismissedAt && !isAfterWatermark(failureAt, dismissedAt)) return false
  if (clearedBefore && !isAfterWatermark(failureAt, clearedBefore)) return false
  return true
}

// 汇总当前全部运行中任务的归一化进度；准备阶段总数未知时返回 null 以便渲染旋转弧
export function computeOverallProgress(
  dreamState: DreamState | null,
  embeddingBackfill: EmbeddingBackfillState | null,
): number | null {
  const fractions: number[] = []
  if (dreamState?.running) {
    const p = dreamState.progress
    if (p && p.total > 0) {
      fractions.push(Math.min(1, Math.max(0, p.processed / p.total)))
    }
  }
  if (embeddingBackfill?.running && embeddingBackfill.total > 0) {
    fractions.push(Math.min(1, Math.max(0, embeddingBackfill.processed / embeddingBackfill.total)))
  }
  if (fractions.length === 0) return null
  const avg = fractions.reduce((acc, value) => acc + value, 0) / fractions.length
  const pct = Math.round(avg * 100)
  return Math.max(5, Math.min(100, pct))
}
