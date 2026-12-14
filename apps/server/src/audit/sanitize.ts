import {
  CREDENTIAL_FIELD_PATTERN,
  CREDENTIAL_SLUG_PATTERN,
  SHORT_ID_PATTERN,
  type AuditAction,
  type AuditTargetType,
} from '@kioku/contracts'

import {
  clipCodePoints,
  redactSecrets,
  sanitizeAuditPurpose,
  stripControlChars,
} from '../http/redact'

export const AUDIT_META_MAX_BYTES = 2_048
export const AUDIT_META_MAX_STRING_CHARS = 200
export const AUDIT_META_MAX_UA_CHARS = 256
export const AUDIT_META_MAX_TITLE_CHARS = 80
export const AUDIT_META_MAX_ARRAY_ITEMS = 32

const AUDIT_META_ALLOWLIST: Record<AuditAction, readonly string[]> = {
  'credential.resolve': [
    'fields',
    'requestedIdentifier',
    'purpose',
    'requestId',
    'batchSize',
    'batchRefCount',
    'requestedSlugs',
    'reason',
  ],
  'credential.reveal': [
    'credentialId',
    'scope',
    'field',
    'fieldNames',
    'fields',
    'purpose',
    'requestId',
    'source',
    'reason',
  ],
  'credential.create': ['fieldCount', 'fieldNames', 'allowedRealms'],
  'credential.update': [
    'changedFields',
    'secretValueChanged',
    'prevAllowedRealms',
    'nextAllowedRealms',
  ],
  'credential.upsert': ['mode', 'secretValueChanged', 'allowedRealms', 'source', 'reason'],
  'credential.delete': ['credentialId', 'allowedRealms'],
  'auth.login': ['trustedDevice', 'userAgent'],
  'auth.session_revoke': ['selfRevoke', 'revokedClientAddress'],
  'auth.password_change': ['revokedOtherSessions', 'reason'],
  'key.create': [
    'keyId',
    'name',
    'runtimeFamily',
    'allowedRealms',
    'canWrite',
    'canResolveCredentials',
    'canRevealCredentials',
  ],
  'key.update': [
    'keyId',
    'name',
    'changedFields',
    'prevAllowedRealms',
    'nextAllowedRealms',
    'prevCanWrite',
    'nextCanWrite',
    'prevCanResolveCredentials',
    'nextCanResolveCredentials',
    'prevCanRevealCredentials',
    'nextCanRevealCredentials',
  ],
  'key.rotate': ['keyId', 'oldKeyId', 'oldPrefix', 'name'],
  'key.revoke': ['keyId', 'name'],
  'device.approve': [
    'requestIp',
    'clientName',
    'platforms',
    'keyNames',
    'allowedRealms',
    'canWrite',
    'canResolveCredentials',
    'canRevealCredentials',
  ],
  'device.claim': ['requestIp', 'claimIp', 'ipMismatch', 'issuedKeys', 'skippedPlatforms'],
  'transfer.export': ['format', 'includeCredentials', 'entryCount', 'credentialCount'],
  'transfer.import': [
    'sourceKind',
    'includeCredentials',
    'conflictStrategy',
    'loreHost',
    'createdEntries',
    'reallocatedEntries',
    'skippedEntries',
    'createdCredentials',
    'skippedCredentials',
  ],
  'entry.delete_permanent': ['entryUuid', 'title', 'kind', 'realms', 'version'],
  'settings.models_update': [
    'addedProviderHosts',
    'removedProviderHosts',
    'updatedProviderHosts',
    'apiKeyRotatedCount',
    'changedSlots',
  ],
  'settings.features_update': ['changedFeatures', 'prevCredentials', 'nextCredentials'],
}

const ALLOWED_ISSUED_KEY_FIELDS = new Set(['id', 'prefix', 'name', 'runtimeFamily'])
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const API_KEY_PREFIX_PATTERN = /^[A-Za-z0-9]{12}$/
// 即使满足 slug / field 字符集，仍拦截明确密钥形态（含小写或经 CredentialSlug 转小写的真实密钥）
const EXPLICIT_SECRET_IDENTIFIER_RE =
  /\b(?:kioku_[a-z0-9]{12}_[a-z0-9]{16,}|(?:ghp|gho|ghu|ghs|ghr)_[a-z0-9]{16,}|github_pat_[a-z0-9_]{20,}|xox[baprs]-[a-z0-9-]{10,}|sk-(?:proj|ant|or-v1|live|test|svcacct)-[a-z0-9_-]{12,}|sk-[0-9a-f]{24,}|sk-(?=[a-z0-9]*[0-9])[a-z0-9]{20,})\b/i // lint-comments: allow

function maxCharsForKey(key: string): number {
  if (key === 'userAgent') return AUDIT_META_MAX_UA_CHARS
  if (key === 'title') return AUDIT_META_MAX_TITLE_CHARS
  return AUDIT_META_MAX_STRING_CHARS
}

function normalizeAuditText(value: string): string {
  return stripControlChars(value).replace(/\s+/g, ' ').trim()
}

function isSafeCredentialSlug(value: string): boolean {
  return CREDENTIAL_SLUG_PATTERN.test(value) && !EXPLICIT_SECRET_IDENTIFIER_RE.test(value)
}

function isCredentialIdentifier(value: string): boolean {
  if (EXPLICIT_SECRET_IDENTIFIER_RE.test(value)) return false
  const hashIdx = value.indexOf('#')
  if (hashIdx === -1) return CREDENTIAL_SLUG_PATTERN.test(value)
  const slug = value.slice(0, hashIdx)
  const field = value.slice(hashIdx + 1)
  return CREDENTIAL_SLUG_PATTERN.test(slug) && CREDENTIAL_FIELD_PATTERN.test(field)
}

function isStructuredTargetId(
  targetType: AuditTargetType | null | undefined,
  value: string,
): boolean {
  if (UUID_PATTERN.test(value)) return true
  switch (targetType) {
    case 'credential':
      return isSafeCredentialSlug(value)
    case 'api_key':
      return API_KEY_PREFIX_PATTERN.test(value)
    case 'entry':
      return SHORT_ID_PATTERN.test(value)
    default:
      return false
  }
}

function cleanString(value: string, maxChars: number): string {
  const cleaned = redactSecrets(stripControlChars(value)).replace(/\s+/g, ' ').trim()
  return clipCodePoints(cleaned, maxChars)
}

function sanitizeFieldValue(key: string, value: unknown): { value: unknown; truncated: boolean } {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return { value, truncated: false }
  }
  if (typeof value === 'string') {
    if (key === 'purpose') {
      const cleaned = sanitizeAuditPurpose(value, AUDIT_META_MAX_STRING_CHARS)
      return {
        value: cleaned,
        truncated: Boolean(cleaned && cleaned.endsWith('…') && !value.trim().endsWith('…')),
      }
    }
    const maxChars = maxCharsForKey(key)
    if (key === 'requestedIdentifier' || key === 'requestedSlugs') {
      const normalized = normalizeAuditText(value)
      const isValidStructured =
        key === 'requestedIdentifier'
          ? isCredentialIdentifier(normalized)
          : isSafeCredentialSlug(normalized)
      const cleaned = isValidStructured
        ? clipCodePoints(normalized, maxChars)
        : cleanString(value, maxChars)
      return {
        value: cleaned,
        truncated: cleaned.endsWith('…') && !value.trim().endsWith('…'),
      }
    }
    const cleaned = cleanString(value, maxChars)
    return {
      value: cleaned,
      truncated: cleaned.endsWith('…') && !value.trim().endsWith('…'),
    }
  }
  if (Array.isArray(value)) {
    const sliced = value.slice(0, AUDIT_META_MAX_ARRAY_ITEMS)
    let truncated = value.length > AUDIT_META_MAX_ARRAY_ITEMS
    const out: unknown[] = []
    for (const item of sliced) {
      if (typeof item === 'string') {
        const res = sanitizeFieldValue(key, item)
        out.push(res.value)
        if (res.truncated) truncated = true
      } else if (key === 'issuedKeys' && item && typeof item === 'object' && !Array.isArray(item)) {
        const cleanObj: Record<string, string> = {}
        for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
          if (ALLOWED_ISSUED_KEY_FIELDS.has(k) && typeof v === 'string') {
            cleanObj[k] = cleanString(v, 100)
          }
        }
        out.push(cleanObj)
      }
    }
    return { value: out, truncated }
  }
  return { value: undefined, truncated: false }
}

function shrinkMetaToBudget(meta: Record<string, unknown>): Record<string, unknown> {
  const bytesOf = (obj: Record<string, unknown>) => Buffer.byteLength(JSON.stringify(obj), 'utf8')
  if (bytesOf(meta) <= AUDIT_META_MAX_BYTES) return meta

  const out: Record<string, unknown> = { ...meta, truncated: true }
  const arrayKeys = Object.keys(out).filter((k) => Array.isArray(out[k]))
  for (const key of arrayKeys) {
    const arr = [...(out[key] as unknown[])]
    while (arr.length > 0 && bytesOf(out) > AUDIT_META_MAX_BYTES) {
      arr.pop()
      out[key] = arr
    }
  }
  if (bytesOf(out) <= AUDIT_META_MAX_BYTES) return out

  for (const key of Object.keys(out).reverse()) {
    if (key === 'truncated') continue
    if (bytesOf(out) <= AUDIT_META_MAX_BYTES) break
    const val = out[key]
    if (typeof val === 'string' && [...val].length > 32) {
      out[key] = clipCodePoints(val, 32)
    }
    if (bytesOf(out) > AUDIT_META_MAX_BYTES) {
      delete out[key]
    }
  }
  return out
}

// 强制按动作白名单过滤并清洗审计 meta，保证未知键剥离且整段 UTF-8 JSON 不超过 2 KB
export function sanitizeAuditMeta(
  action: AuditAction,
  raw: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!raw) return null
  const allowed = AUDIT_META_ALLOWLIST[action]
  if (!allowed) return null
  const out: Record<string, unknown> = {}
  let truncated = false

  for (const key of allowed) {
    if (!Object.hasOwn(raw, key)) continue
    const val = raw[key]
    if (val === undefined) continue
    const sanitized = sanitizeFieldValue(key, val)
    if (sanitized.value === undefined) continue
    if (key === 'purpose' && sanitized.value === null) continue
    out[key] = sanitized.value
    if (sanitized.truncated) truncated = true
  }

  if (Object.keys(out).length === 0) return null
  if (truncated) out.truncated = true
  return shrinkMetaToBudget(out)
}

export function sanitizeAuditText(raw: string | null | undefined, maxChars = 128): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = cleanString(raw, maxChars)
  return cleaned || null
}

// 已通过契约正则校验的结构化目标标识跳过密钥脱敏，防止合法凭据标识被误写为占位符；畸形输入仍走 redactSecrets
export function sanitizeAuditTargetId(
  targetType: AuditTargetType | null | undefined,
  raw: string | null | undefined,
  maxChars = 128,
): string | null {
  if (typeof raw !== 'string') return null
  const normalized = normalizeAuditText(raw)
  if (!normalized) return null
  if (isStructuredTargetId(targetType, normalized)) {
    return clipCodePoints(normalized, maxChars)
  }
  const cleaned = cleanString(raw, maxChars)
  return cleaned || null
}

// 凭据相关拒绝（403 / 越权 404）进程内固定窗口限频：防失控脚本高频刷爆 PG 审计表
export class CredentialDeniedLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>()

  constructor(
    private readonly windowMs = 60_000,
    private readonly maxPerWindow = 10,
    private readonly maxBuckets = 1_000,
  ) {}

  allow(key: string, nowMs = Date.now()): boolean {
    const existing = this.buckets.get(key)
    if (existing) {
      if (existing.resetAt > nowMs) {
        if (existing.count >= this.maxPerWindow) return false
        existing.count += 1
        return true
      }
      // 重建过期桶前先删旧键，刷新 Map 插入序至尾部，防止满桶淘汰误删刚重置的活跃桶
      this.buckets.delete(key)
    }
    if (this.buckets.size >= this.maxBuckets) {
      for (const [k, v] of this.buckets) {
        if (v.resetAt <= nowMs) this.buckets.delete(k)
      }
      if (this.buckets.size >= this.maxBuckets) {
        const oldest = this.buckets.keys().next().value
        if (oldest !== undefined) this.buckets.delete(oldest)
      }
    }
    this.buckets.set(key, { count: 1, resetAt: nowMs + this.windowMs })
    return true
  }

  reset(): void {
    this.buckets.clear()
  }
}
