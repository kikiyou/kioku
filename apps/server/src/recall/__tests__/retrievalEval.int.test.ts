import { UpdateEntryRequest } from '@kioku/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { Database } from '../../db/client'
import { embedEntryIds } from '../../embedding/worker'
import { EntryService } from '../../memory/service'
import {
  entryInput,
  openTestDatabase,
  resetDatabase,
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
const EVAL_LIMIT = 5

function envFloor(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : fallback
}

// 回归门禁下限：真实 PG + zhparser 实测基线（fulltext / hybrid 均为 0.969）减 0.05
const THRESHOLDS: Record<'fulltext' | 'hybrid', RetrievalThresholds> = {
  fulltext: {
    hit1: envFloor('KIOKU_EVAL_FULLTEXT_HIT1_MIN', 0.92),
    hit3: envFloor('KIOKU_EVAL_FULLTEXT_HIT3_MIN', 0.92),
    mrr: envFloor('KIOKU_EVAL_FULLTEXT_MRR_MIN', 0.92),
    recall5: envFloor('KIOKU_EVAL_FULLTEXT_RECALL5_MIN', 0.92),
  },
  hybrid: {
    hit1: envFloor('KIOKU_EVAL_HYBRID_HIT1_MIN', 0.92),
    hit3: envFloor('KIOKU_EVAL_HYBRID_HIT3_MIN', 0.92),
    mrr: envFloor('KIOKU_EVAL_HYBRID_MRR_MIN', 0.92),
    recall5: envFloor('KIOKU_EVAL_HYBRID_RECALL5_MIN', 0.92),
  },
}

describe.skipIf(!testDatabaseUrl)(
  '检索回归评测：中英混合语料（真实 PostgreSQL / pgvector）',
  () => {
    let database: Database
    let fakeAi: FakeOpenAiServer

    beforeAll(async () => {
      expect(validateRetrievalCorpus(corpus)).toEqual([])
      database = await openTestDatabase()
      fakeAi = await startFakeOpenAi({ embed: deterministicBilingualVector })
    })

    beforeEach(async () => {
      await resetDatabase(database)
    })

    afterAll(async () => {
      await fakeAi.close()
      await database.close()
    })

    async function seedCorpus(masterKey: ReturnType<typeof testMasterKey>) {
      const entrySvc = new EntryService(database.db, masterKey, null)
      const consoleScope = { kind: 'console' as const, accountId: 'eval-owner', sessionId: 'eval' }

      const entryByCorpusId = new Map<string, { id: string; shortId: string }>()
      const corpusIdByShortId = new Map<string, string>()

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

      return {
        consoleScope,
        entryIds: [...entryByCorpusId.values()].map((item) => item.id),
        corpusIdByShortId,
      }
    }

    async function runEvaluation(mode: 'fulltext' | 'hybrid') {
      const masterKey = testMasterKey()
      const { consoleScope, entryIds, corpusIdByShortId } = await seedCorpus(masterKey)

      if (mode === 'hybrid') {
        await saveTestModelEndpoint(database.db, masterKey, 'embedding', {
          baseUrl: fakeAi.baseUrl,
          model: 'eval-bilingual-1024',
          apiKey: 'eval-local-token',
          enabled: true,
        })
        const embedded = await embedEntryIds(database.db, masterKey, entryIds)
        expect(embedded).toBe(corpus.entries.length)
      }

      const resultsByQueryId = new Map<string, RankedRetrievalHit[]>()
      for (const q of corpus.queries) {
        const candidates = await recallEntries(database.db, masterKey, consoleScope, q.query, {
          focus: NEUTRAL_FOCUS,
          limit: EVAL_LIMIT,
          useSemantic: mode === 'hybrid',
          includeLinks: true,
        })
        resultsByQueryId.set(
          q.id,
          candidates.map((candidate) => ({
            corpusId: corpusIdByShortId.get(candidate.shortId) ?? candidate.shortId,
            shortId: candidate.shortId,
            score: candidate.score,
            via: candidate.via,
          })),
        )
      }

      const summary = evaluateRetrievalRun(corpus.queries, resultsByQueryId)
      console.log(formatEvalReport(mode, summary))
      return summary
    }

    it('纯全文 BM25F（kioku_zh）满足 Hit@1 / Hit@3 / MRR / Recall@5 回归下限', async () => {
      const summary = await runEvaluation('fulltext')
      const floor = THRESHOLDS.fulltext
      expect(summary.hit1, `fulltext Hit@1=${summary.hit1.toFixed(3)}`).toBeGreaterThanOrEqual(
        floor.hit1,
      )
      expect(summary.hit3, `fulltext Hit@3=${summary.hit3.toFixed(3)}`).toBeGreaterThanOrEqual(
        floor.hit3,
      )
      expect(summary.mrr, `fulltext MRR=${summary.mrr.toFixed(3)}`).toBeGreaterThanOrEqual(
        floor.mrr,
      )
      expect(
        summary.recall5,
        `fulltext Recall@5=${summary.recall5.toFixed(3)}`,
      ).toBeGreaterThanOrEqual(floor.recall5)
    })

    it('混合召回（pgvector + BM25F 融合与双链扩散）满足 Hit@1 / Hit@3 / MRR / Recall@5 回归下限', async () => {
      const summary = await runEvaluation('hybrid')
      const floor = THRESHOLDS.hybrid
      expect(summary.hit1, `hybrid Hit@1=${summary.hit1.toFixed(3)}`).toBeGreaterThanOrEqual(
        floor.hit1,
      )
      expect(summary.hit3, `hybrid Hit@3=${summary.hit3.toFixed(3)}`).toBeGreaterThanOrEqual(
        floor.hit3,
      )
      expect(summary.mrr, `hybrid MRR=${summary.mrr.toFixed(3)}`).toBeGreaterThanOrEqual(floor.mrr)
      expect(
        summary.recall5,
        `hybrid Recall@5=${summary.recall5.toFixed(3)}`,
      ).toBeGreaterThanOrEqual(floor.recall5)
    })
  },
)
