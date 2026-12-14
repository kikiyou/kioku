<script lang="ts">
import {
  DEFAULT_CROSS_MEMORY_INTERVAL_HOURS,
  DEFAULT_DREAM_INTERVAL_HOURS,
  DEFAULT_TIDY_INTERVAL_HOURS,
  DREAM_INTERVAL_HOURS_MAX,
  DREAM_INTERVAL_HOURS_MIN,
  type DreamMode,
  type ModelsSettingsResponse,
} from '@kioku/contracts'

import { t } from '../i18n'

export interface DreamScheduleDraft {
  enabled: boolean
  intervalHours: number
}

export interface ScheduleValidationRow {
  label: string
  draft: {
    enabled: boolean
    intervalHours: number | null | undefined
  }
}

export function isValidScheduleInterval(hours: unknown): hours is number {
  return (
    typeof hours === 'number' &&
    Number.isFinite(hours) &&
    hours >= DREAM_INTERVAL_HOURS_MIN &&
    hours <= DREAM_INTERVAL_HOURS_MAX
  )
}

export function validateDreamSchedules(rows: readonly ScheduleValidationRow[]): string | null {
  const bad = rows.find(
    ({ draft }) => draft.enabled && !isValidScheduleInterval(draft.intervalHours),
  )
  return bad
    ? t('settings.models.schedule.intervalRangeError', {
        label: bad.label,
        min: DREAM_INTERVAL_HOURS_MIN,
        max: DREAM_INTERVAL_HOURS_MAX,
      })
    : null
}
</script>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { useNow } from '../composables/useNow'
import { icons } from '../icons'
import { dreamOutcomeLabels } from '../labels'
import {
  formatCatchupBadge,
  formatPendingStandardBreakdown,
  formatSchedulePauseBadge,
} from '../organizeTriggers'
import { modelUsageRoute, settingsRoute } from '../routes'
import {
  estimateNextDreamRunAt,
  formatRelative,
  formatScheduledTime,
  formatScheduleInterval,
  formatTime,
} from '../time'
import ModelLibrarySettings from './ModelLibrarySettings.vue'
import ModelRoutingSettings, { resolveModelTarget } from './ModelRoutingSettings.vue'
import SettingsPaneShell, { useModelsSettingsSync } from './SettingsPaneShell.vue'
import ActionTooltip from './ui/ActionTooltip.vue'
import NoteLine from './ui/NoteLine.vue'
import type { SaveBarChange } from './ui/SaveBar.vue'
import SectionHeading from './ui/SectionHeading.vue'

type ModelSection = 'models' | 'routing' | 'schedule'
type ScheduleKey = 'standard' | 'crossMemory' | 'tidy'

const SCHEDULE_DEFS = [
  {
    key: 'standard',
    mode: 'standard',
    labelKey: 'settings.models.schedule.standardLabel',
    descKey: 'settings.models.schedule.standardDesc',
    icon: icons.sparkles,
    fallback: DEFAULT_DREAM_INTERVAL_HOURS,
  },
  {
    key: 'crossMemory',
    mode: 'cross_memory',
    labelKey: 'settings.models.schedule.crossMemoryLabel',
    descKey: 'settings.models.schedule.crossMemoryDesc',
    icon: icons.links,
    fallback: DEFAULT_CROSS_MEMORY_INTERVAL_HOURS,
  },
  {
    key: 'tidy',
    mode: 'tidy',
    labelKey: 'settings.models.schedule.tidyLabel',
    descKey: 'settings.models.schedule.tidyDesc',
    icon: icons.tidy,
    fallback: DEFAULT_TIDY_INTERVAL_HOURS,
  },
] as const

const OUTCOME_CLASSES = {
  ok: 'text-success',
  partial: 'text-warning',
  failed: 'text-error',
  skipped: '',
  cancelled: '',
} as const

const props = withDefaults(defineProps<{ section?: ModelSection }>(), { section: 'models' })
const dirtyModel = defineModel<boolean>('dirty', { default: false })
const isSchedule = computed(() => props.section === 'schedule')
const now = useNow(60_000)

const dreamDraft = reactive<Record<ScheduleKey, DreamScheduleDraft>>({
  standard: { enabled: true, intervalHours: DEFAULT_DREAM_INTERVAL_HOURS },
  crossMemory: { enabled: false, intervalHours: DEFAULT_CROSS_MEMORY_INTERVAL_HOURS },
  tidy: { enabled: false, intervalHours: DEFAULT_TIDY_INTERVAL_HOURS },
})

function readSaved(
  data: ModelsSettingsResponse,
  def: (typeof SCHEDULE_DEFS)[number],
): DreamScheduleDraft {
  if (def.key === 'standard')
    return { enabled: data.dream.enabled, intervalHours: data.dream.intervalHours }
  const cfg = data.dream[def.key]
  return { enabled: cfg?.enabled ?? false, intervalHours: cfg?.intervalHours ?? def.fallback }
}

const { settingsQuery, inboxQuery, saving, toast, queryClient, bindDirty, commit, discard } =
  useModelsSettingsSync({
    dirtyModel,
    enabled: isSchedule,
    withInbox: true,
    sync(data) {
      for (const def of SCHEDULE_DEFS) dreamDraft[def.key] = readSaved(data, def)
    },
  })

function formatHoursHuman(hours: number): string {
  if (!Number.isFinite(hours) || hours < 24) return ''
  if (hours % 24 === 0) {
    const days = hours / 24
    return days === 1
      ? t('settings.models.schedule.intervalDayOneParen')
      : t('settings.models.schedule.intervalDaysParen', { count: days })
  }
  const days = Math.floor(hours / 24)
  const rem = Math.round(hours - days * 24)
  return t('settings.models.schedule.intervalDaysHoursParen', { days, hours: rem })
}

function formatNextRunHint(
  nextRunAt: string | null,
  lastRunAt: string | null,
  intervalHours: number,
): { iso: string; text: string } | null {
  const iso = nextRunAt ?? estimateNextDreamRunAt(lastRunAt, intervalHours, now.value)
  if (!iso) return null
  const text = formatScheduledTime(iso, now.value)
  return text ? { iso, text } : null
}

const chatEnabled = computed(() => {
  const data = settingsQuery.data.value
  if (!data) return false
  return Boolean(
    resolveModelTarget(data.providers, data.bindings.organize.modelRef, 'chat_llm')?.provider
      .enabled,
  )
})

const embeddingEnabled = computed(() => {
  const data = settingsQuery.data.value
  if (!data) return false
  return Boolean(
    resolveModelTarget(data.providers, data.bindings.embedding.modelRef, 'embedding')?.provider
      .enabled,
  )
})

const scheduleRows = computed(() => {
  const saved = settingsQuery.data.value
  const state = inboxQuery?.data.value?.dreamState ?? null
  const standardPending = inboxQuery?.data.value?.standardPending ?? null
  return SCHEDULE_DEFS.map((def) => {
    const draft = dreamDraft[def.key]
    const savedDraft = saved ? readSaved(saved, def) : null
    const latestRun =
      (state?.recentRuns ?? []).find((r) => (r.mode ?? 'standard') === def.mode) ?? null
    const scheduleState = state?.schedules?.[def.key] ?? null
    const scheduledAt =
      def.key === 'standard'
        ? (scheduleState?.lastRunAt ?? state?.lastRunAt ?? null)
        : (scheduleState?.lastRunAt ?? null)
    const lastAt = scheduledAt ?? latestRun?.createdAt ?? null
    const enabledMatchesSaved = savedDraft !== null && draft.enabled === savedDraft.enabled
    const matchesSaved = enabledMatchesSaved && draft.intervalHours === savedDraft.intervalHours
    const serverNextRunAt = matchesSaved ? (scheduleState?.nextRunAt ?? null) : null
    const isUpstreamFatalPaused =
      enabledMatchesSaved &&
      draft.enabled &&
      chatEnabled.value &&
      scheduleState?.pausedReason === 'upstream_fatal'
    const nextRun =
      draft.enabled && chatEnabled.value && state !== null && !isUpstreamFatalPaused
        ? formatNextRunHint(serverNextRunAt, scheduledAt, draft.intervalHours)
        : null
    const schedulePauseBadge =
      enabledMatchesSaved && draft.enabled && chatEnabled.value
        ? formatSchedulePauseBadge(scheduleState?.pausedReason, scheduleState?.consecutiveFailures)
        : null
    const outcomeLabel = latestRun ? dreamOutcomeLabels[latestRun.outcome] : ''
    const runSummary = latestRun
      ? latestRun.suggested > 0
        ? t('settings.models.schedule.runSummaryWithSuggested', {
            outcome: outcomeLabel,
            count: latestRun.suggested,
          })
        : t('settings.models.schedule.runSummary', { outcome: outcomeLabel })
      : ''
    const latestRunLogRoute =
      latestRun?.id && latestRun.id !== latestRun.createdAt
        ? modelUsageRoute({ dreamRunId: latestRun.id })
        : null
    const pendingBadge =
      def.key === 'standard' && standardPending
        ? {
            text: t('settings.models.schedule.standardPendingBadge', {
              count: standardPending.total,
            }),
            tone: standardPending.total > 0 ? 'is-warn' : 'is-neutral',
            title:
              formatPendingStandardBreakdown(standardPending.entries, standardPending.episodes) +
              (standardPending.cooldown > 0
                ? t('organize.popover.pendingCooldownSuffix', { count: standardPending.cooldown })
                : ''),
          }
        : null
    const catchupBadge =
      def.key === 'standard'
        ? formatCatchupBadge(scheduleState?.catchupActive, scheduleState?.catchupPausedReason)
        : null
    return {
      ...def,
      label: t(def.labelKey),
      desc: t(def.descKey),
      def,
      draft,
      latestRun,
      latestRunLogRoute,
      runSummary,
      lastAt,
      nextRun,
      isUpstreamFatalPaused,
      pendingBadge,
      catchupBadge,
      schedulePauseBadge,
    }
  })
})

const enabledScheduleCount = computed(
  () => scheduleRows.value.filter((row) => row.draft.enabled).length,
)

const scheduleStatusPill = computed(() => ({
  text: t('settings.models.schedule.statusPill', {
    enabled: enabledScheduleCount.value,
    total: SCHEDULE_DEFS.length,
  }),
  ok: chatEnabled.value && enabledScheduleCount.value > 0,
}))

const scheduleDirtyChanges = computed<SaveBarChange[]>(() => {
  const saved = settingsQuery.data.value
  if (!saved) return []
  const fmt = (d: DreamScheduleDraft) =>
    d.enabled ? formatScheduleInterval(d.intervalHours) : t('settings.models.schedule.disabled')
  return scheduleRows.value.flatMap((row) => {
    const base = readSaved(saved, row.def)
    const changed =
      row.draft.enabled !== base.enabled ||
      (row.draft.enabled && row.draft.intervalHours !== base.intervalHours)
    return changed ? [{ label: row.label, before: fmt(base), after: fmt(row.draft) }] : []
  })
})
bindDirty(scheduleDirtyChanges)

const scheduleValidationProblem = computed(() => validateDreamSchedules(scheduleRows.value))

const toPayload = (d: DreamScheduleDraft, fallbackHours: number) => ({
  enabled: d.enabled,
  intervalHours:
    d.enabled && isValidScheduleInterval(d.intervalHours)
      ? Math.round(Number(d.intervalHours))
      : fallbackHours,
})

async function saveSchedule() {
  if (saving.value || !scheduleDirtyChanges.value.length || scheduleValidationProblem.value) return
  const saved = settingsQuery.data.value
  const baseStandard = saved
    ? readSaved(saved, SCHEDULE_DEFS[0]).intervalHours
    : DEFAULT_DREAM_INTERVAL_HOURS
  const baseCrossMemory = saved
    ? readSaved(saved, SCHEDULE_DEFS[1]).intervalHours
    : DEFAULT_CROSS_MEMORY_INTERVAL_HOURS
  const baseTidy = saved
    ? readSaved(saved, SCHEDULE_DEFS[2]).intervalHours
    : DEFAULT_TIDY_INTERVAL_HOURS
  await commit(
    {
      dream: {
        ...toPayload(dreamDraft.standard, baseStandard),
        crossMemory: toPayload(dreamDraft.crossMemory, baseCrossMemory),
        tidy: toPayload(dreamDraft.tidy, baseTidy),
      },
    },
    t('settings.models.schedule.saved'),
  )
}

const triggeringMode = ref<DreamMode | null>(null)
async function triggerDreamNow(mode: DreamMode, label: string) {
  if (triggeringMode.value) return
  triggeringMode.value = mode
  try {
    const res = await api.runDream({ mode })
    const title =
      res.status === 'queued'
        ? res.position
          ? t('settings.models.schedule.queuedWithPosition', { label, position: res.position })
          : t('settings.models.schedule.queued', { label })
        : res.started
          ? t('settings.models.schedule.started', { label })
          : (res.reason ?? t('settings.models.schedule.notStarted', { label }))
    toast.add({ title, color: res.status === 'queued' || res.started ? 'success' : 'neutral' })
    void queryClient.invalidateQueries({ queryKey: ['inbox'] })
  } catch (err) {
    toast.add({
      title:
        err instanceof ApiError
          ? err.message
          : t('settings.models.schedule.startFailed', { label }),
      color: 'error',
    })
  } finally {
    triggeringMode.value = null
  }
}
</script>

<template>
  <ModelLibrarySettings v-if="section === 'models'" v-model:dirty="dirtyModel" />
  <ModelRoutingSettings v-else-if="section === 'routing'" v-model:dirty="dirtyModel" />
  <SettingsPaneShell
    v-else
    :title="t('settings.models.schedule.title')"
    has-save-bar
    show-usage-link
    :status-pill="scheduleStatusPill"
    :query="settingsQuery"
    :dirty-changes="scheduleDirtyChanges"
    :saving="saving"
    :problem="scheduleValidationProblem"
    skeleton-class="h-24 w-full"
    @save="saveSchedule"
    @discard="discard"
  >
    <template #actions>
      <UButton
        size="sm"
        color="neutral"
        variant="outline"
        :icon="icons.listChecks"
        :to="{ name: 'organize' }"
        :label="t('settings.models.schedule.goOrganize')"
        class="shrink-0 whitespace-nowrap"
      />
    </template>

    <NoteLine v-if="!chatEnabled" tone="neutral" flush>
      {{ t('settings.models.schedule.chatDisabledNotice') }}
      <template #actions>
        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          :icon="icons.sliders"
          :to="settingsRoute('routing')"
          :label="t('settings.models.goRouting')"
        />
      </template>
    </NoteLine>

    <section class="k-section">
      <SectionHeading
        :title="t('settings.models.schedule.sectionTitle')"
        :icon="icons.clock"
        :level="2"
      />
      <p class="section-lead">{{ t('settings.models.schedule.sectionLead') }}</p>

      <div class="schedule-list">
        <div
          v-for="row in scheduleRows"
          :key="row.key"
          class="schedule-row border-b border-default px-0.5 py-3.5"
        >
          <USwitch
            v-model="row.draft.enabled"
            :aria-label="t('settings.models.schedule.enableSwitchAria', { label: row.label })"
          />
          <div class="flex min-w-0 flex-col gap-0.5">
            <div class="inline-flex flex-wrap items-center gap-1.5">
              <UIcon
                :name="row.icon"
                class="k-icon-14"
                :class="row.draft.enabled ? 'text-toned' : 'text-dimmed'"
                aria-hidden="true"
              />
              <span
                class="text-sm font-semibold"
                :class="row.draft.enabled ? 'text-highlighted' : 'text-muted'"
                >{{ row.label }}</span
              >
              <span v-if="row.draft.enabled && !chatEnabled" class="k-tag">
                {{ t('settings.models.schedule.awaitingModelBadge') }}
              </span>
              <span
                v-if="row.key === 'crossMemory' && chatEnabled && !embeddingEnabled"
                class="k-tag"
              >
                {{ t('organize.rail.basicMatchBadge') }}
              </span>
              <span
                v-if="row.pendingBadge"
                class="k-tag tabular-nums"
                :class="row.pendingBadge.tone"
                :title="row.pendingBadge.title"
              >
                {{ row.pendingBadge.text }}
              </span>
              <span v-if="row.catchupBadge" class="k-tag" :class="row.catchupBadge.tone">
                {{ row.catchupBadge.label }}
              </span>
              <span
                v-if="row.schedulePauseBadge"
                class="k-tag tabular-nums"
                :class="row.schedulePauseBadge.tone"
              >
                {{ row.schedulePauseBadge.label }}
              </span>
            </div>
            <p class="m-0 text-xs text-muted">{{ row.desc }}</p>
            <p
              class="mt-0.5 mb-0 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-dimmed max-md:gap-x-2.5"
            >
              <template v-if="row.lastAt">
                <span>
                  {{ t('settings.models.schedule.lastRunPrefix')
                  }}<time :datetime="row.lastAt" :title="formatTime(row.lastAt)">{{
                    formatRelative(row.lastAt, now)
                  }}</time>
                </span>
                <span v-if="row.latestRun" :class="OUTCOME_CLASSES[row.latestRun.outcome]">{{
                  row.runSummary
                }}</span>
              </template>
              <span v-else>{{ t('settings.models.schedule.lastRunNever') }}</span>
              <template v-if="row.isUpstreamFatalPaused">
                <span class="status-sep" aria-hidden="true">·</span>
                <span class="text-error">{{
                  t('settings.models.schedule.pausedUpstreamHint')
                }}</span>
              </template>
              <template v-else-if="row.nextRun">
                <span class="status-sep" aria-hidden="true">·</span>
                <span>
                  {{ t('settings.models.schedule.nextRunPrefix')
                  }}<time :datetime="row.nextRun.iso" :title="formatTime(row.nextRun.iso)">{{
                    row.nextRun.text
                  }}</time>
                </span>
              </template>
              <template v-else-if="row.draft.enabled && !chatEnabled">
                <span class="status-sep" aria-hidden="true">·</span>
                <span>{{ t('settings.models.schedule.awaitingModelHint') }}</span>
              </template>
              <template v-if="row.key === 'crossMemory' && chatEnabled && !embeddingEnabled">
                <span class="status-sep" aria-hidden="true">·</span>
                <span>{{ t('settings.models.schedule.crossBasicMatchHint') }}</span>
              </template>
              <template v-if="row.latestRunLogRoute">
                <span class="status-sep" aria-hidden="true">·</span>
                <RouterLink
                  :to="row.latestRunLogRoute"
                  class="inline-flex items-center gap-1 text-xs text-primary pointer-coarse:min-h-9"
                >
                  <UIcon :name="icons.barChart" class="k-icon-12" aria-hidden="true" />
                  <span>{{ t('settings.models.schedule.viewUsage') }}</span>
                </RouterLink>
              </template>
            </p>
          </div>
          <div
            class="schedule-controls flex flex-wrap items-center justify-end gap-x-3.5 gap-y-2.5"
          >
            <div class="inline-flex items-center gap-1.5 tabular-nums">
              <span class="text-xs whitespace-nowrap text-muted">{{
                t('settings.models.schedule.everyPrefix')
              }}</span>
              <UInputNumber
                v-model="row.draft.intervalHours"
                :min="DREAM_INTERVAL_HOURS_MIN"
                :max="DREAM_INTERVAL_HOURS_MAX"
                :disabled="!row.draft.enabled"
                :aria-label="t('settings.models.schedule.intervalInputAria', { label: row.label })"
                size="sm"
                class="w-28 pointer-coarse:w-32"
              />
              <span class="text-xs whitespace-nowrap text-muted">{{
                t('settings.models.schedule.hoursUnit')
              }}</span>
              <span class="min-w-14 text-xs whitespace-nowrap text-dimmed">{{
                formatHoursHuman(row.draft.intervalHours)
              }}</span>
            </div>
            <ActionTooltip
              :text="!chatEnabled ? t('settings.models.schedule.runNowNeedModel') : null"
              :target-disabled="!chatEnabled"
            >
              <UButton
                type="button"
                size="sm"
                color="neutral"
                variant="outline"
                :icon="icons.refresh"
                :loading="triggeringMode === row.mode"
                :disabled="!chatEnabled || Boolean(triggeringMode)"
                :label="t('settings.models.schedule.runNow')"
                class="shrink-0 whitespace-nowrap"
                @click="triggerDreamNow(row.mode, row.label)"
              />
            </ActionTooltip>
          </div>
        </div>
      </div>
    </section>
  </SettingsPaneShell>
</template>

<style scoped>
.schedule-list {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) max-content;
  column-gap: 14px;
}
.schedule-row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
}
@container settings-canvas (max-width: 720px) {
  .schedule-list {
    grid-template-columns: auto minmax(0, 1fr);
  }
  .schedule-row {
    row-gap: 10px;
    align-items: start;
  }
  .schedule-controls {
    grid-column: 2;
    justify-content: flex-start;
  }
}
</style>
