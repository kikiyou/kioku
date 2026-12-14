<script setup lang="ts">
import { t } from '../i18n'
import { icons } from '../icons'
import { settingsRoute } from '../routes'
import EmptyState from './ui/EmptyState.vue'
</script>

<template>
  <section class="credentials-disabled-wrap">
    <EmptyState
      :icon="icons.credentials"
      :title="t('credentials.disabled.title')"
      :description="t('credentials.disabled.desc')"
    >
      <template #actions>
        <UButton :to="settingsRoute('features')" size="sm" :icon="icons.features">
          {{ t('credentials.disabled.openSettings') }}
        </UButton>
      </template>
    </EmptyState>
  </section>
</template>

<style scoped>
.credentials-disabled-wrap {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  padding: 32px 24px;
  background: var(--ui-bg);
}
</style>
