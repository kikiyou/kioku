import type { CredentialMeta, EntryListItem } from '@kioku/contracts'
import type { CommandPaletteItem } from '@nuxt/ui'
import { describe, expect, it } from 'vitest'

import {
  buildConsoleSearchGroups,
  credentialSearchSuffix,
  matchCredentialsForSearch,
  SETTINGS_SUBPAGES,
} from '../composables/useConsoleSearch'

function makeCred(
  overrides: Partial<CredentialMeta> & { slug: string; label: string },
): CredentialMeta {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    description: null,
    kind: 'secret',
    primaryField: 'value',
    fieldMeta: [{ name: 'value', label: '值', secret: true }],
    tags: [],
    uris: [],
    username: null,
    allowedRealms: ['work'],
    lastUsedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  }
}

const sampleCreds: CredentialMeta[] = [
  makeCred({
    slug: 'prod-db',
    label: '生产数据库',
    description: '主库连接与只读账号',
    kind: 'database',
    primaryField: 'url',
    fieldMeta: [
      { name: 'url', label: '连接串', secret: true },
      { name: 'host', label: '主机', secret: false },
      { name: 'password', label: '密码', secret: true },
    ],
  }),
  makeCred({
    slug: 'github-pat',
    label: 'GitHub 发布令牌',
    description: '用于推送版本标签',
    kind: 'api',
    primaryField: 'token',
    fieldMeta: [
      { name: 'endpoint', label: '接口地址', secret: false },
      { name: 'token', label: '访问令牌', secret: true },
    ],
  }),
  makeCred({
    slug: 'ops-ssh',
    label: '跳板机 SSH',
    kind: 'ssh',
    tags: ['bastion', 'infra'],
    primaryField: 'private_key',
    fieldMeta: [
      { name: 'username', label: '用户名', secret: false },
      { name: 'private_key', label: '私钥', secret: true, multiline: true },
    ],
  }),
]

describe('全局命令面板搜索与凭据元数据匹配', () => {
  it('设置子页包含全部子视图与浏览器授权入口，并同步模型库、功能选用与用量搜索词', () => {
    const labels = SETTINGS_SUBPAGES.map((item) => item.label)
    expect(labels).toEqual([
      '设置 · 终端与密钥',
      '设置 · 系统功能',
      '设置 · 模型库',
      '设置 · 功能选用',
      '设置 · 定时计划',
      '设置 · 调用与用量',
      '设置 · 账号与登录设备',
      '设置 · 安全与变更记录',
      '设置 · 备份与迁移',
      '设置 · 关于',
      '凭据 · 访问记录',
      '浏览器授权',
    ])

    const featuresItem = SETTINGS_SUBPAGES.find((item) => item.label === '设置 · 系统功能')
    expect(featuresItem?.to).toEqual({ name: 'settings', params: { tab: 'features' } })

    const auditItem = SETTINGS_SUBPAGES.find((item) => item.label === '设置 · 安全与变更记录')
    expect(auditItem?.to).toEqual({ name: 'settings', params: { tab: 'audit' } })

    const credLogsItem = SETTINGS_SUBPAGES.find((item) => item.label === '凭据 · 访问记录')
    expect(credLogsItem?.to).toEqual({ name: 'credentials', query: { view: 'logs' } })

    const aboutItem = SETTINGS_SUBPAGES.find((item) => item.label === '设置 · 关于')
    expect(aboutItem?.to).toEqual({ name: 'settings', params: { tab: 'about' } })

    const modelsItem = SETTINGS_SUBPAGES.find((item) => item.label === '设置 · 模型库')
    const routingItem = SETTINGS_SUBPAGES.find((item) => item.label === '设置 · 功能选用')
    const usageItem = SETTINGS_SUBPAGES.find((item) => item.label === '设置 · 调用与用量')
    expect(modelsItem?.to).toEqual({ name: 'settings', params: { tab: 'models' } })
    expect(modelsItem?.suffix).toContain('渠道')
    expect(modelsItem?.suffix).toContain('对话')
    expect(modelsItem?.suffix).toContain('嵌入')

    expect(routingItem?.to).toEqual({ name: 'settings', params: { tab: 'routing' } })
    expect(routingItem?.suffix).toContain('模型')
    expect(routingItem?.suffix).toContain('嵌入')
    expect(routingItem?.suffix).toContain('快速任务')
    expect(routingItem?.suffix).toContain('深度整理')
    expect(routingItem?.suffix).toContain('思考等级')

    expect(usageItem?.to).toEqual({ name: 'settings', params: { tab: 'usage' } })
    expect(usageItem?.suffix).toContain('模型')
  })

  it('仅匹配凭据元数据（label、slug、description 与 fieldMeta）', () => {
    expect(matchCredentialsForSearch(sampleCreds, '')).toEqual([])
    expect(matchCredentialsForSearch(sampleCreds, '   ')).toEqual([])

    // 命中 slug
    const bySlug = matchCredentialsForSearch(sampleCreds, 'github')
    expect(bySlug.map((m) => m.cred.slug)).toEqual(['github-pat'])
    expect(credentialSearchSuffix(bySlug[0]!)).toBe('github-pat · 用于推送版本标签')

    // 命中 label
    const byLabel = matchCredentialsForSearch(sampleCreds, '生产数据库')
    expect(byLabel.map((m) => m.cred.slug)).toEqual(['prod-db'])

    // 命中 description
    const byDesc = matchCredentialsForSearch(sampleCreds, '只读账号')
    expect(byDesc.map((m) => m.cred.slug)).toEqual(['prod-db'])

    // 命中 fieldMeta.name 或 fieldMeta.label 时后缀提示 slug#field
    const byFieldName = matchCredentialsForSearch(sampleCreds, 'private_key')
    expect(byFieldName).toHaveLength(1)
    expect(byFieldName[0]!.cred.slug).toBe('ops-ssh')
    expect(credentialSearchSuffix(byFieldName[0]!)).toBe('ops-ssh#private_key · 私钥')

    const byFieldLabel = matchCredentialsForSearch(sampleCreds, '连接串')
    expect(byFieldLabel).toHaveLength(1)
    expect(credentialSearchSuffix(byFieldLabel[0]!)).toBe('prod-db#url · 连接串')

    // 直接搜索 slug#field
    const byComposite = matchCredentialsForSearch(sampleCreds, 'prod-db#pass')
    expect(byComposite).toHaveLength(1)
    expect(credentialSearchSuffix(byComposite[0]!)).toBe('prod-db#password · 密码')

    // 命中 tags（支持直接搜标签名或带 # 前缀）
    expect(matchCredentialsForSearch(sampleCreds, 'bastion').map((m) => m.cred.slug)).toEqual([
      'ops-ssh',
    ])
    expect(matchCredentialsForSearch(sampleCreds, '#infra').map((m) => m.cred.slug)).toEqual([
      'ops-ssh',
    ])

    // 命中明文派生索引 uris 与 username
    const loginCreds: CredentialMeta[] = [
      ...sampleCreds,
      makeCred({
        slug: 'grafana-ops',
        label: '监控面板',
        kind: 'login',
        primaryField: 'password',
        uris: ['https://grafana.example.com:3000'],
        username: 'ops-viewer',
        fieldMeta: [
          { name: 'url', secret: false },
          { name: 'username', secret: false },
          { name: 'password', secret: true },
        ],
      }),
    ]
    const byUri = matchCredentialsForSearch(loginCreds, 'grafana.example.com')
    expect(byUri.map((m) => m.cred.slug)).toEqual(['grafana-ops'])
    expect(credentialSearchSuffix(byUri[0]!)).toBe(
      'grafana-ops · ops-viewer · https://grafana.example.com:3000',
    )

    const byUsername = matchCredentialsForSearch(loginCreds, 'ops-viewer')
    expect(byUsername.map((m) => m.cred.slug)).toEqual(['grafana-ops'])
  })

  it('非空搜索命中记忆、凭据或导航页时将命中组置于快捷操作之前，并仅保留随手记沉底兜底', () => {
    const navPages: CommandPaletteItem[] = [
      { label: '记忆', to: { name: 'memories' } },
      { label: '整理', to: { name: 'organize' } },
      { label: '凭据', to: { name: 'credentials' } },
      { label: '设置', to: { name: 'settings' } },
    ]
    const sampleEntry: EntryListItem = {
      id: '00000000-0000-4000-8000-000000000099',
      shortId: 'm-abc123',
      kind: 'entry',
      title: 'Nginx 反向代理配置规范',
      summary: '监听本地回环端口',
      disclosure: null,
      isPinned: true,
      bootMode: 'full',
      topics: ['nginx'],
      envs: ['linux'],
      realms: ['ops'],
      projects: ['infra'],
      runtimes: [],
      validTo: null,
      verifiedAt: null,
      version: 2,
      createdAt: '2026-12-01T09:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      deletedAt: null,
      charCount: 320,
    }

    // 空搜索词：保留快捷操作全部 3 项在前，页面跳转在后
    const emptyGroups = buildConsoleSearchGroups({
      query: '',
      pages: navPages,
      entries: null,
      matchedCredentials: [],
      failure: null,
    })
    expect(emptyGroups.map((g) => g.id)).toEqual(['capture', 'pages'])
    expect(emptyGroups[0]?.items?.map((i) => i.label)).toEqual(['随手记', '新建记忆', '新建凭据'])

    // 命中记忆时：entries 置顶，capture 退后且只留「随手记：<query>」
    const entryHit = buildConsoleSearchGroups({
      query: 'nginx',
      pages: navPages,
      entries: [sampleEntry],
      matchedCredentials: [],
      failure: null,
    })
    expect(entryHit.map((g) => g.id)).toEqual(['entries', 'capture', 'pages'])
    expect(entryHit[0]?.items?.[0]?.label).toBe('Nginx 反向代理配置规范')
    const entryCapture = entryHit.find((g) => g.id === 'capture')
    expect(entryCapture?.items?.map((i) => i.label)).toEqual(['随手记：nginx'])

    // 命中凭据时：credentials 置于 capture 前，隐藏静态新建项
    const credHit = buildConsoleSearchGroups({
      query: 'prod-db',
      pages: navPages,
      entries: [],
      matchedCredentials: matchCredentialsForSearch(sampleCreds, 'prod-db'),
      failure: null,
    })
    expect(credHit.map((g) => g.id)).toEqual(['credentials', 'capture', 'pages'])
    expect(credHit[0]?.items?.[0]?.label).toBe('生产数据库')
    expect(credHit.find((g) => g.id === 'capture')?.items).toHaveLength(1)

    // 命中导航页时：pages 置于 capture 前，隐藏静态新建项
    const pageHit = buildConsoleSearchGroups({
      query: '模型库',
      pages: navPages,
      entries: [],
      matchedCredentials: [],
      failure: null,
    })
    expect(pageHit.map((g) => g.id)).toEqual(['pages', 'capture'])
    expect(pageHit.find((g) => g.id === 'capture')?.items?.map((i) => i.label)).toEqual([
      '随手记：模型库',
    ])

    // 同时命中记忆与凭据时：记忆 -> 凭据 -> 随手记兜底
    const bothHits = buildConsoleSearchGroups({
      query: 'prod',
      pages: navPages,
      entries: [sampleEntry],
      matchedCredentials: matchCredentialsForSearch(sampleCreds, 'prod-db'),
      failure: null,
    })
    expect(bothHits.map((g) => g.id)).toEqual(['entries', 'credentials', 'capture', 'pages'])

    // 零命中时：随手记置首，便于直接回车记录
    const noHit = buildConsoleSearchGroups({
      query: '记录一条零命中备忘',
      pages: navPages,
      entries: [],
      matchedCredentials: [],
      failure: null,
    })
    expect(noHit[0]?.id).toBe('capture')
    expect(noHit[0]?.items?.[0]?.label).toBe('随手记：记录一条零命中备忘')

    // 停用托管凭据时：隐藏「新建凭据」「凭据 · 访问记录」并过滤残留凭据命中
    const disabledEmpty = buildConsoleSearchGroups({
      query: '',
      pages: navPages.filter((p) => p.label !== '凭据'),
      entries: null,
      matchedCredentials: matchCredentialsForSearch(sampleCreds, 'prod-db'),
      failure: null,
      credentialsEnabled: false,
    })
    expect(disabledEmpty[0]?.items?.map((i) => i.label)).toEqual(['随手记', '新建记忆'])
    const disabledPageLabels = disabledEmpty[1]?.items?.map((i) => i.label) ?? []
    expect(disabledPageLabels).not.toContain('凭据 · 访问记录')
    expect(disabledPageLabels).toContain('设置 · 系统功能')

    const disabledSearch = buildConsoleSearchGroups({
      query: 'prod-db',
      pages: navPages.filter((p) => p.label !== '凭据'),
      entries: [],
      matchedCredentials: matchCredentialsForSearch(sampleCreds, 'prod-db'),
      failure: null,
      credentialsEnabled: false,
    })
    expect(disabledSearch.some((g) => g.id === 'credentials')).toBe(false)
  })
})
