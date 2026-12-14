<script setup lang="ts">
import { TRANSFER_PASSPHRASE_MIN, type ExportFormat } from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { computed, ref, watch } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { saveFile } from '../download'
import { t } from '../i18n'
import type { zhCNSettingsTransferMessages } from '../i18n/messages/zh-CN/settings/transfer'
import { icons } from '../icons'
import { remainingMinLength, shouldShowConfirmMismatch } from '../passwordValidation'
import NoteLine from './ui/NoteLine.vue'
import PasswordInput from './ui/PasswordInput.vue'
import SectionHeading from './ui/SectionHeading.vue'

type TransferKey = keyof typeof zhCNSettingsTransferMessages extends `settings.transfer.${infer K}`
  ? K
  : never
const tt = (key: TransferKey, params?: Record<string, string | number>) =>
  t(`settings.transfer.${key}`, params)

const props = defineProps<{
  hasMasterKey: boolean
  credentialsEnabled: boolean
}>()

const toast = useToast()

type ExportMode = 'json' | 'encrypted' | 'markdown'

const exportMode = ref<ExportMode>('json')
const exportPassphrase = ref('')
const exportPassphraseConfirm = ref('')
const exportPassphraseConfirmBlurred = ref(false)
const showExportPassphrase = ref(false)
const showExportPassphraseConfirm = ref(false)
const exporting = ref<ExportMode | null>(null)
const exportError = ref<string | null>(null)

watch(
  [() => props.hasMasterKey, () => props.credentialsEnabled],
  ([hasKey, credsOn]) => {
    if ((!hasKey || !credsOn) && exportMode.value === 'encrypted') {
      exportMode.value = 'json'
      exportPassphrase.value = ''
      exportPassphraseConfirm.value = ''
    }
  },
  { immediate: true },
)

watch(exportMode, () => {
  exportError.value = null
  showExportPassphrase.value = showExportPassphraseConfirm.value = false
  exportPassphraseConfirmBlurred.value = false
})

watch(exportPassphraseConfirm, (val) => {
  if (!val) exportPassphraseConfirmBlurred.value = false
})

const includeExportCreds = computed(
  () => props.credentialsEnabled && exportMode.value === 'encrypted',
)
const exportPassphraseHelp = computed(() => {
  const remaining = remainingMinLength(exportPassphrase.value, TRANSFER_PASSPHRASE_MIN)
  return remaining > 0
    ? tt('exportPassphraseRemaining', { min: TRANSFER_PASSPHRASE_MIN, count: remaining })
    : tt('exportPassphraseHelp', { min: TRANSFER_PASSPHRASE_MIN })
})
const exportPassphraseMismatch = computed(
  () =>
    includeExportCreds.value &&
    shouldShowConfirmMismatch(
      exportPassphrase.value,
      exportPassphraseConfirm.value,
      exportPassphraseConfirmBlurred.value,
    ),
)
const exportPassphraseIssue = computed(() => {
  if (!includeExportCreds.value) return null
  if (exportPassphrase.value.length < TRANSFER_PASSPHRASE_MIN) {
    return tt('passphraseTooShort', { min: TRANSFER_PASSPHRASE_MIN })
  }
  return exportPassphrase.value !== exportPassphraseConfirm.value ? tt('passphraseMismatch') : null
})

const exportModeCards = computed(() => {
  const m = (v: ExportMode, tk: TransferKey, dk: TransferKey, icon: string, disabled = false) => ({
    value: v,
    title: tt(tk),
    desc: tt(dk),
    icon,
    disabled,
  })
  return [
    m(
      'json',
      'modeJsonTitle',
      props.credentialsEnabled ? 'modeJsonDesc' : 'modeJsonDescNoCreds',
      icons.download,
    ),
    ...(props.credentialsEnabled
      ? [
          m(
            'encrypted',
            'modeEncryptedTitle',
            'modeEncryptedDesc',
            icons.fileLock,
            !props.hasMasterKey,
          ),
        ]
      : []),
    m('markdown', 'modeMarkdownTitle', 'modeMarkdownDesc', icons.fileDown),
  ]
})

const exportButtonLabel = computed(() =>
  tt(
    includeExportCreds.value
      ? 'exportEncryptedBtn'
      : exportMode.value === 'markdown'
        ? 'exportMarkdownBtn'
        : 'exportJsonBtn',
  ),
)

async function runExport() {
  if (exporting.value) return
  const mode = exportMode.value
  const format: ExportFormat = mode === 'markdown' ? 'markdown' : 'json'
  const withCreds = includeExportCreds.value
  if (withCreds && exportPassphraseIssue.value) {
    exportError.value = exportPassphraseIssue.value
    return
  }
  exporting.value = mode
  exportError.value = null
  try {
    const { blob, filename } = await api.exportBundle({
      format,
      includeCredentials: withCreds,
      ...(withCreds ? { passphrase: exportPassphrase.value } : {}),
    })
    const fallback =
      format === 'markdown'
        ? 'kioku-export.md'
        : withCreds
          ? 'kioku-backup.json'
          : 'kioku-export.json'
    saveFile(blob, filename ?? fallback)
    if (withCreds) {
      exportPassphrase.value = exportPassphraseConfirm.value = ''
      showExportPassphrase.value = showExportPassphraseConfirm.value = false
      exportPassphraseConfirmBlurred.value = false
    }
    toast.add({
      title: withCreds ? tt('exportedEncryptedToast') : tt('exportedToast'),
      color: 'success',
    })
  } catch (err) {
    exportError.value = err instanceof ApiError ? err.message : tt('exportFailed')
  } finally {
    exporting.value = null
  }
}
</script>

<template>
  <section class="k-section">
    <SectionHeading :title="tt('exportSection')" :icon="icons.fileDown" :level="2" />
    <p class="section-lead">{{ tt(credentialsEnabled ? 'exportLead' : 'exportLeadNoCreds') }}</p>

    <div
      class="export-mode-grid"
      :class="{ 'is-two': !credentialsEnabled }"
      role="radiogroup"
      :aria-label="tt('exportFormatAria')"
    >
      <button
        v-for="card in exportModeCards"
        :key="card.value"
        type="button"
        role="radio"
        class="k-mode-card mode-option"
        :class="{ 'is-active': exportMode === card.value }"
        :disabled="card.disabled || exporting !== null"
        :aria-checked="exportMode === card.value"
        @click="exportMode = card.value"
      >
        <span class="mode-option-title">
          <UIcon :name="card.icon" class="k-icon-14" aria-hidden="true" />
          <span>{{ card.title }}</span>
        </span>
        <span class="mode-option-desc">{{ card.desc }}</span>
      </button>
    </div>

    <p v-if="credentialsEnabled && !hasMasterKey" class="text-xs text-muted">
      {{ tt('noMasterKeyExport') }}
    </p>

    <template v-if="includeExportCreds">
      <div class="grid gap-4 sm:grid-cols-2">
        <UFormField :label="tt('exportPassphraseLabel')" :help="exportPassphraseHelp">
          <PasswordInput
            v-model="exportPassphrase"
            v-model:visible="showExportPassphrase"
            :placeholder="tt('exportPassphrasePlaceholder')"
            autocomplete="new-password"
            :show-label="tt('showExportPassphrase')"
            :hide-label="tt('hideExportPassphrase')"
          />
        </UFormField>
        <UFormField
          :label="tt('confirmPassphraseLabel')"
          :error="exportPassphraseMismatch ? tt('passphraseMismatch') : undefined"
        >
          <PasswordInput
            v-model="exportPassphraseConfirm"
            v-model:visible="showExportPassphraseConfirm"
            :placeholder="tt('confirmPassphrasePlaceholder')"
            autocomplete="new-password"
            :show-label="tt('showConfirmPassphrase')"
            :hide-label="tt('hideConfirmPassphrase')"
            @blur="exportPassphraseConfirmBlurred = true"
          />
        </UFormField>
      </div>
      <NoteLine tone="warning" flush>{{ tt('passphraseNotStoredNote') }}</NoteLine>
    </template>

    <p v-if="exportError" class="text-sm text-error" role="alert">{{ exportError }}</p>

    <div>
      <UButton
        size="sm"
        :icon="includeExportCreds ? icons.fileLock : icons.download"
        :loading="exporting !== null"
        :disabled="exporting !== null || (includeExportCreds && exportPassphraseIssue !== null)"
        @click="runExport"
      >
        {{ exportButtonLabel }}
      </UButton>
    </div>
  </section>
</template>

<style scoped>
.export-mode-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.export-mode-grid.is-two {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.mode-option {
  gap: 4px;
  padding: 11px 12px;
}
.mode-option-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
}
.mode-option-desc {
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-text-muted);
}
.mode-option.is-active .mode-option-desc {
  color: var(--ui-on-selected-muted);
}
@media (max-width: 767.98px) {
  .export-mode-grid,
  .export-mode-grid.is-two {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
