import {
  CREDENTIAL_DESCRIPTION_MAX,
  CREDENTIAL_LABEL_MAX,
  CREDENTIAL_PURPOSE_MAX,
  CREDENTIAL_VALUE_MAX,
  CredentialFieldName,
  CredentialSlug,
  formatFirstIssue,
  SCENE_TAGS_MAX,
  type Locale,
} from '@kioku/contracts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import { keyAuditActor } from '../audit/context'
import { AuditService } from '../audit/service'
import {
  CREDENTIAL_LIST_DEFAULT_LIMIT,
  CREDENTIAL_LIST_MAX_LIMIT,
  filterAndRankCredentials,
} from '../credential/match'
import { checkAndConsumeRevealRateLimit } from '../credential/revealRateLimit'
import type { CredentialService, ResolvedCredentialHit } from '../credential/service'
import { credentialToolset, supportsKiokuRun } from '../credential/toolset'
import type { Deps, KeyPrincipal } from '../http/env'
import { sanitizeAuditPurpose } from '../http/redact'
import { localeNameIn, t } from '../i18n'
import { MemoryError } from '../memory/errors'
import {
  formatCredentialMetadataList,
  formatCredentialRevealText,
  formatSavedCredentialResult,
} from './format'

export const MCP_REVEAL_FIELDS_MAX = 8
const CREDENTIAL_SLUG_MAX = 64

type StructuredPayload = Record<string, unknown>
export type CredentialToolOutcome = string | { text: string; structuredContent: StructuredPayload }
type ToolResult = {
  content: { type: 'text'; text: string }[]
  structuredContent?: StructuredPayload
  isError?: boolean
}

export type RunToolFn = (
  tool: string,
  fn: () => Promise<CredentialToolOutcome>,
) => Promise<ToolResult>

export interface McpRequestAuditMeta {
  clientIp?: string | null | undefined
  reqId?: string | null | undefined
}

const McpTagList = z.array(z.string().min(1).max(64)).max(SCENE_TAGS_MAX)

export function registerCredentialTools(
  server: McpServer,
  deps: Deps,
  key: KeyPrincipal,
  credentials: CredentialService,
  locale: Locale,
  runTool: RunToolFn,
  requestMeta: McpRequestAuditMeta = {},
  contentLocale: Locale = locale,
  credentialsEnabled = true,
): void {
  const tools = credentialToolset(key, { credentialsEnabled })
  if (!tools.list && !tools.save && !tools.reveal) return

  const contentLanguage = localeNameIn(locale, contentLocale)

  const audit = deps.audit ?? new AuditService(deps.db, deps.logger)
  const clientIp = requestMeta.clientIp ?? null
  const reqId = requestMeta.reqId ?? null
  const actor = keyAuditActor(key, clientIp, reqId)
  const supportsCli = supportsKiokuRun(key.runtimeFamily)

  if (tools.list) {
    server.registerTool(
      'kioku_list_credentials',
      {
        description: t(locale, 'agent.mcp.tool.listCredentials.desc'),
        annotations: { readOnlyHint: true },
        inputSchema: {
          url: z
            .string()
            .max(512)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.listCredentials.url')),
          query: z
            .string()
            .max(200)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.listCredentials.query')),
          limit: z
            .number()
            .int()
            .min(1)
            .max(CREDENTIAL_LIST_MAX_LIMIT)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.listCredentials.limit')),
        },
      },
      (args) =>
        runTool('kioku_list_credentials', async () => {
          const all = await credentials.listForScope(key)
          const filtered = Boolean(args.url?.trim() || args.query?.trim())
          const ranked = filterAndRankCredentials(all, {
            url: args.url,
            query: args.query,
            limit: args.limit ?? CREDENTIAL_LIST_DEFAULT_LIMIT,
          })
          return {
            text: formatCredentialMetadataList(ranked.items, locale, {
              total: ranked.total,
              truncated: ranked.truncated,
              filtered,
              canReveal: tools.reveal,
              supportsCli,
            }),
            structuredContent: {
              items: ranked.items,
              total: ranked.total,
              truncated: ranked.truncated,
            },
          }
        }),
    )
  }

  if (tools.save) {
    server.registerTool(
      'kioku_save_credential',
      {
        description: t(locale, 'agent.mcp.tool.saveCredentials.desc', {
          language: contentLanguage,
        }),
        inputSchema: {
          label: z
            .string()
            .min(1)
            .max(CREDENTIAL_LABEL_MAX)
            .describe(
              t(locale, 'agent.mcp.tool.saveCredentials.label', { language: contentLanguage }),
            ),
          url: z
            .string()
            .max(CREDENTIAL_VALUE_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.saveCredentials.url')),
          username: z
            .string()
            .max(CREDENTIAL_VALUE_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.saveCredentials.username')),
          secret: z
            .string()
            .min(1)
            .max(CREDENTIAL_VALUE_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.saveCredentials.secret')),
          fields: z
            .record(z.string(), z.string().max(CREDENTIAL_VALUE_MAX))
            .optional()
            .describe(t(locale, 'agent.mcp.tool.saveCredentials.fields')),
          description: z
            .string()
            .max(CREDENTIAL_DESCRIPTION_MAX)
            .optional()
            .describe(
              t(locale, 'agent.mcp.tool.saveCredentials.description', {
                language: contentLanguage,
              }),
            ),
          realms: McpTagList.optional().describe(
            t(locale, 'agent.mcp.tool.saveCredentials.realms'),
          ),
          tags: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.saveCredentials.tags')),
          slug: z
            .string()
            .min(1)
            .max(CREDENTIAL_SLUG_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.saveCredentials.slug')),
          expected_updated_at: z
            .string()
            .max(64)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.saveCredentials.expectedUpdatedAt')),
        },
      },
      (args) =>
        runTool('kioku_save_credential', async () => {
          const saved = await credentials.saveForKey(
            key,
            {
              label: args.label,
              url: args.url,
              username: args.username,
              secret: args.secret,
              fields: args.fields,
              description: args.description,
              realms: args.realms,
              tags: args.tags,
              slug: args.slug,
              expectedUpdatedAt: args.expected_updated_at,
            },
            locale,
            (tx, res) =>
              audit.recordInTx(tx, {
                ...actor,
                category: 'credential',
                action: 'credential.upsert',
                outcome: 'ok',
                targetType: 'credential',
                targetId: res.credential.slug,
                meta: {
                  mode: res.created ? 'create' : 'update',
                  secretValueChanged: res.secretValueChanged,
                  allowedRealms: res.credential.allowedRealms,
                  source: 'mcp_save',
                },
              }),
          )
          return {
            text: formatSavedCredentialResult(saved.credential, saved.created, locale),
            structuredContent: {
              created: saved.created,
              credential: saved.credential,
            },
          }
        }),
    )
  }

  if (tools.reveal) {
    // 不标 readOnlyHint：会更新 last_used_at 并记录安全审计；明文只进 text，严禁进 structuredContent
    server.registerTool(
      'kioku_reveal_credential',
      {
        description: t(locale, 'agent.mcp.tool.revealCredentials.desc'),
        inputSchema: {
          slug: z
            .string()
            .min(1)
            .max(CREDENTIAL_SLUG_MAX)
            .describe(t(locale, 'agent.mcp.tool.revealCredentials.slug')),
          fields: z
            .array(z.string().min(1).max(64))
            .min(1)
            .max(MCP_REVEAL_FIELDS_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.revealCredentials.fields')),
          purpose: z
            .string()
            .min(1)
            .max(CREDENTIAL_PURPOSE_MAX)
            .describe(
              t(locale, 'agent.mcp.tool.revealCredentials.purpose', {
                language: contentLanguage,
              }),
            ),
        },
      },
      (args) =>
        runTool('kioku_reveal_credential', async () => {
          if (!key.canResolveCredentials || !key.canRevealCredentials) {
            throw new MemoryError(
              403,
              t(
                locale,
                key.canResolveCredentials ? 'cred.noRevealPermission' : 'cred.noResolvePermission',
              ),
            )
          }
          const parsedSlug = CredentialSlug.safeParse(args.slug)
          if (!parsedSlug.success) {
            throw new MemoryError(400, formatFirstIssue(parsedSlug.error, locale))
          }
          const slug = parsedSlug.data

          const purpose = sanitizeAuditPurpose(args.purpose)
          if (!purpose) {
            throw new MemoryError(400, t(locale, 'cred.revealPurposeRequired'))
          }

          const dedupedFields: string[] = []
          if (args.fields) {
            const seen = new Set<string>()
            for (const rawField of args.fields) {
              const parsedField = CredentialFieldName.safeParse(rawField)
              if (!parsedField.success) {
                throw new MemoryError(400, formatFirstIssue(parsedField.error, locale))
              }
              if (seen.has(parsedField.data)) continue
              seen.add(parsedField.data)
              dedupedFields.push(parsedField.data)
            }
          }

          const limit = checkAndConsumeRevealRateLimit(key.keyId)
          if (!limit.allowed) {
            await audit.recordFailOpen(
              {
                ...actor,
                category: 'credential',
                action: 'credential.reveal',
                outcome: 'denied',
                targetType: 'credential',
                targetId: slug,
                meta: {
                  scope: 'mcp',
                  source: 'mcp_reveal',
                  fields: dedupedFields.length ? dedupedFields : undefined,
                  purpose,
                  requestId: reqId ?? undefined,
                  reason: 'rate_limited',
                },
              },
              { rateLimitKey: `${key.keyId}:credential.reveal` },
            )
            throw new MemoryError(
              429,
              t(locale, 'cred.revealRateLimited', { seconds: limit.retryAfterSeconds }),
              'rate_limited',
            )
          }

          const refs = dedupedFields.length
            ? dedupedFields.map((field) => ({ identifier: slug, field }))
            : [{ identifier: slug }]

          let resolvedHits: ResolvedCredentialHit[] = []
          let failureReason: string | null = null
          let failureSlug: string | null = slug
          try {
            const resolved = await credentials.resolveForKey(key, { refs }, locale, {
              onResolved: (hits) => {
                resolvedHits = hits
              },
              onFailure: (info) => {
                failureReason = info.reason
                failureSlug = info.slug ?? slug
              },
            })

            const fieldPairs = resolved.values.map((item, idx) => {
              const displayName =
                dedupedFields.length > 0 ? item.field : (resolvedHits[0]?.fields[idx] ?? item.field)
              return { field: displayName, value: item.value }
            })
            const auditedFields = fieldPairs.map((pair) => pair.field)

            await audit.recordStrict({
              ...actor,
              category: 'credential',
              action: 'credential.reveal',
              outcome: 'ok',
              targetType: 'credential',
              targetId: resolvedHits[0]?.slug ?? slug,
              meta: {
                credentialId: resolvedHits[0]?.id,
                scope: 'mcp',
                source: 'mcp_reveal',
                fields: auditedFields,
                purpose,
                requestId: reqId ?? undefined,
              },
            })

            // 返回纯文本，runTool 不生成 structuredContent，避免明文进入结构化载荷
            return formatCredentialRevealText(slug, fieldPairs, locale)
          } catch (err) {
            if (failureReason) {
              await audit.recordFailOpen(
                {
                  ...actor,
                  category: 'credential',
                  action: 'credential.reveal',
                  outcome: 'denied',
                  targetType: 'credential',
                  targetId: failureSlug,
                  meta: {
                    scope: 'mcp',
                    source: 'mcp_reveal',
                    fields: dedupedFields.length ? dedupedFields : undefined,
                    purpose,
                    requestId: reqId ?? undefined,
                    reason: failureReason,
                  },
                },
                { rateLimitKey: `${key.keyId}:credential.reveal` },
              )
            }
            throw err
          }
        }),
    )
  }
}
