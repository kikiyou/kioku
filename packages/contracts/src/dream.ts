import { z } from 'zod'

import {
  ArchivedHistoryNote,
  BootMode,
  CaptureIntegrity,
  ChangeSummary,
  Disclosure,
  EntryContent,
  EntryDetailResponse,
  EntryKind,
  EntrySummary,
  EntryTitle,
  SceneSlugList,
  TopicList,
} from './entries'
import { HygieneSweepFixKind } from './hygiene'
import { normalizeShortId, ShortId } from './links'
import { ReasoningEffort } from './settings'

export const DREAM_KINDS = [
  'distill_episode',
  'merge_duplicates',
  'mark_stale',
  'update',
  'tidy',
  'link_entries',
  'adjust_boot_mode',
] as const
export const DreamSuggestionKind = z.enum(DREAM_KINDS).meta({ id: 'DreamSuggestionKind' })
export type DreamSuggestionKind = z.infer<typeof DreamSuggestionKind>

export const DREAM_MODES = ['standard', 'tidy', 'cross_memory'] as const
export const DreamMode = z.enum(DREAM_MODES)
export type DreamMode = z.infer<typeof DreamMode>

export const DREAM_SCOPES = ['incremental', 'full_corpus'] as const
export const DreamScope = z.enum(DREAM_SCOPES)
export type DreamScope = z.infer<typeof DreamScope>

export const ProposedLinkItem = z.object({
  targetShortId: ShortId,
  targetTitle: z.string().max(160).optional(),
  relation: z.string().trim().max(64).nullable().optional(),
  anchorHeading: z.string().trim().max(120).nullable().optional(),
  reason: z.string().trim().max(240).nullable().optional(),
})
export type ProposedLinkItem = z.infer<typeof ProposedLinkItem>

export const MERGED_PROPOSED_LINKS_MAX = 12

export const ProposedSectionPatch = z.object({
  sectionHeading: z.string().max(200),
  oldText: z.string().min(1),
  newText: z.string().min(1),
})
export type ProposedSectionPatch = z.infer<typeof ProposedSectionPatch>

export const DREAM_SYNC_STATES = [
  'fresh',
  'replayable',
  'already_satisfied',
  'conflicted',
  'target_deleted',
] as const
export const DreamSuggestionSyncState = z.enum(DREAM_SYNC_STATES)
export type DreamSuggestionSyncState = z.infer<typeof DreamSuggestionSyncState>

export const DREAM_APPLY_OUTCOMES = ['applied', 'rebased', 'already_satisfied'] as const
export const DreamApplyOutcome = z.enum(DREAM_APPLY_OUTCOMES)
export type DreamApplyOutcome = z.infer<typeof DreamApplyOutcome>

export const DREAM_SECRET_WARNINGS_MAX = 8
export const DREAM_SECRET_WARNING_LABEL_MAX = 64
export const DREAM_SECRET_WARNING_LOCATION_MAX = 80

export const DreamSecretWarning = z.object({
  label: z.string().trim().min(1).max(DREAM_SECRET_WARNING_LABEL_MAX),
  location: z.string().trim().min(1).max(DREAM_SECRET_WARNING_LOCATION_MAX).optional(),
})
export type DreamSecretWarning = z.infer<typeof DreamSecretWarning>

export const DREAM_STATUSES = ['pending', 'applied', 'rejected'] as const
export const DreamSuggestionStatus = z.enum(DREAM_STATUSES)
export type DreamSuggestionStatus = z.infer<typeof DreamSuggestionStatus>

export const DREAM_TRIGGERS = ['scheduled', 'manual'] as const
export const DreamTrigger = z.enum(DREAM_TRIGGERS)
export type DreamTrigger = z.infer<typeof DreamTrigger>

export const DREAM_OUTCOMES = ['ok', 'partial', 'skipped', 'cancelled', 'failed'] as const
export const DreamOutcome = z.enum(DREAM_OUTCOMES)
export type DreamOutcome = z.infer<typeof DreamOutcome>

export const EMBEDDING_BACKFILL_OUTCOMES = ['ok', 'cancelled', 'failed'] as const
export const EmbeddingBackfillOutcome = z.enum(EMBEDDING_BACKFILL_OUTCOMES)
export type EmbeddingBackfillOutcome = z.infer<typeof EmbeddingBackfillOutcome>

export const EmbeddingBackfillRunSummary = z.object({
  id: z.string(),
  outcome: EmbeddingBackfillOutcome,
  processed: z.number().int().min(0),
  total: z.number().int().min(0),
  updated: z.number().int().min(0),
  model: z.string().nullable(),
  error: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string(),
})
export type EmbeddingBackfillRunSummary = z.infer<typeof EmbeddingBackfillRunSummary>

export const EmbeddingBackfillState = z.object({
  running: z.boolean(),
  processed: z.number().int().min(0),
  total: z.number().int().min(0),
  model: z.string().nullable(),
  lastFinishedAt: z.string().nullable(),
  lastOutcome: EmbeddingBackfillOutcome.nullable(),
  lastUpdatedCount: z.number().int().min(0),
  lastError: z.string().nullable(),
  recentRuns: z.array(EmbeddingBackfillRunSummary).optional(),
})
export type EmbeddingBackfillState = z.infer<typeof EmbeddingBackfillState>

export const CancelTaskResponse = z.object({
  cancelled: z.boolean(),
})
export type CancelTaskResponse = z.infer<typeof CancelTaskResponse>

export const DreamProgress = z.object({
  mode: DreamMode,
  stage: z.string().optional(),
  processed: z.number().int().min(0),
  total: z.number().int().min(0),
  suggested: z.number().int().min(0),
  failed: z.number().int().min(0),
})
export type DreamProgress = z.infer<typeof DreamProgress>

export const DreamFailedItem = z.object({
  shortId: ShortId,
  title: z.string(),
  kind: z.string(),
  reason: z.string(),
})
export type DreamFailedItem = z.infer<typeof DreamFailedItem>

export const DREAM_QUEUE_LIMIT = 5

export const DreamRunParams = z.object({
  scope: DreamScope.optional(),
  limit: z.number().int().min(1).max(500).optional(),
  all: z.boolean().optional(),
  pinnedFirst: z.boolean().optional(),
  targetShortIds: z.array(ShortId).min(1).max(200).optional(),
  forceRegenerate: z.boolean().optional(),
})
export type DreamRunParams = z.infer<typeof DreamRunParams>

export function normalizeDreamRunParams(
  input:
    | {
        scope?: DreamScope | undefined
        limit?: number | undefined
        all?: boolean | undefined
        pinnedFirst?: boolean | undefined
        targetShortIds?: readonly string[] | undefined
        forceRegenerate?: boolean | undefined
      }
    | null
    | undefined,
): DreamRunParams | undefined {
  if (!input) return undefined
  const targetShortIds = input.targetShortIds?.length
    ? [...new Set(input.targetShortIds.map(normalizeShortId))].sort()
    : undefined
  const params: DreamRunParams = {
    ...(input.scope !== undefined ? { scope: input.scope } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(input.all !== undefined ? { all: input.all } : {}),
    ...(input.pinnedFirst !== undefined ? { pinnedFirst: input.pinnedFirst } : {}),
    ...(targetShortIds?.length ? { targetShortIds } : {}),
    ...(input.forceRegenerate ? { forceRegenerate: true } : {}),
  }
  return Object.keys(params).length > 0 ? params : undefined
}

export function dreamTaskSignature(input: {
  mode?: DreamMode | undefined
  scope?: DreamScope | undefined
  limit?: number | undefined
  all?: boolean | undefined
  pinnedFirst?: boolean | undefined
  targetShortIds?: readonly string[] | undefined
  forceRegenerate?: boolean | undefined
}): string {
  const mode: DreamMode =
    input.mode === 'tidy' || input.mode === 'cross_memory' ? input.mode : 'standard'
  const ids = input.targetShortIds?.length
    ? [...new Set(input.targetShortIds.map(normalizeShortId))].sort()
    : []
  const all = Boolean(input.all)
  const force = Boolean(input.forceRegenerate)
  const scope =
    mode === 'cross_memory'
      ? (input.scope ?? (ids.length ? 'incremental' : 'full_corpus'))
      : (input.scope ?? '')
  const pinnedFirst = mode === 'tidy' ? input.pinnedFirst !== false : Boolean(input.pinnedFirst)
  const limit =
    mode === 'tidy'
      ? all || ids.length > 0
        ? ''
        : String(input.limit ?? 10)
      : input.limit !== undefined
        ? String(input.limit)
        : ''
  return `${mode}|scope=${scope}|limit=${limit}|all=${all ? '1' : '0'}|pin=${pinnedFirst ? '1' : '0'}|force=${force ? '1' : '0'}|ids=${ids.join(',')}`
}

export function dreamTaskDedupeKey(input: {
  mode?: DreamMode | undefined
  scope?: DreamScope | undefined
  limit?: number | undefined
  all?: boolean | undefined
  pinnedFirst?: boolean | undefined
  targetShortIds?: readonly string[] | undefined
}): string {
  return dreamTaskSignature({ ...input, forceRegenerate: false })
}

export interface DreamTaskCoverageDescriptor {
  mode?: DreamMode | undefined
  params?: DreamRunParams | undefined
  outcome?: DreamOutcome | undefined
  abortedReason?: string | null | undefined
  failedItems?: readonly Pick<DreamFailedItem, 'shortId'>[] | undefined
}

function normalizeDreamMode(mode?: DreamMode): DreamMode {
  return mode === 'tidy' || mode === 'cross_memory' ? mode : 'standard'
}

function normalizeShortIdList(ids?: readonly string[]): string[] {
  if (!ids?.length) return []
  return [...new Set(ids.map(normalizeShortId))].sort()
}

// 判断 cover（较新或待执行任务）是否覆盖 target（较早异常记录）的范围，用于同组重试关联与自动结案
export function doesDreamTaskCover(
  cover: DreamTaskCoverageDescriptor,
  target: DreamTaskCoverageDescriptor,
): boolean {
  const mode = normalizeDreamMode(cover.mode)
  if (mode !== normalizeDreamMode(target.mode)) return false
  if (target.params?.forceRegenerate && !cover.params?.forceRegenerate) return false

  const coverIds = normalizeShortIdList(cover.params?.targetShortIds)
  const targetIds = normalizeShortIdList(target.params?.targetShortIds)

  if (coverIds.length > 0) {
    const coverSet = new Set(coverIds)
    if (targetIds.length > 0) {
      return targetIds.every((id) => coverSet.has(id))
    }
    if (
      target.outcome === 'partial' &&
      !target.abortedReason &&
      target.failedItems &&
      target.failedItems.length > 0
    ) {
      return target.failedItems.every((item) => coverSet.has(normalizeShortId(item.shortId)))
    }
    return false
  }

  if (targetIds.length > 0) {
    if (mode === 'cross_memory') {
      return (cover.params?.scope ?? 'full_corpus') === 'full_corpus'
    }
    return cover.params?.all === true
  }

  if (
    dreamTaskDedupeKey({ mode, ...cover.params }) === dreamTaskDedupeKey({ mode, ...target.params })
  ) {
    return true
  }

  if (mode === 'standard') {
    return cover.params?.all === true
  }

  if (mode === 'cross_memory') {
    return (cover.params?.scope ?? 'full_corpus') === 'full_corpus'
  }

  if (cover.params?.all === true) return true
  if (target.params?.all === true) return false
  const coverPin = cover.params?.pinnedFirst !== false
  const targetPin = target.params?.pinnedFirst !== false
  if (coverPin !== targetPin) return false
  const coverLimit = cover.params?.limit ?? 10
  const targetLimit = target.params?.limit ?? 10
  return coverLimit >= targetLimit
}

export const DreamRunSummary = z.object({
  id: z.string(),
  trigger: DreamTrigger,
  mode: DreamMode.optional(),
  outcome: DreamOutcome,
  considered: z.number().int(),
  suggested: z.number().int(),
  error: z.string().nullable(),
  failedItems: z.array(DreamFailedItem).optional(),
  retriedCount: z.number().int().min(0).optional(),
  abortedReason: z.string().nullable().optional(),
  params: DreamRunParams.optional(),
  retriedByRunId: z.string().optional(),
  createdAt: z.string(),
})
export type DreamRunSummary = z.infer<typeof DreamRunSummary>

export const QueuedDreamTask = z.object({
  id: z.string(),
  mode: DreamMode,
  trigger: DreamTrigger,
  params: DreamRunParams.optional(),
  targetCount: z.number().int().min(0).optional(),
  enqueuedAt: z.string(),
})
export type QueuedDreamTask = z.infer<typeof QueuedDreamTask>

export const StandardPendingSummary = z.object({
  total: z.number().int().min(0),
  entries: z.number().int().min(0),
  episodes: z.number().int().min(0),
  cooldown: z.number().int().min(0),
})
export type StandardPendingSummary = z.infer<typeof StandardPendingSummary>

export const DREAM_CATCHUP_PAUSED_REASONS = ['failed', 'limit_24h', 'cooldown'] as const
export const DreamCatchupPausedReason = z.enum(DREAM_CATCHUP_PAUSED_REASONS)
export type DreamCatchupPausedReason = z.infer<typeof DreamCatchupPausedReason>

export const DREAM_SCHEDULE_PAUSED_REASONS = ['upstream_fatal', 'backoff'] as const
export const DreamSchedulePausedReason = z.enum(DREAM_SCHEDULE_PAUSED_REASONS)
export type DreamSchedulePausedReason = z.infer<typeof DreamSchedulePausedReason>

export const DreamModeScheduleState = z.object({
  enabled: z.boolean(),
  intervalHours: z.number().int(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  consecutiveFailures: z.number().int().min(0).optional(),
  pausedReason: DreamSchedulePausedReason.nullable().optional(),
  catchupActive: z.boolean().optional(),
  catchupPausedReason: DreamCatchupPausedReason.nullable().optional(),
})
export type DreamModeScheduleState = z.infer<typeof DreamModeScheduleState>

export const DreamState = z.object({
  enabled: z.boolean(),
  intervalHours: z.number().int(),
  schedules: z
    .object({
      standard: DreamModeScheduleState,
      crossMemory: DreamModeScheduleState,
      tidy: DreamModeScheduleState,
    })
    .optional(),
  running: z.boolean(),
  progress: DreamProgress.nullable().optional(),
  activeJobId: z.string().nullable().optional(),
  activeTask: QueuedDreamTask.nullable().optional(),
  queued: z.array(QueuedDreamTask).optional(),
  queueLimit: z.number().int().min(1).optional(),
  lastRunAt: z.string().nullable(),
  lastOutcome: DreamOutcome.nullable(),
  lastError: z.string().nullable(),
  recentRuns: z.array(DreamRunSummary),
})
export type DreamState = z.infer<typeof DreamState>

export const DreamEntrySnapshot = z.object({
  id: z.uuid(),
  shortId: ShortId,
  kind: EntryKind,
  title: z.string(),
  summary: z.string().nullable().optional(),
  content: z.string(),
  disclosure: z.string().nullable(),
  isPinned: z.boolean(),
  bootMode: BootMode.optional(),
  envs: z.array(z.string()),
  realms: z.array(z.string()),
  projects: z.array(z.string()),
  runtimes: z.array(z.string()),
  topics: z.array(z.string()),
  deviceKey: z.string().nullable().optional(),
  verifiedAt: z.string().nullable().optional(),
  lastChangeSummary: z.string().nullable().optional(),
  version: z.number().int(),
  updatedAt: z.string(),
})
export type DreamEntrySnapshot = z.infer<typeof DreamEntrySnapshot>

export const DreamSuggestionView = z.object({
  id: z.uuid(),
  kind: DreamSuggestionKind,
  entryIds: z.array(z.uuid()),
  entryVersions: z.array(z.number().int()),
  keepId: z.uuid().nullable(),
  entries: z.array(DreamEntrySnapshot),
  proposedTitle: z.string().nullable(),
  proposedSummary: z.string().nullable().optional(),
  proposedContent: z.string().nullable(),
  proposedDisclosure: z.string().nullable(),
  proposedChangeSummary: z.string().nullable().optional(),
  archivedNotes: z.array(ArchivedHistoryNote).nullable().optional(),
  proposedTopics: z.array(z.string()).nullable(),
  proposedEnvs: z.array(z.string()).nullable(),
  proposedRealms: z.array(z.string()).nullable(),
  proposedProjects: z.array(z.string()).nullable(),
  proposedRuntimes: z.array(z.string()).nullable(),
  proposedLinks: z.array(ProposedLinkItem).nullable().optional(),
  proposedBootMode: BootMode.nullable().optional(),
  secretWarnings: z.array(DreamSecretWarning).nullable().optional(),
  affectedBacklinkCount: z.number().int().min(0).optional(),
  deadLinkShortIds: z.array(ShortId).optional(),
  syncState: DreamSuggestionSyncState.optional(),
  reason: z.string(),
  status: DreamSuggestionStatus,
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
})
export type DreamSuggestionView = z.infer<typeof DreamSuggestionView>

export const OrganizeModelSummary = z.object({
  configured: z.boolean(),
  providerName: z.string().nullable(),
  providerEnabled: z.boolean(),
  model: z.string().nullable(),
  label: z.string().nullable(),
  reasoningEffort: ReasoningEffort,
})
export type OrganizeModelSummary = z.infer<typeof OrganizeModelSummary>

export const InboxResponse = z.object({
  items: z.array(DreamSuggestionView),
  pendingCount: z.number().int(),
  tidyPendingCount: z.number().int().min(0),
  standardPending: StandardPendingSummary.optional(),
  dreamState: DreamState,
  organizeModel: OrganizeModelSummary,
  embeddingBackfill: EmbeddingBackfillState.optional(),
})
export type InboxResponse = z.infer<typeof InboxResponse>

// 应用建议时可选附带编辑后的草稿字段（编辑后应用或分项应用）
export const ApplySuggestionRequest = z.object({
  title: EntryTitle.optional(),
  summary: EntrySummary.nullable().optional(),
  content: EntryContent.optional(),
  disclosure: Disclosure.nullable().optional(),
  changeSummary: ChangeSummary.nullable().optional(),
  applyArchivedNotes: z.boolean().optional(),
  topics: TopicList.optional(),
  envs: SceneSlugList.optional(),
  realms: SceneSlugList.optional(),
  projects: SceneSlugList.optional(),
  runtimes: SceneSlugList.optional(),
  isPinned: z.boolean().optional(),
  bootMode: BootMode.optional(),
  proposedLinks: z.array(ProposedLinkItem).optional(),
  expectedEntryVersions: z.array(z.number().int().min(1)).max(20).optional(),
})
export type ApplySuggestionRequest = z.infer<typeof ApplySuggestionRequest>

export const ApplySuggestionResponse = z.object({
  entry: z
    .object({
      id: z.uuid(),
      shortId: ShortId,
      title: z.string(),
      version: z.number().int().optional(),
      previousVersion: z.number().int().optional(),
    })
    .nullable(),
  redirectedBacklinkCount: z.number().int().min(0).optional(),
  outcome: DreamApplyOutcome.optional(),
})
export type ApplySuggestionResponse = z.infer<typeof ApplySuggestionResponse>

export const BatchApplySuggestionItem = z.object({
  id: z.uuid(),
  overrides: ApplySuggestionRequest.optional(),
})
export type BatchApplySuggestionItem = z.infer<typeof BatchApplySuggestionItem>

export const BatchApplySuggestionsRequest = z.object({
  items: z.array(BatchApplySuggestionItem).min(1).max(100),
})
export type BatchApplySuggestionsRequest = z.infer<typeof BatchApplySuggestionsRequest>

export const BATCH_APPLY_ITEM_STATUSES = [
  'applied',
  'rebased',
  'already_satisfied',
  'failed',
] as const
export const BatchApplyItemStatus = z.enum(BATCH_APPLY_ITEM_STATUSES)
export type BatchApplyItemStatus = z.infer<typeof BatchApplyItemStatus>

export const BatchApplySuggestionResult = z.object({
  id: z.uuid(),
  status: BatchApplyItemStatus,
  error: z.string().optional(),
  code: z.string().optional(),
  entry: ApplySuggestionResponse.shape.entry.optional(),
  redirectedBacklinkCount: z.number().int().min(0).optional(),
})
export type BatchApplySuggestionResult = z.infer<typeof BatchApplySuggestionResult>

export const BatchApplySuggestionsResponse = z.object({
  results: z.array(BatchApplySuggestionResult),
  appliedCount: z.number().int().min(0),
  rebasedCount: z.number().int().min(0),
  alreadySatisfiedCount: z.number().int().min(0),
  failedCount: z.number().int().min(0),
})
export type BatchApplySuggestionsResponse = z.infer<typeof BatchApplySuggestionsResponse>

export const TriggerDreamRequest = z.object({
  mode: DreamMode.default('standard'),
  scope: DreamScope.optional(),
  limit: z.number().int().min(1).max(500).optional(),
  all: z.boolean().optional(),
  pinnedFirst: z.boolean().optional(),
  targetShortIds: z.array(ShortId).min(1).max(200).optional(),
  forceRegenerate: z.boolean().optional(),
})
export type TriggerDreamRequest = z.infer<typeof TriggerDreamRequest>

export const DREAM_ENQUEUE_STATUSES = ['started', 'queued', 'rejected'] as const
export const DreamEnqueueStatus = z.enum(DREAM_ENQUEUE_STATUSES)
export type DreamEnqueueStatus = z.infer<typeof DreamEnqueueStatus>

export const TriggerDreamResponse = z.object({
  started: z.boolean(),
  status: DreamEnqueueStatus.optional(),
  position: z.number().int().min(0).optional(),
  jobId: z.string().nullable().optional(),
  runId: z.string().nullable(),
  reason: z.string().nullable().optional(),
})
export type TriggerDreamResponse = z.infer<typeof TriggerDreamResponse>

export const ReorganizeSuggestionsRequest = z
  .object({
    suggestionIds: z.array(z.uuid()).min(1).max(200).optional(),
    all: z.boolean().optional(),
  })
  .refine(
    (data) => {
      const hasAll = data.all === true
      const hasIds = Array.isArray(data.suggestionIds) && data.suggestionIds.length > 0
      return hasAll !== hasIds
    },
    { message: 'suggestionIds 与 all 二选一' },
  )
export type ReorganizeSuggestionsRequest = z.infer<typeof ReorganizeSuggestionsRequest>

export const ReorganizeSuggestionsResponse = z.object({
  deletedCount: z.number().int().min(0),
  rewoundCount: z.number().int().min(0),
  enqueued: z.array(
    z.object({
      mode: DreamMode,
      targetCount: z.number().int().min(0),
      result: TriggerDreamResponse,
    }),
  ),
})
export type ReorganizeSuggestionsResponse = z.infer<typeof ReorganizeSuggestionsResponse>

export const RemoveQueuedDreamResponse = z.object({
  removed: z.boolean(),
})
export type RemoveQueuedDreamResponse = z.infer<typeof RemoveQueuedDreamResponse>

export const ClearDreamQueueResponse = z.object({
  removed: z.number().int().min(0),
})
export type ClearDreamQueueResponse = z.infer<typeof ClearDreamQueueResponse>

export const DREAM_RETRY_SCOPES = ['failed_only', 'full'] as const
export const DreamRetryScope = z.enum(DREAM_RETRY_SCOPES)
export type DreamRetryScope = z.infer<typeof DreamRetryScope>

export const RetryDreamRunRequest = z.object({
  scope: DreamRetryScope.optional(),
})
export type RetryDreamRunRequest = z.infer<typeof RetryDreamRunRequest>

// ---- 编辑页主动单条规范整理与深度查重关联契约 ----

export const SingleTidyPreviewResponse = z.object({
  shortId: ShortId,
  baseVersion: z.number().int().min(1),
  needed: z.boolean(),
  reason: z.string(),
  preCleanedFixes: z.array(HygieneSweepFixKind),
  before: z.object({
    title: z.string(),
    summary: z.string().nullable(),
    content: z.string(),
    topics: z.array(z.string()),
    disclosure: z.string().nullable(),
  }),
  proposed: z.object({
    title: z.string(),
    summary: z.string().nullable(),
    content: z.string(),
    topics: z.array(z.string()),
    disclosure: z.string().nullable(),
    changeSummary: z.string(),
    archivedNotes: z.array(ArchivedHistoryNote),
  }),
  integrity: CaptureIntegrity,
  deadLinkShortIds: z.array(ShortId).optional(),
  secretWarnings: z.array(DreamSecretWarning).optional(),
})
export type SingleTidyPreviewResponse = z.infer<typeof SingleTidyPreviewResponse>

export const SingleTidyApplyRequest = z.object({
  expectedVersion: z.number().int().min(1),
  title: EntryTitle,
  summary: EntrySummary.nullable(),
  content: EntryContent,
  topics: TopicList.optional(),
  disclosure: Disclosure.nullable().optional(),
  changeSummary: ChangeSummary.nullable().optional(),
  archivedNotes: z.array(ArchivedHistoryNote).max(20).optional(),
  applyArchivedNotes: z.boolean().optional(),
  stageToInbox: z.boolean().optional(),
  reason: z.string().trim().max(300).optional(),
  secretWarnings: z.array(DreamSecretWarning).max(DREAM_SECRET_WARNINGS_MAX).optional(),
})
export type SingleTidyApplyRequest = z.infer<typeof SingleTidyApplyRequest>

export const SingleTidyApplyResponse = z.object({
  stagedSuggestionId: z.uuid().nullable(),
  entry: EntryDetailResponse.nullable(),
})
export type SingleTidyApplyResponse = z.infer<typeof SingleTidyApplyResponse>

export const SingleCrossCheckResponse = z.object({
  shortId: ShortId,
  consideredNeighbors: z.number().int().min(0),
  createdCount: z.number().int().min(0),
  suggestions: z.array(DreamSuggestionView),
  retriedCount: z.number().int().min(0).optional(),
  warnings: z.array(z.string()).optional(),
})
export type SingleCrossCheckResponse = z.infer<typeof SingleCrossCheckResponse>

// ---- 待确认建议单轮无状态按说明修订契约 ----

export const REVISABLE_DREAM_KINDS = [
  'distill_episode',
  'update',
  'merge_duplicates',
  'tidy',
] as const
export const RevisableDreamKind = z.enum(REVISABLE_DREAM_KINDS)
export type RevisableDreamKind = z.infer<typeof RevisableDreamKind>

export const REVISE_INSTRUCTION_MAX = 500

export const ReviseSuggestionRequest = z.object({
  instruction: z
    .string()
    .trim()
    .min(1, '请输入修订说明')
    .max(REVISE_INSTRUCTION_MAX, `修订说明最多 ${REVISE_INSTRUCTION_MAX} 个字符`),
  title: EntryTitle.optional(),
  summary: EntrySummary.nullable().optional(),
  content: EntryContent.optional(),
  disclosure: Disclosure.nullable().optional(),
  changeSummary: ChangeSummary.nullable().optional(),
  topics: TopicList.optional(),
  envs: SceneSlugList.optional(),
  realms: SceneSlugList.optional(),
  projects: SceneSlugList.optional(),
  runtimes: SceneSlugList.optional(),
  bootMode: BootMode.optional(),
})
export type ReviseSuggestionRequest = z.infer<typeof ReviseSuggestionRequest>

export const ReviseSuggestionResponse = z.object({
  proposedTitle: z.string().nullable(),
  proposedSummary: z.string().nullable(),
  proposedContent: z.string(),
  proposedDisclosure: z.string().nullable(),
  proposedChangeSummary: z.string().nullable(),
  proposedTopics: z.array(z.string()).nullable(),
  proposedEnvs: z.array(z.string()).nullable(),
  proposedRealms: z.array(z.string()).nullable(),
  proposedProjects: z.array(z.string()).nullable(),
  proposedRuntimes: z.array(z.string()).nullable(),
  proposedBootMode: BootMode.nullable(),
  reason: z.string(),
  integrity: CaptureIntegrity,
  deadLinkShortIds: z.array(ShortId).optional(),
  revisedEntryVersions: z.array(z.number().int().min(1)).optional(),
})
export type ReviseSuggestionResponse = z.infer<typeof ReviseSuggestionResponse>
