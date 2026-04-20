import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Printer, X } from 'lucide-react'
import { MarkdownPreview } from './MarkdownView/MarkdownPreview'
import { basename } from '../lib/path'

interface Props {
  filePath: string
  docDir: string
  workspaceRoot: string
  body: string
  /** Printed as the H1 at the top of the first page. Falls back to the
   *  filename; the modal never renders an empty title. */
  title: string
  onClose(): void
}

// Letter paper at 96 CSS px per inch (Chromium's print baseline).
// Margins match the `margins` option passed to `printToPDF` in src/main/pdf.ts.
const PAPER_WIDTH_PX = 8.5 * 96 // 816
const PAPER_HEIGHT_PX = 11 * 96 // 1056
const MARGIN_PX = 0.5 * 96 // 48
const CONTENT_WIDTH_PX = PAPER_WIDTH_PX - 2 * MARGIN_PX // 720 (7.5in)
const CONTENT_HEIGHT_PX = PAPER_HEIGHT_PX - 2 * MARGIN_PX // 960 (10in)
const SCROLL_GUTTER_PX = 48 // outer padding on the preview scroll area (p-6)

/** Collect all stylesheet text from the current document. Cross-origin or
 *  protected sheets (rare in Electron) fall back to their <link> URL. */
function collectStylesheets(): string {
  const chunks: string[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules
      if (!rules) continue
      for (const rule of Array.from(rules)) chunks.push(rule.cssText)
    } catch {
      // Sheet is inaccessible; skip. The print window will miss these rules.
    }
  }
  return chunks.join('\n')
}

export function PrintPreviewModal({
  filePath,
  docDir,
  workspaceRoot,
  body,
  title,
  onClose
}: Props): ReactNode {
  // Mirrors Chromium's `printToPDF({ scale })` semantics: applied to the CSS
  // canvas *before* pagination. Smaller scale → wider canvas → content reflows
  // looser and fits more per page. Larger scale → narrower canvas → content
  // wraps tighter and uses more pages.
  const [scale, setScale] = useState(1.0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  // Width the scroll container can give to the paper, in CSS px. Drives the
  // display-only fit ratio below. Remeasured on resize so the preview always
  // stays inside the modal.
  const [viewportWidth, setViewportWidth] = useState(0)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = (): void => setViewportWidth(el.clientWidth - SCROLL_GUTTER_PX)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const handleSave = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      // Grab the rendered HTML from the print wrapper. The title we injected
      // above the body is a sibling inside this root, so it's captured
      // alongside the markdown content. Mermaid/Excalidraw blocks render
      // client-side as SVG/canvas into this tree, so capturing innerHTML
      // after mount gets them for free.
      const root = previewRef.current
      const html = root?.innerHTML ?? ''
      const css = collectStylesheets()
      const name = basename(filePath).replace(/\.md$/i, '') || 'document'
      const result = await window.api.file.printToPdf({
        html,
        css,
        suggestedName: name,
        scale
      })
      if (result) onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  // Chromium's `printToPDF({ scale: s })` lays out against a viewport of
  // width `paperContentPx / s` in CSS px, then maps that canvas onto the
  // fixed paper. So: at s=0.5 the layout viewport is *2× wider* in CSS px
  // (content reflows looser); at s=2.0 it's *half as wide* (content wraps
  // tighter). The preview canvas mirrors that pre-scale width so reflow
  // matches the PDF output exactly.
  const canvasWidthPx = CONTENT_WIDTH_PX / scale
  const canvasMinHeightPx = CONTENT_HEIGHT_PX / scale

  // After the layout-scale (via `zoom`), the paper renders at its true
  // 8.5in width on screen. If the modal isn't wide enough for that, apply
  // an extra display-only `transform: scale()` to shrink the whole paper
  // so it fits — this is purely cosmetic and does NOT affect pagination
  // or the final PDF. Cap at 1.0 so we never magnify beyond real size.
  const fitRatio =
    viewportWidth > 0 ? Math.min(1, viewportWidth / PAPER_WIDTH_PX) : 1

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 backdrop-blur-[2px]"
      onClick={busy ? undefined : onClose}
    >
      <div
        className="mt-[5vh] flex h-[90vh] w-[85vw] max-w-[1000px] flex-col overflow-hidden rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--c-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Printer size={16} className="text-[var(--c-text-soft)]" />
            <h2 className="text-[14px] font-semibold text-[var(--c-text)]">Print to PDF</h2>
          </div>
          <button
            onClick={onClose}
            disabled={busy}
            className="rounded p-0.5 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] disabled:opacity-40"
          >
            <X size={14} />
          </button>
        </div>

        <div className="flex items-center gap-4 border-b border-[var(--c-border)] px-4 py-2.5 text-[12.5px]">
          <label
            className="flex items-center gap-2 text-[var(--c-text-soft)]"
            title="Applied before pagination — smaller values fit more content per page."
          >
            Scale
            <input
              type="range"
              min={0.5}
              max={2.0}
              step={0.05}
              value={scale}
              onChange={(e) => setScale(Number(e.target.value))}
              className="w-[180px]"
              disabled={busy}
            />
            <span className="w-[42px] font-mono text-[var(--c-text)]">
              {Math.round(scale * 100)}%
            </span>
          </label>
          <div className="flex-1" />
          <button
            onClick={() => void handleSave()}
            disabled={busy}
            className="rounded-md bg-[var(--c-accent)] px-3 py-1.5 text-[12.5px] font-medium text-white hover:opacity-90 disabled:opacity-40"
          >
            {busy ? 'Saving…' : 'Save as PDF'}
          </button>
        </div>

        {error && (
          <div className="border-b border-red-600/30 bg-red-600/10 px-4 py-2 text-[12px] text-red-700 dark:text-red-400">
            {error}
          </div>
        )}

        <div
          ref={scrollRef}
          className="flex-1 overflow-auto bg-[var(--c-bg-muted)] p-6"
        >
          {/* Fit-to-modal wrapper: `zoom` (Chromium-only, fine in Electron)
              scales both layout and display, so the scroll container sees the
              correctly-sized post-fit dimensions. Unlike `transform: scale()`
              this keeps vertical scroll honest at all fit ratios. */}
          <div
            className="mx-auto"
            style={{
              zoom: fitRatio,
              width: `${PAPER_WIDTH_PX}px`
            }}
          >
            {/* Paper: fixed 8.5in × 11in visually. Margins live inside so
                the white "paper" surface is visible around the content. */}
            <div
              className="bg-white text-black shadow-lg"
              style={{
                width: `${PAPER_WIDTH_PX}px`,
                minHeight: `${PAPER_HEIGHT_PX}px`,
                padding: `${MARGIN_PX}px`,
                boxSizing: 'border-box'
              }}
            >
              {/* Content canvas: sized in *pre-zoom* CSS px to match what
                  Chromium will lay out against during printToPDF at this
                  scale. `zoom` then scales it down so the rendered paper
                  stays 8.5in visually, while line breaks / table wrapping
                  / pagination match the PDF. */}
              <div
                style={{
                  width: `${canvasWidthPx}px`,
                  minHeight: `${canvasMinHeightPx}px`,
                  zoom: scale
                }}
              >
                {/* This wrapper is what handleSave captures. The title is
                    rendered here (not inside MarkdownPreview) so it ships
                    with the printed HTML as a proper H1. We re-use the
                    .markdown-body class so existing h1 styling applies
                    both on screen and in the PDF. */}
                <div ref={previewRef} className="markdown-body">
                  <h1 className="print-title">{title}</h1>
                  <MarkdownPreview
                    body={body}
                    docDir={docDir}
                    workspaceRoot={workspaceRoot}
                    onNavigate={() => {
                      // Navigation from the preview is a no-op; the modal
                      // is a read-only render target.
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
