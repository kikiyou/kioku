import { CreateEntryRequest } from '@kioku/contracts'

import { EMBEDDING_DIMENSIONS } from '../../db/schema'

export const RETRIEVAL_QUERY_CATEGORIES = [
  'zh-exact',
  'zh-paraphrase',
  'en-term',
  'zh-en-mixed',
  'confusable-distractor',
  'long-tail-detail',
] as const

export type RetrievalQueryCategory = (typeof RETRIEVAL_QUERY_CATEGORIES)[number]

const VALID_QUERY_CATEGORIES = new Set<string>(RETRIEVAL_QUERY_CATEGORIES)

export interface RetrievalCorpusEntry {
  id: string
  title: string
  summary?: string
  content: string
  disclosure?: string
  isPinned?: boolean
  envs?: string[]
  realms?: string[]
  projects?: string[]
  runtimes?: string[]
  topics?: string[]
  links?: string[]
}

export interface RetrievalQueryCase {
  id: string
  category: RetrievalQueryCategory
  query: string
  expectedIds: string[]
}

export interface OffTopicQueryCase {
  id: string
  query: string
}

export interface RetrievalEvalCorpus {
  entries: RetrievalCorpusEntry[]
  queries: RetrievalQueryCase[]
  offTopicQueries: OffTopicQueryCase[]
}

export interface RankedRetrievalHit {
  corpusId: string
  shortId?: string
  score: number
  via?: readonly string[]
}

export interface QueryEvalDetail {
  queryId: string
  category: RetrievalQueryCategory
  query: string
  expectedIds: readonly string[]
  top5: readonly RankedRetrievalHit[]
  firstHitRank: number | null
  hit1: number
  hit3: number
  rr: number
  recall5: number
  missedExpectedAt5: readonly string[]
}

export interface CategoryMetricsSummary {
  total: number
  hit1: number
  hit3: number
  mrr: number
  recall5: number
}

export interface RetrievalEvalSummary {
  total: number
  hit1: number
  hit3: number
  mrr: number
  recall5: number
  byCategory: Record<RetrievalQueryCategory, CategoryMetricsSummary>
  perQuery: readonly QueryEvalDetail[]
  missesTop3: readonly QueryEvalDetail[]
  missesTop5: readonly QueryEvalDetail[]
}

export interface RetrievalThresholds {
  hit1: number
  hit3: number
  mrr: number
  recall5: number
}

export function validateRetrievalCorpus(corpus: RetrievalEvalCorpus): string[] {
  const errors: string[] = []
  const entryIds = new Set<string>()

  for (const entry of corpus.entries) {
    if (!entry.id.trim()) {
      errors.push('存在空 id 的语料词条')
      continue
    }
    if (entryIds.has(entry.id)) {
      errors.push(`语料词条 id 重复：${entry.id}`)
    }
    entryIds.add(entry.id)

    if (typeof entry.title !== 'string' || !entry.title.trim()) {
      errors.push(`语料词条 ${entry.id} 缺少 title`)
    }

    const parsed = CreateEntryRequest.safeParse({
      title: entry.title,
      summary: entry.summary,
      content: entry.content,
      disclosure: entry.disclosure,
      isPinned: entry.isPinned ?? false,
      envs: entry.envs ?? [],
      realms: entry.realms,
      projects: entry.projects ?? [],
      runtimes: entry.runtimes ?? [],
      topics: entry.topics ?? [],
    })
    if (!parsed.success) {
      errors.push(`词条 ${entry.id} 不符合 CreateEntryRequest 契约：${parsed.error.message}`)
    }
  }

  for (const entry of corpus.entries) {
    const seenLinks = new Set<string>()
    for (const targetId of entry.links ?? []) {
      if (!entryIds.has(targetId)) {
        errors.push(`词条 ${entry.id} 的双链目标不存在：${targetId}`)
      }
      if (targetId === entry.id) {
        errors.push(`词条 ${entry.id} 存在指向自身的双链`)
      }
      if (seenLinks.has(targetId)) {
        errors.push(`词条 ${entry.id} 存在重复双链目标：${targetId}`)
      }
      seenLinks.add(targetId)
    }
  }

  const queryIds = new Set<string>()
  const categorySet = new Set<string>()
  for (const q of corpus.queries) {
    if (!q.id.trim()) {
      errors.push('存在空 id 的查询用例')
      continue
    }
    if (queryIds.has(q.id)) {
      errors.push(`查询用例 id 重复：${q.id}`)
    }
    queryIds.add(q.id)

    if (!VALID_QUERY_CATEGORIES.has(q.category)) {
      errors.push(`查询用例 ${q.id} 类别非法：${String(q.category)}`)
    } else {
      categorySet.add(q.category)
    }

    if (!q.query.trim()) {
      errors.push(`查询用例 ${q.id} 查询串为空`)
    }
    if (!q.expectedIds.length) {
      errors.push(`查询用例 ${q.id} 缺少 expectedIds`)
    }
    const seenExpected = new Set<string>()
    for (const expectedId of q.expectedIds) {
      if (!entryIds.has(expectedId)) {
        errors.push(`查询用例 ${q.id} 引用了不存在的期望词条：${expectedId}`)
      }
      if (seenExpected.has(expectedId)) {
        errors.push(`查询用例 ${q.id} 存在重复的 expectedId：${expectedId}`)
      }
      seenExpected.add(expectedId)
    }
  }

  for (const cat of RETRIEVAL_QUERY_CATEGORIES) {
    if (!categorySet.has(cat)) {
      errors.push(`语料查询缺少必需类别：${cat}`)
    }
  }

  if (!corpus.offTopicQueries.length) {
    errors.push('语料缺少无关静音查询（offTopicQueries）')
  }
  for (const q of corpus.offTopicQueries) {
    if (!q.id.trim()) {
      errors.push('存在空 id 的静音查询用例')
      continue
    }
    if (queryIds.has(q.id)) {
      errors.push(`静音查询用例 id 重复：${q.id}`)
    }
    queryIds.add(q.id)
    if (!q.query.trim()) {
      errors.push(`静音查询用例 ${q.id} 查询串为空`)
    }
  }

  return errors
}

// 按 Top 5 截断计算单条查询的 Hit@1、Hit@3、RR@5 与 Recall@5
export function evaluateQueryCase(
  queryCase: RetrievalQueryCase,
  rankedHits: readonly RankedRetrievalHit[],
): QueryEvalDetail {
  const expectedSet = new Set(queryCase.expectedIds)
  const deduped: RankedRetrievalHit[] = []
  const seen = new Set<string>()
  for (const hit of rankedHits) {
    if (seen.has(hit.corpusId)) continue
    seen.add(hit.corpusId)
    deduped.push(hit)
    if (deduped.length >= 5) break
  }

  let firstHitRank: number | null = null
  const matchedAt5 = new Set<string>()
  for (let i = 0; i < deduped.length; i++) {
    const id = deduped[i]!.corpusId
    if (expectedSet.has(id)) {
      matchedAt5.add(id)
      if (firstHitRank === null) firstHitRank = i + 1
    }
  }

  const hit1 = firstHitRank === 1 ? 1 : 0
  const hit3 = firstHitRank !== null && firstHitRank <= 3 ? 1 : 0
  const rr = firstHitRank !== null ? 1 / firstHitRank : 0
  const recall5 = expectedSet.size > 0 ? matchedAt5.size / expectedSet.size : 0
  const missedExpectedAt5 = [...expectedSet].filter((id) => !matchedAt5.has(id))

  return {
    queryId: queryCase.id,
    category: queryCase.category,
    query: queryCase.query,
    expectedIds: queryCase.expectedIds,
    top5: deduped,
    firstHitRank,
    hit1,
    hit3,
    rr,
    recall5,
    missedExpectedAt5,
  }
}

export function evaluateRetrievalRun(
  queries: readonly RetrievalQueryCase[],
  resultsByQueryId: ReadonlyMap<string, readonly RankedRetrievalHit[]>,
): RetrievalEvalSummary {
  const perQuery = queries.map((q) => evaluateQueryCase(q, resultsByQueryId.get(q.id) ?? []))
  const total = perQuery.length
  const mean = (pick: (d: QueryEvalDetail) => number) =>
    total > 0 ? perQuery.reduce((sum, item) => sum + pick(item), 0) / total : 0

  const byCategory = Object.fromEntries(
    RETRIEVAL_QUERY_CATEGORIES.map((category) => {
      const subset = perQuery.filter((item) => item.category === category)
      const count = subset.length
      return [
        category,
        {
          total: count,
          hit1: count > 0 ? subset.reduce((s, d) => s + d.hit1, 0) / count : 0,
          hit3: count > 0 ? subset.reduce((s, d) => s + d.hit3, 0) / count : 0,
          mrr: count > 0 ? subset.reduce((s, d) => s + d.rr, 0) / count : 0,
          recall5: count > 0 ? subset.reduce((s, d) => s + d.recall5, 0) / count : 0,
        },
      ]
    }),
  ) as Record<RetrievalQueryCategory, CategoryMetricsSummary>

  return {
    total,
    hit1: mean((d) => d.hit1),
    hit3: mean((d) => d.hit3),
    mrr: mean((d) => d.rr),
    recall5: mean((d) => d.recall5),
    byCategory,
    perQuery,
    missesTop3: perQuery.filter((d) => d.hit3 === 0),
    missesTop5: perQuery.filter((d) => d.missedExpectedAt5.length > 0),
  }
}

function floorWithMargin(value: number, margin = 0.05): number {
  return Math.max(0, Math.floor((value - margin) * 100 + 1e-9) / 100)
}

export function formatEvalReport(label: string, summary: RetrievalEvalSummary): string {
  const lines: string[] = [
    `[retrieval-eval:${label}] queries=${summary.total} Hit@1=${summary.hit1.toFixed(3)} Hit@3=${summary.hit3.toFixed(3)} MRR@5=${summary.mrr.toFixed(3)} Recall@5=${summary.recall5.toFixed(3)} miss@3=${summary.missesTop3.length} miss@5=${summary.missesTop5.length}`,
  ]
  for (const category of RETRIEVAL_QUERY_CATEGORIES) {
    const cat = summary.byCategory[category]
    lines.push(
      `  - ${category.padEnd(21)} n=${String(cat.total).padStart(2)} Hit@1=${cat.hit1.toFixed(3)} Hit@3=${cat.hit3.toFixed(3)} MRR@5=${cat.mrr.toFixed(3)} Recall@5=${cat.recall5.toFixed(3)}`,
    )
  }
  lines.push(
    `  suggested floors (baseline - 0.05): hit1=${floorWithMargin(summary.hit1).toFixed(2)} hit3=${floorWithMargin(summary.hit3).toFixed(2)} mrr=${floorWithMargin(summary.mrr).toFixed(2)} recall5=${floorWithMargin(summary.recall5).toFixed(2)}`,
  )
  for (const miss of summary.missesTop3) {
    const got =
      miss.top5
        .map((hit, idx) => `${idx + 1}:${hit.corpusId}(${hit.score.toFixed(3)})`)
        .join(', ') || 'none'
    lines.push(
      `  miss@3 [${miss.category}] ${miss.queryId} "${miss.query}" expected=[${miss.expectedIds.join(', ')}] rank=${miss.firstHitRank ?? 'none'} top5=[${got}]`,
    )
  }
  for (const miss of summary.missesTop5) {
    if (miss.hit3 === 0) continue
    const got =
      miss.top5
        .map((hit, idx) => `${idx + 1}:${hit.corpusId}(${hit.score.toFixed(3)})`)
        .join(', ') || 'none'
    lines.push(
      `  partial@5 [${miss.category}] ${miss.queryId} "${miss.query}" missed=[${miss.missedExpectedAt5.join(', ')}] top5=[${got}]`,
    )
  }
  return lines.join('\n')
}

function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

// 面向中英混排的离线确定性签名哈希向量：提取英文词元、拆分词元及中文单字/双字切片，用于集成测试驱动 pgvector 混合召回路径
export function deterministicBilingualVector(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  const lower = text.toLowerCase()

  const addFeature = (feature: string, weight: number) => {
    const bucket = fnv1a32(feature, 0x811c9dc5) % EMBEDDING_DIMENSIONS
    const sign = (fnv1a32(feature, 0x9e3779b1) & 1) === 0 ? 1 : -1
    vec[bucket] = (vec[bucket] ?? 0) + sign * weight
  }

  const asciiTokens = lower.match(/[a-z0-9][a-z0-9._:/-]*/g) ?? []
  for (const token of asciiTokens) {
    addFeature(`en:${token}`, 1.5)
    const parts = token.split(/[._:/-]+/).filter((part) => part.length >= 2)
    if (parts.length > 1) {
      for (const part of parts) {
        addFeature(`enp:${part}`, 1.0)
      }
    }
  }

  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/gu) ?? []
  for (const run of cjkRuns) {
    const chars = [...run]
    for (let i = 0; i < chars.length; i++) {
      addFeature(`zh1:${chars[i]}`, 0.4)
      if (i + 1 < chars.length) {
        addFeature(`zh2:${chars[i]}${chars[i + 1]}`, 1.5)
      }
    }
  }

  let normSq = 0
  for (const v of vec) normSq += v * v
  if (normSq === 0) {
    vec[0] = 1
    return vec
  }
  const invNorm = 1 / Math.sqrt(normSq)
  return vec.map((v) => v * invNorm)
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) {
    throw new RangeError(`向量维度不一致：${a.length} !== ${b.length}`)
  }
  let dot = 0
  let normASq = 0
  let normBSq = 0
  for (let i = 0; i < a.length; i++) {
    const av = a[i] ?? 0
    const bv = b[i] ?? 0
    dot += av * bv
    normASq += av * av
    normBSq += bv * bv
  }
  if (normASq === 0 || normBSq === 0) return 0
  return dot / (Math.sqrt(normASq) * Math.sqrt(normBSq))
}
