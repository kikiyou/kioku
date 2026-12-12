import type { DreamState } from '@kioku/contracts'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

import BackgroundTaskIssuesSection from '../components/BackgroundTaskIssuesSection.vue'
import { mergeTaskHistory, splitTaskHistory, type TaskIssueGroup } from '../taskCenter'

function makeDreamState(overrides: Partial<DreamState> = {}): DreamState {
  return {
    enabled: false,
    intervalHours: 24,
    lastRunAt: null,
    lastOutcome: null,
    lastError: null,
    running: false,
    progress: null,
    recentRuns: [],
    ...overrides,
  }
}

async function renderIssues(props: {
  groups: readonly TaskIssueGroup[]
  dreamState: DreamState | null
  retryingKey?: string | null
  backfillRunning?: boolean
  startingBackfill?: boolean
}): Promise<string> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/memories/:shortId?', name: 'memories', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push('/memories')
  await router.isReady()
  const app = createSSRApp({
    render: () =>
      h(BackgroundTaskIssuesSection, {
        groups: props.groups,
        dreamState: props.dreamState,
        retryingKey: props.retryingKey ?? null,
        backfillRunning: props.backfillRunning ?? false,
        startingBackfill: props.startingBackfill ?? false,
      }),
  })
  app.use(router)
  return renderToString(app)
}

describe('BackgroundTaskIssuesSection', () => {
  it('同类连续失败折叠为单张卡片并标注连续次数，执行中/排队中禁用重试按钮', async () => {
    const failedRuns = [
      {
        id: 'cm-3',
        trigger: 'scheduled' as const,
        mode: 'cross_memory' as const,
        outcome: 'failed' as const,
        considered: 10,
        suggested: 0,
        error: '连续 3 次触发上游额度不足，已中止剩余批次',
        params: { scope: 'full_corpus' as const },
        createdAt: '2026-12-12T06:42:00.000Z',
      },
      {
        id: 'cm-2',
        trigger: 'scheduled' as const,
        mode: 'cross_memory' as const,
        outcome: 'failed' as const,
        considered: 10,
        suggested: 0,
        error: '连续 3 次触发上游额度不足，已中止剩余批次',
        params: { scope: 'full_corpus' as const },
        createdAt: '2026-12-12T05:42:00.000Z',
      },
      {
        id: 'cm-1',
        trigger: 'scheduled' as const,
        mode: 'cross_memory' as const,
        outcome: 'failed' as const,
        considered: 10,
        suggested: 0,
        error: '连续 3 次触发上游额度不足，已中止剩余批次',
        params: { scope: 'full_corpus' as const },
        createdAt: '2026-12-12T04:42:00.000Z',
      },
    ]

    const idleState = makeDreamState({ recentRuns: failedRuns })
    const { issueGroups } = splitTaskHistory(mergeTaskHistory(idleState, null))
    expect(issueGroups).toHaveLength(1)

    const idleHtml = await renderIssues({ groups: issueGroups, dreamState: idleState })
    expect(idleHtml).toContain('异常任务（1）')
    expect(idleHtml).toContain('连续 3 次')
    expect(idleHtml).toContain('立即重试')

    const runningState = makeDreamState({
      ...idleState,
      running: true,
      activeTask: {
        id: 'run-active',
        mode: 'cross_memory',
        trigger: 'manual',
        params: { scope: 'full_corpus' },
        enqueuedAt: '2026-12-12T07:37:00.000Z',
      },
    })
    const runningHtml = await renderIssues({ groups: issueGroups, dreamState: runningState })
    expect(runningHtml).toContain('执行中')
    expect(runningHtml).not.toContain('立即重试')

    const queuedState = makeDreamState({
      ...idleState,
      running: true,
      activeTask: {
        id: 'run-std',
        mode: 'standard',
        trigger: 'manual',
        enqueuedAt: '2026-12-12T07:37:00.000Z',
      },
      queued: [
        {
          id: 'run-q',
          mode: 'cross_memory',
          trigger: 'manual',
          params: { scope: 'full_corpus' },
          enqueuedAt: '2026-12-12T07:38:00.000Z',
        },
      ],
    })
    const queuedHtml = await renderIssues({ groups: issueGroups, dreamState: queuedState })
    expect(queuedHtml).toContain('已在队列')
    expect(queuedHtml).not.toContain('立即重试')
  })
})
