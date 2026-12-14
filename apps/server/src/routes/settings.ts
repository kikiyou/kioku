import { createRoute } from '@hono/zod-openapi'
import {
  CancelTaskResponse,
  ErrorResponse,
  FeaturesSettingsResponse,
  LocaleSettingsResponse,
  ModelsSettingsResponse,
  RebuildEmbeddingsResponse,
  TestModelRequest,
  TestModelResponse,
  UpdateFeaturesRequest,
  UpdateLocaleSettingsRequest,
  UpdateModelsSettingsRequest,
  type Locale,
} from '@kioku/contracts'
import { sql } from 'drizzle-orm'

import { consoleAuditActor } from '../audit/context'
import { AuditService } from '../audit/service'
import { resolveEmbeddingPurgePlan } from '../embedding/canary'
import { countMissingEmbeddings } from '../embedding/jobs'
import { getEmbeddingCoverage, purgeStaleEmbeddings } from '../embedding/worker'
import type { Deps } from '../http/env'
import { jsonBody, jsonResponse, router } from '../http/openapi'
import { extractBaseUrlHost } from '../http/redact'
import { loadInstanceLocale, localeOf, saveInstanceLocale, t } from '../i18n'
import { MemoryError } from '../memory/errors'
import { testModelConnection } from '../models/client'
import {
  clearDreamScheduleFailurePauses,
  loadDreamState,
  loadModelCatalog,
  loadSavedProviderApiKey,
  resolveCatalogSlot,
  saveModelCatalog,
  shouldAutoEnableDream,
  skipModelOnboarding,
  toPublicModelProviders,
  updateDreamConfig,
  type StoredModelCatalog,
} from '../models/store'
import {
  countStoredCredentials,
  loadInstanceFeatures,
  saveInstanceFeatures,
} from '../system/features'

const errors = {
  400: jsonResponse('请求不合法', ErrorResponse),
  401: jsonResponse('未登录', ErrorResponse),
}

const getModelsRoute = createRoute({
  method: 'get',
  path: '/console/settings/models',
  tags: ['settings'],
  summary: '读取模型库、功能选用、定时整理与向量覆盖率配置',
  responses: { 200: jsonResponse('模型设置', ModelsSettingsResponse), ...errors },
})

const putModelsRoute = createRoute({
  method: 'put',
  path: '/console/settings/models',
  tags: ['settings'],
  summary: '保存模型库、功能选用与定时整理配置；更换有效嵌入模型时清理旧向量并触发补齐',
  request: { body: jsonBody(UpdateModelsSettingsRequest) },
  responses: { 200: jsonResponse('更新后的模型设置', ModelsSettingsResponse), ...errors },
})

const testModelRoute = createRoute({
  method: 'post',
  path: '/console/settings/models/test',
  tags: ['settings'],
  summary: '测试嵌入模型或对话模型连通性',
  request: { body: jsonBody(TestModelRequest) },
  responses: { 200: jsonResponse('测试结果', TestModelResponse), ...errors },
})

const skipOnboardingRoute = createRoute({
  method: 'post',
  path: '/console/settings/models/onboarding/skip',
  tags: ['settings'],
  summary: '跳过初始化后的模型配置引导',
  responses: {
    204: { description: '已跳过' },
    401: jsonResponse('未登录', ErrorResponse),
  },
})

const backfillRoute = createRoute({
  method: 'post',
  path: '/console/settings/embedding/backfill',
  tags: ['settings'],
  summary: '触发缺失向量的后台补齐任务',
  responses: { 200: jsonResponse('入队结果', RebuildEmbeddingsResponse), ...errors },
})

const cancelBackfillRoute = createRoute({
  method: 'post',
  path: '/console/settings/embedding/backfill/cancel',
  tags: ['settings'],
  summary: '取消当前正在排队或执行中的向量补齐任务',
  responses: { 200: jsonResponse('取消结果', CancelTaskResponse), ...errors },
})

const getLocaleRoute = createRoute({
  method: 'get',
  path: '/console/settings/locale',
  tags: ['settings'],
  summary: '读取实例默认语言设置',
  responses: { 200: jsonResponse('实例默认语言', LocaleSettingsResponse), ...errors },
})

const putLocaleRoute = createRoute({
  method: 'put',
  path: '/console/settings/locale',
  tags: ['settings'],
  summary: '更新实例默认语言设置',
  request: { body: jsonBody(UpdateLocaleSettingsRequest) },
  responses: { 200: jsonResponse('更新后的实例默认语言', LocaleSettingsResponse), ...errors },
})

const getFeaturesRoute = createRoute({
  method: 'get',
  path: '/console/settings/features',
  tags: ['settings'],
  summary: '读取系统功能开关状态及休眠凭据统计',
  responses: { 200: jsonResponse('系统功能设置', FeaturesSettingsResponse), ...errors },
})

const putFeaturesRoute = createRoute({
  method: 'put',
  path: '/console/settings/features',
  tags: ['settings'],
  summary: '更新系统功能开关状态',
  request: { body: jsonBody(UpdateFeaturesRequest) },
  responses: { 200: jsonResponse('更新后的系统功能设置', FeaturesSettingsResponse), ...errors },
})

async function buildModelsSettings(deps: Deps, locale?: Locale): Promise<ModelsSettingsResponse> {
  const [catalog, dreamState, embeddingCoverage] = await Promise.all([
    loadModelCatalog(deps.db, locale),
    loadDreamState(deps.db),
    getEmbeddingCoverage(deps.db, deps.masterKey),
  ])
  return {
    providers: toPublicModelProviders(catalog.providers),
    bindings: catalog.bindings,
    dream: {
      enabled: dreamState.enabled,
      intervalHours: dreamState.intervalHours,
      ...(dreamState.schedules
        ? {
            crossMemory: {
              enabled: dreamState.schedules.crossMemory.enabled,
              intervalHours: dreamState.schedules.crossMemory.intervalHours,
            },
            tidy: {
              enabled: dreamState.schedules.tidy.enabled,
              intervalHours: dreamState.schedules.tidy.intervalHours,
            },
          }
        : {}),
    },
    embeddingCoverage,
    hasMasterKey: Boolean(deps.masterKey),
  }
}

export function summarizeCatalogChanges(
  previous: StoredModelCatalog,
  next: StoredModelCatalog,
): Record<string, unknown> | null {
  const prevById = new Map(previous.providers.map((p) => [p.id, p]))
  const nextById = new Map(next.providers.map((p) => [p.id, p]))
  const addedProviderHosts: string[] = []
  const removedProviderHosts: string[] = []
  const updatedProviderHosts: string[] = []
  let apiKeyRotatedCount = 0

  for (const [id, p] of nextById) {
    const old = prevById.get(id)
    const host = extractBaseUrlHost(p.baseUrl)
    if (!old) {
      if (host) addedProviderHosts.push(host)
      if (p.apiKey) apiKeyRotatedCount += 1
      continue
    }
    const prevKey = old.apiKey ?? null
    const nextKey = p.apiKey ?? null
    const keyChanged = JSON.stringify(prevKey) !== JSON.stringify(nextKey)
    if (keyChanged && nextKey !== null) apiKeyRotatedCount += 1
    if (
      keyChanged ||
      old.name !== p.name ||
      old.baseUrl !== p.baseUrl ||
      old.enabled !== p.enabled ||
      JSON.stringify(old.models) !== JSON.stringify(p.models)
    ) {
      if (host) updatedProviderHosts.push(host)
    }
  }
  for (const [id, old] of prevById) {
    if (!nextById.has(id)) {
      const host = extractBaseUrlHost(old.baseUrl)
      if (host) removedProviderHosts.push(host)
    }
  }

  const changedSlots: ('embedding' | 'organize' | 'fast')[] = []
  for (const slot of ['embedding', 'organize', 'fast'] as const) {
    if (JSON.stringify(previous.bindings[slot]) !== JSON.stringify(next.bindings[slot])) {
      changedSlots.push(slot)
    }
  }

  if (
    !addedProviderHosts.length &&
    !removedProviderHosts.length &&
    !updatedProviderHosts.length &&
    apiKeyRotatedCount === 0 &&
    !changedSlots.length
  ) {
    return null
  }
  return {
    addedProviderHosts: [...new Set(addedProviderHosts)],
    removedProviderHosts: [...new Set(removedProviderHosts)],
    updatedProviderHosts: [...new Set(updatedProviderHosts)],
    apiKeyRotatedCount,
    changedSlots,
  }
}

function didChatSlotConfigChange(
  previous: StoredModelCatalog,
  next: StoredModelCatalog,
  slot: 'organize' | 'fast',
): boolean {
  const prev = resolveCatalogSlot(previous, slot)
  const curr = resolveCatalogSlot(next, slot)
  if (!curr?.enabled) return false
  if (!prev || !prev.enabled) return true
  return (
    prev.provider.id !== curr.provider.id ||
    prev.provider.baseUrl !== curr.provider.baseUrl ||
    prev.model.model !== curr.model.model ||
    prev.reasoningEffort !== curr.reasoningEffort ||
    JSON.stringify(prev.provider.apiKey ?? null) !== JSON.stringify(curr.provider.apiKey ?? null)
  )
}

export function settingsRoutes(deps: Deps) {
  const trustedProxies = deps.trustedProxies ?? 0
  const audit = deps.audit ?? new AuditService(deps.db, deps.logger)
  return router()
    .openapi(getModelsRoute, async (c) => c.json(await buildModelsSettings(deps, localeOf(c)), 200))
    .openapi(putModelsRoute, async (c) => {
      const body = c.req.valid('json')
      const hasCatalogPatch = body.providers !== undefined || body.bindings !== undefined

      let triggerBackfill = false
      let chatNewlyEnabled = false
      let hadPreviousChatConfig = false

      if (hasCatalogPatch) {
        const saved = await saveModelCatalog(
          deps.db,
          deps.masterKey,
          {
            ...(body.providers !== undefined ? { providers: body.providers } : {}),
            ...(body.bindings !== undefined ? { bindings: body.bindings } : {}),
          },
          localeOf(c),
        )
        const changes = summarizeCatalogChanges(saved.previous, saved.next)
        if (changes) {
          await audit.recordFailOpen({
            ...consoleAuditActor(c, trustedProxies),
            category: 'config',
            action: 'settings.models_update',
            outcome: 'ok',
            targetType: 'settings',
            targetId: 'models',
            meta: changes,
          })
        }
        const embeddingPlan = await resolveEmbeddingPurgePlan({
          previousCatalog: saved.previous,
          nextCatalog: saved.next,
          previousEmbedding: saved.previousEmbedding,
          nextEmbedding: saved.nextEmbedding,
          masterKey: deps.masterKey,
          locale: localeOf(c),
          ...(deps.modelCallRecorder ? { onCallRecord: deps.modelCallRecorder.handler } : {}),
        })
        if (embeddingPlan.action === 'purge') {
          await deps.jobs?.cancelEmbeddingBackfill?.()
          await purgeStaleEmbeddings(deps.db, embeddingPlan.keepModel)
          if (embeddingPlan.triggerBackfill) triggerBackfill = true
        }
        hadPreviousChatConfig = saved.hadPreviousChatConfig
        chatNewlyEnabled = !saved.previousChatEnabled && saved.nextChatEnabled
        if (
          didChatSlotConfigChange(saved.previous, saved.next, 'organize') ||
          didChatSlotConfigChange(saved.previous, saved.next, 'fast')
        ) {
          await clearDreamScheduleFailurePauses(deps.db)
        }
      }

      if (body.dream !== undefined) {
        await updateDreamConfig(deps.db, body.dream, { markConfiguredByUser: true })
      } else if (
        chatNewlyEnabled &&
        (await shouldAutoEnableDream(deps.db, hadPreviousChatConfig))
      ) {
        // 首次启用对话模型且用户未手工配置过定时整理时，联动默认开启增量整理（24h）
        await updateDreamConfig(deps.db, { enabled: true }, { markConfiguredByUser: false })
      }

      if (triggerBackfill) {
        void deps.jobs?.enqueueBackfill()
      }

      return c.json(await buildModelsSettings(deps, localeOf(c)), 200)
    })
    .openapi(testModelRoute, async (c) => {
      const locale = localeOf(c)
      const body = c.req.valid('json')
      let apiKey: string | null = body.apiKey?.trim() || null
      if (!apiKey && body.useSavedKey) {
        if (!body.providerId) {
          throw new MemoryError(400, t(locale, 'settings.providerIdRequired'))
        }
        apiKey = await loadSavedProviderApiKey(
          deps.db,
          deps.masterKey,
          body.providerId,
          body.baseUrl,
          locale,
        )
      }
      const result = await testModelConnection(
        body.kind,
        {
          baseUrl: body.baseUrl,
          model: body.model,
          apiKey,
          ...(body.kind === 'chat_llm' && body.reasoningEffort !== undefined
            ? { reasoningEffort: body.reasoningEffort }
            : {}),
          ...(deps.modelCallRecorder ? { onCallRecord: deps.modelCallRecorder.handler } : {}),
        },
        locale,
      )
      return c.json(result, 200)
    })
    .openapi(skipOnboardingRoute, async (c) => {
      await skipModelOnboarding(deps.db)
      return c.body(null, 204)
    })
    .openapi(backfillRoute, async (c) => {
      const coverage = await getEmbeddingCoverage(deps.db, deps.masterKey)
      if (!coverage.model) {
        return c.json({ error: t(localeOf(c), 'settings.embeddingNotConfigured') }, 400)
      }
      const missing = await countMissingEmbeddings(deps.db, coverage.model)
      if (missing === 0) {
        return c.json({ queued: 0 }, 200)
      }
      const enqueued = await deps.jobs?.enqueueBackfill({ total: missing, model: coverage.model })
      return c.json({ queued: enqueued === false ? 0 : missing }, 200)
    })
    .openapi(cancelBackfillRoute, async (c) => {
      const cancelled = (await deps.jobs?.cancelEmbeddingBackfill?.()) ?? false
      return c.json({ cancelled }, 200)
    })
    .openapi(getLocaleRoute, async (c) => {
      const locale = await loadInstanceLocale(deps.db)
      return c.json({ locale }, 200)
    })
    .openapi(putLocaleRoute, async (c) => {
      const { locale } = c.req.valid('json')
      const saved = await saveInstanceLocale(deps.db, locale)
      return c.json({ locale: saved }, 200)
    })
    .openapi(getFeaturesRoute, async (c) => {
      const [features, storedCredentialCount] = await Promise.all([
        loadInstanceFeatures(deps.db),
        countStoredCredentials(deps.db),
      ])
      return c.json({ features, storedCredentialCount }, 200)
    })
    .openapi(putFeaturesRoute, async (c) => {
      const body = c.req.valid('json')
      const actor = consoleAuditActor(c, trustedProxies)
      const outcome = await deps.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('kioku:settings:features'))`)
        const prev = await loadInstanceFeatures(tx)
        const next = {
          credentials: body.credentials ?? prev.credentials,
        }
        const changedFeatures: string[] = []
        if (prev.credentials !== next.credentials) changedFeatures.push('credentials')
        let saved = prev
        let emitAudit: (() => void) | null = null
        if (changedFeatures.length > 0) {
          saved = await saveInstanceFeatures(tx, next)
          emitAudit = await audit.recordInTx(tx, {
            ...actor,
            category: 'config',
            action: 'settings.features_update',
            outcome: 'ok',
            targetType: 'settings',
            targetId: 'features',
            meta: {
              changedFeatures,
              prevCredentials: prev.credentials,
              nextCredentials: saved.credentials,
            },
          })
        }
        const storedCredentialCount = await countStoredCredentials(tx)
        return { features: saved, storedCredentialCount, emitAudit }
      })
      outcome.emitAudit?.()
      return c.json(
        { features: outcome.features, storedCredentialCount: outcome.storedCredentialCount },
        200,
      )
    })
}
