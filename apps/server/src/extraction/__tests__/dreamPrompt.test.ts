import { SingleTidyPreviewResponse } from '@kioku/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Db } from '../../db/client'
import type { entries } from '../../db/schema'

const { mockLoadResolvedChatSlots, mockMarkTidyCheckedVersion, mockChatComplete } = vi.hoisted(
  () => ({
    mockLoadResolvedChatSlots: vi.fn(),
    mockMarkTidyCheckedVersion: vi.fn(),
    mockChatComplete: vi.fn(),
  }),
)

vi.mock('../../models/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../models/store')>()
  return {
    ...actual,
    loadResolvedChatSlots: (...args: unknown[]) => mockLoadResolvedChatSlots(...args),
    markTidyCheckedVersion: (...args: unknown[]) => mockMarkTidyCheckedVersion(...args),
  }
})

vi.mock('../../models/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../models/client')>()
  return {
    ...actual,
    chatComplete: (...args: unknown[]) => mockChatComplete(...args),
  }
})

import {
  buildDreamMessages,
  buildEpisodeReconcileMessages,
  buildHabitDistillMessages,
  buildTidyMessages,
  evaluateDreamResponse,
  evaluateTidyResponse,
  type DreamPromptItem,
} from '../dreamPrompt'
import { previewSingleTidy } from '../singleTidy'

type EntryRow = typeof entries.$inferSelect

function makePromptItem(overrides: Partial<DreamPromptItem> = {}): DreamPromptItem {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    shortId: 'm-234abc',
    kind: 'entry',
    title: '代理服务配置',
    summary: null,
    content: '## 现行配置\n- 端口 7891，参考 [[m-234ref]] 与 {{cred:proxy-token}}。',
    disclosure: null,
    bootMode: 'none',
    envs: ['mac'],
    realms: ['work'],
    projects: ['kioku'],
    runtimes: [],
    topics: ['network', 'proxy', 'tmp1', 'tmp2', 'tmp3', 'tmp4'],
    version: 2,
    verifiedAt: null,
    updatedAt: '2026-11-28T00:00:00.000Z',
    truncated: false,
    ...overrides,
  }
}

function makeEntryRow(overrides: Partial<EntryRow> = {}): EntryRow {
  const now = new Date('2026-11-28T00:00:00.000Z')
  return {
    id: '10000000-0000-4000-8000-000000000001',
    shortId: 'm-234abc',
    kind: 'entry',
    title: '代理服务配置',
    summary: null,
    content: '## 现行配置\n- 端口 7891，参考 [[m-234ref]] 与 {{cred:proxy-token}}。',
    disclosure: null,
    isPinned: false,
    bootMode: 'none',
    envs: ['mac'],
    realms: ['work'],
    projects: ['kioku'],
    runtimes: [],
    topics: ['network', 'proxy', 'tmp1', 'tmp2', 'tmp3', 'tmp4'],
    searchTags: '',
    validTo: null,
    verifiedAt: null,
    lastChangeSummary: null,
    version: 2,
    dreamCheckedVersion: 0,
    recallInjectedCount: 0,
    recallUsedCount: 0,
    lastRecalledAt: null,
    deviceKey: null,
    projectSlug: null,
    sessionId: null,
    episodeTurnHashes: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    fts: null,
    ...overrides,
  }
}

function makeFakeSingleTidyDb(target: EntryRow): Db {
  let selectCall = 0
  return {
    select: () => ({
      from: () => ({
        where: () => {
          selectCall++
          if (selectCall === 1) {
            return { limit: async () => [target] }
          }
          return {
            orderBy: async () => [
              {
                id: target.id,
                shortId: target.shortId,
                title: target.title,
                realms: target.realms,
                topics: target.topics,
                projects: target.projects,
              },
            ],
          }
        },
      }),
    }),
  } as unknown as Db
}

describe('整理提示词前缀稳定与免重写正文快路径', () => {
  it('buildTidyMessages 将共享高频主题置于动态正文之前，并指示免重写正文时省略或置空 content', () => {
    const frequentTopics = ['docker', 'network', 'postgres']
    const itemA = makePromptItem({ shortId: 'm-234aaa', title: '词条甲' })
    const itemB = makePromptItem({
      shortId: 'm-234bbb',
      title: '词条乙',
      content: '完全不同的正文。',
    })

    const msgsA = buildTidyMessages(itemA, frequentTopics)
    const msgsB = buildTidyMessages(itemB, frequentTopics)

    expect(msgsA[0]?.content).toBe(msgsB[0]?.content)
    expect(msgsA[0]?.content).toContain('省略或置为 null')
    expect(msgsA[0]?.content).toContain('严禁原样复述全文')

    const userA = msgsA[1]?.content ?? ''
    const userB = msgsB[1]?.content ?? ''
    const topicsIdx = userA.indexOf('## 库内高频主题参考')
    const itemIdx = userA.indexOf('[m-234aaa]')
    expect(topicsIdx).toBeGreaterThanOrEqual(0)
    expect(itemIdx).toBeGreaterThan(topicsIdx)

    // 两条记忆在动态短 ID 之前共享完全一致的静态用户消息前缀
    const prefixA = userA.slice(0, userA.indexOf('[m-234aaa]'))
    const prefixB = userB.slice(0, userB.indexOf('[m-234bbb]'))
    expect(prefixA).toBe(prefixB)
    expect(prefixA).toContain('docker、network、postgres')
    expect(prefixA).toContain('省略或置为 null')
  })

  it('buildDreamMessages 将静态输出篇幅要求固定在 system 提示词中，user 消息仅放动态记忆', () => {
    const item = makePromptItem()
    const msgs = buildDreamMessages([item], [])

    expect(msgs[0]?.content).toContain('输出篇幅要求')
    expect(msgs[0]?.content).toContain('最多输出 5 条')
    expect(msgs[1]?.content).not.toContain('输出篇幅要求')
    expect(msgs[1]?.content).toContain('[m-234abc]')
  })

  it('evaluateTidyResponse 在省略或置空 content 时安全回退原文并保留完整性守卫', () => {
    const item = makePromptItem()

    // 1. 省略 content，仅更新 summary 与 topics（且正文未改写时自动清空误报的 archived_notes）
    const omittedRes = evaluateTidyResponse(
      JSON.stringify({
        needed: true,
        summary: '本地代理统一监听 7891 端口。',
        topics: ['network', 'proxy'],
        archived_notes: ['误报已移除历史日志'],
        reason: '补齐现行概要并收敛主题标签',
      }),
      item,
    )
    expect(omittedRes.status).toBe('proposal')
    if (omittedRes.status === 'proposal') {
      expect(omittedRes.proposal.proposedContent).toBe(item.content)
      expect(omittedRes.proposal.proposedSummary).toBe('本地代理统一监听 7891 端口。')
      expect(omittedRes.proposal.proposedTopics).toEqual(['network', 'proxy'])
      expect(omittedRes.proposal.proposedChangeSummary).toBe('规范标题、概要与元数据')
      expect(omittedRes.proposal.archivedNotes).toBeNull()
    }

    // 2. content 显式置为 null，仅更新 title 与 disclosure
    const nullRes = evaluateTidyResponse(
      JSON.stringify({
        needed: true,
        title: '本地代理端口配置',
        content: null,
        disclosure: '调整本地网络代理或联调端口时参考',
        change_summary: '精简标题并补充触发场景',
        archived_notes: [],
        reason: '正文清晰无需改写，仅优化元数据',
      }),
      item,
    )
    expect(nullRes.status).toBe('proposal')
    if (nullRes.status === 'proposal') {
      expect(nullRes.proposal.proposedContent).toBe(item.content)
      expect(nullRes.proposal.proposedTitle).toBe('本地代理端口配置')
      expect(nullRes.proposal.proposedDisclosure).toBe('调整本地网络代理或联调端口时参考')
    }

    // 3. content 置为 null 且全部元数据均未变化时判定为 not_needed
    const noChangeRes = evaluateTidyResponse(
      JSON.stringify({
        needed: true,
        title: item.title,
        summary: item.summary,
        content: null,
        topics: item.topics,
      }),
      item,
    )
    expect(noChangeRes.status).toBe('not_needed')

    // 4. 改写正文却丢失双链时仍被严格拦截
    const brokenRes = evaluateTidyResponse(
      JSON.stringify({
        needed: true,
        summary: '代理端口 7891。',
        content: '## 现行配置\n- 端口 7891。',
        reason: '改写正文',
      }),
      item,
    )
    expect(brokenRes.status).toBe('invalid')
    if (brokenRes.status === 'invalid') {
      expect(brokenRes.missingLinks).toContain('m-234ref')
    }
  })
})

describe('previewSingleTidy 槽位分流与免重写快路径', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('主调用命中 organize 槽位，repair_json 下沉至 fast 槽位且省略 content 时完整返回提案', async () => {
    const organizeConn = {
      baseUrl: 'http://127.0.0.1:18999/v1',
      model: 'model-organize',
      apiKey: null,
      enabled: true,
    }
    const fastConn = {
      baseUrl: 'http://127.0.0.1:18998/v1',
      model: 'model-fast',
      apiKey: null,
      enabled: true,
    }
    mockLoadResolvedChatSlots.mockResolvedValueOnce({
      organize: organizeConn,
      fast: fastConn,
    })

    const target = makeEntryRow()
    mockChatComplete
      .mockResolvedValueOnce({ content: '{not-json', promptTokens: 100, completionTokens: 20 })
      .mockResolvedValueOnce({
        content: JSON.stringify({
          needed: true,
          summary: '本地代理端口 7891 现行配置。',
          content: null,
          topics: ['network'],
          reason: '正文清晰无需改写，仅补齐概要并收敛主题',
        }),
        promptTokens: 120,
        completionTokens: 40,
      })

    const res = await previewSingleTidy(makeFakeSingleTidyDb(target), null, target.shortId)
    const parsed = SingleTidyPreviewResponse.parse(res)

    expect(parsed.needed).toBe(true)
    expect(parsed.proposed.content).toBe(target.content)
    expect(parsed.proposed.summary).toBe('本地代理端口 7891 现行配置。')
    expect(parsed.proposed.topics).toEqual(['network'])
    expect(parsed.integrity.missingLinks).toEqual([])

    expect(mockChatComplete).toHaveBeenCalledTimes(2)
    expect(mockChatComplete.mock.calls[0]?.[0]).toBe(organizeConn)
    expect(mockChatComplete.mock.calls[0]?.[2]).toMatchObject({
      taskKind: 'organize',
      callContext: expect.objectContaining({ purpose: 'single_tidy' }),
    })
    expect(mockChatComplete.mock.calls[1]?.[0]).toBe(fastConn)
    expect(mockChatComplete.mock.calls[1]?.[2]).toMatchObject({
      taskKind: 'fast',
      callContext: expect.objectContaining({ purpose: 'single_tidy', subStage: 'repair_json' }),
    })
  })

  it('fast 槽位为空时 repair_json 回退 organize 连接且保留 taskKind=fast，预清洗后省略 content 仍保留预清洗结果', async () => {
    const organizeConn = {
      baseUrl: 'http://127.0.0.1:18999/v1',
      model: 'model-organize',
      apiKey: null,
      enabled: true,
    }
    mockLoadResolvedChatSlots.mockResolvedValueOnce({
      organize: organizeConn,
      fast: null,
    })

    // 正文首行重复了 # 标题，会被预清洗剥离
    const target = makeEntryRow({
      title: '代理服务配置',
      content:
        '# 代理服务配置\n\n## 现行配置\n- 端口 7891，参考 [[m-234ref]] 与 {{cred:proxy-token}}。',
    })
    mockChatComplete
      .mockResolvedValueOnce({ content: 'invalid', promptTokens: 80, completionTokens: 10 })
      .mockResolvedValueOnce({
        content: JSON.stringify({
          needed: true,
          summary: '代理服务现行端口配置。',
          reason: '补齐现行概要',
        }),
        promptTokens: 80,
        completionTokens: 20,
      })

    const res = await previewSingleTidy(makeFakeSingleTidyDb(target), null, target.shortId)
    const parsed = SingleTidyPreviewResponse.parse(res)

    expect(parsed.needed).toBe(true)
    expect(parsed.preCleanedFixes).toContain('strip_duplicate_heading')
    expect(parsed.proposed.content).not.toContain('# 代理服务配置')
    expect(parsed.proposed.content).toContain('[[m-234ref]]')
    expect(parsed.proposed.content).toContain('{{cred:proxy-token}}')
    expect(parsed.proposed.summary).toBe('代理服务现行端口配置。')
    expect(parsed.proposed.changeSummary).toBe('规范标题、正文结构与元数据')
    expect(mockChatComplete.mock.calls[1]?.[0]).toBe(organizeConn)
    expect(mockChatComplete.mock.calls[1]?.[2]).toMatchObject({ taskKind: 'fast' })
  })

  it('缺少 organize 槽位时拒绝执行单条规范整理', async () => {
    mockLoadResolvedChatSlots.mockResolvedValueOnce({
      organize: null,
      fast: {
        baseUrl: 'http://127.0.0.1:18998/v1',
        model: 'model-fast',
        apiKey: null,
        enabled: true,
      },
    })

    const target = makeEntryRow()
    await expect(
      previewSingleTidy(makeFakeSingleTidyDb(target), null, target.shortId),
    ).rejects.toThrow('尚未配置或启用对话模型')
    expect(mockChatComplete).not.toHaveBeenCalled()
  })

  it('evaluateTidyResponse 与 evaluateDreamResponse 按 liveShortIds 豁免已死双链并继续拦截存活双链', () => {
    const item = makePromptItem({
      content: '## 现行配置\n- 活链 [[m-234ref]]，死链 [[m-345ded]]，凭据 {{cred:proxy-token}}。',
    })
    const liveOnly = new Set(['m-234ref'])
    const tidyRaw = JSON.stringify({
      needed: true,
      content: '## 现行配置\n- 活链 [[m-234ref]]，凭据 {{cred:proxy-token}}。',
      reason: '移除失效双链',
    })

    // 未传 liveShortIds 时保持拦截；传入 liveShortIds 后仅删死链放行
    expect(evaluateTidyResponse(tidyRaw, item, 'zh-CN').status).toBe('invalid')
    expect(evaluateTidyResponse(tidyRaw, item, 'zh-CN', { liveShortIds: liveOnly }).status).toBe(
      'proposal',
    )

    // 同步删掉活链仍严格拦截
    const dropLiveTidy = JSON.stringify({
      needed: true,
      content: '## 现行配置\n- 凭据 {{cred:proxy-token}}。',
      reason: '误删活链',
    })
    const dropLiveRes = evaluateTidyResponse(dropLiveTidy, item, 'zh-CN', {
      liveShortIds: liveOnly,
    })
    expect(dropLiveRes.status).toBe('invalid')
    if (dropLiveRes.status === 'invalid') {
      expect(dropLiveRes.missingLinks).toEqual(['m-234ref'])
    }

    const catalog = new Map<string, DreamPromptItem>([[item.shortId, item]])
    const dreamRaw = JSON.stringify({
      suggestions: [
        {
          kind: 'update',
          target_short_ids: [item.shortId],
          content: '## 现行配置\n- 活链 [[m-234ref]]，凭据 {{cred:proxy-token}}。',
          reason: '清理失效双链',
        },
      ],
    })
    const withoutLive = evaluateDreamResponse(dreamRaw, catalog, { locale: 'zh-CN' })
    expect(withoutLive.status === 'ok' ? withoutLive.proposals : []).toHaveLength(0)

    const withLive = evaluateDreamResponse(dreamRaw, catalog, {
      locale: 'zh-CN',
      liveShortIds: liveOnly,
    })
    expect(withLive.status === 'ok' ? withLive.proposals : []).toHaveLength(1)
  })

  it('link_entries 解析时清洗通用英文占位关系词与重复标题，仅保留有效语境说明', () => {
    const longTitle =
      'Comprehensive Distributed Document Conversion Service Architecture And Deployment Topology Guide'
    const src = makePromptItem({ id: 'src-1', shortId: 'm-234src', title: '服务测试规范' })
    const t1 = makePromptItem({ id: 'tgt-1', shortId: 'm-234tga', title: '预览转换链路' })
    const t2 = makePromptItem({ id: 'tgt-2', shortId: 'm-234tgb', title: longTitle })
    const t3 = makePromptItem({ id: 'tgt-3', shortId: 'm-234tgc', title: '排错与观测手册' })
    const catalog = new Map<string, DreamPromptItem>([
      [src.shortId, src],
      [t1.shortId, t1],
      [t2.shortId, t2],
      [t3.shortId, t3],
    ])
    const raw = JSON.stringify({
      suggestions: [
        {
          kind: 'link_entries',
          target_short_ids: [src.shortId],
          links: [
            { target_short_id: t1.shortId, relation: 'related', reason: '同属转换链路' },
            { target_short_id: t2.shortId, relation: longTitle, reason: '明确边界归属' },
            { target_short_id: t3.shortId, relation: '排错对照', reason: '排障时对照查阅' },
          ],
          reason: '补充核心关联双链',
        },
      ],
    })
    const res = evaluateDreamResponse(raw, catalog, { locale: 'zh-CN' })
    expect(res.status).toBe('ok')
    if (res.status === 'ok') {
      expect(res.proposals).toHaveLength(1)
      expect(res.proposals[0]?.proposedLinks).toEqual([
        { targetShortId: t1.shortId, targetTitle: t1.title, reason: '同属转换链路' },
        { targetShortId: t2.shortId, targetTitle: t2.title, reason: '明确边界归属' },
        {
          targetShortId: t3.shortId,
          targetTitle: t3.title,
          relation: '排错对照',
          reason: '排障时对照查阅',
        },
      ])
    }
  })

  it('habitDistillSystem、episodeReconcileSystem 与 tidySystem 三语提示词显式声明字段名与元信息边界', () => {
    const ep1 = makePromptItem({
      id: 'ep-1',
      shortId: 'm-234epa',
      kind: 'episode',
      title: '习惯 1',
    })
    const ep2 = makePromptItem({
      id: 'ep-2',
      shortId: 'm-234epb',
      kind: 'episode',
      title: '习惯 2',
    })
    const entry = makePromptItem({
      id: 'en-1',
      shortId: 'm-234ena',
      kind: 'entry',
      title: '规范记忆',
    })
    const updatedPrefixByLocale = { en: 'updated', 'zh-CN': '更新于', 'zh-TW': '更新於' } as const
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const habitMsgs = buildHabitDistillMessages(
        [ep1, ep2],
        [entry],
        {
          realms: ['personal'],
          episodeCount: 2,
          distinctSessions: 2,
          projects: ['kioku'],
          devices: [],
          dateRange: null,
        },
        locale,
      )
      expect(habitMsgs[0]!.content).toContain('"kind":"update"|"distill_episode"')
      expect(habitMsgs[0]!.content).toContain('"target_short_ids"')
      expect(habitMsgs[0]!.content).not.toContain('"topics":[...]')

      const epReconcileMsgs = buildEpisodeReconcileMessages(ep1, [entry], locale)
      expect(epReconcileMsgs[0]!.content).toContain('"kind":"update"|"distill_episode"')
      expect(epReconcileMsgs[0]!.content).toContain('"source_short_id":"m-xxxxxx"')
      expect(epReconcileMsgs[0]!.content).not.toMatch(/"source_short_id":"(required|仅|僅)/)

      const tidyMsgs = buildTidyMessages(entry, ['kioku'], locale)
      expect(tidyMsgs[0]!.content).toContain('`|`')
      expect(tidyMsgs[0]!.content).toContain(updatedPrefixByLocale[locale])
      expect(tidyMsgs[1]!.content).toContain(updatedPrefixByLocale[locale])
    }
  })

  it('evaluateDreamResponse 兼容省略或空白 kind 时回退 action，严格约束非法 kind 与 allowedKinds', () => {
    const ep1 = makePromptItem({
      id: 'ep-1',
      shortId: 'm-234epa',
      kind: 'episode',
      title: '偏好 1',
      realms: ['personal'],
    })
    const ep2 = makePromptItem({
      id: 'ep-2',
      shortId: 'm-234epb',
      kind: 'episode',
      title: '偏好 2',
      realms: ['personal'],
    })
    const entry1 = makePromptItem({
      id: 'en-1',
      shortId: 'm-234ena',
      kind: 'entry',
      title: '旧版配置',
      realms: ['personal'],
    })
    const entry2 = makePromptItem({
      id: 'en-2',
      shortId: 'm-234enb',
      kind: 'entry',
      title: '部署约定',
      content: '## 部署约定\n- 旧部署命令。',
      realms: ['personal'],
    })
    const catalog = new Map<string, DreamPromptItem>([
      [ep1.shortId, ep1],
      [ep2.shortId, ep2],
      [entry1.shortId, entry1],
      [entry2.shortId, entry2],
    ])

    // 1. action 合法回退 + allowedKinds 真正作用于合法的 entry mark_stale
    const raw = JSON.stringify({
      suggestions: [
        {
          action: ' DISTILL_EPISODE ',
          target_short_ids: [ep1.shortId, ep2.shortId],
          title: 'PR 拆分规范',
          content: '- 按职责拆分 PR，合并后清理分支。',
          projects: [],
          reason: '在 2 次会话中重复提出',
        },
        {
          action: 'mark_stale',
          target_short_ids: [entry1.shortId],
          reason: '已由新架构替代',
        },
      ],
    })
    const unrestricted = evaluateDreamResponse(raw, catalog, { locale: 'zh-CN' })
    expect(unrestricted.status).toBe('ok')
    if (unrestricted.status === 'ok') {
      expect(unrestricted.proposals.map((p) => p.kind)).toEqual(['distill_episode', 'mark_stale'])
    }
    const restricted = evaluateDreamResponse(raw, catalog, {
      allowedKinds: new Set(['distill_episode', 'update']),
      locale: 'zh-CN',
    })
    expect(restricted.status).toBe('ok')
    if (restricted.status === 'ok') {
      expect(restricted.proposals).toHaveLength(1)
      expect(restricted.proposals[0]?.kind).toBe('distill_episode')
      expect(restricted.proposals[0]?.entryIds).toEqual([ep1.id, ep2.id])
      expect(restricted.proposals[0]?.proposedProjects).toEqual([])
    }

    // 2. 边界行为：显式 kind 优先、非空非法或非字符串 kind 不回退 action、空白 kind 回退、tidy/未知 action 拒绝
    const edgeRaw = JSON.stringify({
      suggestions: [
        {
          kind: ' UPDATE ',
          action: 'mark_stale',
          target_short_ids: [entry2.shortId],
          content: '- 保留最新部署命令。',
          reason: '显式 kind 优先于 action',
        },
        {
          kind: 'noop',
          action: 'mark_stale',
          target_short_ids: [entry1.shortId],
          reason: '非空非法 kind 应失败关闭而不回退 action',
        },
        {
          kind: 123,
          action: 'mark_stale',
          target_short_ids: [entry1.shortId],
          reason: '非字符串 kind 应失败关闭而不回退 action',
        },
        {
          kind: '   ',
          action: 'mark_stale',
          target_short_ids: [entry1.shortId],
          reason: '纯空白 kind 回退到合法 action',
        },
        {
          action: 'tidy',
          target_short_ids: [entry2.shortId],
          content: '- 不应通过 standard/cross 解析。',
          reason: 'tidy 不属于 evaluateDreamResponse 允许类型',
        },
        {
          action: 'create',
          target_short_ids: [entry2.shortId],
          content: '- 未知动作类型。',
          reason: '未知 action 必须丢弃',
        },
      ],
    })
    const edgeRes = evaluateDreamResponse(edgeRaw, catalog, { locale: 'zh-CN' })
    expect(edgeRes.status).toBe('ok')
    if (edgeRes.status === 'ok') {
      expect(edgeRes.proposals.map((p) => ({ kind: p.kind, entryIds: p.entryIds }))).toEqual([
        { kind: 'update', entryIds: [entry2.id] },
        { kind: 'mark_stale', entryIds: [entry1.id] },
      ])
    }
  })
})
