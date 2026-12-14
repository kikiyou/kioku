import type {
  DreamSuggestionView,
  EntryDetailResponse,
  InboxResponse,
  MeResponse,
  ReorganizeSuggestionsResponse,
} from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

import { api } from '../api/endpoints'
import AccountDataSettings from '../components/AccountDataSettings.vue'
import DreamSuggestionCard from '../components/DreamSuggestionCard.vue'
import MemoryEpisodeActions from '../components/MemoryEpisodeActions.vue'
import OrganizeReorganizeAllAction from '../components/OrganizeReorganizeAllAction.vue'
import {
  cancelUnsavedConfirm,
  resolveUnsavedConfirm,
  unsavedConfirmState,
} from '../composables/unsavedChanges'
import { LOGOUT } from '../composables/useLogout'
import { ME_KEY } from '../composables/useSession'
import { formatReorganizeToast } from '../organizeTriggers'
import MemoriesPage from '../pages/MemoriesPage.vue'

interface SsrMountResult<T = Record<string, unknown>> {
  html: string
  exposed: T | null
  setupState: Record<string, unknown> | null
  queryClient: QueryClient
}

async function renderComponent<T = Record<string, unknown>>(
  component: unknown,
  props: Record<string, unknown>,
  options: {
    path?: string
    seedQueryCache?: (qc: QueryClient) => void
  } = {},
): Promise<SsrMountResult<T>> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/memories', name: 'memories', component: { render: () => null } },
      { path: '/organize', name: 'organize', component: { render: () => null } },
      { path: '/credentials', name: 'credentials', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push(options.path ?? '/organize')
  await router.isReady()

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        enabled: false,
      },
    },
  })
  options.seedQueryCache?.(queryClient)

  let exposed: T | null = null
  let setupState: Record<string, unknown> | null = null
  const app = createSSRApp({
    render: () => h(component as never, props as never),
  })
  app.mixin({
    created() {
      const internal = this.$ as unknown as {
        type?: unknown
        exposed?: T | null
        setupState?: Record<string, unknown>
      }
      if (internal.type === component) {
        if (internal.exposed) exposed = internal.exposed
        if (internal.setupState) setupState = internal.setupState
      }
    },
  })
  app.provide(LOGOUT, () => Promise.resolve())
  app.use(router)
  app.use(VueQueryPlugin, { queryClient })
  const html = await renderToString(app)
  return { html, exposed, setupState, queryClient }
}

function makeMe(hasChatModel: boolean): MeResponse {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    username: 'owner',
    displayName: 'Owner',
    locale: 'zh-CN',
    hasMasterKey: true,
    hasChatModel,
    hasEmbeddingModel: true,
    modelOnboardingPending: false,
    features: { credentials: true },
    version: '0.7.0',
  }
}

function makeSuggestion(overrides: Partial<DreamSuggestionView> = {}): DreamSuggestionView {
  const entryId = overrides.entryIds?.[0] ?? '11111111-1111-4111-8111-111111111111'
  return {
    id: overrides.id ?? '22222222-2222-4222-8222-222222222222',
    kind: overrides.kind ?? 'update',
    entryIds: overrides.entryIds ?? [entryId],
    entryVersions: overrides.entryVersions ?? [2],
    keepId: overrides.keepId ?? entryId,
    entries: overrides.entries ?? [
      {
        id: entryId,
        shortId: 'm-234abc',
        kind: 'entry',
        title: '网关配置规范',
        summary: '监听与反代说明',
        content: '服务监听本机回环地址 127.0.0.1:18920。',
        disclosure: null,
        isPinned: false,
        bootMode: 'none',
        envs: [],
        realms: [],
        projects: ['kioku'],
        runtimes: [],
        topics: ['gateway'],
        verifiedAt: null,
        lastChangeSummary: null,
        version: 2,
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ],
    proposedTitle: null,
    proposedSummary: null,
    proposedContent: '服务监听本机回环地址 127.0.0.1:18920，仅经反代暴露。',
    proposedDisclosure: null,
    proposedChangeSummary: '补充反代边界',
    archivedNotes: null,
    proposedTopics: null,
    proposedEnvs: null,
    proposedRealms: null,
    proposedProjects: null,
    proposedRuntimes: null,
    proposedLinks: null,
    proposedBootMode: null,
    reason: '根据近期会话补充反代监听边界',
    status: 'pending',
    createdAt: '2026-12-01T08:00:00Z',
    decidedAt: null,
    ...overrides,
  }
}

function makeEpisodeDetail(): EntryDetailResponse {
  return {
    entry: {
      id: '00000000-0000-4000-8000-000000000099',
      shortId: 'm-345bcd',
      kind: 'episode',
      title: '排查摘要',
      summary: null,
      content: '记录一次故障排查过程。',
      disclosure: null,
      isPinned: false,
      bootMode: 'none',
      envs: [],
      realms: ['work'],
      projects: ['kioku'],
      runtimes: ['claudecode'],
      topics: [],
      deviceKey: 'dev-mac',
      projectSlug: 'kioku',
      validTo: '2099-01-01T00:00:00Z',
      verifiedAt: null,
      lastChangeSummary: null,
      version: 1,
      dreamChecked: false,
      createdAt: '2026-12-01T08:00:00Z',
      updatedAt: '2026-12-01T08:00:00Z',
      deletedAt: null,
    },
    outboundLinks: [],
    backlinks: [],
  }
}

function makeInboxCache(pendingCount: number): InboxResponse {
  return {
    items: [],
    pendingCount,
    tidyPendingCount: 0,
    dreamState: {
      enabled: true,
      intervalHours: 24,
      running: false,
      lastRunAt: null,
      lastOutcome: null,
      lastError: null,
      recentRuns: [],
    },
    organizeModel: {
      configured: true,
      providerName: 'OpenAI',
      providerEnabled: true,
      model: 'gpt-4.1',
      label: 'GPT-4.1',
      reasoningEffort: 'default',
    },
  }
}

describe('待确认建议重新整理、记忆页穿透与切换语言提示 UI', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    cancelUnsavedConfirm()
    const toast = useToast()
    toast.toasts.value = []
  })

  it('DreamSuggestionCard 审校台呈现「重新整理」按钮，模型未启用时禁用，触发前校验草稿并发出事件', async () => {
    const suggestion = makeSuggestion()
    const emitted: string[] = []

    const enabledMount = await renderComponent<{
      requestReorganize: () => Promise<void>
      openEditor: () => void
    }>(
      DreamSuggestionCard,
      {
        suggestion,
        busy: false,
        layout: 'inspector',
        onReorganize: (id: string) => emitted.push(id),
      },
      {
        seedQueryCache: (qc) => qc.setQueryData(ME_KEY, makeMe(true)),
      },
    )
    expect(enabledMount.html).toContain('重新整理')
    expect(enabledMount.html).not.toContain('请先在设置中启用对话模型')

    await enabledMount.exposed?.requestReorganize()
    expect(emitted).toEqual([suggestion.id])

    // 未启用对话模型时展示禁用提示且阻断触发
    emitted.length = 0
    const disabledMount = await renderComponent<{ requestReorganize: () => Promise<void> }>(
      DreamSuggestionCard,
      {
        suggestion,
        busy: false,
        layout: 'inspector',
        onReorganize: (id: string) => emitted.push(id),
      },
      {
        seedQueryCache: (qc) => qc.setQueryData(ME_KEY, makeMe(false)),
      },
    )
    expect(disabledMount.html).toContain('重新整理')
    expect(disabledMount.html).toContain('请先在设置中启用对话模型')
    await disabledMount.exposed?.requestReorganize()
    expect(emitted).toEqual([])

    // 重新整理进行中（reorganizing=true）：应用/编辑/重整操作及快捷键守卫全部锁定
    emitted.length = 0
    const reorganizingMount = await renderComponent<{
      canApplyDirect: () => boolean
      canOpenEditor: () => boolean
      isEditing: () => boolean
      openEditor: () => void
      requestReorganize: () => Promise<void>
    }>(
      DreamSuggestionCard,
      {
        suggestion,
        busy: false,
        reorganizing: true,
        layout: 'inspector',
        onReorganize: (id: string) => emitted.push(id),
      },
      {
        seedQueryCache: (qc) => qc.setQueryData(ME_KEY, makeMe(true)),
      },
    )
    expect(reorganizingMount.exposed).not.toBeNull()
    expect(reorganizingMount.exposed!.canApplyDirect()).toBe(false)
    expect(reorganizingMount.exposed!.canOpenEditor()).toBe(false)
    reorganizingMount.exposed!.openEditor()
    expect(reorganizingMount.exposed!.isEditing()).toBe(false)
    await reorganizingMount.exposed!.requestReorganize()
    expect(emitted).toEqual([])
  })

  it('OrganizeReorganizeAllAction 按模型与待确认数量显隐，并经二次确认调用全部重新整理接口', async () => {
    const hiddenNoItems = await renderComponent(OrganizeReorganizeAllAction, {
      pendingCount: 0,
      hasChatModel: true,
    })
    expect(hiddenNoItems.html).not.toContain('重新整理全部')

    const hiddenNoModel = await renderComponent(OrganizeReorganizeAllAction, {
      pendingCount: 3,
      hasChatModel: false,
    })
    expect(hiddenNoModel.html).not.toContain('重新整理全部')

    const reorganizedPayloads: ReorganizeSuggestionsResponse[] = []
    const apiSpy = vi.spyOn(api, 'reorganizeSuggestions').mockResolvedValue({
      deletedCount: 3,
      rewoundCount: 2,
      enqueued: [
        {
          mode: 'standard',
          targetCount: 2,
          result: { started: true, status: 'started', position: 0, jobId: 'j1', runId: 'j1' },
        },
      ],
    })

    const visibleMount = await renderComponent<{
      openConfirm: () => Promise<void>
      confirmReorganizeAll: () => Promise<void>
      isConfirmOpen: () => boolean
    }>(OrganizeReorganizeAllAction, {
      pendingCount: 3,
      hasChatModel: true,
      onReorganized: (res: ReorganizeSuggestionsResponse) => reorganizedPayloads.push(res),
    })
    expect(visibleMount.html).toContain('重新整理全部')
    expect(visibleMount.exposed).not.toBeNull()
    expect(visibleMount.exposed!.isConfirmOpen()).toBe(false)

    await visibleMount.exposed!.openConfirm()
    expect(visibleMount.exposed!.isConfirmOpen()).toBe(true)
    await visibleMount.exposed!.confirmReorganizeAll()
    expect(visibleMount.exposed!.isConfirmOpen()).toBe(false)

    expect(apiSpy).toHaveBeenCalledWith({ all: true })
    expect(reorganizedPayloads).toHaveLength(1)
    expect(reorganizedPayloads[0]!.deletedCount).toBe(3)

    const toast = useToast()
    expect(toast.toasts.value.some((t) => t.title === '已移除 3 条待确认建议并开始重新整理')).toBe(
      true,
    )
  })

  it('formatReorganizeToast 覆盖无建议、仅清理失效、单条/全量启动、排队与队列满降级提示', () => {
    expect(formatReorganizeToast({ deletedCount: 0, rewoundCount: 0, enqueued: [] })).toEqual({
      title: '当前暂无可重新整理的待确认建议',
      color: 'neutral',
    })
    expect(formatReorganizeToast({ deletedCount: 2, rewoundCount: 0, enqueued: [] })).toEqual({
      title: '已移除 2 条失效待确认建议',
      color: 'neutral',
    })
    expect(
      formatReorganizeToast(
        {
          deletedCount: 1,
          rewoundCount: 1,
          enqueued: [
            {
              mode: 'standard',
              targetCount: 1,
              result: { started: true, status: 'started', position: 0, jobId: 'j1', runId: 'j1' },
            },
          ],
        },
        true,
      ),
    ).toEqual({
      title: '已移除此条建议并开始重新整理',
      color: 'success',
    })
    expect(
      formatReorganizeToast(
        {
          deletedCount: 1,
          rewoundCount: 1,
          enqueued: [
            {
              mode: 'standard',
              targetCount: 1,
              result: { started: true, status: 'queued', position: 2, jobId: 'j2', runId: 'j2' },
            },
          ],
        },
        true,
      ),
    ).toEqual({
      title: '已移除此条建议，重新整理已加入队列',
      color: 'success',
    })
    expect(
      formatReorganizeToast({
        deletedCount: 4,
        rewoundCount: 4,
        enqueued: [
          {
            mode: 'standard',
            targetCount: 4,
            result: {
              started: false,
              status: 'rejected',
              position: 0,
              jobId: null,
              runId: null,
              reason: '队列已满',
            },
          },
        ],
      }),
    ).toEqual({
      title: '已移除 4 条待确认建议，整理队列已满，相关记忆已保留待整理',
      description: '队列已满',
      color: 'warning',
    })
  })

  it('记忆页单条与批量「立即整理」调用 api.runDream 时均显式传递 forceRegenerate: true', async () => {
    const runDreamSpy = vi.spyOn(api, 'runDream').mockResolvedValue({
      started: true,
      status: 'started',
      position: 0,
      jobId: 'job-mem',
      runId: 'job-mem',
    })

    const epMount = await renderComponent<{ organizeNow: () => Promise<void> }>(
      MemoryEpisodeActions,
      {
        detail: makeEpisodeDetail(),
        hasChatModel: true,
      },
      { path: '/memories' },
    )
    await epMount.exposed?.organizeNow()
    expect(runDreamSpy).toHaveBeenCalledWith({
      mode: 'standard',
      targetShortIds: ['m-345bcd'],
      forceRegenerate: true,
    })

    runDreamSpy.mockClear()
    const memPageMount = await renderComponent<{
      onBatchEpisodeAction: (action: 'organize', shortIds: string[]) => void
      confirmBatchOrganize: () => Promise<void>
    }>(
      MemoriesPage,
      {},
      {
        path: '/memories?tab=episodes',
        seedQueryCache: (qc) => qc.setQueryData(ME_KEY, makeMe(true)),
      },
    )
    memPageMount.exposed?.onBatchEpisodeAction('organize', ['m-345bcd', 'm-456cde'])
    await memPageMount.exposed?.confirmBatchOrganize()
    expect(runDreamSpy).toHaveBeenCalledWith({
      mode: 'standard',
      targetShortIds: ['m-345bcd', 'm-456cde'],
      forceRegenerate: true,
    })
  })

  it('切换服务默认语言成功后读取缓存 pendingCount，有待确认建议时附带轻提示且零额外请求', async () => {
    const updateLocaleSpy = vi
      .spyOn(api, 'updateLocaleSettings')
      .mockResolvedValue({ locale: 'en' })
    const inboxSpy = vi.spyOn(api, 'inbox')

    const withPending = await renderComponent<{
      onInstanceLocaleChange: (next: 'en' | 'zh-CN' | 'zh-TW') => Promise<void>
    }>(
      AccountDataSettings,
      {},
      {
        path: '/settings/account',
        seedQueryCache: (qc) => {
          qc.setQueryData(ME_KEY, makeMe(true))
          qc.setQueryData(['locale-settings'], { locale: 'zh-CN' })
          qc.setQueryData(['inbox'], makeInboxCache(5))
        },
      },
    )

    await withPending.exposed?.onInstanceLocaleChange('en')
    expect(updateLocaleSpy).toHaveBeenCalledWith({ locale: 'en' })
    expect(inboxSpy).not.toHaveBeenCalled()

    const toast = useToast()
    expect(toast.toasts.value.at(-1)).toMatchObject({
      title: '服务默认语言已更新',
      description: '现有 5 条待确认建议可在整理页重新整理',
    })

    // 缓存无待确认建议时不附带多余描述
    toast.toasts.value = []
    updateLocaleSpy.mockResolvedValue({ locale: 'zh-TW' })
    const withoutPending = await renderComponent<{
      onInstanceLocaleChange: (next: 'en' | 'zh-CN' | 'zh-TW') => Promise<void>
    }>(
      AccountDataSettings,
      {},
      {
        path: '/settings/account',
        seedQueryCache: (qc) => {
          qc.setQueryData(ME_KEY, makeMe(true))
          qc.setQueryData(['locale-settings'], { locale: 'zh-CN' })
          qc.setQueryData(['inbox'], makeInboxCache(0))
        },
      },
    )
    await withoutPending.exposed?.onInstanceLocaleChange('zh-TW')
    expect(inboxSpy).not.toHaveBeenCalled()
    expect(toast.toasts.value.at(-1)).toMatchObject({
      title: '服务默认语言已更新',
    })
    expect(toast.toasts.value.at(-1)?.description).toBeUndefined()
  })

  it('未保存草稿拦截可与单条及全量重新整理配合工作', async () => {
    const emitted: string[] = []
    const suggestion = makeSuggestion()
    const mount = await renderComponent<{
      openEditor: () => void
      requestReorganize: () => Promise<void>
      hasUnsavedDraft: () => boolean
      isEditing: () => boolean
    }>(
      DreamSuggestionCard,
      {
        suggestion,
        busy: false,
        layout: 'inspector',
        onReorganize: (id: string) => emitted.push(id),
      },
      {
        seedQueryCache: (qc) => qc.setQueryData(ME_KEY, makeMe(true)),
      },
    )
    expect(mount.exposed).not.toBeNull()
    mount.exposed!.openEditor()
    expect(mount.exposed!.isEditing()).toBe(true)
    const draft = mount.setupState?.draft as { title: string } | undefined
    expect(draft).toBeDefined()
    draft!.title = '修改后的未保存草稿标题'
    expect(mount.exposed!.hasUnsavedDraft()).toBe(true)

    // 取消放弃草稿：阻止触发单条重新整理并保留编辑态
    const cancelledPromise = mount.exposed!.requestReorganize()
    expect(unsavedConfirmState.open).toBe(true)
    resolveUnsavedConfirm(false)
    await cancelledPromise
    expect(emitted).toEqual([])
    expect(mount.exposed!.hasUnsavedDraft()).toBe(true)

    // 确认放弃草稿：清掉草稿并发出单条重新整理事件
    const confirmedPromise = mount.exposed!.requestReorganize()
    expect(unsavedConfirmState.open).toBe(true)
    resolveUnsavedConfirm(true)
    await confirmedPromise
    expect(emitted).toEqual([suggestion.id])
    expect(mount.exposed!.isEditing()).toBe(false)
    expect(mount.exposed!.hasUnsavedDraft()).toBe(false)

    // 全量重新整理的 beforeOpen 拦截：返回 false 不打开二次确认弹窗
    const blockedAll = await renderComponent<{
      openConfirm: () => Promise<void>
      isConfirmOpen: () => boolean
    }>(OrganizeReorganizeAllAction, {
      pendingCount: 2,
      hasChatModel: true,
      beforeOpen: () => Promise.resolve(false),
    })
    expect(blockedAll.exposed).not.toBeNull()
    await blockedAll.exposed!.openConfirm()
    expect(blockedAll.exposed!.isConfirmOpen()).toBe(false)
  })
})
