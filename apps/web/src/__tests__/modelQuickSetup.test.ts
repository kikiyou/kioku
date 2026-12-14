import type { CapturePlanResponse, Me, ModelsSettingsResponse } from '@kioku/contracts'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createRenderer,
  createSSRApp,
  defineComponent,
  h,
  nextTick,
  reactive,
  ssrContextKey,
} from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

import { api } from '../api/endpoints'
import MemoriesModelsNotice from '../components/MemoriesModelsNotice.vue'
import { buildEditorOrganizeMenuItems } from '../components/MemoryEpisodeActions.vue'
import ModelLibrarySettings from '../components/ModelLibrarySettings.vue'
import ModelQuickSetupForm from '../components/ModelQuickSetupForm.vue'
import OrganizeModelNotice from '../components/OrganizeModelNotice.vue'
import QuickCaptureModal from '../components/QuickCaptureModal.vue'
import { MODELS_SETTINGS_KEY, useModelProbe } from '../components/SettingsPaneShell.vue'
import SetupSteps from '../components/SetupSteps.vue'
import {
  hasUnsavedChanges,
  isUnsavedConfirmOpen,
  resolveUnsavedConfirm,
} from '../composables/unsavedChanges'
import { setLocalePreference, syncLocaleFromStorage } from '../i18n'
import { shouldShowLibraryQuickSetup } from '../modelLibrary'
import {
  buildQuickSetupPayload,
  createEmptyQuickSetupDraft,
  deriveProviderName,
  patchMeAfterOnboardingSkip,
  patchMeFromModelsSettings,
  resolveOrganizeModelConfigTab,
  validateQuickSetupDraft,
} from '../modelQuickSetup'
import ModelOnboardingPage from '../pages/ModelOnboardingPage.vue'
import { ME_KEY } from '../query'
import { routes, settingsRoute } from '../routes'
import { UI_STORAGE_KEYS } from '../uiState'

interface StubNode {
  type: string
  parent: StubNode | null
  children: StubNode[]
  getRootNode: () => StubNode
}

const makeStubNode = (type: string): StubNode => {
  const node: StubNode = {
    type,
    parent: null,
    children: [],
    getRootNode: () => {
      let cur: StubNode = node
      while (cur.parent) cur = cur.parent
      return cur
    },
  }
  return node
}

const { createApp: createHeadlessApp } = createRenderer<StubNode, StubNode>({
  patchProp: () => {},
  insert(child, parent, anchor) {
    if (child.parent) {
      const prevIdx = child.parent.children.indexOf(child)
      if (prevIdx !== -1) child.parent.children.splice(prevIdx, 1)
    }
    child.parent = parent
    const idx = anchor ? parent.children.indexOf(anchor) : -1
    if (idx === -1) parent.children.push(child)
    else parent.children.splice(idx, 0, child)
  },
  remove(child) {
    if (!child.parent) return
    const idx = child.parent.children.indexOf(child)
    if (idx !== -1) child.parent.children.splice(idx, 1)
    child.parent = null
  },
  createElement: (tag) => makeStubNode(tag),
  createText: () => makeStubNode('#text'),
  createComment: () => makeStubNode('#comment'),
  setText: () => {},
  setElementText: () => {},
  parentNode: (node) => node.parent,
  nextSibling(node) {
    if (!node.parent) return null
    const idx = node.parent.children.indexOf(node)
    return idx === -1 ? null : (node.parent.children[idx + 1] ?? null)
  },
})

const cleanups: (() => void)[] = []

async function flushTicks(times = 6) {
  for (let i = 0; i < times; i++) {
    await nextTick()
    await Promise.resolve()
  }
}

async function mountHeadless(
  component: unknown,
  options: {
    path?: string
    props?: Record<string, unknown>
    seedQueryCache?: (qc: QueryClient) => void
  } = {},
) {
  const HeadlessComponent = { ...(component as Record<string, unknown>), render: () => null }
  const RouteHost = defineComponent({
    render: () => h(HeadlessComponent as never, (options.props ?? {}) as never),
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/memories', name: 'memories', component: RouteHost },
      { path: '/settings/:tab?', name: 'settings', component: RouteHost },
      { path: '/organize', name: 'organize', component: { render: () => null } },
    ],
  })
  await router.push(options.path ?? '/settings/models')
  await router.isReady()

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, enabled: false } },
  })
  options.seedQueryCache?.(queryClient)

  let setupState: Record<string, unknown> | null = null
  const app = createHeadlessApp({
    render: () => h(RouterView),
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
  app.use(VueQueryPlugin, { queryClient })
  app.mount(makeStubNode('root'))
  cleanups.push(() => {
    app.unmount()
    queryClient.clear()
  })
  await flushTicks()
  return { router, queryClient, setupState: setupState! }
}

const baseMe: Me = {
  id: '00000000-0000-4000-8000-000000000001',
  username: 'owner',
  displayName: 'Owner',
  hasMasterKey: true,
  hasEmbeddingModel: false,
  hasChatModel: false,
  modelOnboardingPending: true,
  features: { credentials: true },
  version: '1.0.0',
}

const emptyModelsSettings: ModelsSettingsResponse = {
  providers: [],
  bindings: {
    embedding: { modelRef: null },
    organize: { modelRef: null, reasoningEffort: 'default' },
    fast: { mode: 'inherit', modelRef: null, reasoningEffort: 'default' },
  },
  dream: { enabled: false, intervalHours: 24 },
  embeddingCoverage: { total: 0, embedded: 0, model: null },
  hasMasterKey: true,
}

async function renderSsr(
  component: object,
  props: Record<string, unknown>,
  seed?: (qc: QueryClient) => void,
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(qc)
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push('/memories')
  await router.isReady()
  const app = createSSRApp({ render: () => h(component, props) })
  app.use(router)
  app.use(VueQueryPlugin, { queryClient: qc })
  return renderToString(app)
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
  resolveUnsavedConfirm(false)
  hasUnsavedChanges.value = false
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  syncLocaleFromStorage()
})

describe('模型快速配置与引导纯逻辑', () => {
  it('deriveProviderName 按接口地址推导合理渠道名并覆盖 IPv6 与超长主机名', () => {
    expect(deriveProviderName('http://127.0.0.1:11434/v1', '默认渠道')).toBe('Ollama')
    expect(deriveProviderName('http://localhost:11434/v1', '默认渠道')).toBe('Ollama')
    expect(deriveProviderName('http://[::1]:11434/v1', '默认渠道')).toBe('Ollama')
    expect(deriveProviderName('http://[::1]:8080/v1', '默认渠道')).toBe('[::1]:8080')
    expect(deriveProviderName('http://[2001:db8::1]:8080/v1', '默认渠道')).toBe('[2001:db8::1]')
    expect(deriveProviderName('http://127.0.0.1:8000/v1', '默认渠道')).toBe('127.0.0.1:8000')
    expect(deriveProviderName('https://api.openai.com/v1', '默认渠道')).toBe('api.openai.com')
    expect(deriveProviderName('https://www.openrouter.ai/api/v1', '默认渠道')).toBe('openrouter.ai')
    const longHost = `${'a'.repeat(90)}.example.com`
    const derivedLong = deriveProviderName(`https://${longHost}/v1`, '默认渠道')
    expect(derivedLong.length).toBeLessThanOrEqual(80)
    expect(derivedLong).toBe(longHost.slice(0, 80))
    expect(deriveProviderName('not-a-url', '默认渠道')).toBe('默认渠道')
    expect(deriveProviderName('', '默认渠道')).toBe('默认渠道')
  })

  it('shouldShowLibraryQuickSetup 仅在已加载且已保存与草稿均为空时返回真', () => {
    expect(shouldShowLibraryQuickSetup(false, 0, 0)).toBe(false)
    expect(shouldShowLibraryQuickSetup(true, 0, 0)).toBe(true)
    expect(shouldShowLibraryQuickSetup(true, 0, 1)).toBe(false)
    expect(shouldShowLibraryQuickSetup(true, 1, 0)).toBe(false)
    expect(shouldShowLibraryQuickSetup(true, 1, 1)).toBe(false)
  })

  it('单渠道模式校验与构建：双空禁用、单填允许、双填同渠道绑定 organize 与 embedding', () => {
    const empty = createEmptyQuickSetupDraft()
    expect(validateQuickSetupDraft(empty, { hasMasterKey: true })).toEqual({
      hasChat: false,
      hasEmbedding: false,
      canSubmit: false,
      problem: null,
      fieldErrors: {},
    })

    const dual = {
      ...empty,
      baseUrl: 'https://api.example.com/v1///',
      apiKey: 'sk-test-123',
      chatModel: 'gpt-5',
      embeddingModel: 'text-embedding-3-small',
    }
    const dualCheck = validateQuickSetupDraft(dual, { hasMasterKey: true })
    expect(dualCheck.canSubmit).toBe(true)
    expect(dualCheck.problem).toBeNull()

    const payload = buildQuickSetupPayload(dual, { hasMasterKey: true })
    expect(payload.providers).toHaveLength(1)
    const provider = payload.providers![0]!
    expect(provider.name).toBe('api.example.com')
    expect(provider.baseUrl).toBe('https://api.example.com/v1')
    expect(provider.apiKey).toBe('sk-test-123')
    expect(provider.models).toHaveLength(2)
    expect(payload.bindings?.organize?.modelRef).toEqual({
      providerId: provider.id,
      modelId: provider.models[0]!.id,
    })
    expect(payload.bindings?.fast).toEqual({
      mode: 'inherit',
      modelRef: null,
      reasoningEffort: 'default',
    })
    expect(payload.bindings?.embedding?.modelRef).toEqual({
      providerId: provider.id,
      modelId: provider.models[1]!.id,
    })

    const chatOnly = {
      ...empty,
      baseUrl: 'https://api.example.com/v1',
      chatModel: 'gpt-5',
    }
    expect(validateQuickSetupDraft(chatOnly, { hasMasterKey: true }).canSubmit).toBe(true)
    const chatOnlyPayload = buildQuickSetupPayload(chatOnly, { hasMasterKey: true })
    expect(chatOnlyPayload.providers![0]!.models).toHaveLength(1)
    expect(chatOnlyPayload.bindings?.embedding?.modelRef).toBeNull()
    expect(chatOnlyPayload.bindings?.organize?.modelRef).not.toBeNull()
  })

  it('双渠道拆分模式按组独立校验：只填嵌入时不要求对话接口，双填生成两个独立渠道', () => {
    const empty = createEmptyQuickSetupDraft()
    const embedOnlySplit = {
      ...empty,
      separateEmbedding: true,
      embeddingBaseUrl: 'http://127.0.0.1:11434/v1',
      embeddingModel: 'bge-m3',
    }
    expect(validateQuickSetupDraft(embedOnlySplit, { hasMasterKey: false }).canSubmit).toBe(true)
    const embedPayload = buildQuickSetupPayload(embedOnlySplit, { hasMasterKey: false })
    expect(embedPayload.providers).toHaveLength(1)
    expect(embedPayload.providers![0]!.name).toBe('Ollama')
    expect(embedPayload.providers![0]!.apiKey).toBeUndefined()
    expect(embedPayload.bindings?.organize?.modelRef).toBeNull()
    expect(embedPayload.bindings?.embedding?.modelRef).not.toBeNull()

    const splitSameHost = {
      ...empty,
      separateEmbedding: true,
      baseUrl: 'https://gateway.example.com/v1',
      apiKey: 'sk-chat',
      chatModel: 'gpt-5',
      embeddingBaseUrl: 'https://gateway.example.com/embed/v1',
      embeddingApiKey: 'sk-embed',
      embeddingModel: 'text-embedding-3-small',
    }
    expect(validateQuickSetupDraft(splitSameHost, { hasMasterKey: true }).canSubmit).toBe(true)
    const splitPayload = buildQuickSetupPayload(splitSameHost, { hasMasterKey: true })
    expect(splitPayload.providers).toHaveLength(2)
    expect(splitPayload.providers![0]!.name).toBe('gateway.example.com')
    expect(splitPayload.providers![1]!.name).toBe('gateway.example.com（嵌入）')

    const missingEmbedUrl = {
      ...empty,
      separateEmbedding: true,
      baseUrl: 'https://api.example.com/v1',
      chatModel: 'gpt-5',
      embeddingModel: 'bge-m3',
    }
    const invalid = validateQuickSetupDraft(missingEmbedUrl, { hasMasterKey: true })
    expect(invalid.canSubmit).toBe(false)
    expect(invalid.fieldErrors.embeddingBaseUrl).toBeTruthy()
    expect(invalid.fieldErrors.baseUrl).toBeUndefined()
  })

  it('未配置主密钥时拦截密钥输入，本地无密钥仍可通过', () => {
    const withKey = {
      ...createEmptyQuickSetupDraft(),
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-blocked',
      chatModel: 'gpt-5',
    }
    const res = validateQuickSetupDraft(withKey, { hasMasterKey: false })
    expect(res.canSubmit).toBe(false)
    expect(res.fieldErrors.apiKey).toContain('KIOKU_MASTER_KEY')
  })

  it('保存或跳过后同步更新当前会话缓存标记与整理页配置跳转判定', () => {
    const saved: ModelsSettingsResponse = {
      providers: [
        {
          id: 'p_1',
          name: 'api.example.com',
          baseUrl: 'https://api.example.com/v1',
          hasApiKey: true,
          enabled: true,
          models: [{ id: 'm_chat', kind: 'chat_llm', model: 'gpt-5' }],
        },
      ],
      bindings: {
        embedding: { modelRef: null },
        organize: {
          modelRef: { providerId: 'p_1', modelId: 'm_chat' },
          reasoningEffort: 'default',
        },
        fast: { mode: 'inherit', modelRef: null, reasoningEffort: 'default' },
      },
      dream: { enabled: true, intervalHours: 24 },
      embeddingCoverage: { total: 0, embedded: 0, model: null },
      hasMasterKey: true,
    }
    expect(patchMeFromModelsSettings(baseMe, saved)).toMatchObject({
      hasChatModel: true,
      hasEmbeddingModel: false,
      modelOnboardingPending: false,
    })
    expect(patchMeAfterOnboardingSkip(baseMe)).toMatchObject({
      hasChatModel: false,
      hasEmbeddingModel: false,
      modelOnboardingPending: false,
    })

    expect(resolveOrganizeModelConfigTab({ hasChatModel: false, hasEmbeddingModel: false })).toBe(
      'models',
    )
    expect(
      resolveOrganizeModelConfigTab({
        hasChatModel: false,
        hasEmbeddingModel: true,
        organizeModel: {
          configured: true,
          providerEnabled: false,
          providerName: 'p',
          model: 'gpt-5',
          label: null,
          reasoningEffort: 'default',
        },
      }),
    ).toBe('models')
    expect(resolveOrganizeModelConfigTab({ hasChatModel: false, hasEmbeddingModel: true })).toBe(
      'routing',
    )
    expect(resolveOrganizeModelConfigTab({ hasChatModel: true, hasEmbeddingModel: false })).toBe(
      'routing',
    )
  })

  it('编辑页整理菜单在无嵌入时标注基础匹配，启用嵌入后隐藏该说明', () => {
    setLocalePreference('zh-CN')
    const chatNoEmbed = buildEditorOrganizeMenuItems({
      hasEmbeddingModel: false,
      onRefine: () => undefined,
      onTidy: () => undefined,
      onCrossCheck: () => undefined,
    })
    expect(chatNoEmbed).toHaveLength(1)
    expect(chatNoEmbed[0]).toHaveLength(3)
    expect(chatNoEmbed[0]![2]).toMatchObject({
      description: '基础匹配：当前按双链、同项目与全文匹配',
    })

    const chatWithEmbed = buildEditorOrganizeMenuItems({
      hasEmbeddingModel: true,
      onRefine: () => undefined,
      onTidy: () => undefined,
      onCrossCheck: () => undefined,
    })
    expect(chatWithEmbed).toHaveLength(1)
    expect(chatWithEmbed[0]![2]?.description).toBeUndefined()
  })
})

describe('连通测试状态失效与组件交互回归', () => {
  it('useModelProbe 在请求飞行中被 clear 后丢弃过期响应且不误清后续测试状态', async () => {
    type ProbeRes = { ok: boolean; latencyMs: number; error?: string }
    let resolveFirst!: (val: ProbeRes) => void
    let resolveSecond!: (val: ProbeRes) => void
    let rejectPrefixed!: (err: Error) => void

    const spy = vi
      .spyOn(api, 'testModel')
      .mockImplementationOnce(
        () =>
          new Promise<ProbeRes>((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<ProbeRes>((resolve) => {
            resolveSecond = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<ProbeRes>((_resolve, reject) => {
            rejectPrefixed = reject
          }),
      )

    const probe = useModelProbe()
    const firstReq = probe.run('chat', {
      kind: 'chat_llm',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-5',
      useSavedKey: false,
    })
    expect(probe.testingKey.value).toBe('chat')

    probe.clear('chat')
    expect(probe.testingKey.value).toBeNull()

    const secondReq = probe.run('embedding', {
      kind: 'embedding',
      baseUrl: 'https://api.example.com/v1',
      model: 'text-embedding-3-small',
      useSavedKey: false,
    })
    expect(probe.testingKey.value).toBe('embedding')

    resolveFirst({ ok: true, latencyMs: 42 })
    await firstReq
    expect(probe.results.chat).toBeUndefined()
    expect(probe.testingKey.value).toBe('embedding')

    resolveSecond({ ok: true, latencyMs: 18 })
    await secondReq
    expect(probe.results.embedding?.ok).toBe(true)
    expect(probe.testingKey.value).toBeNull()

    const prefixedReq = probe.run('p_1:m_1', {
      kind: 'chat_llm',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-5',
      useSavedKey: false,
    })
    expect(probe.testingKey.value).toBe('p_1:m_1')

    probe.clear('p_1:')
    expect(probe.testingKey.value).toBeNull()

    rejectPrefixed(new Error('network reset'))
    await prefixedReq
    expect(probe.results['p_1:m_1']).toBeUndefined()
    expect(probe.testingKey.value).toBeNull()
    expect(spy).toHaveBeenCalledTimes(3)
  })

  it('ModelLibrarySettings 删除最后一条已保存未绑定渠道时保留保存栏，保存后再切回快速配置', async () => {
    const oneUnboundProvider: ModelsSettingsResponse = {
      ...emptyModelsSettings,
      providers: [
        {
          id: 'p_only',
          name: 'api.example.com',
          baseUrl: 'https://api.example.com/v1',
          hasApiKey: false,
          enabled: true,
          models: [{ id: 'm_1', kind: 'chat_llm', model: 'gpt-5' }],
        },
      ],
    }

    vi.spyOn(api, 'saveModelsSettings').mockResolvedValue(emptyModelsSettings)
    const dirtyUpdates: boolean[] = []

    const { setupState } = await mountHeadless(ModelLibrarySettings, {
      props: {
        dirty: false,
        'onUpdate:dirty': (v: boolean) => dirtyUpdates.push(v),
      },
      seedQueryCache: (qc) => {
        qc.setQueryData(MODELS_SETTINGS_KEY, oneUnboundProvider)
        qc.setQueryData(ME_KEY, { ...baseMe, modelOnboardingPending: false })
      },
    })

    const state = setupState as {
      draftProviders: { id: string }[]
      showQuickSetup: boolean
      dirtyChanges: unknown[]
      pendingDeleteProviderId: string | null
      requestRemoveProvider: (p: unknown) => void
      confirmRemoveProvider: () => void
      save: () => Promise<void>
    }

    expect(state.showQuickSetup).toBe(false)
    expect(state.draftProviders).toHaveLength(1)

    state.requestRemoveProvider(state.draftProviders[0])
    expect(state.pendingDeleteProviderId).toBe('p_only')
    state.confirmRemoveProvider()
    await flushTicks()

    expect(state.draftProviders).toHaveLength(0)
    expect(state.showQuickSetup).toBe(false)
    expect(state.dirtyChanges).toHaveLength(1)
    expect(dirtyUpdates.at(-1)).toBe(true)

    await state.save()
    await flushTicks()

    expect(state.showQuickSetup).toBe(true)
    expect(state.dirtyChanges).toHaveLength(0)
    expect(dirtyUpdates.at(-1)).toBe(false)
  })

  it('ModelLibrarySettings 在快速配置切出再删回空库时不残留脏态，且保存快速配置后立即同步列表', async () => {
    const dirtyUpdates: boolean[] = []

    const { queryClient, setupState } = await mountHeadless(ModelLibrarySettings, {
      props: {
        dirty: false,
        'onUpdate:dirty': (v: boolean) => dirtyUpdates.push(v),
      },
      seedQueryCache: (qc) => {
        qc.setQueryData(MODELS_SETTINGS_KEY, emptyModelsSettings)
        qc.setQueryData(ME_KEY, baseMe)
      },
    })

    const state = setupState as {
      draftProviders: { id: string }[]
      showQuickSetup: boolean
      quickSetupDirty: boolean
      addProvider: () => void
      requestRemoveProvider: (p: unknown) => void
      onQuickSaved: (saved: ModelsSettingsResponse) => void
    }

    expect(state.showQuickSetup).toBe(true)
    state.quickSetupDirty = true
    await flushTicks()
    expect(dirtyUpdates.at(-1)).toBe(true)

    state.addProvider()
    await flushTicks()
    expect(state.showQuickSetup).toBe(false)
    expect(state.quickSetupDirty).toBe(false)
    expect(state.draftProviders).toHaveLength(1)

    state.requestRemoveProvider(state.draftProviders[0])
    await flushTicks()
    expect(state.draftProviders).toHaveLength(0)
    expect(state.showQuickSetup).toBe(true)
    expect(state.quickSetupDirty).toBe(false)
    expect(dirtyUpdates.at(-1)).toBe(false)

    state.quickSetupDirty = true
    await flushTicks()

    const savedSettings: ModelsSettingsResponse = {
      ...emptyModelsSettings,
      providers: [
        {
          id: 'p_quick',
          name: 'api.example.com',
          baseUrl: 'https://api.example.com/v1',
          hasApiKey: true,
          enabled: true,
          models: [{ id: 'm_chat', kind: 'chat_llm', model: 'gpt-5' }],
        },
      ],
      bindings: {
        ...emptyModelsSettings.bindings,
        organize: {
          modelRef: { providerId: 'p_quick', modelId: 'm_chat' },
          reasoningEffort: 'default',
        },
      },
      dream: { enabled: true, intervalHours: 24 },
    }
    state.onQuickSaved(savedSettings)
    await flushTicks()

    expect(state.quickSetupDirty).toBe(false)
    expect(state.showQuickSetup).toBe(false)
    expect(state.draftProviders).toHaveLength(1)
    expect(dirtyUpdates.at(-1)).toBe(false)
    expect(queryClient.getQueryData<Me>(ME_KEY)).toMatchObject({
      hasChatModel: true,
      modelOnboardingPending: false,
    })
  })

  it('ModelQuickSetupForm 在卸载时自动重置外部 dirty 标记', async () => {
    const formProps = reactive({
      hasMasterKey: true,
      submitLabel: '保存并进入',
      dirty: false,
      'onUpdate:dirty': (next: boolean) => {
        formProps.dirty = next
      },
    })

    const { setupState } = await mountHeadless(ModelQuickSetupForm, {
      props: formProps,
    })
    const state = setupState as { draft: { baseUrl: string } }
    expect(formProps.dirty).toBe(false)

    state.draft.baseUrl = 'https://api.example.com/v1'
    await flushTicks()
    expect(formProps.dirty).toBe(true)

    cleanups.pop()?.()
    await flushTicks()
    expect(formProps.dirty).toBe(false)
  })

  it('QuickCaptureModal 降级预览带未保存草稿跳转模型设置时受未保存守卫拦截', async () => {
    vi.stubGlobal('window', new EventTarget())
    const modalProps = reactive({
      open: true,
      'onUpdate:open': (next: boolean) => {
        modalProps.open = next
      },
    })

    const { router, setupState } = await mountHeadless(QuickCaptureModal, {
      path: '/settings/keys',
      props: modalProps,
      seedQueryCache: (qc) => {
        qc.setQueryData(ME_KEY, {
          ...baseMe,
          hasChatModel: false,
          hasEmbeddingModel: false,
          modelOnboardingPending: false,
        })
      },
    })

    const state = setupState as {
      step: 'input' | 'loading' | 'preview'
      rawText: string
      plan: CapturePlanResponse | null
      viewAction: 'update' | 'create' | 'noop'
      createForm: { title: string; content: string }
      hasUnsavedDraft: boolean
      modelConfigRoute: unknown
    }

    state.rawText = '团队默认使用 pnpm 而不是 npm'
    state.step = 'preview'
    state.viewAction = 'create'
    state.createForm.content = '团队默认使用 pnpm 而不是 npm'
    state.plan = {
      mode: 'manual',
      action: 'create',
      patchKind: 'create',
      patchHeading: null,
      reason: '未配置对话模型，已切换为手动新建',
      fallbackReason: '未配置对话模型',
      targetShortId: null,
      targetVersion: null,
      beforeContent: null,
      proposedContent: null,
      proposedTitle: null,
      proposedSummary: null,
      proposedDisclosure: null,
      proposedChangeSummary: null,
      proposedEnvs: null,
      proposedRealms: null,
      proposedProjects: null,
      proposedRuntimes: null,
      integrity: null,
      deadLinkShortIds: [],
      candidates: [],
      proposedNew: {
        title: '包管理器偏好',
        content: '团队默认使用 pnpm 而不是 npm',
        disclosure: null,
        topics: [],
        isPinned: false,
        bootMode: 'none',
        envs: [],
        realms: [],
        projects: [],
        runtimes: [],
      },
    }
    await flushTicks()

    expect(state.hasUnsavedDraft).toBe(true)
    expect(state.modelConfigRoute).toEqual(settingsRoute('models'))

    const cancelNav = router.push(settingsRoute('models'))
    await flushTicks()
    expect(isUnsavedConfirmOpen.value).toBe(true)

    resolveUnsavedConfirm(false)
    await cancelNav
    expect(router.currentRoute.value.path).toBe('/settings/keys')
    expect(modalProps.open).toBe(true)
    expect(state.createForm.content).toBe('团队默认使用 pnpm 而不是 npm')

    const leaveNav = router.push(settingsRoute('models'))
    await flushTicks()
    expect(isUnsavedConfirmOpen.value).toBe(true)

    resolveUnsavedConfirm(true)
    await leaveNav
    await flushTicks()
    expect(router.currentRoute.value.path).toBe('/settings/models')
    expect(modalProps.open).toBe(false)
  })

  it('MemoriesModelsNotice 在模型从无到有时自动清除暂不提醒，后续再清空时恢复提示', async () => {
    const store = new Map<string, string>([[UI_STORAGE_KEYS.modelsNoticeDismissed, '1']])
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
      meLoaded: true,
      hasChatModel: false,
      hasEmbeddingModel: false,
    })

    const { setupState } = await mountHeadless(MemoriesModelsNotice, {
      path: '/memories',
      props: noticeProps,
    })

    const state = setupState as { visible: boolean }
    expect(state.visible).toBe(false)

    noticeProps.hasChatModel = true
    await flushTicks()
    expect(store.has(UI_STORAGE_KEYS.modelsNoticeDismissed)).toBe(false)
    expect(state.visible).toBe(false)

    noticeProps.hasChatModel = false
    await flushTicks()
    expect(state.visible).toBe(true)
  })
})

describe('初始化三步条、模型引导页与分级提示渲染', () => {
  it('SetupSteps 与 ModelOnboardingPage 按三步流与跳过说明正确渲染', async () => {
    setLocalePreference('zh-CN')
    const skippedHtml = await renderSsr(SetupSteps, { active: 'database', skipRemaining: true })
    expect(skippedHtml).toContain('1 数据库')
    expect(skippedHtml).toContain('2 已有账号')
    expect(skippedHtml).toContain('3 模型')

    const onboardingHtml = await renderSsr(ModelOnboardingPage, {}, (qc) => {
      qc.setQueryData(ME_KEY, baseMe)
    })
    expect(onboardingHtml).toContain('3 模型')
    expect(onboardingHtml).toContain('保存并进入')
    expect(onboardingHtml).toContain('稍后配置')
    expect(onboardingHtml).toContain('会话摘要不会记录且无法追补')
  })

  it('记忆页双缺提示条与整理页缺失提示按配置状态准确显隐', async () => {
    setLocalePreference('zh-CN')
    const bothMissing = await renderSsr(MemoriesModelsNotice, {
      meLoaded: true,
      hasChatModel: false,
      hasEmbeddingModel: false,
    })
    expect(bothMissing).toContain('当前以基础模式运行')
    expect(bothMissing).toContain('托管凭据')
    expect(bothMissing).toContain('前往配置')
    expect(bothMissing).toContain('暂不提醒')

    const noCreds = await renderSsr(MemoriesModelsNotice, {
      meLoaded: true,
      hasChatModel: false,
      hasEmbeddingModel: false,
      credentialsEnabled: false,
    })
    expect(noCreds).toContain('当前以基础模式运行')
    expect(noCreds).not.toContain('托管凭据')

    const oneConfigured = await renderSsr(MemoriesModelsNotice, {
      meLoaded: true,
      hasChatModel: true,
      hasEmbeddingModel: false,
    })
    expect(oneConfigured).not.toContain('当前以基础模式运行')

    const organizeNoEmbed = await renderSsr(OrganizeModelNotice, {
      meLoaded: true,
      hasChatModel: true,
      hasEmbeddingModel: false,
      modelConfigTab: 'routing',
    })
    expect(organizeNoEmbed).toContain('跨记忆整理仍可基于双链、同项目与全文运行')
    expect(organizeNoEmbed).toContain('前往配置')
    expect(organizeNoEmbed).toContain('暂不提醒')
  })
})
