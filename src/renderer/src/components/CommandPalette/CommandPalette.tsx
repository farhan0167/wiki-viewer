import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FileText, Book, Table2, Sun, Moon, Monitor, Cloud, CloudDownload } from 'lucide-react'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useIndexStore } from '@renderer/stores/index'
import { useSettingsStore } from '@renderer/stores/settings'
import type { Entry, FolderEntry } from '@shared/types'

interface Props {
  onClose(): void
  onNavigate(absPath: string): void
  onOpenSyncSettings?(): void
  onOpenCloneFromRemote?(): void
}

interface Item {
  id: string
  kind: string
  title: string
  subtitle?: string
  action: () => void
  icon: ReactNode
}

function flattenNavigable(root: FolderEntry): Entry[] {
  const out: Entry[] = []
  const walk = (entries: Entry[]): void => {
    for (const e of entries) {
      if (e.kind === 'document' || e.kind === 'bundle' || e.kind === 'database') out.push(e)
      if (e.kind === 'folder' || e.kind === 'bundle') walk(e.children)
    }
  }
  walk(root.children)
  return out
}

export function CommandPalette({
  onClose,
  onNavigate,
  onOpenSyncSettings,
  onOpenCloneFromRemote
}: Props): ReactNode {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const documents = useIndexStore((s) => s.documents)
  const setTheme = useSettingsStore((s) => s.setTheme)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const entries = useMemo(
    () => (workspace ? flattenNavigable(workspace.tree) : []),
    [workspace]
  )

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase()

    const entryItems: Item[] = entries.map((e) => {
      const title =
        e.kind === 'document'
          ? documents.find((d) => d.path === e.path)?.frontmatter.title
          : undefined
      const displayTitle = typeof title === 'string' && title ? title : e.name
      const subtitle = e.relPath
      const iconNode =
        e.kind === 'bundle' ? (
          <Book size={14} />
        ) : e.kind === 'database' ? (
          <Table2 size={14} />
        ) : (
          <FileText size={14} />
        )
      return {
        id: `entry:${e.path}`,
        kind: e.kind,
        title: displayTitle,
        subtitle,
        action: () => onNavigate(e.path),
        icon: iconNode
      }
    })

    const actions: Item[] = [
      {
        id: 'theme:light',
        kind: 'action',
        title: 'Theme: Light',
        action: () => void setTheme('light'),
        icon: <Sun size={14} />
      },
      {
        id: 'theme:dark',
        kind: 'action',
        title: 'Theme: Dark',
        action: () => void setTheme('dark'),
        icon: <Moon size={14} />
      },
      {
        id: 'theme:system',
        kind: 'action',
        title: 'Theme: System',
        action: () => void setTheme('system'),
        icon: <Monitor size={14} />
      }
    ]

    if (onOpenSyncSettings) {
      actions.push({
        id: 'sync:settings',
        kind: 'action',
        title: 'Sync: Open settings',
        action: () => onOpenSyncSettings(),
        icon: <Cloud size={14} />
      })
    }

    if (onOpenCloneFromRemote) {
      actions.push({
        id: 'sync:clone',
        kind: 'action',
        title: 'Sync: Open project from remote',
        action: () => onOpenCloneFromRemote(),
        icon: <CloudDownload size={14} />
      })
    }

    const all = [...entryItems, ...actions]
    if (!q) return all.slice(0, 50)
    const scored = all
      .map((it) => {
        const hay = (it.title + ' ' + (it.subtitle ?? '')).toLowerCase()
        const idx = hay.indexOf(q)
        return { it, idx }
      })
      .filter((x) => x.idx >= 0)
      .sort((a, b) => a.idx - b.idx || a.it.title.localeCompare(b.it.title))
      .map((x) => x.it)
    return scored.slice(0, 50)
  }, [entries, documents, query, onNavigate, setTheme, onOpenSyncSettings, onOpenCloneFromRemote])

  useEffect(() => {
    setActive(0)
  }, [query])

  const runItem = (it: Item): void => {
    it.action()
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="mt-[14vh] w-[560px] overflow-hidden rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Jump to document, or run command…"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((a) => Math.min(a + 1, items.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((a) => Math.max(a - 1, 0))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (items[active]) runItem(items[active])
            } else if (e.key === 'Escape') {
              onClose()
            }
          }}
          className="w-full border-b border-[var(--c-border)] bg-transparent px-4 py-3 text-[14px] text-[var(--c-text)] placeholder:text-[var(--c-text-soft)] focus:outline-none"
        />
        <div className="max-h-[50vh] overflow-y-auto py-1">
          {items.map((it, i) => (
            <button
              key={it.id}
              onMouseEnter={() => setActive(i)}
              onClick={() => runItem(it)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] ${
                i === active ? 'bg-[var(--c-bg-hover)]' : ''
              }`}
            >
              <span className="text-[var(--c-text-soft)]">{it.icon}</span>
              <span className="min-w-0 flex-1 truncate text-[var(--c-text)]">{it.title}</span>
              {it.subtitle && (
                <span className="truncate text-[12px] text-[var(--c-text-soft)]">
                  {it.subtitle}
                </span>
              )}
            </button>
          ))}
          {items.length === 0 && (
            <div className="px-3 py-6 text-center text-[12.5px] text-[var(--c-text-soft)]">
              No matches
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
