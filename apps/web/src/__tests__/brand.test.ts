import { existsSync, readFileSync } from 'node:fs'

import { SUPPORTED_LOCALES } from '@kioku/contracts'
import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'

import KiokuMark from '../components/KiokuMark.vue'
import { WEB_MESSAGES, type WebMessageKey } from '../i18n'
import { routes } from '../routes'

// 换 logo 只动一个组件和 public 下的图标，这几条核对它们和引用它们的地方对得上
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

const renderMark = (props: Record<string, unknown> = {}) =>
  renderToString(createSSRApp({ render: () => h(KiokuMark, props) }))

interface TemplateProp {
  type: number
  name: string
  value?: { content: string }
  arg?: { content?: string }
  exp?: { content?: string }
}

interface TemplateNode {
  type: number
  tag?: string
  props?: TemplateProp[]
  children?: TemplateNode[]
}

const STANDALONE_ENTRY_PAGES: Record<string, string> = {
  setup: 'SetupPage',
  onboarding: 'ModelOnboardingPage',
  'database-unavailable': 'DatabaseUnavailablePage',
  login: 'LoginPage',
  authorize: 'AuthorizePage',
  unavailable: 'UnavailablePage',
}

function collectLevelOneTitles(source: string): { key?: string; literal?: string }[] {
  const ast = parse(source).descriptor.template?.ast as TemplateNode | undefined
  const found: { key?: string; literal?: string }[] = []

  const walk = (node: TemplateNode) => {
    if (node.tag === 'SectionHeading') {
      const props = node.props ?? []
      const isLevelOne = props.some(
        (p) =>
          (p.type === 6 && p.name === 'level' && p.value?.content === '1') ||
          (p.type === 7 &&
            p.name === 'bind' &&
            p.arg?.content === 'level' &&
            p.exp?.content === '1'),
      )
      if (isLevelOne) {
        const staticTitle = props.find((p) => p.type === 6 && p.name === 'title')
        if (staticTitle?.value) found.push({ literal: staticTitle.value.content })
        const boundTitle = props.find(
          (p) => p.type === 7 && p.name === 'bind' && p.arg?.content === 'title',
        )
        const exp = boundTitle?.exp?.content?.trim() ?? ''
        const keys = [...exp.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!)
        if (keys.length) {
          for (const key of keys) found.push({ key })
        } else if (exp) {
          found.push({ literal: exp })
        }
      }
    }
    for (const child of node.children ?? []) walk(child)
  }

  if (ast) walk(ast)
  return found
}

describe('文字标', () => {
  it('只有双字形路径，颜色跟随 currentColor，默认隐藏并支持独立场景传入可读标签', async () => {
    const decorative = await renderMark()
    expect(decorative).toContain('<svg')
    expect(decorative).toContain('fill="currentColor"')
    expect(decorative).toContain('aria-hidden="true"')
    expect(decorative).not.toContain('role="img"')
    expect(decorative.match(/<path\b/g)).toHaveLength(2)
    expect(decorative).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(decorative).not.toContain('<rect')

    const labeled = await renderMark({ ariaLabel: '記憶' })
    expect(labeled).toContain('role="img"')
    expect(labeled).toContain('aria-label="記憶"')
    expect(labeled).not.toContain('aria-hidden="true"')

    expect(read('../components/ui/EntryFrame.vue')).toContain('aria-label="記憶"')
  })

  it('小尺寸与大尺寸分别渲染不同字重的 viewBox 与字形路径', async () => {
    const small = await renderMark({ height: 29 })
    const large = await renderMark({ height: 48 })
    const viewBoxOf = (html: string) => /viewbox="([^"]+)"/i.exec(html)?.[1]
    const pathsOf = (html: string) => [...html.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1]!)

    expect(viewBoxOf(small)).toBeTruthy()
    expect(viewBoxOf(large)).toBeTruthy()
    expect(viewBoxOf(small)).not.toBe(viewBoxOf(large))

    const smallPaths = pathsOf(small)
    const largePaths = pathsOf(large)
    expect(smallPaths).toHaveLength(2)
    expect(largePaths).toHaveLength(2)
    expect(smallPaths).not.toEqual(largePaths)
  })

  it('全部独立入口页均通过 EntryFrame 使用文字标，且三语主标题均不含产品名 Kioku', () => {
    expect(read('../components/ui/EntryFrame.vue')).toContain('<KiokuMark')

    // 与 routes.ts 顶层非 ConsoleLayout 路由对齐，防止新增独立入口页漏出检查清单
    const topLevelStandalone = routes
      .filter((r) => !r.children && !r.redirect && typeof r.name === 'string')
      .map((r) => r.name as string)
      .sort()
    expect(topLevelStandalone).toEqual(Object.keys(STANDALONE_ENTRY_PAGES).sort())

    for (const page of Object.values(STANDALONE_ENTRY_PAGES)) {
      const source = read(`../pages/${page}.vue`)
      expect(source, page).toContain('<EntryFrame')
      expect(source, page).not.toMatch(/<h1[^>]*>[^<]*Kioku/i)
      expect(source, page).not.toMatch(/\btitle="[^"]*Kioku/i)

      const titles = collectLevelOneTitles(source)
      expect(titles.length, `${page} 应声明至少一处 level=1 主标题`).toBeGreaterThan(0)
      for (const item of titles) {
        if (item.literal) {
          expect(item.literal, `${page} 静态标题不含 Kioku`).not.toMatch(/kioku/i)
        }
        if (item.key) {
          for (const locale of SUPPORTED_LOCALES) {
            const text = WEB_MESSAGES[locale][item.key as WebMessageKey]
            expect(text, `${page} ${locale}.${item.key}`).toBeTruthy()
            expect(text, `${page} ${locale}.${item.key} 不含产品名`).not.toMatch(/kioku/i)
          }
        }
      }
    }
  })
})

describe('图标', () => {
  it('index.html 里三个 link：svg 在前，png 带尺寸，再是 apple-touch-icon', () => {
    const links = [...read('../../index.html').matchAll(/<link [^>]*rel="[^"]*icon"[^>]*>/g)].map(
      (m) => m[0],
    )
    expect(links).toHaveLength(3)
    expect(links[0]).toContain('type="image/svg+xml"')
    expect(links[0]).toContain('href="/favicon.svg"')
    expect(links[1]).toContain('sizes="32x32"')
    expect(links[1]).toContain('href="/favicon-32.png"')
    expect(links[2]).toContain('rel="apple-touch-icon"')
    expect(links[2]).toContain('href="/apple-touch-icon.png"')
  })

  it('文件都在 public 下，svg 跟随系统深浅色', () => {
    for (const file of ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png']) {
      expect(existsSync(new URL(`../../public/${file}`, import.meta.url)), file).toBe(true)
    }
    expect(read('../../public/favicon.svg')).toContain('prefers-color-scheme:dark')
  })

  it('字形来源登记在 NOTICE 里：字形轮廓算字体的一部分，版权声明和 OFL 全文都要带上', () => {
    const notice = read('../../../../NOTICE')
    expect(notice).toContain('Shippori Mincho')
    expect(notice).toContain(
      'Copyright 2021 The Shippori Mincho Project Authors (https://github.com/fontdasu/ShipporiMincho)',
    )
    expect(notice).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007')
    expect(notice).toContain('PERMISSION & CONDITIONS')
    expect(notice).toContain('2) Original or Modified Versions of the Font Software may be bundled')
    expect(notice.trimEnd().endsWith('OTHER DEALINGS IN THE FONT SOFTWARE.')).toBe(true)
  })
})
