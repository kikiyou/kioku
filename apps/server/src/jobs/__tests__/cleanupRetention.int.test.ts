import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { Database } from '../../db/client'
import { dreamSuggestions, entries, entryLinks, turnBuffer } from '../../db/schema'
import type { BufferedBucket } from '../../extraction/buffer'
import { loadInbox } from '../../extraction/dream'
import {
  insertDreamProposal,
  loadExistingCrossSuggestions,
  suggestionFingerprint,
} from '../../extraction/reorganizeSuggestions'
import { previewHygieneSweep } from '../../memory/hygieneSweep'
import { loadTidyCheckedVersions, mergeTidyCheckedVersions } from '../../models/store'
import {
  issueTestApiKey,
  openTestDatabase,
  resetDatabase,
  saveTestModelEndpoint,
  testDatabaseUrl,
  testMasterKey,
} from '../../testing/db'
import {
  cleanupExpired,
  findStaleUnextractedBuckets,
  requeueStaleExtractionBuckets,
} from '../cleanup'

describe.skipIf(!testDatabaseUrl)('遗留缓冲桶补抽扫描、驳回建议墓碑与大集合数组参数清理', () => {
  let database: Database

  beforeAll(async () => {
    database = await openTestDatabase()
  })

  beforeEach(async () => {
    await resetDatabase(database)
  })

  afterAll(async () => {
    await database.close()
  })

  it('findStaleUnextractedBuckets 仅返回落入指数窗口的去重桶，并按 fast 槽位门控重入队', async () => {
    const key = await issueTestApiKey(database, { canWrite: true })
    const now = new Date('2026-12-09T12:00:00.000Z')
    const minutesAgo = (min: number) => new Date(now.getTime() - min * 60_000)

    await database.db.insert(turnBuffer).values([
      // 同一遗留桶 2 条轮次（45m 与 25m 前，最新落入首窗 [20m,80m)）：按桶去重只返回 1 次
      {
        keyId: key.id,
        deviceKey: 'dev-a',
        projectSlug: 'proj-a',
        sessionId: 'sess-stale',
        userText: 'u1',
        replyText: 'r1',
        createdAt: minutesAgo(45),
      },
      {
        keyId: key.id,
        deviceKey: 'dev-a',
        projectSlug: 'proj-a',
        sessionId: 'sess-stale',
        userText: 'u2',
        replyText: 'r2',
        createdAt: minutesAgo(25),
      },
      // 同设备项目下的活跃会话（最新 5m 前）：不触发补抽
      {
        keyId: key.id,
        deviceKey: 'dev-a',
        projectSlug: 'proj-a',
        sessionId: 'sess-active',
        userText: 'u3',
        replyText: 'r3',
        createdAt: minutesAgo(40),
      },
      {
        keyId: key.id,
        deviceKey: 'dev-a',
        projectSlug: 'proj-a',
        sessionId: 'sess-active',
        userText: 'u4',
        replyText: 'r4',
        createdAt: minutesAgo(5),
      },
      // 超过 24 小时保留期（25h 前）：由 pruneIdleTurnBuffers 清理，不入补抽队列
      {
        keyId: key.id,
        deviceKey: 'dev-old',
        projectSlug: 'proj-old',
        sessionId: 'sess-old',
        userText: 'u5',
        replyText: 'r5',
        createdAt: minutesAgo(25 * 60),
      },
      // 另一设备项目的遗留桶（200m 前，落入次窗 [3h,4h)）
      {
        keyId: key.id,
        deviceKey: 'dev-b',
        projectSlug: 'proj-b',
        sessionId: 'sess-b',
        userText: 'u6',
        replyText: 'r6',
        createdAt: minutesAgo(200),
      },
    ])

    const stale = await findStaleUnextractedBuckets(database.db, now)
    expect(stale).toEqual([
      { deviceKey: 'dev-a', projectSlug: 'proj-a', sessionId: 'sess-stale' },
      { deviceKey: 'dev-b', projectSlug: 'proj-b', sessionId: 'sess-b' },
    ])

    // 未启用 fast 模型时不触发重入队
    const callsWhenDisabled: Array<{ target: BufferedBucket; delay: number }> = []
    const disabledCount = await requeueStaleExtractionBuckets(
      database.db,
      async (target, delay) => {
        callsWhenDisabled.push({ target, delay })
      },
      { now },
    )
    expect(disabledCount).toBe(0)
    expect(callsWhenDisabled).toHaveLength(0)

    // 启用对话模型后按 0 秒延迟立即重入队每个遗留桶
    await saveTestModelEndpoint(database.db, testMasterKey(), 'chat_llm', {
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-test',
      apiKey: 'sk-test',
      enabled: true,
    })
    const callsWhenEnabled: Array<{ target: BufferedBucket; delay: number }> = []
    const enabledCount = await requeueStaleExtractionBuckets(
      database.db,
      async (target, delay) => {
        callsWhenEnabled.push({ target, delay })
      },
      { now },
    )
    expect(enabledCount).toBe(2)
    expect(callsWhenEnabled).toEqual([
      {
        target: { deviceKey: 'dev-a', projectSlug: 'proj-a', sessionId: 'sess-stale' },
        delay: 0,
      },
      {
        target: { deviceKey: 'dev-b', projectSlug: 'proj-b', sessionId: 'sess-b' },
        delay: 0,
      },
    ])
  })

  it('findStaleUnextractedBuckets 严格按 [20m,80m)、[3h,4h)、[12h,13h) 左闭右开边界过滤，24h 内每桶最多命中 3 轮', async () => {
    const key = await issueTestApiKey(database, { canWrite: true })
    const now = new Date('2026-12-09T12:00:00.000Z')
    const minutesAgo = (min: number) => new Date(now.getTime() - min * 60_000)

    const cases: Array<{ sessionId: string; ageMinutes: number; expectHit: boolean }> = [
      { sessionId: 'age-19m', ageMinutes: 19, expectHit: false },
      { sessionId: 'age-20m', ageMinutes: 20, expectHit: true },
      { sessionId: 'age-79m', ageMinutes: 79, expectHit: true },
      { sessionId: 'age-80m', ageMinutes: 80, expectHit: false },
      { sessionId: 'age-120m', ageMinutes: 120, expectHit: false },
      { sessionId: 'age-180m', ageMinutes: 180, expectHit: true },
      { sessionId: 'age-239m', ageMinutes: 239, expectHit: true },
      { sessionId: 'age-240m', ageMinutes: 240, expectHit: false },
      { sessionId: 'age-480m', ageMinutes: 480, expectHit: false },
      { sessionId: 'age-720m', ageMinutes: 720, expectHit: true },
      { sessionId: 'age-779m', ageMinutes: 779, expectHit: true },
      { sessionId: 'age-780m', ageMinutes: 780, expectHit: false },
      { sessionId: 'age-1200m', ageMinutes: 1200, expectHit: false },
    ]

    await database.db.insert(turnBuffer).values(
      cases.map((c) => ({
        keyId: key.id,
        deviceKey: 'dev-win',
        projectSlug: 'proj-win',
        sessionId: c.sessionId,
        userText: 'u',
        replyText: 'r',
        createdAt: minutesAgo(c.ageMinutes),
      })),
    )

    const hits = await findStaleUnextractedBuckets(database.db, now)
    expect(hits.map((b) => b.sessionId)).toEqual(
      cases.filter((c) => c.expectHit).map((c) => c.sessionId),
    )

    // 模拟单桶从创建后每小时扫描一次（24 轮），验证恰好命中 3 次
    await database.db.delete(turnBuffer)
    const createdAt = new Date('2026-12-09T00:00:00.000Z')
    await database.db.insert(turnBuffer).values({
      keyId: key.id,
      deviceKey: 'dev-hourly',
      projectSlug: 'proj-hourly',
      sessionId: 'sess-hourly',
      userText: 'u',
      replyText: 'r',
      createdAt,
    })
    let hourlyHits = 0
    for (let h = 0; h < 24; h++) {
      // 模拟每小时 :17 扫描（距创建 h*60 + 25 分钟）
      const tick = new Date(createdAt.getTime() + (h * 60 + 25) * 60_000)
      const found = await findStaleUnextractedBuckets(database.db, tick)
      hourlyHits += found.length
    }
    expect(hourlyHits).toBe(3)
  })

  it('30 天清理删除 applied、将 30~180 天 rejected 压缩为指纹墓碑持续抑重，并物理删除超 180 天墓碑', async () => {
    const [e1] = await database.db
      .insert(entries)
      .values({
        shortId: 'm-tmb234',
        kind: 'entry',
        title: '保留词条一',
        content: '词条一正文。',
      })
      .returning({ id: entries.id, version: entries.version })
    const [e2] = await database.db
      .insert(entries)
      .values({
        shortId: 'm-tmb567',
        kind: 'entry',
        title: '保留词条二',
        content: '词条二正文。',
      })
      .returning({ id: entries.id, version: entries.version })

    const rejectedMidFp = suggestionFingerprint('merge_duplicates', [e1!.id, e2!.id], [1, 1])

    const [appliedOld, appliedRecent, rejectedRecent, rejectedMid, rejectedAncient] =
      await database.db
        .insert(dreamSuggestions)
        .values([
          {
            kind: 'update',
            entryIds: [e1!.id],
            entryVersions: [1],
            proposedTitle: '旧采纳建议',
            proposedContent: '旧采纳正文',
            reason: '超过 30 天的 applied 应直接删除',
            fingerprint: 'fp-applied-35d',
            status: 'applied',
            decidedAt: sql`now() - interval '35 days'`,
          },
          {
            kind: 'update',
            entryIds: [e1!.id],
            entryVersions: [1],
            proposedTitle: '近期采纳建议',
            proposedContent: '近期采纳正文',
            reason: '10 天前的 applied 应完整保留',
            fingerprint: 'fp-applied-10d',
            status: 'applied',
            decidedAt: sql`now() - interval '10 days'`,
          },
          {
            kind: 'update',
            entryIds: [e2!.id],
            entryVersions: [1],
            proposedTitle: '近期驳回建议',
            proposedContent: '近期驳回正文',
            reason: '10 天前的 rejected 应完整保留大文本载荷',
            fingerprint: 'fp-rejected-10d',
            status: 'rejected',
            decidedAt: sql`now() - interval '10 days'`,
          },
          {
            kind: 'merge_duplicates',
            entryIds: [e1!.id, e2!.id],
            entryVersions: [1, 1],
            keepId: e1!.id,
            proposedTitle: '满 30 天驳回建议标题',
            proposedSummary: '满 30 天驳回摘要',
            proposedContent: '需要被清空的大段合并正文内容',
            proposedDisclosure: '需要被清空的渐进揭示内容',
            proposedChangeSummary: '需要被清空的变更摘要',
            archivedNotes: [{ note: '旧注记', occurredAt: '2026-10-01T00:00:00.000Z' }],
            proposedLinks: [{ targetShortId: 'm-tmb567', relation: 'related', reason: '关联' }],
            proposedPatch: { sectionHeading: '配置', oldText: '旧内容', newText: '新内容' },
            secretWarnings: [{ label: 'API Key', location: '## 认证' }],
            reason: '满 30 天的 rejected 应清空载荷仅保留指纹墓碑',
            fingerprint: rejectedMidFp,
            status: 'rejected',
            decidedAt: sql`now() - interval '35 days'`,
          },
          {
            kind: 'mark_stale',
            entryIds: [e2!.id],
            entryVersions: [1],
            reason: '超过 180 天的旧墓碑应物理删除',
            fingerprint: 'fp-rejected-185d',
            status: 'rejected',
            decidedAt: sql`now() - interval '185 days'`,
          },
        ])
        .returning({ id: dreamSuggestions.id })

    const firstCounts = await cleanupExpired(database.db)
    // 1 条 appliedOld 删除 + 1 条 rejectedAncient 删除 + 1 条 rejectedMid 压缩为墓碑
    expect(firstCounts.suggestions).toBe(3)

    const remainingRows = await database.db.select().from(dreamSuggestions)
    const byId = new Map(remainingRows.map((row) => [row.id, row]))

    expect(byId.has(appliedOld!.id)).toBe(false)
    expect(byId.has(rejectedAncient!.id)).toBe(false)
    expect(byId.get(appliedRecent!.id)?.proposedContent).toBe('近期采纳正文')
    expect(byId.get(rejectedRecent!.id)?.proposedContent).toBe('近期驳回正文')

    // 35 天前的 rejected 已压缩为轻量墓碑：保留指纹与抑重索引列，大文本载荷全部清空
    const tombstone = byId.get(rejectedMid!.id)
    expect(tombstone).toBeDefined()
    expect(tombstone?.status).toBe('rejected')
    expect(tombstone?.fingerprint).toBe(rejectedMidFp)
    expect(tombstone?.entryIds).toEqual([e1!.id, e2!.id])
    expect(tombstone?.entryVersions).toEqual([1, 1])
    expect(tombstone?.proposedTitle).toBeNull()
    expect(tombstone?.proposedSummary).toBeNull()
    expect(tombstone?.proposedContent).toBeNull()
    expect(tombstone?.proposedDisclosure).toBeNull()
    expect(tombstone?.proposedChangeSummary).toBeNull()
    expect(tombstone?.archivedNotes).toBeNull()
    expect(tombstone?.proposedLinks).toBeNull()
    expect(tombstone?.proposedPatch).toBeNull()
    expect(tombstone?.secretWarnings).toBeNull()
    expect(tombstone?.reason).toBe('')

    // 二次运行幂等：已压缩墓碑不会重复触发 UPDATE
    const secondCounts = await cleanupExpired(database.db)
    expect(secondCounts.suggestions).toBe(0)

    // 跨记忆抑重与入库指纹去重对墓碑行依然生效
    const existingIndex = await loadExistingCrossSuggestions(database.db)
    expect(existingIndex.fingerprints.has(rejectedMidFp)).toBe(true)

    const rowById = new Map([
      [e1!.id, { id: e1!.id, version: e1!.version }],
      [e2!.id, { id: e2!.id, version: e2!.version }],
    ])
    const suppressedId = await insertDreamProposal(
      database.db,
      {
        kind: 'merge_duplicates',
        entryIds: [e1!.id, e2!.id],
        keepId: e1!.id,
        proposedTitle: '企图复活的合并建议',
        proposedSummary: null,
        proposedContent: '重复内容',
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
        reason: '模型再次提出相同合并建议',
      },
      rowById,
    )
    expect(suppressedId).toBeNull()

    // 显式 forceRegenerate 仍可穿透墓碑重新生成 pending 建议
    const forcedId = await insertDreamProposal(
      database.db,
      {
        kind: 'merge_duplicates',
        entryIds: [e1!.id, e2!.id],
        keepId: e1!.id,
        proposedTitle: '强制重生的合并建议',
        proposedSummary: null,
        proposedContent: '强制重生内容',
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
        reason: '人工强制重跑',
      },
      rowById,
      { forceRegenerate: true },
    )
    expect(forcedId).toBeTruthy()
    const [reborn] = await database.db
      .select()
      .from(dreamSuggestions)
      .where(eq(dreamSuggestions.id, forcedId!))
    expect(reborn?.status).toBe('pending')
  })

  it('tidy_checked_versions 使用单参数 uuid[] 查询裁剪大批失效 UUID 键而不受绑定参数数量限制', async () => {
    const [liveA, liveB] = await database.db
      .insert(entries)
      .values([
        { shortId: 'm-arr234', kind: 'entry', title: '有效一', content: '正文一' },
        { shortId: 'm-arr567', kind: 'entry', title: '有效二', content: '正文二' },
      ])
      .returning({ id: entries.id })

    const entriesMap = new Map<string, number>([
      [liveA!.id, 2],
      [liveB!.id, 3],
      ['not-a-uuid', 1],
    ])
    for (let i = 0; i < 1500; i++) {
      entriesMap.set(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, 1)
    }
    await mergeTidyCheckedVersions(database.db, entriesMap)

    await cleanupExpired(database.db)

    const pruned = await loadTidyCheckedVersions(database.db)
    expect(pruned).toEqual({
      [liveA!.id]: 2,
      [liveB!.id]: 3,
    })
  })

  it('回收站超期物理清理同步删除关联及孤立 pending 建议，保留可恢复期内 target_deleted 建议与活跃断链索引', async () => {
    const [expiredTrash, recentTrash, liveEntry] = await database.db
      .insert(entries)
      .values([
        {
          shortId: 'm-trsh23',
          kind: 'entry',
          title: '超期回收站词条',
          content: '引用活跃词条 [[m-keep23]]。',
          deletedAt: sql`now() - interval '35 days'`,
        },
        {
          shortId: 'm-trsh56',
          kind: 'entry',
          title: '近期回收站词条',
          content: '仍在可恢复期内。',
          deletedAt: sql`now() - interval '5 days'`,
        },
        {
          shortId: 'm-keep23',
          kind: 'entry',
          title: '活跃保留词条',
          content: '正文引用已超期词条 [[m-trsh23]]。',
        },
      ])
      .returning({ id: entries.id, shortId: entries.shortId })

    await database.db.insert(entryLinks).values([
      // 被清理词条的出链应随 entries 删除外键级联清除
      { sourceEntryId: expiredTrash!.id, targetShortId: liveEntry!.shortId },
      // 活跃词条指向被清理词条的出链应保留，供结构检查报告 missing 断链
      { sourceEntryId: liveEntry!.id, targetShortId: expiredTrash!.shortId },
    ])

    const missingUuid = '11111111-1111-4111-8111-111111111111'
    const [
      expiredSingleSug,
      expiredMultiSug,
      recentTrashSug,
      liveSug,
      orphanSug,
      recentRejectedSug,
    ] = await database.db
      .insert(dreamSuggestions)
      .values([
        {
          kind: 'tidy',
          entryIds: [expiredTrash!.id],
          entryVersions: [1],
          proposedTitle: '规范超期词条',
          reason: '单目标待确认建议随超期回收站清理删除',
          fingerprint: 'fp-trash-purge-single',
          status: 'pending',
        },
        {
          kind: 'merge_duplicates',
          entryIds: [expiredTrash!.id, liveEntry!.id],
          entryVersions: [1, 1],
          keepId: liveEntry!.id,
          proposedTitle: '合并重复词条',
          proposedContent: '合并正文。',
          reason: '多目标合并建议中任一成员超期清理即整体删除',
          fingerprint: 'fp-trash-purge-multi',
          status: 'pending',
        },
        {
          kind: 'update',
          entryIds: [recentTrash!.id],
          entryVersions: [1],
          proposedContent: '更新近期软删词条。',
          reason: '回收站可恢复期内保持 target_deleted 语义',
          fingerprint: 'fp-trash-recent-keep',
          status: 'pending',
        },
        {
          kind: 'adjust_boot_mode',
          entryIds: [liveEntry!.id],
          entryVersions: [1],
          proposedBootMode: 'index',
          reason: '活跃词条建议应保留',
          fingerprint: 'fp-trash-live-keep',
          status: 'pending',
        },
        {
          kind: 'merge_duplicates',
          entryIds: [missingUuid, liveEntry!.id],
          entryVersions: [1, 1],
          keepId: liveEntry!.id,
          proposedTitle: '历史孤立建议',
          proposedContent: '孤立合并正文。',
          reason: '引用已物理消失词条的历史孤立建议应被兜底清理',
          fingerprint: 'fp-trash-orphan-pending',
          status: 'pending',
        },
        {
          kind: 'tidy',
          entryIds: [expiredTrash!.id],
          entryVersions: [1],
          proposedTitle: '近期已驳回建议',
          reason: '已决建议保持原有保留周期，不受待确认清理影响',
          fingerprint: 'fp-trash-recent-rejected',
          status: 'rejected',
          decidedAt: sql`now() - interval '10 days'`,
        },
      ])
      .returning({ id: dreamSuggestions.id })

    const counts = await cleanupExpired(database.db)
    expect(counts.entries).toBe(1)
    expect(counts.suggestions).toBe(3)

    // 校验 entries：仅超期回收站词条被物理删除
    const remainingEntries = await database.db
      .select({ id: entries.id })
      .from(entries)
      .orderBy(entries.shortId)
    expect(remainingEntries.map((r) => r.id).sort()).toEqual(
      [recentTrash!.id, liveEntry!.id].sort(),
    )

    // 校验 dream_suggestions：超期单/多目标与孤立 pending 建议均已物理删除（未标 rejected）
    const remainingSuggestions = await database.db.select().from(dreamSuggestions)
    const sugById = new Map(remainingSuggestions.map((r) => [r.id, r]))
    expect(sugById.has(expiredSingleSug!.id)).toBe(false)
    expect(sugById.has(expiredMultiSug!.id)).toBe(false)
    expect(sugById.has(orphanSug!.id)).toBe(false)
    expect(sugById.get(recentTrashSug!.id)?.status).toBe('pending')
    expect(sugById.get(liveSug!.id)?.status).toBe('pending')
    expect(sugById.get(recentRejectedSug!.id)?.status).toBe('rejected')

    // 校验 loadInbox：仅剩可恢复期 target_deleted 建议与活跃建议，无已清理条目的僵尸卡片
    const inbox = await loadInbox(database.db)
    expect(inbox.pendingCount).toBe(2)
    const syncById = new Map(inbox.items.map((item) => [item.id, item.syncState]))
    expect(syncById.get(recentTrashSug!.id)).toBe('target_deleted')
    expect(syncById.get(liveSug!.id)).toBe('fresh')

    // 校验 entry_links：来自被清理词条的出链已由外键级联删除，活跃词条的悬空出链保留并可被结构检查检出
    const remainingLinks = await database.db.select().from(entryLinks)
    expect(remainingLinks).toHaveLength(1)
    expect(remainingLinks[0]).toMatchObject({
      sourceEntryId: liveEntry!.id,
      targetShortId: expiredTrash!.shortId,
    })
    const hygiene = await previewHygieneSweep(database.db)
    expect(hygiene.brokenLinks).toEqual([
      expect.objectContaining({
        shortId: liveEntry!.shortId,
        targets: [
          {
            targetShortId: expiredTrash!.shortId,
            status: 'missing',
            targetTitle: null,
          },
        ],
      }),
    ])

    // 再次执行幂等
    const secondCounts = await cleanupExpired(database.db)
    expect(secondCounts.entries).toBe(0)
    expect(secondCounts.suggestions).toBe(0)
  })
})
