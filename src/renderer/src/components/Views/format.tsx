import type { ReactNode } from 'react'
import type { PropertyDef } from '@shared/types'
import { asString } from '@renderer/lib/query'

/** Render a frontmatter value as a small inline React node suitable for a table cell or card. */
export function formatCell(def: PropertyDef | undefined, value: unknown): ReactNode {
  if (value == null || value === '') return <span className="text-[var(--c-text-soft)]">—</span>
  const type = def?.type ?? 'string'

  if (type === 'multiselect') {
    const arr = Array.isArray(value) ? value : [value]
    return (
      <span className="flex flex-wrap gap-1">
        {arr.map((t, i) => (
          <span
            key={`${i}-${asString(t)}`}
            className="rounded bg-[var(--c-accent-soft)] px-1.5 py-[1px] text-[11.5px] text-[var(--c-accent)]"
          >
            {asString(t)}
          </span>
        ))}
      </span>
    )
  }

  if (type === 'checkbox') {
    return value === true ? '☑' : '☐'
  }

  if (type === 'date') {
    const s = asString(value)
    return s.slice(0, 10)
  }

  if (type === 'datetime') {
    const s = asString(value)
    if (!s) return ''
    try {
      const d = new Date(s)
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        })
      }
    } catch {
      /* noop */
    }
    return s
  }

  if (type === 'url') {
    const href = asString(value)
    return (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          window.open(href, '_blank')
        }}
        className="underline decoration-[var(--c-border-strong)] underline-offset-2 hover:decoration-[var(--c-text)]"
      >
        {href}
      </a>
    )
  }

  return asString(value)
}
