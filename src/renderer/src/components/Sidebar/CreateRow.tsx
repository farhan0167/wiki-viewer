import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Book, File, FileText, Folder, Table2 } from 'lucide-react'
import type { NewEntryKind } from '@shared/types'

interface Props {
  depth: number
  kind: NewEntryKind
  onCommit(name: string): void
  onCancel(): void
}

export function CreateRow({ depth, kind, onCommit, onCancel }: Props): ReactNode {
  const ref = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    requestAnimationFrame(() => {
      ref.current?.focus()
      ref.current?.select()
    })
  }, [])

  const Icon =
    kind === 'bundle'
      ? Book
      : kind === 'database'
        ? Table2
        : kind === 'file'
          ? File
          : kind === 'folder'
            ? Folder
            : FileText
  const placeholder =
    kind === 'bundle'
      ? 'new-bundle'
      : kind === 'database'
        ? 'new-database'
        : kind === 'file'
          ? 'new-file.py'
          : kind === 'folder'
            ? 'new-folder'
            : 'new-document'
  const indentPx = 6 + depth * 16

  return (
    <div
      className="flex h-[26px] items-center gap-1 bg-[var(--c-bg-hover)] pr-2 text-[13.5px]"
      style={{ paddingLeft: indentPx }}
    >
      <span className="inline-block h-4 w-4 shrink-0" />
      <Icon size={18} className="shrink-0 text-[var(--c-text-soft)]" strokeWidth={1.6} />
      <input
        ref={ref}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const name = draft.trim()
            if (name) onCommit(name)
            else onCancel()
          } else if (e.key === 'Escape') {
            onCancel()
          }
        }}
        onBlur={() => {
          const name = draft.trim()
          if (name) onCommit(name)
          else onCancel()
        }}
        className="ml-0.5 flex-1 rounded border border-[var(--c-accent)] bg-[var(--c-surface)] px-1 py-[1px] text-[13.5px] text-[var(--c-text)] outline-none"
      />
    </div>
  )
}
