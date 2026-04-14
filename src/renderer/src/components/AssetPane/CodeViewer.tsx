import { useEffect, useState, type ReactNode } from 'react'
import { Copy, Check } from 'lucide-react'
import type { AssetEntry } from '@shared/types'
import { codeLanguage } from '@renderer/lib/assetKind'
import { highlightCode } from '@renderer/lib/markdown'

interface Props {
  entry: AssetEntry
}

const MAX_BYTES = 2_000_000 // 2 MB — larger files skip highlighting for responsiveness.

export function CodeViewer({ entry }: Props): ReactNode {
  const [text, setText] = useState<string | null>(null)
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [wrap, setWrap] = useState(false)

  useEffect(() => {
    let cancelled = false
    setText(null)
    setHtml(null)
    setError(null)
    void (async () => {
      try {
        const raw = await window.api.file.readText(entry.path)
        if (cancelled) return
        setText(raw)
        const lang = codeLanguage(entry.ext)
        if (raw.length > MAX_BYTES) {
          setHtml(null) // show plain
        } else {
          const highlighted = await highlightCode(raw, lang)
          if (!cancelled) setHtml(highlighted)
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [entry.path, entry.ext])

  const copy = async (): Promise<void> => {
    if (text == null) return
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  if (error) {
    return <div className="p-6 text-[13px] text-[var(--c-danger)]">{error}</div>
  }

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex items-center gap-2 px-3 py-1.5 text-[12px] text-[var(--c-text-muted)]">
        <span className="text-[var(--c-text-soft)]">{codeLanguage(entry.ext)}</span>
        {text && <span className="text-[var(--c-text-soft)]">· {text.length.toLocaleString()} chars</span>}
        <span className="flex-1" />
        <label className="flex cursor-pointer items-center gap-1 text-[var(--c-text-soft)]">
          <input
            type="checkbox"
            checked={wrap}
            onChange={(e) => setWrap(e.target.checked)}
            className="accent-[var(--c-accent)]"
          />
          wrap
        </label>
        <button
          onClick={() => void copy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--c-bg-hover)]"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className={`code-viewer flex-1 overflow-auto bg-[var(--c-bg-muted)] ${wrap ? 'code-viewer-wrap' : ''}`}>
        {text == null ? (
          <div className="p-6 text-[13px] text-[var(--c-text-soft)]">Loading…</div>
        ) : html ? (
          <div className="p-4" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre className="p-4 text-[12.5px] text-[var(--c-text)]">
            <code>{text}</code>
          </pre>
        )}
      </div>
    </div>
  )
}
