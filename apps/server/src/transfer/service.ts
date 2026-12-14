import { randomUUID } from 'node:crypto'

import {
  bootModeToPinned,
  buildSearchTags,
  CREDENTIALS_DISABLED_CODE,
  DEFAULT_LOCALE,
  defaultPrimaryFieldForKind,
  deriveEntryTitle,
  detectSecretPrefixes,
  formatWikiLinkForAppend,
  KIOKU_EXPORT_FORMAT,
  KIOKU_EXPORT_SCHEMA_VERSION,
  LEGACY_LORE_URI_REGEX,
  mapMarkdownOutsideCode,
  NON_SHORT_ID_WIKI_LINK_REGEX,
  normalizeSlugList,
  resolveBootMode,
  WIKI_LINK_REGEX,
  type BootMode,
  type ExportDataRequest,
  type ExportedCredentialRecord,
  type ImportApplyRequest,
  type ImportApplyResponse,
  type ImportPreviewCredential,
  type ImportPreviewItem,
  type ImportPreviewResponse,
  type ImportSource,
  type KiokuExportBundle,
  type Locale,
} from '@kioku/contracts'
import { asc, desc, eq, isNull } from 'drizzle-orm'

import { openCredentialPayload, prepareCredentialWrite } from '../credential/service'
import { encryptSecret } from '../crypto/envelope'
import { encryptionKey, type MasterKey } from '../crypto/keyring'
import { credentialAad } from '../crypto/rotation'
import { withTx, type Db, type Tx } from '../db/client'
import { credentials, entries, entryEvents } from '../db/schema'
import { normalizeSessionId } from '../extraction/rollingEpisode'
import { t } from '../i18n'
import type { Jobs } from '../jobs/queue'
import { MemoryError } from '../memory/errors'
import { syncEntryLinks } from '../memory/links'
import { insertWithAllocatedShortId } from '../memory/shortId'
import { isCredentialsEnabled } from '../system/features'
import { decryptExportCredentials, encryptExportCredentials } from './crypto'
import { fetchLoreBackup } from './loreFetch'
import { parseLoreToEntries } from './loreParse'

interface ImportCandidate {
  key: string
  sourceRef: string
  shortId: string | null
  kind: 'entry' | 'episode'
  title: string
  summary: string | null
  content: string
  disclosure: string | null
  isPinned: boolean
  bootMode: BootMode
  envs: string[]
  realms: string[]
  projects: string[]
  runtimes: string[]
  topics: string[]
  deviceKey: string
  projectSlug: string
  sessionId: string | null
  validTo: Date | null
  verifiedAt: Date | null
  lastChangeSummary: string | null
  createdAt: Date | null
  updatedAt: Date | null
  skippedReason: string | null
}

function previewText(content: string): string {
  const flat = content.replace(/\s+/g, ' ').trim()
  return flat.length > 160 ? `${flat.slice(0, 160)}…` : flat
}

function rewriteWikiLinks(content: string, remap: ReadonlyMap<string, string>): string {
  if (!remap.size) return content
  const re = new RegExp(WIKI_LINK_REGEX.source, 'gi')
  return content.replace(re, (full, rawId: string, display?: string) => {
    const next = remap.get(rawId.toLowerCase())
    if (!next) return full
    return display !== undefined ? `[[${next}|${display}]]` : `[[${next}]]`
  })
}

export function rewriteLoreReferences(
  content: string,
  selfShortId: string,
  uriMap: ReadonlyMap<string, { shortId: string; title: string }>,
  slugMap: ReadonlyMap<string, { shortId: string; title: string } | null>,
): string {
  if (!uriMap.size && !slugMap.size) return content

  return mapMarkdownOutsideCode(content.replace(/\r\n/g, '\n'), (segment) => {
    let next = segment.replace(new RegExp(LEGACY_LORE_URI_REGEX.source, 'gi'), (raw) => {
      const trimmed = raw.replace(/[.,;:]+$/, '')
      const trailing = raw.slice(trimmed.length)
      const hit = uriMap.get(trimmed.toLowerCase())
      if (!hit || hit.shortId === selfShortId) return raw
      return `[[${hit.shortId}]]${trailing}`
    })
    next = next.replace(
      new RegExp(NON_SHORT_ID_WIKI_LINK_REGEX.source, 'gi'),
      (full, slug: string, rawAlias?: string) => {
        const hit = slugMap.get(slug.trim().toLowerCase())
        if (!hit || hit.shortId === selfShortId) return full
        return formatWikiLinkForAppend(hit.shortId, rawAlias, hit.title)
      },
    )
    return next
  })
}

function openCredentialForExport(
  masterKey: MasterKey,
  row: typeof credentials.$inferSelect,
  locale: Locale = DEFAULT_LOCALE,
): ExportedCredentialRecord {
  const payload = openCredentialPayload(masterKey, row, locale)
  return {
    slug: row.slug,
    label: row.label,
    description: row.description,
    kind: row.kind,
    primaryField: row.primaryField,
    ...(row.fieldMeta.length ? { fieldMeta: row.fieldMeta } : {}),
    ...(row.tags.length ? { tags: row.tags } : {}),
    allowedRealms: row.allowedRealms,
    value: payload.value,
    ...(Object.keys(payload.fields).length ? { fields: payload.fields } : {}),
  }
}

export async function exportTransferBundle(
  db: Db,
  masterKey: MasterKey | null,
  request: ExportDataRequest,
  locale: Locale = DEFAULT_LOCALE,
): Promise<{
  contentType: string
  filename: string
  body: string
  entryCount: number
  credentialCount: number
}> {
  const rows = await db
    .select()
    .from(entries)
    .where(isNull(entries.deletedAt))
    .orderBy(asc(entries.kind), desc(entries.isPinned), asc(entries.createdAt))

  const exportedAt = new Date().toISOString()
  const stamp = exportedAt.slice(0, 10)

  if (request.format === 'markdown') {
    const sections: string[] = [
      t(locale, 'transfer.mdExportTitle', { date: stamp }),
      '',
      t(locale, 'transfer.mdExportCount', { count: rows.length }),
      '',
    ]
    for (const row of rows) {
      const kindLabel =
        row.kind === 'episode'
          ? t(locale, 'memory.browseKindEpisode')
          : row.bootMode === 'full'
            ? t(locale, 'memory.bootModeFull')
            : row.bootMode === 'index'
              ? t(locale, 'memory.bootModeIndex')
              : t(locale, 'memory.browseKindEntry')
      const meta: string[] = [
        t(locale, 'transfer.mdMetaShortId', { shortId: row.shortId }),
        t(locale, 'transfer.mdMetaKind', { kind: kindLabel }),
      ]
      if (row.projects.length) {
        meta.push(t(locale, 'transfer.mdMetaProjects', { items: row.projects.join(', ') }))
      }
      if (row.envs.length) {
        meta.push(t(locale, 'transfer.mdMetaEnvs', { items: row.envs.join(', ') }))
      }
      if (row.realms.length) {
        meta.push(t(locale, 'transfer.mdMetaRealms', { items: row.realms.join(', ') }))
      }
      if (row.runtimes.length) {
        meta.push(t(locale, 'transfer.mdMetaRuntimes', { items: row.runtimes.join(', ') }))
      }
      if (row.topics.length) {
        meta.push(t(locale, 'transfer.mdMetaTopics', { items: row.topics.join(', ') }))
      }
      if (row.disclosure) {
        meta.push(
          t(
            locale,
            row.kind === 'episode' ? 'transfer.mdMetaSignals' : 'transfer.mdMetaDisclosure',
            {
              text: row.disclosure,
            },
          ),
        )
      }
      if (row.validTo) {
        meta.push(t(locale, 'transfer.mdMetaValidTo', { date: row.validTo.toISOString() }))
      }
      sections.push(`## ${row.title} (${row.shortId})`)
      sections.push('')
      sections.push(`> ${meta.join(' · ')}`)
      sections.push('')
      sections.push(row.content)
      sections.push('')
      sections.push('---')
      sections.push('')
    }
    return {
      contentType: 'text/markdown; charset=utf-8',
      filename: `kioku-export-${stamp}.md`,
      body: sections.join('\n'),
      entryCount: rows.length,
      credentialCount: 0,
    }
  }

  let encryptedCredentials: KiokuExportBundle['encryptedCredentials'] = null
  let credentialCount = 0
  if (request.includeCredentials) {
    if (!masterKey) {
      throw new MemoryError(400, t(locale, 'transfer.exportMasterKeyRequired'))
    }
    if (!request.passphrase) {
      throw new MemoryError(400, t(locale, 'transfer.exportPassphraseRequired'))
    }
    const credRows = await db.select().from(credentials).orderBy(asc(credentials.slug))
    credentialCount = credRows.length
    const records = credRows.map((row) => openCredentialForExport(masterKey, row, locale))
    encryptedCredentials = await encryptExportCredentials(records, request.passphrase)
  }

  const payload: KiokuExportBundle = {
    format: KIOKU_EXPORT_FORMAT,
    schemaVersion: KIOKU_EXPORT_SCHEMA_VERSION,
    exportedAt,
    count: rows.length,
    entries: rows.map((row) => ({
      shortId: row.shortId,
      kind: row.kind,
      title: row.title,
      summary: row.summary,
      content: row.content,
      disclosure: row.disclosure,
      isPinned: row.isPinned,
      bootMode: row.bootMode,
      envs: row.envs,
      realms: row.realms,
      projects: row.projects,
      runtimes: row.runtimes,
      topics: row.topics,
      deviceKey: row.deviceKey,
      projectSlug: row.projectSlug,
      ...(row.kind === 'episode' && row.sessionId ? { sessionId: row.sessionId } : {}),
      validTo: row.validTo ? row.validTo.toISOString() : null,
      verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
      lastChangeSummary: row.lastChangeSummary,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
    ...(encryptedCredentials ? { encryptedCredentials } : {}),
  }

  return {
    contentType: 'application/json; charset=utf-8',
    filename: request.includeCredentials
      ? `kioku-backup-${stamp}.json`
      : `kioku-export-${stamp}.json`,
    body: JSON.stringify(payload, null, 2),
    entryCount: rows.length,
    credentialCount,
  }
}

async function resolveSource(
  source: ImportSource,
  signal?: AbortSignal,
  locale: Locale = DEFAULT_LOCALE,
): Promise<{
  sourceKind: 'kioku' | 'lore'
  exportedAt: string | null
  candidates: ImportCandidate[]
  hasEncryptedCredentials: boolean
  credentials: ExportedCredentialRecord[]
  credentialsDecrypted: boolean
}> {
  if (source.kind === 'kioku') {
    const { bundle } = source
    const hasEncryptedCredentials = Boolean(bundle.encryptedCredentials)
    let creds: ExportedCredentialRecord[] = []
    let credentialsDecrypted = false

    if (hasEncryptedCredentials && source.includeCredentials) {
      if (!source.passphrase) {
        throw new MemoryError(400, t(locale, 'transfer.importPassphraseRequired'))
      }
      creds = await decryptExportCredentials(
        bundle.encryptedCredentials!,
        source.passphrase,
        locale,
      )
      credentialsDecrypted = true
    }

    const seenKeys = new Set<string>()
    const candidates: ImportCandidate[] = bundle.entries.map((item, idx) => {
      const baseKey = item.shortId
      const key = seenKeys.has(baseKey) ? `${baseKey}#${idx}` : baseKey
      seenKeys.add(key)
      const bootMode: BootMode =
        item.kind === 'episode'
          ? 'none'
          : resolveBootMode({ bootMode: item.bootMode, isPinned: item.isPinned })
      return {
        key,
        sourceRef: item.shortId,
        shortId: item.shortId,
        kind: item.kind,
        title: item.title,
        summary: item.summary ?? null,
        content: item.content,
        disclosure: item.disclosure ?? null,
        isPinned: bootModeToPinned(bootMode),
        bootMode,
        envs: normalizeSlugList(item.envs),
        realms: normalizeSlugList(item.realms),
        projects: normalizeSlugList(item.projects),
        runtimes: normalizeSlugList(item.runtimes),
        topics: normalizeSlugList(item.topics),
        deviceKey: item.deviceKey ?? '',
        projectSlug: item.projectSlug ?? '',
        sessionId: item.kind === 'episode' ? normalizeSessionId(item.sessionId) || null : null,
        validTo: item.validTo ? new Date(item.validTo) : null,
        verifiedAt: item.verifiedAt ? new Date(item.verifiedAt) : null,
        lastChangeSummary: item.lastChangeSummary ?? null,
        createdAt: item.createdAt ? new Date(item.createdAt) : null,
        updatedAt: item.updatedAt ? new Date(item.updatedAt) : null,
        skippedReason: null,
      }
    })

    return {
      sourceKind: 'kioku',
      exportedAt: bundle.exportedAt,
      candidates,
      hasEncryptedCredentials,
      credentials: creds,
      credentialsDecrypted,
    }
  }

  const rawBackup =
    source.kind === 'lore-file'
      ? source.backup
      : await fetchLoreBackup({ url: source.url, token: source.token }, signal, undefined, locale)
  const parsed = parseLoreToEntries(rawBackup, locale)

  return {
    sourceKind: 'lore',
    exportedAt: parsed.exportedAt,
    candidates: parsed.entries.map((item) => ({
      key: item.key,
      sourceRef: item.uri,
      shortId: null,
      kind: 'entry',
      title: item.title,
      summary: null,
      content: item.content,
      disclosure: item.disclosure,
      isPinned: item.isPinned,
      bootMode: item.bootMode,
      envs: item.envs,
      realms: item.realms,
      projects: item.projects,
      runtimes: item.runtimes,
      topics: item.topics,
      deviceKey: '',
      projectSlug: '',
      sessionId: null,
      validTo: null,
      verifiedAt: null,
      lastChangeSummary: null,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      skippedReason: item.skippedReason,
    })),
    hasEncryptedCredentials: false,
    credentials: [],
    credentialsDecrypted: false,
  }
}

export async function previewTransferImport(
  db: Db,
  masterKey: MasterKey | null,
  source: ImportSource,
  signal?: AbortSignal,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ImportPreviewResponse> {
  const resolved = await resolveSource(source, signal, locale)

  const [existingEntries, existingCreds] = await Promise.all([
    db
      .select({ shortId: entries.shortId, title: entries.title, deletedAt: entries.deletedAt })
      .from(entries),
    db.select({ slug: credentials.slug }).from(credentials),
  ])

  const existingShortIds = new Set(existingEntries.map((e) => e.shortId))
  const existingActiveTitles = new Set(
    existingEntries.filter((e) => e.deletedAt === null).map((e) => e.title.trim().toLowerCase()),
  )
  const existingCredSlugs = new Set(existingCreds.map((c) => c.slug))

  const seenBatchShortIds = new Set<string>()
  const items: ImportPreviewItem[] = resolved.candidates.map((c) => {
    let conflict: ImportPreviewItem['conflict'] = 'none'
    if (!c.skippedReason) {
      if (c.shortId) {
        if (existingShortIds.has(c.shortId) || seenBatchShortIds.has(c.shortId)) {
          conflict = 'short_id_exists'
        } else {
          seenBatchShortIds.add(c.shortId)
        }
      } else if (existingActiveTitles.has(c.title.trim().toLowerCase())) {
        conflict = 'same_title_exists'
      }
    }
    const hints = c.skippedReason ? [] : detectSecretPrefixes(c.content).map((m) => m.label)
    return {
      key: c.key,
      sourceRef: c.sourceRef,
      shortId: c.shortId,
      kind: c.kind,
      title: c.title,
      contentPreview: c.skippedReason ? '' : previewText(c.content),
      secretHintLabels: hints,
      isPinned: c.isPinned,
      bootMode: c.bootMode,
      envs: c.envs,
      realms: c.realms,
      projects: c.projects,
      runtimes: c.runtimes,
      topics: c.topics,
      disclosure: c.disclosure,
      conflict,
      skippedReason: c.skippedReason,
    }
  })

  // 预览绝不返回凭据明文，仅返回元数据与冲突状态
  const previewCredentials: ImportPreviewCredential[] = resolved.credentials.map((cred) => {
    const kind = cred.kind ?? 'secret'
    const primaryKey = cred.primaryField ?? defaultPrimaryFieldForKind(kind)
    const fieldCount = cred.fieldMeta?.length
      ? cred.fieldMeta.length
      : new Set([primaryKey, ...Object.keys(cred.fields ?? {})]).size
    return {
      slug: cred.slug,
      label: cred.label,
      description: cred.description ?? null,
      kind,
      fieldCount,
      allowedRealms: cred.allowedRealms ?? null,
      exists: existingCredSlugs.has(cred.slug),
    }
  })

  const skipped = items.filter((i) => i.skippedReason !== null).length
  const conflicts = items.filter((i) => i.skippedReason === null && i.conflict !== 'none').length
  const ready = items.length - skipped - conflicts
  const credentialConflicts = previewCredentials.filter((c) => c.exists).length

  return {
    sourceKind: resolved.sourceKind,
    exportedAt: resolved.exportedAt,
    items,
    credentials: previewCredentials,
    hasEncryptedCredentials: resolved.hasEncryptedCredentials,
    credentialsDecrypted: resolved.credentialsDecrypted,
    hasMasterKey: Boolean(masterKey),
    summary: {
      total: items.length,
      ready,
      conflicts,
      skipped,
      credentialTotal: previewCredentials.length,
      credentialReady: previewCredentials.length - credentialConflicts,
      credentialConflicts,
    },
  }
}

export async function applyTransferImport(
  db: Db,
  masterKey: MasterKey | null,
  jobs: Jobs | null | undefined,
  request: ImportApplyRequest,
  signal?: AbortSignal,
  locale: Locale = DEFAULT_LOCALE,
  onTx?: (tx: Tx, summary: ImportApplyResponse) => Promise<(() => void) | void>,
): Promise<ImportApplyResponse> {
  const resolved = await resolveSource(request.source, signal, locale)
  const excludedKeys = new Set(request.excludeKeys)
  const excludedCreds = new Set(request.excludeCredentialSlugs)

  const wantsCredentials =
    request.source.kind === 'kioku' &&
    request.source.includeCredentials &&
    resolved.credentials.length > 0

  if (wantsCredentials && !masterKey) {
    throw new MemoryError(400, t(locale, 'transfer.importMasterKeyRequired'))
  }

  const { summary: outcome, emit } = await withTx(db, async (tx, now) => {
    const existingEntries = await tx.select({ shortId: entries.shortId }).from(entries)
    const takenShortIds = new Set(existingEntries.map((r) => r.shortId))

    let createdEntries = 0
    let reallocatedEntries = 0
    let skippedEntries = 0

    const selected = resolved.candidates.filter((c) => {
      if (c.skippedReason !== null || excludedKeys.has(c.key)) {
        skippedEntries++
        return false
      }
      return true
    })

    // 第一遍：分配短 ID 并记录旧短 ID -> 新短 ID 映射（供双链重写）
    const remap = new Map<string, string>()
    const planned: Array<{ candidate: ImportCandidate; assignedShortId: string | null }> = []

    for (const candidate of selected) {
      if (candidate.shortId) {
        if (takenShortIds.has(candidate.shortId)) {
          if (request.conflictStrategy === 'skip') {
            skippedEntries++
            continue
          }
          // 冲突且选择重新分配，延后由数据库分配器分配并在写入后重写双链
          planned.push({ candidate, assignedShortId: null })
          continue
        }
        takenShortIds.add(candidate.shortId)
        planned.push({ candidate, assignedShortId: candidate.shortId })
      } else {
        planned.push({ candidate, assignedShortId: null })
      }
    }

    const insertedRows: Array<{
      id: string
      shortId: string
      title: string
      sourceRef: string
      content: string
      needsRewrite: boolean
    }> = []

    const actor = resolved.sourceKind === 'lore' ? 'import:lore' : 'import:kioku'
    const loreUriMap = new Map<string, { shortId: string; title: string }>()
    const loreSlugMap = new Map<string, { shortId: string; title: string } | null>()

    const buildEntryValues = (
      c: (typeof planned)[number]['candidate'],
      shortId: string,
      createdAt: Date,
      updatedAt: Date,
    ) => ({
      shortId,
      kind: c.kind,
      title: deriveEntryTitle(c.title, c.content, shortId),
      summary: c.summary,
      content: c.content,
      disclosure: c.disclosure,
      isPinned: c.kind === 'episode' ? false : c.isPinned,
      bootMode: c.kind === 'episode' ? ('none' as const) : c.bootMode,
      envs: c.envs,
      realms: c.realms,
      projects: c.projects,
      runtimes: c.runtimes,
      topics: c.topics,
      deviceKey: c.kind === 'episode' ? c.deviceKey : null,
      projectSlug: c.kind === 'episode' ? c.projectSlug : null,
      sessionId: c.kind === 'episode' ? c.sessionId : null,
      searchTags: buildSearchTags({
        shortId,
        topics: c.topics,
        envs: c.envs,
        realms: c.realms,
        projects: c.projects,
        runtimes: c.runtimes,
      }),
      validTo: c.validTo,
      verifiedAt: c.verifiedAt ?? updatedAt,
      lastChangeSummary: c.lastChangeSummary,
      version: 1,
      createdAt,
      updatedAt,
    })

    for (const item of planned) {
      const c = item.candidate
      const createdAt = c.createdAt ?? now
      const updatedAt = c.updatedAt ?? now

      if (item.assignedShortId) {
        const [row] = await tx
          .insert(entries)
          .values(buildEntryValues(c, item.assignedShortId, createdAt, updatedAt))
          .returning()
        insertedRows.push({
          id: row!.id,
          shortId: row!.shortId,
          title: row!.title,
          sourceRef: c.sourceRef,
          content: row!.content,
          needsRewrite: resolved.sourceKind === 'kioku',
        })
        createdEntries++
      } else {
        const { shortId, value: row } = await insertWithAllocatedShortId(tx, async (sp, sid) => {
          const [created] = await sp
            .insert(entries)
            .values(buildEntryValues(c, sid, createdAt, updatedAt))
            .returning()
          return created!
        })
        takenShortIds.add(shortId)
        if (c.shortId) {
          remap.set(c.shortId, shortId)
          reallocatedEntries++
        }
        if (resolved.sourceKind === 'lore' && c.sourceRef) {
          const refInfo = { shortId, title: row.title }
          loreUriMap.set(c.sourceRef.toLowerCase(), refInfo)
          const lastSeg = c.sourceRef
            .replace(/^[a-z]+:\/\//i, '')
            .split('/')
            .filter(Boolean)
            .at(-1)
          if (lastSeg) {
            const slugKey = lastSeg.toLowerCase()
            // 仅在批次内尾段唯一无歧义时映射，冲突标记为 null 避免静默指错目标
            loreSlugMap.set(slugKey, loreSlugMap.has(slugKey) ? null : refInfo)
          }
        }
        insertedRows.push({
          id: row.id,
          shortId,
          title: row.title,
          sourceRef: c.sourceRef,
          content: row.content,
          needsRewrite: resolved.sourceKind === 'kioku',
        })
        createdEntries++
      }
    }

    // 第二遍：如有重分配短 ID 或 Lore 内部路径引用，统一重写本批词条正文的双链，再写入出链与版本历史
    for (const inserted of insertedRows) {
      let finalContent = inserted.content
      if (inserted.needsRewrite && remap.size) {
        finalContent = rewriteWikiLinks(finalContent, remap)
      }
      if (resolved.sourceKind === 'lore' && (loreUriMap.size || loreSlugMap.size)) {
        finalContent = rewriteLoreReferences(
          finalContent,
          inserted.shortId,
          loreUriMap,
          loreSlugMap,
        )
      }
      if (finalContent !== inserted.content) {
        await tx.update(entries).set({ content: finalContent }).where(eq(entries.id, inserted.id))
      }
      await syncEntryLinks(tx, inserted.id, inserted.shortId, finalContent)
      const [fresh] = await tx.select().from(entries).where(eq(entries.id, inserted.id)).limit(1)
      if (fresh) {
        await tx.insert(entryEvents).values({
          entryId: fresh.id,
          eventType: 'create',
          actor,
          changeSummary:
            resolved.sourceKind === 'lore'
              ? t(locale, 'transfer.importedFromLore')
              : t(locale, 'transfer.importedFromKioku'),
          snapshot: {
            kind: fresh.kind,
            title: fresh.title,
            summary: fresh.summary,
            content: fresh.content,
            disclosure: fresh.disclosure,
            isPinned: fresh.isPinned,
            bootMode: fresh.bootMode,
            envs: fresh.envs,
            realms: fresh.realms,
            projects: fresh.projects,
            runtimes: fresh.runtimes,
            topics: fresh.topics,
            validTo: fresh.validTo ? fresh.validTo.toISOString() : null,
            verifiedAt: fresh.verifiedAt ? fresh.verifiedAt.toISOString() : null,
            version: fresh.version,
          },
          createdAt: now,
        })
      }
    }

    // 写入加密凭据（遇到已存在 slug 仅跳过、不覆盖）
    let createdCredentials = 0
    let skippedCredentials = 0

    if (wantsCredentials && masterKey) {
      if (!(await isCredentialsEnabled(tx))) {
        throw new MemoryError(403, t(locale, 'cred.featureDisabled'), CREDENTIALS_DISABLED_CODE)
      }
      const existingCreds = await tx.select({ slug: credentials.slug }).from(credentials)
      const takenSlugs = new Set(existingCreds.map((c) => c.slug))
      const { key, id: keyId } = encryptionKey(masterKey)

      for (const cred of resolved.credentials) {
        if (excludedCreds.has(cred.slug) || takenSlugs.has(cred.slug)) {
          skippedCredentials++
          continue
        }
        const id = randomUUID()
        const prepared = prepareCredentialWrite(
          {
            kind: cred.kind,
            primaryField: cred.primaryField,
            fieldMeta: cred.fieldMeta,
            value: cred.value,
            fields: cred.fields,
          },
          locale,
        )
        const sealed = encryptSecret(key, JSON.stringify(prepared.payload), credentialAad(id))
        await tx.insert(credentials).values({
          id,
          slug: cred.slug,
          label: cred.label,
          description: cred.description ?? null,
          kind: prepared.kind,
          primaryField: prepared.primaryField,
          fieldMeta: prepared.fieldMeta,
          uris: prepared.index.uris,
          username: prepared.index.username,
          tags: normalizeSlugList(cred.tags),
          allowedRealms: cred.allowedRealms ?? null,
          ciphertext: sealed.ciphertext,
          wrappedKey: sealed.wrappedKey,
          keyId,
          createdAt: now,
          updatedAt: now,
        })
        takenSlugs.add(cred.slug)
        createdCredentials++
      }
    }

    const summary: ImportApplyResponse = {
      createdEntries,
      reallocatedEntries,
      skippedEntries,
      createdCredentials,
      skippedCredentials,
    }
    const emitAudit = await onTx?.(tx, summary)
    return { summary, emit: emitAudit }
  })

  emit?.()

  if (outcome.createdEntries > 0) {
    void jobs?.enqueueBackfill()
  }

  return outcome
}
