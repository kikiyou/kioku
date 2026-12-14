<script setup lang="ts">
import type { CredentialMeta } from '@kioku/contracts'

import type { CredentialListMeta, CredentialRealmsDisplay } from '../credentials'
import { icons } from '../icons'

defineProps<{
  item: CredentialMeta
  realms: CredentialRealmsDisplay
  realmIcon: string
  meta: CredentialListMeta
  selected: boolean
}>()

const emit = defineEmits<{ select: [] }>()
</script>

<template>
  <li>
    <button
      type="button"
      class="cred-row"
      :class="{ 'is-selected': selected }"
      :aria-current="selected ? 'true' : undefined"
      @click="emit('select')"
    >
      <span class="row-head">
        <span class="k-truncate row-name">{{ item.label }}</span>
        <span class="row-realms" :class="{ 'font-mono': realms.isMono }" :title="realms.title">
          <UIcon :name="realmIcon" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <span class="k-truncate">{{ realms.text }}</span>
          <span v-if="realms.extraCount > 0" class="k-more-badge">+{{ realms.extraCount }}</span>
        </span>
      </span>

      <span v-if="meta.username || meta.firstUri" class="row-subtitle">
        <span v-if="meta.username" class="row-meta-piece" :title="meta.username ?? undefined">
          <UIcon :name="icons.account" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <span class="k-truncate font-mono">{{ meta.username }}</span>
        </span>
        <span v-if="meta.firstUri" class="row-meta-piece" :title="meta.allUrisTitle">
          <UIcon :name="icons.globe" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <span class="k-truncate font-mono">{{ meta.firstUri }}</span>
          <span v-if="meta.extraUriCount > 0" class="k-more-badge">
            +{{ meta.extraUriCount }}
          </span>
        </span>
      </span>
      <span
        v-else-if="item.description?.trim()"
        class="row-subtitle"
        :title="item.description.trim()"
      >
        <span class="row-meta-piece">
          <UIcon :name="icons.file" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <span class="k-truncate">{{ item.description.trim() }}</span>
        </span>
      </span>

      <span class="row-foot">
        <span class="row-slug-wrap" :title="item.slug">
          <UIcon :name="icons.keys" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <code class="k-truncate font-mono">{{ item.slug }}</code>
        </span>
        <span v-if="item.tags.length" class="row-tags">
          <span
            v-for="tag in item.tags.slice(0, 2)"
            :key="tag"
            class="row-tag font-mono"
            :title="`#${tag}`"
          >
            #{{ tag }}
          </span>
          <span v-if="item.tags.length > 2" class="row-tag-more tabular-nums">
            +{{ item.tags.length - 2 }}
          </span>
        </span>
      </span>
    </button>
  </li>
</template>

<style scoped>
.cred-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 10px 14px;
  border-bottom: 1px solid var(--ui-border-muted);
  text-align: left;
  cursor: pointer;
}
.cred-row:hover:not(.is-selected) {
  background: var(--ui-bg-muted);
}
.cred-row:focus-visible {
  outline-offset: -2px;
}
.cred-row.is-selected {
  border-bottom-color: var(--ui-selected);
  background: var(--ui-selected);
  color: var(--ui-on-selected);
}
.cred-row.is-selected:focus-visible {
  outline-color: var(--ui-on-selected);
}
.cred-row.is-selected .row-realms,
.cred-row.is-selected .row-subtitle,
.cred-row.is-selected .row-foot,
.cred-row.is-selected .row-tag-more,
.cred-row.is-selected .k-icon-muted {
  color: var(--ui-on-selected-muted);
}
.cred-row.is-selected .row-tag,
.cred-row.is-selected .k-more-badge {
  border-color: color-mix(in srgb, var(--ui-on-selected) 25%, transparent);
  background: color-mix(in srgb, var(--ui-on-selected) 14%, transparent);
  color: var(--ui-on-selected);
}
.row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.row-name {
  flex: 1 1 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
}
.row-realms {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 45%;
  font-size: 12px;
  color: var(--ui-text-muted);
  text-align: right;
}
.row-subtitle {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-text-toned);
}
.row-meta-piece {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.row-foot {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-text-dimmed);
}
.row-slug-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 1 1 0;
  min-width: 0;
}
.row-tags {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  max-width: 55%;
  overflow: hidden;
}
.row-tag {
  max-width: 88px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 5px;
  background: var(--ui-bg-elevated);
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-text-muted);
}
.row-tag-more {
  flex: none;
  font-size: 12px;
  color: var(--ui-text-dimmed);
}
</style>
