import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Cloud,
  CloudOff,
  Loader2,
  RefreshCw,
  TerminalSquare,
  XCircle
} from 'lucide-react'
import { dirname } from '@renderer/lib/path'
import { findDatabaseAncestor } from '@renderer/lib/tree'
import { navigateToPath } from '@renderer/lib/navigate'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { Entry, NewEntryKind } from '@shared/types'
import { useWorkspaceStore, useSelectedPath } from '@renderer/stores/workspace'
import { useSyncStore } from '@renderer/stores/sync'
import { useTerminalStore } from '@renderer/stores/terminal'
import { flattenTree, type CreateRequest, type FlatRow } from './flatten'
import { SidebarRow } from './SidebarRow'
import { CreateRow } from './CreateRow'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'
import { BundleIndexPicker } from './BundleIndexPicker'

const ROW_HEIGHT = 28

interface MenuState {
  x: number
  y: number
  entry: Entry | null
}

interface SidebarProps {
  onOpenProject?: () => void
  onOpenSyncSettings?: () => void
}

export function Sidebar({ onOpenProject, onOpenSyncSettings }: SidebarProps = {}): ReactNode {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const expanded = useWorkspaceStore((s) => s.expanded)
  const selectedPath = useSelectedPath()
  const toggleExpanded = useWorkspaceStore((s) => s.toggleExpanded)
  const setExpanded = useWorkspaceStore((s) => s.setExpanded)
  const selectPath = useWorkspaceStore((s) => s.selectPath)
  const goBack = useWorkspaceStore((s) => s.goBack)
  const goForward = useWorkspaceStore((s) => s.goForward)
  const canGoBack = useWorkspaceStore((s) => {
    const group = s.tabGroups.find((g) => g.id === s.activeGroupId)
    const tab = group?.tabs.find((t) => t.id === group.activeTabId)
    return tab ? tab.historyIndex > 0 : false
  })
  const canGoForward = useWorkspaceStore((s) => {
    const group = s.tabGroups.find((g) => g.id === s.activeGroupId)
    const tab = group?.tabs.find((t) => t.id === group.activeTabId)
    return tab ? tab.historyIndex >= 0 && tab.historyIndex < tab.history.length - 1 : false
  })
  const openTab = useWorkspaceStore((s) => s.openTab)
  const setError = useWorkspaceStore((s) => s.setError)

  const [menu, setMenu] = useState<MenuState | null>(null)
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [creating, setCreating] = useState<CreateRequest | null>(null)
  const [bundlePickerFor, setBundlePickerFor] = useState<Entry | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const syncStatus = useSyncStore((s) => s.status)
  const terminalOpen = useTerminalStore((s) => s.open)
  const toggleTerminal = useTerminalStore((s) => s.toggle)

  const rows: FlatRow[] = useMemo(
    () => (workspace ? flattenTree(workspace.tree, expanded, creating) : []),
    [workspace, expanded, creating]
  )

  const parentRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8
  })

  if (!workspace) return null

  const closeMenu = (): void => setMenu(null)

  const handleContextMenu = (e: React.MouseEvent, entry: Entry | null): void => {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, entry })
  }

  const beginCreate = (parentDir: string, kind: NewEntryKind): void => {
    setExpanded(parentDir, true)
    setCreating({ parentDir, kind })
  }

  const commitCreate = async (name: string): Promise<void> => {
    if (!creating) return
    const req = creating
    setCreating(null)
    try {
      const result = await window.api.entry.create({
        parentDir: req.parentDir,
        kind: req.kind,
        name
      })
      navigateToPath(result.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const handleRename = async (entry: Entry, newName: string): Promise<void> => {
    setRenamingPath(null)
    if (!newName || newName === entry.name) return
    // When the renamed entry is the current selection, pre-navigate to the
    // predicted path so setTree + selectPath batch into one React render,
    // avoiding the empty "Select a document" flash.
    const wasSelected =
      selectedPath != null &&
      (selectedPath === entry.path || selectedPath.startsWith(entry.path + '/'))
    // Mirror the main-process rule: flat `.md` files keep their extension
    // even if the user-typed name doesn't include it. Other entries (bundles,
    // databases, assets) use the name as typed.
    const preservesMd =
      entry.path.toLowerCase().endsWith('.md') && !newName.toLowerCase().endsWith('.md')
    const targetName = preservesMd ? `${newName}.md` : newName
    const predicted = `${dirname(entry.path)}/${targetName}`
    if (wasSelected) navigateToPath(predicted)
    try {
      const result = await window.api.entry.rename({ path: entry.path, newName })
      // Only re-navigate if we didn't pre-navigate, or the server's
      // normalized path differs from our prediction (rare — path normalization).
      if (!wasSelected || result.path !== predicted) navigateToPath(result.path)
    } catch (err) {
      if (wasSelected) navigateToPath(entry.path)
      setError((err as Error).message)
    }
  }

  const handleDelete = async (entry: Entry): Promise<void> => {
    const label =
      entry.kind === 'bundle'
        ? 'bundle'
        : entry.kind === 'database'
          ? 'database'
          : entry.kind
    const isUnc = /^\\\\/.test(entry.path)
    const message = isUnc
      ? `Delete ${label} "${entry.name}"? Workspaces on network paths (\\\\…) have no Recycle Bin — this will permanently delete the file.`
      : `Move ${label} "${entry.name}" to trash?`
    const ok = await window.api.dialog.confirm({
      title: 'Delete entry',
      message,
      danger: true
    })
    if (!ok) return
    // If the entry being deleted is (or contains) the current selection,
    // we need to pick a sensible follow-up selection. For rows inside a
    // database, fall back to the owning database view rather than the
    // empty "Select a document" screen.
    const selectionAffected =
      selectedPath === entry.path ||
      (selectedPath != null && selectedPath.startsWith(entry.path + '/'))
    const fallbackPath: string | null =
      selectionAffected && workspace
        ? (findDatabaseAncestor(workspace.tree, entry.path)?.path ?? null)
        : null
    try {
      await window.api.entry.delete({ path: entry.path })
      if (selectionAffected) selectPath(fallbackPath)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const handleConvertToDatabase = async (entry: Entry): Promise<void> => {
    try {
      await window.api.entry.convertToDatabase({ path: entry.path })
      selectPath(entry.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const handleConvertToBundle = (entry: Entry): void => {
    setBundlePickerFor(entry)
  }

  const handleBundlePickerPick = async (indexChildPath: string): Promise<void> => {
    const target = bundlePickerFor
    setBundlePickerFor(null)
    if (!target) return
    try {
      await window.api.entry.convertToBundle({
        path: target.path,
        indexChildPath
      })
      selectPath(target.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const handleUnwrapDatabase = async (entry: Entry): Promise<void> => {
    try {
      await window.api.entry.unwrapDatabase({ path: entry.path })
      selectPath(entry.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const handleRefresh = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await window.api.workspace.refresh(workspace.root)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setRefreshing(false)
    }
  }

  const handleUnwrapBundle = async (entry: Entry): Promise<void> => {
    try {
      await window.api.entry.unwrapBundle({ path: entry.path })
      selectPath(entry.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const buildMenuItems = (entry: Entry | null): ContextMenuItem[] => {
    if (!entry) {
      return [
        { label: 'New document', onSelect: () => beginCreate(workspace.root, 'document') },
        { label: 'New file', onSelect: () => beginCreate(workspace.root, 'file') },
        { label: 'New folder', onSelect: () => beginCreate(workspace.root, 'folder') },
        { label: 'New bundle', onSelect: () => beginCreate(workspace.root, 'bundle') },
        { label: 'New database', onSelect: () => beginCreate(workspace.root, 'database') }
      ]
    }

    const items: ContextMenuItem[] = []

    // Where "new" lands: inside folders/bundles/databases; otherwise in the parent.
    const createTarget =
      entry.kind === 'folder' || entry.kind === 'bundle' || entry.kind === 'database'
        ? entry.path
        : dirname(entry.path)
    items.push({
      label: 'New document',
      onSelect: () => beginCreate(createTarget, 'document')
    })
    items.push({
      label: 'New file',
      onSelect: () => beginCreate(createTarget, 'file')
    })
    items.push({
      label: 'New folder',
      onSelect: () => beginCreate(createTarget, 'folder')
    })
    items.push({
      label: 'New bundle',
      onSelect: () => beginCreate(createTarget, 'bundle')
    })
    items.push({
      label: 'New database',
      onSelect: () => beginCreate(createTarget, 'database')
    })

    // Convert / unwrap — only make sense for directory-like entries.
    if (entry.kind === 'folder') {
      items.push({
        label: 'Convert to database',
        onSelect: () => void handleConvertToDatabase(entry)
      })
      // Bundle conversion needs at least one .md direct-child.
      const hasMdChild = entry.children.some(
        (c) => c.kind === 'document'
      )
      if (hasMdChild) {
        items.push({
          label: 'Convert to bundle…',
          onSelect: () => handleConvertToBundle(entry)
        })
      }
    } else if (entry.kind === 'database') {
      items.push({
        label: 'Remove database view',
        onSelect: () => void handleUnwrapDatabase(entry)
      })
    } else if (entry.kind === 'bundle') {
      items.push({
        label: 'Unbundle',
        onSelect: () => void handleUnwrapBundle(entry)
      })
    }

    items.push({ label: 'Rename', onSelect: () => setRenamingPath(entry.path) })
    items.push({
      label: 'Reveal in file manager',
      onSelect: () => void window.api.entry.revealInFileManager(entry.path)
    })
    items.push({
      label: 'Open in VS Code',
      onSelect: () =>
        void window.api.shell.openInVSCode(entry.path).catch((err) => {
          setError((err as Error).message)
        })
    })
    items.push({
      label: 'Move to trash',
      danger: true,
      onSelect: () => void handleDelete(entry)
    })

    return items
  }

  return (
    <aside
      className="flex h-full w-64 flex-col border-r border-[var(--c-border)] bg-[var(--c-bg-muted)]"
      onContextMenu={(e) => handleContextMenu(e, null)}
    >
      <div className="flex items-center justify-between px-3 py-3">
        <div className="flex min-w-0 items-center gap-1">
          <button
            onClick={(e) => {
              e.stopPropagation()
              goBack()
            }}
            disabled={!canGoBack}
            title="Back (⌘[)"
            className="rounded p-1 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ArrowLeft size={13} />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              goForward()
            }}
            disabled={!canGoForward}
            title="Forward (⌘])"
            className="rounded p-1 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ArrowRight size={13} />
          </button>
          <span className="ml-1 truncate text-[12px] font-semibold text-[var(--c-text-muted)]">
            {workspace.tree.name || 'Workspace'}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          {onOpenSyncSettings && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                onOpenSyncSettings()
              }}
              title={syncTitle(syncStatus)}
              className={`rounded p-1 hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] ${syncToneClass(syncStatus.state)}`}
            >
              {renderSyncIcon(syncStatus.state)}
            </button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation()
              toggleTerminal()
            }}
            title="Toggle terminal (Ctrl/⌘ `)"
            className={`rounded p-1 hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] ${
              terminalOpen ? 'text-[var(--c-accent)]' : 'text-[var(--c-text-soft)]'
            }`}
          >
            <TerminalSquare size={13} />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              void handleRefresh()
            }}
            disabled={refreshing}
            title="Refresh workspace"
            className="rounded p-1 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] disabled:opacity-40"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : undefined} />
          </button>
        </div>
      </div>
      <div ref={parentRef} className="flex-1 overflow-auto">
        <div
          style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}
        >
          {virtualizer.getVirtualItems().map((vi) => {
            const row = rows[vi.index]
            const key =
              row.type === 'entry' ? row.entry.path : `__create__@${row.parentPath}`
            return (
              <div
                key={key}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${vi.start}px)`,
                  height: ROW_HEIGHT
                }}
              >
                {row.type === 'create' ? (
                  <CreateRow
                    depth={row.depth}
                    kind={row.kind}
                    onCommit={(name) => void commitCreate(name)}
                    onCancel={() => setCreating(null)}
                  />
                ) : (
                  <SidebarRow
                    row={row}
                    selected={selectedPath === row.entry.path}
                    renaming={renamingPath === row.entry.path}
                    onToggleExpand={() => toggleExpanded(row.entry.path)}
                    onSelect={(e) => {
                      // Ctrl/Cmd+click opens in a new tab in the active group;
                      // plain click replaces the active tab's selection.
                      if ((e.ctrlKey || e.metaKey) && row.entry.kind !== 'folder') {
                        openTab(row.entry.path)
                        return
                      }
                      selectPath(row.entry.path)
                      if (row.entry.kind === 'folder') toggleExpanded(row.entry.path)
                    }}
                    onContextMenu={(e) => {
                      e.stopPropagation()
                      handleContextMenu(e, row.entry)
                    }}
                    onCommitRename={(newName) => void handleRename(row.entry, newName)}
                    onCancelRename={() => setRenamingPath(null)}
                  />
                )}
              </div>
            )
          })}
          {rows.length === 0 && (
            <div
              className="flex h-full items-center justify-center px-4 text-center text-xs text-[var(--c-text-soft)]"
              style={{ height: 120 }}
            >
              Empty workspace — right-click to create
            </div>
          )}
        </div>
      </div>
      {onOpenProject && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            onOpenProject()
          }}
          onContextMenu={(e) => e.stopPropagation()}
          className="border-t border-[var(--c-border)] px-3 py-2 text-left text-[12px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text-muted)]"
        >
          Open a different project…
        </button>
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={buildMenuItems(menu.entry)}
          onClose={closeMenu}
        />
      )}
      {bundlePickerFor && (
        <BundleIndexPicker
          entry={bundlePickerFor}
          onPick={(p) => void handleBundlePickerPick(p)}
          onCancel={() => setBundlePickerFor(null)}
        />
      )}
    </aside>
  )
}

function renderSyncIcon(state: string): ReactNode {
  if (state === 'syncing') return <Loader2 size={13} className="animate-spin" />
  if (state === 'error') return <XCircle size={13} />
  if (state === 'idle') return <Cloud size={13} />
  return <CloudOff size={13} />
}

function syncToneClass(state: string): string {
  if (state === 'error') return 'text-[var(--c-danger)]'
  return 'text-[var(--c-text-soft)]'
}

function syncTitle(status: { state: string; lastSyncedAt: string | null; lastError: string | null }): string {
  if (status.state === 'syncing') return 'Sync: syncing…'
  if (status.state === 'error') return `Sync error: ${status.lastError ?? 'unknown'}`
  if (status.state === 'idle') {
    return status.lastSyncedAt
      ? `Sync: last synced ${new Date(status.lastSyncedAt).toLocaleString()}`
      : 'Sync: idle — open settings'
  }
  return 'Sync: disabled — open settings'
}
