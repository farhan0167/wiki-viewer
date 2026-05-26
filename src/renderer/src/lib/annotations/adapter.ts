import type { Annotation, AnnotationColor } from '@shared/types'

/** Selector bundle read from a live selection — the subset of an Annotation that anchors text. */
export type SelectorBundle = Pick<Annotation, 'exact' | 'prefix' | 'suffix' | 'textPosition'>

/** A finished selection: the anchor bundle plus its rect in *page* coordinates (for the toolbar). */
export interface CapturedSelection {
  bundle: SelectorBundle
  rect: DOMRect
}

/**
 * The only surface that touches the DOM. The anchor engine is renderer-agnostic
 * and drives everything through this seam; each viewer (Markdown, HTML) implements
 * it. For HTML every method crosses the iframe boundary, but the engine can't tell.
 * See `.claude/specifications/annotations-spec.md` §5.0.
 */
export interface AnnotationAdapter {
  /** Root element to anchor within (a div for Markdown, the iframe body for HTML). */
  getTextRoot(): HTMLElement | null
  /** Read the current selection as a selector bundle, or null if there's no usable selection. */
  readSelection(): SelectorBundle | null
  /** Paint resolved ranges. Called with the full set on every re-paint pass. */
  paint(ranges: PaintRange[]): void
  /** Remove all painted highlights. */
  clear(): void
  /** Bounding rect of a resolved range, in page coordinates (for gutter alignment). */
  rectInPage(range: Range): DOMRect | null
  /** Scroll a resolved range to the vertical center of the viewer. */
  scrollRangeIntoView(range: Range): void
  /** Subscribe to "content changed, re-resolve+re-paint" (render, mutation). Returns unsubscribe. */
  onContentChange(cb: () => void): () => void
  /**
   * Subscribe to the user finishing a selection in the text root. Fires with the
   * captured selection, or null when the selection was cleared/collapsed. The
   * adapter owns *which* document it listens on (parent vs. iframe). Returns unsubscribe.
   */
  onSelection(cb: (sel: CapturedSelection | null) => void): () => void
  /**
   * Subscribe to a click on an already-painted highlight. Fires with the hit id,
   * or null for a click that lands on no highlight (so the host can deselect).
   * Returns unsubscribe.
   */
  onHighlightClick(cb: (id: string | null) => void): () => void
  /** Drop the current text selection (after a highlight is placed). */
  clearSelection(): void
}

export interface PaintRange {
  id: string
  range: Range
  color: AnnotationColor
}
