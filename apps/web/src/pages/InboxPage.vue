<script lang="ts">
const INBOX_ACTION_TOAST_PREFIX = 'inbox-action-'
let inboxToastSeq = 0
let latestInboxToastId: string | null = null
</script>

<script setup lang="ts">
import {
  DREAM_KINDS,
  DREAM_QUEUE_LIMIT,
  type ApplySuggestionRequest,
  type DreamMode,
  type DreamSuggestionView,
  type InboxResponse,
  type TriggerDreamRequest,
} from '@kioku/contracts'
import type { DropdownMenuItem } from '@nuxt/ui'
import { useToast } from '@nuxt/ui/composables'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import ConsequenceModal from '../components/ConsequenceModal.vue'
import DreamSuggestionCard from '../components/DreamSuggestionCard.vue'
import HygieneSweepDrawer from '../components/HygieneSweepDrawer.vue'
import OrganizeEmptyWorkbench from '../components/OrganizeEmptyWorkbench.vue'
import OrganizeIndexRail, {
  type OrganizeKindOption,
  type OrganizeScopeFilter,
} from '../components/OrganizeIndexRail.vue'
import OrganizeModelNotice from '../components/OrganizeModelNotice.vue'
import OrganizeReorganizeAllAction from '../components/OrganizeReorganizeAllAction.vue'
import SingleTidyDrawer, { type SingleOrganizeMode } from '../components/SingleTidyDrawer.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import ListFilterBar from '../components/ui/ListFilterBar.vue'
import ReadFailureNote from '../components/ui/ReadFailureNote.vue'
import WorkbenchShell from '../components/WorkbenchShell.vue'
import {
  confirmDiscard,
  confirmDiscardDraft,
  useUnsavedChangesGuard,
} from '../composables/unsavedChanges'
import { useDebounced } from '../composables/useDebounced'
import { useSession } from '../composables/useSession'
import { useViewport } from '../composables/useViewport'
import { t, type WebMessageKey } from '../i18n'
import { icons } from '../icons'
import { isImeComposing, isTextInputTarget } from '../keyboard'
import { dreamKindIcons, dreamKindLabels, dreamModeLabels } from '../labels'
import {
  baseEntryOfSuggestion,
  BATCH_APPLY_CHUNK_SIZE,
  buildInboxRouteQuery,
  buildRelatedSuggestionsMap,
  buildSafeBatchPayload,
  countSuggestionsByKind,
  findSuggestionIdForEntry,
  formatBatchApplyToast,
  INBOX_FILTER_ORDER,
  isHighRiskSuggestion,
  isSafeForBatchSuggestion,
  orderSafeBatchItems,
  parseInboxIdQuery,
  parseInboxKindQuery,
  parseInboxScopeQuery,
  parseInboxSearchQuery,
  resolveLatestDreamRunMode,
  runChunkedBatchApply,
  suggestionRiskLevel,
  type InboxKindFilter,
  type SuggestionRiskLevel,
} from '../organize'
import {
  buildBatchApplyConfirm,
  buildBatchDismissConfirm,
  buildCrossMemoryConfirm,
  buildDismissSuggestionConfirm,
  buildFullTidyConfirm,
  buildOrganizeScheduleItems,
  buildStandardAllConfirm,
  buildStandardMenuItems,
  buildSuggestionQueueMetaTags,
  buildTidyMenuItems,
  formatReorganizeToast,
  formatSuggestionQueueImpact,
  hasDreamRequestConflict,
  resolveStandardTriggerStatus,
  suggestionTargetTitle,
  type PendingDreamConfirm,
  type PendingInboxActionConfirm,
} from '../organizeTriggers'
import { resolveOrganizeModelConfigTab } from '../modelQuickSetup'
import { entryRoute } from '../routes'
import {
  findLatestInboxFailureRun,
  isAfterWatermark,
  latestInboxFailureTimestamp,
  shouldShowInboxFailureBanner,
} from '../taskCenter'
import { formatRelative, formatScheduleInterval, formatTime } from '../time'
import {
  readStoredString,
  subscribeStoredString,
  UI_STORAGE_KEYS,
  writeStoredString,
} from '../uiState'

type InboxKey =
  Extract<WebMessageKey, `organize.inbox.${string}`> extends `organize.inbox.${infer K}` ? K : never
const ti = (k: InboxKey, params?: Record<string, string | number>) =>
  t(`organize.inbox.${k}`, params)

const FILTER_ORDER = INBOX_FILTER_ORDER

const route = useRoute()
const router = useRouter()
const toast = useToast()
const queryClient = useQueryClient()
const { me } = useSession()
const viewport = useViewport()
const isPhone = computed(() => viewport.value.width < 768)
const compactRail = computed(() => viewport.value.width < 1280)
const fullscreen = ref(false)

const inboxQuery = useQuery({
  queryKey: ['inbox'] as const,
  queryFn: () => api.inbox(),
  refetchInterval: (query) => {
    const d = query.state.data
    return d?.dreamState.running ||
      (d?.dreamState.queued?.length ?? 0) > 0 ||
      d?.embeddingBackfill?.running
      ? 2500
      : false
  },
})

const data = computed(() => inboxQuery.data.value ?? null)
const items = computed(() => data.value?.items ?? [])
const tidyPendingCount = computed(() => data.value?.tidyPendingCount ?? 0)
const standardPending = computed(() => data.value?.standardPending ?? null)
const state = computed(() => data.value?.dreamState ?? null)
const organizeModel = computed(() => data.value?.organizeModel ?? null)
const progress = computed(() => state.value?.progress ?? null)
const latestRun = computed(() => state.value?.recentRuns[0] ?? null)
const latestFailureRun = computed(() => findLatestInboxFailureRun(state.value))
const latestFailedItems = computed(() => latestFailureRun.value?.failedItems ?? [])
const latestRetryableShortIds = computed(() => [
  ...new Set(latestFailedItems.value.map((item) => item.shortId)),
])
const latestRunMode = computed<DreamMode>(() =>
  resolveLatestDreamRunMode(latestFailureRun.value, latestRun.value),
)
const hasChatModel = computed(() => Boolean(me.data.value?.hasChatModel))
const hasEmbeddingModel = computed(() => Boolean(me.data.value?.hasEmbeddingModel))
const modelConfigTab = computed(() =>
  resolveOrganizeModelConfigTab({
    hasChatModel: hasChatModel.value,
    hasEmbeddingModel: hasEmbeddingModel.value,
    organizeModel: organizeModel.value,
  }),
)
const showingEmptyOverview = computed(
  () => !inboxQuery.isPending.value && !inboxQuery.isError.value && items.value.length === 0,
)
const sweepOpen = ref(false)
const railOpen = ref(false)
const recalcOpen = ref(false)
const recalcTarget = ref<{ shortId: string; title: string; mode: SingleOrganizeMode } | null>(null)

watch(recalcOpen, (open) => {
  if (!open) void queryClient.invalidateQueries({ queryKey: ['inbox'] })
})

// ---- 失败提示水位与跨页签同步 ----
const failureDismissedAt = ref<string | null>(
  readStoredString(UI_STORAGE_KEYS.inboxFailureDismissedAt),
)
const tasksClearedBefore = ref<string | null>(readStoredString(UI_STORAGE_KEYS.tasksClearedBefore))
const dismissedWithoutTimestamp = ref(false)
const latestFailureAt = computed(() => latestInboxFailureTimestamp(state.value))

watch(latestFailureAt, (ts) => {
  if (ts) dismissedWithoutTimestamp.value = false
})

const stopDismissSync = subscribeStoredString(UI_STORAGE_KEYS.inboxFailureDismissedAt, (value) => {
  failureDismissedAt.value = value
})
const stopTasksClearSync = subscribeStoredString(UI_STORAGE_KEYS.tasksClearedBefore, (value) => {
  tasksClearedBefore.value = value
})

const showFailureBanner = computed(
  () =>
    !dismissedWithoutTimestamp.value &&
    shouldShowInboxFailureBanner(state.value, failureDismissedAt.value, tasksClearedBefore.value),
)

function dismissFailureBanner() {
  const watermark = latestFailureAt.value
  if (!watermark) {
    dismissedWithoutTimestamp.value = true
    return
  }
  if (!failureDismissedAt.value || isAfterWatermark(watermark, failureDismissedAt.value)) {
    failureDismissedAt.value = watermark
    writeStoredString(UI_STORAGE_KEYS.inboxFailureDismissedAt, watermark)
  }
}

const progressPercent = computed(() =>
  progress.value && progress.value.total > 0
    ? Math.min(100, Math.round((progress.value.processed / progress.value.total) * 100))
    : 0,
)

const activeRunningMode = computed<DreamMode>(
  () => progress.value?.mode ?? state.value?.activeTask?.mode ?? 'standard',
)

const runningStageLabel = computed(() => {
  if (progress.value?.stage) {
    return t('organize.tasks.stageInProgress', { stage: progress.value.stage })
  }
  if (activeRunningMode.value === 'tidy') return ti('runningTidy')
  if (activeRunningMode.value === 'cross_memory') return ti('runningCrossMemory')
  return ti('runningStandard')
})

const runningModeIcon = computed(() =>
  activeRunningMode.value === 'tidy'
    ? icons.tidy
    : activeRunningMode.value === 'cross_memory'
      ? icons.links
      : icons.sparkles,
)

const scheduleItems = computed(() => buildOrganizeScheduleItems(state.value))

const scheduleSummaryText = computed(() => {
  const enabled = scheduleItems.value.filter((item) => item.enabled)
  if (enabled.length === 0) return ti('scheduleOff')
  if (enabled.length === 1) {
    const only = enabled[0]!
    return `${only.label} ${formatScheduleInterval(only.intervalHours)}`
  }
  return ti('scheduleEnabledCount', { count: enabled.length })
})

// ---- 风险等级判定与队列摘要文本 ----
const baseEntryOf = baseEntryOfSuggestion
const targetTitleOf = suggestionTargetTitle
const queueImpactText = formatSuggestionQueueImpact
const isHighRisk = isHighRiskSuggestion
const riskLevelOf = suggestionRiskLevel
const isSafeForBatch = isSafeForBatchSuggestion
const queueMetaTagsOf = (s: DreamSuggestionView) =>
  buildSuggestionQueueMetaTags(s, relatedTotalCount(s.id))

function riskTagClass(level: SuggestionRiskLevel): string {
  if (level === 'high') return 'is-err'
  if (level === 'medium') return 'is-warn'
  return 'is-ok'
}

// ---- 左侧筛选与分组队列（scopeFilter 与 kindFilter 互斥单轴） ----
const kindFilter = ref<InboxKindFilter>(parseInboxKindQuery(route.query.kind))
const scopeFilter = ref<OrganizeScopeFilter>(
  kindFilter.value === 'all' ? parseInboxScopeQuery(route.query.scope) : 'all',
)
const searchInput = ref(parseInboxSearchQuery(route.query.q))
const debouncedSearch = useDebounced(searchInput, 200)

const allReviewCount = computed(() => items.value.filter((s) => !isSafeForBatch(s)).length)
const allSafeCount = computed(() => items.value.filter(isSafeForBatch).length)
const kindCounts = computed(() => countSuggestionsByKind(items.value))

const nonZeroKinds = computed<OrganizeKindOption[]>(() =>
  FILTER_ORDER.filter((k) => DREAM_KINDS.includes(k) && kindCounts.value[k] > 0).map((kind) => ({
    kind,
    count: kindCounts.value[kind],
  })),
)

watch(
  [data, kindCounts, allReviewCount, allSafeCount, kindFilter, scopeFilter],
  ([loaded, counts, reviewCnt, safeCnt, curKind, curScope]) => {
    if (!loaded) return
    if (curKind !== 'all' && counts[curKind] === 0) kindFilter.value = 'all'
    if ((curScope === 'review' && reviewCnt === 0) || (curScope === 'safe' && safeCnt === 0)) {
      scopeFilter.value = 'all'
    }
  },
  { immediate: true },
)

const activeCardDirty = ref(false)
const cardResetSeq = ref(0)

useUnsavedChangesGuard(activeCardDirty, {
  leavesOn: (to, from) =>
    parseInboxIdQuery(to.query.id) !== parseInboxIdQuery(from.query.id) ||
    parseInboxKindQuery(to.query.kind) !== parseInboxKindQuery(from.query.kind) ||
    parseInboxScopeQuery(to.query.scope) !== parseInboxScopeQuery(from.query.scope),
})

function discardActiveCardDraft() {
  cardRef.value?.discardDraft()
  cardResetSeq.value++
  activeCardDirty.value = false
}

async function confirmSwitchAway(): Promise<boolean> {
  if (cardRef.value?.isReviseBusy()) return false
  if (!activeCardDirty.value && !cardRef.value?.hasUnsavedDraft()) return true
  const ok = activeCardDirty.value ? await confirmDiscard() : await confirmDiscardDraft()
  if (!ok || cardRef.value?.isReviseBusy()) return false
  discardActiveCardDraft()
  return true
}

async function setScopeFilter(next: OrganizeScopeFilter) {
  if (next === scopeFilter.value && kindFilter.value === 'all') {
    railOpen.value = false
    return
  }
  if (!(await confirmSwitchAway())) return
  railOpen.value = false
  scopeFilter.value = next
  kindFilter.value = 'all'
}

async function setKindFilter(next: InboxKindFilter) {
  if (next === kindFilter.value && scopeFilter.value === 'all') {
    railOpen.value = false
    return
  }
  if (!(await confirmSwitchAway())) return
  railOpen.value = false
  kindFilter.value = next
  if (next !== 'all') scopeFilter.value = 'all'
}

function clearAllFilters() {
  scopeFilter.value = 'all'
  kindFilter.value = 'all'
  searchInput.value = debouncedSearch.value = ''
}

async function resetFilter() {
  if (!isFiltered.value || !(await confirmSwitchAway())) return
  clearAllFilters()
}

const isFiltered = computed(
  () =>
    kindFilter.value !== 'all' || scopeFilter.value !== 'all' || searchInput.value.trim() !== '',
)

const filteredItems = computed(() => {
  let list = items.value
  if (kindFilter.value !== 'all') {
    list = list.filter((item) => item.kind === kindFilter.value)
  } else if (scopeFilter.value === 'review') {
    list = list.filter((item) => !isSafeForBatch(item))
  } else if (scopeFilter.value === 'safe') {
    list = list.filter(isSafeForBatch)
  }
  const q = searchInput.value.trim().toLowerCase()
  if (!q) return list
  return list.filter((item) => {
    const hay = [
      targetTitleOf(item),
      dreamKindLabels[item.kind],
      queueImpactText(item),
      ...queueMetaTagsOf(item).map((tag) => tag.label),
      item.reason ?? '',
      item.proposedChangeSummary ?? '',
      ...item.entries.map((e) => `${e.shortId} ${e.title}`),
    ]
      .join(' ')
      .toLowerCase()
    return hay.includes(q)
  })
})

const visibleReviewItems = computed(() =>
  filteredItems.value.filter((item) => !isSafeForBatch(item)),
)
const visibleSafeItems = computed(() => filteredItems.value.filter(isSafeForBatch))
const orderedVisibleItems = computed(() => [...visibleReviewItems.value, ...visibleSafeItems.value])

const queueHeading = computed(() => {
  if (kindFilter.value !== 'all') return dreamKindLabels[kindFilter.value]
  if (scopeFilter.value === 'review') return t('organize.rail.review')
  if (scopeFilter.value === 'safe') return t('organize.rail.batchable')
  return t('organize.rail.allSuggestions')
})

// ---- 选中建议与可批量应用勾选 ----
const selectedId = ref<string | null>(parseInboxIdQuery(route.query.id))
const selectedSafeIds = ref<string[]>([])
const cardRef = ref<InstanceType<typeof DreamSuggestionCard> | null>(null)
const queueScrollRef = ref<HTMLElement | null>(null)
let initialSelectionScrolled = false
let pendingRoutePush = false

watch(
  () => [route.query.kind, route.query.scope, route.query.id] as const,
  ([rawKind, rawScope, rawId]) => {
    const nextKind = parseInboxKindQuery(rawKind)
    const nextScope = nextKind === 'all' ? parseInboxScopeQuery(rawScope) : 'all'
    const nextId = parseInboxIdQuery(rawId)
    if (
      (nextKind !== kindFilter.value ||
        nextScope !== scopeFilter.value ||
        nextId !== selectedId.value) &&
      cardRef.value?.hasUnsavedDraft()
    ) {
      discardActiveCardDraft()
    }
    if (nextKind !== kindFilter.value) kindFilter.value = nextKind
    if (nextScope !== scopeFilter.value) scopeFilter.value = nextScope
    if (nextId !== selectedId.value) {
      selectedId.value = nextId
      if (nextId) scrollSelectedRowIntoView(nextId)
    }
  },
)

watch(
  () => parseInboxSearchQuery(route.query.q),
  (nextQ) => {
    if (nextQ !== searchInput.value.trim()) searchInput.value = debouncedSearch.value = nextQ
  },
)

watch(
  [data, orderedVisibleItems, isPhone, () => parseInboxIdQuery(route.query.entry)],
  ([loaded, list, phone, entryShortId]) => {
    const safeValid = new Set(visibleSafeItems.value.map((i) => i.id))
    selectedSafeIds.value = selectedSafeIds.value.filter((id) => safeValid.has(id))
    if (!loaded) return
    const allValid = new Set(list.map((i) => i.id))
    if (entryShortId) {
      const matched = findSuggestionIdForEntry(items.value, entryShortId)
      if (matched) {
        if (!allValid.has(matched)) clearAllFilters()
        selectedId.value = matched
        initialSelectionScrolled = true
        scrollSelectedRowIntoView(matched)
        return
      }
    }
    if (selectedId.value && !allValid.has(selectedId.value)) {
      const stillExists = items.value.some((i) => i.id === selectedId.value)
      if (
        stillExists &&
        (activeCardDirty.value || cardRef.value?.hasUnsavedDraft() || cardRef.value?.isReviseBusy())
      )
        return
      selectedId.value = !phone ? (list[0]?.id ?? null) : null
      return
    }
    if (!phone && !selectedId.value && list.length > 0) {
      selectedId.value = list[0]!.id
      return
    }
    if (!initialSelectionScrolled && selectedId.value && allValid.has(selectedId.value)) {
      initialSelectionScrolled = true
      scrollSelectedRowIntoView(selectedId.value)
    }
  },
  { immediate: true },
)

watch(
  [data, kindFilter, scopeFilter, debouncedSearch, selectedId],
  ([loaded, nextKind, nextScope, nextQ, nextId]) => {
    const targetId = loaded ? nextId : parseInboxIdQuery(route.query.id)
    const usePush = pendingRoutePush
    pendingRoutePush = false
    const { changed, query } = buildInboxRouteQuery(route.query, {
      kind: nextKind,
      scope: nextScope,
      q: nextQ,
      id: targetId,
      clearEntry: Boolean(loaded),
    })
    if (!changed) return
    void (usePush && targetId
      ? router.push({ query: query as typeof route.query })
      : router.replace({ query: query as typeof route.query }))
  },
)

const activeIndex = computed(() =>
  orderedVisibleItems.value.findIndex((item) => item.id === selectedId.value),
)
const activeSuggestion = computed<DreamSuggestionView | null>(() =>
  selectedId.value ? (items.value.find((item) => item.id === selectedId.value) ?? null) : null,
)
const relatedSuggestionsMap = computed(() => buildRelatedSuggestionsMap(items.value))
const relatedSuggestionsForActive = computed(() => {
  const active = activeSuggestion.value
  if (!active) return []
  return (relatedSuggestionsMap.value.get(active.id) ?? []).map((item) => ({
    id: item.id,
    kind: item.kind,
    syncState: item.syncState,
  }))
})

function relatedTotalCount(id: string): number {
  const siblings = relatedSuggestionsMap.value.get(id)
  return siblings ? siblings.length + 1 : 0
}

async function selectRelatedSuggestion(id: string) {
  if (id === selectedId.value || !(await confirmSwitchAway())) return
  if (!orderedVisibleItems.value.some((item) => item.id === id)) clearAllFilters()
  pendingRoutePush = true
  selectedId.value = id
  scrollSelectedRowIntoView(id)
}

function openRecalculate(suggestion: DreamSuggestionView) {
  const base = baseEntryOf(suggestion)
  if (!base || base.kind !== 'entry' || !hasChatModel.value) return
  recalcTarget.value = {
    shortId: base.shortId,
    title: base.title,
    mode: suggestion.kind === 'tidy' ? 'tidy' : 'cross_check',
  }
  recalcOpen.value = true
}

const selectedSafeItems = computed(() =>
  visibleSafeItems.value.filter((item) => selectedSafeIds.value.includes(item.id)),
)
const allSafeSelected = computed(
  () =>
    visibleSafeItems.value.length > 0 &&
    selectedSafeItems.value.length === visibleSafeItems.value.length,
)

const activeCardBusyOrEditing = computed(() =>
  Boolean(cardRef.value?.isEditing() || cardRef.value?.isReviseBusy()),
)

async function selectSuggestion(id: string) {
  if (id === selectedId.value || !(await confirmSwitchAway())) return
  pendingRoutePush = isPhone.value
  selectedId.value = id
}

async function backToQueue() {
  if (!(await confirmSwitchAway())) return
  selectedId.value = null
}

function toggleSafeRow(id: string) {
  selectedSafeIds.value = selectedSafeIds.value.includes(id)
    ? selectedSafeIds.value.filter((x) => x !== id)
    : [...selectedSafeIds.value, id]
}

function toggleSelectAllSafe() {
  selectedSafeIds.value = allSafeSelected.value ? [] : visibleSafeItems.value.map((item) => item.id)
}

const clearSafeSelection = () => {
  selectedSafeIds.value = []
}

function scrollSelectedRowIntoView(id: string) {
  void nextTick(() => {
    const el = queueScrollRef.value?.querySelector<HTMLElement>(
      `[data-suggestion-id="${CSS.escape(id)}"]`,
    )
    el?.scrollIntoView({ block: 'nearest' })
  })
}

const isFullscreen = computed(
  () => Boolean(activeSuggestion.value) && fullscreen.value && !isPhone.value,
)

function toggleFullscreen() {
  if (activeSuggestion.value && !isPhone.value) fullscreen.value = !fullscreen.value
}

watch([isPhone, activeSuggestion], ([phone, curr]) => {
  if (phone || !curr) fullscreen.value = false
})

// ---- 触发后台整理、分级确认与取消 ----
const triggeringMode = ref<DreamMode | 'retry' | null>(null)
const cancellingDream = ref(false)
const pendingDreamConfirm = ref<PendingDreamConfirm | null>(null)
const dreamConfirmError = ref<string | null>(null)

const queuedDreamTasks = computed(() => state.value?.queued ?? [])
const queuedCount = computed(() => queuedDreamTasks.value.length)
const dreamQueueLimit = computed(() => state.value?.queueLimit ?? DREAM_QUEUE_LIMIT)
const dreamQueueFull = computed(
  () => Boolean(state.value?.running) && queuedCount.value >= dreamQueueLimit.value,
)

function isDreamRequestDisabled(req: Partial<TriggerDreamRequest>): boolean {
  if (!data.value || !hasChatModel.value || Boolean(triggeringMode.value)) return true
  if (dreamQueueFull.value) return true
  return hasDreamRequestConflict(state.value, req)
}

const standardStatus = computed(() => resolveStandardTriggerStatus(state.value))
const standardLabel = computed(() => {
  if (standardStatus.value.running) return t('organize.popover.running')
  if (standardStatus.value.queued) return ti('queuedLabel')
  return dreamModeLabels.standard
})
const standardBusy = computed(
  () => triggeringMode.value === 'standard' || standardStatus.value.running,
)
const standardDisabled = computed(() => isDreamRequestDisabled({ mode: 'standard' }))
const crossMemoryDisabled = computed(() =>
  isDreamRequestDisabled({ mode: 'cross_memory', scope: 'full_corpus' }),
)
const tidySingleDisabled = computed(
  () =>
    tidyPendingCount.value <= 0 ||
    isDreamRequestDisabled({ mode: 'tidy', pinnedFirst: true, all: true }),
)
const retryFailedBusy = computed(() => triggeringMode.value === 'retry')
const retryFailedDisabled = computed(
  () =>
    latestRetryableShortIds.value.length === 0 ||
    isDreamRequestDisabled({
      mode: latestRunMode.value,
      targetShortIds: [...latestRetryableShortIds.value],
    }),
)

function requestHeavyDreamConfirm(confirm: PendingDreamConfirm | null) {
  if (!confirm || isDreamRequestDisabled(confirm.req)) return
  railOpen.value = false
  dreamConfirmError.value = null
  pendingDreamConfirm.value = confirm
}

const openCrossMemoryConfirm = () =>
  requestHeavyDreamConfirm(buildCrossMemoryConfirm(Boolean(state.value?.running)))
const openStandardAllConfirm = () =>
  requestHeavyDreamConfirm(
    buildStandardAllConfirm(standardPending.value, Boolean(state.value?.running)),
  )
const openFullTidyConfirm = () =>
  requestHeavyDreamConfirm(
    buildFullTidyConfirm(tidyPendingCount.value, Boolean(state.value?.running)),
  )

const standardMenuItems = computed<DropdownMenuItem[][]>(() =>
  buildStandardMenuItems({
    pending: standardPending.value,
    isDisabled: isDreamRequestDisabled,
    onRunBatch: () => {
      railOpen.value = false
      void triggerDream({ mode: 'standard' })
    },
    onConfirmAll: openStandardAllConfirm,
  }),
)

const standardMenuDisabled = computed(
  () =>
    !data.value ||
    !hasChatModel.value ||
    Boolean(triggeringMode.value) ||
    dreamQueueFull.value ||
    (standardMenuItems.value[0]?.every((item) => item.disabled) ?? true),
)

const tidyMenuItems = computed<DropdownMenuItem[][]>(() =>
  buildTidyMenuItems({
    count: tidyPendingCount.value,
    isDisabled: isDreamRequestDisabled,
    onRunBatch: (limit) => {
      railOpen.value = false
      void triggerDream({ mode: 'tidy', pinnedFirst: true, limit })
    },
    onConfirmAll: openFullTidyConfirm,
  }),
)

const tidyMenuDisabled = computed(
  () =>
    !data.value ||
    !hasChatModel.value ||
    Boolean(triggeringMode.value) ||
    dreamQueueFull.value ||
    (tidyMenuItems.value[0]?.every((item) => item.disabled) ?? true),
)

async function confirmHeavyDream() {
  const pending = pendingDreamConfirm.value
  if (!pending || triggeringMode.value) return
  dreamConfirmError.value = null
  const ok = await triggerDream(pending.req, (msg) => {
    dreamConfirmError.value = msg
  })
  if (ok) pendingDreamConfirm.value = null
}

async function triggerDream(
  req: Partial<TriggerDreamRequest>,
  onError?: (message: string) => void,
): Promise<boolean> {
  if (triggeringMode.value) return false
  const mode: DreamMode = req.mode === 'tidy' || req.mode === 'cross_memory' ? req.mode : 'standard'
  const isRetry = Boolean(req.targetShortIds?.length)
  triggeringMode.value = isRetry ? 'retry' : mode
  try {
    const res = await api.runDream(req)
    if (res.started) {
      if (res.status === 'queued') {
        toast.add({
          title: t('organize.tasks.toastQueuedAtPosition', { position: res.position ?? 1 }),
          description: dreamModeLabels[mode],
          color: 'success',
        })
      } else {
        const title = isRetry
          ? ti('toastRetryStarted', { count: req.targetShortIds!.length })
          : mode === 'cross_memory'
            ? ti('toastCrossMemoryStarted')
            : mode === 'tidy'
              ? req.all
                ? ti('toastTidyAllStarted')
                : ti('toastTidyBatchStarted', { count: req.limit ?? 10 })
              : req.all
                ? ti('toastStandardAllStarted')
                : ti('toastStandardStarted')
        toast.add({ title, color: 'success' })
      }
    } else {
      const msg = res.reason ?? ti('toastNoNeedRepeat')
      if (onError) onError(msg)
      else toast.add({ title: msg, color: 'neutral' })
      await queryClient.invalidateQueries({ queryKey: ['inbox'] })
      return false
    }
    await queryClient.invalidateQueries({ queryKey: ['inbox'] })
    return true
  } catch (err) {
    const msg = err instanceof ApiError ? err.message : ti('toastTriggerFailed')
    if (onError) onError(msg)
    else toast.add({ title: msg, color: 'error' })
    return false
  } finally {
    triggeringMode.value = null
  }
}

async function triggerRetryFailed() {
  if (!latestRetryableShortIds.value.length || triggeringMode.value) return
  railOpen.value = false
  const run = latestFailureRun.value ?? latestRun.value
  if (!run) {
    void triggerDream({
      mode: latestRunMode.value,
      targetShortIds: [...latestRetryableShortIds.value],
    })
    return
  }
  triggeringMode.value = 'retry'
  try {
    const res = await api.retryDreamRun(run.id, { scope: 'failed_only' })
    const count = latestRetryableShortIds.value.length
    if (res.started) {
      if (res.status === 'queued') {
        toast.add({
          title: t('organize.tasks.toastQueuedAtPosition', { position: res.position ?? 1 }),
          description: ti('toastRetryDesc', { count }),
          color: 'success',
        })
      } else {
        toast.add({ title: ti('toastRetryStarted', { count }), color: 'success' })
      }
    } else {
      toast.add({ title: res.reason ?? ti('toastRetryUnavailable'), color: 'neutral' })
    }
    await queryClient.invalidateQueries({ queryKey: ['inbox'] })
  } catch (err) {
    toast.add({
      title: err instanceof ApiError ? err.message : ti('toastRetryFailed'),
      color: 'error',
    })
  } finally {
    triggeringMode.value = null
  }
}

async function cancelDream() {
  if (cancellingDream.value || !state.value?.running) return
  cancellingDream.value = true
  try {
    const res = await api.cancelDream()
    if (!res.cancelled) {
      toast.add({ title: t('organize.tasks.toastNoCancelDream'), color: 'neutral' })
    }
    await queryClient.invalidateQueries({ queryKey: ['inbox'] })
  } catch (err) {
    toast.add({
      title: err instanceof ApiError ? err.message : t('organize.tasks.toastCancelDreamFailed'),
      color: 'error',
    })
  } finally {
    cancellingDream.value = false
  }
}

// ---- 应用、8 秒撤销、乐观移除与批量应用 ----
const busyId = ref<string | null>(null)
const reorganizingId = ref<string | null>(null)
const batchBusy = ref(false)
const batchDismissBusy = ref(false)
const undoingKeys = new Set<string>()
const undoneKeys = new Set<string>()

function pruneInboxCache(removedIds: ReadonlySet<string>) {
  if (!removedIds.size) return
  void queryClient.cancelQueries({ queryKey: ['inbox'] })
  queryClient.setQueryData<InboxResponse>(['inbox'], (old) => {
    if (!old) return old
    const nextItems = old.items.filter((item) => !removedIds.has(item.id))
    return {
      ...old,
      items: nextItems,
      pendingCount: nextItems.length,
    }
  })
}

function advanceAfterRemovingSet(removedIds: ReadonlySet<string>) {
  if (!removedIds.size) return
  const currentSelected = selectedId.value
  let nextSelected = currentSelected
  if (currentSelected && removedIds.has(currentSelected)) {
    const list = orderedVisibleItems.value
    const idx = list.findIndex((item) => item.id === currentSelected)
    const remaining = list.filter((item) => !removedIds.has(item.id))
    const next =
      !isPhone.value && remaining.length > 0
        ? (remaining[Math.min(Math.max(0, idx), remaining.length - 1)] ?? null)
        : null
    nextSelected = next ? next.id : null
    activeCardDirty.value = false
  }
  pruneInboxCache(removedIds)
  selectedSafeIds.value = selectedSafeIds.value.filter((x) => !removedIds.has(x))
  if (currentSelected && removedIds.has(currentSelected)) {
    selectedId.value = nextSelected
  }
}

function advanceAfterRemoving(removedId: string) {
  advanceAfterRemovingSet(new Set([removedId]))
}

function showInboxActionToast(options: Omit<Parameters<typeof toast.add>[0], 'id'>) {
  toast.toasts.value = toast.toasts.value.filter(
    (item) => !String(item.id).startsWith(INBOX_ACTION_TOAST_PREFIX),
  )
  const nextId = `${INBOX_ACTION_TOAST_PREFIX}${++inboxToastSeq}`
  latestInboxToastId = nextId
  toast.add({
    orientation: 'horizontal',
    ...options,
    id: nextId,
  })
  void nextTick(() => {
    if (latestInboxToastId !== nextId) return
    toast.toasts.value = toast.toasts.value.filter(
      (item) => !String(item.id).startsWith(INBOX_ACTION_TOAST_PREFIX) || item.id === nextId,
    )
  })
}

async function undoAppliedSuggestion(
  shortId: string,
  previousVersion: number,
  appliedVersion: number,
  title: string,
) {
  const key = `${shortId}:${appliedVersion}`
  if (undoingKeys.has(key) || undoneKeys.has(key)) return
  undoingKeys.add(key)
  try {
    const restored = await api.restoreEntry(shortId, {
      version: previousVersion,
      expectedVersion: appliedVersion,
    })
    undoneKeys.add(key)
    queryClient.setQueryData(['entry', shortId], restored)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['entries'] }),
      queryClient.invalidateQueries({ queryKey: ['entry-history', shortId] }),
      queryClient.invalidateQueries({ queryKey: ['inbox'] }),
    ])
    showInboxActionToast({
      title: ti('toastUndone', { title, version: previousVersion }),
      color: 'success',
    })
  } catch (err) {
    showInboxActionToast({
      title:
        err instanceof ApiError && err.status === 409
          ? ti('toastUndoConflict', { title })
          : err instanceof ApiError
            ? err.message
            : ti('toastUndoFailed'),
      color: err instanceof ApiError && err.status === 409 ? 'warning' : 'error',
    })
  } finally {
    undoingKeys.delete(key)
  }
}

async function onApply(id: string, body: ApplySuggestionRequest) {
  if (actionConfirmBusy.value) return
  const suggestion = items.value.find((item) => item.id === id)
  busyId.value = id
  try {
    const res = await api.applySuggestion(id, body)
    const applied = res.entry
    advanceAfterRemoving(id)
    if (res.outcome === 'already_satisfied') {
      showInboxActionToast({
        title: applied
          ? ti('toastAlreadySatisfiedTitled', { title: applied.title })
          : ti('toastAlreadySatisfied'),
        color: 'neutral',
      })
    } else if (
      // 合并重复会同时软删其他重复记忆，不支持单条恢复撤销，避免误导
      suggestion?.kind !== 'merge_duplicates' &&
      applied &&
      applied.previousVersion !== undefined &&
      applied.version !== undefined
    ) {
      const { shortId, title, previousVersion, version } = applied
      showInboxActionToast({
        title: ti(res.outcome === 'rebased' ? 'toastRebasedApplied' : 'toastAppliedVersion', {
          title,
          version,
        }),
        color: 'success',
        duration: 8000,
        actions: [
          {
            label: ti('toastViewMemory'),
            icon: icons.promote,
            color: 'neutral',
            variant: 'outline',
            onClick: () => void router.push(entryRoute(shortId)),
          },
          {
            label: ti('toastUndo'),
            icon: icons.undelete,
            color: 'neutral',
            variant: 'outline',
            onClick: () => void undoAppliedSuggestion(shortId, previousVersion, version, title),
          },
        ],
      })
    } else {
      const count = res.redirectedBacklinkCount ?? 0
      const title = applied
        ? count > 0
          ? ti('toastAppliedRedirectTitled', { title: applied.title, count })
          : ti('toastAppliedTitled', { title: applied.title })
        : count > 0
          ? ti('toastAppliedRedirect', { count })
          : ti('toastApplied')
      showInboxActionToast({ title, color: 'success' })
    }
    const affectedShortIds = new Set<string>([
      ...(applied ? [applied.shortId] : []),
      ...(suggestion?.entries.map((e) => e.shortId) ?? []),
      ...(suggestion?.proposedLinks?.map((l) => l.targetShortId) ?? []),
    ])
    const redirectedAny = (res.redirectedBacklinkCount ?? 0) > 0
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['inbox'] }),
      queryClient.invalidateQueries({ queryKey: ['entries'] }),
      ...(redirectedAny
        ? [
            queryClient.invalidateQueries({ queryKey: ['entry'] }),
            queryClient.invalidateQueries({ queryKey: ['entry-history'] }),
          ]
        : [...affectedShortIds].flatMap((sid) => [
            queryClient.invalidateQueries({ queryKey: ['entry', sid] }),
            queryClient.invalidateQueries({ queryKey: ['entry-history', sid] }),
          ])),
    ])
  } catch (err) {
    showInboxActionToast({
      title: err instanceof ApiError ? err.message : ti('toastApplyFailed'),
      color: 'error',
    })
    if (err instanceof ApiError && err.status === 409) {
      void queryClient.invalidateQueries({ queryKey: ['inbox'] })
    }
  } finally {
    busyId.value = null
  }
}

async function onDismiss(id: string, onError?: (msg: string) => void): Promise<boolean> {
  if (busyId.value || batchBusy.value || batchDismissBusy.value || reorganizingId.value)
    return false
  busyId.value = id
  try {
    await api.dismissSuggestion(id)
    advanceAfterRemoving(id)
    showInboxActionToast({ title: ti('toastDismissed'), color: 'neutral' })
    void queryClient.invalidateQueries({ queryKey: ['inbox'] })
    return true
  } catch (err) {
    const msg = err instanceof ApiError ? err.message : ti('toastActionFailed')
    if (onError) onError(msg)
    else showInboxActionToast({ title: msg, color: 'error' })
    return false
  } finally {
    busyId.value = null
  }
}

async function onReorganizeSingle(id: string) {
  if (actionConfirmBusy.value || !hasChatModel.value) return
  reorganizingId.value = id
  try {
    const res = await api.reorganizeSuggestions({ suggestionIds: [id] })
    if (res.deletedCount > 0) advanceAfterRemoving(id)
    showInboxActionToast(formatReorganizeToast(res, true))
    await queryClient.invalidateQueries({ queryKey: ['inbox'] })
  } catch (err) {
    showInboxActionToast({
      title: err instanceof ApiError ? err.message : ti('toastReorganizeFailed'),
      color: 'error',
    })
  } finally {
    reorganizingId.value = null
  }
}

function onReorganizedAll() {
  selectedSafeIds.value = []
  activeCardDirty.value = false
  selectedId.value = null
}

const pendingActionConfirm = ref<PendingInboxActionConfirm | null>(null)
const actionConfirmError = ref<string | null>(null)
const actionConfirmBusy = computed(
  () =>
    busyId.value !== null ||
    reorganizingId.value !== null ||
    batchBusy.value ||
    batchDismissBusy.value,
)

function requestDismissConfirm(s: DreamSuggestionView) {
  if (actionConfirmBusy.value || cardRef.value?.isReviseBusy()) return
  actionConfirmError.value = null
  pendingActionConfirm.value = buildDismissSuggestionConfirm(s)
}

function requestBatchDismissConfirm() {
  const count = selectedSafeItems.value.length
  if (actionConfirmBusy.value || activeCardBusyOrEditing.value || !count) return
  actionConfirmError.value = null
  pendingActionConfirm.value = buildBatchDismissConfirm(count)
}

function requestBatchApplyAllSafeConfirm() {
  const chosen = visibleSafeItems.value.filter(isSafeForBatch)
  if (actionConfirmBusy.value || activeCardBusyOrEditing.value || !chosen.length) return
  actionConfirmError.value = null
  pendingActionConfirm.value = buildBatchApplyConfirm([...chosen])
}

async function confirmInboxAction() {
  const pending = pendingActionConfirm.value
  if (!pending || actionConfirmBusy.value) return
  actionConfirmError.value = null
  const setErr = (msg: string) => (actionConfirmError.value = msg)
  const ok =
    pending.kind === 'dismiss_single' && pending.suggestionId
      ? await onDismiss(pending.suggestionId, setErr)
      : pending.kind === 'batch_dismiss'
        ? await batchDismissSelected(setErr)
        : pending.kind === 'batch_apply_all_safe'
          ? await batchApplySafe(pending.targets ?? visibleSafeItems.value, setErr)
          : true
  if (ok) pendingActionConfirm.value = null
}

async function batchApplySafe(
  targets: readonly DreamSuggestionView[] = selectedSafeItems.value,
  onError?: (msg: string) => void,
): Promise<boolean> {
  const chosen = orderSafeBatchItems(targets.filter(isSafeForBatch))
  if (actionConfirmBusy.value || activeCardBusyOrEditing.value) return false
  if (!chosen.length) return true
  batchBusy.value = true
  try {
    const byId = new Map(chosen.map((s) => [s.id, s]))
    const payloadItems = chosen.map((s) => ({
      id: s.id,
      overrides: buildSafeBatchPayload(s),
    }))
    const chunked = await runChunkedBatchApply(
      payloadItems,
      (req) => api.batchApplySuggestions(req),
      BATCH_APPLY_CHUNK_SIZE,
    )
    const res = chunked.response
    const touchedShortIds = new Set<string>()
    const appliedIds = new Set<string>()
    for (const item of res.results) {
      if (item.status === 'failed') continue
      appliedIds.add(item.id)
      if (item.entry?.shortId) touchedShortIds.add(item.entry.shortId)
      const src = byId.get(item.id)
      if (src) {
        const base = baseEntryOf(src)
        if (base?.shortId) touchedShortIds.add(base.shortId)
        for (const link of src.proposedLinks ?? []) touchedShortIds.add(link.targetShortId)
      }
    }
    advanceAfterRemovingSet(appliedIds)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['inbox'] }),
      queryClient.invalidateQueries({ queryKey: ['entries'] }),
      ...[...touchedShortIds].flatMap((sid) => [
        queryClient.invalidateQueries({ queryKey: ['entry', sid] }),
        queryClient.invalidateQueries({ queryKey: ['entry-history', sid] }),
      ]),
    ])
    if (chunked.abortedError) {
      const written = res.appliedCount + res.rebasedCount
      const satisfied = res.alreadySatisfiedCount
      const failedTotal = res.failedCount + chunked.remainingCount
      const errMsg =
        chunked.abortedError instanceof ApiError
          ? chunked.abortedError.message
          : ti('batchAbortFallback')
      const parts: string[] = []
      if (written > 0) parts.push(ti('batchStatApplied', { count: written }))
      if (satisfied > 0) parts.push(ti('batchStatSatisfied', { count: satisfied }))
      parts.push(ti('batchStatIncomplete', { count: failedTotal }))
      const remaining = chosen.filter((s) => !appliedIds.has(s.id))
      if (onError && remaining.length > 0) {
        if (pendingActionConfirm.value?.kind === 'batch_apply_all_safe') {
          pendingActionConfirm.value = buildBatchApplyConfirm(remaining)
        }
        const summary = ti('toastBatchAborted', { summary: parts.join(ti('commaSeparator')) })
        onError(written + satisfied > 0 ? `${summary} · ${errMsg}` : errMsg)
        return false
      }
      showInboxActionToast({
        title: ti('toastBatchAborted', { summary: parts.join(ti('commaSeparator')) }),
        description: errMsg,
        color: written + satisfied > 0 ? 'warning' : 'error',
      })
      return true
    }
    showInboxActionToast(formatBatchApplyToast(res))
    return true
  } catch (err) {
    const msg = err instanceof ApiError ? err.message : ti('toastBatchApplyFailed')
    void queryClient.invalidateQueries({ queryKey: ['inbox'] })
    void queryClient.invalidateQueries({ queryKey: ['entries'] })
    if (onError) onError(msg)
    else showInboxActionToast({ title: msg, color: 'error' })
    return false
  } finally {
    batchBusy.value = false
  }
}

async function batchDismissSelected(onError?: (msg: string) => void): Promise<boolean> {
  const chosen = selectedSafeItems.value
  if (actionConfirmBusy.value || activeCardBusyOrEditing.value) return false
  if (!chosen.length) return true
  batchDismissBusy.value = true
  try {
    const dismissedIds = new Set<string>()
    let okCount = 0
    let failCount = 0
    let lastErr: string | null = null
    for (const s of chosen) {
      try {
        await api.dismissSuggestion(s.id)
        dismissedIds.add(s.id)
        okCount++
      } catch (err) {
        if (err instanceof ApiError) lastErr = err.message
        failCount++
      }
    }
    advanceAfterRemovingSet(dismissedIds)
    await queryClient.invalidateQueries({ queryKey: ['inbox'] })
    if (failCount === 0) {
      showInboxActionToast({
        title: ti('toastBatchDismissed', { count: okCount }),
        color: 'neutral',
      })
      return true
    }
    const partialMsg = ti('toastBatchDismissPartial', { ok: okCount, failed: failCount })
    if (onError && selectedSafeItems.value.length > 0) {
      if (pendingActionConfirm.value?.kind === 'batch_dismiss') {
        pendingActionConfirm.value = buildBatchDismissConfirm(selectedSafeItems.value.length)
      }
      onError(okCount > 0 ? partialMsg : (lastErr ?? partialMsg))
      return false
    }
    showInboxActionToast({ title: partialMsg, color: okCount > 0 ? 'warning' : 'error' })
    return true
  } finally {
    batchDismissBusy.value = false
  }
}

// ---- 键盘快捷审校流（J/K 切换、A 应用非高风险、E 编辑、D 确认忽略、Esc 退出） ----
const isQueueBusy = () =>
  Boolean(busyId.value || reorganizingId.value || batchBusy.value || batchDismissBusy.value)
const hasOpenOverlay = () =>
  Boolean(
    sweepOpen.value ||
    railOpen.value ||
    recalcOpen.value ||
    pendingDreamConfirm.value ||
    pendingActionConfirm.value ||
    document.querySelector('[role="dialog"], [data-reka-popper-content-wrapper]'),
  )

async function stepSuggestion(delta: -1 | 1) {
  if (isQueueBusy()) return
  const list = orderedVisibleItems.value
  if (!list.length) return
  const currentIndex = activeIndex.value
  const nextIndex =
    delta > 0
      ? currentIndex < 0
        ? 0
        : Math.min(list.length - 1, currentIndex + 1)
      : Math.max(0, currentIndex - 1)
  const target = list[nextIndex]
  if (!target || target.id === selectedId.value) return
  if (!(await confirmSwitchAway())) return
  if (isQueueBusy() || !orderedVisibleItems.value.some((s) => s.id === target.id)) return
  selectedId.value = target.id
  scrollSelectedRowIntoView(target.id)
}

function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || isImeComposing(event) || hasOpenOverlay()) return
  const editing = Boolean(cardRef.value?.isEditing())

  if (event.key === 'Escape') {
    if (editing) {
      event.preventDefault()
      if (cardRef.value?.canCloseEditor()) void cardRef.value.requestCloseEditor()
      return
    }
    if (isTextInputTarget(event.target)) return
    if (isFullscreen.value) {
      event.preventDefault()
      fullscreen.value = false
    } else if (isPhone.value && selectedId.value) {
      event.preventDefault()
      void backToQueue()
    }
    return
  }

  if (editing || isTextInputTarget(event.target)) return
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return

  const isArrowNav = event.key === 'ArrowDown' || event.key === 'ArrowUp'
  const key = event.key.toLowerCase()
  if (key === 'j' || key === 'k' || isArrowNav) {
    if (isArrowNav && (isFullscreen.value || (isPhone.value && Boolean(selectedId.value)))) return
    if (!orderedVisibleItems.value.length) return
    event.preventDefault()
    void stepSuggestion(key === 'j' || event.key === 'ArrowDown' ? 1 : -1)
    return
  }

  if (event.repeat) return

  const current = activeSuggestion.value
  if (!current) return

  if (key === 'a') {
    if (cardRef.value?.canApplyDirect() && !isHighRisk(current)) {
      event.preventDefault()
      cardRef.value.applyDirect()
    }
    return
  }

  if (key === 'e') {
    if (cardRef.value?.canOpenEditor()) {
      event.preventDefault()
      cardRef.value.openEditor()
    }
    return
  }

  if (key === 'd') {
    if (!actionConfirmBusy.value && !cardRef.value?.isReviseBusy()) {
      event.preventDefault()
      requestDismissConfirm(current)
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  stopDismissSync()
  stopTasksClearSync()
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <WorkbenchShell
    v-model:rail-open="railOpen"
    :fullscreen="isFullscreen"
    :mobile-pane="activeSuggestion ? 'main' : 'list'"
    :rail-title="ti('shellRailTitle')"
    :list-label="ti('shellListLabel')"
    :main-label="ti('shellMainLabel')"
    main-surface="bright"
  >
    <template #rail="{ inDrawer, closeRail }">
      <OrganizeIndexRail
        :scope-filter="scopeFilter"
        :kind-filter="kindFilter"
        :total-count="items.length"
        :review-count="allReviewCount"
        :safe-count="allSafeCount"
        :non-zero-kinds="nonZeroKinds"
        :tidy-pending-count="tidyPendingCount"
        :standard-pending="standardPending"
        :has-chat-model="hasChatModel"
        :has-embedding-model="hasEmbeddingModel"
        :model-config-tab="modelConfigTab"
        :me-loaded="Boolean(me.data.value)"
        :state="state"
        :organize-model="organizeModel"
        :schedule-items="scheduleItems"
        :schedule-summary-text="scheduleSummaryText"
        :running-stage-label="runningStageLabel"
        :running-mode-icon="runningModeIcon"
        :progress-percent="progressPercent"
        :show-failure-banner="showFailureBanner"
        :latest-failed-items="latestFailedItems"
        :latest-retryable-short-ids="latestRetryableShortIds"
        :standard-busy="standardBusy"
        :standard-label="standardLabel"
        :standard-disabled="standardDisabled"
        :standard-menu-items="standardMenuItems"
        :standard-menu-disabled="standardMenuDisabled"
        :tidy-single-disabled="tidySingleDisabled"
        :tidy-menu-disabled="tidyMenuDisabled"
        :cross-memory-disabled="crossMemoryDisabled"
        :retry-failed-busy="retryFailedBusy"
        :retry-failed-disabled="retryFailedDisabled"
        :cancelling-dream="cancellingDream"
        :queued-count="queuedCount"
        :tidy-menu-items="tidyMenuItems"
        :in-drawer="inDrawer"
        :hide-status-popover="!inDrawer && showingEmptyOverview"
        @update:scope-filter="setScopeFilter"
        @update:kind-filter="setKindFilter"
        @run-standard="(inDrawer && closeRail(), triggerDream({ mode: 'standard' }))"
        @run-tidy-single="openFullTidyConfirm"
        @run-cross-memory="openCrossMemoryConfirm"
        @open-sweep="(inDrawer && closeRail(), (sweepOpen = true))"
        @cancel-dream="cancelDream"
        @retry-failed="triggerRetryFailed"
        @dismiss-failure="dismissFailureBanner"
        @open-tasks="inDrawer && closeRail()"
      />
    </template>

    <template #list>
      <ListFilterBar
        v-model="searchInput"
        input-id="inbox-search"
        :placeholder="ti('searchPlaceholder')"
        :input-aria-label="ti('searchAriaLabel')"
        :bar-aria-label="ti('filterBarAriaLabel')"
        rail-toggle
        :show-clear="isFiltered"
        @open-rail="railOpen = true"
        @clear="resetFilter"
      >
        <template #actions>
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            :icon="icons.refresh"
            :loading="inboxQuery.isFetching.value && !state?.running"
            class="lfb-action-btn shrink-0"
            @click="inboxQuery.refetch()"
          >
            {{ t('common.refresh') }}
          </UButton>
        </template>

        <template #meta>
          <span
            class="shrink-0 font-semibold text-highlighted tabular-nums"
            :title="`${queueHeading} · ${orderedVisibleItems.length}`"
          >
            {{ queueHeading }} · {{ orderedVisibleItems.length }}
          </span>
          <span
            v-if="!isFiltered && items.length > 0"
            class="k-truncate queue-breakdown tabular-nums"
          >
            {{ ti('queueBreakdown', { review: allReviewCount, safe: allSafeCount }) }}
          </span>
        </template>

        <template #meta-actions>
          <OrganizeReorganizeAllAction
            :pending-count="data?.pendingCount ?? items.length"
            :has-chat-model="hasChatModel"
            :disabled="actionConfirmBusy || activeCardBusyOrEditing"
            :before-open="confirmSwitchAway"
            @reorganized="onReorganizedAll"
          />
        </template>
      </ListFilterBar>

      <div class="queue-notes">
        <ReadFailureNote v-if="inboxQuery.isError.value" :query="inboxQuery" />
        <OrganizeModelNotice
          :me-loaded="Boolean(me.data.value)"
          :has-chat-model="hasChatModel"
          :has-embedding-model="hasEmbeddingModel"
          :model-config-tab="modelConfigTab"
        />
      </div>

      <div ref="queueScrollRef" class="queue-scroll">
        <div v-if="inboxQuery.isPending.value" class="queue-skeletons">
          <USkeleton v-for="n in 5" :key="n" class="h-16 w-full" />
        </div>

        <template v-else-if="orderedVisibleItems.length > 0">
          <!-- 组 1：逐条核对（无批量勾选框，防高风险盲点误操作） -->
          <div v-if="visibleReviewItems.length > 0" class="queue-group">
            <div class="queue-group-head">
              <span class="queue-group-title is-risk tabular-nums">
                <UIcon :name="icons.lock" class="k-icon-13" aria-hidden="true" />
                <span>{{ ti('groupReviewHeading', { count: visibleReviewItems.length }) }}</span>
              </span>
            </div>
            <ul class="queue-list">
              <li v-for="s in visibleReviewItems" :key="s.id" :data-suggestion-id="s.id">
                <button
                  type="button"
                  class="queue-item queue-item-btn"
                  :class="[
                    `is-${riskLevelOf(s)}`,
                    { 'is-selected': activeSuggestion?.id === s.id },
                  ]"
                  :aria-current="activeSuggestion?.id === s.id ? 'true' : undefined"
                  @click="selectSuggestion(s.id)"
                >
                  <span
                    class="q-mark"
                    :class="isHighRisk(s) ? 'is-high' : 'is-medium'"
                    :title="ti(isHighRisk(s) ? 'highRiskMarkTitle' : 'mediumRiskMarkTitle')"
                    aria-hidden="true"
                  >
                    <UIcon
                      :name="isHighRisk(s) ? icons.lock : icons.reveal"
                      class="k-icon-11"
                      aria-hidden="true"
                    />
                  </span>
                  <span class="q-body">
                    <span class="q-head">
                      <span
                        class="k-tag q-kind"
                        :class="riskTagClass(riskLevelOf(s))"
                        :title="dreamKindLabels[s.kind]"
                      >
                        <UIcon
                          :name="dreamKindIcons[s.kind]"
                          class="k-icon-12"
                          aria-hidden="true"
                        />
                        <span>{{ dreamKindLabels[s.kind] }}</span>
                      </span>
                      <time class="q-time" :datetime="s.createdAt" :title="formatTime(s.createdAt)">
                        {{ formatRelative(s.createdAt) }}
                      </time>
                    </span>
                    <span class="q-title">{{ targetTitleOf(s) }}</span>
                    <span class="k-truncate q-impact tabular-nums">{{ queueImpactText(s) }}</span>
                    <span v-if="queueMetaTagsOf(s).length" class="q-meta-tags">
                      <span
                        v-for="tag in queueMetaTagsOf(s)"
                        :key="tag.key"
                        class="k-tag q-meta-tag"
                        :class="[tag.toneClass, { 'tabular-nums': tag.tabular }]"
                      >
                        <UIcon :name="tag.icon" class="k-icon-11" aria-hidden="true" />
                        <span>{{ tag.label }}</span>
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            </ul>
          </div>

          <!-- 组 2：可批量应用（仅放行 isSafeForBatch 项，复选框与主选按钮解耦避免嵌套交互控件） -->
          <div v-if="visibleSafeItems.length > 0" class="queue-group">
            <div class="queue-group-head">
              <span class="queue-group-title is-safe tabular-nums">
                <UIcon :name="icons.shieldCheck" class="k-icon-13" aria-hidden="true" />
                <span>{{ ti('groupBatchableHeading', { count: visibleSafeItems.length }) }}</span>
              </span>
              <div class="queue-group-actions">
                <UButton
                  size="xs"
                  color="neutral"
                  variant="outline"
                  :icon="allSafeSelected ? icons.cancel : icons.check"
                  :disabled="batchBusy || batchDismissBusy || activeCardBusyOrEditing"
                  class="shrink-0 whitespace-nowrap"
                  @click="toggleSelectAllSafe"
                >
                  {{
                    allSafeSelected
                      ? t('organize.actions.deselectAll')
                      : t('organize.actions.selectAll')
                  }}
                </UButton>
                <UButton
                  v-if="selectedSafeItems.length === 0"
                  size="xs"
                  color="primary"
                  variant="outline"
                  :icon="icons.listChecks"
                  :loading="batchBusy"
                  :disabled="
                    batchDismissBusy ||
                    busyId !== null ||
                    reorganizingId !== null ||
                    activeCardBusyOrEditing
                  "
                  class="shrink-0 whitespace-nowrap"
                  @click="requestBatchApplyAllSafeConfirm"
                >
                  {{ batchBusy ? ti('applying') : ti('applyAll') }}
                </UButton>
              </div>
            </div>
            <ul class="queue-list">
              <li
                v-for="s in visibleSafeItems"
                :key="s.id"
                :data-suggestion-id="s.id"
                class="queue-item is-safe"
                :class="{ 'is-selected': activeSuggestion?.id === s.id }"
              >
                <label class="q-checkbox-hit" @click.stop>
                  <UCheckbox
                    class="q-checkbox"
                    :aria-label="ti('selectBatchableAria', { title: targetTitleOf(s) })"
                    :model-value="selectedSafeIds.includes(s.id)"
                    :disabled="batchBusy || batchDismissBusy || activeCardBusyOrEditing"
                    @update:model-value="toggleSafeRow(s.id)"
                  />
                </label>
                <button
                  type="button"
                  class="q-body q-body-btn"
                  :aria-current="activeSuggestion?.id === s.id ? 'true' : undefined"
                  @click="selectSuggestion(s.id)"
                >
                  <span class="q-head">
                    <span class="k-tag is-ok q-kind" :title="dreamKindLabels[s.kind]">
                      <UIcon :name="dreamKindIcons[s.kind]" class="k-icon-12" aria-hidden="true" />
                      <span>{{ dreamKindLabels[s.kind] }}</span>
                    </span>
                    <time class="q-time" :datetime="s.createdAt" :title="formatTime(s.createdAt)">
                      {{ formatRelative(s.createdAt) }}
                    </time>
                  </span>
                  <span class="q-title">{{ targetTitleOf(s) }}</span>
                  <span class="k-truncate q-impact tabular-nums">{{ queueImpactText(s) }}</span>
                  <span v-if="queueMetaTagsOf(s).length" class="q-meta-tags">
                    <span
                      v-for="tag in queueMetaTagsOf(s)"
                      :key="tag.key"
                      class="k-tag q-meta-tag"
                      :class="[tag.toneClass, { 'tabular-nums': tag.tabular }]"
                    >
                      <UIcon :name="tag.icon" class="k-icon-11" aria-hidden="true" />
                      <span>{{ tag.label }}</span>
                    </span>
                  </span>
                </button>
              </li>
            </ul>
          </div>
        </template>

        <EmptyState
          v-else-if="!inboxQuery.isError.value"
          :icon="isFiltered && items.length > 0 ? icons.search : icons.checkCircle"
          :tone="isFiltered && items.length > 0 ? 'neutral' : 'success'"
          :title="ti(isFiltered && items.length > 0 ? 'emptyFilteredTitle' : 'emptyTitle')"
          :description="ti(isFiltered && items.length > 0 ? 'emptyFilteredDesc' : 'emptyQueueDesc')"
        >
          <template v-if="(isFiltered && items.length > 0) || compactRail" #actions>
            <UButton
              v-if="isFiltered && items.length > 0"
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.filterX"
              @click="resetFilter"
            >
              {{ t('common.clearFilters') }}
            </UButton>
            <UButton
              v-else-if="compactRail"
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.menu"
              @click="railOpen = true"
            >
              {{ ti('openRail') }}
            </UButton>
          </template>
        </EmptyState>
      </div>

      <!-- 底部批量应用操作条 -->
      <footer v-if="selectedSafeItems.length > 0" class="queue-batch-bar">
        <div class="batch-bar-top tabular-nums">
          <span>{{ ti('selectedCount', { count: selectedSafeItems.length }) }}</span>
          <UButton
            size="xs"
            color="neutral"
            variant="link"
            class="p-0 pointer-coarse:min-h-9 pointer-coarse:px-1.5"
            :disabled="batchBusy || batchDismissBusy"
            @click="clearSafeSelection"
          >
            {{ ti('clearSelection') }}
          </UButton>
        </div>
        <div class="batch-bar-actions">
          <UButton
            size="xs"
            :icon="icons.listChecks"
            :loading="batchBusy"
            :disabled="
              busyId !== null ||
              reorganizingId !== null ||
              batchDismissBusy ||
              activeCardBusyOrEditing
            "
            class="flex-1 min-w-0 whitespace-nowrap"
            @click="batchApplySafe()"
          >
            {{ ti('batchApplyBtn', { count: selectedSafeItems.length }) }}
          </UButton>
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.cancel"
            :loading="batchDismissBusy"
            :disabled="
              batchBusy || busyId !== null || reorganizingId !== null || activeCardBusyOrEditing
            "
            class="shrink-0 whitespace-nowrap"
            @click="requestBatchDismissConfirm"
          >
            {{ ti('batchDismissBtn') }}
          </UButton>
        </div>
      </footer>
    </template>

    <template #main>
      <DreamSuggestionCard
        v-if="activeSuggestion"
        :key="`${activeSuggestion.id}:${cardResetSeq}`"
        ref="cardRef"
        :suggestion="activeSuggestion"
        layout="inspector"
        :risk-level="riskLevelOf(activeSuggestion)"
        :position="activeIndex + 1"
        :total-count="orderedVisibleItems.length"
        :show-back="isPhone"
        :fullscreen="isFullscreen"
        :has-prev="activeIndex > 0"
        :has-next="activeIndex >= 0 && activeIndex < orderedVisibleItems.length - 1"
        :related-suggestions="relatedSuggestionsForActive"
        :busy="busyId === activeSuggestion.id"
        :reorganizing="reorganizingId === activeSuggestion.id"
        :disabled="
          batchBusy ||
          batchDismissBusy ||
          (busyId !== null && busyId !== activeSuggestion.id) ||
          (reorganizingId !== null && reorganizingId !== activeSuggestion.id)
        "
        @apply="onApply"
        @dismiss="activeSuggestion && requestDismissConfirm(activeSuggestion)"
        @back="backToQueue"
        @prev="stepSuggestion(-1)"
        @next="stepSuggestion(1)"
        @toggle-fullscreen="toggleFullscreen"
        @dirty-change="activeCardDirty = $event"
        @select-related="selectRelatedSuggestion"
        @recalculate="activeSuggestion && openRecalculate(activeSuggestion)"
        @reorganize="onReorganizeSingle"
      />

      <div
        v-else-if="!inboxQuery.isPending.value && !inboxQuery.isError.value && items.length > 0"
        class="flex flex-1 items-center justify-center p-6"
      >
        <EmptyState
          :icon="icons.search"
          title-tag="h1"
          :title="ti('emptyFilteredTitle')"
          :description="ti('emptyFilteredDesc')"
        >
          <template #actions>
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              :icon="icons.filterX"
              @click="resetFilter"
            >
              {{ t('common.clearFilters') }}
            </UButton>
          </template>
        </EmptyState>
      </div>

      <OrganizeEmptyWorkbench
        v-else-if="showingEmptyOverview"
        :state="state"
        :organize-model="organizeModel"
        :has-chat-model="hasChatModel"
        :has-embedding-model="hasEmbeddingModel"
        :model-config-tab="modelConfigTab"
        :me-loaded="Boolean(me.data.value)"
        :standard-pending="standardPending"
        :tidy-pending-count="tidyPendingCount"
        :schedule-items="scheduleItems"
        :show-failure-banner="showFailureBanner"
        :compact-rail="compactRail"
        @open-rail="railOpen = true"
      />
    </template>

    <HygieneSweepDrawer v-model:open="sweepOpen" />
    <SingleTidyDrawer
      v-if="recalcTarget"
      v-model:open="recalcOpen"
      :short-id="recalcTarget.shortId"
      :entry-title="recalcTarget.title"
      :mode="recalcTarget.mode"
      @applied="void queryClient.invalidateQueries({ queryKey: ['inbox'] })"
      @staged="void queryClient.invalidateQueries({ queryKey: ['inbox'] })"
    />
    <ConsequenceModal
      :open="pendingDreamConfirm !== null"
      tone="primary"
      :title="pendingDreamConfirm?.title ?? ''"
      :title-icon="pendingDreamConfirm?.icon"
      :consequences="pendingDreamConfirm?.consequences ?? []"
      :action="pendingDreamConfirm?.action ?? ti('actionStartOrganize')"
      :action-icon="pendingDreamConfirm?.icon"
      :busy="triggeringMode !== null"
      :error="dreamConfirmError"
      @confirm="confirmHeavyDream"
      @close="((pendingDreamConfirm = null), (dreamConfirmError = null))"
    />
    <ConsequenceModal
      :open="pendingActionConfirm !== null"
      :tone="pendingActionConfirm?.tone ?? 'error'"
      :title="pendingActionConfirm?.title ?? ''"
      :title-icon="pendingActionConfirm?.icon"
      :consequences="pendingActionConfirm?.consequences ?? []"
      :action="pendingActionConfirm?.action ?? ti('actionProceed')"
      :action-icon="pendingActionConfirm?.icon"
      :busy="actionConfirmBusy"
      :error="actionConfirmError"
      @confirm="confirmInboxAction"
      @close="((pendingActionConfirm = null), (actionConfirmError = null))"
    />
  </WorkbenchShell>
</template>

<style scoped>
/* ---- 中栏队列 ---- */
.queue-notes {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--ui-border);
}
.queue-notes:empty {
  display: none;
}
.queue-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.queue-skeletons {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
}
.queue-group-head {
  position: sticky;
  top: 0;
  z-index: 4;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-bg-muted);
  font-size: 12px;
}
.queue-group-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
  color: var(--ui-text-toned);
}
.queue-group-title.is-risk {
  color: var(--ui-error);
}
.queue-group-title.is-safe {
  color: var(--ui-success);
}
.queue-group-actions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.queue-list {
  display: flex;
  flex-direction: column;
}
.queue-item {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  padding: 10px 12px 10px 10px;
  border-bottom: 1px solid var(--ui-border-muted);
  border-left: 3px solid transparent;
  background: var(--ui-bg);
  text-align: left;
  transition: background-color 100ms ease;
}
.queue-item-btn {
  cursor: pointer;
}
.queue-item:hover:not(.is-selected) {
  background: var(--ui-bg-muted);
}
.queue-item-btn:focus-visible,
.q-body-btn:focus-visible {
  outline: 2px solid var(--ui-rule);
  outline-offset: -2px;
}
.queue-item.is-selected.queue-item-btn:focus-visible,
.queue-item.is-selected .q-body-btn:focus-visible {
  outline-color: var(--ui-on-selected);
}
.queue-item.is-high {
  border-left-color: var(--ui-error);
}
.queue-item.is-medium {
  border-left-color: var(--ui-warning);
}
.queue-item.is-safe {
  border-left-color: var(--ui-success);
}
.queue-item.is-selected {
  background: var(--ui-selected);
  color: var(--ui-on-selected);
  border-bottom-color: var(--ui-selected);
}
.q-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 2px;
  border: 1px solid var(--ui-border-accented);
  background: var(--ui-bg-bright);
}
.q-mark.is-high {
  border-color: var(--ui-error);
  color: var(--ui-error);
}
.q-mark.is-medium {
  border-color: var(--ui-warning);
  color: var(--ui-warning);
}
.queue-item.is-selected .q-mark {
  border-color: color-mix(in srgb, var(--ui-on-selected) 40%, transparent);
  background: transparent;
  color: var(--ui-on-selected);
}
.q-checkbox-hit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  margin-top: 1px;
  cursor: pointer;
}
.q-checkbox {
  flex: none;
}
.q-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.q-body-btn {
  text-align: left;
  cursor: pointer;
}
.q-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.q-kind {
  font-weight: 500;
}
.queue-item.is-selected .q-kind {
  border-color: color-mix(in srgb, var(--ui-on-selected) 35%, transparent);
  background: color-mix(in srgb, var(--ui-on-selected) 14%, transparent);
  color: var(--ui-on-selected);
}
.q-time {
  flex: none;
  font-size: 12px;
  color: var(--ui-text-dimmed);
}
.queue-item.is-selected .q-time {
  color: var(--ui-on-selected-muted);
}
.q-title {
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ui-text-highlighted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.queue-item.is-selected .q-title {
  font-weight: 600;
  color: var(--ui-on-selected);
}
.q-impact {
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-text-muted);
}
.queue-item.is-selected .q-impact {
  color: var(--ui-on-selected-muted);
}
.q-meta-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
}
.queue-item.is-selected .q-meta-tag {
  border-color: color-mix(in srgb, var(--ui-on-selected) 35%, transparent);
  background: color-mix(in srgb, var(--ui-on-selected) 12%, transparent);
  color: var(--ui-on-selected);
}

/* 队列底部批量操作条 */
.queue-batch-bar {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--ui-rule);
  background: var(--ui-bg-elevated);
}
.batch-bar-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-text-highlighted);
}
.batch-bar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

/* ---- 平板与窄窗 < 1280px 收敛顶栏间距 ---- */
@media (max-width: 1279.98px) {
  .queue-group-head {
    padding: 6px 10px;
  }
  .queue-breakdown {
    display: none;
  }
}
@media (max-width: 767.98px), (pointer: coarse) {
  .q-checkbox-hit {
    width: 36px;
    height: 36px;
    margin: -8px -4px -8px -8px;
  }
}
</style>
