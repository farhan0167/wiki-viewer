import { toPosix } from '@shared/path'
import type { PersistedWorkspaceState, PersistedTabGroup } from '@shared/types'
import type { Tab, TabGroup } from '@renderer/stores/workspace'

/**
 * Convert absolute path → workspace-relative POSIX path. Returns null when
 * the path is null or falls outside `root` (defensive; shouldn't happen in
 * practice since every selectable path comes from the main-process tree,
 * which already enforces `assertInsideRoot`).
 */
export function toRelative(absPath: string | null, root: string): string | null {
  if (!absPath) return null
  const normRoot = toPosix(root).replace(/\/$/, '')
  const normPath = toPosix(absPath)
  if (normPath === normRoot) return ''
  const prefix = normRoot + '/'
  if (!normPath.startsWith(prefix)) return null
  return normPath.slice(prefix.length)
}

export function toAbsolute(relPath: string | null, root: string): string | null {
  if (relPath == null) return null
  if (relPath === '') return toPosix(root)
  return `${toPosix(root).replace(/\/$/, '')}/${relPath}`
}

export function serializeTabGroups(groups: TabGroup[], root: string): PersistedTabGroup[] {
  return groups.map((g) => ({
    id: g.id,
    activeTabId: g.activeTabId,
    tabs: g.tabs.map((t) => {
      const rel = toRelative(t.selectedPath, root)
      const history = t.history
        .map((p) => toRelative(p, root))
        .filter((p): p is string => p !== null)
      // Find the new index after filtering out any unconvertible entries —
      // defensive, should rarely matter.
      const currentAbs = t.selectedPath
      const currentRel = currentAbs ? toRelative(currentAbs, root) : null
      const historyIndex =
        currentRel !== null ? Math.max(0, history.indexOf(currentRel)) : -1
      return {
        id: t.id,
        relPath: rel,
        history,
        historyIndex: history.length === 0 ? -1 : historyIndex
      }
    })
  }))
}

export function hydrateTabGroups(
  persisted: PersistedTabGroup[],
  root: string
): TabGroup[] {
  return persisted
    .map((g): TabGroup | null => {
      const tabs: Tab[] = g.tabs.map((t) => {
        const abs = toAbsolute(t.relPath, root)
        const history = t.history
          .map((p) => toAbsolute(p, root))
          .filter((p): p is string => p !== null)
        const idx =
          t.historyIndex >= 0 && t.historyIndex < history.length ? t.historyIndex : -1
        return {
          id: t.id,
          selectedPath: abs,
          history,
          historyIndex: idx
        }
      })
      if (tabs.length === 0) return null
      const activeTabId = tabs.some((t) => t.id === g.activeTabId)
        ? g.activeTabId
        : tabs[0].id
      return { id: g.id, tabs, activeTabId }
    })
    .filter((g): g is TabGroup => g !== null)
}

export function serializeState(
  tabGroups: TabGroup[],
  activeGroupId: string,
  splitRatio: number,
  expanded: Set<string>,
  root: string
): PersistedWorkspaceState {
  const expandedRel = [...expanded]
    .map((p) => toRelative(p, root))
    .filter((p): p is string => p !== null)
  return {
    version: 1,
    tabGroups: serializeTabGroups(tabGroups, root),
    activeGroupId,
    splitRatio,
    expanded: expandedRel
  }
}
