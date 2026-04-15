import { useEffect, useMemo, useState, type ReactNode } from 'react'
import 'katex/dist/katex.min.css'
import './markdown.css'
import { renderMarkdown } from '@renderer/lib/markdown'
import { resolveUrl } from '@renderer/lib/resolveUrl'
import {
  extractEmbeddedViews,
  type EmbeddedViewExtract
} from '@renderer/lib/embeddedViews'
import {
  extractEmbeds,
  type EmbedExtract
} from '@renderer/lib/transclusion'
import { extractMermaid, type MermaidExtract } from '@renderer/lib/mermaidBlocks'
import { useIndexStore } from '@renderer/stores/index'
import { ViewRenderer } from '../Views/ViewRenderer'
import { EmbeddedDocument, MAX_EMBED_DEPTH } from './EmbeddedDocument'
import { MermaidBlock } from './MermaidBlock'

function rewriteUrls(html: string, docDir: string, workspaceRoot: string): string {
  if (!html) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')

  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src')
    if (!src) return
    const resolved = resolveUrl(src, docDir, workspaceRoot)
    if (resolved?.type === 'asset') img.setAttribute('src', resolved.protocolUrl)
  })

  doc.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href')
    if (!href) return
    const resolved = resolveUrl(href, docDir, workspaceRoot)
    if (!resolved) return
    if (resolved.type === 'external') {
      a.setAttribute('data-external', '1')
    } else if (resolved.type === 'document') {
      a.setAttribute('data-doc-path', resolved.absPath)
    } else if (resolved.type === 'asset') {
      a.setAttribute('href', resolved.protocolUrl)
      a.setAttribute('data-asset', '1')
    }
  })

  return doc.body.innerHTML
}

/** Split rendered HTML into segments around sentinel placeholders. Each segment is
 *  either raw HTML to inject with dangerouslySetInnerHTML, or a placeholder referencing
 *  an embedded view or a transcluded document. This lets us render React children
 *  natively between HTML islands — no portals, no detached nodes. */
type Segment =
  | { type: 'html'; html: string }
  | { type: 'view'; id: string }
  | { type: 'embed'; id: string }
  | { type: 'mermaid'; id: string }

const COMBINED_RE =
  /<p>\s*%%WIKIVIEW-(VIEW|EMBED|MERMAID):(wv-(?:view|embed|mermaid)-\d+)%%\s*<\/p>|%%WIKIVIEW-(VIEW|EMBED|MERMAID):(wv-(?:view|embed|mermaid)-\d+)%%/g

function kindToType(raw: string): 'view' | 'embed' | 'mermaid' {
  const k = raw.toLowerCase()
  if (k === 'view') return 'view'
  if (k === 'mermaid') return 'mermaid'
  return 'embed'
}

function splitSegments(html: string): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const match of html.matchAll(COMBINED_RE)) {
    const idx = match.index ?? 0
    if (idx > last) {
      out.push({ type: 'html', html: html.slice(last, idx) })
    }
    const kind = match[1] || match[3]
    const id = match[2] || match[4]
    out.push({ type: kindToType(kind), id })
    last = idx + match[0].length
  }
  if (last < html.length) {
    out.push({ type: 'html', html: html.slice(last) })
  }
  return out
}

interface Props {
  body: string
  docDir: string
  workspaceRoot: string
  onNavigate(absPath: string): void
  /** Current recursion depth for `![[...]]` embeds. Top-level is 0. */
  embedDepth?: number
}

export function MarkdownPreview({
  body,
  docDir,
  workspaceRoot,
  onNavigate,
  embedDepth = 0
}: Props): ReactNode {
  const [rawHtml, setRawHtml] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [embeddedViews, setEmbeddedViews] = useState<EmbeddedViewExtract['views']>([])
  const [embeds, setEmbeds] = useState<EmbedExtract['embeds']>([])
  const [mermaidBlocks, setMermaidBlocks] = useState<MermaidExtract['blocks']>([])
  const documents = useIndexStore((s) => s.documents)

  const currentDocPath = useMemo(() => docDir + '/_.md', [docDir])

  // Workspace-relative POSIX path of the host document's directory.
  // Used as the implicit scope root for embedded views (```wikiview-view).
  const docRelDir = useMemo(() => {
    const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')
    const d = norm(docDir)
    const r = norm(workspaceRoot)
    if (d === r) return ''
    if (d.startsWith(r + '/')) return d.slice(r.length + 1)
    return ''
  }, [docDir, workspaceRoot])

  useEffect(() => {
    let cancelled = false
    setError(null)
    void (async () => {
      try {
        const mermaidExtract = extractMermaid(body)
        const viewExtract = extractEmbeddedViews(mermaidExtract.body)
        const embedExtract = extractEmbeds(viewExtract.body, currentDocPath, documents)
        const rendered = await renderMarkdown(embedExtract.body)
        if (!cancelled) {
          setMermaidBlocks(mermaidExtract.blocks)
          setEmbeddedViews(viewExtract.views)
          setEmbeds(embedExtract.embeds)
          setRawHtml(rendered)
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [body, currentDocPath, documents])

  const segments = useMemo(() => {
    const rewritten = rewriteUrls(rawHtml, docDir, workspaceRoot)
    return splitSegments(rewritten)
  }, [rawHtml, docDir, workspaceRoot])

  const handleClick = (e: React.MouseEvent): void => {
    const target = (e.target as HTMLElement).closest('a')
    if (!target) return
    const href = target.getAttribute('href') ?? ''
    if (target.dataset.docPath) {
      e.preventDefault()
      onNavigate(target.dataset.docPath)
      return
    }
    if (target.dataset.external) {
      e.preventDefault()
      window.open(href, '_blank')
      return
    }
  }

  if (error) {
    return (
      <div className="p-6 text-sm text-[var(--c-danger)]">
        <div className="font-semibold">Failed to render</div>
        <div className="mt-1">{error}</div>
      </div>
    )
  }

  return (
    <div onClick={handleClick} className="markdown-body">
      {segments.map((seg, i) => {
        if (seg.type === 'html') {
          return (
            <div
              key={`h-${i}`}
              className="markdown-body-segment"
              dangerouslySetInnerHTML={{ __html: seg.html }}
            />
          )
        }
        if (seg.type === 'mermaid') {
          const entry = mermaidBlocks.find((b) => b.id === seg.id)
          if (!entry) return null
          return <MermaidBlock key={`m-${i}`} id={entry.id} source={entry.source} />
        }
        if (seg.type === 'view') {
          const entry = embeddedViews.find((v) => v.id === seg.id)
          if (!entry) return null
          if (entry.error) {
            return (
              <div
                key={`v-${i}`}
                className="my-4 rounded border border-[var(--c-danger)] bg-[var(--c-bg-muted)] p-3 text-[12.5px] text-[var(--c-danger)]"
              >
                Invalid wikiview-view block: {entry.error}
              </div>
            )
          }
          return (
            <div
              key={`v-${i}`}
              className="my-4 rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] p-3"
            >
              <ViewRenderer
                def={entry.def}
                workspaceRoot={workspaceRoot}
                scopeRoot={docRelDir}
                onOpen={(d) => onNavigate(d.path)}
              />
            </div>
          )
        }
        // embed
        const entry = embeds.find((e) => e.id === seg.id)
        if (!entry) return null
        if (embedDepth >= MAX_EMBED_DEPTH) {
          return (
            <div
              key={`e-${i}`}
              className="my-4 rounded border border-[var(--c-danger)] bg-[var(--c-bg-muted)] p-3 text-[12.5px] text-[var(--c-danger)]"
            >
              Embed depth limit reached (max {MAX_EMBED_DEPTH}): ![[{entry.raw}]]
            </div>
          )
        }
        if (!entry.absPath) {
          return (
            <div
              key={`e-${i}`}
              className="my-4 rounded border border-[var(--c-border)] bg-[var(--c-bg-muted)] p-3 text-[12.5px] text-[var(--c-text-soft)]"
            >
              Not found: ![[{entry.raw}]]
            </div>
          )
        }
        return (
          <EmbeddedDocument
            key={`e-${i}`}
            filePath={entry.absPath}
            workspaceRoot={workspaceRoot}
            onNavigate={onNavigate}
            depth={embedDepth}
          />
        )
      })}
    </div>
  )
}
