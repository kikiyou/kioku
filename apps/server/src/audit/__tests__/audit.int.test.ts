import { AUDIT_ACTIONS } from '@kioku/contracts'
import { desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { SetupGate } from '../../auth/setupCode'
import type { Database, Db } from '../../db/client'
import { auditLogs, credentials, deviceGrants, entryEvents } from '../../db/schema'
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
import { AuditService } from '../service'

const describeDb = testDatabaseUrl ? describe : describe.skip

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

function extractCookieValue(setCookie: string | null, name: string): string {
  const match = setCookie?.match(new RegExp(`${name}=([^;]+)`))
  if (!match?.[1]) throw new Error(`Missing cookie ${name}`)
  return match[1]
}

describeDb('security audit writers and zero-leakage integration', () => {
  let database: Database

  beforeAll(async () => {
    database = await openTestDatabase()
  })

  afterAll(async () => {
    await database.close()
  })

  beforeEach(async () => {
    await resetDatabase(database)
  })

  function captureApp(
    options: {
      level?: 'debug' | 'info'
      trustedProxies?: number
      setup?: SetupHost
      audit?: AuditService
      masterKey?: ReturnType<typeof testMasterKey>
    } = {},
  ) {
    const lines: string[] = []
    const logger = createLogger({
      level: options.level ?? 'info',
      write: (line) => lines.push(line),
    })
    const app = createTestApp(database, {
      logger,
      trustedProxies: options.trustedProxies ?? 0,
      ...(options.masterKey ? { masterKey: options.masterKey } : {}),
      ...(options.setup ? { setup: options.setup } : {}),
      ...(options.audit ? { audit: options.audit } : {}),
    })
    const events = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    return { app, lines, events, logger }
  }

  it('persists all 20 audit actions and leaks zero of 13 canary secrets across PG and stdout', async () => {
    const canarySetupCode = 'CANARY_SETUP_CODE_994_XYZZY'
    const setupHost = createFakeSetupHost(canarySetupCode)
    const { app, lines, events } = captureApp({ level: 'debug', setup: setupHost })

    // 13 类金丝雀秘密，全程断言绝不出现在任何 stdout 行与 audit_logs 记录中
    const canaryCredSecret = 'CANARY_CRED_SECRET_991_XYZZY'
    const canaryLoginPw = 'CanaryLoginPass!993'
    const canaryNewPw = 'CanaryNewPass!994'
    const canaryExportPass = 'CanaryExportPass!995'
    const canaryLoreToken = 'CANARY_LORE_TOKEN_996_XYZZY'
    const canaryModelApiKey = 'sk-canarymodel997000000000000' // gitleaks:allow
    const canaryPromptText = 'CANARY_PROMPT_TEXT_911_PRIVATE'
    const canaryEntryBody = 'CANARY_ENTRY_BODY_912_CONFIDENTIAL'
    const canaryPurposeSecret = 'CANARY_PURPOSE_SECRET_913_XYZZY'

    // 0. setup.complete（stdout-only，不入 PG）
    const setupRes = await app.request('http://127.0.0.1/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        setupCode: canarySetupCode,
        username: 'owner',
        displayName: 'Owner',
        password: canaryLoginPw,
      }),
    })
    expect(setupRes.status).toBe(201)
    const initialCookieValue = extractCookieValue(
      setupRes.headers.get('set-cookie'),
      'kioku_session',
    )

    // 1. auth.login
    const loginRes = await app.request('http://127.0.0.1/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'AuditTestBrowser/1.0' },
      body: JSON.stringify({ username: 'owner', password: canaryLoginPw }),
    })
    expect(loginRes.status).toBe(200)
    const loginCookieValue = extractCookieValue(loginRes.headers.get('set-cookie'), 'kioku_session')
    const cookie = `kioku_session=${loginCookieValue}`

    // 2. auth.session_revoke（撤销初始会话）
    const sessionsRes = await app.request('http://127.0.0.1/v1/auth/sessions', {
      headers: consoleHeaders(cookie),
    })
    const sessionsBody = (await sessionsRes.json()) as {
      items: Array<{ id: string; current: boolean }>
    }
    const otherSession = sessionsBody.items.find((s) => !s.current)!
    expect(otherSession).toBeTruthy()
    const revokeSessRes = await app.request(
      `http://127.0.0.1/v1/auth/sessions/${otherSession.id}`,
      { method: 'DELETE', headers: consoleHeaders(cookie) },
    )
    expect(revokeSessRes.status).toBe(204)

    // 3. auth.password_change（先错误当前密码记 denied，再成功修改记 ok）
    const badPwRes = await app.request('http://127.0.0.1/v1/auth/password', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ currentPassword: 'wrong-password-123', newPassword: canaryNewPw }),
    })
    expect(badPwRes.status).toBe(401)
    const okPwRes = await app.request('http://127.0.0.1/v1/auth/password', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ currentPassword: canaryLoginPw, newPassword: canaryNewPw }),
    })
    expect(okPwRes.status).toBe(204)

    // 4. key.create / key.update / key.rotate / key.revoke
    const keyCreateRes = await app.request('http://127.0.0.1/v1/console/keys', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        name: 'Audit Terminal',
        runtimeFamily: 'claudecode',
        allowedRealms: ['work'],
        canWrite: false,
        canResolveCredentials: false,
      }),
    })
    expect(keyCreateRes.status).toBe(201)
    const keyCreated = (await keyCreateRes.json()) as {
      key: string
      item: { id: string; prefix: string }
    }
    const canaryBearerInitial = keyCreated.key

    const keyUpdateRes = await app.request(
      `http://127.0.0.1/v1/console/keys/${keyCreated.item.id}`,
      {
        method: 'PATCH',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify({
          name: 'Audit Terminal',
          runtimeFamily: 'claudecode',
          allowedRealms: ['work', 'ops'],
          canWrite: true,
          canResolveCredentials: true,
        }),
      },
    )
    expect(keyUpdateRes.status).toBe(200)

    const keyRotateRes = await app.request(
      `http://127.0.0.1/v1/console/keys/${keyCreated.item.id}/rotate`,
      {
        method: 'POST',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify({ name: 'Audit Terminal Rotated' }),
      },
    )
    expect(keyRotateRes.status).toBe(200)
    const keyRotated = (await keyRotateRes.json()) as {
      key: string
      item: { id: string; prefix: string }
    }
    const canaryBearerRotated = keyRotated.key

    // 5. credential.create / update / reveal (all & field) / upsert / resolve / delete
    const credCreateRes = await app.request('http://127.0.0.1/v1/console/credentials', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        slug: 'deploy-secret',
        label: 'Deploy Secret',
        kind: 'secret',
        fields: { host: 'deploy.example.com', token: canaryCredSecret },
        fieldMeta: [
          { name: 'host', secret: false },
          { name: 'token', secret: true },
        ],
        primaryField: 'token',
        allowedRealms: ['work'],
      }),
    })
    expect(credCreateRes.status).toBe(201)
    const createdCred = (await credCreateRes.json()) as { id: string; slug: string }

    const credUpdateRes = await app.request(
      `http://127.0.0.1/v1/console/credentials/${createdCred.id}`,
      {
        method: 'PATCH',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify({
          label: 'Deploy Secret',
          allowedRealms: ['work', 'ops'],
          fields: { token: canaryCredSecret },
        }),
      },
    )
    expect(credUpdateRes.status).toBe(200)

    // plain 模式仅返回非机密明文字段（返回 200 且不包含机密字段、不落审计日志）
    const revealPlainRes = await app.request(
      `http://127.0.0.1/v1/console/credentials/${createdCred.id}/reveal`,
      {
        method: 'POST',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify({ scope: 'plain' }),
      },
    )
    expect(revealPlainRes.status).toBe(200)
    expect(await revealPlainRes.json()).toEqual({ fields: { host: 'deploy.example.com' } })

    // all 写入 PG
    const revealAllRes = await app.request(
      `http://127.0.0.1/v1/console/credentials/${createdCred.id}/reveal`,
      {
        method: 'POST',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify({ scope: 'all' }),
      },
    )
    expect(revealAllRes.status).toBe(200)

    // 单字段 reveal 也写入 PG
    const revealFieldRes = await app.request(
      `http://127.0.0.1/v1/console/credentials/${createdCred.id}/reveal`,
      {
        method: 'POST',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify({ field: 'token' }),
      },
    )
    expect(revealFieldRes.status).toBe(200)

    // credential.upsert（通过旋转后的终端密钥创建，再尝试跨场域 403 写入触发 denied）
    const upsertRes = await app.request('http://127.0.0.1/v1/credentials/cli-token', {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${canaryBearerRotated}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        label: 'CLI Token',
        value: canaryCredSecret,
        allowedRealms: ['work'],
      }),
    })
    expect(upsertRes.status).toBe(201)

    const upsertDeniedRes = await app.request('http://127.0.0.1/v1/credentials/cli-forbidden', {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${canaryBearerRotated}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        label: 'Forbidden Token',
        value: canaryCredSecret,
        allowedRealms: ['personal'],
      }),
    })
    expect(upsertDeniedRes.status).toBe(403)

    // credential.resolve（purpose 夹带秘密应被清洗）
    const resolveRes = await app.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${canaryBearerRotated}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        refs: [{ identifier: 'deploy-secret', field: 'token' }],
        purpose: `deploy script token=${canaryPurposeSecret}`,
      }),
    })
    expect(resolveRes.status).toBe(200)

    // 触发一次带敏感 prompt 的 recall，验证 prompt 金丝雀绝不落日志
    const recallRes = await app.request('http://127.0.0.1/v1/recall', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${canaryBearerRotated}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: canaryPromptText }),
    })
    expect(recallRes.status).toBe(200)

    // 吊销旋转后的密钥（key.revoke）
    const keyRevokeRes = await app.request(
      `http://127.0.0.1/v1/console/keys/${keyRotated.item.id}`,
      { method: 'DELETE', headers: consoleHeaders(cookie) },
    )
    expect(keyRevokeRes.status).toBe(204)

    // 6. device.authorize (stdout-only) / device.approve / device.claim
    const authzRes = await app.request('http://127.0.0.1/v1/device/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ runtimeFamily: 'codex', clientName: 'Canary CLI' }),
    })
    expect(authzRes.status).toBe(201)
    const authzBody = (await authzRes.json()) as { deviceCode: string; userCode: string }
    const canaryDeviceCode = authzBody.deviceCode
    const canaryUserCode = authzBody.userCode

    const approveRes = await app.request('http://127.0.0.1/v1/device/grants/approve', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        userCode: canaryUserCode,
        items: [{ runtimeFamily: 'codex', keyName: 'Codex Device' }],
        envs: [],
        allowedRealms: null,
        canWrite: true,
        canResolveCredentials: false,
      }),
    })
    expect(approveRes.status).toBe(200)

    const claimRes = await app.request('http://127.0.0.1/v1/device/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceCode: canaryDeviceCode }),
    })
    expect(claimRes.status).toBe(200)
    const claimBody = (await claimRes.json()) as { status: string; key: string }
    const canaryBearerClaimed = claimBody.key

    // 7. entry.delete_permanent + transfer.export + transfer.import + settings.models_update
    const entryCreateRes = await app.request('http://127.0.0.1/v1/console/entries', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        title: 'Sensitive Record',
        content: canaryEntryBody,
        realms: ['work'],
      }),
    })
    expect(entryCreateRes.status).toBe(201)
    const createdEntry = (await entryCreateRes.json()) as { entry: { shortId: string } }

    // 导出带口令加密凭据的备份（transfer.export）
    const exportRes = await app.request('http://127.0.0.1/v1/console/export', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        format: 'json',
        includeCredentials: true,
        passphrase: canaryExportPass,
      }),
    })
    expect(exportRes.status).toBe(200)
    const exportBundle = (await exportRes.json()) as Record<string, unknown>

    // 导入备份（transfer.import）
    const importRes = await app.request('http://127.0.0.1/v1/console/import/apply', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        source: {
          kind: 'kioku',
          bundle: exportBundle,
          includeCredentials: true,
          passphrase: canaryExportPass,
        },
        conflictStrategy: 'reallocate',
        excludeKeys: [],
        excludeCredentialSlugs: [],
      }),
    })
    expect(importRes.status).toBe(200)

    // 尝试带 Lore token 的导入预览（私网地址被 SSRF 规则拒绝 400，但可验证 token 绝不落日志）
    const lorePreviewRes = await app.request('http://127.0.0.1/v1/console/import/preview', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        source: {
          kind: 'lore-url',
          url: 'http://127.0.0.1:9999/backup',
          token: canaryLoreToken,
        },
      }),
    })
    expect(lorePreviewRes.status).toBe(400)

    // 永久删除记忆（entry.delete_permanent）与删除凭据（credential.delete）
    const permDelRes = await app.request(
      `http://127.0.0.1/v1/console/entries/${createdEntry.entry.shortId}?permanent=true`,
      { method: 'DELETE', headers: consoleHeaders(cookie) },
    )
    expect(permDelRes.status).toBe(204)

    const credDelRes = await app.request(
      `http://127.0.0.1/v1/console/credentials/${createdCred.id}`,
      { method: 'DELETE', headers: consoleHeaders(cookie) },
    )
    expect(credDelRes.status).toBe(204)

    // 更新模型库（settings.models_update）
    const modelsRes = await app.request('http://127.0.0.1/v1/console/settings/models', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        providers: [
          {
            id: 'p_audit_1',
            name: 'Example AI',
            baseUrl: 'https://api.example.com/v1',
            apiKey: canaryModelApiKey,
            enabled: true,
            models: [{ id: 'm_chat', kind: 'chat_llm', model: 'gpt-example' }],
          },
        ],
        bindings: {
          embedding: { modelRef: null },
          organize: {
            modelRef: { providerId: 'p_audit_1', modelId: 'm_chat' },
            reasoningEffort: 'default',
          },
          fast: { mode: 'inherit', modelRef: null, reasoningEffort: 'default' },
        },
      }),
    })
    expect(modelsRes.status).toBe(200)

    const featuresOffRes = await app.request('http://127.0.0.1/v1/console/settings/features', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ credentials: false }),
    })
    expect(featuresOffRes.status).toBe(200)
    const featuresOnRes = await app.request('http://127.0.0.1/v1/console/settings/features', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ credentials: true }),
    })
    expect(featuresOnRes.status).toBe(200)

    // auth.logout（stdout-only，不入 PG）
    const logoutRes = await app.request('http://127.0.0.1/v1/auth/logout', {
      method: 'POST',
      headers: consoleHeaders(cookie),
    })
    expect(logoutRes.status).toBe(204)

    // 核对全部 20 个持久化动作均写入 audit_logs
    const pgRows = await database.db.select().from(auditLogs).orderBy(desc(auditLogs.id))
    const persistedActions = new Set(pgRows.map((r) => r.action))
    for (const action of AUDIT_ACTIONS) {
      expect(persistedActions.has(action), `missing PG audit row for ${action}`).toBe(true)
    }

    const featuresUpdateRow = pgRows.find(
      (r) =>
        r.action === 'settings.features_update' &&
        (r.meta as { nextCredentials?: boolean } | null)?.nextCredentials === false,
    )
    expect(featuresUpdateRow?.targetType).toBe('settings')
    expect(featuresUpdateRow?.targetId).toBe('features')
    expect(featuresUpdateRow?.meta).toMatchObject({
      changedFeatures: ['credentials'],
      prevCredentials: true,
      nextCredentials: false,
    })

    // 核对 stdout-only 动作未落 PG
    expect(pgRows.some((r) => r.action === 'setup.complete')).toBe(false)
    expect(pgRows.some((r) => r.action === 'auth.logout')).toBe(false)
    expect(pgRows.some((r) => r.action === 'device.authorize')).toBe(false)
    expect(
      pgRows.some(
        (r) => r.action === 'credential.reveal' && (r.meta as { scope?: string })?.scope === 'all',
      ),
    ).toBe(true)
    expect(
      pgRows.some(
        (r) =>
          r.action === 'credential.reveal' && (r.meta as { scope?: string })?.scope === 'field',
      ),
    ).toBe(true)
    expect(
      events().some(
        (e) =>
          e.kind === 'audit' &&
          e.action === 'credential.reveal' &&
          (e.meta as { scope?: string } | undefined)?.scope === 'all',
      ),
    ).toBe(true)

    // 核对权限变更 diff 与真实 changedFields（未变更的 name / label 不误报）
    const keyUpdateRow = pgRows.find((r) => r.action === 'key.update')!
    expect(keyUpdateRow.meta).toMatchObject({
      changedFields: ['allowedRealms', 'canWrite', 'canResolveCredentials'],
      prevAllowedRealms: ['work'],
      nextAllowedRealms: ['ops', 'work'],
      prevCanWrite: false,
      nextCanWrite: true,
      prevCanResolveCredentials: false,
      nextCanResolveCredentials: true,
    })

    const credUpdateRow = pgRows.find((r) => r.action === 'credential.update')!
    expect(credUpdateRow.meta).toMatchObject({
      changedFields: ['allowedRealms', 'fields'],
      secretValueChanged: true,
      prevAllowedRealms: ['work'],
      nextAllowedRealms: ['ops', 'work'],
    })

    const pwDeniedRow = pgRows.find(
      (r) => r.action === 'auth.password_change' && r.outcome === 'denied',
    )
    expect(pwDeniedRow?.meta).toMatchObject({ reason: 'invalid_current_password' })

    const upsertDeniedRow = pgRows.find(
      (r) => r.action === 'credential.upsert' && r.outcome === 'denied',
    )
    expect(upsertDeniedRow?.targetId).toBe('cli-forbidden')
    expect(upsertDeniedRow?.meta).toMatchObject({ reason: 'forbidden' })

    const revealFieldRow = pgRows.find(
      (r) => r.action === 'credential.reveal' && (r.meta as { scope?: string })?.scope === 'field',
    )
    expect(revealFieldRow?.meta).toMatchObject({ scope: 'field', field: 'token' })

    // 13 金丝雀全链路零泄露断言（stdout 全文 + PG 全表）
    const combinedCorpus = `${lines.join('\n')}\n${JSON.stringify(pgRows)}`
    const allCanaries = [
      canaryCredSecret,
      canaryBearerInitial,
      canaryBearerRotated,
      canaryBearerClaimed,
      canaryLoginPw,
      canaryNewPw,
      canarySetupCode,
      canaryExportPass,
      canaryLoreToken,
      canaryModelApiKey,
      canaryDeviceCode,
      canaryUserCode,
      initialCookieValue,
      loginCookieValue,
      canaryPromptText,
      canaryEntryBody,
      canaryPurposeSecret,
    ]
    for (const canary of allCanaries) {
      expect(combinedCorpus.includes(canary), `canary leaked: ${canary.slice(0, 12)}`).toBe(false)
    }
  })

  it('handles credential.resolve batch grouping, legacy fallback, mixed-batch atomicity, rate limiting, and fail-open', async () => {
    const sharedMasterKey = testMasterKey()
    const { app, events } = captureApp({ level: 'info', masterKey: sharedMasterKey })
    const { cookie } = await createOwnerSession(database)
    const workKey = await issueTestApiKey(database, {
      name: 'Work Runner',
      allowedRealms: ['work'],
      canResolveCredentials: true,
    })
    const noPermKey = await issueTestApiKey(database, {
      name: 'No Cred Key',
      allowedRealms: ['work'],
      canResolveCredentials: false,
    })

    // 创建 4 个凭据：多字段 cred-a、单值 cred-b、旧命名回退 aws-secret、跨场域 secret-personal
    const createCred = async (payload: Record<string, unknown>) => {
      const res = await app.request('http://127.0.0.1/v1/console/credentials', {
        method: 'POST',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify(payload),
      })
      expect(res.status).toBe(201)
      return (await res.json()) as { id: string; slug: string }
    }
    const credA = await createCred({
      slug: 'cred-a',
      label: 'Cred A',
      fields: { token: 'val-a-token', secret: 'val-a-secret' },
      primaryField: 'token',
      allowedRealms: ['work'],
    })
    const credB = await createCred({
      slug: 'cred-b',
      label: 'Cred B',
      value: 'val-b',
      allowedRealms: ['work'],
    })
    const credLegacy = await createCred({
      slug: 'aws-secret',
      label: 'Legacy AWS Secret',
      value: 'val-aws-legacy',
      allowedRealms: ['work'],
    })
    await createCred({
      slug: 'secret-personal',
      label: 'Personal Only',
      value: 'val-personal',
      allowedRealms: ['personal'],
    })
    // 清空创建阶段产生的审计行，聚焦测试 resolve 矩阵
    await database.db.delete(auditLogs)

    // 1. 混合批失败（合法 + 越权 404）：绝不写 ok、绝不更新 last_used_at、写 1 条 denied(realm_forbidden)
    const mixedRes = await app.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${workKey.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        refs: [{ identifier: 'cred-a', field: 'token' }, { identifier: 'secret-personal' }],
      }),
    })
    expect(mixedRes.status).toBe(404)

    const afterMixedAudit = await database.db.select().from(auditLogs)
    expect(afterMixedAudit).toHaveLength(1)
    expect(afterMixedAudit[0]!.outcome).toBe('denied')
    expect(afterMixedAudit[0]!.targetId).toBe('secret-personal')
    expect(afterMixedAudit[0]!.meta).toMatchObject({ reason: 'realm_forbidden' })

    const [credARowAfterMixed] = await database.db
      .select({ lastUsedAt: credentials.lastUsedAt })
      .from(credentials)
      .where(eq(credentials.id, credA.id))
    expect(credARowAfterMixed!.lastUsedAt).toBeNull()

    // 2. 不存在的 slug / 缺字段 404：仅 stdout，不入 PG
    const notFoundRes = await app.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${workKey.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ refs: [{ identifier: 'no-such-cred' }] }),
    })
    expect(notFoundRes.status).toBe(404)
    const missingFieldRes = await app.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${workKey.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ refs: [{ identifier: 'cred-a', field: 'missing_field' }] }),
    })
    expect(missingFieldRes.status).toBe(404)
    expect(await database.db.select().from(auditLogs)).toHaveLength(1)

    // 3. 多凭据多字段批 + 旧 <slug>-<field> 回退：按实际命中 slug 分组写入 3 行、共享 requestId、仅 1 条 stdout 汇总、直接更新 last_used_at
    const stdoutCountBefore = events().filter(
      (e) => e.kind === 'audit' && e.action === 'credential.resolve' && e.outcome === 'ok',
    ).length
    const batchRes = await app.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${workKey.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        refs: [
          { identifier: 'cred-a', field: 'token' },
          { identifier: 'cred-a', field: 'secret' },
          { identifier: 'cred-b' },
          { identifier: 'aws', field: 'secret' },
        ],
        purpose: 'ci deploy',
      }),
    })
    expect(batchRes.status).toBe(200)

    const okRows = await database.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.outcome, 'ok'))
      .orderBy(auditLogs.id)
    expect(okRows).toHaveLength(3)

    const byTarget = new Map(okRows.map((r) => [r.targetId, r]))
    const reqIds = new Set(okRows.map((r) => (r.meta as { requestId: string }).requestId))
    expect(reqIds.size).toBe(1)

    expect(byTarget.get('cred-a')?.meta).toMatchObject({
      fields: ['token', 'secret'],
      batchSize: 3,
      batchRefCount: 4,
      purpose: 'ci deploy',
    })
    expect(byTarget.get('cred-b')?.meta).toMatchObject({
      fields: ['value'],
      batchSize: 3,
      batchRefCount: 4,
    })
    expect(byTarget.get('aws-secret')?.meta).toMatchObject({
      fields: ['value'],
      requestedIdentifier: 'aws#secret',
      batchSize: 3,
      batchRefCount: 4,
    })

    const stdoutOkEvents = events().filter(
      (e) => e.kind === 'audit' && e.action === 'credential.resolve' && e.outcome === 'ok',
    )
    expect(stdoutOkEvents.length - stdoutCountBefore).toBe(1)

    // 3 个命中的凭据均已直接更新 last_used_at
    const listCredsRes = await app.request('http://127.0.0.1/v1/console/credentials', {
      headers: consoleHeaders(cookie),
    })
    const listCreds = (await listCredsRes.json()) as {
      items: Array<{ id: string; slug: string; lastUsedAt: string | null }>
    }
    const lastUsedMap = new Map(listCreds.items.map((item) => [item.id, item.lastUsedAt]))
    expect(lastUsedMap.get(credA.id)).not.toBeNull()
    expect(lastUsedMap.get(credB.id)).not.toBeNull()
    expect(lastUsedMap.get(credLegacy.id)).not.toBeNull()

    // 4. 拒绝限频：同 key 连续 15 次 403，PG 最多入 10 行，后 5 次 stdout 带 pgSuppressed: true
    await database.db.delete(auditLogs)
    for (let i = 0; i < 15; i++) {
      const r = await app.request('http://127.0.0.1/v1/credentials/resolve', {
        method: 'POST',
        headers: { authorization: `Bearer ${noPermKey.key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ refs: [{ identifier: 'cred-b' }] }),
      })
      expect(r.status).toBe(403)
    }
    const deniedRows = await database.db.select().from(auditLogs)
    expect(deniedRows).toHaveLength(10)
    expect(deniedRows.every((r) => r.targetId === null && r.outcome === 'denied')).toBe(true)

    const suppressedStdout = events().filter(
      (e) =>
        e.kind === 'audit' &&
        e.action === 'credential.resolve' &&
        (e.meta as { pgSuppressed?: boolean } | undefined)?.pgSuppressed === true,
    )
    expect(suppressedStdout).toHaveLength(5)

    // 5. Fail-open：审计写库异常时不阻断主业务，仍返回 200 且记录告警
    const failLines: string[] = []
    const failLogger = createLogger({ level: 'info', write: (line) => failLines.push(line) })
    const brokenDb = {
      insert: () => ({
        values: async () => {
          throw new Error('simulated audit db outage')
        },
      }),
    } as unknown as Db
    const brokenAudit = new AuditService(brokenDb, failLogger)
    const failApp = createTestApp(database, {
      logger: failLogger,
      audit: brokenAudit,
      masterKey: sharedMasterKey,
    })

    const okDespiteOutage = await failApp.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${workKey.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ refs: [{ identifier: 'cred-b' }] }),
    })
    expect(okDespiteOutage.status).toBe(200)
    const warnEvents = failLines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((e) => e.level === 'warn' && e.msg === 'audit_write_failed')
    expect(warnEvents).toHaveLength(1)
  })

  it('links device authorization across 3 distinct client IPs and preserves audit after grant deletion', async () => {
    const { app } = captureApp({ trustedProxies: 1 })
    const { cookie } = await createOwnerSession(database)

    const authzRes = await app.request('http://127.0.0.1/v1/device/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.10',
      },
      body: JSON.stringify({
        platforms: [
          { runtimeFamily: 'claudecode', clientName: 'Mac' },
          { runtimeFamily: 'codex', clientName: 'Mac' },
        ],
        clientName: 'MacBook',
      }),
    })
    expect(authzRes.status).toBe(201)
    const { deviceCode, userCode } = (await authzRes.json()) as {
      deviceCode: string
      userCode: string
    }

    const approveRes = await app.request('http://127.0.0.1/v1/device/grants/approve', {
      method: 'POST',
      headers: {
        ...consoleHeaders(cookie, true),
        'x-forwarded-for': '198.51.100.20',
      },
      body: JSON.stringify({
        userCode,
        items: [
          { runtimeFamily: 'claudecode', keyName: 'Claude Mac' },
          { runtimeFamily: 'codex', skip: true },
        ],
        envs: ['mac'],
        allowedRealms: ['work'],
        canWrite: true,
        canResolveCredentials: false,
      }),
    })
    expect(approveRes.status).toBe(200)

    const claimRes = await app.request('http://127.0.0.1/v1/device/token', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.30',
      },
      body: JSON.stringify({ deviceCode }),
    })
    expect(claimRes.status).toBe(200)
    const claimBody = (await claimRes.json()) as {
      status: string
      keys: Array<{ status: string; key?: string }>
    }
    const issuedPlaintext = claimBody.keys.find((k) => k.status === 'issued')!.key!

    // device_grants 行已立即删除，但审计记录完整串联
    expect(await database.db.select().from(deviceGrants)).toHaveLength(0)

    const rows = await database.db.select().from(auditLogs).orderBy(auditLogs.id)
    const approveRow = rows.find((r) => r.action === 'device.approve')!
    const claimRow = rows.find((r) => r.action === 'device.claim')!
    expect(approveRow.targetId).toBe(claimRow.targetId)
    expect(approveRow.clientIp).toBe('198.51.100.20')
    expect(approveRow.meta).toMatchObject({
      requestIp: '198.51.100.10',
      platforms: ['claudecode'],
      keyNames: ['Claude Mac'],
    })
    expect(claimRow.clientIp).toBe('198.51.100.30')
    expect(claimRow.meta).toMatchObject({
      requestIp: '198.51.100.10',
      claimIp: '198.51.100.30',
      ipMismatch: true,
      skippedPlatforms: ['codex'],
    })
    const issuedKeys = (claimRow.meta as { issuedKeys: Array<Record<string, unknown>> }).issuedKeys
    expect(issuedKeys).toHaveLength(1)
    expect(Object.keys(issuedKeys[0]!).sort()).toEqual(['id', 'name', 'prefix', 'runtimeFamily'])
    expect(JSON.stringify(claimRow)).not.toContain(issuedPlaintext)
  })

  it('writes zero dirty rows on transaction rollback and blocks unauthenticated 401/429 PG DoS', async () => {
    const setupHost = createFakeSetupHost('valid-setup-code-for-dos-test')
    const { app, events } = captureApp({ setup: setupHost })
    const { cookie } = await createOwnerSession(database, {
      username: 'owner',
      password: 'valid-password-123',
    })

    // 1. 创建已有凭据与记忆用于触发 409 冲突
    const credRes = await app.request('http://127.0.0.1/v1/console/credentials', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ slug: 'dup-cred', label: 'Dup', value: 'val-first' }),
    })
    expect(credRes.status).toBe(201)

    const entryRes = await app.request('http://127.0.0.1/v1/console/entries', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ title: 'Keep Me', content: 'Body text' }),
    })
    const entry = (await entryRes.json()) as { entry: { shortId: string } }
    await database.db.delete(auditLogs)
    const stdoutBefore = events().filter((e) => e.kind === 'audit').length

    // 冲突 409：重复凭据 slug 与错误版本号永久删除
    const dupRes = await app.request('http://127.0.0.1/v1/console/credentials', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ slug: 'dup-cred', label: 'Dup 2', value: 'val-second' }),
    })
    expect(dupRes.status).toBe(409)

    const staleDelRes = await app.request(
      `http://127.0.0.1/v1/console/entries/${entry.entry.shortId}?permanent=true&expectedVersion=99`,
      { method: 'DELETE', headers: consoleHeaders(cookie) },
    )
    expect(staleDelRes.status).toBe(409)

    expect(await database.db.select().from(auditLogs)).toHaveLength(0)
    expect(events().filter((e) => e.kind === 'audit').length).toBe(stdoutBefore)

    // 2. 未认证 401 / 429 洪泛：绝不产生任何 PG 行
    for (let i = 0; i < 12; i++) {
      const r = await app.request('http://127.0.0.1/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'owner', password: 'wrong-password' }),
      })
      expect([401, 429]).toContain(r.status)
    }
    for (let i = 0; i < 10; i++) {
      const r = await app.request('http://127.0.0.1/v1/whoami', {
        headers: { authorization: 'Bearer kioku_invalidkey_000000000000' },
      })
      expect(r.status).toBe(401)
    }
    for (let i = 0; i < 5; i++) {
      const r = await app.request('http://127.0.0.1/v1/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          setupCode: 'wrong-code-1234',
          username: 'attacker',
          displayName: 'Attacker',
          password: 'Password!1234',
        }),
      })
      expect([403, 409, 429]).toContain(r.status)
    }
    expect(await database.db.select().from(auditLogs)).toHaveLength(0)

    // 3. 已认证改密连续失败 + 429 限流重试受 60s/10 条 PG 限频保护，防止会话内写放大
    for (let i = 0; i < 15; i++) {
      const r = await app.request('http://127.0.0.1/v1/auth/password', {
        method: 'POST',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify({
          currentPassword: 'wrong-password-123',
          newPassword: 'AnotherPassword!123',
        }),
      })
      expect([401, 429]).toContain(r.status)
    }
    const pwDeniedRows = await database.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'auth.password_change'))
    expect(pwDeniedRows).toHaveLength(10)
    expect(
      events().filter(
        (e) =>
          e.kind === 'audit' &&
          e.action === 'auth.password_change' &&
          (e.meta as { pgSuppressed?: boolean } | undefined)?.pgSuppressed === true,
      ),
    ).toHaveLength(5)
  })

  it('preserves permanent delete audit after entry_events cascade and isolates audit from export bundles', async () => {
    const { app } = captureApp()
    const { cookie } = await createOwnerSession(database)
    const key = await issueTestApiKey(database, {
      canResolveCredentials: true,
      allowedRealms: null,
    })

    // 创建凭据并 resolve 以写入 last_used_at
    const credRes = await app.request('http://127.0.0.1/v1/console/credentials', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ slug: 'export-cred', label: 'Export Cred', value: 'sec-val' }),
    })
    expect(credRes.status).toBe(201)
    const resolveRes = await app.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${key.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ refs: [{ identifier: 'export-cred' }] }),
    })
    expect(resolveRes.status).toBe(200)

    // 创建记忆并软删再永久删除
    const secretBody = 'PRIVATE_CONTENT_MUST_NOT_BE_IN_AUDIT'
    const entryRes = await app.request('http://127.0.0.1/v1/console/entries', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ title: 'Ephemeral Note', content: secretBody, realms: ['work'] }),
    })
    const created = (await entryRes.json()) as { entry: { id: string; shortId: string } }

    const softRes = await app.request(
      `http://127.0.0.1/v1/console/entries/${created.entry.shortId}`,
      { method: 'DELETE', headers: consoleHeaders(cookie) },
    )
    expect(softRes.status).toBe(204)
    expect(
      await database.db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.action, 'entry.delete_permanent')),
    ).toHaveLength(0)
    expect(
      await database.db.select().from(entryEvents).where(eq(entryEvents.entryId, created.entry.id)),
    ).not.toHaveLength(0)

    const permRes = await app.request(
      `http://127.0.0.1/v1/console/entries/${created.entry.shortId}?permanent=true`,
      { method: 'DELETE', headers: consoleHeaders(cookie) },
    )
    expect(permRes.status).toBe(204)

    // entry_events 级联清空，但 audit_logs 仍完整保留删除元数据且不含正文
    expect(
      await database.db.select().from(entryEvents).where(eq(entryEvents.entryId, created.entry.id)),
    ).toHaveLength(0)
    const permAuditRows = await database.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'entry.delete_permanent'))
    expect(permAuditRows).toHaveLength(1)
    expect(permAuditRows[0]!.targetId).toBe(created.entry.shortId)
    expect(permAuditRows[0]!.meta).toMatchObject({
      entryUuid: created.entry.id,
      title: 'Ephemeral Note',
      kind: 'entry',
      realms: ['work'],
      version: 2,
    })
    expect(JSON.stringify(permAuditRows[0])).not.toContain(secretBody)

    // 导出隔离：导出包不含 audit_logs 与 lastUsedAt，但写入 transfer.export 审计含精确计数
    const exportRes = await app.request('http://127.0.0.1/v1/console/export', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        format: 'json',
        includeCredentials: true,
        passphrase: 'ExportPassphrase!123',
      }),
    })
    expect(exportRes.status).toBe(200)
    const exportText = await exportRes.text()
    expect(exportText).not.toContain('audit_logs')
    expect(exportText).not.toContain('auditLogs')
    expect(exportText).not.toContain('lastUsedAt')

    const exportAuditRows = await database.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'transfer.export'))
    expect(exportAuditRows).toHaveLength(1)
    expect(exportAuditRows[0]!.meta).toMatchObject({
      format: 'json',
      includeCredentials: true,
      entryCount: 0,
      credentialCount: 1,
    })

    // 查询接口仅允许控制台会话，拒绝匿名与 Bearer 密钥，并附 Cache-Control: no-store
    const anonRes = await app.request('http://127.0.0.1/v1/console/audit-logs')
    expect(anonRes.status).toBe(401)
    const keyRes = await app.request('http://127.0.0.1/v1/console/audit-logs', {
      headers: { authorization: `Bearer ${key.key}` },
    })
    expect(keyRes.status).toBe(401)
    const consoleRes = await app.request('http://127.0.0.1/v1/console/audit-logs?limit=10', {
      headers: consoleHeaders(cookie),
    })
    expect(consoleRes.status).toBe(200)
    expect(consoleRes.headers.get('cache-control')).toBe('no-store')
  })

  it('preserves kioku_ and sk- credential slugs in audit_logs and does not count apiKey clear as rotation', async () => {
    const { app } = captureApp({ level: 'info' })
    const { cookie } = await createOwnerSession(database)
    const workKey = await issueTestApiKey(database, {
      name: 'Work CLI',
      allowedRealms: ['work'],
      canResolveCredentials: true,
    })
    const otherKey = await issueTestApiKey(database, {
      name: 'Personal CLI',
      allowedRealms: ['personal'],
      canResolveCredentials: true,
    })

    const createCred = async (payload: Record<string, unknown>) => {
      const res = await app.request('http://127.0.0.1/v1/console/credentials', {
        method: 'POST',
        headers: consoleHeaders(cookie, true),
        body: JSON.stringify(payload),
      })
      expect(res.status).toBe(201)
    }

    await createCred({
      slug: 'kioku_postgres',
      label: 'Kioku Postgres',
      value: 'pg-dsn-secret',
      allowedRealms: ['work'],
    })
    await createCred({
      slug: 'sk-openai-production',
      label: 'OpenAI Production',
      value: 'openai-prod-secret',
      allowedRealms: ['work'],
    })
    await createCred({
      slug: 'kioku_postgres-password',
      label: 'Kioku Postgres Password',
      value: 'pg-pass-secret',
      allowedRealms: ['work'],
    })

    // 批量解析（含旧命名 kioku_postgres#password 回退），校验 targetId 与 requestedIdentifier 未被误脱敏
    const resolveRes = await app.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${workKey.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        refs: [
          { identifier: 'kioku_postgres' },
          { identifier: 'sk-openai-production' },
          { identifier: 'kioku_postgres', field: 'password' },
        ],
      }),
    })
    expect(resolveRes.status).toBe(200)

    // 跨场域拒绝亦保留 sk-openai-production 归因
    const deniedRes = await app.request('http://127.0.0.1/v1/credentials/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${otherKey.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ refs: [{ identifier: 'sk-openai-production' }] }),
    })
    expect(deniedRes.status).toBe(404)

    // 前端单凭据筛选按原 slug 精确命中
    const skAuditRes = await app.request(
      'http://127.0.0.1/v1/console/audit-logs?targetType=credential&targetId=sk-openai-production',
      { headers: consoleHeaders(cookie) },
    )
    expect(skAuditRes.status).toBe(200)
    const skAuditBody = (await skAuditRes.json()) as {
      items: Array<{
        action: string
        outcome: string
        targetId: string | null
        meta: Record<string, unknown> | null
      }>
    }
    expect(skAuditBody.items.map((i) => `${i.action}:${i.outcome}`).sort()).toEqual([
      'credential.create:ok',
      'credential.resolve:denied',
      'credential.resolve:ok',
    ])
    const skDenied = skAuditBody.items.find((i) => i.outcome === 'denied')
    expect(skDenied?.meta).toMatchObject({
      reason: 'realm_forbidden',
      requestedSlugs: ['sk-openai-production'],
    })

    const pgAuditRes = await app.request(
      'http://127.0.0.1/v1/console/audit-logs?targetType=credential&targetId=kioku_postgres',
      { headers: consoleHeaders(cookie) },
    )
    expect(pgAuditRes.status).toBe(200)
    const pgAuditBody = (await pgAuditRes.json()) as {
      items: Array<{ action: string; targetId: string | null }>
    }
    expect(pgAuditBody.items.map((i) => i.action).sort()).toEqual([
      'credential.create',
      'credential.resolve',
    ])

    const legacyPassRows = await database.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.targetId, 'kioku_postgres-password'))
    const legacyResolve = legacyPassRows.find((r) => r.action === 'credential.resolve')
    expect(legacyResolve?.meta).toMatchObject({ requestedIdentifier: 'kioku_postgres#password' })

    // 模型供应方先配置 API Key，再清空 API Key（apiKey: null）：清空不得计入 apiKeyRotatedCount
    const setKeyRes = await app.request('http://127.0.0.1/v1/console/settings/models', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        providers: [
          {
            id: 'p_clear_test',
            name: 'Clear Test',
            baseUrl: 'https://api.example.com/v1',
            apiKey: 'sk-clear-test-key-0123456789', // gitleaks:allow
            enabled: true,
            models: [{ id: 'm_chat', kind: 'chat_llm', model: 'gpt-example' }],
          },
        ],
      }),
    })
    expect(setKeyRes.status).toBe(200)

    const clearKeyRes = await app.request('http://127.0.0.1/v1/console/settings/models', {
      method: 'PUT',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({
        providers: [
          {
            id: 'p_clear_test',
            name: 'Clear Test',
            baseUrl: 'https://api.example.com/v1',
            apiKey: null,
            enabled: true,
            models: [{ id: 'm_chat', kind: 'chat_llm', model: 'gpt-example' }],
          },
        ],
      }),
    })
    expect(clearKeyRes.status).toBe(200)

    const modelAuditRows = await database.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'settings.models_update'))
      .orderBy(auditLogs.id)
    expect(modelAuditRows).toHaveLength(2)
    expect(modelAuditRows[0]!.meta).toMatchObject({
      addedProviderHosts: ['api.example.com'],
      apiKeyRotatedCount: 1,
    })
    expect(modelAuditRows[1]!.meta).toMatchObject({
      updatedProviderHosts: ['api.example.com'],
      apiKeyRotatedCount: 0,
    })
  })
})
