import { z } from 'zod'

export const AUDIT_CATEGORIES = ['credential', 'auth', 'key', 'data', 'config'] as const
export const AuditCategory = z.enum(AUDIT_CATEGORIES)
export type AuditCategory = z.infer<typeof AuditCategory>

export const AUDIT_OUTCOMES = ['ok', 'denied', 'error'] as const
export const AuditOutcome = z.enum(AUDIT_OUTCOMES)
export type AuditOutcome = z.infer<typeof AuditOutcome>

export const AUDIT_ACTOR_TYPES = ['console', 'key', 'system', 'anonymous'] as const
export const AuditActorType = z.enum(AUDIT_ACTOR_TYPES)
export type AuditActorType = z.infer<typeof AuditActorType>

export const AUDIT_TARGET_TYPES = [
  'credential',
  'api_key',
  'device_grant',
  'session',
  'account',
  'entry',
  'transfer',
  'settings',
] as const
export const AuditTargetType = z.enum(AUDIT_TARGET_TYPES)
export type AuditTargetType = z.infer<typeof AuditTargetType>

export const AUDIT_ACTIONS = [
  'credential.resolve',
  'credential.reveal',
  'credential.create',
  'credential.update',
  'credential.upsert',
  'credential.delete',
  'auth.login',
  'auth.session_revoke',
  'auth.password_change',
  'key.create',
  'key.update',
  'key.rotate',
  'key.revoke',
  'device.approve',
  'device.claim',
  'transfer.export',
  'transfer.import',
  'entry.delete_permanent',
  'settings.models_update',
  'settings.features_update',
] as const
export const AuditAction = z.enum(AUDIT_ACTIONS)
export type AuditAction = z.infer<typeof AuditAction>

function preprocessCsvList(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return undefined
  const rawList = Array.isArray(value)
    ? value.flatMap((v) => (typeof v === 'string' ? v.split(',') : [v]))
    : typeof value === 'string'
      ? value.split(',')
      : [value]
  const cleaned = rawList
    .map((item) => (typeof item === 'string' ? item.trim() : item))
    .filter((item) => item !== '')
  if (cleaned.length === 0) return undefined
  return [...new Set(cleaned)]
}

const AUDIT_ACTION_PATTERN = /^[a-z][a-z0-9_]{1,31}\.[a-z][a-z0-9_]{1,31}$/

const AuditCategoryList = z.preprocess(
  preprocessCsvList,
  z.array(AuditCategory).max(AUDIT_CATEGORIES.length).optional(),
)

const AuditActionList = z.preprocess(
  preprocessCsvList,
  z.array(z.string().regex(AUDIT_ACTION_PATTERN)).max(AUDIT_ACTIONS.length).optional(),
)

const OptionalQueryBool = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase()
    if (lower === 'true' || lower === '1') return true
    if (lower === 'false' || lower === '0') return false
  }
  return value
}, z.boolean().optional())

export const AuditLogQuery = z.object({
  category: AuditCategoryList,
  action: AuditActionList,
  outcome: AuditOutcome.optional(),
  nonOkOnly: OptionalQueryBool,
  targetType: AuditTargetType.optional(),
  targetId: z.string().trim().min(1).max(128).optional(),
  actorType: AuditActorType.optional(),
  actorKeyPrefix: z.string().trim().min(1).max(32).optional(),
  limit: z.preprocess(
    (value) => (value === '' || value === null ? undefined : value),
    z.coerce.number().int().min(1).max(100).default(20),
  ),
  cursor: z.string().max(256).optional(),
})
export type AuditLogQuery = z.infer<typeof AuditLogQuery>

export const AuditLogItem = z
  .object({
    id: z.number().int().positive(),
    category: AuditCategory,
    action: z.string().min(1).max(64),
    outcome: AuditOutcome,
    actorType: AuditActorType,
    actorId: z.string().nullable(),
    actorKeyPrefix: z.string().nullable(),
    actorName: z.string().nullable(),
    actorRuntime: z.string().nullable(),
    targetType: AuditTargetType.nullable(),
    targetId: z.string().nullable(),
    clientIp: z.string().nullable(),
    meta: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'AuditLogItem' })
export type AuditLogItem = z.infer<typeof AuditLogItem>

export const AuditLogListResponse = z
  .object({
    items: z.array(AuditLogItem),
    nextCursor: z.string().nullable(),
    retentionDays: z.number().int().positive(),
  })
  .meta({ id: 'AuditLogListResponse' })
export type AuditLogListResponse = z.infer<typeof AuditLogListResponse>
