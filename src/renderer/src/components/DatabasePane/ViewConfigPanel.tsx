import { type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import type {
  FilterOp,
  PropertyDef,
  ViewDefinition,
  ViewFilter,
  ViewSort
} from '@shared/types'

interface Props {
  def: ViewDefinition
  props: PropertyDef[]
  onChange(next: ViewDefinition): void
}

const FILTER_OPS: FilterOp[] = [
  'eq',
  'neq',
  'contains',
  'not-contains',
  'has',
  'not-has',
  'gt',
  'lt',
  'gte',
  'lte',
  'empty',
  'not-empty'
]

export function ViewConfigPanel({ def, props, onChange }: Props): ReactNode {
  const propNames = props.map((p) => p.name)
  const selectedProps = def.properties ?? []

  const toggleProp = (name: string): void => {
    const next = selectedProps.includes(name)
      ? selectedProps.filter((p) => p !== name)
      : [...selectedProps, name]
    onChange({ ...def, properties: next })
  }

  const addFilter = (): void => {
    const f: ViewFilter = { property: propNames[0] ?? 'title', op: 'contains', value: '' }
    onChange({ ...def, filters: [...(def.filters ?? []), f] })
  }
  const updateFilter = (i: number, patch: Partial<ViewFilter>): void => {
    const next = (def.filters ?? []).map((f, idx) => (idx === i ? { ...f, ...patch } : f))
    onChange({ ...def, filters: next })
  }
  const removeFilter = (i: number): void => {
    onChange({ ...def, filters: (def.filters ?? []).filter((_, idx) => idx !== i) })
  }

  const addSort = (): void => {
    const s: ViewSort = { property: propNames[0] ?? 'title', direction: 'asc' }
    onChange({ ...def, sort: [...(def.sort ?? []), s] })
  }
  const updateSort = (i: number, patch: Partial<ViewSort>): void => {
    const next = (def.sort ?? []).map((s, idx) => (idx === i ? { ...s, ...patch } : s))
    onChange({ ...def, sort: next })
  }
  const removeSort = (i: number): void => {
    onChange({ ...def, sort: (def.sort ?? []).filter((_, idx) => idx !== i) })
  }

  const sctl =
    'rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-1.5 py-[3px] text-[12px]'

  return (
    <div className="flex flex-col gap-4 rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] p-3 text-[12.5px]">
      {/* Scope */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-20 text-[var(--c-text-soft)]">Scope</span>
        <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--c-text-muted)]">
          <input
            type="checkbox"
            checked={def.scope?.recursive ?? true}
            onChange={(e) =>
              onChange({
                ...def,
                scope: { ...(def.scope ?? {}), recursive: e.target.checked }
              })
            }
            className="accent-[var(--c-accent)]"
          />
          Include nested folders
        </label>
      </div>

      {/* Visible properties */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-20 text-[var(--c-text-soft)]">Columns</span>
        {propNames.map((n) => {
          const on = selectedProps.includes(n)
          return (
            <button
              key={n}
              onClick={() => toggleProp(n)}
              className={`rounded px-2 py-[2px] text-[12px] transition-colors ${
                on
                  ? 'bg-[var(--c-accent-soft)] text-[var(--c-accent)]'
                  : 'bg-[var(--c-surface)] text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]'
              }`}
            >
              {n}
            </button>
          )
        })}
      </div>

      {/* Group by (board/list/gallery) */}
      {(def.kind === 'board' || def.kind === 'list') && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-20 text-[var(--c-text-soft)]">Group by</span>
          <select
            value={def.groupBy ?? ''}
            onChange={(e) =>
              onChange({ ...def, groupBy: e.target.value || undefined })
            }
            className={sctl}
          >
            <option value="">(none)</option>
            {propNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      )}

      {def.kind === 'gallery' && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-20 text-[var(--c-text-soft)]">Cover prop</span>
          <input
            value={def.coverProperty ?? ''}
            onChange={(e) =>
              onChange({ ...def, coverProperty: e.target.value || undefined })
            }
            placeholder="e.g. cover"
            className={sctl + ' w-52'}
          />
        </div>
      )}

      {/* Filters */}
      <div>
        <div className="mb-1 flex items-center gap-2">
          <span className="w-20 text-[var(--c-text-soft)]">Filters</span>
          <button
            onClick={addFilter}
            className="inline-flex items-center gap-1 rounded px-1.5 py-[2px] text-[12px] text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]"
          >
            <Plus size={11} /> Add
          </button>
        </div>
        <div className="flex flex-col gap-1.5 pl-[88px]">
          {(def.filters ?? []).map((f, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <select
                value={f.property}
                onChange={(e) => updateFilter(i, { property: e.target.value })}
                className={sctl}
              >
                {propNames.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <select
                value={f.op}
                onChange={(e) => updateFilter(i, { op: e.target.value as FilterOp })}
                className={sctl}
              >
                {FILTER_OPS.map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
              {f.op !== 'empty' && f.op !== 'not-empty' && (
                <input
                  value={typeof f.value === 'string' ? f.value : ''}
                  onChange={(e) => updateFilter(i, { value: e.target.value })}
                  placeholder="value"
                  className={sctl + ' w-48'}
                />
              )}
              <button
                onClick={() => removeFilter(i)}
                className="rounded p-1 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-danger)]"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Sort */}
      <div>
        <div className="mb-1 flex items-center gap-2">
          <span className="w-20 text-[var(--c-text-soft)]">Sort</span>
          <button
            onClick={addSort}
            className="inline-flex items-center gap-1 rounded px-1.5 py-[2px] text-[12px] text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]"
          >
            <Plus size={11} /> Add
          </button>
        </div>
        <div className="flex flex-col gap-1.5 pl-[88px]">
          {(def.sort ?? []).map((s, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <select
                value={s.property}
                onChange={(e) => updateSort(i, { property: e.target.value })}
                className={sctl}
              >
                {propNames.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <select
                value={s.direction}
                onChange={(e) =>
                  updateSort(i, { direction: e.target.value as 'asc' | 'desc' })
                }
                className={sctl}
              >
                <option value="asc">asc</option>
                <option value="desc">desc</option>
              </select>
              <button
                onClick={() => removeSort(i)}
                className="rounded p-1 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-danger)]"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
