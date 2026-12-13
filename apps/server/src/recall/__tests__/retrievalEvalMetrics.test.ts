import { describe, expect, it } from 'vitest'

import { EMBEDDING_DIMENSIONS } from '../../db/schema'
import { buildEmbeddingText } from '../../embedding/text'
import { anyTermQuery, computeSceneDelta, normalizeQuery, searchTerms } from '../recall'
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
} from './retrievalEvalMetrics'

const corpus = rawCorpus as RetrievalEvalCorpus

describe('检索回归评测语料与指标计算（纯逻辑）', () => {
  it('语料规模、类别覆盖、契约合法性与隐私占位约束均符合规范', () => {
    expect(validateRetrievalCorpus(corpus)).toEqual([])
    expect(corpus.entries.length).toBeGreaterThanOrEqual(40)
    expect(corpus.queries.length).toBeGreaterThanOrEqual(30)

    for (const category of RETRIEVAL_QUERY_CATEGORIES) {
      const count = corpus.queries.filter((q) => q.category === category).length
      expect(count, `类别 ${category} 至少应含 5 条查询`).toBeGreaterThanOrEqual(5)
    }

    // 确认至少包含一条多期望查询，确保 Recall@5 与 Hit@5 有真实区分
    expect(corpus.queries.some((q) => q.expectedIds.length > 1)).toBe(true)

    // 严禁在公开评测语料中出现真实密钥前缀或私有部署域名
    const serialized = JSON.stringify(corpus)
    expect(serialized).not.toMatch(
      /\b(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b/,
    )
    expect(serialized).not.toMatch(/@(?!example\.(?:com|org))[a-z0-9.-]+\.[a-z]{2,}/i)
  })

  it('精确计算 Hit@1、Hit@3、MRR、Recall@5 并逐查询定位 miss 明细', () => {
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
    expect(report).toContain('Recall@5=0.875')
    expect(report).toContain('miss@3 [zh-paraphrase] q-rank-fourth')
    expect(report).toContain('partial@5 [long-tail-detail] q-multi-partial')
  })

  it('离线中英混排向量生成器满足维度、单位范数与中英文语义可分性', () => {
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

  it('语料可无缝通过 recall 纯函数链路与离线向量余弦冒烟评估', () => {
    // 校验每条语料均可经 buildEmbeddingText 生成非空向量文本，且每条查询经 normalizeQuery / anyTermQuery 处理正常
    const embeddedEntries = corpus.entries.map((entry) => {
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
      expect(text.length).toBeGreaterThan(0)
      return { id: entry.id, vector: deterministicBilingualVector(text) }
    })

    const deltaMatch = computeSceneDelta(
      { envs: ['mac'], realms: ['work'], projects: ['nebulapay'], runtimes: [] },
      { envs: ['mac'], realms: ['work'], projects: ['nebulapay'], runtimes: [] },
    )
    expect(deltaMatch.delta).toBeCloseTo(0.25, 6)

    const resultsByQueryId = new Map<string, RankedRetrievalHit[]>()
    for (const q of corpus.queries) {
      const normalized = normalizeQuery(q.query)
      expect(normalized.length).toBeGreaterThan(0)
      const lexemes = normalized.split(/\s+/).filter(Boolean)
      expect(anyTermQuery(searchTerms(lexemes)).length).toBeGreaterThan(0)

      const qVec = deterministicBilingualVector(normalized)
      const ranked = embeddedEntries
        .map((item) => ({
          corpusId: item.id,
          score: Math.max(0, Number(cosineSimilarity(qVec, item.vector).toFixed(4))),
          via: ['semantic-smoke'] as const,
        }))
        .sort((a, b) => b.score - a.score || a.corpusId.localeCompare(b.corpusId))
        .slice(0, 5)
      resultsByQueryId.set(q.id, ranked)
    }

    const summary = evaluateRetrievalRun(corpus.queries, resultsByQueryId)
    console.log(formatEvalReport('offline-vector-smoke', summary))
    // 离线向量余弦冒烟实测基线：Hit@1=0.938 Hit@3=0.938 MRR=0.945 Recall@5=0.969（门禁留约 0.05 余量）
    expect(summary.total).toBe(corpus.queries.length)
    expect(summary.hit1).toBeGreaterThanOrEqual(0.88)
    expect(summary.hit3).toBeGreaterThanOrEqual(0.88)
    expect(summary.mrr).toBeGreaterThanOrEqual(0.89)
    expect(summary.recall5).toBeGreaterThanOrEqual(0.91)
  })
})
