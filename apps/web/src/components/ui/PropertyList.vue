<script setup lang="ts">
export interface Property {
  key: string
  label: string
  value?: string | number | null
  icon?: string
  mono?: boolean
  // 值比较长时标签占一行，值另起一行
  stacked?: boolean
}

// 属性列表：标签在左、值在右，组之间一条细线。值要放别的内容时用和 key 同名的插槽
withDefaults(
  defineProps<{
    groups: Property[][]
    density?: 'default' | 'compact'
    divided?: boolean
    labelWidth?: string
    stack?: 'auto' | 'wide' | 'never'
    align?: 'baseline' | 'center'
  }>(),
  {
    density: 'default',
    divided: true,
    labelWidth: undefined,
    stack: 'auto',
    align: 'baseline',
  },
)
</script>

<template>
  <div class="prop-list-wrap">
    <dl
      class="prop-list"
      :class="[
        `is-${density}`,
        `stack-${stack}`,
        { 'is-divided': divided, 'is-align-center': align === 'center' },
      ]"
      :style="labelWidth ? { '--prop-label-width': labelWidth } : undefined"
    >
      <div v-for="(group, index) in groups" :key="index" class="prop-group">
        <div
          v-for="item in group"
          :key="item.key"
          class="prop-row"
          :class="{ 'is-stacked': item.stacked }"
        >
          <dt class="prop-dt">
            <UIcon
              v-if="item.icon"
              :name="item.icon"
              class="k-icon-12 k-icon-muted"
              aria-hidden="true"
            />
            <span>{{ item.label }}</span>
          </dt>
          <dd class="prop-dd" :class="{ 'font-mono': item.mono }">
            <slot :name="item.key" :item="item">{{ item.value ?? '—' }}</slot>
          </dd>
        </div>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.prop-list-wrap {
  container-type: inline-size;
  min-width: 0;
}

.prop-list {
  display: grid;
  grid-template-columns: var(--prop-label-width, minmax(5.5rem, max-content)) minmax(0, 1fr);
  column-gap: 12px;
  margin: 0;
}

.prop-group {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: baseline;
  padding: 8px 0;
}

:where(.prop-list.is-compact) .prop-group {
  padding: 4px 0;
}

.prop-group:first-child {
  padding-top: 0;
}

.prop-group:last-child {
  padding-bottom: 0;
}

.prop-list.is-divided .prop-group + .prop-group {
  border-top: 1px solid var(--ui-border);
}

.prop-row {
  display: contents;
}

.prop-dt {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 2px 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--ui-text-muted);
  white-space: nowrap;
}

.prop-dt :deep([class*='k-icon']) {
  align-self: center;
}

.prop-dd {
  margin: 0;
  min-width: 0;
  padding: 2px 0;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  line-height: 1.6;
  color: var(--ui-text);
  overflow-wrap: anywhere;
}

:where(.prop-list.is-compact) .prop-dt {
  padding: 3px 0;
}

:where(.prop-list.is-compact) .prop-dd {
  padding: 3px 0;
  line-height: 1.55;
}

.prop-list.is-align-center .prop-group {
  align-items: center;
}

.prop-list.is-align-center .prop-dt {
  align-items: center;
  line-height: 22px;
}

.prop-list.is-align-center .prop-dd {
  min-height: 22px;
  line-height: 22px;
}

.prop-row.is-stacked .prop-dt {
  grid-column: 1 / -1;
  padding-bottom: 0;
}

.prop-row.is-stacked .prop-dd {
  grid-column: 1 / -1;
  padding-top: 0;
}

@container (max-width: 560px) {
  .prop-list.stack-wide {
    grid-template-columns: minmax(0, 1fr);
  }

  .prop-list.stack-wide .prop-dt {
    padding-bottom: 0;
    white-space: normal;
  }

  .prop-list.stack-wide .prop-dd {
    padding-top: 0;
    padding-bottom: 6px;
  }

  .prop-list.stack-wide .prop-row:last-child .prop-dd {
    padding-bottom: 0;
  }
}

@container (max-width: 360px) {
  .prop-list:not(.stack-never) {
    grid-template-columns: minmax(0, 1fr);
  }

  .prop-list:not(.stack-never) .prop-dt {
    padding-bottom: 0;
    white-space: normal;
  }

  .prop-list:not(.stack-never) .prop-dd {
    padding-top: 0;
    padding-bottom: 6px;
  }

  .prop-list:not(.stack-never) .prop-row:last-child .prop-dd {
    padding-bottom: 0;
  }
}
</style>
