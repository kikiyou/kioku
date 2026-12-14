import type { DreamSuggestionView, InboxResponse, MeResponse } from '@kioku/contracts'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, defineComponent, h, nextTick, ssrContextKey } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'

import MemoryInsertPickers from '../components/MemoryInsertPickers.vue'
import { LOGOUT } from '../composables/useLogout'
import { ME_KEY } from '../composables/useSession'
import InboxPage from '../pages/InboxPage.vue'

interface StubNode {
  type: string
  parent: StubNode | null
  children: StubNode[]
  getRootNode: () => StubNode
}

const makeNode = (type: string): StubNode => {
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
  createElement: (tag) => makeNode(tag),
  createText: () => makeNode('#text'),
  createComment: () => makeNode('#comment'),
  setText: () => {},
  setElementText: () => {},
  parentNode: (node) => node.parent,
  nextSibling(node) {
    if (!node.parent) return null
    const idx = node.parent.children.indexOf(node)
    return idx === -1 ? null : (node.parent.children[idx + 1] ?? null)
  },
})

function makeMe(): MeResponse {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    username: 'owner',
    displayName: 'Owner',
    locale: 'zh-CN',
    hasMasterKey: true,
    hasChatModel: true,
    hasEmbeddingModel: true,
    modelOnboardingPending: false,
    features: { credentials: true },
    version: '0.7.0',
  }
}

function makeSuggestion(id: string, shortId: string, title: string): DreamSuggestionView {
  const entryId = `11111111-1111-4111-8111-${id.slice(-12).padStart(12, '0')}`
  return {
    id,
    kind: 'update',
    entryIds: [entryId],
    entryVersions: [2],
    keepId: entryId,
    entries: [
      {
        id: entryId,
        shortId,
        kind: 'entry',
        title,
        summary: `${title}摘要`,
        content: `${title}正文内容`,
        disclosure: null,
        isPinned: false,
        bootMode: 'none',
        envs: [],
        realms: [],
        projects: ['kioku'],
        runtimes: [],
        topics: [],
        verifiedAt: null,
        lastChangeSummary: null,
        version: 2,
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ],
    proposedTitle: null,
    proposedSummary: null,
    proposedContent: `${title}修订内容`,
    proposedDisclosure: null,
    proposedChangeSummary: '补齐细节',
    archivedNotes: null,
    proposedTopics: null,
    proposedEnvs: null,
    proposedRealms: null,
    proposedProjects: null,
    proposedRuntimes: null,
    proposedLinks: null,
    proposedBootMode: null,
    reason: '需要更新细节',
    status: 'pending',
    createdAt: '2026-12-01T08:00:00Z',
    decidedAt: null,
  }
}

function makeInbox(items: DreamSuggestionView[]): InboxResponse {
  return {
    items,
    pendingCount: items.length,
    tidyPendingCount: 0,
    dreamState: {
      enabled: true,
      intervalHours: 24,
      running: false,
      lastRunAt: null,
      lastOutcome: null,
      lastError: null,
      recentRuns: [],
    },
    organizeModel: {
      configured: true,
      providerName: 'OpenAI',
      providerEnabled: true,
      model: 'gpt-4.1',
      label: 'GPT-4.1',
      reasoningEffort: 'default',
    },
  }
}

const cleanups: (() => void)[] = []

async function mountClientComponent(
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
      { path: '/organize', name: 'organize', component: RouteHost },
      { path: '/memories', name: 'memories', component: RouteHost },
      { path: '/credentials', name: 'credentials', component: { render: () => null } },
      { path: '/settings/:tab?', name: 'settings', component: { render: () => null } },
    ],
  })
  await router.push(options.path ?? '/organize')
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
  app.provide(LOGOUT, () => Promise.resolve())
  app.use(router)
  app.use(VueQueryPlugin, { queryClient })
  app.mount(makeNode('root'))
  cleanups.push(() => {
    app.unmount()
    queryClient.clear()
  })
  await nextTick()
  return { router, setupState: setupState! }
}

async function flushRouterAndWatchers() {
  for (let i = 0; i < 20; i++) {
    await nextTick()
    await Promise.resolve()
  }
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('整理页搜索同步与插入选择器焦点回归', () => {
  it('InboxPage 键入搜索过滤切换选中建议时不会清空输入框，且清除筛选不会回弹', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false }),
    })
    const s1 = makeSuggestion('22222222-2222-4222-8222-000000000001', 'm-aaa111', '网关配置规范')
    const s2 = makeSuggestion('22222222-2222-4222-8222-000000000002', 'm-bbb222', '数据库迁移说明')

    const { router, setupState } = await mountClientComponent(InboxPage, {
      path: `/organize?id=${s1.id}`,
      seedQueryCache: (qc) => {
        qc.setQueryData(ME_KEY, makeMe())
        qc.setQueryData(['inbox'], makeInbox([s1, s2]))
      },
    })

    const state = setupState as {
      searchInput: string
      debouncedSearch: string
      selectedId: string | null
      resetFilter: () => Promise<void>
    }

    expect(state.selectedId).toBe(s1.id)

    // 选中 s1 时键入不匹配 s1 的关键字：selectedId 切到 s2 并触发 router.replace，输入框不得被清空
    state.searchInput = '数据库'
    await flushRouterAndWatchers()
    expect(state.selectedId).toBe(s2.id)
    expect(router.currentRoute.value.query.id).toBe(s2.id)
    expect(state.searchInput).toBe('数据库')

    // 200ms 防抖落地后 URL 同步写出 q 与 id
    vi.advanceTimersByTime(220)
    await flushRouterAndWatchers()
    expect(router.currentRoute.value.query.q).toBe('数据库')
    expect(router.currentRoute.value.query.id).toBe(s2.id)

    // 零匹配状态下点击「清除筛选」须立即同步清空防抖值，避免 URL 写回旧 q 造成回弹
    state.searchInput = 'nomatch'
    await nextTick()
    vi.advanceTimersByTime(220)
    await flushRouterAndWatchers()
    expect(state.selectedId).toBeNull()
    expect(router.currentRoute.value.query.q).toBe('nomatch')

    await state.resetFilter()
    await flushRouterAndWatchers()
    expect(state.searchInput).toBe('')
    expect(state.debouncedSearch).toBe('')
    expect(state.selectedId).toBe(s1.id)
    expect(router.currentRoute.value.query.q).toBeUndefined()
    expect(router.currentRoute.value.query.id).toBe(s1.id)
  })

  it('MemoryInsertPickers 仅在选中插入时阻止关闭焦点回跳，Esc 或外部关闭保留默认回焦点', async () => {
    const insertedLinks: string[] = []

    const { setupState } = await mountClientComponent(MemoryInsertPickers, {
      path: '/memories',
      props: {
        onInsertLink: (sid: string) => insertedLinks.push(sid),
      },
    })

    const state = setupState as {
      linkPickerOpen: boolean
      selectLink: (shortId: string) => void
      pickerContentHandlers: {
        onCloseAutoFocus: (event: Event) => void
      }
    }

    const makeEvent = () => {
      let prevented = false
      return {
        get defaultPrevented() {
          return prevented
        },
        preventDefault() {
          prevented = true
        },
      } as unknown as Event
    }

    // 选中双链插入：关闭弹层时应阻止焦点回跳至工具栏按钮
    state.linkPickerOpen = true
    await nextTick()
    state.selectLink('m-234abc')
    const afterLinkPick = makeEvent()
    state.pickerContentHandlers.onCloseAutoFocus(afterLinkPick)
    expect(insertedLinks).toEqual(['m-234abc'])
    expect(afterLinkPick.defaultPrevented).toBe(true)

    // 再次打开并以 Esc / 外部关闭（未点选条目）：不阻止焦点回跳，保留键盘无障碍
    state.linkPickerOpen = true
    await nextTick()
    state.linkPickerOpen = false
    const afterLinkDismiss = makeEvent()
    state.pickerContentHandlers.onCloseAutoFocus(afterLinkDismiss)
    expect(afterLinkDismiss.defaultPrevented).toBe(false)
  })
})
