import { UpdateEntryRequest } from '@kioku/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { SceneFocus } from '../../access/scope'
import type { Database } from '../../db/client'
import { embedEntryIds } from '../../embedding/worker'
import { EntryService } from '../../memory/service'
import {
  entryInput,
  openTestDatabase,
  saveTestModelEndpoint,
  testDatabaseUrl,
  testMasterKey,
} from '../../testing/db'
import { startFakeOpenAi, type FakeOpenAiServer } from '../../testing/fakeOpenAi'
import { recallEntries } from '../recall'
import rawCorpus from './fixtures/retrievalEvalCorpus.json'
import {
  CORE_RETRIEVAL_QUERY_CATEGORIES,
  deterministicBilingualVector,
  evaluateNearDuplicateSlice,
  evaluateRetrievalRun,
  evaluateSceneConflictSlice,
  evaluateWikiLinkSlice,
  formatEvalReport,
  formatNearDuplicateReport,
  validateRetrievalCorpus,
  type RankedRetrievalHit,
  type RetrievalEvalCorpus,
  type RetrievalQueryCase,
  type RetrievalQueryFocus,
  type RetrievalThresholds,
} from './retrievalEvalMetrics'

const corpus = rawCorpus as RetrievalEvalCorpus
const CORE_CATEGORY_SET = new Set<string>(CORE_RETRIEVAL_QUERY_CATEGORIES)
const coreQueries = corpus.queries.filter((q) => CORE_CATEGORY_SET.has(q.category))
const multiAnswerQueries = corpus.queries.filter((q) => q.category === 'multi-answer')
const nearDuplicateQueries = corpus.queries.filter((q) => q.category === 'near-duplicate')
const wikiLinkQueries = corpus.queries.filter((q) => q.category === 'wiki-link')
const sceneConflictQueries = corpus.queries.filter((q) => q.category === 'scene-conflict')

const NEUTRAL_FOCUS: SceneFocus = { envs: [], realms: [], projects: [], runtimes: [] }
// 带强场景加分（work + nebulapay，最高 +0.25）的焦点，用于验证无关查询被 RELEVANCE_FLOOR 拦截
const BOOSTED_WORK_FOCUS: SceneFocus = {
  envs: [],
  realms: ['work'],
  projects: ['nebulapay'],
  runtimes: [],
}
const EVAL_LIMIT = 5
const NEAR_DUPLICATE_LIMIT = 10
const EVAL_TIMEOUT_MS = 45_000

// 基础六切片回归下限：真实 PG + zhparser 实测基线（fulltext / hybrid 均为 0.969）向下取整留 0.05 余量
const CORE_THRESHOLDS: Record<'fulltext' | 'hybrid', RetrievalThresholds> = {
  fulltext: { hit1: 0.91, hit3: 0.91, mrr: 0.91, recall5: 0.91 },
  hybrid: { hit1: 0.91, hit3: 0.91, mrr: 0.91, recall5: 0.91 },
}

// 多答案切片下限（离线估算均为 1.000；为真实 PG + zhparser 分词差异预留保守余量，同时保证单答案退化可证伪）
const MULTI_ANSWER_THRESHOLDS: Record<
  'fulltext' | 'hybrid',
  RetrievalThresholds & { completeAt5: number }
> = {
  fulltext: { hit1: 0.85, hit3: 0.85, mrr: 0.85, recall5: 0.85, completeAt5: 0.75 },
  hybrid: { hit1: 0.85, hit3: 0.85, mrr: 0.85, recall5: 0.85, completeAt5: 0.75 },
}

// 近重复切片有效性门禁：验证近义簇稳定召回且不同侧面条目在 Top-10 可达（不预设 MMR 已存在，客观观测 Top-5 冗余占位与挤出率）
const NEAR_DUPLICATE_THRESHOLDS = {
  clusterHitAt5Rate: 0.85,
  distinctHitAt10Rate: 0.85,
} as const

// 双链切片下限（hybrid 验证一跳双向扩散可达且不淹没直接命中；fulltext 验证直接命中不被扩散反超）
const WIKI_LINK_THRESHOLDS = {
  hybrid: {
    hit1: 0.85,
    recall5: 0.85,
    directTop1Rate: 0.85,
    directAboveLinkRate: 0.85,
    linkTargetReachRate: 0.85,
  },
  fulltext: {
    directTop1Rate: 0.85,
    directAboveLinkRate: 0.85,
  },
} as const

// 场景冲突切片下限：关闭场景亲和时对称成对查询最多命中一半（<= 0.50），故 0.85 下限对场景亲和具备强证伪力；无信号时全部成对条目须保留
const SCENE_CONFLICT_THRESHOLDS = {
  hit1: 0.85,
  hit3: 0.9,
  mrr: 0.85,
  recall5: 0.9,
  targetOutranksConflictRate: 0.85,
  neutralBothRetainedRate: 1.0,
} as const

function resolveFocus(focus?: RetrievalQueryFocus): SceneFocus {
  return {
    envs: focus?.envs ?? [],
    realms: focus?.realms ?? [],
    projects: focus?.projects ?? [],
    runtimes: focus?.runtimes ?? [],
  }
}

describe.skipIf(!testDatabaseUrl)(
  '检索回归评测：中英混合与扩展切片语料（真实 PostgreSQL / pgvector）',
  () => {
    let database: Database | undefined
    let fakeAi: FakeOpenAiServer | undefined
    const masterKey = testMasterKey()
    const consoleScope = { kind: 'console' as const, accountId: 'eval-owner', sessionId: 'eval' }
    let corpusIdByShortId = new Map<string, string>()

    beforeAll(async () => {
      expect(validateRetrievalCorpus(corpus)).toEqual([])
      database = await openTestDatabase()
      fakeAi = await startFakeOpenAi({ embed: deterministicBilingualVector })

      const entrySvc = new EntryService(database.db, masterKey, null)
      const entryByCorpusId = new Map<string, { id: string; shortId: string }>()
      corpusIdByShortId = new Map<string, string>()

      for (const item of corpus.entries) {
        const created = await entrySvc.create(
          consoleScope,
          entryInput({
            title: item.title,
            summary: item.summary,
            content: item.content,
            disclosure: item.disclosure,
            isPinned: item.isPinned ?? false,
            envs: item.envs ?? [],
            realms: item.realms,
            projects: item.projects ?? [],
            runtimes: item.runtimes ?? [],
            topics: item.topics ?? [],
          }),
        )
        entryByCorpusId.set(item.id, { id: created.entry.id, shortId: created.entry.shortId })
        corpusIdByShortId.set(created.entry.shortId, item.id)
      }

      for (const item of corpus.entries) {
        if (!item.links?.length) continue
        const source = entryByCorpusId.get(item.id)!
        const refs = item.links
          .map((targetId) => entryByCorpusId.get(targetId)?.shortId)
          .filter((shortId): shortId is string => Boolean(shortId))
          .map((shortId) => `[[${shortId}]]`)
          .join('、')
        if (!refs) continue
        await entrySvc.update(
          consoleScope,
          source.shortId,
          UpdateEntryRequest.parse({ content: `${item.content}\n\n关联参考：${refs}` }),
        )
      }

      // 一次性写入模型配置与全部词条向量，确保后续各用例完全只读且执行顺序无关
      await saveTestModelEndpoint(database.db, masterKey, 'embedding', {
        baseUrl: fakeAi.baseUrl,
        model: 'eval-bilingual-1024',
        apiKey: 'eval-local-token',
        enabled: true,
      })
      const entryIds = [...entryByCorpusId.values()].map((item) => item.id)
      const embedded = await embedEntryIds(database.db, masterKey, entryIds)
      expect(embedded).toBe(corpus.entries.length)
    }, EVAL_TIMEOUT_MS)

    afterAll(async () => {
      await fakeAi?.close()
      await database?.close()
    })

    async function runQueryBatch(
      queries: readonly RetrievalQueryCase[],
      mode: 'fulltext' | 'hybrid',
      options: { limit?: number; includeLinks?: boolean; useQueryFocus?: boolean } = {},
    ) {
      const db = database!.db
      const ai = fakeAi!
      const embedReqBefore = ai.requests.filter((r) => r.path.endsWith('/embeddings')).length
      let degradedCount = 0
      let expectedSemanticHits = 0
      const resultsByQueryId = new Map<string, RankedRetrievalHit[]>()

      for (const q of queries) {
        const expectedSet = new Set(q.expectedIds)
        const candidates = await recallEntries(db, masterKey, consoleScope, q.query, {
          focus: options.useQueryFocus ? resolveFocus(q.focus) : NEUTRAL_FOCUS,
          limit: options.limit ?? EVAL_LIMIT,
          useSemantic: mode === 'hybrid',
          includeLinks: options.includeLinks ?? true,
          onObserve: (obs) => {
            if (obs.degraded) degradedCount += 1
          },
        })
        const mapped: RankedRetrievalHit[] = candidates.map((candidate) => ({
          corpusId: corpusIdByShortId.get(candidate.shortId) ?? candidate.shortId,
          shortId: candidate.shortId,
          score: candidate.score,
          via: candidate.via,
        }))
        if (mapped.some((hit) => expectedSet.has(hit.corpusId) && hit.via?.includes('semantic'))) {
          expectedSemanticHits += 1
        }
        resultsByQueryId.set(q.id, mapped)
      }

      const embedReqDelta =
        ai.requests.filter((r) => r.path.endsWith('/embeddings')).length - embedReqBefore
      return { resultsByQueryId, degradedCount, expectedSemanticHits, embedReqDelta }
    }

    async function runCoreEvaluation(mode: 'fulltext' | 'hybrid') {
      const db = database!.db
      const ai = fakeAi!
      const embedReqBefore = ai.requests.filter((r) => r.path.endsWith('/embeddings')).length
      const batch = await runQueryBatch(coreQueries, mode, {
        limit: EVAL_LIMIT,
        includeLinks: true,
      })
      let degradedCount = batch.degradedCount

      const offTopicLeaks: string[] = []
      const offTopicFocuses =
        mode === 'hybrid'
          ? [
              { label: 'neutral', focus: NEUTRAL_FOCUS },
              { label: 'boosted-work', focus: BOOSTED_WORK_FOCUS },
            ]
          : [{ label: 'neutral', focus: NEUTRAL_FOCUS }]
      for (const { label, focus } of offTopicFocuses) {
        for (const q of corpus.offTopicQueries) {
          const candidates = await recallEntries(db, masterKey, consoleScope, q.query, {
            focus,
            limit: EVAL_LIMIT,
            useSemantic: mode === 'hybrid',
            includeLinks: true,
            onObserve: (obs) => {
              if (obs.degraded) degradedCount += 1
            },
          })
          if (candidates.length > 0) {
            const hits = candidates
              .map((c) => `${corpusIdByShortId.get(c.shortId) ?? c.shortId}(${c.score.toFixed(3)})`)
              .join(', ')
            offTopicLeaks.push(`[${label}] ${q.id} "${q.query}" => [${hits}]`)
          }
        }
      }

      const embedReqDelta =
        ai.requests.filter((r) => r.path.endsWith('/embeddings')).length - embedReqBefore
      const summary = evaluateRetrievalRun(coreQueries, batch.resultsByQueryId)
      const report = formatEvalReport(`core-${mode}`, summary)
      if (process.env.KIOKU_EVAL_REPORT === '1') {
        console.log(report)
      }
      return {
        summary,
        report,
        resultsByQueryId: batch.resultsByQueryId,
        degradedCount,
        expectedSemanticHits: batch.expectedSemanticHits,
        embedReqDelta,
        offTopicLeaks,
      }
    }

    it(
      '基础六切片：纯全文 BM25F（kioku_zh）不触发嵌入请求、满足回归下限且拦截无关查询',
      async () => {
        const { summary, report, embedReqDelta, offTopicLeaks } =
          await runCoreEvaluation('fulltext')
        const floor = CORE_THRESHOLDS.fulltext
        expect(embedReqDelta, '纯全文模式不应发起任何向量嵌入请求').toBe(0)
        expect(summary.hit1, report).toBeGreaterThanOrEqual(floor.hit1)
        expect(summary.hit3, report).toBeGreaterThanOrEqual(floor.hit3)
        expect(summary.mrr, report).toBeGreaterThanOrEqual(floor.mrr)
        expect(summary.recall5, report).toBeGreaterThanOrEqual(floor.recall5)
        expect(offTopicLeaks, '纯全文模式不应召回无关查询').toEqual([])
      },
      EVAL_TIMEOUT_MS,
    )

    it(
      '基础六切片：混合召回（pgvector 离线哈希向量 + BM25F 融合）无静默降级、语义分实际参与融合且拦截无关查询（含 RELEVANCE_FLOOR）',
      async () => {
        const fulltext = await runCoreEvaluation('fulltext')
        const hybrid = await runCoreEvaluation('hybrid')
        const floor = CORE_THRESHOLDS.hybrid

        expect(hybrid.degradedCount, '混合召回不允许静默降级回纯全文').toBe(0)
        expect(hybrid.embedReqDelta, '全部基础查询与静音对照均应发起向量嵌入请求').toBe(
          coreQueries.length + corpus.offTopicQueries.length * 2,
        )
        expect(
          hybrid.expectedSemanticHits,
          '命中期望词条的查询必须实际经过语义向量路',
        ).toBeGreaterThanOrEqual(Math.floor(coreQueries.length * 0.9))

        // 验证语义分实际参与 0.65*sem + 0.35*fts 融合打分，防止权重失效退回纯 BM25F 仍绿灯
        let scoreShiftedCount = 0
        for (const q of coreQueries) {
          const expectedSet = new Set(q.expectedIds)
          const ftHit = fulltext.resultsByQueryId
            .get(q.id)
            ?.find((h) => expectedSet.has(h.corpusId))
          const hyHit = hybrid.resultsByQueryId.get(q.id)?.find((h) => expectedSet.has(h.corpusId))
          if (ftHit && hyHit && Math.abs(hyHit.score - ftHit.score) > 0.02) {
            scoreShiftedCount += 1
          }
        }
        expect(
          scoreShiftedCount,
          '混合召回命中分应与纯 BM25F 存在由语义权重带来的实质分差',
        ).toBeGreaterThanOrEqual(Math.floor(coreQueries.length * 0.5))

        expect(hybrid.summary.hit1, hybrid.report).toBeGreaterThanOrEqual(floor.hit1)
        expect(hybrid.summary.hit3, hybrid.report).toBeGreaterThanOrEqual(floor.hit3)
        expect(hybrid.summary.mrr, hybrid.report).toBeGreaterThanOrEqual(floor.mrr)
        expect(hybrid.summary.recall5, hybrid.report).toBeGreaterThanOrEqual(floor.recall5)
        expect(hybrid.offTopicLeaks, '混合模式在中性与强加分焦点下均不应召回无关查询').toEqual([])
      },
      EVAL_TIMEOUT_MS,
    )

    it(
      '扩展切片（多答案）：单查询命中全部多期望条目，满足 Recall@5 与完整命中门槛',
      async () => {
        for (const mode of ['fulltext', 'hybrid'] as const) {
          const batch = await runQueryBatch(multiAnswerQueries, mode, {
            limit: EVAL_LIMIT,
            includeLinks: true,
          })
          const summary = evaluateRetrievalRun(multiAnswerQueries, batch.resultsByQueryId)
          const report = formatEvalReport(`multi-answer-${mode}`, summary)
          if (process.env.KIOKU_EVAL_REPORT === '1') {
            console.log(report)
          }

          if (mode === 'fulltext') {
            expect(batch.embedReqDelta, '纯全文模式不应发起向量嵌入请求').toBe(0)
          } else {
            expect(batch.degradedCount, '多答案混合召回不允许静默降级').toBe(0)
            expect(batch.embedReqDelta).toBe(multiAnswerQueries.length)
          }

          const floor = MULTI_ANSWER_THRESHOLDS[mode]
          expect(summary.hit1, report).toBeGreaterThanOrEqual(floor.hit1)
          expect(summary.hit3, report).toBeGreaterThanOrEqual(floor.hit3)
          expect(summary.mrr, report).toBeGreaterThanOrEqual(floor.mrr)
          expect(summary.recall5, report).toBeGreaterThanOrEqual(floor.recall5)
          expect(summary.completeAt5, report).toBeGreaterThanOrEqual(floor.completeAt5)
        }
      },
      EVAL_TIMEOUT_MS,
    )

    it(
      '扩展切片（近重复）：客观度量 Top-5 近义簇冗余占位率与不同侧面挤出情况，并验证不同侧面在 Top-10 可达',
      async () => {
        for (const mode of ['fulltext', 'hybrid'] as const) {
          const batch = await runQueryBatch(nearDuplicateQueries, mode, {
            limit: NEAR_DUPLICATE_LIMIT,
            includeLinks: true,
          })
          const ndSummary = evaluateNearDuplicateSlice(nearDuplicateQueries, batch.resultsByQueryId)
          const report = formatNearDuplicateReport(mode, ndSummary)
          if (process.env.KIOKU_EVAL_REPORT === '1') {
            console.log(report)
          }

          if (mode === 'fulltext') {
            expect(batch.embedReqDelta, '纯全文模式不应发起向量嵌入请求').toBe(0)
          } else {
            expect(batch.degradedCount, '近重复混合召回不允许静默降级').toBe(0)
            expect(batch.embedReqDelta).toBe(nearDuplicateQueries.length)
          }

          expect(ndSummary.clusterHitAt5Rate, report).toBeGreaterThanOrEqual(
            NEAR_DUPLICATE_THRESHOLDS.clusterHitAt5Rate,
          )
          expect(ndSummary.distinctHitAt10Rate, report).toBeGreaterThanOrEqual(
            NEAR_DUPLICATE_THRESHOLDS.distinctHitAt10Rate,
          )
          for (const detail of ndSummary.perQuery) {
            expect(detail.top5Count, `${mode} ${detail.queryId} Top-5 窗口应填满`).toBe(EVAL_LIMIT)
          }
        }
      },
      EVAL_TIMEOUT_MS,
    )

    it(
      '扩展切片（双链）：一跳双向扩散使链接目标可达且不淹没直接命中（含 includeLinks=false 对照）',
      async () => {
        const hyNoLinks = await runQueryBatch(wikiLinkQueries, 'hybrid', {
          limit: EVAL_LIMIT,
          includeLinks: false,
        })
        const hyWithLinks = await runQueryBatch(wikiLinkQueries, 'hybrid', {
          limit: EVAL_LIMIT,
          includeLinks: true,
        })
        expect(hyNoLinks.degradedCount, '双链对照查询不允许静默降级').toBe(0)
        expect(hyNoLinks.embedReqDelta).toBe(wikiLinkQueries.length)
        expect(hyWithLinks.degradedCount, '双链混合召回不允许静默降级').toBe(0)
        expect(hyWithLinks.embedReqDelta).toBe(wikiLinkQueries.length)

        const hyLinkSummary = evaluateWikiLinkSlice(
          wikiLinkQueries,
          hyWithLinks.resultsByQueryId,
          hyNoLinks.resultsByQueryId,
        )
        const hyReport = formatEvalReport(
          'wiki-link-hybrid',
          evaluateRetrievalRun(wikiLinkQueries, hyWithLinks.resultsByQueryId),
        )
        if (process.env.KIOKU_EVAL_REPORT === '1') {
          console.log(
            `${hyReport}\n  link-metrics: directTop1=${hyLinkSummary.directTop1Rate.toFixed(3)} directAboveLink=${hyLinkSummary.directAboveLinkRate.toFixed(3)} reach=${hyLinkSummary.linkTargetReachRate.toFixed(3)} baselineLeak=${hyLinkSummary.baselineLeakCount}`,
          )
        }

        expect(
          hyLinkSummary.baselineLeakCount,
          '关闭双链扩散时，期望双链目标不应提前出现在 Top-5',
        ).toBe(0)
        expect(hyLinkSummary.hit1, hyReport).toBeGreaterThanOrEqual(
          WIKI_LINK_THRESHOLDS.hybrid.hit1,
        )
        expect(hyLinkSummary.recall5, hyReport).toBeGreaterThanOrEqual(
          WIKI_LINK_THRESHOLDS.hybrid.recall5,
        )
        expect(hyLinkSummary.directTop1Rate, hyReport).toBeGreaterThanOrEqual(
          WIKI_LINK_THRESHOLDS.hybrid.directTop1Rate,
        )
        expect(hyLinkSummary.directAboveLinkRate, hyReport).toBeGreaterThanOrEqual(
          WIKI_LINK_THRESHOLDS.hybrid.directAboveLinkRate,
        )
        expect(hyLinkSummary.linkTargetReachRate, hyReport).toBeGreaterThanOrEqual(
          WIKI_LINK_THRESHOLDS.hybrid.linkTargetReachRate,
        )

        // 纯全文下 BM25F 噪声分常高于 0.55 衰减链接分，仅部分双链能进 Top-5；此处验证确有扩散命中且不反超直接命中
        const ftWithLinks = await runQueryBatch(wikiLinkQueries, 'fulltext', {
          limit: EVAL_LIMIT,
          includeLinks: true,
        })
        expect(ftWithLinks.embedReqDelta).toBe(0)
        const ftLinkSummary = evaluateWikiLinkSlice(wikiLinkQueries, ftWithLinks.resultsByQueryId)
        if (process.env.KIOKU_EVAL_REPORT === '1') {
          console.log(
            `[wiki-link:fulltext] directTop1=${ftLinkSummary.directTop1Rate.toFixed(3)} directAboveLink=${ftLinkSummary.directAboveLinkRate.toFixed(3)} reach=${ftLinkSummary.linkTargetReachRate.toFixed(3)}`,
          )
        }
        expect(
          ftLinkSummary.linkTargetReachRate,
          '纯全文路径应至少有部分双链目标扩散进入 Top-5，避免退化为空检验',
        ).toBeGreaterThan(0)
        expect(ftLinkSummary.directTop1Rate).toBeGreaterThanOrEqual(
          WIKI_LINK_THRESHOLDS.fulltext.directTop1Rate,
        )
        expect(ftLinkSummary.directAboveLinkRate).toBeGreaterThanOrEqual(
          WIKI_LINK_THRESHOLDS.fulltext.directAboveLinkRate,
        )
      },
      EVAL_TIMEOUT_MS,
    )

    it(
      '扩展切片（场景冲突）：project/env/realm 信号驱动正确场景优先，无场景信号时不误伤成对条目',
      async () => {
        const db = database!.db
        const uniqueSceneQueryTexts = [...new Set(sceneConflictQueries.map((q) => q.query))]

        for (const mode of ['fulltext', 'hybrid'] as const) {
          const focusedBatch = await runQueryBatch(sceneConflictQueries, mode, {
            limit: EVAL_LIMIT,
            includeLinks: true,
            useQueryFocus: true,
          })

          const neutralEmbedBefore = fakeAi!.requests.filter((r) =>
            r.path.endsWith('/embeddings'),
          ).length
          let neutralDegraded = 0
          const neutralByQueryText = new Map<string, RankedRetrievalHit[]>()
          for (const queryText of uniqueSceneQueryTexts) {
            const candidates = await recallEntries(db, masterKey, consoleScope, queryText, {
              focus: NEUTRAL_FOCUS,
              limit: EVAL_LIMIT,
              useSemantic: mode === 'hybrid',
              includeLinks: true,
              onObserve: (obs) => {
                if (obs.degraded) neutralDegraded += 1
              },
            })
            neutralByQueryText.set(
              queryText,
              candidates.map((candidate) => ({
                corpusId: corpusIdByShortId.get(candidate.shortId) ?? candidate.shortId,
                shortId: candidate.shortId,
                score: candidate.score,
                via: candidate.via,
              })),
            )
          }
          const neutralEmbedDelta =
            fakeAi!.requests.filter((r) => r.path.endsWith('/embeddings')).length -
            neutralEmbedBefore

          if (mode === 'fulltext') {
            expect(focusedBatch.embedReqDelta).toBe(0)
            expect(neutralEmbedDelta).toBe(0)
          } else {
            expect(focusedBatch.degradedCount + neutralDegraded).toBe(0)
            expect(focusedBatch.embedReqDelta).toBe(sceneConflictQueries.length)
            expect(neutralEmbedDelta).toBe(uniqueSceneQueryTexts.length)
          }

          const sceneSummary = evaluateSceneConflictSlice(
            sceneConflictQueries,
            focusedBatch.resultsByQueryId,
            neutralByQueryText,
          )
          const report = formatEvalReport(
            `scene-conflict-${mode}`,
            evaluateRetrievalRun(sceneConflictQueries, focusedBatch.resultsByQueryId),
          )
          if (process.env.KIOKU_EVAL_REPORT === '1') {
            console.log(
              `${report}\n  scene-metrics: outrank=${sceneSummary.targetOutranksConflictRate.toFixed(3)} neutralBoth=${sceneSummary.neutralBothRetainedRate.toFixed(3)} (${sceneSummary.neutralPairTotal} pairs)`,
            )
          }

          expect(sceneSummary.hit1, report).toBeGreaterThanOrEqual(SCENE_CONFLICT_THRESHOLDS.hit1)
          expect(sceneSummary.hit3, report).toBeGreaterThanOrEqual(SCENE_CONFLICT_THRESHOLDS.hit3)
          expect(sceneSummary.mrr, report).toBeGreaterThanOrEqual(SCENE_CONFLICT_THRESHOLDS.mrr)
          expect(sceneSummary.recall5, report).toBeGreaterThanOrEqual(
            SCENE_CONFLICT_THRESHOLDS.recall5,
          )
          expect(sceneSummary.targetOutranksConflictRate, report).toBeGreaterThanOrEqual(
            SCENE_CONFLICT_THRESHOLDS.targetOutranksConflictRate,
          )
          expect(sceneSummary.neutralPairTotal).toBe(uniqueSceneQueryTexts.length)
          expect(
            sceneSummary.neutralBothRetainedRate,
            `${mode} 无场景信号时同查询成对冲突条目均应保留在 Top-5`,
          ).toBeGreaterThanOrEqual(SCENE_CONFLICT_THRESHOLDS.neutralBothRetainedRate)
        }

        // 场域焦点对照：无信号时双双留在 Top-5，切换 work / personal 焦点时首位翻转（不强求受罚跨场域条目留在 Top-5）
        const backupQuery = '定期备份与恢复校验方案'
        const neutralBackupRanked = await recallEntries(db, masterKey, consoleScope, backupQuery, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: true,
        })
        const neutralBackupIds = neutralBackupRanked.map((c) => corpusIdByShortId.get(c.shortId))
        expect(neutralBackupIds).toContain('db-backup-verify')
        expect(neutralBackupIds).toContain('home-nas-backup')

        const workRanked = await recallEntries(db, masterKey, consoleScope, backupQuery, {
          focus: { envs: [], realms: ['work'], projects: [], runtimes: [] },
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: true,
        })
        const workIds = workRanked.map((c) => corpusIdByShortId.get(c.shortId))
        expect(workIds[0]).toBe('db-backup-verify')

        const personalRanked = await recallEntries(db, masterKey, consoleScope, backupQuery, {
          focus: { envs: [], realms: ['personal'], projects: [], runtimes: [] },
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: true,
        })
        const personalIds = personalRanked.map((c) => corpusIdByShortId.get(c.shortId))
        expect(personalIds[0]).toBe('home-nas-backup')
      },
      EVAL_TIMEOUT_MS,
    )
  },
)
