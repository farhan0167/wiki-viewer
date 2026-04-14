import { promises as fs } from 'fs'
import { existsSync } from 'fs'
import { basename, extname, join, relative, resolve, sep } from 'path'
import { app } from 'electron'
import type {
  AssetEntry,
  BundleEntry,
  DatabaseEntry,
  DocumentEntry,
  Entry,
  FolderEntry
} from '@shared/types'
import { isViewFile, peekViewKind } from './views'

/** Directories we never descend into. */
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.wikiview', '.DS_Store'])

/** True if the name is a dotfile/dotdir (hidden). */
function isHidden(name: string): boolean {
  return name.startsWith('.')
}

function toPosix(p: string): string {
  return p.split(sep).join('/')
}

function displayNameForDocument(fileName: string): string {
  return fileName.endsWith('.md') ? fileName.slice(0, -3) : fileName
}

/** Sort: folders, then bundles, then documents, then databases, then assets. */
const KIND_ORDER: Record<Entry['kind'], number> = {
  folder: 0,
  bundle: 1,
  document: 2,
  database: 3,
  asset: 4
}

function compareEntries(a: Entry, b: Entry): number {
  const byKind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
  if (byKind !== 0) return byKind
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
}

/** Walk `dir` and build Entry children. `root` is the workspace root (for relPath). */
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

    const absPath = join(dir, name)
    const relPath = toPosix(relative(root, absPath))

    if (dirent.isDirectory()) {
      const indexPath = join(absPath, 'index.md')
      const isBundle = existsSync(indexPath)
      const children = await walkChildren(absPath, root)

      if (isBundle) {
        // Strip the index.md entry from children — it's represented by the bundle node itself.
        const filtered = children.filter((c) => c.path !== indexPath)
        const bundle: BundleEntry = {
          kind: 'bundle',
          path: absPath,
          relPath,
          name,
          indexPath,
          children: filtered.sort(compareEntries)
        }
        out.push(bundle)
      } else {
        const folder: FolderEntry = {
          kind: 'folder',
          path: absPath,
          relPath,
          name,
          children: children.sort(compareEntries)
        }
        out.push(folder)
      }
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
        const viewKind = await peekViewKind(absPath)
        const displayName = name.replace(/\.wvdb\.json$/i, '')
        const db: DatabaseEntry = {
          kind: 'database',
          path: absPath,
          relPath,
          name: displayName,
          viewKind
        }
        out.push(db)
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

export async function buildTree(root: string): Promise<FolderEntry> {
  const absRoot = resolve(root)
  const children = await walkChildren(absRoot, absRoot)
  return {
    kind: 'folder',
    path: absRoot,
    relPath: '',
    name: basename(absRoot),
    children
  }
}

// ───────────────────────── Path safety ─────────────────────────

/** Throws if `target` is not inside `root` (after resolving). */
export function assertInsideRoot(root: string, target: string): void {
  const absRoot = resolve(root)
  const absTarget = resolve(target)
  const rel = relative(absRoot, absTarget)
  if (rel.startsWith('..') || resolve(absRoot, rel) !== absTarget) {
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
