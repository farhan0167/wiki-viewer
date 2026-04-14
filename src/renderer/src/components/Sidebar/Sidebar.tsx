import { useMemo, useRef, useState, type ReactNode } from 'react'
import { dirname } from '@renderer/lib/path'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { Entry, NewEntryKind } from '@shared/types'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { flattenTree, type CreateRequest, type FlatRow } from './flatten'
import { SidebarRow } from './SidebarRow'
import { CreateRow } from './CreateRow'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'

const ROW_HEIGHT = 28

interface MenuState {
  x: number
  y: number
  entry: Entry | null
}

interface SidebarProps {
  onOpenProject?: () => void
}

export function Sidebar({ onOpenProject }: SidebarProps = {}): ReactNode {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const expanded = useWorkspaceStore((s) => s.expanded)
  const selectedPath = useWorkspaceStore((s) => s.selectedPath)
  const toggleExpanded = useWorkspaceStore((s) => s.toggleExpanded)
  const setExpanded = useWorkspaceStore((s) => s.setExpanded)
  const selectPath = useWorkspaceStore((s) => s.selectPath)
  const setError = useWorkspaceStore((s) => s.setError)

  const [menu, setMenu] = useState<MenuState | null>(null)
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [creating, setCreating] = useState<CreateRequest | null>(null)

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
      selectPath(result.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const handleRename = async (entry: Entry, newName: string): Promise<void> => {
    setRenamingPath(null)
    if (!newName || newName === entry.name) return
    try {
      const result = await window.api.entry.rename({ path: entry.path, newName })
      selectPath(result.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const handleDelete = async (entry: Entry): Promise<void> => {
    const label = entry.kind === 'bundle' ? 'bundle' : entry.kind
    // Network (UNC) paths on Windows have no Recycle Bin; warn the user that we
    // may fall back to a permanent delete.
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
    try {
      await window.api.entry.delete({ path: entry.path })
      if (selectedPath === entry.path) selectPath(null)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const buildMenuItems = (entry: Entry | null): ContextMenuItem[] => {
    if (!entry) {
      return [
        { label: 'New document', onSelect: () => beginCreate(workspace.root, 'document') },
        { label: 'New bundle', onSelect: () => beginCreate(workspace.root, 'bundle') },
        { label: 'New database', onSelect: () => beginCreate(workspace.root, 'database') }
      ]
    }

    const items: ContextMenuItem[] = []

    // For folders/bundles, create inside them. For documents/assets, create in their parent dir.
    const createTarget =
      entry.kind === 'folder' || entry.kind === 'bundle' ? entry.path : dirname(entry.path)
    items.push({
      label: 'New document',
      onSelect: () => beginCreate(createTarget, 'document')
    })
    items.push({
      label: 'New bundle',
      onSelect: () => beginCreate(createTarget, 'bundle')
    })
    items.push({
      label: 'New database',
      onSelect: () => beginCreate(createTarget, 'database')
    })

    items.push({ label: 'Rename', onSelect: () => setRenamingPath(entry.path) })
    items.push({
      label: 'Reveal in file manager',
      onSelect: () => void window.api.entry.revealInFileManager(entry.path)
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
        <span className="truncate text-[12px] font-semibold text-[var(--c-text-muted)]">
          {workspace.tree.name || 'Workspace'}
        </span>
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
                    onSelect={() => {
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
    </aside>
  )
}
