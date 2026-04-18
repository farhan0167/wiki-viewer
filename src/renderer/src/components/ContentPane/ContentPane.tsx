import { useMemo } from 'react'
import { X, SplitSquareHorizontal } from 'lucide-react'
import { dirname } from '../../lib/path'
import { useWorkspaceStore, type Pane } from '../../stores/workspace'
import { findDocumentByFilePath, findEntryByPath } from '../../lib/tree'
import { DocumentPane } from '../DocumentPane/DocumentPane'
import { AssetPane } from '../AssetPane/AssetPane'
import { DatabasePane } from '../DatabasePane/DatabasePane'
import { PaneContext } from './PaneContext'

interface Props {
  pane: Pane
  workspaceRoot: string
  externalChangeToken: number
  isActive: boolean
  canSplit: boolean
  canClose: boolean
  onFocus(): void
  onSplit(): void
  onClose(): void
}

export function ContentPane({
  pane,
  workspaceRoot,
  externalChangeToken,
  isActive,
  canSplit,
  canClose,
  onFocus,
  onSplit,
  onClose
}: Props): React.JSX.Element {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const selectPath = useWorkspaceStore((s) => s.selectPath)
  const setError = useWorkspaceStore((s) => s.setError)

  const viewTarget = useMemo(() => {
    if (!workspace || !pane.selectedPath) return null
    const entry = findEntryByPath(workspace.tree, pane.selectedPath)
    if (!entry) return null
    if (entry.kind === 'document') {
      return {
        kind: 'markdown' as const,
        filePath: entry.path,
        docDir: dirname(entry.path),
        isBundle: false
      }
    }
    if (entry.kind === 'bundle') {
      return {
        kind: 'markdown' as const,
        filePath: entry.indexPath,
        docDir: entry.path,
        isBundle: true
      }
    }
    if (entry.kind === 'asset') {
      return { kind: 'asset' as const, entry }
    }
    if (entry.kind === 'database') {
      return { kind: 'database' as const, dirPath: entry.path, name: entry.name }
    }
    return null
  }, [workspace, pane.selectedPath])

  const navigateToPath = (absPath: string): void => {
    if (!workspace) return
    const doc = findDocumentByFilePath(workspace.tree, absPath)
    if (doc) {
      selectPath(doc.path, pane.id)
      return
    }
    const entry = findEntryByPath(workspace.tree, absPath)
    if (entry) {
      selectPath(entry.path, pane.id)
    } else {
      setError(`Not found: ${absPath}`)
    }
  }

  return (
    <PaneContext.Provider value={pane.id}>
      <div
        onMouseDownCapture={onFocus}
        className={`relative flex min-w-0 flex-1 flex-col ${
          isActive ? 'ring-1 ring-inset ring-[var(--c-accent)]/30' : ''
        }`}
      >
        {/* Dedicated strip for pane controls so they never overlap the
            per-view toolbars underneath (outline toggle, mode switch, etc). */}
        <div className="flex h-6 shrink-0 items-center justify-end gap-0.5 border-b border-[var(--c-border)] bg-[var(--c-bg-muted)] px-1">
          {canSplit && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                onSplit()
              }}
              title="Split pane (Ctrl/⌘ \\)"
              className="rounded p-1 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
            >
              <SplitSquareHorizontal size={12} />
            </button>
          )}
          {canClose && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                onClose()
              }}
              title="Close pane (Ctrl/⌘ \\)"
              className="rounded p-1 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
            >
              <X size={12} />
            </button>
          )}
        </div>
        <div className="flex-1 overflow-hidden">
          {viewTarget?.kind === 'markdown' ? (
            <DocumentPane
              filePath={viewTarget.filePath}
              docDir={viewTarget.docDir}
              isBundle={viewTarget.isBundle}
              workspaceRoot={workspaceRoot}
              externalChangeToken={externalChangeToken}
              onNavigate={navigateToPath}
            />
          ) : viewTarget?.kind === 'asset' ? (
            <AssetPane entry={viewTarget.entry} />
          ) : viewTarget?.kind === 'database' ? (
            <DatabasePane
              dirPath={viewTarget.dirPath}
              name={viewTarget.name}
              workspaceRoot={workspaceRoot}
              onNavigate={navigateToPath}
            />
          ) : (
            <EmptyPanePlaceholder />
          )}
        </div>
      </div>
    </PaneContext.Provider>
  )
}

function EmptyPanePlaceholder(): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-[var(--c-text-soft)]">
      <div>
        Select a document in the sidebar. Press{' '}
        <kbd className="mx-1.5 rounded border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-1.5 py-[1px] font-[var(--font-mono)] text-[11.5px]">
          Ctrl/⌘ K
        </kbd>{' '}
        to open the command palette.
      </div>
      <div>
        Press{' '}
        <kbd className="mx-1.5 rounded border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-1.5 py-[1px] font-[var(--font-mono)] text-[11.5px]">
          Ctrl/⌘ \
        </kbd>{' '}
        to split the view.
      </div>
    </div>
  )
}
