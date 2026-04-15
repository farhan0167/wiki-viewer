import { useState, type ReactNode } from 'react'
import { CloudDownload, FolderOpen, Loader2 } from 'lucide-react'
import type { SyncRemote, SyncTestConnectionResult, Workspace } from '@shared/types'

interface Props {
  onClose(): void
  onOpened(workspace: Workspace): void
}

const DEFAULT_REMOTE: SyncRemote = {
  provider: 's3',
  endpoint: 'https://s3.us-east-1.amazonaws.com',
  region: 'us-east-1',
  bucket: 'wiki-view-751917795811-us-east-1-an',
  prefix: ''
}

export function CloneFromRemote({ onClose, onOpened }: Props): ReactNode {
  const [remote, setRemote] = useState<SyncRemote>(DEFAULT_REMOTE)
  const [accessKeyId, setAccessKeyId] = useState('')
  const [secretAccessKey, setSecretAccessKey] = useState('')
  const [targetDir, setTargetDir] = useState('')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<SyncTestConnectionResult | null>(null)
  const [cloning, setCloning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const patchRemote = (patch: Partial<SyncRemote>): void =>
    setRemote((r) => ({ ...r, ...patch }))

  const pickDir = async (): Promise<void> => {
    const picked = await window.api.dialog.pickDirectory({
      title: 'Pick an empty folder to clone into'
    })
    if (picked) setTargetDir(picked)
  }

  const credsFilled = Boolean(accessKeyId && secretAccessKey)

  const testConnection = async (): Promise<void> => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.api.sync.testConnectionDirect({
        remote,
        credentials: { accessKeyId, secretAccessKey }
      })
      setTestResult(res)
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const clone = async (): Promise<void> => {
    if (!credsFilled) {
      setError('Enter access key + secret first.')
      return
    }
    if (!targetDir) {
      setError('Pick a target folder.')
      return
    }
    setCloning(true)
    setError(null)
    try {
      const res = await window.api.sync.cloneFromRemote({
        remote,
        credentials: { accessKeyId, secretAccessKey },
        targetDir
      })
      if (res.workspace) onOpened(res.workspace)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setCloning(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="mt-[8vh] w-[560px] max-h-[84vh] overflow-y-auto rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--c-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <CloudDownload size={16} />
            <h2 className="text-[14px] font-semibold text-[var(--c-text)]">
              Open project from remote
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded px-2 py-0.5 text-[12px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)]"
          >
            Close
          </button>
        </div>

        <div className="space-y-4 px-4 py-4 text-[13px]">
          <section className="space-y-2">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--c-text-soft)]">
              S3 Remote
            </h3>
            <Field label="Endpoint">
              <input
                value={remote.endpoint}
                onChange={(e) => patchRemote({ endpoint: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Region">
              <input
                value={remote.region}
                onChange={(e) => patchRemote({ region: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Bucket">
              <input
                value={remote.bucket}
                onChange={(e) => patchRemote({ bucket: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Prefix">
              <input
                value={remote.prefix}
                onChange={(e) => patchRemote({ prefix: e.target.value })}
                placeholder="my-workspace/"
                className={inputCls}
              />
            </Field>
          </section>

          <section className="space-y-2">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--c-text-soft)]">
              Credentials
            </h3>
            <Field label="Access Key ID">
              <input
                value={accessKeyId}
                onChange={(e) => setAccessKeyId(e.target.value)}
                placeholder="AKIA…"
                className={inputCls}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field label="Secret Access Key">
              <input
                type="password"
                value={secretAccessKey}
                onChange={(e) => setSecretAccessKey(e.target.value)}
                className={inputCls}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <p className="text-[11.5px] text-[var(--c-text-soft)]">
              Saved into the cloned workspace&apos;s encrypted credential store after a
              successful clone.
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--c-text-soft)]">
              Local target folder
            </h3>
            <div className="flex items-center gap-2">
              <input
                value={targetDir}
                onChange={(e) => setTargetDir(e.target.value)}
                placeholder="/path/to/empty-folder"
                className={inputCls}
              />
              <button
                onClick={pickDir}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-2 py-1 text-[12px]"
              >
                <FolderOpen size={12} /> Browse
              </button>
            </div>
            <p className="text-[11.5px] text-[var(--c-text-soft)]">
              Must be empty (or non-existent — it will be created). Remote contents
              will stream in here.
            </p>
          </section>

          {testResult && (
            <div
              className={`rounded-md border px-3 py-2 text-[12px] ${
                testResult.ok
                  ? 'border-green-600/30 bg-green-600/10 text-green-700 dark:text-green-400'
                  : 'border-red-600/30 bg-red-600/10 text-red-700 dark:text-red-400'
              }`}
            >
              {testResult.ok ? 'Connection OK' : testResult.error}
            </div>
          )}

          {error && (
            <div className="rounded-md border border-red-600/30 bg-red-600/10 px-3 py-2 text-[12px] text-red-700 dark:text-red-400">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--c-border)] pt-3">
            <button
              onClick={testConnection}
              disabled={testing || !credsFilled}
              className="rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-3 py-1.5 text-[12.5px] disabled:opacity-60"
            >
              {testing ? 'Testing…' : 'Test connection'}
            </button>
            <button
              onClick={clone}
              disabled={cloning || !credsFilled || !targetDir}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-[var(--c-accent)] px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-60"
            >
              {cloning ? <Loader2 size={12} className="animate-spin" /> : <CloudDownload size={12} />}
              {cloning ? 'Cloning…' : 'Clone and open'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div className="grid grid-cols-[130px_1fr] items-center gap-2">
      <label className="text-[12px] text-[var(--c-text-soft)]">{label}</label>
      {children}
    </div>
  )
}

const inputCls =
  'w-full rounded-md border border-[var(--c-border)] bg-[var(--c-bg)] px-2 py-1 text-[12.5px] text-[var(--c-text)] focus:border-[var(--c-accent)] focus:outline-none'
