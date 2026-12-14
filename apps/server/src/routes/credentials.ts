import { randomUUID } from 'node:crypto'

import { createRoute, z } from '@hono/zod-openapi'
import {
  CreateCredentialRequest,
  CREDENTIALS_DISABLED_CODE,
  CredentialListResponse,
  CredentialMeta,
  CredentialSlug,
  ErrorResponse,
  ResolveCredentialsRequest,
  ResolveCredentialsResponse,
  RevealCredentialRequest,
  RevealCredentialResponse,
  UpdateCredentialRequest,
  UpsertCredentialByKeyRequest,
} from '@kioku/contracts'

import { consoleAuditActor, keyAuditActor } from '../audit/context'
import { AuditService, type AuditRecordInput } from '../audit/service'
import { requireKey } from '../auth/middleware'
import type {
  CredentialService,
  ResolvedCredentialHit,
  ResolveFailureInfo,
} from '../credential/service'
import { loggableError } from '../db/client'
import { clientAddress } from '../http/clientIp'
import type { Deps } from '../http/env'
import { annotateRequestLog, requestIdOf } from '../http/logger'
import { firstIssue, jsonBody, jsonResponse, router } from '../http/openapi'
import { sanitizeAuditPurpose } from '../http/redact'
import { localeOf, t } from '../i18n'
import { MemoryError } from '../memory/errors'
import { isCredentialsEnabled } from '../system/features'

const errors = {
  400: jsonResponse('请求不合法', ErrorResponse),
  401: jsonResponse('未登录或密钥无效', ErrorResponse),
  403: jsonResponse('没有权限', ErrorResponse),
  404: jsonResponse('凭据不存在或无权访问', ErrorResponse),
  409: jsonResponse('标识已存在', ErrorResponse),
  503: jsonResponse('未配置主密钥', ErrorResponse),
}

const IdParams = z.object({ id: z.uuid() })
const SlugParams = z.object({ slug: CredentialSlug })

const listRoute = createRoute({
  method: 'get',
  path: '/console/credentials',
  tags: ['credentials'],
  summary: '列出全部凭据元数据（不含任何字段值）',
  responses: { 200: jsonResponse('凭据列表', CredentialListResponse), ...errors },
})

const createRouteDef = createRoute({
  method: 'post',
  path: '/console/credentials',
  tags: ['credentials'],
  summary: '新建加密托管凭据',
  request: { body: jsonBody(CreateCredentialRequest) },
  responses: { 201: jsonResponse('已创建', CredentialMeta), ...errors },
})

const updateRoute = createRoute({
  method: 'patch',
  path: '/console/credentials/{id}',
  tags: ['credentials'],
  summary: '更新凭据元信息、允许场域或原地更新字段值',
  request: { params: IdParams, body: jsonBody(UpdateCredentialRequest) },
  responses: { 200: jsonResponse('已更新', CredentialMeta), ...errors },
})

const revealRoute = createRoute({
  method: 'post',
  path: '/console/credentials/{id}/reveal',
  tags: ['credentials'],
  summary: '受控解密查看凭据字段值（禁止缓存）',
  request: {
    params: IdParams,
    body: {
      required: false,
      content: { 'application/json': { schema: RevealCredentialRequest } },
    },
  },
  responses: { 200: jsonResponse('凭据值', RevealCredentialResponse), ...errors },
})

const deleteRoute = createRoute({
  method: 'delete',
  path: '/console/credentials/{id}',
  tags: ['credentials'],
  summary: '删除凭据',
  request: { params: IdParams },
  responses: { 204: { description: '已删除' }, ...errors },
})

const resolveRoute = createRoute({
  method: 'post',
  path: '/credentials/resolve',
  tags: ['credentials'],
  security: [{ bearer: [] }],
  summary: '供 kioku run 一次性原子取值注入子进程环境变量',
  request: { body: jsonBody(ResolveCredentialsRequest) },
  responses: { 200: jsonResponse('解析结果', ResolveCredentialsResponse), ...errors },
})

const keyListRoute = createRoute({
  method: 'get',
  path: '/credentials',
  tags: ['credentials'],
  security: [{ bearer: [] }],
  summary: '供命令行按当前访问密钥边界列出可用凭据元数据（不含字段值）',
  responses: { 200: jsonResponse('凭据列表', CredentialListResponse), ...errors },
})

const keyUpsertRoute = createRoute({
  method: 'put',
  path: '/credentials/{slug}',
  tags: ['credentials'],
  security: [{ bearer: [] }],
  summary: '供命令行按标识新建或更新加密托管凭据（不含字段值返回）',
  request: { params: SlugParams, body: jsonBody(UpsertCredentialByKeyRequest) },
  responses: {
    200: jsonResponse('已更新', CredentialMeta),
    201: jsonResponse('已创建', CredentialMeta),
    ...errors,
  },
})

export function credentialRoutes(deps: Deps, credentials: CredentialService) {
  const trustedProxies = deps.trustedProxies ?? 0
  const audit = deps.audit ?? new AuditService(deps.db, deps.logger)
  const requireCredentialsEnabled = async (
    c: Parameters<typeof localeOf>[0],
    next: () => Promise<void>,
  ) => {
    if (!(await isCredentialsEnabled(deps.db))) {
      throw new MemoryError(403, t(localeOf(c), 'cred.featureDisabled'), CREDENTIALS_DISABLED_CODE)
    }
    await next()
  }
  const app = router()
  app.use('/console/credentials', requireCredentialsEnabled)
  app.use('/console/credentials/*', requireCredentialsEnabled)
  app
    .openapi(listRoute, async (c) => c.json({ items: await credentials.list() }, 200))
    .openapi(createRouteDef, async (c) => {
      const actor = consoleAuditActor(c, trustedProxies)
      const created = await credentials.create(c.req.valid('json'), localeOf(c), (tx, meta) =>
        audit.recordInTx(tx, {
          ...actor,
          category: 'credential',
          action: 'credential.create',
          outcome: 'ok',
          targetType: 'credential',
          targetId: meta.slug,
          meta: {
            fieldCount: meta.fieldMeta.length,
            fieldNames: meta.fieldMeta.map((f) => f.name),
            allowedRealms: meta.allowedRealms,
          },
        }),
      )
      return c.json(created, 201)
    })
    .openapi(updateRoute, async (c) => {
      const body = c.req.valid('json')
      const actor = consoleAuditActor(c, trustedProxies)
      const secretValueChanged =
        body.value !== undefined || body.fields !== undefined || Boolean(body.removeFields?.length)
      const updated = await credentials.update(
        c.req.valid('param').id,
        body,
        localeOf(c),
        (tx, { prevAllowedRealms, changedFields, updated: next }) => {
          const realmsChanged =
            JSON.stringify(prevAllowedRealms) !== JSON.stringify(next.allowedRealms)
          return audit.recordInTx(tx, {
            ...actor,
            category: 'credential',
            action: 'credential.update',
            outcome: 'ok',
            targetType: 'credential',
            targetId: next.slug,
            meta: {
              changedFields,
              secretValueChanged,
              ...(realmsChanged
                ? { prevAllowedRealms, nextAllowedRealms: next.allowedRealms }
                : {}),
            },
          })
        },
      )
      return c.json(updated, 200)
    })
    .openapi(revealRoute, async (c) => {
      const locale = localeOf(c)
      let options: RevealCredentialRequest = {}
      const rawText = await c.req.text()
      if (rawText.trim()) {
        let json: unknown
        try {
          json = JSON.parse(rawText)
        } catch {
          throw new MemoryError(400, t(locale, 'http.invalidJson'))
        }
        const parsed = RevealCredentialRequest.safeParse(json)
        if (!parsed.success) {
          throw new MemoryError(400, firstIssue(parsed.error, locale))
        }
        options = parsed.data
      }
      const id = c.req.valid('param').id
      let revealedSlug: string = id
      const revealed = await credentials.reveal(id, options, locale, ({ slug }) => {
        revealedSlug = slug
      })
      const scope = options.field ? 'field' : (options.scope ?? 'all')
      if (scope !== 'plain') {
        const actor = consoleAuditActor(c, trustedProxies)
        const meta = {
          credentialId: id,
          scope,
          ...(options.field ? { field: options.field } : {}),
          ...(revealed.fields ? { fieldNames: Object.keys(revealed.fields) } : {}),
        }
        await audit.recordFailOpen({
          ...actor,
          category: 'credential',
          action: 'credential.reveal',
          outcome: 'ok',
          targetType: 'credential',
          targetId: revealedSlug,
          meta,
        })
      }
      c.header('Cache-Control', 'no-store')
      return c.json(revealed, 200)
    })
    .openapi(deleteRoute, async (c) => {
      const id = c.req.valid('param').id
      const actor = consoleAuditActor(c, trustedProxies)
      await credentials.remove(id, localeOf(c), (tx, removed) =>
        audit.recordInTx(tx, {
          ...actor,
          category: 'credential',
          action: 'credential.delete',
          outcome: 'ok',
          targetType: 'credential',
          targetId: removed.slug,
          meta: { credentialId: id, allowedRealms: removed.allowedRealms },
        }),
      )
      return c.body(null, 204)
    })

  const keyApp = router()
  keyApp.use('/credentials', requireKey(deps))
  keyApp.use('/credentials/*', requireKey(deps))
  keyApp.use('/credentials', requireCredentialsEnabled)
  keyApp.use('/credentials/*', requireCredentialsEnabled)
  keyApp
    .openapi(keyListRoute, async (c) => {
      const key = c.get('key')
      if (!key.canResolveCredentials) {
        throw new MemoryError(403, t(localeOf(c), 'cred.noPermission'))
      }
      c.header('Cache-Control', 'no-store')
      return c.json({ items: await credentials.listForScope(key) }, 200)
    })
    .openapi(keyUpsertRoute, async (c) => {
      const key = c.get('key')
      const slug = c.req.valid('param').slug
      const body = c.req.valid('json')
      const actor = keyAuditActor(key, clientAddress(c, trustedProxies), requestIdOf(c))
      const secretValueChanged =
        body.value !== undefined || body.fields !== undefined || Boolean(body.removeFields?.length)
      try {
        const result = await credentials.upsertForKey(
          key,
          slug,
          body,
          localeOf(c),
          (tx, { created, credential }) =>
            audit.recordInTx(tx, {
              ...actor,
              category: 'credential',
              action: 'credential.upsert',
              outcome: 'ok',
              targetType: 'credential',
              targetId: credential.slug,
              meta: {
                mode: created ? 'create' : 'update',
                secretValueChanged,
                allowedRealms: credential.allowedRealms,
              },
            }),
        )
        c.header('Cache-Control', 'no-store')
        return c.json(result.credential, result.created ? 201 : 200)
      } catch (err) {
        if (err instanceof MemoryError && err.status === 403) {
          annotateRequestLog(c, { auditEmitted: true })
          await audit.recordFailOpen(
            {
              ...actor,
              category: 'credential',
              action: 'credential.upsert',
              outcome: 'denied',
              targetType: 'credential',
              targetId: slug,
              meta: { reason: 'forbidden' },
            },
            { rateLimitKey: `${key.keyId}:credential.upsert` },
          )
        }
        throw err
      }
    })
    .openapi(resolveRoute, async (c) => {
      const key = c.get('key')
      const body = c.req.valid('json')
      const purpose = sanitizeAuditPurpose(body.purpose)
      const refLabels = body.refs.map((r) =>
        r.field ? `${r.identifier}#${r.field}` : r.identifier,
      )
      const uniqueSlugs = [...new Set(body.refs.map((r) => r.identifier))]
      const defaultTargetId = uniqueSlugs.length === 1 ? uniqueSlugs[0]! : null
      const ip = clientAddress(c, trustedProxies)
      const reqId = requestIdOf(c)
      const requestId = reqId ?? randomUUID()
      const actor = keyAuditActor(key, ip, reqId)
      let failureInfo: ResolveFailureInfo | null = null
      let resolvedHits: ResolvedCredentialHit[] = []
      try {
        const resolved = await credentials.resolveForKey(key, body, localeOf(c), {
          onFailure: (info) => {
            failureInfo = info
          },
          onResolved: (hits) => {
            resolvedHits = hits
          },
          onLastUsedError: (err) => {
            deps.logger?.warn('credential_last_used_update_failed', {
              error: loggableError(err),
            })
          },
        })
        const batchSize = resolvedHits.length
        const rows: AuditRecordInput[] = resolvedHits.map((hit) => ({
          ...actor,
          category: 'credential',
          action: 'credential.resolve',
          outcome: 'ok',
          targetType: 'credential',
          targetId: hit.slug,
          meta: {
            fields: hit.fields,
            ...(hit.requestedIdentifier ? { requestedIdentifier: hit.requestedIdentifier } : {}),
            ...(purpose ? { purpose } : {}),
            requestId,
            batchSize,
            batchRefCount: body.refs.length,
          },
        }))
        await audit.recordFailOpen(rows, {
          stdoutSummary: {
            action: 'credential.resolve',
            category: 'credential',
            outcome: 'ok',
            actorType: 'key',
            actorId: key.keyId,
            actorKeyPrefix: key.prefix,
            actorName: key.name,
            actorRuntime: key.runtimeFamily,
            targetType: 'credential',
            targetId: resolvedHits.length === 1 ? resolvedHits[0]!.slug : null,
            ip,
            reqId,
            meta: {
              resolvedSlugs: resolvedHits.map((h) => h.slug),
              refs: refLabels,
              batchSize,
              batchRefCount: body.refs.length,
              requestId,
              ...(purpose ? { purpose } : {}),
            },
          },
        })
        c.header('Cache-Control', 'no-store')
        return c.json(resolved, 200)
      } catch (err) {
        if (err instanceof MemoryError) {
          annotateRequestLog(c, { auditEmitted: true })
          const info = failureInfo as ResolveFailureInfo | null
          if (err.status === 403 || info?.reason === 'no_resolve_permission') {
            await audit.recordFailOpen(
              {
                ...actor,
                category: 'credential',
                action: 'credential.resolve',
                outcome: 'denied',
                targetType: 'credential',
                targetId: null,
                meta: {
                  reason: 'no_resolve_permission',
                  requestedSlugs: uniqueSlugs,
                  batchRefCount: body.refs.length,
                  requestId,
                  ...(purpose ? { purpose } : {}),
                },
              },
              { rateLimitKey: `${key.keyId}:credential.resolve` },
            )
          } else if (info?.reason === 'realm_forbidden') {
            await audit.recordFailOpen(
              {
                ...actor,
                category: 'credential',
                action: 'credential.resolve',
                outcome: 'denied',
                targetType: 'credential',
                targetId: info.slug,
                meta: {
                  reason: 'realm_forbidden',
                  requestedSlugs: uniqueSlugs,
                  batchRefCount: body.refs.length,
                  requestId,
                  ...(purpose ? { purpose } : {}),
                },
              },
              { rateLimitKey: `${key.keyId}:credential.resolve` },
            )
          } else {
            // 不存在的 slug、缺失字段或 503 未配主密钥仅记 stdout，绝不落 PG 审计表
            audit.logOnly({
              action: 'credential.resolve',
              category: 'credential',
              outcome: 'error',
              actorType: 'key',
              actorId: key.keyId,
              actorKeyPrefix: key.prefix,
              actorName: key.name,
              actorRuntime: key.runtimeFamily,
              targetType: 'credential',
              targetId: info?.slug ?? defaultTargetId,
              ip,
              reqId,
              meta: {
                refs: refLabels,
                batchRefCount: body.refs.length,
                status: err.status,
                ...(info ? { reason: info.reason } : {}),
                ...(purpose ? { purpose } : {}),
              },
            })
          }
        }
        throw err
      }
    })

  app.route('/', keyApp)
  return app
}
