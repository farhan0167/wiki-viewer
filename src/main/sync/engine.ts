/**
 * Phase 2 sync engine: bidirectional tick.
 *
 *   1. Fetch remote manifest (+ETag). 404 → empty manifest, first-ever push.
 *   2. Build local manifest (hash all files, reuse prev hashes via size+mtime).
 *   3. Read S = sync-state.json (last uploaded by this device).
 *   4. Three-way diff(L, R, S) → per-path ops.
 *   5. Apply pulls (downloads stream-hash-verify + atomic rename, tombstone
 *      trashes, conflict sidecars). Watcher is quiesced for the duration so
 *      tree rendering never observes a half-applied bundle/database.
 *   6. Apply pushes (body uploads under files/<hash>, HEAD-skip when already
 *      present). LWW "remote loser" bodies are downloaded to the conflicts
 *      sidecar first so no bytes are silently lost.
 *   7. Conditional PUT manifest (If-Match ETag, or If-None-Match: * on
 *      first push). On 412, abort cleanly — do not write sync-state.json.
 *   8. Write sync-state.json = the manifest we just uploaded.
 *   9. Resume watcher + emit one tree/index refresh for the whole batch.
 */

import { promises as fs } from 'fs'
import { hostname } from 'os'
import { join, dirname } from 'path'
import { createHash } from 'crypto'
import type { BrowserWindow } from 'electron'
import type { Manifest, ManifestEntry, SyncConfig, SyncResult } from '@shared/types'
import { readConfig, readSyncState, writeSyncState, getOrCreateWorkspaceId } from './config'
import { resolveCredentials } from './credentials'
import { buildLocalManifest } from './manifest'
import { createS3Client, isPreconditionFailed, type S3Wrapper } from './s3'
import { diff, type DiffOp } from './diff'
import { applyPulls, buildNextEntries } from './apply'
import { quiesceWorkspace, refreshNow } from '../watcher'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { createWriteStream } from 'fs'

export interface TickProgress {
  (
    phase: 'manifest' | 'download' | 'upload' | 'commit',
    done: number,
    total: number
  ): void
}

export async function runSyncTick(
  root: string,
  window: BrowserWindow | null,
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
  const { ops } = diff(local, remote.manifest, prev)

  const pullCount = ops.filter(
    (o) => o.kind === 'pull-write' || o.kind === 'pull-delete' || o.kind === 'first-sync-divergence'
  ).length
  const pushUploads = ops.filter(
    (o): o is Extract<DiffOp, { kind: 'push-upload' }> => o.kind === 'push-upload'
  )

  const release = quiesceWorkspace(root)
  let pullOutcome: Awaited<ReturnType<typeof applyPulls>> | null = null
  let uploaded = 0
  try {
    if (pullCount > 0) {
      pullOutcome = await applyPulls(root, s3, ops, (phase, done, total) => {
        progress?.(phase, done, total)
      })
    }

    progress?.('upload', 0, pushUploads.length)
    let processed = 0
    const seenHashes = new Set<string>()
    for (const op of pushUploads) {
      // LWW: download remote-loser body to conflicts sidecar before we
      // overwrite the remote manifest away from it. Bodies are content-
      // addressed and immutable, so this is safe to do even after upload.
      if (op.saveRemoteLoser) {
        await saveRemoteLoserSidecar(root, s3, op.relPath, op.saveRemoteLoser)
      }

      if (!seenHashes.has(op.entry.hash)) {
        seenHashes.add(op.entry.hash)
        const head = await s3.headObject(s3.contentKey(op.entry.hash))
        if (!head.exists) {
          const body = await fs.readFile(join(root, op.relPath))
          await s3.putObject(s3.contentKey(op.entry.hash), body)
          uploaded++
        }
      }
      processed++
      progress?.('upload', processed, pushUploads.length)
    }

    // Commit new manifest.
    progress?.('commit', 0, 1)
    const entries = buildNextEntries(ops)
    // Carry first-sync-divergence paths forward from remote unchanged — the
    // spec: "Do not write a manifest entry for <path> this tick".
    for (const op of ops) {
      if (op.kind === 'first-sync-divergence') {
        entries[op.relPath] = op.remoteEntry
      }
    }
    const toUpload: Manifest = {
      version: 1,
      workspaceId,
      updatedAt: new Date().toISOString(),
      updatedBy: hostname(),
      entries
    }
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
  } finally {
    release()
    // One refresh for the whole batch — spec §Watcher interaction.
    if (pullOutcome && pullOutcome.touchedAbsPaths.length > 0) {
      await refreshNow(
        root,
        window,
        pullOutcome.touchedAbsPaths.map((p) => ({ path: p, removed: false }))
      )
    }
  }

  const deleted = ops.filter(
    (o) => o.kind === 'push-tombstone' || o.kind === 'pull-delete'
  ).length

  return {
    uploaded,
    downloaded: pullOutcome?.downloaded ?? 0,
    deleted,
    durationMs: Date.now() - start
  }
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

async function saveRemoteLoserSidecar(
  root: string,
  s3: S3Wrapper,
  relPath: string,
  entry: ManifestEntry
): Promise<void> {
  const tickTs = new Date().toISOString().replace(/[:.]/g, '-')
  const dest = join(root, '.wikiview', 'conflicts', tickTs, relPath)
  await fs.mkdir(dirname(dest), { recursive: true })

  const res = await s3.raw.send(
    new GetObjectCommand({ Bucket: s3.remote.bucket, Key: s3.contentKey(entry.hash) })
  )
  const body = res.Body as unknown
  if (!body || typeof body !== 'object' || !(Symbol.asyncIterator in body)) {
    throw new Error('Unexpected S3 body type while saving remote loser')
  }

  const hash = createHash('sha256')
  const source = Readable.from(
    (async function* (): AsyncGenerator<Buffer> {
      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        hash.update(buf)
        yield buf
      }
    })()
  )
  await pipeline(source, createWriteStream(dest))
  if (hash.digest('hex') !== entry.hash) {
    throw new Error(`Hash mismatch while saving remote loser for ${relPath}`)
  }
  const metaPath = dest + '.conflict.json'
  await fs.writeFile(
    metaPath,
    JSON.stringify(
      {
        relPath,
        reason: 'lww-loser',
        side: 'remote',
        hash: entry.hash,
        mtime: entry.mtime,
        capturedAt: new Date().toISOString()
      },
      null,
      2
    ),
    'utf8'
  )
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

// Back-compat export — Phase 1 callers used this name.
export const runUploadOnlyTick = runSyncTick
