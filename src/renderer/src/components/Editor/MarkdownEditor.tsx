import { useEffect, useRef, type ReactNode } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  syntaxHighlighting,
  defaultHighlightStyle,
  indentOnInput,
  bracketMatching
} from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'

interface Props {
  /** Initial body (markdown, frontmatter stripped). */
  initialBody: string
  /** Fired on every user edit. */
  onChange(body: string): void
  /** Fired when the editor loses focus. */
  onBlur?: () => void
  /** Fired on Ctrl/Cmd-S. */
  onSaveHotkey?: () => void
  /** Remount key: when this changes we rebuild the editor state with fresh content. */
  resetKey: string
}

export function MarkdownEditor({
  initialBody,
  onChange,
  onBlur,
  onSaveHotkey,
  resetKey
}: Props): ReactNode {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onBlurRef = useRef(onBlur)
  const onSaveRef = useRef(onSaveHotkey)

  // Keep callback refs fresh without rebuilding the editor.
  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])
  useEffect(() => {
    onBlurRef.current = onBlur
  }, [onBlur])
  useEffect(() => {
    onSaveRef.current = onSaveHotkey
  }, [onSaveHotkey])

  useEffect(() => {
    if (!hostRef.current) return

    const saveBinding = {
      key: 'Mod-s',
      preventDefault: true,
      run: () => {
        onSaveRef.current?.()
        return true
      }
    }

    const state = EditorState.create({
      doc: initialBody,
      extensions: [
        lineNumbers(),
        history(),
        indentOnInput(),
        bracketMatching(),
        highlightActiveLine(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        markdown(),
        keymap.of([saveBinding, indentWithTab, ...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString())
        }),
        EditorView.domEventHandlers({
          blur: () => {
            onBlurRef.current?.()
            return false
          }
        }),
        EditorView.theme({
          '&': {
            height: '100%',
            fontSize: '14px',
            background: 'var(--c-bg)',
            color: 'var(--c-text)'
          },
          '.cm-scroller': { fontFamily: 'var(--font-mono)' },
          '.cm-content': { padding: '16px 24px' },
          '.cm-gutters': {
            background: 'var(--c-bg)',
            color: 'var(--c-text-soft)',
            border: 'none'
          },
          '.cm-activeLineGutter': { background: 'var(--c-bg-hover)' },
          '.cm-activeLine': { background: 'var(--c-bg-hover)' },
          '.cm-cursor': { borderLeftColor: 'var(--c-text)' },
          '.cm-selectionBackground, ::selection': {
            background: 'var(--c-accent-soft) !important'
          },
          '.cm-line': { lineHeight: '1.65' }
        })
      ]
    })

    const view = new EditorView({ state, parent: hostRef.current })
    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
    // initialBody intentionally omitted — external updates go through resetKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey])

  return <div ref={hostRef} className="h-full w-full overflow-hidden" />
}
