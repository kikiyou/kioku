<script setup lang="ts">
import type { ApiKeyView } from '@kioku/contracts'

import { t } from '../i18n'
import type { zhCNSettingsKeysMessages } from '../i18n/messages/zh-CN/settings/keys'
import { icons } from '../icons'
import { envDisplayName } from '../labels'
import { formatRelative, formatTime } from '../time'
import RuntimeLabel from './RuntimeLabel.vue'

type StripKeysPrefix<K> = K extends `settings.keys.${infer S}` ? S : never
type KeysMsgKey = StripKeysPrefix<keyof typeof zhCNSettingsKeysMessages>
const tk = (key: KeysMsgKey, params?: Record<string, string | number>) =>
  t(`settings.keys.${key}`, params)

defineProps<{
  item: ApiKeyView
  credentialsEnabled: boolean
}>()

const emit = defineEmits<{
  edit: [item: ApiKeyView]
  rotate: [item: ApiKeyView]
  revoke: [item: ApiKeyView]
}>()

const credPermLabel = (item: ApiKeyView) =>
  tk(item.canRevealCredentials ? 'permRevealCredentials' : 'permResolveCredentials')
</script>

<template>
  <li class="key-ledger-row">
    <div class="key-ledger-main">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span class="key-ledger-name">{{ item.name }}</span>
        <RuntimeLabel :family="item.runtimeFamily" :size="13" class="text-xs text-muted" />
        <code class="font-mono text-xs text-dimmed">{{ item.prefix }}</code>
      </div>

      <div class="key-ledger-meta flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span v-for="e in item.envs" :key="`e:${e}`" class="k-tag" :title="envDisplayName(e)">
          <UIcon :name="icons.env" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <span>{{ envDisplayName(e) }}</span>
        </span>
        <span v-if="item.allowedRealms === null" class="k-meta-kv text-muted">{{
          tk('realmAll')
        }}</span>
        <span v-else-if="!item.allowedRealms.length" class="k-tag is-warn">
          <UIcon :name="icons.lock" class="k-icon-12" aria-hidden="true" />
          <span>{{ tk('realmGeneric') }}</span>
        </span>
        <span
          v-for="r in item.allowedRealms ?? []"
          :key="`r:${r}`"
          class="k-tag"
          :title="tk('realmTag', { realm: r })"
        >
          <UIcon :name="icons.realm" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <span>{{ tk('realmTag', { realm: r }) }}</span>
        </span>
        <span
          v-for="f in item.focusRealms ?? []"
          :key="`f:${f}`"
          class="k-tag is-neutral border-dashed"
          :title="tk('focusTag', { realm: f })"
        >
          <UIcon :name="icons.focus" class="k-icon-12 k-icon-muted" aria-hidden="true" />
          <span>{{ tk('focusTag', { realm: f }) }}</span>
        </span>
        <span class="k-meta-sep" aria-hidden="true" />
        <span class="k-meta-kv-key text-xs">
          <UIcon
            :name="item.canWrite ? icons.edit : icons.reveal"
            class="k-icon-12"
            aria-hidden="true"
          />
          <span>{{ item.canWrite ? tk('permReadWrite') : tk('permReadOnly') }}</span>
        </span>
        <template v-if="credentialsEnabled && item.canResolveCredentials">
          <span class="k-meta-sep" aria-hidden="true" />
          <span class="k-meta-kv-key text-xs text-toned">
            <UIcon :name="icons.credentials" class="k-icon-12" aria-hidden="true" />
            <span>{{ credPermLabel(item) }}</span>
          </span>
        </template>
      </div>
    </div>

    <div class="key-ledger-aside">
      <time
        v-if="item.lastUsedAt"
        class="text-xs whitespace-nowrap text-dimmed"
        :datetime="item.lastUsedAt"
        :title="formatTime(item.lastUsedAt)"
      >
        {{ formatRelative(item.lastUsedAt) }}
      </time>
      <span v-else class="text-xs whitespace-nowrap text-dimmed">{{ tk('neverUsed') }}</span>

      <div class="flex flex-wrap justify-end gap-1.5">
        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          :icon="icons.edit"
          :label="tk('editAction')"
          class="shrink-0 whitespace-nowrap"
          @click="emit('edit', item)"
        />
        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          :icon="icons.rotate"
          :label="tk('rotateAction')"
          class="shrink-0 whitespace-nowrap"
          @click="emit('rotate', item)"
        />
        <UButton
          size="xs"
          color="error"
          variant="ghost"
          :icon="icons.revoked"
          :label="tk('revokeAction')"
          class="shrink-0 whitespace-nowrap"
          @click="emit('revoke', item)"
        />
      </div>
    </div>
  </li>
</template>

<style scoped>
.key-ledger-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px 16px;
  padding: 12px 4px;
  border-bottom: 1px solid var(--ui-border);
}
.key-ledger-row:hover {
  background: var(--ui-bg-elevated);
}
.key-ledger-main {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  flex: 1 1 18rem;
}
.key-ledger-name {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ui-text-highlighted);
  overflow-wrap: anywhere;
}
.key-ledger-aside {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  flex: none;
}
@media (max-width: 767.98px) {
  .key-ledger-row {
    flex-direction: column;
    gap: 10px;
  }
  .key-ledger-main {
    flex: none;
    width: 100%;
  }
  .key-ledger-aside {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    width: 100%;
  }
  .key-ledger-meta {
    column-gap: 10px;
  }
  .key-ledger-meta .k-meta-sep {
    display: none;
  }
}
</style>
