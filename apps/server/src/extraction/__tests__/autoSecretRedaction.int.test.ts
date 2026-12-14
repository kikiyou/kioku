import { parseEpisodeSignals, RecallResponse, serializeEpisodeSignals } from '@kioku/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  recordScrubSecrets,
  resetSecretScrubberForTest,
  SCRUB_REPLACEMENT,
  SECRET_PATTERN_REPLACEMENT,
} from '../../credential/secretScrubber'
import type { Database } from '../../db/client'
import { entries, entryEvents, turnBuffer } from '../../db/schema'
import { embedEntryIds } from '../../embedding/worker'
import type { Deps, KeyPrincipal } from '../../http/env'
import { EntryService } from '../../memory/service'
import { recallEntries } from '../../recall/recall'
import {
  createTestApp,
  entryInput,
  issueTestApiKey,
  openTestDatabase,
  resetDatabase,
  saveTestModelEndpoint,
  testDatabaseUrl,
  testMasterKey,
} from '../../testing/db'
import {
  deterministicVector,
  startFakeOpenAi,
  type FakeOpenAiServer,
} from '../../testing/fakeOpenAi'
import { bufferTurn } from '../buffer'
import { extractEpisodeBatch } from '../extract'
import { resetRecentTurnHashCacheForTest } from '../rollingEpisode'

describe.skipIf(!testDatabaseUrl)('自动捕获与查询嵌入出站密钥保护端到端集成测试', () => {
  let database: Database
  let fakeAi: FakeOpenAiServer

  beforeAll(async () => {
    database = await openTestDatabase()
    fakeAi = await startFakeOpenAi({ embed: deterministicVector })
  })

  beforeEach(async () => {
    await resetDatabase(database)
    resetSecretScrubberForTest()
    resetRecentTurnHashCacheForTest()
    fakeAi.requests.length = 0
  })

  afterEach(() => {
    resetSecretScrubberForTest()
    resetRecentTurnHashCacheForTest()
  })

  afterAll(async () => {
    await fakeAi.close()
    await database.close()
  })

  it('自动捕获链路对缓冲入库、出站模型、落盘摘要、信号向量与冲突检测全程零明文且不破坏去重', async () => {
    const masterKey = testMasterKey()
    await saveTestModelEndpoint(database.db, masterKey, 'chat_llm', {
      baseUrl: fakeAi.baseUrl,
      model: 'fake-fast',
      apiKey: 'sk-chat',
      enabled: true,
    })
    await saveTestModelEndpoint(database.db, masterKey, 'embedding', {
      baseUrl: fakeAi.baseUrl,
      model: 'fake-embed',
      apiKey: 'sk-embed',
      enabled: true,
    })

    const key = await issueTestApiKey(database, {
      envs: ['mac'],
      allowedRealms: ['work'],
      canWrite: true,
    })
    const keyPrincipal: KeyPrincipal = {
      kind: 'key',
      keyId: key.id,
      name: 'Auto Capture Test Key',
      prefix: key.prefix,
      runtimeFamily: 'claudecode',
      envs: ['mac'],
      allowedRealms: ['work'],
      canWrite: true,
      canResolveCredentials: false,
      canRevealCredentials: false,
    }
    const deps = { db: database.db, masterKey } as unknown as Deps

    const entrySvc = new EntryService(database.db, masterKey, null)
    const existingPolicy = await entrySvc.create(
      { kind: 'console', accountId: 'owner', sessionId: 'sess' },
      entryInput({
        title: '调试日志输出规范',
        content: '排查接口鉴权问题时可以打印请求头便于排错。',
        envs: ['mac'],
        realms: ['work'],
        projects: ['kioku'],
      }),
    )
    await embedEntryIds(database.db, masterKey, [existingPolicy.entry.id])
    fakeAi.requests.length = 0

    // 合成各类高置信密钥（分段拼接避免静态扫描误报）
    const openaiKey = ['sk', 'proj', 'IntTestKey1234567890abcdef'].join('-')
    const dbUri = ['postgres://svc_app', 'Pr0dSynthPass99@db.prod.internal:5432/orders'].join(':')
    const pemBegin = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ')
    const pemBody = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj'
    const lateManagedSecret = 'LateSaved#CredPass2026'
    const safeLocalDsn = 'postgres://kioku:kioku@localhost:55432/kioku'

    const rawUser = [
      `调试报错使用了 ${openaiKey} 和 ${dbUri}`,
      `本地参考库仍用 ${safeLocalDsn}`,
      `临时口令 ${lateManagedSecret}`,
      `${pemBegin}\n${pemBody}\n请协助排查鉴权失败`,
    ].join('\n')
    const rawReply = `已确认问题与本地 ${safeLocalDsn} 无关，已调整超时。`

    const bufferedFirst = await bufferTurn(deps, keyPrincipal, {
      event: 'turn.end',
      deviceKey: 'mac-mini',
      project: { repoName: 'kioku' },
      sessionId: 'sess-secret-guard',
      user: rawUser,
      reply: rawReply,
    })
    expect(bufferedFirst).toBe(true)

    // 验证 turn_buffer 入库已抹除全部高置信密钥，同时保留 localhost 占位示例
    const bufRows = await database.db.select().from(turnBuffer)
    expect(bufRows).toHaveLength(1)
    expect(bufRows[0]!.userText).not.toContain(openaiKey)
    expect(bufRows[0]!.userText).not.toContain(dbUri)
    expect(bufRows[0]!.userText).not.toContain(pemBody)
    expect(bufRows[0]!.userText).toContain(SECRET_PATTERN_REPLACEMENT)
    expect(bufRows[0]!.userText).toContain(safeLocalDsn)
    expect(bufRows[0]!.userText).toContain('请协助排查鉴权失败')

    // 模拟随后在同会话中把临时口令存入托管凭据库（进入 LRU）
    recordScrubSecrets([lateManagedSecret])

    // 即使 LRU 状态变化，同一原文 turnHash 仍能保持幂等去重
    const bufferedDup = await bufferTurn(deps, keyPrincipal, {
      event: 'turn.end',
      deviceKey: 'mac-mini',
      project: { repoName: 'kioku' },
      sessionId: 'sess-secret-guard',
      user: rawUser,
      reply: rawReply,
    })
    expect(bufferedDup).toBe(false)

    // 模拟快速模型违规回显密钥到摘要与指令中，以及指令冲突检测响应
    let chatCallCount = 0
    fakeAi.setChatHandler(() => {
      chatCallCount += 1
      if (chatCallCount === 1) {
        return JSON.stringify({
          title: `排查 ${openaiKey} 鉴权失败`,
          summary: `接口超时已修复，勿使用 ${dbUri} 或 ${lateManagedSecret}，本地库 ${safeLocalDsn} 正常。`,
          facts: [openaiKey, `本地开发库固定使用 ${safeLocalDsn}，严禁携带 ${dbUri}`],
          directives: [lateManagedSecret, `排查接口鉴权问题时严禁打印请求头中的 ${openaiKey}`],
        })
      }
      return JSON.stringify({ conflicts: [] })
    })

    const outcome = await extractEpisodeBatch(database.db, masterKey, entrySvc, {
      deviceKey: 'mac-mini',
      projectSlug: 'kioku',
      sessionId: 'sess-secret-guard',
    })
    expect(outcome.createdShortId).toBeTruthy()

    // 手动触发该 episode 的信号向量化，验证后续 /embeddings 出站同样零明文
    const [episodeRow] = await database.db
      .select()
      .from(entries)
      .where(eq(entries.shortId, outcome.createdShortId!))
    expect(episodeRow).toBeDefined()
    await embedEntryIds(database.db, masterKey, [episodeRow!.id])

    // 1. 全量外发 HTTP 请求（/chat/completions 与 /embeddings，含指令冲突检测）零明文
    const allOutbound = JSON.stringify(fakeAi.requests)
    expect(fakeAi.requests.some((r) => r.path.endsWith('/chat/completions'))).toBe(true)
    expect(fakeAi.requests.some((r) => r.path.endsWith('/embeddings'))).toBe(true)
    for (const secret of [openaiKey, dbUri, pemBody, lateManagedSecret]) {
      expect(allOutbound).not.toContain(secret)
    }

    // 2. 落盘 entries、信号 disclosure 与 entry_events 快照零明文，纯占位符单条信号被剔除
    expect(episodeRow!.title).not.toContain(openaiKey)
    expect(episodeRow!.title).toContain(SECRET_PATTERN_REPLACEMENT)
    expect(episodeRow!.content).not.toContain(dbUri)
    expect(episodeRow!.content).not.toContain(lateManagedSecret)
    expect(episodeRow!.content).toContain(SCRUB_REPLACEMENT)
    expect(episodeRow!.content).toContain(safeLocalDsn)
    const signals = parseEpisodeSignals(episodeRow!.disclosure)
    expect(signals.facts).toEqual([
      `本地开发库固定使用 ${safeLocalDsn}，严禁携带 ${SECRET_PATTERN_REPLACEMENT}`,
    ])
    expect(signals.directives).toEqual([
      `排查接口鉴权问题时严禁打印请求头中的 ${SECRET_PATTERN_REPLACEMENT}`,
    ])

    const eventRows = await database.db
      .select()
      .from(entryEvents)
      .where(eq(entryEvents.entryId, episodeRow!.id))
    const snapshotDump = JSON.stringify(eventRows)
    for (const secret of [openaiKey, dbUri, pemBody, lateManagedSecret]) {
      expect(snapshotDump).not.toContain(secret)
    }

    // 3. 存量含明文（含 disclosure 历史事实/指令与后入 LRU 口令）的滚动锚点在滚动重写后，出站、落盘与信号向量全部零明文
    const legacyAnchorKey = ['ghp', 'LegacyAnchorToken1234567890abcd'].join('_')
    const lateAnchorVaultSecret = 'LateAnchor#VaultPass2026'
    await database.db
      .update(entries)
      .set({
        content: `历史遗留 ${legacyAnchorKey}`,
        disclosure: serializeEpisodeSignals({
          facts: [`历史锚点残留配置 ${legacyAnchorKey}`, `历史锚点口令 ${lateAnchorVaultSecret}`],
          directives: [legacyAnchorKey, lateAnchorVaultSecret],
        }),
      })
      .where(eq(entries.id, episodeRow!.id))
    recordScrubSecrets([lateAnchorVaultSecret])
    fakeAi.requests.length = 0
    await bufferTurn(deps, keyPrincipal, {
      event: 'turn.end',
      deviceKey: 'mac-mini',
      project: { repoName: 'kioku' },
      sessionId: 'sess-secret-guard',
      user: '补充一条滚动进展：已验证超时修复在灰度生效。',
      reply: '已记录灰度验证结论。',
    })
    fakeAi.setChatHandler(() =>
      JSON.stringify({
        title: '鉴权超时修复与灰度验证',
        summary: `超时修复在灰度生效，历史遗留 ${legacyAnchorKey} 已清理。`,
        facts: [`灰度验证通过，旧配置 ${legacyAnchorKey} 不再使用`],
        directives: [],
      }),
    )
    await extractEpisodeBatch(database.db, masterKey, entrySvc, {
      deviceKey: 'mac-mini',
      projectSlug: 'kioku',
      sessionId: 'sess-secret-guard',
    })
    await embedEntryIds(database.db, masterKey, [episodeRow!.id])
    const rollingOutbound = JSON.stringify(fakeAi.requests)
    expect(fakeAi.requests.some((r) => r.path.endsWith('/embeddings'))).toBe(true)
    expect(rollingOutbound).not.toContain(legacyAnchorKey)
    expect(rollingOutbound).not.toContain(lateAnchorVaultSecret)
    const [rolledRow] = await database.db
      .select()
      .from(entries)
      .where(eq(entries.id, episodeRow!.id))
    expect(rolledRow!.content).not.toContain(legacyAnchorKey)
    expect(rolledRow!.content).not.toContain(lateAnchorVaultSecret)
    const rolledSignals = parseEpisodeSignals(rolledRow!.disclosure)
    expect(rolledSignals.directives).toEqual([])
    expect(rolledSignals.facts.join('\n')).not.toContain(legacyAnchorKey)
    expect(rolledSignals.facts.join('\n')).not.toContain(lateAnchorVaultSecret)
    const rolledEvents = await database.db
      .select()
      .from(entryEvents)
      .where(eq(entryEvents.entryId, episodeRow!.id))
    const latestSnapshot = JSON.stringify(rolledEvents.at(-1))
    expect(latestSnapshot).not.toContain(legacyAnchorKey)
    expect(latestSnapshot).not.toContain(lateAnchorVaultSecret)

    // 4. 手动写入正式记忆维持「仅提示、不阻断」原则，原样保存不被静默篡改
    const manualCreated = await entrySvc.create(
      { kind: 'console', accountId: 'owner', sessionId: 'sess' },
      entryInput({
        title: '手动写入原样保留验证',
        content: `用户主动保存内容 ${openaiKey}`,
      }),
    )
    expect(manualCreated.entry.content).toContain(openaiKey)
  })

  it('查询嵌入在出站前剥离托管凭据与高置信密钥并保召回，纯密钥静默回退 BM25 不告警', async () => {
    const masterKey = testMasterKey()
    await saveTestModelEndpoint(database.db, masterKey, 'embedding', {
      baseUrl: fakeAi.baseUrl,
      model: 'fake-embed',
      apiKey: 'sk-embed',
      enabled: true,
    })

    const entrySvc = new EntryService(database.db, masterKey, null)
    const consoleScope = { kind: 'console' as const, accountId: 'owner', sessionId: 'sess' }
    const target = await entrySvc.create(
      consoleScope,
      entryInput({
        title: '网关 401 鉴权排错手册',
        content: '上游网关返回 401 时优先检查时钟偏移与服务签发配置。',
      }),
    )
    await embedEntryIds(database.db, masterKey, [target.entry.id])
    fakeAi.requests.length = 0

    const apiKey = await issueTestApiKey(database, {
      runtimeFamily: 'claudecode',
      allowedRealms: null,
    })
    const app = createTestApp(database, { masterKey })

    const managedSecret = 'ManagedRecall#Pass2026'
    const openaiKey = ['sk', 'proj', 'RecallEmbedKey1234567890abcdef'].join('-')
    const dbUri = ['postgres://svc_app', 'Pr0dRecallPass99@db.prod.internal:5432/orders'].join(':')
    const pemBegin = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
    const pemLines = Array.from(
      { length: 45 },
      (_, idx) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj${String(idx).padStart(4, '0')}BBBB`,
    )
    recordScrubSecrets([managedSecret])

    // 1. prompt.submit 自动钩子含托管凭据与高置信密钥：/embeddings 零明文、无占位词、仍可语义召回
    const promptRes = await app.request('/v1/lifecycle/event', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey.key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        event: 'prompt.submit',
        sessionId: 'sess-embed-guard',
        prompt: `网关 401 鉴权排错手册 ${managedSecret} ${openaiKey} ${dbUri}`,
      }),
    })
    expect(promptRes.status).toBe(200)
    const promptBody = (await promptRes.json()) as { shortIds: string[] }
    expect(promptBody.shortIds).toContain(target.entry.shortId)

    const embedReqs1 = fakeAi.requests.filter((r) => r.path.endsWith('/embeddings'))
    expect(embedReqs1).toHaveLength(1)
    const embedPayload1 = JSON.stringify(embedReqs1[0]!.body)
    expect(embedPayload1).not.toContain(managedSecret)
    expect(embedPayload1).not.toContain(openaiKey)
    expect(embedPayload1).not.toContain(dbUri)
    expect(embedPayload1).not.toContain('REDACTED')
    expect(embedPayload1).toContain('网关 401 鉴权排错手册')

    // 2. /v1/recall 携带跨 2000 字符边界的超长未闭合 PEM + 末尾真实提问：先剥离再截断
    fakeAi.requests.length = 0
    const longRecallQuery = `${pemBegin}\n${pemLines.join('\n')}\n网关 401 鉴权排错手册`
    const recallRes = await app.request('/v1/recall', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey.key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: longRecallQuery }),
    })
    expect(recallRes.status).toBe(200)
    const recallBody = RecallResponse.parse(await recallRes.json())
    expect(recallBody.candidates.map((c) => c.shortId)).toContain(target.entry.shortId)
    const embedReqs2 = fakeAi.requests.filter((r) => r.path.endsWith('/embeddings'))
    expect(embedReqs2).toHaveLength(1)
    const embedPayload2 = JSON.stringify(embedReqs2[0]!.body)
    expect(embedPayload2).not.toContain('MIIEvQIB')
    expect(embedPayload2).toContain('网关 401 鉴权排错手册')

    // MCP kioku_search 同样经由 embedQuery 收敛剥离密钥
    fakeAi.requests.length = 0
    const mcpRes = await app.request('/v1/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey.key}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'kioku_search',
          arguments: { query: `网关 401 鉴权排错手册 ${openaiKey} ${managedSecret}` },
        },
      }),
    })
    expect(mcpRes.status).toBe(200)
    const mcpEmbedReqs = fakeAi.requests.filter((r) => r.path.endsWith('/embeddings'))
    expect(mcpEmbedReqs).toHaveLength(1)
    const mcpEmbedPayload = JSON.stringify(mcpEmbedReqs[0]!.body)
    expect(mcpEmbedPayload).not.toContain(openaiKey)
    expect(mcpEmbedPayload).not.toContain(managedSecret)
    expect(mcpEmbedPayload).toContain('网关 401 鉴权排错手册')

    // 3. 纯密钥查询（以及剥离后仅剩寒暄）：跳过 /embeddings 且不触发 degraded 告警
    fakeAi.requests.length = 0
    let observedDegraded = false
    const pureSecretCandidates = await recallEntries(
      database.db,
      masterKey,
      consoleScope,
      `${openaiKey} ${managedSecret}`,
      {
        focus: { envs: [], realms: [], projects: [], runtimes: [] },
        onObserve: (obs) => {
          if (obs.degraded) observedDegraded = true
        },
      },
    )
    expect(pureSecretCandidates).toEqual([])
    expect(observedDegraded).toBe(false)
    expect(fakeAi.requests.filter((r) => r.path.endsWith('/embeddings'))).toHaveLength(0)

    const trivialAfterStrip = await recallEntries(
      database.db,
      masterKey,
      consoleScope,
      `好的 ${openaiKey}`,
      {
        focus: { envs: [], realms: [], projects: [], runtimes: [] },
        onObserve: (obs) => {
          if (obs.degraded) observedDegraded = true
        },
      },
    )
    expect(trivialAfterStrip).toEqual([])
    expect(observedDegraded).toBe(false)
    expect(fakeAi.requests.filter((r) => r.path.endsWith('/embeddings'))).toHaveLength(0)

    // 4. 普通查询（含 localhost 占位连接串与短 ID）照常触发语义检索且原样出站
    fakeAi.requests.length = 0
    const normalQuery = `网关 401 鉴权排错手册 ${target.entry.shortId} postgres://kioku:kioku@localhost:55432/kioku`
    const normalHits = await recallEntries(database.db, masterKey, consoleScope, normalQuery, {
      focus: { envs: [], realms: [], projects: [], runtimes: [] },
    })
    expect(normalHits.map((c) => c.shortId)).toContain(target.entry.shortId)
    const embedReqs4 = fakeAi.requests.filter((r) => r.path.endsWith('/embeddings'))
    expect(embedReqs4).toHaveLength(1)
    expect((embedReqs4[0]!.body as { input: string[] }).input).toEqual([normalQuery])
  })
})
