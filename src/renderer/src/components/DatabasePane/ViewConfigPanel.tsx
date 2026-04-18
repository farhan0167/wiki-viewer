import { type ReactNode } from 'react'
import type { PropertyDef, ViewDefinition } from '@shared/types'

interface Props {
  def: ViewDefinition
  props: PropertyDef[]
  onChange(next: ViewDefinition): void
}

export function ViewConfigPanel({ def, props, onChange }: Props): ReactNode {
  const propNames = props.map((p) => p.name)
  const selectedProps = def.properties ?? []

  const toggleProp = (name: string): void => {
    const next = selectedProps.includes(name)
      ? selectedProps.filter((p) => p !== name)
      : [...selectedProps, name]
    onChange({ ...def, properties: next })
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
    </div>
  )
}
