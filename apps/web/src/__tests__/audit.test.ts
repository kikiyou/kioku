import { AUDIT_ACTIONS, type AuditLogItem, type CredentialMeta } from '@kioku/contracts'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h, ref } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

import { ApiError, NetworkError } from '../api/client'
import { api } from '../api/endpoints'
import {
  auditActionIcon,
  auditActionLabel,
  auditCategoryParam,
  auditOutcomeBadge,
  CREDENTIAL_ACTOR_ALL,
  CREDENTIAL_ACTOR_CONSOLE,
  credentialAuditActionParam,
  encodeCredentialAuditKeyActor,
  formatAuditActor,
  formatAuditSummary,
  formatAuditTarget,
  resolveAuditErrorQueries,
  resolveCredentialAuditActorQuery,
  SYSTEM_AUDIT_CATEGORIES,
} from '../audit'
import AccountDataSettings from '../components/AccountDataSettings.vue'
import AuditEventList from '../components/AuditEventList.vue'
import AuditSettings from '../components/AuditSettings.vue'
import CredentialAuditSection from '../components/CredentialAuditSection.vue'
import CredentialGlobalAuditPanel from '../components/CredentialGlobalAuditPanel.vue'
import CredentialIndexRail from '../components/CredentialIndexRail.vue'
import CredentialWorkbench from '../components/CredentialWorkbench.vue'
import { LOGOUT } from '../composables/useLogout'
import { ME_KEY } from '../composables/useSession'
import { setLocalePreference, syncLocaleFromStorage } from '../i18n'
import { icons } from '../icons'
import CredentialsPage from '../pages/CredentialsPage.vue'
import { queryClient } from '../query'

function makeItem(overrides: Partial<AuditLogItem> = {}): AuditLogItem {
  return {
    id: 1,
    category: 'credential',
    action: 'credential.resolve',
    outcome: 'ok',
    actorType: 'key',
    actorId: '11111111-1111-4111-8111-111111111111',
    actorKeyPrefix: 'kioku_abc123',
    actorName: 'Mac Terminal',
    actorRuntime: 'claudecode',
    targetType: 'credential',
    targetId: 'prod-db',
    clientIp: '198.51.100.10',
    meta: { fields: ['dsn'], purpose: 'migration', batchSize: 2 },
    createdAt: '2026-12-04T00:00:00.000Z',
    ...overrides,
  }
}

async function renderSsrBare(
  component: unknown,
  props: Record<string, unknown> = {},
): Promise<string> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/memories', name: 'memories', component: { render: () => null } },
      { path: '/credentials', name: 'credentials', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push('/credentials')
  await router.isReady()

  const app = createSSRApp({
    render: () => h(component as never, props as never),
  })
  app.use(router)
  return renderToString(app)
}

async function renderSsrWithState(
  component: unknown,
  props: Record<string, unknown> = {},
  options: {
    path?: string
    qc?: QueryClient
    onMountedInSsr?: (setupState: Record<string, unknown>) => Promise<void> | void
  } = {},
): Promise<{
  html: string
  setupState: Record<string, unknown> | null
  qc: QueryClient
}> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/memories', name: 'memories', component: { render: () => null } },
      { path: '/credentials', name: 'credentials', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push(options.path ?? '/credentials')
  await router.isReady()

  const qc =
    options.qc ??
    new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          enabled: false,
        },
      },
    })

  let setupState: Record<string, unknown> | null = null
  const app = createSSRApp({
    render: () => h(component as never, props as never),
  })
  app.mixin({
    created() {
      const internal = this.$ as unknown as {
        type?: unknown
        setupState?: Record<string, unknown>
      }
      if (internal.type === component && internal.setupState) {
        setupState = internal.setupState
      }
    },
    async serverPrefetch() {
      const internal = this.$ as unknown as {
        type?: unknown
        setupState?: Record<string, unknown>
      }
      if (internal.type === component && internal.setupState && options.onMountedInSsr) {
        await options.onMountedInSsr(internal.setupState)
      }
    },
  })
  app.provide(LOGOUT, () => Promise.resolve())
  app.use(router)
  app.use(VueQueryPlugin, { queryClient: qc })
  const html = await renderToString(app)
  return { html, setupState, qc }
}

describe('安全与变更记录前端辅助与组件渲染', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    queryClient.clear()
    syncLocaleFromStorage()
  })

  it('四档筛选映射、20 个动作标签与图标及结果徽标符合规范', () => {
    setLocalePreference('zh-CN')

    expect(auditCategoryParam('all')).toBe(SYSTEM_AUDIT_CATEGORIES)
    expect(auditCategoryParam('auth_key')).toBe('auth,key')
    expect(auditCategoryParam('config')).toBe('config')
    expect(auditCategoryParam('data')).toBe('data')

    expect(credentialAuditActionParam('all')).toBeUndefined()
    expect(credentialAuditActionParam('read')).toBe('credential.resolve,credential.reveal')
    expect(credentialAuditActionParam('write')).toBe(
      'credential.create,credential.update,credential.upsert',
    )
    expect(credentialAuditActionParam('delete')).toBe('credential.delete')

    expect(resolveCredentialAuditActorQuery(CREDENTIAL_ACTOR_ALL)).toEqual({})
    expect(resolveCredentialAuditActorQuery(CREDENTIAL_ACTOR_CONSOLE)).toEqual({
      actorType: 'console',
    })
    expect(resolveCredentialAuditActorQuery(encodeCredentialAuditKeyActor('kioku_abc123'))).toEqual(
      { actorKeyPrefix: 'kioku_abc123' },
    )

    const registeredIcons = new Set<string>(Object.values(icons))
    for (const action of AUDIT_ACTIONS) {
      expect(auditActionLabel(action)).not.toBe(action)
      expect(registeredIcons.has(auditActionIcon(action))).toBe(true)
    }

    expect(auditOutcomeBadge('ok')).toBeNull()
    expect(auditOutcomeBadge('denied')).toMatchObject({ toneClass: 'is-err' })
    expect(auditOutcomeBadge('error')).toMatchObject({ toneClass: 'is-warn' })

    // MCP 来源的明文读取与保存按 meta.source 区分显示文案，并在摘要中展示字段、用途与拒绝原因
    expect(auditActionLabel('credential.reveal', { source: 'mcp_reveal' })).toBe('助手读取凭据明文')
    expect(auditActionLabel('credential.reveal', { scope: 'field' })).toBe('管理界面查看凭据明文')
    expect(auditActionLabel('credential.upsert', { source: 'mcp_save' })).toBe('助手写入凭据')
    expect(auditActionLabel('credential.upsert', { mode: 'create' })).toBe('命令行写入凭据')

    const mcpRevealSummary = formatAuditSummary(
      makeItem({
        action: 'credential.reveal',
        meta: {
          source: 'mcp_reveal',
          fields: ['password'],
          purpose: 'browser login',
        },
      }),
    )
    expect(mcpRevealSummary).toContain('password')
    expect(mcpRevealSummary).toContain('browser login')

    const mcpRevealDeniedSummary = formatAuditSummary(
      makeItem({
        action: 'credential.reveal',
        outcome: 'denied',
        meta: {
          source: 'mcp_reveal',
          reason: 'no_reveal_permission',
        },
      }),
    )
    expect(mcpRevealDeniedSummary).toContain('明文读取')
  })

  it('主体格式化剥离内部 key: 前缀，摘要仅走白名单绝不透出未知 meta 键', () => {
    setLocalePreference('zh-CN')

    const actor = formatAuditActor(makeItem({ actorName: 'key:Work CLI' }))
    expect(actor.primary).toBe('Work CLI')
    expect(actor.prefix).toBe('kioku_abc123')

    const summary = formatAuditSummary(
      makeItem({
        meta: {
          fields: ['token', 'secret'],
          purpose: 'ci deploy',
          unexpectedRawSecret: 'DO_NOT_RENDER_ME',
        },
      }),
    )
    expect(summary).toContain('token, secret')
    expect(summary).toContain('ci deploy')
    expect(summary).not.toContain('DO_NOT_RENDER_ME')

    const ipMismatchSummary = formatAuditSummary(
      makeItem({
        category: 'auth',
        action: 'device.claim',
        targetType: 'device_grant',
        targetId: 'grant-1',
        meta: {
          requestIp: '198.51.100.10',
          claimIp: '198.51.100.30',
          ipMismatch: true,
          issuedKeys: [{ id: '1', prefix: 'kioku_xyz', name: 'CLI', runtimeFamily: 'codex' }],
        },
      }),
    )
    expect(ipMismatchSummary).toContain('198.51.100.10')
    expect(ipMismatchSummary).toContain('198.51.100.30')

    expect(formatAuditTarget(makeItem(), { hideTarget: true })).toBeNull()
    expect(formatAuditTarget(makeItem())).toEqual({ label: null, code: 'prod-db' })
    expect(
      formatAuditTarget(
        makeItem({
          category: 'key',
          action: 'key.create',
          targetType: 'api_key',
          targetId: 'kioku_xyz',
          meta: { name: 'Mac CLI' },
        }),
      ),
    ).toEqual({ label: 'Mac CLI', code: 'kioku_xyz' })

    const approveSummary = formatAuditSummary(
      makeItem({
        category: 'auth',
        action: 'device.approve',
        targetType: 'device_grant',
        targetId: 'grant-2',
        meta: { platforms: ['claudecode', 'agy'], requestIp: '198.51.100.10' },
      }),
    )
    expect(approveSummary).toContain('Claude Code')
    expect(approveSummary).toContain('Antigravity')
    expect(approveSummary).not.toContain('claudecode')

    const noPermSummary = formatAuditSummary(
      makeItem({
        outcome: 'denied',
        targetId: null,
        meta: { reason: 'no_resolve_permission', requestedSlugs: ['prod-db', 'aws-token'] },
      }),
    )
    expect(noPermSummary).toContain('prod-db, aws-token')
  })

  it('AuditEventList 在 SSR 下正确渲染条目、拒绝标、加载更多与空态', async () => {
    setLocalePreference('zh-CN')

    const okItem = makeItem({ id: 10, outcome: 'ok' })
    const deniedItem = makeItem({
      id: 11,
      outcome: 'denied',
      targetId: 'restricted-secret',
      meta: { reason: 'realm_forbidden' },
    })
    const html = await renderSsrBare(AuditEventList, {
      items: [okItem, deniedItem],
      hasMore: true,
      emptyText: '暂无记录',
    })

    expect(html).toContain('prod-db')
    expect(html).toContain('restricted-secret')
    expect(html).toContain('is-err')
    expect(html).toContain('已拒绝')
    expect(html).toContain('超出允许场域')
    expect(html).toContain('kioku_abc123')
    expect(html).toContain('加载更多')

    const emptyHtml = await renderSsrBare(AuditEventList, {
      items: [],
      emptyText: '暂无该凭据的访问或变更记录。',
      compact: true,
      hideTarget: true,
    })
    expect(emptyHtml).toContain('暂无该凭据的访问或变更记录。')
  })

  it('CredentialWorkbench 顶栏展示最近取值并在抽屉入口提供访问记录', async () => {
    setLocalePreference('zh-CN')

    const baseCred: CredentialMeta = {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'prod-postgres',
      label: '生产数据库',
      description: null,
      kind: 'database',
      primaryField: 'dsn',
      fieldMeta: [{ name: 'dsn', secret: true }],
      tags: ['db'],
      uris: [],
      username: null,
      allowedRealms: ['work'],
      lastUsedAt: null,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    }

    const htmlNever = await renderSsrBare(CredentialWorkbench, {
      mode: 'read',
      credential: baseCred,
      hasMasterKey: true,
      knownRealms: ['work'],
      apiKeys: [],
    })
    expect(htmlNever).toContain('最近取值')
    expect(htmlNever).toContain('尚未取值')
    expect(htmlNever).toContain('访问记录')

    const htmlUsed = await renderSsrBare(CredentialWorkbench, {
      mode: 'read',
      credential: { ...baseCred, lastUsedAt: '2026-12-04T00:00:00Z' },
      hasMasterKey: true,
      knownRealms: ['work'],
      apiKeys: [],
    })
    expect(htmlUsed).toContain('datetime="2026-12-04T00:00:00Z"')
  })

  it('AuditSettings 渲染系统四档筛选（排除凭据）、90 天保留说明且无原生控件与跨页跳转', async () => {
    setLocalePreference('zh-CN')

    const html = await renderSsrBare(AuditSettings)
    expect(html).toContain('安全与变更记录')
    expect(html).toContain('账号与密钥')
    expect(html).toContain('模型配置')
    expect(html).toContain('数据与备份')
    expect(html).toContain('仅看拒绝与异常')
    expect(html).not.toContain('凭据访问记录')
    expect(html).toContain('90')
    expect(html).not.toMatch(/type="checkbox"/)
    expect(html).not.toMatch(/<select\b/i)
  })

  it('CredentialGlobalAuditPanel、AuditEventList 与 CredentialIndexRail 渲染凭据全局记录、已删除标记与无红点左轨切换', async () => {
    setLocalePreference('zh-CN')
    const baseCred: CredentialMeta = {
      id: '00000000-0000-4000-8000-000000000010',
      slug: 'prod-db',
      label: '生产数据库',
      description: null,
      kind: 'database',
      primaryField: 'url',
      fieldMeta: [{ name: 'url', label: '连接串', secret: true }],
      tags: ['prod'],
      uris: [],
      username: null,
      allowedRealms: ['work'],
      lastUsedAt: null,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-02T00:00:00Z',
    }

    const railHtml = await renderSsrBare(CredentialIndexRail, {
      view: 'logs',
      items: [baseCred],
      knownRealms: ['work'],
      apiKeys: [
        {
          id: '00000000-0000-4000-8000-000000000020',
          name: 'Mac Terminal',
          prefix: 'kioku_abc123',
          runtimeFamily: 'claudecode',
          canWrite: true,
          canResolveCredentials: true,
          canRevealCredentials: false,
          allowedRealms: ['work'],
          focusRealms: null,
          lastUsedAt: null,
          createdAt: '2026-12-01T00:00:00Z',
          revokedAt: null,
        },
      ],
    })
    expect(railHtml).toContain('全部凭据')
    expect(railHtml).toContain('访问记录')
    expect(railHtml).toContain('操作类型')
    expect(railHtml).toContain('操作来源')
    expect(railHtml).toContain('注入与读取')
    expect(railHtml).toContain('写入与变更')
    expect(railHtml).toContain('Mac Terminal')
    expect(railHtml).not.toContain('#prod')
    expect(railHtml).not.toContain('不限场域')

    const panelHtml = await renderSsrBare(CredentialGlobalAuditPanel, {
      credentials: [baseCred],
      apiKeys: [],
      actionFilter: 'read',
      actorFilter: 'console',
      showRailToggle: true,
      mobileFlow: true,
    })
    expect(panelHtml).toContain('凭据访问与变更记录')
    expect(panelHtml).toContain('目录')
    expect(panelHtml).toContain('访问记录')
    expect(panelHtml).toContain('筛选')
    expect(panelHtml).toContain('清除筛选')
    expect(panelHtml).toContain('操作：注入与读取')
    expect(panelHtml).toContain('来源：管理界面')
    expect(panelHtml).toContain('仅看拒绝与异常')
    expect(panelHtml).not.toContain('安全与变更记录')
    expect(panelHtml).not.toMatch(/type="checkbox"/)
    expect(panelHtml).not.toMatch(/<select\b/i)

    // 凭据清单未就绪（credentials = null）时，existingCredentialSlugs 必须为 null，避免将现存凭据误标为已删除
    const neutralListHtml = await renderSsrBare(AuditEventList, {
      items: [makeItem({ id: 10, targetId: 'prod-db', outcome: 'ok' })],
      existingCredentialSlugs: null,
      emptyText: '暂无记录',
    })
    expect(neutralListHtml).toContain('audit-row-target')
    expect(neutralListHtml).not.toContain('audit-target-deleted')
    expect(neutralListHtml).not.toContain('已删除')

    const listHtml = await renderSsrBare(AuditEventList, {
      items: [
        makeItem({ id: 1, targetId: 'prod-db', outcome: 'ok' }),
        makeItem({ id: 2, action: 'credential.delete', targetId: 'legacy-ci', outcome: 'ok' }),
        makeItem({ id: 3, targetId: 'prod-db', outcome: 'denied' }),
      ],
      existingCredentialSlugs: new Set(['prod-db']),
      emptyText: '暂无记录',
    })
    expect(listHtml).toContain('audit-target-link')
    expect(listHtml).toContain('audit-target-deleted')
    expect(listHtml).toContain('已删除')
    expect(listHtml).toContain('is-denied')
  })

  it('英文审计摘要正确区分 1 与复数计数，简繁中文保持准确', () => {
    setLocalePreference('en')

    expect(
      formatAuditSummary(makeItem({ action: 'credential.resolve', meta: { fields: ['dsn'] } })),
    ).toBe('Field: dsn')
    expect(
      formatAuditSummary(
        makeItem({ action: 'credential.resolve', meta: { fields: ['dsn', 'password'] } }),
      ),
    ).toBe('Fields: dsn, password')
    expect(
      formatAuditSummary(
        makeItem({ action: 'credential.create', meta: { fieldNames: ['token'] } }),
      ),
    ).toBe('Field: token')

    expect(
      formatAuditSummary(
        makeItem({ action: 'credential.update', meta: { changedFields: ['label'] } }),
      ),
    ).toBe('1 field updated')
    expect(
      formatAuditSummary(
        makeItem({ action: 'key.update', meta: { changedFields: ['name', 'envs'] } }),
      ),
    ).toBe('2 fields updated')

    expect(
      formatAuditSummary(
        makeItem({ action: 'auth.password_change', meta: { revokedOtherSessions: 1 } }),
      ),
    ).toBe('Signed out 1 other device')
    expect(
      formatAuditSummary(
        makeItem({ action: 'auth.password_change', meta: { revokedOtherSessions: 3 } }),
      ),
    ).toBe('Signed out 3 other devices')

    expect(
      formatAuditSummary(makeItem({ action: 'device.claim', meta: { issuedKeys: [{ id: '1' }] } })),
    ).toBe('Issued 1 access key')
    expect(
      formatAuditSummary(
        makeItem({ action: 'device.claim', meta: { issuedKeys: [{ id: '1' }, { id: '2' }] } }),
      ),
    ).toBe('Issued 2 access keys')

    expect(
      formatAuditSummary(
        makeItem({
          action: 'transfer.export',
          meta: { format: 'json', entryCount: 1, credentialCount: 1 },
        }),
      ),
    ).toBe('JSON · 1 memory · 1 credential')
    expect(
      formatAuditSummary(
        makeItem({
          action: 'transfer.export',
          meta: { format: 'json', entryCount: 0, credentialCount: 2 },
        }),
      ),
    ).toBe('JSON · 0 memories · 2 credentials')
    expect(
      formatAuditSummary(
        makeItem({
          action: 'transfer.import',
          meta: { createdEntries: 1, createdCredentials: 0 },
        }),
      ),
    ).toBe('Created 1 memory · 0 credentials')
    expect(
      formatAuditSummary(
        makeItem({
          action: 'transfer.import',
          meta: { createdEntries: 4, createdCredentials: 1 },
        }),
      ),
    ).toBe('Created 4 memories · 1 credential')

    expect(
      formatAuditSummary(
        makeItem({
          action: 'settings.models_update',
          meta: {
            addedProviderHosts: ['api.example.com'],
            apiKeyRotatedCount: 1,
            changedSlots: ['organize'],
          },
        }),
      ),
    ).toBe('1 provider changed · Updated 1 provider key · 1 feature binding changed')
    expect(
      formatAuditSummary(
        makeItem({
          action: 'settings.models_update',
          meta: {
            addedProviderHosts: ['a.example.com'],
            updatedProviderHosts: ['b.example.com'],
            apiKeyRotatedCount: 2,
            changedSlots: ['organize', 'fast'],
          },
        }),
      ),
    ).toBe('2 providers changed · Updated 2 provider keys · 2 feature bindings changed')

    expect(
      formatAuditSummary(
        makeItem({
          category: 'config',
          action: 'settings.features_update',
          targetType: 'settings',
          targetId: 'features',
          meta: {
            changedFeatures: ['credentials'],
            prevCredentials: true,
            nextCredentials: false,
          },
        }),
      ),
    ).toBe('Disabled managed credentials')

    setLocalePreference('zh-CN')
    expect(
      formatAuditSummary(
        makeItem({
          category: 'config',
          action: 'settings.features_update',
          targetType: 'settings',
          targetId: 'features',
          meta: {
            changedFeatures: ['credentials'],
            prevCredentials: false,
            nextCredentials: true,
          },
        }),
      ),
    ).toBe('启用托管凭据')
    expect(
      formatAuditSummary(
        makeItem({
          action: 'transfer.export',
          meta: { format: 'json', entryCount: 1, credentialCount: 2 },
        }),
      ),
    ).toBe('JSON · 1 条记忆 · 2 条凭据')

    setLocalePreference('zh-TW')
    expect(
      formatAuditSummary(
        makeItem({
          action: 'transfer.import',
          meta: { createdEntries: 1, createdCredentials: 1 },
        }),
      ),
    ).toBe('新建 1 條記憶 · 1 條憑證')
  })

  it('resolveAuditErrorQueries 区分首页/刷新错误与翻页失败，AuditEventList 将翻页错误渲染在加载更多上方', async () => {
    setLocalePreference('zh-CN')

    const refetch = vi.fn()
    const fetchNextPage = vi.fn()
    const err = new NetworkError(new Error('offline'))
    const baseQuery = {
      data: ref<unknown>({
        pages: [{ items: [makeItem()], nextCursor: 'c-2', retentionDays: 90 }],
      }),
      error: ref<unknown>(err),
      isError: ref(true),
      isFetching: ref(false),
      isFetchingNextPage: ref(false),
      isFetchNextPageError: ref(false),
      refetch,
      fetchNextPage,
    }

    // 首页已加载且为顶栏刷新失败：走顶部 errorQuery，重试调 refetch
    const refreshErr = resolveAuditErrorQueries(baseQuery, true)
    expect(refreshErr.errorQuery).toBe(baseQuery)
    expect(refreshErr.nextPageErrorQuery).toBeNull()
    refreshErr.errorQuery?.refetch()
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(fetchNextPage).not.toHaveBeenCalled()

    // 仅翻页「加载更多」失败：顶部不报错，底部 nextPageErrorQuery 重试调 fetchNextPage 而非 refetch
    refetch.mockClear()
    baseQuery.isFetchNextPageError.value = true
    const nextPageErr = resolveAuditErrorQueries(baseQuery, true)
    expect(nextPageErr.errorQuery).toBeNull()
    expect(nextPageErr.nextPageErrorQuery).not.toBeNull()
    expect(nextPageErr.nextPageErrorQuery?.data.value).toBeNull()
    nextPageErr.nextPageErrorQuery?.refetch()
    expect(fetchNextPage).toHaveBeenCalledTimes(1)
    expect(refetch).not.toHaveBeenCalled()

    // 正在请求期间点击重试不重复发起 fetchNextPage
    fetchNextPage.mockClear()
    baseQuery.isFetching.value = true
    nextPageErr.nextPageErrorQuery?.refetch()
    expect(fetchNextPage).not.toHaveBeenCalled()

    // 无已加载条目时仍回退顶部 errorQuery
    const emptyErr = resolveAuditErrorQueries(baseQuery, false)
    expect(emptyErr.errorQuery).toBe(baseQuery)
    expect(emptyErr.nextPageErrorQuery).toBeNull()

    // AuditEventList 将翻页错误渲染在列表之后、加载更多按钮之前，且不带「刷新失败：」前缀
    baseQuery.isFetching.value = false
    baseQuery.error.value = new ApiError(503, '翻页暂时不可用')
    const html = await renderSsrBare(AuditEventList, {
      items: [makeItem({ id: 21 })],
      hasMore: true,
      errorQuery: null,
      nextPageErrorQuery: nextPageErr.nextPageErrorQuery,
      emptyText: '暂无记录',
    })
    const listEndIdx = html.indexOf('</ol>')
    const noteIdx = html.indexOf('翻页暂时不可用')
    const moreIdx = html.indexOf('加载更多')
    expect(listEndIdx).toBeGreaterThan(-1)
    expect(noteIdx).toBeGreaterThan(listEndIdx)
    expect(moreIdx).toBeGreaterThan(noteIdx)
    expect(html).not.toContain('刷新失败：')
  })

  it('AuditSettings、CredentialGlobalAuditPanel 与 CredentialAuditSection 翻页失败后重试直接续拉下一页而非重刷首页', async () => {
    setLocalePreference('zh-CN')
    const prevDefaults = queryClient.getDefaultOptions()
    queryClient.setDefaultOptions({
      ...prevDefaults,
      queries: { ...prevDefaults.queries, retry: false },
    })

    type AuditSectionQuery = {
      refetch: () => Promise<unknown>
      fetchNextPage: () => Promise<unknown>
      isFetchNextPageError: { value: boolean }
    }
    type AuditSectionErrors = {
      errorQuery: unknown
      nextPageErrorQuery: { refetch: () => Promise<unknown> } | null
    }

    try {
      const auditSpy = vi
        .spyOn(api, 'auditLogs')
        .mockResolvedValueOnce({
          items: [makeItem({ id: 101, category: 'config', action: 'settings.models_update' })],
          nextCursor: 'cursor-page-2',
          retentionDays: 90,
        })
        .mockRejectedValueOnce(new ApiError(503, '下一页加载失败'))
        .mockResolvedValueOnce({
          items: [makeItem({ id: 102, category: 'auth', action: 'auth.login' })],
          nextCursor: null,
          retentionDays: 90,
        })

      // 首页成功 + 翻页失败：SSR 渲染结果在列表底部、加载更多上方展示错误，且固定排除 credential 类别
      const failedHtmlMount = await renderSsrWithState(
        AuditSettings,
        {},
        {
          path: '/settings/audit',
          async onMountedInSsr(state) {
            const q = state.auditQuery as AuditSectionQuery
            await q.refetch()
            await q.fetchNextPage()
            const errs = state.errorQueries as AuditSectionErrors
            expect(q.isFetchNextPageError.value).toBe(true)
            expect(errs.errorQuery).toBeNull()
            expect(errs.nextPageErrorQuery).not.toBeNull()
          },
        },
      )
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({ category: SYSTEM_AUDIT_CATEGORIES }),
      )
      const accListEnd = failedHtmlMount.html.indexOf('</ol>')
      const accErrIdx = failedHtmlMount.html.indexOf('下一页加载失败')
      const accMoreIdx = failedHtmlMount.html.indexOf('加载更多')
      expect(accListEnd).toBeGreaterThan(-1)
      expect(accErrIdx).toBeGreaterThan(accListEnd)
      expect(accMoreIdx).toBeGreaterThan(accErrIdx)

      // 重试 nextPageErrorQuery 时续拉 cursor-page-2 而非重刷首页
      auditSpy.mockReset()
      queryClient.clear()
      auditSpy
        .mockResolvedValueOnce({
          items: [makeItem({ id: 101, category: 'config', action: 'settings.models_update' })],
          nextCursor: 'cursor-page-2',
          retentionDays: 90,
        })
        .mockRejectedValueOnce(new NetworkError(new Error('page 2 failed')))
        .mockResolvedValueOnce({
          items: [makeItem({ id: 102, category: 'auth', action: 'auth.login' })],
          nextCursor: null,
          retentionDays: 90,
        })
      await renderSsrWithState(
        AuditSettings,
        {},
        {
          path: '/settings/audit',
          async onMountedInSsr(state) {
            const q = state.auditQuery as AuditSectionQuery
            await q.refetch()
            await q.fetchNextPage()
            const errs = state.errorQueries as AuditSectionErrors
            expect(q.isFetchNextPageError.value).toBe(true)
            await errs.nextPageErrorQuery?.refetch()
            expect(auditSpy).toHaveBeenLastCalledWith(
              expect.objectContaining({
                category: SYSTEM_AUDIT_CATEGORIES,
                cursor: 'cursor-page-2',
              }),
            )
            expect(q.isFetchNextPageError.value).toBe(false)
          },
        },
      )

      // 凭据全局记录限定 category=credential 并支持翻页重试
      auditSpy.mockReset()
      queryClient.clear()
      auditSpy
        .mockResolvedValueOnce({
          items: [makeItem({ id: 301, targetId: 'prod-db' })],
          nextCursor: 'global-cred-cursor-2',
          retentionDays: 90,
        })
        .mockRejectedValueOnce(new NetworkError(new Error('global cred page 2 failed')))
        .mockResolvedValueOnce({
          items: [makeItem({ id: 302, targetId: 'legacy-ci', action: 'credential.delete' })],
          nextCursor: null,
          retentionDays: 90,
        })
      await renderSsrWithState(
        CredentialGlobalAuditPanel,
        { credentials: null, apiKeys: [] },
        {
          path: '/credentials?view=logs',
          async onMountedInSsr(state) {
            expect(state.existingCredentialSlugs).toBeNull()
            const q = state.auditQuery as AuditSectionQuery
            await q.refetch()
            await q.fetchNextPage()
            const errs = state.errorQueries as AuditSectionErrors
            expect(q.isFetchNextPageError.value).toBe(true)
            await errs.nextPageErrorQuery?.refetch()
            expect(auditSpy).toHaveBeenLastCalledWith(
              expect.objectContaining({
                category: 'credential',
                cursor: 'global-cred-cursor-2',
              }),
            )
            expect(q.isFetchNextPageError.value).toBe(false)
          },
        },
      )

      // 单条凭据抽屉同样区分翻页失败并重试 fetchNextPage
      auditSpy.mockReset()
      queryClient.clear()
      auditSpy
        .mockResolvedValueOnce({
          items: [makeItem({ id: 201, targetId: 'prod-db' })],
          nextCursor: 'cred-cursor-2',
          retentionDays: 90,
        })
        .mockRejectedValueOnce(new NetworkError(new Error('cred page 2 failed')))
        .mockResolvedValueOnce({
          items: [makeItem({ id: 202, targetId: 'prod-db' })],
          nextCursor: null,
          retentionDays: 90,
        })

      await renderSsrWithState(
        CredentialAuditSection,
        { slug: 'prod-db' },
        {
          async onMountedInSsr(state) {
            const q = state.auditQuery as AuditSectionQuery
            await q.refetch()
            await q.fetchNextPage()
            const errs = state.errorQueries as AuditSectionErrors
            expect(q.isFetchNextPageError.value).toBe(true)
            expect(errs.errorQuery).toBeNull()
            expect(errs.nextPageErrorQuery).not.toBeNull()

            await errs.nextPageErrorQuery?.refetch()
            expect(auditSpy).toHaveBeenLastCalledWith(
              expect.objectContaining({
                targetType: 'credential',
                targetId: 'prod-db',
                cursor: 'cred-cursor-2',
              }),
            )
            expect(q.isFetchNextPageError.value).toBe(false)
          },
        },
      )
    } finally {
      queryClient.setDefaultOptions(prevDefaults)
    }
  })

  it('AccountDataSettings 改密返回 401/429 时立即失效 audit-logs 缓存，500 不触发多余失效', async () => {
    setLocalePreference('zh-CN')
    const changePasswordSpy = vi.spyOn(api, 'changePassword')

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, enabled: false } },
    })
    qc.setQueryData(ME_KEY, {
      id: '11111111-1111-4111-8111-111111111111',
      username: 'owner',
      displayName: 'Owner',
      hasMasterKey: true,
      locale: 'zh-CN',
    })
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries')

    const mount = await renderSsrWithState(
      AccountDataSettings,
      {},
      { path: '/settings/account', qc },
    )
    const passwordForm = mount.setupState?.passwordForm as {
      currentPassword: string
      newPassword: string
      confirmPassword: string
    }
    const changePassword = mount.setupState?.changePassword as () => Promise<void>

    passwordForm.currentPassword = 'wrong-current-pass'
    passwordForm.newPassword = 'new-password-1234'
    passwordForm.confirmPassword = 'new-password-1234'

    changePasswordSpy.mockRejectedValueOnce(new ApiError(401, '当前密码错误'))
    await changePassword()
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['audit-logs'] })

    invalidateSpy.mockClear()
    changePasswordSpy.mockRejectedValueOnce(new ApiError(429, '尝试过于频繁'))
    await changePassword()
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['audit-logs'] })

    invalidateSpy.mockClear()
    changePasswordSpy.mockRejectedValueOnce(new ApiError(500, '服务异常'))
    await changePassword()
    expect(invalidateSpy).not.toHaveBeenCalled()
  })

  it('CredentialWorkbench 解密成功后触发 revealed 事件，CredentialsPage 响应失效 audit-logs', async () => {
    setLocalePreference('zh-CN')
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const onRevealed = vi.fn()

    const cred: CredentialMeta = {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'prod-postgres',
      label: '生产数据库',
      description: null,
      kind: 'database',
      primaryField: 'dsn',
      fieldMeta: [
        { name: 'dsn', secret: true },
        { name: 'password', secret: true },
        { name: 'host', secret: false },
      ],
      tags: ['db'],
      uris: [],
      username: null,
      allowedRealms: ['work'],
      lastUsedAt: null,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    }

    const readMount = await renderSsrWithState(CredentialWorkbench, {
      mode: 'read',
      credential: cred,
      hasMasterKey: true,
      knownRealms: ['work'],
      apiKeys: [],
      references: [],
      onRevealed,
    })

    const toggleFieldReveal = readMount.setupState?.toggleFieldReveal as (
      f: string,
    ) => Promise<void>
    const toggleAllFields = readMount.setupState?.toggleAllFields as () => Promise<void>
    const copyFieldValue = readMount.setupState?.copyFieldValue as (
      f: CredentialMeta['fieldMeta'][number],
    ) => Promise<void>

    // 单字段显示成功 -> 触发 revealed
    fetchMock.mockResolvedValueOnce(Response.json({ field: 'dsn', value: 'postgres://u:p@h/d' }))
    await toggleFieldReveal('dsn')
    expect(onRevealed).toHaveBeenCalledTimes(1)

    // 盲复制未展开字段成功 -> 触发 revealed
    fetchMock.mockResolvedValueOnce(Response.json({ field: 'host', value: 'db.internal' }))
    await copyFieldValue({ name: 'host', secret: false })
    expect(onRevealed).toHaveBeenCalledTimes(2)

    // 全部显示成功 -> 触发 revealed
    fetchMock.mockResolvedValueOnce(
      Response.json({ fields: { dsn: 'postgres://u:p@h/d', host: 'db.internal' } }),
    )
    await toggleAllFields()
    expect(onRevealed).toHaveBeenCalledTimes(3)

    // 隐藏再解密失败 -> 不触发 revealed
    await toggleFieldReveal('dsn')
    fetchMock.mockResolvedValueOnce(Response.json({ error: '解密失败' }, { status: 500 }))
    await toggleFieldReveal('dsn')
    expect(onRevealed).toHaveBeenCalledTimes(3)

    // 编辑态按需读取单字段已有值成功 -> 触发 revealed
    const editMount = await renderSsrWithState(CredentialWorkbench, {
      mode: 'edit',
      credential: cred,
      hasMasterKey: true,
      knownRealms: ['work'],
      apiKeys: [],
      onRevealed,
    })
    const loadFieldValueForEdit = editMount.setupState?.loadFieldValueForEdit as (
      field: string,
    ) => Promise<string | null>
    fetchMock.mockResolvedValueOnce(Response.json({ field: 'dsn', value: 'postgres://u:p@h/d' }))
    const loaded = await loadFieldValueForEdit('dsn')
    expect(loaded).toBe('postgres://u:p@h/d')
    expect(onRevealed).toHaveBeenCalledTimes(4)

    // CredentialsPage 收到 revealed 后失效 audit-logs
    const pageQc = new QueryClient({
      defaultOptions: { queries: { retry: false, enabled: false } },
    })
    pageQc.setQueryData(ME_KEY, {
      id: '11111111-1111-4111-8111-111111111111',
      username: 'owner',
      displayName: 'Owner',
      hasMasterKey: true,
      locale: 'zh-CN',
    })
    const invalidateSpy = vi.spyOn(pageQc, 'invalidateQueries')
    const pageRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/memories', name: 'memories', component: { render: () => null } },
        { path: '/credentials', name: 'credentials', component: CredentialsPage },
        { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
      ],
    })
    await pageRouter.push('/credentials')
    await pageRouter.isReady()
    let pageOnRevealed: (() => void) | null = null
    const pageApp = createSSRApp({
      render: () => h(RouterView),
    })
    pageApp.mixin({
      created() {
        const internal = this.$ as unknown as {
          type?: unknown
          setupState?: Record<string, unknown>
        }
        if (internal.type === CredentialsPage && internal.setupState?.onRevealed) {
          pageOnRevealed = internal.setupState.onRevealed as () => void
        }
      },
    })
    pageApp.provide(LOGOUT, () => Promise.resolve())
    pageApp.use(pageRouter)
    pageApp.use(VueQueryPlugin, { queryClient: pageQc })
    await renderToString(pageApp)
    expect(pageOnRevealed).not.toBeNull()
    pageOnRevealed!()
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['audit-logs'] })
  })
})
