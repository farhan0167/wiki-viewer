import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Settings2, LayoutGrid, List, Columns3, Table2 } from 'lucide-react'
import type { IndexedDocument, ViewDefinition, ViewKind } from '@shared/types'
import { useSchemaStore, effectiveProperties } from '@renderer/stores/schema'
import { ViewRenderer } from '../Views/ViewRenderer'
import { ViewConfigPanel } from './ViewConfigPanel'

interface Props {
  filePath: string
  name: string
  workspaceRoot: string
  onNavigate(absPath: string): void
}

export function DatabasePane({
  filePath,
  name,
  workspaceRoot,
  onNavigate
}: Props): ReactNode {
  const [def, setDef] = useState<ViewDefinition | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [configOpen, setConfigOpen] = useState(false)
  const schema = useSchemaStore((s) => s.schema)
  const props = useMemo(() => effectiveProperties(schema), [schema])

  useEffect(() => {
    let cancelled = false
    setError(null)
    void (async () => {
      try {
        const loaded = await window.api.view.read(filePath)
        if (!cancelled) setDef(loaded)
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [filePath])

  const save = useCallback(
    async (next: ViewDefinition) => {
      setDef(next)
      try {
        await window.api.view.write(filePath, next)
      } catch (err) {
        setError((err as Error).message)
      }
    },
    [filePath]
  )

  const changeKind = (kind: ViewKind): void => {
    if (!def || def.kind === kind) return
    void save({ ...def, kind })
  }

  const openDoc = (doc: IndexedDocument): void => {
    onNavigate(doc.path)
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
        <span className="truncate">{filePath}</span>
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
            className="min-w-0 flex-1 border-none bg-transparent font-[var(--font-serif)] text-[32px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--c-text)] placeholder:text-[var(--c-text-soft)] focus:outline-none"
          />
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
          <ViewRenderer def={def} workspaceRoot={workspaceRoot} onOpen={openDoc} />
        </div>
      </div>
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
