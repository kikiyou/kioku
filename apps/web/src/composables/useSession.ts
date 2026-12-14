import type { Me } from '@kioku/contracts'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { ME_KEY, queryClient } from '../query'

export { ME_KEY }

// 未登录时返回 null 而不是抛错，页面与路由守卫都按 null 判断
export async function fetchMe(): Promise<Me | null> {
  try {
    return await api.me()
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null
    throw err
  }
}

export function loadMe(): Promise<Me | null> {
  return queryClient.fetchQuery({ queryKey: ME_KEY, queryFn: fetchMe })
}

export function useSession() {
  const me = useQuery({ queryKey: ME_KEY, queryFn: fetchMe })
  return { me }
}

// 供任意组件安全读取托管凭据模块开关（独立 SSR 单测未挂载 VueQueryPlugin 时默认视为启用；明确退出登录态 me === null 时收敛为 false）
export function useCredentialsEnabled() {
  try {
    useQueryClient()
  } catch {
    return computed(() => true)
  }
  const { me } = useSession()
  return computed(() => {
    const data = me.data.value
    if (data === null) return false
    return data?.features?.credentials ?? true
  })
}
