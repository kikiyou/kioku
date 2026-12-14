<script lang="ts">
import type { InjectionKey } from 'vue'

export const ACTION_TOOLTIP_PROVIDER: InjectionKey<boolean> = Symbol(
  'kioku:action-tooltip-provider',
)
</script>

<script setup lang="ts">
import { computed, inject } from 'vue'

const props = withDefaults(
  defineProps<{
    text?: string | null
    disabled?: boolean
    targetDisabled?: boolean
    block?: boolean
    side?: 'top' | 'right' | 'bottom' | 'left'
    delayDuration?: number
  }>(),
  {
    text: null,
    disabled: false,
    targetDisabled: false,
    block: false,
    side: 'top',
    delayDuration: 150,
  },
)

const hasProvider = inject(ACTION_TOOLTIP_PROVIDER, false)
const resolvedText = computed(() => props.text?.trim() || '')
const active = computed(() => !props.disabled && resolvedText.value.length > 0)
const disabledTriggerClass = computed(() =>
  props.block
    ? 'block w-full cursor-not-allowed [&>:disabled]:pointer-events-none'
    : 'inline-flex shrink-0 cursor-not-allowed [&>:disabled]:pointer-events-none',
)
const fallbackClass = computed(() => (props.block ? 'block w-full' : 'inline-flex shrink-0'))
</script>

<template>
  <UTooltip
    v-if="active && hasProvider && targetDisabled"
    :text="resolvedText"
    :delay-duration="delayDuration"
    :content="{ side, sideOffset: 6 }"
  >
    <span tabindex="0" role="group" :aria-label="resolvedText" :class="disabledTriggerClass">
      <slot />
    </span>
  </UTooltip>
  <UTooltip
    v-else-if="active && hasProvider"
    :text="resolvedText"
    :delay-duration="delayDuration"
    :content="{ side, sideOffset: 6 }"
  >
    <slot />
  </UTooltip>
  <span
    v-else-if="active && targetDisabled"
    tabindex="0"
    role="group"
    :aria-label="resolvedText"
    :class="disabledTriggerClass"
    :title="resolvedText"
  >
    <slot />
  </span>
  <span v-else-if="active" :class="fallbackClass" :title="resolvedText">
    <slot />
  </span>
  <slot v-else />
</template>
