<script setup lang="ts">
import type { CredentialMeta } from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import {
  CREDENTIAL_ACTOR_ALL,
  CREDENTIAL_TARGET_ALL,
  type CredentialAuditActionFilter,
} from '../audit'
import ConsequenceModal from '../components/ConsequenceModal.vue'
import CredentialFilterPopover from '../components/CredentialFilterPopover.vue'
import CredentialGlobalAuditPanel from '../components/CredentialGlobalAuditPanel.vue'
import CredentialIndexRail from '../components/CredentialIndexRail.vue'
import CredentialListItem from '../components/CredentialListItem.vue'
import CredentialsDisabledState from '../components/CredentialsDisabledState.vue'
import CredentialWorkbench from '../components/CredentialWorkbench.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import ListFilterBar from '../components/ui/ListFilterBar.vue'
import NoteLine from '../components/ui/NoteLine.vue'
import ReadFailureNote from '../components/ui/ReadFailureNote.vue'
import WorkbenchShell from '../components/WorkbenchShell.vue'
import {
  confirmDiscard,
  hasUnsavedChanges,
  useUnsavedChangesGuard,
} from '../composables/unsavedChanges'
import { useSession } from '../composables/useSession'
import { useViewport } from '../composables/useViewport'
import {
  collectKnownCredentialTags,
  collectKnownRealms,
  CREDENTIAL_REALM_EMPTY,
  CREDENTIAL_REALM_UNSCOPED,
  filterCredentialItems,
  formatCredentialListMeta,
  formatCredentialRealmsSummary,
} from '../credentials'
import { t } from '../i18n'
import { icons } from '../icons'
import { isImeComposing, isTextInputTarget } from '../keyboard'

const route = useRoute()
const router = useRouter()
const toast = useToast()
const queryClient = useQueryClient()
const { me } = useSession()
const viewport = useViewport()

const hasMasterKey = computed(() => me.data.value?.hasMasterKey ?? true)
const credentialsEnabled = computed(
  () => me.data.value !== null && (me.data.value?.features?.credentials ?? true),
)
const credentialsQueriesEnabled = computed(() => Boolean(me.data.value) && credentialsEnabled.value)
const isPhone = computed(() => viewport.value.width < 768)
const compactRail = computed(() => viewport.value.width < 1280)

// 凭据列表与访问密钥列表仅查询元数据，绝不含明文；模块停用或退出登录态完整短路
const credentialsQuery = useQuery({
  queryKey: ['credentials'] as const,
  queryFn: () => api.credentials(),
  enabled: credentialsQueriesEnabled,
})
const items = computed(() => credentialsQuery.data.value?.items ?? [])

const apiKeysQuery = useQuery({
  queryKey: ['api-keys'] as const,
  queryFn: () => api.keys(),
  enabled: credentialsQueriesEnabled,
  staleTime: 30_000,
})
const apiKeys = computed(() => apiKeysQuery.data.value?.items ?? [])

const knownRealms = computed(() => collectKnownRealms(items.value, apiKeys.value))
const knownTags = computed(() => collectKnownCredentialTags(items.value))

// 左侧筛选、中间清单搜索与访问记录 4 项筛选状态（统一驻留页面级，避免跳转详情后退丢状态）
const tagFilters = ref<string[]>([])
const realmFilters = ref<string[]>([])
const logActionFilter = ref<CredentialAuditActionFilter>('all')
const logActorFilter = ref<string>(CREDENTIAL_ACTOR_ALL)
const logTargetFilter = ref<string>(CREDENTIAL_TARGET_ALL)
const logNonOkOnly = ref(false)
const searchInput = ref('')
const railOpen = ref(false)
const filterOpen = ref(false)

watch(
  [compactRail, isPhone, () => mode.value !== 'read' || Boolean(routeSlug.value)],
  ([compact, phone, inDetail]) => {
    if (!compact || (phone && inDetail)) filterOpen.value = false
  },
)

watch(knownTags, (tags) => {
  if (!tagFilters.value.length) return
  const kept = tagFilters.value.filter((tag) => tags.includes(tag))
  if (kept.length !== tagFilters.value.length) {
    tagFilters.value = kept
  }
})

watch(knownRealms, (realms) => {
  if (!realmFilters.value.length) return
  const kept = realmFilters.value.filter(
    (r) => r === CREDENTIAL_REALM_UNSCOPED || r === CREDENTIAL_REALM_EMPTY || realms.includes(r),
  )
  if (kept.length !== realmFilters.value.length) {
    realmFilters.value = kept
  }
})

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

const routeSlug = computed(() => textQuery('id'))
const activeView = computed<'list' | 'logs'>(() => (textQuery('view') === 'logs' ? 'logs' : 'list'))
const routeNewFlag = computed(() => {
  const raw = textQuery('new')
  return raw === '1' || raw === 'true'
})

// 访问记录视图按需拉取含已吊销密钥的完整列表，便于排查历史轮换/吊销密钥的凭据访问
const logApiKeysQuery = useQuery({
  queryKey: ['api-keys', 'with-revoked'] as const,
  queryFn: () => api.keys({ includeRevoked: true }),
  enabled: computed(() => credentialsQueriesEnabled.value && activeView.value === 'logs'),
  staleTime: 30_000,
})
const logApiKeys = computed(() => logApiKeysQuery.data.value?.items ?? apiKeys.value)

const mode = ref<'read' | 'edit' | 'new'>('read')
const formDirty = ref(false)
const workbenchRef = ref<InstanceType<typeof CredentialWorkbench> | null>(null)

const { leaving } = useUnsavedChangesGuard(formDirty, {
  leavesOn: (to, from) =>
    to.query.id !== from.query.id || to.query.view !== from.query.view || to.name !== from.name,
})

const filteredItems = computed(() =>
  filterCredentialItems(items.value, {
    tags: tagFilters.value,
    realms: realmFilters.value,
    query: searchInput.value,
  }),
)

const isFiltered = computed(
  () =>
    tagFilters.value.length > 0 || realmFilters.value.length > 0 || searchInput.value.trim() !== '',
)

function realmFilterLabel(realm: string): string {
  if (realm === CREDENTIAL_REALM_UNSCOPED) return t('credentials.realm.unscoped')
  if (realm === CREDENTIAL_REALM_EMPTY) return t('credentials.realm.empty')
  return realm
}

function realmFilterIcon(realm: string): string {
  if (realm === CREDENTIAL_REALM_UNSCOPED) return icons.globe
  if (realm === CREDENTIAL_REALM_EMPTY) return icons.lock
  return icons.realm
}

const filterSummary = computed(() => {
  const parts: string[] = [t('credentials.filter.all')]
  for (const tag of tagFilters.value) parts.push(`#${tag}`)
  for (const realm of realmFilters.value) parts.push(realmFilterLabel(realm))
  return parts.join(' · ')
})

interface ActiveFilterPill {
  key: string
  kind: 'tag' | 'realm'
  value: string
  label: string
  icon: string
}

const activeFilterPills = computed<ActiveFilterPill[]>(() => {
  const pills: ActiveFilterPill[] = []
  for (const tag of tagFilters.value) {
    pills.push({
      key: `tag:${tag}`,
      kind: 'tag',
      value: tag,
      label: t('credentials.filter.pillTag', { tag }),
      icon: icons.topic,
    })
  }
  for (const realm of realmFilters.value) {
    pills.push({
      key: `realm:${realm}`,
      kind: 'realm',
      value: realm,
      label: t('credentials.filter.pillRealm', { realm: realmFilterLabel(realm) }),
      icon: realmFilterIcon(realm),
    })
  }
  return pills
})

function removeFilterPill(pill: ActiveFilterPill) {
  if (pill.kind === 'tag') {
    tagFilters.value = tagFilters.value.filter((existing) => existing !== pill.value)
  } else {
    realmFilters.value = realmFilters.value.filter((existing) => existing !== pill.value)
  }
}

const filteredRows = computed(() => {
  const unscoped = t('credentials.realm.unscoped')
  const empty = t('credentials.realm.empty')
  return filteredItems.value.map((item) => ({
    item,
    realms: formatCredentialRealmsSummary(item.allowedRealms, unscoped, empty),
    realmIcon:
      item.allowedRealms === null
        ? icons.globe
        : item.allowedRealms.length
          ? icons.realm
          : icons.lock,
    meta: formatCredentialListMeta(item),
  }))
})

const selectedCred = computed<CredentialMeta | null>(() => {
  if (!routeSlug.value) return null
  return items.value.find((item) => item.slug === routeSlug.value) ?? null
})

// URL ?new=1 触发新建态（受 credentialsEnabled 与 hasMasterKey 守卫）并立即清理查询参数
watch(
  [() => route.query.new, () => me.data.value],
  async ([rawNew, meData]) => {
    const newFlag = typeof rawNew === 'string' ? rawNew.trim() : ''
    if (!credentialsEnabled.value || (newFlag !== '1' && newFlag !== 'true') || !meData) return
    if (meData.hasMasterKey && mode.value !== 'new') {
      if (!formDirty.value || (await confirmDiscard())) {
        if (route.name !== 'credentials') return
        formDirty.value = false
        mode.value = 'new'
      }
    }
    if (route.name === 'credentials') {
      void router.replace(withQuery({ new: null, kind: null, view: null }))
    }
  },
  { immediate: true },
)

// 桌面和平板下列表就绪后若无选中项且非新建态/全局日志态，默认定位首条
watch(
  [
    credentialsEnabled,
    filteredItems,
    routeSlug,
    routeNewFlag,
    activeView,
    mode,
    isPhone,
    () => credentialsQuery.isPending.value,
  ],
  ([enabled, list, slug, isNew, view, currentMode, phone, pending]) => {
    if (
      !enabled ||
      phone ||
      pending ||
      isNew ||
      view === 'logs' ||
      currentMode === 'new' ||
      slug ||
      list.length === 0
    ) {
      return
    }
    const first = list[0]
    if (first) void router.replace(withQuery({ id: first.slug, new: null }))
  },
  { immediate: true },
)

const awaitingRouteCred = computed(() =>
  Boolean(routeSlug.value && !selectedCred.value && credentialsQuery.isPending.value),
)
const missingRouteCred = computed(() =>
  Boolean(
    routeSlug.value &&
    !selectedCred.value &&
    !credentialsQuery.isPending.value &&
    !credentialsQuery.isError.value &&
    credentialsQuery.data.value,
  ),
)
const hasSelection = computed(
  () =>
    mode.value === 'new' ||
    Boolean(selectedCred.value) ||
    awaitingRouteCred.value ||
    missingRouteCred.value,
)

function clearFacetFilters() {
  tagFilters.value = []
  realmFilters.value = []
}

function resetFilters() {
  clearFacetFilters()
  searchInput.value = ''
}

async function setView(next: 'list' | 'logs', options?: { push?: boolean }) {
  if (next === activeView.value) return
  if (formDirty.value && !(await confirmDiscard())) return
  if (route.name !== 'credentials') return
  formDirty.value = false
  mode.value = 'read'
  filterOpen.value = false
  if (next === 'logs') {
    const target = withQuery({ view: 'logs', id: null, new: null, kind: null })
    void (options?.push ? router.push(target) : router.replace(target))
  } else {
    void router.replace(withQuery({ view: null }))
  }
}

function openAllLogsFromDrawer() {
  logActionFilter.value = 'all'
  logActorFilter.value = CREDENTIAL_ACTOR_ALL
  logTargetFilter.value = CREDENTIAL_TARGET_ALL
  logNonOkOnly.value = false
  void setView('logs', { push: true })
}

// 经 ⌘K 或浏览器历史切路由时统一收敛弹窗与表单态，防止新建态复活或快捷键锁死
watch(activeView, (view) => {
  filterOpen.value = false
  if (view === 'logs') {
    mode.value = 'read'
    formDirty.value = false
  }
})

watch(routeSlug, () => {
  if (mode.value !== 'read' && !routeNewFlag.value) {
    mode.value = 'read'
    formDirty.value = false
  }
})

async function selectCredential(slug: string | null, options?: { push?: boolean }) {
  if (formDirty.value && !(await confirmDiscard())) return
  if (route.name !== 'credentials') return
  formDirty.value = false
  mode.value = 'read'
  const target = withQuery({ id: slug, view: null, new: null, kind: null })
  if (options?.push && slug && (slug !== routeSlug.value || activeView.value === 'logs')) {
    void router.push(target)
  } else {
    void router.replace(target)
  }
}

async function openCreate() {
  if (!hasMasterKey.value || mode.value === 'new') return
  if (formDirty.value && !(await confirmDiscard())) return
  if (route.name !== 'credentials' || !hasMasterKey.value) return
  formDirty.value = false
  mode.value = 'new'
  if (activeView.value === 'logs') {
    void router.replace(withQuery({ view: null, new: null, kind: null }))
  }
}

function enterEdit() {
  if (!selectedCred.value || !hasMasterKey.value) return
  mode.value = 'edit'
}

function onCancelForm() {
  const wasNew = mode.value === 'new'
  formDirty.value = false
  mode.value = 'read'
  if (wasNew || routeNewFlag.value) {
    const fallbackSlug =
      selectedCred.value?.slug ?? (!isPhone.value ? (items.value[0]?.slug ?? null) : null)
    void router.replace(withQuery({ new: null, kind: null, id: fallbackSlug }))
  }
}

async function onSaved(saved: CredentialMeta, isNew: boolean) {
  formDirty.value = false
  mode.value = 'read'
  if (isNew) {
    tagFilters.value = []
    realmFilters.value = []
    searchInput.value = ''
  }
  await queryClient.invalidateQueries({ queryKey: ['credentials'] })
  void queryClient.invalidateQueries({ queryKey: ['audit-logs'] })
  await router.replace(withQuery({ id: saved.slug, new: null, kind: null }))
}

function onUpdated() {
  void queryClient.invalidateQueries({ queryKey: ['credentials'] })
  void queryClient.invalidateQueries({ queryKey: ['audit-logs'] })
}

function onRevealed() {
  void queryClient.invalidateQueries({ queryKey: ['audit-logs'] })
}

// 删除确认
const deleting = ref<CredentialMeta | null>(null)
const deleteBusy = ref(false)
const deleteError = ref<string | null>(null)

function openDeleteModal() {
  if (!selectedCred.value) return
  deleting.value = selectedCred.value
  deleteError.value = null
}

const deleteConsequences = computed(() => {
  const target = deleting.value
  if (!target) return []
  return [
    t('credentials.deleteModal.consequencePermanent', { slug: target.slug }),
    t('credentials.deleteModal.consequenceUnresolved'),
  ]
})

async function confirmDelete() {
  const target = deleting.value
  if (!target || deleteBusy.value) return
  deleteBusy.value = true
  deleteError.value = null
  try {
    const currentList = filteredItems.value
    const idx = currentList.findIndex((item) => item.id === target.id)
    const remaining = currentList.filter((item) => item.id !== target.id)
    const nextItem =
      !isPhone.value && remaining.length > 0
        ? remaining[Math.min(Math.max(0, idx), remaining.length - 1)]
        : null
    await api.deleteCredential(target.id)
    deleting.value = null
    leaving.value = true
    formDirty.value = false
    hasUnsavedChanges.value = false
    mode.value = 'read'
    toast.add({
      title: t('credentials.deleteModal.deletedToast', { slug: target.slug }),
      color: 'success',
    })
    void queryClient.invalidateQueries({ queryKey: ['credentials'] })
    void queryClient.invalidateQueries({ queryKey: ['audit-logs'] })
    await router.replace(withQuery({ id: nextItem ? nextItem.slug : null, new: null }))
    leaving.value = false
  } catch (err) {
    deleteError.value =
      err instanceof ApiError ? err.message : t('credentials.deleteModal.deleteFailed')
  } finally {
    deleteBusy.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (
    !credentialsEnabled.value ||
    event.defaultPrevented ||
    isImeComposing(event) ||
    railOpen.value ||
    filterOpen.value ||
    deleting.value !== null
  ) {
    return
  }
  if (document.querySelector('[role="dialog"], [data-reka-popper-content-wrapper]')) return
  if (activeView.value === 'logs') return

  if (event.key === 'Escape') {
    if (isTextInputTarget(event.target)) return
    if (mode.value !== 'read') {
      event.preventDefault()
      void workbenchRef.value?.requestCancelForm()
      return
    }
    if (isPhone.value && (selectedCred.value || missingRouteCred.value)) {
      event.preventDefault()
      void selectCredential(null)
    }
    return
  }

  if (mode.value !== 'read' || isTextInputTarget(event.target)) {
    return
  }
  if (isPhone.value && hasSelection.value) return
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (
    event.key === 'ArrowDown' ||
    event.key === 'j' ||
    event.key === 'ArrowUp' ||
    event.key === 'k'
  ) {
    const list = filteredItems.value
    if (!list.length) return
    event.preventDefault()
    const currentIndex = list.findIndex((item) => item.slug === selectedCred.value?.slug)
    const nextIndex =
      event.key === 'ArrowDown' || event.key === 'j'
        ? currentIndex < 0
          ? 0
          : Math.min(list.length - 1, currentIndex + 1)
        : currentIndex <= 0
          ? 0
          : currentIndex - 1
    const target = list[nextIndex]
    if (target) void selectCredential(target.slug)
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <CredentialsDisabledState v-if="!credentialsEnabled" />

  <WorkbenchShell
    v-else
    v-model:rail-open="railOpen"
    :hide-list="activeView === 'logs'"
    :mobile-pane="activeView === 'logs' || hasSelection ? 'main' : 'list'"
    :rail-title="t('credentials.shell.railTitle')"
    :list-label="t('credentials.shell.listLabel')"
    :main-label="t('credentials.shell.mainLabel')"
  >
    <template #rail="{ inDrawer, closeRail }">
      <CredentialIndexRail
        :view="activeView"
        :views-only="inDrawer"
        :tag-filters="tagFilters"
        :realm-filters="realmFilters"
        :items="items"
        :known-realms="knownRealms"
        :api-keys="logApiKeys"
        :log-action-filter="logActionFilter"
        :log-actor-filter="logActorFilter"
        @update:view="(v) => (void setView(v), closeRail())"
        @update:tag-filters="(v) => (tagFilters = v)"
        @update:realm-filters="(v) => (realmFilters = v)"
        @update:log-action-filter="(v) => (logActionFilter = v)"
        @update:log-actor-filter="(v) => (logActorFilter = v)"
      />
    </template>

    <template #list>
      <ListFilterBar
        v-model="searchInput"
        input-id="credentials-search"
        :placeholder="t('credentials.list.searchPlaceholder')"
        :input-aria-label="t('credentials.list.searchAriaLabel')"
        :bar-aria-label="t('credentials.list.barAriaLabel')"
        :rail-toggle="compactRail"
        :show-clear="isFiltered"
        :show-pills="activeFilterPills.length > 0"
        @open-rail="railOpen = true"
        @clear="resetFilters"
      >
        <template #actions>
          <CredentialFilterPopover
            v-if="compactRail && activeView === 'list'"
            v-model:open="filterOpen"
            :items="items"
            :known-realms="knownRealms"
            :tag-filters="tagFilters"
            :realm-filters="realmFilters"
            @update:tag-filters="(v) => (tagFilters = v)"
            @update:realm-filters="(v) => (realmFilters = v)"
            @clear="clearFacetFilters"
          />
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            :icon="icons.add"
            :disabled="!hasMasterKey"
            class="lfb-action-btn shrink-0"
            @click="openCreate"
          >
            {{ t('credentials.action.new') }}
          </UButton>
        </template>

        <template #meta>
          <span
            class="k-truncate subbar-summary tabular-nums"
            :title="`${filterSummary} · ${filteredItems.length}`"
          >
            {{ filterSummary }} · <strong>{{ filteredItems.length }}</strong>
          </span>
        </template>

        <template #pills>
          <span
            v-for="pill in activeFilterPills"
            :key="pill.key"
            class="k-filter-pill"
            :title="pill.label"
          >
            <UIcon :name="pill.icon" class="k-icon-12 k-icon-muted" aria-hidden="true" />
            <span class="k-truncate k-filter-pill-text">{{ pill.label }}</span>
            <button
              type="button"
              class="k-filter-pill-remove"
              :aria-label="t('credentials.filter.removePillAria', { label: pill.label })"
              :title="t('credentials.filter.removePillAria', { label: pill.label })"
              @click="removeFilterPill(pill)"
            >
              <UIcon :name="icons.cancel" class="k-icon-12" aria-hidden="true" />
            </button>
          </span>
        </template>
      </ListFilterBar>

      <div class="list-scroll">
        <div v-if="!hasMasterKey" class="px-3 pt-2">
          <NoteLine tone="warning" flush>
            {{ t('credentials.noMasterKeyRead') }}
          </NoteLine>
        </div>

        <div v-if="credentialsQuery.isError.value" class="p-3">
          <ReadFailureNote :query="credentialsQuery" />
        </div>

        <div v-if="credentialsQuery.isPending.value" class="space-y-2 p-3">
          <USkeleton v-for="n in 5" :key="n" class="h-14 w-full" />
        </div>

        <ul v-else-if="filteredRows.length" class="cred-list">
          <CredentialListItem
            v-for="{ item, realms, realmIcon, meta } in filteredRows"
            :key="item.id"
            :item="item"
            :realms="realms"
            :realm-icon="realmIcon"
            :meta="meta"
            :selected="mode !== 'new' && selectedCred?.id === item.id"
            @select="selectCredential(item.slug, { push: isPhone })"
          />
        </ul>

        <div v-else-if="credentialsQuery.data.value" class="list-empty">
          <EmptyState
            :icon="icons.credentials"
            :title="
              isFiltered ? t('credentials.empty.filteredTitle') : t('credentials.empty.listTitle')
            "
            :description="
              isFiltered ? t('credentials.empty.filteredDesc') : t('credentials.empty.listDesc')
            "
          >
            <template #actions>
              <UButton
                v-if="isFiltered"
                size="sm"
                color="neutral"
                variant="outline"
                :icon="icons.filterX"
                @click="resetFilters"
              >
                {{ t('common.clearFilters') }}
              </UButton>
              <UButton v-else-if="hasMasterKey" size="sm" :icon="icons.add" @click="openCreate">
                {{ t('credentials.action.newCredential') }}
              </UButton>
            </template>
          </EmptyState>
        </div>
      </div>
    </template>

    <template #main>
      <CredentialGlobalAuditPanel
        v-if="activeView === 'logs'"
        v-model:action-filter="logActionFilter"
        v-model:actor-filter="logActorFilter"
        v-model:target-filter="logTargetFilter"
        v-model:non-ok-only="logNonOkOnly"
        :credentials="credentialsQuery.data.value?.items ?? null"
        :api-keys="logApiKeys"
        :show-rail-toggle="compactRail"
        :mobile-flow="isPhone"
        @open-rail="railOpen = true"
        @select-credential="(slug) => selectCredential(slug, { push: true })"
      />

      <CredentialWorkbench
        v-else-if="mode === 'new' || selectedCred"
        ref="workbenchRef"
        :mode="mode"
        :credential="selectedCred"
        :has-master-key="hasMasterKey"
        :known-realms="knownRealms"
        :known-tags="knownTags"
        :api-keys="apiKeys"
        :show-back="isPhone"
        @enter-edit="enterEdit"
        @cancel-form="onCancelForm"
        @saved="onSaved"
        @updated="onUpdated"
        @revealed="onRevealed"
        @request-delete="openDeleteModal"
        @open-all-logs="openAllLogsFromDrawer"
        @back="selectCredential(null)"
        @dirty-change="(d) => (formDirty = d)"
      />

      <div v-else-if="awaitingRouteCred" class="k-pane">
        <div class="k-pane-head flex flex-col gap-2.5">
          <USkeleton class="h-6 w-48" />
          <USkeleton class="h-4 w-72 max-w-full" />
        </div>
        <div class="k-pane-scroll">
          <div class="k-form-stack">
            <USkeleton class="h-10 w-full" />
            <USkeleton class="h-10 w-full" />
            <USkeleton class="h-24 w-full" />
          </div>
        </div>
      </div>

      <div v-else-if="missingRouteCred" class="flex flex-1 items-center justify-center p-6">
        <EmptyState
          :icon="icons.brokenLink"
          :title="t('credentials.notFound.title')"
          :description="t('credentials.notFound.desc', { slug: routeSlug ?? '' })"
        >
          <template #actions>
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              :icon="icons.back"
              @click="selectCredential(null)"
            >
              {{ t('credentials.action.backToList') }}
            </UButton>
            <UButton v-if="hasMasterKey" size="sm" :icon="icons.add" @click="openCreate">
              {{ t('credentials.action.newCredential') }}
            </UButton>
          </template>
        </EmptyState>
      </div>

      <div v-else class="flex flex-1 items-center justify-center p-6">
        <EmptyState
          :icon="icons.credentials"
          :title="t('credentials.empty.selectTitle')"
          :description="t('credentials.empty.selectDesc')"
        >
          <template v-if="hasMasterKey" #actions>
            <UButton size="sm" :icon="icons.add" @click="openCreate">
              {{ t('credentials.action.newCredential') }}
            </UButton>
          </template>
        </EmptyState>
      </div>
    </template>

    <ConsequenceModal
      :open="deleting !== null"
      :title="t('credentials.deleteModal.title', { slug: deleting?.slug ?? '' })"
      :consequences="deleteConsequences"
      :action="t('credentials.deleteModal.action')"
      :action-icon="icons.remove"
      :busy="deleteBusy"
      :error="deleteError"
      @confirm="confirmDelete"
      @close="deleting = null"
    />
  </WorkbenchShell>
</template>

<style scoped>
.subbar-summary strong {
  color: var(--ui-text-highlighted);
}
.list-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.cred-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}
.list-empty {
  padding: 24px 16px;
}
</style>
