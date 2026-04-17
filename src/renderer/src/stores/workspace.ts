import { create } from 'zustand'
import type { FolderEntry, Workspace } from '@shared/types'

interface WorkspaceState {
  workspace: Workspace | null
  /** Set of absolute paths for currently-expanded folders/bundles. */
  expanded: Set<string>
  /** Currently selected entry's absolute path, if any. */
  selectedPath: string | null
  /** Navigation stack of visited non-null paths. Newest at the end. */
  history: string[]
  /** Index into `history` for the current position, or -1 if history is empty. */
  historyIndex: number
  /** Error from the last workspace operation. */
  error: string | null

  setWorkspace(ws: Workspace | null): void
  setTree(tree: FolderEntry): void
  setName(name: string): void
  toggleExpanded(path: string): void
  setExpanded(path: string, value: boolean): void
  selectPath(path: string | null): void
  goBack(): void
  goForward(): void
  setError(err: string | null): void
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  workspace: null,
  expanded: new Set<string>(),
  selectedPath: null,
  history: [],
  historyIndex: -1,
  error: null,

  setWorkspace: (ws) =>
    set(() => ({
      workspace: ws,
      expanded: ws ? new Set<string>([ws.root]) : new Set<string>(),
      selectedPath: null,
      history: [],
      historyIndex: -1,
      error: null
    })),

  setTree: (tree) =>
    set((state) =>
      state.workspace ? { workspace: { ...state.workspace, tree } } : {}
    ),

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

  selectPath: (path) =>
    set((state) => {
      if (path === null) return { selectedPath: null }
      // No-op if this is already the current history position.
      if (state.history[state.historyIndex] === path) {
        return { selectedPath: path }
      }
      // Truncate any forward stack then push.
      const nextHistory = state.history.slice(0, state.historyIndex + 1)
      nextHistory.push(path)
      return {
        selectedPath: path,
        history: nextHistory,
        historyIndex: nextHistory.length - 1
      }
    }),

  goBack: () =>
    set((state) => {
      if (state.historyIndex <= 0) return {}
      const idx = state.historyIndex - 1
      return { historyIndex: idx, selectedPath: state.history[idx] }
    }),

  goForward: () =>
    set((state) => {
      if (state.historyIndex >= state.history.length - 1) return {}
      const idx = state.historyIndex + 1
      return { historyIndex: idx, selectedPath: state.history[idx] }
    }),

  setError: (err) => set(() => ({ error: err }))
}))
