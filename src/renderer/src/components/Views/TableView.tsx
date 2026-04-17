import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent,
  type ReactNode
} from 'react'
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
  const [dragCol, setDragCol] = useState<string | null>(null)
  /** Slot index where the dragged column will land: 0..columns.length (between-columns). */
  const [dropSlot, setDropSlot] = useState<number | null>(null)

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

  const handleColDragStart = (e: DragEvent<HTMLTableCellElement>, colName: string): void => {
    if (!onDefChange) return
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', colName)
    setDragCol(colName)
  }

  const handleColDragOver = (e: DragEvent<HTMLTableCellElement>, idx: number): void => {
    if (!onDefChange || !dragCol) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const rect = e.currentTarget.getBoundingClientRect()
    const isLeftHalf = e.clientX - rect.left < rect.width / 2
    setDropSlot(isLeftHalf ? idx : idx + 1)
  }

  const commitReorder = (): void => {
    if (!onDefChange || !dragCol || dropSlot === null) return
    const srcIdx = columnNames.indexOf(dragCol)
    if (srcIdx < 0) return
    let target = dropSlot
    if (target > srcIdx) target -= 1
    if (target === srcIdx) return
    const next = columnNames.slice()
    next.splice(srcIdx, 1)
    next.splice(target, 0, dragCol)
    onDefChange({ ...def, properties: next })
  }

  const handleColDrop = (e: DragEvent<HTMLTableCellElement>): void => {
    e.preventDefault()
    commitReorder()
    setDragCol(null)
    setDropSlot(null)
  }

  const handleColDragEnd = (): void => {
    setDragCol(null)
    setDropSlot(null)
  }

  return (
    <div className="overflow-x-auto">
      <table
        className="border-collapse text-[clamp(13px,0.25vw_+_10.5px,16px)]"
        style={{ tableLayout: 'fixed', width: totalWidth }}
      >
        <colgroup>
          {columns.map((c) => (
            <col key={c.name} style={{ width: widthFor(c) }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-[var(--c-border)] text-left text-[0.85em] font-medium text-[var(--c-text-muted)]">
            {columns.map((c, idx) => {
              const isDragging = dragCol === c.name
              const showLeftIndicator = dropSlot === idx && dragCol !== null
              const showRightIndicator =
                dropSlot === idx + 1 && dragCol !== null && idx === columns.length - 1
              return (
                <th
                  key={c.name}
                  draggable={Boolean(onDefChange)}
                  onDragStart={(e) => handleColDragStart(e, c.name)}
                  onDragOver={(e) => handleColDragOver(e, idx)}
                  onDrop={handleColDrop}
                  onDragEnd={handleColDragEnd}
                  className={`relative px-3 py-2 font-normal ${
                    onDefChange ? 'cursor-grab active:cursor-grabbing' : ''
                  } ${isDragging ? 'opacity-40' : ''}`}
                >
                  <span className="block truncate">{c.name}</span>
                  {showLeftIndicator && (
                    <div className="pointer-events-none absolute inset-y-0 left-0 w-[2px] bg-[var(--c-accent)]" />
                  )}
                  {showRightIndicator && (
                    <div className="pointer-events-none absolute inset-y-0 right-0 w-[2px] bg-[var(--c-accent)]" />
                  )}
                  {onDefChange && (
                    <div
                      onPointerDown={(e) => startResize(e, c.name)}
                      onClick={(e) => e.stopPropagation()}
                      onDragStart={(e) => e.preventDefault()}
                      draggable={false}
                      className="absolute top-0 right-0 z-10 h-full w-[6px] cursor-col-resize select-none hover:bg-[var(--c-accent-soft)]"
                      title="Drag to resize"
                    />
                  )}
                </th>
              )
            })}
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
                className="px-3 py-8 text-center text-[0.9em] text-[var(--c-text-soft)]"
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
