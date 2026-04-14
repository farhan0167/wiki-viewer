import type { Entry, FolderEntry, NewEntryKind } from '@shared/types'

export interface EntryRow {
  type: 'entry'
  entry: Entry
  depth: number
  expanded: boolean
  expandable: boolean
}

export interface CreateRow {
  type: 'create'
  parentPath: string
  depth: number
  kind: NewEntryKind
}

export type FlatRow = EntryRow | CreateRow

export interface CreateRequest {
  parentDir: string
  kind: NewEntryKind
}

/**
 * Depth-first flatten of visible entries. If `creating` is set, injects a synthetic
 * create-row as the first child of the matching parent (or at the top for root).
 */
export function flattenTree(
  root: FolderEntry,
  expanded: Set<string>,
  creating: CreateRequest | null
): FlatRow[] {
  const rows: FlatRow[] = []

  const injectCreateIfMatch = (parentPath: string, depth: number): void => {
    if (creating && creating.parentDir === parentPath) {
      rows.push({ type: 'create', parentPath, depth, kind: creating.kind })
    }
  }

  // Root-level create row
  injectCreateIfMatch(root.path, 0)

  const walk = (entries: Entry[], depth: number): void => {
    for (const entry of entries) {
      const hasChildren =
        (entry.kind === 'bundle' ||
          entry.kind === 'folder' ||
          entry.kind === 'database') && entry.children.length > 0
      const isOpen =
        (entry.kind === 'bundle' ||
          entry.kind === 'folder' ||
          entry.kind === 'database') && expanded.has(entry.path)
      rows.push({
        type: 'entry',
        entry,
        depth,
        expanded: isOpen && hasChildren,
        expandable: hasChildren
      })
      if (
        isOpen &&
        (entry.kind === 'bundle' || entry.kind === 'folder' || entry.kind === 'database')
      ) {
        injectCreateIfMatch(entry.path, depth + 1)
        walk(entry.children, depth + 1)
      }
    }
  }

  walk(root.children, 0)
  return rows
}
