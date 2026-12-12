<script setup lang="ts">
import type { DreamOutcome, DreamState } from '@kioku/contracts'
import { ref } from 'vue'

import { t, type WebMessageKey } from '../i18n'
import { icons } from '../icons'
import { dreamOutcomeLabels } from '../labels'
import { entryRoute, modelUsageRoute } from '../routes'
import { resolveIssueRetryConflict, type TaskHistoryItem, type TaskIssueGroup } from '../taskCenter'
import { formatRelative, formatShortRange, formatTime } from '../time'

const PARTIAL_FAILED_COLLAPSE_THRESHOLD = 5
const PARTIAL_FAILED_PREVIEW_COUNT = 3

const props = defineProps<{
  groups: readonly TaskIssueGroup[]
  dreamState: DreamState | null
  retryingKey: string | null
  backfillRunning: boolean
  startingBackfill: boolean
}>()

const emit = defineEmits<{
  retry: [group: TaskIssueGroup]
  dismiss: [group: TaskIssueGroup]
  navigate: []
}>()

type TaskKey =
  Extract<WebMessageKey, `organize.tasks.${string}`> extends `organize.tasks.${infer K}` ? K : never
const tt = (k: TaskKey, params?: Record<string, string | number>) =>
  t(`organize.tasks.${k}`, params)

const expandedFailedKeys = ref<Record<string, boolean>>({})

const OUTCOME_TONES: Record<DreamOutcome, string> = {
  ok: 'is-ok',
  failed: 'is-err',
  partial: 'is-warn',
  skipped: 'is-neutral',
  cancelled: 'is-neutral',
}
const outcomeTone = (outcome: DreamOutcome) => OUTCOME_TONES[outcome]
const outcomeTagText = (item: TaskHistoryItem) => dreamOutcomeLabels[item.outcome]

function visibleFailedItems(item: TaskHistoryItem) {
  const list = item.failedItems ?? []
  if (list.length <= PARTIAL_FAILED_COLLAPSE_THRESHOLD || expandedFailedKeys.value[item.key]) {
    return list
  }
  return list.slice(0, PARTIAL_FAILED_PREVIEW_COUNT)
}

function hiddenFailedCount(item: TaskHistoryItem): number {
  const total = item.failedItems?.length ?? 0
  if (total <= PARTIAL_FAILED_COLLAPSE_THRESHOLD || expandedFailedKeys.value[item.key]) return 0
  return total - PARTIAL_FAILED_PREVIEW_COUNT
}

function toggleFailedItemsExpand(key: string) {
  expandedFailedKeys.value = { ...expandedFailedKeys.value, [key]: !expandedFailedKeys.value[key] }
}

const isBackfillBusy = (item: TaskHistoryItem) =>
  item.source === 'backfill' && (props.backfillRunning || props.startingBackfill)

const retryConflict = (item: TaskHistoryItem) => resolveIssueRetryConflict(props.dreamState, item)

function isRetryButtonDisabled(item: TaskHistoryItem): boolean {
  if (props.retryingKey && props.retryingKey !== item.key) return true
  if (isBackfillBusy(item)) return true
  return retryConflict(item) !== null
}

function retryButtonLabel(item: TaskHistoryItem): string {
  if (item.source === 'backfill' && props.backfillRunning) return tt('backfillRunningBtn')
  const conflict = retryConflict(item)
  if (conflict === 'running') return tt('runningBtn')
  if (conflict === 'queued') return tt('queuedBtn')
  if (item.source === 'dream' && item.outcome === 'partial' && item.failedItems?.length) {
    return t('organize.actions.retryFailedCount', { count: item.failedItems.length })
  }
  return tt('retryNow')
}

function groupRangeTitle(group: TaskIssueGroup): string {
  return (
    formatShortRange([group.firstFinishedAt, group.latest.finishedAt]) ??
    formatTime(group.latest.finishedAt)
  )
}

function taskUsageRoute(item: TaskHistoryItem) {
  if (item.id && item.id !== item.finishedAt) {
    return item.source === 'backfill'
      ? modelUsageRoute({ jobId: item.id })
      : modelUsageRoute({ dreamRunId: item.id })
  }
  return modelUsageRoute({
    tab: 'logs',
    kind: item.source === 'backfill' ? 'embedding' : 'chat_llm',
  })
}
</script>

<template>
  <section v-if="groups.length > 0" class="k-drawer-section" :aria-label="tt('issuesSectionAria')">
    <div class="section-head">
      <h3 class="section-title is-error">
        {{ tt('issuesHeading', { count: groups.length }) }}
      </h3>
    </div>

    <div class="issue-list">
      <article
        v-for="group in groups"
        :key="group.groupKey"
        class="issue-item"
        :class="{ 'is-partial': group.latest.outcome === 'partial' }"
      >
        <div class="issue-top flex min-w-0 items-center justify-between gap-2">
          <span class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span
              class="k-truncate text-[13px] font-semibold text-highlighted"
              :title="group.latest.title"
            >
              {{ group.latest.title }}
            </span>
            <span class="k-tag shrink-0" :class="outcomeTone(group.latest.outcome)">
              {{ outcomeTagText(group.latest) }}
            </span>
            <span
              v-if="group.count > 1"
              class="k-tag shrink-0 tabular-nums"
              :class="outcomeTone(group.latest.outcome)"
              :title="groupRangeTitle(group)"
            >
              {{ tt('repeatFailureCount', { count: group.count }) }}
            </span>
          </span>
          <time
            class="item-time"
            :datetime="group.latest.finishedAt"
            :title="formatTime(group.latest.finishedAt)"
          >
            {{ formatRelative(group.latest.finishedAt) }}
          </time>
        </div>

        <p class="issue-reason" :class="{ 'is-error': group.latest.outcome === 'failed' }">
          {{ group.latest.errorDetail || group.latest.summary }}
        </p>

        <div
          v-if="group.latest.outcome === 'partial' && group.latest.failedItems?.length"
          class="issue-ids"
        >
          <div
            v-for="fi in visibleFailedItems(group.latest)"
            :key="fi.shortId"
            class="issue-id-line"
          >
            <RouterLink
              :to="entryRoute(fi.shortId)"
              class="issue-id-link"
              :title="
                fi.title
                  ? t('organize.common.titleWithId', { title: fi.title, shortId: fi.shortId })
                  : fi.shortId
              "
              @click="emit('navigate')"
            >
              {{ fi.shortId }}
            </RouterLink>
            <span class="issue-id-reason">{{ fi.reason }}</span>
          </div>

          <UButton
            v-if="group.latest.failedItems.length > PARTIAL_FAILED_COLLAPSE_THRESHOLD"
            size="xs"
            color="neutral"
            variant="link"
            class="self-start p-0"
            @click="toggleFailedItemsExpand(group.latest.key)"
          >
            {{
              hiddenFailedCount(group.latest) > 0
                ? tt('expandRemainingFailed', { count: hiddenFailedCount(group.latest) })
                : tt('collapseDetails')
            }}
          </UButton>
        </div>

        <div class="issue-actions">
          <UButton
            size="xs"
            color="primary"
            variant="outline"
            :icon="icons.refresh"
            :loading="retryingKey === group.latest.key"
            :disabled="isRetryButtonDisabled(group.latest)"
            @click="emit('retry', group)"
          >
            {{ retryButtonLabel(group.latest) }}
          </UButton>
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            :icon="icons.barChart"
            :to="taskUsageRoute(group.latest)"
            @click="emit('navigate')"
          >
            {{ t('organize.popover.usageLink') }}
          </UButton>
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            :icon="icons.cancel"
            :disabled="retryingKey === group.latest.key"
            @click="emit('dismiss', group)"
          >
            {{ tt('dismiss') }}
          </UButton>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.section-title {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-text-highlighted);
}
.section-title.is-error {
  color: var(--ui-error);
}
.issue-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.issue-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-left: 2px solid var(--ui-error);
  background: var(--ui-bg-bright);
}
.issue-item.is-partial {
  border-left-color: var(--ui-warning);
}
.issue-reason {
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-text-muted);
  overflow-wrap: anywhere;
}
.issue-reason.is-error {
  color: var(--ui-error);
}
.issue-ids {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 35%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-warning) 7%, var(--ui-bg-bright));
  font-size: 12px;
}
.issue-id-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.issue-id-link {
  flex: none;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.issue-id-link:hover {
  color: var(--ui-error);
}
.issue-id-reason {
  min-width: 0;
  color: var(--ui-text-toned);
  overflow-wrap: anywhere;
}
.issue-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
}
.item-time {
  flex: none;
  font-size: 12px;
  color: var(--ui-text-dimmed);
  white-space: nowrap;
}
@media (pointer: coarse) {
  .issue-id-line {
    align-items: center;
  }
  .issue-id-link {
    display: inline-flex;
    align-items: center;
    min-height: 36px;
    padding-inline: 2px;
  }
}
</style>
