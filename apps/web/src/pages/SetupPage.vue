<script setup lang="ts">
import {
  localizeContractMessage,
  parseDatabaseConnectionUrl,
  SETUP_CODE_INVALID,
  SETUP_CODE_LIMITED,
  SetupRequest,
  type DatabaseCheck,
  type DatabaseSslMode,
  type ProvisionProblem,
  type SetupStatus,
} from '@kioku/contracts'
import type { FormError } from '@nuxt/ui'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import { ApiError } from '../api/client'
import { api } from '../api/endpoints'
import DatabaseCheckList from '../components/DatabaseCheckList.vue'
import Hint from '../components/Hint.vue'
import SegmentedChoice from '../components/SegmentedChoice.vue'
import SetupSteps from '../components/SetupSteps.vue'
import EntryFrame from '../components/ui/EntryFrame.vue'
import NoteLine from '../components/ui/NoteLine.vue'
import PasswordInput from '../components/ui/PasswordInput.vue'
import PropertyList from '../components/ui/PropertyList.vue'
import SectionHeading from '../components/ui/SectionHeading.vue'
import { ME_KEY } from '../composables/useSession'
import { activeLocale, t } from '../i18n'
import { icons } from '../icons'
import { queryClient } from '../query'
import { checkRows, databaseSourceName, setupFailure, SSL_MODE_ITEMS, summaryFacts } from '../setup'
import { UI_STORAGE_KEYS, writeStoredString } from '../uiState'

// 首次初始化：数据库尚未配置时先填写或代建连接，已就绪时直接创建唯一管理员账号
const router = useRouter()

const PROVISION_FALLBACK_PROBLEMS = new Set<ProvisionProblem>([
  'not_superuser',
  'role_exists',
  'database_exists',
])

const status = ref<SetupStatus | null>(null)
const loadError = ref<string | null>(null)
const step = ref<'database' | 'admin'>('database')
const admin = reactive({
  setupCode: '',
  username: '',
  displayName: '',
  password: '',
})
const credentialsChoice = ref<'on' | 'off'>('on')
const FEATURE_CHOICES = computed(() => [
  { value: 'on' as const, label: t('auth.setup.featureOn'), icon: icons.check },
  { value: 'off' as const, label: t('auth.setup.featureOff'), icon: icons.cancel },
])

type Mode = 'fill' | 'provision'
const mode = ref<Mode>('fill')
const MODES = computed(() => [
  { value: 'fill' as const, label: t('auth.setup.modeFill'), icon: icons.database },
  { value: 'provision' as const, label: t('auth.setup.modeProvision'), icon: icons.sparkles },
])
const connection = reactive({
  host: '127.0.0.1',
  port: 5432,
  database: 'kioku',
  username: 'kioku',
  password: '',
  ssl: 'disable' as DatabaseSslMode,
})
const provision = reactive({
  host: '127.0.0.1',
  port: 5432,
  ssl: 'disable' as DatabaseSslMode,
  username: 'postgres',
  password: '',
  maintenance: 'postgres',
  role: 'kioku',
  database: 'kioku',
})

const check = ref<DatabaseCheck | null>(null)
const error = ref<string | null>(null)
const provisionFallback = ref<ProvisionProblem | null>(null)
const busy = ref<'check' | 'connect' | 'provision' | 'admin' | null>(null)
const connected = ref<string | null>(null)
const codeVerifiedInStep1 = ref(false)
const editingCodeInStep2 = ref(false)
const pasteBoxOpen = ref(false)
const pasteUrl = ref('')
const pasteFeedback = ref<{ tone: 'success' | 'error'; text: string } | null>(null)
const showConnectionPassword = ref(false)
const showProvisionPassword = ref(false)
const showAdminPassword = ref(false)

const rows = computed(() =>
  check.value ? checkRows(check.value, { database: connection.database }) : [],
)
const hitsExistingAccounts = computed(() =>
  Boolean(
    step.value === 'database' &&
    check.value?.ready &&
    check.value.existing === 'kioku' &&
    (check.value.accounts ?? 0) > 0,
  ),
)
const readySummary = computed(() =>
  status.value?.database.summary ? summaryFacts(status.value.database.summary, null) : [],
)

watch(connection, () => {
  check.value = null
  error.value = null
})

watch([mode, step], () => {
  showConnectionPassword.value = false
  showProvisionPassword.value = false
  showAdminPassword.value = false
  connection.password = ''
  provision.password = ''
  check.value = null
  error.value = null
  provisionFallback.value = null
  pasteBoxOpen.value = false
  pasteUrl.value = ''
  pasteFeedback.value = null
})

async function loadStatus() {
  try {
    status.value = await api.setupStatus()
    loadError.value = null
  } catch (err) {
    loadError.value = err instanceof ApiError ? err.message : t('auth.setup.loadFailed')
    return
  }
  if (status.value.database.state === 'unavailable' || status.value.database.state === 'failed') {
    await router.replace({ name: 'database-unavailable' })
    return
  }
  if (!status.value.needsSetup) {
    await router.replace({ name: 'login' })
    return
  }
  if (status.value.database.state === 'ready') step.value = 'admin'
}

onMounted(loadStatus)

function togglePasteBox() {
  pasteBoxOpen.value = !pasteBoxOpen.value
  if (!pasteBoxOpen.value) {
    pasteUrl.value = ''
    pasteFeedback.value = null
  }
}

function applyPasteUrl() {
  const parsed = parseDatabaseConnectionUrl(pasteUrl.value)
  if (!parsed) {
    pasteFeedback.value = { tone: 'error', text: t('auth.setup.pasteUrlInvalid') }
    return
  }
  connection.host = parsed.host
  connection.port = parsed.port
  connection.database = parsed.database
  connection.username = parsed.username
  connection.password = parsed.password
  connection.ssl = parsed.ssl
  pasteUrl.value = ''
  pasteBoxOpen.value = false
  check.value = null
  error.value = null
  pasteFeedback.value = { tone: 'success', text: t('auth.setup.pasteUrlDone') }
}

function switchProvisionToFill() {
  const fallback = provisionFallback.value
  const nextHost = provision.host
  const nextPort = provision.port
  const nextSsl = provision.ssl
  const nextDatabase = provision.database
  const nextUsername = fallback === 'not_superuser' ? provision.username : provision.role
  provision.password = ''
  mode.value = 'fill'
  connection.host = nextHost
  connection.port = nextPort
  connection.ssl = nextSsl
  connection.database = nextDatabase || 'kioku'
  connection.username = nextUsername || 'kioku'
  connection.password = ''
  check.value = null
}

function codeMissing(): boolean {
  if (admin.setupCode.trim()) return false
  error.value = t('auth.setup.missingCode')
  return true
}

async function run(
  kind: NonNullable<typeof busy.value>,
  fn: () => Promise<void>,
  fallback: string,
) {
  if (busy.value || codeMissing()) return
  busy.value = kind
  error.value = null
  provisionFallback.value = null
  pasteFeedback.value = null
  try {
    await fn()
  } catch (err) {
    const failure = setupFailure(err, fallback)
    error.value = failure.message
    if (failure.check) check.value = failure.check
    if (failure.problem && PROVISION_FALLBACK_PROBLEMS.has(failure.problem)) {
      provisionFallback.value = failure.problem
    }
  } finally {
    busy.value = null
  }
}

const runCheck = () =>
  run(
    'check',
    async () => {
      check.value = await api.checkDatabase({
        setupCode: admin.setupCode,
        connection: { ...connection },
      })
    },
    t('auth.setup.checkFailed'),
  )

async function afterConnected(database: string) {
  connected.value = database
  connection.password = ''
  provision.password = ''
  pasteUrl.value = ''
  showConnectionPassword.value = false
  showProvisionPassword.value = false
  await loadStatus()
  if (status.value?.needsSetup) {
    codeVerifiedInStep1.value = true
    editingCodeInStep2.value = false
    step.value = 'admin'
  }
}

const connect = () =>
  run(
    'connect',
    async () => {
      const result = await api.connectDatabase({
        setupCode: admin.setupCode,
        connection: { ...connection },
      })
      await afterConnected(result.summary.database)
    },
    t('auth.setup.connectFailed'),
  )

const createAndConnect = () =>
  run(
    'provision',
    async () => {
      const { role, database, maintenance, ...superuser } = provision
      const result = await api.provisionDatabase({
        setupCode: admin.setupCode,
        superuser: { ...superuser, database: maintenance },
        role,
        database,
      })
      check.value = result.check
      await afterConnected(result.summary.database)
    },
    t('auth.setup.provisionFailed'),
  )

function validateAdmin(state: Partial<typeof admin>): FormError[] {
  const parsed = SetupRequest.safeParse(state)
  if (parsed.success) return []
  const errors = parsed.error.issues.map((issue) => ({
    name: issue.path.map(String).join('.'),
    message: localizeContractMessage(issue.message, activeLocale.value),
  }))
  if (errors.some((item) => item.name === 'setupCode')) {
    editingCodeInStep2.value = true
  }
  return errors
}

async function submitAdmin() {
  if (busy.value) return
  busy.value = 'admin'
  error.value = null
  try {
    const me = await api.setup({
      ...admin,
      locale: activeLocale.value,
      features: { credentials: credentialsChoice.value === 'on' },
    })
    writeStoredString(UI_STORAGE_KEYS.modelsNoticeDismissed, null)
    queryClient.clear()
    queryClient.setQueryData(ME_KEY, me)
    await router.replace(me.modelOnboardingPending ? { name: 'onboarding' } : { name: 'memories' })
  } catch (err) {
    if (err instanceof ApiError) {
      error.value = err.message
      if (err.code === SETUP_CODE_INVALID || err.code === SETUP_CODE_LIMITED) {
        editingCodeInStep2.value = true
      }
    } else {
      error.value = t('auth.setup.initFailed')
    }
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <EntryFrame :wide="step === 'database'">
    <SectionHeading :title="t('auth.setup.title')" :level="1" />
    <SetupSteps :active="step" :skip-remaining="hitsExistingAccounts" />

    <p v-if="loadError" class="mt-4 flex items-start gap-1.5 text-error" role="alert">
      <UIcon :name="icons.error" class="mt-[3px] inline-block size-4 shrink-0" aria-hidden="true" />
      <span>{{ loadError }}</span>
    </p>

    <template v-else-if="status">
      <NoteLine v-if="!status.masterKey" class="mt-4" tone="warning">
        {{ t('auth.setup.masterKeyMissingTitle') }}
        <template #detail>
          {{ t('auth.setup.masterKeyMissingDetail') }}
        </template>
      </NoteLine>

      <!-- 第一步：数据库 -->
      <div v-if="step === 'database'" class="mt-4 space-y-4" data-state="database">
        <UFormField :label="t('auth.setup.setupCode')" :help="t('auth.setup.setupCodeHelp')">
          <UInput
            v-model="admin.setupCode"
            size="lg"
            class="w-full max-w-sm"
            :ui="{ base: 'font-mono uppercase tracking-widest' }"
            autocomplete="off"
            autocapitalize="characters"
            autocorrect="off"
            spellcheck="false"
            maxlength="256"
          />
        </UFormField>

        <div class="mode-row">
          <SegmentedChoice v-model="mode" :items="MODES" :label="t('auth.setup.modeAria')" />
          <UButton
            v-if="mode === 'fill'"
            type="button"
            color="neutral"
            variant="outline"
            :icon="icons.linkChain"
            :aria-expanded="pasteBoxOpen"
            @click="togglePasteBox"
          >
            {{ t('auth.setup.pasteUrlToggle') }}
          </UButton>
        </div>

        <div v-if="mode === 'fill' && pasteBoxOpen" class="paste-box">
          <div class="k-input-row">
            <UInput
              v-model="pasteUrl"
              class="min-w-0 flex-1"
              :ui="{ base: 'font-mono' }"
              :placeholder="t('auth.setup.pasteUrlPlaceholder')"
              :aria-label="t('auth.setup.pasteUrlAria')"
              autocomplete="off"
              spellcheck="false"
              @keydown.enter.prevent="applyPasteUrl"
            />
            <UButton
              type="button"
              :icon="icons.linkChain"
              class="shrink-0 whitespace-nowrap"
              @click="applyPasteUrl"
            >
              {{ t('auth.setup.pasteUrlApply') }}
            </UButton>
          </div>
          <p class="text-xs text-muted">{{ t('auth.setup.pasteUrlHelp') }}</p>
        </div>

        <p
          v-if="mode === 'fill' && pasteFeedback"
          class="flex items-start gap-1.5 text-sm"
          :class="pasteFeedback.tone === 'success' ? 'text-success' : 'text-error'"
          :role="pasteFeedback.tone === 'error' ? 'alert' : 'status'"
        >
          <UIcon
            :name="pasteFeedback.tone === 'success' ? icons.checkCircle : icons.error"
            class="mt-[3px] inline-block size-4 shrink-0"
            aria-hidden="true"
          />
          <span>{{ pasteFeedback.text }}</span>
        </p>

        <form v-if="mode === 'fill'" class="space-y-4" @submit.prevent="runCheck">
          <div class="fields">
            <UFormField :label="t('setup.fact.host')" class="wide">
              <UInput v-model="connection.host" class="w-full" autocomplete="off" required />
            </UFormField>
            <UFormField :label="t('setup.fact.port')">
              <UInput
                v-model.number="connection.port"
                type="number"
                min="1"
                max="65535"
                step="1"
                class="w-full"
                required
              />
            </UFormField>
            <UFormField :label="t('setup.fact.database')">
              <UInput v-model="connection.database" class="w-full" autocomplete="off" required />
            </UFormField>
            <UFormField :label="t('setup.fact.username')">
              <UInput v-model="connection.username" class="w-full" autocomplete="off" required />
            </UFormField>
            <UFormField :label="t('setup.fact.password')">
              <PasswordInput
                v-model="connection.password"
                v-model:visible="showConnectionPassword"
                autocomplete="new-password"
                :show-label="t('auth.setup.showDbPasswordAria')"
                :hide-label="t('auth.setup.hideDbPasswordAria')"
              />
            </UFormField>
            <UFormField :label="t('setup.fact.ssl')">
              <USelect v-model="connection.ssl" :items="SSL_MODE_ITEMS" class="w-full" />
            </UFormField>
          </div>
          <div class="actions">
            <UButton
              type="submit"
              color="neutral"
              variant="outline"
              :icon="icons.shieldCheck"
              :disabled="busy !== null && busy !== 'check'"
              :loading="busy === 'check'"
            >
              {{ t('auth.setup.check') }}
            </UButton>
            <UButton
              type="button"
              :icon="hitsExistingAccounts ? icons.logIn : icons.plug"
              :disabled="!check?.ready || busy !== null"
              :loading="busy === 'connect'"
              @click="connect"
            >
              {{ hitsExistingAccounts ? t('auth.setup.connectExisting') : t('auth.setup.connect') }}
            </UButton>
          </div>
        </form>

        <form v-else class="space-y-4" data-state="provision" @submit.prevent="createAndConnect">
          <p class="text-sm text-muted">
            {{ t('auth.setup.provisionIntro') }}
            <Hint :label="t('auth.setup.provisionRuleLabel')">
              {{ t('auth.setup.provisionRuleDetail') }}
            </Hint>
          </p>
          <div class="fields">
            <UFormField :label="t('setup.fact.host')" class="wide">
              <UInput v-model="provision.host" class="w-full" autocomplete="off" required />
            </UFormField>
            <UFormField :label="t('setup.fact.port')">
              <UInput
                v-model.number="provision.port"
                type="number"
                min="1"
                max="65535"
                step="1"
                class="w-full"
                required
              />
            </UFormField>
            <UFormField :label="t('setup.fact.ssl')">
              <USelect v-model="provision.ssl" :items="SSL_MODE_ITEMS" class="w-full" />
            </UFormField>
            <UFormField :label="t('auth.setup.superuser')">
              <UInput v-model="provision.username" class="w-full" autocomplete="off" required />
            </UFormField>
            <UFormField :label="t('auth.setup.superuserPassword')">
              <PasswordInput
                v-model="provision.password"
                v-model:visible="showProvisionPassword"
                autocomplete="new-password"
                :show-label="t('auth.setup.showSuperuserPasswordAria')"
                :hide-label="t('auth.setup.hideSuperuserPasswordAria')"
              />
            </UFormField>
            <UFormField
              :label="t('auth.setup.maintenanceDb')"
              :help="t('auth.setup.maintenanceDbHelp')"
            >
              <UInput
                v-model="provision.maintenance"
                class="w-full font-mono"
                autocomplete="off"
                required
              />
            </UFormField>
            <UFormField :label="t('auth.setup.newRole')" :help="t('auth.setup.identifierHelp')">
              <UInput
                v-model="provision.role"
                class="w-full font-mono"
                autocomplete="off"
                required
              />
            </UFormField>
            <UFormField :label="t('auth.setup.newDatabase')" :help="t('auth.setup.identifierHelp')">
              <UInput
                v-model="provision.database"
                class="w-full font-mono"
                autocomplete="off"
                required
              />
            </UFormField>
          </div>
          <div class="actions">
            <UButton
              type="submit"
              :icon="icons.plug"
              :disabled="busy !== null && busy !== 'provision'"
              :loading="busy === 'provision'"
            >
              {{ t('auth.setup.createAndConnect') }}
            </UButton>
          </div>
        </form>

        <div
          v-if="error && mode === 'provision' && provisionFallback"
          class="k-guard is-err justify-between"
          role="alert"
        >
          <span class="flex min-w-0 flex-1 items-start gap-1.5 text-sm">
            <UIcon
              :name="icons.error"
              class="mt-[3px] inline-block size-4 shrink-0"
              aria-hidden="true"
            />
            <span>{{ error }}</span>
          </span>
          <UButton
            type="button"
            size="xs"
            color="neutral"
            variant="outline"
            :icon="icons.arrowRight"
            class="shrink-0 whitespace-nowrap"
            @click="switchProvisionToFill"
          >
            {{ t('auth.setup.switchToFill') }}
          </UButton>
        </div>

        <p v-else-if="error" class="flex items-start gap-1.5 text-error" role="alert">
          <UIcon
            :name="icons.error"
            class="mt-[3px] inline-block size-4 shrink-0"
            aria-hidden="true"
          />
          <span>{{ error }}</span>
        </p>

        <DatabaseCheckList :rows="rows" />
      </div>

      <!-- 第二步：创建管理员账号 -->
      <template v-else>
        <p class="mt-2 text-muted">{{ t('auth.setup.adminIntro') }}</p>
        <p v-if="connected" class="mt-1 flex items-center gap-1.5 text-sm text-muted">
          <UIcon
            :name="icons.checkCircle"
            class="inline-block size-4 shrink-0 text-success"
            aria-hidden="true"
          />
          <span>{{ t('auth.setup.connectedDb', { database: connected }) }}</span>
        </p>
        <div v-else-if="readySummary.length && status.database.summary" class="mt-2.5 space-y-1.5">
          <p v-if="status.database.source" class="text-xs text-muted">
            {{
              t('auth.setup.connectionFrom', {
                source: databaseSourceName(status.database.source),
              })
            }}
          </p>
          <details class="k-disclosure">
            <summary class="text-xs">
              <span class="flex min-w-0 items-center gap-1.5 text-highlighted">
                <UIcon
                  :name="icons.checkCircle"
                  class="inline-block size-3.5 shrink-0 text-success"
                  aria-hidden="true"
                />
                <span class="truncate">
                  {{
                    t('auth.setup.connectedOverview', {
                      database: status.database.summary.database,
                      host: status.database.summary.host,
                      port: status.database.summary.port,
                    })
                  }}
                </span>
              </span>
              <span class="inline-flex shrink-0 items-center gap-1 text-muted">
                <span>{{ t('auth.setup.connectionDetails') }}</span>
                <UIcon :name="icons.chevronDown" class="k-icon-13" aria-hidden="true" />
              </span>
            </summary>
            <div class="k-disclosure-body px-3 py-2">
              <PropertyList :groups="readySummary" density="compact" stack="never" />
            </div>
          </details>
        </div>

        <UForm
          :validate="validateAdmin"
          :state="admin"
          class="mt-3 space-y-3"
          data-state="admin"
          @submit="submitAdmin"
        >
          <div v-if="codeVerifiedInStep1 && !editingCodeInStep2" class="code-verified-row">
            <span class="flex min-w-0 items-center gap-1.5 text-sm">
              <UIcon
                :name="icons.checkCircle"
                class="inline-block size-4 shrink-0 text-success"
                aria-hidden="true"
              />
              <span>{{ t('auth.setup.codeVerified') }}</span>
            </span>
            <UButton
              type="button"
              size="xs"
              color="primary"
              variant="link"
              class="shrink-0"
              @click="editingCodeInStep2 = true"
            >
              {{ t('common.change') }}
            </UButton>
          </div>
          <UFormField
            v-else
            :label="t('auth.setup.setupCode')"
            name="setupCode"
            :help="t('auth.setup.setupCodeHelp')"
          >
            <UInput
              v-model="admin.setupCode"
              size="lg"
              class="w-full"
              :ui="{ base: 'font-mono uppercase tracking-widest' }"
              autocomplete="off"
              autocapitalize="characters"
              autocorrect="off"
              spellcheck="false"
              maxlength="256"
            />
          </UFormField>
          <UFormField
            :label="t('auth.login.username')"
            name="username"
            :help="t('auth.setup.usernameHelp')"
          >
            <UInput v-model="admin.username" size="lg" autocomplete="username" class="w-full" />
          </UFormField>
          <UFormField :label="t('auth.setup.displayName')" name="displayName">
            <UInput v-model="admin.displayName" size="lg" class="w-full" />
          </UFormField>
          <UFormField
            :label="t('auth.login.password')"
            name="password"
            :help="t('auth.setup.passwordHelp')"
          >
            <PasswordInput
              v-model="admin.password"
              v-model:visible="showAdminPassword"
              size="lg"
              autocomplete="new-password"
              :show-label="t('auth.setup.showAdminPasswordAria')"
              :hide-label="t('auth.setup.hideAdminPasswordAria')"
            />
          </UFormField>

          <section class="setup-features" :aria-label="t('auth.setup.featuresHeading')">
            <div class="setup-features-head">
              <span class="setup-features-title">
                <UIcon :name="icons.features" class="k-icon-13 k-icon-muted" aria-hidden="true" />
                <span>{{ t('auth.setup.featuresHeading') }}</span>
              </span>
              <span class="setup-features-hint">{{ t('auth.setup.featuresHint') }}</span>
            </div>
            <div class="setup-feature-row">
              <div class="setup-feature-top">
                <span class="setup-feature-name">
                  <UIcon
                    :name="icons.credentials"
                    class="k-icon-14 k-icon-muted"
                    aria-hidden="true"
                  />
                  <span>{{ t('auth.setup.featureCredentialsTitle') }}</span>
                </span>
                <SegmentedChoice
                  v-model="credentialsChoice"
                  :items="FEATURE_CHOICES"
                  :label="t('auth.setup.featureCredentialsAria')"
                  compact
                />
              </div>
              <p class="setup-feature-desc">{{ t('auth.setup.featureCredentialsDesc') }}</p>
            </div>
          </section>

          <p v-if="error" class="flex items-start gap-1.5 text-error" role="alert">
            <UIcon
              :name="icons.error"
              class="mt-[3px] inline-block size-4 shrink-0"
              aria-hidden="true"
            />
            <span>{{ error }}</span>
          </p>
          <UButton type="submit" size="lg" block :icon="icons.userPlus" :loading="busy === 'admin'">
            {{ t('auth.setup.createAndLogin') }}
          </UButton>
        </UForm>
      </template>
    </template>
  </EntryFrame>
</template>

<style scoped>
.mode-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}
.paste-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-muted);
}
.code-verified-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-muted);
}
.fields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 16px;
}
.fields .wide {
  grid-column: span 2;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.setup-features {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--ui-rule);
}
.setup-features-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 10px;
}
.setup-features-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-text-highlighted);
}
.setup-features-hint {
  font-size: 12px;
  color: var(--ui-text-muted);
}
.setup-feature-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-muted);
}
.setup-feature-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}
.setup-feature-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ui-text-highlighted);
}
.setup-feature-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-text-muted);
}
@media (max-width: 767.98px) {
  .fields {
    grid-template-columns: minmax(0, 1fr);
  }
  .fields .wide {
    grid-column: auto;
  }
}
</style>
