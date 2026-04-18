import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

interface Props {
  /** Element the popover is anchored under. */
  anchor: HTMLElement
  onClose(): void
  children: ReactNode
  /** Horizontal alignment relative to the anchor. */
  align?: 'start' | 'end'
  /** Minimum width in pixels. Defaults to the anchor's width. */
  minWidth?: number
}

/** Floating panel anchored beneath a trigger element. Closes on outside click or Escape. */
export function Popover({ anchor, onClose, children, align = 'start', minWidth }: Props): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; width: number }>(() => {
    const r = anchor.getBoundingClientRect()
    return { left: r.left, top: r.bottom + 4, width: r.width }
  })

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    const popW = ref.current?.offsetWidth ?? r.width
    const base = align === 'end' ? r.right - popW : r.left
    const left = Math.max(8, Math.min(base, window.innerWidth - popW - 8))
    const top = Math.min(r.bottom + 4, window.innerHeight - (ref.current?.offsetHeight ?? 0) - 8)
    setPos({ left, top, width: r.width })
  }, [anchor, align])

  useEffect(() => {
    const onDocClick = (e: MouseEvent): void => {
      if (!ref.current) return
      const t = e.target as Node
      if (ref.current.contains(t)) return
      if (anchor.contains(t)) return
      onClose()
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
  }, [anchor, onClose])

  return (
    <div
      ref={ref}
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        minWidth: minWidth ?? pos.width,
        zIndex: 50
      }}
      className="rounded-lg border border-[var(--c-border)] bg-[var(--c-surface)] shadow-[0_8px_24px_rgba(15,15,15,0.18),0_2px_6px_rgba(15,15,15,0.08)]"
    >
      {children}
    </div>
  )
}
