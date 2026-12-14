import { z } from 'zod'

import { LocaleSchema } from './i18n'

export const CREDENTIALS_DISABLED_CODE = 'credentials_disabled'

export const InstanceFeatures = z.object({
  credentials: z.boolean(),
})
export type InstanceFeatures = z.infer<typeof InstanceFeatures>

export const DEFAULT_INSTANCE_FEATURES: Readonly<InstanceFeatures> = {
  credentials: true,
}

export const FeaturesSettingsResponse = z.object({
  features: InstanceFeatures,
  storedCredentialCount: z.number().int().nonnegative(),
})
export type FeaturesSettingsResponse = z.infer<typeof FeaturesSettingsResponse>

export const UpdateFeaturesRequest = z.object({
  credentials: z.boolean().optional(),
})
export type UpdateFeaturesRequest = z.infer<typeof UpdateFeaturesRequest>

export const LocaleSettingsResponse = z.object({
  locale: LocaleSchema,
})
export type LocaleSettingsResponse = z.infer<typeof LocaleSettingsResponse>

export const UpdateLocaleSettingsRequest = z.object({
  locale: LocaleSchema,
})
export type UpdateLocaleSettingsRequest = z.infer<typeof UpdateLocaleSettingsRequest>

export const EXPORT_FORMATS = ['json', 'markdown'] as const
export const ExportFormat = z.enum(EXPORT_FORMATS)
export type ExportFormat = z.infer<typeof ExportFormat>

export const MODEL_KINDS = ['embedding', 'chat_llm'] as const
export const ModelKind = z.enum(MODEL_KINDS)
export type ModelKind = z.infer<typeof ModelKind>

export const MODEL_SLOTS = ['embedding', 'fast', 'organize'] as const
export type ModelSlot = (typeof MODEL_SLOTS)[number]

export const FAST_SLOT_MODES = ['inherit', 'custom'] as const
export type FastSlotMode = (typeof FAST_SLOT_MODES)[number]

export const REASONING_EFFORTS = [
  'default',
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const
export const ReasoningEffort = z.enum(REASONING_EFFORTS)
export type ReasoningEffort = z.infer<typeof ReasoningEffort>

const ModelProviderId = z
  .string()
  .trim()
  .min(1, '渠道标识不能为空')
  .max(64, '渠道标识最多 64 个字符')
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, '渠道标识仅支持字母、数字、下划线与连字符')

const ProviderModelId = z
  .string()
  .trim()
  .min(1, '模型标识不能为空')
  .max(64, '模型标识最多 64 个字符')
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, '模型标识仅支持字母、数字、下划线与连字符')

const ProviderName = z
  .string()
  .trim()
  .min(1, '请填写渠道名称')
  .max(80, '渠道名称最多 80 个字符')
  .regex(/^\P{Cc}*$/u, '渠道名称不能含控制字符')

const ProviderModelLabel = z
  .string()
  .trim()
  .max(80, '显示名称最多 80 个字符')
  .regex(/^\P{Cc}*$/u, '显示名称不能含控制字符')

const ModelBaseUrl = z
  .string()
  .trim()
  .min(1, '请填写接口地址')
  .max(500, '接口地址最多 500 个字符')
  .refine(
    (v) => /^https?:\/\/[^\s/?#@\\]+(?:\/[^\s?#\\]*)?$/i.test(v),
    '接口地址须以 http:// 或 https:// 开头，不含查询参数与 #',
  )
  .transform((v) => v.replace(/\/+$/, ''))

const ModelName = z
  .string()
  .trim()
  .min(1, '请填写模型 ID')
  .max(200, '模型 ID 最多 200 个字符')
  .regex(/^\P{Cc}*$/u, '模型 ID 不能含控制字符')

export const UPSTREAM_API_KEY_LABEL = 'API Key'

export const MODEL_ONBOARDING_STATUSES = ['pending', 'completed', 'skipped'] as const
export const ModelOnboardingStatus = z.enum(MODEL_ONBOARDING_STATUSES)
export type ModelOnboardingStatus = z.infer<typeof ModelOnboardingStatus>

export const ModelOnboardingState = z.object({
  status: ModelOnboardingStatus,
})
export type ModelOnboardingState = z.infer<typeof ModelOnboardingState>

const ModelApiKey = z.string().trim().max(1024, 'API Key 最多 1024 个字符')

export const ModelRef = z.object({
  providerId: ModelProviderId,
  modelId: ProviderModelId,
})
export type ModelRef = z.infer<typeof ModelRef>

export const ProviderModelItem = z.object({
  id: ProviderModelId,
  kind: ModelKind,
  model: ModelName,
  label: ProviderModelLabel.optional(),
})
export type ProviderModelItem = z.infer<typeof ProviderModelItem>

export const ModelProviderConfig = z.object({
  id: ModelProviderId,
  name: z.string(),
  baseUrl: z.string(),
  hasApiKey: z.boolean(),
  enabled: z.boolean(),
  models: z.array(ProviderModelItem),
})
export type ModelProviderConfig = z.infer<typeof ModelProviderConfig>

export const ModelProviderInput = z
  .object({
    id: ModelProviderId,
    name: ProviderName,
    baseUrl: ModelBaseUrl,
    // undefined 表示保留原密钥，null 或空字符串表示清除密钥，非空字符串表示覆盖
    apiKey: ModelApiKey.nullable().optional(),
    enabled: z.boolean().default(true),
    models: z.array(ProviderModelItem).max(64, '单个渠道最多配置 64 个模型'),
  })
  .refine(
    (provider) => new Set(provider.models.map((m) => m.id)).size === provider.models.length,
    '同一渠道下的模型标识不能重复',
  )
export type ModelProviderInput = z.infer<typeof ModelProviderInput>

export const EmbeddingSlotBinding = z.object({
  modelRef: ModelRef.nullable(),
})
export type EmbeddingSlotBinding = z.infer<typeof EmbeddingSlotBinding>

export const FastSlotBinding = z.object({
  mode: z.enum(FAST_SLOT_MODES).default('inherit'),
  modelRef: ModelRef.nullable(),
  reasoningEffort: ReasoningEffort.default('default'),
})
export type FastSlotBinding = z.infer<typeof FastSlotBinding>

export const OrganizeSlotBinding = z.object({
  modelRef: ModelRef.nullable(),
  reasoningEffort: ReasoningEffort.default('default'),
})
export type OrganizeSlotBinding = z.infer<typeof OrganizeSlotBinding>

export const ModelBindingsConfig = z.object({
  embedding: EmbeddingSlotBinding,
  fast: FastSlotBinding,
  organize: OrganizeSlotBinding,
})
export type ModelBindingsConfig = z.infer<typeof ModelBindingsConfig>

export const UpdateModelBindingsInput = z.object({
  embedding: EmbeddingSlotBinding.optional(),
  fast: FastSlotBinding.optional(),
  organize: OrganizeSlotBinding.optional(),
})
export type UpdateModelBindingsInput = z.infer<typeof UpdateModelBindingsInput>

export const DREAM_INTERVAL_HOURS_MIN = 1
export const DREAM_INTERVAL_HOURS_MAX = 720
export const DEFAULT_DREAM_INTERVAL_HOURS = 24
export const DEFAULT_CROSS_MEMORY_INTERVAL_HOURS = 168
export const DEFAULT_TIDY_INTERVAL_HOURS = 72

export const DreamModeSchedule = z.object({
  enabled: z.boolean(),
  intervalHours: z.number().int().min(DREAM_INTERVAL_HOURS_MIN).max(DREAM_INTERVAL_HOURS_MAX),
})
export type DreamModeSchedule = z.infer<typeof DreamModeSchedule>

export const DreamSettingsConfig = z.object({
  enabled: z.boolean(),
  intervalHours: z.number().int().min(DREAM_INTERVAL_HOURS_MIN).max(DREAM_INTERVAL_HOURS_MAX),
  crossMemory: DreamModeSchedule.optional(),
  tidy: DreamModeSchedule.optional(),
})
export type DreamSettingsConfig = z.infer<typeof DreamSettingsConfig>

export const UpdateDreamSettingsInput = z.object({
  enabled: z.boolean().optional(),
  intervalHours: z
    .number()
    .int()
    .min(DREAM_INTERVAL_HOURS_MIN)
    .max(DREAM_INTERVAL_HOURS_MAX)
    .optional(),
  crossMemory: DreamModeSchedule.partial().optional(),
  tidy: DreamModeSchedule.partial().optional(),
})
export type UpdateDreamSettingsInput = z.infer<typeof UpdateDreamSettingsInput>

export const EmbeddingCoverage = z.object({
  total: z.number().int(),
  embedded: z.number().int(),
  model: z.string().nullable(),
})
export type EmbeddingCoverage = z.infer<typeof EmbeddingCoverage>

export const ModelsSettingsResponse = z.object({
  providers: z.array(ModelProviderConfig),
  bindings: ModelBindingsConfig,
  dream: DreamSettingsConfig,
  embeddingCoverage: EmbeddingCoverage,
  hasMasterKey: z.boolean(),
})
export type ModelsSettingsResponse = z.infer<typeof ModelsSettingsResponse>

export const UpdateModelsSettingsRequest = z.object({
  providers: z
    .array(ModelProviderInput)
    .max(32, '最多配置 32 个渠道')
    .refine((list) => new Set(list.map((p) => p.id)).size === list.length, '渠道标识不能重复')
    .optional(),
  bindings: UpdateModelBindingsInput.optional(),
  dream: UpdateDreamSettingsInput.optional(),
})
export type UpdateModelsSettingsRequest = z.infer<typeof UpdateModelsSettingsRequest>

export const TestModelRequest = z
  .object({
    kind: ModelKind,
    baseUrl: ModelBaseUrl,
    model: ModelName,
    apiKey: ModelApiKey.optional(),
    useSavedKey: z.boolean().default(false),
    providerId: ModelProviderId.optional(),
    reasoningEffort: ReasoningEffort.optional(),
  })
  .refine((req) => !req.useSavedKey || Boolean(req.apiKey) || Boolean(req.providerId), {
    path: ['providerId'],
    message: '复用已保存密钥时须指定渠道标识',
  })
export type TestModelRequest = z.infer<typeof TestModelRequest>

export const TestModelResponse = z.object({
  ok: z.boolean(),
  latencyMs: z.number().int(),
  dimensions: z.number().int().optional(),
  error: z.string().optional(),
})
export type TestModelResponse = z.infer<typeof TestModelResponse>

export const RebuildEmbeddingsResponse = z.object({
  queued: z.number().int(),
})
export type RebuildEmbeddingsResponse = z.infer<typeof RebuildEmbeddingsResponse>
