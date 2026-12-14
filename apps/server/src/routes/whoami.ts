import { createRoute } from '@hono/zod-openapi'
import { ErrorResponse, normalizeSlugList, WhoAmIResponse } from '@kioku/contracts'
import { and, eq, sql, type SQL } from 'drizzle-orm'

import { readableEntrySql, textArraySql } from '../access/scope'
import { requireKey } from '../auth/middleware'
import type { Db } from '../db/client'
import { accounts, dreamSuggestions, entries } from '../db/schema'
import type { Deps, KeyPrincipal } from '../http/env'
import { jsonResponse, router } from '../http/openapi'
import { loadInstanceLocale } from '../i18n'
import { loadInstanceFeatures } from '../system/features'

const route = createRoute({
  method: 'get',
  path: '/whoami',
  tags: ['agent'],
  security: [{ bearer: [] }],
  summary: '查看当前访问密钥的默认场景配置与授权边界',
  responses: {
    200: jsonResponse('密钥身份与权限', WhoAmIResponse),
    401: jsonResponse('访问密钥无效', ErrorResponse),
  },
})

function proposedRealmsAllowedSql(allowedRealms: readonly string[]): SQL {
  const allowed = normalizeSlugList(allowedRealms)
  if (!allowed.length) {
    return sql`coalesce(cardinality(${dreamSuggestions.proposedRealms}), 0) = 0`
  }
  return sql`(coalesce(cardinality(${dreamSuggestions.proposedRealms}), 0) = 0 or ${dreamSuggestions.proposedRealms} <@ ${textArraySql(allowed)})`
}

// 统计待确认整理建议数量：统一校验关联词条存在、未删且未过期，限定场域时额外校验可读场域与建议场域子集
export function buildPendingDreamCountCondition(scope: KeyPrincipal): SQL {
  const parts: SQL[] = [
    eq(dreamSuggestions.status, 'pending'),
    sql`cardinality(${dreamSuggestions.entryIds}) > 0`,
  ]
  if (scope.allowedRealms !== null) {
    parts.push(proposedRealmsAllowedSql(scope.allowedRealms))
  }
  parts.push(
    sql`not exists (select 1 from unnest(${dreamSuggestions.entryIds}) as eid(entry_id) where not exists (select 1 from ${entries} where ${entries.id} = eid.entry_id and ${readableEntrySql(scope)}))`,
  )
  return and(...parts)!
}

export async function countPendingDreams(db: Db, scope: KeyPrincipal): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(dreamSuggestions)
    .where(buildPendingDreamCountCondition(scope))
  return Number(row?.count ?? 0)
}

export function whoamiRoutes(deps: Deps) {
  const app = router()
  app.use('/whoami', requireKey(deps))
  return app.openapi(route, async (c) => {
    const key = c.get('key')
    const [[owner], locale, pendingDreamCount, features] = await Promise.all([
      deps.db.select({ displayName: accounts.displayName }).from(accounts).limit(1),
      loadInstanceLocale(deps.db),
      countPendingDreams(deps.db, key),
      loadInstanceFeatures(deps.db),
    ])
    const effectiveCanResolve = features.credentials && key.canResolveCredentials
    const effectiveCanReveal = effectiveCanResolve && key.canRevealCredentials
    return c.json(
      {
        accountName: owner?.displayName ?? 'Owner',
        key: {
          id: key.keyId,
          name: key.name,
          prefix: key.prefix,
          runtimeFamily: key.runtimeFamily,
          envs: [...key.envs],
          allowedRealms: key.allowedRealms ? [...key.allowedRealms] : null,
          focusRealms: key.focusRealms ? [...key.focusRealms] : null,
          canWrite: key.canWrite,
          canResolveCredentials: effectiveCanResolve,
          canRevealCredentials: effectiveCanReveal,
        },
        client: {
          slug: key.runtimeFamily,
          name: key.name,
          runtimeFamily: key.runtimeFamily,
        },
        locale,
        features,
        pendingDreamCount,
        primaryCircle: {
          slug: 'default',
          name: 'Kioku',
          kind: 'personal' as const,
        },
      },
      200,
    )
  })
}
