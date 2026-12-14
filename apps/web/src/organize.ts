import {
  checkCaptureIntegrity,
  checkMergeCaptureIntegrity,
  DREAM_KINDS,
  effectiveBootMode,
  REVISABLE_DREAM_KINDS,
  type ApplySuggestionRequest,
  type BatchApplySuggestionItem,
  type BatchApplySuggestionsRequest,
  type BatchApplySuggestionsResponse,
  type BootMode,
  type CaptureIntegrity,
  type CapturePatchKind,
  type DreamMode,
  type DreamRunSummary,
  type DreamEntrySnapshot,
  type DreamSuggestionKind,
  type DreamSuggestionSyncState,
  type DreamSuggestionView,
  type EntryDetailResponse,
  type LinkExemptionOptions,
} from '@kioku/contracts'

import { isTitleOnlyTidy } from './diff'
import { t, type WebMessageKey } from './i18n'
import { icons } from './icons'

export const DREAM_SYNC_STATE_TAG_CLASSES: Record<DreamSuggestionSyncState, string> = {
  fresh: '',
  replayable: 'is-info',
  already_satisfied: 'is-ok',
  conflicted: 'is-warn',
  target_deleted: 'is-err',
}

const CAPTURE_PATCH_KIND_KEYS: Record<CapturePatchKind, WebMessageKey> = {
  insert_under_heading: 'memories.capture.patchInsertHeading',
  append: 'memories.capture.patchAppend',
  replace: 'memories.capture.patchReplace',
  create: 'memories.capture.patchCreate',
  noop: 'memories.capture.patchNoop',
}

export const CAPTURE_PATCH_KIND_ICONS: Record<CapturePatchKind, string> = {
  insert_under_heading: icons.listPlus,
  append: icons.listEnd,
  replace: icons.updateDoc,
  create: icons.add,
  noop: icons.check,
}

export const INBOX_FILTER_ORDER: readonly DreamSuggestionKind[] = [
  'merge_duplicates',
  'mark_stale',
  'tidy',
  'distill_episode',
  'adjust_boot_mode',
  'link_entries',
  'update',
]

export function resolveLatestDreamRunMode(
  latestFailureRun: DreamRunSummary | null,
  latestRun: DreamRunSummary | null,
): DreamMode {
  const firstFailedKind = latestFailureRun?.failedItems?.[0]?.kind
  return (
    latestFailureRun?.mode ??
    latestRun?.mode ??
    (firstFailedKind === 'tidy'
      ? 'tidy'
      : firstFailedKind === 'cross_memory'
        ? 'cross_memory'
        : 'standard')
  )
}

export function buildCaptureSectionOptions(headings: readonly string[], endValue: string) {
  return [
    ...headings.map((heading) => ({
      label: t('memories.capture.sectionEndOption', { heading }),
      value: heading,
    })),
    { label: t('memories.capture.docEndOption'), value: endValue },
  ]
}

export function formatCapturePatchBadge(kind: CapturePatchKind, heading: string | null): string {
  const base = t(CAPTURE_PATCH_KIND_KEYS[kind])
  return kind === 'insert_under_heading' && heading ? `${base} · ${heading}` : base
}

export type SuggestionRiskLevel = 'high' | 'medium' | 'safe'

export const BATCH_APPLY_CHUNK_SIZE = 100

const BOOT_MODE_RANK: Record<BootMode, number> = {
  none: 0,
  index: 1,
  full: 2,
}

export function baseEntryOfSuggestion(s: DreamSuggestionView) {
  if (s.keepId) {
    return s.entries.find((e) => e.id === s.keepId) ?? s.entries[0] ?? null
  }
  return s.entries[0] ?? null
}

export function deadLinkOptionsOf(
  deadLinkShortIds?: readonly string[] | null,
): LinkExemptionOptions | undefined {
  return deadLinkShortIds?.length ? { deadShortIds: new Set(deadLinkShortIds) } : undefined
}

export function checkCaptureIntegrityWithDeadLinks(
  before: string,
  after: string,
  deadLinkShortIds?: readonly string[] | null,
): CaptureIntegrity {
  return checkCaptureIntegrity(before, after, deadLinkOptionsOf(deadLinkShortIds))
}

export function formatCaptureIntegrityWarning(check: CaptureIntegrity | null): string | null {
  if (!check || (check.intact && !check.severeShrink)) return null
  const sep = t('memories.capture.listSep')
  const parts: string[] = []
  if (check.missingLinks.length) {
    parts.push(t('memories.capture.missingLinks', { list: check.missingLinks.join(sep) }))
  }
  if (check.severeShrink) parts.push(t('memories.capture.severeShrink'))
  return parts.join(t('memories.capture.warnSep')) || t('memories.capture.integrityFallback')
}

export function checkDetailCaptureIntegrity(
  detail: EntryDetailResponse,
  after: string,
): CaptureIntegrity {
  const liveShortIds = new Set<string>([
    detail.entry.shortId,
    ...detail.outboundLinks.map((l) => l.shortId),
  ])
  return checkCaptureIntegrity(detail.entry.content, after, { liveShortIds })
}

export function computeSuggestionContentIntegrity(
  s: DreamSuggestionView,
  next: string,
  options?: { distillBefore?: string },
): CaptureIntegrity | null {
  const base = baseEntryOfSuggestion(s)
  if (!base) return null
  const linkOptions = deadLinkOptionsOf(s.deadLinkShortIds)
  if (s.kind === 'distill_episode') {
    return checkCaptureIntegrity(options?.distillBefore ?? '', next, linkOptions)
  }
  if (s.kind === 'merge_duplicates' && s.entries.length > 1) {
    return checkMergeCaptureIntegrity(s.entries, base.content, next, linkOptions)
  }
  return checkCaptureIntegrity(base.content, next, linkOptions)
}

export function computeSuggestionIntegrity(s: DreamSuggestionView): CaptureIntegrity | null {
  if (
    s.kind === 'distill_episode' ||
    s.kind === 'mark_stale' ||
    s.kind === 'link_entries' ||
    s.kind === 'adjust_boot_mode'
  ) {
    return null
  }
  if (s.proposedContent === null) return null
  return computeSuggestionContentIntegrity(s, s.proposedContent)
}

export function hasSuggestionIntegrityAlert(s: DreamSuggestionView): boolean {
  const integ = computeSuggestionIntegrity(s)
  if (!integ) return false
  return integ.missingLinks.length > 0 || integ.severeShrink
}

export function hasSecretWarnings(s: DreamSuggestionView): boolean {
  return Boolean(s.secretWarnings?.length)
}

export function isHighRiskSuggestion(s: DreamSuggestionView): boolean {
  return (
    s.kind === 'merge_duplicates' ||
    s.kind === 'mark_stale' ||
    hasSecretWarnings(s) ||
    hasSuggestionIntegrityAlert(s)
  )
}

export function isSafeForBatchSuggestion(s: DreamSuggestionView): boolean {
  if (s.syncState === 'conflicted' || s.syncState === 'target_deleted') return false
  if (s.kind === 'merge_duplicates' || s.kind === 'mark_stale') return false
  if (s.secretWarnings?.length) return false
  if (hasSuggestionIntegrityAlert(s)) return false
  if (s.kind === 'adjust_boot_mode') return true
  if (s.kind === 'link_entries') return Boolean(s.proposedLinks?.length)
  return isTitleOnlyTidy(s)
}

export function suggestionRiskLevel(s: DreamSuggestionView): SuggestionRiskLevel {
  if (isHighRiskSuggestion(s)) return 'high'
  if (isSafeForBatchSuggestion(s)) return 'safe'
  return 'medium'
}

// 合并重复记忆时取保留目标与全部待并入来源中的最高常驻等级，防止编辑态静默降级
export function highestBootModeOfEntries(
  entries: readonly Pick<DreamEntrySnapshot, 'bootMode' | 'isPinned'>[],
): BootMode {
  return entries.reduce<BootMode>((best, entry) => {
    const mode = effectiveBootMode(entry)
    return BOOT_MODE_RANK[mode] > BOOT_MODE_RANK[best] ? mode : best
  }, 'none')
}

export function resolveInitialEditBootMode(s: DreamSuggestionView): BootMode {
  if (s.kind === 'merge_duplicates') {
    return highestBootModeOfEntries(s.entries)
  }
  const base = baseEntryOfSuggestion(s)
  return s.proposedBootMode ?? (base ? effectiveBootMode(base) : 'none')
}

export function latestEntryVersionsOf(s: DreamSuggestionView): number[] | null {
  if (!s.entryIds.length) return null
  const byId = new Map(s.entries.map((entry) => [entry.id, entry]))
  const versions: number[] = []
  for (const id of s.entryIds) {
    const entry = byId.get(id)
    if (!entry || entry.version < 1) return null
    versions.push(entry.version)
  }
  return versions
}

export function hasSuggestionVersionDrift(s: DreamSuggestionView): boolean {
  const latest = latestEntryVersionsOf(s)
  if (latest && latest.length === s.entryVersions.length) {
    return latest.some((ver, idx) => ver !== s.entryVersions[idx])
  }
  return s.syncState === 'conflicted' || s.syncState === 'replayable'
}

export interface SuggestionEditDraft {
  title: string
  summary: string
  content: string
  disclosure: string
  changeSummary: string
  applyArchivedNotes: boolean
  topics: string[]
  envs: string[]
  realms: string[]
  projects: string[]
  runtimes: string[]
  bootMode: BootMode
}

// 按建议同步状态与编辑范围构造手工编辑载荷：漂移重放仅改元信息时不回传过期正文，冲突或改写正文时附带最新基线版本防 409
export function buildEditedSuggestionPayload(
  s: DreamSuggestionView,
  draft: SuggestionEditDraft,
  options: {
    initialContent: string
    revisedEntryVersions?: readonly number[] | null
  },
): ApplySuggestionRequest {
  const normalizedSummary = draft.summary.replace(/[\r\n]+/g, ' ').trim()
  const isRevisable = (REVISABLE_DREAM_KINDS as readonly string[]).includes(s.kind)
  const drifted = hasSuggestionVersionDrift(s)
  const hasRevised = Boolean(options.revisedEntryVersions?.length)
  const contentModified = draft.content !== options.initialContent
  const omitContent =
    drifted &&
    !hasRevised &&
    !contentModified &&
    (s.syncState === 'replayable' || s.kind === 'adjust_boot_mode')

  let expectedEntryVersions: number[] | undefined
  if (!omitContent && isRevisable) {
    if (hasRevised) {
      expectedEntryVersions = [...options.revisedEntryVersions!]
    } else if (drifted) {
      const latest = latestEntryVersionsOf(s)
      if (latest && latest.length === s.entryIds.length) {
        expectedEntryVersions = latest
      }
    }
  }

  return {
    ...(draft.title.trim() ? { title: draft.title.trim() } : {}),
    summary: normalizedSummary || null,
    ...(!omitContent && draft.content.trim() ? { content: draft.content } : {}),
    disclosure: draft.disclosure.trim() || null,
    ...(draft.changeSummary.trim() ? { changeSummary: draft.changeSummary.trim() } : {}),
    ...(s.archivedNotes?.length ? { applyArchivedNotes: draft.applyArchivedNotes } : {}),
    topics: draft.topics,
    envs: draft.envs,
    realms: draft.realms,
    projects: draft.projects,
    runtimes: draft.runtimes,
    bootMode: draft.bootMode,
    isPinned: draft.bootMode !== 'none',
    ...(expectedEntryVersions ? { expectedEntryVersions } : {}),
  }
}

// 为每条建议找出共享同一关联记忆的其他待确认建议，供列表轻标签与审校台快捷切换使用
export function buildRelatedSuggestionsMap(
  items: readonly DreamSuggestionView[],
): Map<string, DreamSuggestionView[]> {
  const byEntryId = new Map<string, DreamSuggestionView[]>()
  for (const item of items) {
    for (const entryId of item.entryIds) {
      let list = byEntryId.get(entryId)
      if (!list) {
        list = []
        byEntryId.set(entryId, list)
      }
      list.push(item)
    }
  }

  const relatedMap = new Map<string, DreamSuggestionView[]>()
  for (const item of items) {
    const seen = new Set<string>([item.id])
    const siblings: DreamSuggestionView[] = []
    for (const entryId of item.entryIds) {
      for (const cand of byEntryId.get(entryId) ?? []) {
        if (seen.has(cand.id)) continue
        seen.add(cand.id)
        siblings.push(cand)
      }
    }
    if (siblings.length > 0) {
      relatedMap.set(item.id, siblings)
    }
  }
  return relatedMap
}

function safeBatchRank(kind: DreamSuggestionKind): number {
  if (kind === 'adjust_boot_mode') return 0
  if (kind === 'tidy' || kind === 'update') return 1
  if (kind === 'link_entries') return 2
  return 3
}

export function orderSafeBatchItems(items: readonly DreamSuggestionView[]): DreamSuggestionView[] {
  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const rankDiff = safeBatchRank(a.item.kind) - safeBatchRank(b.item.kind)
      return rankDiff !== 0 ? rankDiff : a.idx - b.idx
    })
    .map((x) => x.item)
}

export function chunkBatchItems<T>(items: readonly T[], chunkSize = BATCH_APPLY_CHUNK_SIZE): T[][] {
  if (!items.length) return []
  const size = Math.max(1, Math.floor(chunkSize))
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

export function mergeBatchApplyResponses(
  responses: readonly BatchApplySuggestionsResponse[],
): BatchApplySuggestionsResponse {
  const results: BatchApplySuggestionsResponse['results'] = []
  let appliedCount = 0
  let rebasedCount = 0
  let alreadySatisfiedCount = 0
  let failedCount = 0
  for (const res of responses) {
    results.push(...res.results)
    appliedCount += res.appliedCount
    rebasedCount += res.rebasedCount
    alreadySatisfiedCount += res.alreadySatisfiedCount
    failedCount += res.failedCount
  }
  return {
    results,
    appliedCount,
    rebasedCount,
    alreadySatisfiedCount,
    failedCount,
  }
}

export interface ChunkedBatchApplyResult {
  response: BatchApplySuggestionsResponse
  completedChunks: number
  totalChunks: number
  abortedError: unknown | null
  remainingCount: number
}

export async function runChunkedBatchApply(
  items: readonly BatchApplySuggestionItem[],
  submit: (request: BatchApplySuggestionsRequest) => Promise<BatchApplySuggestionsResponse>,
  chunkSize = BATCH_APPLY_CHUNK_SIZE,
): Promise<ChunkedBatchApplyResult> {
  const chunks = chunkBatchItems(items, chunkSize)
  const responses: BatchApplySuggestionsResponse[] = []
  let submittedCount = 0

  for (const chunk of chunks) {
    try {
      const res = await submit({ items: chunk })
      responses.push(res)
      submittedCount += chunk.length
    } catch (err) {
      if (responses.length === 0) {
        throw err
      }
      const remainingCount = items.length - submittedCount
      return {
        response: mergeBatchApplyResponses(responses),
        completedChunks: responses.length,
        totalChunks: chunks.length,
        abortedError: err,
        remainingCount,
      }
    }
  }

  return {
    response: mergeBatchApplyResponses(responses),
    completedChunks: responses.length,
    totalChunks: chunks.length,
    abortedError: null,
    remainingCount: 0,
  }
}

// 构造安全快批载荷：纯标题或概要规范绝不回传旧正文，避免覆盖同批或期间新补的双链
export function buildSafeBatchPayload(s: DreamSuggestionView): ApplySuggestionRequest {
  if (s.kind === 'adjust_boot_mode') return {}
  if (s.kind === 'link_entries') return { proposedLinks: s.proposedLinks ?? [] }
  const base = baseEntryOfSuggestion(s)
  const nextSummary =
    s.proposedSummary !== undefined &&
    s.proposedSummary !== null &&
    s.proposedSummary.trim() !== (base?.summary?.trim() ?? '')
      ? s.proposedSummary.trim() || null
      : undefined
  return {
    ...(s.proposedTitle?.trim() ? { title: s.proposedTitle.trim() } : {}),
    ...(nextSummary !== undefined ? { summary: nextSummary } : {}),
    applyArchivedNotes: false,
    ...(s.proposedChangeSummary?.trim() ? { changeSummary: s.proposedChangeSummary.trim() } : {}),
  }
}

export type InboxKindFilter = 'all' | DreamSuggestionKind
export type InboxScopeFilter = 'all' | 'review' | 'safe'

export function parseInboxKindQuery(raw: unknown): InboxKindFilter {
  if (typeof raw !== 'string') return 'all'
  return (DREAM_KINDS as readonly string[]).includes(raw) ? (raw as DreamSuggestionKind) : 'all'
}

export function parseInboxScopeQuery(raw: unknown): InboxScopeFilter {
  const token = Array.isArray(raw) ? raw[0] : raw
  return token === 'review' || token === 'safe' ? token : 'all'
}

export function parseInboxSearchQuery(raw: unknown): string {
  const token = Array.isArray(raw) ? raw[0] : raw
  return typeof token === 'string' ? token.trim() : ''
}

export function parseInboxIdQuery(raw: unknown): string | null {
  if (Array.isArray(raw)) return typeof raw[0] === 'string' && raw[0].trim() ? raw[0].trim() : null
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

export function findSuggestionIdForEntry(
  items: readonly Pick<DreamSuggestionView, 'id' | 'entries'>[],
  entryShortId: string,
): string | null {
  const target = entryShortId.trim().toLowerCase()
  if (!target) return null
  return (
    items.find((item) => item.entries.some((entry) => entry.shortId.toLowerCase() === target))
      ?.id ?? null
  )
}

export function buildInboxRouteQuery(
  current: Readonly<Record<string, unknown>>,
  next: {
    kind: InboxKindFilter
    scope: InboxScopeFilter
    q: string
    id: string | null
    clearEntry?: boolean
  },
): { changed: boolean; query: Record<string, unknown> } {
  const currentKind = parseInboxKindQuery(current.kind)
  const currentScope = parseInboxScopeQuery(current.scope)
  const currentQ = parseInboxSearchQuery(current.q)
  const currentId = parseInboxIdQuery(current.id)
  const nextScope: InboxScopeFilter = next.kind === 'all' ? next.scope : 'all'
  const nextQ = next.q.trim()
  const hasEntry = Boolean(next.clearEntry && parseInboxIdQuery(current.entry))
  const changed =
    next.kind !== currentKind ||
    nextScope !== currentScope ||
    nextQ !== currentQ ||
    next.id !== currentId ||
    hasEntry
  const query: Record<string, unknown> = { ...current }
  if (next.kind === 'all') delete query.kind
  else query.kind = next.kind
  if (nextScope === 'all') delete query.scope
  else query.scope = nextScope
  if (nextQ) query.q = nextQ
  else delete query.q
  if (next.id) query.id = next.id
  else delete query.id
  if (next.clearEntry) delete query.entry
  return { changed, query }
}

export function countSuggestionsByKind(
  items: readonly Pick<DreamSuggestionView, 'kind'>[],
): Record<InboxKindFilter, number> {
  const counts: Record<InboxKindFilter, number> = {
    all: items.length,
    tidy: 0,
    merge_duplicates: 0,
    link_entries: 0,
    adjust_boot_mode: 0,
    distill_episode: 0,
    mark_stale: 0,
    update: 0,
  }
  for (const item of items) counts[item.kind]++
  return counts
}

export function formatBatchApplyToast(res: BatchApplySuggestionsResponse): {
  title: string
  description?: string
  color: 'success' | 'neutral' | 'warning' | 'error'
} {
  const written = res.appliedCount + res.rebasedCount
  const satisfied = res.alreadySatisfiedCount
  const failed = res.failedCount
  const firstFailedError = res.results.find((item) => item.status === 'failed')?.error

  if (failed === 0) {
    if (written > 0 && satisfied > 0) {
      return {
        title: t('organizeHelper.batchAppliedAndSatisfied', { written, satisfied }),
        color: 'success',
      }
    }
    if (written === 0 && satisfied > 0) {
      return {
        title: t('organizeHelper.batchAllSatisfied', { satisfied }),
        color: 'neutral',
      }
    }
    return {
      title: t('organizeHelper.batchApplied', { written }),
      color: 'success',
    }
  }

  const parts: string[] = []
  if (written > 0) parts.push(t('organizeHelper.batchPartApplied', { count: written }))
  if (satisfied > 0) parts.push(t('organizeHelper.batchPartSatisfied', { count: satisfied }))
  parts.push(t('organizeHelper.batchPartFailed', { count: failed }))
  return {
    title: t('organizeHelper.batchSummary', { parts: parts.join(t('common.clauseSep')) }),
    ...(firstFailedError ? { description: firstFailedError } : {}),
    color: written + satisfied > 0 ? 'warning' : 'error',
  }
}
