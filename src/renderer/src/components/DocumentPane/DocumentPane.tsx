import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Eye, Pencil, Columns2, List } from 'lucide-react'
import { MarkdownEditor, type MarkdownEditorHandle } from '../Editor/MarkdownEditor'
import { MarkdownPreview } from '../MarkdownView/MarkdownPreview'
import { PropertiesPanel } from '../Properties/PropertiesPanel'
import { Outline } from './Outline'
import { Backlinks, BrokenLinksStrip } from './Backlinks'
import { PreviewFindBar } from './PreviewFindBar'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { basename } from '../../lib/path'

type Mode = 'preview' | 'source' | 'split'

interface Props {
  filePath: string
  docDir: string
  /** True when `filePath` is the index of a bundle directory. Controls
   *  whether title renames move the directory or the flat `.md`. */
  isBundle: boolean
  workspaceRoot: string
  onNavigate(absPath: string): void
  /** Increments when chokidar reports the tree changed; DocumentPane uses it
   *  to decide whether to re-read the file from disk. */
  externalChangeToken: number
}

export function DocumentPane({
  filePath,
  docDir,
  isBundle,
  workspaceRoot,
  onNavigate,
  externalChangeToken
}: Props): ReactNode {
  const [mode, setMode] = useState<Mode>('preview')
  const [outlineOpen, setOutlineOpen] = useState(true)
  const [previewScrollEl, setPreviewScrollEl] = useState<HTMLDivElement | null>(null)
  const [body, setBody] = useState<string>('')
  const [diskBody, setDiskBody] = useState<string>('')
  const [frontmatter, setFrontmatter] = useState<Record<string, unknown>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState<{ newDiskBody: string } | null>(null)
  // Stable key for CodeMirror — bumped on reload to force a re-init.
  const [resetKey, setResetKey] = useState(0)
  const [findOpen, setFindOpen] = useState(false)
  const editorRef = useRef<MarkdownEditorHandle>(null)
  const previewContentRef = useRef<HTMLDivElement>(null)

  const dirty = body !== diskBody

  // Load the file (or reload after external change).
  const reload = useCallback(
    async (path: string): Promise<void> => {
      setLoading(true)
      setError(null)
      setConflict(null)
      try {
        const file = await window.api.file.read(path)
        if (file.kind !== 'markdown') {
          setError('Not a markdown file')
          setLoading(false)
          return
        }
        setBody(file.body)
        setDiskBody(file.body)
        setFrontmatter(file.frontmatter)
        setResetKey((k) => k + 1)
        setLoading(false)
      } catch (err) {
        setError((err as Error).message)
        setLoading(false)
      }
    },
    []
  )

  // Load on mount / when filePath changes.
  useEffect(() => {
    void reload(filePath)
  }, [filePath, reload])

  // Reset find state when switching files.
  useEffect(() => {
    setFindOpen(false)
  }, [filePath])

  // Ctrl/Cmd+F: route to CodeMirror's panel when focus is in the editor,
  // otherwise open the preview find bar. In `source` mode, always forward to CM.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.key === 'f' || e.key === 'F') || !(e.ctrlKey || e.metaKey)) return
      if (e.shiftKey || e.altKey) return
      const target = e.target as HTMLElement | null
      const inEditor = !!target?.closest('.cm-editor')
      if (mode === 'source' || (mode === 'split' && inEditor)) {
        e.preventDefault()
        editorRef.current?.openFind()
        return
      }
      if (mode === 'preview' || mode === 'split') {
        e.preventDefault()
        setFindOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode])

  // React to filesystem changes from the watcher.
  const lastSeenToken = useRef(externalChangeToken)
  useEffect(() => {
    if (externalChangeToken === lastSeenToken.current) return
    lastSeenToken.current = externalChangeToken
    ;(async () => {
      try {
        const file = await window.api.file.read(filePath)
        if (file.kind !== 'markdown') return
        if (file.body === diskBody) {
          // Body is the same, but frontmatter may have changed (our own writes echoing back too).
          setFrontmatter(file.frontmatter)
          return
        }
        if (dirty) setConflict({ newDiskBody: file.body })
        else {
          setBody(file.body)
          setDiskBody(file.body)
          setFrontmatter(file.frontmatter)
          setResetKey((k) => k + 1)
        }
      } catch {
        // File may have been deleted — ignore; App will re-select.
      }
    })()
  }, [externalChangeToken, filePath, diskBody, dirty])

  const save = useCallback(async (): Promise<void> => {
    if (!dirty || saving) return
    setSaving(true)
    try {
      const result = await window.api.file.writeBody(filePath, body)
      setDiskBody(body)
      setFrontmatter(result.frontmatter)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }, [dirty, saving, filePath, body])

  const saveFrontmatter = useCallback(
    async (next: Record<string, unknown>): Promise<void> => {
      setFrontmatter(next) // optimistic
      try {
        const result = await window.api.file.writeFrontmatter(filePath, next)
        setFrontmatter(result.frontmatter)
      } catch (err) {
        setError((err as Error).message)
      }
    },
    [filePath]
  )

  const resolveConflict = (keep: 'mine' | 'disk'): void => {
    if (!conflict) return
    if (keep === 'disk') {
      setBody(conflict.newDiskBody)
      setDiskBody(conflict.newDiskBody)
      setResetKey((k) => k + 1)
    } else {
      setDiskBody(conflict.newDiskBody) // accept disk as "the base", keep local body
    }
    setConflict(null)
  }

  if (loading) {
    return <div className="p-8 text-sm text-[var(--c-text-soft)]">Loading…</div>
  }
  if (error) {
    return (
      <div className="p-8 text-sm text-[var(--c-danger)]">
        <div className="font-medium">Failed to load</div>
        <div className="mt-1 opacity-80">{error}</div>
      </div>
    )
  }

  const title = typeof frontmatter.title === 'string' ? frontmatter.title : ''
  const updateTitle = async (next: string): Promise<void> => {
    const trimmed = next.trim()
    // Atomic semantics: we only commit *either* both the frontmatter title
    // and the filesystem rename, or neither. If the rename would fail
    // (unsafe chars, collision), leave the title on disk unchanged so the
    // two never drift out of sync.
    const renameTargetPath = isBundle ? docDir : filePath
    const currentName = isBundle ? basename(docDir) : basename(filePath).replace(/\.md$/i, '')
    const nameUnchanged = !trimmed || trimmed === currentName

    if (nameUnchanged) {
      // Pure frontmatter update — the filename doesn't need to move. This
      // covers the empty-title case (we keep the old filename rather than
      // try to rename to an invalid empty name) and no-op re-saves.
      await saveFrontmatter({ ...frontmatter, title: trimmed })
      return
    }

    const unsafe = isUnsafeName(trimmed)
    if (unsafe) {
      setError(unsafe)
      return
    }
    const desiredName = isBundle ? trimmed : `${trimmed}.md`
    let newPath: string
    try {
      const result = await window.api.entry.rename({
        path: renameTargetPath,
        newName: desiredName
      })
      newPath = result.path
    } catch (err) {
      setError((err as Error).message)
      return
    }
    // Rename succeeded — write frontmatter to the *new* path, then navigate.
    // Writing to `filePath` here is wrong: that's the old path. For a flat
    // doc the index file moved with the rename; for a bundle the index is
    // still inside the (now-renamed) directory.
    const newFilePath = isBundle ? `${newPath}/${basename(filePath)}` : newPath
    try {
      const result = await window.api.file.writeFrontmatter(newFilePath, {
        ...frontmatter,
        title: trimmed
      })
      setFrontmatter(result.frontmatter)
    } catch (err) {
      setError((err as Error).message)
    }
    onNavigate(newPath)
  }

  return (
    <div className="flex h-full w-full flex-col bg-[var(--c-bg)]">
      {/* Minimal top chrome */}
      <div className="flex items-center justify-between px-4 py-1.5 text-[12px] text-[var(--c-text-soft)]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate">{filePath}</span>
          {dirty && <span className="text-[var(--c-accent)]" title="Unsaved">●</span>}
          {saving && <span className="text-[var(--c-text-soft)]">saving…</span>}
        </div>
        <div className="flex items-center gap-2">
          <SegmentedMode mode={mode} onChange={setMode} />
          {mode !== 'source' && (
            <button
              onClick={() => setOutlineOpen((o) => !o)}
              title={outlineOpen ? 'Hide outline' : 'Show outline'}
              className={`inline-flex items-center rounded p-1 transition-colors ${
                outlineOpen
                  ? 'bg-[var(--c-bg-muted)] text-[var(--c-text)]'
                  : 'text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)]'
              }`}
            >
              <List size={14} />
            </button>
          )}
        </div>
      </div>

      <BrokenLinksStrip filePath={filePath} />

      {conflict && (
        <div className="flex items-center justify-between border-y border-[var(--c-border)] bg-[var(--c-bg-muted)] px-4 py-2 text-[12.5px] text-[var(--c-text)]">
          <span>File changed on disk while you had unsaved edits.</span>
          <div className="flex gap-2">
            <button
              onClick={() => resolveConflict('disk')}
              className="rounded border border-[var(--c-border-strong)] px-2 py-0.5 hover:bg-[var(--c-bg-hover)]"
            >
              Reload from disk
            </button>
            <button
              onClick={() => resolveConflict('mine')}
              className="rounded border border-[var(--c-border-strong)] px-2 py-0.5 hover:bg-[var(--c-bg-hover)]"
            >
              Keep my changes
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        {mode !== 'source' && (
          <div
            className={`relative flex min-w-0 flex-col ${mode === 'split' ? 'flex-1 border-r border-[var(--c-border)]' : 'flex-1'}`}
          >
            {findOpen && (
              <PreviewFindBar
                rootRef={previewContentRef}
                contentVersion={resetKey}
                onClose={() => setFindOpen(false)}
              />
            )}
            <div className="flex min-h-0 flex-1">
              <div
                ref={setPreviewScrollEl}
                className="flex-1 overflow-auto"
              >
                <div ref={previewContentRef}>
                  <div className="mx-auto w-full max-w-[740px] px-12 pt-24">
                    <TitleInput
                      value={title}
                      onChange={updateTitle}
                      filePath={filePath}
                      docDir={docDir}
                    />
                    <div className="mt-10">
                      <PropertiesPanel
                        frontmatter={frontmatter}
                        onChange={(next) => void saveFrontmatter(next)}
                        filePath={filePath}
                      />
                    </div>
                    <Backlinks filePath={filePath} onNavigate={onNavigate} />
                  </div>
                  <div className="mx-auto mt-12 w-full max-w-[740px] px-12 pb-32">
                    <MarkdownPreview
                      body={body}
                      docDir={docDir}
                      workspaceRoot={workspaceRoot}
                      onNavigate={onNavigate}
                    />
                  </div>
                </div>
              </div>
              {outlineOpen && mode === 'preview' && (
                <aside className="w-[240px] shrink-0 overflow-auto border-l border-[var(--c-border)] pl-2">
                  <Outline body={body} scrollContainer={previewScrollEl} />
                </aside>
              )}
            </div>
          </div>
        )}
        {mode !== 'preview' && (
          <div className="flex flex-1 flex-col">
            <MarkdownEditor
              ref={editorRef}
              initialBody={body}
              resetKey={`${filePath}:${resetKey}`}
              onChange={setBody}
              onBlur={() => void save()}
              onSaveHotkey={() => void save()}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function TitleInput({
  value,
  onChange,
  filePath,
  docDir
}: {
  value: string
  onChange(next: string): void
  filePath: string
  docDir: string
}): ReactNode {
  const [local, setLocal] = useState(value)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    setLocal(value)
  }, [value])
  // Auto-grow to fit content — sync height every time local changes.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [local])
  // Honor a pending focus request — e.g. immediately after "New row".
  // The request may have been filed for either the flat .md path or the
  // bundle directory, so check both.
  useEffect(() => {
    const consume = useWorkspaceStore.getState().consumeTitleFocus
    const matched = consume(filePath) || (docDir !== filePath && consume(docDir))
    if (!matched) return
    const el = ref.current
    if (!el) return
    el.focus()
    el.select()
  }, [filePath, docDir])
  return (
    <textarea
      ref={ref}
      rows={1}
      value={local}
      placeholder="Untitled"
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        const trimmed = local.trim()
        if (trimmed !== value) onChange(trimmed)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          ;(e.target as HTMLTextAreaElement).blur()
        }
      }}
      className="w-full resize-none overflow-hidden border-none bg-transparent font-[var(--font-serif)] text-[40px] font-bold leading-[1.3] tracking-[-0.01em] text-[var(--c-text)] placeholder:text-[var(--c-text-soft)] focus:outline-none"
    />
  )
}

// Path-safety check shared by flat-doc and bundle renames. We refuse —
// rather than transform — so the filesystem name always matches the title
// verbatim. Returns an error string if unsafe, null if OK.
function isUnsafeName(name: string): string | null {
  if (!name || name.trim() !== name) return 'Name cannot be empty or have leading/trailing spaces'
  if (/[\\/]/.test(name)) return 'Name cannot contain / or \\'
  if (name === '.' || name === '..') return 'Invalid name'
  // Control chars + Windows-reserved chars.
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f<>:"|?*]/.test(name)) return 'Name contains reserved characters (< > : " | ? *)'
  if (name.endsWith('.') || name.endsWith(' ')) return 'Name cannot end with a dot or space'
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
  if (reserved.test(name)) return `"${name}" is a reserved filename`
  return null
}

function SegmentedMode({
  mode,
  onChange
}: {
  mode: Mode
  onChange(m: Mode): void
}): ReactNode {
  const items: { id: Mode; label: string; icon: ReactNode }[] = [
    { id: 'preview', label: 'Preview', icon: <Eye size={12} /> },
    { id: 'split', label: 'Split', icon: <Columns2 size={12} /> },
    { id: 'source', label: 'Source', icon: <Pencil size={12} /> }
  ]
  return (
    <div className="flex items-center gap-[2px] rounded-md bg-[var(--c-bg-muted)] p-[2px]">
      {items.map((it) => (
        <button
          key={it.id}
          onClick={() => onChange(it.id)}
          className={`inline-flex items-center gap-1 rounded px-2 py-[3px] text-[12px] transition-colors ${
            mode === it.id
              ? 'bg-[var(--c-surface)] text-[var(--c-text)] shadow-sm'
              : 'text-[var(--c-text-muted)] hover:text-[var(--c-text)]'
          }`}
        >
          {it.icon}
          {it.label}
        </button>
      ))}
    </div>
  )
}
