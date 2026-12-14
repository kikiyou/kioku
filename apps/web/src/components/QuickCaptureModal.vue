<script setup lang="ts">
import {
  applyMarkdownAppend,
  CAPTURE_TEXT_MAX,
  CHANGE_SUMMARY_MAX,
  ChangeSummary,
  DISCLOSURE_MAX,
  effectiveBootMode,
  ENTRY_CONTENT_MAX,
  ENTRY_SUMMARY_MAX,
  ENTRY_TITLE_MAX,
  EntrySummary,
  EntryTitle,
  extractMarkdownHeadings,
  localizeContractMessage,
  normalizeSlugList,
  Disclosure,
  type BootMode,
  type CaptureCandidate,
  type CaptureIntegrity,
  type CapturePatchKind,
  type CapturePlanResponse,
  type EntryDetailResponse,
  type EntryFacetsSummary,
  type UpdateEntryRequest,
} from '@kioku/contracts'
import { useKbd, useToast } from '@nuxt/ui/composables'
import { useQueryClient } from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import {
  cancelUnsavedConfirm,
  confirmDiscardDraft,
  DISCARD_CAPTURE_DRAFT_OPTIONS,
  isUnsavedConfirmOpen,
  useUnsavedGuard,
} from '../composables/unsavedChanges'
import { useSession } from '../composables/useSession'
import { localizeSecretMatchLabel } from '../credentials'
import { validateEntryCreateDraft } from '../entryDraft'
import { activeLocale, t, type WebMessageKey } from '../i18n'
import { icons } from '../icons'
import { isImeComposing } from '../keyboard'
import { envDisplayName } from '../labels'
import {
  buildCaptureSectionOptions,
  CAPTURE_PATCH_KIND_ICONS,
  checkCaptureIntegrityWithDeadLinks,
  formatCaptureIntegrityWarning,
  formatCapturePatchBadge,
} from '../organize'
import { newCredentialRoute, settingsRoute } from '../routes'
import { runtimeName } from '../runtimes'
import { findSecretMatches } from '../secretHint'
import ConsequenceModal from './ConsequenceModal.vue'
import MemoryContent from './MemoryContent.vue'
import MemoryCreateFields from './MemoryCreateFields.vue'
import SceneScopePicker, { type SceneScopeValue } from './SceneScopePicker.vue'
import SecretAlertBox from './SecretAlertBox.vue'
import DiffViewer from './ui/DiffViewer.vue'
import NoteLine from './ui/NoteLine.vue'
import PropertyList from './ui/PropertyList.vue'

const END_SECTION = '__end__'

const props = withDefaults(
  defineProps<{
    initialText?: string
    targetEntry?: { shortId: string; title: string } | null
    facets?: EntryFacetsSummary | null
  }>(),
  { initialText: '', targetEntry: null, facets: null },
)

const isRefineMode = computed(() => Boolean(props.targetEntry))

const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{
  applied: [detail: EntryDetailResponse]
  created: [detail: EntryDetailResponse]
  openEntry: [shortId: string]
}>()

const toast = useToast()
const queryClient = useQueryClient()
const { me } = useSession()
const { getKbdKey } = useKbd()

const hasChatModel = computed(() => Boolean(me.data.value?.hasChatModel))
const modelConfigRoute = computed(() =>
  settingsRoute(me.data.value?.hasEmbeddingModel ? 'routing' : 'models'),
)
const submitShortcut = computed(() => {
  const mod = getKbdKey('meta')?.trim() || 'Ctrl'
  const enter = getKbdKey('enter') ?? '↵'
  return mod === '⌘' ? `${mod}${enter}` : `${mod}+${enter}`
})

const step = ref<'input' | 'loading' | 'preview'>('input')
const rawText = ref('')
const plan = ref<CapturePlanResponse | null>(null)
const error = ref<string | null>(null)
const versionConflict = ref(false)
const loadingHint = ref('')

// 预览态的本地视图状态：支持切换候选、选择追加小节、逃生舱切换与正文微调
const viewAction = ref<'update' | 'create' | 'noop'>('update')
const patchKind = ref<CapturePatchKind>('append')
const patchHeading = ref<string | null>(null)
const reason = ref('')
const targetShortId = ref<string | null>(null)
const targetVersion = ref<number | null>(null)
const beforeContent = ref('')
const draftContent = ref('')
const baselineDraft = ref('')
const manualAppendActive = ref(false)
const selectedSection = ref(END_SECTION)
const editingDiff = ref(false)
const applyBusy = ref(false)

// 可选元信息修订草稿与基线（用于单条按说明微调预览与采纳控制）
const adoptMeta = ref(true)
const editingMeta = ref(false)
const planProposedChangeSummary = ref<string | null>(null)
const metaBaseline = reactive({
  title: '',
  summary: '',
  disclosure: '',
  envs: [] as string[],
  realms: [] as string[],
  projects: [] as string[],
  runtimes: [] as string[],
})
const metaDraft = reactive({
  title: '',
  summary: '',
  disclosure: '',
  changeSummary: '',
})
const metaScope = ref<SceneScopeValue>({ envs: [], realms: [], projects: [], runtimes: [] })

const createForm = reactive({
  title: '',
  content: '',
  disclosure: '',
  topics: [] as string[],
  bootMode: 'none' as BootMode,
})
const createScope = ref<SceneScopeValue>({ envs: [], realms: [], projects: [], runtimes: [] })

const inputRef = ref<{ textareaRef?: HTMLTextAreaElement } | null>(null)
const plainConfirmOpen = ref(false)
const discardConfirmOpen = ref(false)
const undoingIds = new Set<string>()
let controller: AbortController | null = null
let loadingReturnStep: 'input' | 'preview' = 'input'

const abortPending = () => {
  controller?.abort()
  controller = null
}
const emptyScope = (): SceneScopeValue => ({ envs: [], realms: [], projects: [], runtimes: [] })

function resetState(prefill: string) {
  abortPending()
  step.value = 'input'
  rawText.value = prefill
  plan.value = error.value = patchHeading.value = targetShortId.value = targetVersion.value = null
  planProposedChangeSummary.value = null
  versionConflict.value = manualAppendActive.value = editingDiff.value = applyBusy.value = false
  editingMeta.value = plainConfirmOpen.value = discardConfirmOpen.value = false
  loadingHint.value = reason.value = beforeContent.value = draftContent.value = ''
  baselineDraft.value = ''
  viewAction.value = 'update'
  patchKind.value = 'append'
  selectedSection.value = END_SECTION
  adoptMeta.value = true
  const initTitle = props.targetEntry?.title ?? ''
  Object.assign(metaBaseline, {
    title: initTitle,
    summary: '',
    disclosure: '',
    ...emptyScope(),
  })
  Object.assign(metaDraft, { title: initTitle, summary: '', disclosure: '', changeSummary: '' })
  metaScope.value = emptyScope()
  Object.assign(createForm, {
    title: '',
    content: '',
    disclosure: '',
    topics: [],
    bootMode: 'none' as BootMode,
  })
  createScope.value = emptyScope()
}

async function focusInput() {
  await nextTick()
  const el = inputRef.value?.textareaRef
  if (el) {
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }
}

const CAPTURE_CONFIRM_OPTIONS = {
  ...DISCARD_CAPTURE_DRAFT_OPTIONS,
  scope: Symbol('quick-capture'),
}

watch(
  open,
  async (visible) => {
    if (!visible) {
      abortPending()
      cancelUnsavedConfirm(CAPTURE_CONFIRM_OPTIONS.scope)
      plainConfirmOpen.value = false
      discardConfirmOpen.value = false
      return
    }
    resetState(props.initialText)
    await focusInput()
  },
  { immediate: true },
)

watch(
  () => props.initialText,
  (next) => {
    if (!open.value || step.value !== 'input') return
    if (next && next !== rawText.value) rawText.value = next
  },
)

const candidates = computed(() => plan.value?.candidates ?? [])

const activeCandidate = computed<CaptureCandidate | null>(
  () => plan.value?.candidates.find((c) => c.shortId === targetShortId.value) ?? null,
)

const targetTitle = computed(
  () => activeCandidate.value?.title ?? props.targetEntry?.title ?? targetShortId.value ?? '',
)

const targetHeadings = computed(() => {
  if (activeCandidate.value) return activeCandidate.value.headings
  return beforeContent.value ? extractMarkdownHeadings(beforeContent.value) : []
})

const sectionOptions = computed(() => buildCaptureSectionOptions(targetHeadings.value, END_SECTION))

const showSectionPicker = computed(
  () =>
    viewAction.value === 'update' &&
    (plan.value?.mode === 'manual' || manualAppendActive.value) &&
    targetHeadings.value.length > 0,
)

const patchBadgeText = computed(() => formatCapturePatchBadge(patchKind.value, patchHeading.value))

const hasCustomDraft = computed(
  () => viewAction.value === 'update' && draftContent.value !== baselineDraft.value,
)

const inputSecretMatches = computed(() => findSecretMatches(rawText.value))
const editSecretMatches = computed(() =>
  step.value === 'preview' && viewAction.value === 'update'
    ? findSecretMatches(draftContent.value)
    : [],
)

function requestRunCapturePlan() {
  if (!rawText.value.trim()) return
  if (inputSecretMatches.value.length > 0) {
    plainConfirmOpen.value = true
    return
  }
  void runCapturePlan()
}

function confirmSendPlaintext() {
  plainConfirmOpen.value = false
  void runCapturePlan()
}

const integrity = computed<CaptureIntegrity | null>(() => {
  if (step.value !== 'preview' || viewAction.value !== 'update' || !targetShortId.value) {
    return null
  }
  return checkCaptureIntegrityWithDeadLinks(
    beforeContent.value,
    draftContent.value,
    plan.value?.deadLinkShortIds,
  )
})

const integrityWarning = computed(() => formatCaptureIntegrityWarning(integrity.value))

const showGuardStrip = computed(() => {
  const check = integrity.value
  if (!check) return false
  return Boolean(integrityWarning.value || check.linksBefore > 0 || check.linksAfter > 0)
})

const sameList = (a: readonly string[], b: readonly string[]) =>
  normalizeSlugList(a).join('\n') === normalizeSlugList(b).join('\n')

interface MetaDiffRow {
  key: string
  label: string
  before: string
  after: string
}

const metaChanges = computed<MetaDiffRow[]>(() => {
  if (step.value !== 'preview' || viewAction.value !== 'update') return []
  const list: MetaDiffRow[] = []
  const sep = t('memories.capture.listSep')
  const unset = t('memories.capture.valueUnset')
  const cleared = t('memories.capture.valueCleared')
  const anyVal = t('memories.capture.valueUnlimited')
  const normTitle = metaDraft.title.trim()
  if (normTitle && normTitle !== metaBaseline.title) {
    list.push({
      key: 'title',
      label: t('memories.capture.fieldTitle'),
      before: metaBaseline.title || unset,
      after: normTitle,
    })
  }
  const normSummary = metaDraft.summary.replace(/[\r\n]+/g, ' ').trim()
  if (normSummary !== metaBaseline.summary.trim()) {
    list.push({
      key: 'summary',
      label: t('memories.capture.fieldSummary'),
      before: metaBaseline.summary.trim() || unset,
      after: normSummary || cleared,
    })
  }
  const normDisclosure = metaDraft.disclosure.trim()
  if (normDisclosure !== metaBaseline.disclosure.trim()) {
    list.push({
      key: 'disclosure',
      label: t('memories.capture.fieldRecallCue'),
      before: metaBaseline.disclosure.trim() || unset,
      after: normDisclosure || cleared,
    })
  }
  const pushScope = (
    key: keyof SceneScopeValue,
    labelKey: WebMessageKey,
    fmt: (v: string) => string = (v) => v,
  ) => {
    if (sameList(metaScope.value[key], metaBaseline[key])) return
    list.push({
      key,
      label: t(labelKey),
      before: metaBaseline[key].map(fmt).join(sep) || anyVal,
      after: normalizeSlugList(metaScope.value[key]).map(fmt).join(sep) || anyVal,
    })
  }
  pushScope('envs', 'memories.capture.fieldEnvs', envDisplayName)
  pushScope('realms', 'memories.capture.fieldRealms')
  pushScope('projects', 'memories.capture.fieldProjects')
  pushScope('runtimes', 'memories.capture.fieldRuntimes', runtimeName)
  return list
})

const hasMetaChanges = computed(() => metaChanges.value.length > 0)
const hasEffectiveMetaAdoption = computed(() => hasMetaChanges.value && adoptMeta.value)

const hasDiffChanges = computed(
  () =>
    step.value === 'preview' &&
    viewAction.value === 'update' &&
    beforeContent.value.replace(/\r\n/g, '\n') !== draftContent.value.replace(/\r\n/g, '\n'),
)

const hasAnyUpdateChanges = computed(() => hasDiffChanges.value || hasEffectiveMetaAdoption.value)

const contractMsg = (msg: string | undefined, fallback: WebMessageKey) =>
  msg ? localizeContractMessage(msg, activeLocale.value) : t(fallback)

const mergeValidationProblem = computed(() => {
  if (viewAction.value !== 'update') return null
  if (!draftContent.value.trim()) return t('memories.capture.contentRequired')
  if (draftContent.value.length > ENTRY_CONTENT_MAX) {
    return t('memories.capture.contentTooLong', { max: ENTRY_CONTENT_MAX })
  }
  if (hasEffectiveMetaAdoption.value || editingMeta.value) {
    if (metaDraft.title.trim() !== metaBaseline.title) {
      const p = EntryTitle.safeParse(metaDraft.title)
      if (!p.success)
        return contractMsg(p.error.issues[0]?.message, 'memories.capture.invalidTitle')
    }
    if (metaDraft.summary.trim()) {
      const p = EntrySummary.safeParse(metaDraft.summary)
      if (!p.success)
        return contractMsg(p.error.issues[0]?.message, 'memories.capture.invalidSummary')
    }
    if (metaDraft.disclosure.trim()) {
      const p = Disclosure.safeParse(metaDraft.disclosure)
      if (!p.success)
        return contractMsg(p.error.issues[0]?.message, 'memories.capture.invalidRecallCue')
    }
  }
  if (metaDraft.changeSummary.trim()) {
    const p = ChangeSummary.safeParse(metaDraft.changeSummary)
    if (!p.success)
      return contractMsg(p.error.issues[0]?.message, 'memories.capture.invalidChangeNote')
  }
  return null
})

const createValidationProblem = computed(() => {
  if (viewAction.value !== 'create') return null
  return validateEntryCreateDraft(createForm, { requireContent: true })
})

const canConfirmMerge = computed(
  () =>
    viewAction.value === 'update' &&
    Boolean(targetShortId.value) &&
    targetVersion.value !== null &&
    hasAnyUpdateChanges.value &&
    !mergeValidationProblem.value &&
    !versionConflict.value &&
    !applyBusy.value,
)

const canConfirmCreate = computed(
  () =>
    viewAction.value === 'create' &&
    createForm.content.trim().length > 0 &&
    !createValidationProblem.value &&
    !applyBusy.value,
)

function resetMetaFromCandidate(cand: CaptureCandidate | null) {
  Object.assign(metaBaseline, {
    title: cand?.title ?? props.targetEntry?.title ?? '',
    summary: cand?.summary ?? '',
    disclosure: cand?.disclosure ?? '',
    envs: normalizeSlugList(cand?.envs),
    realms: normalizeSlugList(cand?.realms),
    projects: normalizeSlugList(cand?.projects),
    runtimes: normalizeSlugList(cand?.runtimes),
  })
  Object.assign(metaDraft, {
    title: metaBaseline.title,
    summary: metaBaseline.summary,
    disclosure: metaBaseline.disclosure,
    changeSummary: '',
  })
  planProposedChangeSummary.value = null
  metaScope.value = {
    envs: [...metaBaseline.envs],
    realms: [...metaBaseline.realms],
    projects: [...metaBaseline.projects],
    runtimes: [...metaBaseline.runtimes],
  }
  adoptMeta.value = true
  editingMeta.value = false
}

function toggleEditingMeta() {
  editingMeta.value = !editingMeta.value
  if (editingMeta.value) adoptMeta.value = true
}

function restorePlanTargetState(res: CapturePlanResponse) {
  viewAction.value = res.action
  patchKind.value = res.patchKind
  patchHeading.value = res.patchHeading
  reason.value = res.reason
  targetShortId.value = res.targetShortId
  targetVersion.value = res.targetVersion
  beforeContent.value = res.beforeContent ?? ''
  const nextDraft = res.proposedContent ?? res.beforeContent ?? ''
  draftContent.value = nextDraft
  baselineDraft.value = nextDraft
  manualAppendActive.value = res.mode === 'manual'
  selectedSection.value = res.patchHeading ?? END_SECTION
  editingDiff.value = false
  error.value = null
  versionConflict.value = false

  const targetCand = res.candidates.find((c) => c.shortId === res.targetShortId) ?? null
  resetMetaFromCandidate(targetCand)

  metaDraft.title = res.proposedTitle ?? metaBaseline.title
  metaDraft.summary = res.proposedSummary ?? metaBaseline.summary
  metaDraft.disclosure = res.proposedDisclosure ?? metaBaseline.disclosure
  planProposedChangeSummary.value = res.proposedChangeSummary ?? null
  metaDraft.changeSummary = res.proposedChangeSummary ?? ''
  metaScope.value = {
    envs: [...(res.proposedEnvs ?? metaBaseline.envs)],
    realms: [...(res.proposedRealms ?? metaBaseline.realms)],
    projects: [...(res.proposedProjects ?? metaBaseline.projects)],
    runtimes: [...(res.proposedRuntimes ?? metaBaseline.runtimes)],
  }
}

function applyPlanResponse(res: CapturePlanResponse) {
  plan.value = res
  restorePlanTargetState(res)

  Object.assign(createForm, {
    title: res.proposedNew.title,
    content: res.proposedNew.content,
    disclosure: res.proposedNew.disclosure ?? '',
    topics: [...res.proposedNew.topics],
    bootMode: effectiveBootMode(res.proposedNew),
  })
  createScope.value = {
    envs: [...res.proposedNew.envs],
    realms: [...res.proposedNew.realms],
    projects: [...res.proposedNew.projects],
    runtimes: [...res.proposedNew.runtimes],
  }
}

const confirmDiscardCustomDraft = () =>
  !hasCustomDraft.value ? Promise.resolve(true) : confirmDiscardDraft(CAPTURE_CONFIRM_OPTIONS)

async function runCapturePlan(targetId?: string) {
  const text = rawText.value.trim()
  if (!text) return
  abortPending()
  const nextController = new AbortController()
  controller = nextController
  const effectiveTargetId = targetId ?? props.targetEntry?.shortId
  loadingReturnStep = step.value === 'preview' ? 'preview' : 'input'
  loadingHint.value = isRefineMode.value
    ? t('memories.capture.loadingRefine')
    : targetId
      ? t('memories.capture.loadingRetarget')
      : hasChatModel.value
        ? t('memories.capture.loadingMatchLlm')
        : t('memories.capture.loadingMatchManual')
  error.value = null
  versionConflict.value = false
  step.value = 'loading'
  try {
    const res = await api.capturePlan(
      {
        text,
        ...(effectiveTargetId ? { targetShortId: effectiveTargetId } : {}),
        ...(isRefineMode.value ? { mode: 'refine' as const } : {}),
      },
      nextController.signal,
    )
    if (controller !== nextController) return
    controller = null
    applyPlanResponse(res)
    step.value = 'preview'
  } catch (err) {
    if (controller !== nextController) return
    if (err instanceof Error && err.name === 'AbortError') return
    controller = null
    error.value =
      err instanceof ApiError
        ? err.message
        : isRefineMode.value
          ? t('memories.capture.planRefineFailed')
          : t('memories.capture.planMatchFailed')
    step.value = loadingReturnStep
  }
}

const hasUnsavedDraft = computed(() => {
  if (!open.value || step.value === 'loading') return false
  if (step.value === 'input') return rawText.value.trim().length > 0
  if (step.value !== 'preview' || viewAction.value === 'noop') return false
  return (
    rawText.value.trim().length > 0 ||
    hasCustomDraft.value ||
    hasAnyUpdateChanges.value ||
    createForm.content.trim().length > 0
  )
})
useUnsavedGuard(hasUnsavedDraft, {
  leavesOn: (to, from) =>
    to.name !== from.name ||
    to.path !== from.path ||
    (isRefineMode.value && to.query.id !== from.query.id),
  onConfirmedLeave: () => (open.value = false),
})

function cancelLoading() {
  abortPending()
  step.value = loadingReturnStep
}

const hasNestedModal = computed(
  () => plainConfirmOpen.value || discardConfirmOpen.value || isUnsavedConfirmOpen.value,
)
function requestClose() {
  if (applyBusy.value || hasNestedModal.value) return
  if (step.value === 'loading') return cancelLoading()
  if (hasUnsavedDraft.value) {
    discardConfirmOpen.value = true
    return
  }
  open.value = false
}
const onModalOpenChange = (next: boolean) => (next ? (open.value = true) : requestClose())
const onClosePrevent = () => requestClose()
function confirmDiscardAndClose() {
  discardConfirmOpen.value = false
  open.value = false
}

async function backToInput() {
  if (!(await confirmDiscardCustomDraft()) || !open.value || applyBusy.value) return
  error.value = null
  versionConflict.value = false
  editingDiff.value = false
  step.value = 'input'
}

function applyLocalAppend(content: string, heading: string | null) {
  const res = applyMarkdownAppend(content, rawText.value, heading)
  draftContent.value = res.content
  baselineDraft.value = res.content
  patchKind.value = res.matchedHeading ? 'insert_under_heading' : 'append'
  patchHeading.value = res.matchedHeading
  selectedSection.value = res.matchedHeading ?? END_SECTION
}

async function selectCandidate(cand: CaptureCandidate) {
  if (applyBusy.value) return
  if (viewAction.value !== 'create' && targetShortId.value === cand.shortId) return
  if (!(await confirmDiscardCustomDraft()) || !open.value || applyBusy.value) return

  if (plan.value && plan.value.targetShortId === cand.shortId && plan.value.action !== 'create') {
    restorePlanTargetState(plan.value)
    return
  }
  if (plan.value?.mode === 'llm') {
    void runCapturePlan(cand.shortId)
    return
  }
  targetShortId.value = cand.shortId
  targetVersion.value = cand.version
  beforeContent.value = cand.content
  viewAction.value = 'update'
  manualAppendActive.value = true
  editingDiff.value = false
  error.value = null
  versionConflict.value = false
  resetMetaFromCandidate(cand)
  applyLocalAppend(cand.content, null)
  reason.value = t('memories.capture.reasonSwitchedTarget', { title: cand.title })
}

async function onSectionChange(value: string) {
  if (applyBusy.value || editingDiff.value || !beforeContent.value) return
  if (!(await confirmDiscardCustomDraft()) || !open.value || applyBusy.value || editingDiff.value) {
    return
  }
  if (!beforeContent.value) return
  const heading = value === END_SECTION ? null : value
  applyLocalAppend(beforeContent.value, heading)
  reason.value = heading
    ? t('memories.capture.reasonAppendHeading', { heading })
    : t('memories.capture.reasonAppendEnd')
}

async function switchToAppend() {
  if (applyBusy.value || !targetShortId.value) return
  if (!(await confirmDiscardCustomDraft()) || !open.value || applyBusy.value) return
  if (!targetShortId.value) return
  viewAction.value = 'update'
  manualAppendActive.value = true
  editingDiff.value = false
  error.value = null
  versionConflict.value = false
  applyLocalAppend(beforeContent.value, null)
  reason.value = t('memories.capture.reasonSwitchedAppend', { title: targetTitle.value })
}

async function switchToCreate() {
  if (applyBusy.value) return
  if (!(await confirmDiscardCustomDraft()) || !open.value || applyBusy.value) return
  viewAction.value = 'create'
  patchKind.value = 'create'
  patchHeading.value = null
  editingDiff.value = false
  error.value = null
  versionConflict.value = false
  reason.value = t('memories.capture.reasonSwitchedCreate')
}

async function undoMerge(
  shortId: string,
  prevVersion: number,
  mergedVersion: number,
  title: string,
) {
  if (undoingIds.has(shortId)) return
  undoingIds.add(shortId)
  try {
    const restored = await api.restoreEntry(shortId, {
      version: prevVersion,
      expectedVersion: mergedVersion,
    })
    queryClient.setQueryData(['entry', shortId], restored)
    void queryClient.invalidateQueries({ queryKey: ['entries'] })
    void queryClient.invalidateQueries({ queryKey: ['entry-history', shortId] })
    toast.add({
      title: t('memories.capture.undoSuccessToast', { title, version: prevVersion }),
      color: 'success',
    })
  } catch (err) {
    toast.add({
      title:
        err instanceof ApiError && err.status === 409
          ? t('memories.capture.undoConflictToast', { title })
          : err instanceof ApiError
            ? err.message
            : t('memories.capture.undoFailedToast'),
      color: err instanceof ApiError && err.status === 409 ? 'warning' : 'error',
    })
  } finally {
    undoingIds.delete(shortId)
  }
}

async function confirmMerge() {
  if (!canConfirmMerge.value || !targetShortId.value || targetVersion.value === null) return
  applyBusy.value = true
  error.value = null
  versionConflict.value = false
  const sid = targetShortId.value
  const prevVersion = targetVersion.value
  const refining = isRefineMode.value

  const payload: UpdateEntryRequest = {
    expectedVersion: prevVersion,
  }
  if (hasDiffChanges.value) {
    payload.content = draftContent.value
  }
  const changeSummaryText =
    metaDraft.changeSummary.trim() ||
    planProposedChangeSummary.value?.trim() ||
    (refining ? t('memories.capture.defaultRefineChangeNote') : '')
  if (changeSummaryText) {
    payload.changeSummary = changeSummaryText
  }
  if (hasEffectiveMetaAdoption.value) {
    const normTitle = metaDraft.title.trim()
    if (normTitle && normTitle !== metaBaseline.title) payload.title = normTitle
    const normSummary = metaDraft.summary.replace(/[\r\n]+/g, ' ').trim()
    if (normSummary !== metaBaseline.summary.trim()) payload.summary = normSummary || null
    const normDisclosure = metaDraft.disclosure.trim()
    if (normDisclosure !== metaBaseline.disclosure.trim()) {
      payload.disclosure = normDisclosure || null
    }
    if (!sameList(metaScope.value.envs, metaBaseline.envs)) payload.envs = metaScope.value.envs
    if (!sameList(metaScope.value.realms, metaBaseline.realms)) {
      payload.realms = metaScope.value.realms
    }
    if (!sameList(metaScope.value.projects, metaBaseline.projects)) {
      payload.projects = metaScope.value.projects
    }
    if (!sameList(metaScope.value.runtimes, metaBaseline.runtimes)) {
      payload.runtimes = metaScope.value.runtimes
    }
  }

  try {
    const updated = await api.updateEntry(sid, payload)
    const mergedVersion = updated.entry.version
    queryClient.setQueryData(['entry', sid], updated)
    void queryClient.invalidateQueries({ queryKey: ['entries'] })
    void queryClient.invalidateQueries({ queryKey: ['entry-history', sid] })
    open.value = false
    emit('applied', updated)
    toast.add({
      title: refining
        ? t('memories.capture.refinedToast', { title: updated.entry.title, version: mergedVersion })
        : t('memories.capture.mergedToast', { title: updated.entry.title, version: mergedVersion }),
      color: 'success',
      duration: 8000,
      actions: [
        ...(!refining
          ? [
              {
                label: t('memories.capture.viewMemory'),
                icon: icons.promote,
                color: 'neutral' as const,
                variant: 'outline' as const,
                onClick: () => emit('openEntry', sid),
              },
            ]
          : []),
        {
          label: t('memories.capture.undo'),
          icon: icons.undelete,
          color: 'neutral',
          variant: 'outline',
          onClick: () => void undoMerge(sid, prevVersion, mergedVersion, updated.entry.title),
        },
      ],
    })
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      versionConflict.value = true
      error.value = t('memories.capture.versionConflictError')
    } else {
      error.value =
        err instanceof ApiError
          ? err.message
          : refining
            ? t('memories.capture.applyRefineFailed')
            : t('memories.capture.applyMergeFailed')
    }
  } finally {
    applyBusy.value = false
  }
}

async function confirmCreate() {
  if (!canConfirmCreate.value) return
  applyBusy.value = true
  error.value = null
  try {
    const detail = await api.createEntry({
      ...(createForm.title.trim() ? { title: createForm.title.trim() } : {}),
      content: createForm.content,
      disclosure: createForm.disclosure.trim() || null,
      bootMode: createForm.bootMode,
      isPinned: createForm.bootMode !== 'none',
      topics: createForm.topics,
      envs: createScope.value.envs,
      realms: createScope.value.realms,
      projects: createScope.value.projects,
      runtimes: createScope.value.runtimes,
    })
    queryClient.setQueryData(['entry', detail.entry.shortId], detail)
    void queryClient.invalidateQueries({ queryKey: ['entries'] })
    open.value = false
    emit('created', detail)
    toast.add({
      title: t('memories.capture.createdToast', { title: detail.entry.title }),
      color: 'success',
      duration: 6000,
      actions: [
        {
          label: t('memories.capture.viewMemory'),
          icon: icons.promote,
          color: 'neutral',
          variant: 'outline',
          onClick: () => emit('openEntry', detail.entry.shortId),
        },
      ],
    })
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : t('memories.capture.createFailed')
  } finally {
    applyBusy.value = false
  }
}

function openOriginalEntry() {
  if (!targetShortId.value) return
  const sid = targetShortId.value
  open.value = false
  emit('openEntry', sid)
}

function onModalKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || isImeComposing(event) || !open.value || hasNestedModal.value) return
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key !== 'Enter')
    return
  if (step.value === 'input') {
    if (!rawText.value.trim()) return
    event.preventDefault()
    requestRunCapturePlan()
    return
  }
  if (step.value === 'preview') {
    if (viewAction.value === 'update' && canConfirmMerge.value && !integrityWarning.value) {
      event.preventDefault()
      void confirmMerge()
    } else if (viewAction.value === 'create' && canConfirmCreate.value) {
      event.preventDefault()
      void confirmCreate()
    }
  }
}

const titleWithId = (title: string, id: string) => t('memories.capture.titleWithId', { title, id })
const shortcutTitle = (action: string) =>
  t('memories.capture.shortcutTitle', { action, shortcut: submitShortcut.value })

const uiCopy = computed(() => {
  const [refine, chat, intg] = [isRefineMode.value, hasChatModel.value, integrity.value]
  return {
    title: t(refine ? 'memories.capture.titleRefine' : 'memories.capture.titleCapture'),
    desc:
      refine && props.targetEntry
        ? t('memories.capture.descRefine', { title: props.targetEntry.title })
        : t('memories.capture.descCapture'),
    inputLabel: t(
      refine ? 'memories.capture.inputLabelRefine' : 'memories.capture.inputLabelCapture',
    ),
    inputHelp: t(refine ? 'memories.capture.inputHelpRefine' : 'memories.capture.inputHelpCapture'),
    inputPlaceholder: t(
      refine
        ? 'memories.capture.inputPlaceholderRefine'
        : 'memories.capture.inputPlaceholderCapture',
    ),
    inputAction: t(
      refine
        ? 'memories.capture.submitRefine'
        : chat
          ? 'memories.capture.submitMatchLlm'
          : 'memories.capture.submitMatchManual',
    ),
    mergeAction: t(refine ? 'memories.capture.applyRefine' : 'memories.capture.applyMerge'),
    guardLinks: intg
      ? t('memories.capture.guardLinks', { before: intg.linksBefore, after: intg.linksAfter })
      : '',
    plainTitle: t(
      chat ? 'memories.capture.plainConfirmTitleLlm' : 'memories.capture.plainConfirmTitleSearch',
    ),
    plainConsequences: [
      t('memories.capture.plainConfirmDetected', {
        count: inputSecretMatches.value.length,
        labels: inputSecretMatches.value
          .map((m) => localizeSecretMatchLabel(m.label))
          .join(t('memories.capture.listSep')),
      }),
      t(
        chat
          ? 'memories.capture.plainConfirmLlmConsequence'
          : (me.data.value?.features?.credentials ?? true)
            ? 'memories.capture.plainConfirmSearchConsequence'
            : 'memories.capture.plainConfirmSearchConsequenceNoCreds',
      ),
    ],
    discardTitle: t(
      refine ? 'memories.capture.discardTitleRefine' : 'memories.capture.discardTitleCapture',
    ),
    discardConsequences: [
      t(
        step.value === 'preview'
          ? 'memories.capture.discardPreviewConsequence'
          : 'memories.capture.discardInputConsequence',
      ),
    ],
  }
})

onMounted(() => window.addEventListener('keydown', onModalKeydown))
onBeforeUnmount(() => {
  abortPending()
  cancelUnsavedConfirm(CAPTURE_CONFIRM_OPTIONS.scope)
  window.removeEventListener('keydown', onModalKeydown)
})
</script>

<template>
  <UModal
    :open="open"
    :title="uiCopy.title"
    :description="uiCopy.desc"
    :dismissible="!applyBusy && step !== 'loading' && !hasNestedModal && !hasUnsavedDraft"
    :close="!applyBusy"
    :ui="{
      content: step === 'preview' ? 'w-[92vw] max-w-5xl sm:max-w-5xl' : 'max-w-2xl sm:max-w-2xl',
    }"
    @update:open="onModalOpenChange"
    @close:prevent="onClosePrevent"
  >
    <template #body>
      <!-- 输入阶段 -->
      <div v-if="step === 'input'" class="space-y-3.5">
        <div
          v-if="isRefineMode && targetEntry"
          class="refine-target-bar"
          :title="titleWithId(targetEntry.title, targetEntry.shortId)"
        >
          <span class="refine-target-lead">
            <UIcon :name="icons.file" class="k-icon-14 k-icon-muted" aria-hidden="true" />
            <strong class="refine-target-title">{{ targetEntry.title }}</strong>
          </span>
        </div>

        <UFormField :label="uiCopy.inputLabel" name="text" :help="uiCopy.inputHelp">
          <UTextarea
            id="capture-input"
            ref="inputRef"
            v-model="rawText"
            name="text"
            :rows="5"
            autoresize
            :maxrows="12"
            :maxlength="CAPTURE_TEXT_MAX"
            :placeholder="uiCopy.inputPlaceholder"
            class="w-full"
          />
        </UFormField>

        <SecretAlertBox
          :matches="inputSecretMatches"
          tone="danger"
          :show-credentials-link="false"
        />

        <p v-if="error" class="text-sm text-error" role="alert">{{ error }}</p>
      </div>

      <!-- 检索与分析加载态 -->
      <div v-else-if="step === 'loading'" class="loading-panel">
        <p class="loading-title">
          <UIcon
            :name="hasChatModel ? icons.sparkles : icons.search"
            class="k-icon-15 k-icon-muted"
            aria-hidden="true"
          />
          <span>{{ loadingHint }}</span>
        </p>
        <UProgress animation="carousel" size="xs" class="max-w-52" />
      </div>

      <!-- 预览与确认阶段 -->
      <div v-else-if="plan" class="space-y-3.5">
        <NoteLine v-if="plan.mode === 'manual'" tone="warning" flush>
          {{ plan.fallbackReason ?? t('memories.capture.manualFallbackNote') }}
          <template v-if="!hasChatModel" #actions>
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.models"
              :to="modelConfigRoute"
            >
              {{ t('memories.capture.goConfigModels') }}
            </UButton>
          </template>
        </NoteLine>

        <!-- 方案横幅 -->
        <div
          class="plan-banner"
          :class="{
            'is-create': viewAction === 'create',
            'is-noop': viewAction === 'noop',
          }"
        >
          <div class="plan-banner-head">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <span class="k-tag plan-kind-tag" :title="patchBadgeText">
                <UIcon
                  :name="CAPTURE_PATCH_KIND_ICONS[patchKind]"
                  class="k-icon-12"
                  aria-hidden="true"
                />
                <span>{{ patchBadgeText }}</span>
              </span>
              <strong
                v-if="viewAction !== 'create' && targetTitle"
                class="plan-target-title"
                :title="targetShortId ? titleWithId(targetTitle, targetShortId) : targetTitle"
              >
                {{ targetTitle }}
              </strong>
            </div>
            <span
              v-if="viewAction !== 'create' && targetVersion !== null"
              class="plan-meta tabular-nums"
              :title="targetShortId ?? undefined"
            >
              {{ t('memories.capture.versionTag', { version: targetVersion }) }}
            </span>
          </div>
          <p class="plan-reason">{{ reason }}</p>
        </div>

        <!-- 候选目标切换 chips（全局随手记显示，单条微调锁定当前记忆） -->
        <div v-if="!isRefineMode && candidates.length" class="candidate-bar">
          <span class="section-label">{{ t('memories.capture.candidatesLabel') }}</span>
          <div class="candidate-chips">
            <button
              v-for="cand in candidates"
              :key="cand.shortId"
              type="button"
              class="k-chip cand-btn"
              :class="{ 'is-active': viewAction !== 'create' && targetShortId === cand.shortId }"
              :disabled="applyBusy"
              :title="titleWithId(cand.title, cand.shortId)"
              @click="selectCandidate(cand)"
            >
              <span class="k-truncate cand-title">{{ cand.title }}</span>
              <span class="k-count cand-score">{{ cand.score.toFixed(2) }}</span>
            </button>
            <button
              type="button"
              class="k-chip cand-btn"
              :class="{ 'is-active': viewAction === 'create' }"
              :disabled="applyBusy"
              @click="switchToCreate"
            >
              <UIcon :name="icons.add" class="k-icon-13" aria-hidden="true" />
              {{ t('memories.capture.newMemory') }}
            </button>
          </div>
        </div>

        <!-- 分支：新建记忆 -->
        <template v-if="viewAction === 'create'">
          <MemoryCreateFields
            v-model:title="createForm.title"
            v-model:topics="createForm.topics"
            v-model:content="createForm.content"
            v-model:disclosure="createForm.disclosure"
            v-model:boot-mode="createForm.bootMode"
            v-model:scope="createScope"
            :facets="facets"
            :disabled="applyBusy"
            flush-notes
          />

          <p v-if="error || createValidationProblem" class="text-sm text-error" role="alert">
            {{ error ?? createValidationProblem }}
          </p>
        </template>

        <!-- 分支：无需重复（noop） -->
        <template v-else-if="viewAction === 'noop'">
          <div class="k-card noop-preview">
            <div
              class="k-card-head noop-preview-head"
              :title="targetShortId ? titleWithId(targetTitle, targetShortId) : undefined"
            >
              <span class="noop-preview-title">
                <UIcon :name="icons.file" class="k-icon-14 k-icon-muted" aria-hidden="true" />
                <span>{{ t('memories.capture.originalContentHeading') }}</span>
              </span>
              <span v-if="targetTitle" class="truncate text-xs text-muted">{{ targetTitle }}</span>
            </div>
            <div class="noop-preview-scroll">
              <MemoryContent width="full" :content="beforeContent" />
            </div>
          </div>
          <p v-if="error" class="text-sm text-error" role="alert">{{ error }}</p>
        </template>

        <!-- 分支：修改方案 Diff 预览（主路径） -->
        <template v-else>
          <div v-if="showSectionPicker" class="section-picker-row">
            <label for="capture-section" class="section-label section-label-inline">
              <UIcon :name="icons.listPlus" class="k-icon-13" aria-hidden="true" />
              <span>{{ t('memories.capture.insertPositionLabel') }}</span>
            </label>
            <USelect
              id="capture-section"
              name="section"
              :aria-label="t('memories.capture.insertPositionLabel')"
              :model-value="selectedSection"
              :items="sectionOptions"
              value-key="value"
              size="sm"
              :disabled="applyBusy || editingDiff"
              class="min-w-44 max-w-full flex-1"
              @update:model-value="(v) => onSectionChange(String(v ?? END_SECTION))"
            />
          </div>

          <!-- 完整性校验条 -->
          <div
            v-if="integrity && showGuardStrip"
            class="k-guard tabular-nums"
            :class="integrityWarning ? 'is-err' : 'is-ok'"
          >
            <span class="guard-status">
              <UIcon
                :name="integrityWarning ? icons.warning : icons.check"
                class="k-icon-14"
                aria-hidden="true"
              />
              {{ integrityWarning ?? t('memories.capture.guardIntact') }}
            </span>
            <span
              v-if="integrityWarning || integrity.linksBefore > 0 || integrity.linksAfter > 0"
              class="guard-meta"
            >
              {{ uiCopy.guardLinks }}
            </span>
          </div>

          <SecretAlertBox :matches="editSecretMatches" />

          <!-- 可选元信息变更预览与编辑 -->
          <div v-if="hasMetaChanges || editingMeta" class="meta-revision-box">
            <div class="meta-revision-head">
              <UCheckbox
                v-if="hasMetaChanges"
                v-model="adoptMeta"
                size="sm"
                :disabled="applyBusy"
                :label="t('memories.capture.adoptMetaChanges', { count: metaChanges.length })"
                class="meta-adopt-toggle k-touch-36"
                :ui="{
                  root: 'items-center',
                  wrapper: 'w-auto',
                  label: 'text-xs font-semibold text-highlighted cursor-pointer',
                }"
              />
              <span v-else class="section-label section-label-inline">
                <UIcon :name="icons.sliders" class="k-icon-13" aria-hidden="true" />
                <span>{{ t('memories.capture.editMeta') }}</span>
              </span>
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                :icon="editingMeta ? icons.check : icons.edit"
                :disabled="applyBusy"
                @click="toggleEditingMeta"
              >
                {{
                  editingMeta ? t('memories.capture.doneEditMeta') : t('memories.capture.editMeta')
                }}
              </UButton>
            </div>

            <div v-if="editingMeta" class="meta-edit-fields">
              <UFormField :label="t('memories.capture.fieldTitle')" name="metaTitle">
                <UInput
                  v-model="metaDraft.title"
                  name="metaTitle"
                  :maxlength="ENTRY_TITLE_MAX"
                  :disabled="applyBusy"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('memories.capture.fieldSummaryOptional')" name="metaSummary">
                <UTextarea
                  v-model="metaDraft.summary"
                  name="metaSummary"
                  :rows="2"
                  autoresize
                  :maxrows="4"
                  :maxlength="ENTRY_SUMMARY_MAX"
                  :disabled="applyBusy"
                  class="w-full"
                />
              </UFormField>
              <div class="grid gap-3 sm:grid-cols-2">
                <UFormField
                  :label="t('memories.capture.fieldRecallCueOptional')"
                  name="metaDisclosure"
                >
                  <UInput
                    v-model="metaDraft.disclosure"
                    name="metaDisclosure"
                    :maxlength="DISCLOSURE_MAX"
                    :disabled="applyBusy"
                    class="w-full"
                  />
                </UFormField>
                <UFormField
                  :label="t('memories.capture.fieldChangeNoteOptional')"
                  name="metaChangeSummary"
                >
                  <UInput
                    v-model="metaDraft.changeSummary"
                    name="metaChangeSummary"
                    :maxlength="CHANGE_SUMMARY_MAX"
                    :disabled="applyBusy"
                    class="w-full"
                  />
                </UFormField>
              </div>
              <UFormField :label="t('memories.capture.fieldScope')">
                <SceneScopePicker v-model="metaScope" :facets="facets" :disabled="applyBusy" />
              </UFormField>
            </div>

            <PropertyList
              v-else-if="hasMetaChanges"
              :groups="[metaChanges]"
              density="compact"
              :divided="false"
              label-width="minmax(4.75rem, max-content)"
              class="meta-diff-list"
              :class="{ 'is-muted': !adoptMeta }"
            >
              <template v-for="item in metaChanges" :key="item.key" #[item.key]>
                <span class="meta-diff-val">
                  <span class="k-compare-old">{{ item.before }}</span>
                  <UIcon :name="icons.arrowRight" class="k-icon-12 meta-arrow" aria-hidden="true" />
                  <span class="k-compare-new">{{ item.after }}</span>
                </span>
              </template>
            </PropertyList>

            <p v-if="!editingMeta && metaDraft.changeSummary.trim()" class="meta-change-note">
              {{
                t('memories.capture.changeNotePreview', { note: metaDraft.changeSummary.trim() })
              }}
            </p>
          </div>

          <div class="space-y-1.5">
            <div class="diff-toolbar">
              <span class="section-label">
                {{
                  editingDiff
                    ? t('memories.capture.editContentHeading')
                    : t('memories.capture.diffPreviewHeading')
                }}
              </span>
              <div class="diff-toolbar-actions">
                <UButton
                  v-if="isRefineMode && !hasMetaChanges && !editingMeta"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :icon="icons.sliders"
                  :disabled="applyBusy"
                  @click="toggleEditingMeta"
                >
                  {{ t('memories.capture.editMeta') }}
                </UButton>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :icon="editingDiff ? icons.compare : icons.edit"
                  :disabled="applyBusy"
                  @click="editingDiff = !editingDiff"
                >
                  {{
                    editingDiff
                      ? t('memories.capture.backToDiff')
                      : t('memories.capture.editContent')
                  }}
                </UButton>
              </div>
            </div>

            <UTextarea
              v-if="editingDiff"
              id="capture-draft-content"
              v-model="draftContent"
              name="draftContent"
              :rows="10"
              autoresize
              :maxrows="20"
              :disabled="applyBusy"
              class="w-full font-mono"
              :aria-label="t('memories.capture.revisedContentAria')"
            />
            <p v-else-if="!hasDiffChanges && hasEffectiveMetaAdoption" class="meta-only-note">
              {{ t('memories.capture.metaOnlyNote') }}
            </p>
            <DiffViewer
              v-else
              :before="beforeContent"
              :after="draftContent"
              :context="3"
              :expand-step="10"
              max-height="26rem"
              :empty-text="t('memories.capture.noContentDiff')"
            />
          </div>

          <div v-if="error || mergeValidationProblem" class="error-row" role="alert">
            <p class="text-sm text-error">{{ error ?? mergeValidationProblem }}</p>
            <UButton
              v-if="versionConflict"
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.refresh"
              @click="runCapturePlan(targetShortId ?? undefined)"
            >
              {{ isRefineMode ? t('memories.capture.regenerate') : t('memories.capture.rematch') }}
            </UButton>
          </div>
        </template>
      </div>
    </template>

    <template #footer>
      <!-- 输入态底部：命中疑似明文时反转安全默认，将主按钮切为转存为凭据 -->
      <div
        v-if="step === 'input'"
        class="modal-foot"
        :class="{ 'is-end': !inputSecretMatches.length }"
      >
        <div v-if="inputSecretMatches.length" class="foot-group">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            :disabled="!rawText.trim()"
            @click="plainConfirmOpen = true"
          >
            {{ t('memories.capture.sendPlaintextAnyway') }}
          </UButton>
        </div>
        <div class="foot-group">
          <UButton color="neutral" variant="ghost" size="sm" @click="requestClose">
            {{ t('common.cancel') }}
          </UButton>
          <UButton
            v-if="inputSecretMatches.length && (me.data.value?.features?.credentials ?? true)"
            size="sm"
            :icon="icons.credentials"
            :to="newCredentialRoute()"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ t('ui.secretAlert.openCredentials') }}
          </UButton>
          <UButton
            v-else-if="!inputSecretMatches.length"
            size="sm"
            :icon="isRefineMode ? icons.sparkles : hasChatModel ? icons.capture : icons.search"
            :disabled="!rawText.trim()"
            :title="shortcutTitle(uiCopy.inputAction)"
            @click="runCapturePlan()"
          >
            {{ uiCopy.inputAction }}
            <span class="k-kbd-hint" aria-hidden="true">
              <UKbd value="meta" variant="solid" />
              <UKbd value="enter" variant="solid" />
            </span>
          </UButton>
        </div>
      </div>

      <!-- 加载态底部 -->
      <div v-else-if="step === 'loading'" class="modal-foot is-end">
        <div class="foot-group">
          <UButton color="neutral" variant="outline" size="sm" @click="cancelLoading">
            {{ t('memories.capture.cancelAndBack') }}
          </UButton>
        </div>
      </div>

      <!-- 预览态底部（新建 / 无需重复 / 归并更新） -->
      <div v-else class="modal-foot">
        <div class="foot-group">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            :icon="icons.back"
            :disabled="viewAction !== 'noop' && applyBusy"
            @click="backToInput"
          >
            {{ t('memories.capture.backToEdit') }}
          </UButton>
          <UButton
            v-if="
              !isRefineMode &&
              (viewAction === 'noop' ||
                (viewAction === 'update' && (patchKind !== 'append' || !manualAppendActive)))
            "
            color="neutral"
            variant="outline"
            size="sm"
            :icon="icons.listEnd"
            :disabled="viewAction !== 'noop' && applyBusy"
            @click="switchToAppend"
          >
            {{
              viewAction === 'noop'
                ? t('memories.capture.appendAnyway')
                : t('memories.capture.switchToAppend')
            }}
          </UButton>
        </div>
        <div class="foot-group">
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            :disabled="viewAction !== 'noop' && applyBusy"
            @click="viewAction === 'noop' ? (open = false) : requestClose()"
          >
            {{ viewAction === 'noop' ? t('common.close') : t('common.cancel') }}
          </UButton>
          <UButton
            v-if="viewAction === 'create'"
            size="sm"
            :icon="icons.check"
            :loading="applyBusy"
            :disabled="!canConfirmCreate"
            :title="shortcutTitle(t('memories.capture.newMemory'))"
            @click="confirmCreate"
          >
            {{ t('memories.capture.newMemory') }}
            <span class="k-kbd-hint" aria-hidden="true">
              <UKbd value="meta" variant="solid" />
              <UKbd value="enter" variant="solid" />
            </span>
          </UButton>
          <UButton
            v-else-if="viewAction === 'noop' && !isRefineMode && targetShortId"
            size="sm"
            :icon="icons.promote"
            @click="openOriginalEntry"
          >
            {{ t('memories.capture.viewOriginalMemory') }}
          </UButton>
          <UButton
            v-else-if="viewAction === 'update'"
            size="sm"
            :icon="icons.check"
            :loading="applyBusy"
            :disabled="!canConfirmMerge"
            :title="integrityWarning ? undefined : shortcutTitle(uiCopy.mergeAction)"
            @click="confirmMerge"
          >
            {{ uiCopy.mergeAction }}
            <span v-if="!integrityWarning" class="k-kbd-hint" aria-hidden="true">
              <UKbd value="meta" variant="solid" />
              <UKbd value="enter" variant="solid" />
            </span>
          </UButton>
        </div>
      </div>
    </template>
  </UModal>

  <ConsequenceModal
    :open="plainConfirmOpen"
    :title="uiCopy.plainTitle"
    :consequences="uiCopy.plainConsequences"
    :action="t('memories.capture.plainConfirmAction')"
    :action-icon="icons.warning"
    tone="error"
    @confirm="confirmSendPlaintext"
    @close="plainConfirmOpen = false"
  />

  <ConsequenceModal
    :open="discardConfirmOpen"
    :title="uiCopy.discardTitle"
    :consequences="uiCopy.discardConsequences"
    :action="t('memories.capture.discardAction')"
    :action-icon="icons.cancel"
    @confirm="confirmDiscardAndClose"
    @close="discardConfirmOpen = false"
  />
</template>

<style scoped>
.loading-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 28px 16px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-muted);
  text-align: center;
}
.loading-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ui-text-highlighted);
}
.plan-banner {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-left: 3px solid var(--ui-rule);
  background: var(--ui-bg-muted);
}
.plan-banner.is-create {
  border-left-color: var(--ui-info);
}
.plan-banner.is-noop {
  border-left-color: var(--ui-warning);
}
.plan-banner-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.plan-kind-tag {
  border-color: var(--ui-rule);
  font-weight: 600;
  color: var(--ui-text-highlighted);
}
.plan-target-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  overflow-wrap: anywhere;
}
.plan-meta {
  flex: none;
  font-size: 12px;
  color: var(--ui-text-muted);
}
.plan-reason {
  font-size: 13px;
  line-height: 1.55;
  color: var(--ui-text);
}
.section-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-text-muted);
}
.section-label-inline {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.candidate-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.candidate-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.cand-title {
  max-width: 15rem;
}
.cand-btn.is-active .cand-score {
  color: var(--ui-on-selected-muted);
}
.section-picker-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.guard-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 500;
}
.k-guard.is-ok .guard-status {
  color: var(--ui-success);
}
.k-guard.is-ok .guard-meta {
  color: var(--ui-text-muted);
}
.diff-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.diff-toolbar-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.refine-target-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-left: 3px solid var(--ui-rule);
  background: var(--ui-bg-muted);
}
.refine-target-lead {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.refine-target-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  overflow-wrap: anywhere;
}
.meta-revision-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border-accented);
  background: var(--ui-bg-muted);
}
.meta-revision-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.meta-adopt-toggle {
  display: inline-flex;
  align-items: center;
}
.meta-diff-list.is-muted {
  opacity: 0.55;
}
.meta-diff-val {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
}
.meta-arrow {
  color: var(--ui-text-dimmed);
}
.meta-change-note {
  padding-top: 6px;
  border-top: 1px solid var(--ui-border);
  font-size: 12px;
  color: var(--ui-text-muted);
}
.meta-edit-fields {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.meta-only-note {
  padding: 10px 12px;
  border: 1px dashed var(--ui-border-accented);
  font-size: 13px;
  color: var(--ui-text-muted);
}
.error-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.noop-preview {
  background: var(--ui-bg-muted);
}
.noop-preview-head {
  padding: 8px 12px;
  font-weight: 500;
}
.noop-preview-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.noop-preview-scroll {
  max-height: 18rem;
  overflow-y: auto;
  padding: 12px 14px;
}
.modal-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  width: 100%;
}
.modal-foot.is-end {
  justify-content: flex-end;
}
.foot-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
</style>
