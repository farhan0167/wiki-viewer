import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { setImageSize } from '@renderer/lib/imageSyntax'
import {
  extractExcalidraw,
  type ExcalidrawExtract
} from '@renderer/lib/excalidrawBlocks'
import { useIndexStore } from '@renderer/stores/index'
import { ViewRenderer } from '../Views/ViewRenderer'
import { EmbeddedDocument, MAX_EMBED_DEPTH } from './EmbeddedDocument'
import { MermaidBlock } from './MermaidBlock'
import { ExcalidrawBlock } from './ExcalidrawBlock'

const COPY_ICON_SVG =
  '<svg class="icon-copy" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>'
const CHECK_ICON_SVG =
  '<svg class="icon-check" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'

function rewriteUrls(html: string, docDir: string, workspaceRoot: string): string {
  if (!html) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')

  let imgIndex = 0
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src')
    if (!src) return
    const resolved = resolveUrl(src, docDir, workspaceRoot)
    if (resolved?.type === 'asset') img.setAttribute('src', resolved.protocolUrl)
    // Obsidian-style sizing: ![alt|400](path) or ![alt|400x300](path).
    // Only treat the trailing |digits[xdigits] as size; anything else stays in alt.
    const alt = img.getAttribute('alt') ?? ''
    const sizeMatch = alt.match(/^(.*)\|(\d+)(?:x(\d+))?$/)
    if (sizeMatch) {
      const [, rest, w, h] = sizeMatch
      img.setAttribute('alt', rest)
      img.setAttribute('width', w)
      if (h) img.setAttribute('height', h)
    }
    // Tag in source order so the drag handler can map back to the source body.
    img.setAttribute('data-img-index', String(imgIndex++))
    // Wrap in a span so we can layer a right-edge resize handle as a sibling
    // (pseudo-elements can't attach to replaced elements like <img>).
    const wrapper = doc.createElement('span')
    wrapper.className = 'md-img-wrap'
    img.parentNode?.insertBefore(wrapper, img)
    wrapper.appendChild(img)
    const handle = doc.createElement('span')
    handle.className = 'md-img-handle'
    handle.setAttribute('data-img-handle', '1')
    wrapper.appendChild(handle)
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
      a.setAttribute('data-asset-path', resolved.absPath)
    }
  })

  doc.querySelectorAll('pre').forEach((pre) => {
    if (pre.parentElement?.classList.contains('code-block')) return
    const wrapper = doc.createElement('div')
    wrapper.className = 'code-block'
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'code-copy-btn'
    btn.setAttribute('data-copy', '1')
    btn.setAttribute('aria-label', 'Copy code')
    btn.innerHTML = COPY_ICON_SVG + CHECK_ICON_SVG
    pre.parentNode?.insertBefore(wrapper, pre)
    wrapper.appendChild(pre)
    wrapper.appendChild(btn)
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
  | { type: 'excalidraw'; id: string }

const COMBINED_RE =
  /<p>\s*%%WIKIVIEW-(VIEW|EMBED|MERMAID|EXCALIDRAW):(wv-(?:view|embed|mermaid|excalidraw)-\d+)%%\s*<\/p>|%%WIKIVIEW-(VIEW|EMBED|MERMAID|EXCALIDRAW):(wv-(?:view|embed|mermaid|excalidraw)-\d+)%%/g

function kindToType(raw: string): 'view' | 'embed' | 'mermaid' | 'excalidraw' {
  const k = raw.toLowerCase()
  if (k === 'view') return 'view'
  if (k === 'mermaid') return 'mermaid'
  if (k === 'excalidraw') return 'excalidraw'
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
  /** Called with a new body string when the user resizes an image. If omitted,
   *  resize handles are hidden (read-only contexts: print preview, transclusions). */
  onBodyChange?(next: string): void
  /** Current recursion depth for `![[...]]` embeds. Top-level is 0. */
  embedDepth?: number
}

function MarkdownPreviewImpl({
  body,
  docDir,
  workspaceRoot,
  onNavigate,
  onBodyChange,
  embedDepth = 0
}: Props): ReactNode {
  const [rawHtml, setRawHtml] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [embeddedViews, setEmbeddedViews] = useState<EmbeddedViewExtract['views']>([])
  const [embeds, setEmbeds] = useState<EmbedExtract['embeds']>([])
  const [mermaidBlocks, setMermaidBlocks] = useState<MermaidExtract['blocks']>([])
  const [excalidrawBlocks, setExcalidrawBlocks] = useState<ExcalidrawExtract['blocks']>([])
  const documents = useIndexStore((s) => s.documents)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef(body)
  useEffect(() => {
    bodyRef.current = body
  }, [body])

  const handleImagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      if (!onBodyChange) return
      const target = e.target as HTMLElement
      const handle = target.closest('[data-img-handle]') as HTMLElement | null
      if (!handle) return
      const wrap = handle.parentElement
      const img = wrap?.querySelector('img') as HTMLImageElement | null
      if (!img) return
      const indexAttr = img.getAttribute('data-img-index')
      if (indexAttr === null) return
      const sourceIndex = Number(indexAttr)
      const rect = img.getBoundingClientRect()
      e.preventDefault()
      handle.setPointerCapture(e.pointerId)
      wrap?.classList.add('is-resizing')
      const startX = e.clientX
      const startW = rect.width

      const onMove = (ev: PointerEvent): void => {
        const next = Math.max(40, Math.round(startW + (ev.clientX - startX)))
        img.style.width = `${next}px`
      }
      const onUp = (ev: PointerEvent): void => {
        handle.removeEventListener('pointermove', onMove)
        handle.removeEventListener('pointerup', onUp)
        handle.removeEventListener('pointercancel', onUp)
        wrap?.classList.remove('is-resizing')
        const finalW = Math.max(40, Math.round(startW + (ev.clientX - startX)))
        if (Math.abs(finalW - startW) >= 2) {
          onBodyChange(setImageSize(bodyRef.current, sourceIndex, finalW))
        }
      }
      handle.addEventListener('pointermove', onMove)
      handle.addEventListener('pointerup', onUp)
      handle.addEventListener('pointercancel', onUp)
    },
    [onBodyChange]
  )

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
        const excalidrawExtract = extractExcalidraw(mermaidExtract.body)
        const viewExtract = extractEmbeddedViews(excalidrawExtract.body)
        const embedExtract = extractEmbeds(viewExtract.body, currentDocPath, documents)
        const rendered = await renderMarkdown(embedExtract.body)
        if (!cancelled) {
          setMermaidBlocks(mermaidExtract.blocks)
          setExcalidrawBlocks(excalidrawExtract.blocks)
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
    const copyBtn = (e.target as HTMLElement).closest(
      'button[data-copy]'
    ) as HTMLButtonElement | null
    if (copyBtn) {
      e.preventDefault()
      e.stopPropagation()
      const pre = copyBtn.parentElement?.querySelector('pre')
      const text = pre?.textContent ?? ''
      if (text) {
        void navigator.clipboard.writeText(text)
        copyBtn.setAttribute('data-copied', '1')
        window.setTimeout(() => copyBtn.removeAttribute('data-copied'), 1200)
      }
      return
    }
    const target = (e.target as HTMLElement).closest('a')
    if (!target) return
    const href = target.getAttribute('href') ?? ''
    if (target.dataset.docPath) {
      e.preventDefault()
      onNavigate(target.dataset.docPath)
      return
    }
    if (target.dataset.assetPath) {
      // Open workspace-local assets in the AssetPane instead of letting the
      // browser navigate to the raw protocol URL (which replaces the window).
      e.preventDefault()
      onNavigate(target.dataset.assetPath)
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
    <div
      ref={containerRef}
      onClick={handleClick}
      onPointerDown={handleImagePointerDown}
      className={`markdown-body${onBodyChange ? ' markdown-body--editable' : ''}`}
    >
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
        if (seg.type === 'excalidraw') {
          const entry = excalidrawBlocks.find((b) => b.id === seg.id)
          if (!entry) return null
          return (
            <ExcalidrawBlock
              key={`x-${i}`}
              file={entry.file}
              docDir={docDir}
              workspaceRoot={workspaceRoot}
            />
          )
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

// Memoized so annotation-state re-renders in the parent (selection toolbar,
// resolved highlights — all sharing DocumentPane) don't reconcile the
// dangerouslySetInnerHTML segments. Re-applying identical innerHTML replaces the
// text nodes a live selection is anchored to, collapsing it the instant the
// toolbar appears. Props are kept referentially stable by the parent, so a real
// content change (body/doc switch) still re-renders.
export const MarkdownPreview = memo(MarkdownPreviewImpl)
