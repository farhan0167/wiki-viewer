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
import type {
  Manifest,
  ManifestEntry,
  SyncConfig,
  SyncGcResult,
  SyncResult
} from '@shared/types'
import { readConfig, readSyncState, writeSyncState, getOrCreateWorkspaceId } from './config'
import { resolveCredentials } from './credentials'
import { buildLocalManifest } from './manifest'
import { createS3Client, isPreconditionFailed, type S3Wrapper } from './s3'
import { ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3'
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
    total: number,
    bytes?: number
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

  assertNoCaseCollisions(remote.manifest)

  const prev = await readSyncState(root)
  const updatedBy = config.deviceName?.trim() || hostname()
  const localResult = await buildLocalManifest(
    root,
    workspaceId,
    updatedBy,
    prev,
    config.sizeLimits
  )
  const local = localResult.manifest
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

    progress?.('upload', 0, pushUploads.length, 0)
    let processed = 0
    let uploadedBytes = 0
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
          uploadedBytes += body.byteLength
        }
      }
      processed++
      progress?.('upload', processed, pushUploads.length, uploadedBytes)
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
      updatedBy,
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
    durationMs: Date.now() - start,
    skipped: localResult.skipped.length
      ? localResult.skipped.map((s) => ({ relPath: s.relPath, size: s.size }))
      : undefined,
    warned: localResult.warned.length
      ? localResult.warned.map((s) => ({ relPath: s.relPath, size: s.size }))
      : undefined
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

/**
 * Push local as authoritative: upload every local body, tombstone any
 * non-tombstoned remote-only paths, PUT manifest conditional on the current
 * ETag, then write sync-state = the new manifest. Used by the "Replace
 * remote with local" branch of the enable-on-existing modal.
 */
export async function runReplaceRemoteTick(
  root: string,
  window: BrowserWindow | null,
  progress?: TickProgress
): Promise<SyncResult> {
  const start = Date.now()
  const config = await readConfig(root)
  if (!config) throw new Error('Sync not configured')
  const creds = await resolveCredentials(root)
  if (!creds) throw new Error('No credentials — set them in sync settings')

  const workspaceId = await getOrCreateWorkspaceId(root)
  const s3 = createS3Client(config.remote, creds)

  progress?.('manifest', 0, 1)
  const remote = await readRemoteManifest(s3)
  progress?.('manifest', 1, 1)

  const updatedBy = config.deviceName?.trim() || hostname()
  const localResult = await buildLocalManifest(
    root,
    workspaceId,
    updatedBy,
    null,
    config.sizeLimits
  )
  const local = localResult.manifest
  const localPaths = new Set(Object.keys(local.entries))

  const entries: Record<string, ManifestEntry> = { ...local.entries }
  // Tombstone remote-only non-tombstoned paths so other devices delete them.
  for (const [relPath, entry] of Object.entries(remote.manifest.entries)) {
    if (entry.deleted) continue
    if (localPaths.has(relPath)) continue
    entries[relPath] = {
      hash: entry.hash,
      size: entry.size,
      mtime: entry.mtime,
      deleted: true,
      deletedAt: new Date().toISOString()
    }
  }

  // Upload all local bodies (HEAD-skip if already present).
  const localList = Object.entries(local.entries)
  progress?.('upload', 0, localList.length, 0)
  let uploaded = 0
  let uploadedBytes = 0
  let processed = 0
  const seenHashes = new Set<string>()
  for (const [relPath, entry] of localList) {
    if (!seenHashes.has(entry.hash)) {
      seenHashes.add(entry.hash)
      const head = await s3.headObject(s3.contentKey(entry.hash))
      if (!head.exists) {
        const body = await fs.readFile(join(root, relPath))
        await s3.putObject(s3.contentKey(entry.hash), body)
        uploaded++
        uploadedBytes += body.byteLength
      }
    }
    processed++
    progress?.('upload', processed, localList.length, uploadedBytes)
  }

  progress?.('commit', 0, 1)
  const toUpload: Manifest = {
    version: 1,
    workspaceId,
    updatedAt: new Date().toISOString(),
    updatedBy,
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
        'Another device committed during this replace. Try again — your local files survive.'
      )
    }
    throw err
  }
  progress?.('commit', 1, 1)

  await writeSyncState(root, toUpload)
  // Not strictly necessary (no pulls), but keeps the window refresh-consistent.
  void window

  const deleted = Object.values(entries).filter((e) => e.deleted).length
  return {
    uploaded,
    downloaded: 0,
    deleted,
    durationMs: Date.now() - start,
    skipped: localResult.skipped.length
      ? localResult.skipped.map((s) => ({ relPath: s.relPath, size: s.size }))
      : undefined,
    warned: localResult.warned.length
      ? localResult.warned.map((s) => ({ relPath: s.relPath, size: s.size }))
      : undefined
  }
}

/**
 * Orphan GC: list every object under `prefix/files/`, compute the set
 * referenced by the current remote manifest (including tombstones — their
 * bodies are still in play until explicitly collected), and delete anything
 * listed-but-unreferenced *and* older than the safety window.
 *
 * The safety window guards against a race where another device has just
 * uploaded a new hash but hasn't yet committed the manifest referencing it.
 * Defaults to 7 days, which is comfortably longer than any realistic tick.
 */
export async function runOrphanGc(
  root: string,
  opts: { safetyWindowDays?: number } = {}
): Promise<SyncGcResult> {
  const start = Date.now()
  const safetyWindowDays = opts.safetyWindowDays ?? 7
  const cutoff = Date.now() - safetyWindowDays * 24 * 60 * 60 * 1000

  const config = await readConfig(root)
  if (!config) throw new Error('Sync not configured')
  const creds = await resolveCredentials(root)
  if (!creds) throw new Error('No credentials — set them in sync settings')

  const s3 = createS3Client(config.remote, creds)
  const remote = await readRemoteManifest(s3)
  if (!remote.etag) {
    throw new Error('Remote has no manifest; refusing to GC an unknown prefix')
  }

  // Every hash the manifest mentions — active AND tombstoned. Tombstoned
  // entries still reference a body (we want to keep it findable for a
  // while in case someone undeletes locally before the GC runs).
  const referenced = new Set<string>()
  for (const entry of Object.values(remote.manifest.entries)) {
    referenced.add(entry.hash)
  }

  const filesPrefix = `${config.remote.prefix ?? ''}files/`
  let scanned = 0
  let deleted = 0
  let tooYoung = 0
  let continuationToken: string | undefined

  const orphansToDelete: string[] = []

  do {
    const resp = await s3.raw.send(
      new ListObjectsV2Command({
        Bucket: config.remote.bucket,
        Prefix: filesPrefix,
        ContinuationToken: continuationToken
      })
    )
    for (const obj of resp.Contents ?? []) {
      if (!obj.Key) continue
      scanned++
      const hash = obj.Key.slice(filesPrefix.length)
      if (!hash || referenced.has(hash)) continue
      // Orphan candidate.
      const modifiedMs = obj.LastModified ? obj.LastModified.getTime() : Date.now()
      if (modifiedMs > cutoff) {
        tooYoung++
        continue
      }
      orphansToDelete.push(obj.Key)
    }
    continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined
  } while (continuationToken)

  // Batch deletes, 1000 keys per request (S3 hard limit).
  for (let i = 0; i < orphansToDelete.length; i += 1000) {
    const batch = orphansToDelete.slice(i, i + 1000)
    const resp = await s3.raw.send(
      new DeleteObjectsCommand({
        Bucket: config.remote.bucket,
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true }
      })
    )
    deleted += batch.length - (resp.Errors?.length ?? 0)
  }

  return {
    scanned,
    referenced: referenced.size,
    deleted,
    tooYoung,
    durationMs: Date.now() - start
  }
}

/**
 * Probe remote state for the enable-on-existing modal. Returns whether a
 * manifest exists, how many non-tombstoned entries it has, and whether the
 * local device has a sync-state.json (i.e. has synced with this bucket
 * before). Cheap enough to call on settings-save.
 */
export async function probeFirstSync(
  root: string
): Promise<{ hasLocalState: boolean; remoteExists: boolean; remoteEntryCount: number }> {
  const config = await readConfig(root)
  if (!config) {
    return { hasLocalState: false, remoteExists: false, remoteEntryCount: 0 }
  }
  const creds = await resolveCredentials(root)
  if (!creds) {
    return { hasLocalState: false, remoteExists: false, remoteEntryCount: 0 }
  }
  const hasLocalState = (await readSyncState(root)) !== null
  const s3 = createS3Client(config.remote, creds)
  try {
    const remote = await readRemoteManifest(s3)
    const hasManifest = remote.etag !== null
    const entryCount = Object.values(remote.manifest.entries).filter(
      (e) => !e.deleted
    ).length
    return { hasLocalState, remoteExists: hasManifest, remoteEntryCount: entryCount }
  } catch {
    return { hasLocalState, remoteExists: false, remoteEntryCount: 0 }
  }
}

/**
 * Abort with a clear error when the remote manifest has two non-tombstoned
 * paths that differ only in case. Case-insensitive filesystems (Windows,
 * default macOS) can't represent them without collision. We abort in all
 * cases — a manifest with collisions is a bug from the source device that
 * needs renaming before it can fan out.
 */
function assertNoCaseCollisions(manifest: Manifest): void {
  const seen = new Map<string, string>()
  for (const [relPath, entry] of Object.entries(manifest.entries)) {
    if (entry.deleted) continue
    const lower = relPath.toLowerCase()
    const prior = seen.get(lower)
    if (prior !== undefined && prior !== relPath) {
      throw new Error(
        `Remote manifest has case-colliding paths: "${prior}" and "${relPath}". ` +
          'Rename one of them on the source device before syncing.'
      )
    }
    seen.set(lower, relPath)
  }
}
