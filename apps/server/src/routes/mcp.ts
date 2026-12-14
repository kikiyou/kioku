import { CREDENTIALS_DISABLED_CODE } from '@kioku/contracts'
import { Hono } from 'hono'

import { keyAuditActor } from '../audit/context'
import { AuditService } from '../audit/service'
import { requireKey } from '../auth/middleware'
import type { CredentialService } from '../credential/service'
import { credentialToolset } from '../credential/toolset'
import { clientAddress } from '../http/clientIp'
import type { AppEnv, Deps, KeyPrincipal } from '../http/env'
import { recordMcpToolResult, requestIdOf } from '../http/logger'
import { getEnvDefaultLocale, loadInstanceLocale, localeOf, t } from '../i18n'
import { handleMcpRequest } from '../mcp/server'
import type { EntryService } from '../memory/service'
import { isCredentialsEnabled } from '../system/features'

const MAX_INSPECT_BYTES = 64 * 1024
const WRITE_ONLY_TOOLS = new Set(['kioku_create', 'kioku_update', 'kioku_delete'])

interface PreHandlerRpcError {
  tool: string
  status: 400 | 403
  denied: boolean
  code?: number
}

const CREDENTIAL_TOOLS = new Set([
  'kioku_list_credentials',
  'kioku_save_credential',
  'kioku_reveal_credential',
])

function isPermissionDeniedTool(
  key: KeyPrincipal,
  tool: string,
  credentialsEnabled: boolean,
): boolean {
  if (!key.canWrite && WRITE_ONLY_TOOLS.has(tool)) return true
  const credTools = credentialToolset(key, { credentialsEnabled })
  if (tool === 'kioku_list_credentials' && !credTools.list) return true
  if (tool === 'kioku_save_credential' && !credTools.save) return true
  if (tool === 'kioku_reveal_credential' && !credTools.reveal) return true
  return false
}

function classifyPreHandlerError(
  key: KeyPrincipal,
  text: string,
  credentialsEnabled: boolean,
  code?: number,
): PreHandlerRpcError | null {
  const notFoundMatch = /Tool\s+(kioku_[a-z_]+)\s+(?:not found|disabled)/i.exec(text)
  if (notFoundMatch?.[1]) {
    const tool = notFoundMatch[1]
    const denied = isPermissionDeniedTool(key, tool, credentialsEnabled)
    return {
      tool,
      status: denied ? 403 : 400,
      denied,
      ...(code !== undefined ? { code } : {}),
    }
  }
  const invalidArgsMatch = /Invalid arguments for tool\s+(kioku_[a-z_]+)/i.exec(text)
  if (invalidArgsMatch?.[1]) {
    return {
      tool: invalidArgsMatch[1],
      status: 400,
      denied: false,
      ...(code !== undefined ? { code } : {}),
    }
  }
  if (code !== undefined) {
    return { tool: 'mcp_rpc', status: 400, denied: false, code }
  }
  return null
}

function collectPreHandlerErrors(
  key: KeyPrincipal,
  payloads: unknown[],
  credentialsEnabled: boolean,
): PreHandlerRpcError[] {
  const found: PreHandlerRpcError[] = []
  for (const payload of payloads) {
    const items = Array.isArray(payload) ? payload : [payload]
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      if (rec.error && typeof rec.error === 'object') {
        const errObj = rec.error as Record<string, unknown>
        const code = typeof errObj.code === 'number' ? errObj.code : undefined
        const msg = typeof errObj.message === 'string' ? errObj.message : ''
        const classified = classifyPreHandlerError(key, msg, credentialsEnabled, code)
        if (classified) found.push(classified)
        continue
      }
      if (rec.result && typeof rec.result === 'object') {
        const resObj = rec.result as Record<string, unknown>
        // runTool 产生的业务错误含 structuredContent.status，仅检查未进 runTool 的框架前置报错
        const sc = resObj.structuredContent
        const fromRunTool = Boolean(
          sc && typeof sc === 'object' && typeof (sc as { status?: unknown }).status === 'number',
        )
        if (resObj.isError === true && !fromRunTool) {
          const content = Array.isArray(resObj.content) ? resObj.content : []
          const firstText =
            content[0] &&
            typeof content[0] === 'object' &&
            typeof (content[0] as { text?: unknown }).text === 'string'
              ? (content[0] as { text: string }).text
              : ''
          const codeMatch = /-(\d{5})/.exec(firstText)
          const code = codeMatch ? -Number(codeMatch[1]) : undefined
          const classified = classifyPreHandlerError(key, firstText, credentialsEnabled, code)
          if (classified) found.push(classified)
        }
      }
    }
  }
  return found
}

type BoundedReadResult =
  { status: 'ok'; text: string } | { status: 'too_large' } | { status: 'empty' }

async function readBoundedBody(
  message: Request | Response,
  maxBytes: number,
): Promise<BoundedReadResult> {
  const lengthHeader = message.headers.get('content-length')
  if (lengthHeader !== null) {
    const parsedLength = Number(lengthHeader)
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { status: 'too_large' }
    }
  }
  let stream: ReadableStream<Uint8Array> | null
  try {
    stream = message.clone().body
  } catch {
    return { status: 'empty' }
  }
  if (!stream) return { status: 'empty' }
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        // 克隆流经由 tee 分叉：仅取消分叉分支时 cancel() 须待原始分支消费完才 resolve，不可 await 以免死锁
        void reader.cancel().catch(() => {})
        return { status: 'too_large' }
      }
      chunks.push(value)
    }
  } catch {
    return { status: 'empty' }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { status: 'ok', text: new TextDecoder().decode(merged) }
}

export async function countToolCallsInRequest(request: Request): Promise<number> {
  if (request.method !== 'POST') return 0
  const contentType = (request.headers.get('content-type') ?? '').toLowerCase()
  if (!contentType.includes('application/json')) return 0
  const body = await readBoundedBody(request, MAX_INSPECT_BYTES)
  if (body.status === 'too_large') return Number.POSITIVE_INFINITY
  if (body.status !== 'ok' || !body.text) return 0
  let payload: unknown
  try {
    payload = JSON.parse(body.text) as unknown
  } catch {
    return 0
  }
  if (!payload || typeof payload !== 'object') return 0
  const items = Array.isArray(payload) ? payload : [payload]
  let count = 0
  for (const item of items) {
    if (
      item &&
      typeof item === 'object' &&
      (item as { method?: unknown }).method === 'tools/call'
    ) {
      count += 1
    }
  }
  return count
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string | null> {
  const result = await readBoundedBody(response, maxBytes)
  return result.status === 'ok' ? result.text : null
}

async function parseMcpResponsePayloads(response: Response): Promise<unknown[]> {
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
  if (!contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    return []
  }
  const text = await readBoundedText(response, MAX_INSPECT_BYTES)
  if (!text) return []
  if (contentType.includes('application/json')) {
    try {
      return [JSON.parse(text) as unknown]
    } catch {
      return []
    }
  }
  const payloads: unknown[] = []
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue
    try {
      payloads.push(JSON.parse(line.slice(6)) as unknown)
    } catch {
      // 跳过非 JSON 事件帧
    }
  }
  return payloads
}

// MCP 走 Streamable HTTP：POST 发 JSON-RPC；无状态模式拒绝 GET 订阅回 405，避免客户端高频重连
export function mcpRoutes(deps: Deps, entries: EntryService, credentials: CredentialService) {
  const app = new Hono<AppEnv>()
  const trustedProxies = deps.trustedProxies ?? 0
  app.use('/mcp', requireKey(deps))
  app.get('/mcp', (c) =>
    c.json({ error: t(localeOf(c), 'agent.mcp.getUnsupported') }, 405, { allow: 'POST' }),
  )
  app.all('/mcp', async (c) => {
    const key = c.get('key')
    const [expectedToolCalls, contentLocale, credentialsEnabled] = await Promise.all([
      countToolCallsInRequest(c.req.raw),
      loadInstanceLocale(deps.db).catch(() => getEnvDefaultLocale()),
      isCredentialsEnabled(deps.db),
    ])
    let reportedToolCalls = 0
    const response = await handleMcpRequest(
      deps,
      key,
      entries,
      credentials,
      c.req.raw,
      localeOf(c),
      {
        contentLocale,
        credentialsEnabled,
        requestMeta: {
          clientIp: clientAddress(c, trustedProxies),
          reqId: requestIdOf(c),
        },
        onToolDone: (info) => {
          reportedToolCalls += 1
          recordMcpToolResult(c, info)
          if (info.isError && (info.errorStatus === 403 || info.errorStatus === 404)) {
            deps.logger?.audit({
              action: 'access.denied',
              category: 'auth',
              outcome: 'denied',
              actorType: 'key',
              actorId: key.keyId,
              actorKeyPrefix: key.prefix,
              ip: clientAddress(c, trustedProxies),
              reqId: requestIdOf(c),
              meta: {
                protocol: 'mcp',
                mcpTool: info.tool,
                status: info.errorStatus,
                ...(info.errorCode ? { errorCode: info.errorCode } : {}),
              },
            })
          }
        },
      },
    )

    // 仅当本次请求含 tools/call 且存在未进入 runTool 的调用（未注册工具或参数校验失败）时有界检查响应
    if (expectedToolCalls > reportedToolCalls && response.status === 200) {
      const payloads = await parseMcpResponsePayloads(response)
      const errors = collectPreHandlerErrors(key, payloads, credentialsEnabled)
      for (const err of errors) {
        const disabledByFeature = !credentialsEnabled && CREDENTIAL_TOOLS.has(err.tool)
        recordMcpToolResult(c, {
          tool: err.tool,
          isError: true,
          errorStatus: err.status,
          ...(disabledByFeature ? { errorCode: CREDENTIALS_DISABLED_CODE } : {}),
        })
        if (err.denied) {
          const ip = clientAddress(c, trustedProxies)
          const reqId = requestIdOf(c)
          deps.logger?.audit({
            action: 'access.denied',
            category: 'auth',
            outcome: 'denied',
            actorType: 'key',
            actorId: key.keyId,
            actorKeyPrefix: key.prefix,
            ip,
            reqId,
            meta: {
              protocol: 'mcp',
              mcpTool: err.tool,
              status: err.status,
              ...(err.code !== undefined ? { rpcCode: err.code } : {}),
              ...(disabledByFeature ? { errorCode: CREDENTIALS_DISABLED_CODE } : {}),
            },
          })
          if (credentialsEnabled && err.tool === 'kioku_reveal_credential') {
            const audit = deps.audit ?? new AuditService(deps.db, deps.logger)
            await audit.recordFailOpen(
              {
                ...keyAuditActor(key, ip, reqId),
                category: 'credential',
                action: 'credential.reveal',
                outcome: 'denied',
                targetType: 'credential',
                targetId: null,
                meta: {
                  scope: 'mcp',
                  source: 'mcp_reveal',
                  requestId: reqId ?? undefined,
                  reason: key.canResolveCredentials
                    ? 'no_reveal_permission'
                    : 'no_resolve_permission',
                },
              },
              { rateLimitKey: `${key.keyId}:credential.reveal` },
            )
          }
        }
      }
    }
    return response
  })
  return app
}
