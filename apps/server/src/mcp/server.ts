import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {
  BOOT_MODES,
  BROWSE_GROUP_BY,
  BrowseEntriesQuery,
  CHANGE_SUMMARY_MAX,
  ChangeSummary,
  CreateEntryRequest,
  DEFAULT_LOCALE,
  DISCLOSURE_MAX,
  ENTRY_CONTENT_MAX,
  ENTRY_KINDS,
  ENTRY_PATCHES_MAX,
  ENTRY_SUMMARY_MAX,
  ENTRY_TITLE_MAX,
  ENTRY_TITLE_NEW_MAX,
  extractMarkdownOutline,
  extractMarkdownSection,
  extractProjectSlugs,
  formatFirstIssue,
  normalizeProjectSlug,
  RECALL_EXACT_OFFSET_MAX,
  RECALL_LIMIT_MAX,
  RECALL_MODES,
  SCENE_TAGS_MAX,
  stripDuplicateLeadingHeading,
  TOPICS_MAX,
  UpdateEntryRequest,
  type Locale,
} from '@kioku/contracts'
import { z } from 'zod'

import { synthesizeFocus } from '../access/scope'
import type { CredentialService } from '../credential/service'
import { logInternalError } from '../db/client'
import type { Deps, KeyPrincipal } from '../http/env'
import { localeNameIn, t } from '../i18n'
import { getGuidance } from '../lifecycle/lifecycle'
import { localizedMemoryError, MemoryError } from '../memory/errors'
import type { EntryService } from '../memory/service'
import {
  compileBoot,
  formatBootBlock,
  formatBootLinkedTitlesBlock,
  formatSummaryBlock,
} from '../recall/boot'
import { DEFAULT_EXACT_SEARCH_LIMIT, exactSearchEntries } from '../recall/exactSearch'
import { formatRecallBlock, recallEntries } from '../recall/recall'
import { VERSION } from '../version'
import { registerCredentialTools, type McpRequestAuditMeta } from './credentialTools'
import {
  formatBrowseResponse,
  formatDeleteResult,
  formatEntryDetail,
  formatEntryHistory,
  formatExactSearchResponse,
  getToolInternalError,
} from './format'

type StructuredPayload = Record<string, unknown>
type ToolOutcome = string | { text: string; structuredContent: StructuredPayload }
type ToolResult = {
  content: { type: 'text'; text: string }[]
  structuredContent?: StructuredPayload
  isError?: boolean
}

export interface McpToolDoneInfo {
  tool: string
  isError: boolean
  errorStatus?: number
  errorCode?: string
}

export interface McpRequestOptions {
  onToolDone?: (info: McpToolDoneInfo) => void
  requestMeta?: McpRequestAuditMeta
  contentLocale?: Locale | undefined
  credentialsEnabled?: boolean | undefined
}

async function runTool(
  tool: string,
  fn: () => Promise<ToolOutcome>,
  locale: Locale,
  onToolDone?: (info: McpToolDoneInfo) => void,
): Promise<ToolResult> {
  try {
    const outcome = await fn()
    onToolDone?.({ tool, isError: false })
    if (typeof outcome === 'string') {
      return { content: [{ type: 'text', text: outcome }] }
    }
    return {
      content: [{ type: 'text', text: outcome.text }],
      structuredContent: outcome.structuredContent,
    }
  } catch (err) {
    if (err instanceof MemoryError) {
      onToolDone?.({
        tool,
        isError: true,
        errorStatus: err.status,
        ...(err.code ? { errorCode: err.code } : {}),
      })
      return {
        content: [{ type: 'text', text: err.message }],
        structuredContent: {
          status: err.status,
          ...(err.code ? { code: err.code } : {}),
          error: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
        isError: true,
      }
    }
    onToolDone?.({ tool, isError: true, errorStatus: 500 })
    logInternalError('MCP 工具内部错误', err)
    return { content: [{ type: 'text', text: getToolInternalError(locale) }], isError: true }
  }
}

function parseInput<T>(schema: z.ZodType<T>, value: unknown, locale: Locale): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  throw new MemoryError(400, formatFirstIssue(result.error, locale))
}

// MCP inputSchema 不直接使用带 .meta({ id }) 或 .transform() 的契约对象，避免生成非法 JSON Schema
const McpTagList = z.array(z.string().min(1).max(64)).max(SCENE_TAGS_MAX)
const McpTopicList = z.array(z.string().min(1).max(64)).max(TOPICS_MAX)
const McpEntryKind = z.enum(ENTRY_KINDS)
const McpBootMode = z.enum(BOOT_MODES)
const McpGroupBy = z.enum(BROWSE_GROUP_BY)
const McpRecallMode = z.enum(RECALL_MODES)
const MCP_HYBRID_SEARCH_LIMIT_MAX = 30

function buildMcpPatchSchema(locale: Locale) {
  return z.object({
    kind: z
      .enum(['replace', 'insert_under_heading', 'append'])
      .describe(t(locale, 'agent.mcp.patch.kind')),
    old_text: z
      .string()
      .max(ENTRY_CONTENT_MAX)
      .optional()
      .describe(t(locale, 'agent.mcp.patch.oldText')),
    new_text: z
      .string()
      .max(ENTRY_CONTENT_MAX)
      .optional()
      .describe(t(locale, 'agent.mcp.patch.newText')),
    heading: z.string().max(200).optional().describe(t(locale, 'agent.mcp.patch.heading')),
    text: z.string().max(ENTRY_CONTENT_MAX).optional().describe(t(locale, 'agent.mcp.patch.text')),
  })
}

interface McpPatchArg {
  kind: 'replace' | 'insert_under_heading' | 'append'
  old_text?: string | undefined
  new_text?: string | undefined
  heading?: string | undefined
  text?: string | undefined
}

// 统一将 MCP snake_case 补丁参数转为契约 camelCase；replace 仅在显式传 new_text="" 时允许删行，非空 text 才作兼容别名回退，遗漏或空 text 交由契约拒收
function normalizeMcpPatch(patch: McpPatchArg): Record<string, unknown> {
  if (patch.kind === 'replace') {
    return {
      kind: 'replace',
      oldText: patch.old_text ?? '',
      newText:
        patch.new_text !== undefined
          ? patch.new_text
          : patch.text !== undefined && patch.text !== ''
            ? patch.text
            : undefined,
    }
  }
  if (patch.kind === 'insert_under_heading') {
    return {
      kind: 'insert_under_heading',
      heading: patch.heading ?? '',
      text: patch.text ?? '',
    }
  }
  return {
    kind: 'append',
    text: patch.text ?? '',
  }
}

export function createKiokuMcpServer(
  deps: Deps,
  key: KeyPrincipal,
  entries: EntryService,
  credentials: CredentialService,
  locale: Locale = DEFAULT_LOCALE,
  options: McpRequestOptions = {},
): McpServer {
  const { onToolDone, requestMeta } = options
  const contentLocale = options.contentLocale ?? locale
  const credentialsEnabled = options.credentialsEnabled ?? true
  const contentLanguage = localeNameIn(locale, contentLocale)
  const guidance = getGuidance(locale, {
    allowedRealms: key.allowedRealms,
    canWrite: key.canWrite,
    canResolveCredentials: key.canResolveCredentials,
    canRevealCredentials: key.canRevealCredentials,
    credentialsEnabled,
    runtimeFamily: key.runtimeFamily,
    contentLocale,
  })
  const server = new McpServer({ name: 'kioku', version: VERSION }, { instructions: guidance })

  server.registerTool(
    'kioku_boot',
    {
      description: t(locale, 'agent.mcp.tool.boot.desc'),
      annotations: { readOnlyHint: true },
      inputSchema: {
        project: z.string().max(128).optional().describe(t(locale, 'agent.mcp.tool.boot.project')),
        device_key: z
          .string()
          .max(128)
          .optional()
          .describe(t(locale, 'agent.mcp.tool.boot.deviceKey')),
        env: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.boot.env')),
        realm: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.boot.realm')),
        runtime: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.boot.runtime')),
      },
    },
    (args) =>
      runTool(
        'kioku_boot',
        async () => {
          const focus = synthesizeFocus(key, {
            project: args.project,
            env: args.env,
            realm: args.realm,
            runtime: args.runtime,
          })
          const projectSlug = normalizeProjectSlug(args.project) ?? ''
          const bootResult = await compileBoot(deps.db, key, {
            focus,
            projectSlug,
            locale,
            ...(args.device_key !== undefined ? { deviceKey: args.device_key } : {}),
          })
          const main = formatBootBlock(bootResult, guidance, { locale })
          const episodes = formatSummaryBlock(bootResult.episodes, { locale })
          const linkedTitles = formatBootLinkedTitlesBlock(bootResult.linkedTitles, { locale })
          return [main, episodes, linkedTitles].filter(Boolean).join('\n\n')
        },
        locale,
        onToolDone,
      ),
  )

  server.registerTool(
    'kioku_search',
    {
      description: t(locale, 'agent.mcp.tool.search.desc'),
      annotations: { readOnlyHint: true },
      inputSchema: {
        query: z.string().min(1).max(2000).describe(t(locale, 'agent.mcp.tool.search.query')),
        mode: McpRecallMode.optional().describe(t(locale, 'agent.mcp.tool.search.mode')),
        limit: z
          .number()
          .int()
          .min(1)
          .max(RECALL_LIMIT_MAX)
          .optional()
          .describe(t(locale, 'agent.mcp.tool.search.limit')),
        offset: z
          .number()
          .int()
          .min(0)
          .max(RECALL_EXACT_OFFSET_MAX)
          .optional()
          .describe(t(locale, 'agent.mcp.tool.search.offset')),
        env: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.search.env')),
        realm: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.search.realm')),
        project: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.search.project')),
        runtime: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.search.runtime')),
      },
    },
    (args) =>
      runTool(
        'kioku_search',
        async () => {
          const mode = args.mode ?? 'hybrid'
          if (mode === 'exact') {
            const limit = args.limit ?? DEFAULT_EXACT_SEARCH_LIMIT
            const offset = args.offset ?? 0
            const result = await exactSearchEntries(deps.db, key, args.query, {
              limit,
              offset,
              filters: {
                ...(args.env !== undefined ? { envs: [args.env] } : {}),
                ...(args.realm !== undefined ? { realms: [args.realm] } : {}),
                ...(args.project !== undefined
                  ? { projects: extractProjectSlugs(args.project) }
                  : {}),
                ...(args.runtime !== undefined ? { runtimes: [args.runtime] } : {}),
              },
              locale,
            })
            return {
              text: formatExactSearchResponse(result, { query: args.query, locale }),
              structuredContent: {
                mode: 'exact',
                total: result.total,
                offset: result.offset,
                candidates: result.candidates,
              },
            }
          }
          if (args.offset !== undefined && args.offset > 0) {
            throw localizedMemoryError(
              400,
              locale,
              'recall.hybridOffsetUnsupported',
              undefined,
              'hybrid_offset_unsupported',
            )
          }
          if (args.limit !== undefined && args.limit > MCP_HYBRID_SEARCH_LIMIT_MAX) {
            throw localizedMemoryError(400, locale, 'agent.mcp.searchHybridLimitExceeded', {
              max: MCP_HYBRID_SEARCH_LIMIT_MAX,
            })
          }
          const focus = synthesizeFocus(key, {
            env: args.env,
            realm: args.realm,
            project: args.project,
            runtime: args.runtime,
          })
          const candidates = await recallEntries(deps.db, deps.masterKey, key, args.query, {
            focus,
            limit: args.limit ?? 10,
            ...(deps.recallMinScore !== undefined ? { hybridMinScore: deps.recallMinScore } : {}),
            locale,
            callContext: {
              purpose: 'recall_mcp',
              triggerSource: 'agent_mcp',
              apiKeyId: key.keyId,
            },
          })
          if (!candidates.length) return t(locale, 'agent.mcp.searchEmpty')
          return formatRecallBlock(candidates, undefined, locale)
        },
        locale,
        onToolDone,
      ),
  )

  server.registerTool(
    'kioku_get',
    {
      description: t(locale, 'agent.mcp.tool.get.desc'),
      annotations: { readOnlyHint: true },
      inputSchema: {
        id: z.string().min(1).max(200).describe(t(locale, 'agent.mcp.tool.get.id')),
        view: z.enum(['full', 'outline']).optional().describe(t(locale, 'agent.mcp.tool.get.view')),
        section: z.string().max(200).optional().describe(t(locale, 'agent.mcp.tool.get.section')),
      },
    },
    (args) =>
      runTool(
        'kioku_get',
        async () => {
          const detail = await entries.get(key, args.id, { locale })
          const isRestrictedScope = key.allowedRealms !== null
          const unresolvedLinks = detail.unresolvedLinks ?? []
          const text = formatEntryDetail(detail, {
            view: args.view,
            section: args.section,
            locale,
            isRestrictedScope,
          })
          if (args.section || args.view === 'outline') {
            const cleanBody = stripDuplicateLeadingHeading(detail.entry.title, detail.entry.content)
            const entryMeta = Object.fromEntries(
              Object.entries(detail.entry).filter(([field]) => field !== 'content'),
            )
            if (args.section) {
              const matched = extractMarkdownSection(cleanBody, args.section)
              return {
                text,
                structuredContent: {
                  entry: entryMeta,
                  section: matched,
                  outboundLinks: detail.outboundLinks,
                  backlinks: detail.backlinks,
                  ...(unresolvedLinks.length ? { unresolvedLinks } : {}),
                  ...(detail.recentHistory ? { recentHistory: detail.recentHistory } : {}),
                },
              }
            }
            return {
              text,
              structuredContent: {
                entry: entryMeta,
                outline: extractMarkdownOutline(cleanBody),
                contentLength: cleanBody.length,
                outboundLinks: detail.outboundLinks,
                backlinks: detail.backlinks,
                ...(unresolvedLinks.length ? { unresolvedLinks } : {}),
                ...(detail.recentHistory ? { recentHistory: detail.recentHistory } : {}),
              },
            }
          }
          return {
            text,
            structuredContent: detail,
          }
        },
        locale,
        onToolDone,
      ),
  )

  server.registerTool(
    'kioku_history',
    {
      description: t(locale, 'agent.mcp.tool.history.desc'),
      annotations: { readOnlyHint: true },
      inputSchema: {
        id: z.string().min(1).max(200).describe(t(locale, 'agent.mcp.tool.history.id')),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe(t(locale, 'agent.mcp.tool.history.limit')),
        version: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(t(locale, 'agent.mcp.tool.history.version')),
      },
    },
    (args) =>
      runTool(
        'kioku_history',
        async () => {
          const res = await entries.history(
            key,
            args.id,
            {
              limit: args.limit ?? 10,
              ...(args.version !== undefined ? { version: args.version } : {}),
              includeSnapshots: args.version !== undefined,
            },
            locale,
          )
          return {
            text: formatEntryHistory(args.id, res, args.version, locale),
            structuredContent: res,
          }
        },
        locale,
        onToolDone,
      ),
  )

  server.registerTool(
    'kioku_browse',
    {
      description: t(locale, 'agent.mcp.tool.browse.desc'),
      annotations: { readOnlyHint: true },
      inputSchema: {
        group_by: McpGroupBy.optional().describe(t(locale, 'agent.mcp.tool.browse.groupBy')),
        kind: McpEntryKind.optional().describe(t(locale, 'agent.mcp.tool.browse.kind')),
        topic: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.browse.topic')),
        project: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.browse.project')),
        env: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.browse.env')),
        realm: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.browse.realm')),
        runtime: z.string().max(64).optional().describe(t(locale, 'agent.mcp.tool.browse.runtime')),
        pinned_only: z.boolean().optional().describe(t(locale, 'agent.mcp.tool.browse.pinnedOnly')),
        query: z.string().max(200).optional().describe(t(locale, 'agent.mcp.tool.browse.query')),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe(t(locale, 'agent.mcp.tool.browse.limit')),
      },
    },
    (args) =>
      runTool(
        'kioku_browse',
        async () => {
          const parsed = parseInput(
            BrowseEntriesQuery,
            {
              ...(args.group_by !== undefined ? { groupBy: args.group_by } : {}),
              ...(args.kind !== undefined ? { kind: args.kind } : {}),
              ...(args.topic !== undefined ? { topic: args.topic } : {}),
              ...(args.project !== undefined ? { project: args.project } : {}),
              ...(args.env !== undefined ? { env: args.env } : {}),
              ...(args.realm !== undefined ? { realm: args.realm } : {}),
              ...(args.runtime !== undefined ? { runtime: args.runtime } : {}),
              ...(args.pinned_only !== undefined ? { pinnedOnly: args.pinned_only } : {}),
              ...(args.query !== undefined ? { query: args.query } : {}),
              ...(args.limit !== undefined ? { limit: args.limit } : {}),
            },
            locale,
          )
          const res = await entries.browse(key, parsed, locale)
          return { text: formatBrowseResponse(res, locale), structuredContent: res }
        },
        locale,
        onToolDone,
      ),
  )

  if (key.canWrite) {
    const mcpPatchSchema = buildMcpPatchSchema(locale)

    server.registerTool(
      'kioku_create',
      {
        description: t(locale, 'agent.mcp.tool.create.desc', { language: contentLanguage }),
        inputSchema: {
          title: z
            .string()
            .min(1)
            .max(ENTRY_TITLE_NEW_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.create.title')),
          summary: z
            .string()
            .max(ENTRY_SUMMARY_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.create.summary')),
          content: z
            .string()
            .min(1)
            .max(ENTRY_CONTENT_MAX)
            .describe(t(locale, 'agent.mcp.tool.create.content')),
          change_summary: z
            .string()
            .max(CHANGE_SUMMARY_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.create.changeSummary')),
          topics: McpTopicList.optional().describe(t(locale, 'agent.mcp.tool.create.topics')),
          envs: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.create.envs')),
          realms: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.create.realms')),
          projects: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.create.projects')),
          runtimes: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.create.runtimes')),
          boot_mode: McpBootMode.optional().describe(t(locale, 'agent.mcp.tool.create.bootMode')),
          is_pinned: z.boolean().optional().describe(t(locale, 'agent.mcp.tool.create.isPinned')),
          disclosure: z
            .string()
            .max(DISCLOSURE_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.create.disclosure')),
          valid_to: z.string().optional().describe(t(locale, 'agent.mcp.tool.create.validTo')),
        },
      },
      (args) =>
        runTool(
          'kioku_create',
          async () => {
            const parsed = parseInput(
              CreateEntryRequest,
              {
                ...(args.title !== undefined ? { title: args.title } : {}),
                ...(args.summary !== undefined ? { summary: args.summary } : {}),
                content: args.content,
                ...(args.change_summary !== undefined
                  ? { changeSummary: args.change_summary }
                  : {}),
                ...(args.topics !== undefined ? { topics: args.topics } : {}),
                ...(args.envs !== undefined ? { envs: args.envs } : {}),
                ...(args.realms !== undefined ? { realms: args.realms } : {}),
                ...(args.projects !== undefined ? { projects: args.projects } : {}),
                ...(args.runtimes !== undefined ? { runtimes: args.runtimes } : {}),
                ...(args.boot_mode !== undefined ? { bootMode: args.boot_mode } : {}),
                ...(args.is_pinned !== undefined ? { isPinned: args.is_pinned } : {}),
                ...(args.disclosure !== undefined ? { disclosure: args.disclosure } : {}),
                ...(args.valid_to !== undefined ? { validTo: args.valid_to } : {}),
              },
              locale,
            )
            const created = await entries.create(key, parsed, locale)
            return {
              text: formatEntryDetail(created, {
                locale,
                isRestrictedScope: key.allowedRealms !== null,
              }),
              structuredContent: created,
            }
          },
          locale,
          onToolDone,
        ),
    )

    server.registerTool(
      'kioku_update',
      {
        description: t(locale, 'agent.mcp.tool.update.desc', { language: contentLanguage }),
        inputSchema: {
          id: z.string().min(1).max(200).describe(t(locale, 'agent.mcp.tool.update.id')),
          expected_version: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.update.expectedVersion')),
          title: z
            .string()
            .min(1)
            .max(ENTRY_TITLE_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.update.title')),
          summary: z
            .string()
            .max(ENTRY_SUMMARY_MAX)
            .nullable()
            .optional()
            .describe(t(locale, 'agent.mcp.tool.update.summary')),
          content: z
            .string()
            .min(1)
            .max(ENTRY_CONTENT_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.update.content')),
          patch: mcpPatchSchema.optional().describe(t(locale, 'agent.mcp.tool.update.patch')),
          patches: z
            .array(mcpPatchSchema)
            .min(1)
            .max(ENTRY_PATCHES_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.update.patches')),
          change_summary: z
            .string()
            .max(CHANGE_SUMMARY_MAX)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.update.changeSummary')),
          verified: z.boolean().optional().describe(t(locale, 'agent.mcp.tool.update.verified')),
          topics: McpTopicList.optional().describe(t(locale, 'agent.mcp.tool.update.topics')),
          envs: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.update.envs')),
          realms: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.update.realms')),
          projects: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.update.projects')),
          runtimes: McpTagList.optional().describe(t(locale, 'agent.mcp.tool.update.runtimes')),
          boot_mode: McpBootMode.optional().describe(t(locale, 'agent.mcp.tool.update.bootMode')),
          is_pinned: z.boolean().optional().describe(t(locale, 'agent.mcp.tool.update.isPinned')),
          disclosure: z
            .string()
            .max(DISCLOSURE_MAX)
            .nullable()
            .optional()
            .describe(t(locale, 'agent.mcp.tool.update.disclosure')),
          valid_to: z
            .string()
            .nullable()
            .optional()
            .describe(t(locale, 'agent.mcp.tool.update.validTo')),
        },
      },
      (args) =>
        runTool(
          'kioku_update',
          async () => {
            const patchPayload = args.patch ? normalizeMcpPatch(args.patch) : undefined
            const patchesPayload = args.patches ? args.patches.map(normalizeMcpPatch) : undefined
            const parsed = parseInput(
              UpdateEntryRequest,
              {
                ...(args.expected_version !== undefined
                  ? { expectedVersion: args.expected_version }
                  : {}),
                ...(args.title !== undefined ? { title: args.title } : {}),
                ...(args.summary !== undefined ? { summary: args.summary } : {}),
                ...(args.content !== undefined ? { content: args.content } : {}),
                ...(patchPayload !== undefined ? { patch: patchPayload } : {}),
                ...(patchesPayload !== undefined ? { patches: patchesPayload } : {}),
                ...(args.change_summary !== undefined
                  ? { changeSummary: args.change_summary }
                  : {}),
                ...(args.verified !== undefined ? { verified: args.verified } : {}),
                ...(args.topics !== undefined ? { topics: args.topics } : {}),
                ...(args.envs !== undefined ? { envs: args.envs } : {}),
                ...(args.realms !== undefined ? { realms: args.realms } : {}),
                ...(args.projects !== undefined ? { projects: args.projects } : {}),
                ...(args.runtimes !== undefined ? { runtimes: args.runtimes } : {}),
                ...(args.boot_mode !== undefined ? { bootMode: args.boot_mode } : {}),
                ...(args.is_pinned !== undefined ? { isPinned: args.is_pinned } : {}),
                ...(args.disclosure !== undefined ? { disclosure: args.disclosure } : {}),
                ...(args.valid_to !== undefined ? { validTo: args.valid_to } : {}),
              },
              locale,
            )
            const updated = await entries.update(key, args.id, parsed, locale)
            return {
              text: formatEntryDetail(updated, {
                locale,
                isRestrictedScope: key.allowedRealms !== null,
              }),
              structuredContent: updated,
            }
          },
          locale,
          onToolDone,
        ),
    )

    server.registerTool(
      'kioku_delete',
      {
        description: t(locale, 'agent.mcp.tool.delete.desc'),
        annotations: { destructiveHint: true },
        inputSchema: {
          id: z.string().min(1).max(200).describe(t(locale, 'agent.mcp.tool.delete.id')),
          expected_version: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe(t(locale, 'agent.mcp.tool.delete.expectedVersion')),
          change_summary: z
            .string()
            .max(CHANGE_SUMMARY_MAX)
            .optional()
            .describe(
              t(locale, 'agent.mcp.tool.delete.changeSummary', { language: contentLanguage }),
            ),
        },
      },
      (args) =>
        runTool(
          'kioku_delete',
          async () => {
            const changeSummary =
              args.change_summary !== undefined
                ? parseInput(ChangeSummary, args.change_summary, locale)
                : undefined
            const removed = await entries.remove(key, args.id, {
              ...(args.expected_version !== undefined
                ? { expectedVersion: args.expected_version }
                : {}),
              ...(changeSummary !== undefined ? { changeSummary } : {}),
              locale,
            })
            return {
              text: formatDeleteResult(args.id, removed.affectedBacklinks, locale),
              structuredContent: {
                deleted: true,
                id: args.id,
                ...(removed.affectedBacklinks.length
                  ? { affectedBacklinks: removed.affectedBacklinks }
                  : {}),
              },
            }
          },
          locale,
          onToolDone,
        ),
    )
  }

  registerCredentialTools(
    server,
    deps,
    key,
    credentials,
    locale,
    (tool, fn) => runTool(tool, fn, locale, onToolDone),
    requestMeta,
    contentLocale,
    credentialsEnabled,
  )

  return server
}

export async function handleMcpRequest(
  deps: Deps,
  key: KeyPrincipal,
  entries: EntryService,
  credentials: CredentialService,
  request: Request,
  locale: Locale = DEFAULT_LOCALE,
  options: McpRequestOptions = {},
): Promise<Response> {
  const server = createKiokuMcpServer(deps, key, entries, credentials, locale, options)
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  })
  await server.connect(transport)
  try {
    return await transport.handleRequest(request)
  } finally {
    await transport.close().catch(() => {})
    await server.close().catch(() => {})
  }
}
