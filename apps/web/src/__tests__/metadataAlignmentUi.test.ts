import type { CredentialMeta, EntryDetailResponse, EntryListItem } from '@kioku/contracts'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

vi.mock('../markdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../markdown')>()
  return {
    ...actual,
    renderMarkdown: (source: string) => `<p>${source}</p>`,
  }
})

import CredentialAccessKeysSection from '../components/CredentialAccessKeysSection.vue'
import CredentialWorkbench from '../components/CredentialWorkbench.vue'
import EpisodeSignalsEditor from '../components/EpisodeSignalsEditor.vue'
import MemoryEditor from '../components/MemoryEditor.vue'
import MemoryListRow from '../components/MemoryListRow.vue'
import MemoryReadMeta from '../components/MemoryReadMeta.vue'
import SceneScopePicker from '../components/SceneScopePicker.vue'
import PropertyList from '../components/ui/PropertyList.vue'
import SaveBar from '../components/ui/SaveBar.vue'
import TopicTagList from '../components/ui/TopicTagList.vue'
import { ME_KEY } from '../composables/useSession'
import { formatShort, formatTime } from '../time'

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
      { path: '/credentials', name: 'credentials', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push('/memories')
  await router.isReady()

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        enabled: false,
      },
    },
  })
  seedQueryCache?.(queryClient)

  const app = createSSRApp({
    render: () => h(component as never, props as never),
  })
  app.use(router)
  app.use(VueQueryPlugin, { queryClient })
  return renderToString(app)
}

describe('全仓属性账本、窄栏防溢出与芯片提示渲染行为', () => {
  it('SceneScopePicker 为可选 slug 芯片渲染截断类、客户端图标与完整 :title 提示', async () => {
    const longProject = 'enterprise-platform-observability-core-prod'
    const longRealm = 'platform-security-boundary-prod'
    const html = await renderSsr(SceneScopePicker, {
      modelValue: {
        projects: [longProject],
        envs: ['mac'],
        realms: [longRealm],
        runtimes: ['claudecode'],
      },
      facets: {
        projects: [longProject],
        envs: ['mac'],
        realms: [longRealm],
        runtimes: ['claudecode'],
        topics: [],
      },
    })

    expect(html).toContain('scope-grid')
    expect(html).toContain(`title="${longProject}"`)
    expect(html).toContain(`title="${longRealm}"`)
    expect(html).toContain('max-w-full')
    expect(html).toContain('truncate')
    expect(html).toContain('Claude Code')
  })

  it('CredentialAccessKeysSection 宽栏展示有权解析的访问密钥与权限标识', async () => {
    const credential: CredentialMeta = {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'prod-postgres-primary-connection-string',
      label: '生产主库凭据',
      kind: 'database',
      description: '用于读写主库',
      tags: ['db'],
      uris: [],
      username: null,
      allowedRealms: ['infra-prod'],
      fieldMeta: [
        { name: 'dsn', label: '连接串', secret: true },
        { name: 'readonly_replica_dsn', label: '只读从库', secret: true },
      ],
      primaryField: 'dsn',
      lastUsedAt: null,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    }
    const html = await renderSsr(CredentialAccessKeysSection, {
      credential,
      apiKeys: [
        {
          id: 'k1',
          name: '生产部署',
          prefix: 'kioku_prod01',
          runtimeFamily: 'codex',
          deviceKey: null,
          envs: [],
          allowedRealms: ['infra-prod', 'staging', 'ops'],
          focusRealms: [],
          readOnly: false,
          canResolveCredentials: true,
          canRevealCredentials: false,
          lastUsedAt: null,
          createdAt: '2026-11-20T00:00:00Z',
          revokedAt: null,
        },
        {
          id: 'k2',
          name: '运维助手',
          prefix: 'kioku_ops02',
          runtimeFamily: 'agy',
          deviceKey: null,
          envs: [],
          allowedRealms: null,
          focusRealms: [],
          readOnly: false,
          canResolveCredentials: true,
          canRevealCredentials: true,
          lastUsedAt: null,
          createdAt: '2026-11-20T00:00:00Z',
          revokedAt: null,
        },
      ],
    })

    expect(html).toContain('关联访问密钥')
    expect(html).toContain('k-table')
    expect(html).toContain('生产部署')
    expect(html).toContain('infra-prod · staging')
    expect(html).toContain('k-more-badge')
    expect(html).toContain('+1')
    expect(html).toContain('仅注入')
    expect(html).toContain('运维助手')
    expect(html).toContain('注入与读取明文')
    expect(html).toContain('管理访问密钥')
    expect(html).not.toContain('{{cred:')
  })

  it('MemoryListRow 为项目与场景标签统一补充 :title 提示', async () => {
    const item: EntryListItem = {
      id: '44444444-4444-4444-8444-444444444444',
      shortId: 'm-123abc',
      kind: 'entry',
      title: '前端排版约定',
      summary: '摘要',
      disclosure: null,
      isPinned: false,
      bootMode: 'none',
      envs: ['mac'],
      realms: ['personal-long-realm'],
      projects: ['super-long-project-identifier'],
      runtimes: [],
      topics: ['frontend'],
      validTo: null,
      verifiedAt: null,
      lastChangeSummary: null,
      charCount: 320,
      version: 1,
      dreamChecked: true,
      createdAt: '2026-11-30T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      deletedAt: null,
    }
    const html = await renderSsr(MemoryListRow, {
      item,
      tab: 'all',
      selectedId: null,
      batchMode: false,
      batchEligible: false,
      batchSelected: false,
      batchAtMax: false,
    })

    expect(html).toContain('title="super-long-project-identifier"')
    expect(html).toContain('title="personal-long-realm"')
  })

  it('PropertyList 支持 stack 策略，TopicTagList 支持删除线，SaveBar 渲染变更条', async () => {
    const widePropHtml = await renderSsr(PropertyList, {
      density: 'compact',
      stack: 'wide',
      groups: [[{ key: 'displayName', label: '显示名', value: 'LM' }]],
    })
    expect(widePropHtml).toContain('stack-wide')
    expect(widePropHtml).not.toContain('is-align-center')

    const centeredPropHtml = await renderSsr(PropertyList, {
      density: 'compact',
      align: 'center',
      groups: [[{ key: 'displayName', label: '显示名', value: 'LM' }]],
    })
    expect(centeredPropHtml).toContain('is-align-center')

    const strikeTopicsHtml = await renderSsr(TopicTagList, {
      topics: ['legacy-tag'],
      strikethrough: true,
    })
    expect(strikeTopicsHtml).toContain('is-strikethrough')
    expect(strikeTopicsHtml).toContain('k-tag-topic-text')

    const saveBarHtml = await renderSsr(SaveBar, {
      count: 1,
      changes: [
        {
          label: '接口地址',
          before: 'https://old.example.com/v1',
          after: 'https://new-very-long-gateway.example.com/openai/v1',
        },
      ],
    })
    expect(saveBarHtml).toContain('save-bar')
    expect(saveBarHtml).toContain('1 项未保存')
    expect(saveBarHtml).toContain('查看变更')
  })
})

function makeEntry(
  overrides: Partial<EntryDetailResponse['entry']> = {},
): EntryDetailResponse['entry'] {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    shortId: 'm-234abc',
    kind: 'entry',
    title: '前端布局与紧凑元信息约定',
    summary: '在阅读态保持元数据紧凑与通栏现行概要舒展展示。',
    content: '正文内容示例，用于验证详情阅读态结构与顺序。',
    disclosure: null,
    isPinned: false,
    bootMode: 'none',
    envs: [],
    realms: [],
    projects: [],
    runtimes: [],
    topics: [],
    deviceKey: null,
    projectSlug: null,
    validTo: null,
    verifiedAt: null,
    lastChangeSummary: null,
    version: 5,
    createdAt: '2026-11-28T08:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    deletedAt: null,
    ...overrides,
  }
}

describe('记忆阅读态紧凑元数据条与头部短 ID 排布渲染行为', () => {
  const fixedNow = new Date('2026-12-01T12:00:00Z')

  it('典型条目在桌面态统一靠左同行排布主题与已核实，以细竖线分隔并衔接召回时机行', async () => {
    const html = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        topics: ['frontend', 'layout'],
        verifiedAt: '2026-12-01T11:30:00Z',
        disclosure: '调整阅读态头部信息密度或元信息布局时召回此规范。',
      }),
      isPhone: false,
      now: fixedNow,
    })

    expect(html).toContain('read-meta-bar')
    expect(html).not.toContain('prop-list-wrap')
    expect(html).toContain('meta-top-row')
    expect(html).not.toContain('is-scalars-only')
    expect(html).toContain('meta-topics')
    expect(html).toContain('k-meta-sep')
    expect(html).toContain('meta-scalars')
    expect(html).toContain('meta-disclosure-row')
    expect(html).not.toContain('meta-scope-row')
    expect(html).toContain('frontend')
    expect(html).toContain('layout')
    expect(html).toContain('已核实')
    expect(html).not.toContain('有效期')
    expect(html).toContain('召回时机')
    expect(html).toContain('调整阅读态头部信息密度或元信息布局时召回此规范。')
    expect(html.indexOf('meta-topics')).toBeLessThan(html.indexOf('k-meta-sep'))
    expect(html.indexOf('k-meta-sep')).toBeLessThan(html.indexOf('meta-scalars'))
    expect(html.indexOf('meta-top-row')).toBeLessThan(html.indexOf('meta-disclosure-row'))
    expect(html).toContain('meta-top-track')
    expect(html).toContain('meta-lead-sep')
  })

  it('多主题折行与双标量场景下将分隔线附着于后续项内部，避免折行产生孤立行首竖线', async () => {
    const html = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        topics: [
          '@kioku-memory/cli',
          '@kioku-memory/openclaw',
          'kioku-plugins-release',
          'npm-staged',
          'npm_release',
          'platform_plugins',
          'release.yml',
        ],
        validTo: '2026-12-31T00:00:00Z',
        verifiedAt: '2026-12-01T11:30:00Z',
      }),
      isPhone: false,
      now: fixedNow,
    })

    // 两条分隔线均使用 meta-lead-sep 附着在各自后续项内（主题→标量组、有效期→已核实）
    expect(html.match(/meta-lead-sep/g)).toHaveLength(2)
    expect(html).toContain('meta-scalars-track')
    expect(html.indexOf('meta-top-slot')).toBeLessThan(html.indexOf('meta-lead-sep'))
  })

  it('仅含已核实或有效期且无主题时沿用同一靠左行且无多余分隔线，无元信息时不渲染空条', async () => {
    const scalarsOnlyHtml = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        topics: [],
        validTo: '2026-11-30T08:00:00Z',
        verifiedAt: '2026-12-01T11:00:00Z',
        disclosure: null,
      }),
      isPhone: false,
      now: fixedNow,
      expiredNow: true,
    })

    expect(scalarsOnlyHtml).toContain('meta-top-row')
    expect(scalarsOnlyHtml).not.toContain('is-scalars-only')
    expect(scalarsOnlyHtml).not.toContain('meta-topics')
    expect(scalarsOnlyHtml).toContain('meta-scalars')
    expect(scalarsOnlyHtml).toContain('有效期')
    expect(scalarsOnlyHtml).toContain(formatShort('2026-11-30T08:00:00Z', fixedNow))
    expect(scalarsOnlyHtml).toContain(`title="${formatTime('2026-11-30T08:00:00Z')}"`)
    expect(scalarsOnlyHtml).toContain('已核实')
    expect(scalarsOnlyHtml.match(/k-meta-sep/g)).toHaveLength(1)
    expect(scalarsOnlyHtml).toContain('text-warning')

    const emptyHtml = await renderSsr(MemoryReadMeta, {
      entry: makeEntry(),
      isPhone: false,
      now: fixedNow,
    })
    expect(emptyHtml).not.toContain('read-meta-bar')
  })

  it('会话摘要与回收站条目桌面态不再重复渲染场景行，结构化信号要点按偏好与事实分组展示', async () => {
    const longProject = 'enterprise-platform-observability-core-prod'
    const longRealm = 'platform-security-boundary-prod'
    const episodeHtml = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        kind: 'episode',
        topics: [],
        projects: [longProject],
        envs: ['mac'],
        realms: [longRealm],
        runtimes: ['claudecode'],
        validTo: '2099-01-01T00:00:00Z',
        verifiedAt: '2026-12-01T11:30:00Z',
        disclosure: '偏好：回复直接简洁；默认绑定局域网地址 | 事实：连接池上限设为 32',
      }),
      isPhone: false,
      now: fixedNow,
    })

    expect(episodeHtml).not.toContain('meta-scope-row')
    expect(episodeHtml).not.toContain('is-scalars-only')
    expect(episodeHtml).toContain('信号要点')
    expect(episodeHtml).toContain('signal-groups')
    expect(episodeHtml).toContain('偏好')
    expect(episodeHtml).toContain('回复直接简洁；默认绑定局域网地址')
    expect(episodeHtml).toContain('事实')
    expect(episodeHtml).toContain('连接池上限设为 32')
    expect(episodeHtml).not.toContain(' | ')
    expect(episodeHtml.indexOf('meta-top-row')).toBeLessThan(
      episodeHtml.indexOf('meta-disclosure-row'),
    )

    const legacyEpisodeHtml = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        kind: 'episode',
        disclosure: '记录网关超时排查中的重试退避参数与连接池上限。',
      }),
      isPhone: false,
      now: fixedNow,
    })
    expect(legacyEpisodeHtml).not.toContain('signal-groups')
    expect(legacyEpisodeHtml).toContain('meta-disclosure-text')
    expect(legacyEpisodeHtml).toContain('记录网关超时排查中的重试退避参数与连接池上限。')

    const deletedEmptyHtml = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        deletedAt: '2026-12-01T09:00:00Z',
        projects: [longProject],
      }),
      isPhone: false,
      now: fixedNow,
    })
    expect(deletedEmptyHtml).not.toContain('read-meta-bar')

    const activeEpisodePhoneHtml = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        kind: 'episode',
        projects: [longProject],
      }),
      isPhone: true,
      now: fixedNow,
    })
    expect(activeEpisodePhoneHtml).not.toContain('mobile-meta-fold')

    const deletedPhoneHtml = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        deletedAt: '2026-12-01T09:00:00Z',
        projects: [longProject],
      }),
      isPhone: true,
      now: fixedNow,
    })
    expect(deletedPhoneHtml).toContain('mobile-meta-fold')
    expect(deletedPhoneHtml).toContain('适用场景')
  })

  it('手机态保留内联主题预览与折叠元信息面板', async () => {
    const phoneHtml = await renderSsr(MemoryReadMeta, {
      entry: makeEntry({
        topics: ['alpha', 'beta', 'gamma', 'delta'],
        verifiedAt: '2026-12-01T11:30:00Z',
        disclosure: '移动端折叠在元信息详情内。',
      }),
      isPhone: true,
      now: fixedNow,
    })

    expect(phoneHtml).not.toContain('read-meta-bar')
    expect(phoneHtml).toContain('mobile-topics-inline')
    expect(phoneHtml).toContain('alpha')
    expect(phoneHtml).toContain('gamma')
    expect(phoneHtml).not.toContain('delta')
    expect(phoneHtml).toContain('k-disclosure mobile-meta-fold')
    expect(phoneHtml).toMatch(/class="mobile-meta-toggle"[^>]*aria-controls="[^"]+"/)
    expect(phoneHtml).toContain('mobile-meta-toggle')
    expect(phoneHtml).toContain('aria-expanded="false"')
    expect(phoneHtml).toContain('元信息详情')
    expect(phoneHtml).toContain('另有 1 个主题')
  })

  it('MemoryEditor 阅读态头部将短 ID 置于版本紧右侧、更新时间之前，并清理死分隔符', async () => {
    const detail: EntryDetailResponse = {
      entry: makeEntry({
        shortId: 'm-234abc',
        version: 5,
        isPinned: true,
        bootMode: 'full',
        topics: ['frontend'],
        verifiedAt: '2026-12-01T11:30:00Z',
        disclosure: '调整记忆详情页排版时触发。',
        summary: '通栏现行概要正文内容。',
      }),
      outboundLinks: [],
      backlinks: [],
      pendingSuggestionCount: 2,
    }

    const html = await renderSsr(MemoryEditor, { shortId: 'm-234abc' }, (qc) => {
      qc.setQueryData(ME_KEY, {
        accountId: 'acc-1',
        username: 'owner',
        displayName: 'Owner',
        locale: 'zh-CN',
        hasMasterKey: true,
        hasEmbeddingModel: true,
        hasChatModel: true,
        modelOnboardingPending: false,
        version: 'edge',
        commit: 'abcdef1234567890',
        builtAt: '2026-12-01T00:00:00Z',
      })
      qc.setQueryData(['entry', 'm-234abc'], detail)
    })

    const statusStart = html.indexOf('class="head-status-line"')
    expect(statusStart).toBeGreaterThan(-1)
    const statusChunk = html.slice(statusStart, html.indexOf('</header>', statusStart))

    expect(statusChunk).not.toContain('status-sep')
    expect(statusChunk).toContain('ID：')
    expect(statusChunk).toContain('aria-label="复制短 ID m-234abc"')

    const idxVersion = statusChunk.indexOf('版本 5')
    const idxCopyId = statusChunk.indexOf('k-status-copy-id')
    const idxTime = statusChunk.indexOf('<time')
    const idxChars = statusChunk.indexOf('约 ')
    const idxPending = statusChunk.indexOf('待确认建议（2）')

    expect(idxVersion).toBeGreaterThan(-1)
    expect(idxCopyId).toBeGreaterThan(idxVersion)
    expect(idxTime).toBeGreaterThan(idxCopyId)
    expect(idxChars).toBeGreaterThan(idxTime)
    expect(idxPending).toBeGreaterThan(idxChars)

    const idxMetaBar = html.indexOf('read-meta-bar')
    const idxSummary = html.indexOf('summary-block')
    expect(idxMetaBar).toBeGreaterThan(-1)
    expect(idxSummary).toBeGreaterThan(idxMetaBar)
    expect(html).toContain('通栏现行概要正文内容。')
  })

  it('近期摘要与回收站顶栏统一场景胶囊、只读态与操作栏主次顺序', async () => {
    const seedMe = (qc: QueryClient) =>
      qc.setQueryData(ME_KEY, {
        accountId: 'acc-1',
        username: 'owner',
        displayName: 'Owner',
        locale: 'zh-CN',
        hasMasterKey: true,
        hasEmbeddingModel: true,
        hasChatModel: true,
        modelOnboardingPending: false,
        version: 'edge',
        commit: 'abcdef1234567890',
        builtAt: '2026-12-01T00:00:00Z',
      })

    const epDetail: EntryDetailResponse = {
      entry: makeEntry({
        shortId: 'm-ep1234',
        kind: 'episode',
        summary: null,
        projects: ['kioku'],
        realms: ['personal'],
        dreamChecked: false,
        validTo: '2099-01-01T00:00:00Z',
        verifiedAt: '2026-12-01T11:30:00Z',
        disclosure: '事实：统一阅读态顶栏胶囊',
      }),
      outboundLinks: [],
      backlinks: [],
      recentHistory: [
        {
          id: 1,
          version: 1,
          eventType: 'create',
          actor: 'extraction',
          changeSummary: '自动提取的会话摘要',
          occurredAt: null,
          createdAt: '2026-12-01T10:00:00Z',
        },
      ],
    }
    const epHtml = await renderSsr(MemoryEditor, { shortId: 'm-ep1234' }, (qc) => {
      seedMe(qc)
      qc.setQueryData(['entry', 'm-ep1234'], epDetail)
    })
    const epHead = epHtml.slice(epHtml.indexOf('<header'), epHtml.indexOf('</header>'))
    expect(epHead).toContain('class="k-inline-chip"')
    expect(epHead).not.toContain('调整启动加载方式')
    expect(epHead).toContain('kioku · personal')
    const epActionsStart = epHead.indexOf('class="head-actions"')
    const epViewRowStart = epHead.indexOf('class="head-view-row"')
    expect(epActionsStart).toBeGreaterThan(-1)
    expect(epViewRowStart).toBeGreaterThan(epActionsStart)
    const epActions = epHead.slice(epActionsStart, epViewRowStart)
    const epViewRow = epHead.slice(epViewRowStart)
    expect(epActions.indexOf('编辑')).toBeLessThan(epActions.indexOf('提炼为正式记忆'))
    expect(epActions.indexOf('提炼为正式记忆')).toBeLessThan(
      epActions.indexOf('title="立即整理或标记已整理"'),
    )
    expect(epActions).toContain('历史')
    expect(epActions).not.toContain('全屏')
    expect(epActions).not.toContain('>标记已整理<')
    expect(epViewRow).toContain('全屏')
    expect(epHtml).not.toContain('is-single-col')
    expect(epHtml).not.toContain('meta-scope-row')
    expect(epHtml).not.toContain('recent-evolution')
    expect(epHtml).not.toContain('k-read-rail')
    expect(epHtml).toContain('signal-groups')

    const trashDetail: EntryDetailResponse = {
      entry: makeEntry({
        shortId: 'm-tr1234',
        kind: 'episode',
        dreamChecked: true,
        validTo: '2020-01-01T00:00:00Z',
        deletedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        projects: ['kioku'],
      }),
      outboundLinks: [],
      backlinks: [],
      pendingSuggestionCount: 3,
    }
    const trashHtml = await renderSsr(MemoryEditor, { shortId: 'm-tr1234' }, (qc) => {
      seedMe(qc)
      qc.setQueryData(['entry', 'm-tr1234'], trashDetail)
    })
    const trashHead = trashHtml.slice(trashHtml.indexOf('<header'), trashHtml.indexOf('</header>'))
    expect(trashHead).toContain('class="k-inline-chip is-readonly"')
    expect(trashHead).toContain('title="适用场景：项目：kioku"')
    expect(trashHead).toContain('已在回收站')
    expect(trashHead).not.toContain('>已整理<')
    expect(trashHead).not.toContain('待确认建议')
    expect(trashHtml).toContain('移入回收站')
    expect(trashHtml).toContain('自动彻底删除')
    expect(trashHtml).not.toContain('不再参与召回与启动加载')
    const actionsChunk = trashHead.slice(
      trashHead.indexOf('class="head-actions"'),
      trashHead.indexOf('class="head-view-row"'),
    )
    expect(actionsChunk.indexOf('恢复')).toBeLessThan(actionsChunk.indexOf('历史'))
    expect(actionsChunk).not.toContain('全屏')
    expect(trashHead.slice(trashHead.indexOf('class="head-view-row"'))).toContain('全屏')

    const trashPhoneHtml = await renderSsr(
      MemoryEditor,
      { shortId: 'm-tr1234', showBack: true },
      (qc) => {
        seedMe(qc)
        qc.setQueryData(['entry', 'm-tr1234'], trashDetail)
      },
    )
    const mobileBar = trashPhoneHtml.slice(
      trashPhoneHtml.indexOf('mobile-back-bar'),
      trashPhoneHtml.indexOf('<header'),
    )
    expect(mobileBar).toContain('恢复')
    expect(mobileBar).toContain('更多')
    expect(trashPhoneHtml).not.toContain('class="head-view-row"')
  })

  it('EpisodeSignalsEditor 按偏好与事实分组渲染，并在旧版纯文本或混排文本时安全回退', async () => {
    const structuredHtml = await renderSsr(EpisodeSignalsEditor, {
      modelValue: '偏好：按职责拆分 PR | 事实：默认端口 18920',
    })
    expect(structuredHtml).toContain('signals-editor')
    expect(structuredHtml).toContain('偏好')
    expect(structuredHtml).toContain('事实')
    expect(structuredHtml).toContain('1/5 条')
    expect(structuredHtml).toContain('添加偏好')
    expect(structuredHtml).toContain('添加事实')
    expect(structuredHtml).toContain('按职责拆分 PR')
    expect(structuredHtml).toContain('默认端口 18920')

    const legacyHtml = await renderSsr(EpisodeSignalsEditor, {
      modelValue: '旧版无前缀自由文本信号',
    })
    expect(legacyHtml).toContain('legacy-box')
    expect(legacyHtml).toContain('改为分组填写')
    expect(legacyHtml).toContain('旧版无前缀自由文本信号')

    const mixedHtml = await renderSsr(EpisodeSignalsEditor, {
      modelValue: '偏好：保留原样 | 缺少前缀的片段',
    })
    expect(mixedHtml).toContain('legacy-box')
    expect(mixedHtml).not.toContain('signals-editor')
  })

  it('CredentialWorkbench 阅读态头部按三层排布，依次展示场域、标识、时间信息并独立成行展示标签', async () => {
    const credential: CredentialMeta = {
      id: '66666666-6666-4666-8666-666666666666',
      slug: 'prod-api-token',
      label: '生产接口凭据',
      kind: 'secret',
      description: null,
      tags: ['infra'],
      uris: [],
      username: null,
      allowedRealms: ['personal'],
      fieldMeta: [{ name: 'value', secret: true }],
      primaryField: 'value',
      lastUsedAt: null,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
    }
    const html = await renderSsr(CredentialWorkbench, {
      mode: 'read',
      credential,
      knownRealms: ['personal'],
      knownTags: ['infra'],
      apiKeys: [],
      hasMasterKey: true,
    })
    const headerChunk = html.slice(html.indexOf('<header'), html.indexOf('</header>'))
    const idxMeta = headerChunk.indexOf('head-meta-line')
    const idxScope = headerChunk.indexOf('k-inline-chip')
    const idxCopySlug = headerChunk.indexOf('k-status-copy-id')
    const idxLastUsed = headerChunk.indexOf('最近取值')
    const idxUpdated = headerChunk.indexOf('更新于')
    const idxCreated = headerChunk.indexOf('创建于')
    const idxTagsRow = headerChunk.indexOf('head-tags-row')
    const idxTagText = headerChunk.indexOf('infra', idxTagsRow)

    expect(idxMeta).toBeGreaterThan(-1)
    expect(idxScope).toBeGreaterThan(idxMeta)
    expect(idxCopySlug).toBeGreaterThan(idxScope)
    expect(idxLastUsed).toBeGreaterThan(idxCopySlug)
    expect(idxUpdated).toBeGreaterThan(idxLastUsed)
    expect(idxCreated).toBeGreaterThan(idxUpdated)
    expect(idxTagsRow).toBeGreaterThan(idxCreated)
    expect(idxTagText).toBeGreaterThan(idxTagsRow)
  })
})
