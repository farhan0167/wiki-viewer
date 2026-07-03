/**
 * In-frame annotation agent.
 *
 * Runs INSIDE the HTML viewer's sandboxed iframe (injected by the wikiview://
 * protocol handler). The parent renderer is cross-origin to this frame, so it
 * can't touch our DOM — all DOM work happens here and we exchange state with the
 * parent over postMessage. See `.claude/specifications/annotations-spec.md` §5.2.
 *
 * Built as a standalone IIFE (see electron.vite.config) and served at
 * `ANNOTATION_AGENT_PATHNAME`. Keep it self-contained: it shares only pure
 * helpers + protocol types with the parent.
 */
import type {
  AnnotationColor,
  AnnotationFrameMessage,
  AnnotationHostMessage,
  AnnotationPaintInput,
  AnnotationPlacement
} from '@shared/types'
import { ANNOTATION_COLORS } from '@shared/types'
import { resolveOne, selectorsFromRange } from './engine'

const STYLE_ID = 'wv-annot-highlight-style'

const PALETTE: Record<'light' | 'dark', Record<AnnotationColor, string>> = {
  light: {
    yellow: 'rgba(255, 212, 0, 0.40)',
    green: 'rgba(108, 214, 130, 0.40)',
    pink: 'rgba(255, 138, 184, 0.40)'
  },
  dark: {
    yellow: 'rgba(255, 212, 0, 0.30)',
    green: 'rgba(108, 214, 130, 0.28)',
    pink: 'rgba(255, 138, 184, 0.30)'
  }
}

function highlightName(color: AnnotationColor): string {
  return `wv-annot-${color}`
}

function supportsHighlight(): boolean {
  return typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && 'highlights' in CSS
}

/** Last painted ranges, kept so click hit-testing can map a point back to an id. */
let painted: { id: string; range: Range; color: AnnotationColor }[] = []

function post(msg: AnnotationFrameMessage): void {
  // Parent is cross-origin; '*' is required (it can't be enumerated here). The
  // payload carries no secrets — only public annotation geometry.
  window.parent.postMessage(msg, '*')
}

function ensureStyle(dark: boolean): void {
  const palette = PALETTE[dark ? 'dark' : 'light']
  const css = ANNOTATION_COLORS.map(
    (c) => `::highlight(${highlightName(c)}) { background-color: ${palette[c]}; }`
  ).join('\n')
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head?.appendChild(style)
  }
  if (style.textContent !== css) style.textContent = css
}

function rectOf(range: Range): { top: number; left: number; width: number; height: number } | null {
  const r = range.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return null
  return { top: r.top, left: r.left, width: r.width, height: r.height }
}

/** Resolve + paint the given highlights; report placements (frame coords) + orphans. */
function render(annotations: AnnotationPaintInput[], dark: boolean): void {
  const root = document.body
  if (!root) {
    post({ t: 'wv-annot:rendered', placed: [], orphans: [] })
    return
  }
  ensureStyle(dark)

  const next: typeof painted = []
  const placed: AnnotationPlacement[] = []
  const orphans: string[] = []

  for (const a of annotations) {
    // resolveOne wants a full Annotation; the extra payload fields are unused by it.
    const res = resolveOne(root, {
      id: a.id,
      exact: a.exact,
      prefix: a.prefix,
      suffix: a.suffix,
      textPosition: a.textPosition,
      color: a.color,
      note: null,
      createdAt: '',
      updatedAt: ''
    })
    if (res.status === 'placed') {
      next.push({ id: a.id, range: res.range, color: a.color })
      const box = rectOf(res.range)
      if (box) placed.push({ id: a.id, ...box })
    } else {
      orphans.push(a.id)
    }
  }

  painted = next
  lastOrphans = orphans
  paint()
  post({ t: 'wv-annot:rendered', placed, orphans })
}

/** Re-report placements for the already-painted ranges (no re-resolve). Used on scroll/resize. */
function reportPlacements(): void {
  const placed: AnnotationPlacement[] = []
  for (const p of painted) {
    const box = rectOf(p.range)
    if (box) placed.push({ id: p.id, ...box })
  }
  post({ t: 'wv-annot:rendered', placed, orphans: lastOrphans })
}

let lastOrphans: string[] = []

function paint(): void {
  if (!supportsHighlight()) return
  for (const color of ANNOTATION_COLORS) {
    const ranges = painted.filter((p) => p.color === color).map((p) => p.range)
    const name = highlightName(color)
    if (ranges.length === 0) {
      CSS.highlights.delete(name)
      continue
    }
    CSS.highlights.set(name, new Highlight(...ranges))
  }
}

/** Scroll a painted highlight to the vertical center of the frame viewport. */
function scrollTo(id: string): void {
  const hit = painted.find((p) => p.id === id)
  if (!hit) return
  const node = hit.range.startContainer
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  el?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
}

// ── Selection capture ──
function readSelection(): void {
  window.setTimeout(() => {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      post({ t: 'wv-annot:selection', selection: null })
      return
    }
    const range = sel.getRangeAt(0)
    const root = document.body
    if (!root || !root.contains(range.commonAncestorContainer)) {
      post({ t: 'wv-annot:selection', selection: null })
      return
    }
    const bundle = selectorsFromRange(root, range)
    if (!bundle) {
      post({ t: 'wv-annot:selection', selection: null })
      return
    }
    const r = range.getBoundingClientRect()
    post({
      t: 'wv-annot:selection',
      selection: {
        bundle,
        rect: { top: r.top, left: r.left, width: r.width, height: r.height }
      }
    })
  }, 0)
}

// ── Click hit-test ──
function onClick(e: MouseEvent): void {
  const sel = window.getSelection()
  if (sel && !sel.isCollapsed) return
  const caret = caretRangeFromPoint(e.clientX, e.clientY)
  if (!caret) {
    post({ t: 'wv-annot:click', id: null })
    return
  }
  for (let i = painted.length - 1; i >= 0; i--) {
    if (rangeContainsPoint(painted[i].range, caret)) {
      post({ t: 'wv-annot:click', id: painted[i].id })
      return
    }
  }
  post({ t: 'wv-annot:click', id: null })
}

function caretRangeFromPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretRangeFromPoint?(x: number, y: number): Range | null
    caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null
  }
  if (typeof doc.caretRangeFromPoint === 'function') return doc.caretRangeFromPoint(x, y)
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y)
    if (!pos) return null
    const range = document.createRange()
    range.setStart(pos.offsetNode, pos.offset)
    range.collapse(true)
    return range
  }
  return null
}

function rangeContainsPoint(range: Range, caret: Range): boolean {
  try {
    return (
      range.comparePoint(caret.startContainer, caret.startOffset) <= 0 &&
      range.comparePoint(caret.endContainer, caret.endOffset) >= 0
    )
  } catch {
    return false
  }
}

// ── Mutation / content-change signalling ──
let raf: number | null = null
function signalChange(): void {
  if (raf !== null) cancelAnimationFrame(raf)
  raf = requestAnimationFrame(() => post({ t: 'wv-annot:contentchange' }))
}

function start(): void {
  window.addEventListener('message', (e: MessageEvent) => {
    const msg = e.data as AnnotationHostMessage
    if (!msg || typeof msg !== 'object') return
    if (msg.t === 'wv-annot:init') {
      post({ t: 'wv-annot:ready' })
    } else if (msg.t === 'wv-annot:render') {
      render(msg.annotations, msg.dark)
    } else if (msg.t === 'wv-annot:scrollto') {
      scrollTo(msg.id)
    }
  })
  document.addEventListener('mouseup', readSelection)
  document.addEventListener('click', onClick)
  // Re-report rects (not re-resolve) as the frame scrolls/resizes so notes track.
  let placeRaf: number | null = null
  const reflow = (): void => {
    if (placeRaf !== null) cancelAnimationFrame(placeRaf)
    placeRaf = requestAnimationFrame(reportPlacements)
  }
  window.addEventListener('scroll', reflow, { passive: true, capture: true })
  window.addEventListener('resize', reflow, { passive: true })
  const observer = new MutationObserver(signalChange)
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  }
  post({ t: 'wv-annot:ready' })
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start)
} else {
  start()
}
