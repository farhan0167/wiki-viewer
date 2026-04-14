import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import 'react-pdf/dist/Page/TextLayer.css'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import { Minus, Plus } from 'lucide-react'
import type { AssetEntry } from '@shared/types'
import { toProtocolUrl } from '@renderer/lib/resolveUrl'

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

interface Props {
  entry: AssetEntry
}

export function PdfViewer({ entry }: Props): ReactNode {
  const src = toProtocolUrl(entry.path)
  const [numPages, setNumPages] = useState<number | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [scale, setScale] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [baseWidth, setBaseWidth] = useState<number | null>(null)
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map())

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = (): void => {
      const w = el.clientWidth - 32
      if (w > 0) setBaseWidth(w)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Track which page is most visible in the scroll viewport.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !numPages) return
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        if (visible) {
          const n = Number((visible.target as HTMLElement).dataset.pageNumber)
          if (n) setCurrentPage(n)
        }
      },
      { root: el, threshold: [0, 0.25, 0.5, 0.75, 1] }
    )
    pageRefs.current.forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [numPages])

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex items-center gap-2 px-3 py-1.5 text-[12px] text-[var(--c-text-muted)]">
        <span className="tabular-nums">
          Page {currentPage} / {numPages ?? '…'}
        </span>
        <span className="mx-2 text-[var(--c-border-strong)]">|</span>
        <button
          onClick={() => setScale((s) => Math.max(0.4, +(s - 0.2).toFixed(2)))}
          className="rounded px-1.5 py-0.5 hover:bg-[var(--c-bg-hover)]"
        >
          <Minus size={12} />
        </button>
        <span className="tabular-nums text-[var(--c-text-soft)]">{Math.round(scale * 100)}%</span>
        <button
          onClick={() => setScale((s) => Math.min(4, +(s + 0.2).toFixed(2)))}
          className="rounded px-1.5 py-0.5 hover:bg-[var(--c-bg-hover)]"
        >
          <Plus size={12} />
        </button>
      </div>
      <div
        ref={scrollRef}
        className="flex flex-1 flex-col items-center gap-4 overflow-auto bg-[var(--c-bg-muted)] p-6"
      >
        {error ? (
          <div className="self-center text-[13px] text-[var(--c-danger)]">{error}</div>
        ) : (
          <Document
            file={src}
            onLoadSuccess={(doc) => {
              setNumPages(doc.numPages)
              pageRefs.current.clear()
            }}
            onLoadError={(e) => setError(e.message)}
            loading={<div className="self-center text-[13px] text-[var(--c-text-soft)]">Loading…</div>}
          >
            {baseWidth != null &&
              numPages != null &&
              Array.from({ length: numPages }, (_, i) => i + 1).map((n) => (
                <div
                  key={n}
                  data-page-number={n}
                  ref={(el) => {
                    if (el) pageRefs.current.set(n, el)
                    else pageRefs.current.delete(n)
                  }}
                  className="shadow-[0_2px_10px_rgba(15,15,15,0.08)]"
                >
                  <Page
                    pageNumber={n}
                    width={baseWidth * scale}
                    renderTextLayer
                    renderAnnotationLayer={false}
                  />
                </div>
              ))}
          </Document>
        )}
      </div>
    </div>
  )
}
