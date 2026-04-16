/**
 * Apply the pull side of a diff to the local filesystem. Downloads stream
 * into `.wikiview/staging/<tickId>/` with concurrent hashing; on verified
 * match they're renamed into place. LWW-loser and first-sync-divergence
 * artifacts land under `.wikiview/conflicts/<tickTs>/`.
 *
 * Every write (and every trash op) registers an expected hash in the
 * suppression map *before* touching disk, so the chokidar event it
 * generates is dropped by the watcher instead of being re-uploaded on the
 * next tick.
 */

import { promises as fs, createWriteStream } from 'fs'
import { createHash } from 'crypto'
import { basename, dirname, join } from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { randomUUID } from 'crypto'
import { shell } from 'electron'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import type { ManifestEntry } from '@shared/types'
import type { DiffOp } from './diff'
import type { S3Wrapper } from './s3'
import { setExpected } from './suppression'

export interface ApplyProgress {
  (phase: 'download', done: number, total: number, bytes?: number): void
}

export interface ApplyOutcome {
  downloaded: number
  deleted: number
  /** Relative paths touched — the caller uses this to kick indexer/tree refresh. */
  touchedAbsPaths: string[]
  /** Aggregate count of new conflicts surfaced this tick (sidecar + first-sync). */
  newConflicts: number
}

export async function applyPulls(
  root: string,
  s3: S3Wrapper,
  ops: DiffOp[],
  progress?: ApplyProgress
): Promise<ApplyOutcome> {
  const tickTs = new Date().toISOString().replace(/[:.]/g, '-')
  const stagingDir = join(root, '.wikiview', 'staging', randomUUID())
  const conflictDir = join(root, '.wikiview', 'conflicts', tickTs)

  const writes = ops.filter(
    (o): o is Extract<DiffOp, { kind: 'pull-write' }> => o.kind === 'pull-write'
  )
  const deletes = ops.filter(
    (o): o is Extract<DiffOp, { kind: 'pull-delete' }> => o.kind === 'pull-delete'
  )
  const divergences = ops.filter(
    (o): o is Extract<DiffOp, { kind: 'first-sync-divergence' }> =>
      o.kind === 'first-sync-divergence'
  )

  // Sort writes: identity-defining files first so bundles/databases never
  // observe a half-applied state where the index/marker is missing.
  writes.sort((a, b) => identityPriority(a.relPath) - identityPriority(b.relPath))

  const touched: string[] = []
  let newConflicts = 0

  const total = writes.length + divergences.length
  let done = 0
  let downloadedBytes = 0
  progress?.('download', done, total, downloadedBytes)

  await fs.mkdir(stagingDir, { recursive: true })

  try {
    // Phase: writes (download → verify → sidecar loser → rename into place).
    for (const op of writes) {
      const absTarget = join(root, op.relPath)
      // Save local loser (LWW) before overwriting.
      if (op.saveLocalLoser) {
        await saveLoserSidecar(conflictDir, root, op.relPath, op.entry, 'local')
        newConflicts++
      }

      const stagedPath = join(stagingDir, op.relPath)
      await fs.mkdir(dirname(stagedPath), { recursive: true })
      await downloadAndVerify(s3, op.entry, stagedPath)

      await fs.mkdir(dirname(absTarget), { recursive: true })
      setExpected(absTarget, op.entry.hash)
      await fs.rename(stagedPath, absTarget)
      touched.push(absTarget)
      downloadedBytes += op.entry.size
      done++
      progress?.('download', done, total, downloadedBytes)
    }

    // Phase: first-sync divergences. Save remote body under conflicts/, do
    // NOT touch local. These don't count toward downloaded stats.
    for (const op of divergences) {
      const sidecarPath = join(conflictDir, op.relPath)
      await fs.mkdir(dirname(sidecarPath), { recursive: true })
      await downloadAndVerify(s3, op.remoteEntry, sidecarPath)
      await writeConflictMeta(conflictDir, op.relPath, {
        relPath: op.relPath,
        reason: 'first-sync-divergence',
        remoteHash: op.remoteEntry.hash,
        localHash: op.localEntry.hash,
        mtime: op.remoteEntry.mtime,
        capturedAt: new Date().toISOString()
      })
      newConflicts++
      downloadedBytes += op.remoteEntry.size
      done++
      progress?.('download', done, total, downloadedBytes)
    }

    // Phase: deletes via system trash. Optionally preserve loser under conflicts/.
    for (const op of deletes) {
      const absTarget = join(root, op.relPath)
      if (op.saveLocalLoser) {
        await saveLoserSidecar(conflictDir, root, op.relPath, op.entry, 'local')
        newConflicts++
      }
      try {
        setExpected(absTarget, 'deleted')
        try {
          await shell.trashItem(absTarget)
        } catch {
          // shell.trashItem can fail in environments without a desktop trash
          // (e.g. WSL2). Fall back to permanent deletion.
          await fs.unlink(absTarget)
        }
        touched.push(absTarget)
      } catch {
        // File already gone locally — safe to ignore.
      }
    }
  } finally {
    // Best-effort staging cleanup. Leftover bytes after a crash are harmless
    // — the next tick re-derives state.
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
  }

  return {
    downloaded: writes.length,
    deleted: deletes.length,
    touchedAbsPaths: touched,
    newConflicts
  }
}

async function downloadAndVerify(
  s3: S3Wrapper,
  entry: ManifestEntry,
  destPath: string
): Promise<void> {
  const key = s3.contentKey(entry.hash)
  const res = await s3.raw.send(
    new GetObjectCommand({ Bucket: s3.remote.bucket, Key: key })
  )
  const body = res.Body as unknown
  if (!body || !isAsyncIterable(body)) {
    throw new Error(`Unexpected S3 body type for ${key}`)
  }

  const hash = createHash('sha256')
  const source = Readable.from(tap(body as AsyncIterable<Uint8Array>, (c) => hash.update(c)))
  await pipeline(source, createWriteStream(destPath))

  const actual = hash.digest('hex')
  if (actual !== entry.hash) {
    await fs.rm(destPath, { force: true }).catch(() => {})
    throw new Error(
      `Hash mismatch on download for ${destPath}: expected ${entry.hash}, got ${actual}`
    )
  }
}

async function* tap(
  stream: AsyncIterable<Uint8Array>,
  fn: (chunk: Buffer) => void
): AsyncGenerator<Buffer> {
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    fn(buf)
    yield buf
  }
}

function isAsyncIterable(x: unknown): x is AsyncIterable<unknown> {
  return typeof x === 'object' && x !== null && Symbol.asyncIterator in x
}

async function saveLoserSidecar(
  conflictDir: string,
  root: string,
  relPath: string,
  entry: ManifestEntry,
  side: 'local' | 'remote'
): Promise<void> {
  const srcPath = join(root, relPath)
  const dstPath = join(conflictDir, relPath)
  await fs.mkdir(dirname(dstPath), { recursive: true })
  try {
    await fs.copyFile(srcPath, dstPath)
  } catch {
    // Source missing — nothing to preserve.
    return
  }
  await writeConflictMeta(conflictDir, relPath, {
    relPath,
    reason: 'lww-loser',
    side,
    hash: entry.hash,
    mtime: entry.mtime,
    capturedAt: new Date().toISOString()
  })
}

async function writeConflictMeta(
  conflictDir: string,
  relPath: string,
  meta: Record<string, unknown>
): Promise<void> {
  const metaPath = join(conflictDir, relPath + '.conflict.json')
  await fs.mkdir(dirname(metaPath), { recursive: true })
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8')
}

function identityPriority(relPath: string): number {
  const base = basename(relPath)
  if (base === '.wvschema.json') return 0
  if (base === '.wvdb.json') return 1
  if (base === 'index.md') return 2
  return 3
}

/** Compute the authoritative next entries map from a diff result. Divergence
 *  paths are dropped (spec: "do not write a manifest entry this tick"). */
export function buildNextEntries(ops: DiffOp[]): Record<string, ManifestEntry> {
  const entries: Record<string, ManifestEntry> = {}
  for (const op of ops) {
    if (op.kind === 'first-sync-divergence') continue
    if (op.kind === 'pull-delete') continue // manifest entry is carried by the paired noop/push-tombstone
    entries[op.relPath] = op.entry
  }
  return entries
}
