import { useState, type ReactNode } from 'react'
import { Minus, Plus, Maximize2 } from 'lucide-react'
import type { AssetEntry } from '@shared/types'
import { toProtocolUrl } from '@renderer/lib/resolveUrl'

interface Props {
  entry: AssetEntry
}

type Fit = 'contain' | 'custom'

export function ImageViewer({ entry }: Props): ReactNode {
  const src = toProtocolUrl(entry.path)
  const [fit, setFit] = useState<Fit>('contain')
  const [scale, setScale] = useState(1)

  const zoom = (delta: number): void => {
    setFit('custom')
    setScale((s) => Math.min(8, Math.max(0.1, +(s + delta).toFixed(2))))
  }

  const reset = (): void => {
    setFit('contain')
    setScale(1)
  }

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex items-center gap-1 px-3 py-1.5 text-[12px] text-[var(--c-text-muted)]">
        <ToolbarButton onClick={() => zoom(-0.25)} title="Zoom out">
          <Minus size={12} />
        </ToolbarButton>
        <ToolbarButton onClick={() => zoom(0.25)} title="Zoom in">
          <Plus size={12} />
        </ToolbarButton>
        <ToolbarButton onClick={reset} title="Fit to pane">
          <Maximize2 size={12} />
        </ToolbarButton>
        <span className="ml-2 tabular-nums text-[var(--c-text-soft)]">
          {fit === 'contain' ? 'fit' : `${Math.round(scale * 100)}%`}
        </span>
      </div>
      <div className="flex flex-1 items-center justify-center overflow-auto bg-[var(--c-bg-muted)] p-4">
        <img
          key={src}
          src={src}
          alt={entry.name}
          className={
            fit === 'contain'
              ? 'max-h-full max-w-full object-contain'
              : 'max-w-none'
          }
          style={fit === 'custom' ? { transform: `scale(${scale})`, transformOrigin: 'center' } : undefined}
          draggable={false}
        />
      </div>
    </div>
  )
}

function ToolbarButton({
  children,
  onClick,
  title
}: {
  children: ReactNode
  onClick: () => void
  title: string
}): ReactNode {
  return (
    <button
      onClick={onClick}
      title={title}
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--c-bg-hover)]"
    >
      {children}
    </button>
  )
}
