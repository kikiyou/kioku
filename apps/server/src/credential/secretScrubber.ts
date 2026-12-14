import { findSecretMatches } from '@kioku/contracts'

// 进程内全局有界短 TTL LRU：记录近期经由 save / upsert / resolve / reveal 流通的机密明文，
// 在自动捕获（turn_buffer / 会话摘要）与查询嵌入出站前做回洗，避免明文密码随对话或检索文本外发与落盘。
// 不按 apiKeyId 分桶，以兼容 MCP 与 hook 使用不同访问密钥的场景。

export const SCRUB_MIN_LENGTH = 8
export const SCRUB_PEM_LINE_MIN_LENGTH = 16
export const SCRUB_TOKEN_LINE_MIN_LENGTH = 24
export const SCRUB_URL_ENCODE_MAX_CHARS = 2_048
export const SCRUB_TTL_MS = 15 * 60 * 1000
export const SCRUB_MAX_ENTRIES = 2_000
export const SCRUB_MAX_TOTAL_BYTES = 16 * 1024 * 1024
export const SCRUB_MAX_LINES_PER_SECRET = 128
export const SCRUB_REPLACEMENT = '[REDACTED_CREDENTIAL]'
export const SECRET_PATTERN_REPLACEMENT = '[REDACTED_SECRET]'
export const QUERY_SCRUB_SCAN_MAX_CHARS = 32_768
const PEM_UNCLOSED_EXTEND_MAX_CHARS = 16_384

const PEM_META_HEADER_RE =
  /^(?:Proc-Type|DEK-Info|Version|Comment|MessageID|Hash):[^\r\n"\\]{1,120}/i
const PEM_BASE64_RUN_RE = /^[A-Za-z0-9+/=]+/
const PEM_BASE64_VALID_RE = /^[A-Za-z0-9+/]+={0,2}$/
const ASCII_ALNUM_RE = /[A-Za-z0-9]/

interface RedactSpan {
  start: number
  end: number
  kind: 'credential' | 'secret'
}

const PEM_BEGIN_RE = /-{3,}\s*BEGIN(?:\s+[A-Z0-9-]+)*\s*-{3,}/i
const PEM_END_RE = /-{3,}\s*END(?:\s+[A-Z0-9-]+)*\s*-{3,}/i
// PEM 块内明文头行（如 Proc-Type: 4,ENCRYPTED / Version: GnuPG）
const PEM_HEADER_META_RE = /^[A-Za-z][A-Za-z0-9-]*:\s*/
// 独立无键值结构的高熵密钥/令牌行（纯 Base64/Hex/Token 字符集，中间不含 =，避免误洗 .env / JSON / YAML 普通配置行）
const PURE_KEY_BODY_LINE_RE = /^[A-Za-z0-9+/_-]+={0,2}$/

function looksLikeHighEntropyTokenLine(line: string): boolean {
  if (line.length < SCRUB_TOKEN_LINE_MIN_LENGTH || !PURE_KEY_BODY_LINE_RE.test(line)) {
    return false
  }
  let classes = 0
  if (/[a-z]/.test(line)) classes += 1
  if (/[A-Z]/.test(line)) classes += 1
  if (/[0-9]/.test(line)) classes += 1
  return classes >= 2
}

const secretCache = new Map<string, number>()
let totalBytes = 0

function bytesOf(value: string): number {
  return value.length * 2
}

function deleteEntry(value: string): void {
  if (secretCache.delete(value)) {
    totalBytes = Math.max(0, totalBytes - bytesOf(value))
  }
}

function pruneExpired(nowMs: number): void {
  for (const [value, expiresAt] of secretCache) {
    if (expiresAt <= nowMs) {
      deleteEntry(value)
    }
  }
}

function rememberOne(candidate: string, expiresAt: number): boolean {
  if (candidate.length < SCRUB_MIN_LENGTH) return false
  const candidateBytes = bytesOf(candidate)
  if (candidateBytes > SCRUB_MAX_TOTAL_BYTES) return false
  deleteEntry(candidate)
  secretCache.set(candidate, expiresAt)
  totalBytes += candidateBytes
  return true
}

function rememberWithEncodings(candidate: string, expiresAt: number): boolean {
  let added = rememberOne(candidate, expiresAt)
  const jsonEscaped = JSON.stringify(candidate).slice(1, -1)
  if (jsonEscaped !== candidate) {
    added = rememberOne(jsonEscaped, expiresAt) || added
  }
  if (candidate.length <= SCRUB_URL_ENCODE_MAX_CHARS) {
    const urlEncoded = encodeURIComponent(candidate)
    if (urlEncoded !== candidate) {
      added = rememberOne(urlEncoded, expiresAt) || added
    }
  }
  return added
}

function registerSafeMultilineSublines(lfText: string, expiresAt: number): boolean {
  let added = false
  let inPemBlock = false
  let recordedLines = 0

  for (const part of lfText.split('\n')) {
    const line = part.trim()
    if (!line) continue
    if (PEM_BEGIN_RE.test(line)) {
      inPemBlock = true
      continue
    }
    if (PEM_END_RE.test(line)) {
      inPemBlock = false
      continue
    }
    if (inPemBlock) {
      if (PEM_HEADER_META_RE.test(line)) continue
      if (line.length < SCRUB_PEM_LINE_MIN_LENGTH) continue
      added = rememberWithEncodings(line, expiresAt) || added
      recordedLines += 1
    } else if (looksLikeHighEntropyTokenLine(line)) {
      // 非 PEM 块内只登记无键值结构的纯高熵密钥/令牌行，绝不登记 DATABASE_HOST=localhost 或 JSON 字段行
      added = rememberWithEncodings(line, expiresAt) || added
      recordedLines += 1
    }
    if (recordedLines >= SCRUB_MAX_LINES_PER_SECRET) break
  }
  return added
}

function expandSecretVariants(raw: string, expiresAt: number): boolean {
  const bases = new Set<string>()
  if (raw.length >= SCRUB_MIN_LENGTH) bases.add(raw)
  const trimmed = raw.trim()
  if (trimmed.length >= SCRUB_MIN_LENGTH) bases.add(trimmed)

  let added = false
  for (const base of bases) {
    added = rememberWithEncodings(base, expiresAt) || added

    if (base.includes('\r') || base.includes('\n')) {
      const lf = base.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      if (lf !== base) {
        added = rememberWithEncodings(lf, expiresAt) || added
      }
      const crlf = lf.replace(/\n/g, '\r\n')
      if (crlf !== base && crlf !== lf) {
        added = rememberWithEncodings(crlf, expiresAt) || added
      }
      added = registerSafeMultilineSublines(lf, expiresAt) || added
    }

    // JSON 服务账号等内嵌字面量 \n 的 PEM 私钥块：提取其中 PEM 主体行一并登记
    if (base.includes('\\n') && /-{3,}\s*BEGIN\b/i.test(base)) {
      const unescapedNewlines = base.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')
      added = registerSafeMultilineSublines(unescapedNewlines, expiresAt) || added
    }
  }
  return added
}

function enforceCacheBudget(nowMs: number): void {
  if (secretCache.size <= SCRUB_MAX_ENTRIES && totalBytes <= SCRUB_MAX_TOTAL_BYTES) {
    return
  }
  pruneExpired(nowMs)
  while (secretCache.size > SCRUB_MAX_ENTRIES || totalBytes > SCRUB_MAX_TOTAL_BYTES) {
    const oldest = secretCache.keys().next().value
    if (oldest === undefined) break
    deleteEntry(oldest)
  }
}

export function recordScrubSecrets(
  values: Iterable<string | null | undefined>,
  nowMs: number = Date.now(),
): void {
  const expiresAt = nowMs + SCRUB_TTL_MS
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    if (expandSecretVariants(raw, expiresAt)) {
      enforceCacheBudget(nowMs)
    }
  }
}

// 归并两个按 start 升序的非重叠区间表，保证单次 secret 扫描与合并整体为线性 O(M)
function mergeSortedSpans(a: RedactSpan[], b: RedactSpan[]): RedactSpan[] {
  if (!a.length) return b
  if (!b.length) return a
  const out: RedactSpan[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i]!.start <= b[j]!.start) {
      out.push(a[i++]!)
    } else {
      out.push(b[j++]!)
    }
  }
  while (i < a.length) out.push(a[i++]!)
  while (j < b.length) out.push(b[j++]!)
  return out
}

// 在原始文本上按长串优先收集不重叠的托管凭据命中区间，避免改写文本干扰高置信模式/PEM 边界识别
function collectLruSpans(text: string, nowMs: number = Date.now()): RedactSpan[] {
  if (!text || secretCache.size === 0) return []
  const active: string[] = []
  for (const [value, expiresAt] of secretCache) {
    if (expiresAt <= nowMs) {
      deleteEntry(value)
      continue
    }
    active.push(value)
  }
  if (!active.length) return []
  active.sort((a, b) => b.length - a.length)

  let taken: RedactSpan[] = []
  for (const secret of active) {
    let pos = text.indexOf(secret)
    if (pos === -1) continue
    const added: RedactSpan[] = []
    let idx = 0
    while (pos !== -1) {
      const end = pos + secret.length
      while (idx < taken.length && taken[idx]!.end <= pos) {
        idx += 1
      }
      if (idx < taken.length && taken[idx]!.start < end) {
        pos = text.indexOf(secret, Math.max(pos + 1, taken[idx]!.end))
      } else {
        added.push({ start: pos, end, kind: 'credential' })
        pos = text.indexOf(secret, end)
      }
    }
    if (added.length) {
      taken = mergeSortedSpans(taken, added)
    }
  }
  return taken
}

// 区分标识符连接与标点/截断：阻断 foo_bar / foo:bar / foo.bar / foo-bar，放行句末 .、省略号 ... 与截断尾标 -----END
function isIdentifierContinuation(text: string, idx: number): boolean {
  const ch = text[idx]
  if (!ch) return false
  if (ch === '_' || ch === ':') return true
  if (ch === '.' || ch === '-') {
    return ASCII_ALNUM_RE.test(text[idx + 1] ?? '')
  }
  return false
}

function isUnclosedPemBodyChunk(token: string, hasBody: boolean): boolean {
  if (!PEM_BASE64_VALID_RE.test(token)) return false
  if (token.length >= SCRUB_PEM_LINE_MIN_LENGTH) return true
  if (!hasBody || token.length < 4) return false
  if (token.endsWith('=') || /[+/]/.test(token)) return true
  if (/[A-Za-z]/.test(token) && /[0-9]/.test(token)) return true
  return /[A-Z]/.test(token.slice(1)) && /[a-z]/.test(token)
}

// 仅在缺失 END 尾标的截断 PEM 上延伸覆盖后续连续 PEM 头与 Base64 主体（含 JSON 字面 \n 换行）
function extendUnclosedPemEnd(text: string, headerEnd: number): number {
  const limit = Math.min(text.length, headerEnd + PEM_UNCLOSED_EXTEND_MAX_CHARS)
  let cursor = headerEnd
  let lastEnd = headerEnd
  let hasBody = false

  while (cursor < limit) {
    const sepStart = cursor
    let newlineCount = 0
    while (cursor < limit) {
      const ch = text[cursor]
      if (ch === '\r') {
        newlineCount += 1
        cursor += text[cursor + 1] === '\n' ? 2 : 1
      } else if (ch === '\n') {
        newlineCount += 1
        cursor += 1
      } else if (ch === ' ' || ch === '\t') {
        cursor += 1
      } else if (text.startsWith('\\r\\n', cursor)) {
        newlineCount += 1
        cursor += 4
      } else if (text.startsWith('\\n', cursor)) {
        newlineCount += 1
        cursor += 2
      } else {
        break
      }
    }
    if (cursor >= limit) break
    if (hasBody && newlineCount >= 2) break
    if (cursor === sepStart && cursor !== headerEnd) break

    const rest = text.slice(cursor, limit)
    if (!hasBody && newlineCount > 0) {
      const meta = PEM_META_HEADER_RE.exec(rest)
      if (meta) {
        cursor += meta[0].length
        lastEnd = cursor
        continue
      }
    }

    const run = PEM_BASE64_RUN_RE.exec(rest)
    if (!run) break
    const token = run[0]
    if (isIdentifierContinuation(text, cursor + token.length)) break
    if (!isUnclosedPemBodyChunk(token, hasBody)) break
    cursor += token.length
    lastEnd = cursor
    hasBody = true
    if (token.length < SCRUB_PEM_LINE_MIN_LENGTH || token.endsWith('=')) break
  }
  return lastEnd
}

function collectPatternSpans(text: string): RedactSpan[] {
  const hits = findSecretMatches(text)
  if (!hits.length) return []
  return hits.map((hit) => ({
    start: hit.start,
    end:
      hit.label === '私钥块' && !hit.match.includes('-----END ')
        ? extendUnclosedPemEnd(text, hit.end)
        : hit.end,
    kind: 'secret',
  }))
}

function mergeRedactSpans(lruSpans: RedactSpan[], patternSpans: RedactSpan[]): RedactSpan[] {
  if (!lruSpans.length && !patternSpans.length) return []
  const all = [...lruSpans, ...patternSpans].sort(
    (a, b) =>
      a.start - b.start ||
      b.end - a.end ||
      (a.kind === b.kind ? 0 : a.kind === 'credential' ? -1 : 1),
  )
  const merged: RedactSpan[] = []
  for (const item of all) {
    const prev = merged.at(-1)
    if (prev && item.start < prev.end) {
      if (item.end > prev.end) {
        prev.end = item.end
        if (prev.kind !== 'credential' || item.kind !== 'credential') {
          prev.kind = 'secret'
        }
      }
    } else {
      merged.push({ ...item })
    }
  }
  return merged
}

function applyRedactSpans(
  text: string,
  spans: readonly RedactSpan[],
  replacementFor: (kind: RedactSpan['kind']) => string,
): string {
  if (!spans.length) return text
  const chunks: string[] = []
  let cursor = 0
  for (const span of spans) {
    chunks.push(text.slice(cursor, span.start))
    chunks.push(replacementFor(span.kind))
    cursor = span.end
  }
  chunks.push(text.slice(cursor))
  return chunks.join('')
}

export function scrubTurnText(text: string, nowMs: number = Date.now()): string {
  if (!text) return text
  const spans = collectLruSpans(text, nowMs)
  return applyRedactSpans(text, spans, () => SCRUB_REPLACEMENT)
}

// 自动捕获链路双通道脱敏：在原文上并行收集托管凭据 LRU 与高置信密钥模式区间，合并重叠后一次替换
export function scrubAutoCaptureText(text: string, nowMs: number = Date.now()): string {
  if (!text) return text
  const merged = mergeRedactSpans(collectLruSpans(text, nowMs), collectPatternSpans(text))
  return applyRedactSpans(text, merged, (kind) =>
    kind === 'credential' ? SCRUB_REPLACEMENT : SECRET_PATTERN_REPLACEMENT,
  )
}

// 查询嵌入出站前清洗：在有界扫描窗口内先剥离托管凭据与高置信密钥再截断，未命中时原样截断不改普通查询
export function prepareEmbeddingQuery(
  rawQuery: string,
  maxChars: number,
  nowMs: number = Date.now(),
): { query: string; redacted: boolean } {
  const trimmed = rawQuery.trim()
  if (!trimmed) return { query: '', redacted: false }
  const scanWindow = trimmed.slice(0, QUERY_SCRUB_SCAN_MAX_CHARS)
  const merged = mergeRedactSpans(
    collectLruSpans(scanWindow, nowMs),
    collectPatternSpans(scanWindow),
  )
  if (!merged.length) {
    return { query: trimmed.slice(0, maxChars), redacted: false }
  }
  const cleaned = applyRedactSpans(scanWindow, merged, () => ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxChars)
    .trim()
  return { query: cleaned, redacted: true }
}

export function resetSecretScrubberForTest(): void {
  secretCache.clear()
  totalBytes = 0
}

export function getSecretScrubberStatsForTest(): { entries: number; totalBytes: number } {
  return { entries: secretCache.size, totalBytes }
}
