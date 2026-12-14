import {
  DEFAULT_LOCALE,
  normalizeProjectSlug,
  type LifecycleEventRequest,
  type LifecycleEventResponse,
  type Locale,
  type RecallCandidate,
} from '@kioku/contracts'

import { hasExclusiveSceneConflict, synthesizeFocus } from '../access/scope'
import { bufferTurn } from '../extraction/buffer'
import {
  clearPendingRecalledShortIds,
  recordPendingRecalledShortIds,
} from '../extraction/recallAttribution'
import type { Deps, KeyPrincipal } from '../http/env'
import { t } from '../i18n'
import {
  BOOT_CHAR_BUDGET,
  compileBoot,
  computeEffectiveCatalogBudget,
  formatBootBlock,
  formatBootLinkedTitlesBlock,
  formatRecentBlock,
  formatSummaryBlock,
  loadProjectScopedEntries,
  loadRecentEntries,
  measureBootEntriesChars,
} from '../recall/boot'
import { formatRecallBlock, recallEntries } from '../recall/recall'
import {
  CONTEXT_RESERVE,
  getGuidance,
  HOST_CONTEXT_LIMIT,
  hostOutput,
  isTrivialRecallPrompt,
  projectQuery,
  PROMPT_SEMANTIC_TIMEOUT_MS,
} from './lifecycle'

const SESSION_EPISODE_LIMIT = 3
const SESSION_RELATED_LIMIT = 5
const SESSION_RECENT_LIMIT = 5
const SESSION_RECENT_WHEN_RELATED_FULL = 3
const PROMPT_RECALL_LIMIT = 8

function appendWithinLimit(base: string, extra: string, limit: number | undefined): string {
  if (!extra) return base
  const joined = `${base}\n\n${extra}`
  if (limit !== undefined && joined.length > limit) return base
  return joined
}

export function formatProjectCatalog(
  related: readonly RecallCandidate[],
  sessionId?: string,
  locale: Locale = DEFAULT_LOCALE,
): string {
  if (!related.length) return ''
  return `${t(locale, 'agent.recall.projectCatalogHeading')}\n\n${formatRecallBlock(related, sessionId, locale)}`
}

export interface LifecycleObserve {
  lifecycleEvent?: string
  skippedReason?: string
  degraded?: boolean
  resultCount?: number
}

export async function handleLifecycleEvent(
  deps: Deps,
  key: KeyPrincipal,
  event: LifecycleEventRequest,
  locale: Locale = DEFAULT_LOCALE,
  onObserve?: (obs: LifecycleObserve) => void,
  contentLocale?: Locale,
  credentialsEnabled = true,
): Promise<LifecycleEventResponse> {
  onObserve?.({ lifecycleEvent: event.event })
  if (event.event === 'session.start') {
    const guidance = getGuidance(locale, {
      allowedRealms: key.allowedRealms,
      canWrite: key.canWrite,
      canResolveCredentials: key.canResolveCredentials,
      canRevealCredentials: key.canRevealCredentials,
      credentialsEnabled,
      runtimeFamily: key.runtimeFamily,
      contentLocale: contentLocale ?? locale,
    })
    const effectiveRuntime = event.runtime ?? key.runtimeFamily
    const limit = HOST_CONTEXT_LIMIT[effectiveRuntime] ?? HOST_CONTEXT_LIMIT[key.runtimeFamily]
    const budget = Math.min(
      BOOT_CHAR_BUDGET,
      limit ? Math.max(limit - guidance.length - CONTEXT_RESERVE, 1_000) : BOOT_CHAR_BUDGET,
    )
    const focus = synthesizeFocus(key, {
      project: event.project,
      env: event.env,
      realm: event.realm,
      runtime: event.runtime,
    })
    const projectSlug = normalizeProjectSlug(event.project) ?? ''
    const deviceKey = (event.deviceKey ?? '').trim()

    const bootResult = await compileBoot(deps.db, key, {
      focus,
      budget,
      deviceKey,
      projectSlug,
      episodeLimit: SESSION_EPISODE_LIMIT,
      locale,
    })

    const bootedIds = bootResult.entries.map((e) => e.shortId)
    const bootMentionedIds = [...new Set([...bootedIds, ...bootResult.omitted])]
    const bootMentionedSet = new Set(bootMentionedIds)
    const pQuery = projectQuery(event.project)

    const [projectTagged, queriedRelated, recent] = await Promise.all([
      loadProjectScopedEntries(deps.db, key, focus, {
        limit: SESSION_RELATED_LIMIT,
        excludeShortIds: bootMentionedIds,
        locale,
      }),
      pQuery
        ? recallEntries(deps.db, deps.masterKey, key, pQuery, {
            focus,
            limit: Math.min(32, SESSION_RELATED_LIMIT * 2 + bootMentionedSet.size),
            useSemantic: false,
            includeLinks: false,
            locale,
          }).then((list) =>
            list
              .filter(
                (c) => !bootMentionedSet.has(c.shortId) && !hasExclusiveSceneConflict(c, focus),
              )
              .slice(0, SESSION_RELATED_LIMIT),
          )
        : Promise.resolve([]),
      loadRecentEntries(deps.db, key, {
        limit: SESSION_RECENT_LIMIT + SESSION_RELATED_LIMIT,
        excludeShortIds: bootMentionedIds,
        focus,
      }),
    ])

    // 显式标注当前项目标签的非常驻记忆优先进入相关目录，再由关键词召回补足余量
    const related = [...projectTagged]
    const relatedIds = new Set(related.map((c) => c.shortId))
    for (const cand of queriedRelated) {
      if (related.length >= SESSION_RELATED_LIMIT) break
      if (relatedIds.has(cand.shortId)) continue
      relatedIds.add(cand.shortId)
      related.push(cand)
    }

    const recentLimit =
      related.length >= SESSION_RELATED_LIMIT
        ? SESSION_RECENT_WHEN_RELATED_FULL
        : SESSION_RECENT_LIMIT
    const dedupedRecent = recent
      .filter((item) => !relatedIds.has(item.shortId))
      .slice(0, recentLimit)

    const usedFullChars = measureBootEntriesChars(bootResult.entries, locale)
    const catalogBudget = computeEffectiveCatalogBudget(limit, guidance.length, usedFullChars)

    let context = formatBootBlock(bootResult, guidance, { catalogBudget, locale })
    const summaryBlock = formatSummaryBlock(bootResult.episodes, { locale })
    const relatedBlock = formatProjectCatalog(related, event.sessionId, locale)
    const recentBlock = formatRecentBlock(dedupedRecent, locale)
    const linkedTitlesBlock = formatBootLinkedTitlesBlock(bootResult.linkedTitles, { locale })

    context = appendWithinLimit(context, summaryBlock, limit)
    context = appendWithinLimit(context, relatedBlock, limit)
    context = appendWithinLimit(context, recentBlock, limit)
    context = appendWithinLimit(context, linkedTitlesBlock, limit)

    const shortIds = [
      ...new Set([
        ...bootedIds,
        ...bootResult.episodes.map((e) => e.shortId),
        ...related.map((c) => c.shortId),
      ]),
    ]

    onObserve?.({ resultCount: shortIds.length })
    return {
      hostOutput: hostOutput(key.runtimeFamily, 'session.start', context),
      shortIds,
    }
  }

  if (event.event === 'prompt.submit') {
    const recallTarget = {
      keyId: key.keyId,
      deviceKey: event.deviceKey,
      project: event.project,
      sessionId: event.sessionId,
    }
    if (isTrivialRecallPrompt(event.prompt)) {
      clearPendingRecalledShortIds(recallTarget)
      onObserve?.({ skippedReason: 'trivial_prompt', resultCount: 0 })
      return {
        hostOutput: { mode: 'none', value: null },
        shortIds: [],
      }
    }
    const focus = synthesizeFocus(key, {
      project: event.project,
      env: event.env,
      realm: event.realm,
      runtime: event.runtime,
    })
    const candidates = await recallEntries(deps.db, deps.masterKey, key, event.prompt, {
      focus,
      limit: PROMPT_RECALL_LIMIT,
      ...(deps.recallMinScore !== undefined ? { hybridMinScore: deps.recallMinScore } : {}),
      semanticTimeoutMs: PROMPT_SEMANTIC_TIMEOUT_MS,
      locale,
      callContext: {
        purpose: 'recall_prompt',
        triggerSource: 'agent_lifecycle',
        apiKeyId: key.keyId,
      },
      onObserve: (obs) => {
        if (obs.degraded) onObserve?.({ degraded: true })
      },
    })
    const shortIds = candidates.map((c) => c.shortId)
    if (shortIds.length > 0) {
      recordPendingRecalledShortIds(recallTarget, shortIds)
    } else {
      clearPendingRecalledShortIds(recallTarget)
    }
    const block = formatRecallBlock(candidates, event.sessionId, locale)
    onObserve?.({ resultCount: candidates.length })
    return {
      hostOutput: hostOutput(key.runtimeFamily, 'prompt.submit', block),
      shortIds,
    }
  }

  await bufferTurn(deps, key, event)
  return {
    hostOutput: { mode: 'none', value: null },
    shortIds: [],
  }
}
