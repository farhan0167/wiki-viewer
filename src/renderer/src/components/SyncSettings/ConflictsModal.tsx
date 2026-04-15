import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, FolderOpen, Trash2, X } from 'lucide-react'
import type { SyncConflictBatch } from '@shared/types'

interface Props {
  onClose(): void
  onChanged(): Promise<void> | void
}

/**
 * Browse `.wikiview/conflicts/<ts>/` batches. The actual artifacts live on
 * disk — this modal is a directory over them: reveal a batch in the file
 * manager, or trash it once the user has merged by hand.
 */
export function ConflictsModal({ onClose, onChanged }: Props): ReactNode {
  const [batches, setBatches] = useState<SyncConflictBatch[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = async (): Promise<void> => {
    setError(null)
    try {
      const result = await window.api.sync.listConflicts()
      setBatches(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const reveal = async (absPath: string): Promise<void> => {
    try {
      await window.api.entry.revealInFileManager(absPath)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const trashBatch = async (ts: string): Promise<void> => {
    if (!confirm(`Move conflict batch "${ts}" to trash?`)) return
    setBusy(ts)
    try {
      await window.api.sync.deleteConflictBatch(ts)
      await load()
      await onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="mt-[10vh] w-[640px] max-h-[80vh] overflow-hidden rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--c-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400" />
            <h2 className="text-[14px] font-semibold text-[var(--c-text)]">
              Sync conflicts
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded p-0.5 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)]"
          >
            <X size={14} />
          </button>
        </div>

        <div className="max-h-[60vh] space-y-3 overflow-y-auto px-4 py-4 text-[13px]">
          <p className="text-[11.5px] text-[var(--c-text-soft)]">
            Each batch is a snapshot of files that lost a last-write-wins pick
            or diverged on a first sync. The winning version is already on
            disk/in S3 — these are the losers, preserved so you can
            reconcile by hand.
          </p>
          {error && (
            <div className="rounded-md border border-red-600/30 bg-red-600/10 px-3 py-2 text-[12px] text-red-700 dark:text-red-400">
              {error}
            </div>
          )}
          {batches === null ? (
            <div className="text-[var(--c-text-soft)]">Loading…</div>
          ) : batches.length === 0 ? (
            <div className="text-[var(--c-text-soft)]">No conflicts. You&apos;re clear.</div>
          ) : (
            batches.map((batch) => (
              <div
                key={batch.ts}
                className="rounded-md border border-[var(--c-border)] bg-[var(--c-bg)]"
              >
                <div className="flex items-center justify-between border-b border-[var(--c-border)] px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-[12.5px] font-medium text-[var(--c-text)]">
                      {batch.ts}
                    </div>
                    <div className="truncate text-[11px] text-[var(--c-text-soft)]">
                      {batch.entries.length} file
                      {batch.entries.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => void reveal(batch.path)}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
                    >
                      <FolderOpen size={12} />
                      Reveal
                    </button>
                    <button
                      onClick={() => void trashBatch(batch.ts)}
                      disabled={busy === batch.ts}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] text-red-700 hover:bg-red-600/10 disabled:opacity-40 dark:text-red-400"
                    >
                      <Trash2 size={12} />
                      {busy === batch.ts ? 'Trashing…' : 'Trash batch'}
                    </button>
                  </div>
                </div>
                <ul className="divide-y divide-[var(--c-border)]">
                  {batch.entries.map((e) => (
                    <li
                      key={e.absPath}
                      className="flex items-center justify-between gap-2 px-3 py-1.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] text-[var(--c-text)]">
                          {e.relPath}
                        </div>
                        <div className="truncate text-[11px] text-[var(--c-text-soft)]">
                          {e.reason ?? 'conflict'}
                          {e.side ? ` · ${e.side} lost` : ''}
                        </div>
                      </div>
                      <button
                        onClick={() => void reveal(e.absPath)}
                        className="rounded px-1.5 py-0.5 text-[11px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]"
                      >
                        Reveal
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
