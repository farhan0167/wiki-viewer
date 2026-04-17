import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { IndexedDocument, PropertyDef, PropertyType, ViewDefinition } from '@shared/types'
import { asString } from '@renderer/lib/query'
import { formatCell } from './format'

interface Props {
  def: ViewDefinition
  rows: IndexedDocument[]
  props: PropertyDef[]
  onDefChange?: (next: ViewDefinition) => void
  onOpen(doc: IndexedDocument): void
}

const MIN_WIDTH = 60
const DEFAULT_WIDTH = 160
const TITLE_WIDTH = 260
const WIDTH_BY_TYPE: Partial<Record<PropertyType, number>> = {
  checkbox: 80,
  number: 100,
  select: 140,
  date: 140,
  datetime: 170,
  url: 220,
  multiselect: 200
}

function defaultWidth(def: PropertyDef | undefined, isTitle: boolean): number {
  if (isTitle) return TITLE_WIDTH
  if (def && WIDTH_BY_TYPE[def.type]) return WIDTH_BY_TYPE[def.type] as number
  return DEFAULT_WIDTH
}

export function TableView({ def, rows, props, onDefChange, onOpen }: Props): ReactNode {
  const columnNames = def.properties?.length ? def.properties : ['title', 'tags', 'updated']
  const columns = columnNames.map((name, i) => ({
    name,
    def: props.find((p) => p.name === name),
    isTitle: i === 0
  }))

  const [widths, setWidths] = useState<Record<string, number>>(def.columnWidths ?? {})
  const widthsRef = useRef(widths)
  widthsRef.current = widths
  const draggingRef = useRef(false)

  useEffect(() => {
    if (draggingRef.current) return
    setWidths(def.columnWidths ?? {})
  }, [def.columnWidths])

  const widthFor = (c: (typeof columns)[number]): number =>
    widths[c.name] ?? defaultWidth(c.def, c.isTitle)

  const startResize = (e: PointerEvent<HTMLDivElement>, colName: string): void => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const col = columns.find((c) => c.name === colName)
    const startWidth =
      widthsRef.current[colName] ??
      defaultWidth(col?.def, columns[0]?.name === colName)
    draggingRef.current = true
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (ev: globalThis.PointerEvent): void => {
      const next = Math.max(MIN_WIDTH, startWidth + (ev.clientX - startX))
      setWidths((w) => ({ ...w, [colName]: next }))
    }
    const onUp = (): void => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      draggingRef.current = false
      if (onDefChange) {
        onDefChange({ ...def, columnWidths: { ...widthsRef.current } })
      }
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  }

  const totalWidth = columns.reduce((sum, c) => sum + widthFor(c), 0)

  return (
    <div className="overflow-x-auto">
      <table
        className="border-collapse text-[13px]"
        style={{ tableLayout: 'fixed', width: totalWidth }}
      >
        <colgroup>
          {columns.map((c) => (
            <col key={c.name} style={{ width: widthFor(c) }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-[var(--c-border)] text-left text-[12px] font-medium text-[var(--c-text-muted)]">
            {columns.map((c) => (
              <th
                key={c.name}
                className="relative px-3 py-2 font-normal"
              >
                <span className="block truncate">{c.name}</span>
                {onDefChange && (
                  <div
                    onPointerDown={(e) => startResize(e, c.name)}
                    onClick={(e) => e.stopPropagation()}
                    className="absolute top-0 right-0 z-10 h-full w-[6px] cursor-col-resize select-none hover:bg-[var(--c-accent-soft)]"
                    title="Drag to resize"
                  />
                )}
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
              {columns.map((c) => {
                const raw = doc.frontmatter[c.name]
                const formatted = formatCell(c.def, raw)
                return (
                  <td
                    key={c.name}
                    className="border-r border-[var(--c-border)] px-3 py-2 align-top break-words whitespace-normal last:border-r-0"
                  >
                    {c.isTitle ? (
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
