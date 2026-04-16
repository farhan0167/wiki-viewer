import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { PropertyDef } from '@shared/types'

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
  const opts = def.options ?? []
  return (
    <select
      value={str}
      onChange={(e) => onChange(e.target.value || undefined)}
      className={baseInput}
    >
      <option value="">—</option>
      {opts.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
      {str && !opts.includes(str) && <option value={str}>{str} (off-schema)</option>}
    </select>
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
  const ref = useRef<HTMLInputElement>(null)
  const suggestions = (def.options ?? []).filter(
    (o) => !values.includes(o) && o.toLowerCase().includes(input.toLowerCase())
  )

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
    <div className="flex flex-wrap items-center gap-1.5 rounded px-1.5 py-[3px] hover:bg-[var(--c-bg-hover)]">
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
        ref={ref}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add(input)
          } else if (e.key === 'Backspace' && !input && values.length) {
            remove(values[values.length - 1])
          }
        }}
        list={def.options ? `opts-${def.name}` : undefined}
        placeholder={values.length ? '' : 'Empty'}
        className="min-w-[80px] flex-1 bg-transparent text-[14.5px] text-[var(--c-text)] placeholder:text-[var(--c-text-soft)] focus:outline-none"
      />
      {def.options && (
        <datalist id={`opts-${def.name}`}>
          {suggestions.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
    </div>
  )
}
