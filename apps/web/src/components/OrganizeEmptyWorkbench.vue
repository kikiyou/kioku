<script setup lang="ts">
import type {
  DreamMode,
  DreamOutcome,
  DreamState,
  OrganizeModelSummary,
  StandardPendingSummary,
} from '@kioku/contracts'
import { computed, inject } from 'vue'

import { useNow } from '../composables/useNow'
import { t } from '../i18n'
import { icons } from '../icons'
import { dreamModeLabels, dreamOutcomeLabels, reasoningEffortLabels } from '../labels'
import {
  formatCatchupBadge,
  formatPendingStandardBreakdown,
  type OrganizeScheduleItem,
} from '../organizeTriggers'
import { modelUsageRoute, settingsRoute } from '../routes'
import { findLatestInboxFailureRun, OPEN_BACKGROUND_TASKS } from '../taskCenter'
import { formatRelative, formatScheduledTime, formatScheduleInterval, formatTime } from '../time'

const props = withDefaults(
  defineProps<{
    state: DreamState | null
    organizeModel?: OrganizeModelSummary | null
    hasChatModel: boolean
    hasEmbeddingModel?: boolean
    modelConfigTab?: 'models' | 'routing'
    meLoaded: boolean
    standardPending?: StandardPendingSummary | null
    tidyPendingCount?: number
    scheduleItems: readonly OrganizeScheduleItem[]
    showFailureBanner?: boolean
    compactRail?: boolean
  }>(),
  {
    organizeModel: null,
    hasEmbeddingModel: true,
    modelConfigTab: 'routing',
    standardPending: null,
    tidyPendingCount: 0,
    showFailureBanner: false,
    compactRail: false,
  },
)

const emit = defineEmits<{
  openRail: []
}>()

const now = useNow(60_000)
const openBackgroundTasks = inject(OPEN_BACKGROUND_TASKS, null)

const progress = computed(() => props.state?.progress ?? null)
const activeRunningMode = computed<DreamMode>(
  () => progress.value?.mode ?? props.state?.activeTask?.mode ?? 'standard',
)
const runningModeIcon = computed(() => {
  if (activeRunningMode.value === 'tidy') return icons.tidy
  if (activeRunningMode.value === 'cross_memory') return icons.links
  return icons.sparkles
})
const runningStageLabel = computed(() => {
  if (activeRunningMode.value === 'tidy') return t('organize.inbox.runningTidy')
  if (activeRunningMode.value === 'cross_memory') return t('organize.inbox.runningCrossMemory')
  return t('organize.inbox.runningStandard')
})
const progressPercent = computed(() => {
  const p = progress.value
  if (!p || p.total <= 0) return 0
  return Math.min(100, Math.round((p.processed / p.total) * 100))
})
const effectiveQueuedCount = computed(() => props.state?.queued?.length ?? 0)
const latestFailedCount = computed(
  () => findLatestInboxFailureRun(props.state)?.failedItems?.length ?? 0,
)
const standardPendingTotal = computed(() => props.standardPending?.total ?? 0)
const totalBacklog = computed(() => standardPendingTotal.value + props.tidyPendingCount)
const hasBacklogDetail = computed(
  () => totalBacklog.value > 0 || (props.standardPending?.cooldown ?? 0) > 0,
)
const standardSchedule = computed(
  () => props.scheduleItems.find((item) => item.mode === 'standard') ?? null,
)
const catchupBadge = computed(() =>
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
const latestRun = computed(() => props.state?.recentRuns?.[0] ?? null)
const latestRunUsageRoute = computed(() =>
  latestRun.value?.id && latestRun.value.id !== latestRun.value.createdAt
    ? modelUsageRoute({ dreamRunId: latestRun.value.id })
    : modelUsageRoute(),
)
const runningHeaderTag = computed(() =>
  progress.value && progress.value.total > 0
    ? `${runningStageLabel.value} · ${progressPercent.value}%`
    : runningStageLabel.value,
)
const runningLineText = computed(() => {
  const p = progress.value
  const stage = runningStageLabel.value
  if (!p) return `${stage} · ${t('organize.rail.progressPreparing')}`
  const head =
    p.total > 0
      ? t('organize.overview.runningStatus', {
          stage,
          processed: p.processed,
          total: p.total,
        })
      : stage
  const detail =
    p.failed > 0
      ? t('organize.rail.progressSuggestedWithFailed', { suggested: p.suggested, failed: p.failed })
      : t('organize.rail.progressSuggested', { suggested: p.suggested })
  return `${head} · ${detail}`
})
const uncheckedEpisodesRoute = {
  name: 'memories' as const,
  query: { tab: 'episodes', episodeState: 'unchecked' },
}

function outcomeTone(outcome: DreamOutcome): string {
  if (outcome === 'ok') return 'is-ok'
  if (outcome === 'partial') return 'is-warn'
  if (outcome === 'failed') return 'is-err'
  return 'is-neutral'
}
</script>

<template>
  <div class="empty-workbench flex min-h-0 flex-1 overflow-y-auto">
    <div class="overview-inner m-auto flex w-full max-w-[680px] flex-col tabular-nums">
      <header class="ov-header flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pb-2.5">
        <div class="inline-flex min-w-0 flex-wrap items-center gap-2">
          <h1 class="text-[15px] leading-snug font-semibold text-highlighted">
            {{ t('organize.overview.title') }}
          </h1>

          <span
            v-if="organizeModel?.configured && !organizeModel.providerEnabled"
            class="k-tag is-err"
          >
            {{ t('organize.popover.providerDisabled') }}
          </span>
          <span v-else-if="meLoaded && !hasChatModel" class="k-tag is-neutral">
            {{ t('organize.overview.statusNoModel') }}
          </span>
          <template v-else-if="state?.running">
            <span class="k-tag is-info">{{ runningHeaderTag }}</span>
          </template>
          <template v-else>
            <span
              v-if="showFailureBanner"
              class="k-tag"
              :class="
                state?.lastOutcome === 'partial' || state?.lastOutcome === 'cancelled'
                  ? 'is-warn'
                  : 'is-err'
              "
            >
              {{
                latestFailedCount > 0
                  ? t('organize.rail.lastRunFailedCount', { count: latestFailedCount })
                  : t('organize.rail.lastRunError')
              }}
            </span>
            <span v-if="totalBacklog > 0" class="k-tag is-warn">
              {{ t('organize.overview.statusPending', { count: totalBacklog }) }}
            </span>
            <span
              v-else-if="
                state && effectiveQueuedCount === 0 && !hasBacklogDetail && !showFailureBanner
              "
              class="k-tag is-ok"
            >
              {{ t('organize.overview.statusAllClean') }}
            </span>
          </template>
          <span v-if="effectiveQueuedCount > 0" class="k-tag is-neutral">
            {{ t('organize.popover.queuedTasksCount', { count: effectiveQueuedCount }) }}
          </span>
        </div>

        <div
          v-if="(meLoaded && !hasChatModel) || compactRail"
          class="flex flex-wrap items-center gap-2"
        >
          <UButton
            v-if="compactRail"
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.menu"
            @click="emit('openRail')"
          >
            {{ t('organize.inbox.openRail') }}
          </UButton>
          <UButton
            v-if="meLoaded && !hasChatModel"
            size="xs"
            :icon="modelConfigTab === 'models' ? icons.models : icons.sliders"
            :to="settingsRoute(modelConfigTab)"
          >
            {{
              modelConfigTab === 'models'
                ? t('organize.actions.goToModels')
                : t('organize.actions.goToRouting')
            }}
          </UButton>
        </div>
      </header>

      <div
        v-if="state?.running"
        class="ov-progress-band mt-3 flex flex-col gap-1.5"
        role="status"
        aria-live="polite"
      >
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs">
          <span class="inline-flex min-w-0 items-center gap-1.5 font-semibold text-info">
            <UIcon :name="runningModeIcon" class="k-icon-13" aria-hidden="true" />
            <span>{{ runningLineText }}</span>
          </span>
          <button
            type="button"
            class="ov-link shrink-0 cursor-pointer text-primary"
            @click="openBackgroundTasks?.()"
          >
            {{ t('organize.overview.viewTasksLink') }}
          </button>
        </div>
        <div
          class="ov-progress-track"
          role="progressbar"
          :aria-label="t('organize.rail.progressAriaLabel')"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="progressPercent"
        >
          <div
            class="ov-progress-fill"
            :style="{
              transform: `scaleX(${Math.max(0, Math.min(100, progressPercent)) / 100})`,
            }"
          />
        </div>
      </div>

      <section class="ov-section" :aria-label="t('organize.overview.modelHeading')">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-muted">
            <UIcon :name="icons.models" class="k-icon-13 k-icon-muted" aria-hidden="true" />
            <span>{{ t('organize.overview.modelHeading') }}</span>
          </span>
          <RouterLink
            v-if="!(meLoaded && !hasChatModel) && (hasChatModel || organizeModel?.configured)"
            :to="settingsRoute(modelConfigTab)"
            class="ov-link text-primary"
          >
            {{
              modelConfigTab === 'models'
                ? t('organize.actions.goToModels')
                : t('organize.actions.goToRouting')
            }}
          </RouterLink>
        </div>

        <div v-if="organizeModel?.configured" class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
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
          <span v-if="organizeModel.providerName" class="text-xs text-dimmed" aria-hidden="true">
            ·
          </span>
          <span v-if="organizeModel.providerName" class="text-xs text-muted">
            {{ t('organize.popover.provider', { name: organizeModel.providerName }) }}
          </span>
          <span v-if="!organizeModel.providerEnabled" class="k-tag is-err">
            {{ t('organize.popover.providerDisabled') }}
          </span>
          <span class="k-tag is-neutral">
            {{
              t('organize.popover.reasoningEffort', {
                effort: reasoningEffortLabels[organizeModel.reasoningEffort],
              })
            }}
          </span>
        </div>
        <p
          v-else-if="organizeModel === null && (state === null || !meLoaded)"
          class="text-xs leading-normal text-muted"
        >
          {{ t('organize.popover.loadingModel') }}
        </p>
        <p v-else class="text-xs leading-normal text-muted">
          {{ t('organize.overview.noModelHint') }}
        </p>
        <div
          v-if="meLoaded && hasChatModel && !hasEmbeddingModel"
          class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-1 text-xs text-muted"
        >
          <span>{{ t('organize.inbox.noEmbeddingModelNote') }}</span>
          <RouterLink :to="settingsRoute('routing')" class="ov-link text-primary">
            {{ t('organize.actions.goToConfigModels') }}
          </RouterLink>
        </div>
      </section>

      <section
        v-if="state || standardPending || tidyPendingCount > 0"
        class="ov-section"
        :aria-label="t('organize.inbox.backlogCardTitle')"
      >
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-muted">
            <UIcon :name="icons.layers" class="k-icon-13 k-icon-muted" aria-hidden="true" />
            <span>{{ t('organize.inbox.backlogCardTitle') }}</span>
          </span>
          <RouterLink
            v-if="hasBacklogDetail"
            :to="uncheckedEpisodesRoute"
            class="ov-link text-primary"
          >
            <UIcon :name="icons.messageSquare" class="k-icon-13" aria-hidden="true" />
            <span>{{ t('organize.inbox.viewUncheckedEpisodes') }}</span>
          </RouterLink>
        </div>

        <ul v-if="hasBacklogDetail" class="flex flex-col gap-1.5">
          <li v-if="standardPending" class="flex items-baseline justify-between gap-3 text-[13px]">
            <span class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
              <span class="inline-flex items-center gap-1.5 font-medium text-default">
                <UIcon :name="icons.sparkles" class="k-icon-13 k-icon-muted" aria-hidden="true" />
                <span>{{ t('organize.inbox.backlogStandardLabel') }}</span>
              </span>
              <span class="text-xs text-muted">
                {{
                  formatPendingStandardBreakdown(standardPending.entries, standardPending.episodes)
                }}{{
                  standardPending.cooldown > 0
                    ? t('organize.popover.pendingCooldownSuffix', {
                        count: standardPending.cooldown,
                      })
                    : ''
                }}
              </span>
              <span v-if="catchupBadge" class="k-tag" :class="catchupBadge.tone">
                {{ catchupBadge.label }}
              </span>
            </span>
            <span
              class="k-tag shrink-0"
              :class="standardPending.total > 0 ? 'is-warn' : 'is-neutral'"
            >
              {{ t('organize.inbox.backlogCountUnit', { count: standardPending.total }) }}
            </span>
          </li>

          <li class="flex items-baseline justify-between gap-3 text-[13px]">
            <span class="inline-flex min-w-0 flex-1 items-center gap-1.5 font-medium text-default">
              <UIcon :name="icons.tidy" class="k-icon-13 k-icon-muted" aria-hidden="true" />
              <span>{{ t('organize.inbox.backlogTidyLabel') }}</span>
            </span>
            <span class="k-tag shrink-0" :class="tidyPendingCount > 0 ? 'is-warn' : 'is-neutral'">
              {{ t('organize.inbox.backlogCountUnit', { count: tidyPendingCount }) }}
            </span>
          </li>
        </ul>
        <p v-else class="text-xs leading-normal text-muted">
          {{ t('organize.overview.backlogEmpty') }}
        </p>
      </section>

      <section
        v-if="state"
        class="ov-section"
        :aria-label="t('organize.popover.schedulesAriaLabel')"
      >
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-muted">
            <UIcon :name="icons.calendarClock" class="k-icon-13 k-icon-muted" aria-hidden="true" />
            <span>{{ t('organize.popover.scheduleHeading') }}</span>
          </span>
          <RouterLink :to="settingsRoute('schedule')" class="ov-link text-primary">
            <UIcon :name="icons.clock" class="k-icon-13" aria-hidden="true" />
            <span>{{ t('organize.popover.scheduleLink') }}</span>
          </RouterLink>
        </div>

        <ul class="flex flex-col gap-1.5" :aria-label="t('organize.popover.schedulesAriaLabel')">
          <li v-for="sched in scheduleItems" :key="sched.mode" class="ov-sched-row">
            <span class="inline-flex min-w-0 items-center gap-1.5 font-medium text-default">
              <UIcon :name="sched.icon" class="k-icon-13 k-icon-muted" aria-hidden="true" />
              <span>{{ sched.label }}</span>
            </span>
            <span
              class="ov-sched-freq text-xs"
              :class="sched.enabled ? 'text-highlighted' : 'text-dimmed'"
            >
              {{
                sched.enabled
                  ? formatScheduleInterval(sched.intervalHours)
                  : t('organize.status.disabled')
              }}
            </span>
            <span
              v-if="state.running && activeRunningMode === sched.mode"
              class="text-xs font-medium text-info"
            >
              {{
                progress && progress.total > 0
                  ? t('organize.popover.thisRunRunningPercent', { percent: progressPercent })
                  : t('organize.popover.thisRunRunning')
              }}
            </span>
            <span
              v-else-if="sched.lastRunAt"
              class="text-xs text-muted"
              :title="formatTime(sched.lastRunAt)"
            >
              {{ t('organize.popover.lastRunAt', { time: formatRelative(sched.lastRunAt, now) }) }}
            </span>
            <span v-else class="text-xs text-muted">{{ t('organize.popover.lastRunNever') }}</span>

            <span v-if="!sched.enabled" class="ov-sched-next text-xs text-dimmed">{{
              t('organize.popover.scheduleOff')
            }}</span>
            <span v-else-if="!hasActiveOrganizeModel" class="ov-sched-next text-xs text-warning">
              {{ t('organize.popover.awaitingChatModel') }}
            </span>
            <span
              v-else-if="sched.pausedReason === 'upstream_fatal'"
              class="ov-sched-next text-xs text-error"
            >
              {{ t('organize.popover.schedulePausedUpstream') }}
            </span>
            <span
              v-else-if="sched.pausedReason === 'backoff' && sched.nextRunAt"
              class="ov-sched-next text-xs text-warning"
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
              class="ov-sched-next text-xs text-toned"
              :title="formatTime(sched.nextRunAt)"
            >
              {{
                t('organize.popover.nextRunAt', {
                  time: formatScheduledTime(sched.nextRunAt, now),
                })
              }}
            </span>
            <span v-else class="ov-sched-next text-xs text-dimmed">—</span>
          </li>
        </ul>
      </section>

      <footer v-if="state" class="ov-section ov-footer">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs">
          <span class="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-muted">
            <strong class="font-semibold text-highlighted">
              {{ t('organize.overview.lastRunLabel') }}
            </strong>
            <template v-if="latestRun">
              <span class="text-highlighted">{{
                dreamModeLabels[latestRun.mode ?? 'standard']
              }}</span>
              <span class="k-tag" :class="outcomeTone(latestRun.outcome)">
                {{ dreamOutcomeLabels[latestRun.outcome] }}
              </span>
              <span :title="formatTime(latestRun.createdAt)">
                {{
                  latestRun.failedItems?.length
                    ? t('organize.popover.runSummaryWithFailed', {
                        considered: latestRun.considered,
                        suggested: latestRun.suggested,
                        failed: latestRun.failedItems.length,
                      })
                    : t('organize.popover.runSummary', {
                        considered: latestRun.considered,
                        suggested: latestRun.suggested,
                      })
                }}
                · {{ formatRelative(latestRun.createdAt, now) }}
              </span>
            </template>
            <span v-else>{{ t('organize.status.neverRun') }}</span>
          </span>

          <span class="inline-flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <button
              type="button"
              class="ov-link cursor-pointer text-primary"
              @click="openBackgroundTasks?.()"
            >
              <UIcon :name="icons.history" class="k-icon-13" aria-hidden="true" />
              <span>{{ t('organize.popover.tasksLink') }}</span>
            </button>
            <RouterLink :to="latestRunUsageRoute" class="ov-link text-primary">
              <UIcon :name="icons.barChart" class="k-icon-13" aria-hidden="true" />
              <span>{{ t('organize.popover.usageLink') }}</span>
            </RouterLink>
          </span>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.empty-workbench {
  padding: 20px 32px;
  background: var(--ui-bg);
}
.overview-inner {
  container-type: inline-size;
}
.ov-header {
  border-bottom: 1px solid var(--ui-rule);
}
.ov-progress-band {
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--ui-info) 45%, var(--ui-border));
  border-left: 3px solid var(--ui-info);
  background: color-mix(in srgb, var(--ui-info) 6%, var(--ui-bg));
}
.ov-progress-track {
  width: 100%;
  height: 3px;
  background: var(--ui-border);
  overflow: hidden;
}
.ov-progress-fill {
  width: 100%;
  height: 100%;
  background: var(--ui-info);
  transform-origin: left center;
  transition: transform 220ms ease;
}
.ov-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 13px 0;
  border-bottom: 1px solid var(--ui-border);
}
.ov-footer {
  padding-bottom: 4px;
  border-bottom: 0;
}
.ov-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  white-space: nowrap;
}
.ov-sched-row {
  display: grid;
  grid-template-columns: minmax(112px, 1.15fr) minmax(80px, 0.85fr) minmax(105px, 1fr) minmax(
      118px,
      1.15fr
    );
  align-items: center;
  gap: 8px;
  padding: 2px 0;
  font-size: 13px;
}
.ov-sched-next {
  text-align: right;
}
@container (max-width: 540px) {
  .ov-sched-row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 2px 8px;
    padding: 4px 0;
    border-bottom: 1px solid var(--ui-border-muted);
  }
  .ov-sched-row:last-child {
    padding-bottom: 0;
    border-bottom: 0;
  }
  .ov-sched-freq {
    text-align: right;
  }
}
@media (max-height: 760px) {
  .empty-workbench {
    padding: 14px 28px;
  }
  .ov-section {
    gap: 6px;
    padding: 10px 0;
  }
}
@media (pointer: coarse) {
  .ov-link {
    min-height: 36px;
    padding-block: 6px;
  }
}
</style>
