import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Annotation,
  AnnotationFrameMessage,
  AnnotationHostMessage,
  AnnotationPaintInput,
  AnnotationPlacement
} from '@shared/types'
import { useAnnotationStore } from '@renderer/stores/annotations'
import type { AnnotationLayer, PendingSelection, PlacedAnnotation } from './useAnnotationLayer'

interface Options {
  /** Absolute path of the HTML file being annotated. */
  docPath: string
  /** Returns the viewer's iframe (cross-origin; we never touch its DOM directly). */
  getIframe(): HTMLIFrameElement | null
  /** The gutter's positioning parent — note tops are measured relative to it. */
  getGutterParent(): HTMLElement | null
  /** Whether the parent UI is dark, so frame highlights match. */
  dark: boolean
  /**
   * False while this viewer is cached but hidden behind another doc. A hidden
   * viewer must NOT drive its frame: the store is single-document, so when
   * another doc is open `storeDocPath` points elsewhere and a render would push
   * an empty list, wiping the frame's highlights. We stay inert until active.
   */
  isActive: boolean
  /** Bumped on iframe remount (reload / external change) so we re-handshake. */
  frameVersion: number
}

/**
 * HTML annotation layer. The iframe is cross-origin to the parent, so an injected
 * in-frame agent does all DOM work and we drive it over postMessage. This hook
 * mirrors `useAnnotationLayer`'s return shape so the gutter UI is shared, but it
 * holds NO DOM Ranges — placements come back from the agent as rects.
 * See `.claude/specifications/annotations-spec.md` §5.2.
 */
export function useHtmlAnnotationLayer({
  docPath,
  getIframe,
  getGutterParent,
  dark,
  isActive,
  frameVersion
}: Options): AnnotationLayer {
  const annotations = useAnnotationStore((s) => s.annotations)
  const loaded = useAnnotationStore((s) => s.loaded)
  const storeDocPath = useAnnotationStore((s) => s.docPath)
  const load = useAnnotationStore((s) => s.load)

  const [placements, setPlacements] = useState<AnnotationPlacement[]>([])
  const [orphanIds, setOrphanIds] = useState<string[]>([])
  const [pending, setPending] = useState<PendingSelection | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)

  // Hydrate when the open document changes OR when this cached viewer is shown
  // again (the single-document store may have moved to another doc while hidden,
  // so re-point it at ours).
  useEffect(() => {
    if (isActive) void load(docPath)
  }, [docPath, load, isActive])

  const EMPTY: Annotation[] = useMemo(() => [], [])
  const annotationsForDoc = storeDocPath === docPath ? annotations : EMPTY

  // Keep the latest annotations + drive-eligibility in refs so the message
  // handler can render on demand (agent ready / content change) without
  // re-subscribing, and always sees current values.
  const annotationsRef = useRef(annotationsForDoc)
  const canDriveRef = useRef(false)
  // Drive only when this viewer is active AND the store has finished loading
  // *our* doc's annotations. `load()` flips docPath synchronously but fills
  // annotations async, so gate on `loaded` to avoid painting the previous doc's
  // highlights during that window.
  const canDrive = isActive && storeDocPath === docPath && loaded
  useEffect(() => {
    annotationsRef.current = annotationsForDoc
    canDriveRef.current = canDrive
  })

  const post = useCallback(
    (msg: AnnotationHostMessage) => {
      getIframe()?.contentWindow?.postMessage(msg, '*')
    },
    [getIframe]
  )

  const requestRender = useCallback(() => {
    // Inert while hidden / before the store points at us: never wipe the frame.
    if (!canDriveRef.current) return
    const inputs: AnnotationPaintInput[] = annotationsRef.current.map((a) => ({
      id: a.id,
      exact: a.exact,
      prefix: a.prefix,
      suffix: a.suffix,
      textPosition: a.textPosition,
      color: a.color
    }))
    post({ t: 'wv-annot:render', annotations: inputs, dark })
  }, [post, dark])

  // Subscribe to the frame's messages; (re)handshake on remount.
  useEffect(() => {
    const iframe = getIframe()
    if (!iframe) return
    const onMessage = (e: MessageEvent): void => {
      // Only trust messages from *our* frame's window.
      if (e.source !== iframe.contentWindow) return
      const msg = e.data as AnnotationFrameMessage
      if (!msg || typeof msg !== 'object') return
      switch (msg.t) {
        case 'wv-annot:ready':
          requestRender()
          break
        case 'wv-annot:contentchange':
          requestRender()
          break
        case 'wv-annot:rendered':
          setPlacements(msg.placed)
          setOrphanIds(msg.orphans)
          break
        case 'wv-annot:selection':
          if (!msg.selection) {
            setPending(null)
          } else {
            const box = iframe.getBoundingClientRect()
            const r = msg.selection.rect
            setPending({
              bundle: msg.selection.bundle,
              rect: new DOMRect(r.left + box.left, r.top + box.top, r.width, r.height)
            })
          }
          break
        case 'wv-annot:click':
          if (msg.id) setActiveId(msg.id)
          break
      }
    }
    window.addEventListener('message', onMessage)
    // Kick the handshake in case the agent is already loaded (cached frame).
    post({ t: 'wv-annot:init' })
    return () => window.removeEventListener('message', onMessage)
  }, [getIframe, post, requestRender, frameVersion])

  // Re-render in-frame whenever the annotation set changes, or when this viewer
  // becomes drivable again (re-shown after being hidden).
  useEffect(() => {
    requestRender()
  }, [annotationsForDoc, requestRender, canDrive])

  // Map agent placements (frame coords) to gutter tops (relative to the parent).
  const placed = useMemo<PlacedAnnotation[]>(() => {
    const parent = getGutterParent()
    const iframe = getIframe()
    if (!parent || !iframe) return []
    const parentTop = parent.getBoundingClientRect().top
    const frameTop = iframe.getBoundingClientRect().top
    const byId = new Map(annotationsForDoc.map((a) => [a.id, a]))
    const out: PlacedAnnotation[] = []
    for (const p of placements) {
      const annotation = byId.get(p.id)
      if (!annotation) continue
      // p.top is frame-viewport; shift to page space, then to gutter-parent space.
      out.push({ annotation, top: p.top + frameTop - parentTop })
    }
    return out.sort((a, b) => a.top - b.top)
  }, [placements, annotationsForDoc, getGutterParent, getIframe])

  const orphans = useMemo<Annotation[]>(() => {
    const ids = new Set(orphanIds)
    return annotationsForDoc.filter((a) => ids.has(a.id))
  }, [orphanIds, annotationsForDoc])

  const clearPending = useCallback(() => {
    // We can't clear the frame's selection from here (cross-origin); it collapses
    // on the next click in the frame. Just drop the parent-side pending toolbar.
    setPending(null)
  }, [])

  // The frame owns scrolling (cross-origin); ask the agent to center the highlight.
  const scrollToAnnotation = useCallback(
    (id: string) => post({ t: 'wv-annot:scrollto', id }),
    [post]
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
