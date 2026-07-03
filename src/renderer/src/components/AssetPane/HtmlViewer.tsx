import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Eye, Code2, RefreshCw, ExternalLink, MessageSquare } from 'lucide-react'
import type { AssetEntry } from '@shared/types'
import { toProtocolUrl } from '@renderer/lib/resolveUrl'
import { AnnotationPainter, AnnotationNotesPanel } from '../Annotations/AnnotationLayer'
import { useHtmlAnnotationLayer } from '@renderer/lib/annotations/useHtmlAnnotationLayer'
import { supportsCustomHighlight } from '@renderer/lib/annotations/markdownAdapter'
import { CodeViewer } from './CodeViewer'

interface Props {
  entry: AssetEntry
  externalChangeToken: number
  /** False while this viewer is cached but hidden behind another tab/doc. */
  isActive?: boolean
}

type Mode = 'preview' | 'source'

function isDarkTheme(): boolean {
  return document.documentElement.classList.contains('theme-dark')
}

export function HtmlViewer({ entry, externalChangeToken, isActive = true }: Props): ReactNode {
  const [mode, setMode] = useState<Mode>('preview')
  const [manualReloadCount, setManualReloadCount] = useState(0)
  const [panelOpen, setPanelOpen] = useState(true)
  const src = toProtocolUrl(entry.path)
  // Either a watcher change or a manual reload bump forces the iframe to remount.
  const iframeKey = `${externalChangeToken}-${manualReloadCount}`

  const reload = (): void => setManualReloadCount((n) => n + 1)

  // Annotation wiring. The iframe is cross-origin, so an injected in-frame agent
  // does the DOM work and the layer drives it over postMessage. Notes live in the
  // side panel; the painter (selection toolbar + orphan badge) overlays the frame.
  const frameWrapRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const getFrameWrap = useCallback((): HTMLElement | null => frameWrapRef.current, [])
  const getIframe = useCallback((): HTMLIFrameElement | null => iframeRef.current, [])
  const annotations = useHtmlAnnotationLayer({
    docPath: entry.path,
    getIframe,
    getGutterParent: getFrameWrap,
    dark: isDarkTheme(),
    isActive,
    frameVersion: externalChangeToken + manualReloadCount
  })
  const annotationsSupported = supportsCustomHighlight()

  if (mode === 'source') {
    return (
      <div className="flex h-full w-full flex-col">
        <Toolbar
          mode={mode}
          onMode={setMode}
          path={entry.path}
          onReload={reload}
          panelOpen={panelOpen}
          onTogglePanel={() => setPanelOpen((o) => !o)}
        />
        <div className="flex-1 overflow-hidden">
          <CodeViewer entry={entry} externalChangeToken={externalChangeToken} />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full w-full flex-col">
      <Toolbar
        mode={mode}
        onMode={setMode}
        path={entry.path}
        onReload={reload}
        panelOpen={panelOpen}
        onTogglePanel={() => setPanelOpen((o) => !o)}
      />
      <div className="flex min-h-0 flex-1">
        <div ref={frameWrapRef} className="relative min-w-0 flex-1 overflow-hidden bg-white">
          <iframe
            ref={iframeRef}
            key={iframeKey}
            title={entry.name}
            src={src}
            sandbox="allow-scripts allow-same-origin allow-forms"
            referrerPolicy="no-referrer"
            className="h-full w-full border-0 bg-white"
          />
          {annotationsSupported && <AnnotationPainter layer={annotations} />}
        </div>
        {annotationsSupported && panelOpen && (
          <aside className="flex w-[280px] shrink-0 flex-col border-l border-[var(--c-border)] bg-[var(--c-bg)]">
            <div className="border-b border-[var(--c-border)] px-3 py-1.5 text-[12px] font-medium text-[var(--c-text)]">
              Notes
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <AnnotationNotesPanel layer={annotations} />
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}

function Toolbar({
  mode,
  onMode,
  path,
  onReload,
  panelOpen,
  onTogglePanel
}: {
  mode: Mode
  onMode: (m: Mode) => void
  path: string
  onReload: () => void
  panelOpen: boolean
  onTogglePanel: () => void
}): ReactNode {
  const openInBrowser = (): void => {
    void window.api.shell.openPath(path).catch(() => {})
  }

  return (
    <div className="flex items-center gap-1 px-3 py-1.5 text-[12px] text-[var(--c-text-muted)]">
      <div className="inline-flex overflow-hidden rounded border border-[var(--c-border)]">
        <SegButton active={mode === 'preview'} onClick={() => onMode('preview')}>
          <Eye size={12} />
          Preview
        </SegButton>
        <SegButton active={mode === 'source'} onClick={() => onMode('source')}>
          <Code2 size={12} />
          Source
        </SegButton>
      </div>
      {mode === 'preview' && (
        <button
          onClick={onReload}
          title="Reload preview"
          className="ml-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--c-bg-hover)]"
        >
          <RefreshCw size={12} />
        </button>
      )}
      <button
        onClick={openInBrowser}
        title="Open in default browser"
        className="ml-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--c-bg-hover)]"
      >
        <ExternalLink size={12} />
        Open in browser
      </button>
      <span className="flex-1" />
      <button
        onClick={onTogglePanel}
        title={panelOpen ? 'Hide notes' : 'Show notes'}
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
          panelOpen ? 'bg-[var(--c-bg-muted)] text-[var(--c-text)]' : 'hover:bg-[var(--c-bg-hover)]'
        }`}
      >
        <MessageSquare size={12} />
      </button>
    </div>
  )
}

function SegButton({
  active,
  onClick,
  children
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}): ReactNode {
  return (
    <button
      onClick={onClick}
      className={
        'inline-flex items-center gap-1 px-2 py-0.5 ' +
        (active ? 'bg-[var(--c-accent-soft)] text-[var(--c-text)]' : 'hover:bg-[var(--c-bg-hover)]')
      }
    >
      {children}
    </button>
  )
}
