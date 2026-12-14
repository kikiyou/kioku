<script setup lang="ts">
import { UPSTREAM_API_KEY_LABEL, type Me, type ModelsSettingsResponse } from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import ModelQuickSetupForm from '../components/ModelQuickSetupForm.vue'
import { MODELS_SETTINGS_KEY } from '../components/SettingsPaneShell.vue'
import SetupSteps from '../components/SetupSteps.vue'
import EntryFrame from '../components/ui/EntryFrame.vue'
import NoteLine from '../components/ui/NoteLine.vue'
import SectionHeading from '../components/ui/SectionHeading.vue'
import { ME_KEY, useSession } from '../composables/useSession'
import { t } from '../i18n'
import { icons } from '../icons'
import { patchMeAfterOnboardingSkip, patchMeFromModelsSettings } from '../modelQuickSetup'
import { queryClient } from '../query'

const router = useRouter()
const toast = useToast()
const { me } = useSession()

const skipping = ref(false)
const navigating = ref(false)
const skipError = ref<string | null>(null)
const hasMasterKey = computed(() => me.data.value?.hasMasterKey ?? true)
const credentialsEnabled = computed(() => me.data.value?.features?.credentials ?? true)

watch(
  () => me.data.value,
  (value) => {
    if (value === null) void router.replace({ name: 'login', query: { next: '/onboarding' } })
  },
)

async function onSaved(saved: ModelsSettingsResponse) {
  navigating.value = true
  queryClient.setQueryData(MODELS_SETTINGS_KEY, saved)
  queryClient.setQueryData<Me | null>(ME_KEY, (prev) => patchMeFromModelsSettings(prev, saved))
  void queryClient.invalidateQueries({ queryKey: ['inbox'] })
  if (saved.dream.enabled) {
    toast.add({ title: t('auth.onboarding.savedWithAutoOrganize'), color: 'success' })
  }
  try {
    await router.replace({ name: 'memories' })
  } catch {
    navigating.value = false
  }
}

async function skipLater() {
  if (skipping.value || navigating.value) return
  skipping.value = true
  skipError.value = null
  try {
    await api.skipModelOnboarding()
    navigating.value = true
    queryClient.setQueryData<Me | null>(ME_KEY, patchMeAfterOnboardingSkip)
    await router.replace({ name: 'memories' })
  } catch (err) {
    navigating.value = false
    skipError.value = err instanceof ApiError ? err.message : t('auth.onboarding.skipFailed')
  } finally {
    skipping.value = false
  }
}
</script>

<template>
  <EntryFrame wide>
    <SectionHeading :title="t('auth.setup.title')" :level="1" :icon="icons.models" />
    <SetupSteps active="models" />

    <p class="mt-3 text-sm text-muted">{{ t('auth.onboarding.intro') }}</p>

    <NoteLine v-if="!hasMasterKey" class="mt-3" tone="warning" flush>
      {{ t('settings.models.library.noMasterKeyNotice', { apiKey: UPSTREAM_API_KEY_LABEL }) }}
    </NoteLine>

    <ModelQuickSetupForm
      class="mt-4"
      :has-master-key="hasMasterKey"
      :disabled="skipping || navigating"
      :submit-label="t('auth.onboarding.saveAndEnter')"
      :submit-icon="icons.check"
      @saved="onSaved"
    >
      <template #secondary-actions="{ saving }">
        <UButton
          type="button"
          size="md"
          color="neutral"
          variant="outline"
          :icon="icons.skip"
          :loading="skipping"
          :disabled="saving || skipping || navigating"
          :label="t('auth.onboarding.skipLater')"
          @click="skipLater"
        />
      </template>
    </ModelQuickSetupForm>

    <p v-if="skipError" class="mt-3 flex items-start gap-1.5 text-sm text-error" role="alert">
      <UIcon :name="icons.error" class="mt-[3px] inline-block size-4 shrink-0" aria-hidden="true" />
      <span>{{ skipError }}</span>
    </p>

    <NoteLine class="mt-4" tone="neutral" flush>
      {{
        t(
          credentialsEnabled
            ? 'auth.onboarding.skipImpactNotice'
            : 'auth.onboarding.skipImpactNoticeNoCreds',
        )
      }}
    </NoteLine>
  </EntryFrame>
</template>
