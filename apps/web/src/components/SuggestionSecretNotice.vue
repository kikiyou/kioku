<script setup lang="ts">
import type { DreamSecretWarning } from '@kioku/contracts'
import { computed } from 'vue'

import { useCredentialsEnabled } from '../composables/useSession'
import { t } from '../i18n'
import { icons } from '../icons'
import { newCredentialRoute } from '../routes'
import NoteLine from './ui/NoteLine.vue'

const props = defineProps<{
  warnings: readonly DreamSecretWarning[]
}>()

const credentialsEnabled = useCredentialsEnabled()

const summaryText = computed(() =>
  props.warnings.length === 1
    ? t(
        credentialsEnabled.value
          ? 'organize.card.secretWarningBannerOne'
          : 'organize.card.secretWarningBannerOneNoCreds',
      )
    : t(
        credentialsEnabled.value
          ? 'organize.card.secretWarningBanner'
          : 'organize.card.secretWarningBannerNoCreds',
        { count: props.warnings.length },
      ),
)
</script>

<template>
  <NoteLine v-if="warnings.length" tone="warning" flush :icon="icons.shieldAlert">
    {{ summaryText }}
    <template #detail>
      <span class="secret-warn-list">
        <span v-for="(w, idx) in warnings" :key="idx" class="secret-warn-item">
          <span class="secret-warn-label">{{ w.label }}</span>
          <span v-if="w.location" class="secret-warn-sep" aria-hidden="true">—</span>
          <span v-if="w.location" class="secret-warn-loc">{{ w.location }}</span>
        </span>
      </span>
    </template>
    <template v-if="credentialsEnabled" #actions>
      <UButton
        size="xs"
        color="neutral"
        variant="outline"
        :icon="icons.credentials"
        :trailing-icon="icons.promote"
        :to="newCredentialRoute()"
        target="_blank"
        rel="noopener noreferrer"
        class="shrink-0 whitespace-nowrap"
      >
        {{ t('organize.card.newCredential') }}
      </UButton>
    </template>
  </NoteLine>
</template>

<style scoped>
.secret-warn-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 4px;
}
.secret-warn-item {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  font-size: 12px;
}
.secret-warn-label {
  font-weight: 500;
  color: var(--ui-text-highlighted);
}
.secret-warn-sep {
  color: var(--ui-text-dimmed);
}
.secret-warn-loc {
  color: var(--ui-text-muted);
}
</style>
