<script setup lang="ts">
import { normalizeSlugList, type ApiKeyView, type IssuedApiKeyResponse } from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, reactive, ref, watch } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { useCopy } from '../composables/useCopy'
import { useCredentialsEnabled } from '../composables/useSession'
import { t } from '../i18n'
import type { zhCNSettingsKeysMessages } from '../i18n/messages/zh-CN/settings/keys'
import { icons } from '../icons'
import {
  buildActiveKeyFilterPills,
  buildKeyFilterOptions,
  countActiveKeyDimensionFilters,
  createDefaultKeyFilter,
  filterActiveKeys,
  hasActiveKeyFilter,
  KEY_FILTER_ALL,
  KEY_REALM_GENERIC,
  KEY_REALM_UNRESTRICTED,
  pruneStaleKeyFilter,
  type ActiveKeyFilterPill,
  type KeyFilterState,
  type KeyPermissionFilter,
} from '../keyFilters'
import { formatTime } from '../time'
import ConsequenceModal from './ConsequenceModal.vue'
import IssueKeyModal from './IssueKeyModal.vue'
import KeysLedgerRow from './KeysLedgerRow.vue'
import RuntimeIcon from './RuntimeIcon.vue'
import SettingsPaneShell from './SettingsPaneShell.vue'
import EmptyState from './ui/EmptyState.vue'
import NoteLine from './ui/NoteLine.vue'
import ReadFailureNote from './ui/ReadFailureNote.vue'
import SectionHeading from './ui/SectionHeading.vue'

type StripKeysPrefix<K> = K extends `settings.keys.${infer S}` ? S : never
type KeysMsgKey = StripKeysPrefix<keyof typeof zhCNSettingsKeysMessages>
const tk = (key: KeysMsgKey, params?: Record<string, string | number>) =>
  t(`settings.keys.${key}`, params)

const toast = useToast()
const queryClient = useQueryClient()
const copy = useCopy()
const credentialsEnabled = useCredentialsEnabled()

const breakableCodeParts = (val: string) => val.replace(/([^:/])\//g, '$1\0/').split('\0')
const origin = computed(() => window.location.origin)
const mcpUrl = computed(() => `${origin.value}/v1/mcp`)
const loginCmd = computed(() => `kioku login ${origin.value}`)
const makeEp = (
  key: string,
  labelKey: KeysMsgKey,
  icon: string,
  value: string,
  copiedKey: KeysMsgKey,
) => ({
  key,
  label: tk(labelKey),
  icon,
  value,
  parts: breakableCodeParts(value),
  copied: tk(copiedKey),
})
const connectItems = computed(() => [
  makeEp('mcp', 'connectMcpLabel', icons.globe, mcpUrl.value, 'connectMcpCopied'),
  makeEp('login', 'connectLoginLabel', icons.terminal, loginCmd.value, 'connectLoginCopied'),
])
const quickConnectItems = computed(() => [connectItems.value[1]!, connectItems.value[0]!])

const keysQuery = useQuery({
  queryKey: ['api-keys'] as const,
  queryFn: () => api.keys(),
})

const activeKeys = computed(() => (keysQuery.data.value?.items ?? []).filter((k) => !k.revokedAt))
const revokedKeys = computed(() => (keysQuery.data.value?.items ?? []).filter((k) => k.revokedAt))
const credentialKeyCount = computed(
  () => activeKeys.value.filter((k) => k.canResolveCredentials).length,
)

const knownRealms = computed(() =>
  normalizeSlugList(
    activeKeys.value.flatMap((k) => [...(k.allowedRealms ?? []), ...(k.focusRealms ?? [])]),
  ),
)

// 多维前端即时筛选状态
const filter = reactive<KeyFilterState>(createDefaultKeyFilter())
const filterOpen = ref(false)
const filterOptions = computed(() =>
  buildKeyFilterOptions(activeKeys.value, { credentialsEnabled: credentialsEnabled.value }),
)
const runtimeChips = computed(() =>
  filterOptions.value.runtimes.filter((o) => o.value !== KEY_FILTER_ALL),
)
const plainFacetGroups = computed(() => {
  const opts = filterOptions.value
  const nonAll = <T extends { value: string }>(list: readonly T[], sentinel = KEY_FILTER_ALL) =>
    list.filter((o) => o.value !== sentinel)
  return [
    ...(opts.envs.length > 1
      ? [{ key: 'env' as const, label: tk('facetEnv'), icon: icons.env, items: nonAll(opts.envs) }]
      : []),
    {
      key: 'realm' as const,
      label: tk('facetRealm'),
      icon: icons.realm,
      items: nonAll(opts.realms),
    },
    {
      key: 'permission' as const,
      label: tk('facetPermission'),
      icon: icons.shieldCheck,
      items: nonAll(opts.permissions, 'all'),
    },
  ]
})
const activeDimCount = computed(() => countActiveKeyDimensionFilters(filter))
const activePills = computed(() => buildActiveKeyFilterPills(filter))
const filterActive = computed(() => hasActiveKeyFilter(filter))
const filteredKeys = computed(() => filterActiveKeys(activeKeys.value, filter))

const statusActiveText = computed(() =>
  tk(activeKeys.value.length === 1 ? 'statusActiveOne' : 'statusActive', {
    count: activeKeys.value.length,
  }),
)
const filterMatchText = computed(() =>
  tk('filterMatchSummary', { matched: filteredKeys.value.length, total: activeKeys.value.length }),
)
const rotateConsequences = computed(() => [
  tk('rotateConfirmConsequence1', { prefix: rotatingTarget.value?.prefix ?? '' }),
  tk('rotateConfirmConsequence2'),
])
const revokeConsequences = computed(() => [
  tk('revokeConfirmConsequence1'),
  tk('revokeConfirmConsequence2'),
])

watch(credentialsEnabled, (enabled) => {
  if (!enabled && filter.permission === 'credentials') {
    filter.permission = 'all'
  }
})

watch(filterOptions, (opts) => {
  if (!keysQuery.data.value) return
  const pruned = pruneStaleKeyFilter(filter, opts)
  if (
    pruned.runtime !== filter.runtime ||
    pruned.env !== filter.env ||
    pruned.realm !== filter.realm ||
    pruned.permission !== filter.permission
  ) {
    Object.assign(filter, {
      runtime: pruned.runtime,
      env: pruned.env,
      realm: pruned.realm,
      permission: pruned.permission,
    })
  }
})

function toggleDim(key: 'runtime' | 'env' | 'realm' | 'permission', value: string) {
  if (key === 'permission') {
    const next = value as KeyPermissionFilter
    filter.permission = filter.permission === next ? 'all' : next
    return
  }
  filter[key] = filter[key] === value ? KEY_FILTER_ALL : value
}

const isDimActive = (key: 'env' | 'realm' | 'permission', value: string) => filter[key] === value
const isMonoFacetChip = (key: 'env' | 'realm' | 'permission', value: string) =>
  key === 'realm' && value !== KEY_REALM_UNRESTRICTED && value !== KEY_REALM_GENERIC
const removePill = (key: ActiveKeyFilterPill['key']) => {
  if (key === 'permission') filter.permission = 'all'
  else filter[key] = KEY_FILTER_ALL
}
const pillIcon = (key: ActiveKeyFilterPill['key']) =>
  key === 'env' ? icons.env : key === 'realm' ? icons.realm : icons.shieldCheck
const clearDimensions = () => Object.assign(filter, { ...createDefaultKeyFilter(), q: filter.q })
const resetFilter = () => Object.assign(filter, createDefaultKeyFilter())

// 窄屏快速接入摘要条折叠状态
const quickConnectOpen = ref(false)

// 签发 / 编辑 460px 右滑抽屉
const modalOpen = ref(false)
const editing = ref<ApiKeyView | null>(null)

const openIssue = () => ((editing.value = null), (modalOpen.value = true))
const openEdit = (item: ApiKeyView) => ((editing.value = item), (modalOpen.value = true))
function closeEditingIf(id: string) {
  if (editing.value?.id !== id) return
  modalOpen.value = false
  editing.value = null
}
const onSaved = () => void queryClient.invalidateQueries({ queryKey: ['api-keys'] })

// 轮换访问密钥：须先经不可逆后果弹窗确认，再生成一次性明文窗口（不可误关）
const rotatingTarget = ref<ApiKeyView | null>(null)
const rotateBusy = ref(false)
const rotateError = ref<string | null>(null)
const rotatedSecret = ref<IssuedApiKeyResponse | null>(null)
const requestRotate = (item: ApiKeyView) => (
  (rotatingTarget.value = item),
  (rotateError.value = null)
)

async function confirmRotate() {
  const target = rotatingTarget.value
  if (!target || rotateBusy.value) return
  rotateBusy.value = true
  rotateError.value = null
  try {
    const res = await api.rotateKey(target.id, {})
    rotatingTarget.value = null
    closeEditingIf(target.id)
    rotatedSecret.value = res
    onSaved()
  } catch (err) {
    rotateError.value = err instanceof ApiError ? err.message : tk('rotateFailed')
  } finally {
    rotateBusy.value = false
  }
}

// 吊销访问密钥
const revoking = ref<ApiKeyView | null>(null)
const revokeBusy = ref(false)
const revokeError = ref<string | null>(null)
const requestRevoke = (item: ApiKeyView) => ((revoking.value = item), (revokeError.value = null))

async function confirmRevoke() {
  const target = revoking.value
  if (!target || revokeBusy.value) return
  revokeBusy.value = true
  revokeError.value = null
  try {
    await api.deleteKey(target.id)
    revoking.value = null
    closeEditingIf(target.id)
    toast.add({ title: tk('revokedToast', { name: target.name }), color: 'success' })
    onSaved()
  } catch (err) {
    revokeError.value = err instanceof ApiError ? err.message : tk('revokeFailed')
  } finally {
    revokeBusy.value = false
  }
}
</script>

<template>
  <SettingsPaneShell :title="tk('title')" canvas-max="1320px" stack-class="" class="keys-pane">
    <template #status>
      <span class="tabular-nums">{{ statusActiveText }}</span>
      <template v-if="credentialsEnabled">
        <span class="status-sep" aria-hidden="true">·</span>
        <span class="tabular-nums">{{
          tk('statusCredential', { count: credentialKeyCount })
        }}</span>
      </template>
      <template v-if="revokedKeys.length > 0">
        <span class="status-sep" aria-hidden="true">·</span>
        <span class="tabular-nums">{{ tk('statusRevoked', { count: revokedKeys.length }) }}</span>
      </template>
    </template>

    <template #actions>
      <UButton size="sm" :icon="icons.add" class="shrink-0 whitespace-nowrap" @click="openIssue">
        {{ tk('issueAction') }}
      </UButton>
      <UButton
        size="sm"
        color="neutral"
        variant="outline"
        :icon="icons.shieldCheck"
        :label="tk('browserAuthorize')"
        :to="{ name: 'authorize' }"
        class="head-authorize-btn shrink-0 whitespace-nowrap"
      />
    </template>

    <div class="k-read-layout has-rail keys-read-layout mx-0">
      <!-- 左侧主区：访问密钥筛选与纸墨清单 -->
      <div class="read-main">
        <!-- 窄屏快速接入命令摘要条（宽屏双栏时右侧辅助轨直接可见，本条自动隐藏） -->
        <section class="k-card quick-connect-strip bg-muted" :aria-label="tk('quickConnectTitle')">
          <div class="quick-connect-head">
            <button
              type="button"
              class="quick-connect-toggle"
              :aria-expanded="quickConnectOpen"
              @click="quickConnectOpen = !quickConnectOpen"
            >
              <UIcon
                :name="quickConnectOpen ? icons.chevronDown : icons.chevronRight"
                class="k-icon-13 k-icon-muted"
                aria-hidden="true"
              />
              <UIcon :name="icons.terminal" class="k-icon-13 k-icon-muted" aria-hidden="true" />
              <span class="shrink-0 font-semibold whitespace-nowrap">{{
                tk('quickConnectTitle')
              }}</span>
              <code class="k-truncate quick-connect-preview flex-1 font-mono text-xs text-muted">{{
                loginCmd
              }}</code>
            </button>
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.copy"
              :label="tk('copyCommand')"
              class="shrink-0 whitespace-nowrap"
              @click="copy(loginCmd, { success: tk('connectLoginCopied') })"
            />
          </div>
          <div v-if="quickConnectOpen" class="quick-connect-body">
            <div v-for="ep in quickConnectItems" :key="ep.key" class="flex flex-col gap-1">
              <div class="flex items-center justify-between gap-1.5">
                <span class="inline-flex items-center gap-1 text-xs text-muted">
                  <UIcon :name="ep.icon" class="k-icon-12" aria-hidden="true" />
                  <span>{{ ep.label }}</span>
                </span>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :icon="icons.copy"
                  :label="t('common.copy')"
                  class="shrink-0 whitespace-nowrap"
                  @click="copy(ep.value, { success: ep.copied })"
                />
              </div>
              <code class="k-code-box connect-code block px-2 py-1.5 text-highlighted"
                ><template v-for="(part, idx) in ep.parts" :key="idx"
                  ><wbr v-if="idx > 0" />{{ part }}</template
                ></code
              >
            </div>
          </div>
        </section>

        <section class="k-section gap-3">
          <SectionHeading :title="tk('sectionTitle')" :icon="icons.keys" :level="2">
            <template #hint>
              <span class="k-count">
                {{
                  filterActive ? `${filteredKeys.length} / ${activeKeys.length}` : activeKeys.length
                }}
              </span>
            </template>
          </SectionHeading>

          <ReadFailureNote v-if="keysQuery.isError.value" :query="keysQuery" />

          <div v-if="keysQuery.isPending.value" class="space-y-2">
            <USkeleton v-for="n in 3" :key="n" class="h-14 w-full" />
          </div>

          <template v-else-if="activeKeys.length">
            <!-- 搜索框 + 单一多维筛选弹层 -->
            <div class="key-filter-bar" role="search" :aria-label="tk('filterRegionAria')">
              <div class="min-w-0 flex-1">
                <UInput
                  v-model="filter.q"
                  size="sm"
                  :icon="icons.search"
                  :placeholder="tk('searchPlaceholder')"
                  :aria-label="tk('searchAria')"
                  :ui="{ base: filter.q ? 'text-[13px]/5 pe-8' : 'text-[13px]/5' }"
                  class="w-full"
                >
                  <template v-if="filter.q" #trailing>
                    <UButton
                      :icon="icons.cancel"
                      size="xs"
                      color="neutral"
                      variant="link"
                      :aria-label="tk('clearSearchAria')"
                      @click="filter.q = ''"
                    />
                  </template>
                </UInput>
              </div>

              <UPopover v-model:open="filterOpen" :content="{ align: 'end', sideOffset: 6 }">
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :icon="icons.filter"
                  :aria-expanded="filterOpen"
                  class="shrink-0 whitespace-nowrap"
                >
                  <span>{{ tk('filterButton') }}</span>
                  <span v-if="activeDimCount" class="k-filter-badge">{{ activeDimCount }}</span>
                </UButton>

                <template #content>
                  <div class="k-popover">
                    <div class="k-popover-head">
                      <span class="k-popover-title">
                        <UIcon
                          :name="icons.filter"
                          class="k-icon-14 k-icon-muted"
                          aria-hidden="true"
                        />
                        <span>{{ tk('filterPopoverTitle') }}</span>
                      </span>
                      <UButton
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        :icon="icons.filterX"
                        :label="t('common.clearFilters')"
                        :disabled="activeDimCount === 0"
                        @click="clearDimensions"
                      />
                    </div>

                    <div class="k-popover-body">
                      <div v-if="runtimeChips.length" class="k-facet-group">
                        <span class="k-facet-label">
                          <UIcon :name="icons.terminal" class="k-icon-13" aria-hidden="true" />
                          <span>{{ tk('facetRuntime') }}</span>
                        </span>
                        <div class="k-facet-chips">
                          <button
                            v-for="opt in runtimeChips"
                            :key="`rt:${opt.value}`"
                            type="button"
                            class="k-chip"
                            :class="{ 'is-active': filter.runtime === opt.value }"
                            :title="opt.shortLabel"
                            @click="toggleDim('runtime', opt.value)"
                          >
                            <RuntimeIcon :family="opt.value" :size="12" />
                            <span class="k-truncate">{{ opt.shortLabel }}</span>
                            <span class="k-count">{{ opt.count }}</span>
                          </button>
                        </div>
                      </div>

                      <div v-for="group in plainFacetGroups" :key="group.key" class="k-facet-group">
                        <span class="k-facet-label">
                          <UIcon :name="group.icon" class="k-icon-13" aria-hidden="true" />
                          <span>{{ group.label }}</span>
                        </span>
                        <div class="k-facet-chips">
                          <button
                            v-for="opt in group.items"
                            :key="`${group.key}:${opt.value}`"
                            type="button"
                            class="k-chip"
                            :class="{
                              'is-active': isDimActive(group.key, opt.value),
                              'font-mono': isMonoFacetChip(group.key, opt.value),
                            }"
                            :title="opt.shortLabel"
                            @click="toggleDim(group.key, opt.value)"
                          >
                            <span class="k-truncate">{{ opt.shortLabel }}</span>
                            <span class="k-count">{{ opt.count }}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </template>
              </UPopover>
            </div>

            <div v-if="filterActive" class="filter-status-strip">
              <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                <span
                  v-for="pill in activePills"
                  :key="pill.key"
                  class="k-filter-pill"
                  :title="pill.label"
                >
                  <RuntimeIcon
                    v-if="pill.runtimeFamily"
                    :family="pill.runtimeFamily"
                    :size="12"
                    class="k-icon-muted"
                  />
                  <UIcon
                    v-else
                    :name="pillIcon(pill.key)"
                    class="k-icon-12 k-icon-muted"
                    aria-hidden="true"
                  />
                  <span class="k-truncate k-filter-pill-text">{{ pill.label }}</span>
                  <button
                    type="button"
                    class="k-filter-pill-remove"
                    :aria-label="tk('removeFilterAria', { label: pill.label })"
                    @click="removePill(pill.key)"
                  >
                    <UIcon :name="icons.cancel" class="k-icon-12" aria-hidden="true" />
                  </button>
                </span>
                <span class="tabular-nums">{{ filterMatchText }}</span>
              </div>
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                :icon="icons.filterX"
                :label="t('common.clearFilters')"
                class="shrink-0 whitespace-nowrap"
                @click="resetFilter"
              />
            </div>

            <ul
              v-if="filteredKeys.length"
              class="key-ledger-list"
              :aria-label="tk('activeListAria')"
            >
              <KeysLedgerRow
                v-for="item in filteredKeys"
                :key="item.id"
                :item="item"
                :credentials-enabled="credentialsEnabled"
                @edit="openEdit"
                @rotate="requestRotate"
                @revoke="requestRevoke"
              />
            </ul>

            <EmptyState
              v-else
              :icon="icons.filterX"
              :title="tk('emptyFilteredTitle')"
              :description="tk('emptyFilteredDesc')"
            >
              <template #actions>
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :icon="icons.filterX"
                  :label="t('common.clearFilters')"
                  @click="resetFilter"
                />
              </template>
            </EmptyState>
          </template>

          <EmptyState
            v-else-if="!keysQuery.isError.value"
            :icon="icons.keys"
            :title="tk('emptyTitle')"
            :description="tk('emptyDesc')"
          >
            <template #actions>
              <UButton size="sm" :icon="icons.add" @click="openIssue">{{
                tk('issueAction')
              }}</UButton>
            </template>
          </EmptyState>

          <details v-if="revokedKeys.length" class="revoked-details pt-1.5">
            <summary class="revoked-summary">
              <UIcon
                :name="icons.chevronRight"
                class="k-icon-13 revoked-chevron"
                aria-hidden="true"
              />
              <UIcon :name="icons.revoked" class="k-icon-13" aria-hidden="true" />
              <span>{{ tk('revokedSummary', { count: revokedKeys.length }) }}</span>
            </summary>
            <ul class="mt-2 border-t border-default text-xs text-muted">
              <li v-for="item in revokedKeys" :key="item.id" class="revoked-row">
                <span>
                  {{ item.name }}{{ tk('revokedPrefixOpen')
                  }}<code class="font-mono">{{ item.prefix }}</code
                  >{{ tk('revokedPrefixClose') }}
                </span>
                <time v-if="item.revokedAt" :datetime="item.revokedAt">
                  {{ tk('revokedAt', { time: formatTime(item.revokedAt) }) }}
                </time>
              </li>
            </ul>
          </details>
        </section>
      </div>

      <!-- 右侧辅助轨（< 916px 隐藏，由顶栏授权按钮与上方快速接入条替代） -->
      <aside class="k-read-rail keys-rail" :aria-label="tk('railAria')">
        <div class="flex flex-col gap-5">
          <section class="flex flex-col gap-2.5">
            <h2 class="k-rail-heading">
              <UIcon :name="icons.plug" class="k-icon-13 k-icon-muted" aria-hidden="true" />
              <span>{{ tk('endpointsHeading') }}</span>
            </h2>

            <div v-for="ep in connectItems" :key="ep.key" class="flex flex-col gap-1">
              <div class="flex items-center justify-between gap-1.5">
                <span class="inline-flex items-center gap-1 text-xs text-muted">
                  <UIcon :name="ep.icon" class="k-icon-12" aria-hidden="true" />
                  <span>{{ ep.label }}</span>
                </span>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  :icon="icons.copy"
                  :label="t('common.copy')"
                  class="shrink-0 whitespace-nowrap"
                  @click="copy(ep.value, { success: ep.copied })"
                />
              </div>
              <code class="k-code-box connect-code block px-2 py-1.5 text-highlighted"
                ><template v-for="(part, idx) in ep.parts" :key="idx"
                  ><wbr v-if="idx > 0" />{{ part }}</template
                ></code
              >
            </div>
          </section>

          <section class="flex flex-col gap-2.5">
            <h2 class="k-rail-heading">
              <UIcon :name="icons.shieldCheck" class="k-icon-13 k-icon-muted" aria-hidden="true" />
              <span>{{ tk('browserAuthorize') }}</span>
            </h2>
            <p class="m-0 text-xs leading-relaxed text-muted">
              {{ tk('browserAuthorizeDescBefore') }}
              <code class="font-mono">kioku login</code>
              {{ tk('browserAuthorizeDescAfter') }}
            </p>
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              :icon="icons.shieldCheck"
              :label="tk('enterCodeAuthorize')"
              :to="{ name: 'authorize' }"
              block
            />
          </section>
        </div>
      </aside>
    </div>

    <IssueKeyModal
      v-model:open="modalOpen"
      :editing="editing"
      :known-realms="knownRealms"
      @saved="onSaved"
      @request-rotate="requestRotate"
      @request-revoke="requestRevoke"
    />

    <ConsequenceModal
      :open="rotatingTarget !== null"
      :title="tk('rotateConfirmTitle', { name: rotatingTarget?.name ?? '' })"
      :consequences="rotateConsequences"
      :action="tk('rotateConfirmAction')"
      :action-icon="icons.rotate"
      :busy="rotateBusy"
      :error="rotateError"
      @confirm="confirmRotate"
      @close="rotatingTarget = null"
    />

    <!-- 轮换后一次性明文窗口禁止误关，只能点确认关闭 -->
    <UModal
      :open="rotatedSecret !== null"
      :title="tk('rotatedModalTitle')"
      :dismissible="false"
      :close="false"
      :ui="{ content: 'max-w-lg sm:max-w-lg' }"
    >
      <template #body>
        <div v-if="rotatedSecret" class="space-y-4">
          <NoteLine tone="warning">{{ tk('rotatedModalWarning') }}</NoteLine>
          <div class="k-secret-box">
            <code class="k-secret-code">{{ rotatedSecret.key }}</code>
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              :icon="icons.copy"
              :label="t('common.copy')"
              class="shrink-0 whitespace-nowrap"
              @click="copy(rotatedSecret.key, { success: tk('rotatedCopied') })"
            />
          </div>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end">
          <UButton :icon="icons.check" @click="rotatedSecret = null">{{
            tk('savedClose')
          }}</UButton>
        </div>
      </template>
    </UModal>

    <ConsequenceModal
      :open="revoking !== null"
      :title="tk('revokeConfirmTitle', { name: revoking?.name ?? '' })"
      :consequences="revokeConsequences"
      :action="tk('revokeConfirmAction')"
      :action-icon="icons.revoked"
      :busy="revokeBusy"
      :error="revokeError"
      @confirm="confirmRevoke"
      @close="revoking = null"
    />
  </SettingsPaneShell>
</template>

<style scoped>
.keys-pane {
  container-type: inline-size;
  container-name: keys-pane;
}
.read-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.quick-connect-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
}
.quick-connect-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 28px;
  padding: 2px;
  font-size: 12px;
  color: var(--ui-text-highlighted);
  text-align: left;
  cursor: pointer;
}
.quick-connect-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  border-top: 1px solid var(--ui-border);
  background: var(--ui-bg);
}
.connect-code {
  overflow-wrap: break-word;
}
.keys-rail {
  display: none;
  min-width: 0;
}
@container keys-pane (min-width: 916px) {
  .keys-pane :deep(.head-authorize-btn),
  .quick-connect-strip {
    display: none;
  }
  .keys-read-layout.has-rail {
    grid-template-columns: minmax(0, 1fr) 296px;
    gap: 28px;
    align-items: start;
  }
  .keys-read-layout.has-rail .keys-rail {
    display: block;
    position: sticky;
    top: 0;
    max-height: none;
    padding-left: 20px;
    border-left: 1px solid var(--ui-border);
  }
}

.key-filter-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.filter-status-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  padding: 5px 0;
  border-bottom: 1px solid var(--ui-border);
  font-size: 12px;
  color: var(--ui-text-muted);
}

.key-ledger-list {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--ui-border);
}

.revoked-summary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--ui-text-muted);
  cursor: pointer;
  list-style: none;
}
.revoked-summary::-webkit-details-marker {
  display: none;
}
.revoked-summary::marker {
  content: '';
}
.revoked-chevron {
  transition: transform 0.15s ease;
}
.revoked-details[open] .revoked-chevron {
  transform: rotate(90deg);
}
.revoked-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
  padding: 8px 2px;
  border-bottom: 1px solid var(--ui-border);
}

@media (max-width: 767.98px) {
  .quick-connect-preview {
    display: none;
  }
}
@media (pointer: coarse) {
  .quick-connect-toggle,
  .revoked-summary {
    min-height: 36px;
  }
}
</style>
