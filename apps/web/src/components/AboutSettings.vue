<script lang="ts">
export const SYSTEM_INFO_KEY = ['system-info'] as const

const REPOSITORY_URL = 'https://github.com/lonelyman0108/kioku'
const RELEASES_URL = 'https://github.com/lonelyman0108/kioku/releases'
</script>

<script setup lang="ts">
import {
  API_GENERATION,
  COMMIT_SHA,
  extensionDisplayName,
  formatBuildInfoText,
  formatByteSize,
  formatDiagnosticInfoText,
  LOCALE_NATIVE_NAMES,
  parseVersionDisplay,
  resolveUpdateChannel,
  type SystemInfoResponse,
  type UpdateCheckResult,
} from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'

import { ApiError, readFailure } from '../api/client'
import { api } from '../api/endpoints'
import { useCopy } from '../composables/useCopy'
import { useSession } from '../composables/useSession'
import { useI18n } from '../i18n'
import { icons } from '../icons'
import { formatRelative, formatTime } from '../time'
import { resolveVersionSummary } from '../versionMeta'
import AboutUpdateStatus from './AboutUpdateStatus.vue'
import SettingsPaneShell from './SettingsPaneShell.vue'
import PropertyList, { type Property } from './ui/PropertyList.vue'
import ReadFailureNote from './ui/ReadFailureNote.vue'
import SectionHeading from './ui/SectionHeading.vue'

const { me } = useSession()
const copy = useCopy()
const toast = useToast()
const queryClient = useQueryClient()
const { t, locale } = useI18n()

const systemQuery = useQuery({
  queryKey: SYSTEM_INFO_KEY,
  queryFn: () => api.systemInfo(),
  staleTime: 30_000,
  refetchOnMount: 'always',
})

const systemInfo = computed(() => systemQuery.data.value ?? null)

const buildSource = computed(() => {
  if (systemInfo.value) return systemInfo.value.build
  const m = me.data.value
  if (!m?.version?.trim()) return null
  return {
    version: m.version,
    commit: m.commit ?? null,
    builtAt: m.builtAt ?? null,
    api: API_GENERATION,
  }
})

const versionDisplay = computed(() => {
  const raw = buildSource.value?.version.trim()
  return raw ? parseVersionDisplay(raw, buildSource.value?.commit) : null
})

const versionSummary = computed(() =>
  versionDisplay.value?.primary ? resolveVersionSummary(versionDisplay.value) : null,
)

const aboutVersionBadge = computed<{ text: string; tone: 'warn' | 'neutral' } | null>(() => {
  const d = versionDisplay.value
  if (!d || !d.nonReleaseTag) return null
  if (d.aheadCount !== null && d.aheadCount > 0) {
    return {
      text: `${d.nonReleaseTag} · +${d.aheadCount}`,
      tone: d.nonReleaseTag === 'dirty' ? 'warn' : 'neutral',
    }
  }
  return {
    text: d.nonReleaseTag,
    tone: d.nonReleaseTag === 'dirty' ? 'warn' : 'neutral',
  }
})

const fullCommit = computed(() => {
  const raw = buildSource.value?.commit?.trim()
  return raw && COMMIT_SHA.test(raw) ? raw.toLowerCase() : null
})

const builtAtIso = computed(() => buildSource.value?.builtAt?.trim() || null)
const builtAtValid = computed(() => {
  const iso = builtAtIso.value
  return Boolean(iso && !Number.isNaN(Date.parse(iso)))
})
const builtAtText = computed(() => {
  const iso = builtAtIso.value
  if (!iso) return null
  return builtAtValid.value ? formatTime(iso) : iso
})
const builtAtRelative = computed(() => {
  const iso = builtAtIso.value
  return iso && builtAtValid.value ? formatRelative(iso) : null
})

const checkingUpdate = ref(false)
const savingAutoCheck = ref(false)
const localUpdateResult = ref<UpdateCheckResult | null>(null)
const mounted = ref(false)
const autoTriggered = ref(false)

// 若后台重新拉取到更新的检测快照，优先使用 checkedAt 更晚的结果
const updateResult = computed(() => {
  const local = localUpdateResult.value
  const remote = systemInfo.value?.updateCheck.lastResult ?? null
  if (!local) return remote
  if (!remote) return local
  const localMs = Date.parse(local.checkedAt)
  const remoteMs = Date.parse(remote.checkedAt)
  return Number.isFinite(remoteMs) && (!Number.isFinite(localMs) || remoteMs >= localMs)
    ? remote
    : local
})
const updateChannel = computed(
  () =>
    systemInfo.value?.updateCheck.channel ??
    (buildSource.value ? resolveUpdateChannel(buildSource.value.version) : 'stable'),
)
const isDevChannel = computed(() => updateChannel.value === 'dev')
const autoCheckEnabled = computed(() => systemInfo.value?.updateCheck.autoCheckEnabled ?? true)
const autoCheckDisabled = computed(() => savingAutoCheck.value || !systemInfo.value)
const autoCheckId = useId()
const isInlineUpToDate = computed(
  () =>
    !checkingUpdate.value &&
    Boolean(versionDisplay.value && versionSummary.value) &&
    updateResult.value?.channel !== 'dev' &&
    updateResult.value?.status === 'up_to_date',
)
const updateCheckedAtRelative = computed(() => {
  const iso = updateResult.value?.checkedAt
  if (!iso || Number.isNaN(Date.parse(iso))) return null
  return formatRelative(iso)
})
const propertyLabelWidth = computed(() =>
  locale.value === 'en' ? 'minmax(9.25rem, max-content)' : 'minmax(7.5rem, max-content)',
)

async function runUpdateCheck(force: boolean) {
  if (checkingUpdate.value) return
  autoTriggered.value = true
  checkingUpdate.value = true
  try {
    const res = await api.checkUpdate({ force })
    localUpdateResult.value = res
    queryClient.setQueryData<SystemInfoResponse | undefined>(SYSTEM_INFO_KEY, (prev) =>
      prev
        ? {
            ...prev,
            updateCheck: {
              ...prev.updateCheck,
              lastResult: res,
              stale: false,
            },
          }
        : prev,
    )
  } catch (err) {
    if (force) {
      toast.add({
        title: readFailure(err, t('common.networkFailed')),
        color: 'error',
      })
    }
  } finally {
    checkingUpdate.value = false
  }
}

async function toggleAutoCheck(next: boolean) {
  if (savingAutoCheck.value || !systemInfo.value || next === autoCheckEnabled.value) return
  savingAutoCheck.value = true
  try {
    const res = await api.saveUpdateCheckPreference({ enabled: next })
    queryClient.setQueryData<SystemInfoResponse | undefined>(SYSTEM_INFO_KEY, (prev) =>
      prev
        ? {
            ...prev,
            updateCheck: {
              ...prev.updateCheck,
              autoCheckEnabled: res.autoCheckEnabled,
            },
          }
        : prev,
    )
    toast.add({ title: t('settings.about.autoCheckSaved'), color: 'success' })
    if (
      res.autoCheckEnabled &&
      !isDevChannel.value &&
      (!updateResult.value || systemInfo.value?.updateCheck.stale !== false)
    ) {
      void runUpdateCheck(false)
    }
  } catch (err) {
    toast.add({
      title: err instanceof ApiError ? err.message : t('common.saveFailed'),
      color: 'error',
    })
  } finally {
    savingAutoCheck.value = false
  }
}

onMounted(() => {
  mounted.value = true
})

watch(
  [mounted, systemInfo],
  ([isMounted, info]) => {
    if (!isMounted || !info || autoTriggered.value) return
    if (
      info.updateCheck.channel !== 'dev' &&
      info.updateCheck.autoCheckEnabled &&
      info.updateCheck.stale
    ) {
      autoTriggered.value = true
      void runUpdateCheck(false)
    }
  },
  { immediate: true },
)

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 60) {
    return t('settings.about.uptimeLessThanMinute')
  }
  const totalMinutes = Math.floor(seconds / 60)
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) {
    return hours > 0
      ? t('settings.about.uptimeDaysHours', { days, hours })
      : t('settings.about.uptimeDays', { days })
  }
  if (hours > 0) {
    return minutes > 0
      ? t('settings.about.uptimeHoursMinutes', { hours, minutes })
      : t('settings.about.uptimeHours', { hours })
  }
  return t('settings.about.uptimeMinutes', { minutes })
}

const buildProperties = computed<Property[][]>(() => {
  const groups: Property[][] = [
    [{ key: 'currentVersion', label: t('settings.about.currentVersion') }],
    [{ key: 'builtAt', label: t('settings.about.builtAt') }],
    [{ key: 'apiGeneration', label: t('settings.about.apiGeneration') }],
  ]
  if (!isInlineUpToDate.value) {
    groups.push([{ key: 'updateStatus', label: t('settings.about.updateStatus') }])
  }
  return groups
})

const runtimeProperties = computed<Property[][]>(() => [
  [{ key: 'nodeRuntime', label: t('settings.about.nodeRuntime') }],
  [{ key: 'database', label: t('settings.about.database') }],
  [{ key: 'masterKey', label: t('settings.about.masterKey') }],
  [{ key: 'logAndLocale', label: t('settings.about.logAndLocale') }],
  [{ key: 'dataScale', label: t('settings.about.dataScale') }],
])

const projectProperties = computed<Property[][]>(() => [
  [{ key: 'license', label: t('settings.about.license'), value: 'Apache-2.0' }],
  [{ key: 'repository', label: t('settings.about.repository') }],
  [{ key: 'releases', label: t('settings.about.releases') }],
])

const commitCopied = ref(false)
const diagnosticCopied = ref(false)
let disposed = false
let commitCopyTimer: ReturnType<typeof setTimeout> | null = null
let diagnosticCopyTimer: ReturnType<typeof setTimeout> | null = null

onBeforeUnmount(() => {
  disposed = true
  if (commitCopyTimer) clearTimeout(commitCopyTimer)
  if (diagnosticCopyTimer) clearTimeout(diagnosticCopyTimer)
})

async function copyCommit() {
  const target = fullCommit.value ?? versionDisplay.value?.shortCommit
  if (!target) return
  const ok = await copy(target, { success: t('settings.about.commitCopied') })
  if (!ok || disposed) return
  commitCopied.value = true
  if (commitCopyTimer) clearTimeout(commitCopyTimer)
  commitCopyTimer = setTimeout(() => {
    commitCopied.value = false
    commitCopyTimer = null
  }, 1800)
}

async function copyDiagnosticInfo() {
  const text = systemInfo.value
    ? formatDiagnosticInfoText(systemInfo.value, locale.value)
    : buildSource.value
      ? formatBuildInfoText(buildSource.value, locale.value)
      : null
  if (!text) return
  const ok = await copy(text, { success: t('settings.about.diagnosticCopied') })
  if (!ok || disposed) return
  diagnosticCopied.value = true
  if (diagnosticCopyTimer) clearTimeout(diagnosticCopyTimer)
  diagnosticCopyTimer = setTimeout(() => {
    diagnosticCopied.value = false
    diagnosticCopyTimer = null
  }, 1800)
}
</script>

<template>
  <SettingsPaneShell :title="t('settings.about.title')" canvas-max="760px">
    <template #status>
      <span>{{ t('settings.about.subtitle') }}</span>
    </template>
    <template v-if="versionDisplay" #actions>
      <UButton
        type="button"
        size="sm"
        color="neutral"
        variant="outline"
        :icon="diagnosticCopied ? icons.check : icons.copy"
        class="shrink-0 whitespace-nowrap"
        @click="copyDiagnosticInfo"
      >
        {{
          diagnosticCopied
            ? t('settings.about.diagnosticCopied')
            : t('settings.about.copyDiagnostic')
        }}
      </UButton>
    </template>

    <section class="k-section">
      <SectionHeading :title="t('settings.about.buildSection')" :icon="icons.info" :level="2">
        <template v-if="versionDisplay" #actions>
          <div
            class="about-auto-toggle"
            :class="{ 'is-disabled': autoCheckDisabled }"
            :title="
              isDevChannel
                ? t('settings.about.autoCheckDevHint')
                : t('settings.about.autoCheckHint')
            "
          >
            <label :for="autoCheckId" class="about-auto-label">{{
              t('settings.about.autoCheck')
            }}</label>
            <USwitch
              :id="autoCheckId"
              :model-value="autoCheckEnabled"
              :disabled="autoCheckDisabled"
              size="sm"
              :aria-label="t('settings.about.autoCheck')"
              @update:model-value="toggleAutoCheck"
            />
          </div>
          <UButton
            type="button"
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.refresh"
            :loading="checkingUpdate"
            class="shrink-0 whitespace-nowrap"
            @click="runUpdateCheck(true)"
          >
            {{
              checkingUpdate ? t('settings.about.checkingUpdate') : t('settings.about.checkUpdate')
            }}
          </UButton>
        </template>
      </SectionHeading>
      <PropertyList
        :groups="buildProperties"
        density="compact"
        align="center"
        stack="wide"
        :label-width="propertyLabelWidth"
      >
        <template #currentVersion>
          <div v-if="versionDisplay && versionSummary" class="about-split-row">
            <div class="about-inline-row">
              <button
                v-if="versionSummary.identifier && versionSummary.identifierIsCommit"
                type="button"
                class="k-status-copy-id about-commit-copy"
                :title="
                  t('settings.about.copyCommitTitle', {
                    commit: fullCommit ?? versionSummary.identifier,
                  })
                "
                :aria-label="
                  t('settings.about.copyCommitTitle', {
                    commit: fullCommit ?? versionSummary.identifier,
                  })
                "
                @click="copyCommit"
              >
                <code class="k-status-id-code about-commit-code font-mono">{{
                  versionSummary.identifier
                }}</code>
                <UIcon
                  :name="commitCopied ? icons.check : icons.copy"
                  class="k-icon-13"
                  :class="commitCopied ? 'text-success' : 'about-copy-icon'"
                  aria-hidden="true"
                />
              </button>
              <code
                v-else-if="versionSummary.identifier"
                class="about-mono-strong font-mono"
                :title="versionDisplay.fullVersion"
              >
                {{ versionSummary.identifier }}
              </code>

              <span
                v-if="aboutVersionBadge"
                class="k-tag about-version-tag font-mono"
                :class="aboutVersionBadge.tone === 'warn' ? 'is-warn' : 'is-neutral'"
              >
                <span>{{ aboutVersionBadge.text }}</span>
              </span>

              <template v-if="!versionSummary.identifierIsCommit && versionDisplay.shortCommit">
                <span class="about-sep" aria-hidden="true">·</span>
                <button
                  type="button"
                  class="k-status-copy-id about-commit-copy"
                  :title="
                    t('settings.about.copyCommitTitle', {
                      commit: fullCommit ?? versionDisplay.shortCommit,
                    })
                  "
                  :aria-label="
                    t('settings.about.copyCommitTitle', {
                      commit: fullCommit ?? versionDisplay.shortCommit,
                    })
                  "
                  @click="copyCommit"
                >
                  <code class="k-status-id-code about-commit-code font-mono">{{
                    versionDisplay.shortCommit
                  }}</code>
                  <UIcon
                    :name="commitCopied ? icons.check : icons.copy"
                    class="k-icon-13"
                    :class="commitCopied ? 'text-success' : 'about-copy-icon'"
                    aria-hidden="true"
                  />
                </button>
              </template>

              <template v-if="isInlineUpToDate">
                <span class="about-sep" aria-hidden="true">·</span>
                <span class="about-status-inline">
                  <UIcon
                    :name="icons.checkCircle"
                    class="k-icon-14 about-status-ok-icon"
                    aria-hidden="true"
                  />
                  <span>{{ t('settings.about.upToDate') }}</span>
                </span>
              </template>
            </div>

            <span
              v-if="isInlineUpToDate && updateCheckedAtRelative && updateResult"
              class="about-muted-sub about-row-tail"
              :title="formatTime(updateResult.checkedAt)"
            >
              {{ t('settings.about.checkedAt', { time: updateCheckedAtRelative }) }}
            </span>
          </div>
          <span v-else class="text-muted">—</span>
        </template>

        <template #builtAt>
          <div v-if="builtAtIso && builtAtText" class="about-inline-row">
            <time class="about-val-strong" :datetime="builtAtIso" :title="builtAtIso">{{
              builtAtText
            }}</time>
            <template v-if="builtAtRelative">
              <span class="about-sep" aria-hidden="true">·</span>
              <span class="about-muted-sub">{{ builtAtRelative }}</span>
            </template>
          </div>
          <span v-else class="text-muted">—</span>
        </template>

        <template #apiGeneration>
          <code class="about-mono-strong font-mono"
            >API v{{ buildSource?.api ?? API_GENERATION }}</code
          >
        </template>

        <template #updateStatus>
          <AboutUpdateStatus
            :checking="checkingUpdate"
            :is-dev-channel="isDevChannel"
            :result="updateResult"
            @retry="runUpdateCheck(true)"
          />
        </template>
      </PropertyList>
    </section>

    <section class="k-section">
      <SectionHeading
        :title="t('settings.about.runtimeSection')"
        :icon="icons.database"
        :level="2"
      />
      <ReadFailureNote v-if="systemQuery.isError.value" :query="systemQuery" />
      <div v-if="systemQuery.isPending.value" class="space-y-2">
        <USkeleton v-for="n in 4" :key="n" class="h-7 w-full" />
      </div>
      <PropertyList
        v-else-if="systemInfo"
        :groups="runtimeProperties"
        density="compact"
        align="center"
        stack="wide"
        :label-width="propertyLabelWidth"
      >
        <template #nodeRuntime>
          <div class="about-inline-row">
            <span class="about-val-strong">Node.js {{ systemInfo.runtime.nodeVersion }}</span>
            <span class="about-sep" aria-hidden="true">·</span>
            <span class="about-muted-sub">
              {{
                t('settings.about.uptime', {
                  duration: formatUptime(systemInfo.runtime.uptimeSeconds),
                })
              }}
            </span>
          </div>
        </template>

        <template #database>
          <div class="about-inline-row">
            <span class="about-val-strong">
              PostgreSQL {{ systemInfo.database.version ?? t('common.unknown') }}
            </span>
            <span
              v-for="ext in systemInfo.database.extensions"
              :key="ext.name"
              class="k-tag font-mono"
              :class="ext.installed ? 'about-ext-ok' : 'is-err'"
            >
              <UIcon
                v-if="ext.installed"
                :name="icons.check"
                class="k-icon-12 about-status-ok-icon"
                aria-hidden="true"
              />
              <span>{{
                ext.installed
                  ? ext.version
                    ? `${extensionDisplayName(ext.name)} ${ext.version}`
                    : extensionDisplayName(ext.name)
                  : `${extensionDisplayName(ext.name)} ${t('settings.about.extensionMissing')}`
              }}</span>
            </span>
          </div>
        </template>

        <template #masterKey>
          <div class="about-inline-row">
            <template v-if="systemInfo.masterKey.configured">
              <code
                v-if="systemInfo.masterKey.keyId"
                class="about-mono-strong font-mono"
                :title="t('settings.about.masterKeyIdTitle')"
              >
                {{ systemInfo.masterKey.keyId }}
              </code>
              <span v-if="systemInfo.masterKey.keyId" class="about-sep" aria-hidden="true">·</span>
              <span class="about-status-inline">
                <UIcon
                  :name="icons.checkCircle"
                  class="k-icon-14 about-status-ok-icon"
                  aria-hidden="true"
                />
                <span>{{ t('settings.about.masterKeyConfigured') }}</span>
              </span>
            </template>
            <span v-else class="about-status-inline is-warn">
              <UIcon
                :name="icons.warning"
                class="k-icon-14 about-status-warn-icon"
                aria-hidden="true"
              />
              <span>{{ t('settings.about.masterKeyUnconfigured') }}</span>
            </span>
          </div>
        </template>

        <template #logAndLocale>
          <div class="about-inline-row">
            <code class="about-mono-strong font-mono">{{ systemInfo.runtime.logLevel }}</code>
            <span class="about-sep" aria-hidden="true">·</span>
            <span class="about-val-strong">{{
              LOCALE_NATIVE_NAMES[systemInfo.runtime.locale]
            }}</span>
            <span class="about-mono-muted font-mono">({{ systemInfo.runtime.locale }})</span>
          </div>
        </template>

        <template #dataScale>
          <div class="about-inline-row tabular-nums">
            <span class="about-val-strong">{{
              t('settings.about.entriesCount', { count: systemInfo.counts.entries })
            }}</span>
            <span class="about-sep" aria-hidden="true">·</span>
            <span class="about-val-strong">{{
              t('settings.about.episodesCount', { count: systemInfo.counts.episodes })
            }}</span>
            <span class="about-sep" aria-hidden="true">·</span>
            <span class="about-val-strong">{{
              t('settings.about.credentialsCount', { count: systemInfo.counts.credentials })
            }}</span>
            <template v-if="systemInfo.database.sizeBytes !== null">
              <span class="about-sep" aria-hidden="true">·</span>
              <span class="about-muted-sub">{{
                formatByteSize(systemInfo.database.sizeBytes)
              }}</span>
            </template>
          </div>
        </template>
      </PropertyList>
    </section>

    <section class="k-section">
      <SectionHeading
        :title="t('settings.about.projectSection')"
        :icon="icons.bookOpen"
        :level="2"
      />
      <PropertyList
        :groups="projectProperties"
        density="compact"
        align="center"
        stack="wide"
        :label-width="propertyLabelWidth"
      >
        <template #repository>
          <a
            :href="REPOSITORY_URL"
            target="_blank"
            rel="noopener noreferrer"
            class="about-ext-link"
          >
            <span>github.com/lonelyman0108/kioku</span>
            <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
          </a>
        </template>

        <template #releases>
          <a :href="RELEASES_URL" target="_blank" rel="noopener noreferrer" class="about-ext-link">
            <span>GitHub Releases</span>
            <UIcon :name="icons.promote" class="k-icon-12" aria-hidden="true" />
          </a>
        </template>
      </PropertyList>
    </section>
  </SettingsPaneShell>
</template>

<style scoped>
.about-auto-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-inline-end: 4px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-text-muted);
  white-space: nowrap;
}
.about-auto-label {
  cursor: pointer;
}
.about-auto-toggle:not(.is-disabled):hover {
  color: var(--ui-text);
}
.about-auto-toggle.is-disabled .about-auto-label {
  cursor: not-allowed;
  opacity: 0.6;
}
.about-split-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  min-width: 0;
}
.about-inline-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
  min-height: 22px;
}
.about-mono-strong {
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-highlighted);
  overflow-wrap: anywhere;
}
.about-mono-muted {
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-muted);
  overflow-wrap: anywhere;
}
.about-val-strong {
  font-size: 14px;
  line-height: 22px;
  color: var(--ui-text-highlighted);
}
.about-muted-sub {
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-muted);
}
.about-sep {
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-dimmed);
}
.about-row-tail {
  white-space: nowrap;
}
.about-version-tag {
  flex: none;
  min-height: 20px;
  padding: 0 5px;
  line-height: 1.25;
}
.about-ext-ok {
  border-color: var(--ui-border-accented);
  background: var(--ui-bg-muted);
  color: var(--ui-text-toned);
}
.about-status-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  line-height: 22px;
  color: var(--ui-text-toned);
  white-space: nowrap;
}
.about-status-inline.is-warn {
  color: var(--ui-warning);
}
.about-status-ok-icon {
  color: var(--ui-success);
}
.about-status-warn-icon {
  color: var(--ui-warning);
}
.about-commit-copy {
  color: var(--ui-text-highlighted);
}
@media (max-width: 767.98px), (pointer: coarse) {
  .about-commit-copy {
    padding-inline-start: 0;
  }
}
.about-commit-code {
  font-size: 13px;
}
.about-copy-icon {
  color: var(--ui-text-muted);
}
.about-commit-copy:hover .about-copy-icon {
  color: var(--ui-text-highlighted);
}
.about-ext-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 14px;
  line-height: 22px;
  color: var(--ui-text-toned);
  text-decoration: underline;
  text-decoration-color: var(--ui-border-accented);
  text-underline-offset: 3px;
}
.about-ext-link:hover {
  color: var(--ui-text-highlighted);
  text-decoration-color: var(--ui-rule);
}
</style>
