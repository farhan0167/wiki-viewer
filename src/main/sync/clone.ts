/**
 * Clone a remote workspace into an empty local directory. Implements the
 * "Open Workspace from Remote" entry point (Phase 4).
 *
 * Flow:
 *   1. Validate target is a directory and empty (or nonexistent — we'll create it).
 *   2. HEAD credentials + fetch manifest. Manifest must exist.
 *   3. Stream every non-tombstoned entry into the local target, verifying
 *      sha256 as bytes arrive. Bounded concurrency so large workspaces
 *      don't open 1000 sockets.
 *   4. Write `.wikiview/{workspace.json, sync.json, sync-state.json}`.
 *   5. Persist credentials into the workspace's safeStorage.
 *   6. Return the cloned workspace root. Caller opens it normally.
 */

import { promises as fs, createWriteStream } from 'fs'
import { createHash } from 'crypto'
import { dirname, join } from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import type { Manifest, SyncConfig, SyncRemote } from '@shared/types'
import { createS3Client } from './s3'
import { setCredentials } from './credentials'
import { ensureWikiviewDir, normalizePrefix, writeConfig } from './config'

export interface CloneArgs {
  remote: SyncRemote
  credentials: { accessKeyId: string; secretAccessKey: string }
  targetDir: string
}

export interface CloneProgress {
  (phase: 'manifest' | 'download', done: number, total: number): void
}

export async function cloneFromRemote(
  args: CloneArgs,
  progress?: CloneProgress
): Promise<{ workspacePath: string }> {
  const target = args.targetDir
  await assertTargetWritable(target)

  const remote = { ...args.remote, prefix: normalizePrefix(args.remote.prefix) }
  const s3 = createS3Client(remote, args.credentials)

  progress?.('manifest', 0, 1)
  const got = await s3.getObject(s3.manifestKey)
  if (!got) {
    throw new Error(
      `No manifest at ${remote.bucket}/${s3.manifestKey} — nothing to clone. Double-check the prefix.`
    )
  }
  const manifest = JSON.parse(got.body.toString('utf8')) as Manifest
  progress?.('manifest', 1, 1)

  const live = Object.entries(manifest.entries).filter(([, e]) => !e.deleted)
  const total = live.length
  let done = 0
  progress?.('download', 0, total)

  const CONCURRENCY = 8
  let cursor = 0
  const workers: Promise<void>[] = []
  let firstError: unknown = null

  for (let i = 0; i < Math.min(CONCURRENCY, live.length); i++) {
    workers.push(
      (async (): Promise<void> => {
        while (true) {
          const idx = cursor++
          if (idx >= live.length) return
          if (firstError) return
          const [relPath, entry] = live[idx]
          try {
            const destPath = join(target, relPath)
            await fs.mkdir(dirname(destPath), { recursive: true })
            await downloadAndVerify(s3, entry.hash, destPath)
            done++
            progress?.('download', done, total)
          } catch (err) {
            if (!firstError) firstError = err
            return
          }
        }
      })()
    )
  }
  await Promise.all(workers)
  if (firstError) throw firstError

  // Scaffold .wikiview/*. Reuse remote workspaceId so both devices converge.
  await ensureWikiviewDir(target)
  await fs.writeFile(
    join(target, '.wikiview', 'workspace.json'),
    JSON.stringify(
      { workspaceId: manifest.workspaceId, name: defaultName(remote) },
      null,
      2
    ),
    'utf8'
  )
  const config: SyncConfig = {
    enabled: true,
    interval: 'manual',
    remote
  }
  await writeConfig(target, config)
  await fs.writeFile(
    join(target, '.wikiview', 'sync-state.json'),
    JSON.stringify(manifest, null, 2),
    'utf8'
  )
  await setCredentials(target, args.credentials)

  return { workspacePath: target }
}

async function downloadAndVerify(
  s3: ReturnType<typeof createS3Client>,
  expectedHash: string,
  destPath: string
): Promise<void> {
  const res = await s3.raw.send(
    new GetObjectCommand({ Bucket: s3.remote.bucket, Key: s3.contentKey(expectedHash) })
  )
  const body = res.Body as unknown
  if (!body || typeof body !== 'object' || !(Symbol.asyncIterator in body)) {
    throw new Error(`Unexpected S3 body type for ${expectedHash}`)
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
  await pipeline(source, createWriteStream(destPath))
  const actual = hash.digest('hex')
  if (actual !== expectedHash) {
    await fs.rm(destPath, { force: true }).catch(() => {})
    throw new Error(
      `Hash mismatch cloning ${destPath}: expected ${expectedHash}, got ${actual}`
    )
  }
}

async function assertTargetWritable(target: string): Promise<void> {
  try {
    const stat = await fs.stat(target)
    if (!stat.isDirectory()) {
      throw new Error(`Target is not a directory: ${target}`)
    }
    const entries = await fs.readdir(target)
    // Allow the directory to contain a .DS_Store or similar noise, but not
    // anything user-visible. Err on the safe side — any non-dotfile blocks.
    const blocking = entries.filter((n) => !n.startsWith('.'))
    if (blocking.length > 0) {
      throw new Error(
        `Target directory is not empty: ${target} (remove contents or pick another)`
      )
    }
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException
    if (e.code === 'ENOENT') {
      await fs.mkdir(target, { recursive: true })
      return
    }
    throw err
  }
}

function defaultName(remote: SyncRemote): string {
  const trimmed = remote.prefix.replace(/\/+$/, '')
  if (trimmed) return trimmed
  return remote.bucket
}
