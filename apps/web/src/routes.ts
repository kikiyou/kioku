import { watch, type WatchStopHandle } from 'vue'
import type {
  LocationQuery,
  LocationQueryRaw,
  RouteLocationNormalizedLoaded,
  RouteRecordRaw,
  Router,
} from 'vue-router'

import { api } from './api/endpoints'
import { loadMe } from './composables/useSession'
import { activeLocale, t, type WebMessageKey } from './i18n'
import UnavailablePage from './pages/UnavailablePage.vue'
import { retryTarget } from './unavailable'

export const SETTINGS_SECTIONS = [
  'keys',
  'features',
  'models',
  'routing',
  'schedule',
  'usage',
  'account',
  'audit',
  'transfer',
  'about',
] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]
export type SettingsLegacySection = 'embed' | 'chat'
export type SettingsRouteTarget = SettingsSection | SettingsLegacySection

function normalizeRouteToken(raw: unknown): string | null {
  if (Array.isArray(raw)) return typeof raw[0] === 'string' ? raw[0].trim().toLowerCase() : null
  return typeof raw === 'string' && raw.trim() ? raw.trim().toLowerCase() : null
}

function mapSettingsToken(token: string | null): SettingsSection | null {
  if (!token) return null
  if (token === 'keys') return 'keys'
  if (token === 'features') return 'features'
  if (token === 'models') return 'models'
  if (token === 'routing' || token === 'embed' || token === 'embedding' || token === 'chat') {
    return 'routing'
  }
  if (token === 'schedule') return 'schedule'
  if (token === 'usage') return 'usage'
  if (token === 'account') return 'account'
  if (token === 'audit') return 'audit'
  if (token === 'transfer') return 'transfer'
  if (token === 'about') return 'about'
  return null
}

export function resolveSettingsSection(
  tab: unknown,
  sub?: unknown,
  querySub?: unknown,
): SettingsSection {
  return (
    mapSettingsToken(normalizeRouteToken(sub)) ??
    mapSettingsToken(normalizeRouteToken(querySub)) ??
    mapSettingsToken(normalizeRouteToken(tab)) ??
    'keys'
  )
}

const SETTINGS_SECTION_TITLE_KEYS: Readonly<Record<SettingsSection, WebMessageKey>> = {
  keys: 'route.settings.keys',
  features: 'route.settings.features',
  models: 'route.settings.models',
  routing: 'route.settings.routing',
  schedule: 'route.settings.schedule',
  usage: 'route.settings.usage',
  account: 'route.settings.account',
  audit: 'route.settings.audit',
  transfer: 'route.settings.transfer',
  about: 'route.settings.about',
}

const ROUTE_TITLE_KEYS: Readonly<Record<string, WebMessageKey>> = {
  memories: 'route.memories',
  organize: 'route.organize',
  credentials: 'route.credentials',
  login: 'route.login',
  setup: 'route.setup',
  onboarding: 'route.onboarding',
  authorize: 'route.authorize',
  'database-unavailable': 'route.databaseUnavailable',
  unavailable: 'route.unavailable',
}

export function resolveRouteTitle(
  route: Pick<RouteLocationNormalizedLoaded, 'name' | 'params' | 'query'>,
): string {
  const name = typeof route.name === 'string' ? route.name : ''
  if (name === 'settings') {
    const section = resolveSettingsSection(route.params.tab, route.params.sub, route.query.sub)
    return t('route.titleFormat', { page: t(SETTINGS_SECTION_TITLE_KEYS[section]) })
  }
  const key = ROUTE_TITLE_KEYS[name]
  return key ? t('route.titleFormat', { page: t(key) }) : 'Kioku'
}

export function syncDocumentTitle(
  route: Pick<RouteLocationNormalizedLoaded, 'name' | 'params' | 'query'>,
): void {
  if (typeof document !== 'undefined') {
    document.title = resolveRouteTitle(route)
  }
}

export const routes: RouteRecordRaw[] = [
  { path: '/setup', name: 'setup', component: () => import('./pages/SetupPage.vue') },
  {
    path: '/onboarding',
    name: 'onboarding',
    component: () => import('./pages/ModelOnboardingPage.vue'),
  },
  {
    path: '/database-unavailable',
    name: 'database-unavailable',
    component: () => import('./pages/DatabaseUnavailablePage.vue'),
  },
  { path: '/login', name: 'login', component: () => import('./pages/LoginPage.vue') },
  { path: '/authorize', name: 'authorize', component: () => import('./pages/AuthorizePage.vue') },
  // 静态引入：后端连不上时按需加载的分块也拿不到
  { path: '/unavailable', name: 'unavailable', component: UnavailablePage },
  {
    path: '/',
    component: () => import('./layouts/ConsoleLayout.vue'),
    children: [
      { path: '', name: 'home', redirect: { name: 'memories' } },
      {
        path: 'memories',
        name: 'memories',
        component: () => import('./pages/MemoriesPage.vue'),
      },
      {
        path: 'organize',
        name: 'organize',
        component: () => import('./pages/InboxPage.vue'),
      },
      {
        path: 'inbox',
        redirect: (to) => ({ name: 'organize', query: to.query, hash: to.hash }),
      },
      {
        path: 'credentials',
        name: 'credentials',
        component: () => import('./pages/CredentialsPage.vue'),
      },
      {
        path: 'settings/:tab?/:sub?',
        name: 'settings',
        component: () => import('./pages/SettingsPage.vue'),
      },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: { name: 'memories' } },
]

export const entryRoute = (shortId: string) => ({
  name: 'memories' as const,
  query: { id: shortId },
})

export function resolveBrokenLinkReturn(opts: {
  currentId: string | null
  hasHistoryBack: boolean
  lastOpenedId: string | null
  firstListId: string | null
}): { action: 'back' } | { action: 'replace'; shortId: string | null } {
  if (opts.hasHistoryBack) return { action: 'back' }
  if (opts.lastOpenedId && opts.lastOpenedId !== opts.currentId) {
    return { action: 'replace', shortId: opts.lastOpenedId }
  }
  if (opts.firstListId && opts.firstListId !== opts.currentId) {
    return { action: 'replace', shortId: opts.firstListId }
  }
  return { action: 'replace', shortId: null }
}

export const captureRoute = (draft?: string, baseQuery?: LocationQuery) => {
  const query: LocationQueryRaw = baseQuery ? { ...baseQuery } : {}
  query.capture = '1'
  const clean = draft?.trim()
  if (clean) query.draft = clean
  else delete query.draft
  return { name: 'memories' as const, query }
}

export const createEntryRoute = (baseQuery?: LocationQuery) => {
  const query: LocationQueryRaw = baseQuery ? { ...baseQuery } : {}
  query.create = '1'
  delete query.capture
  delete query.draft
  return { name: 'memories' as const, query }
}

export const credentialRoute = (slug: string) => ({
  name: 'credentials' as const,
  query: { id: slug },
})

export const credentialLogsRoute = () => ({
  name: 'credentials' as const,
  query: { view: 'logs' },
})

export const newCredentialRoute = () => ({
  name: 'credentials' as const,
  query: { new: '1' },
})

export const settingsRoute = (tab: SettingsRouteTarget = 'keys') => ({
  name: 'settings' as const,
  params: { tab },
})

export interface ModelUsageRouteQuery {
  tab?: 'overview' | 'logs' | 'settings'
  range?: '24h' | '7d' | '30d' | '90d'
  kind?: 'embedding' | 'chat_llm'
  purpose?: string
  status?: 'ok' | 'error' | 'cancelled'
  dreamRunId?: string
  jobId?: string
  entryShortId?: string
}

export const modelUsageRoute = (query?: ModelUsageRouteQuery) => {
  const clean: LocationQueryRaw = {}
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (typeof v === 'string' && v.trim()) clean[k] = v.trim()
    }
  }
  return {
    name: 'settings' as const,
    params: { tab: 'usage' as const },
    ...(Object.keys(clean).length > 0 ? { query: clean } : {}),
  }
}

let setupDone = false
let stopTitleLocaleWatch: WatchStopHandle | null = null

export function setupLost(): void {
  setupDone = false
}

const LOGIN_REDIRECT_BLOCKED_PATHS = [
  '/login',
  '/setup',
  '/onboarding',
  '/unavailable',
  '/database-unavailable',
] as const

const ONBOARDING_ALLOWED_ROUTES = new Set<string>([
  'onboarding',
  'authorize',
  'settings',
  'login',
  'unavailable',
  'database-unavailable',
])

export function resolveLoginRedirect(next: unknown): string | { name: 'memories' } {
  const target = retryTarget(next)
  const rawPath = target.split(/[?#]/, 1)[0] ?? target
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath
  if (
    path === '/' ||
    LOGIN_REDIRECT_BLOCKED_PATHS.some(
      (blocked) => path === blocked || path.startsWith(`${blocked}/`),
    )
  ) {
    return { name: 'memories' }
  }
  return target
}

export function installGuards(router: Router): void {
  router.beforeEach(async (to) => {
    if (to.name === 'unavailable') return true
    try {
      if (!setupDone) {
        const status = await api.setupStatus()
        if (status.database.state === 'unavailable' || status.database.state === 'failed') {
          return to.name === 'database-unavailable'
            ? true
            : { name: 'database-unavailable', query: { next: to.fullPath } }
        }
        setupDone = !status.needsSetup
        if (!setupDone) return to.name === 'setup' ? true : { name: 'setup' }
      }
      if (to.name === 'setup' || to.name === 'database-unavailable') return { name: 'memories' }
      const me = await loadMe()
      if (!me) return to.name === 'login' ? true : { name: 'login', query: { next: to.fullPath } }
      if (to.name === 'login') {
        const nextTarget = resolveLoginRedirect(to.query.next)
        if (me.modelOnboardingPending && typeof nextTarget !== 'string') {
          return { name: 'onboarding' }
        }
        return nextTarget
      }
      const routeName = typeof to.name === 'string' ? to.name : ''
      if (me.modelOnboardingPending) {
        return ONBOARDING_ALLOWED_ROUTES.has(routeName) ? true : { name: 'onboarding' }
      }
      if (routeName === 'onboarding') return { name: 'memories' }
      return true
    } catch {
      return { name: 'unavailable', query: { next: to.fullPath } }
    }
  })

  router.afterEach((to) => {
    syncDocumentTitle(to)
  })

  stopTitleLocaleWatch?.()
  stopTitleLocaleWatch = watch(activeLocale, () => {
    syncDocumentTitle(router.currentRoute.value)
  })
}
