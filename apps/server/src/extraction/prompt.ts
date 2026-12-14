import {
  DEFAULT_LOCALE,
  ENTRY_TITLE_MAX,
  EPISODE_SIGNAL_ITEM_MAX_CHARS,
  EPISODE_SIGNAL_ITEMS_MAX,
  isShortId,
  normalizeShortId,
  type Locale,
} from '@kioku/contracts'

import { scrubAutoCaptureText } from '../credential/secretScrubber'
import type { Db } from '../db/client'
import { getEnvDefaultLocale, loadInstanceLocale, t } from '../i18n'
import { stripThinkTags, type ChatMessage } from '../models/client'
import { clipChars, clipHeadTail, inlineText, oneLine } from '../recall/text'

export const MAX_TRANSCRIPT_CHARS = 12_000
const MAX_USER_CHARS = 1_000
const MIN_REPLY_CHARS = 300
const MAX_REPLY_CHARS = 600
export const MAX_SUMMARY_CHARS = 800
const MAX_USED_SHORT_IDS = 24
const RECALLED_TITLE_MAX_CHARS = 80

export interface BufferedTurnItem {
  userText: string
  replyText: string
  sessionId?: string | undefined
}

export interface RecalledEntryPromptItem {
  shortId: string
  title: string
}

export interface EpisodePromptContext {
  projectSlug?: string | undefined
  deviceKey?: string | undefined
  deviceName?: string | undefined
  recalledEntries?: readonly RecalledEntryPromptItem[] | undefined
}

export interface RollingEpisodeAnchorPrompt {
  title: string
  summary: string
  facts: readonly string[]
  directives: readonly string[]
}

export interface ParsedEpisodeSummary {
  title: string
  summary: string
  facts: string[]
  directives: string[]
  usedShortIds?: string[]
}

export async function safeLoadInstanceLocale(db: Db): Promise<Locale> {
  return loadInstanceLocale(db).catch(() => getEnvDefaultLocale())
}

function buildContextHeader(context: EpisodePromptContext, locale: Locale): string {
  const headerParts: string[] = []
  const projectSlug = context.projectSlug?.trim() ?? ''
  if (projectSlug) {
    headerParts.push(t(locale, 'agent.prompt.episodeHeaderProject', { slug: projectSlug }))
  }
  const deviceKey = context.deviceKey?.trim() ?? ''
  const deviceName = context.deviceName?.trim() ?? ''
  if (deviceKey && deviceName && deviceName !== deviceKey) {
    headerParts.push(
      t(locale, 'agent.prompt.episodeHeaderDeviceNamed', { key: deviceKey, name: deviceName }),
    )
  } else if (deviceKey) {
    headerParts.push(t(locale, 'agent.prompt.episodeHeaderDevice', { key: deviceKey }))
  } else if (deviceName) {
    headerParts.push(t(locale, 'agent.prompt.episodeHeaderTerminal', { name: deviceName }))
  }
  return headerParts.length ? `${headerParts.join(' · ')}\n\n` : ''
}

function buildRecalledBlock(
  recalledEntries: readonly RecalledEntryPromptItem[] | undefined,
  locale: Locale,
): string {
  if (!recalledEntries?.length) return ''
  const lines = [t(locale, 'agent.prompt.episodeRecalledHeading')]
  for (const item of recalledEntries) {
    const title = clipChars(inlineText(item.title), RECALLED_TITLE_MAX_CHARS)
    lines.push(title ? `- [${item.shortId}] ${title}` : `- [${item.shortId}]`)
  }
  return `${lines.join('\n')}\n\n`
}

function packRecentTurns(
  turns: readonly BufferedTurnItem[],
  budgetChars: number,
  locale: Locale,
): Array<{ sessionId: string; block: string }> {
  interface WindowTurn {
    sessionId: string
    user: string
    rawReply: string
    replyCodePoints: number
    baseCost: number
    minBlock: string
    minBlockCost: number
  }

  // 先按回复保底上限确定可装入的最新轮次窗口，确保高密度长输入下绝不比 300 字方案多丢弃轮次
  const window: WindowTurn[] = []
  let minChars = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!
    const user = clipChars(inlineText(turn.userText), MAX_USER_CHARS)
    const rawReply = inlineText(turn.replyText)
    const replyCodePoints = [...rawReply].length
    const minReply = clipHeadTail(rawReply, MIN_REPLY_CHARS)
    const minBlock = t(locale, 'agent.prompt.episodeTurn', { user, reply: minReply })
    const minBlockCost = minBlock.length + 2
    if (minChars + minBlockCost > budgetChars && window.length > 0) break
    const baseCost = t(locale, 'agent.prompt.episodeTurn', { user, reply: '' }).length + 2
    window.unshift({
      sessionId: turn.sessionId?.trim() ?? '',
      user,
      rawReply,
      replyCodePoints,
      baseCost,
      minBlock,
      minBlockCost,
    })
    minChars += minBlockCost
  }

  if (window.length === 0) return []

  // 将窗口内剩余字符预算均分给需要展开的长回复，在 [MIN_REPLY_CHARS, MAX_REPLY_CHARS] 内自适应放宽
  let fixedChars = 0
  let expandableCount = 0
  for (const item of window) {
    if (item.replyCodePoints <= MIN_REPLY_CHARS) {
      fixedChars += item.minBlockCost
    } else {
      fixedChars += item.baseCost
      expandableCount++
    }
  }

  const replyBudget =
    expandableCount > 0
      ? Math.min(
          MAX_REPLY_CHARS,
          Math.max(MIN_REPLY_CHARS, Math.floor((budgetChars - fixedChars) / expandableCount)),
        )
      : MIN_REPLY_CHARS

  if (replyBudget <= MIN_REPLY_CHARS) {
    return window.map((item) => ({ sessionId: item.sessionId, block: item.minBlock }))
  }

  const expanded: Array<{ sessionId: string; block: string }> = []
  let expandedChars = 0
  for (const item of window) {
    const block =
      item.replyCodePoints <= MIN_REPLY_CHARS
        ? item.minBlock
        : t(locale, 'agent.prompt.episodeTurn', {
            user: item.user,
            reply: clipHeadTail(item.rawReply, replyBudget),
          })
    expandedChars += block.length + 2
    expanded.push({ sessionId: item.sessionId, block })
  }

  // 含非 BMP 字符导致 UTF-16 长度超预算时，回退至已验证不超预算的保底窗口
  if (expandedChars > budgetChars) {
    return window.map((item) => ({ sessionId: item.sessionId, block: item.minBlock }))
  }
  return expanded
}

export function buildEpisodeMessages(
  turns: readonly BufferedTurnItem[],
  context: EpisodePromptContext,
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const header = buildContextHeader(context, locale)
  const recalledBlock = buildRecalledBlock(context.recalledEntries, locale)
  const turnBudget = recalledBlock
    ? Math.max(2_000, MAX_TRANSCRIPT_CHARS - header.length - recalledBlock.length)
    : MAX_TRANSCRIPT_CHARS
  // 按最新轮次优先保留，总长不超过 MAX_TRANSCRIPT_CHARS
  const kept = packRecentTurns(turns, turnBudget, locale)

  // 同桶混入多个 sessionId 时显式标注会话边界，交替出现的同一会话沿用原编号，空白 sessionId 单独标注
  const distinctSessions = new Set(kept.map((item) => item.sessionId).filter(Boolean))
  const blocks: string[] = []
  if (distinctSessions.size > 1) {
    const sessionNumbers = new Map<string, number>()
    let lastSession: string | null = null
    for (const item of kept) {
      if (item.sessionId !== lastSession) {
        lastSession = item.sessionId
        if (!item.sessionId) {
          blocks.push(t(locale, 'agent.prompt.episodeSessionUnknown'))
        } else {
          let num = sessionNumbers.get(item.sessionId)
          if (num === undefined) {
            num = sessionNumbers.size + 1
            sessionNumbers.set(item.sessionId, num)
          }
          blocks.push(t(locale, 'agent.prompt.episodeSessionNum', { num }))
        }
      }
      blocks.push(item.block)
    }
  } else {
    for (const item of kept) blocks.push(item.block)
  }

  const baseSystem = t(locale, 'agent.prompt.episodeSystem')
  const system = recalledBlock
    ? `${baseSystem}\n${t(locale, 'agent.prompt.episodeAttributionRule')}`
    : baseSystem

  return [
    { role: 'system', content: system },
    { role: 'user', content: `${header}${recalledBlock}${blocks.join('\n\n')}` },
  ]
}

// 构造同会话滚动重写提示词：将已有摘要与新增轮次一并交给快速模型整体重写压缩，避免尾部流水账追加
export function buildRollingEpisodeMessages(
  anchor: RollingEpisodeAnchorPrompt,
  turns: readonly BufferedTurnItem[],
  context: EpisodePromptContext,
  locale: Locale = DEFAULT_LOCALE,
): ChatMessage[] {
  const sep = t(locale, 'agent.dream.semiSep')
  const existingLines: string[] = [
    t(locale, 'agent.prompt.episodeRollingExistingHeading'),
    t(locale, 'agent.prompt.episodeRollingExistingTitle', {
      title: clipChars(inlineText(anchor.title), ENTRY_TITLE_MAX),
    }),
    t(locale, 'agent.prompt.episodeRollingExistingSummary', {
      summary: clipChars(anchor.summary.trim(), MAX_SUMMARY_CHARS),
    }),
  ]
  if (anchor.facts.length > 0) {
    existingLines.push(
      t(locale, 'agent.prompt.episodeRollingExistingFacts', {
        items: anchor.facts.join(sep),
      }),
    )
  }
  if (anchor.directives.length > 0) {
    existingLines.push(
      t(locale, 'agent.prompt.episodeRollingExistingDirectives', {
        items: anchor.directives.join(sep),
      }),
    )
  }

  const header = buildContextHeader(context, locale)
  const recalledBlock = buildRecalledBlock(context.recalledEntries, locale)
  const existingBlock = existingLines.join('\n')
  const turnsHeading = t(locale, 'agent.prompt.episodeRollingNewTurnsHeading')
  const prefix = `${header}${existingBlock}\n\n${recalledBlock}${turnsHeading}\n\n`
  const remainingBudget = Math.max(2_000, MAX_TRANSCRIPT_CHARS - prefix.length)
  const kept = packRecentTurns(turns, remainingBudget, locale)

  const baseSystem = t(locale, 'agent.prompt.episodeRollingSystem')
  const system = recalledBlock
    ? `${baseSystem}\n${t(locale, 'agent.prompt.episodeAttributionRule')}`
    : baseSystem

  return [
    { role: 'system', content: system },
    { role: 'user', content: `${prefix}${kept.map((item) => item.block).join('\n\n')}` },
  ]
}

export type EpisodeParseResult =
  | { status: 'summary'; data: ParsedEpisodeSummary }
  | { status: 'empty'; usedShortIds?: string[] }
  | { status: 'invalid'; reason: string }

function cleanUsedShortIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const normalized = normalizeShortId(item)
    if (!isShortId(normalized) || seen.has(normalized)) continue
    seen.add(normalized)
    out.push(normalized)
    if (out.length >= MAX_USED_SHORT_IDS) break
  }
  return out
}

export const REDACTED_ONLY_SIGNAL_RE =
  /^(?:\[REDACTED_(?:CREDENTIAL|SECRET)\]|[\s\p{P}\p{S}\p{Cc}])+$/u

export function isRedactedOnlyText(text: string): boolean {
  const trimmed = text.trim()
  return !trimmed || REDACTED_ONLY_SIGNAL_RE.test(trimmed)
}

export function cleanEpisodeSignalList(
  raw: unknown,
  options?: { scrubSecrets?: boolean },
): string[] {
  if (!Array.isArray(raw)) return []
  const scrub = options?.scrubSecrets === true
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    // 先对未截断原文完成脱敏并剔除控制字符后再过滤纯占位符项，避免跨边界截断或控制字符导致漏洗/逃逸
    const prepared = scrub ? scrubAutoCaptureText(item) : item
    const normalized = oneLine(prepared)
    if (!normalized || (scrub && isRedactedOnlyText(normalized))) continue
    const clean = clipChars(normalized, EPISODE_SIGNAL_ITEM_MAX_CHARS).trim()
    const key = clean.toLowerCase()
    if (!clean || seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= EPISODE_SIGNAL_ITEMS_MAX) break
  }
  return out
}

export function scrubEpisodeSignalList(items: readonly string[]): string[] {
  return cleanEpisodeSignalList(items, { scrubSecrets: true })
}

export function evaluateEpisodeResponse(
  raw: string,
  locale: Locale = DEFAULT_LOCALE,
  options?: { scrubSecrets?: boolean },
): EpisodeParseResult {
  const scrub = options?.scrubSecrets === true
  const cleaned = stripThinkTags(raw)
  const first = cleaned.indexOf('{')
  const last = cleaned.lastIndexOf('}')
  if (first < 0 || last <= first) {
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseInvalidJson') }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned.slice(first, last + 1))
  } catch {
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseJsonFailed') }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseNotJsonObject') }
  }
  const rec = parsed as Record<string, unknown>
  if (typeof rec.summary !== 'string') {
    return { status: 'invalid', reason: t(locale, 'agent.dream.parseMissingSummary') }
  }
  const facts = cleanEpisodeSignalList(rec.facts, { scrubSecrets: scrub })
  const directives = cleanEpisodeSignalList(rec.directives, { scrubSecrets: scrub })
  const usedShortIds = cleanUsedShortIds(rec.used_short_ids ?? rec.usedShortIds)
  const rawSummary = scrub ? scrubAutoCaptureText(rec.summary) : rec.summary
  const filteredSummary = scrub && isRedactedOnlyText(rawSummary) ? '' : rawSummary.trim()
  let summary = clipChars(filteredSummary, MAX_SUMMARY_CHARS).trim()
  if (!summary && !facts.length && !directives.length) {
    return usedShortIds.length ? { status: 'empty', usedShortIds } : { status: 'empty' }
  }
  if (!summary) {
    summary = clipChars(
      [...directives, ...facts].join(t(locale, 'agent.dream.semiSep')),
      MAX_SUMMARY_CHARS,
    )
  }
  const rawTitle =
    typeof rec.title === 'string' ? (scrub ? scrubAutoCaptureText(rec.title) : rec.title) : ''
  const normalizedTitle = inlineText(rawTitle)
  const filteredTitle = scrub && isRedactedOnlyText(normalizedTitle) ? '' : normalizedTitle
  const title = filteredTitle
    ? clipChars(filteredTitle, ENTRY_TITLE_MAX)
    : clipChars(inlineText(summary), 48)
  return {
    status: 'summary',
    data: {
      title,
      summary,
      facts,
      directives,
      ...(usedShortIds.length ? { usedShortIds } : {}),
    },
  }
}
