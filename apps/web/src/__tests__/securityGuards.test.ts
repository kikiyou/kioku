import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { parse } from 'vue/compiler-sfc'

import consequenceModal from '../components/ConsequenceModal.vue?raw'
import credentialCreateForm from '../components/CredentialCreateForm.vue?raw'
import credentialEditForm from '../components/CredentialEditForm.vue?raw'
import credentialWorkbench from '../components/CredentialWorkbench.vue?raw'
import issueKeyModal from '../components/IssueKeyModal.vue?raw'
import keysSettings from '../components/KeysSettings.vue?raw'
import { icons } from '../icons'
import authorizePage from '../pages/AuthorizePage.vue?raw'

const appSources = import.meta.glob<string>(['../**/*.vue', '../**/*.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

interface AstProp {
  type: number
  name: string
  arg?: { content?: string }
  exp?: { content?: string }
}

interface AstNode {
  type: number
  tag?: string
  props?: AstProp[]
  children?: AstNode[]
}

const FORM_TAGS = new Set(['form', 'uform', 'u-form'])

const UNBUNDLED_ICON_SETS = 'lucide|heroicons|mdi|ph|tabler|carbon|ri|solar|material-symbols'
const UNBUNDLED_ICON_LITERAL_RE = new RegExp(
  `(?<![-\\w])(?:i-(?:${UNBUNDLED_ICON_SETS})-|(?:${UNBUNDLED_ICON_SETS}):(?=[a-z0-9]))`,
)

function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1')
}

function extractTagBlock(source: string, marker: string, endTag: string): string {
  const start = source.indexOf(marker)
  expect(start, `未找到片段标记：${marker}`).toBeGreaterThan(-1)
  const end = source.indexOf(endTag, start)
  expect(end, `未找到结束标记：${endTag}`).toBeGreaterThan(start)
  return source.slice(start, end + endTag.length)
}

function hasAnyFormTag(root: AstNode | undefined): boolean {
  if (!root) return false
  if (root.tag && FORM_TAGS.has(root.tag.toLowerCase())) return true
  return (root.children ?? []).some((child) => hasAnyFormTag(child))
}

function extractUnmountHookBodies(source: string): string[] {
  const { descriptor } = parse(source)
  const script = descriptor.scriptSetup?.content ?? descriptor.script?.content ?? ''
  const sf = ts.createSourceFile('component.ts', script, ts.ScriptTarget.Latest, true)
  const bodies: string[] = []

  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'onBeforeUnmount' &&
      node.arguments[0]
    ) {
      bodies.push(node.arguments[0].getText(sf))
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return bodies
}

describe('前端不可妥协安全与图标打包红线', () => {
  it('签发与轮换访问密钥的一次性明文弹窗禁止误关', () => {
    const issuedModal = extractTagBlock(issueKeyModal, ':open="issued !== null"', '</UModal>')
    expect(issuedModal).toContain(':dismissible="false"')
    expect(issuedModal).toContain(':close="false"')

    const rotatedModal = extractTagBlock(
      keysSettings,
      ':open="rotatedSecret !== null"',
      '</UModal>',
    )
    expect(rotatedModal).toContain(':dismissible="false"')
    expect(rotatedModal).toContain(':close="false"')
  })

  it('浏览器授权审批按钮不在表单内（含祖先与 UForm），防止误回车签发密钥', () => {
    const ast = parse(authorizePage).descriptor.template?.ast as AstNode | undefined
    expect(ast).toBeDefined()

    let reviewFound = false
    let reviewInsideForm = false
    let reviewContainsForm = false
    let hasApproveClick = false
    let hasDenyClick = false

    const walk = (node: AstNode, insideForm: boolean, insideReview: boolean) => {
      const isForm = Boolean(node.tag && FORM_TAGS.has(node.tag.toLowerCase()))
      const isReviewNode = (node.props ?? []).some(
        (prop) =>
          prop.type === 7 &&
          (prop.name === 'if' || prop.name === 'else-if') &&
          Boolean(prop.exp?.content?.includes("'review'")),
      )
      const nextReview = insideReview || isReviewNode
      if (isReviewNode) {
        reviewFound = true
        if (insideForm) reviewInsideForm = true
      }
      if (nextReview && isForm) reviewContainsForm = true
      if (nextReview) {
        for (const prop of node.props ?? []) {
          if (prop.type === 7 && prop.name === 'on' && prop.arg?.content === 'click') {
            const exp = prop.exp?.content ?? ''
            if (/\bapprove\b/.test(exp)) hasApproveClick = true
            if (/\bdeny\b/.test(exp)) hasDenyClick = true
          }
        }
      }
      for (const child of node.children ?? []) {
        walk(child, insideForm || isForm, nextReview)
      }
    }

    walk(ast!, false, false)
    expect(reviewFound, '未找到 AuthorizePage review 分支').toBe(true)
    expect(reviewInsideForm, 'review 分支不得包裹在表单内').toBe(false)
    expect(reviewContainsForm, 'review 分支内部不得包含 form 或 UForm').toBe(false)
    expect(hasApproveClick).toBe(true)
    expect(hasDenyClick).toBe(true)
  })

  it('不可逆确认弹窗不使用表单，凭据明文组件禁用查询缓存并在卸载时主动清空本地状态', () => {
    const modalAst = parse(consequenceModal).descriptor.template?.ast as AstNode | undefined
    expect(modalAst).toBeDefined()
    expect(hasAnyFormTag(modalAst)).toBe(false)

    const queryCacheRe = /\b(?:useQuery|fetchQuery|ensureQueryData|setQueryData)\b/
    for (const [name, src, cleanupCall] of [
      ['CredentialWorkbench.vue', credentialWorkbench, 'clearLocalSecrets('],
      ['CredentialEditForm.vue', credentialEditForm, 'clearSensitiveValues('],
      ['CredentialCreateForm.vue', credentialCreateForm, 'clearSensitiveValues('],
    ] as const) {
      expect(src, `${name} 不应使用 TanStack Query 缓存`).not.toMatch(queryCacheRe)
      const unmountBodies = extractUnmountHookBodies(src)
      expect(
        unmountBodies.some((body) => stripComments(body).includes(cleanupCall)),
        `${name} 应在 onBeforeUnmount 中调用 ${cleanupCall}`,
      ).toBe(true)
    }

    const entries = Object.entries(appSources).filter(
      ([path]) => !path.includes('__tests__') && !path.endsWith('.d.ts'),
    )
    expect(entries.length).toBeGreaterThan(30)

    const unexpectedRevealCalls: string[] = []
    for (const [path, source] of entries) {
      if (path.endsWith('/api/endpoints.ts') || path.endsWith('/CredentialWorkbench.vue')) continue
      if (/\brevealCredential\b/.test(stripComments(source))) unexpectedRevealCalls.push(path)
    }
    expect(unexpectedRevealCalls).toEqual([])
  })

  it('界面引用的全部 icons.* 均已在 icons.ts 注册，且不直接写死未打包的图标名', () => {
    const registered = new Set(Object.keys(icons))
    const missing: string[] = []
    const rawIconLiterals: string[] = []
    const entries = Object.entries(appSources).filter(
      ([path]) => !path.includes('__tests__') && !path.endsWith('/icons.ts'),
    )
    expect(entries.length).toBeGreaterThan(30)

    for (const [path, source] of entries) {
      const code = stripComments(source)
      for (const m of code.matchAll(/\bicons\.([a-zA-Z0-9_]+)/g)) {
        if (!registered.has(m[1]!)) missing.push(`${path}: icons.${m[1]}`)
      }
      if (UNBUNDLED_ICON_LITERAL_RE.test(code)) rawIconLiterals.push(path)
    }
    expect(missing).toEqual([])
    expect(rawIconLiterals).toEqual([])
  })
})
