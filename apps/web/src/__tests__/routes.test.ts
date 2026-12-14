import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { api } from '../api/endpoints'
import { ME_KEY, queryClient } from '../query'
import {
  captureRoute,
  credentialLogsRoute,
  credentialRoute,
  entryRoute,
  installGuards,
  modelUsageRoute,
  newCredentialRoute,
  resolveBrokenLinkReturn,
  resolveLoginRedirect,
  resolveSettingsSection,
  routes,
  SETTINGS_SECTIONS,
  settingsRoute,
  setupLost,
} from '../routes'

const readyStatus = {
  needsSetup: false,
  database: { state: 'ready' as const, source: 'env' as const, failure: null, summary: null },
  masterKey: true,
}

const sampleMe = {
  id: '00000000-0000-4000-8000-000000000001',
  username: 'owner',
  displayName: 'Owner',
  hasMasterKey: true,
  hasEmbeddingModel: true,
  hasChatModel: false,
  modelOnboardingPending: false,
  version: '2.0.0',
}

function makeRouter() {
  const router = createRouter({ history: createMemoryHistory(), routes })
  installGuards(router)
  return router
}

afterEach(() => {
  vi.restoreAllMocks()
  queryClient.clear()
  setupLost()
})

describe('路由表与地址辅助函数', () => {
  it('全部路由不包含旧版记忆圈前缀，设置页兼容旧路径并支持十子视图直达', () => {
    const paths = routes.flatMap((r) => [r.path, ...(r.children ?? []).map((c) => c.path)])
    expect(paths.some((p) => p.includes('circle') || p.includes('space'))).toBe(false)
    expect(SETTINGS_SECTIONS).toEqual([
      'keys',
      'features',
      'models',
      'routing',
      'schedule',
      'usage',
      'account',
      'audit',
      'transfer',
      'about',
    ])
    expect(entryRoute('m-ab2345')).toEqual({ name: 'memories', query: { id: 'm-ab2345' } })
    expect(captureRoute()).toEqual({ name: 'memories', query: { capture: '1' } })
    expect(captureRoute('  偏好表格  ')).toEqual({
      name: 'memories',
      query: { capture: '1', draft: '偏好表格' },
    })
    expect(captureRoute('偏好表格', { id: 'm-ab2345', project: 'kioku' })).toEqual({
      name: 'memories',
      query: { id: 'm-ab2345', project: 'kioku', capture: '1', draft: '偏好表格' },
    })
    expect(credentialRoute('prod-db')).toEqual({ name: 'credentials', query: { id: 'prod-db' } })
    expect(credentialLogsRoute()).toEqual({ name: 'credentials', query: { view: 'logs' } })
    expect(newCredentialRoute()).toEqual({ name: 'credentials', query: { new: '1' } })
    expect(settingsRoute('features')).toEqual({ name: 'settings', params: { tab: 'features' } })
    expect(settingsRoute('models')).toEqual({ name: 'settings', params: { tab: 'models' } })
    expect(settingsRoute('routing')).toEqual({ name: 'settings', params: { tab: 'routing' } })
    expect(settingsRoute('embed')).toEqual({ name: 'settings', params: { tab: 'embed' } })
    expect(settingsRoute('chat')).toEqual({ name: 'settings', params: { tab: 'chat' } })
    expect(settingsRoute('usage')).toEqual({ name: 'settings', params: { tab: 'usage' } })
    expect(settingsRoute('audit')).toEqual({ name: 'settings', params: { tab: 'audit' } })
    expect(settingsRoute('transfer')).toEqual({ name: 'settings', params: { tab: 'transfer' } })
    expect(settingsRoute('about')).toEqual({ name: 'settings', params: { tab: 'about' } })
    expect(modelUsageRoute()).toEqual({ name: 'settings', params: { tab: 'usage' } })
    expect(modelUsageRoute({ dreamRunId: 'run-1', kind: 'chat_llm' })).toEqual({
      name: 'settings',
      params: { tab: 'usage' },
      query: { dreamRunId: 'run-1', kind: 'chat_llm' },
    })

    expect(resolveSettingsSection(undefined)).toBe('keys')
    expect(resolveSettingsSection('keys')).toBe('keys')
    expect(resolveSettingsSection('features')).toBe('features')
    expect(resolveSettingsSection('models')).toBe('models')
    expect(resolveSettingsSection('routing')).toBe('routing')
    expect(resolveSettingsSection('embed')).toBe('routing')
    expect(resolveSettingsSection('embedding')).toBe('routing')
    expect(resolveSettingsSection('chat')).toBe('routing')
    expect(resolveSettingsSection('models', 'embed')).toBe('routing')
    expect(resolveSettingsSection('models', 'chat')).toBe('routing')
    expect(resolveSettingsSection('models', 'routing')).toBe('routing')
    expect(resolveSettingsSection('models', undefined, 'schedule')).toBe('schedule')
    expect(resolveSettingsSection('models', 'usage')).toBe('usage')
    expect(resolveSettingsSection('usage')).toBe('usage')
    expect(resolveSettingsSection('account')).toBe('account')
    expect(resolveSettingsSection('audit')).toBe('audit')
    expect(resolveSettingsSection('account', 'audit')).toBe('audit')
    expect(resolveSettingsSection('account', 'transfer')).toBe('transfer')
    expect(resolveSettingsSection('transfer')).toBe('transfer')
    expect(resolveSettingsSection('about')).toBe('about')
    expect(resolveSettingsSection('account', 'about')).toBe('about')
    expect(resolveSettingsSection('unknown')).toBe('keys')

    expect(
      resolveBrokenLinkReturn({
        currentId: 'm-999999',
        hasHistoryBack: true,
        lastOpenedId: 'm-aaa111',
        firstListId: 'm-bbb222',
      }),
    ).toEqual({ action: 'back' })
    expect(
      resolveBrokenLinkReturn({
        currentId: 'm-999999',
        hasHistoryBack: false,
        lastOpenedId: 'm-aaa111',
        firstListId: 'm-bbb222',
      }),
    ).toEqual({ action: 'replace', shortId: 'm-aaa111' })
    expect(
      resolveBrokenLinkReturn({
        currentId: 'm-999999',
        hasHistoryBack: false,
        lastOpenedId: 'm-999999',
        firstListId: 'm-bbb222',
      }),
    ).toEqual({ action: 'replace', shortId: 'm-bbb222' })
    expect(
      resolveBrokenLinkReturn({
        currentId: 'm-999999',
        hasHistoryBack: false,
        lastOpenedId: null,
        firstListId: null,
      }),
    ).toEqual({ action: 'replace', shortId: null })
  })
})

describe('路由守卫', () => {
  it('未初始化时跳转到初始化页', async () => {
    vi.spyOn(api, 'setupStatus').mockResolvedValue({ ...readyStatus, needsSetup: true })
    const router = makeRouter()
    await router.push('/memories')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('setup')
  })

  it('数据库不可用或启动检查未通过时均跳转到数据库不可用页并保留原目标地址', async () => {
    vi.spyOn(api, 'setupStatus').mockResolvedValue({
      needsSetup: false,
      database: {
        state: 'unavailable',
        source: 'env',
        failure: 'unreachable',
        summary: null,
      },
      masterKey: true,
    })
    const router = makeRouter()
    await router.push('/credentials')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('database-unavailable')
    expect(router.currentRoute.value.query.next).toBe('/credentials')

    setupLost()
    vi.spyOn(api, 'setupStatus').mockResolvedValue({
      needsSetup: false,
      database: {
        state: 'failed',
        source: 'env',
        failure: null,
        summary: null,
        startupProblem: 'master_key_mismatch',
      },
      masterKey: true,
    })
    const failedRouter = makeRouter()
    await failedRouter.push('/settings/models')
    await failedRouter.isReady()
    expect(failedRouter.currentRoute.value.name).toBe('database-unavailable')
    expect(failedRouter.currentRoute.value.query.next).toBe('/settings/models')
  })

  it('未登录时跳转到登录页，已登录时根路径重定向到记忆页且旧版 /inbox 重定向到 /organize', async () => {
    vi.spyOn(api, 'setupStatus').mockResolvedValue(readyStatus)
    vi.spyOn(api, 'me').mockRejectedValue(Object.assign(new Error('401'), { status: 401 }))
    queryClient.setQueryData(ME_KEY, null)

    const router = makeRouter()
    await router.push('/inbox')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query.next).toBe('/organize')

    queryClient.setQueryData(ME_KEY, sampleMe)
    await router.push('/')
    expect(router.currentRoute.value.name).toBe('memories')

    await router.push('/inbox?from=bookmark')
    expect(router.currentRoute.value.name).toBe('organize')
    expect(router.currentRoute.value.fullPath).toBe('/organize?from=bookmark')
  }, 15_000)

  it('resolveLoginRedirect 严防开放重定向并拦截登录页尾斜杠与异常页回跳', async () => {
    for (const blocked of [
      undefined,
      '',
      '/',
      '/login',
      '/login/',
      '/login?next=/memories',
      '/login/#hash',
      '/setup',
      '/setup/',
      '/onboarding',
      '/onboarding/',
      '/onboarding?from=test',
      '/unavailable',
      '/unavailable/',
      '/unavailable?next=/memories',
      '/database-unavailable',
      '/database-unavailable/',
      '//evil.com',
      '/\\evil.com',
      'https://evil.com/memories',
      'javascript:alert(1)',
    ]) {
      expect(resolveLoginRedirect(blocked)).toEqual({ name: 'memories' })
    }

    expect(resolveLoginRedirect('/memories?id=m-ab2345')).toBe('/memories?id=m-ab2345')
    expect(resolveLoginRedirect('/authorize?code=ABCD-1234')).toBe('/authorize?code=ABCD-1234')
    expect(resolveLoginRedirect('/settings/usage?dreamRunId=r1')).toBe(
      '/settings/usage?dreamRunId=r1',
    )

    vi.spyOn(api, 'setupStatus').mockResolvedValue(readyStatus)
    queryClient.setQueryData(ME_KEY, sampleMe)
    const router = makeRouter()
    await router.push('/login?next=/unavailable')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('memories')
  })

  it('未登录访问 /onboarding 重定向到登录页并保留原目标地址', async () => {
    vi.spyOn(api, 'setupStatus').mockResolvedValue(readyStatus)
    vi.spyOn(api, 'me').mockRejectedValue(Object.assign(new Error('401'), { status: 401 }))
    queryClient.setQueryData(ME_KEY, null)

    const router = makeRouter()
    await router.push('/onboarding')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query.next).toBe('/onboarding')
  })

  it('模型引导待处理时拦截常规业务页并白名单放行授权与设置，完成后访问引导页回到记忆页', async () => {
    vi.spyOn(api, 'setupStatus').mockResolvedValue(readyStatus)
    queryClient.setQueryData(ME_KEY, {
      ...sampleMe,
      hasEmbeddingModel: false,
      hasChatModel: false,
      modelOnboardingPending: true,
    })

    const router = makeRouter()
    await router.push('/')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('onboarding')

    await router.push('/memories')
    expect(router.currentRoute.value.name).toBe('onboarding')

    await router.push('/organize')
    expect(router.currentRoute.value.name).toBe('onboarding')

    await router.push('/credentials')
    expect(router.currentRoute.value.name).toBe('onboarding')

    await router.push('/authorize')
    expect(router.currentRoute.value.name).toBe('authorize')

    await router.push('/settings/models')
    expect(router.currentRoute.value.name).toBe('settings')

    await router.push('/login')
    expect(router.currentRoute.value.name).toBe('onboarding')

    await router.push('/login?next=/memories')
    expect(router.currentRoute.value.name).toBe('onboarding')

    await router.push('/login?next=/authorize')
    expect(router.currentRoute.value.name).toBe('authorize')

    queryClient.setQueryData(ME_KEY, { ...sampleMe, modelOnboardingPending: false })
    await router.push('/onboarding')
    expect(router.currentRoute.value.name).toBe('memories')
  })
})
