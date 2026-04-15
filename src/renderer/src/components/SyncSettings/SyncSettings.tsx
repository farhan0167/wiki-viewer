import { useEffect, useState, type ReactNode } from 'react'
import { Cloud, CloudOff, Loader2, CheckCircle2, XCircle } from 'lucide-react'
import type { SyncConfig, SyncInterval, SyncTestConnectionResult } from '@shared/types'
import { useSyncStore } from '@renderer/stores/sync'
import { useWorkspaceStore } from '@renderer/stores/workspace'

interface Props {
  onClose(): void
}

/** Slugify a folder name for use as an S3 prefix: lowercase, kebab, safe chars. */
function slugifyForPrefix(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function defaultConfigForProject(projectName: string | null): SyncConfig {
  const slug = projectName ? slugifyForPrefix(projectName) : ''
  return {
    enabled: false,
    interval: 'manual',
    remote: {
      provider: 's3',
      endpoint: 'https://s3.us-east-1.amazonaws.com',
      region: 'us-east-1',
      bucket: 'wiki-view-751917795811-us-east-1-an',
      prefix: slug ? `${slug}/` : ''
    }
  }
}

const INTERVALS: SyncInterval[] = ['manual', '30s', '2m', '5m', '15m', '1h']

export function SyncSettings({ onClose }: Props): ReactNode {
  const status = useSyncStore((s) => s.status)
  const storedConfig = useSyncStore((s) => s.config)
  const hasCredentials = useSyncStore((s) => s.hasCredentials)
  const reload = useSyncStore((s) => s.load)
  const projectName = useWorkspaceStore((s) => s.workspace?.name ?? null)

  const [config, setConfig] = useState<SyncConfig>(
    storedConfig ?? defaultConfigForProject(projectName)
  )
  const [accessKeyId, setAccessKeyId] = useState('')
  const [secretAccessKey, setSecretAccessKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<SyncTestConnectionResult | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (storedConfig) setConfig(storedConfig)
  }, [storedConfig])

  const updateRemote = (patch: Partial<SyncConfig['remote']>): void => {
    setConfig((c) => ({ ...c, remote: { ...c.remote, ...patch } }))
  }

  const saveConfig = async (): Promise<void> => {
    setSaving(true)
    setFormError(null)
    try {
      await window.api.sync.setConfig(config)
      if (accessKeyId && secretAccessKey) {
        await window.api.sync.setCredentials({ accessKeyId, secretAccessKey })
        setAccessKeyId('')
        setSecretAccessKey('')
      }
      await reload()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const testConnection = async (): Promise<void> => {
    setTesting(true)
    setTestResult(null)
    try {
      // Save first so the backend uses what the user just typed.
      await window.api.sync.setConfig(config)
      if (accessKeyId && secretAccessKey) {
        await window.api.sync.setCredentials({ accessKeyId, secretAccessKey })
        setAccessKeyId('')
        setSecretAccessKey('')
      }
      await reload()
      const res = await window.api.sync.testConnection()
      setTestResult(res)
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const syncNow = async (): Promise<void> => {
    setFormError(null)
    try {
      // Persist current form state before the tick — otherwise a user who
      // just toggled "enabled" or changed the prefix would hit an "outdated
      // config on disk" error.
      await window.api.sync.setConfig(config)
      if (accessKeyId && secretAccessKey) {
        await window.api.sync.setCredentials({ accessKeyId, secretAccessKey })
        setAccessKeyId('')
        setSecretAccessKey('')
      }
      await reload()
      await window.api.sync.syncNow()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    }
  }

  const isSyncing = status.state === 'syncing'
  const canSync = config.enabled && hasCredentials && !isSyncing

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="mt-[10vh] w-[560px] max-h-[80vh] overflow-y-auto rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--c-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            {config.enabled ? <Cloud size={16} /> : <CloudOff size={16} />}
            <h2 className="text-[14px] font-semibold text-[var(--c-text)]">Sync</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded px-2 py-0.5 text-[12px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)]"
          >
            Close
          </button>
        </div>

        <div className="space-y-4 px-4 py-4 text-[13px]">
          <StatusRow />

          <section className="space-y-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
              />
              <span>Enable sync for this workspace</span>
            </label>
          </section>

          <section className="space-y-2">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--c-text-soft)]">
              S3 Remote
            </h3>
            <Field label="Endpoint">
              <input
                value={config.remote.endpoint}
                onChange={(e) => updateRemote({ endpoint: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Region">
              <input
                value={config.remote.region}
                onChange={(e) => updateRemote({ region: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Bucket">
              <input
                value={config.remote.bucket}
                onChange={(e) => updateRemote({ bucket: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Prefix">
              <input
                value={config.remote.prefix}
                onChange={(e) => updateRemote({ prefix: e.target.value })}
                placeholder="my-workspace/"
                className={inputCls}
              />
            </Field>
            <p className="pl-[138px] text-[11.5px] text-[var(--c-text-soft)]">
              Defaults to this workspace&apos;s folder name. Change it to share a bucket across
              workspaces — each one needs a unique prefix.
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--c-text-soft)]">
              Credentials
              {hasCredentials && (
                <span className="ml-2 text-[11px] font-normal normal-case text-[var(--c-text-soft)]">
                  (saved — leave blank to keep existing)
                </span>
              )}
            </h3>
            <Field label="Access Key ID">
              <input
                value={accessKeyId}
                onChange={(e) => setAccessKeyId(e.target.value)}
                placeholder={hasCredentials ? '••••••••' : 'AKIA…'}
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
                placeholder={hasCredentials ? '••••••••' : ''}
                className={inputCls}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <p className="text-[11.5px] text-[var(--c-text-soft)]">
              Stored encrypted via the OS keychain (Keychain / DPAPI / libsecret). Never
              written in plaintext.
            </p>
          </section>

          <section className="space-y-2">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[var(--c-text-soft)]">
              Interval
            </h3>
            <select
              value={config.interval}
              onChange={(e) =>
                setConfig({ ...config, interval: e.target.value as SyncInterval })
              }
              className={inputCls}
              disabled
            >
              {INTERVALS.map((i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
            <p className="text-[11.5px] text-[var(--c-text-soft)]">
              Scheduled intervals land in Phase 3. For now use &quot;Sync now&quot;.
            </p>
          </section>

          {testResult && (
            <div
              className={`flex items-center gap-2 rounded-md border px-3 py-2 text-[12px] ${
                testResult.ok
                  ? 'border-green-600/30 bg-green-600/10 text-green-700 dark:text-green-400'
                  : 'border-red-600/30 bg-red-600/10 text-red-700 dark:text-red-400'
              }`}
            >
              {testResult.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
              <span>{testResult.ok ? 'Connection OK' : testResult.error}</span>
            </div>
          )}

          {formError && (
            <div className="rounded-md border border-red-600/30 bg-red-600/10 px-3 py-2 text-[12px] text-red-700 dark:text-red-400">
              {formError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--c-border)] pt-3">
            <button
              onClick={saveConfig}
              disabled={saving}
              className="rounded-md bg-[var(--c-accent)] px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              onClick={testConnection}
              disabled={testing}
              className="rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-3 py-1.5 text-[12.5px] disabled:opacity-60"
            >
              {testing ? 'Testing…' : 'Test connection'}
            </button>
            <button
              onClick={syncNow}
              disabled={!canSync}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-3 py-1.5 text-[12.5px] disabled:opacity-60"
            >
              {isSyncing ? <Loader2 size={12} className="animate-spin" /> : <Cloud size={12} />}
              Sync now
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function StatusRow(): ReactNode {
  const status = useSyncStore((s) => s.status)
  let label: string
  let tone: string
  if (status.state === 'syncing') {
    const phase = status.inFlight?.phase
    const pct =
      status.inFlight && status.inFlight.total > 0
        ? ` ${status.inFlight.done}/${status.inFlight.total}`
        : ''
    label = `Syncing${phase ? ` · ${phase}${pct}` : ''}…`
    tone = 'text-[var(--c-text-soft)]'
  } else if (status.state === 'error') {
    label = `Error: ${status.lastError ?? 'unknown'}`
    tone = 'text-red-700 dark:text-red-400'
  } else if (status.state === 'idle') {
    label = status.lastSyncedAt
      ? `Last synced ${new Date(status.lastSyncedAt).toLocaleString()}`
      : 'Idle — never synced yet'
    tone = 'text-[var(--c-text-soft)]'
  } else {
    label = 'Disabled'
    tone = 'text-[var(--c-text-soft)]'
  }
  return <div className={`text-[12px] ${tone}`}>{label}</div>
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
