import { useEffect, useState, type ReactNode } from 'react'
import { MarkdownPreview } from './MarkdownPreview'
import { dirname } from '@renderer/lib/path'

interface Props {
  filePath: string
  workspaceRoot: string
  onNavigate(absPath: string): void
  depth: number
}

export const MAX_EMBED_DEPTH = 3

export function EmbeddedDocument({
  filePath,
  workspaceRoot,
  onNavigate,
  depth
}: Props): ReactNode {
  const [body, setBody] = useState<string | null>(null)
  const [title, setTitle] = useState<string>('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setError(null)
    setBody(null)
    void (async () => {
      try {
        const file = await window.api.file.read(filePath)
        if (cancelled) return
        if (file.kind !== 'markdown') {
          setError('Embedded file is not markdown')
          return
        }
        const fmTitle = file.frontmatter.title
        setTitle(typeof fmTitle === 'string' && fmTitle ? fmTitle : '')
        setBody(file.body)
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [filePath])

  return (
    <div className="wikiview-embed-child my-4">
      <button
        onClick={() => onNavigate(filePath)}
        className="mb-2 block text-[11.5px] text-[var(--c-text-soft)] hover:text-[var(--c-text-muted)] hover:underline"
      >
        ↗ {title || filePath.split('/').pop()}
      </button>
      {error ? (
        <div className="text-[12.5px] text-[var(--c-danger)]">{error}</div>
      ) : body == null ? (
        <div className="text-[12px] text-[var(--c-text-soft)]">Loading…</div>
      ) : (
        <MarkdownPreview
          body={body}
          docDir={dirname(filePath)}
          workspaceRoot={workspaceRoot}
          onNavigate={onNavigate}
          embedDepth={depth + 1}
        />
      )}
    </div>
  )
}
