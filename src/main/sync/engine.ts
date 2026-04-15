/**
 * Phase 1 sync engine: upload-only tick.
 *
 *   1. Fetch remote manifest (+ETag). 404 → empty manifest, first-ever push.
 *   2. Build local manifest (hash all files, reuse prev hashes via size+mtime).
 *   3. Derive the uploaded manifest: local entries + tombstones for paths
 *      the user deleted since last sync.
 *   4. Upload every body whose hash isn't already in remote (HEAD-skip).
 *   5. Conditional PUT the manifest (If-Match ETag, or If-None-Match: * on
 *      first push). On 412, abort cleanly — do not write sync-state.json.
 *   6. Write sync-state.json = the manifest we just uploaded.
 *
 * Downloads, three-way diff, conflict rows — all Phase 2.
 */

import { promises as fs } from 'fs'
import { hostname } from 'os'
import { join } from 'path'
import type { Manifest, SyncConfig, SyncResult } from '@shared/types'
import { readConfig, readSyncState, writeSyncState, getOrCreateWorkspaceId } from './config'
import { resolveCredentials } from './credentials'
import { buildLocalManifest, tombstonesForMissing } from './manifest'
import { createS3Client, isPreconditionFailed, type S3Wrapper } from './s3'

export interface TickProgress {
  (phase: 'manifest' | 'upload' | 'commit', done: number, total: number): void
}

export async function runUploadOnlyTick(
  root: string,
  progress?: TickProgress
): Promise<SyncResult> {
  const start = Date.now()

  const config = await readConfig(root)
  if (!config) throw new Error('Sync not configured')
  if (!config.enabled) throw new Error('Sync is disabled')

  const creds = await resolveCredentials(root)
  if (!creds) throw new Error('No credentials — set them in sync settings')

  const workspaceId = await getOrCreateWorkspaceId(root)
  const s3 = createS3Client(config.remote, creds)

  progress?.('manifest', 0, 1)
  const remote = await readRemoteManifest(s3)
  progress?.('manifest', 1, 1)

  const prev = await readSyncState(root)
  const local = await buildLocalManifest(root, workspaceId, hostname(), prev)

  // Phase 1 shortcut: the "uploaded" manifest is local + tombstones for
  // paths we lost since our last sync. We don't yet reconcile with remote
  // deletes/changes — that's Phase 2.
  const tombstones = tombstonesForMissing(local, prev)
  const toUpload: Manifest = {
    ...local,
    entries: { ...remote.manifest.entries, ...local.entries, ...tombstones }
  }
  // Make tombstones authoritative over any resurrected-by-other-device
  // entries in remote. (Narrow Phase 1 semantics; Phase 2's diff takes over.)
  for (const [path, entry] of Object.entries(tombstones)) {
    toUpload.entries[path] = entry
  }

  // Identify bodies needing upload: any hash in our local manifest that
  // isn't present remotely.
  const remoteHashes = new Set<string>()
  for (const entry of Object.values(remote.manifest.entries)) {
    if (!entry.deleted) remoteHashes.add(entry.hash)
  }
  const uploads = collectUploads(root, local, remoteHashes)

  let uploaded = 0
  let processed = 0
  progress?.('upload', 0, uploads.length)
  for (const u of uploads) {
    // Cheap HEAD — skips if another device already pushed the same bytes.
    const head = await s3.headObject(s3.contentKey(u.hash))
    if (!head.exists) {
      const body = await fs.readFile(u.absPath)
      await s3.putObject(s3.contentKey(u.hash), body)
      uploaded++
    }
    processed++
    progress?.('upload', processed, uploads.length)
  }

  // Commit manifest with conditional write.
  progress?.('commit', 0, 1)
  const body = Buffer.from(JSON.stringify(toUpload, null, 2), 'utf8')
  try {
    if (remote.etag) {
      await s3.putObject(s3.manifestKey, body, {
        contentType: 'application/json',
        ifMatch: remote.etag
      })
    } else {
      await s3.putObject(s3.manifestKey, body, {
        contentType: 'application/json',
        ifNoneMatch: '*'
      })
    }
  } catch (err) {
    if (isPreconditionFailed(err)) {
      throw new Error(
        'Another device committed during this sync. Try again — your local changes survive.'
      )
    }
    throw err
  }
  progress?.('commit', 1, 1)

  await writeSyncState(root, toUpload)

  const deleted = Object.keys(tombstones).filter(
    (k) => !prev?.entries[k]?.deleted
  ).length

  return { uploaded, downloaded: 0, deleted, durationMs: Date.now() - start }
}

async function readRemoteManifest(
  s3: S3Wrapper
): Promise<{ manifest: Manifest; etag: string | null }> {
  const got = await s3.getObject(s3.manifestKey)
  if (!got) {
    return {
      manifest: {
        version: 1,
        workspaceId: '',
        updatedAt: new Date(0).toISOString(),
        updatedBy: '',
        entries: {}
      },
      etag: null
    }
  }
  const manifest = JSON.parse(got.body.toString('utf8')) as Manifest
  return { manifest, etag: got.etag }
}

interface UploadTarget {
  absPath: string
  hash: string
}

function collectUploads(
  root: string,
  local: Manifest,
  remoteHashes: Set<string>
): UploadTarget[] {
  const seen = new Set<string>()
  const out: UploadTarget[] = []
  for (const [relPath, entry] of Object.entries(local.entries)) {
    if (entry.deleted) continue
    if (remoteHashes.has(entry.hash)) continue
    if (seen.has(entry.hash)) continue
    seen.add(entry.hash)
    out.push({ absPath: join(root, relPath), hash: entry.hash })
  }
  return out
}

// Test-connection helper: single cheap HEAD against the bucket's manifest
// key. Distinguishes auth errors (bad creds / wrong bucket) from "bucket
// exists but nothing synced yet" (which is a valid setup state).
export async function testConnection(
  config: SyncConfig,
  creds: { accessKeyId: string; secretAccessKey: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const s3 = createS3Client(config.remote, creds)
    await s3.headObject(s3.manifestKey)
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, error: msg }
  }
}
