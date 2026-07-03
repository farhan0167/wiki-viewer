import { useMemo, useRef } from 'react'
import { SplitSquareHorizontal } from 'lucide-react'
import { dirname } from '../../lib/path'
import { useWorkspaceStore, type TabGroup, type Tab } from '../../stores/workspace'
import type { AssetEntry } from '@shared/types'
import { findEntryByPath } from '../../lib/tree'
import { navigateToPath as navigateToPathHelper } from '../../lib/navigate'
import { DocumentPane } from '../DocumentPane/DocumentPane'
import { AssetPane } from '../AssetPane/AssetPane'
import { HtmlViewer } from '../AssetPane/HtmlViewer'
import { DatabasePane } from '../DatabasePane/DatabasePane'
import { PaneContext } from './PaneContext'
import { TabStrip } from './TabStrip'

interface Props {
  group: TabGroup
  activeTab: Tab
  workspaceRoot: string
  externalChangeToken: number
  isActive: boolean
  canSplit: boolean
  onFocus(): void
  onSplit(): void
}

export function ContentPane({
  group,
  activeTab,
  workspaceRoot,
  externalChangeToken,
  isActive,
  canSplit,
  onFocus,
  onSplit
}: Props): React.JSX.Element {
  const workspace = useWorkspaceStore((s) => s.workspace)

  const viewTarget = useMemo(() => {
    if (!workspace || !activeTab.selectedPath) return null
    const entry = findEntryByPath(workspace.tree, activeTab.selectedPath)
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
  }, [workspace, activeTab.selectedPath])

  const navigateToPath = (absPath: string): void => {
    navigateToPathHelper(absPath, group.id)
  }

  // Keep up to 3 HTML asset entries alive so iframe state survives navigation.
  const htmlLruRef = useRef<AssetEntry[]>([])
  const activeHtmlEntry =
    viewTarget?.kind === 'asset' &&
    (viewTarget.entry.ext === 'html' || viewTarget.entry.ext === 'htm')
      ? viewTarget.entry
      : null
  const htmlCache = useMemo(() => {
    if (activeHtmlEntry) {
      const lru = htmlLruRef.current.filter((e) => e.path !== activeHtmlEntry.path)
      lru.push(activeHtmlEntry)
      if (lru.length > 3) lru.shift()
      htmlLruRef.current = lru
    }
    return htmlLruRef.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeHtmlEntry?.path])

  return (
    <PaneContext.Provider value={group.id}>
      <div
        onMouseDownCapture={onFocus}
        className={`relative flex min-w-0 flex-1 flex-col ${
          isActive ? 'ring-1 ring-inset ring-[var(--c-accent)]/30' : ''
        }`}
      >
        <TabStrip
          group={group}
          rightSlot={
            canSplit ? (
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
            ) : null
          }
        />
        <div className="flex-1 overflow-hidden">
          {/* Cached HTML viewers — kept mounted to preserve iframe state */}
          {htmlCache.map((cachedEntry) => (
            <div
              key={cachedEntry.path}
              className="h-full w-full"
              style={{ display: activeHtmlEntry?.path === cachedEntry.path ? undefined : 'none' }}
            >
              <HtmlViewer
                entry={cachedEntry}
                externalChangeToken={externalChangeToken}
                isActive={activeHtmlEntry?.path === cachedEntry.path}
              />
            </div>
          ))}
          {/* All other content — only rendered when active */}
          {!activeHtmlEntry &&
            (viewTarget?.kind === 'markdown' ? (
              <DocumentPane
                filePath={viewTarget.filePath}
                docDir={viewTarget.docDir}
                isBundle={viewTarget.isBundle}
                workspaceRoot={workspaceRoot}
                externalChangeToken={externalChangeToken}
                onNavigate={navigateToPath}
              />
            ) : viewTarget?.kind === 'asset' ? (
              <AssetPane
                entry={viewTarget.entry}
                externalChangeToken={externalChangeToken}
                workspaceRoot={workspaceRoot}
                onNavigate={navigateToPath}
              />
            ) : viewTarget?.kind === 'database' ? (
              <DatabasePane
                dirPath={viewTarget.dirPath}
                name={viewTarget.name}
                workspaceRoot={workspaceRoot}
                onNavigate={navigateToPath}
              />
            ) : (
              <EmptyPanePlaceholder />
            ))}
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
