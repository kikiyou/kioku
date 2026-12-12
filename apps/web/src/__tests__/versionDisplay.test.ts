import {
  API_GENERATION,
  formatBuildInfoText,
  formatDiagnosticInfoText,
  parseVersionDisplay,
  type SystemInfoResponse,
} from '@kioku/contracts'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

import AboutSettings, { SYSTEM_INFO_KEY } from '../components/AboutSettings.vue'
import { ME_KEY } from '../composables/useSession'
import { setLocalePreference, syncLocaleFromStorage } from '../i18n'
import { buildUserMenuGroups, formatMenuVersionLabel } from '../layouts/ConsoleLayout.vue'
import { settingsRoute } from '../routes'
import { resolveVersionSummary } from '../versionMeta'

afterEach(() => {
  syncLocaleFromStorage()
})

describe('顶栏账号菜单与构建版本展示纯逻辑', () => {
  it('顶栏用户菜单在未传版本时为 3 组，传入版本时底部追加可键盘访问的第 4 组', () => {
    const onSelectTheme = vi.fn()
    const onSelectLocale = vi.fn()
    const onLogout = vi.fn()

    const groups = buildUserMenuGroups({
      currentTheme: 'dark',
      onSelectTheme,
      currentLocale: 'system',
      onSelectLocale,
      onLogout,
    })

    expect(groups).toHaveLength(3)
    expect(groups[0]?.map((item) => item.label)).toEqual(['账号与登录设备'])
    expect(groups[0]?.[0]?.to).toEqual(settingsRoute('account'))

    const prefGroup = groups[1] ?? []
    expect(prefGroup.map((item) => item.label)).toEqual(['主题', '语言'])

    const themeItem = prefGroup[0]
    expect(themeItem?.currentValue).toBe('深色')
    const themeOptions = themeItem?.children?.[0] ?? []
    expect(themeOptions.map((item) => item.label)).toEqual(['跟随系统', '浅色', '深色'])
    const darkItem = themeOptions.find((item) => item.label === '深色')
    const lightItem = themeOptions.find((item) => item.label === '浅色')
    expect(darkItem?.checked).toBe(true)
    expect(lightItem?.checked).toBe(false)
    lightItem?.onSelect?.(new Event('select'))
    expect(onSelectTheme).toHaveBeenCalledWith('light')

    const localeItem = prefGroup[1]
    expect(localeItem?.currentValue).toBe('跟随系统')
    const localeOptions = localeItem?.children?.[0] ?? []
    expect(localeOptions.map((item) => item.label)).toEqual([
      '跟随系统',
      '简体中文',
      '繁體中文',
      'English',
    ])
    // 所有语言选项均不带孤立图标，保证子菜单左对齐一致
    expect(localeOptions.every((item) => !item.icon)).toBe(true)
    const systemLocaleItem = localeOptions.find((item) => item.label === '跟随系统')
    const enLocaleItem = localeOptions.find((item) => item.label === 'English')
    expect(systemLocaleItem?.checked).toBe(true)
    expect(enLocaleItem?.checked).toBe(false)
    enLocaleItem?.onSelect?.(new Event('select'))
    expect(onSelectLocale).toHaveBeenCalledWith('en')

    expect(groups[2]?.map((item) => item.label)).toEqual(['退出登录'])
    groups[2]?.[0]?.onSelect?.(new Event('select'))
    expect(onLogout).toHaveBeenCalledTimes(1)

    // 传入版本时追加正式 menuitem 分组，保持键盘方向键可达与跳转关于页
    const withEdge = buildUserMenuGroups({
      currentTheme: 'dark',
      onSelectTheme,
      currentLocale: 'system',
      onSelectLocale,
      onLogout,
      version: parseVersionDisplay('edge', '732203d89abcdef0123456789abcdef012345678'),
    })
    expect(withEdge).toHaveLength(4)
    expect(withEdge[3]?.[0]).toMatchObject({
      label: '关于 · Kioku 732203d · edge',
      to: settingsRoute('about'),
      slot: 'version',
      summary: {
        identifier: '732203d',
        tag: 'edge',
        tagTone: 'neutral',
        identifierIsCommit: true,
        menuText: 'Kioku 732203d · edge',
      },
    })

    // 版本底栏元数据：正式版、git describe、edge、纯 dev、裸 SHA 与空版本
    expect(
      resolveVersionSummary(
        parseVersionDisplay('v1.3.0', '732203d89abcdef0123456789abcdef012345678'),
      ),
    ).toMatchObject({
      identifier: 'v1.3.0',
      tag: null,
      tagTone: null,
      identifierIsCommit: false,
      menuText: 'Kioku v1.3.0',
    })
    expect(resolveVersionSummary(parseVersionDisplay('edge'))).toMatchObject({
      identifier: null,
      tag: 'edge',
      identifierIsCommit: false,
      menuText: 'Kioku edge',
    })
    expect(
      resolveVersionSummary(parseVersionDisplay('dev', '732203d89abcdef0123456789abcdef012345678')),
    ).toMatchObject({
      identifier: '732203d',
      tag: 'dev',
      tagTone: 'neutral',
      identifierIsCommit: true,
      menuText: 'Kioku 732203d · dev',
    })
    expect(
      resolveVersionSummary(parseVersionDisplay('732203d89abcdef0123456789abcdef012345678')),
    ).toMatchObject({
      identifier: '732203d',
      tag: 'dev',
      identifierIsCommit: true,
      menuText: 'Kioku 732203d · dev',
    })
    expect(resolveVersionSummary(parseVersionDisplay('v1.3.0-dirty'))).toMatchObject({
      identifier: 'v1.3.0',
      tag: 'dirty',
      tagTone: 'warn',
      identifierIsCommit: false,
      menuText: 'Kioku v1.3.0 · dirty',
    })
    expect(resolveVersionSummary(parseVersionDisplay(''))).toMatchObject({
      identifier: null,
      tag: null,
      tagTone: null,
      identifierIsCommit: false,
      menuText: 'Kioku',
    })

    expect(formatMenuVersionLabel(parseVersionDisplay('v1.3.0-5-gb6ea3e62'))).toBe(
      'Kioku v1.3.0 · dev',
    )
    expect(formatMenuVersionLabel(parseVersionDisplay('v1.3.0-5-gb6ea3e62-dirty'))).toBe(
      'Kioku v1.3.0 · dirty',
    )
    expect(formatMenuVersionLabel(parseVersionDisplay('edge', '732203d'))).toBe(
      'Kioku 732203d · edge',
    )
    expect(formatMenuVersionLabel(parseVersionDisplay('edge'))).toBe('Kioku edge')
    expect(formatMenuVersionLabel(parseVersionDisplay('dev'))).toBe('Kioku dev')
  })

  it('顶栏用户菜单在英文与繁中下同步本地化，同时保留语言原生名称', () => {
    setLocalePreference('en')
    const enGroups = buildUserMenuGroups({
      currentTheme: 'system',
      onSelectTheme: vi.fn(),
      currentLocale: 'en',
      onSelectLocale: vi.fn(),
      onLogout: vi.fn(),
      version: parseVersionDisplay('v1.3.0'),
    })
    expect(enGroups).toHaveLength(4)
    expect(enGroups[0]?.[0]?.label).toBe('Account & devices')
    expect(enGroups[1]?.[0]?.label).toBe('Theme')
    expect(enGroups[1]?.[0]?.currentValue).toBe('System')
    expect(enGroups[1]?.[1]?.label).toBe('Language')
    expect(enGroups[1]?.[1]?.currentValue).toBe('English')
    expect(enGroups[1]?.[1]?.children?.[0]?.map((item) => item.label)).toEqual([
      'System',
      '简体中文',
      '繁體中文',
      'English',
    ])
    expect(enGroups[2]?.[0]?.label).toBe('Sign out')
    expect(enGroups[3]?.[0]?.label).toBe('About · Kioku v1.3.0')

    setLocalePreference('zh-TW')
    const twGroups = buildUserMenuGroups({
      currentTheme: 'light',
      onSelectTheme: vi.fn(),
      currentLocale: 'zh-TW',
      onSelectLocale: vi.fn(),
      onLogout: vi.fn(),
      version: parseVersionDisplay('v1.3.0-5-gb6ea3e62'),
    })
    expect(twGroups).toHaveLength(4)
    expect(twGroups[0]?.[0]?.label).toBe('帳號與登入裝置')
    expect(twGroups[1]?.[0]?.label).toBe('主題')
    expect(twGroups[1]?.[0]?.currentValue).toBe('淺色')
    expect(twGroups[1]?.[1]?.label).toBe('語言')
    expect(twGroups[1]?.[1]?.currentValue).toBe('繁體中文')
    expect(twGroups[1]?.[1]?.children?.[0]?.map((item) => item.label)).toEqual([
      '跟隨系統',
      '简体中文',
      '繁體中文',
      'English',
    ])
    expect(twGroups[2]?.[0]?.label).toBe('登出')
    expect(twGroups[3]?.[0]?.label).toBe('關於 · Kioku v1.3.0 · dev')
  })

  it('非正式版标识与诊断信息复制文案保持一致', () => {
    const release = parseVersionDisplay('v1.3.0', '732203d89abcdef0123456789abcdef012345678')
    expect(release.nonReleaseTag).toBeNull()

    const dirty = parseVersionDisplay('v0.7.0-39-ge702dfa-dirty', 'e702dfa1234567890')
    expect(dirty.primary).toBe('v0.7.0')
    expect(dirty.aheadCount).toBe(39)
    expect(dirty.nonReleaseTag).toBe('dirty')
    expect(dirty.badgeTone).toBe('warn')
    expect(dirty.shortCommit).toBe('e702dfa')

    const edge = parseVersionDisplay('edge', '732203d89abcdef0123456789abcdef012345678')
    expect(edge.primary).toBe('edge')
    expect(edge.nonReleaseTag).toBe('edge')

    const copyText = formatBuildInfoText({
      version: 'edge',
      commit: '732203d89abcdef0123456789abcdef012345678',
      builtAt: '2026-11-30T10:00:00.000Z',
    })
    expect(copyText).toContain('Kioku edge')
    expect(copyText).toContain('732203d89abcdef0123456789abcdef012345678')
    expect(copyText).toContain('2026-11-30T10:00:00.000Z')
  })

  it('AboutSettings 渲染副标题、版本构建、运行环境、项目许可与可交互提交复制按钮', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const sysInfo: SystemInfoResponse = {
      build: {
        version: 'v1.3.0-5-gb6ea3e62',
        commit: 'b6ea3e62abcdef0123456789abcdef0123456789',
        builtAt: '2026-12-01T10:00:00.000Z',
        api: API_GENERATION,
      },
      runtime: {
        nodeVersion: 'v22.14.0',
        uptimeSeconds: 7500,
        logLevel: 'info',
        locale: 'zh-CN',
      },
      database: {
        version: '16.8',
        sizeBytes: 14_889_779,
        extensions: [
          { name: 'vector', installed: true, version: '0.8.0' },
          { name: 'zhparser', installed: true, version: '2.2' },
        ],
      },
      masterKey: {
        configured: true,
        keyId: '3b4c5d6e7f8a9b0c',
      },
      counts: {
        entries: 42,
        episodes: 8,
        credentials: 12,
      },
      updateCheck: {
        channel: 'dev',
        autoCheckEnabled: true,
        lastResult: null,
        stale: true,
      },
    }
    qc.setQueryData(ME_KEY, {
      accountId: 'acc-1',
      username: 'owner',
      displayName: 'Owner',
      locale: 'zh-CN',
      hasMasterKey: true,
      hasEmbeddingModel: false,
      hasChatModel: false,
      modelOnboardingPending: false,
      version: sysInfo.build.version,
      commit: sysInfo.build.commit,
      builtAt: sysInfo.build.builtAt,
    })
    qc.setQueryData(SYSTEM_INFO_KEY, sysInfo)

    const app = createSSRApp({ render: () => h(AboutSettings) })
    app.use(VueQueryPlugin, { queryClient: qc })
    const html = await renderToString(app)

    expect(html).toContain('关于')
    expect(html).toContain('查看服务版本、运行环境、数据规模与开源信息。')
    expect(html).toContain('检查更新')
    expect(html).toContain('复制诊断信息')
    expect(html).toContain('v1.3.0')
    expect(html).toContain('dev · +5')
    expect(html).toContain('b6ea3e6')
    expect(html).toContain(`API v${API_GENERATION}`)
    expect(html).toContain('开发构建')
    expect(html).toContain('不自动检查更新')
    expect(html).toContain('仅对正式版与 Edge 构建生效')
    expect(html).toContain('自动检测')
    expect(html).toContain('Node.js v22.14.0')
    expect(html).toContain('PostgreSQL 16.8')
    expect(html).toContain('pgvector 0.8.0')
    expect(html).toContain('zhparser 2.2')
    expect(html).toContain('3b4c5d6e7f8a9b0c')
    expect(html.indexOf('3b4c5d6e7f8a9b0c')).toBeLessThan(html.indexOf('已配置'))
    expect(html).toContain('42 条正式记忆')
    expect(html).toContain('8 条会话摘要')
    expect(html).toContain('12 条凭据')
    expect(html).toContain('14.2 MB')
    expect(html).toContain('Apache-2.0')
    expect(html).toContain('github.com/lonelyman0108/kioku')
    // 不展示多余的文字操作提示
    expect(html).not.toContain('点击复制完整')

    const diagText = formatDiagnosticInfoText(sysInfo, 'zh-CN')
    expect(diagText).toContain('PostgreSQL 16.8')
    expect(diagText).toContain('3b4c5d6e7f8a9b0c')

    // Edge 通道有新构建时渲染短提交、新提交计数与对比链接
    const edgeQc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const edgeSysInfo: SystemInfoResponse = {
      ...sysInfo,
      build: {
        version: 'edge',
        commit: '5a9c382000000000000000000000000000000001',
        builtAt: '2026-12-10T10:00:00.000Z',
        api: API_GENERATION,
      },
      updateCheck: {
        channel: 'edge',
        autoCheckEnabled: true,
        lastResult: {
          channel: 'edge',
          status: 'update_available',
          latestVersion: 'edge',
          latestCommit: 'a03fa76e13ee1c64e826f2a6d78cf416d2bc7513',
          aheadBy: 3,
          releaseUrl: 'https://github.com/lonelyman0108/kioku/releases/tag/edge',
          compareUrl: 'https://github.com/lonelyman0108/kioku/compare/5a9c382...a03fa76',
          publishedAt: '2026-12-12T03:45:57.000Z',
          checkedAt: '2026-12-12T05:00:00.000Z',
          errorCode: null,
        },
        stale: false,
      },
    }
    edgeQc.setQueryData(ME_KEY, {
      accountId: 'acc-1',
      username: 'owner',
      displayName: 'Owner',
      locale: 'zh-CN',
      hasMasterKey: true,
      hasEmbeddingModel: false,
      hasChatModel: false,
      modelOnboardingPending: false,
      version: 'edge',
      commit: edgeSysInfo.build.commit,
      builtAt: edgeSysInfo.build.builtAt,
    })
    edgeQc.setQueryData(SYSTEM_INFO_KEY, edgeSysInfo)

    const edgeApp = createSSRApp({ render: () => h(AboutSettings) })
    edgeApp.use(VueQueryPlugin, { queryClient: edgeQc })
    const edgeHtml = await renderToString(edgeApp)
    expect(edgeHtml).toContain('5a9c382')
    expect(edgeHtml).toContain('edge')
    expect(edgeHtml).toContain('发现新构建 a03fa76')
    expect(edgeHtml).toContain('3 个新提交')
    expect(edgeHtml).toContain('查看变更对比')
    expect(edgeHtml).toContain('https://github.com/lonelyman0108/kioku/compare/5a9c382...a03fa76')

    // Edge 已是最新时，将状态合并进当前版本行，不再渲染重复的版本更新行
    const edgeUpToDateQc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    edgeUpToDateQc.setQueryData(ME_KEY, edgeQc.getQueryData(ME_KEY))
    edgeUpToDateQc.setQueryData(SYSTEM_INFO_KEY, {
      ...edgeSysInfo,
      updateCheck: {
        channel: 'edge',
        autoCheckEnabled: true,
        lastResult: {
          channel: 'edge',
          status: 'up_to_date',
          latestVersion: 'edge',
          latestCommit: '5a9c382000000000000000000000000000000001',
          aheadBy: 0,
          releaseUrl: 'https://github.com/lonelyman0108/kioku/releases/tag/edge',
          compareUrl: null,
          publishedAt: '2026-12-12T03:45:57.000Z',
          checkedAt: '2026-12-12T05:00:00.000Z',
          errorCode: null,
        },
        stale: false,
      },
    } satisfies SystemInfoResponse)
    const edgeUpToDateApp = createSSRApp({ render: () => h(AboutSettings) })
    edgeUpToDateApp.use(VueQueryPlugin, { queryClient: edgeUpToDateQc })
    const edgeUpToDateHtml = await renderToString(edgeUpToDateApp)
    expect(edgeUpToDateHtml).toContain('5a9c382')
    expect(edgeUpToDateHtml).toContain('已是最新')
    expect(edgeUpToDateHtml).not.toContain('版本更新')
    expect(edgeUpToDateHtml).not.toContain('edge · 5a9c382')

    // 开发构建手动检查后同时展示最新正式版与最新 Edge 提交参考
    const devCheckedQc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    devCheckedQc.setQueryData(ME_KEY, qc.getQueryData(ME_KEY))
    devCheckedQc.setQueryData(SYSTEM_INFO_KEY, {
      ...sysInfo,
      updateCheck: {
        channel: 'dev',
        autoCheckEnabled: true,
        lastResult: {
          channel: 'dev',
          status: 'ahead',
          latestVersion: 'v1.3.0',
          latestCommit: 'a03fa76e13ee1c64e826f2a6d78cf416d2bc7513',
          aheadBy: null,
          releaseUrl: 'https://github.com/lonelyman0108/kioku/releases/tag/v1.3.0',
          compareUrl: null,
          publishedAt: '2026-12-10T08:29:25.000Z',
          checkedAt: '2026-12-12T05:00:00.000Z',
          errorCode: null,
        },
        stale: false,
      },
    } satisfies SystemInfoResponse)
    const devCheckedApp = createSSRApp({ render: () => h(AboutSettings) })
    devCheckedApp.use(VueQueryPlugin, { queryClient: devCheckedQc })
    const devCheckedHtml = await renderToString(devCheckedApp)
    expect(devCheckedHtml).toContain('最新正式版')
    expect(devCheckedHtml).toContain('v1.3.0')
    expect(devCheckedHtml).toContain('最新 Edge')
    expect(devCheckedHtml).toContain('a03fa76')

    // dev 渠道即使返回 status = up_to_date（如 v1.3.0-dirty 匹配最新正式版），也须保留版本更新行与最新 Edge 参考
    const devUpToDateQc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    devUpToDateQc.setQueryData(ME_KEY, qc.getQueryData(ME_KEY))
    devUpToDateQc.setQueryData(SYSTEM_INFO_KEY, {
      ...sysInfo,
      build: {
        ...sysInfo.build,
        version: 'v1.3.0-dirty',
      },
      updateCheck: {
        channel: 'dev',
        autoCheckEnabled: true,
        lastResult: {
          channel: 'dev',
          status: 'up_to_date',
          latestVersion: 'v1.3.0',
          latestCommit: 'a03fa76e13ee1c64e826f2a6d78cf416d2bc7513',
          aheadBy: null,
          releaseUrl: 'https://github.com/lonelyman0108/kioku/releases/tag/v1.3.0',
          compareUrl: null,
          publishedAt: '2026-12-10T08:29:25.000Z',
          checkedAt: '2026-12-12T05:00:00.000Z',
          errorCode: null,
        },
        stale: false,
      },
    } satisfies SystemInfoResponse)
    const devUpToDateApp = createSSRApp({ render: () => h(AboutSettings) })
    devUpToDateApp.use(VueQueryPlugin, { queryClient: devUpToDateQc })
    const devUpToDateHtml = await renderToString(devUpToDateApp)
    expect(devUpToDateHtml).toContain('版本更新')
    expect(devUpToDateHtml).toContain('开发构建')
    expect(devUpToDateHtml).toContain('最新 Edge')
    expect(devUpToDateHtml).toContain('a03fa76')
    expect(devUpToDateHtml).not.toContain('已是最新')

    // 正式版已是最新时同样合并进当前版本行，且主密钥未配置时展示未配置告警态
    const stableQc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    stableQc.setQueryData(ME_KEY, {
      ...(qc.getQueryData(ME_KEY) as Record<string, unknown>),
      version: 'v1.3.0',
      commit: '5a9c382000000000000000000000000000000001',
    })
    stableQc.setQueryData(SYSTEM_INFO_KEY, {
      ...sysInfo,
      build: {
        ...sysInfo.build,
        version: 'v1.3.0',
        commit: '5a9c382000000000000000000000000000000001',
      },
      masterKey: { configured: false, keyId: null },
      updateCheck: {
        channel: 'stable',
        autoCheckEnabled: true,
        lastResult: {
          channel: 'stable',
          status: 'up_to_date',
          latestVersion: 'v1.3.0',
          latestCommit: null,
          aheadBy: null,
          releaseUrl: 'https://github.com/lonelyman0108/kioku/releases/tag/v1.3.0',
          compareUrl: null,
          publishedAt: '2026-12-10T08:29:25.000Z',
          checkedAt: '2026-12-12T05:00:00.000Z',
          errorCode: null,
        },
        stale: false,
      },
    } satisfies SystemInfoResponse)
    const stableApp = createSSRApp({ render: () => h(AboutSettings) })
    stableApp.use(VueQueryPlugin, { queryClient: stableQc })
    const stableHtml = await renderToString(stableApp)
    expect(stableHtml).toContain('v1.3.0')
    expect(stableHtml).toContain('5a9c382')
    expect(stableHtml).toContain('已是最新')
    expect(stableHtml).not.toContain('版本更新')
    expect(stableHtml).toContain('未配置')
  })
})
