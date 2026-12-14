<script setup lang="ts">
import {
  ENTRY_TABS,
  EPISODE_STATES,
  PINNED_GROUPS,
  PROJECT_SCOPES,
  type EntryDetailResponse,
  type EntryListResponse,
  type EntryTab,
  type EpisodeState,
  type PinnedGroup,
  type ProjectScope,
} from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import ConsequenceModal from '../components/ConsequenceModal.vue'
import CreateMemoryModal from '../components/CreateMemoryModal.vue'
import HygieneSweepDrawer from '../components/HygieneSweepDrawer.vue'
import MemoryEditor from '../components/MemoryEditor.vue'
import MemoriesModelsNotice from '../components/MemoriesModelsNotice.vue'
import MemoryIndexRail from '../components/MemoryIndexRail.vue'
import MemoryList, {
  sortMemoryListItems,
  type EpisodeBatchAction,
  type MemoryBatchAction,
} from '../components/MemoryList.vue'
import QuickCaptureModal from '../components/QuickCaptureModal.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import NoteLine from '../components/ui/NoteLine.vue'
import WorkbenchShell from '../components/WorkbenchShell.vue'
import { useDebounced } from '../composables/useDebounced'
import { useSession } from '../composables/useSession'
import { useViewport } from '../composables/useViewport'
import { t } from '../i18n'
import { icons } from '../icons'
import { isImeComposing, isTextInputTarget } from '../keyboard'
import { entryRoute, resolveBrokenLinkReturn } from '../routes'

const route = useRoute()
const router = useRouter()
const toast = useToast()
const queryClient = useQueryClient()
const { me } = useSession()
const hasChatModel = computed(() => Boolean(me.data.value?.hasChatModel))
const hasEmbeddingModel = computed(() => Boolean(me.data.value?.hasEmbeddingModel))
const activeBatchAction = ref<MemoryBatchAction | null>(null)
const batchBusy = computed(() => activeBatchAction.value !== null)

function textQuery(key: string): string | null {
  const v = route.query[key]
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

function withQuery(changes: Record<string, string | null>) {
  const query = { ...route.query }
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) delete query[k]
    else query[k] = v
  }
  return { query }
}

const selectedId = computed(() => textQuery('id'))
const tab = computed<EntryTab>(() => {
  const raw = textQuery('tab')
  return raw && (ENTRY_TABS as readonly string[]).includes(raw) ? (raw as EntryTab) : 'all'
})
const pinnedGroup = computed<PinnedGroup | null>(() => {
  if (tab.value !== 'pinned') return null
  const raw = textQuery('pinnedGroup')
  return raw && (PINNED_GROUPS as readonly string[]).includes(raw) ? (raw as PinnedGroup) : null
})
const episodeState = computed<EpisodeState | null>(() => {
  if (tab.value !== 'episodes') return null
  const raw = textQuery('episodeState')
  return raw && (EPISODE_STATES as readonly string[]).includes(raw) ? (raw as EpisodeState) : null
})
const env = computed(() => textQuery('env'))
const realm = computed(() => textQuery('realm'))
const project = computed(() => textQuery('project'))
const runtime = computed(() => textQuery('runtime'))
const topic = computed(() => textQuery('topic'))
const projectScope = computed<ProjectScope | null>(() => {
  const raw = textQuery('projectScope')
  return raw && (PROJECT_SCOPES as readonly string[]).includes(raw) ? (raw as ProjectScope) : null
})
const routeSearch = computed(() => textQuery('q') ?? '')

const searchInput = ref(routeSearch.value)
const debouncedSearch = useDebounced(searchInput, 250)
watch(debouncedSearch, (val) => {
  const clean = val.trim()
  if (clean !== routeSearch.value) void router.replace(withQuery({ q: clean || null }))
})
watch(routeSearch, (val) => {
  if (val !== searchInput.value.trim()) searchInput.value = val
})

const entriesQueryKey = computed(
  () =>
    [
      'entries',
      {
        tab: tab.value,
        pinnedGroup: tab.value === 'pinned' ? (pinnedGroup.value ?? undefined) : undefined,
        episodeState: tab.value === 'episodes' ? (episodeState.value ?? undefined) : undefined,
        limit: tab.value === 'pinned' && pinnedGroup.value === 'global_full' ? 100 : undefined,
        q: routeSearch.value || undefined,
        env: env.value ?? undefined,
        realm: realm.value ?? undefined,
        project: project.value ?? undefined,
        runtime: runtime.value ?? undefined,
        topic: topic.value ?? undefined,
        projectScope: projectScope.value ?? undefined,
      },
    ] as const,
)

const entriesQuery = useInfiniteQuery({
  queryKey: entriesQueryKey,
  queryFn: ({ pageParam, queryKey: [, params] }) => api.entries({ ...params, cursor: pageParam }),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (last) => last.nextCursor ?? undefined,
  placeholderData: keepPreviousData,
})

const inboxQuery = useQuery({
  queryKey: ['inbox'] as const,
  queryFn: () => api.inbox(),
  enabled: computed(() => Boolean(me.data.value)),
  staleTime: 30_000,
})
const pendingInboxCount = computed(() => inboxQuery.data.value?.pendingCount ?? 0)

const firstPage = computed(() => entriesQuery.data.value?.pages[0] ?? null)
const items = computed(() => entriesQuery.data.value?.pages.flatMap((p) => p.items) ?? [])
const facets = computed(() => firstPage.value?.facets ?? null)
const counts = computed(() => firstPage.value?.counts ?? null)
const linkedTitles = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const page of entriesQuery.data.value?.pages ?? []) {
    if (page.linkedTitles) Object.assign(map, page.linkedTitles)
    for (const item of page.items) {
      if (item.title) map[item.shortId] = item.title
    }
  }
  return map
})

const createInitialScope = computed(() => ({
  projects: project.value ? [project.value] : [],
  realms: realm.value ? [realm.value] : [],
  runtimes: runtime.value ? [runtime.value] : [],
  envs: env.value ? [env.value] : [],
}))

const createOpen = ref(false)
const captureOpen = ref(false)
const hygieneOpen = ref(false)
const railOpen = ref(false)
const captureDraft = ref('')
const fullscreen = ref(false)
const listRef = ref<InstanceType<typeof MemoryList> | null>(null)
const editorRef = ref<InstanceType<typeof MemoryEditor> | null>(null)
const viewport = useViewport()
const isPhone = computed(() => viewport.value.width < 768)
const isFullscreen = computed(() => Boolean(selectedId.value) && fullscreen.value && !isPhone.value)

watch(isPhone, (phone) => {
  if (phone) fullscreen.value = false
})

const viewScopeKey = computed(() =>
  JSON.stringify([
    tab.value,
    pinnedGroup.value,
    episodeState.value,
    env.value,
    realm.value,
    project.value,
    runtime.value,
    topic.value,
    projectScope.value,
  ]),
)
const pendingViewSyncTarget = ref<string | null>(null)
const displayItems = computed(() =>
  sortMemoryListItems(items.value, {
    tab: tab.value,
    pinnedGroup: pinnedGroup.value,
    search: routeSearch.value,
  }),
)
const isQueryDataAligned = computed(() => {
  const active = entriesQuery.data.value
  if (!active || entriesQuery.isPending.value || entriesQuery.isPlaceholderData.value) return false
  const cached = queryClient.getQueryData(entriesQueryKey.value)
  return cached !== undefined && toRaw(cached) === toRaw(active)
})
const selectedInVisibleList = computed(() =>
  Boolean(selectedId.value && items.value.some((item) => item.shortId === selectedId.value)),
)
const selectedOutsideCurrentView = computed(
  () =>
    !isPhone.value &&
    pendingViewSyncTarget.value === null &&
    Boolean(selectedId.value) &&
    Boolean(editorRef.value?.hasEntry()) &&
    isQueryDataAligned.value &&
    !entriesQuery.isError.value &&
    !selectedInVisibleList.value &&
    (!entriesQuery.hasNextPage.value || items.value.length === 0),
)

function queueViewSelectionSync(patch: Record<string, string | null>) {
  if (isPhone.value || editorRef.value?.isEditing()) return
  const pick = (k: string, cur: string | null) => (k in patch ? (patch[k] ?? null) : cur)
  pendingViewSyncTarget.value = JSON.stringify([
    pick('tab', tab.value) ?? 'all',
    pick('pinnedGroup', pinnedGroup.value),
    pick('episodeState', episodeState.value),
    pick('env', env.value),
    pick('realm', realm.value),
    pick('project', project.value),
    pick('runtime', runtime.value),
    pick('topic', topic.value),
    pick('projectScope', projectScope.value),
  ])
}

// 平板双栏与桌面三栏默认保持右侧展开：未选中记忆或切左轨视图后，待目标查询数据对齐即自动定位首条
watch(
  [
    viewScopeKey,
    () => entriesQuery.data.value,
    displayItems,
    selectedId,
    isPhone,
    () => entriesQuery.isPending.value,
    () => entriesQuery.isPlaceholderData.value,
    () => entriesQuery.isError.value,
    pendingViewSyncTarget,
    () => route.query.capture,
    () => route.query.create,
  ],
  ([scopeKey, , list, sid, phone, , , isError, syncTarget, captureFlag, createFlag]) => {
    if (isError && syncTarget === scopeKey) {
      pendingViewSyncTarget.value = null
      return
    }
    if (phone || !isQueryDataAligned.value) return
    if (
      captureFlag === '1' ||
      captureFlag === 'true' ||
      createFlag === '1' ||
      createFlag === 'true'
    ) {
      return
    }
    if (syncTarget !== null) {
      if (syncTarget !== scopeKey) return
      if (editorRef.value?.isEditing()) {
        pendingViewSyncTarget.value = null
        return
      }
      const nextId =
        list.length === 0
          ? null
          : sid && list.some((item) => item.shortId === sid)
            ? sid
            : list[0]!.shortId
      if (nextId !== sid) {
        void router.replace(withQuery({ id: nextId })).finally(() => {
          if (pendingViewSyncTarget.value === scopeKey) pendingViewSyncTarget.value = null
        })
      } else {
        pendingViewSyncTarget.value = null
      }
      return
    }
    if (sid || list.length === 0) return
    void router.replace(withQuery({ id: list[0]!.shortId }))
  },
  { immediate: true, flush: 'post' },
)

const lastOpenedId = ref<string | null>(null)
watch(selectedId, async (id, prev) => {
  if (prev && prev !== id && queryClient.getQueryData(['entry', prev])) {
    lastOpenedId.value = prev
  }
  if (!id) {
    fullscreen.value = false
    return
  }
  if (isPhone.value) {
    await nextTick()
    editorRef.value?.focusTitle()
  }
})

// 支持通过 ?capture=1&draft=... 打开随手记并清理地址栏参数
watch(
  () => [route.query.capture, route.query.draft] as const,
  ([captureFlag, draftParam]) => {
    if (captureFlag !== '1' && captureFlag !== 'true') return
    captureDraft.value = typeof draftParam === 'string' ? draftParam : ''
    captureOpen.value = true
    void router.replace(withQuery({ capture: null, draft: null }))
  },
  { immediate: true },
)

// 支持通过 ?create=1 打开新建记忆并清理地址栏参数
watch(
  () => route.query.create,
  (createFlag) => {
    if (createFlag !== '1' && createFlag !== 'true') return
    createOpen.value = true
    void router.replace(withQuery({ create: null }))
  },
  { immediate: true },
)

function openCapture(draft = '') {
  captureDraft.value = draft
  captureOpen.value = true
}

function select(shortId: string | null, options?: { push?: boolean }) {
  pendingViewSyncTarget.value = null
  const target = withQuery({ id: shortId })
  if (options?.push && shortId && shortId !== selectedId.value) {
    void router.push(target)
  } else {
    void router.replace(target)
  }
}

const selectFromList = (shortId: string) => select(shortId, { push: isPhone.value })
const openLinkedEntry = (shortId: string) => select(shortId, { push: true })

function goPreviousFromNotFound() {
  const firstListId = displayItems.value[0]?.shortId ?? null
  const hasHistoryBack =
    typeof window !== 'undefined' &&
    window.history.length > 1 &&
    Boolean((window.history.state as { back?: unknown } | null)?.back)
  const decision = resolveBrokenLinkReturn({
    currentId: selectedId.value,
    hasHistoryBack,
    lastOpenedId: lastOpenedId.value,
    firstListId,
  })
  if (decision.action === 'back') router.back()
  else select(decision.shortId)
}

function openEntryFromCapture(shortId: string) {
  if (route.name !== 'memories') {
    void router.push(entryRoute(shortId))
    return
  }
  select(shortId)
}

function toggleFullscreen() {
  if (!selectedId.value || isPhone.value) return
  fullscreen.value = !fullscreen.value
}

function setTab(next: EntryTab) {
  railOpen.value = false
  queueViewSelectionSync({ tab: next, pinnedGroup: null, episodeState: null })
  void router.replace(
    withQuery({
      tab: next === 'all' ? null : next,
      pinnedGroup: null,
      episodeState: null,
    }),
  )
}

function setPinnedGroup(value: PinnedGroup | null) {
  railOpen.value = false
  const nextTab: EntryTab = value !== null ? 'pinned' : tab.value
  queueViewSelectionSync({ tab: nextTab, pinnedGroup: value, episodeState: null })
  void router.replace(
    withQuery({
      ...(value !== null ? { tab: 'pinned' } : {}),
      pinnedGroup: value,
      episodeState: null,
    }),
  )
}

function setEpisodeState(value: EpisodeState | null) {
  railOpen.value = false
  const nextTab: EntryTab = value !== null ? 'episodes' : tab.value
  queueViewSelectionSync({ tab: nextTab, pinnedGroup: null, episodeState: value })
  void router.replace(
    withQuery({
      ...(value !== null ? { tab: 'episodes' } : {}),
      pinnedGroup: null,
      episodeState: value,
    }),
  )
}

function setFilter(
  key: 'env' | 'realm' | 'project' | 'runtime' | 'topic' | 'projectScope',
  value: string | null,
  fromRail = false,
) {
  railOpen.value = false
  const changes: Record<string, string | null> = { [key]: value }
  if (key === 'project' && value !== null && projectScope.value === 'unassigned') {
    changes.projectScope = null
  } else if (key === 'projectScope' && value === 'unassigned' && project.value !== null) {
    changes.project = null
  }
  if (fromRail) queueViewSelectionSync(changes)
  void router.replace(withQuery(changes))
}

function clearFilters() {
  void router.replace(
    withQuery({
      env: null,
      realm: null,
      project: null,
      runtime: null,
      topic: null,
      projectScope: null,
    }),
  )
}

function resetAllFilters() {
  searchInput.value = ''
  void router.replace(
    withQuery({
      q: null,
      pinnedGroup: null,
      episodeState: null,
      env: null,
      realm: null,
      project: null,
      runtime: null,
      topic: null,
      projectScope: null,
    }),
  )
}

function invalidateEntries() {
  void queryClient.invalidateQueries({ queryKey: ['entries'] })
}

type PendingBatchAction =
  | { kind: 'dream'; mode: 'tidy' | 'cross_memory' | 'standard'; shortIds: string[] }
  | { kind: 'trash_episodes'; shortIds: string[] }

const pendingBatch = ref<PendingBatchAction | null>(null)
const batchError = ref<string | null>(null)

function onBatchOrganize(mode: 'tidy' | 'cross_memory', shortIds: string[]) {
  if (batchBusy.value || shortIds.length < 2) return
  batchError.value = null
  pendingBatch.value = { kind: 'dream', mode, shortIds }
}

async function runBatchMarkEpisodesChecked(shortIds: readonly string[]) {
  if (batchBusy.value || shortIds.length < 1) return
  activeBatchAction.value = 'mark_checked'
  try {
    let ok = 0
    let failed = 0
    for (const sid of shortIds) {
      try {
        const updated = await api.markEpisodeChecked(sid)
        queryClient.setQueryData<EntryDetailResponse>(['entry', sid], (old) =>
          old ? { ...old, entry: updated } : old,
        )
        ok++
      } catch {
        failed++
      }
    }
    listRef.value?.exitBatchMode()
    invalidateEntries()
    void queryClient.invalidateQueries({ queryKey: ['inbox'] })
    if (ok > 0 && failed === 0) {
      toast.add({ title: t('memories.page.batchMarkedChecked', { count: ok }), color: 'success' })
    } else if (ok > 0) {
      toast.add({
        title: t('memories.page.batchMarkedCheckedPartial', { ok, failed }),
        color: 'warning',
      })
    } else {
      toast.add({ title: t('memories.page.batchMarkCheckedFailed'), color: 'error' })
    }
  } finally {
    activeBatchAction.value = null
  }
}

function onBatchEpisodeAction(action: EpisodeBatchAction, shortIds: string[]) {
  if (batchBusy.value || shortIds.length < 1) return
  if (action === 'mark_checked') {
    void runBatchMarkEpisodesChecked(shortIds)
    return
  }
  batchError.value = null
  pendingBatch.value =
    action === 'organize'
      ? { kind: 'dream', mode: 'standard', shortIds }
      : { kind: 'trash_episodes', shortIds }
}

const pendingBatchModal = computed(() => {
  const pending = pendingBatch.value
  if (!pending) return null
  const count = pending.shortIds.length
  if (pending.kind === 'trash_episodes') {
    return {
      tone: 'error' as const,
      title: t('memories.page.batchTrashEpisodeTitle', { count }),
      icon: icons.remove,
      consequences: [t('memories.page.batchTrashEpisodeConsequence', { count })],
      action: t('memories.page.batchTrashAction'),
    }
  }
  if (pending.mode === 'standard') {
    return {
      tone: 'primary' as const,
      title: t('memories.page.batchStandardTitle', { count }),
      icon: icons.sparkles,
      consequences: [
        t('memories.page.batchStandardConsequence', { count }),
        t('memories.page.batchSafeConsequence'),
      ],
      action: t('memories.page.batchAction'),
    }
  }
  return {
    tone: 'primary' as const,
    title: t(
      pending.mode === 'tidy' ? 'memories.page.batchTidyTitle' : 'memories.page.batchCrossTitle',
      { count },
    ),
    icon: pending.mode === 'tidy' ? icons.tidy : icons.links,
    consequences: [
      t(
        pending.mode === 'tidy'
          ? 'memories.page.batchTidyConsequence'
          : 'memories.page.batchCrossConsequence',
        { count },
      ),
      t('memories.page.batchSafeConsequence'),
    ],
    action: t('memories.page.batchAction'),
  }
})

async function confirmBatchOrganize() {
  const pending = pendingBatch.value
  if (!pending || batchBusy.value) return
  activeBatchAction.value =
    pending.kind === 'trash_episodes'
      ? 'trash'
      : pending.mode === 'standard'
        ? 'organize'
        : pending.mode
  batchError.value = null
  try {
    if (pending.kind === 'trash_episodes') {
      const removedIds = new Set<string>()
      let failed = 0
      for (const sid of pending.shortIds) {
        try {
          await api.deleteEntry(sid, false)
          removedIds.add(sid)
          queryClient.removeQueries({ queryKey: ['entry', sid], exact: true })
        } catch {
          failed++
        }
      }
      if (removedIds.size > 0) {
        queryClient.setQueriesData<InfiniteData<EntryListResponse>>(
          { queryKey: ['entries'] },
          (old) =>
            old
              ? {
                  ...old,
                  pages: old.pages.map((page) => ({
                    ...page,
                    items: page.items.filter((item) => !removedIds.has(item.shortId)),
                  })),
                }
              : old,
        )
        if (selectedId.value && removedIds.has(selectedId.value)) select(null)
        invalidateEntries()
        void queryClient.invalidateQueries({ queryKey: ['inbox'] })
      }
      pendingBatch.value = null
      listRef.value?.exitBatchMode()
      if (removedIds.size > 0 && failed === 0) {
        toast.add({
          title: t('memories.page.batchTrashed', { count: removedIds.size }),
          color: 'success',
        })
      } else if (removedIds.size > 0) {
        toast.add({
          title: t('memories.page.batchTrashedPartial', { ok: removedIds.size, failed }),
          color: 'warning',
        })
      } else {
        toast.add({ title: t('memories.page.batchTrashFailed'), color: 'error' })
      }
      return
    }
    const res = await api.runDream({
      mode: pending.mode,
      targetShortIds: pending.shortIds,
      forceRegenerate: true,
    })
    if (res.started) {
      const startedKey =
        pending.mode === 'tidy'
          ? 'memories.page.batchStartedTidy'
          : pending.mode === 'standard'
            ? 'memories.page.batchStartedStandard'
            : 'memories.page.batchStartedCross'
      pendingBatch.value = null
      listRef.value?.exitBatchMode()
      toast.add({
        title: t(startedKey, { count: pending.shortIds.length }),
        color: 'success',
        actions: [
          {
            label: t('memories.page.goOrganize'),
            icon: icons.listChecks,
            color: 'neutral',
            variant: 'outline',
            onClick: () => void router.push({ name: 'organize' }),
          },
        ],
      })
      void queryClient.invalidateQueries({ queryKey: ['inbox'] })
    } else {
      batchError.value = res.reason ?? t('memories.page.batchAlreadyRunning')
    }
  } catch (err) {
    batchError.value = err instanceof ApiError ? err.message : t('memories.page.batchStartFailed')
  } finally {
    activeBatchAction.value = null
  }
}

function onCreated(detail: EntryDetailResponse) {
  queryClient.setQueryData(['entry', detail.entry.shortId], detail)
  invalidateEntries()
  void router.replace(
    withQuery({ tab: null, pinnedGroup: null, episodeState: null, id: detail.entry.shortId }),
  )
}

function onCaptureCreated(detail: EntryDetailResponse) {
  queryClient.setQueryData(['entry', detail.entry.shortId], detail)
  invalidateEntries()
}

function onChanged(detail: EntryDetailResponse) {
  queryClient.setQueryData(['entry', detail.entry.shortId], detail)
  invalidateEntries()
}

function onDeleted(shortId: string) {
  const currentList = displayItems.value
  const deletedIdx = currentList.findIndex((item) => item.shortId === shortId)
  const remaining = currentList.filter((item) => item.shortId !== shortId)
  const nextItem =
    !isPhone.value && remaining.length > 0
      ? remaining[Math.min(Math.max(0, deletedIdx), remaining.length - 1)]
      : null
  queryClient.setQueriesData<InfiniteData<EntryListResponse>>({ queryKey: ['entries'] }, (old) =>
    old
      ? {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            items: page.items.filter((item) => item.shortId !== shortId),
          })),
        }
      : old,
  )
  queryClient.removeQueries({ queryKey: ['entry', shortId], exact: true })
  invalidateEntries()
  select(nextItem ? nextItem.shortId : null)
}

function onRestored(detail: EntryDetailResponse) {
  queryClient.setQueryData(['entry', detail.entry.shortId], detail)
  invalidateEntries()
  void router.replace(
    withQuery({ tab: null, pinnedGroup: null, episodeState: null, id: detail.entry.shortId }),
  )
}

function hasOpenOverlay(): boolean {
  if (
    createOpen.value ||
    captureOpen.value ||
    hygieneOpen.value ||
    railOpen.value ||
    pendingBatch.value !== null
  ) {
    return true
  }
  if (listRef.value?.filterOpen) return true
  return Boolean(document.querySelector('[role="dialog"], [data-reka-popper-content-wrapper]'))
}

function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || isImeComposing(event) || hasOpenOverlay()) return

  const editing = Boolean(editorRef.value?.isEditing())

  if (event.key === 'Escape') {
    if (isTextInputTarget(event.target)) return
    if (editing) {
      event.preventDefault()
      void editorRef.value?.exitEditing()
      return
    }
    if (isFullscreen.value) {
      event.preventDefault()
      fullscreen.value = false
    } else if (isPhone.value && selectedId.value) {
      event.preventDefault()
      select(null)
    }
    return
  }

  if (editing || isTextInputTarget(event.target)) return
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const isArrowNav = event.key === 'ArrowDown' || event.key === 'ArrowUp'
  const isVimNav = event.key === 'j' || event.key === 'k'
  if (!isArrowNav && !isVimNav) return
  // 全屏阅读或手机详情视图下把上下方向键留给正文滚动，不再劫持切换列表项
  if (isArrowNav && (isFullscreen.value || (isPhone.value && Boolean(selectedId.value)))) return

  const list = displayItems.value
  if (!list.length) return
  event.preventDefault()
  const currentIndex = list.findIndex((item) => item.shortId === selectedId.value)
  const nextIndex =
    event.key === 'ArrowDown' || event.key === 'j'
      ? currentIndex < 0
        ? 0
        : Math.min(list.length - 1, currentIndex + 1)
      : currentIndex <= 0
        ? 0
        : currentIndex - 1
  const target = list[nextIndex]
  if (target) select(target.shortId)
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})

defineExpose({ onBatchOrganize, onBatchEpisodeAction, confirmBatchOrganize })
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <MemoriesModelsNotice
      :me-loaded="Boolean(me.data.value)"
      :has-chat-model="hasChatModel"
      :has-embedding-model="hasEmbeddingModel"
      :credentials-enabled="me.data.value?.features?.credentials ?? true"
    />
    <WorkbenchShell
      v-model:rail-open="railOpen"
      :fullscreen="isFullscreen"
      :mobile-pane="selectedId ? 'main' : 'list'"
      :rail-title="t('memories.page.railTitle')"
      :main-label="t('memories.page.mainLabel')"
    >
      <template #rail="{ closeRail }">
        <MemoryIndexRail
          :tab="tab"
          :pinned-group="pinnedGroup"
          :episode-state="episodeState"
          :project="project"
          :realm="realm"
          :runtime="runtime"
          :facets="facets"
          :counts="counts"
          :pending-inbox-count="pendingInboxCount"
          @update:tab="setTab"
          @update:pinned-group="setPinnedGroup"
          @update:episode-state="setEpisodeState"
          @update:project="(v) => setFilter('project', v, true)"
          @update:realm="(v) => setFilter('realm', v, true)"
          @update:runtime="(v) => setFilter('runtime', v, true)"
          @open-hygiene="(closeRail(), (hygieneOpen = true))"
        />
      </template>

      <template #list>
        <MemoryList
          ref="listRef"
          :tab="tab"
          :pinned-group="pinnedGroup"
          :episode-state="episodeState"
          :search="searchInput"
          :env="env"
          :realm="realm"
          :project="project"
          :runtime="runtime"
          :topic="topic"
          :project-scope="projectScope"
          :selected-id="selectedId"
          :items="items"
          :linked-titles="linkedTitles"
          :facets="facets"
          :counts="counts"
          :query="entriesQuery"
          :has-next-page="Boolean(entriesQuery.hasNextPage.value)"
          :fetching-next-page="entriesQuery.isFetchingNextPage.value"
          :me-loaded="Boolean(me.data.value)"
          :has-chat-model="hasChatModel"
          :has-embedding-model="hasEmbeddingModel"
          :batch-busy="batchBusy"
          :batch-action="activeBatchAction"
          @update:pinned-group="setPinnedGroup"
          @update:episode-state="setEpisodeState"
          @update:search="(v) => (searchInput = v)"
          @update:env="(v) => setFilter('env', v)"
          @update:realm="(v) => setFilter('realm', v)"
          @update:project="(v) => setFilter('project', v)"
          @update:runtime="(v) => setFilter('runtime', v)"
          @update:topic="(v) => setFilter('topic', v)"
          @update:project-scope="(v) => setFilter('projectScope', v)"
          @select="selectFromList"
          @open-link="openLinkedEntry"
          @capture="openCapture()"
          @create="createOpen = true"
          @open-rail="railOpen = true"
          @load-more="entriesQuery.fetchNextPage()"
          @clear-filters="clearFilters"
          @reset-filters="resetAllFilters"
          @batch-organize="onBatchOrganize"
          @batch-episode-action="onBatchEpisodeAction"
        />
      </template>

      <template #main>
        <div v-if="selectedId" class="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            v-if="selectedOutsideCurrentView"
            class="shrink-0 border-b border-default bg-muted px-4 py-1.5"
          >
            <NoteLine :icon="icons.info" flush>
              {{ t('memories.page.outsideFilterNote') }}
              <template #actions>
                <UButton
                  v-if="items.length > 0"
                  size="xs"
                  color="neutral"
                  variant="outline"
                  @click="select(displayItems[0]!.shortId)"
                >
                  {{ t('memories.page.selectFirstInList') }}
                </UButton>
                <UButton
                  v-else
                  size="xs"
                  color="neutral"
                  variant="outline"
                  :icon="icons.filterX"
                  @click="
                    ((searchInput = ''),
                    router.replace(
                      withQuery({
                        tab: null,
                        q: null,
                        pinnedGroup: null,
                        episodeState: null,
                        env: null,
                        realm: null,
                        project: null,
                        runtime: null,
                        topic: null,
                        projectScope: null,
                      }),
                    ))
                  "
                >
                  {{ t('common.clearFilters') }}
                </UButton>
              </template>
            </NoteLine>
          </div>
          <MemoryEditor
            :key="selectedId"
            ref="editorRef"
            :short-id="selectedId"
            :facets="facets"
            :fullscreen="isFullscreen"
            :show-back="isPhone"
            @changed="onChanged"
            @deleted="onDeleted"
            @restored="onRestored"
            @open="openLinkedEntry"
            @go-previous="goPreviousFromNotFound"
            @open-hygiene="hygieneOpen = true"
            @toggle-fullscreen="toggleFullscreen"
            @back="select(null)"
          />
        </div>
        <div v-else class="flex flex-1 items-center justify-center p-6">
          <EmptyState
            :icon="icons.memories"
            :title="t('memories.page.emptyTitle')"
            :description="t('memories.page.emptyDescription')"
          >
            <template #actions>
              <UButton size="sm" :icon="icons.capture" @click="openCapture()">
                {{ t('memories.page.quickCapture') }}
              </UButton>
              <UButton
                size="sm"
                color="neutral"
                variant="outline"
                :icon="icons.add"
                @click="createOpen = true"
              >
                {{ t('memories.page.createMemory') }}
              </UButton>
            </template>
          </EmptyState>
        </div>
      </template>

      <CreateMemoryModal
        v-model:open="createOpen"
        :facets="facets"
        :initial-scope="createInitialScope"
        @created="onCreated"
      />
      <QuickCaptureModal
        v-model:open="captureOpen"
        :initial-text="captureDraft"
        :facets="facets"
        @applied="onChanged"
        @created="onCaptureCreated"
        @open-entry="openEntryFromCapture"
      />
      <HygieneSweepDrawer v-model:open="hygieneOpen" @applied="invalidateEntries" />
      <ConsequenceModal
        :open="pendingBatchModal !== null"
        :tone="pendingBatchModal?.tone ?? 'primary'"
        :title="pendingBatchModal?.title ?? ''"
        :title-icon="pendingBatchModal?.icon"
        :consequences="pendingBatchModal?.consequences ?? []"
        :action="pendingBatchModal?.action ?? t('memories.page.batchAction')"
        :action-icon="pendingBatchModal?.icon"
        :busy="batchBusy"
        :error="batchError"
        @confirm="confirmBatchOrganize"
        @close="((pendingBatch = null), (batchError = null))"
      />
    </WorkbenchShell>
  </div>
</template>
