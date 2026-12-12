<script setup lang="ts">
import type {
  DreamMode,
  DreamState,
  OrganizeModelSummary,
  StandardPendingSummary,
} from '@kioku/contracts'
import { computed, inject } from 'vue'

import { useNow } from '../composables/useNow'
import { t } from '../i18n'
import { icons } from '../icons'
import { reasoningEffortLabels } from '../labels'
import {
  formatCatchupBadge,
  formatPendingStandardBreakdown,
  type OrganizeScheduleItem,
} from '../organizeTriggers'
import { modelUsageRoute, settingsRoute } from '../routes'
import { OPEN_BACKGROUND_TASKS } from '../taskCenter'
import { formatRelative, formatScheduledTime, formatScheduleInterval, formatTime } from '../time'

const props = withDefaults(
  defineProps<{
    state: DreamState | null
    organizeModel: OrganizeModelSummary | null
    hasChatModel: boolean
    modelConfigTab?: 'models' | 'routing'
    meLoaded: boolean
    tidyPendingCount: number
    standardPending?: StandardPendingSummary | null
    queuedCount?: number
    scheduleItems: readonly OrganizeScheduleItem[]
    progressPercent: number
  }>(),
  { modelConfigTab: 'routing', standardPending: null, queuedCount: 0 },
)

const emit = defineEmits<{
  close: []
  openTasks: []
}>()

const now = useNow(60_000)
const openBackgroundTasks = inject(OPEN_BACKGROUND_TASKS, null)

const progress = computed(() => props.state?.progress ?? null)
const activeRunningMode = computed<DreamMode>(
  () => progress.value?.mode ?? props.state?.activeTask?.mode ?? 'standard',
)
const effectiveQueuedCount = computed(() => props.queuedCount || props.state?.queued?.length || 0)
const standardPendingTotal = computed(() => props.standardPending?.total ?? 0)
const hasBacklog = computed(
  () =>
    standardPendingTotal.value > 0 ||
    props.tidyPendingCount > 0 ||
    (props.standardPending?.cooldown ?? 0) > 0,
)
const standardSchedule = computed(
  () => props.scheduleItems.find((item) => item.mode === 'standard') ?? null,
)
const standardCatchupBadge = computed(() =>
  formatCatchupBadge(
    standardSchedule.value?.catchupActive,
    standardSchedule.value?.catchupPausedReason,
  ),
)
const hasActiveOrganizeModel = computed(() =>
  props.organizeModel
    ? props.organizeModel.configured && props.organizeModel.providerEnabled
    : props.hasChatModel,
)
const modelPrimaryName = computed(
  () => props.organizeModel?.label || props.organizeModel?.model || '',
)
const modelPrimaryIsCode = computed(() =>
  Boolean(
    props.organizeModel?.configured && !props.organizeModel?.label && props.organizeModel?.model,
  ),
)
const modelShowSecondaryCode = computed(() =>
  Boolean(
    props.organizeModel?.label &&
    props.organizeModel?.model &&
    props.organizeModel.label !== props.organizeModel.model,
  ),
)
const uncheckedEpisodesRoute = {
  name: 'memories' as const,
  query: { tab: 'episodes', episodeState: 'unchecked' },
}

function onOpenTasks() {
  emit('close')
  emit('openTasks')
  openBackgroundTasks?.()
}
</script>

<template>
  <div
    class="k-popover status-popover flex max-h-[min(70vh,520px)] w-[min(24.75rem,calc(100vw-2rem))] flex-col overflow-hidden"
  >
    <div class="k-popover-head shrink-0">
      <span
        class="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-highlighted"
      >
        <UIcon :name="icons.sliders" class="k-icon-14 k-icon-muted" aria-hidden="true" />
        <span>{{ t('organize.popover.title') }}</span>
      </span>
      <span class="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
        <span v-if="effectiveQueuedCount > 0" class="k-tag is-info compact-tag">
          {{ t('organize.popover.queuedTasksCount', { count: effectiveQueuedCount }) }}
        </span>
        <span class="k-tag compact-tag" :class="state?.running ? 'is-info' : 'is-neutral'">
          <template v-if="state?.running">
            {{
              progress && progress.total > 0
                ? t('organize.popover.runningPercent', { percent: progressPercent })
                : t('organize.popover.running')
            }}
          </template>
          <template v-else>{{ t('organize.status.idle') }}</template>
        </span>
      </span>
    </div>

    <div class="k-popover-body min-h-0 flex-1 overflow-y-auto">
      <section
        class="model-card flex flex-col gap-1.5"
        :aria-label="t('organize.popover.currentModel')"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-muted">
            <UIcon :name="icons.models" class="k-icon-13 k-icon-muted" aria-hidden="true" />
            <span>{{ t('organize.popover.currentModel') }}</span>
          </span>
          <RouterLink
            :to="settingsRoute(modelConfigTab)"
            class="model-link shrink-0 text-xs text-primary"
            @click="emit('close')"
          >
            {{
              modelConfigTab === 'models'
                ? t('organize.actions.goToModels')
                : t('organize.actions.goToRouting')
            }}
          </RouterLink>
        </div>

        <template v-if="organizeModel?.configured">
          <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <code
              v-if="modelPrimaryIsCode"
              class="font-mono text-[13px] font-semibold break-all text-highlighted"
            >
              {{ organizeModel.model }}
            </code>
            <strong v-else class="text-[13px] font-semibold break-words text-highlighted">
              {{ modelPrimaryName }}
            </strong>
            <code v-if="modelShowSecondaryCode" class="font-mono text-xs break-all text-muted">
              {{ organizeModel.model }}
            </code>
          </div>
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <span v-if="organizeModel.providerName" class="k-truncate">
              {{ t('organize.popover.provider', { name: organizeModel.providerName }) }}
            </span>
            <span v-if="!organizeModel.providerEnabled" class="k-tag is-err compact-tag">
              {{ t('organize.popover.providerDisabled') }}
            </span>
            <span class="k-tag is-neutral compact-tag">
              {{
                t('organize.popover.reasoningEffort', {
                  effort: reasoningEffortLabels[organizeModel.reasoningEffort],
                })
              }}
            </span>
          </div>
        </template>
        <p
          v-else-if="organizeModel === null && (state === null || !meLoaded)"
          class="m-0 text-xs text-dimmed"
        >
          {{ t('organize.popover.loadingModel') }}
        </p>
        <p v-else class="m-0 text-xs text-dimmed">{{ t('organize.popover.noChatModel') }}</p>
      </section>

      <section class="flex flex-col gap-1.5" :aria-label="t('organize.inbox.backlogCardTitle')">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-muted">{{
            t('organize.inbox.backlogCardTitle')
          }}</span>
          <RouterLink
            v-if="hasBacklog"
            :to="uncheckedEpisodesRoute"
            class="model-link shrink-0 text-xs text-primary"
            @click="emit('close')"
          >
            {{ t('organize.inbox.viewUncheckedEpisodes') }}
          </RouterLink>
        </div>

        <div v-if="hasBacklog" class="backlog-strip flex flex-col gap-1">
          <div class="flex flex-wrap items-center gap-1.5 tabular-nums">
            <span
              v-if="standardPending"
              class="k-tag compact-tag"
              :class="standardPending.total > 0 ? 'is-warn' : 'is-neutral'"
            >
              {{ t('organize.popover.pendingStandardCount', { count: standardPending.total }) }}
            </span>
            <span
              class="k-tag compact-tag"
              :class="tidyPendingCount > 0 ? 'is-warn' : 'is-neutral'"
            >
              {{ t('organize.popover.pendingTidyCount', { count: tidyPendingCount }) }}
            </span>
            <span
              v-if="standardCatchupBadge"
              class="k-tag compact-tag"
              :class="standardCatchupBadge.tone"
            >
              {{ standardCatchupBadge.label }}
            </span>
          </div>
          <p v-if="standardPending" class="m-0 text-xs text-muted tabular-nums">
            {{ formatPendingStandardBreakdown(standardPending.entries, standardPending.episodes)
            }}{{
              standardPending.cooldown > 0
                ? t('organize.popover.pendingCooldownSuffix', { count: standardPending.cooldown })
                : ''
            }}
          </p>
        </div>
        <p v-else class="m-0 text-xs text-muted">{{ t('organize.popover.backlogEmpty') }}</p>
      </section>

      <section class="flex flex-col gap-1.5" :aria-label="t('organize.popover.schedulesAriaLabel')">
        <span class="text-xs font-semibold text-muted">{{
          t('organize.popover.scheduleHeading')
        }}</span>

        <ul
          class="popover-schedules popover-list tabular-nums"
          :aria-label="t('organize.popover.schedulesAriaLabel')"
        >
          <li v-for="sched in scheduleItems" :key="sched.mode" class="popover-list-item">
            <div class="flex items-center justify-between gap-2">
              <span class="inline-flex min-w-0 items-center gap-1.5 font-semibold text-highlighted">
                <UIcon :name="sched.icon" class="k-icon-13 k-icon-muted" aria-hidden="true" />
                <span>{{ sched.label }}</span>
              </span>
              <span
                class="shrink-0"
                :class="sched.enabled ? 'font-semibold text-success' : 'text-dimmed'"
              >
                {{
                  sched.enabled
                    ? formatScheduleInterval(sched.intervalHours)
                    : t('organize.status.disabled')
                }}
              </span>
            </div>
            <div class="flex items-center justify-between gap-2 text-muted">
              <span
                v-if="state?.running && activeRunningMode === sched.mode"
                class="min-w-0 font-medium text-info"
              >
                {{
                  progress && progress.total > 0
                    ? t('organize.popover.thisRunRunningPercent', { percent: progressPercent })
                    : t('organize.popover.thisRunRunning')
                }}
              </span>
              <span
                v-else-if="sched.lastRunAt"
                class="min-w-0"
                :title="formatTime(sched.lastRunAt)"
              >
                {{
                  t('organize.popover.lastRunAt', { time: formatRelative(sched.lastRunAt, now) })
                }}
              </span>
              <span v-else class="min-w-0">{{ t('organize.popover.lastRunNever') }}</span>

              <span v-if="!sched.enabled" class="shrink-0">{{
                t('organize.popover.scheduleOff')
              }}</span>
              <span v-else-if="!hasActiveOrganizeModel" class="shrink-0 text-warning">
                {{ t('organize.popover.awaitingChatModel') }}
              </span>
              <span v-else-if="sched.pausedReason === 'upstream_fatal'" class="shrink-0 text-error">
                {{ t('organize.popover.schedulePausedUpstream') }}
              </span>
              <span
                v-else-if="sched.pausedReason === 'backoff' && sched.nextRunAt"
                class="shrink-0 text-warning"
                :title="formatTime(sched.nextRunAt)"
              >
                {{
                  t('organize.popover.nextRunBackoff', {
                    time: formatScheduledTime(sched.nextRunAt, now),
                  })
                }}
              </span>
              <span
                v-else-if="sched.nextRunAt"
                class="shrink-0"
                :title="formatTime(sched.nextRunAt)"
              >
                {{
                  t('organize.popover.nextRunAt', {
                    time: formatScheduledTime(sched.nextRunAt, now),
                  })
                }}
              </span>
              <span v-else class="shrink-0">—</span>
            </div>
          </li>
        </ul>
      </section>

      <div
        v-if="!state?.running && state?.lastError"
        class="k-guard popover-error"
        :class="
          state.lastOutcome === 'partial' || state.lastOutcome === 'cancelled'
            ? 'is-warn'
            : 'is-err'
        "
      >
        <UIcon
          :name="
            state.lastOutcome === 'partial' || state.lastOutcome === 'cancelled'
              ? icons.warning
              : icons.error
          "
          class="k-icon-14 mt-0.5"
          aria-hidden="true"
        />
        <span class="min-w-0 flex-1">
          {{
            state.lastOutcome === 'partial' || state.lastOutcome === 'cancelled'
              ? state.lastError
              : t('organize.popover.errorPrefix', { error: state.lastError })
          }}
        </span>
        <button
          type="button"
          class="model-link shrink-0 cursor-pointer text-xs text-primary"
          @click="onOpenTasks"
        >
          {{ t('organize.popover.viewInTasks') }}
        </button>
      </div>
    </div>

    <div class="k-popover-foot status-popover-foot shrink-0">
      <RouterLink
        :to="settingsRoute('schedule')"
        class="popover-foot-link text-primary"
        @click="emit('close')"
      >
        <UIcon :name="icons.clock" class="k-icon-13" aria-hidden="true" />
        <span>{{ t('organize.popover.scheduleLink') }}</span>
      </RouterLink>
      <span class="popover-foot-right">
        <RouterLink
          :to="modelUsageRoute()"
          class="popover-foot-link text-primary"
          @click="emit('close')"
        >
          <UIcon :name="icons.barChart" class="k-icon-13" aria-hidden="true" />
          <span>{{ t('organize.popover.usageLink') }}</span>
        </RouterLink>
        <button
          type="button"
          class="popover-foot-link cursor-pointer text-primary"
          @click="onOpenTasks"
        >
          <UIcon :name="icons.history" class="k-icon-13" aria-hidden="true" />
          <span>{{ t('organize.popover.tasksLink') }}</span>
        </button>
      </span>
    </div>
  </div>
</template>

<style scoped>
.status-popover {
  width: min(24.75rem, calc(100vw - 2rem));
  background: var(--ui-bg-bright);
}
.model-card {
  padding: 9px 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
}
.compact-tag {
  min-height: 18px;
  line-height: 1.35;
}
.popover-list {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--ui-border);
  font-size: 12px;
}
.popover-list-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 0;
  border-bottom: 1px solid var(--ui-border);
}
.popover-list-item:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}
.popover-error {
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 8px;
  overflow-wrap: anywhere;
}
.status-popover-foot {
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  font-size: 12px;
  color: var(--ui-text-muted);
}
.popover-foot-right {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.popover-foot-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
@media (pointer: coarse) {
  .popover-foot-link,
  .model-link {
    min-height: 36px;
    padding-block: 6px;
  }
}
</style>
