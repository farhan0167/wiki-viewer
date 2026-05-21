import { useMemo, type ReactNode } from 'react'
import './asset.css'
import type { AssetEntry } from '@shared/types'
import { classifyAsset } from '@renderer/lib/assetKind'
import { ImageViewer } from './ImageViewer'
import { PdfViewer } from './PdfViewer'
import { CodeViewer } from './CodeViewer'
import { NotebookViewer } from './NotebookViewer'
import { HtmlViewer } from './HtmlViewer'
import { UnknownViewer } from './UnknownViewer'

interface Props {
  entry: AssetEntry
  externalChangeToken: number
  workspaceRoot: string
  onNavigate: (absPath: string) => void
}

export function AssetPane({
  entry,
  externalChangeToken,
  workspaceRoot,
  onNavigate
}: Props): ReactNode {
  const kind = useMemo(() => classifyAsset(entry.ext), [entry.ext])

  return (
    <div className="flex h-full w-full flex-col bg-[var(--c-bg)]">
      <div className="flex items-center gap-3 px-4 py-1.5 text-[12px] text-[var(--c-text-soft)]">
        <span className="truncate">{entry.path}</span>
        <span>· {entry.ext || 'file'}</span>
      </div>
      <div className="flex-1 overflow-hidden">
        {kind === 'image' && <ImageViewer entry={entry} />}
        {kind === 'pdf' && <PdfViewer entry={entry} />}
        {kind === 'code' && <CodeViewer entry={entry} externalChangeToken={externalChangeToken} />}
        {kind === 'notebook' && (
          <NotebookViewer
            entry={entry}
            externalChangeToken={externalChangeToken}
            workspaceRoot={workspaceRoot}
            onNavigate={onNavigate}
          />
        )}
        {kind === 'html' && <HtmlViewer entry={entry} externalChangeToken={externalChangeToken} />}
        {kind === 'unknown' && <UnknownViewer entry={entry} />}
      </div>
    </div>
  )
}
