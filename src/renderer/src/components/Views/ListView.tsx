import { type ReactNode } from 'react'
import type { IndexedDocument, PropertyDef, ViewDefinition } from '@shared/types'
import { asString, groupBy } from '@renderer/lib/query'
import { formatCell } from './format'

interface Props {
  def: ViewDefinition
  rows: IndexedDocument[]
  props: PropertyDef[]
  onOpen(doc: IndexedDocument): void
}

const MAX_CHIPS_PER_PROP = 2

export function ListView({ def, rows, props, onOpen }: Props): ReactNode {
  const sideProps = (def.properties ?? []).filter((p) => p !== 'title')
  const sections = def.groupBy
    ? groupBy(rows, def.groupBy).sort((a, b) => a.key.localeCompare(b.key))
    : [{ key: '', rows }]

  return (
    <div className="flex flex-col gap-6">
      {sections.map((s) => (
        <section key={s.key || '__all'} className="flex flex-col">
          {def.groupBy && (
            <div className="mb-2 flex items-baseline justify-between border-b border-[var(--c-border)] pb-1.5">
              <h3 className="text-[13px] font-semibold tracking-tight text-[var(--c-text)]">
                {s.key || <span className="text-[var(--c-text-soft)]">No {def.groupBy}</span>}
              </h3>
              <span className="text-[11px] tracking-[0.04em] text-[var(--c-text-soft)] uppercase">
                {s.rows.length}
              </span>
            </div>
          )}
          <ul className="divide-y divide-[var(--c-border)]">
            {s.rows.map((doc) => (
              <li
                key={doc.path}
                onClick={() => onOpen(doc)}
                className="flex cursor-pointer items-center gap-4 px-2 py-2 text-[13px] hover:bg-[var(--c-bg-hover)]"
              >
                <span className="min-w-0 flex-1 truncate font-medium text-[var(--c-text)]">
                  {(doc.frontmatter.title as string) || doc.name}
                </span>
                {sideProps.length > 0 && (
                  <div className="flex min-w-0 shrink-0 items-center gap-2 text-[12px] text-[var(--c-text-muted)]">
                    {sideProps.map((name) => {
                      const pd = props.find((p) => p.name === name)
                      const v = doc.frontmatter[name]
                      if (v == null || v === '') return null
                      return (
                        <SideProp key={name} def={pd} value={v} />
                      )
                    })}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {rows.length === 0 && (
        <div className="px-3 py-8 text-center text-[12.5px] text-[var(--c-text-soft)]">
          No results
        </div>
      )}
    </div>
  )
}

/** Inline renderer for one property in the right rail. Keeps multiselects
 *  from sprawling across many chips — shows up to N and a "+k" overflow. */
function SideProp({
  def,
  value
}: {
  def: PropertyDef | undefined
  value: unknown
}): ReactNode {
  if (def?.type === 'multiselect') {
    const arr = (Array.isArray(value) ? value : [value]).filter(
      (v) => v != null && v !== ''
    )
    if (arr.length === 0) return null
    const shown = arr.slice(0, MAX_CHIPS_PER_PROP)
    const overflow = arr.length - shown.length
    return (
      <span className="flex max-w-[260px] items-center gap-1 overflow-hidden">
        {shown.map((t, i) => (
          <span
            key={`${i}-${asString(t)}`}
            className="shrink-0 rounded bg-[var(--c-accent-soft)] px-1.5 py-[1px] text-[11.5px] text-[var(--c-accent)]"
          >
            {asString(t)}
          </span>
        ))}
        {overflow > 0 && (
          <span className="shrink-0 text-[11px] text-[var(--c-text-soft)]">
            +{overflow}
          </span>
        )}
      </span>
    )
  }
  return <span className="max-w-[200px] truncate">{formatCell(def, value)}</span>
}
