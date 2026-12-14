<script setup lang="ts">
import type {
  DreamFailedItem,
  DreamState,
  DreamSuggestionKind,
  OrganizeModelSummary,
  StandardPendingSummary,
} from '@kioku/contracts'
import type { DropdownMenuItem } from '@nuxt/ui'
import { computed, inject, ref, watch } from 'vue'

import { t } from '../i18n'
import { icons } from '../icons'
import { dreamKindIcons, dreamKindLabels, dreamModeLabels } from '../labels'
import { STANDARD_CATCHUP_MENU_THRESHOLD, type OrganizeScheduleItem } from '../organizeTriggers'
import { settingsRoute } from '../routes'
import { OPEN_BACKGROUND_TASKS } from '../taskCenter'
import { formatRelative, formatTime } from '../time'
import OrganizeStatusPopover from './OrganizeStatusPopover.vue'
import ActionTooltip from './ui/ActionTooltip.vue'

export type { OrganizeScheduleItem }

export type OrganizeScopeFilter = 'all' | 'review' | 'safe'

export interface OrganizeKindOption {
  kind: DreamSuggestionKind
  count: number
}

const props = withDefaults(
  defineProps<{
    scopeFilter: OrganizeScopeFilter
    kindFilter: 'all' | DreamSuggestionKind
    totalCount: number
    reviewCount: number
    safeCount: number
    nonZeroKinds: readonly OrganizeKindOption[]
    tidyPendingCount: number
    standardPending?: StandardPendingSummary | null
    hasChatModel: boolean
    hasEmbeddingModel?: boolean
    modelConfigTab?: 'models' | 'routing'
    meLoaded: boolean
    state: DreamState | null
    organizeModel?: OrganizeModelSummary | null
    scheduleItems: readonly OrganizeScheduleItem[]
    scheduleSummaryText: string
    runningStageLabel: string
    runningModeIcon: string
    progressPercent: number
    showFailureBanner: boolean
    latestFailedItems: readonly DreamFailedItem[]
    latestRetryableShortIds: readonly string[]
    standardBusy: boolean
    standardLabel: string
    standardDisabled: boolean
    standardMenuItems?: DropdownMenuItem[][]
    standardMenuDisabled?: boolean
    tidySingleDisabled: boolean
    tidyMenuDisabled: boolean
    crossMemoryDisabled: boolean
    retryFailedBusy: boolean
    retryFailedDisabled: boolean
    cancellingDream: boolean
    queuedCount: number
    tidyMenuItems: DropdownMenuItem[][]
    inDrawer?: boolean
    hideStatusPopover?: boolean
  }>(),
  {
    standardPending: null,
    hasEmbeddingModel: true,
    organizeModel: null,
    modelConfigTab: 'routing',
    standardMenuItems: () => [],
    standardMenuDisabled: false,
    inDrawer: false,
    hideStatusPopover: false,
  },
)

const emit = defineEmits<{
  'update:scopeFilter': [value: OrganizeScopeFilter]
  'update:kindFilter': [value: 'all' | DreamSuggestionKind]
  runStandard: []
  runTidySingle: []
  runCrossMemory: []
  openSweep: []
  cancelDream: []
  retryFailed: []
  dismissFailure: []
  openTasks: []
}>()

const statusPopoverOpen = ref(false)
const openBackgroundTasks = inject(OPEN_BACKGROUND_TASKS, null)

watch(
  () => props.hideStatusPopover,
  (hidden) => {
    if (hidden) statusPopoverOpen.value = false
  },
)

const progress = computed(() => props.state?.progress ?? null)
const standardPendingTotal = computed(() => props.standardPending?.total ?? 0)
const showStandardMenu = computed(
  () =>
    standardPendingTotal.value > STANDARD_CATCHUP_MENU_THRESHOLD &&
    (props.standardMenuItems[0]?.length ?? 0) > 0,
)
const hasEnabledSchedule = computed(() => props.scheduleItems.some((item) => item.enabled))
const progressSummaryText = computed(() => {
  const p = progress.value
  const base = p
    ? p.failed > 0
      ? t('organize.rail.progressSuggestedWithFailed', { suggested: p.suggested, failed: p.failed })
      : t('organize.rail.progressSuggested', { suggested: p.suggested })
    : t('organize.rail.progressPreparing')
  return props.queuedCount > 0
    ? `${base}${t('organize.rail.progressQueuedSuffix', { queued: props.queuedCount })}`
    : base
})

function selectScope(next: OrganizeScopeFilter) {
  emit('update:scopeFilter', next)
}

function selectKind(kind: DreamSuggestionKind) {
  emit('update:kindFilter', props.kindFilter === kind ? 'all' : kind)
}

function openFailureDetails() {
  if (openBackgroundTasks) {
    emit('openTasks')
    openBackgroundTasks()
  } else if (!props.hideStatusPopover) {
    statusPopoverOpen.value = true
  }
}
</script>

<template>
  <aside class="k-index-rail" :aria-label="t('organize.rail.ariaLabel')">
    <div class="k-rail-scroll">
      <nav class="k-tree-group" :aria-label="t('organize.rail.viewsAriaLabel')">
        <button
          type="button"
          class="k-tree-item"
          :class="{ 'is-active': kindFilter === 'all' && scopeFilter === 'all' }"
          :aria-current="kindFilter === 'all' && scopeFilter === 'all' ? 'page' : undefined"
          @click="selectScope('all')"
        >
          <span class="k-tree-lead">
            <UIcon :name="icons.layers" class="k-icon-14 k-icon-muted" aria-hidden="true" />
            <span class="k-truncate">{{ t('organize.rail.allSuggestions') }}</span>
          </span>
          <span class="k-count">{{ totalCount }}</span>
        </button>

        <div
          class="k-tree-branch"
          role="group"
          :aria-label="t('organize.rail.reviewModeAriaLabel')"
        >
          <button
            type="button"
            class="k-tree-item k-tree-l1 k-edge-mark is-edge-review"
            :class="{ 'is-active': kindFilter === 'all' && scopeFilter === 'review' }"
            :aria-current="kindFilter === 'all' && scopeFilter === 'review' ? 'page' : undefined"
            :title="t('organize.rail.reviewTitle')"
            @click="selectScope('review')"
          >
            <span class="k-tree-lead">
              <UIcon :name="icons.lock" class="k-icon-13 k-icon-muted" aria-hidden="true" />
              <span class="k-truncate">{{ t('organize.rail.review') }}</span>
            </span>
            <span
              class="k-count"
              :class="{
                'is-hot': reviewCount > 0 && !(kindFilter === 'all' && scopeFilter === 'review'),
              }"
            >
              {{ reviewCount }}
            </span>
          </button>

          <button
            type="button"
            class="k-tree-item k-tree-l1 k-edge-mark is-edge-batch"
            :class="{ 'is-active': kindFilter === 'all' && scopeFilter === 'safe' }"
            :aria-current="kindFilter === 'all' && scopeFilter === 'safe' ? 'page' : undefined"
            :title="t('organize.rail.batchableTitle')"
            @click="selectScope('safe')"
          >
            <span class="k-tree-lead">
              <UIcon :name="icons.shieldCheck" class="k-icon-13 k-icon-muted" aria-hidden="true" />
              <span class="k-truncate">{{ t('organize.rail.batchable') }}</span>
            </span>
            <span
              class="k-count"
              :class="{
                'is-safe': safeCount > 0 && !(kindFilter === 'all' && scopeFilter === 'safe'),
              }"
            >
              {{ safeCount }}
            </span>
          </button>
        </div>
      </nav>

      <template v-if="nonZeroKinds.length > 0">
        <div class="k-rail-divider" aria-hidden="true" />
        <div class="k-rail-section-title">{{ t('organize.rail.suggestionKinds') }}</div>
        <nav class="k-tree-group" :aria-label="t('organize.rail.filterByKindAriaLabel')">
          <button
            v-for="item in nonZeroKinds"
            :key="item.kind"
            type="button"
            class="k-tree-item"
            :class="{ 'is-active': kindFilter === item.kind }"
            :aria-current="kindFilter === item.kind ? 'page' : undefined"
            @click="selectKind(item.kind)"
          >
            <span class="k-tree-lead">
              <UIcon
                :name="dreamKindIcons[item.kind]"
                class="k-icon-14 k-icon-muted"
                aria-hidden="true"
              />
              <span class="k-truncate">{{ dreamKindLabels[item.kind] }}</span>
            </span>
            <span class="k-count">{{ item.count }}</span>
          </button>
        </nav>
      </template>

      <div class="k-rail-divider" aria-hidden="true" />
      <div class="k-rail-section-title">{{ t('organize.rail.startOrganize') }}</div>
      <div class="rail-actions">
        <template v-if="meLoaded && !hasChatModel">
          <UButton
            size="xs"
            color="primary"
            variant="solid"
            :icon="icons.shieldCheck"
            :title="t('organize.rail.hygieneTooltip')"
            block
            class="justify-start gap-1.5 px-2 py-1"
            @click="emit('openSweep')"
          >
            <span class="k-truncate">{{ t('organize.actions.hygieneCheck') }}</span>
            <template #trailing>
              <span class="k-tag pending-chip is-on-solid ms-auto shrink-0">
                {{ t('organize.rail.noModelBadge') }}
              </span>
            </template>
          </UButton>
          <div class="rail-action-group-title">{{ t('organize.rail.chatModelRequiredGroup') }}</div>
          <ActionTooltip
            :text="t('organize.rail.needChatModelTooltip')"
            :side="inDrawer ? 'top' : 'right'"
            target-disabled
            block
          >
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.sparkles"
              disabled
              block
              class="justify-start gap-1.5 px-2 py-1"
            >
              <span class="k-truncate">{{ standardLabel || dreamModeLabels.standard }}</span>
            </UButton>
          </ActionTooltip>
          <ActionTooltip
            :text="t('organize.rail.needChatModelTooltip')"
            :side="inDrawer ? 'top' : 'right'"
            target-disabled
            block
          >
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.tidy"
              disabled
              block
              class="justify-start gap-1.5 px-2 py-1"
            >
              <span class="k-truncate">{{ dreamModeLabels.tidy }}</span>
            </UButton>
          </ActionTooltip>
          <ActionTooltip
            :text="t('organize.rail.needChatModelTooltip')"
            :side="inDrawer ? 'top' : 'right'"
            target-disabled
            block
          >
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.links"
              disabled
              block
              class="justify-start gap-1.5 px-2 py-1"
            >
              <span class="k-truncate">{{ dreamModeLabels.cross_memory }}</span>
            </UButton>
          </ActionTooltip>
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            :icon="modelConfigTab === 'models' ? icons.models : icons.sliders"
            :to="settingsRoute(modelConfigTab)"
            block
            class="mt-1 justify-start gap-1.5 px-2 py-1"
          >
            {{
              modelConfigTab === 'models'
                ? t('organize.actions.goToModels')
                : t('organize.actions.goToRouting')
            }}
          </UButton>
        </template>
        <template v-else>
          <UDropdownMenu
            v-if="showStandardMenu"
            :items="standardMenuItems"
            :content="{ align: 'start', side: inDrawer ? 'bottom' : 'right', sideOffset: 6 }"
            :ui="{ content: 'min-w-52' }"
          >
            <UButton
              size="xs"
              color="primary"
              variant="solid"
              :icon="icons.sparkles"
              :loading="standardBusy && standardMenuDisabled"
              :disabled="standardMenuDisabled"
              :title="t('organize.rail.standardTooltip')"
              block
              class="justify-start gap-1.5 px-2 py-1"
            >
              <span>{{ standardLabel || dreamModeLabels.standard }}</span>
              <template #trailing>
                <span class="rail-action-right ms-auto">
                  <span class="k-tag pending-chip is-on-solid tabular-nums">{{
                    standardPendingTotal
                  }}</span>
                  <UIcon
                    :name="inDrawer ? icons.chevronDown : icons.chevronRight"
                    class="k-icon-12 rail-action-caret is-on-solid"
                    aria-hidden="true"
                  />
                </span>
              </template>
            </UButton>
          </UDropdownMenu>
          <UButton
            v-else
            size="xs"
            color="primary"
            variant="solid"
            :icon="icons.sparkles"
            :loading="standardBusy"
            :disabled="standardDisabled"
            :title="t('organize.rail.standardTooltip')"
            block
            class="justify-start gap-1.5 px-2 py-1"
            @click="emit('runStandard')"
          >
            <span>{{ standardLabel || dreamModeLabels.standard }}</span>
            <template v-if="standardPendingTotal > 0" #trailing>
              <span class="k-tag pending-chip is-on-solid ms-auto tabular-nums">
                {{ standardPendingTotal }}
              </span>
            </template>
          </UButton>

          <UDropdownMenu
            v-if="tidyPendingCount > 10"
            :items="tidyMenuItems"
            :content="{ align: 'start', side: inDrawer ? 'bottom' : 'right', sideOffset: 6 }"
            :ui="{ content: 'min-w-52' }"
          >
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.tidy"
              :disabled="tidyMenuDisabled"
              :title="t('organize.rail.tidyTooltip')"
              block
              class="justify-start gap-1.5 px-2 py-1"
            >
              <span>{{ dreamModeLabels.tidy }}</span>
              <template #trailing>
                <span class="rail-action-right ms-auto">
                  <span class="k-tag is-warn pending-chip tabular-nums">{{
                    tidyPendingCount
                  }}</span>
                  <UIcon
                    :name="inDrawer ? icons.chevronDown : icons.chevronRight"
                    class="k-icon-12 rail-action-caret"
                    aria-hidden="true"
                  />
                </span>
              </template>
            </UButton>
          </UDropdownMenu>
          <UButton
            v-else
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.tidy"
            :disabled="tidySingleDisabled"
            :title="
              tidyPendingCount > 0
                ? t('organize.rail.tidyTooltip')
                : t('organize.rail.tidyEmptyTooltip')
            "
            block
            class="justify-start gap-1.5 px-2 py-1"
            @click="emit('runTidySingle')"
          >
            <span>{{ dreamModeLabels.tidy }}</span>
            <template v-if="tidyPendingCount > 0" #trailing>
              <span class="k-tag is-warn pending-chip ms-auto tabular-nums">
                {{ tidyPendingCount }}
              </span>
            </template>
          </UButton>

          <ActionTooltip
            :text="
              meLoaded && !hasEmbeddingModel
                ? t('organize.rail.crossMemoryBasicTooltip')
                : t('organize.rail.crossMemoryTooltip')
            "
            :side="inDrawer ? 'top' : 'right'"
            :target-disabled="crossMemoryDisabled"
            block
          >
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.links"
              :disabled="crossMemoryDisabled"
              block
              class="justify-start gap-1.5 px-2 py-1"
              @click="emit('runCrossMemory')"
            >
              <span class="k-truncate">{{ dreamModeLabels.cross_memory }}</span>
              <template v-if="meLoaded && !hasEmbeddingModel" #trailing>
                <span class="k-tag pending-chip ms-auto shrink-0">
                  {{ t('organize.rail.basicMatchBadge') }}
                </span>
              </template>
            </UButton>
          </ActionTooltip>

          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.shieldCheck"
            :title="t('organize.rail.hygieneTooltip')"
            block
            class="justify-start gap-1.5 px-2 py-1"
            @click="emit('openSweep')"
          >
            {{ t('organize.actions.hygieneCheck') }}
          </UButton>
        </template>
      </div>
    </div>

    <!-- 底部固定调度与运行状态条（同记忆页 health-strip 视觉重心） -->
    <div
      class="rail-status"
      :class="{
        'is-running': Boolean(state?.running),
        'is-failed': !state?.running && showFailureBanner,
        'is-partial':
          !state?.running &&
          showFailureBanner &&
          (state?.lastOutcome === 'partial' || state?.lastOutcome === 'cancelled'),
      }"
    >
      <div
        v-if="state?.running"
        class="rail-progress-edge"
        role="progressbar"
        :aria-label="t('organize.rail.progressAriaLabel')"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="progressPercent"
      >
        <div
          class="rail-progress-fill"
          :style="{ transform: `scaleX(${Math.max(0, Math.min(100, progressPercent)) / 100})` }"
        />
      </div>

      <!-- 运行中状态 -->
      <template v-if="state?.running">
        <div class="status-row tabular-nums" role="status" aria-live="polite">
          <span class="status-lead is-running">
            <UIcon :name="runningModeIcon" class="k-icon-13" aria-hidden="true" />
            <span>{{ runningStageLabel }}</span>
          </span>
          <span v-if="progress && progress.total > 0" class="k-truncate status-val">
            {{ progress.processed }} / {{ progress.total }}
          </span>
        </div>
        <p class="status-sub tabular-nums">{{ progressSummaryText }}</p>
        <div class="status-btn-row">
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.stop"
            :loading="cancellingDream"
            block
            class="justify-start gap-1.5 px-2 py-1"
            @click="emit('cancelDream')"
          >
            {{ t('organize.actions.cancelOrganize') }}
          </UButton>
        </div>
      </template>

      <!-- 上次失败就地重试态 -->
      <template v-else-if="showFailureBanner">
        <div class="status-row tabular-nums" role="status">
          <span class="status-lead is-error">
            <UIcon
              :name="
                state?.lastOutcome === 'partial' || state?.lastOutcome === 'cancelled'
                  ? icons.warning
                  : icons.error
              "
              class="k-icon-13"
              aria-hidden="true"
            />
            <span v-if="latestFailedItems.length > 0">
              {{ t('organize.rail.lastRunFailedCount', { count: latestFailedItems.length }) }}
            </span>
            <span v-else>{{ t('organize.rail.lastRunError') }}</span>
          </span>
          <UButton
            size="xs"
            color="neutral"
            variant="link"
            class="shrink-0 p-0 pointer-coarse:min-h-9 pointer-coarse:px-1.5"
            :aria-label="t('organize.rail.dismissFailureAriaLabel')"
            @click="emit('dismissFailure')"
          >
            {{ t('common.close') }}
          </UButton>
        </div>
        <p v-if="state?.lastError" class="status-sub is-clamp">{{ state.lastError }}</p>
        <div
          v-if="
            (hasChatModel && latestRetryableShortIds.length > 0) ||
            latestFailedItems.length > 0 ||
            Boolean(state?.lastError)
          "
          class="status-btn-row"
        >
          <UButton
            v-if="hasChatModel && latestRetryableShortIds.length > 0"
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.refresh"
            :loading="retryFailedBusy"
            :disabled="retryFailedDisabled"
            block
            class="justify-start gap-1.5 px-2 py-1"
            @click="emit('retryFailed')"
          >
            {{ t('organize.actions.retryFailedCount', { count: latestRetryableShortIds.length }) }}
          </UButton>
          <UButton
            v-if="latestFailedItems.length > 0 || Boolean(state?.lastError)"
            size="xs"
            color="neutral"
            variant="ghost"
            :icon="icons.reveal"
            block
            class="justify-start gap-1.5 px-2 py-1"
            @click="openFailureDetails"
          >
            {{ t('organize.actions.viewDetails') }}
          </UButton>
        </div>
      </template>

      <!-- 空闲摘要态 -->
      <template v-else>
        <div class="status-row">
          <span class="status-label">{{ t('organize.rail.autoOrganize') }}</span>
          <span class="status-val-group tabular-nums">
            <span
              class="status-sq"
              :class="hasEnabledSchedule ? 'is-on' : 'is-off'"
              aria-hidden="true"
            />
            <span class="k-truncate status-val">{{ scheduleSummaryText }}</span>
          </span>
        </div>
        <div class="status-row">
          <span class="status-label">{{ t('organize.rail.lastOrganize') }}</span>
          <span
            v-if="state?.lastRunAt"
            class="k-truncate status-val tabular-nums"
            :title="formatTime(state.lastRunAt)"
          >
            {{ formatRelative(state.lastRunAt) }}
          </span>
          <span v-else class="k-truncate status-val">{{ t('organize.status.neverRun') }}</span>
        </div>
      </template>

      <!-- 模型与排期 Popover（右栏已展示整理概览时隐藏，审校态与窄屏抽屉内按需唤起） -->
      <UPopover
        v-if="!hideStatusPopover"
        v-model:open="statusPopoverOpen"
        :content="{ side: 'top', align: 'start', sideOffset: 6, collisionPadding: 12 }"
      >
        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          :icon="icons.sliders"
          :trailing-icon="statusPopoverOpen ? icons.chevronDown : icons.chevronUp"
          :aria-expanded="statusPopoverOpen"
          :ui="{ trailingIcon: 'ms-auto' }"
          block
          class="justify-start gap-1.5 px-2 py-1"
        >
          {{ t('organize.popover.title') }}
        </UButton>

        <template #content>
          <OrganizeStatusPopover
            :state="state"
            :organize-model="organizeModel"
            :has-chat-model="hasChatModel"
            :model-config-tab="modelConfigTab"
            :me-loaded="meLoaded"
            :tidy-pending-count="tidyPendingCount"
            :standard-pending="standardPending"
            :queued-count="queuedCount"
            :schedule-items="scheduleItems"
            :progress-percent="progressPercent"
            @close="statusPopoverOpen = false"
            @open-tasks="emit('openTasks')"
          />
        </template>
      </UPopover>
    </div>
  </aside>
</template>

<style scoped>
.k-count.is-hot {
  font-weight: 600;
  color: var(--ui-error);
}
.k-count.is-safe {
  font-weight: 500;
  color: var(--ui-success);
}
.rail-actions {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 0;
}
.rail-action-group-title {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--ui-border);
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-text-dimmed);
}
.rail-action-right {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}
.rail-action-caret {
  color: var(--ui-text-dimmed);
}
.rail-action-caret.is-on-solid {
  color: var(--ui-text-inverted);
  opacity: 0.85;
}
.pending-chip {
  min-height: auto;
  padding: 0 4px;
  font-weight: 600;
  line-height: 1.3;
}
.pending-chip.is-on-solid {
  border-color: color-mix(in srgb, var(--ui-text-inverted) 35%, transparent);
  background: color-mix(in srgb, var(--ui-text-inverted) 16%, transparent);
  color: var(--ui-text-inverted);
}

/* 底部调度与状态微条 */
.rail-status {
  position: relative;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 10px 12px;
  border-top: 1px solid var(--ui-border-accented);
  background: var(--ui-bg-elevated);
}
.rail-status.is-failed {
  border-top-color: var(--ui-error);
  background: color-mix(in srgb, var(--ui-error) 5%, var(--ui-bg-elevated));
}
.rail-status.is-failed.is-partial {
  border-top-color: var(--ui-warning);
  background: color-mix(in srgb, var(--ui-warning) 6%, var(--ui-bg-elevated));
}
.rail-progress-edge {
  position: absolute;
  top: -1px;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--ui-border);
  overflow: hidden;
}
.rail-progress-fill {
  width: 100%;
  height: 100%;
  background: var(--ui-info);
  transform-origin: left center;
  transition: transform 220ms ease;
}
.status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  line-height: 1.4;
}
.status-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-text-muted);
}
.status-lead {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-weight: 600;
}
.status-lead.is-running {
  color: var(--ui-info);
}
.status-lead.is-error {
  color: var(--ui-error);
}
.rail-status.is-partial .status-lead.is-error {
  color: var(--ui-status-partial-fg);
}
.status-sq {
  display: inline-block;
  flex: none;
  width: 6px;
  height: 6px;
}
.status-sq.is-on {
  background: var(--ui-success);
}
.status-sq.is-off {
  background: var(--ui-text-dimmed);
}
.status-val-group {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  min-width: 0;
}
.status-val {
  color: var(--ui-text-toned);
  text-align: right;
}
.status-sub {
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-text-muted);
  overflow-wrap: anywhere;
}
.status-sub.is-clamp {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.status-btn-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
}
</style>
