import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FolderOpen } from 'lucide-react'

interface Props {
  defaultName: string
  onSubmit(name: string): Promise<void> | void
}

export function ProjectNamePrompt({ defaultName, onSubmit }: Props): ReactNode {
  const [name, setName] = useState(defaultName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const submit = async (): Promise<void> => {
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Project name cannot be empty')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit(trimmed)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 backdrop-blur-[2px]">
      <div className="mt-[18vh] w-[420px] overflow-hidden rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--c-border)] px-4 py-3">
          <FolderOpen size={16} />
          <h2 className="text-[14px] font-semibold text-[var(--c-text)]">Name this project</h2>
        </div>
        <div className="space-y-3 px-4 py-4 text-[13px]">
          <p className="text-[12.5px] text-[var(--c-text-soft)]">
            Used for display and to seed a default S3 prefix if you enable sync. You can rename
            it later from Sync settings.
          </p>
          <input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit()
            }}
            className="w-full rounded-md border border-[var(--c-border)] bg-[var(--c-bg)] px-2.5 py-1.5 text-[13px] text-[var(--c-text)] focus:border-[var(--c-accent)] focus:outline-none"
          />
          {error && (
            <div className="rounded-md border border-red-600/30 bg-red-600/10 px-3 py-2 text-[12px] text-red-700 dark:text-red-400">
              {error}
            </div>
          )}
          <div className="flex justify-end">
            <button
              onClick={() => void submit()}
              disabled={saving}
              className="rounded-md bg-[var(--c-accent)] px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Create project'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
