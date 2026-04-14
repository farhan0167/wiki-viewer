import { type ReactNode } from 'react'
import type { IndexedDocument, PropertyDef, ViewDefinition } from '@shared/types'
import { groupBy } from '@renderer/lib/query'
import { formatCell } from './format'

interface Props {
  def: ViewDefinition
  rows: IndexedDocument[]
  props: PropertyDef[]
  onOpen(doc: IndexedDocument): void
}

export function ListView({ def, rows, props, onOpen }: Props): ReactNode {
  const sideProps = (def.properties ?? []).filter((p) => p !== 'title')
  const sections = def.groupBy
    ? groupBy(rows, def.groupBy).sort((a, b) => a.key.localeCompare(b.key))
    : [{ key: '', rows }]

  return (
    <div className="flex flex-col gap-4">
      {sections.map((s) => (
        <div key={s.key || '__all'} className="flex flex-col">
          {def.groupBy && (
            <div className="mb-1 flex items-center gap-2 px-1 text-[12px] uppercase tracking-wide text-[var(--c-text-soft)]">
              <span>{s.key || '(none)'}</span>
              <span className="text-[var(--c-text-soft)]">· {s.rows.length}</span>
            </div>
          )}
          <ul className="divide-y divide-[var(--c-border)]">
            {s.rows.map((doc) => (
              <li
                key={doc.path}
                onClick={() => onOpen(doc)}
                className="flex cursor-pointer items-center justify-between gap-4 px-2 py-2 text-[13px] hover:bg-[var(--c-bg-hover)]"
              >
                <span className="min-w-0 flex-1 truncate font-medium text-[var(--c-text)]">
                  {(doc.frontmatter.title as string) || doc.name}
                </span>
                <span className="flex min-w-0 shrink-0 items-center gap-3 text-[12px] text-[var(--c-text-muted)]">
                  {sideProps.map((name) => {
                    const pd = props.find((p) => p.name === name)
                    const v = doc.frontmatter[name]
                    if (v == null || v === '') return null
                    return (
                      <span key={name} className="max-w-[200px] truncate">
                        {formatCell(pd, v)}
                      </span>
                    )
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {rows.length === 0 && (
        <div className="px-3 py-8 text-center text-[12.5px] text-[var(--c-text-soft)]">
          No results
        </div>
      )}
    </div>
  )
}
