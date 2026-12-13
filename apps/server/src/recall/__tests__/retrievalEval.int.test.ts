import { UpdateEntryRequest } from '@kioku/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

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
  deterministicBilingualVector,
  evaluateRetrievalRun,
  formatEvalReport,
  validateRetrievalCorpus,
  type RankedRetrievalHit,
  type RetrievalEvalCorpus,
  type RetrievalThresholds,
} from './retrievalEvalMetrics'

const corpus = rawCorpus as RetrievalEvalCorpus

const NEUTRAL_FOCUS = { envs: [], realms: [], projects: [], runtimes: [] }
// 带强场景加分（work + nebulapay，最高 +0.25）的焦点，用于验证无关查询被 RELEVANCE_FLOOR 拦截
const BOOSTED_WORK_FOCUS = { envs: [], realms: ['work'], projects: ['nebulapay'], runtimes: [] }
const EVAL_LIMIT = 5
const EVAL_TIMEOUT_MS = 30_000

// 回归门禁下限：真实 PG + zhparser 实测基线（fulltext / hybrid 均为 0.969）向下取整留 0.05 余量
const THRESHOLDS: Record<'fulltext' | 'hybrid', RetrievalThresholds> = {
  fulltext: { hit1: 0.91, hit3: 0.91, mrr: 0.91, recall5: 0.91 },
  hybrid: { hit1: 0.91, hit3: 0.91, mrr: 0.91, recall5: 0.91 },
}

describe.skipIf(!testDatabaseUrl)(
  '检索回归评测：中英混合语料（真实 PostgreSQL / pgvector）',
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

    async function runEvaluation(mode: 'fulltext' | 'hybrid') {
      const db = database!.db
      const ai = fakeAi!
      const embedReqBefore = ai.requests.filter((r) => r.path.endsWith('/embeddings')).length
      let degradedCount = 0
      let expectedSemanticHits = 0

      const resultsByQueryId = new Map<string, RankedRetrievalHit[]>()
      for (const q of corpus.queries) {
        const expectedSet = new Set(q.expectedIds)
        const candidates = await recallEntries(db, masterKey, consoleScope, q.query, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: mode === 'hybrid',
          includeLinks: true,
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
      const summary = evaluateRetrievalRun(corpus.queries, resultsByQueryId)
      const report = formatEvalReport(mode, summary)
      if (process.env.KIOKU_EVAL_REPORT === '1') {
        console.log(report)
      }
      return {
        summary,
        report,
        resultsByQueryId,
        degradedCount,
        expectedSemanticHits,
        embedReqDelta,
        offTopicLeaks,
      }
    }

    it(
      '纯全文 BM25F（kioku_zh）不触发嵌入请求、满足回归下限且拦截无关查询',
      async () => {
        const { summary, report, embedReqDelta, offTopicLeaks } = await runEvaluation('fulltext')
        const floor = THRESHOLDS.fulltext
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
      '混合召回（pgvector 离线哈希向量 + BM25F 融合）无静默降级、语义分实际参与融合且拦截无关查询（含 RELEVANCE_FLOOR）',
      async () => {
        const fulltext = await runEvaluation('fulltext')
        const hybrid = await runEvaluation('hybrid')
        const floor = THRESHOLDS.hybrid

        expect(hybrid.degradedCount, '混合召回不允许静默降级回纯全文').toBe(0)
        expect(hybrid.embedReqDelta, '全部查询与静音对照均应发起向量嵌入请求').toBe(
          corpus.queries.length + corpus.offTopicQueries.length * 2,
        )
        expect(
          hybrid.expectedSemanticHits,
          '命中期望词条的查询必须实际经过语义向量路',
        ).toBeGreaterThanOrEqual(Math.floor(corpus.queries.length * 0.9))

        // 验证语义分实际参与 0.65*sem + 0.35*fts 融合打分，防止权重失效退回纯 BM25F 仍绿灯
        let scoreShiftedCount = 0
        for (const q of corpus.queries) {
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
        ).toBeGreaterThanOrEqual(Math.floor(corpus.queries.length * 0.5))

        expect(hybrid.summary.hit1, hybrid.report).toBeGreaterThanOrEqual(floor.hit1)
        expect(hybrid.summary.hit3, hybrid.report).toBeGreaterThanOrEqual(floor.hit3)
        expect(hybrid.summary.mrr, hybrid.report).toBeGreaterThanOrEqual(floor.mrr)
        expect(hybrid.summary.recall5, hybrid.report).toBeGreaterThanOrEqual(floor.recall5)
        expect(hybrid.offTopicLeaks, '混合模式在中性与强加分焦点下均不应召回无关查询').toEqual([])
      },
      EVAL_TIMEOUT_MS,
    )

    it(
      '真实语料下双链双向一跳扩散与场景亲和调制切实影响排序',
      async () => {
        const db = database!.db

        // 出链扩散：db-pool-billing -> db-replica-lag（对照 includeLinks=false）
        const dbOutQuery = 'PgBouncer transaction idleTimeout 连接池上限 24'
        const dbNoLinks = await recallEntries(db, masterKey, consoleScope, dbOutQuery, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: false,
        })
        expect(dbNoLinks.some((c) => corpusIdByShortId.get(c.shortId) === 'db-replica-lag')).toBe(
          false,
        )

        const dbCandidates = await recallEntries(db, masterKey, consoleScope, dbOutQuery, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: true,
        })
        expect(corpusIdByShortId.get(dbCandidates[0]?.shortId ?? '')).toBe('db-pool-billing')
        const replicaHit = dbCandidates.find(
          (c) => corpusIdByShortId.get(c.shortId) === 'db-replica-lag',
        )
        expect(replicaHit?.via).toContain('link')

        // 反链扩散：db-replica-lag <- db-pool-billing（验证 inEdges 反向一跳扩散）
        const dbInQuery = 'pg_stat_replication replay_lag VACUUM'
        const dbInNoLinks = await recallEntries(db, masterKey, consoleScope, dbInQuery, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: false,
        })
        expect(
          dbInNoLinks.some((c) => corpusIdByShortId.get(c.shortId) === 'db-pool-billing'),
        ).toBe(false)

        const dbInCandidates = await recallEntries(db, masterKey, consoleScope, dbInQuery, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: true,
        })
        expect(corpusIdByShortId.get(dbInCandidates[0]?.shortId ?? '')).toBe('db-replica-lag')
        const billingBacklinkHit = dbInCandidates.find(
          (c) => corpusIdByShortId.get(c.shortId) === 'db-pool-billing',
        )
        expect(billingBacklinkHit?.via).toContain('link')

        // 出链扩散：nginx-ingress-502 -> nginx-tls-cert-renewal
        const nginxQuery = '502 preStop kube-proxy proxy_read_timeout 摘流'
        const nginxNoLinks = await recallEntries(db, masterKey, consoleScope, nginxQuery, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: false,
        })
        expect(
          nginxNoLinks.some((c) => corpusIdByShortId.get(c.shortId) === 'nginx-tls-cert-renewal'),
        ).toBe(false)

        const nginxCandidates = await recallEntries(db, masterKey, consoleScope, nginxQuery, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: true,
          includeLinks: true,
        })
        expect(corpusIdByShortId.get(nginxCandidates[0]?.shortId ?? '')).toBe('nginx-ingress-502')
        const tlsHit = nginxCandidates.find(
          (c) => corpusIdByShortId.get(c.shortId) === 'nginx-tls-cert-renewal',
        )
        expect(tlsHit?.via).toContain('link')

        // 场景亲和调制：同查询在 work 与 personal 场域焦点下切换首位排序
        const workRanked = await recallEntries(
          db,
          masterKey,
          consoleScope,
          '定期备份与恢复校验方案',
          {
            focus: { envs: [], realms: ['work'], projects: [], runtimes: [] },
            limit: EVAL_LIMIT,
            useSemantic: true,
            includeLinks: true,
          },
        )
        const workIds = workRanked.map((c) => corpusIdByShortId.get(c.shortId))
        expect(workIds[0]).toBe('db-backup-verify')
        expect(workIds).toContain('home-nas-backup')

        const personalRanked = await recallEntries(
          db,
          masterKey,
          consoleScope,
          '定期备份与恢复校验方案',
          {
            focus: { envs: [], realms: ['personal'], projects: [], runtimes: [] },
            limit: EVAL_LIMIT,
            useSemantic: true,
            includeLinks: true,
          },
        )
        const personalIds = personalRanked.map((c) => corpusIdByShortId.get(c.shortId))
        expect(personalIds[0]).toBe('home-nas-backup')
        expect(personalIds).toContain('db-backup-verify')
      },
      EVAL_TIMEOUT_MS,
    )
  },
)
