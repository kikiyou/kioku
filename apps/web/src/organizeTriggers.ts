import {
  dreamTaskSignature,
  effectiveBootMode,
  type DreamCatchupPausedReason,
  type DreamMode,
  type DreamRunParams,
  type DreamSchedulePausedReason,
  type DreamState,
  type DreamSuggestionView,
  type ReorganizeSuggestionsResponse,
  type StandardPendingSummary,
  type TriggerDreamRequest,
} from '@kioku/contracts'
import type { DropdownMenuItem } from '@nuxt/ui'

import { t } from './i18n'
import { icons } from './icons'
import {
  bootModeLabels,
  dreamKindLabels,
  dreamModeLabels,
  dreamSyncStateIcons,
  dreamSyncStateShortLabels,
} from './labels'
import { baseEntryOfSuggestion, computeSuggestionIntegrity, hasSecretWarnings } from './organize'

export const STANDARD_CATCHUP_MENU_THRESHOLD = 48

export interface OrganizeScheduleItem {
  mode: DreamMode
  label: string
  icon: string
  enabled: boolean
  intervalHours: number
  lastRunAt: string | null
  nextRunAt: string | null
  consecutiveFailures?: number
  pausedReason?: DreamSchedulePausedReason | null
  catchupActive?: boolean
  catchupPausedReason?: DreamCatchupPausedReason | null
}

export interface SchedulePauseBadgeInfo {
  label: string
  tone: 'is-err' | 'is-warn'
}

export interface ActiveDreamTaskEntry {
  mode: DreamMode
  params?: DreamRunParams | undefined
  signature: string
}

export interface CatchupBadgeInfo {
  label: string
  tone: 'is-info' | 'is-warn'
}

export function collectActiveDreamTaskEntries(state: DreamState | null): ActiveDreamTaskEntry[] {
  if (!state) return []
  const items: ActiveDreamTaskEntry[] = []
  if (state.running) {
    if (state.activeTask) {
      items.push({
        mode: state.activeTask.mode,
        params: state.activeTask.params,
        signature: dreamTaskSignature({ mode: state.activeTask.mode, ...state.activeTask.params }),
      })
    } else if (state.progress) {
      items.push({
        mode: state.progress.mode,
        signature: dreamTaskSignature({ mode: state.progress.mode }),
      })
    }
  }
  for (const q of state.queued ?? []) {
    items.push({
      mode: q.mode,
      params: q.params,
      signature: dreamTaskSignature({ mode: q.mode, ...q.params }),
    })
  }
  return items
}

// 镜像后端包容去重：同签名直接拦截；已有 standard(all=true) 运行或排队时禁用普通增量整理，普通批运行中允许再排队 1 个 all=true 追平
export function hasDreamRequestConflict(
  state: DreamState | null,
  req: Partial<TriggerDreamRequest>,
): boolean {
  const entries = collectActiveDreamTaskEntries(state)
  if (!entries.length) return false
  const sig = dreamTaskSignature(req)
  if (entries.some((item) => item.signature === sig)) return true
  const mode: DreamMode = req.mode === 'tidy' || req.mode === 'cross_memory' ? req.mode : 'standard'
  if (mode === 'standard' && !req.all && !req.targetShortIds?.length) {
    return entries.some(
      (item) =>
        item.mode === 'standard' &&
        item.params?.all === true &&
        !item.params?.targetShortIds?.length,
    )
  }
  return false
}

export interface StandardTriggerStatus {
  running: boolean
  runningAll: boolean
  queued: boolean
  queuedAll: boolean
}

export function resolveStandardTriggerStatus(state: DreamState | null): StandardTriggerStatus {
  if (!state) {
    return { running: false, runningAll: false, queued: false, queuedAll: false }
  }
  const activeTask = state.activeTask
  const runningUntargeted = Boolean(
    state.running &&
    (activeTask
      ? activeTask.mode === 'standard' && !activeTask.params?.targetShortIds?.length
      : state.progress?.mode === 'standard'),
  )
  const runningAll = Boolean(runningUntargeted && activeTask?.params?.all === true)
  const queuedUntargeted = (state.queued ?? []).filter(
    (q) => q.mode === 'standard' && !q.params?.targetShortIds?.length,
  )
  return {
    running: runningUntargeted,
    runningAll,
    queued: queuedUntargeted.length > 0,
    queuedAll: queuedUntargeted.some((q) => q.params?.all === true),
  }
}

export function buildOrganizeScheduleItems(state: DreamState | null): OrganizeScheduleItem[] {
  const sc = state?.schedules
  return [
    {
      mode: 'standard',
      label: dreamModeLabels.standard,
      icon: icons.sparkles,
      enabled: sc?.standard.enabled ?? state?.enabled ?? false,
      intervalHours: sc?.standard.intervalHours ?? state?.intervalHours ?? 24,
      lastRunAt: sc?.standard.lastRunAt ?? state?.lastRunAt ?? null,
      nextRunAt: sc?.standard.nextRunAt ?? null,
      ...(sc?.standard.consecutiveFailures !== undefined
        ? { consecutiveFailures: sc.standard.consecutiveFailures }
        : {}),
      ...(sc?.standard.pausedReason !== undefined
        ? { pausedReason: sc.standard.pausedReason }
        : {}),
      ...(sc?.standard.catchupActive !== undefined
        ? { catchupActive: sc.standard.catchupActive }
        : {}),
      ...(sc?.standard.catchupPausedReason !== undefined
        ? { catchupPausedReason: sc.standard.catchupPausedReason }
        : {}),
    },
    {
      mode: 'cross_memory',
      label: dreamModeLabels.cross_memory,
      icon: icons.links,
      enabled: sc?.crossMemory.enabled ?? false,
      intervalHours: sc?.crossMemory.intervalHours ?? 168,
      lastRunAt: sc?.crossMemory.lastRunAt ?? null,
      nextRunAt: sc?.crossMemory.nextRunAt ?? null,
      ...(sc?.crossMemory.consecutiveFailures !== undefined
        ? { consecutiveFailures: sc.crossMemory.consecutiveFailures }
        : {}),
      ...(sc?.crossMemory.pausedReason !== undefined
        ? { pausedReason: sc.crossMemory.pausedReason }
        : {}),
    },
    {
      mode: 'tidy',
      label: dreamModeLabels.tidy,
      icon: icons.tidy,
      enabled: sc?.tidy.enabled ?? false,
      intervalHours: sc?.tidy.intervalHours ?? 72,
      lastRunAt: sc?.tidy.lastRunAt ?? null,
      nextRunAt: sc?.tidy.nextRunAt ?? null,
      ...(sc?.tidy.consecutiveFailures !== undefined
        ? { consecutiveFailures: sc.tidy.consecutiveFailures }
        : {}),
      ...(sc?.tidy.pausedReason !== undefined ? { pausedReason: sc.tidy.pausedReason } : {}),
    },
  ]
}

export function formatPendingEntries(count: number): string {
  return count === 1
    ? t('organize.popover.pendingEntriesOne')
    : t('organize.popover.pendingEntries', { count })
}

export function formatPendingEpisodes(count: number): string {
  return count === 1
    ? t('organize.popover.pendingEpisodesOne')
    : t('organize.popover.pendingEpisodes', { count })
}

export function formatPendingStandardBreakdown(entries: number, episodes: number): string {
  return t('organize.popover.pendingStandardBreakdown', {
    entries: formatPendingEntries(entries),
    episodes: formatPendingEpisodes(episodes),
  })
}

export function formatCatchupBadge(
  catchupActive?: boolean,
  catchupPausedReason?: DreamCatchupPausedReason | null,
): CatchupBadgeInfo | null {
  if (catchupActive) {
    return { label: t('organize.popover.catchupActive'), tone: 'is-info' }
  }
  if (catchupPausedReason === 'failed') {
    return { label: t('organize.popover.catchupPausedFailed'), tone: 'is-warn' }
  }
  if (catchupPausedReason === 'limit_24h') {
    return { label: t('organize.popover.catchupPausedLimit'), tone: 'is-warn' }
  }
  if (catchupPausedReason === 'cooldown') {
    return { label: t('organize.popover.catchupPausedCooldown'), tone: 'is-warn' }
  }
  return null
}

export function formatSchedulePauseBadge(
  pausedReason?: DreamSchedulePausedReason | null,
  consecutiveFailures?: number,
): SchedulePauseBadgeInfo | null {
  if (pausedReason === 'upstream_fatal') {
    return { label: t('organize.popover.schedulePausedUpstream'), tone: 'is-err' }
  }
  if (pausedReason === 'backoff') {
    return {
      label:
        consecutiveFailures && consecutiveFailures > 1
          ? t('organize.popover.scheduleBackoffCount', { count: consecutiveFailures })
          : t('organize.popover.scheduleBackoff'),
      tone: 'is-warn',
    }
  }
  return null
}

export function buildStandardMenuItems(options: {
  pending: StandardPendingSummary | null
  isDisabled: (req: Partial<TriggerDreamRequest>) => boolean
  onRunBatch: () => void
  onConfirmAll: () => void
}): DropdownMenuItem[][] {
  const total = options.pending?.total ?? 0
  if (total <= STANDARD_CATCHUP_MENU_THRESHOLD) return [[]]
  return [
    [
      {
        label: t('organize.inbox.standardBatchOption', { count: STANDARD_CATCHUP_MENU_THRESHOLD }),
        icon: icons.sparkles,
        disabled: options.isDisabled({ mode: 'standard' }),
        onSelect: options.onRunBatch,
      },
      {
        label: t('organize.inbox.standardAllOption', { count: total }),
        icon: icons.listChecks,
        disabled: options.isDisabled({ mode: 'standard', all: true }),
        onSelect: options.onConfirmAll,
      },
    ],
  ]
}

export function buildTidyMenuItems(options: {
  count: number
  isDisabled: (req: Partial<TriggerDreamRequest>) => boolean
  onRunBatch: (limit: number) => void
  onConfirmAll: () => void
}): DropdownMenuItem[][] {
  const { count } = options
  const list: DropdownMenuItem[] = []
  for (const limit of [10, 20] as const) {
    if (count > limit) {
      const req: Partial<TriggerDreamRequest> = { mode: 'tidy', pinnedFirst: true, limit }
      list.push({
        label: t('organize.inbox.tidyBatchOption', { count: limit }),
        icon: icons.tidy,
        disabled: options.isDisabled(req),
        onSelect: () => options.onRunBatch(limit),
      })
    }
  }
  if (count > 10) {
    const reqAll: Partial<TriggerDreamRequest> = { mode: 'tidy', pinnedFirst: true, all: true }
    list.push({
      label: t('organize.inbox.tidyAllOption', { count }),
      icon: icons.listChecks,
      disabled: options.isDisabled(reqAll),
      onSelect: options.onConfirmAll,
    })
  }
  return [list]
}

export function formatReorganizeToast(
  res: ReorganizeSuggestionsResponse,
  single = false,
): { title: string; description?: string; color: 'success' | 'neutral' | 'warning' } {
  if (res.deletedCount === 0) {
    return { title: t('organize.inbox.toastReorganizeNone'), color: 'neutral' }
  }
  if (!res.enqueued.length) {
    return {
      title: t('organize.inbox.toastReorganizeCleanedOnly', { count: res.deletedCount }),
      color: 'neutral',
    }
  }
  const anyStarted = res.enqueued.some(
    (item) => item.result.started && item.result.status !== 'queued',
  )
  const anyQueued = res.enqueued.some(
    (item) => item.result.started && item.result.status === 'queued',
  )
  if (!anyStarted && !anyQueued) {
    const reason = res.enqueued.find((item) => item.result.reason)?.result.reason ?? undefined
    return {
      title: t('organize.inbox.toastReorganizeDeferred', { count: res.deletedCount }),
      ...(reason ? { description: reason } : {}),
      color: 'warning',
    }
  }
  if (anyStarted) {
    return {
      title: single
        ? t('organize.inbox.toastReorganizeSingleStarted')
        : t('organize.inbox.toastReorganizeStarted', { count: res.deletedCount }),
      color: 'success',
    }
  }
  return {
    title: single
      ? t('organize.inbox.toastReorganizeSingleQueued')
      : t('organize.inbox.toastReorganizeQueued', { count: res.deletedCount }),
    color: 'success',
  }
}

export function suggestionTargetTitle(s: DreamSuggestionView): string {
  const base = baseEntryOfSuggestion(s)
  if (s.kind === 'distill_episode') {
    return s.proposedTitle?.trim() || base?.title || t('organize.inbox.untitledMemory')
  }
  return base?.title || s.proposedTitle?.trim() || t('organize.inbox.untitledMemory')
}

function hasSuggestionSummaryDiff(s: DreamSuggestionView): boolean {
  const proposed = s.proposedSummary
  if (proposed === undefined || proposed === null) return false
  const base = baseEntryOfSuggestion(s)
  return proposed.trim() !== (base?.summary?.trim() ?? '')
}

function hasSuggestionTitleDiff(s: DreamSuggestionView): boolean {
  if (s.kind === 'distill_episode') return false
  const base = baseEntryOfSuggestion(s)
  const proposed = s.proposedTitle?.trim() ?? ''
  return Boolean(proposed && base && proposed !== base.title)
}

function suggestionContentDelta(s: DreamSuggestionView): {
  changed: boolean
  pct: number
  label: string | null
} {
  const base = baseEntryOfSuggestion(s)
  const next = s.proposedContent
  if (!base || next === null || next === base.content) {
    return { changed: false, pct: 0, label: null }
  }
  const before = base.content.length
  const after = next.length
  if (before === 0) return { changed: true, pct: 0, label: t('organize.inbox.deltaAdjustBody') }
  const pct = Math.round(((after - before) / before) * 100)
  if (pct <= -5) {
    return {
      changed: true,
      pct,
      label: t('organize.inbox.deltaShrinkPct', { pct: Math.abs(pct) }),
    }
  }
  if (pct >= 5) {
    return { changed: true, pct, label: t('organize.inbox.deltaExpandPct', { pct }) }
  }
  return { changed: true, pct, label: t('organize.inbox.deltaAdjustBody') }
}

export interface SuggestionQueueMetaTag {
  key: string
  icon: string
  label: string
  toneClass?: string
  tabular?: boolean
}

const SYNC_STATE_TAG_CLASS: Record<string, string> = {
  replayable: 'is-info',
  already_satisfied: 'is-ok',
  conflicted: 'is-warn',
  target_deleted: 'is-err',
}

// 汇总中栏建议行的次级状态徽标（覆盖全部 7 类建议的疑似明文提示、同记忆聚合与同步状态）
export function buildSuggestionQueueMetaTags(
  s: DreamSuggestionView,
  relatedCount: number,
): SuggestionQueueMetaTag[] {
  const tags: SuggestionQueueMetaTag[] = []
  if (hasSecretWarnings(s)) {
    tags.push({
      key: 'secret',
      icon: icons.shieldAlert,
      label: t('organize.inbox.secretTag', { count: s.secretWarnings!.length }),
      toneClass: 'is-warn',
      tabular: true,
    })
  }
  if (relatedCount >= 2) {
    tags.push({
      key: 'related',
      icon: icons.layers,
      label: t('organize.inbox.relatedSameMemory', { count: relatedCount }),
      tabular: true,
    })
  }
  if (s.syncState && s.syncState !== 'fresh') {
    tags.push({
      key: 'sync',
      icon: dreamSyncStateIcons[s.syncState],
      label: dreamSyncStateShortLabels[s.syncState],
      toneClass: SYNC_STATE_TAG_CLASS[s.syncState],
    })
  }
  return tags
}

export function formatSuggestionQueueImpact(s: DreamSuggestionView): string {
  if (s.kind === 'adjust_boot_mode' && baseEntryOfSuggestion(s) && s.proposedBootMode) {
    const base = baseEntryOfSuggestion(s)!
    return t(
      hasSuggestionSummaryDiff(s)
        ? 'organize.inbox.impactBootModeWithSummary'
        : 'organize.inbox.impactBootMode',
      {
        from: bootModeLabels[effectiveBootMode(base)],
        to: bootModeLabels[s.proposedBootMode],
      },
    )
  }
  if (s.kind === 'link_entries') {
    const count = s.proposedLinks?.length ?? 0
    const first = s.proposedLinks?.[0]
    const title = first?.targetTitle || first?.targetShortId || ''
    if (!title) return t('organize.inbox.impactLinksBare', { count })
    return count > 1
      ? t('organize.inbox.impactLinksMany', { count, title })
      : t('organize.inbox.impactLinksOne', { title })
  }
  if (s.kind === 'merge_duplicates') {
    const backlinks = s.affectedBacklinkCount ?? 0
    return backlinks > 0
      ? t('organize.inbox.impactMergeWithBacklinks', { count: s.entries.length, backlinks })
      : t('organize.inbox.impactMerge', { count: s.entries.length })
  }
  if (s.kind === 'distill_episode') {
    const count = s.entries.length
    if (s.proposedContent) {
      const chars = s.proposedContent.length.toLocaleString()
      return count === 1
        ? t('organize.inbox.impactDistillWithCharsOne', { chars })
        : t('organize.inbox.impactDistillWithChars', { count, chars })
    }
    return count === 1
      ? t('organize.inbox.impactDistillOne')
      : t('organize.inbox.impactDistill', { count })
  }
  if (s.kind === 'mark_stale') return s.reason || t('organize.inbox.impactMarkStale')
  const integ = computeSuggestionIntegrity(s)
  if (integ && integ.missingLinks.length > 0) {
    return t('organize.inbox.impactMissingRefs')
  }
  const body = suggestionContentDelta(s)
  if (integ?.severeShrink) {
    return t('organize.inbox.impactSevereShrink', { pct: Math.abs(body.pct) })
  }
  const bits: string[] = []
  if (hasSuggestionTitleDiff(s)) {
    bits.push(
      t(s.kind === 'tidy' ? 'organize.inbox.impactTidyTitle' : 'organize.inbox.impactUpdateTitle'),
    )
  }
  if (body.label) bits.push(body.label)
  if (hasSuggestionSummaryDiff(s)) bits.push(t('organize.inbox.impactUpdateSummary'))
  if (s.archivedNotes?.length) {
    bits.push(t('organize.inbox.impactArchiveNotes', { count: s.archivedNotes.length }))
  }
  return bits.length
    ? bits.join(' · ')
    : t(
        s.kind === 'tidy'
          ? 'organize.inbox.impactTidyFallback'
          : 'organize.inbox.impactUpdateFallback',
      )
}

export interface PendingDreamConfirm {
  req: Partial<TriggerDreamRequest>
  title: string
  action: string
  icon: string
  consequences: string[]
}

export function buildCrossMemoryConfirm(running: boolean): PendingDreamConfirm {
  return {
    req: { mode: 'cross_memory', scope: 'full_corpus' },
    title: t('organize.inbox.confirmCrossMemoryTitle'),
    action: t(
      running ? 'organize.inbox.actionAddToQueue' : 'organize.inbox.actionStartCrossMemory',
    ),
    icon: icons.links,
    consequences: [
      t('organize.inbox.confirmCrossMemoryConsequence1'),
      t('organize.inbox.confirmDreamSafeConsequence'),
    ],
  }
}

export function buildStandardAllConfirm(
  pending: StandardPendingSummary | null,
  running: boolean,
): PendingDreamConfirm | null {
  const count = pending?.total ?? 0
  if (count <= 0) return null
  return {
    req: { mode: 'standard', all: true },
    title: t('organize.inbox.confirmStandardAllTitle', { count }),
    action: t(
      running ? 'organize.inbox.actionAddToQueue' : 'organize.inbox.actionStartStandardAll',
    ),
    icon: icons.sparkles,
    consequences: [
      t('organize.inbox.confirmStandardAllConsequence1', {
        count,
        entries: formatPendingEntries(pending?.entries ?? 0),
        episodes: formatPendingEpisodes(pending?.episodes ?? 0),
      }),
      t('organize.inbox.confirmDreamSafeConsequence'),
    ],
  }
}

export function buildFullTidyConfirm(count: number, running: boolean): PendingDreamConfirm | null {
  if (count <= 0) return null
  return {
    req: { mode: 'tidy', pinnedFirst: true, all: true },
    title: t('organize.inbox.confirmFullTidyTitle', { count }),
    action: t(running ? 'organize.inbox.actionAddToQueue' : 'organize.inbox.actionStartTidy'),
    icon: icons.tidy,
    consequences: [
      t('organize.inbox.confirmFullTidyConsequence1', { count }),
      t('organize.inbox.confirmDreamSafeConsequence'),
    ],
  }
}

export interface PendingInboxActionConfirm {
  kind: 'dismiss_single' | 'batch_dismiss' | 'batch_apply_all_safe'
  tone: 'error' | 'primary'
  title: string
  action: string
  icon: string
  consequences: string[]
  suggestionId?: string
  targets?: DreamSuggestionView[]
}

export function buildDismissSuggestionConfirm(s: DreamSuggestionView): PendingInboxActionConfirm {
  return {
    kind: 'dismiss_single',
    tone: 'error',
    title: t('organize.inbox.confirmDismissTitle'),
    action: t('organize.inbox.actionDismissSuggestion'),
    icon: icons.cancel,
    suggestionId: s.id,
    consequences: [
      t('organize.inbox.confirmDismissTarget', {
        title: suggestionTargetTitle(s),
        kind: dreamKindLabels[s.kind],
      }),
      t('organize.inbox.confirmDismissConsequence1'),
      t('organize.inbox.confirmDismissNoUndo'),
    ],
  }
}

export function buildBatchDismissConfirm(count: number): PendingInboxActionConfirm {
  return {
    kind: 'batch_dismiss',
    tone: 'error',
    title: t('organize.inbox.confirmBatchDismissTitle', { count }),
    action: t('organize.inbox.actionDismissCount', { count }),
    icon: icons.cancel,
    consequences: [
      t('organize.inbox.confirmBatchDismissConsequence1', { count }),
      t('organize.inbox.confirmDismissNoUndo'),
    ],
  }
}

export function buildBatchApplyConfirm(targets: DreamSuggestionView[]): PendingInboxActionConfirm {
  const count = targets.length
  return {
    kind: 'batch_apply_all_safe',
    tone: 'primary',
    title: t('organize.inbox.confirmBatchApplyTitle', { count }),
    action: t('organize.inbox.actionBatchApplyCount', { count }),
    icon: icons.listChecks,
    targets,
    consequences: [
      t('organize.inbox.confirmBatchApplyConsequence1', { count }),
      t('organize.inbox.confirmBatchApplyConsequence2'),
    ],
  }
}
