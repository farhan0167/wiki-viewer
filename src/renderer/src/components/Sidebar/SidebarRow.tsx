import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  Image as ImageIcon,
  Book,
  FileCode,
  FileQuestion,
  Table2,
  Columns3,
  List as ListIcon,
  LayoutGrid,
  type LucideIcon
} from 'lucide-react'
import type { Entry } from '@shared/types'
import type { EntryRow } from './flatten'

function iconForEntry(entry: Entry): LucideIcon {
  if (entry.kind === 'folder') return Folder
  if (entry.kind === 'bundle') return Book
  if (entry.kind === 'document') return FileText
  if (entry.kind === 'database') {
    if (entry.viewKind === 'board') return Columns3
    if (entry.viewKind === 'list') return ListIcon
    if (entry.viewKind === 'gallery') return LayoutGrid
    return Table2
  }
  const ext = entry.ext
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(ext)) return ImageIcon
  if (
    ['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'java', 'json', 'yaml', 'yml', 'css', 'html'].includes(
      ext
    )
  )
    return FileCode
  return FileQuestion
}

interface Props {
  row: EntryRow
  selected: boolean
  renaming: boolean
  onToggleExpand(): void
  onSelect(e: React.MouseEvent): void
  onContextMenu(e: React.MouseEvent): void
  onCommitRename(newName: string): void
  onCancelRename(): void
}

export function SidebarRow({
  row,
  selected,
  renaming,
  onToggleExpand,
  onSelect,
  onContextMenu,
  onCommitRename,
  onCancelRename
}: Props): ReactNode {
  const { entry, depth, expanded, expandable } = row
  const Icon = iconForEntry(entry)

  const renameRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(entry.name)

  useEffect(() => {
    if (renaming) {
      setDraft(entry.name)
      requestAnimationFrame(() => {
        renameRef.current?.focus()
        renameRef.current?.select()
      })
    }
  }, [renaming, entry.name])

  const indentPx = 6 + depth * 16

  return (
    <div
      onClick={onSelect}
      onContextMenu={onContextMenu}
      className={`group flex h-[26px] cursor-pointer items-center gap-1 pr-2 text-[13.5px] leading-[1.4] transition-colors ${
        selected
          ? 'bg-[var(--c-bg-sel)] text-[var(--c-text)]'
          : 'text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]'
      }`}
      style={{ paddingLeft: indentPx }}
    >
      <button
        className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--c-text-soft)] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
        onClick={(e) => {
          e.stopPropagation()
          if (expandable) onToggleExpand()
        }}
        aria-label={expandable ? (expanded ? 'Collapse' : 'Expand') : undefined}
        style={{ opacity: expandable ? undefined : 0 }}
      >
        {expandable ? (
          expanded ? (
            <ChevronDown size={12} />
          ) : (
            <ChevronRight size={12} />
          )
        ) : null}
      </button>
      <Icon size={18} className="shrink-0 text-[var(--c-text-soft)]" strokeWidth={1.6} />
      {renaming ? (
        <input
          ref={renameRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onCommitRename(draft.trim())
            else if (e.key === 'Escape') onCancelRename()
          }}
          onBlur={() => onCommitRename(draft.trim())}
          className="ml-0.5 flex-1 rounded border border-[var(--c-accent)] bg-[var(--c-surface)] px-1 py-[1px] text-[13.5px] text-[var(--c-text)] outline-none"
        />
      ) : (
        <span className="ml-0.5 truncate">{entry.name}</span>
      )}
    </div>
  )
}
