import type { RuntimeFamily } from '@kioku/contracts'

import type { KeyPrincipal } from '../http/env'

export interface CredentialToolset {
  list: boolean
  save: boolean
  reveal: boolean
}

export type CredentialToolKeyScope = Pick<
  KeyPrincipal,
  'allowedRealms' | 'canWrite' | 'canResolveCredentials' | 'canRevealCredentials'
>

export interface CredentialToolsetOptions {
  credentialsEnabled?: boolean | undefined
}

// 单一凭据工具权限判定源：统一驱动 MCP 工具注册、三语引导文案与 MCP 403 审计分类
export function credentialToolset(
  key: CredentialToolKeyScope,
  options: CredentialToolsetOptions = {},
): CredentialToolset {
  if (options.credentialsEnabled === false) {
    return { list: false, save: false, reveal: false }
  }
  const isGenericOnly = key.allowedRealms !== null && key.allowedRealms.length === 0
  if (isGenericOnly || !key.canResolveCredentials) {
    return { list: false, save: false, reveal: false }
  }
  return {
    list: true,
    save: key.canWrite,
    reveal: key.canRevealCredentials,
  }
}

// 无 Shell 个人助理运行时不默认引导运行本地 kioku run 命令行
const SHELL_LESS_RUNTIMES = new Set<RuntimeFamily>(['hob'])

export function supportsKiokuRun(runtimeFamily?: RuntimeFamily): boolean {
  return !runtimeFamily || !SHELL_LESS_RUNTIMES.has(runtimeFamily)
}
