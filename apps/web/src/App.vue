<script setup lang="ts">
import { provide } from 'vue'

import { ACTION_TOOLTIP_PROVIDER } from './components/ui/ActionTooltip.vue'
import UnsavedChangesModal from './components/UnsavedChangesModal.vue'
import { nuxtUiLocale } from './i18n'

provide(ACTION_TOOLTIP_PROVIDER, true)
</script>

<template>
  <!-- 组件自带文案随当前界面语言切换；通知贴底居中并默认收拢叠层，避免遮挡右侧操作按钮 -->
  <UApp :locale="nuxtUiLocale" :toaster="{ position: 'bottom-center', expand: false, max: 3 }">
    <RouterView />
    <UnsavedChangesModal />
  </UApp>
</template>
