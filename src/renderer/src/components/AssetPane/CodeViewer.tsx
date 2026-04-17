import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Copy, Check } from 'lucide-react'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  toggleLineComment,
  toggleBlockComment
} from '@codemirror/commands'
import {
  indentOnInput,
  bracketMatching,
  indentUnit,
  foldGutter,
  foldKeymap,
  codeFolding
} from '@codemirror/language'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { search, searchKeymap } from '@codemirror/search'
import { githubLight, githubDark } from '@uiw/codemirror-theme-github'
import type { AssetEntry } from '@shared/types'
import { codeLanguage, codeMirrorLanguage } from '@renderer/lib/assetKind'

/** Observe `.theme-dark` on <html>; re-renders when it flips. */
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

interface Props {
  entry: AssetEntry
}

const MAX_BYTES = 2_000_000 // Above this we fall back to read-only plain text.

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; text: string }
  | { kind: 'tooBig'; text: string }

export function CodeViewer({ entry }: Props): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const wrapCompartmentRef = useRef(new Compartment())
  const themeCompartmentRef = useRef(new Compartment())
  const savedTextRef = useRef<string>('')
  const pathRef = useRef(entry.path)
  pathRef.current = entry.path

  const isDark = useIsDark()
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [wrap, setWrap] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  // Load file content when the path changes.
  useEffect(() => {
    let cancelled = false
    setStatus({ kind: 'loading' })
    setError(null)
    setDirty(false)

    void (async () => {
      try {
        const raw = await window.api.file.readText(entry.path)
        if (cancelled) return
        savedTextRef.current = raw
        setStatus(
          raw.length > MAX_BYTES ? { kind: 'tooBig', text: raw } : { kind: 'ready', text: raw }
        )
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [entry.path])

  // Build the CodeMirror editor once the host div is mounted and text is loaded.
  useEffect(() => {
    if (status.kind !== 'ready') return
    const host = hostRef.current
    if (!host) return

    const lang = codeMirrorLanguage(entry.ext)
    const wrapCompartment = wrapCompartmentRef.current
    const themeCompartment = themeCompartmentRef.current

    const saveBinding = {
      key: 'Mod-s',
      preventDefault: true,
      run: () => {
        void save()
        return true
      }
    }

    const save = async (): Promise<void> => {
      const view = viewRef.current
      if (!view) return
      const text = view.state.doc.toString()
      if (text === savedTextRef.current) return
      setSaving(true)
      try {
        await window.api.file.writeText(pathRef.current, text)
        savedTextRef.current = text
        setDirty(false)
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setSaving(false)
      }
    }

    const state = EditorState.create({
      doc: status.text,
      extensions: [
        lineNumbers(),
        codeFolding(),
        foldGutter(),
        history(),
        indentOnInput(),
        indentUnit.of('    '),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        themeCompartment.of(isDark ? githubDark : githubLight),
        ...(lang ? [lang] : []),
        search({ top: true }),
        keymap.of([
          saveBinding,
          indentWithTab,
          // VS Code-style chord keybindings for comment toggling.
          { key: 'Mod-k Mod-c', run: toggleLineComment, preventDefault: true },
          { key: 'Mod-k Mod-u', run: toggleLineComment, preventDefault: true },
          { key: 'Shift-Alt-a', run: toggleBlockComment, preventDefault: true },
          ...closeBracketsKeymap,
          ...foldKeymap,
          ...searchKeymap,
          ...defaultKeymap,
          ...historyKeymap
        ]),
        wrapCompartment.of([]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const current = update.state.doc.toString()
            setDirty(current !== savedTextRef.current)
          }
        }),
        EditorView.domEventHandlers({
          blur: () => {
            void save()
            return false
          }
        }),
        EditorView.theme({
          '&': {
            height: '100%',
            fontSize: '13px'
          },
          '.cm-scroller': { fontFamily: 'var(--font-mono)' },
          '.cm-content': { padding: '12px 0' },
          '.cm-gutters': {
            border: 'none',
            paddingLeft: '8px',
            paddingRight: '10px'
          },
          '.cm-activeLineGutter': { background: 'var(--c-bg-hover)' },
          '.cm-activeLine': { background: 'var(--c-bg-hover)' },
          '.cm-cursor': { borderLeftColor: 'var(--c-text)' },
          '.cm-selectionBackground, ::selection': {
            background: 'var(--c-accent-soft) !important'
          },
          '.cm-line': { lineHeight: '1.55' },
          '.cm-panels': {
            background: 'var(--c-bg-muted)',
            color: 'var(--c-text)',
            borderBottom: '1px solid var(--c-border)'
          },
          '.cm-panel.cm-search': {
            padding: '6px 10px',
            fontFamily: 'var(--font-sans)',
            fontSize: '12.5px'
          },
          '.cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label': {
            fontSize: '12.5px'
          },
          '.cm-panel.cm-search input[type=text]': {
            background: 'var(--c-bg)',
            color: 'var(--c-text)',
            border: '1px solid var(--c-border)',
            borderRadius: '4px',
            padding: '2px 6px'
          },
          '.cm-panel.cm-search button': {
            background: 'var(--c-surface)',
            color: 'var(--c-text)',
            border: '1px solid var(--c-border)',
            borderRadius: '4px',
            padding: '2px 8px',
            marginLeft: '2px',
            cursor: 'pointer'
          },
          '.cm-panel.cm-search button:hover': { background: 'var(--c-bg-hover)' },
          '.cm-searchMatch': {
            background: 'var(--c-accent-soft)',
            outline: '1px solid var(--c-accent)'
          },
          '.cm-searchMatch-selected': {
            background: 'var(--c-accent)',
            color: 'var(--c-bg)'
          }
        })
      ]
    })

    const view = new EditorView({ state, parent: host })
    viewRef.current = view

    return () => {
      // Flush any pending edits before tearing down.
      const text = view.state.doc.toString()
      if (text !== savedTextRef.current) {
        void window.api.file.writeText(pathRef.current, text).catch(() => {})
        savedTextRef.current = text
      }
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.kind, entry.ext])

  // Toggle line wrapping without rebuilding the editor.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: wrapCompartmentRef.current.reconfigure(wrap ? EditorView.lineWrapping : [])
    })
  }, [wrap])

  // Swap theme when dark-mode flips, without rebuilding the editor.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(isDark ? githubDark : githubLight)
    })
  }, [isDark])

  const copy = async (): Promise<void> => {
    const view = viewRef.current
    const text = view ? view.state.doc.toString() : savedTextRef.current
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  if (error) {
    return <div className="p-6 text-[13px] text-[var(--c-danger)]">{error}</div>
  }

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex items-center gap-2 px-3 py-1.5 text-[12px] text-[var(--c-text-muted)]">
        <span className="text-[var(--c-text-soft)]">{codeLanguage(entry.ext)}</span>
        {dirty && <span className="text-[var(--c-accent)]">· unsaved</span>}
        {saving && <span className="text-[var(--c-text-soft)]">· saving…</span>}
        <span className="flex-1" />
        <label className="flex cursor-pointer items-center gap-1 text-[var(--c-text-soft)]">
          <input
            type="checkbox"
            checked={wrap}
            onChange={(e) => setWrap(e.target.checked)}
            className="accent-[var(--c-accent)]"
          />
          wrap
        </label>
        <button
          onClick={() => void copy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--c-bg-hover)]"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="flex-1 overflow-hidden bg-[var(--c-bg-muted)]">
        {status.kind === 'loading' ? (
          <div className="p-6 text-[13px] text-[var(--c-text-soft)]">Loading…</div>
        ) : status.kind === 'tooBig' ? (
          <pre className="h-full overflow-auto p-4 text-[12.5px] text-[var(--c-text)]">
            <code>{status.text}</code>
          </pre>
        ) : (
          <div ref={hostRef} className="h-full w-full overflow-hidden" />
        )}
      </div>
    </div>
  )
}
