import { describe, expect, it } from 'vitest'

import { EMBEDDING_DIMENSIONS } from '../../db/schema'
import { buildEmbeddingText } from '../../embedding/text'
import { normalizeQuery } from '../recall'
import rawCorpus from './fixtures/retrievalEvalCorpus.json'
import {
  CORE_RETRIEVAL_QUERY_CATEGORIES,
  cosineSimilarity,
  deterministicBilingualVector,
  evaluateNearDuplicateSlice,
  evaluateQueryCase,
  evaluateRetrievalRun,
  evaluateSceneConflictSlice,
  evaluateWikiLinkSlice,
  EXTENDED_RETRIEVAL_QUERY_CATEGORIES,
  formatEvalReport,
  formatNearDuplicateReport,
  RETRIEVAL_QUERY_CATEGORIES,
  validateRetrievalCorpus,
  type RankedRetrievalHit,
  type RetrievalEvalCorpus,
  type RetrievalQueryCase,
  type RetrievalQueryCategory,
} from './retrievalEvalMetrics'

const corpus = rawCorpus as RetrievalEvalCorpus

describe('检索回归评测语料与指标计算（纯逻辑）', () => {
  it('语料规模、类别覆盖、契约合法性与隐私占位约束均符合规范', () => {
    expect(validateRetrievalCorpus(corpus)).toEqual([])
    expect(corpus.entries.length).toBeGreaterThanOrEqual(120)
    expect(corpus.queries.length).toBeGreaterThanOrEqual(64)
    expect(corpus.offTopicQueries.length).toBeGreaterThanOrEqual(5)

    for (const category of CORE_RETRIEVAL_QUERY_CATEGORIES) {
      const count = corpus.queries.filter((q) => q.category === category).length
      expect(count, `基础类别 ${category} 至少应含 5 条查询`).toBeGreaterThanOrEqual(5)
    }

    for (const category of EXTENDED_RETRIEVAL_QUERY_CATEGORIES) {
      const count = corpus.queries.filter((q) => q.category === category).length
      expect(count, `扩展切片 ${category} 至少应含 8 条查询`).toBeGreaterThanOrEqual(8)
    }

    expect(RETRIEVAL_QUERY_CATEGORIES).toHaveLength(10)

    // 确认多答案切片每条均有 >= 2 个期望条目，确保 Recall@5 与 Complete@5 有真实区分
    const multiAnswerQueries = corpus.queries.filter((q) => q.category === 'multi-answer')
    expect(multiAnswerQueries.every((q) => q.expectedIds.length >= 2)).toBe(true)

    // 确认场景冲突切片至少覆盖 project 与 env 两类场景维度且成对存在同查询对照
    const sceneQueries = corpus.queries.filter((q) => q.category === 'scene-conflict')
    expect(sceneQueries.some((q) => (q.focus?.projects?.length ?? 0) > 0)).toBe(true)
    expect(sceneQueries.some((q) => (q.focus?.envs?.length ?? 0) > 0)).toBe(true)

    // 确认每条语料与查询经生产入口归一化/向量化文本构造后非空
    for (const entry of corpus.entries) {
      const text = buildEmbeddingText({
        title: entry.title,
        summary: entry.summary ?? null,
        disclosure: entry.disclosure ?? null,
        envs: entry.envs ?? [],
        realms: entry.realms ?? [],
        projects: entry.projects ?? [],
        runtimes: entry.runtimes ?? [],
        content: entry.content,
      })
      expect(text.length, entry.id).toBeGreaterThan(0)
    }
    for (const q of [...corpus.queries, ...corpus.offTopicQueries]) {
      expect(normalizeQuery(q.query).length, q.id).toBeGreaterThan(0)
    }

    // 严禁在公开评测语料中出现真实密钥前缀、非示例邮箱/URL 域名或 RFC 1918 私网 IP
    const serialized = JSON.stringify(corpus)
    expect(serialized).not.toMatch(
      /\b(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b/,
    )
    expect(serialized).not.toMatch(/@(?!example\.(?:com|org|net)\b)[a-z0-9.-]+\.[a-z]{2,}/i)
    expect(serialized).not.toMatch(
      /https?:\/\/(?!(?:[a-z0-9-]+\.)?example\.(?:com|org|net)\b|localhost\b|127\.0\.0\.1\b)[a-z0-9.-]+/i,
    )
    expect(serialized).not.toMatch(
      /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/,
    )
  })

  it('validateRetrievalCorpus 拦截缺失标题、非法类别、重复期望、扩展切片元数据违规与缺失静音查询', () => {
    const broken: RetrievalEvalCorpus = {
      entries: [
        {
          id: 'e-1',
          title: '   ',
          content: '内容甲',
          links: ['e-1', 'e-2', 'e-2'],
        },
        {
          id: 'e-2',
          title: '词条乙',
          content: '内容乙',
        },
        {
          id: 'e-3',
          title: '词条丙',
          content: '内容丙',
        },
      ],
      queries: [
        {
          id: 'q-bad-cat',
          category: 'zh-excat' as RetrievalQueryCategory,
          query: '甲',
          expectedIds: ['e-1', 'e-1'],
        },
        {
          id: 'q-bad-multi',
          category: 'multi-answer',
          query: '多答案单期望',
          expectedIds: ['e-2'],
        },
        {
          id: 'q-bad-nd',
          category: 'near-duplicate',
          query: '近重复违规',
          expectedIds: ['e-2'],
          nearDuplicateClusterIds: ['e-1', 'e-2'],
          distinctAspectId: 'e-2',
        },
        {
          id: 'q-bad-link',
          category: 'wiki-link',
          query: '无双链关系',
          expectedIds: ['e-2', 'e-3'],
          directHitIds: ['e-2', 'e-2'],
          linkTargetIds: ['e-3', 'e-3'],
        },
        {
          id: 'q-bad-scene',
          category: 'scene-conflict',
          query: '缺场景信号',
          expectedIds: ['e-2'],
          conflictDistractorIds: ['e-2', 'e-2'],
        },
        {
          id: 'q-bad-focus',
          category: 'scene-conflict',
          query: '非法焦点标签',
          expectedIds: ['e-2'],
          focus: { projects: ['BadSlug'] },
          conflictDistractorIds: ['e-3'],
        },
      ],
      offTopicQueries: [],
    }
    const errors = validateRetrievalCorpus(broken)
    expect(errors.some((e) => e.includes('缺少 title'))).toBe(true)
    expect(errors.some((e) => e.includes('指向自身的双链'))).toBe(true)
    expect(errors.some((e) => e.includes('重复双链目标：e-2'))).toBe(true)
    expect(errors.some((e) => e.includes('类别非法：zh-excat'))).toBe(true)
    expect(errors.some((e) => e.includes('重复的 expectedId：e-1'))).toBe(true)
    expect(errors.some((e) => e.includes('至少应包含 2 个 expectedIds'))).toBe(true)
    expect(errors.some((e) => e.includes('至少应包含 3 条 nearDuplicateClusterIds'))).toBe(true)
    expect(errors.some((e) => e.includes('distinctAspectId 不能属于近义簇'))).toBe(true)
    expect(errors.some((e) => e.includes('不存在一跳双链关系'))).toBe(true)
    expect(errors.some((e) => e.includes('存在重复的 directHitId：e-2'))).toBe(true)
    expect(errors.some((e) => e.includes('存在重复的 linkTargetId：e-3'))).toBe(true)
    expect(errors.some((e) => e.includes('必须指定非空 focus 场景信号'))).toBe(true)
    expect(errors.some((e) => e.includes('存在重复的 conflictDistractorId：e-2'))).toBe(true)
    expect(errors.some((e) => e.includes('conflictDistractorId 与 expectedIds 重叠'))).toBe(true)
    expect(errors.some((e) => e.includes('包含非法场景标签：BadSlug'))).toBe(true)
    expect(errors.some((e) => e.includes('offTopicQueries'))).toBe(true)
  })

  it('精确计算 Hit@1、Hit@3、MRR@5、Recall@5、Complete@5 并逐查询定位 miss 明细', () => {
    const queries = [
      {
        id: 'q-top-first',
        category: 'zh-exact' as const,
        query: '数据库连接池',
        expectedIds: ['entry-alpha'],
      },
      {
        id: 'q-top-third',
        category: 'en-term' as const,
        query: 'oauth mutex',
        expectedIds: ['entry-beta'],
      },
      {
        id: 'q-rank-fourth',
        category: 'zh-paraphrase' as const,
        query: '线上加索引防锁表',
        expectedIds: ['entry-gamma'],
      },
      {
        id: 'q-multi-partial',
        category: 'multi-answer' as const,
        query: '定期备份校验',
        expectedIds: ['entry-delta', 'entry-epsilon'],
      },
    ]

    const results = new Map<string, RankedRetrievalHit[]>([
      [
        'q-top-first',
        [
          { corpusId: 'entry-alpha', score: 0.91 },
          { corpusId: 'entry-alpha', score: 0.88 },
          { corpusId: 'entry-noise', score: 0.35 },
        ],
      ],
      [
        'q-top-third',
        [
          { corpusId: 'entry-noise-a', score: 0.61 },
          { corpusId: 'entry-noise-b', score: 0.52 },
          { corpusId: 'entry-beta', score: 0.48 },
        ],
      ],
      [
        'q-rank-fourth',
        [
          { corpusId: 'entry-noise-a', score: 0.55 },
          { corpusId: 'entry-noise-b', score: 0.51 },
          { corpusId: 'entry-noise-c', score: 0.44 },
          { corpusId: 'entry-gamma', score: 0.39 },
        ],
      ],
      [
        'q-multi-partial',
        [
          { corpusId: 'entry-noise-a', score: 0.5 },
          { corpusId: 'entry-delta', score: 0.47 },
          { corpusId: 'entry-noise-b', score: 0.32 },
        ],
      ],
    ])

    const single = evaluateQueryCase(queries[3]!, results.get('q-multi-partial')!)
    expect(single.firstHitRank).toBe(2)
    expect(single.hit1).toBe(0)
    expect(single.hit3).toBe(1)
    expect(single.rr).toBeCloseTo(0.5, 6)
    expect(single.recall5).toBeCloseTo(0.5, 6)
    expect(single.completeAt5).toBe(0)
    expect(single.missedExpectedAt5).toEqual(['entry-epsilon'])

    // 验证 Top-5 截断边界：排在第 6 位的期望词条不计入 MRR@5、Recall@5 与 Complete@5
    const rankSixth = evaluateQueryCase(queries[0]!, [
      { corpusId: 'noise-1', score: 0.9 },
      { corpusId: 'noise-2', score: 0.8 },
      { corpusId: 'noise-3', score: 0.7 },
      { corpusId: 'noise-4', score: 0.6 },
      { corpusId: 'noise-5', score: 0.5 },
      { corpusId: 'entry-alpha', score: 0.4 },
    ])
    expect(rankSixth.top5).toHaveLength(5)
    expect(rankSixth.firstHitRank).toBeNull()
    expect(rankSixth.rr).toBe(0)
    expect(rankSixth.recall5).toBe(0)
    expect(rankSixth.completeAt5).toBe(0)
    expect(rankSixth.missedExpectedAt5).toEqual(['entry-alpha'])

    const summary = evaluateRetrievalRun(queries, results)
    expect(summary.total).toBe(4)
    expect(summary.hit1).toBeCloseTo(1 / 4, 6)
    expect(summary.hit3).toBeCloseTo(3 / 4, 6)
    expect(summary.mrr).toBeCloseTo((1 + 1 / 3 + 1 / 4 + 1 / 2) / 4, 6)
    expect(summary.recall5).toBeCloseTo((1 + 1 + 1 + 0.5) / 4, 6)
    expect(summary.completeAt5).toBeCloseTo(3 / 4, 6)
    expect(summary.byCategory['multi-answer'].completeAt5).toBe(0)
    expect(summary.missesTop3.map((m) => m.queryId)).toEqual(['q-rank-fourth'])
    expect(summary.missesTop5.map((m) => m.queryId)).toEqual(['q-multi-partial'])

    const report = formatEvalReport('unit-demo', summary)
    expect(report).toContain('Hit@1=0.250')
    expect(report).toContain('Hit@3=0.750')
    expect(report).toContain('MRR@5=0.521')
    expect(report).toContain('Recall@5=0.875')
    expect(report).toContain('Complete@5=0.750')
    expect(report).toContain('mrr=0.47')
    expect(report).toContain('recall5=0.82')
    expect(report).toContain('miss@3 [zh-paraphrase] q-rank-fourth')
    expect(report).toContain('partial@5 [multi-answer] q-multi-partial')
  })

  it('精确计算近重复冗余占位率、双链可达/不淹没及场景冲突亲和与中性保留指标', () => {
    const ndQueries: RetrievalQueryCase[] = [
      {
        id: 'q-nd-full',
        category: 'near-duplicate',
        query: '对象存储冷热分层',
        expectedIds: ['s3-distinct'],
        nearDuplicateClusterIds: ['s3-1', 's3-2', 's3-3', 's3-4', 's3-5'],
        distinctAspectId: 's3-distinct',
      },
      {
        id: 'q-nd-kept',
        category: 'near-duplicate',
        query: 'CDN 缓存与刷新',
        expectedIds: ['cdn-distinct'],
        nearDuplicateClusterIds: ['cdn-1', 'cdn-2', 'cdn-3', 'cdn-4', 'cdn-5'],
        distinctAspectId: 'cdn-distinct',
      },
      {
        id: 'q-nd-unrecalled',
        category: 'near-duplicate',
        query: '完全漏召回的不同侧面',
        expectedIds: ['es-distinct'],
        nearDuplicateClusterIds: ['es-1', 'es-2', 'es-3', 'es-4', 'es-5'],
        distinctAspectId: 'es-distinct',
      },
    ]
    const ndResults = new Map<string, RankedRetrievalHit[]>([
      [
        'q-nd-full',
        [
          { corpusId: 's3-1', score: 0.85 },
          { corpusId: 's3-2', score: 0.82 },
          { corpusId: 's3-3', score: 0.8 },
          { corpusId: 's3-4', score: 0.78 },
          { corpusId: 's3-5', score: 0.76 },
          { corpusId: 's3-distinct', score: 0.71 },
        ],
      ],
      [
        'q-nd-kept',
        [
          { corpusId: 'cdn-1', score: 0.84 },
          { corpusId: 'cdn-distinct', score: 0.81 },
          { corpusId: 'cdn-2', score: 0.77 },
          { corpusId: 'cdn-3', score: 0.74 },
          { corpusId: 'other', score: 0.5 },
        ],
      ],
      [
        'q-nd-unrecalled',
        [
          { corpusId: 'es-1', score: 0.8 },
          { corpusId: 'other-1', score: 0.6 },
          { corpusId: 'other-2', score: 0.5 },
          { corpusId: 'other-3', score: 0.4 },
          { corpusId: 'other-4', score: 0.3 },
        ],
      ],
    ])
    const ndSummary = evaluateNearDuplicateSlice(ndQueries, ndResults)
    expect(ndSummary.total).toBe(3)
    expect(ndSummary.clusterHitAt5Rate).toBe(1)
    expect(ndSummary.clusterOccupancyAt5).toBeCloseTo((1.0 + 0.6 + 0.2) / 3, 6)
    expect(ndSummary.excessRedundancyAt5).toBeCloseTo((0.8 + 0.4 + 0) / 3, 6)
    expect(ndSummary.clusterFullAt5Rate).toBeCloseTo(1 / 3, 6)
    expect(ndSummary.distinctHitAt5Rate).toBeCloseTo(1 / 3, 6)
    expect(ndSummary.distinctHitAt10Rate).toBeCloseTo(2 / 3, 6)
    // q-nd-unrecalled 未进入 Top-10 且无近义簇冗余，不应误算为被近重复挤出
    expect(ndSummary.distinctSqueezedOutRate).toBeCloseTo(1 / 3, 6)
    expect(ndSummary.perQuery[0]?.distinctSqueezedOut).toBe(1)
    expect(ndSummary.perQuery[1]?.distinctSqueezedOut).toBe(0)
    expect(ndSummary.perQuery[2]?.distinctSqueezedOut).toBe(0)
    expect(ndSummary.perQuery[0]?.distinctRank).toBeNull()
    expect(ndSummary.perQuery[0]?.distinctRankAt10).toBe(6)
    expect(ndSummary.perQuery[1]?.distinctRank).toBe(2)
    expect(ndSummary.perQuery[2]?.distinctRankAt10).toBeNull()
    const ndReport = formatNearDuplicateReport('unit-nd', ndSummary)
    expect(ndReport).toContain('occupancy@5=0.600')
    expect(ndReport).toContain('distinctHit@10=0.667')
    expect(ndReport).toContain('squeezedOut=0.333')
    expect(ndReport).toContain('distinct=s3-distinct@OUT(top10:6)')

    const linkQueries: RetrievalQueryCase[] = [
      {
        id: 'q-link-1',
        category: 'wiki-link',
        query: '开票引擎 VAT',
        expectedIds: ['inv', 'fx'],
        directHitIds: ['inv'],
        linkTargetIds: ['fx'],
      },
    ]
    const withLinks = new Map<string, RankedRetrievalHit[]>([
      [
        'q-link-1',
        [
          { corpusId: 'inv', score: 0.75, via: ['semantic', 'fulltext'] },
          { corpusId: 'fx', score: 0.41, via: ['link'] },
        ],
      ],
    ])
    const withoutLinks = new Map<string, RankedRetrievalHit[]>([
      ['q-link-1', [{ corpusId: 'inv', score: 0.75, via: ['semantic', 'fulltext'] }]],
    ])
    const linkSummary = evaluateWikiLinkSlice(linkQueries, withLinks, withoutLinks)
    expect(linkSummary.directTop1Rate).toBe(1)
    expect(linkSummary.directAboveLinkRate).toBe(1)
    expect(linkSummary.linkTargetReachRate).toBe(1)
    expect(linkSummary.baselineLeakCount).toBe(0)
    expect(linkSummary.completeAt5).toBe(1)

    // 负向边界：无关纯双链噪声反超直接命中应判 directAboveLink=0，且基线泄漏应被计数
    const noisyWithLinks = new Map<string, RankedRetrievalHit[]>([
      [
        'q-link-1',
        [
          { corpusId: 'noise-link', score: 0.8, via: ['link'] },
          { corpusId: 'inv', score: 0.75, via: ['semantic', 'fulltext'] },
          { corpusId: 'fx', score: 0.41, via: ['link'] },
        ],
      ],
    ])
    const leakedWithoutLinks = new Map<string, RankedRetrievalHit[]>([
      [
        'q-link-1',
        [
          { corpusId: 'inv', score: 0.75, via: ['semantic', 'fulltext'] },
          { corpusId: 'fx', score: 0.4, via: ['fulltext'] },
        ],
      ],
    ])
    const badLinkSummary = evaluateWikiLinkSlice(linkQueries, noisyWithLinks, leakedWithoutLinks)
    expect(badLinkSummary.directTop1Rate).toBe(0)
    expect(badLinkSummary.directAboveLinkRate).toBe(0)
    expect(badLinkSummary.baselineLeakCount).toBe(1)

    const sceneQueries: RetrievalQueryCase[] = [
      {
        id: 'q-sc-a',
        category: 'scene-conflict',
        query: '本地监听端口',
        expectedIds: ['port-a'],
        focus: { projects: ['alpha'] },
        conflictDistractorIds: ['port-b'],
      },
      {
        id: 'q-sc-b',
        category: 'scene-conflict',
        query: '本地监听端口',
        expectedIds: ['port-b'],
        focus: { projects: ['beta'] },
        conflictDistractorIds: ['port-a'],
      },
    ]
    const focused = new Map<string, RankedRetrievalHit[]>([
      [
        'q-sc-a',
        [
          { corpusId: 'port-a', score: 0.9 },
          { corpusId: 'port-b', score: 0.68 },
        ],
      ],
      [
        'q-sc-b',
        [
          { corpusId: 'port-b', score: 0.9 },
          { corpusId: 'port-a', score: 0.68 },
        ],
      ],
    ])
    const neutral = new Map<string, RankedRetrievalHit[]>([
      [
        '本地监听端口',
        [
          { corpusId: 'port-a', score: 0.74 },
          { corpusId: 'port-b', score: 0.73 },
        ],
      ],
    ])
    const sceneSummary = evaluateSceneConflictSlice(sceneQueries, focused, neutral)
    expect(sceneSummary.hit1).toBe(1)
    expect(sceneSummary.targetOutranksConflictRate).toBe(1)
    expect(sceneSummary.neutralPairTotal).toBe(1)
    expect(sceneSummary.neutralBothRetainedRate).toBe(1)
  })

  it('离线中英混排向量生成器与 cosineSimilarity 满足维度、归一化与词法可分性', () => {
    expect(cosineSimilarity([3, 4], [6, 8])).toBeCloseTo(1, 6)
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6)
    expect(cosineSimilarity([0, 0], [3, 4])).toBe(0)
    expect(() => cosineSimilarity([1, 2], [1, 2, 3])).toThrow(RangeError)

    const queryVec = deterministicBilingualVector('数据库连接池上限')
    const hitVec = deterministicBilingualVector(
      buildEmbeddingText({
        title: '账单服务数据库连接池配置',
        summary: '连接池上限 24',
        disclosure: null,
        envs: [],
        realms: ['work'],
        projects: ['nebulapay'],
        runtimes: [],
        content: '账单服务数据库连接池上限设为 24。',
      }),
    )
    const noiseVec = deterministicBilingualVector(
      '京都秋季赏枫行程，提前两周预约岚山小火车与苔寺参观名额。',
    )

    expect(queryVec).toHaveLength(EMBEDDING_DIMENSIONS)
    const norm = Math.sqrt(queryVec.reduce((sum, v) => sum + v * v, 0))
    expect(norm).toBeCloseTo(1, 5)
    expect(deterministicBilingualVector('数据库连接池上限')).toEqual(queryVec)
    expect(cosineSimilarity(queryVec, hitVec)).toBeGreaterThan(0.3)
    expect(cosineSimilarity(queryVec, hitVec)).toBeGreaterThan(
      cosineSimilarity(queryVec, noiseVec) + 0.25,
    )
  })
})
