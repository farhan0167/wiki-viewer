/**
 * Enumerate and manage conflict-artifact batches under
 * `.wikiview/conflicts/<ts>/`. Produced by the engine + apply layer when
 * LWW picks a loser or when first-sync sees hash divergence. Each "entry"
 * has a sibling `.conflict.json` with metadata.
 */

import { promises as fs } from 'fs'
import { join, relative, sep } from 'path'
import { shell } from 'electron'
import type { SyncConflictBatch } from '@shared/types'
import { toPosix } from '@shared/path'

function conflictsRoot(root: string): string {
  return join(root, '.wikiview', 'conflicts')
}

export async function listConflicts(root: string): Promise<SyncConflictBatch[]> {
  const base = conflictsRoot(root)
  let batchDirs: string[]
  try {
    batchDirs = await fs.readdir(base)
  } catch {
    return []
  }

  const batches: SyncConflictBatch[] = []
  for (const ts of batchDirs) {
    const batchPath = join(base, ts)
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      stat = await fs.stat(batchPath)
    } catch {
      continue
    }
    if (!stat.isDirectory()) continue

    const metaPaths = await walkForMetaFiles(batchPath)
    const entries: SyncConflictBatch['entries'] = []
    for (const metaPath of metaPaths) {
      const absBody = metaPath.replace(/\.conflict\.json$/, '')
      let meta: Record<string, unknown> = {}
      try {
        meta = JSON.parse(await fs.readFile(metaPath, 'utf8'))
      } catch {
        // Keep the entry even if the sidecar is corrupt — the body on disk
        // is still the user-visible artifact.
      }
      const relFromBatch = toPosix(relative(batchPath, absBody))
      entries.push({
        relPath: typeof meta.relPath === 'string' ? meta.relPath : relFromBatch,
        absPath: absBody,
        reason: typeof meta.reason === 'string' ? meta.reason : undefined,
        side:
          meta.side === 'local' || meta.side === 'remote'
            ? (meta.side as 'local' | 'remote')
            : undefined,
        hash: typeof meta.hash === 'string' ? meta.hash : undefined,
        mtime: typeof meta.mtime === 'string' ? meta.mtime : undefined,
        capturedAt: typeof meta.capturedAt === 'string' ? meta.capturedAt : undefined
      })
    }
    batches.push({ ts, path: batchPath, entries })
  }

  batches.sort((a, b) => (a.ts < b.ts ? 1 : -1))
  return batches
}

async function walkForMetaFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()!
    let names: string[]
    try {
      names = await fs.readdir(current)
    } catch {
      continue
    }
    for (const name of names) {
      const full = join(current, name)
      let st: Awaited<ReturnType<typeof fs.stat>>
      try {
        st = await fs.stat(full)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        stack.push(full)
      } else if (name.endsWith('.conflict.json')) {
        out.push(full)
      }
    }
  }
  return out
}

export async function deleteConflictBatch(root: string, ts: string): Promise<void> {
  if (!ts || ts.includes('/') || ts.includes('\\') || ts.includes('..')) {
    throw new Error(`Invalid conflict batch id: ${ts}`)
  }
  const target = join(conflictsRoot(root), ts)
  // Path-safety: must sit directly under .wikiview/conflicts/.
  const rel = relative(conflictsRoot(root), target)
  if (rel.startsWith('..') || rel.includes(sep)) {
    throw new Error(`Refusing to delete outside conflicts dir: ${target}`)
  }
  try {
    await shell.trashItem(target)
  } catch {
    await fs.rm(target, { recursive: true, force: true })
  }
}
