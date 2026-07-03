import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Annotation } from '@shared/types'
import { useAnnotationStore } from '@renderer/stores/annotations'
import { resolveAll, type Resolved } from './engine'
import type { AnnotationAdapter, PaintRange, SelectorBundle } from './adapter'

/** Cheap structural equality for two resolution passes: same ids + statuses, in order. */
function sameResolution(a: Resolved[], b: Resolved[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].status !== b[i].status) return false
  }
  return true
}

/** A pending selection the user can act on (place a highlight). */
export interface PendingSelection {
  bundle: SelectorBundle
  /** Selection rect in page coordinates, for positioning the toolbar. */
  rect: DOMRect
}

/** A placed highlight plus its vertical position, for laying out the notes gutter. */
export interface PlacedAnnotation {
  annotation: Annotation
  /** Top offset of the highlight relative to the scroll content, in px. */
  top: number
}

export interface AnnotationLayer {
  loaded: boolean
  placed: PlacedAnnotation[]
  orphans: Annotation[]
  pending: PendingSelection | null
  clearPending(): void
  /** Element id that currently has the open note editor / focus, or null. */
  activeId: string | null
  setActiveId(id: string | null): void
  /** Scroll the document so the given annotation's highlight is centered. */
  scrollToAnnotation(id: string): void
}

interface Options {
  /** Absolute path of the document being annotated. */
  docPath: string
  /** The gutter's positioning parent — highlight tops are measured relative to it. */
  getGutterParent(): HTMLElement | null
  /**
   * Builds the viewer-specific adapter. Recreated when its identity changes
   * (e.g. a Markdown root or iframe remount), which re-subscribes the layer.
   */
  makeAdapter(): AnnotationAdapter
  /** Bumped when the rendered body changes (file switch, edit) so we re-resolve. */
  contentVersion: number
}

export function useAnnotationLayer({
  docPath,
  getGutterParent,
  makeAdapter,
  contentVersion
}: Options): AnnotationLayer {
  const adapter = useMemo(makeAdapter, [makeAdapter])
  const getRoot = useCallback(() => adapter.getTextRoot(), [adapter])
  const annotations = useAnnotationStore((s) => s.annotations)
  const loaded = useAnnotationStore((s) => s.loaded)
  const storeDocPath = useAnnotationStore((s) => s.docPath)
  const load = useAnnotationStore((s) => s.load)

  const [resolved, setResolved] = useState<Resolved[]>([])
  const [pending, setPending] = useState<PendingSelection | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  // Bumped whenever the rendered content reflows (images/embeds finish loading,
  // window resizes). Forces `placed` to re-measure highlight tops — otherwise a
  // late-loading image above a highlight shifts the text down while the cached
  // `top` stays stale, floating the note card far from its highlight.
  const [geometryTick, setGeometryTick] = useState(0)

  // Hydrate when the open document changes.
  useEffect(() => {
    void load(docPath)
  }, [docPath, load])

  // Resolve + paint. Re-runs on annotation changes, content changes, and on the
  // adapter's own content-change subscription (markdown re-render / mutations).
  const EMPTY: Annotation[] = useMemo(() => [], [])
  const annotationsForDoc = storeDocPath === docPath ? annotations : EMPTY
  const repaint = useCallback(() => {
    const root = getRoot()
    if (!root) {
      setResolved([])
      return
    }
    const results = resolveAll(root, annotationsForDoc)
    const paintRanges: PaintRange[] = []
    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      if (r.status === 'placed') {
        paintRanges.push({ id: r.id, range: r.range, color: annotationsForDoc[i].color })
      }
    }
    adapter.paint(paintRanges)
    // Only update state when the resolution actually changed. Repaint can be
    // driven by the content MutationObserver, and a re-render mutates
    // `.markdown-body`, which would re-fire the observer — an infinite
    // repaint↔mutation loop that collapses the user's live selection. Bailing
    // out on an unchanged result breaks that cycle.
    setResolved((prev) => (sameResolution(prev, results) ? prev : results))
    // Note: we deliberately do NOT persist refreshed textPositions here. The
    // position is only a resolve hint, recomputed on every render; writing it
    // back on read would amplify disk writes and risk a resolve→write→resolve
    // loop. `exact`/prefix/suffix are the durable anchors.
  }, [adapter, getRoot, annotationsForDoc])

  // Keep a stable ref so the content-change subscription always calls the latest repaint.
  const repaintRef = useRef(repaint)
  useEffect(() => {
    repaintRef.current = repaint
  })

  useEffect(() => {
    repaint()
    return () => adapter.clear()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repaint, contentVersion])

  // Subscribe to async render/mutation; re-resolve when the DOM settles.
  useEffect(() => {
    const unsub = adapter.onContentChange(() => {
      repaintRef.current()
      // Content mutated (re-render, embed swap) — highlight tops may have moved.
      setGeometryTick((t) => t + 1)
    })
    return unsub
    // Re-subscribe if the root identity changes across a file switch.
  }, [adapter, contentVersion])

  // Re-measure highlight tops when the rendered content changes size — images
  // and embedded views finish loading *after* the initial resolve and push
  // later text (and its highlights) downward.
  useEffect(() => {
    const root = getRoot()
    if (!root || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setGeometryTick((t) => t + 1))
    ro.observe(root)
    return () => ro.disconnect()
  }, [getRoot, contentVersion])

  // Capture the user's selection into a pending action (adapter owns which document).
  useEffect(() => {
    return adapter.onSelection((sel) => setPending(sel))
  }, [adapter, contentVersion])

  // Click an existing highlight → activate it. Empty-space clicks are ignored so a
  // stray click doesn't close an open note editor.
  useEffect(() => {
    return adapter.onHighlightClick((id) => {
      if (id) setActiveId(id)
    })
  }, [adapter, contentVersion])

  // Each placed annotation's `top` is its highlight's offset from the gutter
  // parent's top, in px — floating note cards position against it. Re-measured
  // on content reflow via `geometryTick` so cards stay pinned to their highlight
  // even after late-loading images/embeds shift the text.
  const placed = useMemo<PlacedAnnotation[]>(() => {
    const parent = getGutterParent()
    if (!parent) return []
    const parentTop = parent.getBoundingClientRect().top
    const out: PlacedAnnotation[] = []
    for (let i = 0; i < resolved.length; i++) {
      const r = resolved[i]
      if (r.status !== 'placed') continue
      const rect = adapter.rectInPage(r.range)
      if (!rect) continue
      out.push({ annotation: annotationsForDoc[i], top: rect.top - parentTop })
    }
    return out.sort((a, b) => a.top - b.top)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved, getGutterParent, contentVersion, geometryTick])

  const orphans = useMemo<Annotation[]>(() => {
    const orphanIds = new Set(resolved.filter((r) => r.status === 'orphan').map((r) => r.id))
    return annotationsForDoc.filter((a) => orphanIds.has(a.id))
  }, [resolved, annotationsForDoc])

  const clearPending = useCallback(() => {
    setPending(null)
    adapter.clearSelection()
  }, [adapter])

  // Keep resolved ranges in a ref so the callback identity stays stable.
  const resolvedRef = useRef(resolved)
  useEffect(() => {
    resolvedRef.current = resolved
  })
  const scrollToAnnotation = useCallback(
    (id: string) => {
      const r = resolvedRef.current.find((x) => x.id === id)
      if (r?.status === 'placed') adapter.scrollRangeIntoView(r.range)
    },
    [adapter]
  )

  return {
    loaded: loaded && storeDocPath === docPath,
    placed,
    orphans,
    pending,
    clearPending,
    activeId,
    setActiveId,
    scrollToAnnotation
  }
}
