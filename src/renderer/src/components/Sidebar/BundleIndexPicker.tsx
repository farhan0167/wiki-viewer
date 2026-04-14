import { useState, type ReactNode } from 'react'
import type { Entry } from '@shared/types'

interface Props {
  entry: Entry
  onPick(indexChildPath: string): void
  onCancel(): void
}

/** Prompt the user to choose which direct-child markdown doc becomes the bundle's index. */
export function BundleIndexPicker({ entry, onPick, onCancel }: Props): ReactNode {
  const directMdChildren =
    entry.kind === 'folder' || entry.kind === 'bundle' || entry.kind === 'database'
      ? entry.children.filter((c) => c.kind === 'document')
      : []
  const [selected, setSelected] = useState<string>(directMdChildren[0]?.path ?? '')

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[2px]"
      onClick={onCancel}
    >
      <div
        className="w-[440px] overflow-hidden rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-[var(--c-border)] px-4 py-3">
          <div className="text-[13.5px] font-medium text-[var(--c-text)]">
            Convert to bundle
          </div>
          <div className="mt-1 text-[12px] text-[var(--c-text-soft)]">
            Pick which document becomes the front page of "{entry.name}".
          </div>
        </div>
        <div className="max-h-[40vh] overflow-y-auto p-2">
          {directMdChildren.length === 0 ? (
            <div className="px-2 py-3 text-[12.5px] text-[var(--c-text-soft)]">
              No markdown documents in this folder.
            </div>
          ) : (
            directMdChildren.map((c) => (
              <label
                key={c.path}
                className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] ${
                  selected === c.path
                    ? 'bg-[var(--c-bg-hover)] text-[var(--c-text)]'
                    : 'text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]'
                }`}
              >
                <input
                  type="radio"
                  name="bundle-index"
                  value={c.path}
                  checked={selected === c.path}
                  onChange={() => setSelected(c.path)}
                  className="accent-[var(--c-accent)]"
                />
                <span className="truncate">{c.name}</span>
              </label>
            ))
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-[var(--c-border)] bg-[var(--c-bg-muted)] px-4 py-2">
          <button
            onClick={onCancel}
            className="rounded px-3 py-1 text-[12.5px] text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]"
          >
            Cancel
          </button>
          <button
            disabled={!selected}
            onClick={() => selected && onPick(selected)}
            className="rounded bg-[var(--c-accent)] px-3 py-1 text-[12.5px] text-white hover:brightness-110 disabled:opacity-40"
          >
            Convert
          </button>
        </div>
      </div>
    </div>
  )
}
