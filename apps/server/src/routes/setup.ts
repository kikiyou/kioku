import { createRoute } from '@hono/zod-openapi'
import {
  DATABASE_UNAVAILABLE_CODE,
  DatabaseConnected,
  DatabaseSetupError,
  ErrorResponse,
  MeResponse,
  SETUP_CODE_INVALID,
  SETUP_CODE_LIMITED,
  SetupDatabaseApplyRequest,
  SetupDatabaseCheckRequest,
  SetupDatabaseCheckResponse,
  SetupDatabaseProvisionRequest,
  SetupRequest,
  SetupStatusResponse,
  type Locale,
} from '@kioku/contracts'
import { count, sql } from 'drizzle-orm'
import type { Context } from 'hono'
import { setCookie } from 'hono/cookie'

import {
  DEVICE_COOKIE,
  DEVICE_COOKIE_PATH,
  DEVICE_TTL_SECONDS,
  issueDeviceToken,
} from '../auth/deviceCookie'
import { buildMe } from '../auth/me'
import { hashPassword } from '../auth/password'
import { createSession, SESSION_COOKIE, SESSION_TTL_MS, truncateUserAgent } from '../auth/session'
import type { Db } from '../db/client'
import { databaseFailureLabel, provisionProblemLabel } from '../db/labels'
import {
  connectionUrl,
  probeDatabase,
  provisionDatabase,
  ProvisionError,
  summarize,
} from '../db/probe'
import { accounts } from '../db/schema'
import { clientAddress, clientIdentity } from '../http/clientIp'
import type { AppEnv, Deps, SetupHost } from '../http/env'
import { requestIdOf, type ServerLogger } from '../http/logger'
import { jsonBody, jsonResponse, router } from '../http/openapi'
import { loadInstanceLocale, localeOf, saveInstanceLocale, t } from '../i18n'
import { initModelOnboardingPending } from '../models/store'
import { saveInstanceFeatures } from '../system/features'
import { ActivationError, SetupBusyError } from '../setupErrors'

const statusRoute = createRoute({
  method: 'get',
  path: '/setup/status',
  tags: ['setup'],
  summary: '查看是否需要首次初始化以及数据库连接状态',
  responses: { 200: jsonResponse('初始化状态', SetupStatusResponse) },
})

const setupRoute = createRoute({
  method: 'post',
  path: '/setup',
  tags: ['setup'],
  summary: '首次初始化：创建唯一管理员账号并自动登录',
  request: { body: jsonBody(SetupRequest) },
  responses: {
    201: jsonResponse('已创建并登录', MeResponse),
    403: jsonResponse('初始化码错误', ErrorResponse),
    409: jsonResponse('已经初始化过', ErrorResponse),
    429: jsonResponse('初始化码错误次数过多', ErrorResponse),
    503: jsonResponse('数据库暂时无法连接', ErrorResponse),
  },
})

const codeResponses = {
  403: jsonResponse('初始化码错误', ErrorResponse),
  409: jsonResponse('已完成初始化，或数据库已配置', ErrorResponse),
  429: jsonResponse('初始化码错误次数过多', ErrorResponse),
  503: jsonResponse('数据库暂时无法连接', ErrorResponse),
}

const checkRoute = createRoute({
  method: 'post',
  path: '/setup/database/check',
  tags: ['setup'],
  summary: '检查填写的数据库连接（不保存）',
  request: { body: jsonBody(SetupDatabaseCheckRequest) },
  responses: { 200: jsonResponse('检查结果', SetupDatabaseCheckResponse), ...codeResponses },
})

const applyRoute = createRoute({
  method: 'post',
  path: '/setup/database',
  tags: ['setup'],
  summary: '检查并接入指定的数据库，保存连接串至数据目录',
  request: { body: jsonBody(SetupDatabaseApplyRequest) },
  responses: {
    200: jsonResponse('已接入数据库', DatabaseConnected),
    422: jsonResponse('数据库未通过检查', DatabaseSetupError),
    ...codeResponses,
  },
})

const provisionRoute = createRoute({
  method: 'post',
  path: '/setup/database/provision',
  tags: ['setup'],
  summary: '使用超级用户代建角色与数据库、安装扩展并立即接入',
  request: { body: jsonBody(SetupDatabaseProvisionRequest) },
  responses: {
    200: jsonResponse('已创建并接入数据库', DatabaseConnected),
    422: jsonResponse('代建失败', DatabaseSetupError),
    ...codeResponses,
  },
})

const retryRoute = createRoute({
  method: 'post',
  path: '/setup/database/retry',
  tags: ['setup'],
  summary: '立即重新检查已配置的数据库连接与启动条件',
  responses: { 200: jsonResponse('最新初始化与诊断状态', SetupStatusResponse) },
})

async function countAccounts(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(accounts)
  return row?.n ?? 0
}

function verifySetupCode(
  c: Context<AppEnv>,
  host: SetupHost,
  trustedProxies: number,
  setupCode: string,
  logger?: ServerLogger,
): Response | null {
  const locale = localeOf(c)
  const client = clientIdentity(c, trustedProxies).key
  const result = host.gate.verify(setupCode, client)
  if (result === 'ok') return null
  if (result === 'closed') return c.json({ error: t(locale, 'setup.alreadyCompleted') }, 409)
  logger?.audit({
    action: 'setup.code_rejected',
    category: 'auth',
    outcome: 'denied',
    actorType: 'anonymous',
    ip: clientAddress(c, trustedProxies),
    reqId: requestIdOf(c),
    meta: { reason: result === 'limited' ? 'rate_limited' : 'invalid_code', path: c.req.path },
  })
  if (result === 'limited') {
    return c.json({ error: t(locale, 'setup.codeLimited'), code: SETUP_CODE_LIMITED }, 429)
  }
  return c.json({ error: t(locale, 'setup.codeInvalid'), code: SETUP_CODE_INVALID }, 403)
}

async function buildSetupStatus(
  host: SetupHost,
  needsSetup: () => Promise<boolean>,
  loadLocale?: () => Promise<Locale>,
) {
  const db = host.database()
  const [needs, locale] = await Promise.all([
    needsSetup(),
    db.state === 'ready' && loadLocale ? loadLocale() : Promise.resolve(undefined),
  ])
  return {
    needsSetup: needs,
    database: {
      state: db.state,
      source: db.source,
      failure: db.check?.failure ?? null,
      summary: db.url ? summarize(db.url) : null,
      ...(db.state === 'failed'
        ? {
            check: db.check,
            startupProblem: db.startupProblem ?? null,
          }
        : {}),
    },
    masterKey: host.masterKey,
    ...(locale !== undefined ? { locale } : {}),
  }
}

export function setupStatusRoutes(
  host: SetupHost,
  needsSetup: () => Promise<boolean>,
  loadLocale?: () => Promise<Locale>,
) {
  return router()
    .openapi(statusRoute, async (c) =>
      c.json(await buildSetupStatus(host, needsSetup, loadLocale), 200),
    )
    .openapi(retryRoute, async (c) => {
      const current = host.database().state
      if (current === 'unavailable' || current === 'failed') {
        await host.recheck?.()
      }
      return c.json(await buildSetupStatus(host, needsSetup, loadLocale), 200)
    })
}

export function setupDatabaseRoutes(
  host: SetupHost,
  trustedProxies: number,
  needsSetup: () => Promise<boolean>,
  logger?: ServerLogger,
) {
  const app = router()

  app.openapi(checkRoute, async (c) => {
    const locale = localeOf(c)
    const body = c.req.valid('json')
    const dbState = host.database().state
    if (dbState === 'unavailable' || dbState === 'failed') {
      return c.json(
        {
          error: t(locale, dbState === 'failed' ? 'http.dbCheckFailed' : 'http.dbUnavailable'),
          code: DATABASE_UNAVAILABLE_CODE,
        },
        503,
      )
    }
    if (!(await needsSetup())) return c.json({ error: t(locale, 'setup.alreadyCompleted') }, 409)
    const denied = verifySetupCode(c, host, trustedProxies, body.setupCode, logger)
    if (denied) return denied as never
    const url = connectionUrl(body.connection)
    const check = await probeDatabase(url, host.migrationsFolder, locale)
    return c.json(check, 200)
  })

  app.openapi(applyRoute, async (c) => {
    const locale = localeOf(c)
    const body = c.req.valid('json')
    if (host.database().state !== 'missing') {
      return c.json({ error: t(locale, 'setup.dbAlreadyConfigured') }, 409)
    }
    const denied = verifySetupCode(c, host, trustedProxies, body.setupCode, logger)
    if (denied) return denied as never

    const url = connectionUrl(body.connection)
    try {
      const check = await host.exclusive(async () => {
        const result = await probeDatabase(url, host.migrationsFolder, locale)
        if (!result.ready) return result
        await host.activate(url, locale)
        return result
      }, locale)
      if (!check.ready) {
        return c.json(
          {
            error: t(locale, 'setup.dbCheckFailed'),
            check,
            ...(check.failure ? { failure: check.failure } : {}),
          },
          422,
        )
      }
      return c.json({ summary: summarize(url)!, check }, 200)
    } catch (err) {
      if (err instanceof SetupBusyError) {
        return c.json({ error: t(locale, 'setup.busy') }, 409)
      }
      if (err instanceof ActivationError) {
        return c.json({ error: err.message }, 422)
      }
      throw err
    }
  })

  app.openapi(provisionRoute, async (c) => {
    const locale = localeOf(c)
    const body = c.req.valid('json')
    if (host.database().state !== 'missing') {
      return c.json({ error: t(locale, 'setup.dbAlreadyConfigured') }, 409)
    }
    const denied = verifySetupCode(c, host, trustedProxies, body.setupCode, logger)
    if (denied) return denied as never

    try {
      const result = await host.exclusive(async () => {
        const provisioned = await provisionDatabase({
          superuser: body.superuser,
          role: body.role,
          database: body.database,
        })
        try {
          const check = await probeDatabase(provisioned.url, host.migrationsFolder, locale)
          await host.activate(provisioned.url, locale)
          return { url: provisioned.url, check }
        } catch (err) {
          if (err instanceof ActivationError) {
            await provisioned.undo().catch(() => {})
          }
          throw err
        }
      }, locale)
      return c.json({ summary: summarize(result.url)!, check: result.check }, 200)
    } catch (err) {
      if (err instanceof SetupBusyError) return c.json({ error: t(locale, 'setup.busy') }, 409)
      if (err instanceof ProvisionError) {
        const problemText = provisionProblemLabel(err.problem, locale)
        const reason = err.detail.failure
          ? t(locale, 'setup.provisionReason', {
              problem: problemText,
              failure: databaseFailureLabel(err.detail.failure, locale),
            })
          : problemText
        return c.json(
          {
            error: reason,
            problem: err.problem,
            ...(err.detail.failure ? { failure: err.detail.failure } : {}),
            ...(err.detail.extensions ? { extensions: err.detail.extensions } : {}),
          },
          422,
        )
      }
      if (err instanceof ActivationError) return c.json({ error: err.message }, 422)
      throw err
    }
  })

  return app
}

export function setupRoutes(deps: Deps) {
  const app = router()
  const needsSetup = async () => (await countAccounts(deps.db)) === 0
  const trustedProxies = deps.trustedProxies ?? 0

  if (deps.setup) {
    app.route(
      '/',
      setupStatusRoutes(deps.setup, needsSetup, () => loadInstanceLocale(deps.db)),
    )
    app.route('/', setupDatabaseRoutes(deps.setup, trustedProxies, needsSetup, deps.logger))
  } else {
    app.openapi(statusRoute, async (c) => {
      const [needs, locale] = await Promise.all([needsSetup(), loadInstanceLocale(deps.db)])
      return c.json(
        {
          needsSetup: needs,
          database: {
            state: 'ready' as const,
            source: 'env' as const,
            failure: null,
            summary: null,
          },
          masterKey: Boolean(deps.masterKey),
          locale,
        },
        200,
      )
    })
  }

  app.openapi(setupRoute, async (c) => {
    const body = c.req.valid('json')
    if (deps.setup) {
      const denied = verifySetupCode(c, deps.setup, trustedProxies, body.setupCode, deps.logger)
      if (denied) return denied as never
    }
    const passwordHash = await hashPassword(body.password)
    const created = await deps.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('kioku:setup'))`)
      const [existing] = await tx.select({ n: count() }).from(accounts)
      if ((existing?.n ?? 0) > 0) return null
      const [account] = await tx
        .insert(accounts)
        .values({
          username: body.username,
          displayName: body.displayName,
          passwordHash,
        })
        .returning()
      if (body.locale) {
        await saveInstanceLocale(tx, body.locale)
      }
      if (body.features) {
        await saveInstanceFeatures(tx, body.features)
      }
      await initModelOnboardingPending(tx)
      const { token: sessionToken, sessionId } = await createSession(tx, account!.id, {
        clientAddress: clientAddress(c, trustedProxies),
        userAgent: truncateUserAgent(c.req.header('user-agent')),
      })
      return { account: account!, sessionToken, sessionId }
    })

    if (!created) return c.json({ error: t(localeOf(c), 'setup.alreadyCompleted') }, 409)
    deps.setup?.gate.close()
    deps.logger?.audit({
      action: 'setup.complete',
      category: 'auth',
      outcome: 'ok',
      actorType: 'console',
      actorId: created.sessionId,
      targetType: 'account',
      targetId: created.account.id,
      ip: clientAddress(c, trustedProxies),
      reqId: requestIdOf(c),
      meta: { username: created.account.username },
    })

    const cookieOpts = {
      httpOnly: true,
      sameSite: 'Lax' as const,
      secure: deps.cookieSecure,
      path: '/',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    }
    setCookie(c, SESSION_COOKIE, created.sessionToken, cookieOpts)

    const deviceToken = await issueDeviceToken(deps.db, {
      id: created.account.id,
      passwordHash: created.account.passwordHash,
    })
    setCookie(c, DEVICE_COOKIE, deviceToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: deps.cookieSecure,
      path: DEVICE_COOKIE_PATH,
      maxAge: DEVICE_TTL_SECONDS,
    })

    return c.json(
      await buildMe(deps, created.account, body.locale ? { locale: body.locale } : {}),
      201,
    )
  })

  return app
}
