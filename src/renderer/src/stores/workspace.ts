import { create } from 'zustand'
import type { FolderEntry, Workspace } from '@shared/types'

/** A single editor pane — selection + navigation history. */
export interface Pane {
  id: string
  selectedPath: string | null
  history: string[]
  historyIndex: number
}

interface WorkspaceState {
  workspace: Workspace | null
  /** Set of absolute paths for currently-expanded folders/bundles. */
  expanded: Set<string>
  /** Editor panes, rendered left-to-right. Capped at 2 for now. */
  panes: Pane[]
  /** ID of the pane that receives sidebar clicks and keyboard nav. */
  activePaneId: string
  /** Error from the last workspace operation. */
  error: string | null
  /** Absolute path whose title input should autofocus on next mount.
   *  Set right after creating a new row/doc so the user can type the name
   *  immediately; consumed (cleared) by the mounting TitleInput. */
  pendingTitleFocusPath: string | null

  setWorkspace(ws: Workspace | null): void
  setTree(tree: FolderEntry): void
  setName(name: string): void
  toggleExpanded(path: string): void
  setExpanded(path: string, value: boolean): void

  /** Select a path in the active pane (or the given pane). */
  selectPath(path: string | null, paneId?: string): void
  goBack(paneId?: string): void
  goForward(paneId?: string): void

  setActivePane(id: string): void
  /** Duplicate the active pane into a second pane; no-op if already split. */
  splitPane(): void
  /** Close a pane; refuses to close the last remaining pane. */
  closePane(id: string): void

  setError(err: string | null): void
  /** Flag a path to autofocus its title input on the next TitleInput mount. */
  requestTitleFocus(path: string): void
  /** Read-and-clear the pending-focus path. Returns true if the path matched. */
  consumeTitleFocus(path: string): boolean
}

const INITIAL_PANE_ID = 'pane-1'

function makePane(id: string, from?: Pane): Pane {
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

function updatePane(panes: Pane[], id: string, fn: (p: Pane) => Pane): Pane[] {
  return panes.map((p) => (p.id === id ? fn(p) : p))
}

function advanceHistory(pane: Pane, path: string | null): Pane {
  if (path === null) return { ...pane, selectedPath: null }
  if (pane.history[pane.historyIndex] === path) {
    return { ...pane, selectedPath: path }
  }
  const nextHistory = pane.history.slice(0, pane.historyIndex + 1)
  nextHistory.push(path)
  return {
    ...pane,
    selectedPath: path,
    history: nextHistory,
    historyIndex: nextHistory.length - 1
  }
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  workspace: null,
  expanded: new Set<string>(),
  panes: [makePane(INITIAL_PANE_ID)],
  activePaneId: INITIAL_PANE_ID,
  error: null,
  pendingTitleFocusPath: null,

  setWorkspace: (ws) =>
    set(() => ({
      workspace: ws,
      expanded: ws ? new Set<string>([ws.root]) : new Set<string>(),
      panes: [makePane(INITIAL_PANE_ID)],
      activePaneId: INITIAL_PANE_ID,
      error: null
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

  selectPath: (path, paneId) =>
    set((state) => {
      const id = paneId ?? state.activePaneId
      return { panes: updatePane(state.panes, id, (p) => advanceHistory(p, path)) }
    }),

  goBack: (paneId) =>
    set((state) => {
      const id = paneId ?? state.activePaneId
      return {
        panes: updatePane(state.panes, id, (p) => {
          if (p.historyIndex <= 0) return p
          const idx = p.historyIndex - 1
          return { ...p, historyIndex: idx, selectedPath: p.history[idx] }
        })
      }
    }),

  goForward: (paneId) =>
    set((state) => {
      const id = paneId ?? state.activePaneId
      return {
        panes: updatePane(state.panes, id, (p) => {
          if (p.historyIndex >= p.history.length - 1) return p
          const idx = p.historyIndex + 1
          return { ...p, historyIndex: idx, selectedPath: p.history[idx] }
        })
      }
    }),

  setActivePane: (id) =>
    set((state) => (state.panes.some((p) => p.id === id) ? { activePaneId: id } : {})),

  splitPane: () =>
    set((state) => {
      if (state.panes.length >= 2) return {}
      const source = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0]
      const newId = `pane-${Date.now()}`
      return { panes: [...state.panes, makePane(newId, source)], activePaneId: newId }
    }),

  closePane: (id) =>
    set((state) => {
      if (state.panes.length <= 1) return {}
      const remaining = state.panes.filter((p) => p.id !== id)
      const nextActive = state.activePaneId === id ? remaining[0].id : state.activePaneId
      return { panes: remaining, activePaneId: nextActive }
    }),

  setError: (err) => set(() => ({ error: err })),

  requestTitleFocus: (path) => set(() => ({ pendingTitleFocusPath: path })),

  consumeTitleFocus: (path) => {
    const current = useWorkspaceStore.getState().pendingTitleFocusPath
    if (current !== path) return false
    set(() => ({ pendingTitleFocusPath: null }))
    return true
  }
}))

/** Convenience: the active pane's selected path (mirrors old `selectedPath`). */
export function useActiveSelectedPath(): string | null {
  return useWorkspaceStore((s) => {
    const pane = s.panes.find((p) => p.id === s.activePaneId)
    return pane?.selectedPath ?? null
  })
}

/** Read the active selected path imperatively (non-reactive). */
export function getActiveSelectedPath(): string | null {
  const s = useWorkspaceStore.getState()
  return s.panes.find((p) => p.id === s.activePaneId)?.selectedPath ?? null
}

export { INITIAL_PANE_ID }

// Re-export for callers that want to read a specific pane imperatively.
export function getPane(id: string): Pane | undefined {
  return useWorkspaceStore.getState().panes.find((p) => p.id === id)
}

/**
 * Back-compat selector: the old `selectedPath` field. Components that are
 * not pane-aware (Sidebar highlighting, terminal cwd, command palette) read
 * this to follow the active pane.
 */
export function useSelectedPath(): string | null {
  return useActiveSelectedPath()
}
