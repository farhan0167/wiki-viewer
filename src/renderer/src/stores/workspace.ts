import { create } from 'zustand'
import type { FolderEntry, Workspace } from '@shared/types'

/** A single open file — selection + per-tab navigation history. */
export interface Tab {
  id: string
  /** Absolute path of the open file, or null for an empty tab. */
  selectedPath: string | null
  history: string[]
  historyIndex: number
}

/** A vertical group of tabs, rendered as one side of the split. */
export interface TabGroup {
  id: string
  tabs: Tab[]
  activeTabId: string
}

interface WorkspaceState {
  workspace: Workspace | null
  /** Set of absolute paths for currently-expanded folders/bundles. */
  expanded: Set<string>
  /** Tab groups, rendered left-to-right. Capped at 2. */
  tabGroups: TabGroup[]
  /** ID of the group that receives sidebar clicks and keyboard nav. */
  activeGroupId: string
  /** Error from the last workspace operation. */
  error: string | null
  pendingTitleFocusPath: string | null
  /** True once persisted workspace state has been applied (or confirmed absent). */
  hydrated: boolean

  setWorkspace(ws: Workspace | null): void
  setTree(tree: FolderEntry): void
  setName(name: string): void
  toggleExpanded(path: string): void
  setExpanded(path: string, value: boolean): void

  /**
   * Set the given path as the selection for the active tab of the target
   * group (or the active group). Replaces the tab's current contents —
   * use `openTab` to open in a new tab instead.
   */
  selectPath(path: string | null, groupId?: string): void
  goBack(groupId?: string): void
  goForward(groupId?: string): void

  setActiveGroup(id: string): void
  /** Open a new tab in the active (or given) group and focus it. */
  openTab(path: string | null, groupId?: string): void
  /** Close a tab; if it's the last in its group, closes the group. */
  closeTab(groupId: string, tabId: string): void
  /** Focus a specific tab within its group. */
  setActiveTab(groupId: string, tabId: string): void
  /** Cycle to the next (or previous) tab in the active group. */
  cycleTab(direction: 1 | -1): void
  /** Move a tab within a group or across groups. If destIndex is omitted, append. */
  moveTab(fromGroupId: string, tabId: string, toGroupId: string, destIndex?: number): void

  /** Duplicate the active tab into a second group; no-op if already split. */
  splitGroup(): void
  /** Close a group; refuses to close the last remaining group. */
  closeGroup(id: string): void

  setError(err: string | null): void
  requestTitleFocus(path: string): void
  consumeTitleFocus(path: string): boolean

  /** Replace the tab-group layout — used by persistence hydration. */
  hydrateLayout(
    tabGroups: TabGroup[],
    activeGroupId: string,
    expanded?: string[]
  ): void
  markHydrated(): void
}

const INITIAL_GROUP_ID = 'g-1'
const INITIAL_TAB_ID = 't-1'

function makeTab(id: string, from?: Tab): Tab {
  if (from) {
    return {
      id,
      selectedPath: from.selectedPath,
      history: [...from.history],
      historyIndex: from.historyIndex
    }
  }
  return { id, selectedPath: null, history: [], historyIndex: -1 }
}

function makeGroup(id: string, tab: Tab): TabGroup {
  return { id, tabs: [tab], activeTabId: tab.id }
}

function updateGroup(
  groups: TabGroup[],
  id: string,
  fn: (g: TabGroup) => TabGroup
): TabGroup[] {
  return groups.map((g) => (g.id === id ? fn(g) : g))
}

function updateActiveTab(group: TabGroup, fn: (t: Tab) => Tab): TabGroup {
  return { ...group, tabs: group.tabs.map((t) => (t.id === group.activeTabId ? fn(t) : t)) }
}

function advanceHistory(tab: Tab, path: string | null): Tab {
  if (path === null) return { ...tab, selectedPath: null }
  if (tab.history[tab.historyIndex] === path) {
    return { ...tab, selectedPath: path }
  }
  const nextHistory = tab.history.slice(0, tab.historyIndex + 1)
  nextHistory.push(path)
  return {
    ...tab,
    selectedPath: path,
    history: nextHistory,
    historyIndex: nextHistory.length - 1
  }
}

function nextId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
}

function initialGroups(): TabGroup[] {
  return [makeGroup(INITIAL_GROUP_ID, makeTab(INITIAL_TAB_ID))]
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  workspace: null,
  expanded: new Set<string>(),
  tabGroups: initialGroups(),
  activeGroupId: INITIAL_GROUP_ID,
  error: null,
  pendingTitleFocusPath: null,
  hydrated: false,

  setWorkspace: (ws) =>
    set(() => ({
      workspace: ws,
      expanded: ws ? new Set<string>([ws.root]) : new Set<string>(),
      tabGroups: initialGroups(),
      activeGroupId: INITIAL_GROUP_ID,
      error: null,
      hydrated: false
    })),

  setTree: (tree) =>
    set((state) => (state.workspace ? { workspace: { ...state.workspace, tree } } : {})),

  setName: (name) =>
    set((state) =>
      state.workspace ? { workspace: { ...state.workspace, name, isNew: false } } : {}
    ),

  toggleExpanded: (path) =>
    set((state) => {
      const next = new Set(state.expanded)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return { expanded: next }
    }),

  setExpanded: (path, value) =>
    set((state) => {
      const next = new Set(state.expanded)
      if (value) next.add(path)
      else next.delete(path)
      return { expanded: next }
    }),

  selectPath: (path, groupId) =>
    set((state) => {
      const id = groupId ?? state.activeGroupId
      return {
        tabGroups: updateGroup(state.tabGroups, id, (g) =>
          updateActiveTab(g, (t) => advanceHistory(t, path))
        )
      }
    }),

  goBack: (groupId) =>
    set((state) => {
      const id = groupId ?? state.activeGroupId
      return {
        tabGroups: updateGroup(state.tabGroups, id, (g) =>
          updateActiveTab(g, (t) => {
            if (t.historyIndex <= 0) return t
            const idx = t.historyIndex - 1
            return { ...t, historyIndex: idx, selectedPath: t.history[idx] }
          })
        )
      }
    }),

  goForward: (groupId) =>
    set((state) => {
      const id = groupId ?? state.activeGroupId
      return {
        tabGroups: updateGroup(state.tabGroups, id, (g) =>
          updateActiveTab(g, (t) => {
            if (t.historyIndex >= t.history.length - 1) return t
            const idx = t.historyIndex + 1
            return { ...t, historyIndex: idx, selectedPath: t.history[idx] }
          })
        )
      }
    }),

  setActiveGroup: (id) =>
    set((state) => (state.tabGroups.some((g) => g.id === id) ? { activeGroupId: id } : {})),

  openTab: (path, groupId) =>
    set((state) => {
      const id = groupId ?? state.activeGroupId
      const newTab = makeTab(nextId('t'))
      const withPath =
        path != null
          ? {
              ...newTab,
              selectedPath: path,
              history: [path],
              historyIndex: 0
            }
          : newTab
      return {
        activeGroupId: id,
        tabGroups: updateGroup(state.tabGroups, id, (g) => ({
          ...g,
          tabs: [...g.tabs, withPath],
          activeTabId: withPath.id
        }))
      }
    }),

  setActiveTab: (groupId, tabId) =>
    set((state) => ({
      activeGroupId: groupId,
      tabGroups: updateGroup(state.tabGroups, groupId, (g) =>
        g.tabs.some((t) => t.id === tabId) ? { ...g, activeTabId: tabId } : g
      )
    })),

  cycleTab: (direction) =>
    set((state) => {
      const group = state.tabGroups.find((g) => g.id === state.activeGroupId)
      if (!group || group.tabs.length < 2) return {}
      const i = group.tabs.findIndex((t) => t.id === group.activeTabId)
      const nextIdx = (i + direction + group.tabs.length) % group.tabs.length
      return {
        tabGroups: updateGroup(state.tabGroups, group.id, (g) => ({
          ...g,
          activeTabId: g.tabs[nextIdx].id
        }))
      }
    }),

  closeTab: (groupId, tabId) =>
    set((state) => {
      const group = state.tabGroups.find((g) => g.id === groupId)
      if (!group) return {}

      // Last tab in group → close the group (matches old closePane behavior).
      if (group.tabs.length <= 1) {
        if (state.tabGroups.length <= 1) {
          // Last group, last tab → reset to a fresh empty tab rather than leave zero.
          const fresh = makeTab(nextId('t'))
          return {
            tabGroups: [{ id: group.id, tabs: [fresh], activeTabId: fresh.id }]
          }
        }
        const remaining = state.tabGroups.filter((g) => g.id !== groupId)
        const nextActive =
          state.activeGroupId === groupId ? remaining[0].id : state.activeGroupId
        return { tabGroups: remaining, activeGroupId: nextActive }
      }

      const idx = group.tabs.findIndex((t) => t.id === tabId)
      if (idx < 0) return {}
      const nextTabs = group.tabs.filter((t) => t.id !== tabId)
      const wasActive = group.activeTabId === tabId
      // Focus the neighbour to the left (or right if we closed tab 0).
      const nextActive = wasActive
        ? nextTabs[Math.max(0, idx - 1)].id
        : group.activeTabId
      return {
        tabGroups: updateGroup(state.tabGroups, groupId, (g) => ({
          ...g,
          tabs: nextTabs,
          activeTabId: nextActive
        }))
      }
    }),

  moveTab: (fromGroupId, tabId, toGroupId, destIndex) =>
    set((state) => {
      const fromGroup = state.tabGroups.find((g) => g.id === fromGroupId)
      if (!fromGroup) return {}
      const tab = fromGroup.tabs.find((t) => t.id === tabId)
      if (!tab) return {}

      // Same-group reorder.
      if (fromGroupId === toGroupId) {
        const withoutTab = fromGroup.tabs.filter((t) => t.id !== tabId)
        const insertAt = Math.max(0, Math.min(destIndex ?? withoutTab.length, withoutTab.length))
        const nextTabs = [...withoutTab.slice(0, insertAt), tab, ...withoutTab.slice(insertAt)]
        return {
          tabGroups: updateGroup(state.tabGroups, fromGroupId, (g) => ({
            ...g,
            tabs: nextTabs
          }))
        }
      }

      // Cross-group move. If this empties the source group, remove it.
      const sourceRemaining = fromGroup.tabs.filter((t) => t.id !== tabId)
      const needsGroupRemoval = sourceRemaining.length === 0 && state.tabGroups.length > 1

      const nextGroups: TabGroup[] = state.tabGroups
        .map((g) => {
          if (g.id === fromGroupId) {
            if (needsGroupRemoval) return null
            // Source keeps remaining tabs; re-pick active if we removed it.
            const activeTabId =
              g.activeTabId === tabId ? sourceRemaining[0].id : g.activeTabId
            return { ...g, tabs: sourceRemaining, activeTabId }
          }
          if (g.id === toGroupId) {
            const insertAt = Math.max(
              0,
              Math.min(destIndex ?? g.tabs.length, g.tabs.length)
            )
            const nextTabs = [
              ...g.tabs.slice(0, insertAt),
              tab,
              ...g.tabs.slice(insertAt)
            ]
            return { ...g, tabs: nextTabs, activeTabId: tab.id }
          }
          return g
        })
        .filter((g): g is TabGroup => g !== null)

      // Focus follows the dragged tab into its new group.
      return { tabGroups: nextGroups, activeGroupId: toGroupId }
    }),

  splitGroup: () =>
    set((state) => {
      if (state.tabGroups.length >= 2) return {}
      const source =
        state.tabGroups.find((g) => g.id === state.activeGroupId) ?? state.tabGroups[0]
      const activeTab =
        source.tabs.find((t) => t.id === source.activeTabId) ?? source.tabs[0]
      const dupTab = makeTab(nextId('t'), activeTab)
      const newGroupId = nextId('g')
      return {
        tabGroups: [...state.tabGroups, makeGroup(newGroupId, dupTab)],
        activeGroupId: newGroupId
      }
    }),

  closeGroup: (id) =>
    set((state) => {
      if (state.tabGroups.length <= 1) return {}
      const remaining = state.tabGroups.filter((g) => g.id !== id)
      const nextActive = state.activeGroupId === id ? remaining[0].id : state.activeGroupId
      return { tabGroups: remaining, activeGroupId: nextActive }
    }),

  setError: (err) => set(() => ({ error: err })),

  requestTitleFocus: (path) => set(() => ({ pendingTitleFocusPath: path })),

  consumeTitleFocus: (path) => {
    const current = useWorkspaceStore.getState().pendingTitleFocusPath
    if (current !== path) return false
    set(() => ({ pendingTitleFocusPath: null }))
    return true
  },

  hydrateLayout: (tabGroups, activeGroupId, expanded) =>
    set((state) => ({
      tabGroups: tabGroups.length > 0 ? tabGroups : state.tabGroups,
      activeGroupId: tabGroups.some((g) => g.id === activeGroupId)
        ? activeGroupId
        : (tabGroups[0]?.id ?? state.activeGroupId),
      expanded: expanded ? new Set(expanded) : state.expanded,
      hydrated: true
    })),

  markHydrated: () => set(() => ({ hydrated: true }))
}))

/**
 * The path the user is currently looking at — the active group's active tab's
 * selected path. Callers that just want "what's on screen" (e.g. the sidebar
 * highlight) should use this and stay blissfully unaware of tabs/groups.
 */
export function useSelectedPath(): string | null {
  return useWorkspaceStore((s) => {
    const group = s.tabGroups.find((g) => g.id === s.activeGroupId)
    if (!group) return null
    const tab = group.tabs.find((t) => t.id === group.activeTabId)
    return tab?.selectedPath ?? null
  })
}

/** Imperative (non-reactive) counterpart to `useSelectedPath`. */
export function getSelectedPath(): string | null {
  const s = useWorkspaceStore.getState()
  const group = s.tabGroups.find((g) => g.id === s.activeGroupId)
  if (!group) return null
  const tab = group.tabs.find((t) => t.id === group.activeTabId)
  return tab?.selectedPath ?? null
}

/** Return the active tab of the given group, imperatively. */
export function getActiveTab(groupId: string): Tab | undefined {
  const g = useWorkspaceStore.getState().tabGroups.find((g) => g.id === groupId)
  return g?.tabs.find((t) => t.id === g.activeTabId)
}
