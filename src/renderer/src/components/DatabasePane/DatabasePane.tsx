import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Settings2, LayoutGrid, List, Columns3, Table2, Plus, ChevronDown } from 'lucide-react'
import type { IndexedDocument, ViewDefinition, ViewKind } from '@shared/types'
import { useSchemaStore, effectiveProperties } from '@renderer/stores/schema'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { findEntryByPath } from '@renderer/lib/tree'
import { ViewRenderer } from '../Views/ViewRenderer'
import { ViewConfigPanel } from './ViewConfigPanel'
import { ContextMenu } from '../ContextMenu'

interface Props {
  /** Absolute path to the database directory. */
  dirPath: string
  name: string
  workspaceRoot: string
  onNavigate(absPath: string): void
}

export function DatabasePane({
  dirPath,
  name,
  workspaceRoot,
  onNavigate
}: Props): ReactNode {
  const [def, setDef] = useState<ViewDefinition | null>(null)
  const [viewPath, setViewPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [configOpen, setConfigOpen] = useState(false)
  const schema = useSchemaStore((s) => s.schema)
  const props = useMemo(
    () => effectiveProperties(schema, def?.schema),
    [schema, def]
  )
  const workspace = useWorkspaceStore((s) => s.workspace)
  const requestTitleFocus = useWorkspaceStore((s) => s.requestTitleFocus)
  const newMenuBtnRef = useRef<HTMLButtonElement>(null)
  const [newMenuPos, setNewMenuPos] = useState<{ x: number; y: number } | null>(null)

  // Resolve the database entry so we can find the actual .wvdb.json path.
  const dbEntry = useMemo(() => {
    if (!workspace) return null
    const e = findEntryByPath(workspace.tree, dirPath)
    return e && e.kind === 'database' ? e : null
  }, [workspace, dirPath])

  // Workspace-relative scope root for the query.
  const scopeRoot = useMemo(() => {
    if (!dbEntry) return undefined
    return dbEntry.relPath
  }, [dbEntry])

  useEffect(() => {
    let cancelled = false
    setError(null)
    if (!dbEntry) return
    const path = dbEntry.viewPath
    setViewPath(path)
    void (async () => {
      try {
        const loaded = await window.api.view.read(path)
        if (!cancelled) setDef(loaded)
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [dbEntry])

  const save = useCallback(
    async (next: ViewDefinition) => {
      if (!viewPath) return
      setDef(next)
      try {
        await window.api.view.write(viewPath, next)
      } catch (err) {
        setError((err as Error).message)
      }
    },
    [viewPath]
  )

  const changeKind = (kind: ViewKind): void => {
    if (!def || def.kind === kind) return
    void save({ ...def, kind })
  }

  const openDoc = (doc: IndexedDocument): void => {
    onNavigate(doc.path)
  }

  const handleNewRow = async (kind: 'document' | 'bundle'): Promise<void> => {
    if (!def) return
    // Seed from active eq-filters and the groupBy's first existing value if any.
    const seed: Record<string, unknown> = {}
    for (const f of def.filters ?? []) {
      if (f.op === 'eq' && f.value != null && f.value !== '') {
        seed[f.property] = f.value
      }
    }
    const base = 'Untitled'
    // For documents we compare against `<base>.md`; for bundles against the bare dir name.
    const siblingNames = new Set((dbEntry?.children ?? []).map((c) => c.name))
    const clashes = (candidate: string): boolean =>
      kind === 'document'
        ? siblingNames.has(`${candidate}.md`)
        : siblingNames.has(candidate)
    let candidate = base
    let n = 2
    while (clashes(candidate)) {
      candidate = `${base} ${n++}`
    }
    try {
      const result = await window.api.entry.createRow({
        databasePath: dirPath,
        name: candidate,
        kind,
        seed
      })
      requestTitleFocus(result.path)
      onNavigate(result.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const openNewMenu = (): void => {
    const rect = newMenuBtnRef.current?.getBoundingClientRect()
    if (!rect) return
    setNewMenuPos({ x: rect.right - 200, y: rect.bottom + 4 })
  }

  if (error) {
    return (
      <div className="p-8 text-[13px] text-[var(--c-danger)]">
        <div className="font-medium">Failed to load view</div>
        <div className="mt-1 opacity-80">{error}</div>
      </div>
    )
  }
  if (!def) {
    return <div className="p-8 text-[13px] text-[var(--c-text-soft)]">Loading…</div>
  }

  return (
    <div className="flex h-full w-full flex-col bg-[var(--c-bg)]">
      <div className="flex items-center justify-between px-4 py-1.5 text-[12px] text-[var(--c-text-soft)]">
        <span className="truncate">{dirPath}</span>
        <SegmentedKind kind={def.kind} onChange={changeKind} />
      </div>
      <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-4 overflow-auto px-8 pt-10 pb-16">
        <div className="flex items-end justify-between gap-4">
          <input
            value={def.title ?? name}
            onChange={(e) => setDef({ ...def, title: e.target.value })}
            onBlur={() => {
              if (def) void save(def)
            }}
            className="min-w-0 flex-1 border-none bg-transparent font-[var(--font-serif)] text-[32px] font-bold leading-[1.3] tracking-[-0.01em] text-[var(--c-text)] placeholder:text-[var(--c-text-soft)] focus:outline-none"
          />
          <div className="inline-flex overflow-hidden rounded bg-[var(--c-accent)] text-[12px] text-white">
            <button
              onClick={() => void handleNewRow('document')}
              className="inline-flex items-center gap-1 px-2 py-1 hover:brightness-110"
            >
              <Plus size={12} /> New
            </button>
            <button
              ref={newMenuBtnRef}
              onClick={openNewMenu}
              title="New row options"
              aria-label="New row options"
              className="inline-flex items-center border-l border-white/20 px-1.5 py-1 hover:brightness-110"
            >
              <ChevronDown size={12} />
            </button>
          </div>
          <button
            onClick={() => setConfigOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded border border-[var(--c-border)] px-2 py-1 text-[12px] text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]"
          >
            <Settings2 size={12} /> Configure
          </button>
        </div>

        {configOpen && (
          <ViewConfigPanel
            def={def}
            props={props}
            onChange={(next) => void save(next)}
          />
        )}

        <div className="mt-4">
          <ViewRenderer
            def={def}
            workspaceRoot={workspaceRoot}
            scopeRoot={scopeRoot}
            dbSchema={def.schema}
            onDefChange={(next) => void save(next)}
            onOpen={openDoc}
          />
        </div>
      </div>
      {newMenuPos && (
        <ContextMenu
          x={newMenuPos.x}
          y={newMenuPos.y}
          items={[
            { label: 'New document', onSelect: () => void handleNewRow('document') },
            { label: 'New bundle', onSelect: () => void handleNewRow('bundle') }
          ]}
          onClose={() => setNewMenuPos(null)}
        />
      )}
    </div>
  )
}

function SegmentedKind({
  kind,
  onChange
}: {
  kind: ViewKind
  onChange(k: ViewKind): void
}): ReactNode {
  const items: { id: ViewKind; label: string; icon: ReactNode }[] = [
    { id: 'table', label: 'Table', icon: <Table2 size={12} /> },
    { id: 'board', label: 'Board', icon: <Columns3 size={12} /> },
    { id: 'list', label: 'List', icon: <List size={12} /> },
    { id: 'gallery', label: 'Gallery', icon: <LayoutGrid size={12} /> }
  ]
  return (
    <div className="flex items-center gap-[2px] rounded-md bg-[var(--c-bg-muted)] p-[2px]">
      {items.map((it) => (
        <button
          key={it.id}
          onClick={() => onChange(it.id)}
          className={`inline-flex items-center gap-1 rounded px-2 py-[3px] text-[12px] transition-colors ${
            kind === it.id
              ? 'bg-[var(--c-surface)] text-[var(--c-text)] shadow-sm'
              : 'text-[var(--c-text-muted)] hover:text-[var(--c-text)]'
          }`}
        >
          {it.icon}
          {it.label}
        </button>
      ))}
    </div>
  )
}
