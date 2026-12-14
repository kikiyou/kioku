import {
  DEFAULT_INSTANCE_FEATURES,
  InstanceFeatures,
  type InstanceFeatures as InstanceFeaturesType,
} from '@kioku/contracts'
import { count, eq, sql } from 'drizzle-orm'

import type { Db, Tx } from '../db/client'
import { credentials, settings } from '../db/schema'

export const INSTANCE_FEATURES_KEY = 'features'

function extractStoredFeatures(raw: unknown): InstanceFeaturesType {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_INSTANCE_FEATURES }
  }
  const obj = raw as Record<string, unknown>
  const parsed = InstanceFeatures.safeParse({
    credentials:
      typeof obj.credentials === 'boolean'
        ? obj.credentials
        : DEFAULT_INSTANCE_FEATURES.credentials,
  })
  return parsed.success ? parsed.data : { ...DEFAULT_INSTANCE_FEATURES }
}

export async function loadInstanceFeatures(db: Db | Tx): Promise<InstanceFeaturesType> {
  if (typeof (db as { select?: unknown } | null | undefined)?.select !== 'function') {
    return { ...DEFAULT_INSTANCE_FEATURES }
  }
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, INSTANCE_FEATURES_KEY))
    .limit(1)
  return extractStoredFeatures(row?.value)
}

export async function isCredentialsEnabled(db: Db | Tx): Promise<boolean> {
  const features = await loadInstanceFeatures(db)
  return features.credentials
}

export async function saveInstanceFeatures(
  db: Db | Tx,
  next: InstanceFeaturesType,
): Promise<InstanceFeaturesType> {
  const value: InstanceFeaturesType = { credentials: Boolean(next.credentials) }
  await db
    .insert(settings)
    .values({ key: INSTANCE_FEATURES_KEY, value, updatedAt: sql`now()` })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedAt: sql`now()` },
    })
  return value
}

export async function countStoredCredentials(db: Db | Tx): Promise<number> {
  const [row] = await db.select({ n: count() }).from(credentials)
  return Number(row?.n ?? 0)
}
