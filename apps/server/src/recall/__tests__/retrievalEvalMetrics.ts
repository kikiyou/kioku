import { CreateEntryRequest, SCENE_SLUG_PATTERN } from '@kioku/contracts'

import { EMBEDDING_DIMENSIONS } from '../../db/schema'

export const CORE_RETRIEVAL_QUERY_CATEGORIES = [
  'zh-exact',
  'zh-paraphrase',
  'en-term',
  'zh-en-mixed',
  'confusable-distractor',
  'long-tail-detail',
] as const

export const EXTENDED_RETRIEVAL_QUERY_CATEGORIES = [
  'multi-answer',
  'near-duplicate',
  'wiki-link',
  'scene-conflict',
] as const

export const RETRIEVAL_QUERY_CATEGORIES = [
  ...CORE_RETRIEVAL_QUERY_CATEGORIES,
  ...EXTENDED_RETRIEVAL_QUERY_CATEGORIES,
] as const

export type CoreRetrievalQueryCategory = (typeof CORE_RETRIEVAL_QUERY_CATEGORIES)[number]
export type ExtendedRetrievalQueryCategory = (typeof EXTENDED_RETRIEVAL_QUERY_CATEGORIES)[number]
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

export interface RetrievalQueryFocus {
  envs?: string[]
  realms?: string[]
  projects?: string[]
  runtimes?: string[]
}

export interface RetrievalQueryCase {
  id: string
  category: RetrievalQueryCategory
  query: string
  expectedIds: string[]
  focus?: RetrievalQueryFocus
  nearDuplicateClusterIds?: string[]
  distinctAspectId?: string
  directHitIds?: string[]
  linkTargetIds?: string[]
  conflictDistractorIds?: string[]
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
  completeAt5: number
  missedExpectedAt5: readonly string[]
}

export interface CategoryMetricsSummary {
  total: number
  hit1: number
  hit3: number
  mrr: number
  recall5: number
  completeAt5: number
}

export interface RetrievalEvalSummary {
  total: number
  hit1: number
  hit3: number
  mrr: number
  recall5: number
  completeAt5: number
  byCategory: Record<RetrievalQueryCategory, CategoryMetricsSummary>
  perQuery: readonly QueryEvalDetail[]
  missesTop3: readonly QueryEvalDetail[]
  missesTop5: readonly QueryEvalDetail[]
}

export interface NearDuplicateQueryDetail {
  queryId: string
  query: string
  clusterSize: number
  top5Count: number
  clusterHitsAt5: number
  // 冗余占位率：Top-5 返回结果中近义簇条目的占比（top5 为空时为 0）
  clusterOccupancyAt5: number
  // 超额冗余率：保留 1 条簇代表后，其余近义重复条目占 Top-5 的比例
  excessRedundancyAt5: number
  clusterHitAt5: number
  clusterFullAt5: number
  distinctAspectId: string
  distinctRank: number | null
  distinctRankAt10: number | null
  distinctHitAt5: number
  distinctHitAt10: number
  // 因近义簇冗余占位（clusterHitsAt5 >= 2）掉出 Top-5，但在 Top-10 内仍可达
  distinctSqueezedOut: number
  top5: readonly RankedRetrievalHit[]
}

export interface NearDuplicateMetricsSummary {
  total: number
  clusterHitAt5Rate: number
  clusterOccupancyAt5: number
  excessRedundancyAt5: number
  clusterFullAt5Rate: number
  distinctHitAt5Rate: number
  distinctHitAt10Rate: number
  distinctSqueezedOutRate: number
  perQuery: readonly NearDuplicateQueryDetail[]
}

export interface WikiLinkQueryDetail {
  queryId: string
  query: string
  directHitIds: readonly string[]
  linkTargetIds: readonly string[]
  directTop1: number
  directAboveLink: number
  linkTargetReachRate: number
  baselineLeakedTargets: readonly string[]
  top5: readonly RankedRetrievalHit[]
}

export interface WikiLinkMetricsSummary {
  total: number
  hit1: number
  hit3: number
  mrr: number
  recall5: number
  completeAt5: number
  directTop1Rate: number
  directAboveLinkRate: number
  linkTargetReachRate: number
  baselineLeakCount: number
  perQuery: readonly WikiLinkQueryDetail[]
}

export interface SceneConflictQueryDetail {
  queryId: string
  query: string
  expectedIds: readonly string[]
  conflictDistractorIds: readonly string[]
  targetRank: number | null
  bestConflictRank: number | null
  targetOutranksConflict: number
  top5: readonly RankedRetrievalHit[]
}

export interface SceneConflictNeutralDetail {
  query: string
  pairIds: readonly string[]
  bothRetained: number
  missingIds: readonly string[]
  top5: readonly RankedRetrievalHit[]
}

export interface SceneConflictMetricsSummary {
  total: number
  hit1: number
  hit3: number
  mrr: number
  recall5: number
  targetOutranksConflictRate: number
  neutralPairTotal: number
  neutralBothRetainedRate: number
  perQuery: readonly SceneConflictQueryDetail[]
  neutralChecks: readonly SceneConflictNeutralDetail[]
}

export interface RetrievalThresholds {
  hit1: number
  hit3: number
  mrr: number
  recall5: number
}

function dedupeTopK(
  rankedHits: readonly RankedRetrievalHit[],
  limit: number,
): RankedRetrievalHit[] {
  const deduped: RankedRetrievalHit[] = []
  const seen = new Set<string>()
  for (const hit of rankedHits) {
    if (seen.has(hit.corpusId)) continue
    seen.add(hit.corpusId)
    deduped.push(hit)
    if (deduped.length >= limit) break
  }
  return deduped
}

function dedupeTop5(rankedHits: readonly RankedRetrievalHit[]): RankedRetrievalHit[] {
  return dedupeTopK(rankedHits, 5)
}

function hasFocusSignal(focus: RetrievalQueryFocus | undefined): boolean {
  if (!focus) return false
  return Boolean(
    focus.envs?.length || focus.realms?.length || focus.projects?.length || focus.runtimes?.length,
  )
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

  const undirectedEdges = new Map<string, Set<string>>()
  const connect = (a: string, b: string) => {
    let setA = undirectedEdges.get(a)
    if (!setA) {
      setA = new Set()
      undirectedEdges.set(a, setA)
    }
    setA.add(b)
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
      if (entryIds.has(targetId) && targetId !== entry.id) {
        connect(entry.id, targetId)
        connect(targetId, entry.id)
      }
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

    if (q.focus) {
      for (const dim of ['envs', 'realms', 'projects', 'runtimes'] as const) {
        const vals = q.focus[dim]
        for (const v of vals ?? []) {
          if (!SCENE_SLUG_PATTERN.test(v)) {
            errors.push(`查询用例 ${q.id} 的 focus.${dim} 包含非法场景标签：${v}`)
          }
        }
      }
    }

    if (q.category === 'multi-answer' && q.expectedIds.length < 2) {
      errors.push(`多答案查询 ${q.id} 至少应包含 2 个 expectedIds`)
    }

    if (q.category === 'near-duplicate') {
      const cluster = q.nearDuplicateClusterIds ?? []
      if (cluster.length < 3) {
        errors.push(`近重复查询 ${q.id} 至少应包含 3 条 nearDuplicateClusterIds`)
      }
      const seenCluster = new Set<string>()
      for (const cid of cluster) {
        if (!entryIds.has(cid)) {
          errors.push(`近重复查询 ${q.id} 引用了不存在的簇词条：${cid}`)
        }
        if (seenCluster.has(cid)) {
          errors.push(`近重复查询 ${q.id} 存在重复的簇词条：${cid}`)
        }
        seenCluster.add(cid)
      }
      if (!q.distinctAspectId || !entryIds.has(q.distinctAspectId)) {
        errors.push(`近重复查询 ${q.id} 缺少有效的 distinctAspectId`)
      } else {
        if (seenCluster.has(q.distinctAspectId)) {
          errors.push(`近重复查询 ${q.id} 的 distinctAspectId 不能属于近义簇`)
        }
        if (!seenExpected.has(q.distinctAspectId)) {
          errors.push(`近重复查询 ${q.id} 的 expectedIds 必须包含 distinctAspectId`)
        }
      }
    }

    if (q.category === 'wiki-link') {
      const directIds = q.directHitIds ?? []
      const targetIds = q.linkTargetIds ?? []
      if (!directIds.length) {
        errors.push(`双链查询 ${q.id} 缺少 directHitIds`)
      }
      if (!targetIds.length) {
        errors.push(`双链查询 ${q.id} 缺少 linkTargetIds`)
      }
      const directSet = new Set<string>()
      for (const id of directIds) {
        if (!entryIds.has(id)) {
          errors.push(`双链查询 ${q.id} 的 directHitId 不存在：${id}`)
        }
        if (directSet.has(id)) {
          errors.push(`双链查询 ${q.id} 存在重复的 directHitId：${id}`)
        }
        directSet.add(id)
        if (!seenExpected.has(id)) {
          errors.push(`双链查询 ${q.id} 的 directHitId 未包含在 expectedIds 中：${id}`)
        }
      }
      const seenTargets = new Set<string>()
      for (const id of targetIds) {
        if (!entryIds.has(id)) {
          errors.push(`双链查询 ${q.id} 的 linkTargetId 不存在：${id}`)
        }
        if (seenTargets.has(id)) {
          errors.push(`双链查询 ${q.id} 存在重复的 linkTargetId：${id}`)
        }
        seenTargets.add(id)
        if (directSet.has(id)) {
          errors.push(`双链查询 ${q.id} 的 linkTargetId 与 directHitIds 重叠：${id}`)
        }
        if (!seenExpected.has(id)) {
          errors.push(`双链查询 ${q.id} 的 linkTargetId 未包含在 expectedIds 中：${id}`)
        }
        const linkedToDirect = directIds.some((d) => undirectedEdges.get(d)?.has(id))
        if (entryIds.has(id) && directIds.length > 0 && !linkedToDirect) {
          errors.push(`双链查询 ${q.id} 的目标 ${id} 与 directHitIds 不存在一跳双链关系`)
        }
      }
    }

    if (q.category === 'scene-conflict') {
      if (!hasFocusSignal(q.focus)) {
        errors.push(`场景冲突查询 ${q.id} 必须指定非空 focus 场景信号`)
      }
      const distractors = q.conflictDistractorIds ?? []
      if (!distractors.length) {
        errors.push(`场景冲突查询 ${q.id} 缺少 conflictDistractorIds`)
      }
      const seenDistractors = new Set<string>()
      for (const id of distractors) {
        if (!entryIds.has(id)) {
          errors.push(`场景冲突查询 ${q.id} 的 conflictDistractorId 不存在：${id}`)
        }
        if (seenDistractors.has(id)) {
          errors.push(`场景冲突查询 ${q.id} 存在重复的 conflictDistractorId：${id}`)
        }
        seenDistractors.add(id)
        if (seenExpected.has(id)) {
          errors.push(`场景冲突查询 ${q.id} 的 conflictDistractorId 与 expectedIds 重叠：${id}`)
        }
      }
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

// 按 Top 5 截断计算单条查询的 Hit@1、Hit@3、RR@5、Recall@5 与完整命中（Complete@5）
export function evaluateQueryCase(
  queryCase: RetrievalQueryCase,
  rankedHits: readonly RankedRetrievalHit[],
): QueryEvalDetail {
  const expectedSet = new Set(queryCase.expectedIds)
  const deduped = dedupeTop5(rankedHits)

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
  const completeAt5 = expectedSet.size > 0 && missedExpectedAt5.length === 0 ? 1 : 0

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
    completeAt5,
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
          completeAt5: count > 0 ? subset.reduce((s, d) => s + d.completeAt5, 0) / count : 0,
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
    completeAt5: mean((d) => d.completeAt5),
    byCategory,
    perQuery,
    missesTop3: perQuery.filter((d) => d.hit3 === 0),
    missesTop5: perQuery.filter((d) => d.missedExpectedAt5.length > 0),
  }
}

// 近重复切片冗余与挤出度量：计算 Top-5 近义簇占位率、超额冗余率、簇占满率与不同侧面挤出率
export function evaluateNearDuplicateSlice(
  queries: readonly RetrievalQueryCase[],
  resultsByQueryId: ReadonlyMap<string, readonly RankedRetrievalHit[]>,
): NearDuplicateMetricsSummary {
  const ndQueries = queries.filter((q) => q.category === 'near-duplicate')
  const perQuery: NearDuplicateQueryDetail[] = ndQueries.map((q) => {
    const clusterSet = new Set(q.nearDuplicateClusterIds ?? [])
    const distinctAspectId = q.distinctAspectId ?? q.expectedIds[0] ?? ''
    const top10 = dedupeTopK(resultsByQueryId.get(q.id) ?? [], 10)
    const top5 = top10.slice(0, 5)

    let clusterHitsAt5 = 0
    let distinctRank: number | null = null
    let distinctRankAt10: number | null = null
    for (let i = 0; i < top10.length; i++) {
      const id = top10[i]!.corpusId
      if (i < 5 && clusterSet.has(id)) clusterHitsAt5 += 1
      if (id === distinctAspectId && distinctRankAt10 === null) {
        distinctRankAt10 = i + 1
        if (i < 5) distinctRank = i + 1
      }
    }

    const denom = top5.length
    const clusterOccupancyAt5 = denom > 0 ? clusterHitsAt5 / denom : 0
    const excessRedundancyAt5 = denom > 0 ? Math.max(0, clusterHitsAt5 - 1) / denom : 0
    const clusterHitAt5 = clusterHitsAt5 > 0 ? 1 : 0
    const clusterFullAt5 = top5.length >= 5 && clusterHitsAt5 >= 5 ? 1 : 0
    const distinctHitAt5 = distinctRank !== null ? 1 : 0
    const distinctHitAt10 = distinctRankAt10 !== null ? 1 : 0
    const distinctSqueezedOut =
      distinctHitAt5 === 0 && distinctHitAt10 === 1 && clusterHitsAt5 >= 2 ? 1 : 0

    return {
      queryId: q.id,
      query: q.query,
      clusterSize: clusterSet.size,
      top5Count: top5.length,
      clusterHitsAt5,
      clusterOccupancyAt5,
      excessRedundancyAt5,
      clusterHitAt5,
      clusterFullAt5,
      distinctAspectId,
      distinctRank,
      distinctRankAt10,
      distinctHitAt5,
      distinctHitAt10,
      distinctSqueezedOut,
      top5,
    }
  })

  const total = perQuery.length
  const mean = (pick: (d: NearDuplicateQueryDetail) => number) =>
    total > 0 ? perQuery.reduce((sum, item) => sum + pick(item), 0) / total : 0

  return {
    total,
    clusterHitAt5Rate: mean((d) => d.clusterHitAt5),
    clusterOccupancyAt5: mean((d) => d.clusterOccupancyAt5),
    excessRedundancyAt5: mean((d) => d.excessRedundancyAt5),
    clusterFullAt5Rate: mean((d) => d.clusterFullAt5),
    distinctHitAt5Rate: mean((d) => d.distinctHitAt5),
    distinctHitAt10Rate: mean((d) => d.distinctHitAt10),
    distinctSqueezedOutRate: mean((d) => d.distinctSqueezedOut),
    perQuery,
  }
}

// 双链切片度量：核验链接目标可达性与扩散不淹没直接命中（支持对照 includeLinks=false 基线）
export function evaluateWikiLinkSlice(
  queries: readonly RetrievalQueryCase[],
  withLinksByQueryId: ReadonlyMap<string, readonly RankedRetrievalHit[]>,
  withoutLinksByQueryId?: ReadonlyMap<string, readonly RankedRetrievalHit[]>,
): WikiLinkMetricsSummary {
  const linkQueries = queries.filter((q) => q.category === 'wiki-link')
  const base = evaluateRetrievalRun(linkQueries, withLinksByQueryId)

  const perQuery: WikiLinkQueryDetail[] = linkQueries.map((q) => {
    const directIds = q.directHitIds ?? []
    const targetIds = q.linkTargetIds ?? []
    const directSet = new Set(directIds)
    const targetSet = new Set(targetIds)
    const top5 = dedupeTop5(withLinksByQueryId.get(q.id) ?? [])

    const directTop1 = top5[0] && directSet.has(top5[0].corpusId) ? 1 : 0
    let maxDirectRank = 0
    let directMatchedCount = 0
    let minLinkDiffusedRank = Number.POSITIVE_INFINITY
    let reachedTargets = 0

    for (let i = 0; i < top5.length; i++) {
      const hit = top5[i]!
      const rank = i + 1
      const isDirect = directSet.has(hit.corpusId)
      if (isDirect) {
        directMatchedCount += 1
        if (rank > maxDirectRank) maxDirectRank = rank
      }
      const isLinkOnly = Boolean(hit.via?.length) && hit.via!.every((source) => source === 'link')
      if (targetSet.has(hit.corpusId)) {
        if (hit.via?.includes('link')) reachedTargets += 1
        if (rank < minLinkDiffusedRank) minLinkDiffusedRank = rank
      } else if (!isDirect && isLinkOnly && rank < minLinkDiffusedRank) {
        minLinkDiffusedRank = rank
      }
    }

    const directAboveLink =
      directMatchedCount === directSet.size &&
      directMatchedCount > 0 &&
      maxDirectRank < minLinkDiffusedRank
        ? 1
        : 0
    const linkTargetReachRate = targetSet.size > 0 ? reachedTargets / targetSet.size : 0

    const baselineTop5 = withoutLinksByQueryId
      ? dedupeTop5(withoutLinksByQueryId.get(q.id) ?? [])
      : []
    const baselineIds = new Set(baselineTop5.map((h) => h.corpusId))
    const baselineLeakedTargets = [...targetSet].filter((id) => baselineIds.has(id))

    return {
      queryId: q.id,
      query: q.query,
      directHitIds: directIds,
      linkTargetIds: targetIds,
      directTop1,
      directAboveLink,
      linkTargetReachRate,
      baselineLeakedTargets,
      top5,
    }
  })

  const total = perQuery.length
  const mean = (pick: (d: WikiLinkQueryDetail) => number) =>
    total > 0 ? perQuery.reduce((sum, item) => sum + pick(item), 0) / total : 0

  return {
    total,
    hit1: base.hit1,
    hit3: base.hit3,
    mrr: base.mrr,
    recall5: base.recall5,
    completeAt5: base.completeAt5,
    directTop1Rate: mean((d) => d.directTop1),
    directAboveLinkRate: mean((d) => d.directAboveLink),
    linkTargetReachRate: mean((d) => d.linkTargetReachRate),
    baselineLeakCount: perQuery.reduce((sum, d) => sum + d.baselineLeakedTargets.length, 0),
    perQuery,
  }
}

// 场景冲突切片度量：有信号时目标压过冲突条目，无信号时同查询成对条目均不被误伤
export function evaluateSceneConflictSlice(
  queries: readonly RetrievalQueryCase[],
  focusedResultsByQueryId: ReadonlyMap<string, readonly RankedRetrievalHit[]>,
  neutralResultsByQueryText?: ReadonlyMap<string, readonly RankedRetrievalHit[]>,
): SceneConflictMetricsSummary {
  const sceneQueries = queries.filter((q) => q.category === 'scene-conflict')
  const base = evaluateRetrievalRun(sceneQueries, focusedResultsByQueryId)

  const perQuery: SceneConflictQueryDetail[] = sceneQueries.map((q) => {
    const expectedSet = new Set(q.expectedIds)
    const conflictSet = new Set(q.conflictDistractorIds ?? [])
    const top5 = dedupeTop5(focusedResultsByQueryId.get(q.id) ?? [])

    let targetRank: number | null = null
    let bestConflictRank: number | null = null
    for (let i = 0; i < top5.length; i++) {
      const id = top5[i]!.corpusId
      if (expectedSet.has(id) && targetRank === null) targetRank = i + 1
      if (conflictSet.has(id) && bestConflictRank === null) bestConflictRank = i + 1
    }

    const targetOutranksConflict =
      targetRank !== null && (bestConflictRank === null || targetRank < bestConflictRank) ? 1 : 0

    return {
      queryId: q.id,
      query: q.query,
      expectedIds: q.expectedIds,
      conflictDistractorIds: q.conflictDistractorIds ?? [],
      targetRank,
      bestConflictRank,
      targetOutranksConflict,
      top5,
    }
  })

  const neutralChecks: SceneConflictNeutralDetail[] = []
  if (neutralResultsByQueryText) {
    const pairIdsByQuery = new Map<string, Set<string>>()
    for (const q of sceneQueries) {
      let set = pairIdsByQuery.get(q.query)
      if (!set) {
        set = new Set<string>()
        pairIdsByQuery.set(q.query, set)
      }
      for (const id of q.expectedIds) set.add(id)
      for (const id of q.conflictDistractorIds ?? []) set.add(id)
    }

    for (const [queryText, idSet] of pairIdsByQuery.entries()) {
      const pairIds = [...idSet]
      const top5 = dedupeTop5(neutralResultsByQueryText.get(queryText) ?? [])
      const hitIds = new Set(top5.map((h) => h.corpusId))
      const missingIds = pairIds.filter((id) => !hitIds.has(id))
      neutralChecks.push({
        query: queryText,
        pairIds,
        bothRetained: missingIds.length === 0 && pairIds.length >= 2 ? 1 : 0,
        missingIds,
        top5,
      })
    }
  }

  const total = perQuery.length
  const targetOutranksConflictRate =
    total > 0 ? perQuery.reduce((sum, d) => sum + d.targetOutranksConflict, 0) / total : 0
  const neutralPairTotal = neutralChecks.length
  const neutralBothRetainedRate =
    neutralPairTotal > 0
      ? neutralChecks.reduce((sum, d) => sum + d.bothRetained, 0) / neutralPairTotal
      : 0

  return {
    total,
    hit1: base.hit1,
    hit3: base.hit3,
    mrr: base.mrr,
    recall5: base.recall5,
    targetOutranksConflictRate,
    neutralPairTotal,
    neutralBothRetainedRate,
    perQuery,
    neutralChecks,
  }
}

function floorWithMargin(value: number, margin = 0.05): number {
  return Math.max(0, Math.floor((value - margin) * 100 + 1e-9) / 100)
}

export function formatEvalReport(label: string, summary: RetrievalEvalSummary): string {
  const lines: string[] = [
    `[retrieval-eval:${label}] queries=${summary.total} Hit@1=${summary.hit1.toFixed(3)} Hit@3=${summary.hit3.toFixed(3)} MRR@5=${summary.mrr.toFixed(3)} Recall@5=${summary.recall5.toFixed(3)} Complete@5=${summary.completeAt5.toFixed(3)} miss@3=${summary.missesTop3.length} miss@5=${summary.missesTop5.length}`,
  ]
  for (const category of RETRIEVAL_QUERY_CATEGORIES) {
    const cat = summary.byCategory[category]
    if (cat.total === 0) continue
    lines.push(
      `  - ${category.padEnd(21)} n=${String(cat.total).padStart(2)} Hit@1=${cat.hit1.toFixed(3)} Hit@3=${cat.hit3.toFixed(3)} MRR@5=${cat.mrr.toFixed(3)} Recall@5=${cat.recall5.toFixed(3)} Complete@5=${cat.completeAt5.toFixed(3)}`,
    )
  }
  lines.push(
    `  suggested floors (baseline - 0.05): hit1=${floorWithMargin(summary.hit1).toFixed(2)} hit3=${floorWithMargin(summary.hit3).toFixed(2)} mrr=${floorWithMargin(summary.mrr).toFixed(2)} recall5=${floorWithMargin(summary.recall5).toFixed(2)} completeAt5=${floorWithMargin(summary.completeAt5).toFixed(2)}`,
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

export function formatNearDuplicateReport(
  label: string,
  summary: NearDuplicateMetricsSummary,
): string {
  const lines: string[] = [
    `[near-duplicate:${label}] n=${summary.total} clusterHit@5=${summary.clusterHitAt5Rate.toFixed(3)} occupancy@5=${summary.clusterOccupancyAt5.toFixed(3)} excessRedundancy@5=${summary.excessRedundancyAt5.toFixed(3)} clusterFull@5=${summary.clusterFullAt5Rate.toFixed(3)} distinctHit@5=${summary.distinctHitAt5Rate.toFixed(3)} distinctHit@10=${summary.distinctHitAt10Rate.toFixed(3)} squeezedOut=${summary.distinctSqueezedOutRate.toFixed(3)}`,
  ]
  for (const d of summary.perQuery) {
    const got =
      d.top5.map((hit, idx) => `${idx + 1}:${hit.corpusId}(${hit.score.toFixed(3)})`).join(', ') ||
      'none'
    const rankLabel =
      d.distinctRank !== null
        ? `@${d.distinctRank}`
        : d.distinctRankAt10 !== null
          ? `@OUT(top10:${d.distinctRankAt10})`
          : '@OUT'
    lines.push(
      `  - ${d.queryId} cluster=${d.clusterHitsAt5}/${d.top5Count}(${d.clusterOccupancyAt5.toFixed(2)}) distinct=${d.distinctAspectId}${rankLabel} top5=[${got}]`,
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
