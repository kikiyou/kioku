import {
  CREDENTIALS_DISABLED_CODE,
  FeaturesSettingsResponse,
  MeResponse,
  WhoAmIResponse,
} from '@kioku/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { resetLoginLimitsForTest } from '../../auth/rateLimit'
import { SetupGate } from '../../auth/setupCode'
import { prepareMasterKey } from '../../crypto/rotation'
import type { Database } from '../../db/client'
import { auditLogs, credentials } from '../../db/schema'
import type { SetupHost } from '../../http/env'
import { createLogger } from '../../http/logger'
import {
  consoleHeaders,
  createOwnerSession,
  createTestApp,
  issueTestApiKey,
  openTestDatabase,
  resetDatabase,
  testDatabaseUrl,
  testMasterKey,
} from '../../testing/db'
import { exportTransferBundle } from '../../transfer/service'

const SETUP_CODE = 'FEATURES-SETUP-CODE-0001'

function createFakeSetupHost(code: string): SetupHost {
  const gate = new SetupGate(code)
  gate.open()
  return {
    gate,
    masterKey: true,
    migrationsFolder: '',
    database: () => ({ state: 'ready', source: 'env', url: testDatabaseUrl!, check: null }),
    activate: async () => 'switched' as const,
    exclusive: async (fn) => fn(),
  }
}

function captureLogger() {
  const events: Array<Record<string, unknown>> = []
  const logger = createLogger({
    level: 'debug',
    write: (line) => {
      events.push(JSON.parse(line) as Record<string, unknown>)
    },
  })
  return { logger, events }
}

async function mcpPost(app: ReturnType<typeof createTestApp>, key: string, body: unknown) {
  return app.request('/v1/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  })
}

describe.skipIf(!testDatabaseUrl)('系统功能开关与托管凭据停用边界集成测试', () => {
  let database: Database

  beforeAll(async () => {
    database = await openTestDatabase()
  })

  beforeEach(async () => {
    await resetDatabase(database)
    resetLoginLimitsForTest()
  })

  afterAll(async () => {
    await database.close()
  })

  it('旧库无 settings.features 时默认启用；/setup 支持在建管理员时关闭托管凭据', async () => {
    const app = createTestApp(database, {
      masterKey: testMasterKey(),
      setup: createFakeSetupHost(SETUP_CODE),
    })

    const setupRes = await app.request('/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        setupCode: SETUP_CODE,
        username: 'owner',
        displayName: 'Owner',
        password: 'correct horse battery',
        features: { credentials: false },
      }),
    })
    expect(setupRes.status).toBe(201)
    const me = MeResponse.parse(await setupRes.json())
    expect(me.features).toEqual({ credentials: false })
  })

  it('PUT /console/settings/features 写扁平审计且重复提交同值不写冗余日志', async () => {
    const { cookie } = await createOwnerSession(database)
    const app = createTestApp(database, { masterKey: testMasterKey() })

    const initialRes = await app.request('/v1/console/settings/features', {
      headers: consoleHeaders(cookie),
    })
    expect(initialRes.status).toBe(200)
    expect(FeaturesSettingsResponse.parse(await initialRes.json())).toEqual({
      features: { credentials: true },
      storedCredentialCount: 0,
    })

    // 重复提交相同值：不写入审计日志
    const noopRes = await app.request('/v1/console/settings/features', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ credentials: true }),
    })
    expect(noopRes.status).toBe(200)
    expect(await database.db.select().from(auditLogs)).toHaveLength(0)

    // 停用托管凭据：写入扁平 meta 审计
    const disableRes = await app.request('/v1/console/settings/features', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ credentials: false }),
    })
    expect(disableRes.status).toBe(200)
    const rows = await database.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'settings.features_update'))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.category).toBe('config')
    expect(rows[0]?.targetType).toBe('settings')
    expect(rows[0]?.targetId).toBe('features')
    expect(rows[0]?.meta).toEqual({
      changedFeatures: ['credentials'],
      prevCredentials: true,
      nextCredentials: false,
    })
  })

  it('停用托管凭据后拦截全部凭据端点、裁剪 MCP/引导/whoami，且不污染 audit_logs', async () => {
    const masterKey = testMasterKey()
    const { logger, events } = captureLogger()
    const { cookie } = await createOwnerSession(database)
    const app = createTestApp(database, { masterKey, logger })

    // 启用态先创建一条凭据与一把具备全凭据权限的密钥
    const createCredRes = await app.request('/v1/console/credentials', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        slug: 'gh-token',
        label: 'GitHub Token',
        value: 'ghp_exampletoken123456',
      }),
    })
    expect(createCredRes.status).toBe(201)
    const createdCred = (await createCredRes.json()) as { id: string }

    const { key: apiKey } = await issueTestApiKey(database, {
      name: 'Claude Code',
      runtimeFamily: 'claudecode',
      canWrite: true,
      canResolveCredentials: true,
      canRevealCredentials: true,
    })

    // 停用托管凭据
    const disableRes = await app.request('/v1/console/settings/features', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ credentials: false }),
    })
    expect(disableRes.status).toBe(200)
    const disabledBody = FeaturesSettingsResponse.parse(await disableRes.json())
    expect(disabledBody).toEqual({ features: { credentials: false }, storedCredentialCount: 1 })

    // 清空此前的审计便于精准断言后续零污染
    await database.db.delete(auditLogs)

    // 1. 控制台 5 端点与 Bearer 3 端点统一返回 403 credentials_disabled
    const blockedCases: Array<[string, RequestInit]> = [
      ['/v1/console/credentials', { headers: consoleHeaders(cookie) }],
      [
        '/v1/console/credentials',
        {
          method: 'POST',
          headers: consoleHeaders(cookie, true),
          body: JSON.stringify({ slug: 'x', label: 'X', value: 'secret-1' }),
        },
      ],
      [
        `/v1/console/credentials/${createdCred.id}`,
        {
          method: 'PATCH',
          headers: consoleHeaders(cookie, true),
          body: JSON.stringify({ label: 'X2' }),
        },
      ],
      [
        `/v1/console/credentials/${createdCred.id}/reveal`,
        { method: 'POST', headers: consoleHeaders(cookie, true), body: JSON.stringify({}) },
      ],
      [
        `/v1/console/credentials/${createdCred.id}`,
        { method: 'DELETE', headers: consoleHeaders(cookie) },
      ],
      ['/v1/credentials', { headers: { authorization: `Bearer ${apiKey}` } }],
      [
        '/v1/credentials/new-slug',
        {
          method: 'PUT',
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({ label: 'New', value: 'secret-2' }),
        },
      ],
      [
        '/v1/credentials/resolve',
        {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({ refs: [{ identifier: 'gh-token' }] }),
        },
      ],
    ]
    for (const [path, init] of blockedCases) {
      const res = await app.request(path, init)
      expect(res.status, `expected 403 for ${init.method ?? 'GET'} ${path}`).toBe(403)
      const body = (await res.json()) as { code?: string; error?: string }
      expect(body.code).toBe(CREDENTIALS_DISABLED_CODE)
      expect(body.error).toBeTruthy()
    }

    // 2. 未认证 Bearer 仍优先 401，不暴露功能开关状态
    const unauthRes = await app.request('/v1/credentials')
    expect(unauthRes.status).toBe(401)

    // 3. MCP tools/list 不含凭据工具，且老缓存误调 kioku_reveal_credential 不落 PG audit_logs
    const listRes = await mcpPost(app, apiKey, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    })
    expect(listRes.status).toBe(200)
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } }
    const toolNames = listJson.result.tools.map((tool) => tool.name)
    expect(toolNames).not.toContain('kioku_list_credentials')
    expect(toolNames).not.toContain('kioku_save_credential')
    expect(toolNames).not.toContain('kioku_reveal_credential')
    expect(toolNames).toContain('kioku_search')

    const callRevealRes = await mcpPost(app, apiKey, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'kioku_reveal_credential', arguments: { slug: 'gh-token' } },
    })
    expect(callRevealRes.status).toBe(200)
    const callRevealJson = (await callRevealRes.json()) as { result?: { isError?: boolean } }
    expect(callRevealJson.result?.isError).toBe(true)

    // 确认未向 PG audit_logs 写入噪声拒绝行，但 stdout 记录了带 credentials_disabled 的 access.denied
    expect(await database.db.select().from(auditLogs)).toHaveLength(0)
    expect(
      events.some(
        (e) =>
          e.kind === 'audit' &&
          e.action === 'access.denied' &&
          (e.meta as { errorCode?: string } | undefined)?.errorCode === CREDENTIALS_DISABLED_CODE,
      ),
    ).toBe(true)

    // 4. session.start 引导去除凭据操作，只留中性不写明文基线
    const startRes = await app.request('/v1/lifecycle/event', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'session.start' }),
    })
    expect(startRes.status).toBe(200)
    const startJson = (await startRes.json()) as {
      hostOutput: { value: { hookSpecificOutput?: { additionalContext?: string } } }
    }
    const ctxText = startJson.hostOutput.value.hookSpecificOutput?.additionalContext ?? ''
    expect(ctxText).not.toContain('kioku_list_credentials')
    expect(ctxText).not.toContain('kioku run')
    expect(ctxText).toContain('密码')

    // 5. whoami 返回生效值 false + features.credentials = false
    const whoRes = await app.request('/v1/whoami', {
      headers: { authorization: `Bearer ${apiKey}` },
    })
    expect(whoRes.status).toBe(200)
    const who = WhoAmIResponse.parse(await whoRes.json())
    expect(who.features).toEqual({ credentials: false })
    expect(who.key.canResolveCredentials).toBe(false)
    expect(who.key.canRevealCredentials).toBe(false)

    // 停用期间主密钥轮换依然重封休眠凭据，重新启用后无损解密恢复
    const newMasterKey = Buffer.alloc(32, 0x7a)
    const rotated = await prepareMasterKey(database.db, {
      current: newMasterKey,
      previous: masterKey.current,
    })
    expect(rotated.rewrappedCredentials).toBe(1)

    const reenableApp = createTestApp(database, {
      masterKey: { current: newMasterKey, previous: null },
    })
    const reenableRes = await reenableApp.request('/v1/console/settings/features', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ credentials: true }),
    })
    expect(reenableRes.status).toBe(200)

    const resolveRes = await reenableApp.request('/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ refs: [{ identifier: 'gh-token' }] }),
    })
    expect(resolveRes.status).toBe(200)
    const resolved = (await resolveRes.json()) as { values: Array<{ value: string }> }
    expect(resolved.values[0]?.value).toBe('ghp_exampletoken123456')
    expect(await database.db.select().from(credentials)).toHaveLength(1)
  })

  it('停用期间密钥签发/编辑/轮换与 device/token TOCTOU 边界严格生效', async () => {
    const { cookie } = await createOwnerSession(database)
    const app = createTestApp(database, { masterKey: testMasterKey() })

    // 启用态先建一把老密钥（有注入权限）与一个已审批的 device grant（制造 TOCTOU 窗口）
    const oldKeyRes = await app.request('/v1/console/keys', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        name: 'Legacy Key',
        runtimeFamily: 'claudecode',
        canWrite: true,
        canResolveCredentials: true,
        canRevealCredentials: false,
      }),
    })
    expect(oldKeyRes.status).toBe(201)
    const oldKey = ((await oldKeyRes.json()) as { item: { id: string } }).item

    const authzRes = await app.request('/v1/device/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ runtimeFamily: 'codex', clientName: 'laptop' }),
    })
    expect(authzRes.status).toBe(201)
    const authz = (await authzRes.json()) as { deviceCode: string; userCode: string }

    const approveRes = await app.request('/v1/device/grants/approve', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        userCode: authz.userCode,
        items: [{ runtimeFamily: 'codex', keyName: 'Codex TOCTOU' }],
        canWrite: true,
        canResolveCredentials: true,
        canRevealCredentials: true,
      }),
    })
    expect(approveRes.status).toBe(200)

    // 在客户端领票前切换为停用托管凭据
    const offRes = await app.request('/v1/console/settings/features', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ credentials: false }),
    })
    expect(offRes.status).toBe(200)

    // 1. device/token 领票事务内必须收敛为 false，堵死 TOCTOU
    const tokenRes = await app.request('/v1/device/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceCode: authz.deviceCode }),
    })
    expect(tokenRes.status).toBe(200)
    const tokenJson = (await tokenRes.json()) as { status: string; key?: string }
    expect(tokenJson.status).toBe('approved')

    const keysListRes = await app.request('/v1/console/keys', {
      headers: consoleHeaders(cookie),
    })
    const keysList = (await keysListRes.json()) as {
      items: Array<{
        id: string
        name: string
        canResolveCredentials: boolean
        canRevealCredentials: boolean
      }>
    }
    const toctouKey = keysList.items.find((k) => k.name === 'Codex TOCTOU')
    expect(toctouKey?.canResolveCredentials).toBe(false)
    expect(toctouKey?.canRevealCredentials).toBe(false)

    // 2. 停用态新建密钥强制落 false
    const newKeyRes = await app.request('/v1/console/keys', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        name: 'Disabled Era Key',
        runtimeFamily: 'pi',
        canWrite: true,
        canResolveCredentials: true,
        canRevealCredentials: true,
      }),
    })
    expect(newKeyRes.status).toBe(201)
    const newKey = (
      (await newKeyRes.json()) as {
        item: { id: string; canResolveCredentials: boolean; canRevealCredentials: boolean }
      }
    ).item
    expect(newKey.canResolveCredentials).toBe(false)
    expect(newKey.canRevealCredentials).toBe(false)

    // 3. 停用态编辑老密钥改名（未传凭据字段）保留原值 true
    const renameRes = await app.request(`/v1/console/keys/${oldKey.id}`, {
      method: 'PATCH',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ name: 'Legacy Key Renamed' }),
    })
    expect(renameRes.status).toBe(200)
    const renamed = (await renameRes.json()) as {
      canResolveCredentials: boolean
      canRevealCredentials: boolean
    }
    expect(renamed.canResolveCredentials).toBe(true)
    expect(renamed.canRevealCredentials).toBe(false)

    // 4. 停用态试图将 false -> true 提权返回 403 credentials_disabled
    const escalateRes = await app.request(`/v1/console/keys/${newKey.id}`, {
      method: 'PATCH',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ canResolveCredentials: true }),
    })
    expect(escalateRes.status).toBe(403)
    expect(((await escalateRes.json()) as { code?: string }).code).toBe(CREDENTIALS_DISABLED_CODE)

    // 5. 停用态轮换老密钥保留原权限位（停用期间由运行态全拦，重开即恢复）
    const rotateRes = await app.request(`/v1/console/keys/${oldKey.id}/rotate`, {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({}),
    })
    expect(rotateRes.status).toBe(200)
    const rotatedItem = (
      (await rotateRes.json()) as { item: { id: string; canResolveCredentials: boolean } }
    ).item
    expect(rotatedItem.canResolveCredentials).toBe(true)

    // 6. 停用态允许对老密钥显式置 false 主动撤权
    const revokeCredRes = await app.request(`/v1/console/keys/${rotatedItem.id}`, {
      method: 'PATCH',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ canResolveCredentials: false }),
    })
    expect(revokeCredRes.status).toBe(200)
    expect(
      ((await revokeCredRes.json()) as { canResolveCredentials: boolean }).canResolveCredentials,
    ).toBe(false)
  })

  it('停用期间 transfer 导出/预览/导入遵守对称契约（includeCredentials=true 返 403，false 仅导入记忆）', async () => {
    const masterKey = testMasterKey()
    const { cookie } = await createOwnerSession(database)
    const app = createTestApp(database, { masterKey })

    // 启用态写入 1 条记忆与 1 条凭据并导出含加密凭据的备份包
    const entryRes = await app.request('/v1/console/entries', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ title: '测试记忆', content: '测试内容' }),
    })
    expect(entryRes.status).toBe(201)
    const credRes = await app.request('/v1/console/credentials', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ slug: 'bak-cred', label: 'Backup Cred', value: 'bak-secret-123' }),
    })
    expect(credRes.status).toBe(201)

    const bundle = await exportTransferBundle(database.db, masterKey, {
      format: 'json',
      includeCredentials: true,
      passphrase: 'backup-passphrase-1234',
    })
    const parsedBundle = JSON.parse(bundle.body) as Record<string, unknown>

    // 停用托管凭据
    const offRes = await app.request('/v1/console/settings/features', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ credentials: false }),
    })
    expect(offRes.status).toBe(200)

    // 1. 导出 includeCredentials=true 返回 403 credentials_disabled
    const exportCredRes = await app.request('/v1/console/export', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        format: 'json',
        includeCredentials: true,
        passphrase: 'backup-passphrase-1234',
      }),
    })
    expect(exportCredRes.status).toBe(403)
    expect(((await exportCredRes.json()) as { code?: string }).code).toBe(CREDENTIALS_DISABLED_CODE)

    // 2. 导出仅记忆正常 200
    const exportMemRes = await app.request('/v1/console/export', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ format: 'json', includeCredentials: false }),
    })
    expect(exportMemRes.status).toBe(200)

    // 3. 导入预览/应用显式传 includeCredentials=true 返回 403
    for (const path of ['/v1/console/import/preview', '/v1/console/import/apply']) {
      const res = await app.request(path, {
        method: 'POST',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify({
          source: {
            kind: 'kioku',
            bundle: parsedBundle,
            includeCredentials: true,
            passphrase: 'backup-passphrase-1234',
          },
          ...(path.endsWith('/apply')
            ? { conflictStrategy: 'skip', excludedKeys: [], excludedCredentialSlugs: [] }
            : {}),
        }),
      })
      expect(res.status, `expected 403 for ${path}`).toBe(403)
      expect(((await res.json()) as { code?: string }).code).toBe(CREDENTIALS_DISABLED_CODE)
    }

    // 4. 导入预览/应用传 includeCredentials=false（免口令）正常跳过解密、仅处理记忆
    const previewRes = await app.request('/v1/console/import/preview', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        source: {
          kind: 'kioku',
          bundle: parsedBundle,
          includeCredentials: false,
        },
      }),
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as {
      hasEncryptedCredentials: boolean
      credentialsDecrypted: boolean
      items: unknown[]
    }
    expect(preview.hasEncryptedCredentials).toBe(true)
    expect(preview.credentialsDecrypted).toBe(false)
    expect(preview.items).toHaveLength(1)

    const applyRes = await app.request('/v1/console/import/apply', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        source: {
          kind: 'kioku',
          bundle: parsedBundle,
          includeCredentials: false,
        },
        conflictStrategy: 'skip',
        excludedKeys: [],
        excludedCredentialSlugs: [],
      }),
    })
    expect(applyRes.status).toBe(200)
    const applied = (await applyRes.json()) as {
      createdCredentials: number
      skippedEntries: number
    }
    expect(applied.createdCredentials).toBe(0)
    expect(applied.skippedEntries).toBe(1)
  })
})
