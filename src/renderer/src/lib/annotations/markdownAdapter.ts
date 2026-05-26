import type { AnnotationColor } from '@shared/types'
import { ANNOTATION_COLORS } from '@shared/types'
import type { AnnotationAdapter, CapturedSelection, PaintRange, SelectorBundle } from './adapter'
import { selectorsFromRange } from './engine'

/** Registry key for a color's CSS Custom Highlight, matched by `::highlight()` in markdown.css. */
function highlightName(color: AnnotationColor): string {
  return `wv-annot-${color}`
}

/** True when the CSS Custom Highlight API is available (Highlight + CSS.highlights registry). */
export function supportsCustomHighlight(): boolean {
  return typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && 'highlights' in CSS
}

/**
 * Markdown adapter: anchors against a container div we fully control. Painting
 * uses the CSS Custom Highlight API so we never inject <mark> nodes (which would
 * disturb layout, the find bar, image-resize handles, and embedded views).
 */
export class MarkdownAdapter implements AnnotationAdapter {
  /** Last painted ranges, kept so click hit-testing can map a point back to an id. */
  private painted: PaintRange[] = []

  constructor(private readonly getRoot: () => HTMLElement | null) {}

  getTextRoot(): HTMLElement | null {
    return this.getRoot()
  }

  readSelection(): SelectorBundle | null {
    const root = this.getRoot()
    if (!root) return null
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
    const range = sel.getRangeAt(0)
    // Ignore selections that aren't fully inside our text root.
    if (!root.contains(range.commonAncestorContainer)) return null
    return selectorsFromRange(root, range)
  }

  paint(ranges: PaintRange[]): void {
    this.painted = ranges
    if (!supportsCustomHighlight()) return
    for (const color of ANNOTATION_COLORS) {
      const forColor = ranges.filter((r) => r.color === color).map((r) => r.range)
      const name = highlightName(color)
      if (forColor.length === 0) {
        CSS.highlights.delete(name)
        continue
      }
      CSS.highlights.set(name, new Highlight(...forColor))
    }
  }

  clear(): void {
    this.painted = []
    if (!supportsCustomHighlight()) return
    for (const color of ANNOTATION_COLORS) CSS.highlights.delete(highlightName(color))
  }

  rectInPage(range: Range): DOMRect | null {
    const rect = range.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return null
    return rect
  }

  scrollRangeIntoView(range: Range): void {
    // Custom-highlight ranges have no element of their own to scroll to, so
    // anchor on the element holding the range's start and let the browser
    // center it. The highlighted text sits inside that element.
    const node = range.startContainer
    const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
    el?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
  }

  /**
   * Hit-test a click point against painted ranges. The Custom Highlight API
   * doesn't make highlights hit-testable, so we derive a caret position from the
   * pointer and check range containment. Returns the id of the topmost (most
   * recently painted) hit, or null.
   */
  hitTest(clientX: number, clientY: number): string | null {
    const caret = caretRangeFromPoint(clientX, clientY)
    if (!caret) return null
    // Iterate in reverse so a later (overlapping) highlight wins.
    for (let i = this.painted.length - 1; i >= 0; i--) {
      const { id, range } = this.painted[i]
      if (rangeContainsPoint(range, caret)) return id
    }
    return null
  }

  onContentChange(cb: () => void): () => void {
    const root = this.getRoot()
    if (!root) return () => {}
    let raf: number | null = null
    const fire = (): void => {
      if (raf !== null) cancelAnimationFrame(raf)
      raf = requestAnimationFrame(cb)
    }
    const observer = new MutationObserver(fire)
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }

  onSelection(cb: (sel: CapturedSelection | null) => void): () => void {
    const onMouseUp = (): void => {
      // Defer so the browser finishes updating the selection.
      window.setTimeout(() => {
        const bundle = this.readSelection()
        const sel = window.getSelection()
        if (!bundle || !sel || sel.rangeCount === 0) {
          cb(null)
          return
        }
        cb({ bundle, rect: sel.getRangeAt(0).getBoundingClientRect() })
      }, 0)
    }
    document.addEventListener('mouseup', onMouseUp)
    return () => document.removeEventListener('mouseup', onMouseUp)
  }

  onHighlightClick(cb: (id: string | null) => void): () => void {
    const root = this.getRoot()
    if (!root) return () => {}
    const onClick = (e: MouseEvent): void => {
      // A link click always wins — never intercept navigation, even if the link
      // text happens to sit under a highlight.
      if ((e.target as HTMLElement).closest('a')) return
      // Ignore clicks that are part of a fresh selection (handled by the toolbar).
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) return
      const id = this.hitTest(e.clientX, e.clientY)
      // Don't call stopPropagation: this listener shares `.markdown-body` with
      // MarkdownPreview's React onClick (link/asset navigation, code-copy), and
      // stopping the native event blocks React's delegated handler entirely.
      cb(id)
    }
    root.addEventListener('click', onClick)
    return () => root.removeEventListener('click', onClick)
  }

  clearSelection(): void {
    window.getSelection()?.removeAllRanges()
  }
}

/** Caret range at a viewport point, across the standard + WebKit/Firefox variants. */
function caretRangeFromPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretRangeFromPoint?(x: number, y: number): Range | null
    caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null
  }
  if (typeof doc.caretRangeFromPoint === 'function') {
    return doc.caretRangeFromPoint(x, y)
  }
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
