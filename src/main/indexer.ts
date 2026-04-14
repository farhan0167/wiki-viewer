import { promises as fs } from 'fs'
import { join, relative, resolve, sep, basename, dirname } from 'path'
import matter from 'gray-matter'
import type { BrowserWindow } from 'electron'
import type {
  IndexChangeEvent,
  IndexSnapshot,
  IndexedDocument
} from '@shared/types'
import { IpcChannels } from '@shared/types'

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.wikiview', '.DS_Store'])

function toPosix(p: string): string {
  return p.split(sep).join('/')
}

interface WorkspaceIndex {
  root: string
  docs: Map<string, IndexedDocument>
}

const indices = new Map<string, WorkspaceIndex>()

async function readOne(root: string, absPath: string): Promise<IndexedDocument | null> {
  try {
    const stat = await fs.stat(absPath)
    const raw = await fs.readFile(absPath, 'utf8')
    const parsed = matter(raw)
    const file = basename(absPath)
    const isBundleIndex = file.toLowerCase() === 'index.md'
    const name = isBundleIndex
      ? basename(dirname(absPath))
      : file.endsWith('.md')
        ? file.slice(0, -3)
        : file
    return {
      path: absPath,
      relPath: toPosix(relative(root, absPath)),
      name,
      isBundleIndex,
      frontmatter: (parsed.data ?? {}) as Record<string, unknown>,
      mtimeMs: stat.mtimeMs
    }
  } catch {
    return null
  }
}

async function walkMarkdown(root: string, dir: string, out: string[]): Promise<void> {
  let dirents: import('fs').Dirent[]
  try {
    dirents = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const d of dirents) {
    if (d.name.startsWith('.')) continue
    if (IGNORED_DIRS.has(d.name)) continue
    const abs = join(dir, d.name)
    if (d.isDirectory()) {
      await walkMarkdown(root, abs, out)
    } else if (d.isFile() && d.name.toLowerCase().endsWith('.md')) {
      out.push(abs)
    }
  }
}

export async function buildIndex(root: string): Promise<void> {
  const absRoot = resolve(root)
  const files: string[] = []
  await walkMarkdown(absRoot, absRoot, files)
  const docs = new Map<string, IndexedDocument>()
  const rows = await Promise.all(files.map((f) => readOne(absRoot, f)))
  for (const r of rows) if (r) docs.set(r.path, r)
  indices.set(absRoot, { root: absRoot, docs })
}

export function getSnapshot(root: string): IndexSnapshot {
  const idx = indices.get(resolve(root))
  if (!idx) return { root: resolve(root), documents: [] }
  return { root: idx.root, documents: [...idx.docs.values()] }
}

export function clearIndex(root: string): void {
  indices.delete(resolve(root))
}

/** Apply a list of filesystem changes to the index and broadcast. */
export async function applyChanges(
  root: string,
  window: BrowserWindow | null,
  changes: { path: string; removed: boolean }[]
): Promise<void> {
  const absRoot = resolve(root)
  const idx = indices.get(absRoot)
  if (!idx) return
  let touched = false
  for (const c of changes) {
    if (!c.path.toLowerCase().endsWith('.md')) continue
    if (c.removed) {
      if (idx.docs.delete(c.path)) touched = true
    } else {
      const row = await readOne(absRoot, c.path)
      if (row) {
        idx.docs.set(c.path, row)
        touched = true
      }
    }
  }
  if (!touched) return
  if (window && !window.isDestroyed()) {
    const event: IndexChangeEvent = {
      root: absRoot,
      documents: [...idx.docs.values()]
    }
    window.webContents.send(IpcChannels.indexChanged, event)
  }
}
