<script lang="ts">
import type { EntryListItem, EntryTab, PinnedGroup } from '@kioku/contracts'

export type EpisodeBatchAction = 'organize' | 'mark_checked' | 'trash'
export type MemoryBatchAction = 'tidy' | 'cross_memory' | EpisodeBatchAction

export function sortMemoryListItems(
  items: readonly EntryListItem[],
  options: { tab: EntryTab; pinnedGroup: PinnedGroup | null; search: string },
): readonly EntryListItem[] {
  if (options.tab === 'pinned' && options.pinnedGroup === 'global_full' && !options.search.trim()) {
    return [...items].sort(
      (a, b) => (b.charCount ?? 0) + b.title.length - ((a.charCount ?? 0) + a.title.length),
    )
  }
  return items
}
</script>

<script setup lang="ts">
import type {
  EntryFacetsSummary,
  EntryTabCounts,
  EpisodeState,
  ProjectScope,
} from '@kioku/contracts'
import { computed, nextTick, ref, watch } from 'vue'

import { useNow } from '../composables/useNow'
import { t } from '../i18n'
import { icons } from '../icons'
import { entryTabIcons, entryTabLabels, envDisplayName } from '../labels'
import type { ReadState } from '../query'
import { settingsRoute } from '../routes'
import { runtimeName } from '../runtimes'
import MemoryFilterPopover from './MemoryFilterPopover.vue'
import MemoryListRow from './MemoryListRow.vue'
import RuntimeIcon from './RuntimeIcon.vue'
import EmptyState from './ui/EmptyState.vue'
import ListFilterBar from './ui/ListFilterBar.vue'
import ReadFailureNote from './ui/ReadFailureNote.vue'

const GLOBAL_FULL_CHAR_CAP = 3_500

const props = withDefaults(
  defineProps<{
    tab: EntryTab
    pinnedGroup?: PinnedGroup | null
    episodeState?: EpisodeState | null
    search: string
    env: string | null
    realm: string | null
    project: string | null
    runtime: string | null
    topic: string | null
    projectScope: ProjectScope | null
    selectedId: string | null
    items: readonly EntryListItem[]
    linkedTitles?: Readonly<Record<string, string>> | null
    facets: EntryFacetsSummary | null
    counts: EntryTabCounts | null
    query: ReadState & {
      isError: { readonly value: boolean }
      isPending: { readonly value: boolean }
    }
    hasNextPage: boolean
    fetchingNextPage: boolean
    meLoaded?: boolean
    hasChatModel?: boolean
    hasEmbeddingModel?: boolean
    batchBusy?: boolean
    batchAction?: MemoryBatchAction | null
  }>(),
  {
    meLoaded: true,
    hasChatModel: false,
    hasEmbeddingModel: false,
    batchBusy: false,
    batchAction: null,
    pinnedGroup: null,
    episodeState: null,
    linkedTitles: null,
  },
)

const emit = defineEmits<{
  'update:pinnedGroup': [value: PinnedGroup | null]
  'update:episodeState': [value: EpisodeState | null]
  'update:search': [value: string]
  'update:env': [value: string | null]
  'update:realm': [value: string | null]
  'update:project': [value: string | null]
  'update:runtime': [value: string | null]
  'update:topic': [value: string | null]
  'update:projectScope': [value: ProjectScope | null]
  select: [shortId: string]
  openLink: [shortId: string]
  capture: []
  create: []
  openRail: []
  loadMore: []
  clearFilters: []
  resetFilters: []
  batchOrganize: [mode: 'tidy' | 'cross_memory', shortIds: string[]]
  batchEpisodeAction: [action: EpisodeBatchAction, shortIds: string[]]
}>()

const now = useNow(30_000)
const filterOpen = ref(false)
const listScrollRef = ref<HTMLElement | null>(null)
const batchMode = ref(false)
const selectedBatchIds = ref<string[]>([])
const BATCH_MAX = 20

const isEpisodeTab = computed(() => props.tab === 'episodes')
const canUseBatch = computed(() =>
  isEpisodeTab.value ? true : props.hasChatModel && props.tab !== 'trash',
)

const isBatchEligible = (item: EntryListItem) =>
  isEpisodeTab.value ? item.kind === 'episode' : item.kind === 'entry'

const toggleBatchMode = () => ((batchMode.value = !batchMode.value), (selectedBatchIds.value = []))
const exitBatchMode = () => ((batchMode.value = false), (selectedBatchIds.value = []))

watch(canUseBatch, (allowed) => {
  if (!allowed) exitBatchMode()
})
watch(
  () => [props.tab, props.episodeState],
  () => {
    exitBatchMode()
  },
)

function toggleBatchItem(item: EntryListItem) {
  if (!isBatchEligible(item)) return
  const sid = item.shortId
  if (selectedBatchIds.value.includes(sid)) {
    selectedBatchIds.value = selectedBatchIds.value.filter((id) => id !== sid)
    return
  }
  if (selectedBatchIds.value.length < BATCH_MAX) {
    selectedBatchIds.value = [...selectedBatchIds.value, sid]
  }
}

function onRowClick(item: EntryListItem) {
  if (!batchMode.value) return emit('select', item.shortId)
  if (isBatchEligible(item)) toggleBatchItem(item)
}

function submitBatch(mode: 'tidy' | 'cross_memory') {
  if (selectedBatchIds.value.length >= 2 && !props.batchBusy) {
    emit('batchOrganize', mode, [...selectedBatchIds.value])
  }
}

const selectedUncheckedEpisodeIds = computed(() => {
  if (!isEpisodeTab.value) return []
  const byId = new Map(displayItems.value.map((item) => [item.shortId, item]))
  return selectedBatchIds.value.filter((sid) => {
    const item = byId.get(sid)
    return item && item.kind === 'episode' && !item.dreamChecked
  })
})

function submitEpisodeBatch(action: EpisodeBatchAction) {
  if (props.batchBusy) return
  const ids =
    action === 'mark_checked' ? selectedUncheckedEpisodeIds.value : [...selectedBatchIds.value]
  if (ids.length < 1) return
  emit('batchEpisodeAction', action, ids)
}

interface ActiveFilterPill {
  key: 'projectScope' | 'topic' | 'project' | 'runtime' | 'env' | 'realm'
  label: string
  icon: string
}

const activeFilters = computed<ActiveFilterPill[]>(() => {
  const pills: ActiveFilterPill[] = []
  const add = (key: ActiveFilterPill['key'], label: string, icon: string) =>
    pills.push({ key, label, icon })
  if (props.projectScope) {
    const k =
      props.projectScope === 'unassigned'
        ? 'memories.list.pillScopeUnassigned'
        : 'memories.list.pillScopeAssigned'
    add('projectScope', t(k), icons.projectScope)
  }
  if (props.topic) add('topic', t('memories.list.pillTopic', { value: props.topic }), icons.topic)
  if (props.project) {
    add('project', t('memories.list.pillProject', { value: props.project }), icons.project)
  }
  if (props.runtime) {
    add('runtime', t('memories.list.pillRuntime', { value: runtimeName(props.runtime) }), '')
  }
  if (props.env) {
    add('env', t('memories.list.pillEnv', { value: envDisplayName(props.env) }), icons.env)
  }
  if (props.realm) add('realm', t('memories.list.pillRealm', { value: props.realm }), icons.realm)
  return pills
})

const hasFilters = computed(() => activeFilters.value.length > 0)

function removeFilter(key: ActiveFilterPill['key']) {
  if (key === 'projectScope') emit('update:projectScope', null)
  else if (key === 'topic') emit('update:topic', null)
  else if (key === 'project') emit('update:project', null)
  else if (key === 'runtime') emit('update:runtime', null)
  else if (key === 'env') emit('update:env', null)
  else emit('update:realm', null)
}

const displayItems = computed<readonly EntryListItem[]>(() =>
  sortMemoryListItems(props.items, {
    tab: props.tab,
    pinnedGroup: props.pinnedGroup,
    search: props.search,
  }),
)

// 筛选或搜索变化后仅保留当前可见且可批选的勾选项，避免对视野外记忆误操作
watch(displayItems, (list) => {
  if (!selectedBatchIds.value.length) return
  const visible = new Set(list.filter(isBatchEligible).map((item) => item.shortId))
  const pruned = selectedBatchIds.value.filter((id) => visible.has(id))
  if (pruned.length !== selectedBatchIds.value.length) selectedBatchIds.value = pruned
})

const batchEligibleCount = computed(() => displayItems.value.filter(isBatchEligible).length)
const batchToggleMinCount = computed(() => (isEpisodeTab.value ? 1 : 2))

const pinnedWatermark = computed(() => {
  if (props.tab !== 'pinned' || !props.counts) return null
  const globalCount = props.counts.globalFullPinnedCount ?? 0
  const globalChars = props.counts.globalFullPinnedChars ?? 0
  const overChars = Math.max(0, globalChars - GLOBAL_FULL_CHAR_CAP)
  return {
    globalCount,
    globalOverCap: globalChars > GLOBAL_FULL_CHAR_CAP,
    title: t('memories.list.overcapTitle', {
      cap: GLOBAL_FULL_CHAR_CAP.toLocaleString(),
      chars: globalChars.toLocaleString(),
    }),
    banner: t('memories.list.overcapBanner', { over: overChars.toLocaleString() }),
  }
})

const pinnedGroupText = (group: PinnedGroup) =>
  t(
    group === 'global_full'
      ? 'memories.list.pinnedGlobalFull'
      : group === 'scoped_full'
        ? 'memories.list.pinnedScopedFull'
        : 'memories.list.pinnedIndex',
  )

const episodeStateText = (state: EpisodeState) =>
  t(state === 'unchecked' ? 'memories.rail.episodeUnchecked' : 'memories.rail.episodeChecked')

const viewContextLabel = computed(() => {
  const suffix = props.hasNextPage ? '+' : ''
  if (props.tab === 'pinned' && props.pinnedGroup) {
    return t('memories.list.contextCount', {
      label: pinnedGroupText(props.pinnedGroup),
      count: `${props.items.length}${suffix}`,
    })
  }
  if (props.tab === 'episodes' && props.episodeState) {
    const label = episodeStateText(props.episodeState)
    const total =
      props.episodeState === 'unchecked'
        ? props.counts?.episodesUnchecked
        : props.counts?.episodesChecked
    if (!props.search.trim() && !hasFilters.value && total !== undefined) {
      return t('memories.list.contextCount', { label, count: total })
    }
    return t('memories.list.contextMatched', { label, count: `${props.items.length}${suffix}` })
  }
  const label = entryTabLabels[props.tab]
  const total = props.counts?.[props.tab]
  if (!props.search.trim() && !hasFilters.value && total !== undefined) {
    return t('memories.list.contextCount', { label, count: total })
  }
  return t('memories.list.contextMatched', { label, count: `${props.items.length}${suffix}` })
})

const emptyState = computed(() => {
  if (props.search.trim() || hasFilters.value) {
    return {
      title: t('memories.list.emptyMatchedTitle'),
      desc: t('memories.list.emptyMatchedDesc'),
    }
  }
  if (props.tab === 'pinned' && props.pinnedGroup) {
    return {
      title: t('memories.list.emptyPinnedGroupTitle'),
      desc: t('memories.list.emptyPinnedGroupDesc'),
    }
  }
  if (props.tab === 'episodes' && props.episodeState) {
    return props.episodeState === 'unchecked'
      ? {
          title: t('memories.list.emptyEpisodesUncheckedTitle'),
          desc: t('memories.list.emptyEpisodesUncheckedDesc'),
        }
      : {
          title: t('memories.list.emptyEpisodesCheckedTitle'),
          desc: t('memories.list.emptyEpisodesCheckedDesc'),
        }
  }
  if (props.tab === 'episodes') {
    return props.meLoaded && !props.hasChatModel
      ? {
          title: t('memories.list.emptyEpisodesNoChatTitle'),
          desc: t('memories.list.emptyEpisodesNoChatDesc'),
        }
      : {
          title: t('memories.list.emptyEpisodesTitle'),
          desc: t('memories.list.emptyEpisodesDesc'),
        }
  }
  const key =
    props.tab === 'trash'
      ? 'memories.list.emptyTrashTitle'
      : props.tab === 'pinned'
        ? 'memories.list.emptyPinnedTitle'
        : props.tab === 'regular'
          ? 'memories.list.emptyRegularTitle'
          : 'memories.list.emptyAllTitle'
  return { title: t(key), desc: props.tab === 'all' ? t('memories.list.emptyAllDesc') : null }
})

let lastScrolledId: string | null = null
watch(
  [() => props.selectedId, () => displayItems.value.length] as const,
  async ([sid, count]) => {
    if (!sid) {
      lastScrolledId = null
      return
    }
    if (count === 0 || sid === lastScrolledId) return
    await nextTick()
    const rows = listScrollRef.value?.querySelectorAll<HTMLElement>('.entry-row[data-short-id]')
    for (const row of rows ?? []) {
      if (row.dataset.shortId === sid) {
        lastScrolledId = sid
        row.scrollIntoView({ block: 'nearest' })
        return
      }
    }
  },
  { immediate: true },
)

function onPopoverOpenAutoFocus(event: Event) {
  if (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) {
    event.preventDefault()
  }
}

defineExpose({ filterOpen, exitBatchMode, displayItems })
</script>

<template>
  <section class="list-pane" :aria-label="t('memories.list.ariaLabel')">
    <ListFilterBar
      :model-value="search"
      input-id="memories-search"
      :placeholder="t('memories.list.searchPlaceholder')"
      :input-aria-label="t('memories.list.searchAria')"
      :bar-aria-label="t('memories.list.barAria')"
      rail-toggle
      :show-clear="
        hasFilters || Boolean(search.trim()) || pinnedGroup !== null || episodeState !== null
      "
      :show-pills="activeFilters.length > 0"
      @update:model-value="(v) => emit('update:search', v)"
      @open-rail="emit('openRail')"
      @clear="emit('resetFilters')"
    >
      <template #actions>
        <UPopover
          v-model:open="filterOpen"
          :content="{ align: 'end', sideOffset: 6, onOpenAutoFocus: onPopoverOpenAutoFocus }"
        >
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            :icon="icons.filter"
            :aria-expanded="filterOpen"
            class="lfb-action-btn shrink-0"
          >
            <span>{{ t('memories.list.filterBtn') }}</span>
            <span v-if="activeFilters.length" class="k-filter-badge">{{
              activeFilters.length
            }}</span>
          </UButton>

          <template #content>
            <MemoryFilterPopover
              :open="filterOpen"
              :project-scope="projectScope"
              :topic="topic"
              :project="project"
              :runtime="runtime"
              :env="env"
              :realm="realm"
              :topics="facets?.topics ?? []"
              :projects="facets?.projects ?? []"
              :runtimes="facets?.runtimes ?? []"
              :envs="facets?.envs ?? []"
              :realms="facets?.realms ?? []"
              :has-filters="hasFilters"
              @update:project-scope="(v) => emit('update:projectScope', v)"
              @update:topic="(v) => emit('update:topic', v)"
              @update:project="(v) => emit('update:project', v)"
              @update:runtime="(v) => emit('update:runtime', v)"
              @update:env="(v) => emit('update:env', v)"
              @update:realm="(v) => emit('update:realm', v)"
              @clear="emit('clearFilters')"
            />
          </template>
        </UPopover>

        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          :icon="icons.add"
          :title="t('memories.list.createTitle')"
          class="lfb-action-btn shrink-0"
          @click="emit('create')"
        >
          {{ t('memories.list.createShort') }}
        </UButton>
      </template>

      <template #meta>
        <span class="k-truncate tabular-nums" :title="viewContextLabel">{{
          viewContextLabel
        }}</span>
      </template>

      <template #meta-actions>
        <UButton
          v-if="canUseBatch && (batchMode || batchEligibleCount >= batchToggleMinCount)"
          size="xs"
          :color="batchMode ? 'primary' : 'neutral'"
          :variant="batchMode ? 'solid' : 'ghost'"
          :icon="batchMode ? icons.cancel : icons.listChecks"
          class="shrink-0 whitespace-nowrap"
          @click="toggleBatchMode"
        >
          {{
            t(
              batchMode
                ? 'memories.list.exitBatch'
                : isEpisodeTab
                  ? 'memories.list.enterEpisodeBatch'
                  : 'memories.list.enterBatch',
            )
          }}
        </UButton>
      </template>

      <template #pills>
        <span
          v-for="pill in activeFilters"
          :key="pill.key"
          class="k-filter-pill"
          :title="pill.label"
        >
          <RuntimeIcon
            v-if="pill.key === 'runtime' && runtime"
            :family="runtime"
            :size="12"
            class="k-icon-muted"
          />
          <UIcon v-else :name="pill.icon" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <span class="k-truncate k-filter-pill-text">{{ pill.label }}</span>
          <button
            type="button"
            class="k-filter-pill-remove"
            :aria-label="t('memories.list.removeFilter', { label: pill.label })"
            @click="removeFilter(pill.key)"
          >
            <UIcon :name="icons.cancel" class="k-icon-12" aria-hidden="true" />
          </button>
        </span>
      </template>
    </ListFilterBar>

    <div v-if="pinnedWatermark?.globalOverCap" class="pinned-overcap-wrap">
      <div class="pinned-overcap-banner" role="status">
        <div class="overcap-body">
          <UIcon :name="icons.warning" class="k-icon-13 text-warning" aria-hidden="true" />
          <p class="overcap-text tabular-nums" :title="pinnedWatermark.title">
            {{ pinnedWatermark.banner }}
          </p>
        </div>
        <UButton
          size="xs"
          color="neutral"
          variant="link"
          class="shrink-0 whitespace-nowrap p-0"
          @click="emit('update:pinnedGroup', pinnedGroup !== 'global_full' ? 'global_full' : null)"
        >
          {{
            pinnedGroup !== 'global_full'
              ? t('memories.list.viewOvercapItems', { count: pinnedWatermark.globalCount })
              : t('memories.list.allPinned')
          }}
        </UButton>
      </div>
    </div>

    <div ref="listScrollRef" class="list-scroll">
      <div v-if="query.isError.value" class="p-4">
        <ReadFailureNote :query="query" />
      </div>
      <div v-if="query.isPending.value" class="space-y-2 p-3">
        <USkeleton v-for="n in 7" :key="n" class="h-16 w-full" />
      </div>
      <template v-else-if="displayItems.length">
        <ul role="listbox" :aria-label="t('memories.list.listboxAria')">
          <li v-for="item in displayItems" :key="item.shortId" role="none">
            <MemoryListRow
              :item="item"
              :tab="tab"
              :episode-state="episodeState"
              :selected-id="selectedId"
              :linked-titles="linkedTitles"
              :now="now"
              :batch-mode="batchMode"
              :batch-eligible="isBatchEligible(item)"
              :batch-selected="selectedBatchIds.includes(item.shortId)"
              :batch-at-max="selectedBatchIds.length >= BATCH_MAX"
              @row-click="onRowClick"
              @select-link="emit('openLink', $event)"
            />
          </li>
        </ul>

        <div v-if="hasNextPage" class="flex justify-center py-3">
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="icons.chevronsDown"
            :loading="fetchingNextPage"
            @click="emit('loadMore')"
          >
            {{ t('memories.list.loadMore') }}
          </UButton>
        </div>
      </template>

      <EmptyState
        v-else-if="!query.isError.value"
        :icon="search.trim() || hasFilters ? icons.search : entryTabIcons[tab]"
        :title="emptyState.title"
        :description="emptyState.desc"
      >
        <template v-if="search.trim() || hasFilters" #actions>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="icons.filterX"
            @click="emit('resetFilters')"
          >
            {{ t('common.clearFilters') }}
          </UButton>
          <UButton size="sm" :icon="icons.capture" @click="emit('capture')">
            {{ t('memories.page.quickCapture') }}
          </UButton>
        </template>
        <template v-else-if="tab === 'pinned' && pinnedGroup" #actions>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="icons.restore"
            @click="emit('update:pinnedGroup', null)"
          >
            {{ t('memories.list.viewAllPinned') }}
          </UButton>
        </template>
        <template v-else-if="tab === 'episodes' && episodeState" #actions>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="icons.restore"
            @click="emit('update:episodeState', null)"
          >
            {{ t('memories.list.viewAllEpisodes') }}
          </UButton>
        </template>
        <template v-else-if="tab === 'episodes' && meLoaded && !hasChatModel" #actions>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="hasEmbeddingModel ? icons.sliders : icons.models"
            :to="settingsRoute(hasEmbeddingModel ? 'routing' : 'models')"
          >
            {{ t('memories.list.emptyEpisodesConfigureModels') }}
          </UButton>
        </template>
        <template v-else-if="tab === 'all'" #actions>
          <UButton size="sm" :icon="icons.capture" @click="emit('capture')">
            {{ t('memories.page.quickCapture') }}
          </UButton>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="icons.add"
            @click="emit('create')"
          >
            {{ t('memories.page.createMemory') }}
          </UButton>
        </template>
      </EmptyState>
    </div>

    <div
      v-if="batchMode"
      class="batch-bar"
      role="region"
      :aria-label="t('memories.list.batchBarAria')"
    >
      <span class="batch-status tabular-nums">
        {{ t('memories.list.batchSelected', { count: selectedBatchIds.length, max: BATCH_MAX }) }}
      </span>
      <div class="batch-actions">
        <template v-if="isEpisodeTab">
          <UButton
            v-if="hasChatModel"
            size="xs"
            :icon="icons.sparkles"
            :loading="batchAction === 'organize'"
            :disabled="batchBusy || selectedBatchIds.length < 1"
            @click="submitEpisodeBatch('organize')"
          >
            {{ t('memories.list.batchOrganizeEpisodeBtn') }}
          </UButton>
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.checkCircle"
            :loading="batchAction === 'mark_checked'"
            :disabled="batchBusy || selectedUncheckedEpisodeIds.length < 1"
            @click="submitEpisodeBatch('mark_checked')"
          >
            {{ t('memories.list.batchMarkCheckedBtn') }}
          </UButton>
          <UButton
            size="xs"
            color="error"
            variant="outline"
            :icon="icons.remove"
            :loading="batchAction === 'trash'"
            :disabled="batchBusy || selectedBatchIds.length < 1"
            @click="submitEpisodeBatch('trash')"
          >
            {{ t('memories.list.batchTrashBtn') }}
          </UButton>
        </template>
        <template v-else>
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.tidy"
            :loading="batchAction === 'tidy'"
            :disabled="batchBusy || selectedBatchIds.length < 2"
            @click="submitBatch('tidy')"
          >
            {{ t('memories.list.batchTidyBtn') }}
          </UButton>
          <UButton
            size="xs"
            :icon="icons.links"
            :loading="batchAction === 'cross_memory'"
            :disabled="batchBusy || selectedBatchIds.length < 2"
            @click="submitBatch('cross_memory')"
          >
            {{ t('memories.list.batchCrossBtn') }}
          </UButton>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.list-pane {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  background: var(--ui-bg);
}
.pinned-overcap-wrap {
  flex: none;
  padding: 6px 10px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-bg);
}
.pinned-overcap-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--ui-border);
  border-left: 3px solid var(--ui-warning);
  background: var(--ui-bg-bright);
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-text-toned);
}
.overcap-body {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.overcap-text {
  margin: 0;
  min-width: 0;
}
.list-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.batch-bar {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  padding: 8px 12px;
  border-top: 1px solid var(--ui-rule);
  background: var(--ui-bg-muted);
}
.batch-status {
  font-size: 12px;
  color: var(--ui-text-toned);
}
.batch-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
</style>
