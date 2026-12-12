import { DreamModeScheduleState, InboxResponse, OrganizeModelSummary } from '@kioku/contracts'
import { describe, expect, it } from 'vitest'

import { emptyModelBindings, resolveCatalogSlot, type StoredModelCatalog } from '../../models/store'
import {
  applyClearDreamScheduleFailurePauses,
  applyDreamConfigPatch,
  applyDreamRunRetried,
  applyRecordedDreamRuns,
  computeNextDreamRunAt,
  DEFAULT_DREAM_STATE,
  DREAM_CRON_MINUTE,
  DREAM_FAILURE_BACKOFF_HOURS,
  enrichDreamSchedules,
  evaluateStandardCatchup,
  isModeScheduleDue,
  parseStoredDreamState,
  resolveSchedulePausedReason,
  summarizeOrganizeModel,
  type StoredDreamState,
} from '../dreamSchedule'

describe('定时整理下次计划时间与模型摘要', () => {
  describe('computeNextDreamRunAt', () => {
    it('已关闭定时一律返回 null', () => {
      expect(
        computeNextDreamRunAt(
          { enabled: false, intervalHours: 24, lastRunAt: null },
          new Date('2026-11-30T10:15:00.000Z'),
        ),
      ).toBeNull()
      expect(
        computeNextDreamRunAt(
          {
            enabled: false,
            intervalHours: 24,
            lastRunAt: '2026-11-29T10:41:00.000Z',
          },
          new Date('2026-11-30T10:15:00.000Z'),
        ),
      ).toBeNull()
    })

    it('从未运行时命中当前时间之后的最近一个 :41 巡检点', () => {
      expect(DREAM_CRON_MINUTE).toBe(41)
      // 10:15 -> 当小时 10:41
      expect(
        computeNextDreamRunAt(
          { enabled: true, intervalHours: 24, lastRunAt: null },
          new Date('2026-11-30T10:15:00.000Z'),
        ),
      ).toBe('2026-11-30T10:41:00.000Z')
      // 10:42 -> 下一小时 11:41
      expect(
        computeNextDreamRunAt(
          { enabled: true, intervalHours: 24, lastRunAt: null },
          new Date('2026-11-30T10:42:00.000Z'),
        ),
      ).toBe('2026-11-30T11:41:00.000Z')
      // 23:50 -> 次日 00:41
      expect(
        computeNextDreamRunAt(
          { enabled: true, intervalHours: 24, lastRunAt: null },
          new Date('2026-11-30T23:50:00.000Z'),
        ),
      ).toBe('2026-12-01T00:41:00.000Z')
    })

    it('未到期且跨整点时按 dueAt 向上对齐到最近 :41 巡检点', () => {
      // 上次 10:10，间隔 24h -> 到期 次日 10:10 -> 命中 次日 10:41
      expect(
        computeNextDreamRunAt(
          {
            enabled: true,
            intervalHours: 24,
            lastRunAt: '2026-11-30T10:10:00.000Z',
          },
          new Date('2026-11-30T12:00:00.000Z'),
        ),
      ).toBe('2026-12-01T10:41:00.000Z')

      // 上次 10:50，间隔 24h -> 到期 次日 10:50（已过 10:41）-> 跨整点命中 次日 11:41
      const next = computeNextDreamRunAt(
        {
          enabled: true,
          intervalHours: 24,
          lastRunAt: '2026-11-30T10:50:00.000Z',
        },
        new Date('2026-11-30T12:00:00.000Z'),
      )
      expect(next).toBe('2026-12-01T11:41:00.000Z')
      // 核对与 isModeScheduleDue 口径一致：前一个 :41 尚未到期，命中点恰好到期
      expect(
        isModeScheduleDue(
          { enabled: true, intervalHours: 24, lastRunAt: '2026-11-30T10:50:00.000Z' },
          new Date('2026-12-01T10:41:00.000Z'),
        ),
      ).toBe(false)
      expect(
        isModeScheduleDue(
          { enabled: true, intervalHours: 24, lastRunAt: '2026-11-30T10:50:00.000Z' },
          new Date(next!),
        ),
      ).toBe(true)
    })

    it('已到期时立刻命中当前时间之后的下一个 :41 巡检点', () => {
      // 上次 3 天前，间隔 24h（已逾期），当前 14:20 -> 命中 14:41
      expect(
        computeNextDreamRunAt(
          {
            enabled: true,
            intervalHours: 24,
            lastRunAt: '2026-11-27T08:00:00.000Z',
          },
          new Date('2026-11-30T14:20:00.000Z'),
        ),
      ).toBe('2026-11-30T14:41:00.000Z')

      // 当前 14:45 -> 命中 15:41
      expect(
        computeNextDreamRunAt(
          {
            enabled: true,
            intervalHours: 24,
            lastRunAt: '2026-11-27T08:00:00.000Z',
          },
          new Date('2026-11-30T14:45:00.000Z'),
        ),
      ).toBe('2026-11-30T15:41:00.000Z')
    })

    it('刚好 :41:00.000Z 边界与超过 1ms 边界精确区分', () => {
      // dueAt 刚好落在一小时的 :41:00.000Z -> 当场命中该 :41
      const exactDue = computeNextDreamRunAt(
        {
          enabled: true,
          intervalHours: 1,
          lastRunAt: '2026-11-30T09:41:00.000Z',
        },
        new Date('2026-11-30T10:00:00.000Z'),
      )
      expect(exactDue).toBe('2026-11-30T10:41:00.000Z')
      expect(
        isModeScheduleDue(
          { enabled: true, intervalHours: 1, lastRunAt: '2026-11-30T09:41:00.000Z' },
          new Date(exactDue!),
        ),
      ).toBe(true)

      // dueAt 超过 :41 哪怕 1ms -> 滚到下一小时 :41
      expect(
        computeNextDreamRunAt(
          {
            enabled: true,
            intervalHours: 1,
            lastRunAt: '2026-11-30T09:41:00.001Z',
          },
          new Date('2026-11-30T10:00:00.000Z'),
        ),
      ).toBe('2026-11-30T11:41:00.000Z')

      // now 刚好在 :41:00.000Z 且从未运行 -> 命中该 :41；超过 1ms 则滚到下一小时 :41
      expect(
        computeNextDreamRunAt(
          { enabled: true, intervalHours: 24, lastRunAt: null },
          new Date('2026-11-30T10:41:00.000Z'),
        ),
      ).toBe('2026-11-30T10:41:00.000Z')
      expect(
        computeNextDreamRunAt(
          { enabled: true, intervalHours: 24, lastRunAt: null },
          new Date('2026-11-30T10:41:00.001Z'),
        ),
      ).toBe('2026-11-30T11:41:00.000Z')
    })

    it('enrichDreamSchedules 为三种模式分别填充 nextRunAt 并通过契约校验', () => {
      const now = new Date('2026-11-30T08:15:00.000Z')
      const enriched = enrichDreamSchedules(
        {
          standard: { enabled: true, intervalHours: 24, lastRunAt: '2026-11-30T06:00:00.000Z' },
          crossMemory: { enabled: true, intervalHours: 168, lastRunAt: null },
          tidy: { enabled: false, intervalHours: 72, lastRunAt: '2026-11-28T01:00:00.000Z' },
        },
        now,
      )

      expect(DreamModeScheduleState.parse(enriched.standard)).toEqual({
        enabled: true,
        intervalHours: 24,
        lastRunAt: '2026-11-30T06:00:00.000Z',
        nextRunAt: '2026-12-01T06:41:00.000Z',
      })
      expect(DreamModeScheduleState.parse(enriched.crossMemory)).toEqual({
        enabled: true,
        intervalHours: 168,
        lastRunAt: null,
        nextRunAt: '2026-11-30T08:41:00.000Z',
      })
      expect(DreamModeScheduleState.parse(enriched.tidy)).toEqual({
        enabled: false,
        intervalHours: 72,
        lastRunAt: '2026-11-28T01:00:00.000Z',
        nextRunAt: null,
      })
    })
  })

  describe('summarizeOrganizeModel', () => {
    it('未配置或引用失效时返回未配置摘要', () => {
      const emptyCatalog: StoredModelCatalog = {
        providers: [],
        bindings: emptyModelBindings(),
      }
      expect(
        OrganizeModelSummary.parse(
          summarizeOrganizeModel(resolveCatalogSlot(emptyCatalog, 'organize')),
        ),
      ).toEqual({
        configured: false,
        providerName: null,
        providerEnabled: false,
        model: null,
        label: null,
        reasoningEffort: 'default',
      })

      // 指向不存在的模型时同样回落为未配置
      const danglingCatalog: StoredModelCatalog = {
        providers: [],
        bindings: {
          ...emptyModelBindings(),
          organize: {
            modelRef: { providerId: 'p_gone', modelId: 'm_gone' },
            reasoningEffort: 'high',
          },
        },
      }
      expect(summarizeOrganizeModel(resolveCatalogSlot(danglingCatalog, 'organize'))).toEqual({
        configured: false,
        providerName: null,
        providerEnabled: false,
        model: null,
        label: null,
        reasoningEffort: 'default',
      })
    })

    it('所属渠道停用时保留模型信息并标记 providerEnabled 为 false', () => {
      const catalog: StoredModelCatalog = {
        providers: [
          {
            id: 'p_backup',
            name: '备用网关',
            baseUrl: 'https://api.example.com/v1',
            enabled: false,
            apiKey: null,
            models: [{ id: 'm_chat', kind: 'chat_llm', model: 'gpt-4o-mini', label: '轻快整理' }],
          },
        ],
        bindings: {
          ...emptyModelBindings(),
          organize: {
            modelRef: { providerId: 'p_backup', modelId: 'm_chat' },
            reasoningEffort: 'low',
          },
        },
      }

      expect(
        OrganizeModelSummary.parse(summarizeOrganizeModel(resolveCatalogSlot(catalog, 'organize'))),
      ).toEqual({
        configured: true,
        providerName: '备用网关',
        providerEnabled: false,
        model: 'gpt-4o-mini',
        label: '轻快整理',
        reasoningEffort: 'low',
      })
    })

    it('正常配置时映射渠道名、模型 ID、展示别名与思考等级，并兼容无别名情况', () => {
      const withLabel: StoredModelCatalog = {
        providers: [
          {
            id: 'p_main',
            name: '主力网关',
            baseUrl: 'https://api.example.com/v1',
            enabled: true,
            apiKey: null,
            models: [
              { id: 'm_pro', kind: 'chat_llm', model: 'gpt-5-mini', label: '深度整理主力' },
              { id: 'm_plain', kind: 'chat_llm', model: 'qwen3:32b', label: '   ' },
            ],
          },
        ],
        bindings: {
          ...emptyModelBindings(),
          organize: {
            modelRef: { providerId: 'p_main', modelId: 'm_pro' },
            reasoningEffort: 'medium',
          },
        },
      }

      const summaryWithLabel = summarizeOrganizeModel(resolveCatalogSlot(withLabel, 'organize'))
      expect(OrganizeModelSummary.parse(summaryWithLabel)).toEqual({
        configured: true,
        providerName: '主力网关',
        providerEnabled: true,
        model: 'gpt-5-mini',
        label: '深度整理主力',
        reasoningEffort: 'medium',
      })

      const withoutLabel: StoredModelCatalog = {
        ...withLabel,
        bindings: {
          ...withLabel.bindings,
          organize: {
            modelRef: { providerId: 'p_main', modelId: 'm_plain' },
            reasoningEffort: 'default',
          },
        },
      }
      expect(summarizeOrganizeModel(resolveCatalogSlot(withoutLabel, 'organize'))).toEqual({
        configured: true,
        providerName: '主力网关',
        providerEnabled: true,
        model: 'qwen3:32b',
        label: null,
        reasoningEffort: 'default',
      })

      // 完整 InboxResponse 契约解析校验
      expect(
        InboxResponse.parse({
          items: [],
          pendingCount: 0,
          tidyPendingCount: 3,
          dreamState: {
            enabled: true,
            intervalHours: 24,
            schedules: enrichDreamSchedules(
              {
                standard: { enabled: true, intervalHours: 24, lastRunAt: null },
                crossMemory: { enabled: false, intervalHours: 168, lastRunAt: null },
                tidy: { enabled: false, intervalHours: 72, lastRunAt: null },
              },
              new Date('2026-11-30T08:00:00.000Z'),
            ),
            running: false,
            progress: null,
            lastRunAt: null,
            lastOutcome: null,
            lastError: null,
            recentRuns: [],
          },
          organizeModel: summaryWithLabel,
        }).organizeModel.model,
      ).toBe('gpt-5-mini')
    })
  })

  describe('定时失败退避、上游致命故障暂停与历史异常结案', () => {
    const enabledState = (): StoredDreamState => ({
      ...DEFAULT_DREAM_STATE,
      enabled: true,
      intervalHours: 24,
      schedules: {
        standard: { enabled: true, intervalHours: 24, lastRunAt: null },
        crossMemory: { enabled: true, intervalHours: 168, lastRunAt: null },
        tidy: { enabled: true, intervalHours: 72, lastRunAt: null },
      },
      standardCatchupTimestamps: [],
      catchupPausedByFailure: false,
      recentRuns: [],
    })

    it('普通连续失败按退避阶梯拉长下次触发点，避免每小时空撞', () => {
      expect(DREAM_FAILURE_BACKOFF_HOURS).toEqual([2, 6, 12, 24])
      let state = enabledState()
      const baseMs = Date.parse('2026-12-12T00:42:00.000Z')

      // 连续 4 次普通失败：分别设置 2h / 6h / 12h / 24h 退避
      const expectedHours = [2, 6, 12, 24]
      for (let i = 0; i < expectedHours.length; i++) {
        const createdAt = new Date(baseMs + i * 3_600_000).toISOString()
        state = applyRecordedDreamRuns(state, [
          {
            id: `fail-${i}`,
            trigger: 'scheduled',
            mode: 'cross_memory',
            outcome: 'failed',
            considered: 5,
            suggested: 0,
            error: '上游网关超时',
            params: { scope: 'full_corpus' },
            createdAt,
          },
        ])
        expect(state.schedules.crossMemory.consecutiveFailures).toBe(i + 1)
        const expectedRetryMs = Date.parse(createdAt) + expectedHours[i]! * 3_600_000
        expect(state.schedules.crossMemory.retryAfter).toBe(new Date(expectedRetryMs).toISOString())
        // 退避窗口内不触发，到达后才重新到期
        expect(
          isModeScheduleDue(state.schedules.crossMemory, new Date(expectedRetryMs - 60_000)),
        ).toBe(false)
        expect(isModeScheduleDue(state.schedules.crossMemory, new Date(expectedRetryMs))).toBe(true)

        const enriched = enrichDreamSchedules(state.schedules, new Date(expectedRetryMs - 60_000))
        expect(enriched.crossMemory.pausedReason).toBe('backoff')
        expect(enriched.crossMemory.consecutiveFailures).toBe(i + 1)
        expect(enriched.crossMemory.nextRunAt).toBe(
          computeNextDreamRunAt(state.schedules.crossMemory, new Date(expectedRetryMs - 60_000)),
        )
      }

      // 反序列化完整保留退避字段
      const reparsed = parseStoredDreamState(state)
      expect(reparsed.schedules.crossMemory.consecutiveFailures).toBe(4)
      expect(reparsed.schedules.crossMemory.retryAfter).toBe(state.schedules.crossMemory.retryAfter)
    })

    it('上游致命故障（fatalAbort）暂停全部定时模式，成功运行或清除故障后立即恢复', () => {
      const state = applyRecordedDreamRuns(
        enabledState(),
        [
          {
            id: 'fatal-1',
            trigger: 'scheduled',
            mode: 'cross_memory',
            outcome: 'failed',
            considered: 10,
            suggested: 0,
            error: '连续 3 次触发上游额度不足，已中止剩余批次',
            params: { scope: 'full_corpus' },
            createdAt: '2026-12-12T01:42:00.000Z',
          },
        ],
        { fatalAbort: true },
      )

      const now = new Date('2026-12-12T02:41:00.000Z')
      expect(state.schedules.crossMemory.pausedByUpstreamFatal).toBe(true)
      expect(state.schedules.standard.pausedByUpstreamFatal).toBe(true)
      expect(state.schedules.tidy.pausedByUpstreamFatal).toBe(true)
      expect(state.catchupPausedByFailure).toBe(true)

      expect(isModeScheduleDue(state.schedules.crossMemory, now)).toBe(false)
      expect(isModeScheduleDue(state.schedules.standard, now)).toBe(false)
      expect(computeNextDreamRunAt(state.schedules.crossMemory, now)).toBeNull()

      const enriched = enrichDreamSchedules(state.schedules, now)
      expect(enriched.crossMemory.pausedReason).toBe('upstream_fatal')
      expect(enriched.crossMemory.nextRunAt).toBeNull()
      expect(enriched.standard.pausedReason).toBe('upstream_fatal')

      // 一次手动 cross_memory 成功运行后，全部模式的致命暂停均自动解除，且较早失败自动结案
      const recovered = applyRecordedDreamRuns(state, [
        {
          id: 'manual-ok',
          trigger: 'manual',
          mode: 'cross_memory',
          outcome: 'ok',
          considered: 48,
          suggested: 2,
          error: null,
          params: { scope: 'full_corpus' },
          createdAt: '2026-12-12T07:40:00.000Z',
        },
      ])
      expect(recovered.schedules.crossMemory.pausedByUpstreamFatal).toBeUndefined()
      expect(recovered.schedules.standard.pausedByUpstreamFatal).toBeUndefined()
      expect(recovered.schedules.tidy.pausedByUpstreamFatal).toBeUndefined()
      expect(recovered.catchupPausedByFailure).toBe(false)
      expect(recovered.recentRuns.find((r) => r.id === 'fatal-1')?.retriedByRunId).toBe('manual-ok')

      // applyClearDreamScheduleFailurePauses 亦可一次性清除故障暂停
      const cleared = applyClearDreamScheduleFailurePauses(state)
      expect(cleared?.schedules.crossMemory.pausedByUpstreamFatal).toBeUndefined()
      expect(cleared?.catchupPausedByFailure).toBe(false)
      expect(applyClearDreamScheduleFailurePauses(cleared!)).toBeNull()

      // applyDreamConfigPatch 仅清理关闭或重新开启的模式，不误清其他模式
      const toggledOff = applyDreamConfigPatch(state, { tidy: { enabled: false } })
      expect(toggledOff.schedules.tidy.pausedByUpstreamFatal).toBeUndefined()
      expect(toggledOff.schedules.crossMemory.pausedByUpstreamFatal).toBe(true)
    })

    it('applyDreamRunRetried 与 applyRecordedDreamRuns 批量结案同范围历史失败且不被错误 skipped 误结案', () => {
      let state = enabledState()
      for (const [id, ts] of [
        ['cm-1', '2026-12-12T01:42:00.000Z'],
        ['cm-2', '2026-12-12T02:42:00.000Z'],
        ['cm-3', '2026-12-12T03:42:00.000Z'],
      ] as const) {
        state = applyRecordedDreamRuns(state, [
          {
            id,
            trigger: 'scheduled',
            mode: 'cross_memory',
            outcome: 'failed',
            considered: 10,
            suggested: 0,
            error: '上游额度不足',
            params: { scope: 'full_corpus' },
            createdAt: ts,
          },
        ])
      }
      state = applyRecordedDreamRuns(state, [
        {
          id: 'tidy-1',
          trigger: 'manual',
          mode: 'tidy',
          outcome: 'failed',
          considered: 2,
          suggested: 0,
          error: '超时',
          params: { limit: 10, pinnedFirst: true },
          createdAt: '2026-12-12T03:50:00.000Z',
        },
      ])

      // 带 error 的 skipped（如未配置模型）不能结案历史失败
      const afterErrSkip = applyRecordedDreamRuns(state, [
        {
          id: 'cm-skip-err',
          trigger: 'manual',
          mode: 'cross_memory',
          outcome: 'skipped',
          considered: 0,
          suggested: 0,
          error: '未配置对话模型',
          params: { scope: 'full_corpus' },
          createdAt: '2026-12-12T04:00:00.000Z',
        },
      ])
      expect(afterErrSkip.recentRuns.find((r) => r.id === 'cm-3')?.retriedByRunId).toBeUndefined()

      // 重试 cm-3 同时结案 cm-1 / cm-2 / cm-3，不影响不同模式的 tidy-1
      const retried = applyDreamRunRetried(state, 'cm-3', 'retry-job-99', {
        mode: 'cross_memory',
        params: { scope: 'full_corpus' },
      })
      expect(retried).not.toBeNull()
      for (const id of ['cm-1', 'cm-2', 'cm-3']) {
        expect(retried!.recentRuns.find((r) => r.id === id)?.retriedByRunId).toBe('retry-job-99')
      }
      expect(retried!.recentRuns.find((r) => r.id === 'tidy-1')?.retriedByRunId).toBeUndefined()

      // 较早记录发起重试时不得误结案更新的失败记录，且绝不自结案（run.id === retriedByRunId）
      const retriedOlder = applyDreamRunRetried(state, 'cm-2', 'cm-3', {
        mode: 'cross_memory',
        params: { scope: 'full_corpus' },
      })
      expect(retriedOlder!.recentRuns.find((r) => r.id === 'cm-3')?.retriedByRunId).toBeUndefined()
      expect(retriedOlder!.recentRuns.find((r) => r.id === 'cm-2')?.retriedByRunId).toBe('cm-3')
      expect(retriedOlder!.recentRuns.find((r) => r.id === 'cm-1')?.retriedByRunId).toBe('cm-3')
    })

    it('partial/带错 skipped 不误结案或误解暂停，远期周期手动失败不误报 backoff，追赶守卫尊重定时暂停', () => {
      // 1) partial（即使含正进展或带 fatalAbort）绝不结案较早失败
      let state = applyRecordedDreamRuns(enabledState(), [
        {
          id: 'cm-old-fail',
          trigger: 'scheduled',
          mode: 'cross_memory',
          outcome: 'failed',
          considered: 10,
          suggested: 0,
          error: '额度不足',
          params: { scope: 'full_corpus' },
          createdAt: '2026-12-12T01:42:00.000Z',
        },
      ])
      state = applyRecordedDreamRuns(
        state,
        [
          {
            id: 'cm-partial-fatal',
            trigger: 'manual',
            mode: 'cross_memory',
            outcome: 'partial',
            considered: 10,
            suggested: 1,
            error: '连续 3 次触发上游额度不足，已中止剩余批次',
            abortedReason: '连续 3 次触发上游额度不足，已中止剩余批次',
            failedItems: [
              { shortId: 'm-234abc', title: '测试', kind: 'cross_memory', reason: 'HTTP 429' },
            ],
            params: { scope: 'full_corpus' },
            createdAt: '2026-12-12T02:00:00.000Z',
          },
        ],
        { fatalAbort: true, succeededCount: 1 },
      )
      expect(state.recentRuns.find((r) => r.id === 'cm-old-fail')?.retriedByRunId).toBeUndefined()
      expect(state.schedules.crossMemory.pausedByUpstreamFatal).toBe(true)
      expect(state.schedules.standard.pausedByUpstreamFatal).toBe(true)

      // 2) 零 LLM 调用的 skipped（无错或带错）均不得解除 pausedByUpstreamFatal，且带错 skipped 不清 catchupPausedByFailure
      const afterErrSkipStd = applyRecordedDreamRuns(state, [
        {
          id: 'std-skip-err',
          trigger: 'manual',
          mode: 'standard',
          outcome: 'skipped',
          considered: 0,
          suggested: 0,
          error: '未配置对话模型',
          createdAt: '2026-12-12T02:10:00.000Z',
        },
      ])
      expect(afterErrSkipStd.catchupPausedByFailure).toBe(true)
      expect(afterErrSkipStd.schedules.standard.pausedByUpstreamFatal).toBe(true)

      const afterCleanSkipStd = applyRecordedDreamRuns(afterErrSkipStd, [
        {
          id: 'std-skip-clean',
          trigger: 'manual',
          mode: 'standard',
          outcome: 'skipped',
          considered: 0,
          suggested: 0,
          error: null,
          createdAt: '2026-12-12T02:20:00.000Z',
        },
      ])
      expect(afterCleanSkipStd.schedules.standard.pausedByUpstreamFatal).toBe(true)
      expect(afterCleanSkipStd.catchupPausedByFailure).toBe(true)

      // 非致命失败后，定向无错 skipped 亦不得清除 catchupPausedByFailure
      const nonFatalStdFail = applyRecordedDreamRuns(enabledState(), [
        {
          id: 'std-fail-transient',
          trigger: 'scheduled',
          mode: 'standard',
          outcome: 'failed',
          considered: 5,
          suggested: 0,
          error: '网关超时',
          createdAt: '2026-12-12T01:42:00.000Z',
        },
      ])
      expect(nonFatalStdFail.catchupPausedByFailure).toBe(true)
      const afterTargetedSkip = applyRecordedDreamRuns(nonFatalStdFail, [
        {
          id: 'std-targeted-skip',
          trigger: 'manual',
          mode: 'standard',
          outcome: 'skipped',
          considered: 0,
          suggested: 0,
          error: null,
          params: { targetShortIds: ['m-234aa1'] },
          createdAt: '2026-12-12T02:00:00.000Z',
        },
      ])
      expect(afterTargetedSkip.catchupPausedByFailure).toBe(true)

      // 3) evaluateStandardCatchup 在定时处于 upstream_fatal 或 backoff 时严格不触发追赶且不叠加重复原因
      const catchupWhenFatal = evaluateStandardCatchup({
        schedule: afterCleanSkipStd.schedules.standard,
        standardCatchupTimestamps: [],
        catchupPausedByFailure: false,
        lastStandardFinishedAt: null,
        pending: { total: 24, entries: 12, episodes: 12, cooldown: 0 },
        now: new Date('2026-12-12T03:41:00.000Z'),
        organizeEnabled: true,
      })
      expect(catchupWhenFatal).toMatchObject({
        shouldEnqueue: false,
        catchupActive: false,
        pausedReason: null,
      })

      // 4) 刚跑过不久、正常下次在 7 天后的模式手动偶发失败，不误报 backoff
      const freshWeekly = applyRecordedDreamRuns(
        {
          ...enabledState(),
          schedules: {
            ...enabledState().schedules,
            crossMemory: {
              enabled: true,
              intervalHours: 168,
              lastRunAt: '2026-12-12T01:00:00.000Z',
            },
          },
        },
        [
          {
            id: 'cm-manual-blip',
            trigger: 'manual',
            mode: 'cross_memory',
            outcome: 'failed',
            considered: 5,
            suggested: 0,
            error: '偶发超时',
            params: { scope: 'full_corpus' },
            createdAt: '2026-12-12T02:00:00.000Z',
          },
        ],
      )
      expect(
        resolveSchedulePausedReason(
          freshWeekly.schedules.crossMemory,
          new Date('2026-12-12T02:30:00.000Z'),
        ),
      ).toBeNull()

      // 5) 关闭或重开 standard 定时开关同步清零 catchupPausedByFailure
      const stdToggledOff = applyDreamConfigPatch(afterErrSkipStd, { enabled: false })
      expect(stdToggledOff.catchupPausedByFailure).toBe(false)
      expect(stdToggledOff.schedules.standard.pausedByUpstreamFatal).toBeUndefined()
      expect(stdToggledOff.schedules.crossMemory.pausedByUpstreamFatal).toBe(true)
    })
  })
})
