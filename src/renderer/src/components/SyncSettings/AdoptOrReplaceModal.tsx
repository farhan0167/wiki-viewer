import { useState, type ReactNode } from 'react'
import { AlertTriangle, CloudDownload, CloudUpload, X } from 'lucide-react'

interface Props {
  remoteEntryCount: number
  onAdopt(): Promise<void>
  onReplace(): Promise<void>
  onCancel(): void
}

/**
 * Prompt shown the first time a workspace syncs against an S3 prefix that
 * already has a manifest. The three outcomes:
 *
 *   Adopt  — proceed with a normal tick. Matching hashes adopt, remote-only
 *            files pull down, local-only push up, hash differences land in
 *            `.wikiview/conflicts/`.
 *   Replace — local is authoritative: every local body uploads, remote-only
 *            paths are tombstoned. Destructive for the remote.
 *   Cancel  — bail out; nothing is written locally or remotely.
 */
export function AdoptOrReplaceModal({
  remoteEntryCount,
  onAdopt,
  onReplace,
  onCancel
}: Props): ReactNode {
  const [busy, setBusy] = useState<null | 'adopt' | 'replace'>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (which: 'adopt' | 'replace'): Promise<void> => {
    setBusy(which)
    setError(null)
    try {
      if (which === 'adopt') await onAdopt()
      else await onReplace()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(null)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 backdrop-blur-[2px]"
      onClick={busy ? undefined : onCancel}
    >
      <div
        className="mt-[15vh] w-[520px] overflow-hidden rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--c-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400" />
            <h2 className="text-[14px] font-semibold text-[var(--c-text)]">
              Remote already has a manifest
            </h2>
          </div>
          <button
            onClick={onCancel}
            disabled={busy !== null}
            className="rounded p-0.5 text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] disabled:opacity-40"
          >
            <X size={14} />
          </button>
        </div>

        <div className="space-y-4 px-4 py-4 text-[13px]">
          <p className="text-[var(--c-text-soft)]">
            This bucket/prefix already holds{' '}
            <strong className="text-[var(--c-text)]">{remoteEntryCount}</strong>{' '}
            tracked file{remoteEntryCount === 1 ? '' : 's'} from another device. Pick how
            to reconcile with this workspace&apos;s local files.
          </p>

          <div className="grid gap-2">
            <button
              onClick={() => void run('adopt')}
              disabled={busy !== null}
              className="flex items-start gap-3 rounded-md border border-[var(--c-border)] bg-[var(--c-bg)] px-3 py-2.5 text-left hover:bg-[var(--c-bg-hover)] disabled:opacity-40"
            >
              <CloudDownload size={16} className="mt-[2px] shrink-0 text-[var(--c-text-soft)]" />
              <span className="flex-1">
                <span className="block font-medium text-[var(--c-text)]">
                  Adopt remote{busy === 'adopt' ? '…' : ''}
                </span>
                <span className="block text-[11.5px] text-[var(--c-text-soft)]">
                  Merge safely. Matching files pair up, remote-only files download,
                  local-only files upload, hash differences go to{' '}
                  <code>.wikiview/conflicts/</code>. Non-destructive.
                </span>
              </span>
            </button>

            <button
              onClick={() => void run('replace')}
              disabled={busy !== null}
              className="flex items-start gap-3 rounded-md border border-red-600/30 bg-red-600/5 px-3 py-2.5 text-left hover:bg-red-600/10 disabled:opacity-40"
            >
              <CloudUpload size={16} className="mt-[2px] shrink-0 text-red-700 dark:text-red-400" />
              <span className="flex-1">
                <span className="block font-medium text-red-700 dark:text-red-400">
                  Replace remote with local{busy === 'replace' ? '…' : ''}
                </span>
                <span className="block text-[11.5px] text-[var(--c-text-soft)]">
                  Push every local file and tombstone anything only on the remote.
                  Other devices will delete those files on their next sync.
                </span>
              </span>
            </button>
          </div>

          {error && (
            <div className="rounded-md border border-red-600/30 bg-red-600/10 px-3 py-2 text-[12px] text-red-700 dark:text-red-400">
              {error}
            </div>
          )}

          <div className="flex justify-end">
            <button
              onClick={onCancel}
              disabled={busy !== null}
              className="rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-3 py-1.5 text-[12.5px] disabled:opacity-40"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
