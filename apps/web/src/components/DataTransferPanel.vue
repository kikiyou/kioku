<script lang="ts">
import type { ImportConflictStrategy, ImportPreviewResponse } from '@kioku/contracts'

export type TransferPreviewItem = ImportPreviewResponse['items'][number]
export type TransferPreviewFilter = 'all' | 'importable' | 'issues'

export function isSafeBulkImportable(
  item: Pick<TransferPreviewItem, 'skippedReason' | 'conflict'>,
): boolean {
  return item.skippedReason === null && item.conflict !== 'same_title_exists'
}

export function filterTransferPreviewItems(
  items: readonly TransferPreviewItem[],
  filter: TransferPreviewFilter,
  conflictStrategy: ImportConflictStrategy,
  excludedKeys: ReadonlySet<string>,
): TransferPreviewItem[] {
  if (filter === 'all') return [...items]
  if (filter === 'issues') {
    return items.filter((i) => i.skippedReason !== null || i.conflict !== 'none')
  }
  return items.filter((i) => {
    if (i.skippedReason !== null) return false
    if (i.conflict === 'short_id_exists' && conflictStrategy === 'skip') return false
    if (i.conflict === 'same_title_exists' && excludedKeys.has(i.key)) return false
    return true
  })
}

export function applyBulkTransferSelection(
  visibleItems: readonly Pick<TransferPreviewItem, 'key' | 'skippedReason' | 'conflict'>[],
  excludedKeys: ReadonlySet<string>,
  select: boolean,
): Set<string> {
  const next = new Set(excludedKeys)
  for (const item of visibleItems) {
    if (!select) {
      next.add(item.key)
    } else if (isSafeBulkImportable(item)) {
      next.delete(item.key)
    }
  }
  return next
}
</script>

<script setup lang="ts">
import {
  effectiveBootMode,
  type ImportSource,
  type KiokuExportBundle,
  type LoreBackupUpload,
} from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { useQueryClient } from '@tanstack/vue-query'
import { computed, ref, watch, type Ref } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { useSession } from '../composables/useSession'
import { t } from '../i18n'
import type { zhCNSettingsTransferMessages } from '../i18n/messages/zh-CN/settings/transfer'
import { icons } from '../icons'
import { bootModeLabels, envDisplayName } from '../labels'
import { runtimeName } from '../runtimes'
import { formatTime } from '../time'
import {
  readKiokuBackupFile,
  readLoreBackupFile,
  tokenInClear,
  TransferFileError,
} from '../transfer'
import SegmentedChoice from './SegmentedChoice.vue'
import SettingsPaneShell from './SettingsPaneShell.vue'
import TransferCredentialPreviewList from './TransferCredentialPreviewList.vue'
import TransferExportSection from './TransferExportSection.vue'
import NoteLine from './ui/NoteLine.vue'
import PasswordInput from './ui/PasswordInput.vue'
import SectionHeading from './ui/SectionHeading.vue'
import TopicTagList from './ui/TopicTagList.vue'

type TransferKey = keyof typeof zhCNSettingsTransferMessages extends `settings.transfer.${infer K}`
  ? K
  : never
const tt = (key: TransferKey, params?: Record<string, string | number>) =>
  t(`settings.transfer.${key}`, params)

const dirtyModel = defineModel<boolean>('dirty', { default: false })
const toast = useToast()
const queryClient = useQueryClient()
const { me } = useSession()

const hasMasterKey = computed(() => Boolean(me.data.value?.hasMasterKey))
const credentialsEnabled = computed(() => me.data.value?.features?.credentials ?? true)

// ---- 两步导入状态 ----

type ImportTab = 'kioku' | 'lore'
type LoreMode = 'file' | 'url'

const importTab = ref<ImportTab>('kioku')
const loreMode = ref<LoreMode>('file')

const kiokuFileInput = ref<HTMLInputElement | null>(null)
const kiokuFileName = ref<string | null>(null)
const kiokuBundle = ref<KiokuExportBundle | null>(null)
const kiokuHasEncryptedCreds = ref(false)
const importIncludeCreds = ref(true)
const importPassphrase = ref('')
const showImportPassphrase = ref(false)
const kiokuDragOver = ref(false)

const loreFileInput = ref<HTMLInputElement | null>(null)
const loreFileName = ref<string | null>(null)
const loreBackup = ref<LoreBackupUpload | null>(null)
const LORE_URL_EXAMPLE = 'http://127.0.0.1:18901'
const loreUrl = ref('')
const loreToken = ref('')
const showLoreToken = ref(false)
const loreDragOver = ref(false)

const fileError = ref<string | null>(null)
const previewBusy = ref(false)
const previewError = ref<string | null>(null)
const preview = ref<ImportPreviewResponse | null>(null)
const activeSource = ref<ImportSource | null>(null)

const conflictStrategy = ref<ImportConflictStrategy>('skip')
const previewFilter = ref<TransferPreviewFilter>('all')
const excludedKeys = ref<Set<string>>(new Set())
const excludedCreds = ref<Set<string>>(new Set())
const applyBusy = ref(false)
const applyError = ref<string | null>(null)

watch(
  () => preview.value !== null,
  (hasPreview) => {
    dirtyModel.value = hasPreview
  },
  { immediate: true },
)

const clearTextTokenWarning = computed(
  () => importTab.value === 'lore' && loreMode.value === 'url' && tokenInClear(loreUrl.value),
)

function clearPreview() {
  preview.value = null
  activeSource.value = null
  previewError.value = null
  applyError.value = null
  excludedKeys.value = new Set()
  excludedCreds.value = new Set()
  conflictStrategy.value = 'skip'
  previewFilter.value = 'all'
}

watch([importTab, loreMode], () => {
  fileError.value = null
  kiokuDragOver.value = false
  loreDragOver.value = false
  showImportPassphrase.value = false
  showLoreToken.value = false
  clearPreview()
})

watch(credentialsEnabled, (enabled) => {
  if (!enabled) {
    importIncludeCreds.value = false
    importPassphrase.value = ''
    showImportPassphrase.value = false
  }
})

async function loadKiokuFile(file: File) {
  fileError.value = null
  clearPreview()
  try {
    const parsed = await readKiokuBackupFile(file)
    kiokuBundle.value = parsed.bundle
    kiokuFileName.value = file.name
    kiokuHasEncryptedCreds.value = parsed.hasEncryptedCredentials
    importIncludeCreds.value =
      parsed.hasEncryptedCredentials && hasMasterKey.value && credentialsEnabled.value
    importPassphrase.value = ''
    showImportPassphrase.value = false
  } catch (err) {
    kiokuBundle.value = null
    kiokuFileName.value = null
    kiokuHasEncryptedCreds.value = false
    fileError.value = err instanceof TransferFileError ? err.message : tt('readFileFailed')
  }
}

async function loadLoreFile(file: File) {
  fileError.value = null
  clearPreview()
  try {
    loreBackup.value = await readLoreBackupFile(file)
    loreFileName.value = file.name
  } catch (err) {
    loreBackup.value = null
    loreFileName.value = null
    fileError.value = err instanceof TransferFileError ? err.message : tt('readFileFailed')
  }
}

async function onFileChange(target: 'kioku' | 'lore', event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  try {
    if (file) await (target === 'kioku' ? loadKiokuFile(file) : loadLoreFile(file))
    else {
      fileError.value = null
      clearPreview()
    }
  } finally {
    input.value = ''
  }
}

const setDrag = (target: 'kioku' | 'lore', active: boolean) => {
  if (target === 'kioku') kiokuDragOver.value = active
  else loreDragOver.value = active
}

function onFileDragEnter(target: 'kioku' | 'lore') {
  if (!previewBusy.value) setDrag(target, true)
}

function onFileDragOver(target: 'kioku' | 'lore', event: DragEvent) {
  if (previewBusy.value) return
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  setDrag(target, true)
}

function onFileDragLeave(target: 'kioku' | 'lore', event: DragEvent) {
  const current = event.currentTarget as HTMLElement | null
  const next = event.relatedTarget as Node | null
  if (current && next && current.contains(next)) return
  setDrag(target, false)
}

async function onFileDrop(target: 'kioku' | 'lore', event: DragEvent) {
  setDrag(target, false)
  const file = !previewBusy.value ? event.dataTransfer?.files?.[0] : undefined
  if (file) await (target === 'kioku' ? loadKiokuFile(file) : loadLoreFile(file))
}

const canPreview = computed(() => {
  if (previewBusy.value || applyBusy.value) return false
  if (importTab.value === 'kioku') {
    if (!kiokuBundle.value) return false
    if (credentialsEnabled.value && kiokuHasEncryptedCreds.value && importIncludeCreds.value) {
      return hasMasterKey.value && importPassphrase.value.length > 0
    }
    return true
  }
  if (loreMode.value === 'file') return loreBackup.value !== null
  return loreUrl.value.trim().length > 0
})

function buildImportSource(): ImportSource | null {
  if (importTab.value === 'kioku') {
    if (!kiokuBundle.value) return null
    const wantCreds =
      credentialsEnabled.value && kiokuHasEncryptedCreds.value && importIncludeCreds.value
    return {
      kind: 'kioku',
      bundle: kiokuBundle.value,
      includeCredentials: wantCreds,
      ...(wantCreds ? { passphrase: importPassphrase.value } : {}),
    }
  }
  if (loreMode.value === 'file') {
    if (!loreBackup.value) return null
    return { kind: 'lore-file', backup: loreBackup.value }
  }
  return {
    kind: 'lore-url',
    url: loreUrl.value.trim(),
    token: loreToken.value,
  }
}

async function runPreview() {
  const source = buildImportSource()
  if (!source || !canPreview.value) return
  previewBusy.value = true
  previewError.value = null
  applyError.value = null
  try {
    const res = await api.previewImport({ source })
    preview.value = res
    activeSource.value = source
    conflictStrategy.value = 'skip'
    // 跳过项与默认同名重复项不做强制剔除；同名已存在的 Lore 节点默认取消勾选以防误重导
    const initialExcluded = new Set<string>()
    for (const item of res.items) {
      if (item.skippedReason !== null || item.conflict === 'same_title_exists') {
        initialExcluded.add(item.key)
      }
    }
    excludedKeys.value = initialExcluded
    excludedCreds.value = new Set(res.credentials.filter((c) => c.exists).map((c) => c.slug))
  } catch (err) {
    previewError.value = err instanceof ApiError ? err.message : tt('previewFailed')
  } finally {
    previewBusy.value = false
  }
}

const hasShortIdConflicts = computed(
  () => preview.value?.items.some((i) => i.conflict === 'short_id_exists') ?? false,
)

const toggleSet = (target: Ref<Set<string>>, key: string) => {
  const next = new Set(target.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  target.value = next
}
const itemChecked = (key: string) => !excludedKeys.value.has(key)
const toggleItem = (key: string) => toggleSet(excludedKeys, key)
const credChecked = (slug: string) => !excludedCreds.value.has(slug)
const toggleCred = (slug: string) => toggleSet(excludedCreds, slug)

const filteredPreviewItems = computed(() =>
  filterTransferPreviewItems(
    preview.value?.items ?? [],
    previewFilter.value,
    conflictStrategy.value,
    excludedKeys.value,
  ),
)

const visibleSelectableItems = computed(() =>
  filteredPreviewItems.value.filter(isSafeBulkImportable),
)

const selectedVisibleCount = computed(
  () => visibleSelectableItems.value.filter((i) => !excludedKeys.value.has(i.key)).length,
)

const hasCheckedVisibleItem = computed(() =>
  filteredPreviewItems.value.some(
    (i) => i.skippedReason === null && !excludedKeys.value.has(i.key),
  ),
)

const itemsHeaderCheckState = computed<boolean | 'indeterminate'>(() => {
  const total = visibleSelectableItems.value.length
  if (total === 0 || selectedVisibleCount.value === 0) return false
  if (selectedVisibleCount.value === total) return true
  return 'indeterminate'
})

function onHeaderSelectAllChange(val: boolean | 'indeterminate') {
  toggleAllItems(val === true)
}

function toggleAllItems(select: boolean) {
  if (!preview.value) return
  excludedKeys.value = applyBulkTransferSelection(
    filteredPreviewItems.value,
    excludedKeys.value,
    select,
  )
}

const willImportEntriesCount = computed(() => {
  if (!preview.value) return 0
  let count = 0
  for (const item of preview.value.items) {
    if (item.skippedReason !== null || excludedKeys.value.has(item.key)) continue
    if (item.conflict === 'short_id_exists' && conflictStrategy.value === 'skip') continue
    count++
  }
  return count
})

const willImportCredsCount = computed(() => {
  if (!preview.value) return 0
  return preview.value.credentials.filter((c) => !c.exists && !excludedCreds.value.has(c.slug))
    .length
})

const canApply = computed(
  () =>
    !applyBusy.value &&
    activeSource.value !== null &&
    (willImportEntriesCount.value > 0 || willImportCredsCount.value > 0),
)

async function runApply() {
  if (!canApply.value || !activeSource.value) return
  applyBusy.value = true
  applyError.value = null
  try {
    const res = await api.applyImport({
      source: activeSource.value,
      conflictStrategy: conflictStrategy.value,
      excludeKeys: [...excludedKeys.value],
      excludeCredentialSlugs: [...excludedCreds.value],
    })
    const parts: string[] = [tt('resultEntries', { count: res.createdEntries })]
    if (res.reallocatedEntries > 0)
      parts.push(tt('resultReallocated', { count: res.reallocatedEntries }))
    if (res.createdCredentials > 0)
      parts.push(tt('resultCredentials', { count: res.createdCredentials }))
    const skipped = res.skippedEntries + res.skippedCredentials
    if (skipped > 0) parts.push(tt('resultSkipped', { count: skipped }))
    toast.add({ title: parts.join(tt('listSeparator')), color: 'success' })
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['entries'] }),
      ...(credentialsEnabled.value
        ? [queryClient.invalidateQueries({ queryKey: ['credentials'] })]
        : []),
    ])
    // 清理口令、令牌与已上传文件缓冲
    importPassphrase.value = ''
    showImportPassphrase.value = false
    loreToken.value = ''
    showLoreToken.value = false
    kiokuBundle.value = null
    kiokuFileName.value = null
    kiokuHasEncryptedCreds.value = false
    loreBackup.value = null
    loreFileName.value = null
    clearPreview()
  } catch (err) {
    applyError.value = err instanceof ApiError ? err.message : tt('applyFailed')
  } finally {
    applyBusy.value = false
  }
}

const choice = <T extends string>(
  value: T,
  key: TransferKey,
  icon: string,
  disabled?: boolean,
  params?: Record<string, string | number>,
) => ({ value, label: tt(key, params), icon, ...(disabled === undefined ? {} : { disabled }) })

const sourceTabOptions = computed(() => {
  const off = previewBusy.value || applyBusy.value
  return [
    choice('kioku', 'sourceKioku', icons.database, off),
    choice('lore', 'sourceLore', icons.externalImport, off),
  ]
})
const loreModeOptions = computed(() => [
  choice('file', 'loreModeFile', icons.upload, previewBusy.value),
  choice('url', 'loreModeUrl', icons.globe, previewBusy.value),
])
const conflictOptions = computed(() => [
  choice('skip', 'conflictSkip', icons.skip, applyBusy.value),
  choice('reallocate', 'conflictReallocate', icons.links, applyBusy.value),
])

const previewIssueCount = computed(
  () =>
    preview.value?.items.filter((i) => i.skippedReason !== null || i.conflict !== 'none').length ??
    0,
)
const importableFilterCount = computed(
  () =>
    filterTransferPreviewItems(
      preview.value?.items ?? [],
      'importable',
      conflictStrategy.value,
      excludedKeys.value,
    ).length,
)

const previewFilterOptions = computed(() => [
  choice('all', 'filterAll', icons.layers, undefined, { count: preview.value?.items.length ?? 0 }),
  choice('importable', 'filterImportable', icons.check, undefined, {
    count: importableFilterCount.value,
  }),
  choice('issues', 'filterIssues', icons.warning, undefined, { count: previewIssueCount.value }),
])

const applyButtonLabel = computed(() =>
  willImportCredsCount.value > 0
    ? tt('applyButtonWithCreds', {
        entries: willImportEntriesCount.value,
        creds: willImportCredsCount.value,
      })
    : tt('applyButton', { entries: willImportEntriesCount.value }),
)

const shortIdConflictTag = computed(() =>
  tt(conflictStrategy.value === 'skip' ? 'conflictShortIdSkip' : 'conflictShortIdReallocate'),
)
const secretHintText = (labels: readonly string[]) =>
  tt('secretHint', { labels: labels.join(tt('inlineSeparator')) })
const previewScopeItems = (item: TransferPreviewItem): string[] => [
  ...item.projects.map((name) => tt('tagProject', { name })),
  ...item.envs.map((e) => tt('tagEnv', { name: envDisplayName(e) })),
  ...item.realms.map((name) => tt('tagRealm', { name })),
  ...item.runtimes.map((rt) => tt('tagRuntime', { name: runtimeName(rt) })),
]
const kiokuFileSub = computed(() =>
  kiokuBundle.value
    ? tt(kiokuHasEncryptedCreds.value ? 'kiokuFileSummaryWithCreds' : 'kiokuFileSummary', {
        count: kiokuBundle.value.entries.length,
      })
    : '',
)
const previewSummaryStats = computed(() => {
  const p = preview.value
  if (!p) return []
  return [
    tt('summaryTotal', { count: p.summary.total }),
    tt('summaryImportable', { count: willImportEntriesCount.value }),
    ...(p.summary.conflicts > 0 ? [tt('summaryConflicts', { count: p.summary.conflicts })] : []),
    ...(p.summary.skipped > 0 ? [tt('summarySkipped', { count: p.summary.skipped })] : []),
    ...(p.credentialsDecrypted
      ? [
          tt('summaryCredentials', {
            selected: willImportCredsCount.value,
            total: p.summary.credentialTotal,
          }),
        ]
      : []),
  ]
})
</script>

<template>
  <SettingsPaneShell :title="tt('title')" stack-class="gap-7">
    <template #status>
      <span>{{ tt(credentialsEnabled ? 'status' : 'statusNoCreds') }}</span>
    </template>

    <template v-if="preview" #actions>
      <UButton
        size="sm"
        color="neutral"
        variant="outline"
        :icon="icons.chevronLeft"
        :disabled="applyBusy"
        class="shrink-0 whitespace-nowrap"
        @click="clearPreview"
      >
        {{ tt('reselectSource') }}
      </UButton>
    </template>

    <TransferExportSection
      :has-master-key="hasMasterKey"
      :credentials-enabled="credentialsEnabled"
    />

    <!-- 导入数据（两步：选择来源 -> 预览与勾选确认） -->
    <section class="k-section">
      <SectionHeading :title="tt('importSection')" :icon="icons.fileUp" :level="2">
        <template #actions>
          <SegmentedChoice
            v-model="importTab"
            :items="sourceTabOptions"
            :label="tt('importSourceAria')"
            compact
          />
        </template>
      </SectionHeading>
      <p class="section-lead">{{ tt('importLead') }}</p>

      <!-- 步骤 1：选择来源 -->
      <template v-if="!preview">
        <div v-if="importTab === 'kioku'" class="space-y-4">
          <input
            ref="kiokuFileInput"
            type="file"
            accept=".json,application/json"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
            @change="onFileChange('kioku', $event)"
          />
          <button
            type="button"
            class="file-drop-btn"
            :class="{ 'is-dragging': kiokuDragOver }"
            :disabled="previewBusy"
            @click="kiokuFileInput?.click()"
            @dragenter.prevent="onFileDragEnter('kioku')"
            @dragover.prevent="onFileDragOver('kioku', $event)"
            @dragleave="onFileDragLeave('kioku', $event)"
            @drop.prevent="onFileDrop('kioku', $event)"
          >
            <UIcon :name="icons.upload" class="file-drop-icon" aria-hidden="true" />
            <span class="file-drop-title" :title="kiokuFileName || undefined">
              {{
                kiokuFileName ? tt('selectedFile', { name: kiokuFileName }) : tt('dropKiokuFile')
              }}
            </span>
            <span v-if="kiokuBundle" class="file-drop-sub">{{ kiokuFileSub }}</span>
          </button>

          <div
            v-if="credentialsEnabled && kiokuHasEncryptedCreds"
            class="space-y-3 border-t border-default pt-3"
          >
            <USwitch
              v-model="importIncludeCreds"
              :disabled="!hasMasterKey || previewBusy"
              :label="tt('importIncludeCreds')"
            />
            <p v-if="!hasMasterKey" class="text-xs text-muted">
              {{ tt('noMasterKeyImport') }}
            </p>
            <UFormField
              v-if="importIncludeCreds && hasMasterKey"
              :label="tt('importPassphraseLabel')"
              class="max-w-md"
            >
              <PasswordInput
                v-model="importPassphrase"
                v-model:visible="showImportPassphrase"
                autocomplete="off"
                :placeholder="tt('importPassphrasePlaceholder')"
                :show-label="tt('showImportPassphrase')"
                :hide-label="tt('hideImportPassphrase')"
              />
            </UFormField>
          </div>
        </div>

        <!-- 外部导入 · Lore -->
        <div v-else class="space-y-4">
          <div>
            <SegmentedChoice
              v-model="loreMode"
              :items="loreModeOptions"
              :label="tt('loreModeAria')"
              compact
            />
          </div>

          <div v-if="loreMode === 'file'" class="space-y-2">
            <input
              ref="loreFileInput"
              type="file"
              accept=".json,application/json"
              tabindex="-1"
              aria-hidden="true"
              class="sr-only"
              @change="onFileChange('lore', $event)"
            />
            <button
              type="button"
              class="file-drop-btn"
              :class="{ 'is-dragging': loreDragOver }"
              :disabled="previewBusy"
              @click="loreFileInput?.click()"
              @dragenter.prevent="onFileDragEnter('lore')"
              @dragover.prevent="onFileDragOver('lore', $event)"
              @dragleave="onFileDragLeave('lore', $event)"
              @drop.prevent="onFileDrop('lore', $event)"
            >
              <UIcon :name="icons.upload" class="file-drop-icon" aria-hidden="true" />
              <span class="file-drop-title" :title="loreFileName || undefined">
                {{ loreFileName ? tt('selectedFile', { name: loreFileName }) : tt('dropLoreFile') }}
              </span>
              <span class="file-drop-sub">{{ tt('loreFileHint') }}</span>
            </button>
          </div>

          <div v-else class="space-y-3">
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField
                :label="tt('loreUrlLabel')"
                :help="tt('loreUrlHelp', { example: LORE_URL_EXAMPLE })"
              >
                <UInput
                  v-model="loreUrl"
                  :placeholder="LORE_URL_EXAMPLE"
                  autocomplete="off"
                  class="w-full font-mono"
                />
              </UFormField>
              <UFormField :label="tt('loreTokenLabel')" :help="tt('loreTokenHelp')">
                <PasswordInput
                  v-model="loreToken"
                  v-model:visible="showLoreToken"
                  :placeholder="tt('loreTokenPlaceholder')"
                  autocomplete="off"
                  mono
                  :show-label="tt('showToken')"
                  :hide-label="tt('hideToken')"
                />
              </UFormField>
            </div>
            <NoteLine v-if="clearTextTokenWarning" tone="warning" flush>
              {{ tt('clearTextTokenWarning') }}
            </NoteLine>
          </div>
        </div>

        <p v-if="fileError || previewError" class="text-sm text-error" role="alert">
          {{ fileError ?? previewError }}
        </p>

        <div>
          <UButton
            size="sm"
            :icon="importTab === 'lore' && loreMode === 'url' ? icons.globe : icons.search"
            :loading="previewBusy"
            :disabled="!canPreview"
            @click="runPreview"
          >
            {{ tt('previewBtn') }}
          </UButton>
        </div>
      </template>

      <!-- 步骤 2：预览清单与勾选确认 -->
      <template v-else-if="preview">
        <div class="summary-bar">
          <span>
            {{ tt('summarySource')
            }}<strong>{{ preview.sourceKind === 'lore' ? 'Lore' : tt('sourceKioku') }}</strong>
          </span>
          <span v-if="preview.exportedAt">{{
            tt('summaryExportedAt', { time: formatTime(preview.exportedAt) })
          }}</span>
          <span v-for="stat in previewSummaryStats" :key="stat" class="tabular-nums">{{
            stat
          }}</span>
          <span
            v-if="!preview.credentialsDecrypted && preview.hasEncryptedCredentials"
            class="k-tag"
            >{{ tt('credentialsNotImported') }}</span
          >
        </div>

        <div v-if="hasShortIdConflicts" class="space-y-1">
          <div class="flex flex-wrap items-center gap-3">
            <span class="text-xs text-muted">{{ tt('shortIdConflictLabel') }}</span>
            <SegmentedChoice
              v-model="conflictStrategy"
              :items="conflictOptions"
              :label="tt('shortIdConflictAria')"
              compact
            />
          </div>
          <p class="text-xs text-muted">{{ tt('reallocateLinksHint') }}</p>
        </div>

        <!-- 记忆预览列表 -->
        <div v-if="preview.items.length" class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <div class="flex flex-wrap items-center gap-2">
              <UCheckbox
                :model-value="itemsHeaderCheckState"
                :disabled="applyBusy || visibleSelectableItems.length === 0"
                size="sm"
                :label="tt('selectEntriesLabel', { count: willImportEntriesCount })"
                class="preview-select-all k-touch-36 tabular-nums"
                :ui="{
                  root: 'items-center',
                  wrapper: 'w-auto',
                  label: 'text-xs text-muted cursor-pointer',
                }"
                @update:model-value="onHeaderSelectAllChange"
              />
              <SegmentedChoice
                v-if="previewIssueCount > 0"
                v-model="previewFilter"
                :items="previewFilterOptions"
                :label="tt('previewFilterAria')"
                compact
              />
            </div>
            <div class="flex gap-2">
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                :icon="icons.listChecks"
                :disabled="applyBusy || visibleSelectableItems.length === 0"
                :title="tt('selectAllTitle')"
                @click="toggleAllItems(true)"
              >
                {{ tt(previewFilter === 'all' ? 'selectAllSafe' : 'selectAllFilteredSafe') }}
              </UButton>
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                :icon="icons.cancel"
                :disabled="applyBusy || !hasCheckedVisibleItem"
                @click="toggleAllItems(false)"
              >
                {{ tt(previewFilter === 'all' ? 'deselectAll' : 'deselectFiltered') }}
              </UButton>
            </div>
          </div>

          <ul v-if="filteredPreviewItems.length" class="preview-list">
            <li
              v-for="item in filteredPreviewItems"
              :key="item.key"
              class="preview-row"
              :class="{ muted: item.skippedReason !== null }"
            >
              <label class="row-check k-touch-44">
                <UCheckbox
                  :model-value="itemChecked(item.key)"
                  :disabled="item.skippedReason !== null || applyBusy"
                  :aria-label="tt('importEntryAria', { title: item.title })"
                  class="row-check-box"
                  @click.stop
                  @update:model-value="toggleItem(item.key)"
                />
                <div class="min-w-0 flex-1 space-y-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="min-w-0 font-medium wrap-anywhere">{{ item.title }}</span>
                    <code
                      class="min-w-0 font-mono text-xs text-muted wrap-anywhere"
                      :title="item.sourceRef"
                      >{{ item.sourceRef }}</code
                    >
                    <span v-if="effectiveBootMode(item) !== 'none'" class="k-tag tag-pinned">
                      <UIcon
                        :name="effectiveBootMode(item) === 'full' ? icons.pin : icons.bookmark"
                        class="k-icon-11"
                        aria-hidden="true"
                      />
                      <span>{{ bootModeLabels[effectiveBootMode(item)] }}</span>
                    </span>
                    <span v-if="item.kind === 'episode'" class="k-meta-kv text-muted">
                      <UIcon :name="icons.messageSquare" class="k-icon-11" aria-hidden="true" />
                      <span>{{ tt('episodeTag') }}</span>
                    </span>
                    <span
                      v-if="item.skippedReason"
                      class="k-tag is-warn"
                      :title="tt('skippedTag', { reason: item.skippedReason })"
                    >
                      <UIcon :name="icons.revoked" class="k-icon-11" aria-hidden="true" />
                      <span>{{ tt('skippedTag', { reason: item.skippedReason }) }}</span>
                    </span>
                    <span v-else-if="item.conflict === 'short_id_exists'" class="k-tag is-warn">
                      <UIcon :name="icons.warning" class="k-icon-11" aria-hidden="true" />
                      <span>{{ shortIdConflictTag }}</span>
                    </span>
                    <span v-else-if="item.conflict === 'same_title_exists'" class="k-tag is-warn">
                      <UIcon :name="icons.warning" class="k-icon-11" aria-hidden="true" />
                      <span>{{ tt('conflictSameTitle') }}</span>
                    </span>
                    <span
                      v-if="item.secretHintLabels.length"
                      class="k-tag is-warn"
                      :title="secretHintText(item.secretHintLabels)"
                    >
                      <UIcon :name="icons.shieldAlert" class="k-icon-11" aria-hidden="true" />
                      <span>{{ secretHintText(item.secretHintLabels) }}</span>
                    </span>
                  </div>
                  <div
                    v-if="previewScopeItems(item).length || item.topics.length"
                    class="flex flex-wrap items-center gap-x-2 gap-y-1"
                  >
                    <template v-for="(seg, idx) in previewScopeItems(item)" :key="seg">
                      <span v-if="idx > 0" class="k-meta-sep" aria-hidden="true" />
                      <span class="k-meta-kv text-toned" :title="seg">{{ seg }}</span>
                    </template>
                    <TopicTagList v-if="item.topics.length" :topics="item.topics" />
                  </div>
                  <p v-if="item.contentPreview" class="truncate text-xs text-muted">
                    {{ item.contentPreview }}
                  </p>
                </div>
              </label>
            </li>
          </ul>
          <p v-else class="preview-empty">{{ tt('emptyFiltered') }}</p>
        </div>

        <TransferCredentialPreviewList
          :credentials="preview.credentials"
          :busy="applyBusy"
          :is-checked="credChecked"
          @toggle="toggleCred"
        />
        <p v-if="applyError" class="text-sm text-error" role="alert">{{ applyError }}</p>
        <div class="flex flex-wrap items-center gap-2">
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="icons.back"
            :disabled="applyBusy"
            @click="clearPreview"
          >
            {{ tt('prevStep') }}
          </UButton>
          <UButton
            size="sm"
            :icon="icons.check"
            :loading="applyBusy"
            :disabled="!canApply"
            @click="runApply"
          >
            {{ applyButtonLabel }}
          </UButton>
        </div>
      </template>
    </section>
  </SettingsPaneShell>
</template>

<style scoped>
.file-drop-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 22px 16px;
  border: 1px dashed var(--ui-border-accented);
  background: var(--ui-bg-bright);
  text-align: center;
  cursor: pointer;
}
.file-drop-btn > * {
  pointer-events: none;
}
.file-drop-btn:hover:not(:disabled),
.file-drop-btn.is-dragging {
  border-color: var(--ui-rule);
  background: var(--ui-bg-elevated);
}
.file-drop-btn.is-dragging {
  border-style: solid;
}
.file-drop-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.file-drop-icon {
  display: inline-block;
  flex: none;
  width: 20px;
  height: 20px;
  color: var(--ui-text-muted);
}
.file-drop-title {
  max-width: 100%;
  font-size: 14px;
  font-weight: 500;
  color: var(--ui-text-highlighted);
  overflow-wrap: anywhere;
}
.file-drop-sub {
  font-size: 12px;
  color: var(--ui-text-muted);
}
.summary-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  padding: 8px 0;
  border-top: 1px solid var(--ui-rule);
  border-bottom: 1px solid var(--ui-border);
  font-size: 12px;
  color: var(--ui-text-muted);
}
.preview-list,
.preview-empty {
  border-block: 1px solid var(--ui-border);
}
.preview-list {
  max-height: 460px;
  overflow-y: auto;
}
.preview-empty {
  padding: 16px 12px;
  font-size: 12px;
  color: var(--ui-text-muted);
  text-align: center;
}
.preview-row {
  border-bottom: 1px solid var(--ui-border);
}
.preview-row:last-child {
  border-bottom: none;
}
.preview-row.muted {
  opacity: 0.6;
}
.row-check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 4px;
  cursor: pointer;
}
.row-check-box {
  margin-top: 2px;
  flex: none;
}
.preview-select-all {
  display: inline-flex;
  align-items: center;
}
.tag-pinned {
  border-color: var(--ui-rule);
  background: var(--ui-selected);
  color: var(--ui-on-selected);
}
</style>
