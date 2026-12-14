import { createRoute, z } from '@hono/zod-openapi'
import {
  ApiKeyListQuery,
  ApiKeyListResponse,
  ApiKeyView,
  CreateApiKeyRequest,
  CREDENTIALS_DISABLED_CODE,
  ErrorResponse,
  IssuedApiKeyResponse,
  RotateApiKeyRequest,
  UpdateApiKeyRequest,
} from '@kioku/contracts'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'

import { consoleAuditActor } from '../audit/context'
import { AuditService } from '../audit/service'
import { generateApiKey } from '../auth/keys'
import { apiKeys } from '../db/schema'
import type { Deps } from '../http/env'
import { jsonBody, jsonResponse, router } from '../http/openapi'
import { localeOf, t } from '../i18n'
import { MemoryError } from '../memory/errors'
import { isCredentialsEnabled } from '../system/features'

const errors = {
  400: jsonResponse('请求不合法', ErrorResponse),
  401: jsonResponse('未登录', ErrorResponse),
  403: jsonResponse('当前状态不允许该操作', ErrorResponse),
  404: jsonResponse('访问密钥不存在', ErrorResponse),
}

const IdParams = z.object({ id: z.uuid() })

type ApiKeyRow = typeof apiKeys.$inferSelect

function normalizeFocusRealms(value: readonly string[] | null | undefined): string[] | null {
  if (!value || !value.length) return null
  return [...value]
}

function toApiKeyView(row: ApiKeyRow): ApiKeyView {
  return {
    id: row.id,
    name: row.name,
    runtimeFamily: row.runtimeFamily,
    prefix: row.prefix,
    envs: row.envs,
    allowedRealms: row.allowedRealms,
    focusRealms: row.focusRealms,
    canWrite: row.canWrite,
    canResolveCredentials: row.canResolveCredentials,
    canRevealCredentials: row.canRevealCredentials,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  }
}

const listRoute = createRoute({
  method: 'get',
  path: '/console/keys',
  tags: ['keys'],
  summary: '列出访问密钥（默认仅有效密钥，传 includeRevoked=true 包含已吊销密钥）',
  request: { query: ApiKeyListQuery },
  responses: { 200: jsonResponse('访问密钥列表', ApiKeyListResponse), ...errors },
})

const createRouteDef = createRoute({
  method: 'post',
  path: '/console/keys',
  tags: ['keys'],
  summary: '签发新的终端访问密钥（明文仅返回一次）',
  request: { body: jsonBody(CreateApiKeyRequest) },
  responses: { 201: jsonResponse('已签发', IssuedApiKeyResponse), ...errors },
})

const updateRoute = createRoute({
  method: 'patch',
  path: '/console/keys/{id}',
  tags: ['keys'],
  summary: '更新访问密钥的名称、场域边界、默认场景或权限开关',
  request: { params: IdParams, body: jsonBody(UpdateApiKeyRequest) },
  responses: { 200: jsonResponse('已更新', ApiKeyView), ...errors },
})

const rotateRoute = createRoute({
  method: 'post',
  path: '/console/keys/{id}/rotate',
  tags: ['keys'],
  summary: '轮换访问密钥：立即吊销旧密钥并按原场域边界与场景配置签发新密钥',
  request: { params: IdParams, body: jsonBody(RotateApiKeyRequest) },
  responses: { 200: jsonResponse('已轮换', IssuedApiKeyResponse), ...errors },
})

const deleteRoute = createRoute({
  method: 'delete',
  path: '/console/keys/{id}',
  tags: ['keys'],
  summary: '吊销指定访问密钥',
  request: { params: IdParams },
  responses: { 204: { description: '已吊销' }, ...errors },
})

export function keyRoutes(deps: Deps) {
  const trustedProxies = deps.trustedProxies ?? 0
  const audit = deps.audit ?? new AuditService(deps.db, deps.logger)
  return router()
    .openapi(listRoute, async (c) => {
      const { includeRevoked } = c.req.valid('query')
      const base = deps.db.select().from(apiKeys)
      const rows = await (includeRevoked ? base : base.where(isNull(apiKeys.revokedAt))).orderBy(
        desc(apiKeys.createdAt),
      )
      return c.json({ items: rows.map(toApiKeyView) }, 200)
    })
    .openapi(createRouteDef, async (c) => {
      const body = c.req.valid('json')
      const actor = consoleAuditActor(c, trustedProxies)
      const generated = generateApiKey()
      const { inserted, emitAudit } = await deps.db.transaction(async (tx) => {
        const credentialsEnabled = await isCredentialsEnabled(tx)
        const canResolveCredentials = credentialsEnabled ? body.canResolveCredentials : false
        const canRevealCredentials = credentialsEnabled ? body.canRevealCredentials : false
        const [row] = await tx
          .insert(apiKeys)
          .values({
            name: body.name,
            runtimeFamily: body.runtimeFamily,
            prefix: generated.prefix,
            secretHash: generated.secretHash,
            envs: body.envs,
            allowedRealms: body.allowedRealms,
            focusRealms: normalizeFocusRealms(body.focusRealms),
            canWrite: body.canWrite,
            canResolveCredentials,
            canRevealCredentials,
          })
          .returning()
        const emit = await audit.recordInTx(tx, {
          ...actor,
          category: 'key',
          action: 'key.create',
          outcome: 'ok',
          targetType: 'api_key',
          targetId: row!.prefix,
          meta: {
            keyId: row!.id,
            name: row!.name,
            runtimeFamily: row!.runtimeFamily,
            allowedRealms: row!.allowedRealms,
            canWrite: row!.canWrite,
            canResolveCredentials: row!.canResolveCredentials,
            canRevealCredentials: row!.canRevealCredentials,
          },
        })
        return { inserted: row!, emitAudit: emit }
      })
      emitAudit()
      c.header('Cache-Control', 'no-store')
      return c.json({ key: generated.plaintext, item: toApiKeyView(inserted) }, 201)
    })
    .openapi(updateRoute, async (c) => {
      const { id } = c.req.valid('param')
      const body = c.req.valid('json')
      const actor = consoleAuditActor(c, trustedProxies)
      const result = await deps.db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(apiKeys)
          .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
          .for('update')
        if (!existing) return { kind: 'not_found' as const }
        const credentialsEnabled = await isCredentialsEnabled(tx)
        if (
          !credentialsEnabled &&
          ((body.canResolveCredentials === true && !existing.canResolveCredentials) ||
            (body.canRevealCredentials === true && !existing.canRevealCredentials))
        ) {
          return { kind: 'credentials_disabled' as const }
        }
        const nextCanResolve = body.canResolveCredentials ?? existing.canResolveCredentials
        // 关闭凭据注入权限时自动级联清空明文读取权限；单独请求开启明文读取但当前无注入权限时返回 400
        const nextCanReveal =
          body.canResolveCredentials === false
            ? false
            : (body.canRevealCredentials ?? existing.canRevealCredentials)
        if (nextCanReveal && !nextCanResolve) {
          return { kind: 'invalid_reveal' as const }
        }
        const [updated] = await tx
          .update(apiKeys)
          .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.runtimeFamily !== undefined ? { runtimeFamily: body.runtimeFamily } : {}),
            ...(body.envs !== undefined ? { envs: body.envs } : {}),
            ...(body.allowedRealms !== undefined ? { allowedRealms: body.allowedRealms } : {}),
            ...(body.focusRealms !== undefined
              ? { focusRealms: normalizeFocusRealms(body.focusRealms) }
              : {}),
            ...(body.canWrite !== undefined ? { canWrite: body.canWrite } : {}),
            ...(body.canResolveCredentials !== undefined
              ? { canResolveCredentials: body.canResolveCredentials }
              : {}),
            ...(body.canRevealCredentials !== undefined ||
            nextCanReveal !== existing.canRevealCredentials
              ? { canRevealCredentials: nextCanReveal }
              : {}),
          })
          .where(eq(apiKeys.id, existing.id))
          .returning()
        if (!updated) return { kind: 'not_found' as const }
        const realmsChanged =
          JSON.stringify(existing.allowedRealms) !== JSON.stringify(updated.allowedRealms)
        const canWriteChanged = existing.canWrite !== updated.canWrite
        const canResolveChanged = existing.canResolveCredentials !== updated.canResolveCredentials
        const canRevealChanged = existing.canRevealCredentials !== updated.canRevealCredentials
        const changedFields: string[] = []
        if (existing.name !== updated.name) changedFields.push('name')
        if (existing.runtimeFamily !== updated.runtimeFamily) changedFields.push('runtimeFamily')
        if (JSON.stringify(existing.envs) !== JSON.stringify(updated.envs)) {
          changedFields.push('envs')
        }
        if (realmsChanged) changedFields.push('allowedRealms')
        if (JSON.stringify(existing.focusRealms) !== JSON.stringify(updated.focusRealms)) {
          changedFields.push('focusRealms')
        }
        if (canWriteChanged) changedFields.push('canWrite')
        if (canResolveChanged) changedFields.push('canResolveCredentials')
        if (canRevealChanged) changedFields.push('canRevealCredentials')
        const emit = await audit.recordInTx(tx, {
          ...actor,
          category: 'key',
          action: 'key.update',
          outcome: 'ok',
          targetType: 'api_key',
          targetId: updated.prefix,
          meta: {
            keyId: updated.id,
            name: updated.name,
            changedFields,
            ...(realmsChanged
              ? {
                  prevAllowedRealms: existing.allowedRealms,
                  nextAllowedRealms: updated.allowedRealms,
                }
              : {}),
            ...(canWriteChanged
              ? { prevCanWrite: existing.canWrite, nextCanWrite: updated.canWrite }
              : {}),
            ...(canResolveChanged
              ? {
                  prevCanResolveCredentials: existing.canResolveCredentials,
                  nextCanResolveCredentials: updated.canResolveCredentials,
                }
              : {}),
            ...(canRevealChanged
              ? {
                  prevCanRevealCredentials: existing.canRevealCredentials,
                  nextCanRevealCredentials: updated.canRevealCredentials,
                }
              : {}),
          },
        })
        return { kind: 'ok' as const, updated, emitAudit: emit }
      })
      if (result.kind === 'not_found') {
        return c.json({ error: t(localeOf(c), 'auth.keyNotFoundOrRevoked') }, 404)
      }
      if (result.kind === 'credentials_disabled') {
        throw new MemoryError(
          403,
          t(localeOf(c), 'cred.featureDisabled'),
          CREDENTIALS_DISABLED_CODE,
        )
      }
      if (result.kind === 'invalid_reveal') {
        return c.json({ error: t(localeOf(c), 'auth.revealRequiresResolve') }, 400)
      }
      result.emitAudit()
      return c.json(toApiKeyView(result.updated), 200)
    })
    .openapi(rotateRoute, async (c) => {
      const { id } = c.req.valid('param')
      const body = c.req.valid('json')
      const actor = consoleAuditActor(c, trustedProxies)
      const rotated = await deps.db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(apiKeys)
          .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
          .for('update')
        if (!existing) return null
        await tx
          .update(apiKeys)
          .set({ revokedAt: sql`now()` })
          .where(eq(apiKeys.id, existing.id))
        const generated = generateApiKey()
        const [inserted] = await tx
          .insert(apiKeys)
          .values({
            name: body.name ?? existing.name,
            runtimeFamily: existing.runtimeFamily,
            prefix: generated.prefix,
            secretHash: generated.secretHash,
            envs: existing.envs,
            allowedRealms: existing.allowedRealms,
            focusRealms: existing.focusRealms,
            canWrite: existing.canWrite,
            canResolveCredentials: existing.canResolveCredentials,
            canRevealCredentials: existing.canRevealCredentials,
          })
          .returning()
        const item = toApiKeyView(inserted!)
        const emit = await audit.recordInTx(tx, {
          ...actor,
          category: 'key',
          action: 'key.rotate',
          outcome: 'ok',
          targetType: 'api_key',
          targetId: item.prefix,
          meta: {
            keyId: item.id,
            oldKeyId: existing.id,
            oldPrefix: existing.prefix,
            name: item.name,
          },
        })
        return {
          key: generated.plaintext,
          item,
          emitAudit: emit,
        }
      })
      if (!rotated) return c.json({ error: t(localeOf(c), 'auth.keyNotFoundOrRevoked') }, 404)
      rotated.emitAudit()
      c.header('Cache-Control', 'no-store')
      return c.json({ key: rotated.key, item: rotated.item }, 200)
    })
    .openapi(deleteRoute, async (c) => {
      const { id } = c.req.valid('param')
      const actor = consoleAuditActor(c, trustedProxies)
      const revoked = await deps.db.transaction(async (tx) => {
        const rows = await tx
          .update(apiKeys)
          .set({ revokedAt: sql`now()` })
          .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
          .returning({ id: apiKeys.id, prefix: apiKeys.prefix, name: apiKeys.name })
        if (!rows.length) return null
        const emit = await audit.recordInTx(tx, {
          ...actor,
          category: 'key',
          action: 'key.revoke',
          outcome: 'ok',
          targetType: 'api_key',
          targetId: rows[0]!.prefix,
          meta: { keyId: rows[0]!.id, name: rows[0]!.name },
        })
        return { emitAudit: emit }
      })
      if (!revoked) {
        return c.json({ error: t(localeOf(c), 'auth.keyNotFoundOrRevoked') }, 404)
      }
      revoked.emitAudit()
      return c.body(null, 204)
    })
}
