import {
  DEFAULT_LOCALE,
  type HostOutput,
  type LifecycleEventRequest,
  type LifecycleProject,
  type Locale,
  type RuntimeFamily,
} from '@kioku/contracts'

import { credentialToolset, supportsKiokuRun } from '../credential/toolset'
import { localeNameIn, t } from '../i18n'

// 兼顾慢速嵌入长尾与各客户端 prompt.submit 4–5 秒总超时，留出回退全文检索余量
export const PROMPT_SEMANTIC_TIMEOUT_MS = 3_000
export const HOST_CONTEXT_LIMIT: Record<string, number> = {
  claudecode: 9_500,
  codex: 9_500,
  zcode: 9_500,
  agy: 11_000,
  gemini: 11_000,
  opencode: 11_000,
  pi: 11_000,
  omp: 11_000,
}
export const CONTEXT_RESERVE = 2_000

export interface GuidanceOptions {
  allowedRealms?: readonly string[] | null | undefined
  canResolveCredentials?: boolean | undefined
  canRevealCredentials?: boolean | undefined
  canWrite?: boolean | undefined
  credentialsEnabled?: boolean | undefined
  runtimeFamily?: RuntimeFamily | undefined
  contentLocale?: Locale | undefined
}

export function getGuidance(
  locale: Locale = DEFAULT_LOCALE,
  options: GuidanceOptions = {},
): string {
  const canWrite = options.canWrite ?? true
  const tools = credentialToolset(
    {
      allowedRealms: options.allowedRealms !== undefined ? options.allowedRealms : null,
      canWrite,
      canResolveCredentials: options.canResolveCredentials ?? true,
      canRevealCredentials: options.canRevealCredentials ?? false,
    },
    { credentialsEnabled: options.credentialsEnabled },
  )
  const supportsCli = supportsKiokuRun(options.runtimeFamily)
  const contentLocale = options.contentLocale ?? locale
  const parts = [t(locale, 'agent.recall.guidanceBase')]
  if (canWrite) {
    parts.push(
      t(
        locale,
        tools.save ? 'agent.recall.guidanceWrite' : 'agent.recall.guidanceWriteMemoriesOnly',
        {
          language: localeNameIn(locale, contentLocale),
        },
      ),
    )
  } else {
    parts.push(t(locale, 'agent.recall.guidanceReadHistory'))
  }

  if (tools.list) {
    const credSegments = [
      t(
        locale,
        tools.save
          ? 'agent.recall.guidanceCredentials'
          : 'agent.recall.guidanceCredentialsReadOnly',
      ),
    ]
    if (supportsCli) {
      credSegments.push(t(locale, 'agent.recall.guidanceCredentialsCli'))
    }
    if (tools.reveal) {
      credSegments.push(t(locale, 'agent.recall.guidanceCredentialsReveal'))
    }
    parts.push(credSegments.join(locale === 'en' ? ' ' : ''))
  } else if (canWrite) {
    parts.push(t(locale, 'agent.recall.guidanceNoPlaintextSecret'))
  }
  return parts.join('\n')
}

const TRIVIAL_RECALL_MAX_RAW_CHARS = 48
const HAS_MEANINGFUL_CHAR_RE = /[^\s\p{P}\p{S}\p{Cf}\ufe0e\ufe0f]/u
const TRIVIAL_RECALL_OUTER_PUNCT_RE =
  /^[\p{P}\p{S}\p{Cf}\ufe0e\ufe0f\s]+|[\p{P}\p{S}\p{Cf}\ufe0e\ufe0f\s]+$/gu
const TRIVIAL_RECALL_UNIT =
  '(?:thank\\s+you|got\\s+it|go\\s+ahead|carry\\s+on|no\\s+problem|sounds\\s+good|all\\s+good|looks\\s+good|makes\\s+sense|好的|好呀|好吧|好嘞|好哒|好|行吧|行|嗯+|哦+|噢+|啊+|收到|明白了|明白|了解|瞭解|知道了|可以|没问题|沒問題|谢谢你|谢谢|謝謝你|謝謝|多谢|多謝|感谢|感謝|辛苦了|辛苦|不客气|不客氣|拜拜|再见|再見|没关系|沒關係|没事|沒事|對|请继续|請繼續|继续吧|继续|繼續吧|繼續|开始吧|开始|開始吧|開始|来吧|來吧|你好|您好|嗨|哈喽|哈囉|在吗|在嗎|okay|ok|yes|yep|yeah|yup|no|nope|sure|thanks|thx|ty|continue|proceed|hi|hello|hey|bye|lgtm|cool|nice|great|done)'
const TRIVIAL_RECALL_SEP = '[\\s,.!?;:~\'"`()\\[\\]{}，。！？；：、～…·—\\-_/\\\\]+'
const TRIVIAL_RECALL_TEXT_RE = new RegExp(
  `^${TRIVIAL_RECALL_UNIT}(?:${TRIVIAL_RECALL_SEP}${TRIVIAL_RECALL_UNIT}){0,3}$`,
  'i',
)

// 过滤无检索信号的空白、纯符号或极短纯确认/继续/寒暄句，避免无效嵌入请求与无关召回注入
export function isTrivialRecallPrompt(prompt: string): boolean {
  const trimmed = prompt.trim()
  if (!trimmed || !HAS_MEANINGFUL_CHAR_RE.test(trimmed)) return true
  if (trimmed.length > TRIVIAL_RECALL_MAX_RAW_CHARS) return false
  const cleaned = trimmed.replace(TRIVIAL_RECALL_OUTER_PUNCT_RE, '')
  if (!cleaned) return true
  return TRIVIAL_RECALL_TEXT_RE.test(cleaned)
}

export function projectQuery(project: LifecycleProject | undefined): string {
  const seen = new Set<string>()
  const parts: string[] = []
  for (const value of [project?.dirName, project?.repoName]) {
    const text = value?.trim()
    if (!text || seen.has(text.toLowerCase())) continue
    seen.add(text.toLowerCase())
    parts.push(text)
  }
  return parts.join(' ')
}

export function hostOutput(
  runtimeFamily: string,
  event: LifecycleEventRequest['event'],
  context: string,
): HostOutput {
  if (!context.trim()) return { mode: 'none', value: null }
  const hookEventName = event === 'session.start' ? 'SessionStart' : 'UserPromptSubmit'
  switch (runtimeFamily) {
    case 'claudecode':
      return event === 'session.start'
        ? {
            mode: 'stdout_json',
            value: { hookSpecificOutput: { hookEventName, additionalContext: context } },
          }
        : { mode: 'stdout_text', value: context }
    case 'codex':
    case 'zcode':
      return {
        mode: 'stdout_json',
        value: { hookSpecificOutput: { hookEventName, additionalContext: context } },
      }
    case 'gemini':
      return {
        mode: 'stdout_json',
        value: {
          hookSpecificOutput: {
            hookEventName: event === 'session.start' ? 'SessionStart' : 'BeforeAgent',
            additionalContext: context,
          },
        },
      }
    case 'agy':
      return {
        mode: 'stdout_json',
        value: { injectSteps: [{ systemMessage: { systemMessage: context } }] },
      }
    default:
      return { mode: 'return_value', value: { context } }
  }
}
