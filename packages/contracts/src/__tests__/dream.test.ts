import { describe, expect, it } from 'vitest'

import {
  doesDreamTaskCover,
  DreamModeScheduleState,
  dreamTaskDedupeKey,
  dreamTaskSignature,
} from '../dream'

describe('dream 任务签名、范围覆盖与调度暂停契约', () => {
  it('dreamTaskDedupeKey 忽略 forceRegenerate 并规范化模式默认参数', () => {
    expect(dreamTaskDedupeKey({ mode: 'cross_memory' })).toBe(
      dreamTaskDedupeKey({ mode: 'cross_memory', scope: 'full_corpus' }),
    )
    expect(
      dreamTaskDedupeKey({
        mode: 'tidy',
        limit: 10,
        pinnedFirst: true,
        targetShortIds: ['m-234abc'],
      }),
    ).toBe(
      dreamTaskSignature({
        mode: 'tidy',
        limit: 10,
        pinnedFirst: true,
        targetShortIds: ['m-234abc'],
        forceRegenerate: false,
      }),
    )
    expect(
      dreamTaskDedupeKey({
        mode: 'tidy',
        targetShortIds: ['m-234abc'],
      }),
    ).toBe(
      dreamTaskDedupeKey({
        mode: 'tidy',
        targetShortIds: ['m-234ABC'],
      }),
    )
  })

  it('doesDreamTaskCover 准确判断各模式同签名与超集范围覆盖', () => {
    // 跨模式永不覆盖
    expect(doesDreamTaskCover({ mode: 'standard', params: { all: true } }, { mode: 'tidy' })).toBe(
      false,
    )

    // cross_memory: full_corpus 覆盖 full_corpus 与 incremental；incremental 不覆盖 full_corpus
    expect(
      doesDreamTaskCover(
        { mode: 'cross_memory', params: { scope: 'full_corpus' } },
        { mode: 'cross_memory', params: { scope: 'full_corpus' } },
      ),
    ).toBe(true)
    expect(
      doesDreamTaskCover(
        { mode: 'cross_memory', params: { scope: 'full_corpus' } },
        { mode: 'cross_memory', params: { scope: 'incremental' } },
      ),
    ).toBe(true)
    expect(
      doesDreamTaskCover(
        { mode: 'cross_memory', params: { scope: 'incremental' } },
        { mode: 'cross_memory', params: { scope: 'full_corpus' } },
      ),
    ).toBe(false)
    expect(
      doesDreamTaskCover(
        { mode: 'cross_memory', params: { scope: 'full_corpus' } },
        { mode: 'cross_memory', params: { targetShortIds: ['m-234abc'] } },
      ),
    ).toBe(true)

    // standard: all 覆盖普通与定向；普通覆盖普通但不覆盖 all 或定向
    expect(
      doesDreamTaskCover({ mode: 'standard', params: { all: true } }, { mode: 'standard' }),
    ).toBe(true)
    expect(
      doesDreamTaskCover(
        { mode: 'standard', params: { all: true } },
        { mode: 'standard', params: { targetShortIds: ['m-234abc'] } },
      ),
    ).toBe(true)
    expect(doesDreamTaskCover({ mode: 'standard' }, { mode: 'standard' })).toBe(true)
    expect(
      doesDreamTaskCover({ mode: 'standard' }, { mode: 'standard', params: { all: true } }),
    ).toBe(false)
    expect(
      doesDreamTaskCover(
        { mode: 'standard' },
        { mode: 'standard', params: { targetShortIds: ['m-234abc'] } },
      ),
    ).toBe(false)

    // tidy: all 覆盖全部；同 pinnedFirst 下更大 limit 覆盖更小 limit
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { all: true } },
        { mode: 'tidy', params: { limit: 20, pinnedFirst: true } },
      ),
    ).toBe(true)
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { limit: 20, pinnedFirst: true } },
        { mode: 'tidy', params: { limit: 10, pinnedFirst: true } },
      ),
    ).toBe(true)
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { limit: 10, pinnedFirst: true } },
        { mode: 'tidy', params: { limit: 20, pinnedFirst: true } },
      ),
    ).toBe(false)
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { limit: 20, pinnedFirst: false } },
        { mode: 'tidy', params: { limit: 10, pinnedFirst: true } },
      ),
    ).toBe(false)

    // 定向任务：超集短 ID 覆盖子集，且仅覆盖无提前中止的 partial 对应失败项
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { targetShortIds: ['m-234abc', 'm-345xyz'] } },
        { mode: 'tidy', params: { targetShortIds: ['m-234abc'] } },
      ),
    ).toBe(true)
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { targetShortIds: ['m-234abc'] } },
        {
          mode: 'tidy',
          outcome: 'partial',
          failedItems: [{ shortId: 'm-234abc' }],
        },
      ),
    ).toBe(true)
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { targetShortIds: ['m-234abc'] } },
        {
          mode: 'tidy',
          outcome: 'partial',
          abortedReason: '连续限流中止',
          failedItems: [{ shortId: 'm-234abc' }],
        },
      ),
    ).toBe(false)
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { targetShortIds: ['m-234abc'] } },
        {
          mode: 'tidy',
          outcome: 'failed',
          failedItems: [{ shortId: 'm-234abc' }],
        },
      ),
    ).toBe(false)

    // forceRegenerate 守卫：普通任务不得覆盖强刷重新整理，强刷可覆盖普通与强刷
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { all: true } },
        { mode: 'tidy', params: { all: true, forceRegenerate: true } },
      ),
    ).toBe(false)
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { all: true, forceRegenerate: true } },
        { mode: 'tidy', params: { all: true } },
      ),
    ).toBe(true)
    expect(
      doesDreamTaskCover(
        { mode: 'tidy', params: { all: true, forceRegenerate: true } },
        { mode: 'tidy', params: { all: true, forceRegenerate: true } },
      ),
    ).toBe(true)
  })

  it('DreamModeScheduleState 支持可选 pausedReason 与 consecutiveFailures 字段', () => {
    expect(
      DreamModeScheduleState.parse({
        enabled: true,
        intervalHours: 168,
        lastRunAt: null,
        nextRunAt: null,
        consecutiveFailures: 3,
        pausedReason: 'upstream_fatal',
      }),
    ).toMatchObject({
      consecutiveFailures: 3,
      pausedReason: 'upstream_fatal',
    })

    expect(
      DreamModeScheduleState.parse({
        enabled: true,
        intervalHours: 24,
        lastRunAt: null,
        nextRunAt: '2026-12-12T10:41:00.000Z',
        consecutiveFailures: 2,
        pausedReason: 'backoff',
      }),
    ).toMatchObject({
      consecutiveFailures: 2,
      pausedReason: 'backoff',
    })
  })
})
