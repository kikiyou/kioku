<script setup lang="ts">
import {
  BUILTIN_ENVS,
  KEY_NAME_MAX,
  KeyName,
  localizeContractMessage,
  normalizeSlugList,
  SceneSlug,
  type ApiKeyView,
  type IssuedApiKeyResponse,
  type RuntimeFamily,
} from '@kioku/contracts'
import { useQuery } from '@tanstack/vue-query'
import { computed, nextTick, reactive, ref, watch } from 'vue'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import { useUnsavedGuard } from '../composables/unsavedChanges'
import { useCopy } from '../composables/useCopy'
import { useCredentialsEnabled } from '../composables/useSession'
import { activeLocale, t } from '../i18n'
import { icons } from '../icons'
import { isImeComposing } from '../keyboard'
import { countMatchingCredentials } from '../keyFilters'
import { envDisplayName } from '../labels'
import { RUNTIME_OPTIONS } from '../runtimes'
import { formatRelative } from '../time'
import ConsequenceModal from './ConsequenceModal.vue'
import CredentialPermissionSwitches from './CredentialPermissionSwitches.vue'
import RuntimeIcon from './RuntimeIcon.vue'
import SegmentedChoice from './SegmentedChoice.vue'
import NoteLine from './ui/NoteLine.vue'

type RealmMode = 'all' | 'scoped' | 'generic'

const props = withDefaults(
  defineProps<{
    editing: ApiKeyView | null
    knownRealms?: readonly string[]
  }>(),
  { knownRealms: () => [] },
)
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{
  saved: [item: ApiKeyView]
  requestRotate: [item: ApiKeyView]
  requestRevoke: [item: ApiKeyView]
}>()

const copy = useCopy()
const credentialsEnabled = useCredentialsEnabled()
const slugBtnUi = { label: 'truncate' }

const form = reactive({
  name: '',
  runtimeFamily: 'claudecode' as RuntimeFamily,
  envs: [] as string[],
  realmMode: 'all' as RealmMode,
  allowedRealms: [] as string[],
  focusRealms: [] as string[],
  canWrite: true,
  canResolveCredentials: true,
  canRevealCredentials: false,
})
const customEnv = ref('')
const customRealm = ref('')
const customFocusRealm = ref('')
const customEnvError = ref<string | null>(null)
const customRealmError = ref<string | null>(null)
const customFocusRealmError = ref<string | null>(null)
const nameInputRef = ref<{ inputRef?: HTMLInputElement | null } | null>(null)
const nameTouched = ref(false)
const discardConfirmOpen = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const issued = ref<IssuedApiKeyResponse | null>(null)

const realmModeOptions = computed(() => [
  { value: 'all' as const, label: t('settings.keys.realmAll') },
  { value: 'scoped' as const, label: t('settings.keys.realmScoped') },
  { value: 'generic' as const, label: t('settings.keys.realmGeneric') },
])

const effectiveCanResolve = computed(
  () => form.realmMode !== 'generic' && form.canResolveCredentials,
)
const effectiveCanReveal = computed(() => effectiveCanResolve.value && form.canRevealCredentials)

// 仅在启用托管凭据、开启「允许凭据注入」且抽屉打开时共享凭据元数据缓存，计算一行统计
const credentialsQuery = useQuery({
  queryKey: ['credentials'] as const,
  queryFn: () => api.credentials(),
  enabled: computed(
    () => credentialsEnabled.value && open.value && !issued.value && effectiveCanResolve.value,
  ),
  staleTime: 60_000,
})

function effectiveAllowedRealms(): string[] | null {
  if (form.realmMode === 'all') return null
  if (form.realmMode === 'generic') return []
  return normalizeSlugList(form.allowedRealms)
}

const matchingCredentialCount = computed(() => {
  const items = credentialsQuery.data.value?.items
  if (!items) return null
  return countMatchingCredentials(
    {
      canResolveCredentials: effectiveCanResolve.value,
      allowedRealms: effectiveAllowedRealms(),
    },
    items,
  )
})

const realmChoices = computed(() =>
  normalizeSlugList(['work', 'personal', ...props.knownRealms, ...form.allowedRealms]),
)

const focusRealmOptions = computed(() =>
  normalizeSlugList([
    'work',
    'personal',
    ...props.knownRealms,
    ...form.allowedRealms,
    ...form.focusRealms,
  ]),
)

const outOfScopeFocusRealms = computed(() => {
  if (form.realmMode === 'all') return []
  const allowed = form.realmMode === 'generic' ? [] : form.allowedRealms
  return form.focusRealms.filter((r) => !allowed.includes(r))
})

watch(open, (visible) => {
  if (!visible) {
    discardConfirmOpen.value = false
    return
  }
  issued.value = null
  error.value = null
  nameTouched.value = false
  discardConfirmOpen.value = false
  customEnv.value = ''
  customRealm.value = ''
  customFocusRealm.value = ''
  customEnvError.value = null
  customRealmError.value = null
  customFocusRealmError.value = null
  if (props.editing) {
    form.name = props.editing.name
    form.runtimeFamily = props.editing.runtimeFamily
    form.envs = [...props.editing.envs]
    form.realmMode =
      props.editing.allowedRealms === null
        ? 'all'
        : props.editing.allowedRealms.length === 0
          ? 'generic'
          : 'scoped'
    form.allowedRealms = [...(props.editing.allowedRealms ?? [])]
    form.focusRealms = [...(props.editing.focusRealms ?? [])]
    form.canWrite = props.editing.canWrite
    form.canResolveCredentials = props.editing.canResolveCredentials
    form.canRevealCredentials = props.editing.canRevealCredentials
  } else {
    form.name = ''
    form.runtimeFamily = 'claudecode'
    form.envs = []
    form.realmMode = 'all'
    form.allowedRealms = []
    form.focusRealms = []
    form.canWrite = true
    form.canResolveCredentials = credentialsEnabled.value
    form.canRevealCredentials = false
  }
})

watch(customEnv, () => {
  customEnvError.value = null
})

watch(customRealm, () => {
  customRealmError.value = null
})

watch(customFocusRealm, () => {
  customFocusRealmError.value = null
})

watch(
  () => form.realmMode,
  (mode) => {
    if (mode !== 'scoped') customRealmError.value = null
  },
)

const sameList = (
  a: readonly string[] | null | undefined,
  b: readonly string[] | null | undefined,
) =>
  (a === null || a === undefined) === (b === null || b === undefined) &&
  normalizeSlugList(a ?? []).join('\n') === normalizeSlugList(b ?? []).join('\n')

const hasPendingCustomInput = computed(
  () =>
    customEnv.value.trim().length > 0 ||
    (form.realmMode === 'scoped' && customRealm.value.trim().length > 0) ||
    customFocusRealm.value.trim().length > 0,
)

const isDirty = computed(() => {
  if (!props.editing) return true
  const nextAllowed = effectiveAllowedRealms()
  const nextFocus = form.focusRealms.length ? normalizeSlugList(form.focusRealms) : null
  const origFocus = props.editing.focusRealms?.length
    ? normalizeSlugList(props.editing.focusRealms)
    : null
  return (
    form.name.trim() !== props.editing.name ||
    form.runtimeFamily !== props.editing.runtimeFamily ||
    !sameList(form.envs, props.editing.envs) ||
    !sameList(nextAllowed, props.editing.allowedRealms) ||
    !sameList(nextFocus, origFocus) ||
    form.canWrite !== props.editing.canWrite ||
    (credentialsEnabled.value &&
      (effectiveCanResolve.value !== props.editing.canResolveCredentials ||
        effectiveCanReveal.value !== props.editing.canRevealCredentials)) ||
    hasPendingCustomInput.value
  )
})

const hasUnsavedChanges = computed(() => {
  if (props.editing) return isDirty.value
  return (
    form.name.trim().length > 0 ||
    form.runtimeFamily !== 'claudecode' ||
    form.envs.length > 0 ||
    form.realmMode !== 'all' ||
    form.focusRealms.length > 0 ||
    !form.canWrite ||
    (credentialsEnabled.value && (!effectiveCanResolve.value || effectiveCanReveal.value)) ||
    hasPendingCustomInput.value
  )
})
const hasActiveUnsavedDraft = computed(() => open.value && !issued.value && hasUnsavedChanges.value)
useUnsavedGuard(hasActiveUnsavedDraft, {
  leavesOn: (to, from) =>
    to.name !== from.name ||
    to.params.tab !== from.params.tab ||
    to.params.sub !== from.params.sub ||
    to.query.sub !== from.query.sub,
})

function parseCustomSlug(
  raw: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const parsed = SceneSlug.safeParse(raw.trim())
  if (parsed.success) return { ok: true, value: parsed.data }
  const issueMsg = parsed.error.issues[0]?.message
  return {
    ok: false,
    message: issueMsg
      ? localizeContractMessage(issueMsg, activeLocale.value)
      : t('settings.keys.modal.slugInvalid'),
  }
}

function toggleEnv(slug: string) {
  form.envs = form.envs.includes(slug)
    ? form.envs.filter((v) => v !== slug)
    : normalizeSlugList([...form.envs, slug])
}

function addEnv(): boolean {
  if (!customEnv.value.trim()) {
    customEnvError.value = null
    return true
  }
  const parsed = parseCustomSlug(customEnv.value)
  if (!parsed.ok) {
    customEnvError.value = parsed.message
    return false
  }
  if (!form.envs.includes(parsed.value)) {
    form.envs = normalizeSlugList([...form.envs, parsed.value])
  }
  customEnv.value = ''
  customEnvError.value = null
  return true
}

function toggleRealm(slug: string) {
  form.allowedRealms = form.allowedRealms.includes(slug)
    ? form.allowedRealms.filter((v) => v !== slug)
    : normalizeSlugList([...form.allowedRealms, slug])
}

function addRealm(): boolean {
  if (!customRealm.value.trim()) {
    customRealmError.value = null
    return true
  }
  const parsed = parseCustomSlug(customRealm.value)
  if (!parsed.ok) {
    customRealmError.value = parsed.message
    return false
  }
  if (!form.allowedRealms.includes(parsed.value)) {
    form.allowedRealms = normalizeSlugList([...form.allowedRealms, parsed.value])
  }
  customRealm.value = ''
  customRealmError.value = null
  return true
}

function toggleFocusRealm(slug: string) {
  form.focusRealms = form.focusRealms.includes(slug)
    ? form.focusRealms.filter((v) => v !== slug)
    : normalizeSlugList([...form.focusRealms, slug])
}

function addFocusRealm(): boolean {
  if (!customFocusRealm.value.trim()) {
    customFocusRealmError.value = null
    return true
  }
  const parsed = parseCustomSlug(customFocusRealm.value)
  if (!parsed.ok) {
    customFocusRealmError.value = parsed.message
    return false
  }
  if (!form.focusRealms.includes(parsed.value)) {
    form.focusRealms = normalizeSlugList([...form.focusRealms, parsed.value])
  }
  customFocusRealm.value = ''
  customFocusRealmError.value = null
  return true
}

function onCustomSlugEnter(event: KeyboardEvent, commit: () => boolean) {
  if (isImeComposing(event)) return
  event.preventDefault()
  commit()
}

function flushPendingCustomSlugs(): boolean {
  const envOk = !customEnv.value.trim() || addEnv()
  const realmOk = form.realmMode !== 'scoped' || !customRealm.value.trim() || addRealm()
  const focusOk = !customFocusRealm.value.trim() || addFocusRealm()
  return envOk && realmOk && focusOk
}

function onSlideoverOpenAutoFocus(event: Event) {
  event.preventDefault()
  const input = nameInputRef.value?.inputRef
  if (input) {
    input.focus({ preventScroll: true })
    return
  }
  void nextTick(() => {
    nameInputRef.value?.inputRef?.focus({ preventScroll: true })
  })
}

function requestClose() {
  if (issued.value || saving.value || discardConfirmOpen.value) return
  if (hasUnsavedChanges.value) {
    discardConfirmOpen.value = true
    return
  }
  open.value = false
}

function onSlideoverOpenChange(next: boolean) {
  if (!next) {
    requestClose()
  }
}

function confirmDiscardAndClose() {
  discardConfirmOpen.value = false
  open.value = false
}

const validationProblem = computed(() => {
  const parsed = KeyName.safeParse(form.name)
  if (parsed.success) return null
  const issueMsg = parsed.error.issues[0]?.message
  return issueMsg
    ? localizeContractMessage(issueMsg, activeLocale.value)
    : t('settings.keys.modal.nameRequired')
})

async function submit() {
  if (saving.value) return
  if (validationProblem.value) {
    nameTouched.value = true
    return
  }
  if (!flushPendingCustomSlugs()) {
    error.value =
      customEnvError.value ??
      customRealmError.value ??
      customFocusRealmError.value ??
      t('settings.keys.modal.fixInvalidSlugs')
    return
  }
  if (props.editing && !isDirty.value) return
  saving.value = true
  error.value = null
  try {
    const allowedRealms = effectiveAllowedRealms()
    const focusRealms = form.focusRealms.length ? normalizeSlugList(form.focusRealms) : null
    if (props.editing) {
      const updated = await api.updateKey(props.editing.id, {
        name: form.name.trim(),
        runtimeFamily: form.runtimeFamily,
        envs: form.envs,
        allowedRealms,
        focusRealms,
        canWrite: form.canWrite,
        ...(credentialsEnabled.value
          ? {
              canResolveCredentials: effectiveCanResolve.value,
              canRevealCredentials: effectiveCanReveal.value,
            }
          : {}),
      })
      open.value = false
      emit('saved', updated)
    } else {
      const res = await api.createKey({
        name: form.name.trim(),
        runtimeFamily: form.runtimeFamily,
        envs: form.envs,
        allowedRealms,
        focusRealms,
        canWrite: form.canWrite,
        canResolveCredentials: credentialsEnabled.value ? effectiveCanResolve.value : false,
        canRevealCredentials: credentialsEnabled.value ? effectiveCanReveal.value : false,
      })
      issued.value = res
      emit('saved', res.item)
    }
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : t('settings.keys.modal.saveFailed')
  } finally {
    saving.value = false
  }
}

function closeOnce() {
  issued.value = null
  open.value = false
}
</script>

<template>
  <!-- 460px 右滑编辑 / 签发抽屉 -->
  <USlideover
    :open="open && !issued"
    side="right"
    :title="editing ? t('settings.keys.modal.editTitle') : t('settings.keys.modal.issueTitle')"
    :description="
      editing
        ? `${editing.prefix} · ${
            editing.lastUsedAt
              ? t('settings.keys.modal.lastUsed', { time: formatRelative(editing.lastUsedAt) })
              : t('settings.keys.neverUsed')
          }`
        : t('settings.keys.modal.issueDesc')
    "
    :dismissible="!saving && !hasUnsavedChanges"
    :close="!saving"
    :content="{ onOpenAutoFocus: onSlideoverOpenAutoFocus }"
    :ui="{
      content: 'max-w-[460px] sm:max-w-[460px]',
      header: 'shrink-0',
      body: 'p-0 sm:p-0',
    }"
    @update:open="onSlideoverOpenChange"
    @close:prevent="requestClose"
  >
    <template #body>
      <div class="drawer-sections">
        <!-- 基本资料 -->
        <section class="k-drawer-section drawer-sec">
          <h3 class="drawer-sec-title">{{ t('settings.keys.modal.sectionBasic') }}</h3>
          <UFormField :label="t('settings.keys.modal.nameLabel')">
            <UInput
              ref="nameInputRef"
              v-model="form.name"
              :placeholder="t('settings.keys.modal.namePlaceholder')"
              class="w-full"
              :maxlength="KEY_NAME_MAX"
              @update:model-value="nameTouched = true"
              @blur="nameTouched = true"
            />
          </UFormField>

          <UFormField :label="t('settings.keys.modal.runtimeLabel')">
            <USelect
              v-model="form.runtimeFamily"
              :items="RUNTIME_OPTIONS"
              value-key="value"
              class="w-full"
            >
              <template #leading>
                <RuntimeIcon :family="form.runtimeFamily" :size="15" class="text-toned" />
              </template>
              <template #item-leading="{ item }">
                <RuntimeIcon
                  :family="item.value"
                  :size="15"
                  class="self-center text-toned group-data-highlighted:not-group-data-disabled:text-highlighted"
                />
              </template>
            </USelect>
          </UFormField>

          <div class="space-y-1.5">
            <p class="section-caption">
              <UIcon :name="icons.env" class="k-icon-13" aria-hidden="true" />
              <span>{{ t('settings.keys.modal.envLabel') }}</span>
            </p>
            <div class="slug-chip-bar">
              <UButton
                v-for="slug in normalizeSlugList([...BUILTIN_ENVS, ...form.envs])"
                :key="slug"
                type="button"
                size="sm"
                :color="form.envs.includes(slug) ? 'primary' : 'neutral'"
                :variant="form.envs.includes(slug) ? 'solid' : 'outline'"
                :label="envDisplayName(slug)"
                :title="envDisplayName(slug)"
                :ui="slugBtnUi"
                class="max-w-full"
                @click="toggleEnv(slug)"
              />
              <div class="k-slug-add custom-slug-row">
                <UInput
                  v-model="customEnv"
                  size="sm"
                  :placeholder="t('settings.keys.modal.customEnvPlaceholder')"
                  :aria-label="t('settings.keys.modal.customEnvAria')"
                  :color="customEnvError ? 'error' : undefined"
                  class="custom-slug-input"
                  @keydown.enter="onCustomSlugEnter($event, addEnv)"
                  @blur="customEnv.trim() && addEnv()"
                />
                <UButton
                  type="button"
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :icon="icons.add"
                  :disabled="!customEnv.trim()"
                  class="shrink-0 whitespace-nowrap"
                  @click="addEnv"
                >
                  {{ t('settings.keys.modal.addAction') }}
                </UButton>
              </div>
            </div>
            <p v-if="customEnvError" class="text-xs text-error" role="alert">
              {{ customEnvError }}
            </p>
            <p class="text-xs text-muted">{{ t('settings.keys.modal.envHelp') }}</p>
          </div>
        </section>

        <!-- 权限范围 -->
        <section class="k-drawer-section drawer-sec">
          <h3 class="drawer-sec-title">{{ t('settings.keys.modal.sectionPermissions') }}</h3>

          <div class="realm-mode-field">
            <p class="section-caption">
              <UIcon :name="icons.realm" class="k-icon-13" aria-hidden="true" />
              <span>{{ t('settings.keys.modal.allowedRealmsLabel') }}</span>
            </p>
            <SegmentedChoice
              v-model="form.realmMode"
              :items="realmModeOptions"
              :label="t('settings.keys.modal.allowedRealmsLabel')"
              compact
              class="realm-mode-choice"
            />

            <div v-if="form.realmMode === 'scoped'" class="space-y-1.5 pt-1">
              <div class="slug-chip-bar">
                <UButton
                  v-for="slug in realmChoices"
                  :key="slug"
                  type="button"
                  size="sm"
                  :color="form.allowedRealms.includes(slug) ? 'primary' : 'neutral'"
                  :variant="form.allowedRealms.includes(slug) ? 'solid' : 'outline'"
                  :label="slug"
                  :title="slug"
                  :ui="slugBtnUi"
                  class="max-w-full"
                  @click="toggleRealm(slug)"
                />
                <div class="k-slug-add custom-slug-row">
                  <UInput
                    v-model="customRealm"
                    size="sm"
                    :placeholder="t('settings.keys.modal.customRealmPlaceholder')"
                    :aria-label="t('settings.keys.modal.customRealmAria')"
                    :color="customRealmError ? 'error' : undefined"
                    class="custom-slug-input"
                    @keydown.enter="onCustomSlugEnter($event, addRealm)"
                    @blur="customRealm.trim() && addRealm()"
                  />
                  <UButton
                    type="button"
                    size="sm"
                    color="neutral"
                    variant="outline"
                    :icon="icons.add"
                    :disabled="!customRealm.trim()"
                    class="shrink-0 whitespace-nowrap"
                    @click="addRealm"
                  >
                    {{ t('settings.keys.modal.addAction') }}
                  </UButton>
                </div>
              </div>
              <p v-if="customRealmError" class="text-xs text-error" role="alert">
                {{ customRealmError }}
              </p>
              <p v-if="!form.allowedRealms.length" class="text-xs text-muted">
                {{ t('settings.keys.modal.scopedEmptyHelp') }}
              </p>
            </div>
            <p v-else-if="form.realmMode === 'generic'" class="text-xs text-muted">
              {{ t('settings.keys.modal.genericHelp') }}
            </p>
          </div>

          <div class="space-y-1.5">
            <p class="section-caption">
              <UIcon :name="icons.focus" class="k-icon-13" aria-hidden="true" />
              <span>{{ t('settings.keys.modal.focusRealmsLabel') }}</span>
            </p>
            <div class="slug-chip-bar">
              <UButton
                v-for="slug in focusRealmOptions"
                :key="`focus:${slug}`"
                type="button"
                size="sm"
                :color="form.focusRealms.includes(slug) ? 'primary' : 'neutral'"
                :variant="form.focusRealms.includes(slug) ? 'solid' : 'outline'"
                :label="slug"
                :title="slug"
                :ui="slugBtnUi"
                class="max-w-full"
                @click="toggleFocusRealm(slug)"
              />
              <div class="k-slug-add custom-slug-row">
                <UInput
                  v-model="customFocusRealm"
                  size="sm"
                  :placeholder="t('settings.keys.modal.customFocusPlaceholder')"
                  :aria-label="t('settings.keys.modal.customFocusAria')"
                  :color="customFocusRealmError ? 'error' : undefined"
                  class="custom-slug-input"
                  @keydown.enter="onCustomSlugEnter($event, addFocusRealm)"
                  @blur="customFocusRealm.trim() && addFocusRealm()"
                />
                <UButton
                  type="button"
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :icon="icons.add"
                  :disabled="!customFocusRealm.trim()"
                  class="shrink-0 whitespace-nowrap"
                  @click="addFocusRealm"
                >
                  {{ t('settings.keys.modal.addAction') }}
                </UButton>
              </div>
            </div>
            <p v-if="customFocusRealmError" class="text-xs text-error" role="alert">
              {{ customFocusRealmError }}
            </p>
            <NoteLine v-if="outOfScopeFocusRealms.length" tone="warning" flush>
              {{
                t(
                  outOfScopeFocusRealms.length === 1
                    ? 'settings.keys.modal.focusOutOfScopeOne'
                    : 'settings.keys.modal.focusOutOfScope',
                  { realms: outOfScopeFocusRealms.join(t('settings.keys.listSep')) },
                )
              }}
            </NoteLine>
            <p v-else class="text-xs text-muted">{{ t('settings.keys.modal.focusHelp') }}</p>
          </div>

          <div class="switch-stack">
            <div class="switch-row">
              <USwitch v-model="form.canWrite" :label="t('settings.keys.modal.canWriteLabel')" />
              <p class="text-xs text-muted">{{ t('settings.keys.modal.canWriteHelp') }}</p>
            </div>

            <CredentialPermissionSwitches
              v-if="credentialsEnabled"
              v-model:can-resolve="form.canResolveCredentials"
              v-model:can-reveal="form.canRevealCredentials"
              :realm-mode="form.realmMode"
              :matching-count="matchingCredentialCount"
              :credentials-error="credentialsQuery.isError.value"
              show-credentials-link
              @navigate-credentials="open = false"
            />
          </div>

          <p v-if="error" class="text-sm text-error" role="alert">{{ error }}</p>
        </section>

        <!-- 密钥安全（仅编辑现有密钥时展示） -->
        <section v-if="editing" class="k-drawer-section drawer-sec">
          <h3 class="drawer-sec-title">{{ t('settings.keys.modal.sectionSecurity') }}</h3>
          <div class="security-row">
            <div class="min-w-0">
              <p class="text-sm font-medium">{{ t('settings.keys.modal.rotateTitle') }}</p>
              <p class="text-xs text-muted">{{ t('settings.keys.modal.rotateDesc') }}</p>
            </div>
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              :icon="icons.rotate"
              class="shrink-0 whitespace-nowrap"
              @click="emit('requestRotate', editing)"
            >
              {{ t('settings.keys.rotateAction') }}
            </UButton>
          </div>
          <div class="security-row security-row-border">
            <div class="min-w-0">
              <p class="text-sm font-medium text-error">
                {{ t('settings.keys.modal.revokeTitle') }}
              </p>
              <p class="text-xs text-muted">{{ t('settings.keys.modal.revokeDesc') }}</p>
            </div>
            <UButton
              size="xs"
              color="error"
              variant="outline"
              :icon="icons.revoked"
              class="shrink-0 whitespace-nowrap"
              @click="emit('requestRevoke', editing)"
            >
              {{ t('settings.keys.revokeAction') }}
            </UButton>
          </div>
        </section>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-between gap-2">
        <span class="text-xs text-muted">
          {{ !error && (nameTouched || editing) && validationProblem ? validationProblem : '' }}
        </span>
        <div class="flex items-center gap-2">
          <UButton color="neutral" variant="ghost" :disabled="saving" @click="requestClose">
            {{ t('common.cancel') }}
          </UButton>
          <UButton
            :icon="icons.check"
            :loading="saving"
            :disabled="Boolean(validationProblem) || (Boolean(editing) && !isDirty)"
            @click="submit"
          >
            {{ editing ? t('settings.keys.modal.saveChanges') : t('settings.keys.issueAction') }}
          </UButton>
        </div>
      </div>
    </template>
  </USlideover>

  <!-- 一次性明文访问密钥展示期间禁止遮罩、Esc 或右上角关闭，只能点确认 -->
  <UModal
    :open="issued !== null"
    :title="t('settings.keys.modal.issuedTitle')"
    :dismissible="false"
    :close="false"
    :ui="{ content: 'max-w-lg sm:max-w-lg' }"
  >
    <template #body>
      <div v-if="issued" class="space-y-4">
        <NoteLine tone="warning">{{ t('settings.keys.modal.issuedWarning') }}</NoteLine>
        <div class="k-secret-box">
          <code class="k-secret-code">{{ issued.key }}</code>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="icons.copy"
            class="shrink-0 whitespace-nowrap"
            @click="copy(issued.key, { success: t('settings.keys.modal.issuedCopied') })"
          >
            {{ t('common.copy') }}
          </UButton>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end">
        <UButton :icon="icons.check" @click="closeOnce">{{
          t('settings.keys.savedClose')
        }}</UButton>
      </div>
    </template>
  </UModal>

  <ConsequenceModal
    :open="discardConfirmOpen"
    :title="t('settings.keys.modal.discardTitle')"
    :consequences="[t('settings.keys.modal.discardConsequence')]"
    :action="t('settings.keys.modal.discardAction')"
    :action-icon="icons.cancel"
    @confirm="confirmDiscardAndClose"
    @close="discardConfirmOpen = false"
  />
</template>

<style scoped>
.drawer-sections {
  display: flex;
  flex-direction: column;
}
.drawer-sec {
  gap: 12px;
  padding-block: 16px;
}
.drawer-sec-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-text-highlighted);
}
.section-caption {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-text-muted);
}
.realm-mode-field {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
.realm-mode-field > :not(.realm-mode-choice) {
  width: 100%;
}
.slug-chip-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.custom-slug-row {
  gap: 6px;
}
.custom-slug-input {
  width: 8.5rem;
  max-width: 100%;
}
.switch-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 4px;
}
.switch-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.security-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.security-row-border {
  padding-top: 10px;
  border-top: 1px solid var(--ui-border);
}
@media (max-width: 767.98px) {
  .realm-mode-choice {
    width: 100%;
  }
  .realm-mode-choice :deep(.segment) {
    flex: 1 1 auto;
    justify-content: center;
  }
  .custom-slug-row {
    flex: 1 1 100%;
  }
  .custom-slug-input {
    flex: 1 1 auto;
    width: auto;
    min-width: 0;
  }
}
</style>
