import type { ApiKeyView, Me } from '@kioku/contracts'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

import { api } from '../api/endpoints'
import FeaturesSettings from '../components/FeaturesSettings.vue'
import IssueKeyModal from '../components/IssueKeyModal.vue'
import SecretAlertBox from '../components/SecretAlertBox.vue'
import SegmentedChoice from '../components/SegmentedChoice.vue'
import SuggestionSecretNotice from '../components/SuggestionSecretNotice.vue'
import TransferExportSection from '../components/TransferExportSection.vue'
import { ME_KEY } from '../composables/useSession'
import { setLocalePreference, syncLocaleFromStorage } from '../i18n'
import { buildKeyFilterOptions, createDefaultKeyFilter, pruneStaleKeyFilter } from '../keyFilters'
import CredentialsPage from '../pages/CredentialsPage.vue'
import ModelOnboardingPage from '../pages/ModelOnboardingPage.vue'
import SetupPage from '../pages/SetupPage.vue'

function makeMe(credentialsEnabled: boolean): Me {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    username: 'owner',
    displayName: 'Owner',
    hasMasterKey: true,
    hasEmbeddingModel: true,
    hasChatModel: true,
    modelOnboardingPending: false,
    features: { credentials: credentialsEnabled },
    version: '2.0.0',
  }
}

async function renderWithQuery(
  component: unknown,
  props: Record<string, unknown> = {},
  options: {
    path?: string
    me?: Me | null
    seed?: (qc: QueryClient) => void
    onSetupState?: (state: Record<string, unknown>, qc: QueryClient) => Promise<void> | void
  } = {},
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/setup', name: 'setup', component: { render: () => null } },
      { path: '/memories', name: 'memories', component: { render: () => null } },
      { path: '/credentials', name: 'credentials', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push(options.path ?? '/settings/features')
  await router.isReady()

  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        enabled: false,
      },
    },
  })
  if (options.me !== undefined) {
    qc.setQueryData(ME_KEY, options.me)
  }
  options.seed?.(qc)

  let capturedState: Record<string, unknown> | null = null
  const app = createSSRApp({
    render: () => h(component as never, props as never),
  })
  app.mixin({
    async serverPrefetch() {
      const internal = this.$ as unknown as {
        type?: unknown
        setupState?: Record<string, unknown>
      }
      if (internal.type === component && internal.setupState) {
        capturedState = internal.setupState
        await options.onSetupState?.(internal.setupState, qc)
      }
    },
  })
  app.use(router)
  app.use(VueQueryPlugin, { queryClient: qc })
  const html = await renderToString(app)
  return { html, state: capturedState, qc }
}

afterEach(() => {
  vi.restoreAllMocks()
  syncLocaleFromStorage()
})

describe('系统功能开关与托管凭据停用联动', () => {
  it('FeaturesSettings 停用与启用均须经二次确认，确认后刷新 ME_KEY、清理缓存并支持失败留框重试', async () => {
    setLocalePreference('zh-CN')
    const updateSpy = vi.spyOn(api, 'updateFeaturesSettings').mockResolvedValue({
      features: { credentials: false },
      storedCredentialCount: 2,
    })

    let cancelSpy: ReturnType<typeof vi.spyOn> | null = null
    let modalBeforeConfirm: { open: boolean; title: string; tone: string; consequences: string[] } =
      { open: false, title: '', tone: '', consequences: [] }
    let openAfterCancel = true
    let openAfterConfirm = true

    const { html, qc } = await renderWithQuery(
      FeaturesSettings,
      {},
      {
        me: makeMe(true),
        seed: (client) => {
          cancelSpy = vi.spyOn(client, 'cancelQueries')
          client.setQueryData(['features-settings'], {
            features: { credentials: true },
            storedCredentialCount: 2,
          })
          client.setQueryData(['credentials'], { items: [{ slug: 'prod-db' }] })
        },
        async onSetupState(state) {
          const requestToggle = state.requestToggle as (next: boolean) => void
          const closeConfirm = state.closeConfirm as () => void
          const confirmToggle = state.confirmToggle as () => Promise<void>
          const readVal = <T>(v: unknown): T =>
            v && typeof v === 'object' && 'value' in v ? (v as { value: T }).value : (v as T)

          // 发起停用：仅打开确认弹窗，不立即请求接口
          requestToggle(false)
          const cfg = readVal<{ title: string; tone: string; consequences: string[] }>(
            state.confirmModal,
          )
          modalBeforeConfirm = {
            open: readVal<boolean>(state.confirmOpen),
            title: cfg.title,
            tone: cfg.tone,
            consequences: [...cfg.consequences],
          }
          expect(updateSpy).not.toHaveBeenCalled()

          // 取消关闭不发请求
          closeConfirm()
          openAfterCancel = readVal<boolean>(state.confirmOpen)
          expect(updateSpy).not.toHaveBeenCalled()

          // 再次触发停用并确认提交
          requestToggle(false)
          await confirmToggle()
          openAfterConfirm = readVal<boolean>(state.confirmOpen)
        },
      },
    )

    expect(modalBeforeConfirm.open).toBe(true)
    expect(modalBeforeConfirm.title).toBe('停用托管凭据？')
    expect(modalBeforeConfirm.tone).toBe('error')
    expect(modalBeforeConfirm.consequences.join('\n')).toContain('2 条加密凭据')
    expect(openAfterCancel).toBe(false)
    expect(openAfterConfirm).toBe(false)

    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy).toHaveBeenCalledWith({ credentials: false })
    expect(cancelSpy).toHaveBeenCalledWith({ queryKey: ['features-settings'] })
    expect(cancelSpy).toHaveBeenCalledWith({ queryKey: ME_KEY })
    expect(qc.getQueryData<Me>(ME_KEY)?.features).toEqual({ credentials: false })
    expect(qc.getQueryData(['credentials'])).toBeUndefined()
    expect(html).toContain('休眠状态')
    expect(html).toContain('2 条加密凭据')

    // 启用确认与失败留框行为
    updateSpy.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
      features: { credentials: true },
      storedCredentialCount: 2,
    })
    let enableSnapshot: {
      title: string
      tone: string
      consequences: string[]
      openOnError: boolean
      errorText: string | null
      openAfterRetry: boolean
      toneAfterClose: string
      titleAfterClose: string
    } | null = null

    const { qc: qc2 } = await renderWithQuery(
      FeaturesSettings,
      {},
      {
        me: { ...makeMe(false), hasMasterKey: false },
        seed: (client) => {
          client.setQueryData(['features-settings'], {
            features: { credentials: false },
            storedCredentialCount: 2,
          })
        },
        async onSetupState(state) {
          const requestToggle = state.requestToggle as (next: boolean) => void
          const confirmToggle = state.confirmToggle as () => Promise<void>
          const readVal = <T>(v: unknown): T =>
            v && typeof v === 'object' && 'value' in v ? (v as { value: T }).value : (v as T)

          requestToggle(true)
          const cfg = readVal<{ title: string; tone: string; consequences: string[] }>(
            state.confirmModal,
          )
          await confirmToggle()
          const openOnError = readVal<boolean>(state.confirmOpen)
          const errorText = readVal<string | null>(state.saveError)
          await confirmToggle()
          const openAfterRetry = readVal<boolean>(state.confirmOpen)
          const cfgAfterClose = readVal<{ title: string; tone: string }>(state.confirmModal)

          enableSnapshot = {
            title: cfg.title,
            tone: cfg.tone,
            consequences: [...cfg.consequences],
            openOnError,
            errorText,
            openAfterRetry,
            toneAfterClose: cfgAfterClose.tone,
            titleAfterClose: cfgAfterClose.title,
          }
        },
      },
    )

    expect(enableSnapshot).toEqual({
      title: '启用托管凭据？',
      tone: 'primary',
      consequences: expect.arrayContaining([
        expect.stringContaining('2 条休眠加密凭据'),
        expect.stringContaining('KIOKU_MASTER_KEY'),
      ]),
      openOnError: true,
      errorText: '保存系统功能设置失败',
      openAfterRetry: false,
      toneAfterClose: 'primary',
      titleAfterClose: '启用托管凭据？',
    })
    expect(qc2.getQueryData<Me>(ME_KEY)?.features).toEqual({ credentials: true })
  })

  it('SegmentedChoice 在父组件拦截变更未改 modelValue 时于 nextTick 回正原生 radio 选中态', async () => {
    const emitted: string[] = []
    const fakeInputs = [
      { value: 'on', checked: false },
      { value: 'off', checked: true },
    ]
    const fakeFieldset = {
      querySelectorAll: () => fakeInputs,
    }

    await renderWithQuery(
      SegmentedChoice,
      {
        modelValue: 'on',
        'onUpdate:modelValue': (val: string) => {
          emitted.push(val)
        },
        items: [
          { value: 'on', label: '启用' },
          { value: 'off', label: '停用' },
        ],
        label: '托管凭据开关',
      },
      {
        async onSetupState(state) {
          state.groupRef = fakeFieldset
          const onSelect = state.onSelect as (value: string) => void
          onSelect('off')
          await nextTick()
        },
      },
    )

    expect(emitted).toEqual(['off'])
    expect(fakeInputs).toEqual([
      { value: 'on', checked: true },
      { value: 'off', checked: false },
    ])
  })

  it('CredentialsPage 停用态完整短路查询并渲染跳转占位（含 ?new=1 与 ?view=logs）', async () => {
    setLocalePreference('zh-CN')
    const credSpy = vi.spyOn(api, 'credentials')
    const keysSpy = vi.spyOn(api, 'keys')

    for (const path of ['/credentials', '/credentials?new=1', '/credentials?view=logs']) {
      for (const me of [makeMe(false), null] as const) {
        const { html } = await renderWithQuery(
          CredentialsPage,
          {},
          {
            path,
            me,
          },
        )
        expect(html).toContain('托管凭据已停用')
        expect(html).toContain('/settings/features')
        expect(html).not.toContain('CredentialWorkbench')
      }
    }
    expect(credSpy).not.toHaveBeenCalled()
    expect(keysSpy).not.toHaveBeenCalled()
  })

  it('IssueKeyModal 停用态编辑老密钥不误标脏、不覆盖凭据权限，新建态不误报未保存', async () => {
    setLocalePreference('zh-CN')
    const updateSpy = vi.spyOn(api, 'updateKey').mockResolvedValue({
      id: 'k1',
      name: 'Renamed',
      prefix: 'kioku_abc',
      runtimeFamily: 'claudecode',
      envs: [],
      allowedRealms: null,
      focusRealms: null,
      canWrite: true,
      canResolveCredentials: true,
      canRevealCredentials: false,
      lastUsedAt: null,
      createdAt: '2026-12-01T00:00:00Z',
      revokedAt: null,
    })

    const legacyKey: ApiKeyView = {
      id: 'k1',
      name: 'Legacy',
      prefix: 'kioku_abc',
      runtimeFamily: 'claudecode',
      envs: [],
      allowedRealms: null,
      focusRealms: null,
      canWrite: true,
      canResolveCredentials: true,
      canRevealCredentials: false,
      lastUsedAt: null,
      createdAt: '2026-12-01T00:00:00Z',
      revokedAt: null,
    }

    await renderWithQuery(
      IssueKeyModal,
      { open: false, editing: legacyKey },
      {
        me: makeMe(false),
        async onSetupState(state) {
          const form = state.form as { name: string }
          form.name = 'Legacy'
          const submit = state.submit as () => Promise<void>
          form.name = 'Renamed'
          await submit()
        },
      },
    )

    expect(updateSpy).toHaveBeenCalledTimes(1)
    const sentPayload = updateSpy.mock.calls[0]?.[1]
    expect(sentPayload).toBeDefined()
    expect(sentPayload).not.toHaveProperty('canResolveCredentials')
    expect(sentPayload).not.toHaveProperty('canRevealCredentials')

    // 新建态默认停用不触发误脏态
    let createUnsaved = true
    await renderWithQuery(
      IssueKeyModal,
      { open: true, editing: null },
      {
        me: makeMe(false),
        onSetupState(state) {
          createUnsaved = Boolean(
            (state.hasUnsavedChanges as { value?: boolean })?.value ?? state.hasUnsavedChanges,
          )
        },
      },
    )
    expect(createUnsaved).toBe(false)
  })

  it('SetupPage 第 2 步展示系统功能分组并在提交时携带所选 features.credentials', async () => {
    setLocalePreference('zh-CN')
    const setupSpy = vi.spyOn(api, 'setup').mockResolvedValue(makeMe(false))

    const { html } = await renderWithQuery(
      SetupPage,
      {},
      {
        path: '/setup',
        async onSetupState(state) {
          state.status = {
            needsSetup: true,
            database: { state: 'ready', source: 'env', failure: null, summary: null },
            masterKey: true,
          }
          state.step = 'admin'
          const admin = state.admin as {
            setupCode: string
            username: string
            displayName: string
            password: string
          }
          admin.setupCode = 'SETUP-1234'
          admin.username = 'owner'
          admin.displayName = 'Owner'
          admin.password = 'correct horse battery'
          state.credentialsChoice = 'off'
          await (state.submitAdmin as () => Promise<void>)()
        },
      },
    )

    expect(html).toContain('系统功能')
    expect(html).toContain('托管凭据')
    expect(setupSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        features: { credentials: false },
      }),
    )
  })

  it('明文告警组件停用态保留风险提示但隐藏凭据跳转入口', async () => {
    setLocalePreference('zh-CN')
    const { html: alertHtml } = await renderWithQuery(
      SecretAlertBox,
      {
        matches: [{ label: '私钥块', start: 0, end: 20, match: '-----BEGIN PRIVATE KEY-----' }],
      },
      { me: makeMe(false) },
    )
    expect(alertHtml).toContain('私钥块')
    expect(alertHtml).not.toContain('托管凭据')

    const { html: noticeHtml } = await renderWithQuery(
      SuggestionSecretNotice,
      {
        warnings: [{ label: '接口令牌', location: '第 2 行' }],
      },
      { me: makeMe(false) },
    )
    expect(noticeHtml).toContain('接口令牌')
    expect(noticeHtml).not.toContain('/credentials')
  })

  it('keyFilters 与 TransferExportSection 停用态裁剪凭据相关选项', async () => {
    setLocalePreference('zh-CN')
    const opts = buildKeyFilterOptions([], { credentialsEnabled: false })
    expect(opts.permissions.map((p) => p.value)).toEqual(['all', 'readonly'])
    const pruned = pruneStaleKeyFilter(
      { ...createDefaultKeyFilter(), permission: 'credentials' },
      opts,
    )
    expect(pruned.permission).toBe('all')

    const { html } = await renderWithQuery(
      TransferExportSection,
      { hasMasterKey: true, credentialsEnabled: false },
      { me: makeMe(false) },
    )
    expect(html).toContain('is-two')
    expect(html).not.toContain('记忆与加密凭据')
    expect(html).not.toContain('托管凭据')

    const { html: onboardingHtml } = await renderWithQuery(
      ModelOnboardingPage,
      {},
      { path: '/onboarding', me: makeMe(false) },
    )
    expect(onboardingHtml).toContain('常驻加载、全文检索与手动读写仍可用')
    expect(onboardingHtml).not.toContain('托管凭据')
  })
})
