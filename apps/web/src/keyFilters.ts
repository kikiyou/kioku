import { normalizeSlugList, type ApiKeyView } from '@kioku/contracts'

import { t } from './i18n'
import { envDisplayName } from './labels'
import { runtimeName } from './runtimes'

export const KEY_FILTER_ALL = '__all__'
export const KEY_REALM_UNRESTRICTED = '__unrestricted__'
export const KEY_REALM_GENERIC = '__generic__'

export type KeyPermissionFilter = 'all' | 'credentials' | 'readonly'

export interface KeyFilterState {
  runtime: string
  env: string
  realm: string
  permission: KeyPermissionFilter
  q: string
}

export interface KeyFilterOption {
  value: string
  label: string
  shortLabel: string
  count: number
}

export interface ActiveKeyFilterPill {
  key: 'runtime' | 'env' | 'realm' | 'permission'
  label: string
  runtimeFamily?: string
}

export function createDefaultKeyFilter(): KeyFilterState {
  return {
    runtime: KEY_FILTER_ALL,
    env: KEY_FILTER_ALL,
    realm: KEY_FILTER_ALL,
    permission: 'all',
    q: '',
  }
}

export function countActiveKeyDimensionFilters(filter: KeyFilterState): number {
  let count = 0
  if (filter.runtime !== KEY_FILTER_ALL) count++
  if (filter.env !== KEY_FILTER_ALL) count++
  if (filter.realm !== KEY_FILTER_ALL) count++
  if (filter.permission !== 'all') count++
  return count
}

export function buildActiveKeyFilterPills(filter: KeyFilterState): ActiveKeyFilterPill[] {
  const pills: ActiveKeyFilterPill[] = []
  if (filter.runtime !== KEY_FILTER_ALL) {
    pills.push({
      key: 'runtime',
      label: t('keyFilters.pill.runtime', { value: runtimeName(filter.runtime) }),
      runtimeFamily: filter.runtime,
    })
  }
  if (filter.env !== KEY_FILTER_ALL) {
    pills.push({
      key: 'env',
      label: t('keyFilters.pill.env', { value: envDisplayName(filter.env) }),
    })
  }
  if (filter.realm !== KEY_FILTER_ALL) {
    const realmLabel =
      filter.realm === KEY_REALM_UNRESTRICTED
        ? t('keyFilters.realm.unrestricted')
        : filter.realm === KEY_REALM_GENERIC
          ? t('keyFilters.realm.generic')
          : filter.realm
    pills.push({
      key: 'realm',
      label: t('keyFilters.pill.realm', { value: realmLabel }),
    })
  }
  if (filter.permission !== 'all') {
    pills.push({
      key: 'permission',
      label: t('keyFilters.pill.permission', {
        value:
          filter.permission === 'credentials'
            ? t('keyFilters.permission.credentials')
            : t('keyFilters.permission.readonly'),
      }),
    })
  }
  return pills
}

export function hasActiveKeyFilter(filter: KeyFilterState): boolean {
  return countActiveKeyDimensionFilters(filter) > 0 || filter.q.trim().length > 0
}

export function filterActiveKeys(
  keys: readonly ApiKeyView[],
  filter: KeyFilterState,
): ApiKeyView[] {
  const q = filter.q.trim().toLowerCase()
  return keys.filter((item) => {
    if (filter.runtime !== KEY_FILTER_ALL && item.runtimeFamily !== filter.runtime) {
      return false
    }
    if (filter.env !== KEY_FILTER_ALL && !item.envs.includes(filter.env)) {
      return false
    }
    if (filter.realm === KEY_REALM_UNRESTRICTED) {
      if (item.allowedRealms !== null) return false
    } else if (filter.realm === KEY_REALM_GENERIC) {
      if (item.allowedRealms === null || item.allowedRealms.length > 0) return false
    } else if (filter.realm !== KEY_FILTER_ALL) {
      if (!item.allowedRealms?.includes(filter.realm)) return false
    }
    if (filter.permission === 'credentials' && !item.canResolveCredentials) {
      return false
    }
    if (filter.permission === 'readonly' && item.canWrite) {
      return false
    }
    if (q) {
      const hay = `${item.name} ${item.prefix}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export function buildKeyFilterOptions(
  keys: readonly ApiKeyView[],
  options: { credentialsEnabled?: boolean } = {},
): {
  runtimes: KeyFilterOption[]
  envs: KeyFilterOption[]
  realms: KeyFilterOption[]
  permissions: KeyFilterOption[]
} {
  const credentialsEnabled = options.credentialsEnabled ?? true
  const runtimeCounts = new Map<string, number>()
  const envCounts = new Map<string, number>()
  const realmCounts = new Map<string, number>()
  let unrestrictedCount = 0
  let genericCount = 0
  let credentialCount = 0
  let readonlyCount = 0

  for (const item of keys) {
    runtimeCounts.set(item.runtimeFamily, (runtimeCounts.get(item.runtimeFamily) ?? 0) + 1)
    for (const env of new Set(item.envs)) {
      envCounts.set(env, (envCounts.get(env) ?? 0) + 1)
    }
    if (item.allowedRealms === null) {
      unrestrictedCount++
    } else if (item.allowedRealms.length === 0) {
      genericCount++
    } else {
      for (const realm of new Set(item.allowedRealms)) {
        realmCounts.set(realm, (realmCounts.get(realm) ?? 0) + 1)
      }
    }
    if (item.canResolveCredentials) credentialCount++
    if (!item.canWrite) readonlyCount++
  }

  const runtimes: KeyFilterOption[] = [
    {
      value: KEY_FILTER_ALL,
      label: t('keyFilters.allRuntimesCount', { count: keys.length }),
      shortLabel: t('keyFilters.allRuntimes'),
      count: keys.length,
    },
    ...[...runtimeCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([value, count]) => ({
        value,
        label: t('keyFilters.itemCount', { label: runtimeName(value), count }),
        shortLabel: runtimeName(value),
        count,
      })),
  ]

  const envs: KeyFilterOption[] = [
    {
      value: KEY_FILTER_ALL,
      label: t('keyFilters.allEnvs'),
      shortLabel: t('keyFilters.allEnvs'),
      count: keys.length,
    },
    ...[...envCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([value, count]) => ({
        value,
        label: t('keyFilters.itemCount', { label: envDisplayName(value), count }),
        shortLabel: envDisplayName(value),
        count,
      })),
  ]

  const realms: KeyFilterOption[] = [
    {
      value: KEY_FILTER_ALL,
      label: t('keyFilters.allRealms'),
      shortLabel: t('keyFilters.allRealms'),
      count: keys.length,
    },
    {
      value: KEY_REALM_UNRESTRICTED,
      label:
        unrestrictedCount > 0
          ? t('keyFilters.realm.unrestrictedCount', { count: unrestrictedCount })
          : t('keyFilters.realm.unrestricted'),
      shortLabel: t('keyFilters.realm.unrestricted'),
      count: unrestrictedCount,
    },
    {
      value: KEY_REALM_GENERIC,
      label:
        genericCount > 0
          ? t('keyFilters.realm.genericCount', { count: genericCount })
          : t('keyFilters.realm.generic'),
      shortLabel: t('keyFilters.realm.generic'),
      count: genericCount,
    },
    ...[...realmCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([value, count]) => ({
        value,
        label: t('keyFilters.itemCount', { label: value, count }),
        shortLabel: value,
        count,
      })),
  ]

  const permissions: KeyFilterOption[] = [
    {
      value: 'all',
      label: t('keyFilters.allPermissions'),
      shortLabel: t('keyFilters.allPermissions'),
      count: keys.length,
    },
    ...(credentialsEnabled
      ? [
          {
            value: 'credentials',
            label:
              credentialCount > 0
                ? t('keyFilters.permission.credentialsCount', { count: credentialCount })
                : t('keyFilters.permission.credentials'),
            shortLabel: t('keyFilters.permission.credentials'),
            count: credentialCount,
          },
        ]
      : []),
    {
      value: 'readonly',
      label:
        readonlyCount > 0
          ? t('keyFilters.permission.readonlyCount', { count: readonlyCount })
          : t('keyFilters.permission.readonly'),
      shortLabel: t('keyFilters.permission.readonly'),
      count: readonlyCount,
    },
  ]

  return { runtimes, envs, realms, permissions }
}

export function pruneStaleKeyFilter(
  filter: KeyFilterState,
  options: ReturnType<typeof buildKeyFilterOptions>,
): KeyFilterState {
  const validRuntimes = new Set(options.runtimes.map((o) => o.value))
  const validEnvs = new Set(options.envs.map((o) => o.value))
  const validRealms = new Set(options.realms.map((o) => o.value))
  const validPermissions = new Set(options.permissions.map((o) => o.value))
  return {
    ...filter,
    runtime: validRuntimes.has(filter.runtime) ? filter.runtime : KEY_FILTER_ALL,
    env: validEnvs.has(filter.env) ? filter.env : KEY_FILTER_ALL,
    realm: validRealms.has(filter.realm) ? filter.realm : KEY_FILTER_ALL,
    permission: validPermissions.has(filter.permission) ? filter.permission : 'all',
  }
}

// 与服务端凭据边界规则保持一致（失败即拒绝）：限定场域密钥不能访问未限定场域的凭据
export function countMatchingCredentials(
  scope: { canResolveCredentials: boolean; allowedRealms: readonly string[] | null },
  credentials: readonly { allowedRealms: readonly string[] | null }[],
): number {
  if (!scope.canResolveCredentials) return 0
  if (scope.allowedRealms === null) return credentials.length
  const allowed = normalizeSlugList(scope.allowedRealms)
  if (!allowed.length) return 0
  const allowedSet = new Set(allowed)
  return credentials.filter(
    (cred) =>
      Boolean(cred.allowedRealms?.length) &&
      cred.allowedRealms!.some((r) => allowedSet.has(r.trim().toLowerCase())),
  ).length
}
