import { PINNED_FULL_SOFT_WARN_CHARS, ReorganizeSuggestionsResponse } from '@kioku/contracts'
import { eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { Database } from '../../db/client'
import { dreamSuggestions, EMBEDDING_DIMENSIONS, entries, entryEmbeddings } from '../../db/schema'
import type { DreamEnqueueOptions, Jobs } from '../../jobs/queue'
import { EntryService } from '../../memory/service'
import {
  consoleHeaders,
  createOwnerSession,
  createTestApp,
  entryInput,
  openTestDatabase,
  resetDatabase,
  saveTestModelEndpoint,
  testDatabaseUrl,
  testMasterKey,
} from '../../testing/db'
import { startFakeOpenAi, type FakeOpenAiServer } from '../../testing/fakeOpenAi'
import { runDream } from '../dream'
import type { ParsedDreamProposal } from '../dreamPrompt'
import {
  insertDreamProposal,
  reorganizePendingSuggestions,
  suggestionFingerprint,
} from '../reorganizeSuggestions'

function unitVec(x: number, y: number, z = 0): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  const norm = Math.hypot(x, y, z) || 1
  vec[0] = x / norm
  vec[1] = y / norm
  vec[2] = z / norm
  return vec
}

function makeFakeJobs(): { jobs: Jobs; enqueued: DreamEnqueueOptions[] } {
  const enqueued: DreamEnqueueOptions[] = []
  const jobs: Jobs = {
    enqueueEmbed: () => {},
    enqueueBackfill: async () => true,
    enqueueExtraction: async () => {},
    enqueueDream: async (opts) => {
      enqueued.push(opts ?? {})
      const id = `job-${enqueued.length}`
      return {
        started: true,
        status: enqueued.length === 1 ? 'started' : 'queued',
        position: enqueued.length === 1 ? 0 : enqueued.length - 1,
        jobId: id,
        runId: id,
      }
    },
  }
  return { jobs, enqueued }
}

function baseProposal(
  overrides: Partial<ParsedDreamProposal> & Pick<ParsedDreamProposal, 'kind' | 'entryIds'>,
): ParsedDreamProposal {
  return {
    keepId: null,
    proposedTitle: null,
    proposedSummary: null,
    proposedContent: null,
    proposedDisclosure: null,
    proposedChangeSummary: null,
    archivedNotes: null,
    proposedTopics: null,
    proposedEnvs: null,
    proposedRealms: null,
    proposedProjects: null,
    proposedRuntimes: null,
    proposedLinks: null,
    proposedBootMode: null,
    reason: '默认测试理由',
    ...overrides,
  }
}

describe.skipIf(!testDatabaseUrl)('待确认建议重新整理与显式 forceRegenerate 集成测试', () => {
  let database: Database
  let fakeAi: FakeOpenAiServer
  const consoleScope = { kind: 'console' as const, accountId: 'acc', sessionId: 'sess' }

  beforeAll(async () => {
    database = await openTestDatabase()
    fakeAi = await startFakeOpenAi()
  })

  beforeEach(async () => {
    await resetDatabase(database)
    fakeAi.requests.length = 0
  })

  afterAll(async () => {
    await fakeAi?.close()
    await database?.close()
  })

  async function setupEnv(enableChat = true, enableEmbedding = false) {
    const masterKey = testMasterKey()
    if (enableChat) {
      await saveTestModelEndpoint(database.db, masterKey, 'chat_llm', {
        baseUrl: fakeAi.baseUrl,
        model: 'fake-chat',
        apiKey: 'sk-chat',
        enabled: true,
      })
    }
    if (enableEmbedding) {
      await saveTestModelEndpoint(database.db, masterKey, 'embedding', {
        baseUrl: fakeAi.baseUrl,
        model: 'test-emb',
        apiKey: 'sk-emb',
        enabled: true,
      })
    }
    const entrySvc = new EntryService(database.db, masterKey, null)
    return { masterKey, entrySvc }
  }

  async function seedSuggestion(row: {
    kind: ParsedDreamProposal['kind']
    entryIds: string[]
    entryVersions: number[]
    status?: 'pending' | 'applied' | 'rejected'
    keepId?: string | null
    reason?: string
    discriminator?: string
    proposedLinks?: ParsedDreamProposal['proposedLinks']
    proposedContent?: string | null
    proposedTitle?: string | null
    proposedBootMode?: ParsedDreamProposal['proposedBootMode']
  }): Promise<string> {
    const fp = suggestionFingerprint(row.kind, row.entryIds, row.entryVersions, row.discriminator)
    const [inserted] = await database.db
      .insert(dreamSuggestions)
      .values({
        kind: row.kind,
        entryIds: row.entryIds,
        entryVersions: row.entryVersions,
        keepId: row.keepId ?? null,
        proposedTitle: row.proposedTitle ?? null,
        proposedSummary: null,
        proposedContent: row.proposedContent ?? null,
        proposedDisclosure: null,
        proposedChangeSummary: null,
        archivedNotes: null,
        proposedTopics: null,
        proposedEnvs: null,
        proposedRealms: null,
        proposedProjects: null,
        proposedRuntimes: null,
        proposedLinks: row.proposedLinks ?? null,
        proposedBootMode: row.proposedBootMode ?? null,
        proposedPatch: null,
        secretWarnings: null,
        reason: row.reason ?? '测试建议',
        fingerprint: fp,
        status: row.status ?? 'pending',
      })
      .returning({ id: dreamSuggestions.id })
    return inserted!.id
  }

  it('模型未启用或队列不可用时直接返回 400 且绝不删除任何待确认建议', async () => {
    const { entrySvc } = await setupEnv(false)
    const created = await entrySvc.create(
      consoleScope,
      entryInput({ title: '网络策略', content: '使用 WireGuard 互联。' }),
    )
    const sugId = await seedSuggestion({
      kind: 'update',
      entryIds: [created.entry.id],
      entryVersions: [created.entry.version],
      proposedContent: '更新后的网络策略。',
    })

    const { jobs, enqueued } = makeFakeJobs()
    const app = createTestApp(database, { jobs })
    const { cookie } = await createOwnerSession(database)

    // 未登录访问控制台接口应返回 401
    const unauth = await app.request('/v1/console/inbox/reorganize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ all: true }),
    })
    expect(unauth.status).toBe(401)

    // 对话模型未启用：返回 400 且保留建议不删除
    const noModel = await app.request('/v1/console/inbox/reorganize', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ suggestionIds: [sugId] }),
    })
    expect(noModel.status).toBe(400)
    expect(enqueued).toHaveLength(0)

    const remaining = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, sugId))
    expect(remaining).toHaveLength(1)
    expect(remaining[0]!.status).toBe('pending')

    // 开启模型但 jobs 不可用：同样返回 400 且保留建议
    await setupEnv(true)
    const appNoJobs = createTestApp(database, { jobs: null })
    const noJobs = await appNoJobs.request('/v1/console/inbox/reorganize', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ all: true }),
    })
    expect(noJobs.status).toBe(400)

    const stillThere = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, sugId))
    expect(stillThere).toHaveLength(1)
  })

  it('单条与全量重新整理物理 DELETE 建议（非 rejected）、精确分流模式并回退 standard 水位', async () => {
    const { entrySvc } = await setupEnv(true)

    const eTidy = (
      await entrySvc.create(consoleScope, entryInput({ title: '待规范词条', content: '正文一' }))
    ).entry
    const eDupA = (
      await entrySvc.create(
        consoleScope,
        entryInput({ title: '重复记忆 A', content: '重复内容 A' }),
      )
    ).entry
    const eDupB = (
      await entrySvc.create(
        consoleScope,
        entryInput({ title: '重复记忆 B', content: '重复内容 B' }),
      )
    ).entry
    const eStale = (
      await entrySvc.create(consoleScope, entryInput({ title: '过时配置', content: '旧配置' }))
    ).entry
    const eBoot = (
      await entrySvc.create(
        consoleScope,
        entryInput({ title: '超长常驻', content: 'x'.repeat(200), bootMode: 'full' }),
      )
    ).entry
    const eLink = (
      await entrySvc.create(consoleScope, entryInput({ title: '待补链记忆', content: '正文' }))
    ).entry
    const eUpd = (
      await entrySvc.create(consoleScope, entryInput({ title: '待更新记忆', content: '正文' }))
    ).entry
    const eDeleted = (
      await entrySvc.create(consoleScope, entryInput({ title: '已删记忆', content: '已删除' }))
    ).entry
    await entrySvc.remove(consoleScope, eDeleted.shortId)

    const ep1 = await entrySvc.writeEpisode({
      title: '会话摘要一',
      content: '排查结论。',
      deviceKey: 'dev-mac',
      projectSlug: 'kioku',
      realms: ['work'],
      facts: ['结论一'],
    })

    // 将全部测试条目推进到已整理水位（dreamCheckedVersion === version），验证仅 standard 组回退
    const allEntryIds = [
      eTidy.id,
      eDupA.id,
      eDupB.id,
      eStale.id,
      eBoot.id,
      eLink.id,
      eUpd.id,
      ep1.id,
    ]
    await database.db
      .update(entries)
      .set({ dreamCheckedVersion: sql`${entries.version}` })
      .where(inArray(entries.id, allEntryIds))

    const sTidy = await seedSuggestion({
      kind: 'tidy',
      entryIds: [eTidy.id],
      entryVersions: [eTidy.version],
      proposedTitle: '规范标题',
    })
    const sMerge = await seedSuggestion({
      kind: 'merge_duplicates',
      entryIds: [eDupA.id, eDupB.id],
      entryVersions: [eDupA.version, eDupB.version],
      keepId: eDupA.id,
    })
    const sStale = await seedSuggestion({
      kind: 'mark_stale',
      entryIds: [eStale.id],
      entryVersions: [eStale.version],
    })
    const sBoot = await seedSuggestion({
      kind: 'adjust_boot_mode',
      entryIds: [eBoot.id],
      entryVersions: [eBoot.version],
      proposedBootMode: 'index',
    })
    const sDistill = await seedSuggestion({
      kind: 'distill_episode',
      entryIds: [ep1.id],
      entryVersions: [ep1.version],
      proposedTitle: '提炼结果',
      proposedContent: '提炼正文',
    })
    const sLink = await seedSuggestion({
      kind: 'link_entries',
      entryIds: [eLink.id],
      entryVersions: [eLink.version],
      proposedLinks: [{ targetShortId: eUpd.shortId, reason: '关联' }],
    })
    const sUpd = await seedSuggestion({
      kind: 'update',
      entryIds: [eUpd.id],
      entryVersions: [eUpd.version],
      proposedContent: '更新正文',
    })
    const sOrphan = await seedSuggestion({
      kind: 'tidy',
      entryIds: [eDeleted.id],
      entryVersions: [eDeleted.version],
      proposedTitle: '孤儿建议',
    })

    const { jobs, enqueued } = makeFakeJobs()
    const app = createTestApp(database, { jobs })
    const { cookie } = await createOwnerSession(database)

    // 单条重新整理 sDistill：仅物理删除该条，不碰其他建议，并回退 ep1 水位
    const singleRes = await app.request('/v1/console/inbox/reorganize', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ suggestionIds: [sDistill] }),
    })
    expect(singleRes.status).toBe(200)
    const singleBody = ReorganizeSuggestionsResponse.parse(await singleRes.json())
    expect(singleBody.deletedCount).toBe(1)
    expect(singleBody.rewoundCount).toBe(1)
    expect(singleBody.enqueued).toHaveLength(1)
    expect(singleBody.enqueued[0]!.mode).toBe('standard')
    expect(singleBody.enqueued[0]!.targetCount).toBe(1)
    expect(enqueued[0]).toMatchObject({
      mode: 'standard',
      targetShortIds: [ep1.shortId],
      forceRegenerate: true,
    })

    // 确认 sDistill 已物理 DELETE 而非标为 rejected
    const afterSingleRows = await database.db.select().from(dreamSuggestions)
    expect(afterSingleRows.some((r) => r.id === sDistill)).toBe(false)
    expect(afterSingleRows.some((r) => r.status === 'rejected')).toBe(false)
    expect(afterSingleRows).toHaveLength(7)

    const [ep1After] = await database.db.select().from(entries).where(eq(entries.id, ep1.id))
    expect(ep1After!.dreamCheckedVersion).toBe(0)

    // 全量重新整理剩余 7 条建议：按 standard / tidy / cross_memory 精确分流，且已删孤儿建议只清理不入队
    enqueued.length = 0
    const allRes = await app.request('/v1/console/inbox/reorganize', {
      method: 'POST',
      headers: consoleHeaders(cookie, true),
      body: JSON.stringify({ all: true }),
    })
    expect(allRes.status).toBe(200)
    const allBody = ReorganizeSuggestionsResponse.parse(await allRes.json())
    expect(allBody.deletedCount).toBe(7)
    // standard 组包含 eLink 与 eUpd 两条活跃已审条目
    expect(allBody.rewoundCount).toBe(2)
    expect(allBody.enqueued.map((item) => item.mode)).toEqual(['standard', 'tidy', 'cross_memory'])

    expect(enqueued[0]).toMatchObject({
      mode: 'standard',
      targetShortIds: [eLink.shortId, eUpd.shortId].sort(),
      forceRegenerate: true,
    })
    expect(enqueued[1]).toMatchObject({
      mode: 'tidy',
      targetShortIds: [eTidy.shortId],
      forceRegenerate: true,
    })
    expect(enqueued[2]).toMatchObject({
      mode: 'cross_memory',
      targetShortIds: [eDupA.shortId, eDupB.shortId, eStale.shortId, eBoot.shortId].sort(),
      forceRegenerate: true,
    })

    // 全库无残留 pending，也绝无 rejected 行
    const remainingAll = await database.db.select().from(dreamSuggestions)
    expect(remainingAll).toHaveLength(0)

    // 非 standard 组（eTidy / eDupA / eStale / eBoot）水位保持不变，standard 组（eLink / eUpd）已回退
    const refreshedEntries = await database.db
      .select({ id: entries.id, version: entries.version, checked: entries.dreamCheckedVersion })
      .from(entries)
      .where(inArray(entries.id, [eTidy.id, eDupA.id, eLink.id, eUpd.id]))
    const byId = new Map(refreshedEntries.map((r) => [r.id, r]))
    expect(byId.get(eTidy.id)!.checked).toBe(byId.get(eTidy.id)!.version)
    expect(byId.get(eDupA.id)!.checked).toBe(byId.get(eDupA.id)!.version)
    expect(byId.get(eLink.id)!.checked).toBe(0)
    expect(byId.get(eUpd.id)!.checked).toBe(0)

    // 确认 sTidy/sMerge/sStale/sBoot/sLink/sUpd/sOrphan 均已处理（防未使用变量）
    expect([sTidy, sMerge, sStale, sBoot, sLink, sUpd, sOrphan]).toHaveLength(7)
  })

  it('standard 分流超过 120 条时改传 all=true + forceRegenerate=true，并支持并发锁序无死锁', async () => {
    const { entrySvc } = await setupEnv(true)
    const suggestionIds: string[] = []
    for (let i = 0; i < 121; i++) {
      const ep = await entrySvc.writeEpisode({
        title: `批量摘要 ${i}`,
        content: `内容 ${i}`,
        deviceKey: 'dev-mac',
        projectSlug: 'kioku',
        facts: [`事实 ${i}`],
      })
      await database.db
        .update(entries)
        .set({ dreamCheckedVersion: ep.version })
        .where(eq(entries.id, ep.id))
      suggestionIds.push(
        await seedSuggestion({
          kind: 'distill_episode',
          entryIds: [ep.id],
          entryVersions: [ep.version],
          proposedTitle: `提炼 ${i}`,
          proposedContent: `正文 ${i}`,
        }),
      )
    }

    const { jobs, enqueued } = makeFakeJobs()
    const [r1, r2] = await Promise.all([
      reorganizePendingSuggestions({ db: database.db, jobs }, { all: true }, 'zh-CN'),
      reorganizePendingSuggestions(
        { db: database.db, jobs },
        { suggestionIds: suggestionIds.slice(0, 10) },
        'zh-CN',
      ),
    ])

    expect(r1.deletedCount + r2.deletedCount).toBe(121)
    expect(r1.rewoundCount + r2.rewoundCount).toBe(121)
    const remaining = await database.db.select().from(dreamSuggestions)
    expect(remaining).toHaveLength(0)

    // 超过 120 条的调用传 all=true，不截断 targetShortIds
    const allCall = enqueued.find((call) => call.all === true)
    if (r1.deletedCount > 120) {
      expect(allCall).toMatchObject({ mode: 'standard', all: true, forceRegenerate: true })
    } else {
      expect(enqueued.every((call) => call.forceRegenerate === true)).toBe(true)
    }
  })

  it('insertDreamProposal 在 forceRegenerate=true 时穿透 rejected 与刷新 pending、替换 link_entries 旧语言理由且绝不触碰 applied', async () => {
    const { entrySvc } = await setupEnv(true)
    const e1 = (
      await entrySvc.create(consoleScope, entryInput({ title: '主记忆', content: '主记忆内容' }))
    ).entry
    const e2 = (
      await entrySvc.create(consoleScope, entryInput({ title: '关联记忆', content: '关联内容' }))
    ).entry
    const e3 = (
      await entrySvc.create(consoleScope, entryInput({ title: '已应用记忆', content: '历史内容' }))
    ).entry
    const rowById = new Map([
      [e1.id, { id: e1.id, version: e1.version }],
      [e2.id, { id: e2.id, version: e2.version }],
      [e3.id, { id: e3.id, version: e3.version }],
    ])

    // 1. rejected 同指纹：默认被拒，forceRegenerate=true 先物理删除旧 rejected 再插入新 pending
    const oldRejectedId = await seedSuggestion({
      kind: 'update',
      entryIds: [e1.id],
      entryVersions: [e1.version],
      status: 'rejected',
      reason: 'Old English reason',
      proposedContent: 'Old content',
    })
    const updateProp = baseProposal({
      kind: 'update',
      entryIds: [e1.id],
      proposedContent: '新的中文正文',
      reason: '中文新理由',
    })
    expect(await insertDreamProposal(database.db, updateProp, rowById)).toBeNull()
    const newId = await insertDreamProposal(database.db, updateProp, rowById, {
      forceRegenerate: true,
    })
    expect(newId).toBeTruthy()
    expect(newId).not.toBe(oldRejectedId)

    const e1Rows = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, newId!))
    expect(e1Rows).toHaveLength(1)
    expect(e1Rows[0]!.status).toBe('pending')
    expect(e1Rows[0]!.reason).toBe('中文新理由')
    const oldRejectedStill = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, oldRejectedId))
    expect(oldRejectedStill).toHaveLength(0)

    // 2. applied 同指纹：即使 forceRegenerate=true 也绝不触碰
    const appliedId = await seedSuggestion({
      kind: 'update',
      entryIds: [e3.id],
      entryVersions: [e3.version],
      status: 'applied',
      reason: '历史已应用',
      proposedContent: '历史已应用内容',
    })
    const appliedRetry = await insertDreamProposal(
      database.db,
      baseProposal({
        kind: 'update',
        entryIds: [e3.id],
        proposedContent: '企图覆盖已应用历史',
        reason: '新理由',
      }),
      rowById,
      { forceRegenerate: true },
    )
    expect(appliedRetry).toBeNull()
    const [appliedRow] = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, appliedId))
    expect(appliedRow!.status).toBe('applied')
    expect(appliedRow!.reason).toBe('历史已应用')

    // 3. link_entries 单目标：forceRegenerate=true 整体替换已有 pending 的 proposedLinks 与旧英文 reason
    const existingLinkId = await seedSuggestion({
      kind: 'link_entries',
      entryIds: [e1.id],
      entryVersions: [e1.version],
      status: 'pending',
      discriminator: `links:${e2.shortId}`,
      proposedLinks: [{ targetShortId: e2.shortId, reason: 'Old link reason in English' }],
      reason: 'Old English link summary',
    })
    const sameLinkNormal = await insertDreamProposal(
      database.db,
      baseProposal({
        kind: 'link_entries',
        entryIds: [e1.id],
        proposedLinks: [{ targetShortId: e2.shortId, reason: '中文关联说明' }],
        reason: '中文双链理由',
      }),
      rowById,
    )
    expect(sameLinkNormal).toBeNull()

    const refreshedLinkId = await insertDreamProposal(
      database.db,
      baseProposal({
        kind: 'link_entries',
        entryIds: [e1.id],
        proposedLinks: [{ targetShortId: e2.shortId, reason: '中文关联说明' }],
        reason: '中文双链理由',
      }),
      rowById,
      { forceRegenerate: true },
    )
    expect(refreshedLinkId).toBe(existingLinkId)
    const [refreshedLinkRow] = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, existingLinkId))
    expect(refreshedLinkRow!.reason).toBe('中文双链理由')
    expect(refreshedLinkRow!.proposedLinks).toEqual([
      { targetShortId: e2.shortId, reason: '中文关联说明' },
    ])
  })

  it('tidy 与 cross_memory 仅在手动定向 forceRegenerate=true 时穿透 rejected 指纹，定时与 applied 均严格拦截', async () => {
    const { masterKey, entrySvc } = await setupEnv(true, true)

    const tidyTarget = (
      await entrySvc.create(
        consoleScope,
        entryInput({
          title: '需要规范的标题（2026-10-01）',
          content: '这里是一段待规范记忆正文，缺少结构化摘要。',
        }),
      )
    ).entry

    const rejectedTidyId = await seedSuggestion({
      kind: 'tidy',
      entryIds: [tidyTarget.id],
      entryVersions: [tidyTarget.version],
      status: 'rejected',
      proposedTitle: 'Old rejected title',
      reason: 'Old rejected reason',
    })

    fakeAi.setChatHandler(() =>
      JSON.stringify({
        needed: true,
        title: '规范后的简洁标题',
        summary: '结构化现行概要',
        content: '整理后的清晰正文内容。',
        change_summary: '精简标题并补充概要',
        reason: '已按中文规范重构',
      }),
    )

    // 未传 forceRegenerate：被旧 rejected 指纹拦下跳过
    const tidyNormal = await runDream(database.db, masterKey, {
      runId: 'tidy-normal',
      trigger: 'manual',
      mode: 'tidy',
      targetShortIds: [tidyTarget.shortId],
      locale: 'zh-CN',
    })
    expect(tidyNormal.outcome).toBe('skipped')

    // 定时触发即使误传 forceRegenerate 也强制归 false
    const tidyScheduled = await runDream(database.db, masterKey, {
      runId: 'tidy-sched',
      trigger: 'scheduled',
      mode: 'tidy',
      targetShortIds: [tidyTarget.shortId],
      forceRegenerate: true,
      locale: 'zh-CN',
    })
    expect(tidyScheduled.outcome).toBe('skipped')

    // 手动定向 + forceRegenerate=true：穿透 rejected 并重新生成 pending
    const tidyForced = await runDream(database.db, masterKey, {
      runId: 'tidy-forced',
      trigger: 'manual',
      mode: 'tidy',
      targetShortIds: [tidyTarget.shortId],
      forceRegenerate: true,
      locale: 'zh-CN',
    })
    expect(tidyForced.outcome).toBe('ok')
    expect(tidyForced.suggested).toBe(1)

    const tidyRows = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.kind, 'tidy'))
    expect(tidyRows).toHaveLength(1)
    expect(tidyRows[0]!.id).not.toBe(rejectedTidyId)
    expect(tidyRows[0]!.status).toBe('pending')
    expect(tidyRows[0]!.proposedTitle).toBe('规范后的简洁标题')

    // 标记为 applied 后，即使 forceRegenerate=true 也绝不重新生成或改动 applied
    await database.db
      .update(dreamSuggestions)
      .set({ status: 'applied' })
      .where(eq(dreamSuggestions.id, tidyRows[0]!.id))

    const tidyAfterApplied = await runDream(database.db, masterKey, {
      runId: 'tidy-after-applied',
      trigger: 'manual',
      mode: 'tidy',
      targetShortIds: [tidyTarget.shortId],
      forceRegenerate: true,
      locale: 'zh-CN',
    })
    expect(tidyAfterApplied.outcome).toBe('skipped')
    const [appliedCheck] = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, tidyRows[0]!.id))
    expect(appliedCheck!.status).toBe('applied')

    // cross_memory：两条高相似记忆的 merge_duplicates 在 rejected 状态下仅 forceRegenerate=true 可穿透
    const dupA = (
      await entrySvc.create(
        consoleScope,
        entryInput({ title: '网关端口规范', content: '服务监听在 18920 端口，由反代转发。' }),
      )
    ).entry
    const dupB = (
      await entrySvc.create(
        consoleScope,
        entryInput({ title: '服务端口说明', content: '后端端口 18920，仅允许本机回环监听。' }),
      )
    ).entry
    const sharedVec = unitVec(1, 0.05)
    await database.db.insert(entryEmbeddings).values([
      { entryId: dupA.id, model: 'test-emb', contentHash: 'dup-a', embedding: sharedVec },
      { entryId: dupB.id, model: 'test-emb', contentHash: 'dup-b', embedding: sharedVec },
    ])

    await seedSuggestion({
      kind: 'merge_duplicates',
      entryIds: [dupA.id, dupB.id],
      entryVersions: [dupA.version, dupB.version],
      keepId: dupA.id,
      status: 'rejected',
      reason: 'Old rejected merge',
    })

    fakeAi.setChatHandler((messages) => {
      const userText = messages.find((m) => m.role === 'user')?.content ?? ''
      if (userText.includes('## 高相似记忆簇')) {
        return JSON.stringify({
          suggestions: [
            {
              kind: 'merge_duplicates',
              target_short_ids: [dupA.shortId, dupB.shortId],
              keep_short_id: dupA.shortId,
              title: '服务网关端口规范',
              content: '服务监听在 18920 端口，仅限本机回环并由反代转发。',
              reason: '两条记忆均描述同一端口监听规范',
            },
          ],
        })
      }
      return JSON.stringify({ suggestions: [] })
    })

    const crossNormal = await runDream(database.db, masterKey, {
      runId: 'cross-normal',
      trigger: 'manual',
      mode: 'cross_memory',
      targetShortIds: [dupA.shortId, dupB.shortId],
      locale: 'zh-CN',
    })
    expect(crossNormal.suggested).toBe(0)

    const crossForced = await runDream(database.db, masterKey, {
      runId: 'cross-forced',
      trigger: 'manual',
      mode: 'cross_memory',
      targetShortIds: [dupA.shortId, dupB.shortId],
      forceRegenerate: true,
      locale: 'zh-CN',
    })
    expect(crossForced.outcome).toBe('ok')
    expect(crossForced.suggested).toBe(1)

    const mergeRows = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.kind, 'merge_duplicates'))
    expect(mergeRows).toHaveLength(1)
    expect(mergeRows[0]!.status).toBe('pending')
    expect(mergeRows[0]!.proposedTitle).toBe('服务网关端口规范')

    // 已有 pending 时：普通 cross_memory 不重复生成，但显式定向 forceRegenerate=true 可穿透 pending 刷新内容与语言
    const crossNormalWithPending = await runDream(database.db, masterKey, {
      runId: 'cross-normal-with-pending',
      trigger: 'manual',
      mode: 'cross_memory',
      targetShortIds: [dupA.shortId, dupB.shortId],
      locale: 'zh-CN',
    })
    expect(crossNormalWithPending.suggested).toBe(0)

    fakeAi.setChatHandler((messages) => {
      const userText = messages.find((m) => m.role === 'user')?.content ?? ''
      if (userText.includes('## 高相似记忆簇')) {
        return JSON.stringify({
          suggestions: [
            {
              kind: 'merge_duplicates',
              target_short_ids: [dupA.shortId, dupB.shortId],
              keep_short_id: dupA.shortId,
              title: '服务网关端口规范（重整刷新）',
              content: '服务监听在 18920 端口，仅限本机回环并经反代暴露。',
              reason: '显式重新整理后按新语言刷新合并建议',
            },
          ],
        })
      }
      return JSON.stringify({ suggestions: [] })
    })
    const crossRefreshPending = await runDream(database.db, masterKey, {
      runId: 'cross-refresh-pending',
      trigger: 'manual',
      mode: 'cross_memory',
      targetShortIds: [dupA.shortId, dupB.shortId],
      forceRegenerate: true,
      locale: 'zh-CN',
    })
    expect(crossRefreshPending.outcome).toBe('ok')
    expect(crossRefreshPending.suggested).toBe(1)
    const refreshedMergeRows = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.kind, 'merge_duplicates'))
    expect(refreshedMergeRows).toHaveLength(1)
    expect(refreshedMergeRows[0]!.id).not.toBe(mergeRows[0]!.id)
    expect(refreshedMergeRows[0]!.status).toBe('pending')
    expect(refreshedMergeRows[0]!.proposedTitle).toBe('服务网关端口规范（重整刷新）')

    // 若 merge_duplicates 已应用，即使 forceRegenerate=true 也不得触碰 applied 历史
    await database.db
      .update(dreamSuggestions)
      .set({ status: 'applied' })
      .where(eq(dreamSuggestions.id, refreshedMergeRows[0]!.id))
    const crossAfterApplied = await runDream(database.db, masterKey, {
      runId: 'cross-after-applied',
      trigger: 'manual',
      mode: 'cross_memory',
      targetShortIds: [dupA.shortId, dupB.shortId],
      forceRegenerate: true,
      locale: 'zh-CN',
    })
    expect(crossAfterApplied.suggested).toBe(0)
    const [appliedMerge] = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, refreshedMergeRows[0]!.id))
    expect(appliedMerge!.status).toBe('applied')
  })

  it('单条 adjust_boot_mode 重新整理后，cross_memory 定向 forceRegenerate=true 放行 Task D 重建常驻建议，常规单条查重仍跳过', async () => {
    const { masterKey, entrySvc } = await setupEnv(true, false)
    const oversizedContent = '这是一份冗长的历史参考清单，仅按需检索查阅。'.repeat(
      Math.ceil((PINNED_FULL_SOFT_WARN_CHARS + 200) / 20),
    )
    const oversized = (
      await entrySvc.create(
        consoleScope,
        entryInput({
          title: '超长全局参考清单',
          content: oversizedContent,
          bootMode: 'full',
        }),
      )
    ).entry

    const oldBootId = await seedSuggestion({
      kind: 'adjust_boot_mode',
      entryIds: [oversized.id],
      entryVersions: [oversized.version],
      discriminator: 'boot:index',
      proposedBootMode: 'index',
      reason: 'Old English boot trim reason',
    })

    const { jobs, enqueued } = makeFakeJobs()
    const reorg = await reorganizePendingSuggestions(
      { db: database.db, jobs },
      { suggestionIds: [oldBootId] },
      'zh-CN',
    )
    expect(reorg.deletedCount).toBe(1)
    expect(enqueued).toEqual([
      {
        mode: 'cross_memory',
        targetShortIds: [oversized.shortId],
        forceRegenerate: true,
        locale: 'zh-CN',
      },
    ])

    let sawBootTrimPrompt = false
    fakeAi.setChatHandler((messages) => {
      const userText = messages.find((m) => m.role === 'user')?.content ?? ''
      if (userText.includes('## 待审阅的全文常驻记忆')) {
        sawBootTrimPrompt = true
        return JSON.stringify({
          suggestions: [
            {
              kind: 'adjust_boot_mode',
              target_short_ids: [oversized.shortId],
              proposed_boot_mode: 'index',
              summary: '超长参考清单，按需查阅。',
              reason: '全文常驻篇幅过大，建议降为目录常驻',
            },
          ],
        })
      }
      return JSON.stringify({ suggestions: [] })
    })

    // 常规单条定向查重（未传 forceRegenerate）：保持跳过 Task D
    const singleCheckNoForce = await runDream(database.db, masterKey, {
      runId: 'single-check-skip-boot',
      trigger: 'manual',
      mode: 'cross_memory',
      targetShortIds: [oversized.shortId],
      locale: 'zh-CN',
    })
    expect(singleCheckNoForce.suggested).toBe(0)
    expect(sawBootTrimPrompt).toBe(false)

    // 显式重整（forceRegenerate=true）：放行单条 Task D 并重建中文待确认建议
    const singleReorgRun = await runDream(database.db, masterKey, {
      runId: 'single-reorg-boot-trim',
      trigger: 'manual',
      mode: 'cross_memory',
      targetShortIds: [oversized.shortId],
      forceRegenerate: true,
      locale: 'zh-CN',
    })
    expect(singleReorgRun.outcome).toBe('ok')
    expect(singleReorgRun.suggested).toBe(1)
    expect(sawBootTrimPrompt).toBe(true)

    const bootRows = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.kind, 'adjust_boot_mode'))
    expect(bootRows).toHaveLength(1)
    expect(bootRows[0]!.id).not.toBe(oldBootId)
    expect(bootRows[0]!.status).toBe('pending')
    expect(bootRows[0]!.proposedBootMode).toBe('index')
    expect(bootRows[0]!.reason).toBe('全文常驻篇幅过大，建议降为目录常驻')
  })

  it('重新整理物理 DELETE 提炼建议后，跨会话重复偏好拾遗（Task E）不会被误抑制', async () => {
    const { masterKey, entrySvc } = await setupEnv(true, true)
    const tBase = new Date(Date.now() - 3 * 24 * 3_600_000)
    const epA = await entrySvc.writeEpisode({
      title: '偏好会话一',
      content: '对话中强调输出保持简洁中文。',
      deviceKey: 'dev-mac',
      projectSlug: 'repo-a',
      realms: ['work'],
      projects: ['repo-a'],
      directives: ['回复保持简洁中文'],
    })
    const epB = await entrySvc.writeEpisode({
      title: '偏好会话二',
      content: '再次要求输出保持简洁中文。',
      deviceKey: 'dev-mac',
      projectSlug: 'repo-b',
      realms: ['work'],
      projects: ['repo-b'],
      directives: ['回复保持简洁中文'],
    })
    await database.db
      .update(entries)
      .set({ createdAt: tBase, dreamCheckedVersion: 1 })
      .where(eq(entries.id, epA.id))
    await database.db
      .update(entries)
      .set({ createdAt: new Date(tBase.getTime() + 26 * 3_600_000), dreamCheckedVersion: 1 })
      .where(eq(entries.id, epB.id))
    const habitVec = unitVec(0.2, 0.98)
    await database.db.insert(entryEmbeddings).values([
      { entryId: epA.id, model: 'test-emb', contentHash: 'ep-a', embedding: habitVec },
      { entryId: epB.id, model: 'test-emb', contentHash: 'ep-b', embedding: habitVec },
    ])

    const pendingHabitId = await seedSuggestion({
      kind: 'distill_episode',
      entryIds: [epA.id, epB.id],
      entryVersions: [epA.version, epB.version],
      proposedTitle: 'Old English preference',
      proposedContent: 'Keep responses concise.',
      reason: 'Old English reason',
    })

    const { jobs } = makeFakeJobs()
    const reorg = await reorganizePendingSuggestions(
      { db: database.db, jobs },
      { suggestionIds: [pendingHabitId] },
      'zh-CN',
    )
    expect(reorg.deletedCount).toBe(1)

    // 由于建议是物理 DELETE 而非 rejected，常规 cross_memory（即便 forceRegenerate=false）也不受 suppressedByExisting 误杀
    fakeAi.setChatHandler((messages) => {
      const userText = messages.find((m) => m.role === 'user')?.content ?? ''
      if (userText.includes(epA.shortId) && userText.includes(epB.shortId)) {
        return JSON.stringify({
          suggestions: [
            {
              kind: 'distill_episode',
              target_short_ids: [epA.shortId, epB.shortId],
              title: '输出语言偏好',
              content: '回复一律保持简洁中文。',
              projects: [],
              envs: [],
              proposed_boot_mode: 'full',
              reason: '跨两次独立会话重复出现同一输出偏好',
            },
          ],
        })
      }
      return JSON.stringify({ suggestions: [] })
    })

    const crossRes = await runDream(database.db, masterKey, {
      runId: 'cross-habit-after-delete',
      trigger: 'manual',
      mode: 'cross_memory',
      scope: 'full_corpus',
      locale: 'zh-CN',
    })
    expect(crossRes.outcome).toBe('ok')
    expect(crossRes.suggested).toBe(1)
    const rows = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.kind, 'distill_episode'))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.proposedTitle).toBe('输出语言偏好')
  })
})
