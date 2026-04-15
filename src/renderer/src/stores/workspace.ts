import { create } from 'zustand'
import type { FolderEntry, Workspace } from '@shared/types'

interface WorkspaceState {
  workspace: Workspace | null
  /** Set of absolute paths for currently-expanded folders/bundles. */
  expanded: Set<string>
  /** Currently selected entry's absolute path, if any. */
  selectedPath: string | null
  /** Error from the last workspace operation. */
  error: string | null

  setWorkspace(ws: Workspace | null): void
  setTree(tree: FolderEntry): void
  setName(name: string): void
  toggleExpanded(path: string): void
  setExpanded(path: string, value: boolean): void
  selectPath(path: string | null): void
  setError(err: string | null): void
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  workspace: null,
  expanded: new Set<string>(),
  selectedPath: null,
  error: null,

  setWorkspace: (ws) =>
    set(() => ({
      workspace: ws,
      expanded: ws ? new Set<string>([ws.root]) : new Set<string>(),
      selectedPath: null,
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

  selectPath: (path) => set(() => ({ selectedPath: path })),
  setError: (err) => set(() => ({ error: err }))
}))
