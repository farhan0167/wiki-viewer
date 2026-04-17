import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, X, CaseSensitive } from 'lucide-react'

interface Props {
  /** Root element to search within. Highlights are injected into its descendant text nodes. */
  rootRef: React.RefObject<HTMLElement | null>
  /** Bumped whenever the preview DOM changes (e.g., body edits, file switch). */
  contentVersion: number
  /** Close handler (e.g., Esc). */
  onClose(): void
}

const MARK_ATTR = 'data-wv-find'
const ACTIVE_ATTR = 'data-wv-find-active'

function unwrapMarks(root: HTMLElement): void {
  const marks = root.querySelectorAll<HTMLElement>(`mark[${MARK_ATTR}]`)
  marks.forEach((m) => {
    const parent = m.parentNode
    if (!parent) return
    while (m.firstChild) parent.insertBefore(m.firstChild, m)
    parent.removeChild(m)
  })
  root.normalize()
}

/** Walk text nodes under `root`, wrapping matches of `query` in <mark>. Returns the marks. */
function wrapMatches(root: HTMLElement, query: string, caseSensitive: boolean): HTMLElement[] {
  if (!query) return []
  const needle = caseSensitive ? query : query.toLowerCase()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT
      // Skip text inside already-injected marks or script/style nodes.
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest(`mark[${MARK_ATTR}]`)) return NodeFilter.FILTER_REJECT
      const tag = parent.tagName
      if (tag === 'SCRIPT' || tag === 'STYLE') return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    }
  })

  const targets: Text[] = []
  let n: Node | null = walker.nextNode()
  while (n) {
    targets.push(n as Text)
    n = walker.nextNode()
  }

  const marks: HTMLElement[] = []
  for (const text of targets) {
    const value = text.nodeValue ?? ''
    const hay = caseSensitive ? value : value.toLowerCase()
    let from = 0
    const pieces: (string | HTMLElement)[] = []
    let idx = hay.indexOf(needle, from)
    if (idx === -1) continue
    while (idx !== -1) {
      if (idx > from) pieces.push(value.slice(from, idx))
      const mark = document.createElement('mark')
      mark.setAttribute(MARK_ATTR, '1')
      mark.textContent = value.slice(idx, idx + query.length)
      pieces.push(mark)
      marks.push(mark)
      from = idx + query.length
      idx = hay.indexOf(needle, from)
    }
    if (from < value.length) pieces.push(value.slice(from))

    const parent = text.parentNode
    if (!parent) continue
    const frag = document.createDocumentFragment()
    for (const p of pieces) {
      frag.appendChild(typeof p === 'string' ? document.createTextNode(p) : p)
    }
    parent.replaceChild(frag, text)
  }
  return marks
}

export function PreviewFindBar({ rootRef, contentVersion, onClose }: Props): ReactNode {
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [current, setCurrent] = useState(0)
  const [total, setTotal] = useState(0)
  const marksRef = useRef<HTMLElement[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  // Focus input on mount.
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  // (Re)highlight whenever query, case toggle, or underlying content changes.
  // Also re-highlights on DOM mutations (async markdown rendering) via a
  // debounced MutationObserver.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    let rafId: number | null = null
    const rehighlight = (): void => {
      unwrapMarks(root)
      const marks = wrapMatches(root, query, caseSensitive)
      marksRef.current = marks
      setTotal(marks.length)
      setCurrent(marks.length ? 0 : -1)
    }

    rehighlight()

    // Watch for async preview updates (markdown re-renders, transclusions, etc.).
    const observer = new MutationObserver((mutations) => {
      // Skip mutations we caused ourselves (mark insert/remove).
      const selfOnly = mutations.every((m) =>
        Array.from(m.addedNodes)
          .concat(Array.from(m.removedNodes))
          .every(
            (n) =>
              n.nodeType === Node.ELEMENT_NODE &&
              (n as Element).tagName === 'MARK' &&
              (n as Element).hasAttribute(MARK_ATTR)
          )
      )
      if (selfOnly) return
      if (rafId !== null) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(rehighlight)
    })
    observer.observe(root, { childList: true, subtree: true, characterData: true })

    return () => {
      observer.disconnect()
      if (rafId !== null) cancelAnimationFrame(rafId)
      unwrapMarks(root)
      marksRef.current = []
      setTotal(0)
    }
  }, [query, caseSensitive, contentVersion, rootRef])

  // Update active-match styling and scroll.
  useEffect(() => {
    const marks = marksRef.current
    marks.forEach((m, i) => {
      if (i === current) m.setAttribute(ACTIVE_ATTR, '1')
      else m.removeAttribute(ACTIVE_ATTR)
    })
    if (current >= 0 && marks[current]) {
      marks[current].scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [current, query, caseSensitive, contentVersion])

  const label = useMemo(() => {
    if (!query) return '0 / 0'
    if (total === 0) return 'No matches'
    return `${current + 1} / ${total}`
  }, [query, current, total])

  const go = (delta: number): void => {
    if (total === 0) return
    setCurrent((c) => (c + delta + total) % total)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      go(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  return (
    <div className="flex items-center gap-1 border-b border-[var(--c-border)] bg-[var(--c-bg-muted)] px-3 py-1.5 text-[12.5px] text-[var(--c-text)]">
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Find in document"
        className="w-64 rounded border border-[var(--c-border)] bg-[var(--c-bg)] px-2 py-[2px] text-[12.5px] text-[var(--c-text)] outline-none focus:border-[var(--c-accent)]"
      />
      <span className="min-w-[70px] px-2 text-[var(--c-text-soft)]">{label}</span>
      <button
        onClick={() => setCaseSensitive((v) => !v)}
        title="Match case"
        className={`rounded p-1 ${caseSensitive ? 'bg-[var(--c-accent-soft)] text-[var(--c-text)]' : 'text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]'}`}
      >
        <CaseSensitive size={14} />
      </button>
      <button
        onClick={() => go(-1)}
        title="Previous (Shift+Enter)"
        disabled={total === 0}
        className="rounded p-1 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] disabled:opacity-40"
      >
        <ChevronUp size={14} />
      </button>
      <button
        onClick={() => go(1)}
        title="Next (Enter)"
        disabled={total === 0}
        className="rounded p-1 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] disabled:opacity-40"
      >
        <ChevronDown size={14} />
      </button>
      <button
        onClick={onClose}
        title="Close (Esc)"
        className="ml-auto rounded p-1 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
      >
        <X size={14} />
      </button>
    </div>
  )
}
