import { describe, expect, it } from 'vitest'

import { EMBEDDING_DIMENSIONS } from '../../db/schema'
import { buildEmbeddingText } from '../../embedding/text'
import { normalizeQuery } from '../recall'
import rawCorpus from './fixtures/retrievalEvalCorpus.json'
import {
  cosineSimilarity,
  deterministicBilingualVector,
  evaluateQueryCase,
  evaluateRetrievalRun,
  formatEvalReport,
  RETRIEVAL_QUERY_CATEGORIES,
  validateRetrievalCorpus,
  type RankedRetrievalHit,
  type RetrievalEvalCorpus,
  type RetrievalQueryCategory,
} from './retrievalEvalMetrics'

const corpus = rawCorpus as RetrievalEvalCorpus

describe('检索回归评测语料与指标计算（纯逻辑）', () => {
  it('语料规模、类别覆盖、契约合法性与隐私占位约束均符合规范', () => {
    expect(validateRetrievalCorpus(corpus)).toEqual([])
    expect(corpus.entries.length).toBeGreaterThanOrEqual(40)
    expect(corpus.queries.length).toBeGreaterThanOrEqual(30)
    expect(corpus.offTopicQueries.length).toBeGreaterThanOrEqual(5)

    for (const category of RETRIEVAL_QUERY_CATEGORIES) {
      const count = corpus.queries.filter((q) => q.category === category).length
      expect(count, `类别 ${category} 至少应含 5 条查询`).toBeGreaterThanOrEqual(5)
    }

    // 确认至少包含一条多期望查询，确保 Recall@5 与 Hit@5 有真实区分
    expect(corpus.queries.some((q) => q.expectedIds.length > 1)).toBe(true)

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

  it('validateRetrievalCorpus 拦截缺失标题、非法类别、重复期望、重复双链与缺失静音查询', () => {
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
      ],
      queries: [
        {
          id: 'q-bad-cat',
          category: 'zh-excat' as RetrievalQueryCategory,
          query: '甲',
          expectedIds: ['e-1', 'e-1'],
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
    expect(errors.some((e) => e.includes('offTopicQueries'))).toBe(true)
  })

  it('精确计算 Hit@1、Hit@3、MRR@5、Recall@5 并逐查询定位 miss 明细', () => {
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
        category: 'long-tail-detail' as const,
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
    expect(single.missedExpectedAt5).toEqual(['entry-epsilon'])

    // 验证 Top-5 截断边界：排在第 6 位的期望词条不计入 MRR@5 与 Recall@5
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
    expect(rankSixth.missedExpectedAt5).toEqual(['entry-alpha'])

    const summary = evaluateRetrievalRun(queries, results)
    expect(summary.total).toBe(4)
    expect(summary.hit1).toBeCloseTo(1 / 4, 6)
    expect(summary.hit3).toBeCloseTo(3 / 4, 6)
    expect(summary.mrr).toBeCloseTo((1 + 1 / 3 + 1 / 4 + 1 / 2) / 4, 6)
    expect(summary.recall5).toBeCloseTo((1 + 1 + 1 + 0.5) / 4, 6)
    expect(summary.missesTop3.map((m) => m.queryId)).toEqual(['q-rank-fourth'])
    expect(summary.missesTop5.map((m) => m.queryId)).toEqual(['q-multi-partial'])

    const report = formatEvalReport('unit-demo', summary)
    expect(report).toContain('Hit@1=0.250')
    expect(report).toContain('Hit@3=0.750')
    expect(report).toContain('MRR@5=0.521')
    expect(report).toContain('Recall@5=0.875')
    // 建议下限向下取整（0.5208 - 0.05 = 0.4708 -> 0.47，0.875 - 0.05 = 0.825 -> 0.82）
    expect(report).toContain('mrr=0.47')
    expect(report).toContain('recall5=0.82')
    expect(report).toContain('miss@3 [zh-paraphrase] q-rank-fourth')
    expect(report).toContain('partial@5 [long-tail-detail] q-multi-partial')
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
