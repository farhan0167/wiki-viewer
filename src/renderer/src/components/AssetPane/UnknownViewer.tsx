import { useState, type ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import type { AssetEntry } from '@shared/types'

interface Props {
  entry: AssetEntry
}

export function UnknownViewer({ entry }: Props): ReactNode {
  const [error, setError] = useState<string | null>(null)

  const open = async (): Promise<void> => {
    try {
      await window.api.shell.openPath(entry.path)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-10 text-center text-[13px] text-[var(--c-text-muted)]">
      <div className="font-medium text-[var(--c-text)]">No preview available</div>
      <div className="text-[12px] text-[var(--c-text-soft)]">
        .{entry.ext || '?'} — {entry.name}
      </div>
      <button
        onClick={() => void open()}
        className="inline-flex items-center gap-2 rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-3 py-1.5 text-[12.5px] text-[var(--c-text)] hover:bg-[var(--c-bg-hover)]"
      >
        <ExternalLink size={14} /> Open in system default
      </button>
      {error && <div className="text-[12px] text-[var(--c-danger)]">{error}</div>}
    </div>
  )
}
