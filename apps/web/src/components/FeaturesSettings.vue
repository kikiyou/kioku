<script setup lang="ts">
import type { Me } from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, ref } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { ME_KEY, useSession } from '../composables/useSession'
import { t } from '../i18n'
import { icons } from '../icons'
import SegmentedChoice from './SegmentedChoice.vue'
import SettingsPaneShell from './SettingsPaneShell.vue'
import NoteLine from './ui/NoteLine.vue'
import SectionHeading from './ui/SectionHeading.vue'

const FEATURES_SETTINGS_KEY = ['features-settings'] as const
const TOTAL_MODULES = 1

const toast = useToast()
const queryClient = useQueryClient()
const { me } = useSession()

const featuresQuery = useQuery({
  queryKey: FEATURES_SETTINGS_KEY,
  queryFn: () => api.featuresSettings(),
  staleTime: 30_000,
})

const saving = ref(false)
const saveError = ref<string | null>(null)

const credentialsEnabled = computed(
  () =>
    featuresQuery.data.value?.features.credentials ?? me.data.value?.features?.credentials ?? true,
)
const storedCredentialCount = computed(() => featuresQuery.data.value?.storedCredentialCount ?? 0)
const hasMasterKey = computed(() => me.data.value?.hasMasterKey ?? true)
const enabledCount = computed(() => (credentialsEnabled.value ? 1 : 0))

const statusPill = computed(() => ({
  text: t('settings.features.statusSummary', {
    enabled: enabledCount.value,
    total: TOTAL_MODULES,
  }),
  ok: enabledCount.value > 0,
}))

type ToggleChoice = 'on' | 'off'
const toggleOptions = computed(() => [
  {
    value: 'on' as const,
    label: t('settings.features.optionEnabled'),
    icon: icons.check,
    disabled: saving.value,
  },
  {
    value: 'off' as const,
    label: t('settings.features.optionDisabled'),
    icon: icons.cancel,
    disabled: saving.value,
  },
])

const credentialsChoice = computed<ToggleChoice>({
  get: () => (credentialsEnabled.value ? 'on' : 'off'),
  set: (value) => {
    const next = value === 'on'
    if (next !== credentialsEnabled.value) void toggleCredentials(next)
  },
})

const dormantNote = computed(() =>
  storedCredentialCount.value === 1
    ? t('settings.features.dormantNoteOne')
    : t('settings.features.dormantNoteMany', { count: storedCredentialCount.value }),
)

async function toggleCredentials(next: boolean) {
  if (saving.value) return
  saving.value = true
  saveError.value = null
  try {
    const saved = await api.updateFeaturesSettings({ credentials: next })
    await Promise.all([
      queryClient.cancelQueries({ queryKey: FEATURES_SETTINGS_KEY }),
      queryClient.cancelQueries({ queryKey: ME_KEY }),
    ])
    queryClient.setQueryData(FEATURES_SETTINGS_KEY, saved)
    queryClient.setQueryData<Me | null>(ME_KEY, (prev) =>
      prev ? { ...prev, features: saved.features } : prev,
    )
    if (!saved.features.credentials) {
      queryClient.removeQueries({ queryKey: ['credentials'] })
    }
    void queryClient.invalidateQueries({ queryKey: ['audit-logs'] })
    toast.add({
      title: saved.features.credentials
        ? t('settings.features.enabledToast')
        : t('settings.features.disabledToast'),
      color: 'success',
    })
  } catch (err) {
    saveError.value = err instanceof ApiError ? err.message : t('settings.features.saveFailed')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <SettingsPaneShell
    :title="t('settings.features.title')"
    :status-pill="statusPill"
    :query="featuresQuery"
    skeleton-class="h-24 w-full"
  >
    <section class="k-section">
      <SectionHeading
        :title="t('settings.features.sectionModules')"
        :icon="icons.features"
        :level="2"
      />
      <p class="section-lead">{{ t('settings.features.modulesLead') }}</p>

      <div class="module-ledger">
        <div class="module-row">
          <div class="module-main">
            <div class="module-head">
              <div class="module-title-wrap">
                <UIcon :name="icons.credentials" class="k-icon-15 module-icon" aria-hidden="true" />
                <span class="module-title">{{ t('settings.features.credentialsTitle') }}</span>
              </div>
              <SegmentedChoice
                v-model="credentialsChoice"
                :items="toggleOptions"
                :label="t('settings.features.credentialsToggleAria')"
                compact
              />
            </div>
            <p class="module-desc">{{ t('settings.features.credentialsDesc') }}</p>
            <NoteLine
              v-if="!credentialsEnabled && storedCredentialCount > 0"
              tone="warning"
              flush
              class="mt-1"
            >
              {{ dormantNote }}
            </NoteLine>
            <NoteLine
              v-else-if="credentialsEnabled && !hasMasterKey"
              tone="warning"
              flush
              class="mt-1"
            >
              {{ t('settings.features.noMasterKeyHint') }}
            </NoteLine>
          </div>
        </div>
      </div>

      <p v-if="saveError" class="text-sm text-error" role="alert">{{ saveError }}</p>
    </section>
  </SettingsPaneShell>
</template>

<style scoped>
.module-ledger {
  border-top: 1px solid var(--ui-rule);
  border-bottom: 1px solid var(--ui-border);
}
.module-row {
  padding: 16px 2px;
}
.module-main {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.module-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
}
.module-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.module-icon {
  color: var(--ui-text-toned);
}
.module-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--ui-text-highlighted);
}
.module-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--ui-text-muted);
}
</style>
