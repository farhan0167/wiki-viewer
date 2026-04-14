import { type ReactNode } from 'react'
import type { IndexedDocument, PropertyDef, ViewDefinition } from '@shared/types'
import { asString } from '@renderer/lib/query'
import { formatCell } from './format'

interface Props {
  def: ViewDefinition
  rows: IndexedDocument[]
  props: PropertyDef[]
  onOpen(doc: IndexedDocument): void
}

export function TableView({ def, rows, props, onOpen }: Props): ReactNode {
  const columnNames = def.properties?.length
    ? def.properties
    : ['title', 'tags', 'updated']
  const columns = columnNames.map((name) => ({
    name,
    def: props.find((p) => p.name === name)
  }))

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-[var(--c-border)] text-left text-[12px] text-[var(--c-text-soft)]">
            {columns.map((c) => (
              <th key={c.name} className="px-3 py-2 font-normal">
                {c.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((doc) => (
            <tr
              key={doc.path}
              onClick={() => onOpen(doc)}
              className="cursor-pointer border-b border-[var(--c-border)] hover:bg-[var(--c-bg-hover)]"
            >
              {columns.map((c, i) => {
                const raw = doc.frontmatter[c.name]
                const formatted = formatCell(c.def, raw)
                const isTitle = i === 0
                return (
                  <td key={c.name} className="truncate px-3 py-2 align-top">
                    {isTitle ? (
                      <span className="font-medium text-[var(--c-text)]">
                        {formatted || doc.name || asString(raw)}
                      </span>
                    ) : (
                      <span className="text-[var(--c-text-muted)]">{formatted}</span>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td
                colSpan={columns.length}
                className="px-3 py-8 text-center text-[12.5px] text-[var(--c-text-soft)]"
              >
                No results
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
