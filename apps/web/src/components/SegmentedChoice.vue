<script setup lang="ts" generic="T extends string">
import { nextTick, ref, useId } from 'vue'

// 分段按钮：几个互斥的选项排成一条。底下是原生的单选框，方向键切换、Tab 进出整组，读屏读得出是单选组；
// 选中的反白，焦点框画在整段外面。禁用的项方向键跳过
defineProps<{
  items: readonly { value: T; label: string; icon?: string; title?: string; disabled?: boolean }[]
  // 整组的名字，读屏读这一句
  label: string
  compact?: boolean
}>()
const model = defineModel<T>({ required: true })
const name = useId()
const groupRef = ref<HTMLFieldSetElement | null>(null)

function syncRadioDom() {
  const inputs = groupRef.value?.querySelectorAll<HTMLInputElement>('input[type="radio"]')
  if (!inputs) return
  for (const input of inputs) {
    input.checked = input.value === model.value
  }
}

function onSelect(value: T) {
  model.value = value
  // 父组件可能拦截本次变更（如先弹二次确认），model 未变时 Vue 不会重置原生 radio.checked，
  // 更新周期后回正 DOM 选中态，避免取消后再次点击同一项不触发 change
  void nextTick(syncRadioDom)
}
</script>

<template>
  <fieldset ref="groupRef" class="segmented" :class="{ compact }">
    <legend class="sr-only">{{ label }}</legend>
    <label
      v-for="item in items"
      :key="item.value"
      class="segment"
      :class="{ on: model === item.value, disabled: item.disabled }"
      :title="item.title"
    >
      <input
        type="radio"
        class="sr-only"
        :name="name"
        :value="item.value"
        :checked="model === item.value"
        :disabled="item.disabled"
        @change="onSelect(item.value)"
      />
      <UIcon v-if="item.icon" :name="item.icon" class="k-icon-13" aria-hidden="true" />
      <span>{{ item.label }}</span>
    </label>
  </fieldset>
</template>

<style scoped>
.segmented {
  position: relative;
  display: inline-flex;
  flex-wrap: wrap;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  margin: 0;
  padding: 1px 0 0 1px;
  border: 0;
}
.segment {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  max-width: 100%;
  margin: -1px 0 0 -1px;
  padding: 0 10px;
  border: 1px solid var(--ui-border-accented);
  font-size: 13px;
  line-height: 1;
  white-space: nowrap;
  color: var(--ui-text-toned);
  cursor: pointer;
}
.segmented.compact .segment {
  height: 26px;
  padding: 0 8px;
  font-size: 12px;
  gap: 4px;
}
.segment:hover:not(.disabled):not(.on) {
  background: var(--ui-bg-muted);
}
.segment.on {
  z-index: 1;
  border-color: var(--ui-selected);
  background: var(--ui-selected);
  color: var(--ui-on-selected);
  font-weight: 500;
}
.segment.disabled {
  color: var(--ui-text-dimmed);
  cursor: not-allowed;
}
.segment:has(input:focus-visible) {
  z-index: 2;
  outline: 2px solid var(--ui-text-highlighted);
  outline-offset: 1px;
}
@media (pointer: coarse) {
  .segment {
    height: auto;
    min-height: 36px;
    padding: 6px 11px;
  }
  .segmented.compact .segment {
    height: auto;
    min-height: 36px;
    padding: 6px 10px;
  }
}
</style>
