<script lang="ts">
const UNCONFIGURED_CHAT_REASONS = new Set([
  '未配置对话模型，已切换为手动追加',
  '未設定對話模型，已切換為手動追加',
  'No chat model configured; switched to manual append',
])

export function isUnconfiguredChatFallback(reason?: string | null): boolean {
  const trimmed = reason?.trim()
  return !trimmed || UNCONFIGURED_CHAT_REASONS.has(trimmed)
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import type { RouteLocationRaw } from 'vue-router'

import { t } from '../i18n'
import { icons } from '../icons'
import { settingsRoute } from '../routes'
import NoteLine from './ui/NoteLine.vue'

const props = defineProps<{
  hasChatModel: boolean
  hasEmbeddingModel: boolean
  fallbackReason?: string | null
  modelConfigRoute?: RouteLocationRaw
}>()

const isBasicNoChatMode = computed(
  () => !props.hasChatModel && isUnconfiguredChatFallback(props.fallbackReason),
)
</script>

<template>
  <NoteLine :tone="isBasicNoChatMode ? 'neutral' : 'warning'" flush>
    {{
      isBasicNoChatMode
        ? t(
            hasEmbeddingModel
              ? 'memories.capture.manualNoChatWithEmbeddingNote'
              : 'memories.capture.manualNoChatNote',
          )
        : (fallbackReason ?? t('memories.capture.manualFallbackNote'))
    }}
    <template v-if="!hasChatModel" #actions>
      <UButton
        size="xs"
        color="neutral"
        variant="outline"
        :icon="icons.models"
        :to="modelConfigRoute ?? settingsRoute(hasEmbeddingModel ? 'routing' : 'models')"
      >
        {{ t('memories.capture.goConfigModels') }}
      </UButton>
    </template>
  </NoteLine>
</template>
