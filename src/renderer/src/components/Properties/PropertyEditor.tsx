import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { PropertyDef } from '@shared/types'
import { useIndexStore } from '@renderer/stores/index'

interface Props {
  def: PropertyDef
  value: unknown
  onChange(next: unknown): void
}

export function PropertyEditor({ def, value, onChange }: Props): ReactNode {
  switch (def.type) {
    case 'string':
      return <StringInput value={value} onChange={onChange} />
    case 'url':
      return <StringInput value={value} onChange={onChange} type="url" />
    case 'number':
      return <NumberInput value={value} onChange={onChange} />
    case 'date':
      return <DateInput value={value} onChange={onChange} />
    case 'datetime':
      return <DateTimeInput value={value} onChange={onChange} />
    case 'checkbox':
      return <CheckboxInput value={value} onChange={onChange} />
    case 'select':
      return <SelectInput def={def} value={value} onChange={onChange} />
    case 'multiselect':
      return <MultiSelectInput def={def} value={value} onChange={onChange} />
  }
}

const baseInput =
  'w-full rounded bg-transparent px-2 py-[5px] text-[14.5px] text-[var(--c-text)] placeholder:text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] focus:bg-[var(--c-bg-hover)] focus:outline-none'

function StringInput({
  value,
  onChange,
  type = 'text'
}: {
  value: unknown
  onChange(v: unknown): void
  type?: string
}): ReactNode {
  const str = typeof value === 'string' ? value : value == null ? '' : String(value)
  const [local, setLocal] = useState(str)
  useEffect(() => {
    setLocal(str)
  }, [str])
  return (
    <input
      type={type}
      value={local}
      placeholder="Empty"
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => local !== str && onChange(local)}
      className={baseInput}
    />
  )
}

function NumberInput({
  value,
  onChange
}: {
  value: unknown
  onChange(v: unknown): void
}): ReactNode {
  const str = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : ''
  const [local, setLocal] = useState(str)
  useEffect(() => {
    setLocal(str)
  }, [str])
  return (
    <input
      type="number"
      value={local}
      placeholder="Empty"
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => {
        if (local === '') onChange(undefined)
        else {
          const n = Number(local)
          if (!Number.isNaN(n)) onChange(n)
        }
      }}
      className={baseInput}
    />
  )
}

// YAML parsers (js-yaml) convert unquoted ISO timestamps to Date objects.
// Normalize to an ISO string so the <input> components can slice consistently.
function toIsoString(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  if (typeof value === 'string') return value
  return null
}

function DateInput({
  value,
  onChange
}: {
  value: unknown
  onChange(v: unknown): void
}): ReactNode {
  const iso = toIsoString(value)
  const str = iso ? iso.slice(0, 10) : ''
  return (
    <input
      type="date"
      value={str}
      onChange={(e) => onChange(e.target.value || undefined)}
      className={baseInput}
    />
  )
}

function DateTimeInput({
  value,
  onChange
}: {
  value: unknown
  onChange(v: unknown): void
}): ReactNode {
  // HTML datetime-local expects "YYYY-MM-DDTHH:MM"; our stored values are ISO.
  const iso = toIsoString(value)
  const str = iso && iso.length >= 16 ? iso.slice(0, 16) : ''
  return (
    <input
      type="datetime-local"
      value={str}
      onChange={(e) => {
        const v = e.target.value
        if (!v) return onChange(undefined)
        // Store as full ISO so round-trips with `updated` stay consistent.
        const iso = new Date(v).toISOString()
        onChange(iso)
      }}
      className={baseInput}
    />
  )
}

function CheckboxInput({
  value,
  onChange
}: {
  value: unknown
  onChange(v: unknown): void
}): ReactNode {
  const checked = value === true
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 accent-indigo-500"
    />
  )
}

/**
 * Collect every distinct string value observed under `propertyName` across the index.
 * Used to offer Notion-style recommendations even when the schema has no declared options.
 */
function useObservedValues(propertyName: string): string[] {
  const documents = useIndexStore((s) => s.documents)
  return useMemo(() => {
    const seen = new Set<string>()
    for (const doc of documents) {
      const v = doc.frontmatter[propertyName]
      if (typeof v === 'string' && v) seen.add(v)
      else if (Array.isArray(v)) {
        for (const item of v) if (typeof item === 'string' && item) seen.add(item)
      }
    }
    return [...seen].sort((a, b) => a.localeCompare(b))
  }, [documents, propertyName])
}

/** Merge declared + observed, declared first, dedup preserving order. */
function mergeCandidates(declared: string[], observed: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const v of declared) {
    if (!seen.has(v)) {
      seen.add(v)
      out.push(v)
    }
  }
  for (const v of observed) {
    if (!seen.has(v)) {
      seen.add(v)
      out.push(v)
    }
  }
  return out
}

function SelectInput({
  def,
  value,
  onChange
}: {
  def: PropertyDef
  value: unknown
  onChange(v: unknown): void
}): ReactNode {
  const str = typeof value === 'string' ? value : ''
  const observed = useObservedValues(def.name)
  const candidates = useMemo(
    () => mergeCandidates(def.options ?? [], observed),
    [def.options, observed]
  )

  const [input, setInput] = useState(str)
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setInput(str)
  }, [str])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const filtered = useMemo(() => {
    const q = input.trim().toLowerCase()
    if (!q) return candidates
    return candidates.filter((o) => o.toLowerCase().includes(q))
  }, [candidates, input])

  useEffect(() => {
    setHighlight(0)
  }, [input, open])

  const commit = (next: string): void => {
    const clean = next.trim()
    if (clean === str) {
      setOpen(false)
      return
    }
    onChange(clean || undefined)
    setOpen(false)
  }

  return (
    <div ref={wrapRef} className="relative">
      <input
        value={input}
        placeholder="Empty"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setInput(e.target.value)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
            setHighlight((h) => Math.min(h + 1, Math.max(filtered.length - 1, 0)))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setHighlight((h) => Math.max(h - 1, 0))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (open && filtered[highlight]) commit(filtered[highlight])
            else commit(input)
          } else if (e.key === 'Escape') {
            setInput(str)
            setOpen(false)
          }
        }}
        onBlur={() => {
          // Commit free-form text on blur unless a click inside the popup handles it.
          setTimeout(() => {
            if (!wrapRef.current?.contains(document.activeElement)) commit(input)
          }, 0)
        }}
        className={baseInput}
      />
      {open && filtered.length > 0 && (
        <SuggestionList
          items={filtered}
          highlight={highlight}
          declared={new Set(def.options ?? [])}
          onPick={commit}
          onHover={setHighlight}
        />
      )}
    </div>
  )
}

function MultiSelectInput({
  def,
  value,
  onChange
}: {
  def: PropertyDef
  value: unknown
  onChange(v: unknown): void
}): ReactNode {
  const values: string[] = Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : typeof value === 'string' && value
      ? [value]
      : []
  const [input, setInput] = useState('')
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const observed = useObservedValues(def.name)
  const candidates = useMemo(
    () => mergeCandidates(def.options ?? [], observed),
    [def.options, observed]
  )

  const suggestions = useMemo(() => {
    const q = input.trim().toLowerCase()
    return candidates.filter(
      (o) => !values.includes(o) && (!q || o.toLowerCase().includes(q))
    )
  }, [candidates, values, input])

  useEffect(() => {
    setHighlight(0)
  }, [input, open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const add = (tag: string): void => {
    const clean = tag.trim()
    if (!clean || values.includes(clean)) return
    onChange([...values, clean])
    setInput('')
  }
  const remove = (tag: string): void => {
    onChange(values.filter((v) => v !== tag))
  }

  return (
    <div ref={wrapRef} className="relative">
      <div
        className="flex flex-wrap items-center gap-1.5 rounded px-1.5 py-[3px] hover:bg-[var(--c-bg-hover)]"
        onClick={() => inputRef.current?.focus()}
      >
        {values.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded bg-[var(--c-accent-soft)] px-2 py-[2px] text-[13px] text-[var(--c-accent)]"
          >
            {tag}
            <button onClick={() => remove(tag)} className="opacity-60 hover:opacity-100">
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={input}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setInput(e.target.value)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setOpen(true)
              setHighlight((h) => Math.min(h + 1, Math.max(suggestions.length - 1, 0)))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setHighlight((h) => Math.max(h - 1, 0))
            } else if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault()
              if (open && suggestions[highlight]) add(suggestions[highlight])
              else if (input.trim()) add(input)
            } else if (e.key === 'Escape') {
              setOpen(false)
            } else if (e.key === 'Backspace' && !input && values.length) {
              remove(values[values.length - 1])
            }
          }}
          placeholder={values.length ? '' : 'Empty'}
          className="min-w-[80px] flex-1 bg-transparent text-[14.5px] text-[var(--c-text)] placeholder:text-[var(--c-text-soft)] focus:outline-none"
        />
      </div>
      {open && suggestions.length > 0 && (
        <SuggestionList
          items={suggestions}
          highlight={highlight}
          declared={new Set(def.options ?? [])}
          onPick={(v) => {
            add(v)
            inputRef.current?.focus()
          }}
          onHover={setHighlight}
        />
      )}
    </div>
  )
}

function SuggestionList({
  items,
  highlight,
  declared,
  onPick,
  onHover
}: {
  items: string[]
  highlight: number
  declared: Set<string>
  onPick(v: string): void
  onHover(i: number): void
}): ReactNode {
  return (
    <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-auto rounded-md border border-[var(--c-border)] bg-[var(--c-surface)] py-1 shadow-md">
      {items.map((o, i) => (
        <button
          key={o}
          type="button"
          onMouseDown={(e) => {
            e.preventDefault()
            onPick(o)
          }}
          onMouseEnter={() => onHover(i)}
          className={`flex w-full items-center justify-between px-2 py-1 text-left text-[13.5px] ${
            i === highlight ? 'bg-[var(--c-bg-hover)]' : ''
          }`}
        >
          <span className="truncate text-[var(--c-text)]">{o}</span>
          {!declared.has(o) && (
            <span className="ml-2 text-[11px] text-[var(--c-text-soft)]">seen</span>
          )}
        </button>
      ))}
    </div>
  )
}
