import {
  effectiveBootMode,
  type CredentialFieldMeta,
  type CredentialMeta,
  type EntryListItem,
} from '@kioku/contracts'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { useQuery } from '@tanstack/vue-query'
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { useRoute, type LocationQuery } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { t } from '../i18n'
import { icons } from '../icons'
import { bootModeLabels, entryKindLabels } from '../labels'
import {
  captureRoute,
  createEntryRoute,
  credentialLogsRoute,
  credentialRoute,
  entryRoute,
  newCredentialRoute,
  settingsRoute,
} from '../routes'
import { formatRelative } from '../time'
import { useSession } from './useSession'

const SEARCH_DELAY_MS = 250
const CREDENTIAL_SEARCH_LIMIT = 10

export const SETTINGS_SUBPAGES: CommandPaletteItem[] = [
  {
    get label() {
      return t('search.settings.keys')
    },
    icon: icons.terminal,
    to: settingsRoute('keys'),
  },
  {
    get label() {
      return t('search.settings.features')
    },
    get suffix() {
      return t('search.settings.featuresSuffix')
    },
    icon: icons.features,
    to: settingsRoute('features'),
  },
  {
    get label() {
      return t('search.settings.models')
    },
    get suffix() {
      return t('search.settings.modelsSuffix')
    },
    icon: icons.models,
    to: settingsRoute('models'),
  },
  {
    get label() {
      return t('search.settings.routing')
    },
    get suffix() {
      return t('search.settings.routingSuffix')
    },
    icon: icons.sliders,
    to: settingsRoute('routing'),
  },
  {
    get label() {
      return t('search.settings.schedule')
    },
    icon: icons.clock,
    to: settingsRoute('schedule'),
  },
  {
    get label() {
      return t('search.settings.usage')
    },
    get suffix() {
      return t('search.settings.usageSuffix')
    },
    icon: icons.barChart,
    to: settingsRoute('usage'),
  },
  {
    get label() {
      return t('search.settings.account')
    },
    icon: icons.account,
    to: settingsRoute('account'),
  },
  {
    get label() {
      return t('search.settings.audit')
    },
    icon: icons.shieldCheck,
    to: settingsRoute('audit'),
  },
  {
    get label() {
      return t('search.settings.transfer')
    },
    icon: icons.archive,
    to: settingsRoute('transfer'),
  },
  {
    get label() {
      return t('search.settings.about')
    },
    icon: icons.info,
    to: settingsRoute('about'),
  },
  {
    get label() {
      return t('search.credentials.logs')
    },
    icon: icons.history,
    to: credentialLogsRoute(),
  },
  {
    get label() {
      return t('search.authorize')
    },
    icon: icons.shieldCheck,
    to: { name: 'authorize' },
  },
]

export interface CredentialSearchMatch {
  cred: CredentialMeta
  matchedField: CredentialFieldMeta | null
  score: number
}

// 仅基于凭据元数据本地匹配，绝不触发明文解密
export function matchCredentialsForSearch(
  credentials: readonly CredentialMeta[],
  rawQuery: string,
  limit = CREDENTIAL_SEARCH_LIMIT,
): CredentialSearchMatch[] {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return []

  const results: CredentialSearchMatch[] = []
  for (const cred of credentials) {
    const slugLower = cred.slug.toLowerCase()
    const labelLower = cred.label.toLowerCase()
    const descLower = (cred.description ?? '').toLowerCase()
    const usernameLower = (cred.username ?? '').toLowerCase()
    const uriMatched = cred.uris.some((uri) => uri.toLowerCase().includes(q))
    const usernameMatched = Boolean(usernameLower && usernameLower.includes(q))

    let matchedField: CredentialFieldMeta | null = null
    const hasHash = q.includes('#')
    for (const field of cred.fieldMeta) {
      const refText = `${slugLower}#${field.name.toLowerCase()}`
      const fieldNameLower = field.name.toLowerCase()
      const fieldLabelLower = (field.label ?? '').toLowerCase()
      if (
        (hasHash && refText.includes(q)) ||
        fieldNameLower.includes(q) ||
        (fieldLabelLower && fieldLabelLower.includes(q))
      ) {
        matchedField = field
        break
      }
    }

    const tagMatched = cred.tags.some((tag) => {
      const lower = tag.toLowerCase()
      return lower.includes(q) || `#${lower}`.includes(q)
    })

    let score = 0
    if (slugLower === q || labelLower === q) score = 100
    else if (slugLower.startsWith(q) || labelLower.startsWith(q)) score = 80
    else if (slugLower.includes(q) || labelLower.includes(q)) score = 60
    else if (usernameMatched || uriMatched) score = 55
    else if (matchedField) score = 50
    else if (tagMatched) score = 40
    else if (descLower.includes(q)) score = 30

    if (score > 0) {
      results.push({ cred, matchedField, score })
    }
  }

  results.sort((a, b) => b.score - a.score || a.cred.slug.localeCompare(b.cred.slug))
  return results.slice(0, limit)
}

export function credentialSearchSuffix(match: CredentialSearchMatch): string {
  const { cred, matchedField } = match
  if (matchedField) {
    return matchedField.label
      ? `${cred.slug}#${matchedField.name} · ${matchedField.label}`
      : `${cred.slug}#${matchedField.name}`
  }
  const identity = [cred.username, cred.uris[0]].filter(Boolean).join(' · ')
  const parts = [cred.slug, identity, cred.description].filter(Boolean)
  return parts.join(' · ')
}

function entrySearchIcon(entry: EntryListItem): string {
  if (entry.kind === 'episode') return icons.messageSquare
  const mode = effectiveBootMode(entry)
  if (mode === 'index') return icons.bookmark
  if (mode === 'full') return icons.pin
  return icons.bookOpen
}

function entrySearchSuffix(entry: EntryListItem): string {
  if (entry.disclosure) return entry.disclosure
  const status =
    entry.kind === 'episode'
      ? entryKindLabels[entry.kind]
      : bootModeLabels[effectiveBootMode(entry)]
  return `${status} · ${formatRelative(entry.updatedAt)}`
}

function itemMatchesQuery(item: CommandPaletteItem, rawQuery: string): boolean {
  const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return false
  const hay = `${item.label ?? ''} ${item.suffix ?? ''}`.toLowerCase()
  return tokens.every((token) => hay.includes(token))
}

export interface BuildConsoleSearchGroupsInput {
  query: string
  pages: readonly CommandPaletteItem[]
  entries: readonly EntryListItem[] | null
  matchedCredentials: readonly CredentialSearchMatch[]
  failure: string | null
  credentialsEnabled?: boolean
  baseQuery?: LocationQuery
  onCapture?: (draft: string) => void
}

function isCredentialRouteItem(item: CommandPaletteItem): boolean {
  const to = item.to
  return typeof to === 'object' && to !== null && 'name' in to && to.name === 'credentials'
}

// 构建 ⌘K 分组：非空搜索存在命中时将命中结果置于快捷操作前，仅保留随手记沉底兜底
export function buildConsoleSearchGroups(
  input: BuildConsoleSearchGroupsInput,
): CommandPaletteGroup<CommandPaletteItem>[] {
  const query = input.query.trim()
  const credsOn = input.credentialsEnabled ?? true
  const subpages = credsOn
    ? SETTINGS_SUBPAGES
    : SETTINGS_SUBPAGES.filter((item) => !isCredentialRouteItem(item))
  const allPages = [...input.pages, ...subpages]
  const captureAction: CommandPaletteItem = input.onCapture
    ? {
        label: query ? t('search.action.captureWithQuery', { query }) : t('search.action.capture'),
        suffix: query
          ? t('search.action.captureWithQuerySuffix')
          : t('search.action.captureSuffix'),
        icon: icons.capture,
        onSelect: () => input.onCapture!(query),
      }
    : {
        label: query ? t('search.action.captureWithQuery', { query }) : t('search.action.capture'),
        suffix: query
          ? t('search.action.captureWithQuerySuffix')
          : t('search.action.captureSuffix'),
        icon: icons.capture,
        to: captureRoute(query, input.baseQuery),
      }
  const staticActions: CommandPaletteItem[] = [
    {
      label: t('search.action.newMemory'),
      suffix: t('search.action.newMemorySuffix'),
      icon: icons.add,
      to: createEntryRoute(input.baseQuery),
    },
    ...(credsOn
      ? [
          {
            label: t('search.action.newCredential'),
            suffix: t('search.action.newCredentialSuffix'),
            icon: icons.credentials,
            to: newCredentialRoute(),
          },
        ]
      : []),
  ]

  const pagesGroup: CommandPaletteGroup<CommandPaletteItem> = {
    id: 'pages',
    label: t('search.group.pages'),
    items: allPages,
  }

  if (!query) {
    return [
      {
        id: 'capture',
        label: t('search.group.quickActions'),
        ignoreFilter: true,
        items: [captureAction, ...staticActions],
      },
      pagesGroup,
    ]
  }

  const entryItems = input.entries ?? []
  const credMatches = credsOn ? input.matchedCredentials : []
  const hasEntryHits = entryItems.length > 0
  const hasCredHits = credMatches.length > 0
  const hasPageHits = allPages.some((item) => itemMatchesQuery(item, query))
  const hasHits = hasEntryHits || hasCredHits || hasPageHits

  const list: CommandPaletteGroup<CommandPaletteItem>[] = []

  if (hasEntryHits) {
    list.push({
      id: 'entries',
      label: t('search.group.memories'),
      ignoreFilter: true,
      items: entryItems.map((entry) => ({
        label: entry.title,
        suffix: entrySearchSuffix(entry),
        icon: entrySearchIcon(entry),
        to: entryRoute(entry.shortId),
      })),
    })
  }

  if (hasCredHits) {
    list.push({
      id: 'credentials',
      label: t('search.group.credentials'),
      ignoreFilter: true,
      items: credMatches.map((match) => ({
        label: match.cred.label,
        suffix: credentialSearchSuffix(match),
        icon: icons.credentials,
        to: credentialRoute(match.cred.slug),
      })),
    })
  }

  if (hasPageHits) {
    list.push(pagesGroup)
  }

  if (input.failure) {
    list.push({
      id: 'error',
      label: t('search.group.error'),
      ignoreFilter: true,
      items: [{ label: input.failure, icon: icons.error, disabled: true }],
    })
  }

  if (hasHits) {
    list.push({
      id: 'capture',
      label: t('search.group.quickActions'),
      ignoreFilter: true,
      items: [captureAction],
    })
    if (!hasPageHits) list.push(pagesGroup)
    return list
  }

  const matchedStatic = staticActions.filter((item) => itemMatchesQuery(item, query))
  list.push({
    id: 'capture',
    label: t('search.group.quickActions'),
    ignoreFilter: true,
    items:
      matchedStatic.length > 0
        ? [...matchedStatic, captureAction]
        : [captureAction, ...staticActions],
  })
  list.push(pagesGroup)
  return list
}

export interface UseConsoleSearchOptions {
  onCapture?: (draft: string) => void
}

// ⌘K 搜索：页面跳转与凭据元数据由本地过滤，记忆经服务端混合检索返回
export function useConsoleSearch(
  pages: Ref<CommandPaletteItem[]>,
  options?: UseConsoleSearchOptions,
) {
  const route = useRoute()
  const { me } = useSession()
  const term = ref('')
  const loading = ref(false)
  const items = ref<EntryListItem[] | null>(null)
  const failure = ref<string | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined
  let seq = 0

  const credentialsEnabled = computed(() => me.data.value?.features?.credentials ?? true)

  // 仅在启用托管凭据、已登录且输入关键词时按需复用凭据元数据缓存，绝不调用 reveal
  const credentialsQuery = useQuery({
    queryKey: ['credentials'] as const,
    queryFn: () => api.credentials(),
    enabled: computed(
      () => credentialsEnabled.value && Boolean(me.data.value) && term.value.trim().length > 0,
    ),
    staleTime: 60_000,
  })

  watch(term, (value) => {
    clearTimeout(timer)
    const query = value.trim()
    const mine = ++seq
    failure.value = null
    if (!query) {
      items.value = null
      loading.value = false
      return
    }
    loading.value = true
    timer = setTimeout(async () => {
      try {
        const res = await api.entries({ q: query, mode: 'lookup', limit: 15 })
        if (mine === seq) items.value = res.items
      } catch (err) {
        if (mine !== seq) return
        items.value = null
        failure.value = err instanceof ApiError ? err.message : t('search.failed')
      } finally {
        if (mine === seq) loading.value = false
      }
    }, SEARCH_DELAY_MS)
  })
  onBeforeUnmount(() => clearTimeout(timer))

  const matchedCredentials = computed(() =>
    credentialsEnabled.value
      ? matchCredentialsForSearch(credentialsQuery.data.value?.items ?? [], term.value)
      : [],
  )

  const groups = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() =>
    buildConsoleSearchGroups({
      query: term.value,
      pages: pages.value,
      entries: items.value,
      matchedCredentials: matchedCredentials.value,
      failure: failure.value,
      credentialsEnabled: credentialsEnabled.value,
      baseQuery: route.name === 'memories' ? route.query : undefined,
      ...(options?.onCapture && route.name !== 'memories' ? { onCapture: options.onCapture } : {}),
    }),
  )

  return { term, loading, groups }
}
