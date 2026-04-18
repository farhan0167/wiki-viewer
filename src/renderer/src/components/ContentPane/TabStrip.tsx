import { useState, type ReactNode } from 'react'
import { X, Plus } from 'lucide-react'
import { useWorkspaceStore, type Tab, type TabGroup } from '../../stores/workspace'
import { useIndexStore } from '../../stores/index'
import { basename } from '../../lib/path'

interface Props {
  group: TabGroup
  /** Optional controls rendered at the right edge of the strip (e.g. split button). */
  rightSlot?: ReactNode
}

const TAB_MAX_CHARS = 24
const DRAG_MIME = 'application/x-wikiview-tab'

function truncate(s: string): string {
  if (s.length <= TAB_MAX_CHARS) return s
  return s.slice(0, TAB_MAX_CHARS - 1) + '…'
}

/**
 * Compute a display title for a tab. Preference order:
 *  1. `title` from the indexed frontmatter
 *  2. filename (without `.md`)
 *  3. "Untitled" for empty tabs
 */
function useTabTitle(tab: Tab): string {
  const documents = useIndexStore((s) => s.documents)
  if (!tab.selectedPath) return 'Untitled'
  const doc = documents.find((d) => d.path === tab.selectedPath)
  const fmTitle = doc?.frontmatter.title
  if (typeof fmTitle === 'string' && fmTitle.trim()) return truncate(fmTitle.trim())
  const base = basename(tab.selectedPath).replace(/\.md$/i, '')
  return truncate(base || 'Untitled')
}

interface TabItemProps {
  tab: Tab
  group: TabGroup
  isActive: boolean
}

function TabItem({ tab, group, isActive }: TabItemProps): ReactNode {
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab)
  const closeTab = useWorkspaceStore((s) => s.closeTab)
  const moveTab = useWorkspaceStore((s) => s.moveTab)
  const title = useTabTitle(tab)
  const [hoverSide, setHoverSide] = useState<'left' | 'right' | null>(null)

  const onDragStart = (e: React.DragEvent): void => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(
      DRAG_MIME,
      JSON.stringify({ fromGroupId: group.id, tabId: tab.id })
    )
  }

  const onDragOver = (e: React.DragEvent): void => {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const mid = rect.left + rect.width / 2
    setHoverSide(e.clientX < mid ? 'left' : 'right')
  }

  const onDragLeave = (): void => setHoverSide(null)

  const onDrop = (e: React.DragEvent): void => {
    const raw = e.dataTransfer.getData(DRAG_MIME)
    setHoverSide(null)
    if (!raw) return
    e.preventDefault()
    e.stopPropagation()
    let parsed: { fromGroupId: string; tabId: string }
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const mid = rect.left + rect.width / 2
    const insertAfter = e.clientX >= mid
    // Compute destination index relative to the *target* group's current tabs.
    const targetTabs = group.tabs
    const targetIdx = targetTabs.findIndex((t) => t.id === tab.id)
    if (targetIdx < 0) return
    const destIndex = insertAfter ? targetIdx + 1 : targetIdx
    moveTab(parsed.fromGroupId, parsed.tabId, group.id, destIndex)
  }

  return (
    <div
      draggable
      onClick={(e) => {
        e.stopPropagation()
        setActiveTab(group.id, tab.id)
      }}
      onMouseDown={(e) => {
        // Middle-click closes tab.
        if (e.button === 1) {
          e.preventDefault()
          closeTab(group.id, tab.id)
        }
      }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      title={tab.selectedPath ?? 'Untitled'}
      className={`group relative flex h-full min-w-0 max-w-[220px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-[var(--c-border)] px-3 text-[12.5px] transition-colors ${
        isActive
          ? 'bg-[var(--c-bg)] text-[var(--c-text)]'
          : 'text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]'
      }`}
    >
      {hoverSide === 'left' && (
        <span className="absolute left-0 top-0 h-full w-[2px] bg-[var(--c-accent)]" />
      )}
      <span className="truncate">{title}</span>
      <button
        onClick={(e) => {
          e.stopPropagation()
          closeTab(group.id, tab.id)
        }}
        className="shrink-0 rounded p-[2px] text-[var(--c-text-soft)] opacity-0 hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] group-hover:opacity-100"
        title="Close (Ctrl/⌘ W)"
      >
        <X size={11} />
      </button>
      {hoverSide === 'right' && (
        <span className="absolute right-0 top-0 h-full w-[2px] bg-[var(--c-accent)]" />
      )}
    </div>
  )
}

export function TabStrip({ group, rightSlot }: Props): ReactNode {
  const openTab = useWorkspaceStore((s) => s.openTab)
  const moveTab = useWorkspaceStore((s) => s.moveTab)
  const [trailingHover, setTrailingHover] = useState(false)

  // Catch drops on the trailing whitespace — treat as "append to this group".
  const onTrailingDragOver = (e: React.DragEvent): void => {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setTrailingHover(true)
  }
  const onTrailingDrop = (e: React.DragEvent): void => {
    const raw = e.dataTransfer.getData(DRAG_MIME)
    setTrailingHover(false)
    if (!raw) return
    e.preventDefault()
    let parsed: { fromGroupId: string; tabId: string }
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    moveTab(parsed.fromGroupId, parsed.tabId, group.id, group.tabs.length)
  }

  return (
    <div className="flex h-8 shrink-0 items-stretch border-b border-[var(--c-border)] bg-[var(--c-bg-muted)]">
      <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
        {group.tabs.map((tab) => (
          <TabItem
            key={tab.id}
            tab={tab}
            group={group}
            isActive={tab.id === group.activeTabId}
          />
        ))}
        <div
          onDragOver={onTrailingDragOver}
          onDragLeave={() => setTrailingHover(false)}
          onDrop={onTrailingDrop}
          className={`flex flex-1 items-center px-1 ${
            trailingHover ? 'border-l-2 border-[var(--c-accent)]' : ''
          }`}
        >
          <button
            onClick={(e) => {
              e.stopPropagation()
              openTab(null, group.id)
            }}
            title="New tab (Ctrl/⌘ T)"
            className="rounded p-1 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
          >
            <Plus size={12} />
          </button>
        </div>
      </div>
      {rightSlot && (
        <div className="flex shrink-0 items-center border-l border-[var(--c-border)] px-1">
          {rightSlot}
        </div>
      )}
    </div>
  )
}
