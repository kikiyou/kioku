import {
  BOOT_MODES,
  CHANGE_SUMMARY_MAX,
  checkCaptureIntegrity,
  DEFAULT_LOCALE,
  DISCLOSURE_MAX,
  DREAM_KINDS,
  DREAM_SECRET_WARNING_LABEL_MAX,
  DREAM_SECRET_WARNING_LOCATION_MAX,
  DREAM_SECRET_WARNINGS_MAX,
  ENTRY_CONTENT_MAX,
  ENTRY_SUMMARY_MAX,
  ENTRY_TITLE_MAX,
  ENTRY_TITLE_NEW_MAX,
  extractMarkdownOutline,
  findSecretMatches,
  localizeContractMessage,
  locateMarkdownOffset,
  normalizeShortId,
  normalizeSlugList,
  parseEpisodeSignals,
  sanitizeLinkRelation,
  SCENE_TAGS_MAX,
  SceneSlug,
  TOPICS_MAX,
  TopicTag,
  type ArchivedHistoryNote,
  type BootMode,
  type DreamSecretWarning,
  type DreamSuggestionKind,
  type EntryKind,
  type Locale,
  type ProposedLinkItem,
  type ProposedSectionPatch,
} from '@kioku/contracts'

import { t } from '../i18n'
import type { ChatMessage } from '../models/client'
import { clipChars, inlineText } from '../recall/text'
import { extractLlmJsonObject, sanitizeLlmPlainText, sanitizeValidatedSlugArray } from './llmJson'

export interface DreamPromptItem {
  id: string
  shortId: string
  kind: EntryKind
  title: string
  summary?: string | null | undefined
  content: string
  disclosure: string | null
  bootMode?: BootMode | undefined
  envs: string[]
  realms: string[]
  projects: string[]
  runtimes: string[]
  topics: string[]
  deviceKey?: string | null | undefined
  version: number
  verifiedAt?: string | null | undefined
  updatedAt: string
  truncated: boolean
  outboundShortIds?: string[] | undefined
  outline?: string | undefined
}

export interface ReconcileSourceItem {
  shortId: string
  title: string
  summary?: string | null | undefined
  content: string
  lastChangeSummary?: string | null | undefined
  envs: string[]
  realms: string[]
  projects: string[]
  runtimes: string[]
  topics: string[]
  deviceKey?: string | null | undefined
  verifiedAt?: string | null | undefined
  updatedAt: string
}

export interface ReconcileCandidateItem {
  shortId: string
  title: string
  summary?: string | null | undefined
  content: string
  envs: string[]
  realms: string[]
  projects: string[]
  runtimes: string[]
  topics: string[]
  deviceKey?: string | null | undefined
  verifiedAt?: string | null | undefined
  updatedAt: string
  relationHint?: string | undefined
}

export interface ReconcileConflictHit {
  targetShortId: string
  sectionHeading: string | null
  conflictReason: string
}

export type ReconcileLocateParseResult =
  { status: 'ok'; conflicts: ReconcileConflictHit[] } | { status: 'invalid'; reason: string }

export interface ReconcilePatchProposal {
  oldText: string
  newText: string
  proposedSummary: string | null
  changeSummary: string
  reason: string
}

export type ReconcilePatchParseResult =
  | { status: 'patch'; patch: ReconcilePatchProposal }
  | { status: 'not_needed' }
  | { status: 'invalid'; reason: string }

export interface BrokenLinkHint {
  targetShortId: string
  status: 'missing' | 'deleted'
  targetTitle: string | null
}

export interface HabitDistillProvenance {
  realms: string[]
  episodeCount: number
  distinctSessions: number
  projects: string[]
  devices: string[]
  dateRange: string | null
}

export interface ParsedDreamProposal {
  kind: DreamSuggestionKind
  entryIds: string[]
  keepId: string | null
  proposedTitle: string | null
  proposedSummary: string | null
  proposedContent: string | null
  proposedDisclosure: string | null
  proposedChangeSummary: string | null
  archivedNotes: ArchivedHistoryNote[] | null
  proposedTopics: string[] | null
  proposedEnvs: string[] | null
  proposedRealms: string[] | null
  proposedProjects: string[] | null
  proposedRuntimes: string[] | null
  proposedLinks: ProposedLinkItem[] | null
  proposedBootMode: BootMode | null
  proposedPatch?: ProposedSectionPatch | null | undefined
  secretWarnings?: DreamSecretWarning[] | null | undefined
  actionDiscriminator?: string | undefined
  priority?: number | undefined
  reason: string
}

const DREAM_KIND_SET: ReadonlySet<string> = new Set(DREAM_KINDS)
const BOOT_MODE_SET: ReadonlySet<string> = new Set(BOOT_MODES)
const MAX_REASON_CHARS = 300
const MAX_ARCHIVED_NOTES = 20
const MAX_PROPOSED_LINKS = 6

export function sameRealms(a: readonly string[], b: readonly string[]): boolean {
  const left = normalizeSlugList(a)
  const right = normalizeSlugList(b)
  return left.length === right.length && left.every((v, i) => v === right[i])
}

// 场域流向守卫：donor（提供事实/被引用目标）的可见范围必须覆盖 recipient（被写入/被追加双链记忆），禁止窄场域信息渗入更宽或通用记忆
export function canFlowRealmInto(
  recipientRealms: readonly string[],
  donorRealms: readonly string[],
): boolean {
  const donor = normalizeSlugList(donorRealms)
  if (!donor.length) return true
  const recipient = normalizeSlugList(recipientRealms)
  if (!recipient.length) return false
  const donorSet = new Set(donor)
  return recipient.every((r) => donorSet.has(r))
}

function formatSemanticTimeLabel(
  verifiedAt: string | null | undefined,
  updatedAt: string,
  locale: Locale = DEFAULT_LOCALE,
): string {
  return verifiedAt
    ? t(locale, 'agent.prompt.semanticVerified', { date: verifiedAt.slice(0, 10) })
    : t(locale, 'agent.prompt.semanticUpdated', { date: updatedAt.slice(0, 10) })
}

function formatSceneTags(item: {
  bootMode?: BootMode | undefined
  projects: readonly string[]
  envs: readonly string[]
  deviceKey?: string | null | undefined
  realms: readonly string[]
  runtimes: readonly string[]
  topics: readonly string[]
}): string[] {
  const tags: string[] = []
  if (item.bootMode && item.bootMode !== 'none') tags.push(`boot=${item.bootMode}`)
  if (item.projects.length) tags.push(`project=${item.projects.join(',')}`)
  if (item.envs.length) tags.push(`env=${item.envs.join(',')}`)
  const deviceKey = item.deviceKey?.trim()
  if (deviceKey) tags.push(`device=${deviceKey}`)
  if (item.realms.length) tags.push(`realm=${item.realms.join(',')}`)
  if (item.runtimes.length) tags.push(`runtime=${item.runtimes.join(',')}`)
  if (item.topics.length) tags.push(`topic=${item.topics.join(',')}`)
  return tags
}

function formatItem(
  item: DreamPromptItem,
  compact = false,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const tags = formatSceneTags(item)
  const timeLabel = formatSemanticTimeLabel(item.verifiedAt, item.updatedAt, locale)
  const trunc = item.truncated ? t(locale, 'agent.prompt.itemTruncatedSuffix') : ''
  const chars = t(locale, 'agent.prompt.itemChars', { chars: item.content.length })
  const head = `[${item.shortId}] (${item.kind}${trunc}, ${chars}) ${item.title} | ${timeLabel}${tags.length ? ` | ${tags.join(' ')}` : ''}`
  const sum = item.summary
    ? `\n${t(locale, 'agent.prompt.itemSummary', { text: item.summary })}`
    : ''
  const semiSep = t(locale, 'agent.dream.semiSep')
  let disc = ''
  if (item.disclosure) {
    if (item.kind === 'episode') {
      const signals = parseEpisodeSignals(item.disclosure)
      if (signals.directives.length || signals.facts.length) {
        if (signals.directives.length) {
          disc += `\n${t(locale, 'agent.prompt.itemDirectives', { text: signals.directives.join(semiSep) })}`
        }
        if (signals.facts.length) {
          disc += `\n${t(locale, 'agent.prompt.itemFacts', { text: signals.facts.join(semiSep) })}`
        }
      } else {
        disc = `\n${t(locale, 'agent.prompt.itemDisclosure', { text: item.disclosure })}`
      }
    } else {
      disc = `\n${t(locale, 'agent.prompt.itemDisclosure', { text: item.disclosure })}`
    }
  }
  const outbound = item.outboundShortIds?.length
    ? `\n${t(locale, 'agent.prompt.itemOutbound', { ids: item.outboundShortIds.join(', ') })}`
    : ''
  if (compact) {
    const preview = item.summary?.trim()
      ? ''
      : `\n${t(locale, 'agent.prompt.itemExcerpt', { text: clipChars(inlineText(item.content), 220) })}`
    return `${head}${sum}${disc}${preview}`
  }
  const body = item.outline
    ? t(locale, 'agent.prompt.itemOutlineHeader', { outline: item.outline })
    : item.content
  return `${head}${sum}${disc}${outbound}\n${body}`
}

export function buildOutlineSummary(content: string, locale: Locale = DEFAULT_LOCALE): string {
  const sections = extractMarkdownOutline(content)
  if (!sections.length) return clipChars(content, 1_500)
  return sections
    .slice(0, 24)
    .map((s) =>
      s.preview
        ? t(locale, 'agent.prompt.outlineLineWithPreview', {
            heading: s.heading,
            chars: s.charCount,
            preview: s.preview,
          })
        : t(locale, 'agent.prompt.outlineLine', { heading: s.heading, chars: s.charCount }),
    )
    .join('\n')
}

export function buildDreamMessages(
  changed: readonly DreamPromptItem[],
  neighbors: readonly DreamPromptItem[],
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const sections: string[] = [
    t(locale, 'agent.prompt.dreamChangedHeading'),
    ...changed.map((i) => formatItem(i, false, locale)),
  ]
  if (neighbors.length) {
    sections.push(
      '',
      t(locale, 'agent.prompt.dreamNeighborsHeading'),
      ...neighbors.map((i) => formatItem(i, false, locale)),
    )
  }
  return [
    { role: 'system', content: t(locale, 'agent.prompt.dreamSystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

export function buildClusterAuditMessages(
  cluster: readonly DreamPromptItem[],
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const sections = [
    t(locale, 'agent.prompt.clusterAuditHeading', { count: cluster.length }),
    ...cluster.map((item) => formatItem(item, false, locale)),
  ]
  return [
    { role: 'system', content: t(locale, 'agent.prompt.clusterAuditSystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

export function buildLinkAuditMessages(
  seed: DreamPromptItem,
  candidates: readonly DreamPromptItem[],
  brokenLinks: readonly BrokenLinkHint[] = [],
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const sections = [t(locale, 'agent.prompt.linkAuditCoreHeading'), formatItem(seed, false, locale)]
  if (brokenLinks.length) {
    sections.push(
      '',
      t(locale, 'agent.prompt.linkAuditBrokenHeading'),
      ...brokenLinks.map((b) =>
        b.status === 'deleted'
          ? t(locale, 'agent.prompt.linkAuditBrokenDeleted', {
              shortId: b.targetShortId,
              title: b.targetTitle ?? '',
            })
          : t(locale, 'agent.prompt.linkAuditBrokenMissing', { shortId: b.targetShortId }),
      ),
    )
  }
  sections.push(
    '',
    t(locale, 'agent.prompt.linkAuditCandidatesHeading'),
    ...candidates.map((cand) => formatItem(cand, true, locale)),
  )
  return [
    { role: 'system', content: t(locale, 'agent.prompt.linkAuditSystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

export function buildEpisodeReconcileMessages(
  episode: DreamPromptItem,
  targets: readonly DreamPromptItem[],
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const sections = [
    t(locale, 'agent.prompt.episodeReconcileEpisodeHeading'),
    formatItem(episode, false, locale),
  ]
  if (targets.length) {
    sections.push(
      '',
      t(locale, 'agent.prompt.episodeReconcileTargetsHeading'),
      ...targets.map((item) => formatItem(item, false, locale)),
    )
  }
  return [
    { role: 'system', content: t(locale, 'agent.prompt.episodeReconcileSystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

export function buildHabitDistillMessages(
  episodes: readonly DreamPromptItem[],
  targets: readonly DreamPromptItem[],
  provenance: HabitDistillProvenance,
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const listSep = t(locale, 'agent.dream.listSep')
  const statLines = [
    t(locale, 'agent.prompt.habitStatRealms', {
      realms: provenance.realms.length
        ? provenance.realms.join(listSep)
        : t(locale, 'agent.prompt.habitStatRealmsGlobal'),
    }),
    t(locale, 'agent.prompt.habitStatEpisodes', {
      count: provenance.episodeCount,
      sessions: provenance.distinctSessions,
    }),
    t(locale, 'agent.prompt.habitStatProjects', {
      projects: provenance.projects.length
        ? provenance.projects.join(listSep)
        : t(locale, 'agent.prompt.habitStatProjectsNone'),
    }),
  ]
  if (provenance.devices.length) {
    statLines.push(
      t(locale, 'agent.prompt.habitStatDevices', { devices: provenance.devices.join(listSep) }),
    )
  }
  if (provenance.dateRange) {
    statLines.push(t(locale, 'agent.prompt.habitStatDateRange', { range: provenance.dateRange }))
  }

  const sections = [
    t(locale, 'agent.prompt.habitStatsHeading'),
    statLines.join('\n'),
    '',
    t(locale, 'agent.prompt.habitEpisodesHeading'),
    ...episodes.map((ep) => formatItem(ep, false, locale)),
  ]
  if (targets.length) {
    sections.push(
      '',
      t(locale, 'agent.prompt.habitTargetsHeading'),
      ...targets.map((item) => formatItem(item, false, locale)),
    )
  }
  return [
    { role: 'system', content: t(locale, 'agent.prompt.habitDistillSystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

export function buildBootAuditMessages(
  pinnedItems: readonly DreamPromptItem[],
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const sections = [
    t(locale, 'agent.prompt.bootAuditHeading', { count: pinnedItems.length }),
    ...pinnedItems.map((item) => formatItem(item, false, locale)),
  ]
  return [
    { role: 'system', content: t(locale, 'agent.prompt.bootAuditSystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

export function buildTidyMessages(
  item: DreamPromptItem,
  frequentTopics: readonly string[] = [],
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const sections: string[] = []
  if (frequentTopics.length) {
    sections.push(
      t(locale, 'agent.prompt.tidyTopicsHeading', {
        topics: frequentTopics.join(t(locale, 'agent.dream.listSep')),
      }),
    )
  }
  sections.push(t(locale, 'agent.prompt.tidyTargetHeading'), formatItem(item, false, locale))
  return [
    { role: 'system', content: t(locale, 'agent.prompt.tidySystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

// 仅用于 realms（严格 fail-closed：空数组一律视为未提供，绝不放宽场域边界）
function asNonEmptyStringArray(value: unknown): string[] | null {
  return sanitizeValidatedSlugArray(value, SceneSlug, { max: SCENE_TAGS_MAX, emptyMode: 'null' })
}

// 区分省略（null，沿用原值/回退）与显式空数组（[]，模型主动建议放宽或清空该维度）
function asOptionalSlugArray(value: unknown): string[] | null {
  return sanitizeValidatedSlugArray(value, SceneSlug, {
    max: SCENE_TAGS_MAX,
    emptyMode: 'allow_empty_only',
  })
}

// 主题标签始终要求非空覆盖，防止模型在 update 等提案中输出占位 topics: [] 意外清空原有标签
function asNonEmptyTopicArray(value: unknown): string[] | null {
  return sanitizeValidatedSlugArray(value, TopicTag, { max: TOPICS_MAX, emptyMode: 'null' })
}

function sameSlugList(a: readonly string[], b: readonly string[]): boolean {
  const left = normalizeSlugList(a)
  const right = normalizeSlugList(b)
  return left.length === right.length && left.every((v, i) => v === right[i])
}

// 组装单轮干净修复提示词，避免多轮透传缺失 reasoning_content 导致部分推理模型网关报 400
export function buildSemanticRepairMessages(
  originalMessages: readonly ChatMessage[],
  errorFeedback: string,
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const systemMsg = originalMessages.find((m) => m.role === 'system')
  const userParts = originalMessages.filter((m) => m.role === 'user').map((m) => m.content)
  const combinedUser = [
    ...userParts,
    '',
    t(locale, 'agent.prompt.semanticRepairHeading'),
    errorFeedback,
  ].join('\n')
  return [...(systemMsg ? [systemMsg] : []), { role: 'user', content: combinedUser }]
}

export function buildTidyRepairHint(
  evaluated: {
    reason: string
    missingLinks?: string[] | undefined
  },
  locale: Locale = DEFAULT_LOCALE,
): string {
  const missing = [...(evaluated.missingLinks ?? [])]
  if (missing.length) {
    return t(locale, 'agent.prompt.repairTidyMissingRefsFeedback', {
      refs: missing.join(t(locale, 'agent.dream.listSep')),
    })
  }
  return t(locale, 'agent.prompt.repairTidyInvalidFeedback', { reason: evaluated.reason })
}

function normalizeOccurredAt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return `${trimmed}T00:00:00Z`
  const ts = Date.parse(trimmed)
  return Number.isNaN(ts) ? null : new Date(ts).toISOString()
}

// 贪婪匹配 authority 中最后一个 @，避免密码自身含 @ 时泄露后半段
const URI_AUTH_REDACT_RE = /([a-z][a-z0-9+.-]*:\/\/)[^/\s]+@/gi
const PEM_CLOSED_REDACT_RE =
  /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]{0,32}PRIVATE KEY-----/gi
const PEM_UNCLOSED_REDACT_RE =
  /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----(?:\s+[A-Za-z0-9+/=]{6,})*/gi
const BARE_JWT_REDACT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{12,}\b/g
const HEX_SECRET_REDACT_RE = /\b[0-9a-fA-F]{16,}\b/g
const BASE64_SECRET_REDACT_RE =
  /\b(?=[A-Za-z0-9+/_-]*[A-Za-z])(?=[A-Za-z0-9+/_-]*[0-9])[A-Za-z0-9+/_-]{16,}={0,2}\b/g
const ASSIGN_PAIR_RE = /^([A-Za-z_][A-Za-z0-9_.-]{0,24})=(.+)$/
const SECRET_LIKE_META_TOKEN_RE =
  /^(?:(?=.*[A-Za-z])(?=.*[0-9])(?=.*[^A-Za-z0-9\u4e00-\u9fff]).{6,}|(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,}|(?=.*[*!@#$%^&":])(?=.*[A-Za-z0-9]).{6,}|[A-Za-z0-9+/=_-]{20,})$/
const REDACTED_ONLY_RE = /^(?:\*+|\s|[:：,，;；\-—·()（）[\]【】])+$/
const DET_SECRET_HEADING_MAX = 56

// 净化模型产出的非正文单行文本：移除控制字符，保证落库后可安全通过契约校验
function sanitizeDreamPlainField(raw: unknown, maxChars: number): string {
  return sanitizeLlmPlainText(raw, maxChars, { stripAngles: true }) ?? ''
}

function redactSecretLikeToken(token: string): string {
  if (!token || token === '***') return token
  const assign = ASSIGN_PAIR_RE.exec(token)
  if (assign) {
    return `${assign[1]}=***`
  }
  if (SECRET_LIKE_META_TOKEN_RE.test(token)) {
    return '***'
  }
  return token
}

function redactMatchedSecrets(text: string): string {
  if (!text) return ''
  let out = text.replace(PEM_CLOSED_REDACT_RE, '***').replace(PEM_UNCLOSED_REDACT_RE, '***')
  const hits = findSecretMatches(out)
  if (hits.length) {
    const chunks: string[] = []
    let cursor = 0
    for (const hit of hits) {
      chunks.push(out.slice(cursor, hit.start))
      chunks.push('***')
      cursor = hit.end
    }
    chunks.push(out.slice(cursor))
    out = chunks.join('')
  }
  out = out
    .replace(URI_AUTH_REDACT_RE, '$1***@')
    .replace(BARE_JWT_REDACT_RE, '***')
    .replace(HEX_SECRET_REDACT_RE, '***')
    .replace(BASE64_SECRET_REDACT_RE, '***')

  return out.replace(/[^\s\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g, redactSecretLikeToken)
}

function cleanSecretMetaText(raw: unknown, maxChars: number): string | undefined {
  const plain = sanitizeDreamPlainField(raw, maxChars * 2)
  if (!plain) return undefined
  const cleaned = clipChars(redactMatchedSecrets(plain), maxChars).trim()
  if (!cleaned || REDACTED_ONLY_RE.test(cleaned)) return undefined
  return cleaned
}

// 严格清洗整理阶段产出的疑似明文位置告警，零前缀脱敏防模型违规将明文塞进类型或位置字段
export function parseSecretWarnings(raw: unknown): DreamSecretWarning[] {
  if (!Array.isArray(raw)) return []
  const warnings: DreamSecretWarning[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (warnings.length >= DREAM_SECRET_WARNINGS_MAX) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const label = cleanSecretMetaText(rec.label, DREAM_SECRET_WARNING_LABEL_MAX)
    if (!label) continue
    const location = cleanSecretMetaText(
      rec.location ?? rec.section,
      DREAM_SECRET_WARNING_LOCATION_MAX,
    )
    const key = `${label.toLowerCase()}\0${(location ?? '').toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    warnings.push(location ? { label, location } : { label })
  }
  return warnings
}

export function buildDeterministicSecretWarnings(
  content: string,
  locale: Locale = DEFAULT_LOCALE,
): DreamSecretWarning[] {
  const matches = findSecretMatches(content)
  if (!matches.length) return []
  return parseSecretWarnings(
    matches.map((m) => {
      const loc = locateMarkdownOffset(content, m.start)
      const location = loc.heading
        ? t(locale, 'agent.dream.detSecretLocationSectionLine', {
            heading: clipChars(loc.heading, DET_SECRET_HEADING_MAX),
            line: loc.line,
          })
        : t(locale, 'agent.dream.detSecretLocationLine', { line: loc.line })
      return {
        label: t(locale, 'agent.dream.detSuspectedSecret', {
          label: localizeContractMessage(m.label, locale),
        }),
        location,
      }
    }),
  )
}

function parseArchivedNotes(raw: unknown): ArchivedHistoryNote[] {
  if (!Array.isArray(raw)) return []
  const notes: ArchivedHistoryNote[] = []
  for (const item of raw) {
    if (notes.length >= MAX_ARCHIVED_NOTES) break
    if (typeof item === 'string') {
      const cleaned = sanitizeDreamPlainField(item, CHANGE_SUMMARY_MAX)
      if (cleaned) notes.push({ occurredAt: null, note: cleaned })
      continue
    }
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const text = sanitizeDreamPlainField(rec.note, CHANGE_SUMMARY_MAX)
    if (!text) continue
    notes.push({
      occurredAt: normalizeOccurredAt(rec.occurred_at ?? rec.occurredAt),
      note: text,
    })
  }
  return notes
}

function parseProposedLinks(
  raw: unknown,
  source: DreamPromptItem,
  catalog: ReadonlyMap<string, DreamPromptItem>,
): ProposedLinkItem[] {
  if (!Array.isArray(raw)) return []
  const existing = new Set((source.outboundShortIds ?? []).map(normalizeShortId))
  const seen = new Set<string>()
  const links: ProposedLinkItem[] = []
  for (const item of raw) {
    if (links.length >= MAX_PROPOSED_LINKS) break
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const rawTarget = rec.target_short_id ?? rec.targetShortId
    if (typeof rawTarget !== 'string') continue
    const targetShortId = normalizeShortId(rawTarget)
    if (!targetShortId || targetShortId === source.shortId || seen.has(targetShortId)) continue
    if (existing.has(targetShortId)) continue
    const targetItem = catalog.get(targetShortId)
    if (!targetItem || targetItem.kind !== 'entry') continue
    // 严格校验场域流向：禁止向通用/宽场域记忆写入指向窄场域记忆的双链与标题
    if (!canFlowRealmInto(source.realms, targetItem.realms)) continue
    seen.add(targetShortId)
    const rawRel = sanitizeLinkRelation(
      sanitizeDreamPlainField(rec.relation, ENTRY_TITLE_MAX),
      targetShortId,
      sanitizeDreamPlainField(targetItem.title, ENTRY_TITLE_MAX),
    )
    const relation = rawRel ? clipChars(rawRel, 64) : null
    const anchorHeading =
      sanitizeDreamPlainField(rec.anchor_heading ?? rec.anchorHeading, 120) || null
    const reason = sanitizeDreamPlainField(rec.reason, 240) || null
    links.push({
      targetShortId,
      targetTitle: clipChars(targetItem.title, 160),
      ...(relation ? { relation } : {}),
      ...(anchorHeading ? { anchorHeading } : {}),
      ...(reason ? { reason } : {}),
    })
  }
  return links
}

export type DreamStandardParseResult =
  { status: 'ok'; proposals: ParsedDreamProposal[] } | { status: 'invalid'; reason: string }

export function evaluateDreamResponse(
  raw: string,
  catalog: ReadonlyMap<string, DreamPromptItem>,
  options: {
    allowedKinds?: ReadonlySet<DreamSuggestionKind> | undefined
    changedShortIds?: ReadonlySet<string> | undefined
    liveShortIds?: ReadonlySet<string> | undefined
    locale?: Locale | undefined
  } = {},
): DreamStandardParseResult {
  const locale = options.locale ?? DEFAULT_LOCALE
  const parsed = extractLlmJsonObject(raw)
  if (!parsed) return { status: 'invalid', reason: t(locale, 'agent.dream.parseInvalidJson') }
  if (!Array.isArray(parsed.suggestions)) {
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseMissingSuggestions') }
  }
  const list = parsed.suggestions
  const normalizedChangedShortIds = options.changedShortIds?.size
    ? new Set([...options.changedShortIds].map(normalizeShortId))
    : null

  const proposals: ParsedDreamProposal[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const blankKind = typeof rec.kind === 'string' && !rec.kind.trim()
    const k = rec.kind === undefined || rec.kind === null || blankKind ? rec.action : rec.kind
    const norm = typeof k === 'string' ? k.trim().toLowerCase() : ''
    const kind = DREAM_KIND_SET.has(norm) ? (norm as DreamSuggestionKind) : null
    if (!kind || kind === 'tidy') continue
    if (options.allowedKinds && !options.allowedKinds.has(kind)) continue

    const reason = sanitizeDreamPlainField(rec.reason, MAX_REASON_CHARS)
    if (!reason) continue

    const rawTargets = Array.isArray(rec.target_short_ids)
      ? rec.target_short_ids.filter((v): v is string => typeof v === 'string')
      : []
    const resolved: DreamPromptItem[] = []
    const seenIds = new Set<string>()
    for (const sid of rawTargets) {
      const hit = catalog.get(sid.trim().toLowerCase())
      if (hit && !seenIds.has(hit.id)) {
        seenIds.add(hit.id)
        resolved.push(hit)
      }
    }
    if (!resolved.length) continue

    const proposedTitle = sanitizeDreamPlainField(rec.title, ENTRY_TITLE_MAX) || null
    const proposedSummary = sanitizeDreamPlainField(rec.summary, ENTRY_SUMMARY_MAX) || null
    const proposedContent =
      typeof rec.content === 'string' && rec.content.trim()
        ? clipChars(rec.content.trim(), ENTRY_CONTENT_MAX)
        : null
    const proposedDisclosure = sanitizeDreamPlainField(rec.disclosure, DISCLOSURE_MAX) || null
    const proposedChangeSummary =
      sanitizeDreamPlainField(rec.change_summary, CHANGE_SUMMARY_MAX) || null

    let proposedLinks: ProposedLinkItem[] | null = null
    let proposedBootMode: BootMode | null = null
    let proposedRealms: string[] | null = asNonEmptyStringArray(rec.realms)
    let actionDiscriminator: string | undefined

    if (kind === 'distill_episode') {
      if (!resolved.every((r) => r.kind === 'episode') || !proposedContent) continue
      // 提炼后的场域必须满足全部源会话摘要的可见流向，严禁把受限场域放宽为通用记忆
      const fallbackRealms = resolved[0]!.realms
      if (proposedRealms && !resolved.every((ep) => canFlowRealmInto(proposedRealms!, ep.realms))) {
        proposedRealms = null
      }
      const effectiveRealms = proposedRealms ?? fallbackRealms
      if (!resolved.every((ep) => canFlowRealmInto(effectiveRealms, ep.realms))) continue
      const rawDistillMode = rec.proposed_boot_mode ?? rec.proposedBootMode ?? rec.boot_mode
      if (typeof rawDistillMode === 'string' && BOOT_MODE_SET.has(rawDistillMode)) {
        proposedBootMode = rawDistillMode === 'none' ? null : (rawDistillMode as BootMode)
      }
    } else if (kind === 'merge_duplicates') {
      if (resolved.length < 2 || !proposedContent) continue
      if (resolved.some((r) => r.kind !== 'entry' || r.truncated)) continue
      const baseRealms = resolved[0]!.realms
      if (resolved.some((r) => !sameRealms(r.realms, baseRealms))) continue
      const disjointNonEmpty = (a: readonly string[], b: readonly string[]) =>
        a.length > 0 && b.length > 0 && !a.some((v) => b.includes(v))
      let hasScopeConflict = false
      for (let i = 0; i < resolved.length && !hasScopeConflict; i++) {
        for (let j = i + 1; j < resolved.length; j++) {
          const a = resolved[i]!
          const b = resolved[j]!
          if (
            disjointNonEmpty(a.envs, b.envs) ||
            disjointNonEmpty(a.projects, b.projects) ||
            disjointNonEmpty(a.runtimes, b.runtimes)
          ) {
            hasScopeConflict = true
            break
          }
        }
      }
      if (hasScopeConflict) continue
      // 合并重复严禁由模型改写场域，始终继承原记忆一致场域
      proposedRealms = null
    } else if (kind === 'mark_stale') {
      if (resolved.length !== 1 || resolved[0]!.kind !== 'entry') continue
      proposedRealms = null
    } else if (kind === 'update') {
      // 禁止对已截断/仅传大纲的记忆整篇覆写，避免丢失截断尾部内容与引用
      if (
        resolved.length !== 1 ||
        resolved[0]!.kind !== 'entry' ||
        resolved[0]!.truncated ||
        !proposedContent
      ) {
        continue
      }
      const integrity = checkCaptureIntegrity(
        resolved[0]!.content,
        proposedContent,
        options.liveShortIds ? { liveShortIds: options.liveShortIds } : undefined,
      )
      if (integrity.missingLinks.length > 0) continue
      const rawSource = rec.source_short_id ?? rec.sourceShortId
      const hasExplicitSource =
        rawSource !== undefined &&
        rawSource !== null &&
        (typeof rawSource !== 'string' || rawSource.trim().length > 0)
      if (hasExplicitSource) {
        if (typeof rawSource !== 'string') continue
        const sourceSid = normalizeShortId(rawSource)
        const sourceItem = catalog.get(sourceSid)
        if (!sourceItem || sourceItem.shortId === resolved[0]!.shortId) continue
        if (!canFlowRealmInto(resolved[0]!.realms, sourceItem.realms)) continue
        actionDiscriminator = `from:${sourceSid}`
      } else if (normalizedChangedShortIds) {
        if (!normalizedChangedShortIds.has(resolved[0]!.shortId)) {
          // 目标为邻居且省略 source_short_id 时 fail-closed：批次内全部变更项的场域均须合法流入目标
          let allChangedCanFlow = true
          for (const changedSid of normalizedChangedShortIds) {
            const changedItem = catalog.get(changedSid)
            if (!changedItem || !canFlowRealmInto(resolved[0]!.realms, changedItem.realms)) {
              allChangedCanFlow = false
              break
            }
          }
          if (!allChangedCanFlow) continue
        } else {
          // 目标在变更批次内且省略 source_short_id 时 fail-closed：同批与邻居中不得混入无法流入目标的更窄或异场域记忆
          let allCatalogCanFlow = true
          for (const otherItem of catalog.values()) {
            if (otherItem.shortId === resolved[0]!.shortId) continue
            if (!canFlowRealmInto(resolved[0]!.realms, otherItem.realms)) {
              allCatalogCanFlow = false
              break
            }
          }
          if (!allCatalogCanFlow) continue
        }
      }
      if (proposedRealms && !canFlowRealmInto(proposedRealms, resolved[0]!.realms)) {
        proposedRealms = null
      }
    } else if (kind === 'link_entries') {
      if (resolved.length !== 1 || resolved[0]!.kind !== 'entry') continue
      const links = parseProposedLinks(rec.links ?? rec.proposed_links, resolved[0]!, catalog)
      if (!links.length) continue
      proposedLinks = links
      proposedRealms = null
      actionDiscriminator = `links:${links
        .map((l) => l.targetShortId)
        .sort()
        .join(',')}`
    } else if (kind === 'adjust_boot_mode') {
      if (resolved.length !== 1 || resolved[0]!.kind !== 'entry') continue
      const rawMode = rec.proposed_boot_mode ?? rec.proposedBootMode ?? rec.boot_mode
      if (typeof rawMode !== 'string' || !BOOT_MODE_SET.has(rawMode)) continue
      const nextMode = rawMode as BootMode
      if (resolved[0]!.bootMode && nextMode === resolved[0]!.bootMode) continue
      proposedBootMode = nextMode
      proposedRealms = null
      actionDiscriminator = `boot:${nextMode}`
    }

    let keepId: string | null = null
    if (kind === 'merge_duplicates') {
      const keepShort =
        typeof rec.keep_short_id === 'string' ? rec.keep_short_id.trim().toLowerCase() : ''
      const keepItem = catalog.get(keepShort)
      keepId = keepItem && seenIds.has(keepItem.id) ? keepItem.id : resolved[0]!.id
    }

    // 仅 distill_episode 允许模型用显式 [] 放宽单会话来源的 envs/projects/runtimes；
    // update 与 merge_duplicates 面向已定型正式记忆，占位 [] 一律视为未改动（null），防止静默泛化为全局
    const parseScopeList = kind === 'distill_episode' ? asOptionalSlugArray : asNonEmptyStringArray
    const allowMetaFields =
      kind === 'distill_episode' || kind === 'merge_duplicates' || kind === 'update'
    const secretWarnings = parseSecretWarnings(rec.secret_warnings ?? rec.secretWarnings)

    proposals.push({
      kind,
      entryIds: resolved.map((r) => r.id),
      keepId,
      proposedTitle,
      proposedSummary,
      proposedContent,
      proposedDisclosure,
      proposedChangeSummary,
      archivedNotes: null,
      proposedTopics: allowMetaFields ? asNonEmptyTopicArray(rec.topics) : null,
      proposedEnvs: allowMetaFields ? parseScopeList(rec.envs) : null,
      proposedRealms: allowMetaFields ? proposedRealms : null,
      proposedProjects: allowMetaFields ? parseScopeList(rec.projects) : null,
      proposedRuntimes: allowMetaFields ? parseScopeList(rec.runtimes) : null,
      proposedLinks,
      proposedBootMode,
      secretWarnings: secretWarnings.length ? secretWarnings : null,
      ...(actionDiscriminator ? { actionDiscriminator } : {}),
      reason,
    })
  }
  return { status: 'ok', proposals }
}

export type TidyParseResult =
  | { status: 'proposal'; proposal: ParsedDreamProposal }
  | { status: 'not_needed' }
  | {
      status: 'invalid'
      reason: string
      missingLinks?: string[] | undefined
    }

export function evaluateTidyResponse(
  raw: string,
  target: DreamPromptItem,
  locale: Locale = DEFAULT_LOCALE,
  options?: { liveShortIds?: ReadonlySet<string> | undefined },
): TidyParseResult {
  const rec = extractLlmJsonObject(raw)
  if (!rec) return { status: 'invalid', reason: t(locale, 'agent.dream.parseInvalidJson') }
  if (rec.needed === false) return { status: 'not_needed' }
  const hasPayloadFields =
    (typeof rec.title === 'string' && rec.title.trim().length > 0) ||
    (typeof rec.summary === 'string' && rec.summary.trim().length > 0) ||
    (typeof rec.content === 'string' && rec.content.trim().length > 0) ||
    Array.isArray(rec.topics) ||
    (typeof rec.disclosure === 'string' && rec.disclosure.trim().length > 0)
  if (typeof rec.needed !== 'boolean' && !hasPayloadFields) {
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseMissingNeeded') }
  }

  const proposedTitle = sanitizeDreamPlainField(rec.title, ENTRY_TITLE_NEW_MAX) || target.title
  const proposedSummary = sanitizeDreamPlainField(rec.summary, ENTRY_SUMMARY_MAX) || null
  const proposedContent =
    typeof rec.content === 'string' && rec.content.trim()
      ? clipChars(rec.content.trim(), ENTRY_CONTENT_MAX)
      : target.content
  const parsedTopics = asNonEmptyTopicArray(rec.topics)
  const proposedTopics =
    parsedTopics !== null && !sameSlugList(parsedTopics, target.topics) ? parsedTopics : null
  const parsedDisclosure = sanitizeDreamPlainField(rec.disclosure, DISCLOSURE_MAX) || null
  const currentDisclosure = target.disclosure?.trim() || null
  const proposedDisclosure =
    parsedDisclosure && parsedDisclosure !== currentDisclosure ? parsedDisclosure : null
  const proposedChangeSummary =
    sanitizeDreamPlainField(rec.change_summary, CHANGE_SUMMARY_MAX) ||
    (proposedContent === target.content
      ? t(locale, 'agent.dream.tidyDefaultChangeMeta')
      : t(locale, 'agent.dream.tidyDefaultChangeFull'))
  const archivedNotes =
    proposedContent === target.content
      ? []
      : parseArchivedNotes(rec.archived_notes ?? rec.archivedNotes)
  const secretWarnings = parseSecretWarnings(rec.secret_warnings ?? rec.secretWarnings)
  const reason =
    sanitizeDreamPlainField(rec.reason, MAX_REASON_CHARS) ||
    t(locale, 'agent.dream.tidyDefaultReason')

  const effectiveSummary = proposedSummary ?? target.summary ?? null
  const unchanged =
    proposedTitle === target.title &&
    proposedContent === target.content &&
    effectiveSummary === (target.summary ?? null) &&
    proposedTopics === null &&
    proposedDisclosure === null
  if (unchanged) return { status: 'not_needed' }

  // 严格完整性守卫：规范精简允许安全压缩历史篇幅，但绝不允许丢失任一既有存活双链
  const integrity = checkCaptureIntegrity(target.content, proposedContent, options)
  if (integrity.missingLinks.length > 0) {
    return {
      status: 'invalid',
      reason: t(locale, 'agent.dream.parseLostRefs'),
      missingLinks: integrity.missingLinks,
    }
  }

  return {
    status: 'proposal',
    proposal: {
      kind: 'tidy',
      entryIds: [target.id],
      keepId: null,
      proposedTitle,
      proposedSummary,
      proposedContent,
      proposedDisclosure,
      proposedChangeSummary,
      archivedNotes: archivedNotes.length ? archivedNotes : null,
      proposedTopics,
      proposedEnvs: null,
      proposedRealms: null,
      proposedProjects: null,
      proposedRuntimes: null,
      proposedLinks: null,
      proposedBootMode: null,
      secretWarnings: secretWarnings.length ? secretWarnings : null,
      reason,
    },
  }
}

const RECONCILE_SOURCE_PREVIEW_CHARS = 2_000
const RECONCILE_CANDIDATE_NO_H2_EXCERPT_CHARS = 400
const RECONCILE_SECTION_HEADING_MAX_CHARS = 200

function formatReconcileSourceBlock(
  source: ReconcileSourceItem,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const tags = formatSceneTags(source)
  const timeLabel = formatSemanticTimeLabel(source.verifiedAt, source.updatedAt, locale)
  const truncated = source.content.length > RECONCILE_SOURCE_PREVIEW_CHARS
  const body = truncated
    ? clipChars(source.content, RECONCILE_SOURCE_PREVIEW_CHARS)
    : source.content
  const truncHint = truncated ? t(locale, 'agent.prompt.reconcileSourceTruncated') : ''
  const lines = [
    `[${source.shortId}] ${source.title}${truncHint} | ${timeLabel}${tags.length ? ` | ${tags.join(' ')}` : ''}`,
  ]
  if (source.lastChangeSummary?.trim()) {
    lines.push(
      t(locale, 'agent.prompt.reconcileLastChange', { text: source.lastChangeSummary.trim() }),
    )
  }
  if (source.summary?.trim()) {
    lines.push(t(locale, 'agent.prompt.itemSummary', { text: source.summary.trim() }))
  }
  lines.push(body)
  return lines.join('\n')
}

function formatReconcileCandidateBlock(
  cand: ReconcileCandidateItem,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const tags = formatSceneTags(cand)
  const timeLabel = formatSemanticTimeLabel(cand.verifiedAt, cand.updatedAt, locale)
  const rel = cand.relationHint ? ` | ${cand.relationHint}` : ''
  const chars = t(locale, 'agent.prompt.itemChars', { chars: cand.content.length })
  const lines = [
    `[${cand.shortId}] ${cand.title} (${chars}) | ${timeLabel}${rel}${tags.length ? ` | ${tags.join(' ')}` : ''}`,
  ]
  if (cand.summary?.trim()) {
    lines.push(t(locale, 'agent.prompt.itemSummary', { text: cand.summary.trim() }))
  }
  const outline = extractMarkdownOutline(cand.content)
  if (outline.length) {
    lines.push(t(locale, 'agent.prompt.reconcileOutlineHeading'))
    for (const sec of outline.slice(0, 24)) {
      lines.push(
        sec.preview
          ? t(locale, 'agent.prompt.outlineLineWithPreview', {
              heading: sec.heading,
              chars: sec.charCount,
              preview: sec.preview,
            })
          : t(locale, 'agent.prompt.outlineLine', { heading: sec.heading, chars: sec.charCount }),
      )
    }
  } else {
    lines.push(
      t(locale, 'agent.prompt.reconcileNoH2Excerpt', {
        excerpt: clipChars(cand.content, RECONCILE_CANDIDATE_NO_H2_EXCERPT_CHARS),
      }),
    )
  }
  return lines.join('\n')
}

export function buildReconcileLocateMessages(
  source: ReconcileSourceItem,
  candidates: readonly ReconcileCandidateItem[],
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const sections = [
    t(locale, 'agent.prompt.reconcileLocateSourceHeading'),
    formatReconcileSourceBlock(source, locale),
    '',
    t(locale, 'agent.prompt.reconcileLocateCandidatesHeading', { count: candidates.length }),
    ...candidates.map((cand) => formatReconcileCandidateBlock(cand, locale)),
  ]
  return [
    { role: 'system', content: t(locale, 'agent.prompt.reconcileLocateSystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

export function parseReconcileLocateResponse(
  raw: string,
  allowedShortIds: ReadonlySet<string>,
  locale: Locale = DEFAULT_LOCALE,
): ReconcileLocateParseResult {
  const parsed = extractLlmJsonObject(raw)
  if (!parsed) return { status: 'invalid', reason: t(locale, 'agent.dream.parseInvalidJson') }
  if (!Array.isArray(parsed.conflicts)) {
    if (
      parsed.conflicts === undefined &&
      Array.isArray(parsed.suggestions) &&
      parsed.suggestions.length === 0
    ) {
      return { status: 'ok', conflicts: [] }
    }
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseMissingConflicts') }
  }

  const allowed = new Set([...allowedShortIds].map(normalizeShortId))
  const seen = new Set<string>()
  const conflicts: ReconcileConflictHit[] = []

  for (const item of parsed.conflicts) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const rawTarget = rec.target_short_id ?? rec.targetShortId
    if (typeof rawTarget !== 'string') continue
    const targetShortId = normalizeShortId(rawTarget)
    if (!targetShortId || !allowed.has(targetShortId) || seen.has(targetShortId)) continue

    const conflictReason = sanitizeDreamPlainField(
      rec.conflict_reason ?? rec.conflictReason ?? rec.reason,
      MAX_REASON_CHARS,
    )
    if (!conflictReason) continue

    const rawHeading = rec.section_heading ?? rec.sectionHeading
    const cleanedHeading =
      typeof rawHeading === 'string'
        ? sanitizeDreamPlainField(
            rawHeading.replace(/^#{1,6}[ \t]+/, ''),
            RECONCILE_SECTION_HEADING_MAX_CHARS,
          ) || null
        : null

    seen.add(targetShortId)
    conflicts.push({
      targetShortId,
      sectionHeading: cleanedHeading,
      conflictReason,
    })
  }

  return { status: 'ok', conflicts }
}

export function buildReconcilePatchMessages(
  source: ReconcileSourceItem,
  target: Pick<
    ReconcileCandidateItem,
    | 'shortId'
    | 'title'
    | 'summary'
    | 'envs'
    | 'realms'
    | 'projects'
    | 'runtimes'
    | 'topics'
    | 'deviceKey'
    | 'verifiedAt'
    | 'updatedAt'
  >,
  sectionHeading: string | null,
  sectionContent: string,
  conflictReason: string,
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const targetTags = formatSceneTags(target)
  const targetTime = formatSemanticTimeLabel(target.verifiedAt, target.updatedAt, locale)
  const targetMetaLines = [
    `[${target.shortId}] ${target.title} | ${targetTime}${targetTags.length ? ` | ${targetTags.join(' ')}` : ''}`,
  ]
  if (target.summary?.trim()) {
    targetMetaLines.push(t(locale, 'agent.prompt.itemSummary', { text: target.summary.trim() }))
  }

  const sectionLabel = sectionHeading
    ? t(locale, 'agent.prompt.reconcilePatchSectionLabel', { heading: sectionHeading })
    : t(locale, 'agent.prompt.reconcilePatchFullLabel')
  const sections = [
    t(locale, 'agent.prompt.reconcilePatchSourceHeading'),
    formatReconcileSourceBlock(source, locale),
    '',
    t(locale, 'agent.prompt.reconcilePatchConflictHeading'),
    conflictReason,
    '',
    t(locale, 'agent.prompt.reconcilePatchTargetMetaHeading'),
    targetMetaLines.join('\n'),
    '',
    t(locale, 'agent.prompt.reconcilePatchTargetBodyHeading', { label: sectionLabel }),
    sectionContent,
  ]
  return [
    { role: 'system', content: t(locale, 'agent.prompt.reconcilePatchSystem') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

export function parseReconcilePatchResponse(
  raw: string,
  locale: Locale = DEFAULT_LOCALE,
): ReconcilePatchParseResult {
  const rec = extractLlmJsonObject(raw)
  if (!rec) return { status: 'invalid', reason: t(locale, 'agent.dream.parseInvalidJson') }
  if (rec.needed === false) return { status: 'not_needed' }

  const oldText =
    typeof rec.old_text === 'string'
      ? rec.old_text
      : typeof rec.oldText === 'string'
        ? rec.oldText
        : ''
  const newText =
    typeof rec.new_text === 'string'
      ? rec.new_text
      : typeof rec.newText === 'string'
        ? rec.newText
        : ''

  if (typeof rec.needed !== 'boolean' && !oldText.trim() && !newText.trim()) {
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseMissingNeeded') }
  }
  if (!oldText.trim())
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseMissingOldText') }
  if (!newText.trim())
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseMissingNewText') }
  if (oldText.replace(/\r\n/g, '\n') === newText.replace(/\r\n/g, '\n')) {
    return { status: 'not_needed' }
  }

  const proposedSummary =
    sanitizeDreamPlainField(rec.proposed_summary ?? rec.proposedSummary, ENTRY_SUMMARY_MAX) || null
  const changeSummary =
    sanitizeDreamPlainField(rec.change_summary ?? rec.changeSummary, CHANGE_SUMMARY_MAX) ||
    t(locale, 'agent.dream.reconcileDefaultChange')
  const reason = sanitizeDreamPlainField(rec.reason, MAX_REASON_CHARS) || changeSummary

  return { status: 'patch', patch: { oldText, newText, proposedSummary, changeSummary, reason } }
}
