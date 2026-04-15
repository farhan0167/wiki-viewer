/**
 * Per-workspace sync config + workspace UUID, both under `.wikiview/`.
 *
 *   .wikiview/workspace.json  — { workspaceId: UUID }. Generated on demand.
 *   .wikiview/sync.json       — SyncConfig (enabled/interval/remote).
 *   .wikiview/sync-state.json — Manifest last uploaded by this device.
 *
 * `.wikiview/` is already excluded from tree + indexer by convention so these
 * files are invisible to the user and never synced.
 */

import { promises as fs } from 'fs'
import { basename, join } from 'path'
import { randomUUID } from 'crypto'
import type { Manifest, SyncConfig } from '@shared/types'

function wikiviewDir(root: string): string {
  return join(root, '.wikiview')
}

export async function ensureWikiviewDir(root: string): Promise<void> {
  await fs.mkdir(wikiviewDir(root), { recursive: true })
}

// ─── workspace.json (UUID + display name) ───

export interface WorkspaceMeta {
  workspaceId: string
  name: string
}

function metaPath(root: string): string {
  return join(wikiviewDir(root), 'workspace.json')
}

/**
 * Load or initialize `.wikiview/workspace.json`. Returns the meta along with
 * `isNew = true` when the file didn't exist or was missing required fields —
 * the caller (renderer) uses this to trigger a "name your project" prompt.
 */
export async function loadOrInitWorkspaceMeta(
  root: string
): Promise<{ meta: WorkspaceMeta; isNew: boolean }> {
  try {
    const raw = await fs.readFile(metaPath(root), 'utf8')
    const parsed = JSON.parse(raw) as Partial<WorkspaceMeta>
    if (parsed.workspaceId && typeof parsed.name === 'string' && parsed.name.trim()) {
      return { meta: { workspaceId: parsed.workspaceId, name: parsed.name }, isNew: false }
    }
    // Legacy file (UUID but no name, or missing UUID): fill in and flag as new
    // so the renderer still prompts the first time.
    const workspaceId = parsed.workspaceId ?? randomUUID()
    const name = parsed.name && parsed.name.trim() ? parsed.name : basename(root)
    const meta = { workspaceId, name }
    await writeMeta(root, meta)
    return { meta, isNew: true }
  } catch {
    const meta: WorkspaceMeta = { workspaceId: randomUUID(), name: basename(root) }
    await writeMeta(root, meta)
    return { meta, isNew: true }
  }
}

async function writeMeta(root: string, meta: WorkspaceMeta): Promise<void> {
  await ensureWikiviewDir(root)
  await fs.writeFile(metaPath(root), JSON.stringify(meta, null, 2), 'utf8')
}

export async function setWorkspaceName(root: string, name: string): Promise<WorkspaceMeta> {
  const clean = name.trim()
  if (!clean) throw new Error('Project name cannot be empty')
  const { meta } = await loadOrInitWorkspaceMeta(root)
  const next: WorkspaceMeta = { ...meta, name: clean }
  await writeMeta(root, next)
  return next
}

/** Back-compat for engine.ts — returns just the UUID. */
export async function getOrCreateWorkspaceId(root: string): Promise<string> {
  const { meta } = await loadOrInitWorkspaceMeta(root)
  return meta.workspaceId
}

// ─── sync.json ───

function normalizeConfig(input: unknown): SyncConfig | null {
  if (!input || typeof input !== 'object') return null
  const o = input as Partial<SyncConfig>
  if (!o.remote || typeof o.remote !== 'object') return null
  const r = o.remote
  if (r.provider !== 's3') return null
  if (!r.bucket || !r.region || !r.endpoint) return null
  const interval = o.interval ?? 'manual'
  const out: SyncConfig = {
    enabled: Boolean(o.enabled),
    interval,
    remote: {
      provider: 's3',
      endpoint: r.endpoint,
      region: r.region,
      bucket: r.bucket,
      prefix: r.prefix ?? ''
    }
  }
  if (
    o.sizeLimits &&
    typeof o.sizeLimits.warnBytes === 'number' &&
    typeof o.sizeLimits.hardSkipBytes === 'number'
  ) {
    out.sizeLimits = {
      warnBytes: Math.max(0, o.sizeLimits.warnBytes),
      hardSkipBytes: Math.max(0, o.sizeLimits.hardSkipBytes)
    }
  }
  if (typeof o.deviceName === 'string' && o.deviceName.trim()) {
    out.deviceName = o.deviceName.trim()
  }
  return out
}

export async function readConfig(root: string): Promise<SyncConfig | null> {
  const path = join(wikiviewDir(root), 'sync.json')
  try {
    const raw = await fs.readFile(path, 'utf8')
    return normalizeConfig(JSON.parse(raw))
  } catch {
    return null
  }
}

export async function writeConfig(root: string, config: SyncConfig): Promise<void> {
  const clean = normalizeConfig(config)
  if (!clean) throw new Error('Invalid sync config')
  await ensureWikiviewDir(root)
  const path = join(wikiviewDir(root), 'sync.json')
  await fs.writeFile(path, JSON.stringify(clean, null, 2), 'utf8')
}

// ─── sync-state.json ───

export async function readSyncState(root: string): Promise<Manifest | null> {
  const path = join(wikiviewDir(root), 'sync-state.json')
  try {
    const raw = await fs.readFile(path, 'utf8')
    return JSON.parse(raw) as Manifest
  } catch {
    return null
  }
}

export async function writeSyncState(root: string, manifest: Manifest): Promise<void> {
  await ensureWikiviewDir(root)
  const path = join(wikiviewDir(root), 'sync-state.json')
  await fs.writeFile(path, JSON.stringify(manifest, null, 2), 'utf8')
}

/** Normalize a user-supplied S3 prefix: strip leading slash, ensure trailing slash, or empty. */
export function normalizePrefix(prefix: string): string {
  let p = prefix.trim()
  if (!p) return ''
  while (p.startsWith('/')) p = p.slice(1)
  if (!p.endsWith('/')) p = p + '/'
  return p
}
