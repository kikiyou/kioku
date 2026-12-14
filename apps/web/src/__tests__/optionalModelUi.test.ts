import type { DreamState, InboxResponse, ModelsSettingsResponse } from '@kioku/contracts'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, createSSRApp, h, nextTick, reactive, ref, ssrContextKey } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

import EditorOrganizeMenu from '../components/EditorOrganizeMenu.vue'
import MemoryList from '../components/MemoryList.vue'
import ModelSettings from '../components/ModelSettings.vue'
import OrganizeIndexRail from '../components/OrganizeIndexRail.vue'
import OrganizeModelNotice from '../components/OrganizeModelNotice.vue'
import QuickCaptureManualNotice from '../components/QuickCaptureManualNotice.vue'
import { MODELS_SETTINGS_KEY } from '../components/SettingsPaneShell.vue'
import ActionTooltip, { ACTION_TOOLTIP_PROVIDER } from '../components/ui/ActionTooltip.vue'
import { setLocalePreference } from '../i18n'
import { UI_STORAGE_KEYS } from '../uiState'

async function flushTicks() {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
}

async function renderSsr(
  component: unknown,
  props: Record<string, unknown>,
  seedQueryCache?: (qc: QueryClient) => void,
): Promise<string> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/memories', name: 'memories', component: { render: () => null } },
      { path: '/organize', name: 'organize', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push('/organize')
  await router.isReady()

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, enabled: false } },
  })
  seedQueryCache?.(queryClient)

  const app = createSSRApp({
    render: () => h(component as never, props as never),
  })
  app.use(router)
  app.use(VueQueryPlugin, { queryClient })
  return renderToString(app)
}

const noop = () => {}
const makeStubNode = () => ({ getRootNode: () => ({}) })
const createHeadlessApp = createRenderer<Record<string, unknown>, Record<string, unknown>>({
  patchProp: noop,
  insert: noop,
  remove: noop,
  createElement: makeStubNode,
  createText: makeStubNode,
  createComment: makeStubNode,
  setText: noop,
  setElementText: noop,
  parentNode: () => null,
  nextSibling: () => null,
}).createApp

async function mountHeadless(component: unknown, props: Record<string, unknown>) {
  const HeadlessComponent = { ...(component as Record<string, unknown>), render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/organize', name: 'organize', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push('/organize')
  await router.isReady()

  let setupState: Record<string, unknown> = {}
  const app = createHeadlessApp({
    render: () => h(HeadlessComponent as never, props as never),
  })
  app.mixin({
    created() {
      const internal = this.$ as unknown as {
        type?: unknown
        setupState?: Record<string, unknown>
      }
      if (internal.type === HeadlessComponent && internal.setupState) {
        setupState = internal.setupState
      }
    },
  })
  app.provide(ssrContextKey, { modules: new Set() })
  app.use(router)
  app.mount(makeStubNode())
  await flushTicks()
  return { setupState, unmount: () => app.unmount() }
}

function makeBaseRailProps(overrides: Record<string, unknown> = {}) {
  const state: DreamState = {
    enabled: true,
    intervalHours: 24,
    running: false,
    progress: null,
    lastRunAt: null,
    lastOutcome: null,
    lastError: null,
    recentRuns: [],
    queued: [],
    schedules: {
      standard: {
        enabled: true,
        intervalHours: 24,
        lastRunAt: null,
        nextRunAt: null,
        pausedReason: null,
        consecutiveFailures: 0,
        catchupActive: false,
        catchupPausedReason: null,
      },
      crossMemory: {
        enabled: false,
        intervalHours: 168,
        lastRunAt: null,
        nextRunAt: null,
        pausedReason: null,
        consecutiveFailures: 0,
      },
      tidy: {
        enabled: false,
        intervalHours: 72,
        lastRunAt: null,
        nextRunAt: null,
        pausedReason: null,
        consecutiveFailures: 0,
      },
    },
  }
  return {
    scopeFilter: 'all',
    kindFilter: 'all',
    totalCount: 0,
    reviewCount: 0,
    safeCount: 0,
    nonZeroKinds: [],
    tidyPendingCount: 0,
    standardPending: null,
    hasChatModel: false,
    hasEmbeddingModel: false,
    modelConfigTab: 'models',
    meLoaded: true,
    state,
    organizeModel: null,
    scheduleItems: [],
    scheduleSummaryText: '定时关闭',
    runningStageLabel: '',
    runningModeIcon: '',
    progressPercent: 0,
    showFailureBanner: false,
    latestFailedItems: [],
    latestRetryableShortIds: [],
    standardBusy: false,
    standardLabel: '增量整理',
    standardDisabled: true,
    tidySingleDisabled: true,
    tidyMenuDisabled: true,
    crossMemoryDisabled: true,
    retryFailedBusy: false,
    retryFailedDisabled: true,
    cancellingDream: false,
    queuedCount: 0,
    tidyMenuItems: [],
    ...overrides,
  }
}

function makeModelsSettings(options: { chat: boolean; embed: boolean }): ModelsSettingsResponse {
  return {
    hasMasterKey: true,
    providers: [
      {
        id: 'p1',
        name: 'Primary',
        baseUrl: 'https://api.example.com/v1',
        enabled: true,
        hasApiKey: true,
        models: [
          { id: 'm_chat', kind: 'chat_llm', model: 'gpt-5' },
          { id: 'm_embed', kind: 'embedding', model: 'text-embedding-3-small' },
        ],
      },
    ],
    bindings: {
      embedding: { modelRef: options.embed ? { providerId: 'p1', modelId: 'm_embed' } : null },
      organize: {
        modelRef: options.chat ? { providerId: 'p1', modelId: 'm_chat' } : null,
        reasoningEffort: 'default',
      },
      fast: { mode: 'inherit', modelRef: null, reasoningEffort: 'default' },
    },
    dream: {
      enabled: true,
      intervalHours: 24,
      crossMemory: { enabled: false, intervalHours: 168 },
      tidy: { enabled: false, intervalHours: 72 },
    },
    embeddingCoverage: { total: 0, embedded: 0, model: null },
  }
}

describe('按需模型状态提示与可关闭横幅', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    setLocalePreference('zh-CN')
  })

  it('OrganizeModelNotice 在 meLoaded 为 false 时不误清已保存的暂不提醒，且两态关闭与自动复位正确', async () => {
    setLocalePreference('zh-CN')
    const store = new Map<string, string>([[UI_STORAGE_KEYS.organizeNoChatNoticeDismissed, '1']])
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    })

    const noticeProps = reactive({
      meLoaded: false,
      hasChatModel: false,
      hasEmbeddingModel: false,
      modelConfigTab: 'models' as const,
    })

    const { setupState, unmount } = await mountHeadless(OrganizeModelNotice, noticeProps)
    try {
      const state = setupState as {
        showNoChat: boolean
        showNoEmbed: boolean
        dismissNoChat: () => void
        dismissNoEmbed: () => void
      }

      // 初始化尚未加载 me 时不误清既有本地偏好
      expect(store.get(UI_STORAGE_KEYS.organizeNoChatNoticeDismissed)).toBe('1')
      expect(state.showNoChat).toBe(false)

      noticeProps.meLoaded = true
      await flushTicks()
      expect(state.showNoChat).toBe(false)

      // 确认已关闭状态下实际渲染不再输出可见节点
      const dismissedHtml = await renderSsr(OrganizeModelNotice, {
        meLoaded: true,
        hasChatModel: false,
        hasEmbeddingModel: false,
        modelConfigTab: 'models',
      })
      expect(dismissedHtml.replace(/<!--[\s\S]*?-->/g, '').trim()).toBe('')

      noticeProps.hasChatModel = true
      await flushTicks()
      expect(store.has(UI_STORAGE_KEYS.organizeNoChatNoticeDismissed)).toBe(false)
      expect(state.showNoEmbed).toBe(true)

      state.dismissNoEmbed()
      await flushTicks()
      expect(store.get(UI_STORAGE_KEYS.organizeNoEmbeddingNoticeDismissed)).toBe('1')
      expect(state.showNoEmbed).toBe(false)

      noticeProps.hasEmbeddingModel = true
      await flushTicks()
      expect(store.has(UI_STORAGE_KEYS.organizeNoEmbeddingNoticeDismissed)).toBe(false)

      noticeProps.hasEmbeddingModel = false
      await flushTicks()
      expect(state.showNoEmbed).toBe(true)
    } finally {
      unmount()
    }
  })

  it('OrganizeIndexRail 无对话模型时保留置灰整理按钮与无需模型标签，无嵌入时标注基础匹配', async () => {
    setLocalePreference('zh-CN')
    const noChatHtml = await renderSsr(OrganizeIndexRail, makeBaseRailProps())
    expect(noChatHtml).toContain('结构检查')
    expect(noChatHtml).toContain('无需模型')
    expect(noChatHtml).toContain('需对话模型')
    expect(noChatHtml).toContain('增量整理')
    expect(noChatHtml).toContain('规范整理')
    expect(noChatHtml).toContain('查重与关联')
    expect(noChatHtml).toContain('需启用整理对话模型后使用')

    const chatNoEmbedHtml = await renderSsr(
      OrganizeIndexRail,
      makeBaseRailProps({
        hasChatModel: true,
        hasEmbeddingModel: false,
        crossMemoryDisabled: false,
        standardDisabled: false,
      }),
    )
    expect(chatNoEmbedHtml).toContain('基础匹配')
    expect(chatNoEmbedHtml).toContain('未启用嵌入模型：当前按双链、同项目与全文匹配')
    expect(chatNoEmbedHtml).not.toContain('需对话模型')

    const fullHtml = await renderSsr(
      OrganizeIndexRail,
      makeBaseRailProps({
        hasChatModel: true,
        hasEmbeddingModel: true,
        crossMemoryDisabled: false,
        standardDisabled: false,
      }),
    )
    expect(fullHtml).not.toContain('基础匹配')
  })

  it('MemoryList 近期摘要空态在无对话模型时给出清晰说明与配置入口', async () => {
    setLocalePreference('zh-CN')
    const baseListProps = {
      tab: 'episodes',
      episodeState: null,
      search: '',
      env: null,
      realm: null,
      project: null,
      runtime: null,
      topic: null,
      projectScope: null,
      selectedId: null,
      items: [],
      facets: null,
      counts: null,
      query: {
        isError: ref(false),
        isPending: ref(false),
        error: ref(null),
        refetch: () => Promise.resolve(),
      },
      hasNextPage: false,
      fetchingNextPage: false,
      meLoaded: true,
    }

    const loadingMeHtml = await renderSsr(MemoryList, {
      ...baseListProps,
      meLoaded: false,
      hasChatModel: false,
      hasEmbeddingModel: false,
    })
    expect(loadingMeHtml).not.toContain('自动会话摘要未开启')
    expect(loadingMeHtml).toContain('暂无近期摘要')

    const noChatHtml = await renderSsr(MemoryList, {
      ...baseListProps,
      hasChatModel: false,
      hasEmbeddingModel: false,
    })
    expect(noChatHtml).toContain('自动会话摘要未开启')
    expect(noChatHtml).toContain('前往配置模型')
    expect(noChatHtml).toContain('/settings/models')

    const withChatHtml = await renderSsr(MemoryList, {
      ...baseListProps,
      hasChatModel: true,
      hasEmbeddingModel: false,
    })
    expect(withChatHtml).toContain('暂无近期摘要')
    expect(withChatHtml).toContain('保留 14 天')
  })

  it('ModelSettings 定时计划在无对话模型与无嵌入模型时分别展示待启用模型与基础匹配状态', async () => {
    setLocalePreference('zh-CN')
    const emptyInbox: InboxResponse = {
      items: [],
      pendingCount: 0,
      dreamState: makeBaseRailProps().state as DreamState,
      standardPending: { total: 0, entries: 0, episodes: 0, cooldown: 0 },
      tidyPendingCount: 0,
      organizeModel: {
        configured: false,
        providerName: null,
        providerEnabled: false,
        model: null,
        label: null,
        reasoningEffort: 'default',
      },
    }

    const noChatHtml = await renderSsr(ModelSettings, { section: 'schedule' }, (qc) => {
      qc.setQueryData(MODELS_SETTINGS_KEY, makeModelsSettings({ chat: false, embed: false }))
      qc.setQueryData(['inbox'], emptyInbox)
    })
    expect(noChatHtml).toContain('可先预设周期')
    expect(noChatHtml).toContain('待启用模型')
    expect(noChatHtml).toContain('启用整理对话模型后生效')
    expect(noChatHtml).toContain('需先启用整理对话模型')

    const chatNoEmbedHtml = await renderSsr(ModelSettings, { section: 'schedule' }, (qc) => {
      qc.setQueryData(MODELS_SETTINGS_KEY, makeModelsSettings({ chat: true, embed: false }))
      qc.setQueryData(['inbox'], emptyInbox)
    })
    expect(chatNoEmbedHtml).toContain('基础匹配')
    expect(chatNoEmbedHtml).toContain('未启用嵌入模型，当前按双链、同项目与全文匹配')
    expect(chatNoEmbedHtml).not.toContain('待启用模型')
  })

  it('QuickCaptureManualNotice 区分无对话模型中性提示与真实模型异常警告（不吞 fast 独立故障）', async () => {
    setLocalePreference('zh-CN')
    const noModelHtml = await renderSsr(QuickCaptureManualNotice, {
      hasChatModel: false,
      hasEmbeddingModel: false,
      fallbackReason: '未配置对话模型，已切换为手动追加',
    })
    expect(noModelHtml).toContain('当前通过全文检索匹配已有记忆并手动归档')
    expect(noModelHtml).not.toContain('未配置对话模型，已切换为手动追加')
    expect(noModelHtml).toContain('neutral')
    expect(noModelHtml).not.toContain('warning')

    const embedOnlyHtml = await renderSsr(QuickCaptureManualNotice, {
      hasChatModel: false,
      hasEmbeddingModel: true,
      fallbackReason: null,
    })
    expect(embedOnlyHtml).toContain('当前通过语义与全文检索匹配已有记忆并手动归档')
    expect(embedOnlyHtml).toContain('/settings/routing')

    const fastOnlyFaultHtml = await renderSsr(QuickCaptureManualNotice, {
      hasChatModel: false,
      hasEmbeddingModel: false,
      fallbackReason: '模型响应超时',
    })
    expect(fastOnlyFaultHtml).toContain('模型响应超时')
    expect(fastOnlyFaultHtml).toContain('warning')

    const runtimeFallbackHtml = await renderSsr(QuickCaptureManualNotice, {
      hasChatModel: true,
      hasEmbeddingModel: true,
      fallbackReason: '请求超时',
    })
    expect(runtimeFallbackHtml).toContain('请求超时')
    expect(runtimeFallbackHtml).toContain('warning')
  })

  it('ActionTooltip 在禁用态包裹键盘可达容器、启用态不插冗余包装，且禁用/空文本直通透传', async () => {
    const disabledTargetHtml = await renderSsr(
      {
        render: () =>
          h(
            ActionTooltip,
            { text: '需启用整理对话模型后使用', targetDisabled: true, block: true },
            () => h('button', { disabled: true }, '规范整理'),
          ),
      },
      {},
    )
    expect(disabledTargetHtml).toContain('title="需启用整理对话模型后使用"')
    expect(disabledTargetHtml).toContain('tabindex="0"')
    expect(disabledTargetHtml).toContain('cursor-not-allowed')
    expect(disabledTargetHtml).toContain('pointer-events-none')

    const { default: UApp } = await import('@nuxt/ui/components/App.vue')
    const appEnabled = createSSRApp({
      render: () =>
        h(UApp, null, () =>
          h(ActionTooltip, { text: '基础匹配提示', targetDisabled: false }, () =>
            h('button', { class: 'shrink-0' }, '跨记忆整理'),
          ),
        ),
    })
    appEnabled.provide(ACTION_TOOLTIP_PROVIDER, true)
    const providerEnabledHtml = await renderToString(appEnabled)
    expect(providerEnabledHtml).toContain('<button')
    expect(providerEnabledHtml).not.toContain('tabindex="0"')
    expect(providerEnabledHtml).not.toContain('cursor-not-allowed')

    const appDisabled = createSSRApp({
      render: () =>
        h(UApp, null, () =>
          h(ActionTooltip, { text: '需先启用整理对话模型', targetDisabled: true }, () =>
            h('button', { disabled: true }, '立即运行'),
          ),
        ),
    })
    appDisabled.provide(ACTION_TOOLTIP_PROVIDER, true)
    const providerDisabledHtml = await renderToString(appDisabled)
    expect(providerDisabledHtml).toContain('tabindex="0"')
    expect(providerDisabledHtml).toContain('shrink-0')
    expect(providerDisabledHtml).toContain('cursor-not-allowed')
    expect(providerDisabledHtml).toContain('aria-label="需先启用整理对话模型"')

    const emptyTextHtml = await renderSsr(
      {
        render: () => h(ActionTooltip, { text: null }, () => h('button', '正常按钮')),
      },
      {},
    )
    expect(emptyTextHtml.replace(/<!--[\s\S]*?-->/g, '')).toBe('<button>正常按钮</button>')
    expect(emptyTextHtml).not.toContain('title=')

    const turnedOffHtml = await renderSsr(
      {
        render: () =>
          h(ActionTooltip, { text: '不应展示', disabled: true, targetDisabled: true }, () =>
            h('button', '正常按钮'),
          ),
      },
      {},
    )
    expect(turnedOffHtml.replace(/<!--[\s\S]*?-->/g, '')).toBe('<button>正常按钮</button>')
    expect(turnedOffHtml).not.toContain('title=')
  })

  it('EditorOrganizeMenu 在无对话模型时使用顶条提示浮层并路由到对应设置页，启用后切回下拉菜单并关闭浮层', async () => {
    const noChatHtml = await renderSsr(EditorOrganizeMenu, {
      hasChatModel: false,
      hasEmbeddingModel: false,
    })
    expect(noChatHtml).toContain('aria-haspopup="dialog"')

    const withChatHtml = await renderSsr(EditorOrganizeMenu, {
      hasChatModel: true,
      hasEmbeddingModel: false,
    })
    expect(withChatHtml).toContain('aria-haspopup="menu"')

    const props = reactive({ hasChatModel: false, hasEmbeddingModel: false })
    const { setupState, unmount } = await mountHeadless(EditorOrganizeMenu, props)
    try {
      expect(setupState.configRoute).toEqual({ name: 'settings', params: { tab: 'models' } })
      const previewActions = setupState.previewActions as Array<{ label: string }>
      expect(previewActions.map((a) => a.label)).toEqual(['按说明修订', '规范此条', '查重与关联'])

      props.hasEmbeddingModel = true
      await flushTicks()
      expect(setupState.configRoute).toEqual({ name: 'settings', params: { tab: 'routing' } })

      setupState.popoverOpen = true
      await flushTicks()
      expect(setupState.popoverOpen).toBe(true)

      props.hasChatModel = true
      await flushTicks()
      expect(setupState.popoverOpen).toBe(false)
    } finally {
      unmount()
    }
  })
})
