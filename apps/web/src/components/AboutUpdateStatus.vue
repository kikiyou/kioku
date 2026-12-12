<script setup lang="ts">
import type { UpdateCheckErrorCode, UpdateCheckResult } from '@kioku/contracts'
import { computed } from 'vue'

import { useI18n } from '../i18n'
import { icons } from '../icons'
import { formatRelative, formatTime } from '../time'

const EDGE_RELEASE_URL = 'https://github.com/lonelyman0108/kioku/releases/tag/edge'

const props = defineProps<{
  checking: boolean
  isDevChannel: boolean
  result: UpdateCheckResult | null
}>()

const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()

const edgeShortCommit = computed(() => props.result?.latestCommit?.slice(0, 7) ?? null)
const checkedAtRelative = computed(() => {
  const iso = props.result?.checkedAt
  if (!iso || Number.isNaN(Date.parse(iso))) return null
  return formatRelative(iso)
})

function errorText(code: UpdateCheckErrorCode | null): string {
  switch (code) {
    case 'timeout':
      return t('settings.about.errorTimeout')
    case 'rate_limited':
      return t('settings.about.errorRateLimited')
    case 'invalid_response':
      return t('settings.about.errorInvalidResponse')
    default:
      return t('settings.about.errorNetwork')
  }
}

function edgeAheadText(count: number): string {
  return count === 1
    ? t('settings.about.edgeAheadOne')
    : t('settings.about.edgeAheadMany', { count })
}
</script>

<template>
  <div v-if="checking" class="update-row">
    <UIcon :name="icons.loader" class="k-icon-13 animate-spin k-icon-muted" aria-hidden="true" />
    <span class="update-muted">{{ t('settings.about.checkingUpdate') }}</span>
  </div>

  <div v-else-if="result" class="update-row">
    <template v-if="result.status === 'error'">
      <span class="update-muted">{{ errorText(result.errorCode) }}</span>
      <UButton
        type="button"
        size="xs"
        color="neutral"
        variant="ghost"
        :icon="icons.refresh"
        @click="emit('retry')"
      >
        {{ t('common.retry') }}
      </UButton>
    </template>

    <template v-else>
      <template v-if="result.channel === 'dev'">
        <template v-if="result.status === 'update_available' && result.latestVersion">
          <span class="k-tag is-info font-mono">
            <span>{{
              t('settings.about.updateAvailable', { version: result.latestVersion })
            }}</span>
          </span>
          <a
            v-if="result.releaseUrl"
            :href="result.releaseUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="update-ext-link"
          >
            <span>{{ t('settings.about.viewReleaseNotes') }}</span>
            <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
          </a>
        </template>
        <template v-else>
          <span class="k-tag is-neutral">
            <span>{{ t('settings.about.devBuildTag') }}</span>
          </span>
          <template v-if="result.latestVersion">
            <span class="update-muted">{{ t('settings.about.latestRelease') }}</span>
            <a
              v-if="result.releaseUrl"
              :href="result.releaseUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="update-ext-link font-mono"
            >
              <span>{{ result.latestVersion }}</span>
              <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
            </a>
            <code v-else class="update-mono-muted font-mono">{{ result.latestVersion }}</code>
          </template>
        </template>

        <template v-if="edgeShortCommit">
          <span v-if="result.latestVersion" class="update-muted" aria-hidden="true">·</span>
          <span class="update-muted">{{ t('settings.about.latestEdge') }}</span>
          <a
            :href="EDGE_RELEASE_URL"
            target="_blank"
            rel="noopener noreferrer"
            class="update-ext-link font-mono"
          >
            <span>{{ edgeShortCommit }}</span>
            <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
          </a>
        </template>
      </template>

      <template v-else-if="result.channel === 'edge'">
        <template v-if="result.status === 'update_available'">
          <span class="k-tag is-info font-mono">
            <span>{{
              t('settings.about.edgeUpdateAvailable', { commit: edgeShortCommit ?? 'edge' })
            }}</span>
          </span>
          <span v-if="result.aheadBy" class="update-muted tabular-nums">
            {{ edgeAheadText(result.aheadBy) }}
          </span>
          <a
            v-if="result.compareUrl"
            :href="result.compareUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="update-ext-link"
          >
            <span>{{ t('settings.about.viewCompare') }}</span>
            <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
          </a>
          <a
            v-if="result.releaseUrl"
            :href="result.releaseUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="update-ext-link"
          >
            <span>{{ t('settings.about.viewEdgeRelease') }}</span>
            <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
          </a>
        </template>

        <template v-else-if="result.status === 'up_to_date'">
          <span class="update-status-ok">
            <UIcon
              :name="icons.checkCircle"
              class="k-icon-14 update-status-ok-icon"
              aria-hidden="true"
            />
            <span>{{ t('settings.about.upToDate') }}</span>
          </span>
        </template>

        <template v-else>
          <span v-if="result.status === 'ahead'" class="k-tag is-neutral">
            <span>{{ t('settings.about.aheadOfEdge') }}</span>
          </span>
          <template v-if="edgeShortCommit">
            <span class="update-muted">{{ t('settings.about.latestEdge') }}</span>
            <a
              v-if="result.releaseUrl"
              :href="result.releaseUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="update-ext-link font-mono"
            >
              <span>{{ edgeShortCommit }}</span>
              <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
            </a>
            <code v-else class="update-mono-muted font-mono">{{ edgeShortCommit }}</code>
          </template>
        </template>
      </template>

      <template v-else>
        <template v-if="result.status === 'update_available'">
          <span class="k-tag is-info font-mono">
            <span>{{
              t('settings.about.updateAvailable', { version: result.latestVersion ?? '' })
            }}</span>
          </span>
          <a
            v-if="result.releaseUrl"
            :href="result.releaseUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="update-ext-link"
          >
            <span>{{ t('settings.about.viewReleaseNotes') }}</span>
            <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
          </a>
        </template>

        <template v-else-if="result.status === 'up_to_date'">
          <span class="update-status-ok">
            <UIcon
              :name="icons.checkCircle"
              class="k-icon-14 update-status-ok-icon"
              aria-hidden="true"
            />
            <span>{{ t('settings.about.upToDate') }}</span>
          </span>
        </template>

        <template v-else>
          <span v-if="result.status === 'ahead'" class="k-tag is-neutral">
            <span>{{ t('settings.about.aheadOfRelease') }}</span>
          </span>
          <template v-if="result.latestVersion">
            <span class="update-muted">{{ t('settings.about.latestRelease') }}</span>
            <a
              v-if="result.releaseUrl"
              :href="result.releaseUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="update-ext-link font-mono"
            >
              <span>{{ result.latestVersion }}</span>
              <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
            </a>
            <code v-else class="update-mono-muted font-mono">{{ result.latestVersion }}</code>
          </template>
        </template>
      </template>

      <span v-if="checkedAtRelative" class="update-muted" :title="formatTime(result.checkedAt)">
        · {{ t('settings.about.checkedAt', { time: checkedAtRelative }) }}
      </span>
    </template>
  </div>

  <div v-else-if="isDevChannel" class="update-row">
    <span class="k-tag is-neutral">
      <span>{{ t('settings.about.devBuildTag') }}</span>
    </span>
    <span class="update-muted">{{ t('settings.about.devAutoCheckSkipped') }}</span>
  </div>

  <span v-else class="update-muted">{{ t('settings.about.notChecked') }}</span>
</template>

<style scoped>
.update-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
  min-height: 22px;
}
.update-status-ok {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-toned);
  white-space: nowrap;
}
.update-status-ok-icon {
  color: var(--ui-success);
}
.update-muted {
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-muted);
}
.update-mono-muted {
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-muted);
  overflow-wrap: anywhere;
}
.update-ext-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-toned);
  text-decoration: underline;
  text-decoration-color: var(--ui-border-accented);
  text-underline-offset: 3px;
}
.update-ext-link:hover {
  color: var(--ui-text-highlighted);
  text-decoration-color: var(--ui-rule);
}
</style>
