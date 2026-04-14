import type { Entry, FolderEntry } from '@shared/types'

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
