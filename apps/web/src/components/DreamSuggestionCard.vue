<script setup lang="ts">
import {
  BOOT_MODES,
  ChangeSummary,
  Disclosure,
  effectiveBootMode,
  EntrySummary,
  EntryTitle,
  localizeContractMessage,
  mergeFallbackTopics,
  normalizeSlugList,
  REVISABLE_DREAM_KINDS,
  type ApplySuggestionRequest,
  type BootMode,
  type CaptureIntegrity,
  type DreamSuggestionKind,
  type DreamSuggestionSyncState,
  type DreamSuggestionView,
  type ReviseSuggestionRequest,
} from '@kioku/contracts'
import type { DropdownMenuItem } from '@nuxt/ui'
import { useToast } from '@nuxt/ui/composables'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { confirmDiscardDraft, DISCARD_DRAFT_OPTIONS } from '../composables/unsavedChanges'
import { useSession } from '../composables/useSession'
import { useViewport } from '../composables/useViewport'
import { isTitleOnlyTidy } from '../diff'
import { activeLocale, intlLocale, t, type WebMessageKey } from '../i18n'
import { icons } from '../icons'
import { isImeComposing } from '../keyboard'
import {
  bootModeDescriptions,
  bootModeIcons,
  bootModeLabels,
  dreamKindIcons,
  dreamKindLabels,
  dreamSyncStateIcons,
  dreamSyncStateLabels,
  dreamSyncStateShortLabels,
} from '../labels'
import { scrollIntoViewRespectingMotion, scrollToRespectingMotion } from '../motion'
import {
  buildEditedSuggestionPayload,
  computeSuggestionContentIntegrity,
  DREAM_SYNC_STATE_TAG_CLASSES,
  hasSuggestionVersionDrift,
  resolveInitialEditBootMode,
} from '../organize'
import { entryRoute } from '../routes'
import { findSecretMatches } from '../secretHint'
import { formatRelative, formatTime } from '../time'
import type { SceneScopeValue } from './SceneScopePicker.vue'
import SuggestionDeltaBody from './SuggestionDeltaBody.vue'
import SuggestionGuardStrip from './SuggestionGuardStrip.vue'
import type { WidenedScopeFlags } from './SuggestionScopeMatrix.vue'
import SuggestionSecretNotice from './SuggestionSecretNotice.vue'
import SuggestionSourceLedger from './SuggestionSourceLedger.vue'
import ActionTooltip from './ui/ActionTooltip.vue'
import {
  readSessionDiffLayout,
  writeSessionDiffLayout,
  type DiffLayoutMode,
} from './ui/DiffViewer.vue'
import NoteLine from './ui/NoteLine.vue'
import WikiText from './ui/WikiText.vue'

const props = withDefaults(
  defineProps<{
    suggestion: DreamSuggestionView
    busy: boolean
    disabled?: boolean
    reorganizing?: boolean
    layout?: 'card' | 'inspector'
    riskLevel?: 'high' | 'medium' | 'safe'
    position?: number
    totalCount?: number
    showBack?: boolean
    fullscreen?: boolean
    hasPrev?: boolean
    hasNext?: boolean
    relatedSuggestions?: readonly {
      id: string
      kind: DreamSuggestionKind
      syncState?: DreamSuggestionSyncState | undefined
    }[]
  }>(),
  {
    disabled: false,
    reorganizing: false,
    layout: 'card',
    riskLevel: 'medium',
    position: 0,
    totalCount: 0,
    showBack: false,
    fullscreen: false,
    hasPrev: false,
    hasNext: false,
    relatedSuggestions: () => [],
  },
)

const emit = defineEmits<{
  apply: [id: string, body: ApplySuggestionRequest]
  dismiss: [id: string]
  back: []
  prev: []
  next: []
  toggleFullscreen: []
  dirtyChange: [dirty: boolean]
  selectRelated: [id: string]
  recalculate: []
  reorganize: [id: string]
}>()

const editing = ref(false)
const isInspector = computed(() => props.layout === 'inspector')
const viewport = useViewport()
const isSmallPhone = computed(() => viewport.value.width < 768)
const isCompactReview = computed(() => viewport.value.height <= 760 || viewport.value.width < 840)
const diffLayout = ref<DiffLayoutMode>(readSessionDiffLayout('unified'))
watch(diffLayout, (mode) => {
  writeSessionDiffLayout(mode)
})
const deltaBodyRef = ref<InstanceType<typeof SuggestionDeltaBody> | null>(null)
const workbenchScrollRef = ref<HTMLElement | null>(null)
const isSplitDiffActive = computed(
  () => diffLayout.value === 'split' && Boolean(deltaBodyRef.value?.canSplit),
)
const metaPreviewOpen = ref(false)
const reasonExpanded = ref(false)
const showEditLatestDiff = ref(false)

const syncState = computed<DreamSuggestionSyncState>(() => props.suggestion.syncState ?? 'fresh')
const showSyncPill = computed(() => syncState.value !== 'fresh')
const isTargetDeleted = computed(() => syncState.value === 'target_deleted')
const isConflicted = computed(() => syncState.value === 'conflicted')
const isAlreadySatisfied = computed(() => syncState.value === 'already_satisfied')
const hasVersionDrift = computed(() => hasSuggestionVersionDrift(props.suggestion))

const fmtNum = (n: number) => n.toLocaleString(intlLocale.value)
const titleWithId = (title: string, shortId: string) =>
  t('organize.card.titleWithId', { title, shortId })

const riskBadge = computed(() => {
  if (props.riskLevel === 'high') {
    return { label: t('organize.card.riskHigh'), icon: icons.lock }
  }
  if (props.riskLevel === 'safe') {
    return { label: t('organize.card.riskSafe'), icon: icons.shieldCheck }
  }
  return { label: t('organize.card.riskMedium'), icon: icons.reveal }
})

const riskTagClass = computed(() => {
  if (props.riskLevel === 'high') return 'is-err'
  if (props.riskLevel === 'safe') return 'is-ok'
  return 'is-warn'
})

const syncTagClass = computed(() => DREAM_SYNC_STATE_TAG_CLASSES[syncState.value])

const { me } = useSession()
const hasChatModel = computed(() => Boolean(me.data.value?.hasChatModel))
const isRevisableKind = computed(() =>
  (REVISABLE_DREAM_KINDS as readonly string[]).includes(props.suggestion.kind),
)
const showReviseBar = computed(
  () => isRevisableKind.value && hasChatModel.value && !isTargetDeleted.value,
)

const reviseInstruction = ref('')
const reviseBusy = ref(false)
const actionLocked = computed(
  () => props.busy || props.disabled || reviseBusy.value || props.reorganizing,
)
const reviseError = ref<string | null>(null)
const revisedReason = ref<string | null>(null)
const revisedEntryVersions = ref<number[] | null>(null)
const showRevisedDiff = ref(true)
let reviseController: AbortController | null = null

function abortRevise() {
  if (reviseController) {
    reviseController.abort()
    reviseController = null
  }
}

onBeforeUnmount(() => {
  abortRevise()
})

const baseEntry = computed(() => {
  if (props.suggestion.keepId) {
    return (
      props.suggestion.entries.find((e) => e.id === props.suggestion.keepId) ??
      props.suggestion.entries[0] ??
      null
    )
  }
  return props.suggestion.entries[0] ?? null
})

const mergedSourceEntries = computed(() => {
  if (props.suggestion.kind !== 'merge_duplicates' || !baseEntry.value) return []
  return props.suggestion.entries.filter((e) => e.id !== baseEntry.value!.id)
})

const displayTitle = computed(() => {
  const proposed = props.suggestion.proposedTitle?.trim()
  const base = baseEntry.value?.title
  const fallback = t('organize.card.untitledMemory')
  return props.suggestion.kind === 'distill_episode'
    ? proposed || base || fallback
    : base || proposed || fallback
})

const knownTitles = computed<ReadonlyMap<string, { title: string }> | null>(() => {
  const map = new Map<string, { title: string }>()
  for (const entry of props.suggestion.entries) {
    if (entry.title) map.set(entry.shortId, { title: entry.title })
  }
  for (const link of props.suggestion.proposedLinks ?? []) {
    if (link.targetTitle) map.set(link.targetShortId, { title: link.targetTitle })
  }
  return map.size > 0 ? map : null
})

// 规范与精简建议的分项勾选状态
const parts = reactive({
  title: true,
  summary: true,
  topics: true,
  disclosure: true,
  content: true,
})

// 补全双链建议的逐条勾选列表
const selectedLinkShortIds = ref<string[]>([])

watch(
  () => props.suggestion.id,
  () => {
    abortRevise()
    parts.title = true
    parts.summary = true
    parts.topics = true
    parts.disclosure = true
    parts.content = true
    selectedLinkShortIds.value = (props.suggestion.proposedLinks ?? []).map((l) => l.targetShortId)
    editing.value = false
    metaPreviewOpen.value = false
    reasonExpanded.value = false
    reviseInstruction.value = ''
    reviseBusy.value = false
    reviseError.value = null
    revisedReason.value = null
    revisedEntryVersions.value = null
    showRevisedDiff.value = true
    showEditLatestDiff.value = false
  },
  { immediate: true },
)

const isTidy = computed(() => props.suggestion.kind === 'tidy')
const isLinkEntries = computed(() => props.suggestion.kind === 'link_entries')
const isAdjustBootMode = computed(() => props.suggestion.kind === 'adjust_boot_mode')
const isMergeDuplicates = computed(() => props.suggestion.kind === 'merge_duplicates')
const isMarkStale = computed(() => props.suggestion.kind === 'mark_stale')
const isDistillEpisode = computed(() => props.suggestion.kind === 'distill_episode')
const isUpdate = computed(() => props.suggestion.kind === 'update')

// 计算直接应用时实际落库的适用场景，与服务端应用时的继承回退口径一致（显式 [] 表示主动放宽该维度）
const effectiveScope = computed<SceneScopeValue>(() => {
  const s = props.suggestion
  const base = baseEntry.value
  if (s.kind === 'distill_episode') {
    const fallbackRealms = base?.realms.length
      ? base.realms
      : normalizeSlugList(s.entries.flatMap((e) => e.realms))
    return {
      envs: s.proposedEnvs !== null ? [...s.proposedEnvs] : [...(base?.envs ?? [])],
      realms: s.proposedRealms?.length ? [...s.proposedRealms] : [...fallbackRealms],
      projects: s.proposedProjects !== null ? [...s.proposedProjects] : [...(base?.projects ?? [])],
      runtimes: s.proposedRuntimes !== null ? [...s.proposedRuntimes] : [],
    }
  }
  if (s.kind === 'merge_duplicates') {
    return {
      envs:
        s.proposedEnvs !== null
          ? [...s.proposedEnvs]
          : normalizeSlugList(s.entries.flatMap((e) => e.envs)),
      realms: [...(base?.realms ?? [])],
      projects:
        s.proposedProjects !== null
          ? [...s.proposedProjects]
          : normalizeSlugList(s.entries.flatMap((e) => e.projects)),
      runtimes:
        s.proposedRuntimes !== null
          ? [...s.proposedRuntimes]
          : normalizeSlugList(s.entries.flatMap((e) => e.runtimes)),
    }
  }
  if (s.kind === 'update' || s.kind === 'tidy') {
    return {
      envs: s.proposedEnvs !== null ? [...s.proposedEnvs] : [...(base?.envs ?? [])],
      realms: s.proposedRealms?.length ? [...s.proposedRealms] : [...(base?.realms ?? [])],
      projects: s.proposedProjects !== null ? [...s.proposedProjects] : [...(base?.projects ?? [])],
      runtimes: s.proposedRuntimes !== null ? [...s.proposedRuntimes] : [...(base?.runtimes ?? [])],
    }
  }
  return {
    envs: [...(base?.envs ?? [])],
    realms: [...(base?.realms ?? [])],
    projects: [...(base?.projects ?? [])],
    runtimes: [...(base?.runtimes ?? [])],
  }
})

const baseBootMode = computed(() => (baseEntry.value ? effectiveBootMode(baseEntry.value) : 'none'))

const effectiveTopics = computed<string[]>(() => {
  const s = props.suggestion
  const base = baseEntry.value
  if (s.proposedTopics !== null) return [...s.proposedTopics]
  if (s.kind === 'distill_episode') return []
  if (s.kind === 'merge_duplicates') {
    return mergeFallbackTopics(
      base?.topics ?? [],
      s.entries.map((e) => e.topics),
    )
  }
  return [...(base?.topics ?? [])]
})

const hasTopicsChange = computed(() => {
  const s = props.suggestion
  if (s.kind === 'distill_episode' || s.proposedTopics === null || !baseEntry.value) return false
  const before = normalizeSlugList(baseEntry.value.topics)
  const proposed = normalizeSlugList(s.proposedTopics)
  return before.length !== proposed.length || before.some((v, i) => v !== proposed[i])
})

const widenedScopeFlags = computed<WidenedScopeFlags>(() => {
  const s = props.suggestion
  const base = baseEntry.value
  if (!base || isMarkStale.value || isLinkEntries.value || isAdjustBootMode.value) {
    return { projects: false, envs: false, runtimes: false }
  }
  const baseProjects = isMergeDuplicates.value
    ? normalizeSlugList(s.entries.flatMap((e) => e.projects))
    : base.projects
  const baseEnvs = isMergeDuplicates.value
    ? normalizeSlugList(s.entries.flatMap((e) => e.envs))
    : base.envs
  const baseRuntimes = isMergeDuplicates.value
    ? normalizeSlugList(s.entries.flatMap((e) => e.runtimes))
    : base.runtimes
  return {
    projects:
      s.proposedProjects !== null && s.proposedProjects.length === 0 && baseProjects.length > 0,
    envs: s.proposedEnvs !== null && s.proposedEnvs.length === 0 && baseEnvs.length > 0,
    runtimes:
      s.proposedRuntimes !== null && s.proposedRuntimes.length === 0 && baseRuntimes.length > 0,
  }
})

const hasWidenedScope = computed(
  () =>
    widenedScopeFlags.value.projects ||
    widenedScopeFlags.value.envs ||
    widenedScopeFlags.value.runtimes,
)

const showInspectorLedger = computed(
  () => props.suggestion.entries.length > 1 || isDistillEpisode.value,
)
const showCardLedger = computed(() => props.suggestion.entries.length > 1)

const distillBootMode = computed<BootMode | null>(() => {
  if (!isDistillEpisode.value) return null
  const mode = props.suggestion.proposedBootMode
  return mode && mode !== 'none' ? mode : null
})

const effectiveDisclosure = computed<string | null>(() => {
  if (isMarkStale.value || isLinkEntries.value || isAdjustBootMode.value) {
    return baseEntry.value?.disclosure?.trim() || null
  }
  const proposed = props.suggestion.proposedDisclosure?.trim()
  if (proposed) return proposed
  if (isDistillEpisode.value) return null
  return baseEntry.value?.disclosure?.trim() || null
})

const isProposedDisclosureNew = computed(() => {
  const proposed = props.suggestion.proposedDisclosure?.trim()
  if (!proposed) return false
  if (isDistillEpisode.value) return true
  return proposed !== (baseEntry.value?.disclosure?.trim() ?? '')
})

const sourceDeviceKeys = computed(() => {
  const seen = new Set<string>()
  const list: string[] = []
  for (const entry of props.suggestion.entries) {
    const key = entry.deviceKey?.trim()
    if (key && !seen.has(key)) {
      seen.add(key)
      list.push(key)
    }
  }
  return list
})

const sourceEpisodeProjects = computed<string[]>(() => {
  if (!isDistillEpisode.value) return []
  const episodes = props.suggestion.entries.filter((e) => e.kind === 'episode')
  return normalizeSlugList(episodes.flatMap((e) => e.projects))
})

const hasBootModeChange = computed(() => {
  const proposed = props.suggestion.proposedBootMode
  if (!proposed) return false
  if (isDistillEpisode.value) return proposed !== 'none'
  if (!baseEntry.value) return false
  return proposed !== effectiveBootMode(baseEntry.value)
})

const hasProposedMeta = computed(() =>
  Boolean(
    props.suggestion.proposedEnvs !== null ||
    props.suggestion.proposedRealms?.length ||
    props.suggestion.proposedProjects !== null ||
    props.suggestion.proposedRuntimes !== null ||
    (isDistillEpisode.value && props.suggestion.proposedTopics?.length) ||
    (props.suggestion.proposedDisclosure?.trim() && (!isTidy.value || parts.disclosure)) ||
    distillBootMode.value ||
    hasBootModeChange.value,
  ),
)

const showScopeReview = computed(() => {
  if (isMarkStale.value || isLinkEntries.value || isAdjustBootMode.value) return false
  return (
    isDistillEpisode.value ||
    isUpdate.value ||
    isMergeDuplicates.value ||
    hasProposedMeta.value ||
    sourceDeviceKeys.value.length > 0
  )
})
const bootModeChoices = computed(() =>
  BOOT_MODES.map((value) => ({
    value,
    label: bootModeLabels[value],
    icon: bootModeIcons[value],
  })),
)

const selectedProposedLinks = computed(() =>
  (props.suggestion.proposedLinks ?? []).filter((l) =>
    selectedLinkShortIds.value.includes(l.targetShortId),
  ),
)

function toggleProposedLink(shortId: string) {
  if (selectedLinkShortIds.value.includes(shortId)) {
    selectedLinkShortIds.value = selectedLinkShortIds.value.filter((s) => s !== shortId)
  } else {
    selectedLinkShortIds.value = [...selectedLinkShortIds.value, shortId]
  }
}

const hasTitleChange = computed(() => {
  if (isDistillEpisode.value) return false
  const proposed = props.suggestion.proposedTitle?.trim() ?? ''
  return Boolean(proposed && baseEntry.value && proposed !== baseEntry.value.title)
})

const hasSummaryChange = computed(() => {
  const proposed = props.suggestion.proposedSummary
  if (proposed === undefined || proposed === null) return false
  return proposed.trim() !== (baseEntry.value?.summary?.trim() ?? '')
})

const isClearingSummary = computed(
  () =>
    hasSummaryChange.value &&
    Boolean(baseEntry.value?.summary?.trim()) &&
    !props.suggestion.proposedSummary?.trim(),
)

const hasContentChange = computed(() =>
  Boolean(
    props.suggestion.proposedContent &&
    baseEntry.value &&
    props.suggestion.proposedContent !== baseEntry.value.content,
  ),
)

const hasArchivedNotes = computed(() => Boolean(props.suggestion.archivedNotes?.length))

const showPartialChecks = computed(
  () =>
    isTidy.value &&
    Boolean(baseEntry.value) &&
    (hasTitleChange.value ||
      hasSummaryChange.value ||
      hasTopicsChange.value ||
      isProposedDisclosureNew.value ||
      hasContentChange.value ||
      hasArchivedNotes.value),
)

const anyPartSelected = computed(() => {
  if (isLinkEntries.value) return selectedLinkShortIds.value.length > 0
  if (!showPartialChecks.value) return true
  return (
    (hasTitleChange.value && parts.title) ||
    (hasSummaryChange.value && parts.summary) ||
    (hasTopicsChange.value && parts.topics) ||
    (isProposedDisclosureNew.value && parts.disclosure) ||
    ((hasContentChange.value || hasArchivedNotes.value) && parts.content)
  )
})

const draft = reactive({
  title: '',
  summary: '',
  content: '',
  disclosure: '',
  changeSummary: '',
  applyArchivedNotes: true,
  topics: [] as string[],
  bootMode: 'none' as BootMode,
})
const draftScope = ref<SceneScopeValue>({ envs: [], realms: [], projects: [], runtimes: [] })
const initialEditSnapshot = ref('')
const initialEditContent = ref('')

function serializeDraftSnapshot(): string {
  return JSON.stringify({
    title: draft.title,
    summary: draft.summary,
    content: draft.content,
    disclosure: draft.disclosure,
    changeSummary: draft.changeSummary,
    applyArchivedNotes: draft.applyArchivedNotes,
    topics: draft.topics,
    bootMode: draft.bootMode,
    scope: draftScope.value,
  })
}

const hasUnsavedDraft = computed(
  () =>
    editing.value &&
    (revisedReason.value !== null || serializeDraftSnapshot() !== initialEditSnapshot.value),
)

watch(
  hasUnsavedDraft,
  (dirty) => {
    emit('dirtyChange', dirty)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  emit('dirtyChange', false)
})

function openEditor() {
  if (actionLocked.value) return
  const s = props.suggestion
  const base = baseEntry.value
  const preferLatestBaseContent =
    hasVersionDrift.value &&
    syncState.value === 'replayable' &&
    Boolean(base) &&
    (s.proposedContent === null || isTitleOnlyTidy(s))
  draft.title = s.proposedTitle ?? base?.title ?? ''
  draft.summary = s.proposedSummary ?? base?.summary ?? ''
  draft.content = preferLatestBaseContent
    ? base!.content
    : (s.proposedContent ?? base?.content ?? '')
  draft.disclosure = effectiveDisclosure.value ?? ''
  draft.changeSummary = s.proposedChangeSummary ?? ''
  draft.applyArchivedNotes = Boolean(s.archivedNotes?.length)
  draft.topics = [...effectiveTopics.value]
  draft.bootMode = resolveInitialEditBootMode(s)
  draftScope.value = {
    envs: [...effectiveScope.value.envs],
    realms: [...effectiveScope.value.realms],
    projects: [...effectiveScope.value.projects],
    runtimes: [...effectiveScope.value.runtimes],
  }
  initialEditContent.value = draft.content
  initialEditSnapshot.value = serializeDraftSnapshot()
  showEditLatestDiff.value = false
  editing.value = true
}

function loadLatestBaseContent() {
  const base = baseEntry.value
  if (!base) return
  draft.content = base.content
  toast.add({ title: t('organize.card.toastLoadedLatest'), color: 'neutral' })
}

function discardDraft() {
  abortRevise()
  reviseBusy.value = false
  editing.value = false
  revisedReason.value = null
  revisedEntryVersions.value = null
  reviseError.value = null
  showRevisedDiff.value = true
  showEditLatestDiff.value = false
  initialEditContent.value = ''
  initialEditSnapshot.value = ''
}

function closeEditor() {
  if (actionLocked.value) return
  editing.value = false
  revisedReason.value = null
  revisedEntryVersions.value = null
  reviseError.value = null
  showEditLatestDiff.value = false
}

async function requestCloseEditor() {
  if (!editing.value || actionLocked.value) return
  if (hasUnsavedDraft.value && !(await confirmDiscardDraft(DISCARD_DRAFT_OPTIONS))) return
  if (!editing.value || actionLocked.value) return
  closeEditor()
}

function cancelRevise() {
  if (!reviseBusy.value) return
  abortRevise()
  reviseBusy.value = false
  reviseError.value = null
  toast.add({ title: t('organize.card.toastCancelledRevise'), color: 'neutral' })
}

async function scrollToRevisePreview() {
  await nextTick()
  const preview = deltaBodyRef.value?.revisePreviewEl() ?? null
  if (!preview) return
  const scroller = workbenchScrollRef.value
  if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
    const scrollerRect = scroller.getBoundingClientRect()
    const previewRect = preview.getBoundingClientRect()
    const targetTop = Math.max(0, scroller.scrollTop + (previewRect.top - scrollerRect.top) - 16)
    scrollToRespectingMotion(scroller, targetTop)
    return
  }
  scrollIntoViewRespectingMotion(preview, { block: 'nearest' })
}

async function submitRevise() {
  const instruction = reviseInstruction.value.trim()
  if (!instruction || reviseBusy.value || props.busy || props.disabled || !showReviseBar.value) {
    return
  }
  abortRevise()
  const controller = new AbortController()
  reviseController = controller
  reviseBusy.value = true
  reviseError.value = null

  const body: ReviseSuggestionRequest = {
    instruction,
    ...(editing.value
      ? {
          ...(draft.title.trim() ? { title: draft.title.trim() } : {}),
          summary: draft.summary.replace(/[\r\n]+/g, ' ').trim() || null,
          ...(draft.content.trim() ? { content: draft.content } : {}),
          disclosure: draft.disclosure.trim() || null,
          ...(draft.changeSummary.trim() ? { changeSummary: draft.changeSummary.trim() } : {}),
          topics: draft.topics,
          envs: draftScope.value.envs,
          realms: draftScope.value.realms,
          projects: draftScope.value.projects,
          runtimes: draftScope.value.runtimes,
          bootMode: draft.bootMode,
        }
      : {}),
  }

  try {
    const res = await api.reviseInboxSuggestion(props.suggestion.id, body, controller.signal)
    if (reviseController !== controller) return
    if (!editing.value) openEditor()
    if (res.proposedTitle !== null) draft.title = res.proposedTitle
    draft.summary = res.proposedSummary ?? ''
    draft.content = res.proposedContent
    draft.disclosure = res.proposedDisclosure ?? ''
    if (res.proposedChangeSummary !== null) draft.changeSummary = res.proposedChangeSummary
    if (res.proposedTopics !== null) draft.topics = [...res.proposedTopics]
    if (res.proposedBootMode !== null) draft.bootMode = res.proposedBootMode
    draftScope.value = {
      envs: res.proposedEnvs !== null ? [...res.proposedEnvs] : [...draftScope.value.envs],
      realms: res.proposedRealms !== null ? [...res.proposedRealms] : [...draftScope.value.realms],
      projects:
        res.proposedProjects !== null ? [...res.proposedProjects] : [...draftScope.value.projects],
      runtimes:
        res.proposedRuntimes !== null ? [...res.proposedRuntimes] : [...draftScope.value.runtimes],
    }
    revisedReason.value = res.reason
    revisedEntryVersions.value = res.revisedEntryVersions ?? null
    showRevisedDiff.value = true
    showEditLatestDiff.value = false
    reviseInstruction.value = ''
    toast.add({ title: t('organize.card.toastRevisedDraft'), color: 'success' })
    void scrollToRevisePreview()
  } catch (err) {
    if (reviseController !== controller) return
    if (err instanceof Error && err.name === 'AbortError') return
    reviseError.value = err instanceof ApiError ? err.message : t('organize.card.reviseFailed')
  } finally {
    if (reviseController === controller) {
      reviseController = null
      reviseBusy.value = false
    }
  }
}

function onReviseKeydown(event: KeyboardEvent) {
  if (isImeComposing(event) || event.key !== 'Enter') return
  event.preventDefault()
  void submitRevise()
}

const reviseDiffBefore = computed(() => {
  if (isDistillEpisode.value) {
    return props.suggestion.proposedContent ?? baseEntry.value?.content ?? ''
  }
  return baseEntry.value?.content ?? ''
})

const effectiveProposedContent = computed<string | null>(() => {
  const s = props.suggestion
  if (s.kind === 'mark_stale' || s.kind === 'link_entries' || s.kind === 'adjust_boot_mode') {
    return null
  }
  if (s.kind === 'distill_episode') {
    return editing.value && revisedReason.value !== null ? draft.content : null
  }
  if (editing.value) return draft.content
  if (isTidy.value && !parts.content) return null
  return s.proposedContent
})

const integrity = computed<CaptureIntegrity | null>(() => {
  const next = effectiveProposedContent.value
  if (next === null) return null
  return computeSuggestionContentIntegrity(props.suggestion, next, {
    distillBefore: reviseDiffBefore.value,
  })
})

const toast = useToast()
const suggestionSecretWarnings = computed(() => props.suggestion.secretWarnings ?? [])
const editSecretMatches = computed(() => (editing.value ? findSecretMatches(draft.content) : []))

const editValidationProblem = computed(() => {
  if (!editing.value) return null
  const checks: [
    string,
    { safeParse: (v: string) => { success: boolean; error?: { issues: { message: string }[] } } },
    WebMessageKey,
  ][] = [
    [draft.title, EntryTitle, 'organize.card.invalidTitle'],
    [draft.summary, EntrySummary, 'organize.card.invalidSummary'],
    [draft.disclosure, Disclosure, 'organize.card.invalidDisclosure'],
    [draft.changeSummary, ChangeSummary, 'organize.card.invalidChangeSummary'],
  ]
  for (const [val, schema, fallback] of checks) {
    if (!val.trim()) continue
    const res = schema.safeParse(val)
    if (!res.success) {
      const msg = res.error?.issues[0]?.message
      return msg ? localizeContractMessage(msg, activeLocale.value) : t(fallback)
    }
  }
  return draft.content.trim() ? null : t('organize.card.emptyContent')
})

const hasLostRefs = computed(() =>
  Boolean(integrity.value && integrity.value.missingLinks.length > 0),
)

const isGuardNormal = computed(() =>
  Boolean(integrity.value && integrity.value.intact && !integrity.value.severeShrink),
)

const lengthDelta = computed(() => {
  const base = baseEntry.value
  const next = effectiveProposedContent.value
  if (!base || next === null) return null
  const before = base.content.length
  const after = next.length
  const delta = after - before
  const pct = before > 0 ? Math.round((delta / before) * 100) : 0
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
  return {
    before,
    after,
    delta,
    pct,
    deltaText: `${sign}${Math.abs(pct)}%`,
  }
})

// 正常态隐藏 0 → 0 无信息量护栏项，只在有引用或存在异常时展示
const showLinksMetric = computed(() =>
  Boolean(
    integrity.value &&
    (!isGuardNormal.value || integrity.value.linksBefore > 0 || integrity.value.linksAfter > 0),
  ),
)

const integrityMessage = computed(() => {
  const check = integrity.value
  if (!check) return null
  const sep = t('organize.card.listSep')
  if (check.missingLinks.length) {
    return t('organize.card.integrityMissingLinks', { links: check.missingLinks.join(sep) })
  }
  if (check.severeShrink) {
    return isTidy.value
      ? t('organize.card.integritySevereShrinkTidy')
      : t('organize.card.integritySevereShrink')
  }
  return t('organize.card.integrityIntact')
})

const hasDiffChanges = computed(() => {
  const next = effectiveProposedContent.value
  if (next === null) return false
  const before = baseEntry.value?.content ?? ''
  return before.replace(/\r\n/g, '\n') !== next.replace(/\r\n/g, '\n')
})

const currentBootMode = computed<BootMode>(() =>
  baseEntry.value ? effectiveBootMode(baseEntry.value) : 'none',
)

const indexPreviewSummary = computed(
  () => props.suggestion.proposedSummary?.trim() || baseEntry.value?.summary?.trim() || '',
)

const canRecalculate = computed(
  () =>
    isInspector.value &&
    isConflicted.value &&
    Boolean(baseEntry.value) &&
    baseEntry.value?.kind === 'entry' &&
    hasChatModel.value,
)

const syncBanner = computed<{
  tone: 'neutral' | 'success' | 'warning' | 'error'
  icon: string
  text: string
} | null>(() => {
  if (syncState.value === 'replayable') {
    return { tone: 'neutral', icon: icons.refresh, text: t('organize.card.syncReplayable') }
  }
  if (syncState.value === 'already_satisfied') {
    return {
      tone: 'success',
      icon: icons.checkCircle,
      text: t('organize.card.syncAlreadySatisfied'),
    }
  }
  if (syncState.value === 'conflicted') {
    let text = t('organize.card.syncConflictedDefault')
    if (canRecalculate.value && isRevisableKind.value) {
      text = t('organize.card.syncConflictedRecalcAndRevise')
    } else if (canRecalculate.value) {
      text = t('organize.card.syncConflictedRecalcOnly')
    } else if (isRevisableKind.value && hasChatModel.value) {
      text = t('organize.card.syncConflictedReviseOrEdit')
    } else if (!isMarkStale.value && !isLinkEntries.value) {
      text = t('organize.card.syncConflictedEditOnly')
    }
    return { tone: 'warning', icon: icons.warning, text }
  }
  if (syncState.value === 'target_deleted') {
    return { tone: 'error', icon: icons.remove, text: t('organize.card.syncTargetDeleted') }
  }
  return null
})

const primaryApplyLabel = computed(() => {
  if (isAlreadySatisfied.value) return t('organize.card.applyArchive')
  if (isMarkStale.value) return t('organize.card.applyMoveToTrash')
  if (isMergeDuplicates.value) return t('organize.card.applyMerge')
  if (isLinkEntries.value) {
    return t('organize.card.applySelectedLinks', { count: selectedLinkShortIds.value.length })
  }
  return isInspector.value ? t('organize.card.applyChanges') : t('organize.card.apply')
})

const primaryApplyIcon = computed(() =>
  isMarkStale.value ? icons.remove : isMergeDuplicates.value ? icons.merge : icons.check,
)

const deltaSectionTitle = computed(() => {
  if (editing.value) return t('organize.card.deltaEdit')
  if (isAdjustBootMode.value) return t('organize.card.deltaBoot')
  if (isLinkEntries.value) return t('organize.card.deltaLinks')
  if (isMergeDuplicates.value) return t('organize.card.deltaMerge')
  if (isTidy.value) return t('organize.card.deltaTidy')
  if (isDistillEpisode.value) return t('organize.card.deltaDistill')
  if (isMarkStale.value) return t('organize.card.deltaMarkStale')
  return t('organize.card.deltaUpdate')
})

const nonContentImpactNote = computed<string | null>(() => {
  if (integrity.value) return null
  if (isAdjustBootMode.value && baseEntry.value && props.suggestion.proposedBootMode) {
    const chars = fmtNum(baseEntry.value.content.length)
    if (currentBootMode.value === 'full' && props.suggestion.proposedBootMode === 'index') {
      return t('organize.card.impactBootDowngrade', { chars })
    }
    return t('organize.card.impactBootOnly')
  }
  if (isLinkEntries.value) {
    const count = selectedLinkShortIds.value.length
    return count === 1
      ? t('organize.card.impactLinksOne')
      : t('organize.card.impactLinks', { count })
  }
  if (isMarkStale.value) return t('organize.card.impactMarkStale')
  if (isDistillEpisode.value) {
    if (distillBootMode.value) {
      return t('organize.card.impactDistillWithBoot', {
        bootMode: bootModeLabels[distillBootMode.value],
      })
    }
    return t('organize.card.impactDistill')
  }
  return null
})

function applyDirect() {
  if (actionLocked.value) return
  const s = props.suggestion
  const base = baseEntry.value
  if (isLinkEntries.value) {
    emit('apply', s.id, { proposedLinks: selectedProposedLinks.value })
    return
  }
  if (showPartialChecks.value && base) {
    const allChecked =
      (!hasTitleChange.value || parts.title) &&
      (!hasSummaryChange.value || parts.summary) &&
      (!hasTopicsChange.value || parts.topics) &&
      (!isProposedDisclosureNew.value || parts.disclosure) &&
      (!(hasContentChange.value || hasArchivedNotes.value) || parts.content)
    if (!allChecked) {
      const applyTitle = hasTitleChange.value && parts.title && Boolean(s.proposedTitle?.trim())
      const applySummary = hasSummaryChange.value && parts.summary
      const applyTopics = hasTopicsChange.value && parts.topics
      const applyDisclosure = isProposedDisclosureNew.value && parts.disclosure
      const applyContent = (hasContentChange.value || hasArchivedNotes.value) && parts.content
      let changeSummary: string | undefined
      if (applyContent && s.proposedChangeSummary?.trim()) {
        changeSummary = s.proposedChangeSummary.trim()
      } else {
        const appliedLabels: string[] = []
        if (applyTitle) appliedLabels.push(t('organize.card.partTitle'))
        if (applySummary) appliedLabels.push(t('organize.card.partSummary'))
        if (applyTopics) appliedLabels.push(t('organize.card.partTopics'))
        if (applyDisclosure) appliedLabels.push(t('organize.card.partDisclosure'))
        if (appliedLabels.length) changeSummary = appliedLabels.join(t('organize.card.changeJoin'))
      }
      const body: ApplySuggestionRequest = {
        title: applyTitle ? s.proposedTitle!.trim() : base.title,
        summary: applySummary ? s.proposedSummary?.trim() || null : (base.summary ?? null),
        ...(hasTopicsChange.value
          ? { topics: applyTopics ? [...(s.proposedTopics ?? base.topics)] : [...base.topics] }
          : {}),
        ...(isProposedDisclosureNew.value
          ? {
              disclosure: applyDisclosure
                ? s.proposedDisclosure?.trim() || null
                : (base.disclosure ?? null),
            }
          : {}),
        ...(hasContentChange.value && !applyContent ? { content: base.content } : {}),
        applyArchivedNotes: applyContent && hasArchivedNotes.value,
        ...(changeSummary ? { changeSummary } : {}),
      }
      emit('apply', s.id, body)
      return
    }
  }
  emit('apply', s.id, {})
}

function applyEdited() {
  if (actionLocked.value || editValidationProblem.value) return
  const body = buildEditedSuggestionPayload(
    props.suggestion,
    {
      title: draft.title,
      summary: draft.summary,
      content: draft.content,
      disclosure: draft.disclosure,
      changeSummary: draft.changeSummary,
      applyArchivedNotes: draft.applyArchivedNotes,
      topics: draft.topics,
      envs: draftScope.value.envs,
      realms: draftScope.value.realms,
      projects: draftScope.value.projects,
      runtimes: draftScope.value.runtimes,
      bootMode: draft.bootMode,
    },
    {
      initialContent: initialEditContent.value,
      revisedEntryVersions: revisedEntryVersions.value,
    },
  )
  emit('apply', props.suggestion.id, body)
}

// 存在场景放宽或常驻等级变动时，紧凑屏也不把元信息折叠到对比块下方，防止盲批
const hasHighRiskMetaChange = computed(() => hasWidenedScope.value || hasBootModeChange.value)

const compactDiffFirst = computed(
  () =>
    isCompactReview.value &&
    effectiveProposedContent.value !== null &&
    hasDiffChanges.value &&
    !hasHighRiskMetaChange.value,
)

const metaPreviewItems = computed<string[]>(() => {
  const labels: string[] = []
  if (isMergeDuplicates.value) {
    if (hasTitleChange.value && baseEntry.value) labels.push(t('organize.card.metaMergedTitle'))
    if (hasTopicsChange.value && baseEntry.value) labels.push(t('organize.card.fieldTopics'))
    if (isClearingSummary.value) labels.push(t('organize.card.metaClearingSummary'))
    else if (props.suggestion.proposedSummary?.trim()) labels.push(t('organize.card.summaryLabel'))
    if (hasBootModeChange.value) labels.push(t('organize.card.bootModeLabel'))
    if (showScopeReview.value) labels.push(t('organize.card.fieldScope'))
    if (showScopeReview.value && effectiveDisclosure.value) {
      labels.push(t('organize.card.disclosure'))
    }
    return labels
  }
  if (hasTitleChange.value && baseEntry.value && (!isTidy.value || parts.title)) {
    labels.push(t('organize.card.fieldTitle'))
  }
  if (hasTopicsChange.value && baseEntry.value && (!isTidy.value || parts.topics)) {
    labels.push(t('organize.card.fieldTopics'))
  }
  if (!isTidy.value || parts.summary) {
    if (isClearingSummary.value) labels.push(t('organize.card.metaClearingSummary'))
    else if (props.suggestion.proposedSummary?.trim()) labels.push(t('organize.card.summaryLabel'))
  }
  if (hasBootModeChange.value) labels.push(t('organize.card.bootModeLabel'))
  if (showScopeReview.value) labels.push(t('organize.card.fieldScope'))
  if (showScopeReview.value && effectiveDisclosure.value && (!isTidy.value || parts.disclosure)) {
    labels.push(t('organize.card.disclosure'))
  }
  return labels
})

const hasMetaPreview = computed(() => metaPreviewItems.value.length > 0)

const editDriftNotice = computed(() => {
  if (!hasVersionDrift.value || revisedReason.value !== null) return null
  if (isAdjustBootMode.value) return t('organize.card.editDriftBootMode')
  if (syncState.value === 'replayable') return t('organize.card.editDriftReplayable')
  return t('organize.card.editDriftConflicted')
})

async function requestReorganize() {
  if (!hasChatModel.value || actionLocked.value) return
  if (hasUnsavedDraft.value) {
    const ok = await confirmDiscardDraft(DISCARD_DRAFT_OPTIONS)
    if (!ok || actionLocked.value) return
    discardDraft()
  }
  emit('reorganize', props.suggestion.id)
}

const mobileMoreMenuItems = computed<DropdownMenuItem[][]>(() => {
  const list: DropdownMenuItem[] = []
  list.push({
    label: t('organize.card.reorganize'),
    icon: icons.refresh,
    disabled: !hasChatModel.value || actionLocked.value,
    description: !hasChatModel.value ? t('organize.card.reorganizeNeedModel') : undefined,
    onSelect: () => void requestReorganize(),
  })
  if (canRecalculate.value && !isMarkStale.value && !isLinkEntries.value) {
    list.push({
      label: t('organize.card.deltaEdit'),
      icon: icons.edit,
      disabled: actionLocked.value || isTargetDeleted.value,
      onSelect: () => openEditor(),
    })
  }
  if (canRecalculate.value || (!isMarkStale.value && !isLinkEntries.value)) {
    list.push({
      label: t('organize.card.dismiss'),
      icon: icons.cancel,
      disabled: actionLocked.value,
      onSelect: () => emit('dismiss', props.suggestion.id),
    })
  }
  return list.length ? [list] : []
})

const vt = computed(() => {
  const base = baseEntry.value
  const check = integrity.value
  const delta = lengthDelta.value
  const sep = t('organize.card.listSep')
  const backlinks = props.suggestion.affectedBacklinkCount ?? 0
  return {
    backlinks:
      backlinks === 1
        ? t('organize.card.backlinkRedirectNoticeOne')
        : t('organize.card.backlinkRedirectNotice', { count: backlinks }),
    pos: t('organize.card.positionOfTotal', { position: props.position, total: props.totalCount }),
    openOrig: base
      ? t('organize.card.openOriginalTitle', { title: base.title, shortId: base.shortId })
      : '',
    related: t('organize.card.relatedSameMemory', { count: props.relatedSuggestions.length }),
    links: check
      ? t('organize.card.guardLinks', { before: check.linksBefore, after: check.linksAfter })
      : '',
    len: delta
      ? t('organize.card.guardLength', {
          before: fmtNum(delta.before),
          after: fmtNum(delta.after),
          delta: delta.deltaText,
        })
      : '',
    selLinks: t('organize.card.selectedLinksCount', {
      selected: selectedLinkShortIds.value.length,
      total: props.suggestion.proposedLinks?.length ?? 0,
    }),
    topicsOld: base?.topics.length ? base.topics.join(sep) : t('organize.card.unset'),
    topicsNew: effectiveTopics.value.length
      ? effectiveTopics.value.join(sep)
      : t('organize.card.cleared'),
    disclosure: isProposedDisclosureNew.value
      ? t('organize.card.proposedDisclosure')
      : t('organize.card.disclosure'),
    archived: t('organize.card.archivedNotesSummary', {
      count: props.suggestion.archivedNotes?.length ?? 0,
    }),
    partBody: hasArchivedNotes.value
      ? t('organize.card.partContentWithArchive')
      : t('organize.card.partContent'),
    revDiff: showRevisedDiff.value ? t('organize.card.hideDiff') : t('organize.card.showDiff'),
    latDiff: showEditLatestDiff.value
      ? t('organize.card.hideDiff')
      : t('organize.card.compareLatestBody'),
    bootCur:
      currentBootMode.value === 'full' && base
        ? t('organize.card.bootFullInjectDetail', { chars: fmtNum(base.content.length) })
        : bootModeDescriptions[currentBootMode.value],
    idxChars: base ? t('organize.card.charsParen', { count: fmtNum(base.content.length) }) : '',
  }
})

// 编辑态仅当输入框上方出现实时 SecretAlertBox 时让位，无正则命中时保留顶部位置清单供对照清理
const visibleSecretWarnings = computed(() =>
  !editing.value || editSecretMatches.value.length === 0 ? suggestionSecretWarnings.value : [],
)

const guardStripProps = computed(() => ({
  integrity: integrity.value,
  hasLostRefs: hasLostRefs.value,
  isTidy: isTidy.value,
  integrityMessage: integrityMessage.value ?? '',
  showLinksMetric: showLinksMetric.value,
  linksText: vt.value.links,
  lengthText: lengthDelta.value ? vt.value.len : '',
}))

const deltaBodyProps = computed(() => ({
  suggestion: props.suggestion,
  baseEntry: baseEntry.value,
  mergedSourceEntries: mergedSourceEntries.value,
  editing: editing.value,
  busy: props.busy,
  disabled: props.disabled,
  reviseBusy: reviseBusy.value,
  knownTitles: knownTitles.value,
  revisedReason: revisedReason.value,
  reviseDiffBefore: reviseDiffBefore.value,
  reviseDiffLabel: vt.value.revDiff,
  editDriftNotice: editDriftNotice.value,
  latestDiffLabel: vt.value.latDiff,
  hasLostRefs: hasLostRefs.value,
  severeShrink: Boolean(integrity.value?.severeShrink),
  integrityMessage: integrityMessage.value ?? '',
  editSecretMatches: editSecretMatches.value,
  bootModeChoices: bootModeChoices.value,
  hasArchivedNotes: hasArchivedNotes.value,
  editValidationProblem: editValidationProblem.value,
  currentBootMode: currentBootMode.value,
  bootCurrentDetail: vt.value.bootCur,
  indexPreviewChars: vt.value.idxChars,
  indexPreviewSummary: indexPreviewSummary.value,
  selectedLinkShortIds: selectedLinkShortIds.value,
  showPartialChecks: showPartialChecks.value,
  hasTitleChange: hasTitleChange.value,
  hasSummaryChange: hasSummaryChange.value,
  hasTopicsChange: hasTopicsChange.value,
  hasBootModeChange: hasBootModeChange.value,
  isClearingSummary: isClearingSummary.value,
  isProposedDisclosureNew: isProposedDisclosureNew.value,
  hasContentChange: hasContentChange.value,
  partBodyLabel: vt.value.partBody,
  compactDiffFirst: compactDiffFirst.value,
  hasMetaPreview: hasMetaPreview.value,
  metaPreviewItems: metaPreviewItems.value,
  hasHighRiskMetaChange: hasHighRiskMetaChange.value,
  showScopeReview: showScopeReview.value,
  topicsOld: vt.value.topicsOld,
  topicsNew: vt.value.topicsNew,
  effectiveScope: effectiveScope.value,
  widenedScopeFlags: widenedScopeFlags.value,
  distillBootMode: distillBootMode.value,
  effectiveTopics: effectiveTopics.value,
  effectiveDisclosure: effectiveDisclosure.value,
  disclosureLabel: vt.value.disclosure,
  sourceDeviceKeys: sourceDeviceKeys.value,
  showSourceDevices: isInspector.value ? !showInspectorLedger.value : !showCardLedger.value,
  sourceEpisodeProjects: sourceEpisodeProjects.value,
  effectiveProposedContent: effectiveProposedContent.value,
  hasDiffChanges: hasDiffChanges.value,
  archivedHeading: vt.value.archived,
  showReviseBar: showReviseBar.value,
  reviseError: reviseError.value,
}))

defineExpose({
  isEditing: () => editing.value,
  isReviseBusy: () => reviseBusy.value,
  hasUnsavedDraft: () => hasUnsavedDraft.value,
  canApplyDirect: () =>
    !editing.value && !actionLocked.value && !isTargetDeleted.value && anyPartSelected.value,
  canOpenEditor: () =>
    !editing.value &&
    !actionLocked.value &&
    !isTargetDeleted.value &&
    !isMarkStale.value &&
    !isLinkEntries.value,
  canCloseEditor: () => editing.value && !actionLocked.value,
  applyDirect,
  openEditor,
  closeEditor,
  requestCloseEditor,
  requestReorganize,
  discardDraft,
})
</script>

<template>
  <!-- 全高审校台态（整理页右栏：顶部依据与护栏 + 中央宽幅变更对比 + 底部固定决断栏） -->
  <div
    v-if="isInspector"
    class="k-pane workbench-shell"
    :class="{ 'is-fullscreen': fullscreen, 'is-split-diff': isSplitDiffActive }"
  >
    <div v-if="showBack" class="k-mobile-back mobile-back-bar">
      <UButton
        size="sm"
        color="neutral"
        variant="ghost"
        :icon="icons.back"
        class="shrink-0 whitespace-nowrap"
        @click="emit('back')"
      >
        {{ t('organize.card.backToQueue') }}
      </UButton>
      <div v-if="position && totalCount" class="mobile-back-nav">
        <UButton
          v-if="totalCount > 1"
          size="xs"
          color="neutral"
          variant="outline"
          :icon="icons.up"
          :disabled="!hasPrev || busy || disabled || reviseBusy"
          class="shrink-0 whitespace-nowrap"
          @click="emit('prev')"
        >
          {{ t('organize.card.prev') }}
        </UButton>
        <span class="mobile-back-pos tabular-nums">{{ position }} / {{ totalCount }}</span>
        <UButton
          v-if="totalCount > 1"
          size="xs"
          color="neutral"
          variant="outline"
          :icon="icons.down"
          :disabled="!hasNext || busy || disabled || reviseBusy"
          class="shrink-0 whitespace-nowrap"
          @click="emit('next')"
        >
          {{ t('organize.card.next') }}
        </UButton>
      </div>
    </div>

    <div v-else-if="fullscreen" class="fullscreen-top-bar">
      <div class="fullscreen-top-inner">
        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          :icon="icons.minimize"
          class="shrink-0 whitespace-nowrap"
          @click="emit('toggleFullscreen')"
        >
          {{ t('organize.card.exitFullscreen') }}
        </UButton>
        <div v-if="position && totalCount" class="fullscreen-top-nav">
          <span class="fullscreen-pos tabular-nums">{{ vt.pos }}</span>
          <template v-if="totalCount > 1">
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.up"
              :disabled="!hasPrev || busy || disabled || reviseBusy"
              class="shrink-0 whitespace-nowrap"
              @click="emit('prev')"
            >
              {{ t('organize.card.prev') }}
            </UButton>
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.down"
              :disabled="!hasNext || busy || disabled || reviseBusy"
              class="shrink-0 whitespace-nowrap"
              @click="emit('next')"
            >
              {{ t('organize.card.next') }}
            </UButton>
          </template>
        </div>
      </div>
    </div>

    <div ref="workbenchScrollRef" class="k-pane-scroll workbench-scroll">
      <div class="workbench-inner">
        <header class="workbench-head">
          <div class="workbench-head-top">
            <div class="workbench-badges">
              <span class="k-tag pill-strong" :class="riskTagClass">
                <UIcon
                  :name="dreamKindIcons[suggestion.kind]"
                  class="k-icon-13"
                  aria-hidden="true"
                />
                <span>{{ dreamKindLabels[suggestion.kind] }}</span>
              </span>
              <span class="k-tag pill-strong" :class="riskTagClass">
                <UIcon :name="riskBadge.icon" class="k-icon-12" aria-hidden="true" />
                <span>{{ riskBadge.label }}</span>
              </span>
              <span v-if="showSyncPill" class="k-tag pill-strong" :class="syncTagClass">
                <UIcon
                  :name="dreamSyncStateIcons[syncState]"
                  class="k-icon-12"
                  aria-hidden="true"
                />
                <span>{{ dreamSyncStateLabels[syncState] }}</span>
              </span>
              <span v-if="baseBootMode !== 'none'" class="k-tag is-neutral">
                <UIcon :name="bootModeIcons[baseBootMode]" class="k-icon-11" aria-hidden="true" />
                <span>{{ bootModeLabels[baseBootMode] }}</span>
              </span>
            </div>

            <div class="workbench-head-meta">
              <UButton
                v-if="baseEntry && !isDistillEpisode"
                size="xs"
                color="neutral"
                variant="outline"
                :icon="icons.promote"
                :to="entryRoute(baseEntry.shortId)"
                :title="vt.openOrig"
                class="shrink-0 whitespace-nowrap"
              >
                {{ t('organize.card.viewOriginal') }}
              </UButton>
              <UButton
                v-if="!showBack && !fullscreen"
                size="xs"
                color="neutral"
                variant="outline"
                :icon="icons.maximize"
                class="desktop-fullscreen-btn shrink-0 whitespace-nowrap"
                @click="emit('toggleFullscreen')"
              >
                {{ t('organize.card.fullscreen') }}
              </UButton>
              <time
                class="workbench-time"
                :datetime="suggestion.createdAt"
                :title="formatTime(suggestion.createdAt)"
              >
                {{ formatRelative(suggestion.createdAt) }}
              </time>
            </div>
          </div>

          <h1 class="workbench-title">{{ displayTitle }}</h1>

          <p
            class="workbench-reason"
            :class="{ 'is-clamped': isSmallPhone && !reasonExpanded }"
            @click="isSmallPhone && (reasonExpanded = !reasonExpanded)"
          >
            <span class="workbench-reason-label mr-1.5">
              <UIcon :name="icons.lightbulb" class="k-icon-14" aria-hidden="true" />
              <span>{{ t('organize.card.reasonLabel') }}</span>
            </span>
            <WikiText
              :text="suggestion.reason"
              :titles="knownTitles"
              :mark-missing="false"
              compact
            />
          </p>

          <div v-if="relatedSuggestions.length > 0" class="related-bar">
            <span class="related-bar-label tabular-nums">
              <UIcon :name="icons.layers" class="k-icon-12" aria-hidden="true" />
              <span>{{ vt.related }}</span>
            </span>
            <div class="related-chips">
              <UButton
                v-for="rel in relatedSuggestions"
                :key="rel.id"
                size="xs"
                color="neutral"
                variant="outline"
                :icon="dreamKindIcons[rel.kind]"
                :disabled="busy || disabled || reviseBusy"
                class="related-switch-btn shrink-0 whitespace-nowrap"
                @click="emit('selectRelated', rel.id)"
              >
                <span>{{ dreamKindLabels[rel.kind] }}</span>
                <span
                  v-if="rel.syncState && rel.syncState !== 'fresh'"
                  class="related-state-text"
                  :class="`is-${rel.syncState}`"
                >
                  {{ dreamSyncStateShortLabels[rel.syncState] }}
                </span>
              </UButton>
            </div>
          </div>
        </header>

        <!-- 同步状态提示（兼容应用 / 已满足 / 冲突需重算 / 原记忆已删除） -->
        <NoteLine v-if="syncBanner" :tone="syncBanner.tone" flush :icon="syncBanner.icon">
          {{ syncBanner.text }}
        </NoteLine>

        <!-- 合并重复时的全库反链自动重定向提示 -->
        <NoteLine
          v-if="isMergeDuplicates && (suggestion.affectedBacklinkCount ?? 0) > 0"
          tone="warning"
          flush
        >
          {{ vt.backlinks }}
        </NoteLine>

        <!-- 整理发现的疑似明文凭据提示 -->
        <SuggestionSecretNotice :warnings="visibleSecretWarnings" />

        <!-- 完整性护栏 / 改动影响条 -->
        <SuggestionGuardStrip
          v-bind="guardStripProps"
          :non-content-impact-note="nonContentImpactNote"
          :is-mark-stale="isMarkStale"
        />

        <!-- 涉及记忆（多条或会话摘要提炼时呈现单行对齐源清单） -->
        <SuggestionSourceLedger
          v-if="showInspectorLedger"
          :entries="suggestion.entries"
          :keep-id="suggestion.keepId"
          :is-merge-duplicates="isMergeDuplicates"
        />

        <section class="k-card workbench-delta" :aria-label="t('organize.card.deltaAria')">
          <div class="section-eyebrow">
            <span class="eyebrow-lead">
              <UIcon
                :name="editing ? icons.edit : dreamKindIcons[suggestion.kind]"
                class="k-icon-14"
                aria-hidden="true"
              />
              <span>{{ deltaSectionTitle }}</span>
            </span>
            <span
              v-if="!editing && isLinkEntries && suggestion.proposedLinks?.length"
              class="tabular-nums"
            >
              {{ vt.selLinks }}
            </span>
          </div>

          <SuggestionDeltaBody
            ref="deltaBodyRef"
            v-bind="deltaBodyProps"
            v-model:draft-title="draft.title"
            v-model:draft-topics="draft.topics"
            v-model:draft-summary="draft.summary"
            v-model:draft-content="draft.content"
            v-model:draft-disclosure="draft.disclosure"
            v-model:draft-change-summary="draft.changeSummary"
            v-model:draft-boot-mode="draft.bootMode"
            v-model:draft-apply-archived-notes="draft.applyArchivedNotes"
            v-model:draft-scope="draftScope"
            v-model:show-revised-diff="showRevisedDiff"
            v-model:show-edit-latest-diff="showEditLatestDiff"
            v-model:part-title="parts.title"
            v-model:part-summary="parts.summary"
            v-model:part-topics="parts.topics"
            v-model:part-disclosure="parts.disclosure"
            v-model:part-content="parts.content"
            v-model:meta-preview-open="metaPreviewOpen"
            v-model:diff-layout="diffLayout"
            v-model:revise-instruction="reviseInstruction"
            mode="inspector"
            @load-latest-base="loadLatestBaseContent"
            @toggle-proposed-link="toggleProposedLink"
            @revise-keydown="onReviseKeydown"
            @submit-revise="submitRevise"
            @cancel-revise="cancelRevise"
          />
        </section>
      </div>
    </div>

    <footer class="workbench-decision-bar" :aria-label="t('organize.card.decisionBarAria')">
      <div class="decision-bar-inner">
        <div class="decision-actions">
          <template v-if="!editing">
            <UButton
              size="sm"
              :color="isMarkStale ? 'error' : 'primary'"
              :icon="primaryApplyIcon"
              :loading="busy"
              :disabled="actionLocked || isTargetDeleted || !anyPartSelected"
              class="shrink-0 whitespace-nowrap"
              @click="applyDirect"
            >
              <span>{{ primaryApplyLabel }}</span>
              <span
                v-if="riskLevel !== 'high' && !isTargetDeleted"
                class="k-kbd-hint"
                aria-hidden="true"
              >
                <UKbd value="a" variant="solid" />
              </span>
            </UButton>
            <template v-if="isSmallPhone">
              <UButton
                v-if="canRecalculate"
                size="sm"
                color="neutral"
                variant="outline"
                :icon="icons.refresh"
                :disabled="actionLocked"
                class="shrink-0 whitespace-nowrap"
                @click="emit('recalculate')"
              >
                {{ t('organize.card.recalculateShort') }}
              </UButton>
              <UButton
                v-else-if="!isMarkStale && !isLinkEntries"
                size="sm"
                color="neutral"
                variant="outline"
                :icon="icons.edit"
                :disabled="actionLocked || isTargetDeleted"
                class="shrink-0 whitespace-nowrap"
                @click="openEditor"
              >
                {{ t('organize.card.editShort') }}
              </UButton>
              <UButton
                v-else
                size="sm"
                color="neutral"
                variant="ghost"
                :icon="icons.cancel"
                :disabled="actionLocked"
                class="shrink-0 whitespace-nowrap"
                @click="emit('dismiss', suggestion.id)"
              >
                {{ t('organize.card.dismiss') }}
              </UButton>
              <UDropdownMenu
                v-if="mobileMoreMenuItems.length"
                :items="mobileMoreMenuItems"
                :content="{ align: 'end', side: 'top' }"
                :ui="{ content: 'min-w-40' }"
              >
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :trailing-icon="icons.chevronDown"
                  :aria-label="t('organize.card.moreActionsAria')"
                  class="shrink-0 whitespace-nowrap"
                >
                  {{ t('organize.card.more') }}
                </UButton>
              </UDropdownMenu>
            </template>
            <template v-else>
              <UButton
                v-if="canRecalculate"
                size="sm"
                color="neutral"
                variant="outline"
                :icon="icons.refresh"
                :disabled="actionLocked"
                @click="emit('recalculate')"
              >
                {{ t('organize.card.recalculateOnly') }}
              </UButton>
              <ActionTooltip
                :text="!hasChatModel ? t('organize.card.reorganizeNeedModel') : null"
                :target-disabled="!hasChatModel"
              >
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :icon="icons.refresh"
                  :loading="reorganizing"
                  :disabled="!hasChatModel || actionLocked"
                  @click="requestReorganize"
                >
                  {{ t('organize.card.reorganize') }}
                </UButton>
              </ActionTooltip>
              <UButton
                v-if="!isMarkStale && !isLinkEntries"
                size="sm"
                color="neutral"
                variant="outline"
                :icon="icons.edit"
                :disabled="actionLocked || isTargetDeleted"
                @click="openEditor"
              >
                <span>{{ t('organize.card.deltaEdit') }}</span>
                <span class="k-kbd-hint" aria-hidden="true">
                  <UKbd value="e" variant="subtle" />
                </span>
              </UButton>
              <UButton
                size="sm"
                color="neutral"
                variant="ghost"
                :icon="icons.cancel"
                :disabled="actionLocked"
                @click="emit('dismiss', suggestion.id)"
              >
                <span>{{ t('organize.card.dismiss') }}</span>
                <span class="k-kbd-hint" aria-hidden="true">
                  <UKbd value="d" variant="subtle" />
                </span>
              </UButton>
            </template>
          </template>
          <template v-else>
            <UButton
              size="sm"
              :icon="icons.check"
              :loading="busy"
              :disabled="actionLocked || Boolean(editValidationProblem)"
              @click="applyEdited"
            >
              {{ t('organize.card.saveAndApply') }}
            </UButton>
            <UButton
              size="sm"
              color="neutral"
              variant="ghost"
              :icon="icons.cancel"
              :disabled="actionLocked"
              @click="requestCloseEditor"
            >
              <span>{{ t('organize.card.exitEdit') }}</span>
              <span class="k-kbd-hint" aria-hidden="true">
                <UKbd value="escape" variant="subtle" />
              </span>
            </UButton>
          </template>
        </div>

        <div v-if="position && totalCount" class="decision-meta tabular-nums">
          <span class="decision-pos">{{ vt.pos }}</span>
        </div>
      </div>
    </footer>
  </div>

  <!-- 独立卡片态（用于单条深度查重抽屉等场景） -->
  <article v-else class="k-card suggestion-card">
    <header class="card-head">
      <div class="card-head-main">
        <span class="k-tag pill-strong is-card-kind">
          <UIcon :name="dreamKindIcons[suggestion.kind]" class="k-icon-13" aria-hidden="true" />
          <span>{{ dreamKindLabels[suggestion.kind] }}</span>
        </span>
        <span
          class="card-target-title"
          :title="baseEntry ? titleWithId(displayTitle, baseEntry.shortId) : displayTitle"
        >
          {{ displayTitle }}
        </span>
        <span v-if="showSyncPill" class="k-tag pill-strong" :class="syncTagClass">
          <UIcon :name="dreamSyncStateIcons[syncState]" class="k-icon-12" aria-hidden="true" />
          <span>{{ dreamSyncStateLabels[syncState] }}</span>
        </span>
        <span v-if="baseBootMode !== 'none'" class="k-tag is-neutral">
          <UIcon :name="bootModeIcons[baseBootMode]" class="k-icon-11" aria-hidden="true" />
          <span>{{ bootModeLabels[baseBootMode] }}</span>
        </span>
      </div>
      <time
        class="text-xs text-muted"
        :datetime="suggestion.createdAt"
        :title="formatTime(suggestion.createdAt)"
      >
        {{ formatRelative(suggestion.createdAt) }}
      </time>
    </header>

    <NoteLine v-if="syncBanner" :tone="syncBanner.tone" flush :icon="syncBanner.icon">
      {{ syncBanner.text }}
    </NoteLine>

    <!-- 整理发现的疑似明文凭据提示 -->
    <SuggestionSecretNotice :warnings="visibleSecretWarnings" />

    <!-- 唯一亮纸核心变更区 -->
    <div class="k-card card-delta-surface">
      <SuggestionDeltaBody
        ref="deltaBodyRef"
        v-bind="deltaBodyProps"
        v-model:draft-title="draft.title"
        v-model:draft-topics="draft.topics"
        v-model:draft-summary="draft.summary"
        v-model:draft-content="draft.content"
        v-model:draft-disclosure="draft.disclosure"
        v-model:draft-change-summary="draft.changeSummary"
        v-model:draft-boot-mode="draft.bootMode"
        v-model:draft-apply-archived-notes="draft.applyArchivedNotes"
        v-model:draft-scope="draftScope"
        v-model:show-revised-diff="showRevisedDiff"
        v-model:show-edit-latest-diff="showEditLatestDiff"
        v-model:part-title="parts.title"
        v-model:part-summary="parts.summary"
        v-model:part-topics="parts.topics"
        v-model:part-disclosure="parts.disclosure"
        v-model:part-content="parts.content"
        v-model:meta-preview-open="metaPreviewOpen"
        v-model:diff-layout="diffLayout"
        v-model:revise-instruction="reviseInstruction"
        mode="card"
        @load-latest-base="loadLatestBaseContent"
        @toggle-proposed-link="toggleProposedLink"
        @revise-keydown="onReviseKeydown"
        @submit-revise="submitRevise"
        @cancel-revise="cancelRevise"
      />
    </div>

    <!-- 弱化整理的 AI 理由行 -->
    <p class="card-reason">
      <span class="card-reason-prefix mr-1.5">
        <UIcon :name="icons.lightbulb" class="k-icon-13" aria-hidden="true" />
        <span>{{ t('organize.card.reasonLabel') }}</span>
      </span>
      <WikiText :text="suggestion.reason" :titles="knownTitles" :mark-missing="false" compact />
    </p>

    <SuggestionSourceLedger
      v-if="showCardLedger"
      :entries="suggestion.entries"
      :keep-id="suggestion.keepId"
      :is-merge-duplicates="isMergeDuplicates"
      compact
    />

    <!-- 合并重复时的全库反链自动重定向提示 -->
    <NoteLine
      v-if="isMergeDuplicates && (suggestion.affectedBacklinkCount ?? 0) > 0"
      tone="warning"
      flush
    >
      {{ vt.backlinks }}
    </NoteLine>

    <!-- 完整性护栏条 -->
    <SuggestionGuardStrip v-bind="guardStripProps" />

    <footer class="card-actions">
      <template v-if="!editing">
        <UButton
          size="sm"
          :color="isMarkStale ? 'error' : 'primary'"
          :icon="primaryApplyIcon"
          :loading="busy"
          :disabled="actionLocked || isTargetDeleted || !anyPartSelected"
          @click="applyDirect"
        >
          {{ primaryApplyLabel }}
        </UButton>
        <UButton
          v-if="!isMarkStale && !isLinkEntries"
          size="sm"
          color="neutral"
          variant="outline"
          :icon="icons.edit"
          :disabled="actionLocked || isTargetDeleted"
          @click="openEditor"
        >
          {{ t('organize.card.deltaEdit') }}
        </UButton>
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          :icon="icons.cancel"
          :disabled="actionLocked"
          @click="emit('dismiss', suggestion.id)"
        >
          {{ t('organize.card.dismiss') }}
        </UButton>
      </template>
      <template v-else>
        <UButton
          size="sm"
          :icon="icons.check"
          :loading="busy"
          :disabled="actionLocked || Boolean(editValidationProblem)"
          @click="applyEdited"
        >
          {{ t('organize.card.saveAndApply') }}
        </UButton>
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          :icon="icons.cancel"
          :disabled="actionLocked"
          @click="requestCloseEditor"
        >
          {{ t('organize.card.exitEdit') }}
        </UButton>
      </template>
    </footer>
  </article>
</template>

<style scoped>
/* ---- 全高审校台态（整理页右栏） ---- */
.workbench-shell {
  background: var(--ui-bg-bright);
}
.mobile-back-bar {
  background: var(--ui-bg);
}
.mobile-back-nav {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.mobile-back-pos {
  font-size: 12px;
  color: var(--ui-text-muted);
}
.fullscreen-top-bar {
  flex: none;
  padding: 6px 28px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-bg);
}
.fullscreen-top-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  width: 100%;
  max-width: 1360px;
  margin-inline: auto;
}
.fullscreen-top-nav {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}
.fullscreen-pos {
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-text-toned);
}
.workbench-scroll {
  container-type: inline-size;
}
.workbench-inner {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 980px;
  margin-inline: auto;
}
.workbench-shell.is-split-diff .workbench-inner,
.workbench-shell.is-split-diff .decision-bar-inner {
  max-width: 1240px;
}
.workbench-shell.is-fullscreen .workbench-inner,
.workbench-shell.is-fullscreen .decision-bar-inner {
  max-width: 1360px;
}
.workbench-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ui-border);
}
.workbench-head-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}
.workbench-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.workbench-head-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  flex: none;
}
.workbench-time {
  font-size: 12px;
  color: var(--ui-text-muted);
}
.workbench-title {
  font-size: 22px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ui-text-highlighted);
  overflow-wrap: anywhere;
}
.workbench-reason {
  font-size: 14px;
  line-height: 1.6;
  color: var(--ui-text-toned);
  overflow-wrap: anywhere;
}
.workbench-reason-label,
.card-reason-prefix {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  vertical-align: text-bottom;
  font-weight: 600;
  color: var(--ui-text-muted);
}
.pill-strong {
  font-weight: 500;
}
.pill-strong.is-card-kind {
  border-color: var(--ui-rule);
  color: var(--ui-text-highlighted);
}
.related-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding-top: 4px;
}
.related-bar-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-text-muted);
}
.related-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.related-state-text {
  padding-left: 5px;
  border-left: 1px solid var(--ui-border);
  font-size: 12px;
  color: var(--ui-text-muted);
}
.related-state-text.is-replayable {
  color: var(--ui-info);
}
.related-state-text.is-already_satisfied {
  color: var(--ui-success);
}
.related-state-text.is-conflicted {
  color: var(--ui-warning);
}
.related-state-text.is-target_deleted {
  color: var(--ui-error);
}
.workbench-delta {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  background: var(--ui-bg-bright);
}
.workbench-decision-bar {
  flex: none;
  padding: 10px 28px;
  border-top: 1px solid var(--ui-rule);
  background: var(--ui-bg);
}
.decision-bar-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  width: 100%;
  max-width: 980px;
  margin-inline: auto;
}
.decision-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.decision-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  color: var(--ui-text-muted);
}
.decision-pos {
  font-weight: 500;
  color: var(--ui-text-toned);
}
.section-eyebrow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-text-muted);
}
.eyebrow-lead {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* ---- 独立卡片态 ---- */
.suggestion-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 18px;
  border-color: var(--ui-border-accented);
}
.card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.card-head-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.card-target-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  overflow-wrap: anywhere;
}
.card-delta-surface {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  background: var(--ui-bg-bright);
}
.card-reason {
  font-size: 13px;
  line-height: 1.6;
  color: var(--ui-text-toned);
  overflow-wrap: anywhere;
}
.card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 4px;
}

@media (max-width: 1279.98px) {
  .fullscreen-top-bar {
    padding: 6px 20px;
  }
  .workbench-scroll {
    padding: 16px 20px 24px;
  }
  .workbench-decision-bar {
    padding: 10px 20px;
  }
}
@media (max-height: 760px), (max-width: 767.98px) {
  .workbench-inner {
    gap: 8px;
  }
  .workbench-head {
    gap: 5px;
    padding-bottom: 8px;
  }
  .workbench-reason {
    font-size: 13px;
    line-height: 1.45;
  }
  .related-bar {
    padding-top: 2px;
    gap: 4px 6px;
  }
  .workbench-inner :deep(.note-line) {
    padding: 4px 0;
    gap: 4px 10px;
  }
  .workbench-inner :deep(.note-title) {
    font-size: 13px;
    line-height: 1.45;
  }
  .workbench-delta {
    gap: 8px;
    padding: 10px 12px;
  }
  .workbench-decision-bar {
    padding: 7px 16px;
  }
}
@media (min-width: 768px) and (max-height: 760px) {
  .workbench-scroll {
    padding: 10px 16px 18px;
  }
  .workbench-title {
    font-size: 19px;
    line-height: 1.3;
  }
}
@media (max-width: 767.98px) {
  .desktop-fullscreen-btn,
  .decision-pos,
  .decision-meta {
    display: none;
  }
  .workbench-scroll {
    padding: 8px 12px 16px;
  }
  .workbench-inner {
    gap: 6px;
  }
  .workbench-head {
    gap: 4px;
    padding-bottom: 6px;
  }
  .workbench-title {
    font-size: 18px;
    line-height: 1.3;
  }
  .workbench-reason.is-clamped {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    cursor: pointer;
  }
  .workbench-decision-bar {
    padding: 8px 12px;
  }
  .decision-bar-inner {
    flex-wrap: nowrap;
    gap: 6px;
  }
  .decision-actions {
    flex: 1;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
  }
}
</style>
