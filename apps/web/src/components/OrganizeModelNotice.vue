<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { t } from '../i18n'
import { icons } from '../icons'
import { settingsRoute } from '../routes'
import {
  readStoredBoolean,
  subscribeStoredString,
  UI_STORAGE_KEYS,
  writeStoredBoolean,
  writeStoredString,
} from '../uiState'
import NoteLine from './ui/NoteLine.vue'

const props = withDefaults(
  defineProps<{
    meLoaded: boolean
    hasChatModel: boolean
    hasEmbeddingModel: boolean
    modelConfigTab?: 'models' | 'routing'
  }>(),
  { modelConfigTab: 'routing' },
)

const noChatDismissed = ref(readStoredBoolean(UI_STORAGE_KEYS.organizeNoChatNoticeDismissed, false))
const noEmbedDismissed = ref(
  readStoredBoolean(UI_STORAGE_KEYS.organizeNoEmbeddingNoticeDismissed, false),
)

const stopNoChatSync = subscribeStoredString(UI_STORAGE_KEYS.organizeNoChatNoticeDismissed, () => {
  noChatDismissed.value = readStoredBoolean(UI_STORAGE_KEYS.organizeNoChatNoticeDismissed, false)
})
const stopNoEmbedSync = subscribeStoredString(
  UI_STORAGE_KEYS.organizeNoEmbeddingNoticeDismissed,
  () => {
    noEmbedDismissed.value = readStoredBoolean(
      UI_STORAGE_KEYS.organizeNoEmbeddingNoticeDismissed,
      false,
    )
  },
)
onBeforeUnmount(() => {
  stopNoChatSync()
  stopNoEmbedSync()
})

watch(
  () => props.meLoaded && props.hasChatModel,
  (chatReady) => {
    if (chatReady) {
      noChatDismissed.value = false
      writeStoredString(UI_STORAGE_KEYS.organizeNoChatNoticeDismissed, null)
    }
  },
  { immediate: true },
)

watch(
  () => props.meLoaded && props.hasEmbeddingModel,
  (embedReady) => {
    if (embedReady) {
      noEmbedDismissed.value = false
      writeStoredString(UI_STORAGE_KEYS.organizeNoEmbeddingNoticeDismissed, null)
    }
  },
  { immediate: true },
)

const showNoChat = computed(() => props.meLoaded && !props.hasChatModel && !noChatDismissed.value)
const showNoEmbed = computed(
  () => props.meLoaded && props.hasChatModel && !props.hasEmbeddingModel && !noEmbedDismissed.value,
)

function dismissNoChat() {
  noChatDismissed.value = true
  writeStoredBoolean(UI_STORAGE_KEYS.organizeNoChatNoticeDismissed, true)
}

function dismissNoEmbed() {
  noEmbedDismissed.value = true
  writeStoredBoolean(UI_STORAGE_KEYS.organizeNoEmbeddingNoticeDismissed, true)
}
</script>

<template>
  <NoteLine v-if="showNoChat" tone="neutral" flush>
    {{ t('organize.inbox.noChatModelNote') }}
    <template #actions>
      <UButton
        size="xs"
        color="neutral"
        variant="outline"
        :icon="modelConfigTab === 'models' ? icons.models : icons.sliders"
        :to="settingsRoute(modelConfigTab)"
      >
        {{
          modelConfigTab === 'models'
            ? t('organize.actions.goToModels')
            : t('organize.actions.goToRouting')
        }}
      </UButton>
      <UButton
        size="xs"
        color="neutral"
        variant="ghost"
        :icon="icons.cancel"
        @click="dismissNoChat"
      >
        {{ t('organize.inbox.dismissModelNotice') }}
      </UButton>
    </template>
  </NoteLine>
  <NoteLine v-else-if="showNoEmbed" tone="neutral" flush>
    {{ t('organize.inbox.noEmbeddingModelNote') }}
    <template #actions>
      <UButton
        size="xs"
        color="neutral"
        variant="outline"
        :icon="icons.sliders"
        :to="settingsRoute('routing')"
      >
        {{ t('organize.actions.goToConfigModels') }}
      </UButton>
      <UButton
        size="xs"
        color="neutral"
        variant="ghost"
        :icon="icons.cancel"
        @click="dismissNoEmbed"
      >
        {{ t('organize.inbox.dismissModelNotice') }}
      </UButton>
    </template>
  </NoteLine>
</template>
