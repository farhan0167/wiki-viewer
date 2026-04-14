import { useEffect, useMemo, useState, type ReactNode } from 'react'

interface Heading {
  id: string
  level: number
  text: string
}

interface Props {
  body: string
  /** Container whose headings we should track. Provide the scrollable element. */
  scrollContainer: HTMLElement | null
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
}

function extractHeadings(body: string): Heading[] {
  const out: Heading[] = []
  const seen = new Map<string, number>()
  const lines = body.split('\n')
  let inFence = false
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const level = m[1].length
    const text = m[2].trim()
    let id = slugify(text)
    if (!id) continue
    const n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    if (n > 0) id = `${id}-${n}`
    out.push({ id, level, text })
  }
  return out
}

export function Outline({ body, scrollContainer }: Props): ReactNode {
  const headings = useMemo(() => extractHeadings(body), [body])
  const [active, setActive] = useState<string | null>(null)

  // Find heading elements in the rendered DOM, assign ids by position, and
  // set up an IntersectionObserver to highlight the nearest one. We filter
  // out headings that live inside transcluded children so indices stay aligned
  // with the top-level body we parsed.
  // Tick bumps whenever we need to re-scan the DOM for rendered headings.
  const [scanTick, setScanTick] = useState(0)

  // The preview body renders asynchronously; poll briefly until the heading
  // count in the DOM matches what we parsed from the source.
  useEffect(() => {
    if (!scrollContainer || headings.length === 0) return
    let cancelled = false
    let attempts = 0
    const tick = (): void => {
      if (cancelled) return
      attempts += 1
      const found = scrollContainer.querySelectorAll('h1, h2, h3, h4, h5, h6').length
      if (found >= headings.length || attempts >= 20) {
        setScanTick((n) => n + 1)
        return
      }
      setTimeout(tick, 60)
    }
    tick()
    return () => {
      cancelled = true
    }
  }, [body, scrollContainer, headings.length])

  useEffect(() => {
    if (!scrollContainer || headings.length === 0) return
    const all = scrollContainer.querySelectorAll<HTMLElement>(
      'h1, h2, h3, h4, h5, h6'
    )
    const topLevel: HTMLElement[] = []
    all.forEach((el) => {
      // Skip headings inside transcluded embeds — those have their own inner
      // `.markdown-body` wrapper created by EmbeddedDocument.
      if (el.closest('.wikiview-embed-child')) return
      topLevel.push(el)
    })
    const els: HTMLElement[] = []
    const count = Math.min(topLevel.length, headings.length)
    for (let i = 0; i < count; i++) {
      topLevel[i].id = headings[i].id
      els.push(topLevel[i])
    }

    if (els.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0]) setActive(visible[0].target.id)
      },
      {
        root: scrollContainer,
        rootMargin: '0px 0px -70% 0px',
        threshold: [0, 1]
      }
    )
    els.forEach((el) => observer.observe(el))
    setActive((prev) => prev ?? els[0]?.id ?? null)
    return () => observer.disconnect()
  }, [headings, scrollContainer, scanTick])

  const jumpTo = (id: string): void => {
    if (!scrollContainer) return
    const el = scrollContainer.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setActive(id)
    }
  }

  if (headings.length === 0) {
    return (
      <div className="p-3 text-[12px] text-[var(--c-text-soft)]">No headings</div>
    )
  }

  const minLevel = Math.min(...headings.map((h) => h.level))

  return (
    <nav className="flex flex-col gap-[2px] py-2 pr-2 text-[12.5px]">
      <div className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wide text-[var(--c-text-soft)]">
        On this page
      </div>
      {headings.map((h) => {
        const indent = (h.level - minLevel) * 12
        const isActive = active === h.id
        return (
          <button
            key={h.id}
            onClick={() => jumpTo(h.id)}
            style={{ paddingLeft: 8 + indent }}
            className={`block truncate rounded py-[3px] pr-2 text-left leading-snug transition-colors ${
              isActive
                ? 'bg-[var(--c-bg-hover)] text-[var(--c-text)]'
                : 'text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]'
            }`}
          >
            {h.text}
          </button>
        )
      })}
    </nav>
  )
}
