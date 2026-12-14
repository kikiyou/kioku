<script setup lang="ts">
import {
  BUILTIN_ENVS,
  DeviceUserCode,
  formatDeviceUserCode,
  KeyName,
  localizeContractMessage,
  normalizeSlugList,
  SceneSlug,
  type DeviceGrantApproveResponse,
  type DeviceGrantLookupResponse,
  type RuntimeFamily,
} from '@kioku/contracts'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import CredentialPermissionSwitches from '../components/CredentialPermissionSwitches.vue'
import Hint from '../components/Hint.vue'
import RuntimeLabel from '../components/RuntimeLabel.vue'
import SegmentedChoice from '../components/SegmentedChoice.vue'
import EntryFrame from '../components/ui/EntryFrame.vue'
import NoteLine from '../components/ui/NoteLine.vue'
import PropertyList, { type Property } from '../components/ui/PropertyList.vue'
import SectionHeading from '../components/ui/SectionHeading.vue'
import { useNow } from '../composables/useNow'
import { useSession } from '../composables/useSession'
import { activeLocale, t } from '../i18n'
import { icons } from '../icons'
import { isImeComposing } from '../keyboard'
import { countMatchingCredentials } from '../keyFilters'
import { envDisplayName } from '../labels'
import { settingsRoute } from '../routes'
import { runtimeName } from '../runtimes'
import { formatTime } from '../time'

// 浏览器授权确认页：确认码只由用户输入，不进地址与缓存；批准操作不放进 <form> 避免误回车签发
const route = useRoute()
const router = useRouter()
const queryClient = useQueryClient()
const { me } = useSession()
const credentialsEnabled = computed(() => me.data.value?.features?.credentials ?? true)
const slugBtnUi = { label: 'truncate' }

watch(
  () => me.data.value,
  (value) => {
    if (value === null) void router.replace({ name: 'login', query: { next: route.path } })
  },
)

type Step = 'code' | 'review' | 'approved' | 'denied'
type RealmMode = 'all' | 'scoped' | 'generic'
const step = ref<Step>('code')

const realmModeOptions = computed(() => [
  { value: 'all' as const, label: t('auth.authorize.realmModeAll') },
  { value: 'scoped' as const, label: t('auth.authorize.realmModeScoped') },
  { value: 'generic' as const, label: t('auth.authorize.realmModeGeneric') },
])

const codeInput = ref('')
const codeError = ref<string | null>(null)
const notice = ref<string | null>(null)
const looking = ref(false)
const userCode = ref('')
const info = ref<DeviceGrantLookupResponse | null>(null)

interface PlatformRow {
  runtimeFamily: RuntimeFamily
  selected: boolean
  keyName: string
}
const rows = ref<PlatformRow[]>([])
const envs = ref<string[]>([])
const customEnv = ref('')
const customEnvError = ref<string | null>(null)
const realmMode = ref<RealmMode>('all')
const allowedRealms = ref<string[]>([])
const customRealm = ref('')
const customRealmError = ref<string | null>(null)
const focusRealms = ref<string[]>([])
const customFocusRealm = ref('')
const customFocusRealmError = ref<string | null>(null)
const canWrite = ref(true)
const canResolveCredentials = ref(true)
const canRevealCredentials = ref(false)

const submitting = ref<'approve' | 'deny' | null>(null)
const error = ref<string | null>(null)
const approved = ref<DeviceGrantApproveResponse | null>(null)

// 审批阶段复用已有密钥与凭据元数据缓存，提供已有场域候选与匹配凭据统计（不含凭据明文）
const keysQuery = useQuery({
  queryKey: ['api-keys'] as const,
  queryFn: () => api.keys(),
  enabled: computed(() => step.value === 'review'),
  staleTime: 30_000,
})
const credentialsQuery = useQuery({
  queryKey: ['credentials'] as const,
  queryFn: () => api.credentials(),
  enabled: computed(() => step.value === 'review' && credentialsEnabled.value),
  staleTime: 60_000,
})

const knownRealms = computed(() => {
  const realms: string[] = []
  for (const item of keysQuery.data.value?.items ?? []) {
    if (item.revokedAt) continue
    if (item.allowedRealms) realms.push(...item.allowedRealms)
    if (item.focusRealms) realms.push(...item.focusRealms)
  }
  for (const cred of credentialsQuery.data.value?.items ?? []) {
    if (cred.allowedRealms) realms.push(...cred.allowedRealms)
  }
  return normalizeSlugList(realms)
})

function effectiveAllowedRealms(): string[] | null {
  if (realmMode.value === 'all') return null
  if (realmMode.value === 'generic') return []
  return normalizeSlugList(allowedRealms.value)
}

const effectiveCanResolve = computed(
  () => realmMode.value !== 'generic' && canResolveCredentials.value,
)
const effectiveCanReveal = computed(() => effectiveCanResolve.value && canRevealCredentials.value)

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

watch(codeInput, () => {
  codeError.value = null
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

watch(realmMode, (mode) => {
  if (mode !== 'scoped') customRealmError.value = null
})

watch(
  [
    rows,
    envs,
    customEnv,
    realmMode,
    allowedRealms,
    customRealm,
    focusRealms,
    customFocusRealm,
    canWrite,
    canResolveCredentials,
    canRevealCredentials,
  ],
  () => {
    error.value = null
  },
  { deep: true },
)

const now = useNow(
  10_000,
  computed(() => step.value === 'review'),
)
const expired = computed(
  () => Boolean(info.value) && new Date(info.value!.expiresAt).getTime() <= now.value.getTime(),
)

function defaultKeyName(runtime: RuntimeFamily, clientName: string | null): string {
  const base = runtimeName(runtime)
  return clientName
    ? t('auth.authorize.keyNameWithClient', { base, client: clientName }).slice(0, 64)
    : base
}

async function lookup() {
  if (looking.value) return
  notice.value = null
  const parsed = DeviceUserCode.safeParse(codeInput.value)
  if (!parsed.success) {
    const rawMsg = parsed.error.issues[0]?.message
    codeError.value = rawMsg
      ? localizeContractMessage(rawMsg, activeLocale.value)
      : t('auth.authorize.codeFormatError')
    return
  }
  looking.value = true
  codeError.value = null
  try {
    const res = await api.lookupDeviceGrant(parsed.data)
    info.value = res
    userCode.value = parsed.data
    rows.value = res.platforms.map((p) => ({
      runtimeFamily: p.runtimeFamily,
      selected: true,
      keyName: defaultKeyName(p.runtimeFamily, p.clientName ?? res.clientName),
    }))
    envs.value = []
    customEnv.value = ''
    customEnvError.value = null
    realmMode.value = 'all'
    allowedRealms.value = []
    customRealm.value = ''
    customRealmError.value = null
    focusRealms.value = []
    customFocusRealm.value = ''
    customFocusRealmError.value = null
    canWrite.value = true
    canResolveCredentials.value = credentialsEnabled.value
    canRevealCredentials.value = false
    error.value = null
    step.value = 'review'
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
      codeError.value = t('auth.authorize.codeInvalidOrExpired')
    } else {
      codeError.value = err instanceof ApiError ? err.message : t('auth.authorize.codeLookupFailed')
    }
  } finally {
    looking.value = false
  }
}

function restart(message: string | null = null) {
  step.value = 'code'
  codeInput.value = ''
  codeError.value = null
  notice.value = message
  userCode.value = ''
  info.value = null
  rows.value = []
  customEnv.value = ''
  customEnvError.value = null
  customRealm.value = ''
  customRealmError.value = null
  customFocusRealm.value = ''
  customFocusRealmError.value = null
  approved.value = null
  error.value = null
}

function parseCustomSlug(
  raw: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const parsed = SceneSlug.safeParse(raw.trim())
  if (parsed.success) return { ok: true, value: parsed.data }
  const rawMsg = parsed.error.issues[0]?.message
  return {
    ok: false,
    message: rawMsg
      ? localizeContractMessage(rawMsg, activeLocale.value)
      : t('common.sceneSlugError'),
  }
}

function toggleEnv(slug: string) {
  envs.value = envs.value.includes(slug)
    ? envs.value.filter((item) => item !== slug)
    : normalizeSlugList([...envs.value, slug])
}

function addCustomEnv(): boolean {
  if (!customEnv.value.trim()) {
    customEnvError.value = null
    return true
  }
  const parsed = parseCustomSlug(customEnv.value)
  if (!parsed.ok) {
    customEnvError.value = parsed.message
    return false
  }
  if (!envs.value.includes(parsed.value)) {
    envs.value = normalizeSlugList([...envs.value, parsed.value])
  }
  customEnv.value = ''
  customEnvError.value = null
  return true
}

function toggleRealm(slug: string) {
  allowedRealms.value = allowedRealms.value.includes(slug)
    ? allowedRealms.value.filter((item) => item !== slug)
    : normalizeSlugList([...allowedRealms.value, slug])
}

function addCustomRealm(): boolean {
  if (!customRealm.value.trim()) {
    customRealmError.value = null
    return true
  }
  const parsed = parseCustomSlug(customRealm.value)
  if (!parsed.ok) {
    customRealmError.value = parsed.message
    return false
  }
  if (!allowedRealms.value.includes(parsed.value)) {
    allowedRealms.value = normalizeSlugList([...allowedRealms.value, parsed.value])
  }
  customRealm.value = ''
  customRealmError.value = null
  return true
}

function toggleFocusRealm(slug: string) {
  focusRealms.value = focusRealms.value.includes(slug)
    ? focusRealms.value.filter((item) => item !== slug)
    : normalizeSlugList([...focusRealms.value, slug])
}

function addCustomFocusRealm(): boolean {
  if (!customFocusRealm.value.trim()) {
    customFocusRealmError.value = null
    return true
  }
  const parsed = parseCustomSlug(customFocusRealm.value)
  if (!parsed.ok) {
    customFocusRealmError.value = parsed.message
    return false
  }
  if (!focusRealms.value.includes(parsed.value)) {
    focusRealms.value = normalizeSlugList([...focusRealms.value, parsed.value])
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
  const envOk = !customEnv.value.trim() || addCustomEnv()
  const realmOk = realmMode.value !== 'scoped' || !customRealm.value.trim() || addCustomRealm()
  const focusOk = !customFocusRealm.value.trim() || addCustomFocusRealm()
  return envOk && realmOk && focusOk
}

const envChoices = computed(() => normalizeSlugList([...BUILTIN_ENVS, ...envs.value]))
const realmChoices = computed(() =>
  normalizeSlugList(['work', 'personal', ...knownRealms.value, ...allowedRealms.value]),
)
const focusRealmOptions = computed(() =>
  normalizeSlugList([
    'work',
    'personal',
    ...knownRealms.value,
    ...allowedRealms.value,
    ...focusRealms.value,
  ]),
)
const outOfScopeFocusRealms = computed(() => {
  if (realmMode.value === 'all') return []
  const allowed = realmMode.value === 'generic' ? [] : allowedRealms.value
  return focusRealms.value.filter((r) => !allowed.includes(r))
})
const selectedCount = computed(() => rows.value.filter((r) => r.selected).length)
function rowKeyNameError(row: PlatformRow): string | null {
  if (!row.selected) return null
  const parsed = KeyName.safeParse(row.keyName)
  if (parsed.success) return null
  const rawMsg = parsed.error.issues[0]?.message
  return rawMsg
    ? localizeContractMessage(rawMsg, activeLocale.value)
    : t('auth.authorize.keyNameMissing')
}

const validationProblem = computed(() => {
  if (!selectedCount.value) return t('auth.authorize.selectClientError')
  for (const row of rows.value) {
    const err = rowKeyNameError(row)
    if (err) return err
  }
  return null
})

const requestFacts = computed<Property[][]>(() => {
  if (!info.value) return []
  return [
    [
      {
        key: 'code',
        label: t('auth.authorize.codeLabel'),
        value: formatDeviceUserCode(userCode.value),
        mono: true,
      },
      ...(info.value.clientName
        ? [{ key: 'machine', label: t('auth.authorize.factMachine'), value: info.value.clientName }]
        : []),
      ...(info.value.clientAddress
        ? [
            {
              key: 'addr',
              label: t('auth.authorize.factAddr'),
              value: info.value.clientAddress,
              mono: true,
            },
          ]
        : []),
      {
        key: 'expires',
        label: t('auth.authorize.factExpires'),
        value: formatTime(info.value.expiresAt),
      },
    ],
  ]
})

async function approve() {
  if (submitting.value || expired.value || validationProblem.value) return
  if (!flushPendingCustomSlugs()) {
    error.value =
      customEnvError.value ??
      customRealmError.value ??
      customFocusRealmError.value ??
      t('auth.authorize.invalidCustomSlug')
    return
  }
  submitting.value = 'approve'
  error.value = null
  try {
    approved.value = await api.approveDeviceGrant({
      userCode: userCode.value,
      envs: envs.value,
      allowedRealms: effectiveAllowedRealms(),
      focusRealms: focusRealms.value.length ? normalizeSlugList(focusRealms.value) : null,
      canWrite: canWrite.value,
      canResolveCredentials: credentialsEnabled.value ? effectiveCanResolve.value : false,
      canRevealCredentials: credentialsEnabled.value ? effectiveCanReveal.value : false,
      items: rows.value.map((row) =>
        row.selected
          ? { runtimeFamily: row.runtimeFamily, keyName: row.keyName.trim() }
          : { runtimeFamily: row.runtimeFamily, skip: true as const },
      ),
    })
    void queryClient.invalidateQueries({ queryKey: ['api-keys'] })
    step.value = 'approved'
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
      restart(t('auth.authorize.grantInvalidApprove'))
      return
    }
    error.value = err instanceof ApiError ? err.message : t('auth.authorize.approveFailed')
  } finally {
    submitting.value = null
  }
}

async function deny() {
  if (submitting.value) return
  submitting.value = 'deny'
  error.value = null
  try {
    await api.denyDeviceGrant(userCode.value)
    step.value = 'denied'
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
      restart(t('auth.authorize.grantInvalidDeny'))
      return
    }
    error.value = err instanceof ApiError ? err.message : t('auth.authorize.denyFailed')
  } finally {
    submitting.value = null
  }
}
</script>

<template>
  <EntryFrame :wide="step === 'review'">
    <SectionHeading :title="t('auth.authorize.title')" :level="1" :icon="icons.shieldCheck" />

    <template v-if="step === 'code'">
      <NoteLine v-if="notice" class="mt-4" tone="warning">{{ notice }}</NoteLine>
      <p class="mt-3 text-sm text-muted">{{ t('auth.authorize.codeIntro') }}</p>
      <form class="mt-4 space-y-4" novalidate @submit.prevent="lookup">
        <UFormField :label="t('auth.authorize.codeLabel')" :error="codeError ?? undefined">
          <UInput
            v-model="codeInput"
            size="lg"
            :placeholder="t('auth.authorize.codePlaceholder')"
            class="w-full"
            :ui="{ base: 'font-mono uppercase tracking-widest' }"
            autofocus
            autocomplete="off"
            autocapitalize="characters"
            autocorrect="off"
            spellcheck="false"
            maxlength="24"
          />
        </UFormField>
        <UButton type="submit" size="lg" block :trailing-icon="icons.arrowRight" :loading="looking">
          {{ t('common.continue') }}
        </UButton>
      </form>
      <div
        class="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-default pt-3"
      >
        <UButton
          :to="settingsRoute('keys')"
          size="sm"
          color="neutral"
          variant="ghost"
          :icon="icons.back"
        >
          {{ t('auth.authorize.backToKeys') }}
        </UButton>
        <UButton
          :to="{ name: 'memories' }"
          size="sm"
          color="neutral"
          variant="ghost"
          :icon="icons.memories"
        >
          {{ t('auth.authorize.goToMemories') }}
        </UButton>
      </div>
    </template>

    <template v-else-if="step === 'review' && info">
      <NoteLine v-if="expired" class="mt-4" tone="error">
        {{ t('auth.authorize.expiredNotice') }}
        <template #actions>
          <UButton
            size="sm"
            color="neutral"
            variant="outline"
            :icon="icons.restore"
            @click="restart()"
          >
            {{ t('auth.authorize.reenter') }}
          </UButton>
        </template>
      </NoteLine>

      <div class="mt-3 space-y-4">
        <PropertyList :groups="requestFacts" density="compact" stack="never" />

        <section class="space-y-2">
          <SectionHeading
            :title="t('auth.authorize.targetsHeading')"
            :level="2"
            :icon="icons.terminal"
          />
          <div
            v-for="row in rows"
            :key="row.runtimeFamily"
            class="grid items-start gap-2.5 border-b border-default py-2 sm:grid-cols-[180px_minmax(0,1fr)]"
          >
            <label class="flex cursor-pointer items-center gap-2 pt-1.5 text-sm">
              <UCheckbox v-model="row.selected" />
              <RuntimeLabel :family="row.runtimeFamily" />
            </label>
            <div class="min-w-0 space-y-1">
              <UInput
                v-model="row.keyName"
                :disabled="!row.selected"
                :placeholder="t('auth.authorize.keyNamePlaceholder')"
                :aria-label="
                  t('auth.authorize.keyNameAria', { client: runtimeName(row.runtimeFamily) })
                "
                :color="rowKeyNameError(row) ? 'error' : undefined"
                :aria-invalid="rowKeyNameError(row) ? 'true' : undefined"
                class="w-full"
                maxlength="64"
              />
              <p v-if="rowKeyNameError(row)" class="text-xs text-error" role="alert">
                {{ rowKeyNameError(row) }}
              </p>
            </div>
          </div>
        </section>

        <section class="space-y-2.5">
          <SectionHeading
            :title="t('auth.authorize.envAndPermHeading')"
            :level="2"
            :icon="icons.sliders"
          >
            <template #hint>
              <Hint>
                {{ t('auth.authorize.envAndPermHint') }}
              </Hint>
            </template>
          </SectionHeading>

          <div class="space-y-2">
            <p class="text-xs font-medium text-muted">{{ t('auth.authorize.envsLabel') }}</p>
            <div class="flex min-w-0 flex-wrap items-center gap-1.5">
              <UButton
                v-for="env in envChoices"
                :key="env"
                type="button"
                size="xs"
                :color="envs.includes(env) ? 'primary' : 'neutral'"
                :variant="envs.includes(env) ? 'solid' : 'outline'"
                :label="envDisplayName(env)"
                :title="envDisplayName(env)"
                :ui="slugBtnUi"
                class="max-w-full"
                @click="toggleEnv(env)"
              />
              <div class="flex items-center gap-1">
                <UInput
                  v-model="customEnv"
                  size="xs"
                  :placeholder="t('auth.authorize.customEnvPlaceholder')"
                  :aria-label="t('auth.authorize.customEnvAria')"
                  :color="customEnvError ? 'error' : undefined"
                  class="w-36"
                  @keydown.enter="onCustomSlugEnter($event, addCustomEnv)"
                  @blur="customEnv.trim() && addCustomEnv()"
                />
                <UButton
                  type="button"
                  size="xs"
                  color="neutral"
                  variant="outline"
                  :icon="icons.add"
                  :disabled="!customEnv.trim()"
                  class="shrink-0 whitespace-nowrap"
                  @click="addCustomEnv"
                >
                  {{ t('common.add') }}
                </UButton>
              </div>
            </div>
            <p v-if="customEnvError" class="text-xs text-error" role="alert">
              {{ customEnvError }}
            </p>
            <p class="text-xs text-muted">
              {{ t('auth.authorize.envsHelp') }}
            </p>
          </div>

          <div class="space-y-2">
            <p class="text-xs font-medium text-muted">
              {{ t('auth.authorize.allowedRealmsLabel') }}
            </p>
            <div>
              <SegmentedChoice
                v-model="realmMode"
                :items="realmModeOptions"
                :label="t('auth.authorize.allowedRealmsLabel')"
                compact
              />
            </div>
            <div v-if="realmMode === 'scoped'" class="space-y-2 pt-1">
              <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                <UButton
                  v-for="realm in realmChoices"
                  :key="realm"
                  type="button"
                  size="xs"
                  :color="allowedRealms.includes(realm) ? 'primary' : 'neutral'"
                  :variant="allowedRealms.includes(realm) ? 'solid' : 'outline'"
                  :label="realm"
                  :title="realm"
                  :ui="slugBtnUi"
                  class="max-w-full font-mono"
                  @click="toggleRealm(realm)"
                />
                <div class="flex items-center gap-1">
                  <UInput
                    v-model="customRealm"
                    size="xs"
                    :placeholder="t('auth.authorize.customRealmPlaceholder')"
                    :aria-label="t('auth.authorize.customRealmAria')"
                    :color="customRealmError ? 'error' : undefined"
                    class="w-36"
                    @keydown.enter="onCustomSlugEnter($event, addCustomRealm)"
                    @blur="customRealm.trim() && addCustomRealm()"
                  />
                  <UButton
                    type="button"
                    size="xs"
                    color="neutral"
                    variant="outline"
                    :icon="icons.add"
                    :disabled="!customRealm.trim()"
                    class="shrink-0 whitespace-nowrap"
                    @click="addCustomRealm"
                  >
                    {{ t('common.add') }}
                  </UButton>
                </div>
              </div>
              <p v-if="customRealmError" class="text-xs text-error" role="alert">
                {{ customRealmError }}
              </p>
              <p v-if="!allowedRealms.length" class="text-xs text-muted">
                {{ t('auth.authorize.scopedEmptyHelp') }}
              </p>
            </div>
            <p v-else-if="realmMode === 'generic'" class="text-xs text-muted">
              {{ t('auth.authorize.genericHelp') }}
            </p>
          </div>

          <div class="space-y-2">
            <p class="text-xs font-medium text-muted">
              {{ t('auth.authorize.focusRealmsLabel') }}
            </p>
            <div class="flex min-w-0 flex-wrap items-center gap-1.5">
              <UButton
                v-for="realm in focusRealmOptions"
                :key="`focus:${realm}`"
                type="button"
                size="xs"
                :color="focusRealms.includes(realm) ? 'primary' : 'neutral'"
                :variant="focusRealms.includes(realm) ? 'solid' : 'outline'"
                :label="realm"
                :title="realm"
                :ui="slugBtnUi"
                class="max-w-full font-mono"
                @click="toggleFocusRealm(realm)"
              />
              <div class="flex items-center gap-1">
                <UInput
                  v-model="customFocusRealm"
                  size="xs"
                  :placeholder="t('auth.authorize.customFocusPlaceholder')"
                  :aria-label="t('auth.authorize.customFocusAria')"
                  :color="customFocusRealmError ? 'error' : undefined"
                  class="w-36"
                  @keydown.enter="onCustomSlugEnter($event, addCustomFocusRealm)"
                  @blur="customFocusRealm.trim() && addCustomFocusRealm()"
                />
                <UButton
                  type="button"
                  size="xs"
                  color="neutral"
                  variant="outline"
                  :icon="icons.add"
                  :disabled="!customFocusRealm.trim()"
                  class="shrink-0 whitespace-nowrap"
                  @click="addCustomFocusRealm"
                >
                  {{ t('common.add') }}
                </UButton>
              </div>
            </div>
            <p v-if="customFocusRealmError" class="text-xs text-error" role="alert">
              {{ customFocusRealmError }}
            </p>
            <NoteLine v-if="outOfScopeFocusRealms.length" tone="warning">
              {{
                t('auth.authorize.focusOutOfScope', {
                  realms: outOfScopeFocusRealms.join(t('common.listSep')),
                })
              }}
            </NoteLine>
            <p v-else class="text-xs text-muted">
              {{ t('auth.authorize.focusHelp') }}
            </p>
          </div>

          <div class="space-y-3 pt-1">
            <div class="space-y-1">
              <USwitch v-model="canWrite" :label="t('auth.authorize.canWrite')" />
              <p class="text-xs text-muted">
                {{ t('auth.authorize.canWriteHelp') }}
              </p>
            </div>
            <CredentialPermissionSwitches
              v-if="credentialsEnabled"
              v-model:can-resolve="canResolveCredentials"
              v-model:can-reveal="canRevealCredentials"
              :realm-mode="realmMode"
              :matching-count="matchingCredentialCount"
              :credentials-error="credentialsQuery.isError.value"
            />
          </div>
        </section>

        <p
          v-if="error || validationProblem"
          class="flex items-start gap-1.5 text-sm text-error"
          role="alert"
        >
          <UIcon
            :name="icons.error"
            class="mt-[3px] inline-block size-4 shrink-0"
            aria-hidden="true"
          />
          <span>{{ validationProblem ?? error }}</span>
        </p>

        <div class="flex flex-wrap items-center justify-end gap-2 border-t border-default pt-3">
          <UButton
            type="button"
            color="neutral"
            variant="ghost"
            :icon="icons.back"
            :disabled="submitting !== null"
            @click="restart()"
          >
            {{ t('common.back') }}
          </UButton>
          <UButton
            type="button"
            color="error"
            variant="outline"
            :icon="icons.shieldX"
            :loading="submitting === 'deny'"
            :disabled="submitting !== null || expired"
            @click="deny"
          >
            {{ t('auth.authorize.deny') }}
          </UButton>
          <UButton
            type="button"
            :icon="icons.shieldCheck"
            :loading="submitting === 'approve'"
            :disabled="submitting !== null || expired || Boolean(validationProblem)"
            @click="approve"
          >
            {{ t('auth.authorize.approve') }}
          </UButton>
        </div>
      </div>
    </template>

    <template v-else-if="step === 'approved' && approved">
      <div class="mt-4 space-y-4">
        <NoteLine tone="success">{{ t('auth.authorize.approvedNotice') }}</NoteLine>
        <ul class="divide-y divide-default border-y border-default">
          <li
            v-for="item in approved.items"
            :key="item.runtimeFamily"
            class="flex flex-col items-start gap-x-3 gap-y-1 py-2 text-sm sm:flex-row sm:items-center sm:justify-between"
          >
            <RuntimeLabel :family="item.runtimeFamily" class="shrink-0" />
            <span class="min-w-0 text-muted wrap-anywhere sm:text-right" :title="item.keyName">{{
              item.keyName
            }}</span>
          </li>
        </ul>
        <div class="flex gap-2">
          <UButton :to="settingsRoute('keys')" color="neutral" variant="outline" :icon="icons.keys">
            {{ t('auth.authorize.viewKeys') }}
          </UButton>
          <UButton :to="{ name: 'memories' }" :icon="icons.memories">{{
            t('auth.authorize.goToMemories')
          }}</UButton>
        </div>
      </div>
    </template>

    <template v-else-if="step === 'denied'">
      <div class="mt-4 space-y-4">
        <NoteLine tone="warning">{{ t('auth.authorize.deniedNotice') }}</NoteLine>
        <div class="flex gap-2">
          <UButton color="neutral" variant="outline" :icon="icons.restore" @click="restart()">
            {{ t('auth.authorize.nextRequest') }}
          </UButton>
          <UButton :to="{ name: 'memories' }" :icon="icons.memories">{{
            t('auth.authorize.backToMemories')
          }}</UButton>
        </div>
      </div>
    </template>
  </EntryFrame>
</template>
