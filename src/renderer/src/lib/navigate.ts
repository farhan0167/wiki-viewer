import { useWorkspaceStore } from '@renderer/stores/workspace'
import { findDocumentByFilePath, findEntryByPath } from './tree'

/**
 * Navigate the given pane (or active pane when omitted) to `absPath`.
 *
 * Why this isn't just `selectPath(absPath)`: after an IPC like create/rename
 * resolves, the main process fires a separate `WorkspaceChangeEvent`. There's
 * a brief window where the renderer's tree doesn't yet contain the new path —
 * during that window `viewTarget` resolves to null and the pane flashes the
 * empty "Select a document" screen. This helper waits (briefly) for the
 * next tree that contains the path before setting the selection, so the
 * setTree + selectPath updates batch into a single React render.
 */
export function navigateToPath(absPath: string, groupId?: string): void {
  const store = useWorkspaceStore
  const { workspace, selectPath, setError } = store.getState()
  if (!workspace) return

  const tryResolve = (ws: typeof workspace | null): string | null => {
    if (!ws) return null
    const doc = findDocumentByFilePath(ws.tree, absPath)
    if (doc) return doc.path
    const entry = findEntryByPath(ws.tree, absPath)
    return entry ? entry.path : null
  }

  const resolved = tryResolve(workspace)
  if (resolved) {
    selectPath(resolved, groupId)
    return
  }

  const unsubscribe = store.subscribe((state, prev) => {
    if (state.workspace === prev.workspace) return
    const next = tryResolve(state.workspace)
    if (next) {
      unsubscribe()
      window.clearTimeout(timeout)
      state.selectPath(next, groupId)
    }
  })
  const timeout = window.setTimeout(() => {
    unsubscribe()
    const current = tryResolve(store.getState().workspace)
    if (current) store.getState().selectPath(current, groupId)
    else setError(`Not found: ${absPath}`)
  }, 1500)
}
