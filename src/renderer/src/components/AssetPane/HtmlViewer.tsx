import { useState, type ReactNode } from 'react'
import { Eye, Code2, RefreshCw, ExternalLink } from 'lucide-react'
import type { AssetEntry } from '@shared/types'
import { toProtocolUrl } from '@renderer/lib/resolveUrl'
import { CodeViewer } from './CodeViewer'

interface Props {
  entry: AssetEntry
  externalChangeToken: number
}

type Mode = 'preview' | 'source'

export function HtmlViewer({ entry, externalChangeToken }: Props): ReactNode {
  const [mode, setMode] = useState<Mode>('preview')
  const [manualReloadCount, setManualReloadCount] = useState(0)
  const src = toProtocolUrl(entry.path)
  // Either a watcher change or a manual reload bump forces the iframe to remount.
  const iframeKey = `${externalChangeToken}-${manualReloadCount}`

  const reload = (): void => setManualReloadCount((n) => n + 1)

  if (mode === 'source') {
    return (
      <div className="flex h-full w-full flex-col">
        <Toolbar mode={mode} onMode={setMode} path={entry.path} onReload={reload} />
        <div className="flex-1 overflow-hidden">
          <CodeViewer entry={entry} externalChangeToken={externalChangeToken} />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full w-full flex-col">
      <Toolbar mode={mode} onMode={setMode} path={entry.path} onReload={reload} />
      <div className="flex-1 overflow-hidden bg-white">
        <iframe
          key={iframeKey}
          title={entry.name}
          src={src}
          sandbox="allow-scripts allow-same-origin allow-forms"
          referrerPolicy="no-referrer"
          className="h-full w-full border-0 bg-white"
        />
      </div>
    </div>
  )
}

function Toolbar({
  mode,
  onMode,
  path,
  onReload
}: {
  mode: Mode
  onMode: (m: Mode) => void
  path: string
  onReload: () => void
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
