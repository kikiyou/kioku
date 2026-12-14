import { createRoute, z } from '@hono/zod-openapi'
import {
  BootResponse,
  ErrorResponse,
  extractProjectSlugs,
  LifecycleEventRequest,
  LifecycleEventResponse,
  normalizeProjectSlug,
  RecallRequest,
  RecallResponse,
  SceneSlug,
} from '@kioku/contracts'

import { synthesizeFocus } from '../access/scope'
import { requireKey } from '../auth/middleware'
import type { Deps } from '../http/env'
import { annotateRequestLog } from '../http/logger'
import { jsonBody, jsonResponse, router } from '../http/openapi'
import { getEnvDefaultLocale, loadInstanceLocale, localeOf } from '../i18n'
import { handleLifecycleEvent } from '../lifecycle/handlers'
import { localizedMemoryError } from '../memory/errors'
import {
  BOOT_CHAR_BUDGET_MAX,
  BOOT_CHAR_BUDGET_MIN,
  BOOT_EPISODE_LIMIT_MAX,
  BOOT_EPISODE_LIMIT_MIN,
  compileBoot,
} from '../recall/boot'
import { exactSearchEntries } from '../recall/exactSearch'
import { recallEntries } from '../recall/recall'
import { isCredentialsEnabled } from '../system/features'

const errors = {
  400: jsonResponse('请求不合法', ErrorResponse),
  401: jsonResponse('访问密钥无效', ErrorResponse),
}

const lifecycleRoute = createRoute({
  method: 'post',
  path: '/lifecycle/event',
  tags: ['agent'],
  security: [{ bearer: [] }],
  summary: '处理插件生命周期事件（session.start / prompt.submit / turn.end）',
  request: { body: jsonBody(LifecycleEventRequest) },
  responses: { 200: jsonResponse('客户端输出', LifecycleEventResponse), ...errors },
})

const DECIMAL_UINT_RE = /^\d+$/

const optionalQueryInt = (min: number, max: number) =>
  z.preprocess((value) => {
    if (value === undefined || typeof value === 'number') return value
    if (typeof value === 'string' && DECIMAL_UINT_RE.test(value)) return Number(value)
    return Number.NaN
  }, z.number().int().min(min).max(max).optional())

export const BootQuery = z.object({
  project: z.string().max(128).optional(),
  deviceKey: z.string().max(128).optional(),
  env: SceneSlug.optional(),
  realm: SceneSlug.optional(),
  runtime: SceneSlug.optional(),
  budget: optionalQueryInt(BOOT_CHAR_BUDGET_MIN, BOOT_CHAR_BUDGET_MAX),
  episodeLimit: optionalQueryInt(BOOT_EPISODE_LIMIT_MIN, BOOT_EPISODE_LIMIT_MAX),
})

const bootRoute = createRoute({
  method: 'get',
  path: '/boot',
  tags: ['agent'],
  security: [{ bearer: [] }],
  summary: '加载当前访问密钥对应的常驻记忆与近期会话摘要',
  request: {
    query: BootQuery,
  },
  responses: { 200: jsonResponse('启动加载内容', BootResponse), ...errors },
})

const recallRoute = createRoute({
  method: 'post',
  path: '/recall',
  tags: ['agent'],
  security: [{ bearer: [] }],
  summary: '按混合检索或精确字面匹配召回记忆候选',
  request: { body: jsonBody(RecallRequest) },
  responses: { 200: jsonResponse('召回结果', RecallResponse), ...errors },
})

export function recallRoutes(deps: Deps) {
  const app = router()
  app.use('/lifecycle/event', requireKey(deps))
  app.use('/boot', requireKey(deps))
  app.use('/recall', requireKey(deps))

  app.openapi(lifecycleRoute, async (c) => {
    const event = c.req.valid('json')
    const [contentLocale, credentialsEnabled] =
      event.event === 'session.start'
        ? await Promise.all([
            loadInstanceLocale(deps.db).catch(() => getEnvDefaultLocale()),
            isCredentialsEnabled(deps.db),
          ])
        : [undefined, true]
    return c.json(
      await handleLifecycleEvent(
        deps,
        c.get('key'),
        event,
        localeOf(c),
        (obs) => annotateRequestLog(c, obs),
        contentLocale,
        credentialsEnabled,
      ),
      200,
    )
  })

  app.openapi(bootRoute, async (c) => {
    const key = c.get('key')
    const query = c.req.valid('query')
    const focus = synthesizeFocus(key, {
      project: query.project,
      env: query.env,
      realm: query.realm,
      runtime: query.runtime,
    })
    const projectSlug = normalizeProjectSlug(query.project) ?? ''
    const result = await compileBoot(deps.db, key, {
      focus,
      projectSlug,
      locale: localeOf(c),
      ...(query.deviceKey !== undefined ? { deviceKey: query.deviceKey } : {}),
      ...(query.budget !== undefined ? { budget: query.budget } : {}),
      ...(query.episodeLimit !== undefined ? { episodeLimit: query.episodeLimit } : {}),
    })
    annotateRequestLog(c, { resultCount: result.entries.length })
    return c.json(result, 200)
  })

  app.openapi(recallRoute, async (c) => {
    const key = c.get('key')
    const body = c.req.valid('json')
    const locale = localeOf(c)
    if (body.mode === 'exact') {
      const result = await exactSearchEntries(deps.db, key, body.query, {
        ...(body.limit !== undefined ? { limit: body.limit } : {}),
        ...(body.offset !== undefined ? { offset: body.offset } : {}),
        filters: {
          ...(body.env !== undefined ? { envs: [body.env] } : {}),
          ...(body.realm !== undefined ? { realms: [body.realm] } : {}),
          ...(body.project !== undefined ? { projects: extractProjectSlugs(body.project) } : {}),
          ...(body.runtime !== undefined ? { runtimes: [body.runtime] } : {}),
        },
        locale,
      })
      annotateRequestLog(c, { resultCount: result.candidates.length })
      return c.json(
        {
          mode: 'exact' as const,
          total: result.total,
          offset: result.offset,
          candidates: result.candidates,
        },
        200,
      )
    }
    if (body.offset !== undefined && body.offset > 0) {
      throw localizedMemoryError(
        400,
        locale,
        'recall.hybridOffsetUnsupported',
        undefined,
        'hybrid_offset_unsupported',
      )
    }
    const focus = synthesizeFocus(key, {
      env: body.env,
      realm: body.realm,
      project: body.project,
      runtime: body.runtime,
    })
    const candidates = await recallEntries(deps.db, deps.masterKey, key, body.query, {
      focus,
      locale,
      ...(body.limit !== undefined ? { limit: body.limit } : {}),
      ...(deps.recallMinScore !== undefined ? { hybridMinScore: deps.recallMinScore } : {}),
      callContext: {
        purpose: 'recall_api',
        triggerSource: 'agent_api',
        apiKeyId: key.keyId,
      },
      onObserve: (obs) => annotateRequestLog(c, obs),
    })
    annotateRequestLog(c, { resultCount: candidates.length })
    return c.json({ mode: 'hybrid' as const, candidates }, 200)
  })

  return app
}
