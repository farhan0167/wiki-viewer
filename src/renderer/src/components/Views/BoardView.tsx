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

export function BoardView({ def, rows, props, onOpen }: Props): ReactNode {
  const groupProp = def.groupBy ?? 'status'
  const groups = groupBy(rows, groupProp)
  const sortedGroups = groups.sort((a, b) => a.key.localeCompare(b.key))
  const cardProps = (def.properties ?? []).filter((p) => p !== 'title' && p !== groupProp)

  return (
    <div className="flex gap-3 overflow-x-auto px-1 py-1">
      {sortedGroups.map((g) => (
        <div
          key={g.key || '__empty'}
          className="flex w-72 shrink-0 flex-col rounded-md bg-[var(--c-bg-muted)] p-2"
        >
          <div className="mb-2 flex items-center justify-between px-1 text-[12px] text-[var(--c-text-muted)]">
            <span className="font-medium">{g.key || '(none)'}</span>
            <span className="text-[var(--c-text-soft)]">{g.rows.length}</span>
          </div>
          <div className="flex flex-col gap-2">
            {g.rows.map((doc) => (
              <button
                key={doc.path}
                onClick={() => onOpen(doc)}
                className="flex flex-col gap-1.5 rounded border border-[var(--c-border)] bg-[var(--c-surface)] p-2 text-left text-[13px] shadow-sm hover:border-[var(--c-border-strong)]"
              >
                <span className="truncate font-medium text-[var(--c-text)]">
                  {(doc.frontmatter.title as string) || doc.name}
                </span>
                {cardProps.map((name) => {
                  const pd = props.find((p) => p.name === name)
                  const v = doc.frontmatter[name]
                  if (v == null || v === '') return null
                  return (
                    <div
                      key={name}
                      className="flex items-center gap-1 text-[12px] text-[var(--c-text-muted)]"
                    >
                      <span className="text-[var(--c-text-soft)]">{name}:</span>
                      <span className="truncate">{formatCell(pd, v)}</span>
                    </div>
                  )
                })}
              </button>
            ))}
          </div>
        </div>
      ))}
      {groups.length === 0 && (
        <div className="px-3 py-8 text-[12.5px] text-[var(--c-text-soft)]">No results</div>
      )}
    </div>
  )
}
