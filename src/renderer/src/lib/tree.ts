import type { BundleEntry, DatabaseEntry, Entry, FolderEntry } from '@shared/types'

export function findEntryByPath(root: FolderEntry, path: string): Entry | null {
  if (root.path === path) return root
  const stack: Entry[] = [...root.children]
  while (stack.length) {
    const e = stack.pop()!
    if (e.path === path) return e
    if (e.kind === 'folder' || e.kind === 'bundle' || e.kind === 'database') stack.push(...e.children)
  }
  return null
}

/** Walk the tree down to `filePath` and return the nearest ancestor database.
 *  Used to resolve which `.wvdb.json` schema applies to a document. */
export function findDatabaseAncestor(
  root: FolderEntry,
  filePath: string
): DatabaseEntry | null {
  let nearest: DatabaseEntry | null = null
  const walk = (e: Entry): boolean => {
    if (e.path === filePath) return true
    if (e.kind === 'bundle' && e.indexPath === filePath) return true
    const isContainer =
      e.kind === 'folder' || e.kind === 'bundle' || e.kind === 'database'
    if (!isContainer) return false
    const prefix = e.path.endsWith('/') ? e.path : e.path + '/'
    if (!filePath.startsWith(prefix)) return false
    const prev = nearest
    if (e.kind === 'database') nearest = e
    for (const child of e.children) {
      if (walk(child)) return true
    }
    nearest = prev
    return false
  }
  walk(root)
  return nearest
}

/** Workspace-relative POSIX paths of every bundle directory in the tree.
 *  Used by the query engine to enforce bundle boundaries: queries scoped
 *  outside a bundle see only the bundle's index, never its internal content. */
export function collectBundlePaths(root: FolderEntry): Set<string> {
  const out = new Set<string>()
  const walk = (e: Entry): void => {
    if (e.kind === 'bundle') {
      out.add((e as BundleEntry).relPath)
    }
    if (e.kind === 'folder' || e.kind === 'bundle' || e.kind === 'database') {
      for (const child of e.children) walk(child)
    }
  }
  for (const child of root.children) walk(child)
  return out
}

/** Find the Document entry whose underlying file is at `filePath` (handles bundle/index.md). */
export function findDocumentByFilePath(
  root: FolderEntry,
  filePath: string
): Entry | null {
  // Direct match for a flat document.
  const direct = findEntryByPath(root, filePath)
  if (direct) return direct
  // Otherwise, check if filePath is a bundle's index.md.
  const stack: Entry[] = [...root.children]
  while (stack.length) {
    const e = stack.pop()!
    if (e.kind === 'bundle' && e.indexPath === filePath) return e
    if (e.kind === 'folder' || e.kind === 'bundle' || e.kind === 'database') stack.push(...e.children)
  }
  return null
}
