import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, AlertCircle } from 'lucide-react'
import { EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { bracketMatching, indentOnInput } from '@codemirror/language'
import { githubLight, githubDark } from '@uiw/codemirror-theme-github'
import type { AssetEntry } from '@shared/types'
import { codeMirrorLanguage } from '@renderer/lib/assetKind'
import {
  parseNotebook,
  type NotebookCell,
  type NotebookOutput,
  type ParsedNotebook
} from '@renderer/lib/notebook'
import { MarkdownPreview } from '../MarkdownView/MarkdownPreview'

interface Props {
  entry: AssetEntry
  externalChangeToken: number
  workspaceRoot: string
  onNavigate: (absPath: string) => void
}

function useIsDark(): boolean {
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('theme-dark')
      : false
  )
  useEffect(() => {
    const root = document.documentElement
    const update = (): void => setDark(root.classList.contains('theme-dark'))
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return dark
}

/** Read-only CodeMirror block sized to its content. */
function CodeCellEditor({ source, language }: { source: string; language: string }): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const isDark = useIsDark()

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    // Map notebook language metadata to wiki-view's ext-keyed language picker.
    const extByLang: Record<string, string> = {
      python: 'py',
      javascript: 'js',
      typescript: 'ts',
      r: 'r',
      julia: '',
      bash: 'sh',
      shell: 'sh'
    }
    const ext = extByLang[language] ?? language
    const lang = codeMirrorLanguage(ext)
    const state = EditorState.create({
      doc: source,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        lineNumbers(),
        indentOnInput(),
        bracketMatching(),
        ...(lang ? [lang] : []),
        isDark ? githubDark : githubLight,
        EditorView.theme({
          '&': { fontSize: '12.5px' },
          '.cm-scroller': { fontFamily: 'var(--font-mono)' },
          '.cm-content': { padding: '8px 0' },
          '.cm-gutters': { border: 'none', background: 'transparent' },
          '.cm-line': { lineHeight: '1.55' }
        })
      ]
    })
    const view = new EditorView({ state, parent: host })
    return () => view.destroy()
  }, [source, language, isDark])

  return <div ref={hostRef} className="overflow-hidden" />
}

function StreamOutput({
  output
}: {
  output: Extract<NotebookOutput, { kind: 'stream' }>
}): ReactNode {
  return (
    <pre
      className={`whitespace-pre-wrap break-words px-3 py-2 font-mono text-[12.5px] ${
        output.name === 'stderr'
          ? 'bg-[var(--c-bg-muted)] text-[var(--c-danger)]'
          : 'text-[var(--c-text)]'
      }`}
    >
      {output.text}
    </pre>
  )
}

function TextOutput({ output }: { output: Extract<NotebookOutput, { kind: 'text' }> }): ReactNode {
  return (
    <pre className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-[12.5px] text-[var(--c-text)]">
      {output.text}
    </pre>
  )
}

function ImageOutput({
  output
}: {
  output: Extract<NotebookOutput, { kind: 'image' }>
}): ReactNode {
  return (
    <div className="px-3 py-2">
      <img src={output.dataUrl} alt="" className="max-w-full" />
    </div>
  )
}

function ErrorOutput({
  output
}: {
  output: Extract<NotebookOutput, { kind: 'error' }>
}): ReactNode {
  return (
    <div className="border-l-2 border-[var(--c-danger)] bg-[var(--c-bg-muted)]">
      <div className="px-3 py-1.5 font-mono text-[12.5px] text-[var(--c-danger)]">
        {output.ename}: {output.evalue}
      </div>
      {output.traceback && (
        <pre className="whitespace-pre-wrap break-words px-3 pb-2 font-mono text-[12px] text-[var(--c-text-soft)]">
          {output.traceback}
        </pre>
      )}
    </div>
  )
}

function HtmlOutput({
  output,
  onOpenInVSCode
}: {
  output: Extract<NotebookOutput, { kind: 'html' }>
  onOpenInVSCode: () => void
}): ReactNode {
  return (
    <div className="px-3 py-2">
      {output.textFallback && (
        <pre className="mb-2 whitespace-pre-wrap break-words font-mono text-[12.5px] text-[var(--c-text)]">
          {output.textFallback}
        </pre>
      )}
      <div className="flex items-center gap-2 rounded border border-dashed border-[var(--c-border)] bg-[var(--c-bg-muted)] px-2.5 py-1.5 text-[11.5px] text-[var(--c-text-soft)]">
        <AlertCircle size={12} />
        <span>Rich HTML output not rendered.</span>
        <button
          onClick={onOpenInVSCode}
          className="ml-auto inline-flex items-center gap-1 text-[var(--c-accent)] hover:underline"
        >
          <ExternalLink size={11} /> Open in VS Code
        </button>
      </div>
    </div>
  )
}

function UnknownOutput({
  output
}: {
  output: Extract<NotebookOutput, { kind: 'unknown' }>
}): ReactNode {
  return (
    <div className="px-3 py-2 text-[11.5px] italic text-[var(--c-text-soft)]">
      Unrendered output ({output.mimes.join(', ') || 'no data'})
    </div>
  )
}

function OutputBlock({
  output,
  onOpenInVSCode
}: {
  output: NotebookOutput
  onOpenInVSCode: () => void
}): ReactNode {
  if (output.kind === 'stream') return <StreamOutput output={output} />
  if (output.kind === 'text') return <TextOutput output={output} />
  if (output.kind === 'image') return <ImageOutput output={output} />
  if (output.kind === 'error') return <ErrorOutput output={output} />
  if (output.kind === 'html') return <HtmlOutput output={output} onOpenInVSCode={onOpenInVSCode} />
  return <UnknownOutput output={output} />
}

function CellBlock({
  cell,
  language,
  docDir,
  workspaceRoot,
  onNavigate,
  onOpenInVSCode
}: {
  cell: NotebookCell
  language: string
  docDir: string
  workspaceRoot: string
  onNavigate: (absPath: string) => void
  onOpenInVSCode: () => void
}): ReactNode {
  if (cell.type === 'markdown') {
    return (
      <div className="py-1.5 pl-16 pr-6">
        <MarkdownPreview
          body={cell.source}
          docDir={docDir}
          workspaceRoot={workspaceRoot}
          onNavigate={onNavigate}
        />
      </div>
    )
  }
  if (cell.type === 'raw') {
    return (
      <div className="py-1.5 pl-16 pr-6">
        <pre className="whitespace-pre-wrap break-words rounded bg-[var(--c-bg-muted)] px-3 py-2 font-mono text-[12.5px] text-[var(--c-text-soft)]">
          {cell.source}
        </pre>
      </div>
    )
  }
  // code cell
  const label = cell.executionCount === null ? ' ' : String(cell.executionCount)
  return (
    <div className="py-1.5 pl-2 pr-6">
      <div className="flex items-start gap-2">
        <div className="w-12 shrink-0 pt-2 text-right font-mono text-[11px] leading-tight text-[var(--c-text-soft)]">
          In [{label}]:
        </div>
        <div className="min-w-0 flex-1 overflow-hidden rounded border border-[var(--c-border)] bg-[var(--c-bg-muted)]">
          <CodeCellEditor source={cell.source} language={language} />
        </div>
      </div>
      {cell.outputs.length > 0 && (
        <div className="mt-1 flex items-start gap-2">
          <div className="w-12 shrink-0 pt-2 text-right font-mono text-[11px] leading-tight text-[var(--c-text-soft)]">
            Out[{label}]:
          </div>
          <div className="min-w-0 flex-1 overflow-hidden rounded border border-[var(--c-border)] bg-[var(--c-bg)]">
            {cell.outputs.map((output, i) => (
              <OutputBlock key={i} output={output} onOpenInVSCode={onOpenInVSCode} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function NotebookViewer({
  entry,
  externalChangeToken,
  workspaceRoot,
  onNavigate
}: Props): ReactNode {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setError(null)
    setText(null)
    void (async () => {
      try {
        const raw = await window.api.file.readText(entry.path)
        if (!cancelled) setText(raw)
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [entry.path, externalChangeToken])

  const parsed = useMemo<ParsedNotebook | null>(() => {
    if (text === null) return null
    try {
      return parseNotebook(text)
    } catch (err) {
      setError((err as Error).message)
      return null
    }
  }, [text])

  const docDir = useMemo(() => {
    const i = entry.path.lastIndexOf('/')
    return i >= 0 ? entry.path.slice(0, i) : entry.path
  }, [entry.path])

  const openInVSCode = async (): Promise<void> => {
    setOpenError(null)
    try {
      await window.api.shell.openInVSCode(entry.path)
    } catch (err) {
      setOpenError((err as Error).message)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-[var(--c-border)] px-4 py-2 text-[12px]">
        <span className="font-medium text-[var(--c-text)]">Jupyter notebook</span>
        <span className="text-[var(--c-text-soft)]">{entry.name}</span>
        {parsed && (
          <span className="text-[var(--c-text-soft)]">
            · {parsed.cells.length} cell{parsed.cells.length === 1 ? '' : 's'} · {parsed.language}
          </span>
        )}
        <span className="flex-1" />
        <button
          onClick={() => void openInVSCode()}
          className="inline-flex items-center gap-1.5 rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-2.5 py-1 text-[12px] text-[var(--c-text)] hover:bg-[var(--c-bg-hover)]"
        >
          <ExternalLink size={12} /> Open in VS Code
        </button>
      </div>
      {openError && (
        <div className="border-b border-[var(--c-border)] bg-[var(--c-bg-muted)] px-4 py-1.5 text-[12px] text-[var(--c-danger)]">
          {openError}
        </div>
      )}
      <div className="flex-1 overflow-auto">
        {error ? (
          <div className="p-6 text-[13px] text-[var(--c-danger)]">{error}</div>
        ) : !parsed ? (
          <div className="p-6 text-[13px] text-[var(--c-text-soft)]">Loading…</div>
        ) : parsed.cells.length === 0 ? (
          <div className="p-6 text-[13px] text-[var(--c-text-soft)]">Empty notebook.</div>
        ) : (
          <div className="py-2">
            {parsed.cells.map((cell, i) => (
              <CellBlock
                key={i}
                cell={cell}
                language={parsed.language}
                docDir={docDir}
                workspaceRoot={workspaceRoot}
                onNavigate={onNavigate}
                onOpenInVSCode={() => void openInVSCode()}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
