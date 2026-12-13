import { ErrorResponse, SUPPORTED_LOCALES, type Locale } from '@kioku/contracts'
import { afterEach, describe, expect, it } from 'vitest'

import { createApp, createSetupApp } from '../../app'
import { SetupGate } from '../../auth/setupCode'
import type { Db } from '../../db/client'
import type { SetupHost } from '../../http/env'
import { firstIssue } from '../../http/openapi'
import {
  getEnvDefaultLocale,
  interpolate,
  loadInstanceLocale,
  resolveRequestLocale,
  saveInstanceLocale,
  SERVER_MESSAGES,
  t,
  type ServerMessageKey,
} from '../index'

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]!).sort()
}

function createMockLocaleDb(initial?: unknown) {
  let stored = initial
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (stored === undefined ? [] : [{ value: stored }]),
        }),
      }),
    }),
    insert: () => ({
      values: (row: { value: unknown }) => ({
        onConflictDoUpdate: async () => {
          stored = row.value
        },
      }),
    }),
  } as unknown as Db
  return { db, getStored: () => stored }
}

describe('服务端多语言词典与核心函数', () => {
  const originalKiokuLocale = process.env.KIOKU_LOCALE
  const originalKiokuLang = process.env.KIOKU_LANG

  afterEach(() => {
    if (originalKiokuLocale === undefined) delete process.env.KIOKU_LOCALE
    else process.env.KIOKU_LOCALE = originalKiokuLocale
    if (originalKiokuLang === undefined) delete process.env.KIOKU_LANG
    else process.env.KIOKU_LANG = originalKiokuLang
  })

  it('三语词典键完全对齐、非空、占位符一致且英文词典无残留中文', () => {
    const baseKeys = Object.keys(SERVER_MESSAGES['zh-CN']).sort()
    expect(baseKeys.length).toBeGreaterThan(10)

    for (const locale of SUPPORTED_LOCALES) {
      const catalog = SERVER_MESSAGES[locale]
      expect(Object.keys(catalog).sort(), `keys for ${locale}`).toEqual(baseKeys)
      for (const key of baseKeys as ServerMessageKey[]) {
        const text = catalog[key]
        expect(text.trim().length, `${locale}.${key} non-empty`).toBeGreaterThan(0)
        expect(extractPlaceholders(text), `placeholders for ${locale}.${key}`).toEqual(
          extractPlaceholders(SERVER_MESSAGES['zh-CN'][key]),
        )
        if (locale === 'en') {
          expect(text, `en.${key} must not contain CJK`).not.toMatch(/[\u4e00-\u9fff]/)
        }
      }
    }
  })

  it('interpolate 与 t 正确替换命名占位符并保留未提供参数', () => {
    expect(interpolate('Hello {name}, {count} items', { name: 'Kioku', count: 3 })).toBe(
      'Hello Kioku, 3 items',
    )
    expect(interpolate('Keep {missing}', { other: 1 })).toBe('Keep {missing}')
    expect(t('zh-CN', 'access.realmOutOfScope', { realm: 'work' })).toBe(
      '场域 work 超出该访问密钥允许的范围',
    )
    expect(t('zh-TW', 'access.realmOutOfScope', { realm: 'work' })).toBe(
      '場域 work 超出此存取金鑰允許的範圍',
    )
    expect(t('en', 'access.realmOutOfScope', { realm: 'work' })).toBe(
      'Realm "work" is outside the allowed scope of this access key',
    )
  })

  it('getEnvDefaultLocale 按 KIOKU_LOCALE > KIOKU_LANG > 生产默认 en（测试默认 zh-CN）解析', () => {
    expect(getEnvDefaultLocale({})).toBe('en')
    expect(getEnvDefaultLocale({ VITEST: 'true' })).toBe('zh-CN')
    expect(getEnvDefaultLocale({ KIOKU_LANG: 'en_US.UTF-8' })).toBe('en')
    expect(getEnvDefaultLocale({ KIOKU_LOCALE: 'zh-TW', KIOKU_LANG: 'en' })).toBe('zh-TW')
    expect(getEnvDefaultLocale({ KIOKU_LOCALE: 'ja-JP', KIOKU_LANG: 'zh_HK' })).toBe('zh-TW')
  })

  it('resolveRequestLocale 优先采用 Accept-Language 否则回退实例默认语言', () => {
    expect(resolveRequestLocale('en-US,en;q=0.9', 'zh-CN')).toBe('en')
    expect(resolveRequestLocale('zh-HK,zh;q=0.8', 'zh-CN')).toBe('zh-TW')
    expect(resolveRequestLocale('ja-JP', 'zh-TW')).toBe('zh-TW')
    expect(resolveRequestLocale(undefined, 'en')).toBe('en')
    expect(resolveRequestLocale(null)).toBe('zh-CN')
  })

  it('loadInstanceLocale 与 saveInstanceLocale 正确读写设置表并优雅兜底', async () => {
    const empty = createMockLocaleDb()
    expect(await loadInstanceLocale(empty.db)).toBe('zh-CN')
    await saveInstanceLocale(empty.db, 'en')
    expect(empty.getStored()).toBe('en')
    expect(await loadInstanceLocale(empty.db)).toBe('en')

    const objFormat = createMockLocaleDb({ locale: 'zh-TW' })
    expect(await loadInstanceLocale(objFormat.db)).toBe('zh-TW')

    const stubDb = {} as Db
    expect(await loadInstanceLocale(stubDb)).toBe('zh-CN')
  })
})

describe('HTTP 请求语言中间件与错误本地化', () => {
  const originalKiokuLocale = process.env.KIOKU_LOCALE

  afterEach(() => {
    if (originalKiokuLocale === undefined) delete process.env.KIOKU_LOCALE
    else process.env.KIOKU_LOCALE = originalKiokuLocale
  })

  it('按 Accept-Language 与实例默认语言本地化 404 与 Zod 校验错误', async () => {
    const mock = createMockLocaleDb('zh-TW')
    const app = createApp({
      db: mock.db,
      cookieSecure: true,
      masterKey: null,
      jobs: null,
    })

    // 无请求头时回退实例默认语言 zh-TW
    const notFoundDefault = await app.request('/v1/does-not-exist')
    expect(notFoundDefault.status).toBe(404)
    expect(ErrorResponse.parse(await notFoundDefault.json()).error).toBe('介面不存在')

    // 显式英文请求头覆盖实例语言
    const notFoundEn = await app.request('/v1/does-not-exist', {
      headers: { 'accept-language': 'en-US,en;q=0.9' },
    })
    expect(notFoundEn.status).toBe(404)
    expect(ErrorResponse.parse(await notFoundEn.json()).error).toBe('Endpoint not found')

    // 校验错误按请求语言经 firstIssue 翻译
    const invalidSetupEn = await app.request('/v1/setup', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept-language': 'en',
      },
      body: JSON.stringify({
        setupCode: '',
        username: 'owner',
        displayName: 'Owner',
        password: 'correct horse battery',
      }),
    })
    expect(invalidSetupEn.status).toBe(400)
    expect(ErrorResponse.parse(await invalidSetupEn.json()).error).toBe(
      'setupCode: Please enter the setup code',
    )

    const invalidSetupTw = await app.request('/v1/setup', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept-language': 'zh-HK',
      },
      body: JSON.stringify({
        setupCode: '',
        username: 'owner',
        displayName: 'Owner',
        password: 'correct horse battery',
      }),
    })
    expect(invalidSetupTw.status).toBe(400)
    expect(ErrorResponse.parse(await invalidSetupTw.json()).error).toBe('setupCode：請填寫初始化碼')

    expect(
      firstIssue({ issues: [{ path: ['title'], message: '标题不能为空' }] }, 'en' satisfies Locale),
    ).toBe('title: Title cannot be empty')
  })

  it('setup 模式按 Accept-Language 与环境变量回退本地化 503 错误', async () => {
    process.env.KIOKU_LOCALE = 'zh-TW'
    let state: 'missing' | 'unavailable' = 'missing'
    const host: SetupHost = {
      gate: new SetupGate('test-setup-code-123456'),
      migrationsFolder: '.',
      masterKey: false,
      database: () => ({ state, source: null, url: null, check: null }),
      exclusive: async (fn) => fn(),
      activate: async () => 'switched',
    }
    const setupApp = createSetupApp({ host, trustedProxies: 0 })

    const resTw = await setupApp.request('/v1/anything')
    expect(resTw.status).toBe(503)
    expect(ErrorResponse.parse(await resTw.json()).error).toBe('資料庫尚未設定')

    const resEn = await setupApp.request('/v1/anything', {
      headers: { 'accept-language': 'en' },
    })
    expect(resEn.status).toBe(503)
    expect(ErrorResponse.parse(await resEn.json()).error).toBe('Database is not configured')

    state = 'unavailable'
    const resUnavailEn = await setupApp.request('/v1/anything', {
      headers: { 'accept-language': 'en' },
    })
    expect(resUnavailEn.status).toBe(503)
    expect(ErrorResponse.parse(await resUnavailEn.json()).error).toBe(
      'Database is temporarily unavailable',
    )
  })
})
