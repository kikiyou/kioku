import type { AuditAction, AuditLogItem, AuditOutcome } from '@kioku/contracts'

import { t, type WebMessageKey } from './i18n'
import { icons } from './icons'
import type { ReadState } from './query'
import { runtimeName } from './runtimes'

export type AuditCategoryFilter = 'all' | 'auth_key' | 'config' | 'data'
export type CredentialAuditActionFilter = 'all' | 'read' | 'write' | 'delete'

export const SYSTEM_AUDIT_CATEGORIES = 'auth,key,data,config'
export const CREDENTIAL_ACTOR_ALL = 'all'
export const CREDENTIAL_ACTOR_CONSOLE = 'console'
export const CREDENTIAL_TARGET_ALL = '__all__'

export interface AuditInfiniteQueryState extends ReadState {
  isError: { readonly value: boolean }
  isFetchNextPageError: { readonly value: boolean }
  isFetchingNextPage: { readonly value: boolean }
  fetchNextPage: () => unknown
}

// 首页已加载且仅翻页失败时把错误收拢到列表底部，重试直接调 fetchNextPage 而不重刷第 1 页
export function resolveAuditErrorQueries(
  query: AuditInfiniteQueryState,
  hasLoadedItems: boolean,
): { errorQuery: ReadState | null; nextPageErrorQuery: ReadState | null } {
  if (!query.isError.value) {
    return { errorQuery: null, nextPageErrorQuery: null }
  }
  if (hasLoadedItems && query.isFetchNextPageError.value) {
    return {
      errorQuery: null,
      nextPageErrorQuery: {
        data: { value: null },
        error: query.error,
        isFetching: query.isFetchingNextPage,
        refetch: () => (!query.isFetching.value ? query.fetchNextPage() : undefined),
      },
    }
  }
  return { errorQuery: query, nextPageErrorQuery: null }
}

// 设置页「安全与变更记录」固定排除 credential，避免高频凭据读取淹没低频系统变更
export function auditCategoryParam(filter: AuditCategoryFilter): string {
  if (filter === 'auth_key') return 'auth,key'
  if (filter === 'config') return 'config'
  if (filter === 'data') return 'data'
  return SYSTEM_AUDIT_CATEGORIES
}

export interface CredentialLogActionOption {
  value: CredentialAuditActionFilter
  label: string
  icon: string
}

export function credentialLogActionOptions(): CredentialLogActionOption[] {
  return [
    { value: 'all', label: t('credentials.logs.actionAll'), icon: icons.history },
    { value: 'read', label: t('credentials.logs.actionRead'), icon: icons.terminal },
    { value: 'write', label: t('credentials.logs.actionWrite'), icon: icons.upload },
    { value: 'delete', label: t('credentials.logs.actionDelete'), icon: icons.remove },
  ]
}

export function credentialLogActionMeta(action: Exclude<CredentialAuditActionFilter, 'all'>): {
  label: string
  icon: string
} {
  if (action === 'read') {
    return { label: t('credentials.logs.actionRead'), icon: icons.terminal }
  }
  if (action === 'write') {
    return { label: t('credentials.logs.actionWrite'), icon: icons.upload }
  }
  return { label: t('credentials.logs.actionDelete'), icon: icons.remove }
}

export function credentialAuditActionParam(
  filter: CredentialAuditActionFilter,
): string | undefined {
  if (filter === 'read') return 'credential.resolve,credential.reveal'
  if (filter === 'write') return 'credential.create,credential.update,credential.upsert'
  if (filter === 'delete') return 'credential.delete'
  return undefined
}

export function encodeCredentialAuditKeyActor(prefix: string): string {
  return `key:${prefix}`
}

export function resolveCredentialAuditActorQuery(actor: string): {
  actorType?: 'console'
  actorKeyPrefix?: string
} {
  if (actor === CREDENTIAL_ACTOR_CONSOLE) return { actorType: 'console' }
  if (actor.startsWith('key:')) {
    const prefix = actor.slice(4).trim()
    if (prefix) return { actorKeyPrefix: prefix }
  }
  return {}
}

const ACTION_LABEL_KEYS: Record<AuditAction, WebMessageKey> = {
  'credential.resolve': 'settings.audit.action.credential.resolve',
  'credential.reveal': 'settings.audit.action.credential.reveal',
  'credential.create': 'settings.audit.action.credential.create',
  'credential.update': 'settings.audit.action.credential.update',
  'credential.upsert': 'settings.audit.action.credential.upsert',
  'credential.delete': 'settings.audit.action.credential.delete',
  'auth.login': 'settings.audit.action.auth.login',
  'auth.session_revoke': 'settings.audit.action.auth.session_revoke',
  'auth.password_change': 'settings.audit.action.auth.password_change',
  'key.create': 'settings.audit.action.key.create',
  'key.update': 'settings.audit.action.key.update',
  'key.rotate': 'settings.audit.action.key.rotate',
  'key.revoke': 'settings.audit.action.key.revoke',
  'device.approve': 'settings.audit.action.device.approve',
  'device.claim': 'settings.audit.action.device.claim',
  'transfer.export': 'settings.audit.action.transfer.export',
  'transfer.import': 'settings.audit.action.transfer.import',
  'entry.delete_permanent': 'settings.audit.action.entry.delete_permanent',
  'settings.models_update': 'settings.audit.action.settings.models_update',
  'settings.features_update': 'settings.audit.action.settings.features_update',
}

const ACTION_ICONS: Record<AuditAction, string> = {
  'credential.resolve': icons.terminal,
  'credential.reveal': icons.reveal,
  'credential.create': icons.add,
  'credential.update': icons.edit,
  'credential.upsert': icons.upload,
  'credential.delete': icons.remove,
  'auth.login': icons.logIn,
  'auth.session_revoke': icons.logout,
  'auth.password_change': icons.lock,
  'key.create': icons.add,
  'key.update': icons.edit,
  'key.rotate': icons.rotate,
  'key.revoke': icons.revoked,
  'device.approve': icons.shieldCheck,
  'device.claim': icons.keys,
  'transfer.export': icons.fileDown,
  'transfer.import': icons.fileUp,
  'entry.delete_permanent': icons.remove,
  'settings.models_update': icons.sliders,
  'settings.features_update': icons.features,
}

export function auditActionLabel(action: string, meta?: Record<string, unknown> | null): string {
  if (action === 'credential.reveal' && meta?.source === 'mcp_reveal') {
    return t('settings.audit.action.credential.revealMcp')
  }
  if (action === 'credential.upsert' && meta?.source === 'mcp_save') {
    return t('settings.audit.action.credential.upsertMcp')
  }
  if (!Object.hasOwn(ACTION_LABEL_KEYS, action)) return action
  return t(ACTION_LABEL_KEYS[action as AuditAction])
}

export function auditActionIcon(action: string): string {
  if (!Object.hasOwn(ACTION_ICONS, action)) return icons.history
  return ACTION_ICONS[action as AuditAction]
}

export function auditOutcomeBadge(
  outcome: AuditOutcome,
): { label: string; toneClass: 'is-err' | 'is-warn' } | null {
  if (outcome === 'denied') {
    return { label: t('settings.audit.outcomeDenied'), toneClass: 'is-err' }
  }
  if (outcome === 'error') {
    return { label: t('settings.audit.outcomeError'), toneClass: 'is-warn' }
  }
  return null
}

// 格式化操作主体：绝不透出内部 key: 前缀或未格式化 UUID
export function formatAuditActor(item: AuditLogItem): { primary: string; prefix: string | null } {
  if (item.actorType === 'console') {
    return { primary: t('settings.audit.actorConsole'), prefix: null }
  }
  if (item.actorType === 'key') {
    const rawName = item.actorName?.replace(/^key:/i, '').trim()
    return {
      primary: rawName || t('settings.audit.actorKeyFallback'),
      prefix: item.actorKeyPrefix,
    }
  }
  if (item.actorType === 'system') {
    return { primary: t('settings.audit.actorSystem'), prefix: null }
  }
  return { primary: t('settings.audit.actorAnonymous'), prefix: null }
}

export interface FormattedAuditTarget {
  label: string | null
  code: string | null
}

export function formatAuditTarget(
  item: AuditLogItem,
  options: { hideTarget?: boolean } = {},
): FormattedAuditTarget | null {
  if (options.hideTarget) return null
  if (item.targetType === 'credential' || item.targetType === 'entry') {
    return item.targetId ? { label: null, code: item.targetId } : null
  }
  if (item.targetType === 'api_key') {
    const name = typeof item.meta?.name === 'string' ? item.meta.name.trim() : ''
    if (!name && !item.targetId) return null
    return { label: name || null, code: item.targetId }
  }
  return null
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function formatCount(count: number, oneKey: WebMessageKey, manyKey: WebMessageKey): string {
  return count === 1 ? t(oneKey) : t(manyKey, { count })
}

function formatFieldNames(names: readonly string[]): string {
  return names.length === 1
    ? t('settings.audit.meta.field', { field: names[0]! })
    : t('settings.audit.meta.fields', { fields: names.join(', ') })
}

function formatTransferStats(
  key: 'settings.audit.meta.exportStats' | 'settings.audit.meta.importStats',
  entries: number,
  credentials: number,
): string {
  return t(key, {
    entries: formatCount(
      entries,
      'settings.audit.meta.memoriesCountOne',
      'settings.audit.meta.memoriesCountMany',
    ),
    credentials: formatCount(
      credentials,
      'settings.audit.meta.credentialsCountOne',
      'settings.audit.meta.credentialsCountMany',
    ),
  })
}

function formatDeniedReason(reason: string | null): string | null {
  if (!reason) return null
  if (reason === 'no_resolve_permission') return t('settings.audit.meta.reasonNoResolvePerm')
  if (reason === 'no_reveal_permission') return t('settings.audit.meta.reasonNoRevealPerm')
  if (reason === 'realm_forbidden') return t('settings.audit.meta.reasonRealmForbidden')
  if (reason === 'forbidden') return t('settings.audit.meta.reasonForbidden')
  if (reason === 'invalid_current_password') return t('settings.audit.meta.reasonInvalidPassword')
  if (reason === 'rate_limited') return t('settings.audit.meta.reasonRateLimited')
  if (reason === 'password_gate_busy') return t('settings.audit.meta.reasonBusy')
  return null
}

// 仅按白名单字段拼装单行可读摘要，绝不序列化未知 meta JSON
export function formatAuditSummary(item: AuditLogItem): string | null {
  const meta = item.meta
  if (!meta) return null
  const parts: string[] = []

  switch (item.action) {
    case 'credential.resolve': {
      const reason = formatDeniedReason(asString(meta.reason))
      if (reason) parts.push(reason)
      const requestedSlugs = !item.targetId ? asStringArray(meta.requestedSlugs) : []
      if (requestedSlugs.length) parts.push(requestedSlugs.join(', '))
      const fields = asStringArray(meta.fields)
      if (fields.length) parts.push(formatFieldNames(fields))
      const fallback = asString(meta.requestedIdentifier)
      if (fallback) parts.push(t('settings.audit.meta.fallbackFrom', { ref: fallback }))
      const batchSize = asNumber(meta.batchSize)
      if (batchSize && batchSize > 1) {
        parts.push(t('settings.audit.meta.batchCount', { count: batchSize }))
      }
      const purpose = asString(meta.purpose)
      if (purpose) parts.push(t('settings.audit.meta.purpose', { purpose }))
      break
    }
    case 'credential.reveal': {
      const reason = formatDeniedReason(asString(meta.reason))
      if (reason) parts.push(reason)
      const fields = asStringArray(meta.fields)
      const field = asString(meta.field)
      if (fields.length) parts.push(formatFieldNames(fields))
      else if (field) parts.push(t('settings.audit.meta.revealField', { field }))
      else if (meta.scope === 'all') parts.push(t('settings.audit.meta.revealAll'))
      const purpose = asString(meta.purpose)
      if (purpose) parts.push(t('settings.audit.meta.purpose', { purpose }))
      break
    }
    case 'credential.create': {
      const names = asStringArray(meta.fieldNames)
      if (names.length) parts.push(formatFieldNames(names))
      break
    }
    case 'credential.update': {
      if (meta.secretValueChanged === true) parts.push(t('settings.audit.meta.secretChanged'))
      if ('prevAllowedRealms' in meta || 'nextAllowedRealms' in meta) {
        parts.push(t('settings.audit.meta.realmsChanged'))
      }
      const changed = asStringArray(meta.changedFields)
      if (changed.length && parts.length === 0) {
        parts.push(
          formatCount(
            changed.length,
            'settings.audit.meta.changedFieldsOne',
            'settings.audit.meta.changedFields',
          ),
        )
      }
      break
    }
    case 'credential.upsert': {
      const reason = formatDeniedReason(asString(meta.reason))
      if (reason) parts.push(reason)
      if (meta.mode === 'create') parts.push(t('settings.audit.meta.upsertCreate'))
      else if (meta.mode === 'update') parts.push(t('settings.audit.meta.upsertUpdate'))
      if (meta.secretValueChanged === true) parts.push(t('settings.audit.meta.secretChanged'))
      break
    }
    case 'auth.login': {
      if (meta.trustedDevice === true) parts.push(t('settings.audit.meta.trustedDevice'))
      break
    }
    case 'auth.session_revoke': {
      if (meta.selfRevoke === true) parts.push(t('settings.audit.meta.selfRevoke'))
      const revokedIp = asString(meta.revokedClientAddress)
      if (revokedIp) parts.push(revokedIp)
      break
    }
    case 'auth.password_change': {
      const reason = formatDeniedReason(asString(meta.reason))
      if (reason) parts.push(reason)
      const revoked = asNumber(meta.revokedOtherSessions)
      if (revoked && revoked > 0) {
        parts.push(
          formatCount(
            revoked,
            'settings.audit.meta.revokedOthersOne',
            'settings.audit.meta.revokedOthers',
          ),
        )
      }
      break
    }
    case 'key.update': {
      const changed = asStringArray(meta.changedFields)
      if (changed.length) {
        parts.push(
          formatCount(
            changed.length,
            'settings.audit.meta.changedFieldsOne',
            'settings.audit.meta.changedFields',
          ),
        )
      }
      break
    }
    case 'key.rotate': {
      const oldPrefix = asString(meta.oldPrefix)
      if (oldPrefix) parts.push(t('settings.audit.meta.rotatedFrom', { prefix: oldPrefix }))
      break
    }
    case 'device.approve': {
      const platforms = asStringArray(meta.platforms).map((p) => runtimeName(p))
      if (platforms.length) parts.push(platforms.join(' · '))
      const reqIp = asString(meta.requestIp)
      if (reqIp) parts.push(reqIp)
      break
    }
    case 'device.claim': {
      const issued = Array.isArray(meta.issuedKeys) ? meta.issuedKeys.length : 0
      if (issued > 0) {
        parts.push(
          formatCount(
            issued,
            'settings.audit.meta.issuedKeysCountOne',
            'settings.audit.meta.issuedKeysCount',
          ),
        )
      }
      if (meta.ipMismatch === true) {
        const requestIp = asString(meta.requestIp) ?? '—'
        const claimIp = asString(meta.claimIp) ?? '—'
        parts.push(t('settings.audit.meta.ipMismatch', { requestIp, claimIp }))
      }
      break
    }
    case 'transfer.export': {
      const fmt = asString(meta.format)
      if (fmt) parts.push(fmt.toUpperCase())
      const entries = asNumber(meta.entryCount)
      const creds = asNumber(meta.credentialCount)
      if (entries !== null && creds !== null) {
        parts.push(formatTransferStats('settings.audit.meta.exportStats', entries, creds))
      }
      break
    }
    case 'transfer.import': {
      const entries = asNumber(meta.createdEntries)
      const creds = asNumber(meta.createdCredentials)
      if (entries !== null && creds !== null) {
        parts.push(formatTransferStats('settings.audit.meta.importStats', entries, creds))
      }
      const host = asString(meta.loreHost)
      if (host) parts.push(host)
      break
    }
    case 'entry.delete_permanent': {
      const title = asString(meta.title)
      if (title) parts.push(title)
      break
    }
    case 'settings.models_update': {
      const added = asStringArray(meta.addedProviderHosts).length
      const removed = asStringArray(meta.removedProviderHosts).length
      const updated = asStringArray(meta.updatedProviderHosts).length
      const providersChanged = added + removed + updated
      if (providersChanged > 0) {
        parts.push(
          formatCount(
            providersChanged,
            'settings.audit.meta.modelsProvidersChangedOne',
            'settings.audit.meta.modelsProvidersChanged',
          ),
        )
      }
      const rotated = asNumber(meta.apiKeyRotatedCount)
      if (rotated && rotated > 0) {
        parts.push(
          formatCount(
            rotated,
            'settings.audit.meta.modelsApiKeyRotatedOne',
            'settings.audit.meta.modelsApiKeyRotated',
          ),
        )
      }
      const slots = asStringArray(meta.changedSlots)
      if (slots.length) {
        parts.push(
          formatCount(
            slots.length,
            'settings.audit.meta.modelsSlotsChangedOne',
            'settings.audit.meta.modelsSlotsChanged',
          ),
        )
      }
      break
    }
    case 'settings.features_update': {
      if (meta.nextCredentials === true) {
        parts.push(t('settings.audit.meta.featuresCredentialsEnabled'))
      } else if (meta.nextCredentials === false) {
        parts.push(t('settings.audit.meta.featuresCredentialsDisabled'))
      }
      break
    }
    default:
      break
  }

  return parts.length ? parts.join(' · ') : null
}
