import { useCallback, useEffect, useRef } from 'react'

interface Props {
  /** Left pane flex ratio (0–1). */
  ratio: number
  onChange(ratio: number): void
}

const MIN_RATIO = 0.15
const MAX_RATIO = 0.85

export function PaneSplitter({ ratio, onChange }: Props): React.JSX.Element {
  const draggingRef = useRef(false)

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    draggingRef.current = true
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [])

  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      if (!draggingRef.current) return
      // Find the parent flex row — the splitter sits between two panes inside
      // a horizontal flex container; use its bounding box to compute the ratio.
      const container = document.getElementById('pane-container')
      if (!container) return
      const rect = container.getBoundingClientRect()
      const raw = (e.clientX - rect.left) / rect.width
      const clamped = Math.max(MIN_RATIO, Math.min(MAX_RATIO, raw))
      onChange(clamped)
    }
    const onUp = (): void => {
      if (!draggingRef.current) return
      draggingRef.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [onChange])

  void ratio
  return (
    <div
      onMouseDown={onMouseDown}
      className="group relative w-px shrink-0 cursor-col-resize bg-[var(--c-border)] hover:bg-[var(--c-accent)]"
    >
      <div className="absolute inset-y-0 -left-1 -right-1" />
    </div>
  )
}
