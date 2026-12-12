<script lang="ts">
import { LOCALE_NATIVE_NAMES, type LocalePreference } from '@kioku/contracts'
import type { DropdownMenuItem } from '@nuxt/ui'

import { t } from '../i18n'
import { icons } from '../icons'

export const LOCALE_PREFERENCE_OPTIONS: readonly {
  value: LocalePreference
  label: string
}[] = [
  {
    value: 'system',
    get label() {
      return t('locale.followSystem')
    },
  },
  { value: 'zh-CN', label: LOCALE_NATIVE_NAMES['zh-CN'] },
  { value: 'zh-TW', label: LOCALE_NATIVE_NAMES['zh-TW'] },
  { value: 'en', label: LOCALE_NATIVE_NAMES.en },
]

export function buildLocaleMenuItems(
  current: LocalePreference,
  onSelect: (value: LocalePreference) => void,
): DropdownMenuItem[] {
  return LOCALE_PREFERENCE_OPTIONS.map((option): DropdownMenuItem => ({
    type: 'checkbox',
    label: option.label,
    checked: current === option.value,
    onSelect: () => onSelect(option.value),
  }))
}
</script>

<script setup lang="ts">
import { computed } from 'vue'

import { activeLocale, localePreference, setLocalePreference } from '../i18n'

withDefaults(defineProps<{ size?: 'xs' | 'sm' }>(), { size: 'sm' })

const currentLabel = computed(() => LOCALE_NATIVE_NAMES[activeLocale.value])

const menuItems = computed<DropdownMenuItem[][]>(() => [
  buildLocaleMenuItems(localePreference.value, setLocalePreference),
])
</script>

<template>
  <UDropdownMenu :items="menuItems" :content="{ align: 'end' }" :ui="{ content: 'min-w-36' }">
    <UButton
      type="button"
      :size="size"
      color="neutral"
      variant="ghost"
      :icon="icons.globe"
      :trailing-icon="icons.chevronDown"
      :label="currentLabel"
      :aria-label="t('locale.switchAria')"
      class="shrink-0 whitespace-nowrap"
    />
  </UDropdownMenu>
</template>
