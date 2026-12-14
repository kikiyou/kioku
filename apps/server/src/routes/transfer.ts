import { createRoute } from '@hono/zod-openapi'
import {
  CREDENTIALS_DISABLED_CODE,
  ErrorResponse,
  ExportDataRequest,
  ImportApplyRequest,
  ImportApplyResponse,
  ImportPreviewRequest,
  ImportPreviewResponse,
  TRANSFER_UPLOAD_MAX_BYTES,
} from '@kioku/contracts'
import type { MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import { consoleAuditActor } from '../audit/context'
import { AuditService } from '../audit/service'
import type { AppEnv, Deps } from '../http/env'
import { jsonBody, jsonResponse, router } from '../http/openapi'
import { extractBaseUrlHost } from '../http/redact'
import { localeOf, t } from '../i18n'
import { MemoryError } from '../memory/errors'
import { isCredentialsEnabled } from '../system/features'
import {
  applyTransferImport,
  exportTransferBundle,
  previewTransferImport,
} from '../transfer/service'

const errors = {
  400: jsonResponse('请求或导入文件内容不合法', ErrorResponse),
  401: jsonResponse('未登录', ErrorResponse),
  403: jsonResponse('托管凭据功能已停用', ErrorResponse),
  413: jsonResponse('上传文件超过大小上限', ErrorResponse),
}

function uploadLimit(): MiddlewareHandler<AppEnv> {
  return bodyLimit({
    maxSize: TRANSFER_UPLOAD_MAX_BYTES + 64 * 1024,
    onError: (c) =>
      c.json(
        {
          error: t(localeOf(c), 'transfer.uploadTooLarge', {
            maxMb: TRANSFER_UPLOAD_MAX_BYTES / 1024 / 1024,
          }),
        },
        413,
      ),
  })
}

const exportPostRoute = createRoute({
  method: 'post',
  path: '/console/export',
  tags: ['transfer'],
  summary: '导出记忆为 JSON 或 Markdown；选择同时导出托管凭据时使用口令进行 AES-256-GCM 加密',
  request: { body: jsonBody(ExportDataRequest) },
  responses: {
    200: { description: '导出的备份文件' },
    400: errors[400],
    401: errors[401],
    403: errors[403],
  },
})

const previewRoute = createRoute({
  method: 'post',
  path: '/console/import/preview',
  tags: ['transfer'],
  summary: '预览 Kioku 备份或 Lore 导出（文件 / 在线地址），不写入数据库且不回显凭据明文',
  middleware: uploadLimit(),
  request: { body: jsonBody(ImportPreviewRequest) },
  responses: { 200: jsonResponse('导入预览结果', ImportPreviewResponse), ...errors },
})

const applyRoute = createRoute({
  method: 'post',
  path: '/console/import/apply',
  tags: ['transfer'],
  summary: '按预览选择执行导入（仅跳过或重分配短 ID，不覆盖已有记录）',
  middleware: uploadLimit(),
  request: { body: jsonBody(ImportApplyRequest) },
  responses: { 200: jsonResponse('导入完成统计', ImportApplyResponse), ...errors },
})

export function transferRoutes(deps: Deps) {
  const trustedProxies = deps.trustedProxies ?? 0
  const audit = deps.audit ?? new AuditService(deps.db, deps.logger)
  return router()
    .openapi(exportPostRoute, async (c) => {
      const body = c.req.valid('json')
      if (body.includeCredentials && !(await isCredentialsEnabled(deps.db))) {
        throw new MemoryError(
          403,
          t(localeOf(c), 'cred.featureDisabled'),
          CREDENTIALS_DISABLED_CODE,
        )
      }
      const exported = await exportTransferBundle(deps.db, deps.masterKey, body, localeOf(c))
      await audit.recordFailOpen({
        ...consoleAuditActor(c, trustedProxies),
        category: 'data',
        action: 'transfer.export',
        outcome: 'ok',
        targetType: 'transfer',
        targetId: 'export',
        meta: {
          format: body.format,
          includeCredentials: body.includeCredentials,
          entryCount: exported.entryCount,
          credentialCount: exported.credentialCount,
        },
      })
      c.header('Content-Type', exported.contentType)
      c.header('Content-Disposition', `attachment; filename="${exported.filename}"`)
      c.header('Cache-Control', 'no-store')
      return c.body(exported.body, 200)
    })
    .openapi(previewRoute, async (c) => {
      const body = c.req.valid('json')
      if (
        body.source.kind === 'kioku' &&
        body.source.includeCredentials &&
        !(await isCredentialsEnabled(deps.db))
      ) {
        throw new MemoryError(
          403,
          t(localeOf(c), 'cred.featureDisabled'),
          CREDENTIALS_DISABLED_CODE,
        )
      }
      const preview = await previewTransferImport(
        deps.db,
        deps.masterKey,
        body.source,
        c.req.raw.signal,
        localeOf(c),
      )
      c.header('Cache-Control', 'no-store')
      return c.json(preview, 200)
    })
    .openapi(applyRoute, async (c) => {
      const body = c.req.valid('json')
      if (
        body.source.kind === 'kioku' &&
        body.source.includeCredentials &&
        !(await isCredentialsEnabled(deps.db))
      ) {
        throw new MemoryError(
          403,
          t(localeOf(c), 'cred.featureDisabled'),
          CREDENTIALS_DISABLED_CODE,
        )
      }
      const actor = consoleAuditActor(c, trustedProxies)
      const loreHost =
        body.source.kind === 'lore-url' ? extractBaseUrlHost(body.source.url) : undefined
      const includeCredentialsRequested =
        body.source.kind === 'kioku' && Boolean(body.source.includeCredentials)
      const result = await applyTransferImport(
        deps.db,
        deps.masterKey,
        deps.jobs,
        body,
        c.req.raw.signal,
        localeOf(c),
        (tx, summary) =>
          audit.recordInTx(tx, {
            ...actor,
            category: 'data',
            action: 'transfer.import',
            outcome: 'ok',
            targetType: 'transfer',
            targetId: 'import',
            meta: {
              sourceKind: body.source.kind,
              includeCredentials:
                includeCredentialsRequested ||
                summary.createdCredentials + summary.skippedCredentials > 0,
              conflictStrategy: body.conflictStrategy,
              ...(loreHost ? { loreHost } : {}),
              createdEntries: summary.createdEntries,
              reallocatedEntries: summary.reallocatedEntries,
              skippedEntries: summary.skippedEntries,
              createdCredentials: summary.createdCredentials,
              skippedCredentials: summary.skippedCredentials,
            },
          }),
      )
      c.header('Cache-Control', 'no-store')
      return c.json(result, 200)
    })
}
