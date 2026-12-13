import { readdirSync, readFileSync } from 'node:fs'

import dropdownMenuDefaultTheme from '#build/ui/dropdown-menu'
import inputMenuDefaultTheme from '#build/ui/input-menu'
import popoverDefaultTheme from '#build/ui/popover'
import selectDefaultTheme from '#build/ui/select'
import selectMenuDefaultTheme from '#build/ui/select-menu'
import switchDefaultTheme from '#build/ui/switch'
import { tv } from '@nuxt/ui/utils/tv'
import { describe, expect, it } from 'vitest'
import { parse } from 'vue/compiler-sfc'

import { theme } from '../theme'

const cssDir = new URL('../assets/css/', import.meta.url)
const mainCss = readFileSync(new URL('main.css', cssDir), 'utf8')
const sharedCssEntries: [string, string][] = readdirSync(cssDir)
  .filter((name) => name.endsWith('.css') && name !== 'main.css')
  .sort()
  .map((name) => [name, readFileSync(new URL(name, cssDir), 'utf8')])

const vueFiles = import.meta.glob<string>('../**/*.vue', {
  query: '?raw',
  import: 'default',
  eager: true,
})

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

const ZERO_RADIUS_TOKEN_RE = /^(?:0(?:px|rem|em|%)?|var\(--ui-radius\))$/
const ALLOWED_ROUNDED_CLASS_RE = /^rounded-(?:(?:t|r|b|l|s|e|tl|tr|bl|br|ss|se|es|ee)-)?none$/
const ALLOWED_SHADOW_CLASS_RE = /^(?:(?:inset|text|drop)-)?shadow-none$/
const SHADOW_CLASS_RE = /^(?:(?:inset|text|drop)-)?shadow(?:$|[-/])/

function collectStyleViolations(label: string, rawCss: string, violations: string[]) {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '')
  // 仅在属性值上下文（冒号、空白、逗号或左括号后，排除 url(#id) 与 CSS ID 选择器如 #add-btn）检查十六进制色值
  if (/(?<=[:\s,(])#[0-9a-f]{3,8}(?![-\w])/i.test(css.replace(/url\(\s*['"]?#[^)]+\)/gi, ''))) {
    violations.push(`${label}: 出现十六进制硬编码色值`)
  }
  if (/(?<![-\w])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\s*\(/i.test(css)) {
    violations.push(`${label}: 出现硬编码函数色值`)
  }
  if (
    /PingFang|Microsoft YaHei|Noto Sans|SF Mono|Menlo|Consolas|-apple-system|BlinkMacSystemFont/i.test(
      css,
    )
  ) {
    violations.push(`${label}: 出现硬编码字体名`)
  }
  for (const m of css.matchAll(/(?<![-\w])font-family\s*:\s*([^;{}]+)/gi)) {
    const val = m[1]!.trim()
    if (!/^(?:var\(--font-[\w-]+\)|inherit)$/.test(val)) {
      violations.push(`${label}: font-family 未使用字体变量 (${val})`)
    }
  }
  for (const m of css.matchAll(/(?<![-\w])box-shadow\s*:\s*([^;{}]+)/gi)) {
    const val = m[1]!.trim().toLowerCase()
    if (val !== 'none') {
      violations.push(`${label}: 出现禁止的 box-shadow (${val})`)
    }
  }
  for (const m of css.matchAll(/(?<![-\w])border-[\w-]*radius\s*:\s*([^;{}]+)/gi)) {
    const val = m[1]!.trim()
    const parts = val.split(/\s+/).filter((p) => p !== '/')
    if (!parts.length || !parts.every((p) => ZERO_RADIUS_TOKEN_RE.test(p))) {
      violations.push(`${label}: 出现非零 border-radius (${val})`)
    }
  }
  const sizeChecked = label.endsWith('BackgroundTasksIndicator.vue')
    ? css.replace(/\.ring-count\s*\{[^}]*\}/g, '').replace(/\.corner-badge\s*\{[^}]*\}/g, '')
    : css
  if (/(?<![-\w])font-size\s*:\s*(?:[0-9]|1[01])(?:\.\d+)?px/i.test(sizeChecked)) {
    violations.push(`${label}: 出现小于 12px 的字号`)
  }
  if (/!\s*important\b/i.test(css)) {
    violations.push(`${label}: 出现禁止的 !important`)
  }
}

function collectClassTokenViolations(label: string, rawClassText: string, violations: string[]) {
  for (const rawToken of rawClassText.split(/\s+/)) {
    if (!rawToken) continue
    // 剥离 Tailwind 变体前缀（如 hover:、sm:、dark:、data-[state=open]:）与前导 ! 重要符后取核心工具类
    const afterVariant = rawToken.includes(':')
      ? rawToken.slice(rawToken.lastIndexOf(':') + 1)
      : rawToken
    const core = afterVariant.replace(/^!/, '')
    if (
      (core === 'rounded' || core.startsWith('rounded-')) &&
      !ALLOWED_ROUNDED_CLASS_RE.test(core)
    ) {
      violations.push(`${label}: 出现非零圆角类 (${rawToken})`)
    }
    if (SHADOW_CLASS_RE.test(core) && !ALLOWED_SHADOW_CLASS_RE.test(core)) {
      violations.push(`${label}: 出现禁止的阴影类 (${rawToken})`)
    }
  }
}

function collectBoundStyleViolations(label: string, expr: string, violations: string[]) {
  for (const lit of extractStringLiterals(expr)) {
    if (/^#[0-9a-f]{3,8}$/i.test(lit.trim())) {
      violations.push(`${label}: 出现十六进制硬编码色值 (${lit.trim()})`)
    } else {
      collectStyleViolations(label, lit, violations)
    }
  }
  // 校验对象绑定中的 camelCase 样式属性（如 :style="{ boxShadow: '...', borderRadius: '8px', fontSize: '10px' }"）
  const objPropRe =
    /(?:^|[{,\s])(['"]?)(boxShadow|border[A-Za-z]*Radius|fontSize|fontFamily)\1\s*:\s*(?:'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)"|`([^`\\]*(?:\\.[^`\\]*)*)`)/g
  for (const m of expr.matchAll(objPropRe)) {
    const prop = m[2]!
    const val = (m[3] ?? m[4] ?? m[5] ?? '').trim()
    if (!val) continue
    const kebab = prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
    collectStyleViolations(label, `${kebab}: ${val};`, violations)
  }
}

function extractStringLiterals(expr: string): string[] {
  return [
    ...expr.matchAll(
      /'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)"|`([^`\\]*(?:\\.[^`\\]*)*)`/g,
    ),
  ].map((m) => m[1] ?? m[2] ?? m[3] ?? '')
}

function walkThemeStrings(label: string, value: unknown, violations: string[]) {
  if (typeof value === 'string') {
    collectClassTokenViolations(label, value, violations)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) walkThemeStrings(label, item, violations)
    return
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'colors') continue
      walkThemeStrings(`${label}.${k}`, v, violations)
    }
  }
}

describe('全站全局视觉令牌与主题基线约束', () => {
  it('公共组件样式层、theme.ts 与全部 Vue 文件严守纸墨零阴影、零硬编码与字号底线', () => {
    expect(sharedCssEntries.length).toBeGreaterThanOrEqual(4)

    const isWrappedInLayerComponents = (stripped: string): boolean => {
      const text = stripped.trim()
      const head = /^@layer\s+components\s*\{/.exec(text)
      if (!head || !text.endsWith('}')) return false
      let depth = 0
      for (let i = head[0].length - 1; i < text.length; i++) {
        if (text[i] === '{') depth++
        else if (text[i] === '}') {
          depth--
          if (depth === 0) return i === text.length - 1
        }
      }
      return false
    }

    const violations: string[] = []
    for (const [name, raw] of sharedCssEntries) {
      const css = raw.replace(/\/\*[\s\S]*?\*\//g, '')
      if (!isWrappedInLayerComponents(css)) {
        violations.push(`${name}: 未完整包裹在单个 @layer components { ... } 块内`)
      }
      collectStyleViolations(name, raw, violations)
    }

    walkThemeStrings('theme', theme, violations)

    const vueEntries = Object.entries(vueFiles)
    expect(vueEntries.length).toBeGreaterThan(20)
    for (const [path, source] of vueEntries) {
      const { descriptor } = parse(source)
      for (const styleBlock of descriptor.styles) {
        collectStyleViolations(path, styleBlock.content, violations)
      }

      const ast = descriptor.template?.ast as TemplateNode | undefined
      const walkTemplate = (node: TemplateNode) => {
        if (node.tag?.toLowerCase() === 'select') {
          violations.push(`${path}: 出现原生 <select>`)
        }
        for (const prop of node.props ?? []) {
          if (prop.type === 6 && prop.value) {
            const name = prop.name.toLowerCase()
            if (name === 'type' && prop.value.content === 'checkbox') {
              violations.push(`${path}: 出现原生 checkbox`)
            } else if (name === 'style') {
              collectStyleViolations(`${path}[style]`, prop.value.content, violations)
            } else if (name === 'class') {
              collectClassTokenViolations(`${path}[class]`, prop.value.content, violations)
            }
          } else if (prop.type === 7 && prop.name === 'bind' && prop.exp?.content) {
            const arg = prop.arg?.content?.toLowerCase()
            if (arg === 'class' || arg === 'ui') {
              for (const lit of extractStringLiterals(prop.exp.content)) {
                collectClassTokenViolations(`${path}[:${arg}]`, lit, violations)
              }
            } else if (arg === 'style') {
              collectBoundStyleViolations(`${path}[:style]`, prop.exp.content, violations)
            }
          }
        }
        for (const child of node.children ?? []) walkTemplate(child)
      }
      if (ast) walkTemplate(ast)
    }

    expect(violations).toEqual([])
  })

  it('全局 theme.ts 满足触控热区、零圆角复选框与下拉弹层防截断约束', () => {
    expect(theme.inputNumber.defaultVariants).toEqual({ fixed: true })
    expect(theme.inputNumber.variants.size.sm).toContain('pointer-coarse:min-h-9')
    expect(theme.input.variants.size.sm.base).toContain('pointer-coarse:min-h-9')
    expect(theme.checkbox.slots.base).toContain('rounded-none')
    expect(JSON.stringify(theme.toaster.compoundVariants)).toContain('bottom-16 max-sm:bottom-20')
    expect(mainCss).toContain("[role='checkbox']")

    const sizes = ['xs', 'sm', 'md', 'lg', 'xl'] as const
    const selectTv = tv({ extend: tv(selectDefaultTheme), ...theme.select } as Parameters<
      typeof tv
    >[0])
    const selectMenuTv = tv({
      extend: tv(selectMenuDefaultTheme),
      ...theme.selectMenu,
    } as Parameters<typeof tv>[0])
    const inputMenuTv = tv({
      extend: tv(inputMenuDefaultTheme),
      ...theme.inputMenu,
    } as Parameters<typeof tv>[0])
    const dropdownMenuTv = tv({
      extend: tv(dropdownMenuDefaultTheme),
      ...theme.dropdownMenu,
    } as Parameters<typeof tv>[0])
    const popoverTv = tv({
      extend: tv(popoverDefaultTheme),
      ...theme.popover,
    } as Parameters<typeof tv>[0])

    type SlotMap = Record<string, () => string>
    const resolveSlots = (fn: unknown, props?: Record<string, unknown>): SlotMap =>
      (fn as (p?: Record<string, unknown>) => SlotMap)(props)

    for (const size of sizes) {
      for (const [name, ui] of [
        ['select', resolveSlots(selectTv, { size })],
        ['selectMenu', resolveSlots(selectMenuTv, { size })],
        ['inputMenu', resolveSlots(inputMenuTv, { size })],
      ] as const) {
        const content = ui.content!()
        expect(content, `${name}(${size}) 不应锁死触发器宽度`).not.toMatch(
          /(?:^|\s)w-\(--reka-[\w-]+-trigger-width\)/,
        )
        expect(content, `${name}(${size}) 应允许内容自适应展开`).toMatch(/(?:^|\s)w-auto(?:\s|$)/)
        expect(content, `${name}(${size}) 应使用纸墨描边`).toContain('ring-rule')

        for (const [slotName, cls] of [
          ['itemLabel', ui.itemLabel!()],
          ['itemDescription', ui.itemDescription!()],
        ] as const) {
          expect(cls, `${name}.${slotName}(${size}) 不应截断`).not.toMatch(
            /(?:^|\s)truncate(?:\s|$)/,
          )
          expect(cls, `${name}.${slotName}(${size}) 应允许折行`).toContain('whitespace-normal')
        }
      }

      const dm = resolveSlots(dropdownMenuTv, { size })
      expect(dm.content!()).toContain('w-auto')
      expect(dm.content!()).toContain('ring-rule')
    }

    const popContent = resolveSlots(popoverTv).content!()
    expect(popContent).toContain('ring-rule')

    const switchTv = tv({
      extend: tv(switchDefaultTheme),
      ...theme.switch,
    } as Parameters<typeof tv>[0])
    const sw = resolveSlots(switchTv)
    expect(sw.base!()).toContain('rounded-none')
    expect(sw.base!()).not.toContain('rounded-full')
    expect(sw.thumb!()).toContain('rounded-none')
    expect(sw.thumb!()).not.toContain('rounded-full')
  })
})
