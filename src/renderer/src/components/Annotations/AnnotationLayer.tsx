import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Highlighter, MessageSquarePlus, Trash2, X, AlertTriangle } from 'lucide-react'
import { ANNOTATION_COLORS, type Annotation, type AnnotationColor } from '@shared/types'
import { useAnnotationStore } from '@renderer/stores/annotations'
import type { AnnotationLayer as AnnotationLayerData } from '@renderer/lib/annotations/useAnnotationLayer'

const SWATCH: Record<AnnotationColor, string> = {
  yellow: 'var(--c-annot-yellow)',
  green: 'var(--c-annot-green)',
  pink: 'var(--c-annot-pink)'
}

/**
 * Painter: the always-mounted part that lives next to the content. Renders the
 * floating selection toolbar (highlight-create flow) and the orphan badge/tray.
 * The note cards themselves now live in `AnnotationNotesPanel`.
 */
export function AnnotationPainter({ layer }: { layer: AnnotationLayerData }): ReactNode {
  const addAnnotation = useAnnotationStore((s) => s.addAnnotation)
  const removeAnnotation = useAnnotationStore((s) => s.removeAnnotation)
  const [trayOpen, setTrayOpen] = useState(false)

  const place = async (color: AnnotationColor): Promise<void> => {
    if (!layer.pending) return
    const created = await addAnnotation({ ...layer.pending.bundle, color })
    layer.clearPending()
    layer.setActiveId(created.id)
  }

  // Render to document.body via a portal. These are all fixed-position overlays;
  // mounting them next to the markdown DOM would insert nodes into the selection's
  // containing block on mouseup, which makes Chromium collapse the live selection.
  return createPortal(
    <>
      {layer.pending && (
        <SelectionToolbar
          rect={layer.pending.rect}
          onPick={(c) => void place(c)}
          onAddNote={() => void place('yellow')}
        />
      )}
      {layer.orphans.length > 0 && (
        <OrphanBadge count={layer.orphans.length} onClick={() => setTrayOpen(true)} />
      )}
      {trayOpen && (
        <OrphanTray
          orphans={layer.orphans}
          onClose={() => setTrayOpen(false)}
          onDelete={(id) => void removeAnnotation(id)}
        />
      )}
    </>,
    document.body
  )
}

/**
 * Notes panel: a vertical list of note cards in document order. Lives in the
 * viewer's side panel (Markdown's TOC|Notes tabs, HTML's Notes panel). Clicking
 * a card scrolls its highlight into view via the shared layer.
 */
export function AnnotationNotesPanel({ layer }: { layer: AnnotationLayerData }): ReactNode {
  const removeAnnotation = useAnnotationStore((s) => s.removeAnnotation)
  const updateAnnotation = useAnnotationStore((s) => s.updateAnnotation)

  if (layer.placed.length === 0) {
    return (
      <div className="px-3 py-4 text-[12px] text-[var(--c-text-soft)]">
        No highlights yet — select text to highlight.
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1.5 px-2 py-2">
      {layer.placed.map(({ annotation }) => (
        <NoteCard
          key={annotation.id}
          annotation={annotation}
          active={annotation.id === layer.activeId}
          onActivate={() => {
            layer.setActiveId(annotation.id)
            layer.scrollToAnnotation(annotation.id)
          }}
          onChangeNote={(note) => void updateAnnotation(annotation.id, { note })}
          onRecolor={(c) => void updateAnnotation(annotation.id, { color: c })}
          onDelete={() => {
            if (layer.activeId === annotation.id) layer.setActiveId(null)
            void removeAnnotation(annotation.id)
          }}
        />
      ))}
    </div>
  )
}

/**
 * Floating notes gutter: note cards in the text column's right margin, each
 * vertically aligned to its highlight. Lives inside the markdown wrap (a
 * `relative` parent), so the cards scroll with the text. `placed[].top` is the
 * highlight's offset within that wrap, already measured by the layer.
 *
 * Stacking: `placed` is sorted top-to-bottom. We walk it and place each card at
 * its highlight's top, but never above the bottom of the previous card — so an
 * expanded (active) card pushes the ones below it down instead of overlapping.
 * Heights are *measured* from the rendered cards (an active card with an open
 * editor is much taller than a collapsed one), then fed back in via `sizeTick`.
 *
 * Hidden when the right margin is too narrow to fit a card, rather than spilling
 * over the text or clipping off-screen.
 */
const CARD_GAP = 10
const CARD_WIDTH = 240
const CARD_OFFSET = 24
const MIN_MARGIN = CARD_WIDTH + CARD_OFFSET

export function AnnotationNotesGutter({ layer }: { layer: AnnotationLayerData }): ReactNode {
  const removeAnnotation = useAnnotationStore((s) => s.removeAnnotation)
  const updateAnnotation = useAnnotationStore((s) => s.updateAnnotation)
  const wrapRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef(new Map<string, HTMLDivElement>())
  const [hasRoom, setHasRoom] = useState(false)
  const [tops, setTops] = useState<Record<string, number>>({})
  // Bumped when a card's measured height changes, to re-run stacking.
  const [sizeTick, setSizeTick] = useState(0)

  // Show only when the gap between the text column's right edge and its scroll
  // container can fit a card. Re-measure on resize and when highlights change.
  useEffect(() => {
    const measure = (): void => {
      const gutter = wrapRef.current
      const scroller = gutter?.closest('.overflow-auto') as HTMLElement | null
      if (!gutter || !scroller) return setHasRoom(false)
      // The gutter's left edge sits at the text column's right edge; check that
      // the space from there to the scroller's right edge fits a card.
      const available = scroller.getBoundingClientRect().right - gutter.getBoundingClientRect().left
      setHasRoom(available >= MIN_MARGIN)
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (wrapRef.current) ro.observe(wrapRef.current)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [layer.placed.length])

  // Stack using measured heights so cards never overlap. Re-runs when the set,
  // the active card, or any card's measured height changes.
  useLayoutEffect(() => {
    let cursor = -Infinity
    const next: Record<string, number> = {}
    for (const { annotation, top } of layer.placed) {
      const y = Math.max(top, cursor)
      next[annotation.id] = y
      const h = cardRefs.current.get(annotation.id)?.offsetHeight ?? 64
      cursor = y + h + CARD_GAP
    }
    setTops((prev) => {
      const same =
        Object.keys(next).length === Object.keys(prev).length &&
        Object.keys(next).every((k) => prev[k] === next[k])
      return same ? prev : next
    })
  }, [layer.placed, layer.activeId, sizeTick])

  // A card growing/shrinking (note editor opens, text wraps) changes stacking.
  useEffect(() => {
    const ro = new ResizeObserver(() => setSizeTick((t) => t + 1))
    for (const el of cardRefs.current.values()) ro.observe(el)
    return () => ro.disconnect()
  }, [layer.placed, layer.activeId])

  return (
    // Always rendered (even when empty/no-room) so its rect stays measurable —
    // a `display:none` container would report a zero rect and `hasRoom` could
    // never recover. Cards inside are gated on `hasRoom`.
    <div
      ref={wrapRef}
      className="pointer-events-none absolute inset-y-0 left-full z-[60]"
      style={{ marginLeft: CARD_OFFSET, width: CARD_WIDTH }}
    >
      {hasRoom &&
        layer.placed.map(({ annotation }) => {
          const y = tops[annotation.id]
        return (
          <div
            key={annotation.id}
            ref={(el) => {
              if (el) cardRefs.current.set(annotation.id, el)
              else cardRefs.current.delete(annotation.id)
            }}
            className="pointer-events-auto absolute right-0 w-full"
            // Hidden until measured so it snaps into its stacked spot instead of
            // flashing at top:0.
            style={{ top: y ?? 0, visibility: y === undefined ? 'hidden' : undefined }}
          >
            <NoteCard
              annotation={annotation}
              active={annotation.id === layer.activeId}
              onActivate={() => {
                layer.setActiveId(annotation.id)
                layer.scrollToAnnotation(annotation.id)
              }}
              onChangeNote={(note) => void updateAnnotation(annotation.id, { note })}
              onRecolor={(c) => void updateAnnotation(annotation.id, { color: c })}
              onDelete={() => {
                if (layer.activeId === annotation.id) layer.setActiveId(null)
                void removeAnnotation(annotation.id)
              }}
            />
          </div>
        )
      })}
    </div>
  )
}

function SelectionToolbar({
  rect,
  onPick,
  onAddNote
}: {
  rect: DOMRect
  onPick(color: AnnotationColor): void
  onAddNote(): void
}): ReactNode {
  // Center above the selection; clamp to viewport.
  const top = Math.max(8, rect.top - 44)
  const left = Math.min(Math.max(8, rect.left + rect.width / 2 - 70), window.innerWidth - 148)
  return (
    <div
      className="fixed z-[70] flex items-center gap-1 rounded-md border border-[var(--c-border-strong)] bg-[var(--c-surface)] px-1.5 py-1 shadow-lg"
      style={{ top, left }}
      // Keep the selection alive when interacting with the toolbar.
      onMouseDown={(e) => e.preventDefault()}
    >
      <Highlighter size={13} className="mx-0.5 text-[var(--c-text-soft)]" />
      {ANNOTATION_COLORS.map((c) => (
        <button
          key={c}
          onClick={() => onPick(c)}
          title={`Highlight ${c}`}
          className="h-5 w-5 rounded-full border border-[var(--c-border-strong)] transition-transform hover:scale-110"
          style={{ background: SWATCH[c] }}
        />
      ))}
      <div className="mx-0.5 h-4 w-px bg-[var(--c-border)]" />
      <button
        onClick={onAddNote}
        title="Highlight & add note"
        className="inline-flex items-center rounded p-1 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
      >
        <MessageSquarePlus size={14} />
      </button>
    </div>
  )
}

function NoteCard({
  annotation,
  active,
  onActivate,
  onChangeNote,
  onRecolor,
  onDelete
}: {
  annotation: Annotation
  active: boolean
  onActivate(): void
  onChangeNote(note: string | null): void
  onRecolor(color: AnnotationColor): void
  onDelete(): void
}): ReactNode {
  const [draft, setDraft] = useState(annotation.note ?? '')
  const taRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    setDraft(annotation.note ?? '')
  }, [annotation.note])
  useEffect(() => {
    if (active) taRef.current?.focus()
  }, [active])

  const commit = (): void => {
    const trimmed = draft.trim()
    const next = trimmed.length > 0 ? trimmed : null
    if (next !== (annotation.note ?? null)) onChangeNote(next)
  }

  return (
    <div
      onClick={onActivate}
      className={`cursor-pointer rounded-md border bg-[var(--c-surface)] p-2 text-[12px] shadow-sm transition-colors ${
        active
          ? 'border-[var(--c-accent)]'
          : 'border-[var(--c-border)] hover:border-[var(--c-border-strong)]'
      }`}
      style={{ borderLeft: `3px solid ${SWATCH[annotation.color]}` }}
    >
      <div className="mb-1 line-clamp-2 italic text-[var(--c-text-soft)]">“{annotation.exact}”</div>
      {active ? (
        <>
          <textarea
            ref={taRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            placeholder="Add a note…"
            rows={2}
            className="w-full resize-none rounded border border-[var(--c-border)] bg-[var(--c-bg)] px-1.5 py-1 text-[12px] text-[var(--c-text)] outline-none focus:border-[var(--c-accent)]"
          />
          <div className="mt-1.5 flex items-center gap-1">
            {ANNOTATION_COLORS.map((c) => (
              <button
                key={c}
                onClick={(e) => {
                  e.stopPropagation()
                  onRecolor(c)
                }}
                title={`Recolor ${c}`}
                className={`h-4 w-4 rounded-full border ${
                  annotation.color === c
                    ? 'border-[var(--c-text)]'
                    : 'border-[var(--c-border-strong)]'
                }`}
                style={{ background: SWATCH[c] }}
              />
            ))}
            <button
              onClick={(e) => {
                e.stopPropagation()
                onDelete()
              }}
              title="Delete highlight"
              className="ml-auto inline-flex items-center rounded p-1 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-danger)]"
            >
              <Trash2 size={13} />
            </button>
          </div>
        </>
      ) : annotation.note ? (
        <div className="line-clamp-2 text-[var(--c-text)]">{annotation.note}</div>
      ) : (
        <div className="text-[var(--c-text-soft)]">Add a note…</div>
      )}
    </div>
  )
}

function OrphanBadge({ count, onClick }: { count: number; onClick(): void }): ReactNode {
  return (
    <button
      onClick={onClick}
      title="Some highlights couldn't be placed"
      className="fixed bottom-4 right-4 z-[55] inline-flex items-center gap-1.5 rounded-full border border-[var(--c-border-strong)] bg-[var(--c-surface)] px-3 py-1.5 text-[12px] text-[var(--c-text)] shadow-md hover:bg-[var(--c-bg-hover)]"
    >
      <AlertTriangle size={13} className="text-[var(--c-danger)]" />
      {count} highlight{count === 1 ? '' : 's'} couldn’t be placed
    </button>
  )
}

function OrphanTray({
  orphans,
  onClose,
  onDelete
}: {
  orphans: Annotation[]
  onClose(): void
  onDelete(id: string): void
}): ReactNode {
  return (
    <div className="fixed bottom-16 right-4 z-[60] w-[300px] rounded-md border border-[var(--c-border-strong)] bg-[var(--c-surface)] shadow-xl">
      <div className="flex items-center justify-between border-b border-[var(--c-border)] px-3 py-2 text-[12.5px] font-medium text-[var(--c-text)]">
        <span>Couldn’t place {orphans.length}</span>
        <button
          onClick={onClose}
          className="rounded p-0.5 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
        >
          <X size={14} />
        </button>
      </div>
      <div className="max-h-[280px] overflow-auto p-2">
        {orphans.map((o) => (
          <div
            key={o.id}
            className="mb-1.5 rounded border border-[var(--c-border)] p-2 text-[12px]"
            style={{ borderLeft: `3px solid ${SWATCH[o.color]}` }}
          >
            <div className="italic text-[var(--c-text-soft)]">“{o.exact}”</div>
            {o.note && <div className="mt-1 text-[var(--c-text)]">{o.note}</div>}
            <div className="mt-1.5 flex justify-end">
              <button
                onClick={() => onDelete(o.id)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-danger)]"
              >
                <Trash2 size={12} /> Discard
              </button>
            </div>
          </div>
        ))}
        <p className="px-1 pt-1 text-[11px] text-[var(--c-text-soft)]">
          The text these highlights pointed to has changed too much to relocate them safely.
        </p>
      </div>
    </div>
  )
}
