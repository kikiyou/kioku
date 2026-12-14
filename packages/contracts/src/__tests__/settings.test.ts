import { describe, expect, it } from 'vitest'

import {
  CREDENTIALS_DISABLED_CODE,
  DEFAULT_INSTANCE_FEATURES,
  FAST_SLOT_MODES,
  FeaturesSettingsResponse,
  InstanceFeatures,
  MODEL_SLOTS,
  ModelBindingsConfig,
  ModelProviderInput,
  ModelsSettingsResponse,
  TestModelRequest,
  UpdateFeaturesRequest,
  UpdateModelsSettingsRequest,
} from '../settings'
import { MeResponse, WhoAmIResponse } from '../auth'
import { SetupRequest } from '../setup'

describe('模型库与功能选用契约', () => {
  it('校验渠道与内嵌模型结构、唯一标识与地址规范化', () => {
    expect(MODEL_SLOTS).toEqual(['embedding', 'fast', 'organize'])
    expect(FAST_SLOT_MODES).toEqual(['inherit', 'custom'])

    const parsed = ModelProviderInput.parse({
      id: 'p_main',
      name: '  主力网关  ',
      baseUrl: 'https://api.example.com/v1///',
      apiKey: 'sk-test-token',
      models: [
        { id: 'm_embed', kind: 'embedding', model: 'text-embedding-3-large' },
        { id: 'm_fast', kind: 'chat_llm', model: 'gpt-4o-mini', label: '轻量快速' },
      ],
    })
    expect(parsed.name).toBe('主力网关')
    expect(parsed.baseUrl).toBe('https://api.example.com/v1')
    expect(parsed.enabled).toBe(true)
    expect(parsed.models).toHaveLength(2)

    expect(
      ModelProviderInput.safeParse({
        id: 'p_dup',
        name: '重复模型标识',
        baseUrl: 'https://api.example.com/v1',
        models: [
          { id: 'm1', kind: 'chat_llm', model: 'a' },
          { id: 'm1', kind: 'chat_llm', model: 'b' },
        ],
      }).success,
    ).toBe(false)

    const tooLongLabel = ModelProviderInput.safeParse({
      id: 'p_label',
      name: '超长显示名称测试',
      baseUrl: 'https://api.example.com/v1',
      models: [{ id: 'm1', kind: 'chat_llm', model: 'gpt-6.2-sol', label: 'a'.repeat(81) }],
    })
    expect(tooLongLabel.success).toBe(false)
    if (!tooLongLabel.success) {
      expect(tooLongLabel.error.issues[0]?.message).toBe('显示名称最多 80 个字符')
    }

    expect(
      UpdateModelsSettingsRequest.safeParse({
        providers: [
          { id: 'p1', name: '渠道一', baseUrl: 'https://a.example.com/v1', models: [] },
          { id: 'p1', name: '渠道二', baseUrl: 'https://b.example.com/v1', models: [] },
        ],
      }).success,
    ).toBe(false)
  })

  it('校验三槽位绑定与渠道测试参数', () => {
    const bindings = ModelBindingsConfig.parse({
      embedding: { modelRef: { providerId: 'p_main', modelId: 'm_embed' } },
      fast: { modelRef: null, reasoningEffort: 'low' },
      organize: {
        modelRef: { providerId: 'p_main', modelId: 'm_pro' },
        reasoningEffort: 'medium',
      },
    })
    expect(bindings.fast.mode).toBe('inherit')
    expect(bindings.fast.reasoningEffort).toBe('low')

    const resp = ModelsSettingsResponse.parse({
      providers: [
        {
          id: 'p_main',
          name: '主力网关',
          baseUrl: 'https://api.example.com/v1',
          hasApiKey: true,
          enabled: true,
          models: [
            { id: 'm_embed', kind: 'embedding', model: 'text-embedding-3-large' },
            { id: 'm_pro', kind: 'chat_llm', model: 'gpt-5' },
          ],
        },
      ],
      bindings,
      dream: { enabled: true, intervalHours: 24 },
      embeddingCoverage: { total: 10, embedded: 10, model: 'text-embedding-3-large' },
      hasMasterKey: true,
    })
    expect(resp.providers).toHaveLength(1)
    expect(resp.bindings.organize.reasoningEffort).toBe('medium')

    const testReq = TestModelRequest.parse({
      kind: 'chat_llm',
      baseUrl: 'https://api.example.com/v1/',
      model: 'gpt-5',
      useSavedKey: true,
      providerId: 'p_main',
      reasoningEffort: 'low',
    })
    expect(testReq.baseUrl).toBe('https://api.example.com/v1')
    expect(testReq.providerId).toBe('p_main')

    expect(
      TestModelRequest.safeParse({
        kind: 'chat_llm',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-5',
        useSavedKey: true,
      }).success,
    ).toBe(false)
  })

  it('校验系统功能开关契约及 Me / WhoAmI / Setup 兼容默认值', () => {
    expect(CREDENTIALS_DISABLED_CODE).toBe('credentials_disabled')
    expect(DEFAULT_INSTANCE_FEATURES).toEqual({ credentials: true })
    expect(InstanceFeatures.parse({ credentials: false })).toEqual({ credentials: false })
    expect(
      FeaturesSettingsResponse.parse({
        features: { credentials: false },
        storedCredentialCount: 3,
      }),
    ).toEqual({ features: { credentials: false }, storedCredentialCount: 3 })
    expect(UpdateFeaturesRequest.parse({ credentials: false })).toEqual({ credentials: false })
    expect(UpdateFeaturesRequest.parse({})).toEqual({})

    const me = MeResponse.parse({
      id: '11111111-1111-4111-8111-111111111111',
      username: 'owner',
      displayName: 'Owner',
      hasMasterKey: true,
      hasEmbeddingModel: false,
      hasChatModel: false,
      version: '1.4.0',
    })
    expect(me.features).toEqual({ credentials: true })

    const who = WhoAmIResponse.parse({
      accountName: 'Owner',
      key: {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Claude Code',
        prefix: 'kioku_123456',
        runtimeFamily: 'claudecode',
        envs: [],
        allowedRealms: null,
        canWrite: true,
        canResolveCredentials: false,
      },
      client: { slug: 'claudecode', name: 'Claude Code', runtimeFamily: 'claudecode' },
      features: { credentials: false },
    })
    expect(who.features).toEqual({ credentials: false })

    const setup = SetupRequest.parse({
      setupCode: 'SETUP-CODE-0001',
      username: 'owner',
      displayName: 'Owner',
      password: 'correct horse battery',
      features: { credentials: false },
    })
    expect(setup.features).toEqual({ credentials: false })
  })
})
