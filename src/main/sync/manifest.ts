/**
 * Manifest build + tombstone helper.
 *
 * Ignore rules: built-in (`.git`, `node_modules`, `.wikiview`, dotfiles)
 * plus `.wikiviewignore` — gitignore syntax, parsed with the `ignore`
 * package. The ignore file itself is exempt from the dotfile rule and is
 * included in the manifest, so rules stay identical across devices.
 *
 * `.wikiview/` is excluded *except* for workspace content that must follow
 * the workspace across devices — `schema.json` (the document shape) and
 * `annotations/` (highlights + margin notes). Everything else under
 * `.wikiview/` is device-local (credentials, sync-state, conflicts, staging)
 * and stays out of the manifest. See `SYNCED_WIKIVIEW_PATHS`.
 *
 * Size caps: per-file `warnBytes` and `hardSkipBytes` (from SyncConfig or
 * defaults). Hard-skipped files are excluded from the manifest and reported
 * back to the caller via `SkippedFile[]`.
 */

import { promises as fs } from 'fs'
import { join, relative } from 'path'
import ignore, { type Ignore } from 'ignore'
import { toPosix } from '@shared/path'
import type { Manifest, ManifestEntry, SyncSizeLimits } from '@shared/types'
import { sha256File } from './hash'

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.wikiview', '.DS_Store'])
const WIKIVIEWIGNORE = '.wikiviewignore'
const SYNCED_DOTFILES = new Set([WIKIVIEWIGNORE, '.wvdb.json', '.wvschema.json'])

// Paths under the otherwise-local `.wikiview/` dir that *do* sync — they're
// workspace content, not device state. POSIX, root-relative. A path matches
// if it equals an entry or sits under one (so all of `annotations/` syncs).
const SYNCED_WIKIVIEW_PATHS = ['.wikiview/schema.json', '.wikiview/annotations']

function isSyncedWikiviewPath(relPosix: string): boolean {
  return SYNCED_WIKIVIEW_PATHS.some((p) => relPosix === p || relPosix.startsWith(p + '/'))
}

export const DEFAULT_SIZE_LIMITS: SyncSizeLimits = {
  warnBytes: 50 * 1024 * 1024,
  hardSkipBytes: 500 * 1024 * 1024
}

export interface SkippedFile {
  relPath: string
  size: number
  reason: 'hard-skip'
}

export interface LocalManifestResult {
  manifest: Manifest
  /** Files that exceeded `hardSkipBytes` and were omitted from the manifest. */
  skipped: SkippedFile[]
  /** Files above `warnBytes` but below the hard cap — still synced. */
  warned: SkippedFile[]
}

function isHidden(name: string): boolean {
  return name.startsWith('.')
}

/** Load and parse `.wikiviewignore` if present. */
async function loadIgnore(root: string): Promise<Ignore | null> {
  try {
    const raw = await fs.readFile(join(root, WIKIVIEWIGNORE), 'utf8')
    return ignore().add(raw)
  } catch {
    return null
  }
}

async function walk(root: string, dir: string, out: string[], ig: Ignore | null): Promise<void> {
  let dirents: import('fs').Dirent[]
  try {
    dirents = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const d of dirents) {
    const full = join(dir, d.name)
    const relPosix = toPosix(relative(root, full))
    // Workspace content under the otherwise-local `.wikiview/` (schema,
    // annotations) syncs; everything else there (credentials, sync-state,
    // conflicts, staging) stays local. This must be checked before the
    // dotfile/IGNORED_DIRS filters, which would otherwise drop `.wikiview`
    // and its contents wholesale.
    const isWikiviewContent = relPosix === '.wikiview' || relPosix.startsWith('.wikiview/')
    if (isWikiviewContent) {
      // The `.wikiview` dir itself: descend only to reach allow-listed paths.
      // Any deeper entry: include only if it's on (or under) the allow-list.
      if (relPosix !== '.wikiview' && !isSyncedWikiviewPath(relPosix)) continue
    } else {
      // Exempt wiki-view's own dotfiles (ignore rules, db views, schema) so
      // they sync — the rest of the dotfile namespace stays filtered.
      if (!SYNCED_DOTFILES.has(d.name) && isHidden(d.name)) continue
      if (IGNORED_DIRS.has(d.name)) continue
    }

    if (ig) {
      // `ignore` expects POSIX paths relative to the root. Directories want
      // a trailing slash for accurate matching of `foo/` patterns.
      const test = d.isDirectory() ? relPosix + '/' : relPosix
      if (ig.ignores(test)) continue
    }

    if (d.isDirectory()) await walk(root, full, out, ig)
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
  prev?: Manifest | null,
  sizeLimits?: SyncSizeLimits
): Promise<LocalManifestResult> {
  const limits = sizeLimits ?? DEFAULT_SIZE_LIMITS
  const ig = await loadIgnore(root)
  const files: string[] = []
  await walk(root, root, files, ig)

  const entries: Record<string, ManifestEntry> = {}
  const skipped: SkippedFile[] = []
  const warned: SkippedFile[] = []

  for (const absPath of files) {
    const relPath = toPosix(relative(root, absPath))
    const stat = await fs.stat(absPath)
    const size = stat.size
    const mtime = stat.mtime.toISOString()

    if (size >= limits.hardSkipBytes) {
      skipped.push({ relPath, size, reason: 'hard-skip' })
      continue
    }
    if (size >= limits.warnBytes) {
      warned.push({ relPath, size, reason: 'hard-skip' })
    }

    let hash: string | undefined
    const prior = prev?.entries[relPath]
    if (prior && !prior.deleted && prior.size === size && prior.mtime === mtime) {
      hash = prior.hash
    }
    if (!hash) {
      hash = await sha256File(absPath)
    }

    entries[relPath] = { hash, size, mtime }
  }

  return {
    manifest: {
      version: 1,
      workspaceId,
      updatedAt: new Date().toISOString(),
      updatedBy,
      entries
    },
    skipped,
    warned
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
