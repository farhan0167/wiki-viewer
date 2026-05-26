import * as textQuote from 'dom-anchor-text-quote'
import * as textPosition from 'dom-anchor-text-position'
import type { Annotation } from '@shared/types'
import type { SelectorBundle } from './adapter'

/** Result of resolving one annotation against the current rendered text. */
export type Resolved =
  | { id: string; status: 'placed'; range: Range; refreshedPosition: { start: number; end: number } }
  | { id: string; status: 'orphan' }

/** Plain rendered text of a root, used for the textPosition verify fast-path. */
function rootText(root: Node): string {
  return root.textContent ?? ''
}

/**
 * Compute a selector bundle from a live DOM Range, against `root`'s rendered text.
 * `dom-anchor-text-quote.fromRange` returns { exact, prefix, suffix }; we pair it
 * with the text position so the hint survives the round-trip.
 */
export function selectorsFromRange(root: HTMLElement, range: Range): SelectorBundle | null {
  const exact = range.toString()
  if (!exact.trim()) return null
  try {
    const pos = textPosition.fromRange(root, range)
    const quote = textQuote.fromTextPosition(root, pos)
    return {
      exact: quote.exact,
      prefix: quote.prefix ?? '',
      suffix: quote.suffix ?? '',
      textPosition: { start: pos.start, end: pos.end }
    }
  } catch {
    return null
  }
}

/**
 * Re-locate one annotation in `root`. Resolution order (spec §4):
 *   1. textPosition fast-path — verify the stored offsets still spell `exact`.
 *   2. quote match — search by exact, disambiguated by prefix/suffix, position as hint.
 *      The library falls through to approximate matching internally.
 *   3. orphan — no confident match; never paint.
 */
export function resolveOne(root: HTMLElement, ann: Annotation): Resolved {
  const text = rootText(root)
  const { start, end } = ann.textPosition

  // 1. textPosition fast-path.
  if (end > start && end <= text.length && text.slice(start, end) === ann.exact) {
    try {
      const range = textPosition.toRange(root, { start, end })
      return { id: ann.id, status: 'placed', range, refreshedPosition: { start, end } }
    } catch {
      // fall through to quote search
    }
  }

  // 2. quote match (exact + prefix/suffix, with the stored start as a locality hint).
  try {
    const range = textQuote.toRange(
      root,
      { exact: ann.exact, prefix: ann.prefix, suffix: ann.suffix },
      { hint: start }
    )
    if (range && range.toString().length > 0) {
      const pos = textPosition.fromRange(root, range)
      return {
        id: ann.id,
        status: 'placed',
        range,
        refreshedPosition: { start: pos.start, end: pos.end }
      }
    }
  } catch {
    // fall through to orphan
  }

  // 3. orphan.
  return { id: ann.id, status: 'orphan' }
}

/** Resolve every annotation. Order is preserved so callers can map back to the source list. */
export function resolveAll(root: HTMLElement, annotations: Annotation[]): Resolved[] {
  return annotations.map((ann) => resolveOne(root, ann))
}
