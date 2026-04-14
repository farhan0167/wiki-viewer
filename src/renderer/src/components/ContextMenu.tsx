import { useEffect, useRef, type ReactNode } from 'react'

export interface ContextMenuItem {
  label: string
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
}

interface Props {
  x: number
  y: number
  items: ContextMenuItem[]
  onClose: () => void
}

export function ContextMenu({ x, y, items, onClose }: Props): ReactNode {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDocClick = (e: MouseEvent): void => {
      if (!ref.current) return
      if (!ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  // Clamp position so the menu stays in viewport.
  const style: React.CSSProperties = {
    position: 'fixed',
    left: Math.min(x, window.innerWidth - 220),
    top: Math.min(y, window.innerHeight - items.length * 32 - 8),
    zIndex: 50
  }

  return (
    <div
      ref={ref}
      style={style}
      className="min-w-[200px] rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] py-1 text-[13.5px] shadow-[0_8px_24px_rgba(15,15,15,0.18),0_2px_6px_rgba(15,15,15,0.08)]"
    >
      {items.map((item, i) => (
        <button
          key={i}
          disabled={item.disabled}
          className={`block w-full px-3 py-1.5 text-left hover:bg-[var(--c-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 ${
            item.danger ? 'text-[var(--c-danger)]' : 'text-[var(--c-text)]'
          }`}
          onClick={() => {
            if (item.disabled) return
            item.onSelect()
            onClose()
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
