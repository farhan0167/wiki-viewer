import { promises as fs } from 'fs'
import { basename, extname, join, relative, resolve } from 'path'
import { app } from 'electron'
import matter from 'gray-matter'
import {
  getWikiviewRole,
  BUNDLE_INDEX_ROLE,
  type AssetEntry,
  type BundleEntry,
  type DatabaseEntry,
  type DocumentEntry,
  type Entry,
  type FolderEntry
} from '@shared/types'
import { toPosix } from '@shared/path'
import { isViewFile, peekViewMeta, VIEW_FILE_NAME } from './views'

/** Directories we never descend into. */
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.wikiview', '.DS_Store'])

function isHidden(name: string): boolean {
  return name.startsWith('.')
}

function displayNameForDocument(fileName: string): string {
  return fileName.endsWith('.md') ? fileName.slice(0, -3) : fileName
}

/** Sort: folders, then databases, then bundles, then documents, then assets. */
const KIND_ORDER: Record<Entry['kind'], number> = {
  folder: 0,
  database: 1,
  bundle: 2,
  document: 3,
  asset: 4
}

function compareEntries(a: Entry, b: Entry): number {
  const byKind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
  if (byKind !== 0) return byKind
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
}

/** Read just the frontmatter of a markdown file; returns {} on any failure. */
async function readFrontmatterFast(absPath: string): Promise<Record<string, unknown>> {
  try {
    const raw = await fs.readFile(absPath, 'utf8')
    const parsed = matter(raw)
    return (parsed.data ?? {}) as Record<string, unknown>
  } catch {
    return {}
  }
}

/**
 * Walk `dir` and build Entry children.
 *
 * For each directory we decide its kind by inspecting what's inside:
 *   - contains a `.wvdb.json` → database
 *   - has a direct-child `.md` with `wikiview.role: index` → bundle
 *   - otherwise plain folder
 *
 * Database wins if both markers are present.
 */
async function walkChildren(dir: string, root: string): Promise<Entry[]> {
  let dirents: import('fs').Dirent[]
  try {
    dirents = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }

  const out: Entry[] = []

  for (const dirent of dirents) {
    const name = dirent.name
    if (isHidden(name)) continue
    if (IGNORED_DIRS.has(name)) continue

    const absPath = toPosix(join(dir, name))
    const relPath = toPosix(relative(root, absPath))

    if (dirent.isDirectory()) {
      const child = await classifyDirectory(absPath, relPath, name, root)
      out.push(child)
    } else if (dirent.isFile()) {
      if (name.toLowerCase().endsWith('.md')) {
        const doc: DocumentEntry = {
          kind: 'document',
          path: absPath,
          relPath,
          name: displayNameForDocument(name)
        }
        out.push(doc)
      } else if (isViewFile(name)) {
        // `.wvdb.json` files are markers for their parent directory — not their own entry.
        // They will have been consumed by the classifyDirectory call for this dir's parent.
        continue
      } else {
        const asset: AssetEntry = {
          kind: 'asset',
          path: absPath,
          relPath,
          name,
          ext: extname(name).slice(1).toLowerCase()
        }
        out.push(asset)
      }
    }
  }

  return out.sort(compareEntries)
}

/** Classify a directory as folder/bundle/database and build its Entry. */
async function classifyDirectory(
  absPath: string,
  relPath: string,
  name: string,
  root: string
): Promise<Entry> {
  // List direct children once so we can both look for markers and build the subtree.
  let entries: import('fs').Dirent[]
  try {
    entries = await fs.readdir(absPath, { withFileTypes: true })
  } catch {
    return {
      kind: 'folder',
      path: absPath,
      relPath,
      name,
      children: []
    }
  }

  // Database marker: a `.wvdb.json` directly in this directory.
  const viewFileDirent = entries.find((d) => d.isFile() && isViewFile(d.name))
  const viewPath = viewFileDirent ? toPosix(join(absPath, viewFileDirent.name)) : null

  // Bundle marker: any direct-child `.md` with `wikiview.role: index` in frontmatter.
  // (Only checked if the directory isn't already a database — database wins.)
  let bundleIndexPath: string | null = null
  if (!viewPath) {
    const mdChildren = entries
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const child of mdChildren) {
      const childPath = toPosix(join(absPath, child.name))
      const fm = await readFrontmatterFast(childPath)
      if (getWikiviewRole(fm) === BUNDLE_INDEX_ROLE) {
        bundleIndexPath = childPath
        break
      }
    }
  }

  const children = await walkChildren(absPath, root)

  if (viewPath) {
    const meta = await peekViewMeta(viewPath)
    const db: DatabaseEntry = {
      kind: 'database',
      path: absPath,
      relPath,
      name,
      viewPath,
      viewKind: meta.kind,
      ...(meta.schema ? { schema: meta.schema } : {}),
      children
    }
    return db
  }

  if (bundleIndexPath) {
    // Strip the index doc from children — it's represented by the bundle node itself.
    const filtered = children.filter((c) => c.path !== bundleIndexPath)
    const bundle: BundleEntry = {
      kind: 'bundle',
      path: absPath,
      relPath,
      name,
      indexPath: bundleIndexPath,
      children: filtered
    }
    return bundle
  }

  const folder: FolderEntry = {
    kind: 'folder',
    path: absPath,
    relPath,
    name,
    children
  }
  return folder
}

export async function buildTree(root: string): Promise<FolderEntry> {
  const absRoot = toPosix(resolve(root))
  const children = await walkChildren(absRoot, absRoot)
  return {
    kind: 'folder',
    path: absRoot,
    relPath: '',
    name: basename(absRoot),
    children
  }
}

export { VIEW_FILE_NAME }

// ───────────────────────── Path safety ─────────────────────────

export function assertInsideRoot(root: string, target: string): void {
  const absRoot = toPosix(resolve(root))
  const absTarget = toPosix(resolve(target))
  const rel = relative(absRoot, absTarget)
  if (rel.startsWith('..') || toPosix(resolve(absRoot, rel)) !== absTarget) {
    throw new Error(`Path ${target} is outside workspace ${root}`)
  }
}

// ───────────────────────── Last-opened persistence ─────────────────────────

interface UserConfig {
  lastWorkspace?: string
}

function configPath(): string {
  return join(app.getPath('userData'), 'config.json')
}

export async function readUserConfig(): Promise<UserConfig> {
  try {
    const raw = await fs.readFile(configPath(), 'utf8')
    return JSON.parse(raw) as UserConfig
  } catch {
    return {}
  }
}

export async function writeUserConfig(patch: Partial<UserConfig>): Promise<void> {
  const current = await readUserConfig()
  const next = { ...current, ...patch }
  await fs.mkdir(app.getPath('userData'), { recursive: true })
  await fs.writeFile(configPath(), JSON.stringify(next, null, 2), 'utf8')
}
