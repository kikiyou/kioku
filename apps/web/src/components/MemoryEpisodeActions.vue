<script lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

import { t } from '../i18n'
import { icons } from '../icons'
import { settingsRoute } from '../routes'

export const EDITOR_ORGANIZE_ACTIONS = [
  { key: 'revise', labelKey: 'memories.editor.actionRevise', icon: icons.sparkles },
  { key: 'tidy', labelKey: 'memories.editor.actionTidy', icon: icons.tidy },
  { key: 'crossCheck', labelKey: 'memories.editor.actionCrossCheck', icon: icons.links },
] as const

export interface EditorOrganizeMenuInput {
  hasEmbeddingModel: boolean
  onRefine: () => void
  onTidy: () => void
  onCrossCheck: () => void
}

export function buildEditorOrganizeMenuItems(input: EditorOrganizeMenuInput): DropdownMenuItem[][] {
  const handlers = {
    revise: input.onRefine,
    tidy: input.onTidy,
    crossCheck: input.onCrossCheck,
  } as const
  return [
    EDITOR_ORGANIZE_ACTIONS.map((item) => ({
      label: t(item.labelKey),
      icon: item.icon,
      ...(item.key === 'crossCheck' && !input.hasEmbeddingModel
        ? { description: t('memories.editor.actionCrossCheckBasicDesc') }
        : {}),
      onSelect: handlers[item.key],
    })),
  ]
}

export interface EpisodeOrganizeMenuInput {
  dreamChecked: boolean
  hasChatModel: boolean
  hasEmbeddingModel: boolean
  busy: boolean
  includePromote?: boolean
  onPromote: () => void
  onOrganizeEpisode: () => void
  onMarkChecked: () => void
}

export function buildEpisodeOrganizeMenuItems(
  input: EpisodeOrganizeMenuInput,
): DropdownMenuItem[][] {
  const primary: DropdownMenuItem[] = []
  if (input.includePromote !== false) {
    primary.push({
      label: t('memories.editor.promoteEpisode'),
      icon: icons.promote,
      disabled: input.busy,
      onSelect: input.onPromote,
    })
  }
  primary.push({
    label: t('memories.editor.episodeOrganizeNow'),
    icon: icons.sparkles,
    disabled: !input.hasChatModel || input.busy,
    onSelect: input.onOrganizeEpisode,
  })
  if (!input.dreamChecked) {
    primary.push({
      label: t('memories.editor.episodeMarkChecked'),
      icon: icons.checkCircle,
      disabled: input.busy,
      onSelect: input.onMarkChecked,
    })
  }
  if (!input.hasChatModel) {
    return [
      primary,
      [
        { type: 'label', label: t('memories.editor.needChatModel') },
        {
          label: t('memories.editor.goConfigModels'),
          icon: icons.models,
          to: settingsRoute(input.hasEmbeddingModel ? 'routing' : 'models'),
        },
      ],
    ]
  }
  return [primary]
}

export interface MobileMoreMenuInput {
  isDeleted: boolean
  busy: boolean
  onOpenHistory: () => void
  onDelete: () => void
}

// 手机端阅读态顶栏「更多」菜单，统一收拢历史与删除操作（回收站恢复外露在顶栏主按钮）
export function buildMobileMoreMenuItems(input: MobileMoreMenuInput): DropdownMenuItem[][] {
  const primaryGroup: DropdownMenuItem[] = [
    {
      label: t('memories.editor.history'),
      icon: icons.history,
      onSelect: input.onOpenHistory,
    },
  ]
  const dangerGroup: DropdownMenuItem[] = [
    {
      label: input.isDeleted ? t('memories.editor.deletePermanent') : t('common.delete'),
      icon: icons.remove,
      color: 'error',
      disabled: input.busy,
      onSelect: input.onDelete,
    },
  ]
  return [primaryGroup, dangerGroup]
}
</script>

<script setup lang="ts">
import type { EntryDetailResponse } from '@kioku/contracts'
import { useToast } from '@nuxt/ui/composables'
import { useQueryClient } from '@tanstack/vue-query'
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'

const props = withDefaults(
  defineProps<{
    detail: EntryDetailResponse
    hasChatModel: boolean
    hasEmbeddingModel?: boolean
    disabled?: boolean
    promoting?: boolean
    includePromote?: boolean
    buttonClass?: string
  }>(),
  {
    hasEmbeddingModel: false,
    disabled: false,
    promoting: false,
    includePromote: true,
    buttonClass: undefined,
  },
)

const emit = defineEmits<{
  promote: []
  changed: [detail: EntryDetailResponse]
}>()

const toast = useToast()
const router = useRouter()
const queryClient = useQueryClient()

const organizing = ref(false)
const marking = ref(false)

async function organizeNow() {
  if (props.disabled || organizing.value || marking.value || !props.hasChatModel) return
  organizing.value = true
  try {
    const res = await api.runDream({
      mode: 'standard',
      targetShortIds: [props.detail.entry.shortId],
      forceRegenerate: true,
    })
    if (res.started) {
      toast.add({
        title:
          res.status === 'queued'
            ? t('memories.editor.toastEpisodeOrganizeQueued', { position: res.position ?? 1 })
            : t('memories.editor.toastEpisodeOrganizeStarted'),
        color: 'success',
        actions: [
          {
            label: t('memories.page.goOrganize'),
            icon: icons.listChecks,
            color: 'neutral',
            variant: 'outline',
            onClick: () => void router.push({ name: 'organize' }),
          },
        ],
      })
      void queryClient.invalidateQueries({ queryKey: ['inbox'] })
    } else {
      toast.add({
        title: res.reason ?? t('memories.page.batchAlreadyRunning'),
        color: 'neutral',
      })
    }
  } catch (err) {
    toast.add({
      title:
        err instanceof ApiError ? err.message : t('memories.editor.toastEpisodeOrganizeFailed'),
      color: 'error',
    })
  } finally {
    organizing.value = false
  }
}

async function markChecked() {
  if (props.disabled || organizing.value || marking.value || props.detail.entry.dreamChecked) return
  marking.value = true
  try {
    const updated = await api.markEpisodeChecked(props.detail.entry.shortId)
    const nextDetail: EntryDetailResponse = { ...props.detail, entry: updated }
    queryClient.setQueryData(['entry', props.detail.entry.shortId], nextDetail)
    void queryClient.invalidateQueries({ queryKey: ['inbox'] })
    emit('changed', nextDetail)
    toast.add({ title: t('memories.editor.toastEpisodeMarkedChecked'), color: 'success' })
  } catch (err) {
    toast.add({
      title:
        err instanceof ApiError ? err.message : t('memories.editor.toastEpisodeMarkCheckedFailed'),
      color: 'error',
    })
  } finally {
    marking.value = false
  }
}

const actionBusy = computed(
  () => props.disabled || props.promoting || organizing.value || marking.value,
)
const menuItems = computed<DropdownMenuItem[][]>(() =>
  buildEpisodeOrganizeMenuItems({
    dreamChecked: Boolean(props.detail.entry.dreamChecked),
    hasChatModel: props.hasChatModel,
    hasEmbeddingModel: props.hasEmbeddingModel,
    busy: actionBusy.value,
    includePromote: props.includePromote,
    onPromote: () => emit('promote'),
    onOrganizeEpisode: () => void organizeNow(),
    onMarkChecked: () => void markChecked(),
  }),
)

defineExpose({ organizeNow, markChecked })
</script>

<template>
  <UDropdownMenu :items="menuItems" :content="{ align: 'end' }" :ui="{ content: 'min-w-44' }">
    <UButton
      size="sm"
      color="neutral"
      variant="outline"
      :icon="icons.tidy"
      :trailing-icon="icons.chevronDown"
      :loading="promoting || organizing || marking"
      :disabled="actionBusy"
      :title="
        t(
          includePromote
            ? 'memories.editor.episodeOrganizeTitle'
            : 'memories.editor.episodeOrganizeMenuTitle',
        )
      "
      :class="buttonClass"
    >
      {{ t('memories.editor.organize') }}
    </UButton>
  </UDropdownMenu>
</template>
