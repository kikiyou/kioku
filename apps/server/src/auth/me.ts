import type { Locale, MeResponse } from '@kioku/contracts'

import type { Deps } from '../http/env'
import { loadInstanceLocale } from '../i18n'
import {
  computeModelFlags,
  isModelOnboardingPendingForCatalog,
  loadModelCatalog,
  loadModelOnboardingState,
} from '../models/store'
import { BUILD } from '../version'
import { loadInstanceFeatures } from '../system/features'

export interface MeAccount {
  id: string
  username: string
  displayName: string
}

export async function buildMe(
  deps: Deps,
  account: MeAccount,
  options: { locale?: Locale | undefined } = {},
): Promise<MeResponse> {
  const [catalog, onboarding, locale, features] = await Promise.all([
    loadModelCatalog(deps.db),
    loadModelOnboardingState(deps.db),
    options.locale ? Promise.resolve(options.locale) : loadInstanceLocale(deps.db),
    loadInstanceFeatures(deps.db),
  ])
  const flags = computeModelFlags(catalog)
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    hasMasterKey: Boolean(deps.masterKey),
    hasEmbeddingModel: flags.hasEmbeddingModel,
    hasChatModel: flags.hasChatModel,
    modelOnboardingPending: isModelOnboardingPendingForCatalog(onboarding, catalog),
    features,
    locale,
    version: BUILD.version,
    commit: BUILD.commit,
    builtAt: BUILD.builtAt,
  }
}
