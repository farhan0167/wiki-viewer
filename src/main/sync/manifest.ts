/**
 * Manifest build + three-way diff (diff lands in Phase 2; Phase 1 only needs
 * `buildLocalManifest`).
 *
 * Ignore rules match [workspace.ts](../workspace.ts) + indexer: `.git`,
 * `node_modules`, `.wikiview`, dotfiles. `.wikiviewignore` is deferred to
 * Phase 5 per the spec.
 */

import { promises as fs } from 'fs'
import { join, relative } from 'path'
import { toPosix } from '@shared/path'
import type { Manifest, ManifestEntry } from '@shared/types'
import { sha256File } from './hash'

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.wikiview', '.DS_Store'])

function isHidden(name: string): boolean {
  return name.startsWith('.')
}

async function walk(dir: string, out: string[]): Promise<void> {
  let dirents: import('fs').Dirent[]
  try {
    dirents = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const d of dirents) {
    if (isHidden(d.name)) continue
    if (IGNORED_DIRS.has(d.name)) continue
    const full = join(dir, d.name)
    if (d.isDirectory()) await walk(full, out)
    else if (d.isFile()) out.push(full)
  }
}

/**
 * Build a manifest of every tracked file in the workspace.
 *
 * @param prev  Optional previous sync-state. When a path's `(size, mtime)`
 *              matches, we reuse its hash — hashing a 10k-file workspace is
 *              the hot path.
 */
export async function buildLocalManifest(
  root: string,
  workspaceId: string,
  updatedBy: string,
  prev?: Manifest | null
): Promise<Manifest> {
  const files: string[] = []
  await walk(root, files)

  const entries: Record<string, ManifestEntry> = {}

  for (const absPath of files) {
    const relPath = toPosix(relative(root, absPath))
    const stat = await fs.stat(absPath)
    const size = stat.size
    const mtime = stat.mtime.toISOString()

    let hash: string | undefined
    const prior = prev?.entries[relPath]
    if (
      prior &&
      !prior.deleted &&
      prior.size === size &&
      prior.mtime === mtime
    ) {
      hash = prior.hash
    }
    if (!hash) {
      hash = await sha256File(absPath)
    }

    entries[relPath] = { hash, size, mtime }
  }

  return {
    version: 1,
    workspaceId,
    updatedAt: new Date().toISOString(),
    updatedBy,
    entries
  }
}

/**
 * Walk `prev` entries for paths that no longer exist locally — produces
 * tombstones. Used by the upload-only tick to mark deletes without being
 * able to see a remote manifest yet.
 */
export function tombstonesForMissing(
  local: Manifest,
  prev: Manifest | null
): Record<string, ManifestEntry> {
  if (!prev) return {}
  const out: Record<string, ManifestEntry> = {}
  const now = new Date().toISOString()
  for (const [relPath, entry] of Object.entries(prev.entries)) {
    if (entry.deleted) {
      // Preserve existing tombstones (they'll be GC'd elsewhere).
      out[relPath] = entry
      continue
    }
    if (!local.entries[relPath]) {
      out[relPath] = {
        hash: entry.hash,
        size: entry.size,
        mtime: entry.mtime,
        deleted: true,
        deletedAt: now
      }
    }
  }
  return out
}
