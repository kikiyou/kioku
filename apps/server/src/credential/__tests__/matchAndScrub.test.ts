import type { CredentialMeta } from '@kioku/contracts'
import { afterEach, describe, expect, it } from 'vitest'

import {
  filterAndRankCredentials,
  matchQueryTier,
  matchUrlEndpoints,
  parseNormalizedEndpoint,
} from '../match'
import {
  checkAndConsumeRevealRateLimit,
  resetRevealRateLimitForTest,
  REVEAL_RATE_MAX_CALLS,
  REVEAL_RATE_WINDOW_MS,
} from '../revealRateLimit'
import {
  getSecretScrubberStatsForTest,
  prepareEmbeddingQuery,
  recordScrubSecrets,
  resetSecretScrubberForTest,
  SCRUB_MAX_TOTAL_BYTES,
  SCRUB_REPLACEMENT,
  SCRUB_TTL_MS,
  SCRUB_URL_ENCODE_MAX_CHARS,
  scrubAutoCaptureText,
  scrubTurnText,
  SECRET_PATTERN_REPLACEMENT,
} from '../secretScrubber'
import { credentialToolset, supportsKiokuRun } from '../toolset'

function makeCred(
  overrides: Partial<CredentialMeta> & { slug: string; label: string },
): CredentialMeta {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    description: null,
    kind: 'login',
    primaryField: 'password',
    fieldMeta: [{ name: 'password', secret: true }],
    uris: [],
    username: null,
    tags: [],
    allowedRealms: ['work'],
    lastUsedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('凭据匹配排序引擎、单一权限源、限频与 turn_buffer 回洗', () => {
  afterEach(() => {
    resetSecretScrubberForTest()
    resetRevealRateLimitForTest()
  })

  it('parseNormalizedEndpoint 与三档 URL 匹配覆盖 IP:端口、裸 IP、默认端口剥除、父域边界与多级后缀安全', () => {
    expect(parseNormalizedEndpoint('https://PANEL.Example.com:443/admin')).toEqual({
      host: 'panel.example.com',
      port: null,
      isIp: false,
    })
    expect(parseNormalizedEndpoint('example.com:80')).toEqual({
      host: 'example.com',
      port: null,
      isIp: false,
    })
    expect(parseNormalizedEndpoint('192.0.2.20:5001')).toEqual({
      host: '192.0.2.20',
      port: 5001,
      isIp: true,
    })
    expect(parseNormalizedEndpoint('[::1]:8080')).toEqual({
      host: '::1',
      port: 8080,
      isIp: true,
    })

    const qPort5001 = parseNormalizedEndpoint('http://192.0.2.20:5001/webman')!
    const sPort5001 = parseNormalizedEndpoint('192.0.2.20:5001')!
    const sPort8006 = parseNormalizedEndpoint('192.0.2.20:8006')!
    const sBareIp = parseNormalizedEndpoint('192.0.2.20')!
    expect(matchUrlEndpoints(qPort5001, sPort5001)).toBe(1)
    expect(matchUrlEndpoints(qPort5001, sBareIp)).toBe(2)
    // 查询明确端口时不混入同 IP 的其他端口
    expect(matchUrlEndpoints(qPort5001, sPort8006)).toBeNull()

    // 裸 IP 查询列出该机全部端口
    const qBareIp = parseNormalizedEndpoint('192.0.2.20')!
    expect(matchUrlEndpoints(qBareIp, sBareIp)).toBe(1)
    expect(matchUrlEndpoints(qBareIp, sPort5001)).toBe(2)
    expect(matchUrlEndpoints(qBareIp, sPort8006)).toBe(2)

    // IP 严禁子串/前缀误匹配（.1 绝不配 .10）
    expect(
      matchUrlEndpoints(
        parseNormalizedEndpoint('192.0.2.1')!,
        parseNormalizedEndpoint('192.0.2.10')!,
      ),
    ).toBeNull()

    // 域名按点号边界父域匹配，拒绝 badexample.com 与无 PSL 截尾误匹配
    const qSub = parseNormalizedEndpoint('https://dash.example.com/login')!
    expect(matchUrlEndpoints(qSub, parseNormalizedEndpoint('https://example.com')!)).toBe(3)
    expect(
      matchUrlEndpoints(
        parseNormalizedEndpoint('https://badexample.com')!,
        parseNormalizedEndpoint('https://example.com')!,
      ),
    ).toBeNull()

    // 多级后缀安全：a.example.com.cn 不归并匹配 b.example.com.cn，但命中父域 example.com.cn
    const qCnA = parseNormalizedEndpoint('https://a.example.com.cn')!
    expect(matchUrlEndpoints(qCnA, parseNormalizedEndpoint('https://b.example.com.cn')!)).toBeNull()
    expect(matchUrlEndpoints(qCnA, parseNormalizedEndpoint('https://example.com.cn')!)).toBe(3)
  })

  it('四档关键词匹配排序与截断提示严格遵循优先级与时间倒序', () => {
    const items = [
      makeCred({
        slug: 'misc-note',
        label: '备用后台',
        description: '用于访问 alpha 集群',
        updatedAt: '2026-12-05T00:00:00.000Z',
      }),
      makeCred({
        slug: 'alpha-web',
        label: '内网面板',
        uris: ['https://alpha.example.com'],
        username: 'ops',
        updatedAt: '2026-12-02T00:00:00.000Z',
      }),
      makeCred({
        slug: 'portal-main',
        label: 'Alpha 主控制台',
        updatedAt: '2026-12-01T00:00:00.000Z',
      }),
      makeCred({
        slug: 'alpha',
        label: '主账号',
        updatedAt: '2026-11-10T00:00:00.000Z',
      }),
    ]

    expect(matchQueryTier('alpha', items[3]!)).toBe(1)
    expect(matchQueryTier('alpha', items[2]!)).toBe(2)
    expect(matchQueryTier('alpha', items[1]!)).toBe(3)
    expect(matchQueryTier('alpha', items[0]!)).toBe(4)
    // 单字符词元不因 label.startsWith 误判为 Tier 2
    expect(matchQueryTier('a', items[2]!)).toBe(4)

    const ranked = filterAndRankCredentials(items, { query: 'alpha', limit: 3 })
    expect(ranked.total).toBe(4)
    expect(ranked.truncated).toBe(true)
    expect(ranked.items.map((c) => c.slug)).toEqual(['alpha', 'portal-main', 'alpha-web'])

    // 同级按 lastUsedAt DESC NULLS LAST, updatedAt DESC 排序
    const tieItems = [
      makeCred({
        slug: 'b-used',
        label: 'Beta',
        lastUsedAt: '2026-12-09T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      }),
      makeCred({
        slug: 'a-newer',
        label: 'Beta',
        lastUsedAt: null,
        updatedAt: '2026-12-10T00:00:00.000Z',
      }),
    ]
    const tieRanked = filterAndRankCredentials(tieItems, { query: 'beta' })
    expect(tieRanked.items.map((c) => c.slug)).toEqual(['b-used', 'a-newer'])
  })

  it('credentialToolset 单一权限矩阵与 supportsKiokuRun 宿主判定一致', () => {
    expect(
      credentialToolset({
        allowedRealms: [],
        canWrite: true,
        canResolveCredentials: true,
        canRevealCredentials: true,
      }),
    ).toEqual({ list: false, save: false, reveal: false })

    expect(
      credentialToolset({
        allowedRealms: ['work'],
        canWrite: true,
        canResolveCredentials: false,
        canRevealCredentials: false,
      }),
    ).toEqual({ list: false, save: false, reveal: false })

    expect(
      credentialToolset({
        allowedRealms: ['work'],
        canWrite: false,
        canResolveCredentials: true,
        canRevealCredentials: false,
      }),
    ).toEqual({ list: true, save: false, reveal: false })

    expect(
      credentialToolset({
        allowedRealms: ['work'],
        canWrite: true,
        canResolveCredentials: true,
        canRevealCredentials: false,
      }),
    ).toEqual({ list: true, save: true, reveal: false })

    expect(
      credentialToolset({
        allowedRealms: null,
        canWrite: true,
        canResolveCredentials: true,
        canRevealCredentials: true,
      }),
    ).toEqual({ list: true, save: true, reveal: true })

    expect(supportsKiokuRun('claudecode')).toBe(true)
    expect(supportsKiokuRun('hob')).toBe(false)
  })

  it('secretScrubber 严守最短 8 字符门槛、长串优先替换与 15 分钟 TTL 过期', () => {
    const t0 = 1_700_000_000_000
    recordScrubSecrets(['short7!', 'super-secret-pass', 'postgres://u:super-secret-pass@h/db'], t0)

    const scrubbed = scrubTurnText(
      'short=short7! dsn=postgres://u:super-secret-pass@h/db pass=super-secret-pass',
      t0 + 1_000,
    )
    expect(scrubbed).toContain('short=short7!')
    expect(scrubbed).toBe(`short=short7! dsn=${SCRUB_REPLACEMENT} pass=${SCRUB_REPLACEMENT}`)

    // 过期后不再替换
    const afterTtl = scrubTurnText('pass=super-secret-pass', t0 + SCRUB_TTL_MS + 1)
    expect(afterTtl).toBe('pass=super-secret-pass')

    // 多行私钥（CRLF/LF 互换、单行 key body 跳过 PEM 头尾）、JSON 转义与 URL 编码变体均回洗
    const pemBegin = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
    const pemEnd = ['-----END', 'PRIVATE KEY-----'].join(' ')
    const pemKey = [
      pemBegin,
      'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj',
      'K9xLmNpQrStUvWxYz0123456789abcdef',
      pemEnd,
    ].join('\n')
    const specialSecret = 'P@ss"word/with+space&q=1'
    recordScrubSecrets([pemKey, specialSecret], t0)

    // CRLF 整串与单独一行 body 均脱敏，PEM 公共头尾不被误洗
    const crlfPem = pemKey.replace(/\n/g, '\r\n')
    expect(scrubTurnText(`key:\r\n${crlfPem}`, t0 + 1_000)).toBe(`key:\r\n${SCRUB_REPLACEMENT}`)
    const singleLine = scrubTurnText(
      `header=${pemBegin} line=K9xLmNpQrStUvWxYz0123456789abcdef`,
      t0 + 1_000,
    )
    expect(singleLine).toContain(pemBegin)
    expect(singleLine).not.toContain('K9xLmNpQrStUvWxYz0123456789abcdef')
    expect(singleLine).toContain(SCRUB_REPLACEMENT)

    // JSON 转义与 URL 编码变体均脱敏
    const jsonEscaped = JSON.stringify(specialSecret).slice(1, -1)
    const urlEncoded = encodeURIComponent(specialSecret)
    const encodedTurn = scrubTurnText(`json="${jsonEscaped}" url=${urlEncoded}`, t0 + 1_000)
    expect(encodedTurn).not.toContain(jsonEscaped)
    expect(encodedTurn).not.toContain(urlEncoded)
    expect(encodedTurn).toBe(`json="${SCRUB_REPLACEMENT}" url=${SCRUB_REPLACEMENT}`)
  })

  it('secretScrubber 不误洗 .env 与服务账号 JSON 普通配置行，同时提取内嵌 PEM 主体并受总字节上限约束', () => {
    const t0 = 1_700_000_000_000
    const pemBegin = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
    const pemEnd = ['-----END', 'PRIVATE KEY-----'].join(' ')

    const dotenvBlob = [
      'DATABASE_HOST=localhost',
      'DATABASE_PORT=5432',
      'SERVICE_ENV=staging-cluster',
      'APP_SECRET=DotEnvSecretToken#2026',
    ].join('\n')
    const saPemLine = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQD'
    const saJson = JSON.stringify(
      {
        type: 'service_account',
        project_id: 'demo-project-1234',
        token_uri: 'https://oauth2.googleapis.com/token',
        private_key: `${pemBegin}\n${saPemLine}\n${pemEnd}\n`,
      },
      null,
      2,
    )

    recordScrubSecrets([dotenvBlob, saJson], t0)

    // 普通配置行绝不误洗
    const normalReply = [
      '本地配置 DATABASE_HOST=localhost，端口 5432',
      '"type": "service_account",',
      '"token_uri": "https://oauth2.googleapis.com/token"',
    ].join('\n')
    expect(scrubTurnText(normalReply, t0 + 1_000)).toBe(normalReply)

    // 整段 .env、整段 JSON 以及内嵌 PEM 密钥主体行均正常回洗
    expect(scrubTurnText(`leaked:\n${dotenvBlob}`, t0 + 1_000)).toBe(
      `leaked:\n${SCRUB_REPLACEMENT}`,
    )
    const leakedPemLine = scrubTurnText(`key_chunk=${saPemLine}`, t0 + 1_000)
    expect(leakedPemLine).toBe(`key_chunk=${SCRUB_REPLACEMENT}`)

    // 超长文本不生成 URL 编码变体，且多条大值始终受 SCRUB_MAX_TOTAL_BYTES 硬约束
    resetSecretScrubberForTest()
    const longSpecial = `/${'A'.repeat(SCRUB_URL_ENCODE_MAX_CHARS + 50)}`
    recordScrubSecrets([longSpecial], t0)
    expect(scrubTurnText(encodeURIComponent(longSpecial), t0 + 1_000)).toBe(
      encodeURIComponent(longSpecial),
    )

    resetSecretScrubberForTest()
    const largeChunk = 'X'.repeat(500_000)
    for (let i = 0; i < 30; i++) {
      recordScrubSecrets([`${String(i).padStart(4, '0')}-${largeChunk}`], t0 + i)
    }
    const stats = getSecretScrubberStatsForTest()
    expect(stats.totalBytes).toBeLessThanOrEqual(SCRUB_MAX_TOTAL_BYTES)
  })

  it('revealRateLimit 限制单密钥 10 分钟 20 次并按密钥隔离', () => {
    const t0 = 1_700_000_000_000
    for (let i = 0; i < REVEAL_RATE_MAX_CALLS; i++) {
      expect(checkAndConsumeRevealRateLimit('key-a', t0 + i * 100).allowed).toBe(true)
    }
    const blocked = checkAndConsumeRevealRateLimit('key-a', t0 + 5_000)
    expect(blocked.allowed).toBe(false)
    if (!blocked.allowed) expect(blocked.retryAfterSeconds).toBeGreaterThan(0)

    // 其他密钥不受影响
    expect(checkAndConsumeRevealRateLimit('key-b', t0 + 5_000).allowed).toBe(true)

    // 窗口滑过后自动恢复
    expect(checkAndConsumeRevealRateLimit('key-a', t0 + REVEAL_RATE_WINDOW_MS + 1).allowed).toBe(
      true,
    )
  })

  it('scrubAutoCaptureText 叠加托管凭据 LRU 与高置信密钥模式脱敏，并清理未闭合 PEM 主体且对占位符零误报', () => {
    const t0 = 1_700_000_000_000
    const managedSecret = 'ManagedVault#Pass2026'
    recordScrubSecrets([managedSecret], t0)

    const openaiKey = ['sk', 'proj', 'SyntheticTestKey1234567890abcd'].join('-')
    const githubPat = ['ghp', 'SyntheticGitHubToken1234567890'].join('_')
    const awsKey = ['AKIA', 'SYNTHETIC1234567'].join('')
    const dbUri = ['postgres://svc_app', 'Pr0dSynthPass99@db.prod.internal:5432/orders'].join(':')
    const jwt = [
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'eyJzdWIiOiJ1c2VyLTQyIiwicm9sZSI6ImFkbWluIn0',
      'K9xM2pQ7wV4nB8zL1tR6yF3cH5dJ0sA',
    ].join('.')
    const pemBegin = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ')
    const pemBody1 = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj'
    const pemBody2 = 'K9xLmNpQrStUvWxYz0123456789abcdef=='

    const multilineUnclosedPem = [
      pemBegin,
      'Proc-Type: 4,ENCRYPTED',
      'DEK-Info: AES-128-CBC,0123456789ABCDEF',
      '',
      pemBody1,
      pemBody2,
      '请检查为什么 SSH 认证失败',
    ].join('\n')

    const sample = [
      `vault=${managedSecret}`,
      `openai=${openaiKey}`,
      `gh=${githubPat}`,
      `aws=${awsKey}`,
      `dsn=${dbUri}`,
      `Authorization: Bearer ${jwt}`,
      multilineUnclosedPem,
    ].join('\n')

    const scrubbed = scrubAutoCaptureText(sample, t0 + 1_000)
    expect(scrubbed).toContain(`vault=${SCRUB_REPLACEMENT}`)
    expect(scrubbed).toContain(`openai=${SECRET_PATTERN_REPLACEMENT}`)
    expect(scrubbed).toContain(`gh=${SECRET_PATTERN_REPLACEMENT}`)
    expect(scrubbed).toContain(`aws=${SECRET_PATTERN_REPLACEMENT}`)
    expect(scrubbed).toContain(`dsn=${SECRET_PATTERN_REPLACEMENT}`)
    expect(scrubbed).toContain(`Authorization: Bearer ${SECRET_PATTERN_REPLACEMENT}`)
    expect(scrubbed).toContain('请检查为什么 SSH 认证失败')
    for (const secret of [
      managedSecret,
      openaiKey,
      githubPat,
      awsKey,
      dbUri,
      jwt,
      pemBody1,
      pemBody2,
    ]) {
      expect(scrubbed).not.toContain(secret)
    }
    // 幂等性：再次执行输出不变
    expect(scrubAutoCaptureText(scrubbed, t0 + 1_000)).toBe(scrubbed)

    // 单行空格压平与 JSON 字面 \n 的未闭合 PEM 同样清理主体且不误吞后续正常字段
    const flatUnclosed = `${pemBegin} ${pemBody1} ${pemBody2} 帮我排查端口超时`
    expect(scrubAutoCaptureText(flatUnclosed, t0 + 1_000)).toBe(
      `${SECRET_PATTERN_REPLACEMENT} 帮我排查端口超时`,
    )
    const jsonEscapedPem = `{"private_key":"${pemBegin}\\n${pemBody1}\\nABcd1234","project":"kioku"}`
    const scrubbedJson = scrubAutoCaptureText(jsonEscapedPem, t0 + 1_000)
    expect(scrubbedJson).toBe(`{"private_key":"${SECRET_PATTERN_REPLACEMENT}","project":"kioku"}`)

    // 占位符连接串、示例 JWT 与普通代码/哈希零误报
    const safeText = [
      'postgres://kioku:kioku@localhost:55432/kioku',
      'postgres://admin:RealPass99@db.example.com:5432/app',
      'commit 3edf4a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f 和 m-nw335m',
    ].join('\n')
    expect(scrubAutoCaptureText(safeText, t0 + 1_000)).toBe(safeText)

    // 双通道区间合并：LRU 存私钥 A（共享 OpenSSH 首行）时，未闭合私钥 B 其余主体同样完整脱敏；多行 .env 整块不被拆破
    const sharedOpenSshLine =
      'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW'
    const openSshBegin = ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' ')
    const openSshEnd = ['-----END', 'OPENSSH PRIVATE KEY-----'].join(' ')
    const openSshKeyA = [
      openSshBegin,
      sharedOpenSshLine,
      ['QyNTUxOQAAACB', 'SyntheticBodyOne', '111111111111111111111111'].join(''),
      openSshEnd,
    ].join('\n')
    const secondPemBody = ['QyNTUxOQAAACB', 'SyntheticBodyTwo', '9876543210abcdef9876543210'].join(
      '',
    )
    const dotenvWithOpenAi = [
      `OPENAI_API_KEY=${openaiKey}`,
      'CUSTOM_APP_SECRET=NonPrefixedDotEnvSecret#2026',
    ].join('\n')
    recordScrubSecrets([openSshKeyA, dotenvWithOpenAi], t0)

    const unclosedKeyB = `${openSshBegin}\n${sharedOpenSshLine}\n${secondPemBody}\n请排查 SSH 登录失败`
    const scrubbedKeyB = scrubAutoCaptureText(unclosedKeyB, t0 + 1_000)
    expect(scrubbedKeyB).toBe(`${SECRET_PATTERN_REPLACEMENT}\n请排查 SSH 登录失败`)
    expect(scrubbedKeyB).not.toContain(sharedOpenSshLine)
    expect(scrubbedKeyB).not.toContain(secondPemBody)

    expect(scrubAutoCaptureText(`配置如下：\n${dotenvWithOpenAi}`, t0 + 1_000)).toBe(
      `配置如下：\n${SCRUB_REPLACEMENT}`,
    )

    // 未闭合 PEM 紧跟省略号 ...、句末 .、截断尾标 -----END PRIV 与无分隔符紧贴头均完整清理主体
    expect(scrubAutoCaptureText(`${pemBegin}\n${pemBody1}...`, t0 + 1_000)).toBe(
      `${SECRET_PATTERN_REPLACEMENT}...`,
    )
    expect(scrubAutoCaptureText(`${pemBegin}\n${pemBody1}.`, t0 + 1_000)).toBe(
      `${SECRET_PATTERN_REPLACEMENT}.`,
    )
    expect(scrubAutoCaptureText(`${pemBegin} ${pemBody1}-----END PRIV`, t0 + 1_000)).toBe(
      `${SECRET_PATTERN_REPLACEMENT}-----END PRIV`,
    )
    expect(scrubAutoCaptureText(`${pemBegin}${pemBody1}\n排查端口`, t0 + 1_000)).toBe(
      `${SECRET_PATTERN_REPLACEMENT}\n排查端口`,
    )

    // 未闭合 PEM 后接空行段落、首字母大写英文词与纯数字端口号绝不过度吞噬
    const pemFollowedByEnglish = [
      pemBegin,
      pemBody1,
      '',
      'Postgres 5432 ConnectionRefused',
      'Error 4010 Timeout Failed',
    ].join('\n')
    expect(scrubAutoCaptureText(pemFollowedByEnglish, t0 + 1_000)).toBe(
      `${SECRET_PATTERN_REPLACEMENT}\n\nPostgres 5432 ConnectionRefused\nError 4010 Timeout Failed`,
    )
    expect(
      prepareEmbeddingQuery(`${pemBegin}\n${pemBody1}\nNginx 401 鉴权失败`, 2_000, t0 + 1_000),
    ).toEqual({
      query: 'Nginx 401 鉴权失败',
      redacted: true,
    })
    expect(
      scrubAutoCaptureText(
        `${pemBegin}\n${pemBody1}==\nConnectionRefusedErrorNextLine`,
        t0 + 1_000,
      ),
    ).toBe(`${SECRET_PATTERN_REPLACEMENT}\nConnectionRefusedErrorNextLine`)

    // 多层嵌套子串 LRU 在双指针归并下严格遵循长串优先且完整覆盖全部重复出现
    resetSecretScrubberForTest()
    const basePart = 'NestSec99'
    const midPart = `mid-${basePart}-end`
    const fullPart = `full-${midPart}-tail`
    recordScrubSecrets([basePart, midPart, fullPart], t0)
    expect(scrubTurnText(`${basePart} | ${fullPart} | ${midPart} | ${basePart}`, t0 + 1_000)).toBe(
      `${SCRUB_REPLACEMENT} | ${SCRUB_REPLACEMENT} | ${SCRUB_REPLACEMENT} | ${SCRUB_REPLACEMENT}`,
    )
  })

  it('prepareEmbeddingQuery 先剥离托管凭据与高置信密钥再截断，且不改动普通查询', () => {
    const t0 = 1_700_000_000_000
    const managedSecret = 'VaultQuery#Secret99'
    recordScrubSecrets([managedSecret], t0)

    // 普通查询（含占位示例与短 ID）原样返回，redacted=false
    const normal = '查询 m-nw335m 与 postgres://kioku:kioku@localhost:55432/kioku   双空格保留'
    expect(prepareEmbeddingQuery(normal, 2_000, t0 + 1_000)).toEqual({
      query: normal,
      redacted: false,
    })

    // 混合查询：剥离为空格，不引入占位词污染向量语义
    const openaiKey = ['sk', 'proj', 'QueryStripTest1234567890abcdef'].join('-')
    const mixed = prepareEmbeddingQuery(
      `排查 ${managedSecret} 和 ${openaiKey} 导致的 401 鉴权失败`,
      2_000,
      t0 + 1_000,
    )
    expect(mixed.redacted).toBe(true)
    expect(mixed.query).toBe('排查 和 导致的 401 鉴权失败')
    expect(mixed.query).not.toContain('REDACTED')

    // 纯密钥剥离为空串
    expect(prepareEmbeddingQuery(openaiKey, 2_000, t0 + 1_000)).toEqual({
      query: '',
      redacted: true,
    })

    // 跨越截断边界的超长未闭合 PEM：先剥离整段私钥主体再截断，保留结尾提问
    const pemBegin = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
    const pemLines = Array.from(
      { length: 45 },
      (_, idx) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj${String(idx).padStart(4, '0')}AAAA`,
    )
    const longQuery = `${pemBegin}\n${pemLines.join('\n')}\n部署集群 SSH 端口配置`
    expect(longQuery.length).toBeGreaterThan(2_000)
    const strippedLong = prepareEmbeddingQuery(longQuery, 2_000, t0 + 1_000)
    expect(strippedLong.redacted).toBe(true)
    expect(strippedLong.query).toBe('部署集群 SSH 端口配置')
    expect(strippedLong.query).not.toContain('MIIEvQIB')
  })
})
