<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { computed, ref, watch } from 'vue'

import { t } from '../i18n'
import { icons } from '../icons'
import { settingsRoute } from '../routes'
import { buildEditorOrganizeMenuItems, EDITOR_ORGANIZE_ACTIONS } from './MemoryEpisodeActions.vue'

const props = withDefaults(
  defineProps<{
    hasChatModel: boolean
    hasEmbeddingModel: boolean
    disabled?: boolean
    title?: string
    buttonClass?: string
  }>(),
  {
    disabled: false,
    title: undefined,
    buttonClass: undefined,
  },
)

const emit = defineEmits<{
  refine: []
  tidy: []
  crossCheck: []
}>()

const popoverOpen = ref(false)

watch(
  () => props.hasChatModel,
  (ready) => {
    if (ready) popoverOpen.value = false
  },
)

const configRoute = computed(() => settingsRoute(props.hasEmbeddingModel ? 'routing' : 'models'))

const menuItems = computed<DropdownMenuItem[][]>(() =>
  buildEditorOrganizeMenuItems({
    hasEmbeddingModel: props.hasEmbeddingModel,
    onRefine: () => emit('refine'),
    onTidy: () => emit('tidy'),
    onCrossCheck: () => emit('crossCheck'),
  }),
)

const previewActions = computed(() =>
  EDITOR_ORGANIZE_ACTIONS.map((item) => ({
    key: item.key,
    label: t(item.labelKey),
    icon: item.icon,
  })),
)
</script>

<template>
  <UDropdownMenu
    v-if="hasChatModel"
    :items="menuItems"
    :content="{ align: 'end' }"
    :ui="{ content: 'min-w-44' }"
  >
    <UButton
      size="sm"
      color="neutral"
      variant="outline"
      :icon="icons.tidy"
      :trailing-icon="icons.chevronDown"
      :disabled="disabled"
      :title="title"
      :class="buttonClass"
    >
      {{ t('memories.editor.organize') }}
    </UButton>
  </UDropdownMenu>
  <UPopover
    v-else
    v-model:open="popoverOpen"
    :content="{ align: 'end', sideOffset: 6 }"
    :ui="{ content: 'p-0' }"
  >
    <UButton
      size="sm"
      color="neutral"
      variant="outline"
      :icon="icons.tidy"
      :trailing-icon="icons.chevronDown"
      :disabled="disabled"
      :title="title"
      :class="buttonClass"
    >
      {{ t('memories.editor.organize') }}
    </UButton>

    <template #content>
      <div class="organize-preview-panel">
        <div class="organize-preview-head">
          <span class="organize-preview-reason">
            {{ t('memories.editor.needChatModelBanner') }}
          </span>
          <RouterLink :to="configRoute" class="organize-preview-link" @click="popoverOpen = false">
            {{ t('memories.editor.goConfigShort') }}
          </RouterLink>
        </div>
        <ul class="organize-preview-list" :aria-label="t('memories.editor.needChatModelBanner')">
          <li v-for="item in previewActions" :key="item.key" class="organize-preview-item">
            <UIcon :name="item.icon" class="organize-preview-icon" aria-hidden="true" />
            <span>{{ item.label }}</span>
          </li>
        </ul>
      </div>
    </template>
  </UPopover>
</template>

<style scoped>
.organize-preview-panel {
  min-width: 13.5rem;
  max-width: min(20rem, calc(100vw - 1rem));
  background: var(--ui-bg);
}

.organize-preview-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  padding: 7px 10px;
  background: var(--ui-bg-elevated);
  border-bottom: 1px solid var(--ui-border);
}

.organize-preview-reason {
  font-size: 12px;
  line-height: 1.4;
  font-weight: 500;
  color: var(--ui-text-muted);
}

.organize-preview-link {
  flex-shrink: 0;
  font-size: 12px;
  line-height: 1.4;
  font-weight: 500;
  color: var(--ui-text-highlighted);
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-thickness: 1px;
  text-decoration-color: color-mix(in srgb, currentColor 70%, transparent);
  white-space: nowrap;
}

.organize-preview-link:hover {
  text-decoration-color: currentColor;
}

.organize-preview-link:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.organize-preview-list {
  margin: 0;
  padding: 4px;
  list-style: none;
  display: flex;
  flex-direction: column;
}

.organize-preview-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  font-size: 14px;
  line-height: 20px;
  color: var(--ui-text);
  opacity: 0.6;
  cursor: default;
  user-select: none;
}

.organize-preview-icon {
  display: inline-block;
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--ui-text-dimmed);
}

@media (pointer: coarse) {
  .organize-preview-link {
    display: inline-flex;
    align-items: center;
    min-height: 36px;
  }

  .organize-preview-head {
    padding-top: 2px;
    padding-bottom: 2px;
  }

  .organize-preview-item {
    min-height: 36px;
  }
}
</style>
