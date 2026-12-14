<script lang="ts">
import { parseVersionDisplay, type LocalePreference, type VersionDisplay } from '@kioku/contracts'
import type { DropdownMenuItem } from '@nuxt/ui'

import { buildLocaleMenuItems, LOCALE_PREFERENCE_OPTIONS } from '../components/LocaleSwitch.vue'
import { COLOR_PREFERENCES, type ColorPreference } from '../composables/useColorPreference'
import { localePreference, setLocalePreference, t } from '../i18n'
import { icons } from '../icons'
import { settingsRoute } from '../routes'
import { resolveVersionSummary, type VersionSummary } from '../versionMeta'

export type UserMenuPrefItem = Omit<DropdownMenuItem, 'slot' | 'children'> & {
  slot: 'pref'
  currentValue: string
  children: DropdownMenuItem[][]
}

export type UserMenuVersionItem = Omit<DropdownMenuItem, 'slot' | 'children'> & {
  slot: 'version'
  currentValue?: undefined
  children?: undefined
  summary: VersionSummary
  fullVersion: string
}

export type UserMenuItem =
  | (Omit<DropdownMenuItem, 'slot' | 'children'> & {
      slot?: undefined
      currentValue?: undefined
      children?: DropdownMenuItem[][]
    })
  | UserMenuPrefItem
  | UserMenuVersionItem

export function formatMenuVersionLabel(version: VersionDisplay): string {
  return resolveVersionSummary(version).menuText
}

export function buildUserMenuGroups(options: {
  currentTheme: string
  onSelectTheme: (value: ColorPreference) => void
  currentLocale?: LocalePreference
  onSelectLocale?: (value: LocalePreference) => void
  onLogout: () => void
  version?: VersionDisplay | null | undefined
}): UserMenuItem[][] {
  const currentLocale = options.currentLocale ?? localePreference.value
  const onSelectLocale = options.onSelectLocale ?? setLocalePreference
  const currentThemeOpt =
    COLOR_PREFERENCES.find((o) => o.value === options.currentTheme) ?? COLOR_PREFERENCES[0]!
  const currentLocaleOpt =
    LOCALE_PREFERENCE_OPTIONS.find((o) => o.value === currentLocale) ??
    LOCALE_PREFERENCE_OPTIONS[0]!

  const groups: UserMenuItem[][] = [
    [
      {
        label: t('layout.accountAndDevices'),
        icon: icons.account,
        to: settingsRoute('account'),
      },
    ],
    [
      {
        label: t('theme.label'),
        icon: currentThemeOpt.icon,
        slot: 'pref' as const,
        currentValue: currentThemeOpt.label,
        ui: { content: 'min-w-40 max-w-56' },
        children: [
          COLOR_PREFERENCES.map((option): DropdownMenuItem => ({
            type: 'checkbox',
            label: option.label,
            icon: option.icon,
            checked: options.currentTheme === option.value,
            onSelect: () => options.onSelectTheme(option.value),
          })),
        ],
      },
      {
        label: t('locale.label'),
        icon: icons.globe,
        slot: 'pref' as const,
        currentValue: currentLocaleOpt.label,
        ui: { content: 'min-w-40 max-w-56' },
        children: [buildLocaleMenuItems(currentLocale, onSelectLocale)],
      },
    ],
    [{ label: t('layout.logout'), icon: icons.logout, onSelect: options.onLogout }],
  ]

  if (options.version?.primary) {
    const summary = resolveVersionSummary(options.version)
    groups.push([
      {
        label: `${t('settings.about.title')} · ${summary.menuText}`,
        to: settingsRoute('about'),
        slot: 'version' as const,
        summary,
        fullVersion: options.version.fullVersion || summary.menuText,
        ui: {
          item: 'user-menu-version -m-1 w-[calc(100%+8px)] justify-between px-3 py-2 text-xs/5 text-muted before:inset-0 before:bg-muted data-highlighted:text-highlighted data-highlighted:before:bg-elevated',
        },
      },
    ])
  }

  return groups
}
</script>

<script setup lang="ts">
import type { CommandPaletteItem } from '@nuxt/ui'
import { useKbd, useToast } from '@nuxt/ui/composables'
import { useQuery } from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import BackgroundTasksIndicator from '../components/BackgroundTasksIndicator.vue'
import KiokuMark from '../components/KiokuMark.vue'
import QuickCaptureModal from '../components/QuickCaptureModal.vue'
import {
  cancelUnsavedConfirm,
  confirmDiscard,
  DISCARD_LOGOUT_OPTIONS,
  hasUnsavedChanges,
  restoreUnsavedSources,
  snapshotUnsavedSources,
} from '../composables/unsavedChanges'
import { useColorPreference } from '../composables/useColorPreference'
import { useConsoleSearch } from '../composables/useConsoleSearch'
import { LOGOUT } from '../composables/useLogout'
import { ME_KEY, useSession } from '../composables/useSession'
import { isImeComposing, isTextInputTarget } from '../keyboard'
import { queryClient } from '../query'
import { captureRoute, entryRoute } from '../routes'
import { OPEN_BACKGROUND_TASKS } from '../taskCenter'

const router = useRouter()
const route = useRoute()
const toast = useToast()
const { getKbdKey } = useKbd()
const { me } = useSession()

const captureShortcut = computed(() => {
  const mod = getKbdKey('meta')?.trim() || 'Ctrl'
  return mod === '⌘' ? '⌘J' : `${mod}+J`
})

const quickCaptureOpen = ref(false)
const quickCaptureDraft = ref('')
const backgroundTasksOpen = ref(false)

function openQuickCapture(draft = '') {
  if (route.name === 'memories') {
    void router.replace(captureRoute(draft, route.query))
    return
  }
  quickCaptureDraft.value = draft
  quickCaptureOpen.value = true
}

watch(quickCaptureOpen, (visible) => {
  if (!visible) quickCaptureDraft.value = ''
})

function openEntryFromCapture(shortId: string) {
  void router.push(entryRoute(shortId))
}

function onQuickCaptureMutated() {
  void queryClient.invalidateQueries({ queryKey: ['inbox'] })
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (
    !me.data.value ||
    quickCaptureOpen.value ||
    event.defaultPrevented ||
    isImeComposing(event) ||
    !(event.metaKey || event.ctrlKey) ||
    event.shiftKey ||
    event.altKey ||
    event.key.toLowerCase() !== 'j'
  ) {
    return
  }
  if (isTextInputTarget(event.target)) return
  if (document.querySelector('[role="dialog"], [data-reka-popper-content-wrapper]')) return
  event.preventDefault()
  openQuickCapture()
}

let loggingOut = false
watch(
  () => me.data.value,
  (m) => {
    if (m === null) {
      quickCaptureOpen.value = false
      backgroundTasksOpen.value = false
      userMenuOpen.value = false
      cancelUnsavedConfirm()
      if (!loggingOut) {
        hasUnsavedChanges.value = false
        void router.replace({ name: 'login', query: { next: route.fullPath } })
      }
    }
  },
)

const navOpen = ref(false)
const userMenuOpen = ref(false)
watch(
  () => route.fullPath,
  () => {
    navOpen.value = false
    userMenuOpen.value = false
    quickCaptureOpen.value = false
  },
)

const narrowScreen = window.matchMedia('(max-width: 899.98px)')
const compactHeaderMedia = window.matchMedia('(max-width: 479.98px)')
const isCompactHeader = ref(compactHeaderMedia.matches)
function syncResponsiveMenus(event: MediaQueryListEvent) {
  if (event.matches) {
    userMenuOpen.value = false
  } else {
    navOpen.value = false
  }
}
function syncCompactHeader(event: MediaQueryListEvent) {
  isCompactHeader.value = event.matches
}
onMounted(() => {
  narrowScreen.addEventListener('change', syncResponsiveMenus)
  compactHeaderMedia.addEventListener('change', syncCompactHeader)
  window.addEventListener('keydown', onGlobalKeydown)
})
onBeforeUnmount(() => {
  narrowScreen.removeEventListener('change', syncResponsiveMenus)
  compactHeaderMedia.removeEventListener('change', syncCompactHeader)
  window.removeEventListener('keydown', onGlobalKeydown)
})

const accountButton = ref<{ $el: HTMLElement } | null>(null)
function focusAfterNavClosed(event: Event) {
  if (narrowScreen.matches) return
  event.preventDefault()
  accountButton.value?.$el.focus()
}

// 待确认建议条数与后台长任务状态：与整理页共用 inbox 缓存，运行期间自动轮询
const inbox = useQuery({
  queryKey: ['inbox'] as const,
  queryFn: () => api.inbox(),
  enabled: computed(() => Boolean(me.data.value)),
  staleTime: 30_000,
  refetchInterval: (query) => {
    const d = query.state.data
    return d?.dreamState.running ||
      (d?.dreamState.queued?.length ?? 0) > 0 ||
      d?.embeddingBackfill?.running
      ? 2500
      : false
  },
})
const inboxBadge = computed(() => {
  const count = inbox.data.value?.pendingCount ?? 0
  return count > 0 ? count : undefined
})

interface NavItem {
  label: string
  icon: string
  to: RouteLocationRaw
  routeName: string
  count?: number | undefined
}

const credentialsEnabled = computed(
  () => me.data.value !== null && (me.data.value?.features?.credentials ?? true),
)

const navItems = computed<NavItem[]>(() => [
  {
    label: t('nav.memories'),
    icon: icons.memories,
    to: { name: 'memories' },
    routeName: 'memories',
  },
  {
    label: t('nav.organize'),
    icon: icons.listChecks,
    to: { name: 'organize' },
    routeName: 'organize',
    count: inboxBadge.value,
  },
  ...(credentialsEnabled.value
    ? [
        {
          label: t('nav.credentials'),
          icon: icons.credentials,
          to: { name: 'credentials' },
          routeName: 'credentials',
        },
      ]
    : []),
  {
    label: t('nav.settings'),
    icon: icons.settings,
    to: settingsRoute('keys'),
    routeName: 'settings',
  },
])

const isCurrent = (item: NavItem) => String(route.name) === item.routeName

const pages = computed<CommandPaletteItem[]>(() =>
  navItems.value.map((item) => ({
    label: item.label,
    icon: item.icon,
    to: item.to,
  })),
)
const {
  term: searchTerm,
  loading: searching,
  groups: searchGroups,
} = useConsoleSearch(pages, {
  onCapture: (draft) => {
    searchTerm.value = ''
    openQuickCapture(draft)
  },
})

const colorPreference = useColorPreference()
const displayName = computed(() => me.data.value?.displayName ?? '')
const versionDisplay = computed(() => {
  const raw = me.data.value?.version?.trim()
  return raw ? parseVersionDisplay(raw, me.data.value?.commit) : null
})
const versionSummary = computed(() =>
  versionDisplay.value?.primary ? resolveVersionSummary(versionDisplay.value) : null,
)

const userMenu = computed<UserMenuItem[][]>(() =>
  buildUserMenuGroups({
    currentTheme: colorPreference.current(),
    onSelectTheme: (value) => colorPreference.set(value),
    currentLocale: localePreference.value,
    onSelectLocale: (value) => setLocalePreference(value),
    onLogout: () => void logout(),
    version: versionDisplay.value,
  }),
)

let logoutPending = false
async function logout() {
  if (logoutPending) return
  logoutPending = true
  try {
    if (navOpen.value || userMenuOpen.value) {
      navOpen.value = false
      userMenuOpen.value = false
      await nextTick()
    }
    const prevUnsaved = snapshotUnsavedSources()
    if (!(await confirmDiscard(DISCARD_LOGOUT_OPTIONS))) return
    try {
      await api.logout()
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        restoreUnsavedSources(prevUnsaved)
        toast.add({
          title: err instanceof ApiError ? err.message : t('layout.logoutFailed'),
          color: 'error',
        })
        return
      }
    }
    loggingOut = true
    queryClient.clear()
    queryClient.setQueryData(ME_KEY, null)
    await router.replace({ name: 'login' })
  } finally {
    logoutPending = false
  }
}

provide(LOGOUT, logout)
provide(OPEN_BACKGROUND_TASKS, () => {
  backgroundTasksOpen.value = true
})
</script>

<template>
  <UDashboardGroup class="flex-col">
    <a
      href="#main-content"
      class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:border focus:border-rule focus:bg-default focus:px-3 focus:py-1.5 focus:text-sm focus:font-medium focus:text-highlighted"
    >
      {{ t('layout.skipToMain') }}
    </a>
    <header class="console-header shrink-0 border-b border-rule">
      <div class="console-header-inner k-frame-1840 flex h-13 items-stretch">
        <div class="console-brand-group flex shrink-0 items-center">
          <RouterLink
            :to="{ name: 'memories' }"
            :aria-label="t('layout.brandHomeAria')"
            class="console-brand flex shrink-0 items-center"
          >
            <KiokuMark />
          </RouterLink>
          <RouterLink
            v-if="versionDisplay?.nonReleaseTag"
            :to="settingsRoute('about')"
            :title="t('layout.versionBadgeTitle', { version: versionDisplay.fullVersion })"
            :aria-label="t('layout.versionBadgeTitle', { version: versionDisplay.fullVersion })"
            class="k-tag is-clickable brand-env-tag font-mono"
            :class="versionDisplay.nonReleaseTag === 'dirty' ? 'is-warn' : 'is-neutral'"
          >
            <span>{{ versionDisplay.nonReleaseTag }}</span>
          </RouterLink>
        </div>

        <nav class="desktop-nav shrink-0 items-stretch" :aria-label="t('layout.mainNavAria')">
          <RouterLink
            v-for="item in navItems"
            :key="item.routeName"
            :to="item.to"
            :title="
              item.count
                ? t('layout.navPendingTitle', { label: item.label, count: item.count })
                : undefined
            "
            :aria-current="isCurrent(item) ? 'page' : undefined"
            class="nav-link flex items-center gap-1.5 whitespace-nowrap"
          >
            <UIcon :name="item.icon" class="k-icon-16 nav-icon" aria-hidden="true" />
            {{ item.label }}
            <span v-if="item.count" class="nav-count tabular-nums">
              {{ item.count }}<span class="sr-only">{{ t('layout.pendingSrOnly') }}</span>
            </span>
          </RouterLink>
        </nav>

        <div class="header-actions flex min-w-0 flex-1 items-center justify-end">
          <BackgroundTasksIndicator
            v-model:open="backgroundTasksOpen"
            :dream-state="inbox.data.value?.dreamState ?? null"
            :embedding-backfill="inbox.data.value?.embeddingBackfill ?? null"
          />
          <UButton
            size="sm"
            color="primary"
            variant="outline"
            :icon="icons.capture"
            :label="isCompactHeader ? t('common.quickCaptureShort') : t('common.quickCapture')"
            :title="t('layout.quickCaptureTitle', { shortcut: captureShortcut })"
            class="shrink-0 whitespace-nowrap"
            @click="openQuickCapture()"
          >
            <template #trailing>
              <span class="k-kbd-hint capture-kbd" aria-hidden="true">
                <UKbd value="meta" variant="subtle" />
                <UKbd value="j" variant="subtle" />
              </span>
            </template>
          </UButton>
          <UDashboardSearchButton
            size="sm"
            :label="t('common.search')"
            :aria-label="t('common.search')"
            color="neutral"
            class="shrink-0 whitespace-nowrap"
            :ui="{
              trailing: 'hidden min-[1024px]:flex pointer-coarse:hidden items-center gap-0.5 ms-1',
            }"
          >
            <template #trailing>
              <span class="inline-flex items-center gap-0.5" aria-hidden="true">
                <UKbd value="meta" variant="subtle" />
                <UKbd value="k" variant="subtle" />
              </span>
            </template>
          </UDashboardSearchButton>
          <div class="desktop-account min-w-0 items-center">
            <UDropdownMenu
              v-model:open="userMenuOpen"
              :items="userMenu"
              :content="{ align: 'end' }"
              :ui="{ content: 'min-w-60 max-w-80' }"
            >
              <UButton
                ref="accountButton"
                size="sm"
                :icon="icons.account"
                :label="displayName"
                :title="displayName"
                :trailing-icon="icons.chevronDown"
                color="neutral"
                variant="ghost"
                class="account-trigger min-w-0"
                :aria-label="t('layout.accountMenuAria')"
              />
              <template #content-top="{ sub }">
                <div v-if="!sub" class="border-b border-default px-3 py-2.5">
                  <p
                    class="k-truncate text-sm/5 font-semibold text-highlighted"
                    :title="displayName"
                  >
                    {{ displayName }}
                  </p>
                  <p
                    v-if="me.data.value?.username"
                    class="k-truncate font-mono text-xs/4 text-muted"
                    :title="me.data.value.username"
                  >
                    {{ me.data.value.username }}
                  </p>
                </div>
              </template>
              <template #pref-trailing="{ item }">
                <span v-if="item.currentValue" class="whitespace-nowrap text-xs text-muted">
                  {{ item.currentValue }}
                </span>
                <UIcon
                  :name="icons.chevronRight"
                  class="k-icon-14 k-icon-muted shrink-0"
                  aria-hidden="true"
                />
              </template>
              <template #version="{ item }">
                <span class="flex min-w-0 flex-1 items-center gap-1.5" :title="item.fullVersion">
                  <span class="shrink-0">Kioku</span>
                  <code v-if="item.summary.identifier" class="version-id k-truncate font-mono">{{
                    item.summary.identifier
                  }}</code>
                  <span
                    v-if="item.summary.tag"
                    class="k-tag version-pill font-mono"
                    :class="item.summary.tagTone === 'warn' ? 'is-warn' : 'is-neutral'"
                  >
                    <span>{{ item.summary.tag }}</span>
                  </span>
                </span>
                <UIcon
                  :name="icons.chevronRight"
                  class="k-icon-14 version-chevron shrink-0"
                  aria-hidden="true"
                />
              </template>
            </UDropdownMenu>
          </div>

          <USlideover
            v-model:open="navOpen"
            side="left"
            :title="t('layout.navDrawerTitle')"
            :content="{ onCloseAutoFocus: focusAfterNavClosed }"
            :ui="{ content: 'max-w-72 sm:max-w-72', body: 'p-0 sm:p-0' }"
          >
            <UButton
              size="sm"
              :icon="icons.menu"
              :label="isCompactHeader ? t('layout.navTriggerShort') : t('layout.navDrawerTitle')"
              color="neutral"
              variant="ghost"
              class="mobile-nav-trigger shrink-0 whitespace-nowrap"
              :aria-label="t('layout.openNavAria')"
            />
            <template #body>
              <nav class="border-b border-default px-5 py-2" :aria-label="t('layout.mainNavAria')">
                <RouterLink
                  v-for="item in navItems"
                  :key="item.routeName"
                  :to="item.to"
                  :title="
                    item.count
                      ? t('layout.navPendingTitle', { label: item.label, count: item.count })
                      : undefined
                  "
                  :aria-current="isCurrent(item) ? 'page' : undefined"
                  class="drawer-link flex items-center gap-2 py-2 text-[15px]/6 aria-[current=page]:font-semibold"
                  @click="navOpen = false"
                >
                  <UIcon :name="item.icon" class="k-icon-16 nav-icon" aria-hidden="true" />
                  {{ item.label }}
                  <span v-if="item.count" class="nav-count tabular-nums">
                    {{ item.count }}<span class="sr-only">{{ t('layout.pendingSrOnly') }}</span>
                  </span>
                </RouterLink>
              </nav>
              <div class="space-y-4 px-5 py-4">
                <div>
                  <p class="pb-1.5 text-xs text-muted">{{ t('theme.label') }}</p>
                  <div class="flex flex-wrap gap-1">
                    <UButton
                      v-for="option in COLOR_PREFERENCES"
                      :key="option.value"
                      :icon="option.icon"
                      :label="option.label"
                      :variant="colorPreference.current() === option.value ? 'solid' : 'subtle'"
                      :color="colorPreference.current() === option.value ? 'primary' : 'neutral'"
                      size="sm"
                      :aria-pressed="colorPreference.current() === option.value"
                      @click="colorPreference.set(option.value)"
                    />
                  </div>
                </div>
                <div>
                  <p class="pb-1.5 text-xs text-muted">{{ t('locale.label') }}</p>
                  <div class="flex flex-wrap gap-1">
                    <UButton
                      v-for="option in LOCALE_PREFERENCE_OPTIONS"
                      :key="option.value"
                      :label="option.label"
                      :variant="localePreference === option.value ? 'solid' : 'subtle'"
                      :color="localePreference === option.value ? 'primary' : 'neutral'"
                      size="sm"
                      :aria-pressed="localePreference === option.value"
                      @click="setLocalePreference(option.value)"
                    />
                  </div>
                </div>
                <div class="border-t border-default pt-3">
                  <div class="space-y-0.5 pb-2">
                    <p class="truncate text-sm font-semibold text-highlighted" :title="displayName">
                      {{ displayName }}
                    </p>
                    <p
                      v-if="me.data.value?.username"
                      class="truncate font-mono text-xs text-muted"
                      :title="me.data.value.username"
                    >
                      {{ me.data.value.username }}
                    </p>
                  </div>
                  <RouterLink
                    :to="settingsRoute('account')"
                    class="drawer-account-action flex w-full items-center gap-2 text-left text-sm/6 transition-colors"
                    @click="navOpen = false"
                  >
                    <UIcon
                      :name="icons.account"
                      class="k-icon-16 k-icon-muted"
                      aria-hidden="true"
                    />
                    <span>{{ t('layout.accountAndDevices') }}</span>
                  </RouterLink>
                  <div class="mt-1 border-t border-default pt-1">
                    <button
                      type="button"
                      class="drawer-account-action flex w-full cursor-pointer items-center gap-2 text-left text-sm/6 transition-colors"
                      @click="logout"
                    >
                      <UIcon
                        :name="icons.logout"
                        class="k-icon-16 k-icon-muted"
                        aria-hidden="true"
                      />
                      <span>{{ t('layout.logout') }}</span>
                    </button>
                  </div>
                  <div v-if="versionSummary" class="mt-1 border-t border-default pt-1">
                    <RouterLink
                      :to="settingsRoute('about')"
                      :title="versionDisplay?.fullVersion || versionSummary.menuText"
                      :aria-label="`${t('settings.about.title')} · ${versionSummary.menuText}`"
                      class="drawer-version-link flex w-full items-center justify-between gap-2 text-left text-xs/5 transition-colors"
                      @click="navOpen = false"
                    >
                      <span class="flex min-w-0 items-center gap-1.5">
                        <span class="shrink-0">Kioku</span>
                        <code
                          v-if="versionSummary.identifier"
                          class="version-id k-truncate font-mono"
                          >{{ versionSummary.identifier }}</code
                        >
                        <span
                          v-if="versionSummary.tag"
                          class="k-tag version-pill font-mono"
                          :class="versionSummary.tagTone === 'warn' ? 'is-warn' : 'is-neutral'"
                        >
                          <span>{{ versionSummary.tag }}</span>
                        </span>
                      </span>
                      <UIcon
                        :name="icons.chevronRight"
                        class="k-icon-14 version-chevron shrink-0"
                        aria-hidden="true"
                      />
                    </RouterLink>
                  </div>
                </div>
              </div>
            </template>
          </USlideover>
        </div>
      </div>
    </header>

    <UDashboardSearch
      v-model:search-term="searchTerm"
      :groups="searchGroups"
      :loading="searching"
      :placeholder="t('layout.searchPlaceholder')"
    >
      <template #empty>{{
        searching ? t('layout.searching') : t('layout.searchNoMatch')
      }}</template>
    </UDashboardSearch>

    <QuickCaptureModal
      v-model:open="quickCaptureOpen"
      :initial-text="quickCaptureDraft"
      @applied="onQuickCaptureMutated"
      @created="onQuickCaptureMutated"
      @open-entry="openEntryFromCapture"
    />

    <main
      id="main-content"
      tabindex="-1"
      class="console-main relative flex min-h-0 flex-1 overflow-hidden focus:outline-none"
    >
      <RouterView />
    </main>
  </UDashboardGroup>
</template>

<style scoped>
.console-header,
.console-main {
  background: var(--ui-bg);
}
.console-header-inner {
  gap: 24px;
  padding-inline: 32px;
}
@media (min-width: 1841px) {
  .console-header,
  .console-main {
    background: var(--ui-bg-muted);
  }
  .console-header-inner {
    padding-inline: 16px;
  }
}
.console-brand-group {
  gap: 12px;
}
.brand-env-tag {
  flex: none;
  line-height: 1.3;
}
@media (pointer: fine) {
  .brand-env-tag {
    padding: 0 5px;
  }
}
.desktop-nav {
  display: flex;
}
.desktop-account {
  display: flex;
}
.mobile-nav-trigger {
  display: none;
}
.header-actions {
  gap: 6px;
}
.account-trigger {
  max-width: 12rem;
}
.nav-link {
  position: relative;
  padding-inline: 10px;
}
.nav-link:hover::after,
.nav-link[aria-current='page']::after {
  content: '';
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  height: 1px;
  background: var(--ui-text-highlighted);
  pointer-events: none;
}
.nav-link[aria-current='page'] {
  font-weight: 600;
}
.nav-link[aria-current='page']::after {
  height: 2px;
}
.nav-icon {
  color: var(--ui-text-dimmed);
}
.nav-link[aria-current='page'] .nav-icon,
.drawer-link[aria-current='page'] .nav-icon {
  color: currentColor;
}
.nav-count {
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  color: var(--ui-error);
}
.capture-kbd {
  margin-left: 4px;
}
.drawer-link {
  margin-inline: -12px;
  padding-inline: 10px 12px;
  border-left: 2px solid transparent;
  color: var(--ui-text-toned);
}
.drawer-link:hover {
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
}
.drawer-link[aria-current='page'] {
  border-left-color: var(--ui-rule);
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
}
.drawer-account-action {
  margin-inline: -8px;
  width: calc(100% + 16px);
  padding: 6px 8px;
  color: var(--ui-text);
}
.drawer-account-action:hover {
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
}
.drawer-version-link {
  margin-inline: -8px;
  width: calc(100% + 16px);
  padding: 7px 8px;
  color: var(--ui-text-muted);
}
.drawer-version-link:hover {
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
}
.version-id {
  min-width: 0;
  font-size: 12px;
  color: var(--ui-text-toned);
}
.version-pill {
  flex: none;
  min-height: 19px;
  padding: 0 5px;
  font-size: 12px;
  line-height: 1.25;
}
.version-chevron {
  color: var(--ui-text-dimmed);
}
.drawer-version-link:hover :is(.version-id, .version-chevron),
:deep(.user-menu-version[data-highlighted]) :is(.version-id, .version-chevron),
:deep(.user-menu-version:hover) :is(.version-id, .version-chevron) {
  color: var(--ui-text-highlighted);
}
@media (max-width: 1120px) {
  .console-header-inner {
    gap: 12px;
    padding-inline: 16px;
  }
}
@media (max-width: 1023.98px) {
  .console-header-inner {
    gap: 8px;
    padding-inline: 12px;
  }
  .header-actions {
    gap: 4px;
  }
  .nav-link {
    padding-inline: 7px;
  }
  .account-trigger {
    max-width: 7.5rem;
  }
  .capture-kbd {
    display: none;
  }
}
@media (max-width: 899.98px) {
  .console-header-inner {
    gap: 6px;
    padding-inline: 10px;
  }
  .header-actions {
    gap: 4px;
  }
  .desktop-nav,
  .desktop-account {
    display: none;
  }
  .mobile-nav-trigger {
    display: inline-flex;
  }
}
@media (max-width: 479.98px) {
  .console-header-inner {
    gap: 6px;
    padding-inline: 8px;
  }
  .console-brand-group {
    gap: 8px;
  }
  .brand-env-tag {
    padding-inline: 5px;
  }
  .console-brand :deep(svg) {
    width: auto;
    height: 24px;
  }
  .header-actions {
    gap: 4px;
  }
  .header-actions > :deep(button:not(.task-trigger)) {
    gap: 3px;
    padding-inline: 6px;
  }
}
@media (max-width: 379.98px) {
  .console-header-inner {
    gap: 4px;
    padding-inline: 6px;
  }
  .console-brand-group {
    gap: 6px;
  }
  .brand-env-tag {
    padding-inline: 4px;
  }
  .console-brand :deep(svg) {
    height: 22px;
  }
  .header-actions {
    gap: 3px;
  }
  .header-actions > :deep(button:not(.task-trigger)) {
    padding-inline: 5px;
    font-size: 12px;
  }
}
</style>
