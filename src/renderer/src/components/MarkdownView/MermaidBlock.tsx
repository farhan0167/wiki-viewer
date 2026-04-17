import { useEffect, useRef, useState, type ReactNode } from 'react'
import mermaid from 'mermaid'
import { Maximize2, Minimize2 } from 'lucide-react'

let initialized = false
let lastTheme: 'default' | 'dark' = 'default'

function currentTheme(): 'default' | 'dark' {
  return document.documentElement.classList.contains('theme-dark') ? 'dark' : 'default'
}

function ensureInitialized(theme: 'default' | 'dark'): void {
  if (initialized && lastTheme === theme) return
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme,
    fontFamily: 'inherit'
  })
  initialized = true
  lastTheme = theme
}

interface Props {
  id: string
  source: string
}

export function MermaidBlock({ id, source }: Props): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [svg, setSvg] = useState<string>('')
  const [themeVersion, setThemeVersion] = useState(0)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    const root = document.documentElement
    const mo = new MutationObserver(() => setThemeVersion((v) => v + 1))
    mo.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    setError(null)
    const theme = currentTheme()
    ensureInitialized(theme)
    // Render ids must be valid CSS selectors and unique per render call.
    const renderId = `mermaid-${id}-${themeVersion}`
    mermaid
      .render(renderId, source)
      .then(({ svg, bindFunctions }) => {
        if (cancelled) return
        setSvg(svg)
        // Defer binding until after the SVG is in the DOM.
        queueMicrotask(() => {
          if (!cancelled && hostRef.current && bindFunctions) {
            bindFunctions(hostRef.current)
          }
        })
      })
      .catch((err: unknown) => {
        if (!cancelled) setError((err as Error).message ?? 'Failed to render diagram')
      })
    return () => {
      cancelled = true
    }
  }, [id, source, themeVersion])

  if (error) {
    return (
      <div className="my-4 rounded border border-[var(--c-danger)] bg-[var(--c-bg-muted)] p-3 text-[12.5px] text-[var(--c-danger)]">
        <div className="font-semibold">Mermaid diagram failed</div>
        <div className="mt-1 whitespace-pre-wrap">{error}</div>
      </div>
    )
  }

  return (
    <figure
      className="markdown-mermaid group relative my-4"
      data-expanded={expanded ? 'true' : undefined}
    >
      <div
        ref={hostRef}
        className="flex justify-center overflow-x-auto"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-label={expanded ? 'Collapse diagram' : 'Expand diagram'}
        title={expanded ? 'Collapse' : 'Expand'}
        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded border border-[var(--c-border)] bg-[var(--c-bg)] text-[var(--c-text-soft)] opacity-0 shadow-sm transition hover:text-[var(--c-text)] group-hover:opacity-100 focus:opacity-100"
      >
        {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
    </figure>
  )
}
