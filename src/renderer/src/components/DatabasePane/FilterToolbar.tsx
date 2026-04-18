import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Check, Filter, Plus, ArrowUpDown, X } from 'lucide-react'
import type {
  FilterOp,
  PropertyDef,
  ViewDefinition,
  ViewFilter,
  ViewSort
} from '@shared/types'
import { Popover } from '../Popover'
import {
  defaultOperatorForType,
  operatorLabel,
  operatorsForType,
  opTakesValue,
  reconcileOperator
} from '@renderer/lib/filterOps'
import { mergeCandidates, useObservedValues } from '@renderer/lib/observedValues'

interface Props {
  def: ViewDefinition
  props: PropertyDef[]
  onChange(next: ViewDefinition): void
}

export function FilterToolbar({ def, props, onChange }: Props): ReactNode {
  const filters = def.filters ?? []
  const sorts = def.sort ?? []

  const updateFilter = (i: number, patch: Partial<ViewFilter>): void => {
    const next = filters.map((f, idx) => (idx === i ? { ...f, ...patch } : f))
    onChange({ ...def, filters: next })
  }
  const removeFilter = (i: number): void => {
    onChange({ ...def, filters: filters.filter((_, idx) => idx !== i) })
  }
  const addFilter = (propertyName: string): void => {
    const p = props.find((x) => x.name === propertyName)
    const f: ViewFilter = {
      property: propertyName,
      op: defaultOperatorForType(p?.type),
      value: p?.type === 'multiselect' ? [] : ''
    }
    onChange({ ...def, filters: [...filters, f] })
  }

  const updateSort = (i: number, patch: Partial<ViewSort>): void => {
    const next = sorts.map((s, idx) => (idx === i ? { ...s, ...patch } : s))
    onChange({ ...def, sort: next })
  }
  const removeSort = (i: number): void => {
    onChange({ ...def, sort: sorts.filter((_, idx) => idx !== i) })
  }
  const addSort = (propertyName: string): void => {
    onChange({
      ...def,
      sort: [...sorts, { property: propertyName, direction: 'asc' }]
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {filters.map((f, i) => (
        <FilterPill
          key={i}
          filter={f}
          props={props}
          onChange={(patch) => updateFilter(i, patch)}
          onRemove={() => removeFilter(i)}
        />
      ))}
      <AddPropertyButton
        icon={<Filter size={11} />}
        label="Filter"
        props={props}
        onPick={addFilter}
      />
      {sorts.length > 0 && (
        <span className="mx-1 h-4 w-px bg-[var(--c-border)]" aria-hidden />
      )}
      {sorts.map((s, i) => (
        <SortPill
          key={i}
          sort={s}
          props={props}
          onChange={(patch) => updateSort(i, patch)}
          onRemove={() => removeSort(i)}
        />
      ))}
      <AddPropertyButton
        icon={<ArrowUpDown size={11} />}
        label="Sort"
        props={props}
        onPick={addSort}
      />
    </div>
  )
}

const PILL_BASE =
  'inline-flex items-center gap-1 rounded-full border border-[var(--c-border)] bg-[var(--c-surface)] px-2 py-[3px] text-[12px] text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]'

function AddPropertyButton({
  icon,
  label,
  props,
  onPick
}: {
  icon: ReactNode
  label: string
  props: PropertyDef[]
  onPick(name: string): void
}): ReactNode {
  const btnRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        ref={btnRef}
        onClick={() => setOpen((o) => !o)}
        className={PILL_BASE}
      >
        <Plus size={11} />
        {icon}
        {label}
      </button>
      {open && btnRef.current && (
        <Popover anchor={btnRef.current} onClose={() => setOpen(false)} minWidth={200}>
          <PropertyPicker
            props={props}
            onPick={(n) => {
              onPick(n)
              setOpen(false)
            }}
          />
        </Popover>
      )}
    </>
  )
}

function PropertyPicker({
  props,
  onPick
}: {
  props: PropertyDef[]
  onPick(name: string): void
}): ReactNode {
  return (
    <div className="max-h-[280px] overflow-auto py-1">
      {props.map((p) => (
        <button
          key={p.name}
          onClick={() => onPick(p.name)}
          className="block w-full px-3 py-1.5 text-left text-[13px] text-[var(--c-text)] hover:bg-[var(--c-bg-hover)]"
        >
          <span>{p.name}</span>
          <span className="ml-2 text-[11px] text-[var(--c-text-soft)]">{p.type}</span>
        </button>
      ))}
    </div>
  )
}

function FilterPill({
  filter,
  props,
  onChange,
  onRemove
}: {
  filter: ViewFilter
  props: PropertyDef[]
  onChange(patch: Partial<ViewFilter>): void
  onRemove(): void
}): ReactNode {
  const btnRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const propDef = props.find((p) => p.name === filter.property)
  const summary = useMemo(() => summarizeFilter(filter), [filter])

  return (
    <>
      <span className={PILL_BASE + ' !pr-1'}>
        <button
          ref={btnRef}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1.5"
        >
          <span className="text-[var(--c-text)]">{filter.property}</span>
          <span className="text-[var(--c-text-soft)]">{operatorLabel(filter.op)}</span>
          {opTakesValue(filter.op) && (
            <span className="max-w-[180px] truncate text-[var(--c-accent)]">
              {summary}
            </span>
          )}
        </button>
        <button
          onClick={onRemove}
          className="ml-0.5 rounded p-[2px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-danger)]"
          aria-label="Remove filter"
        >
          <X size={11} />
        </button>
      </span>
      {open && btnRef.current && (
        <Popover anchor={btnRef.current} onClose={() => setOpen(false)} minWidth={260}>
          <FilterEditor
            filter={filter}
            propDef={propDef}
            props={props}
            onChange={onChange}
          />
        </Popover>
      )}
    </>
  )
}

function FilterEditor({
  filter,
  propDef,
  props,
  onChange
}: {
  filter: ViewFilter
  propDef: PropertyDef | undefined
  props: PropertyDef[]
  onChange(patch: Partial<ViewFilter>): void
}): ReactNode {
  const ops = operatorsForType(propDef?.type)
  const sctl =
    'rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-1.5 py-[3px] text-[12px]'

  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="flex items-center gap-1.5">
        <select
          value={filter.property}
          onChange={(e) => {
            const nextName = e.target.value
            const nextDef = props.find((p) => p.name === nextName)
            const nextOp = reconcileOperator(filter.op, nextDef?.type)
            const resetValue =
              nextDef?.type === 'multiselect'
                ? []
                : nextDef?.type !== propDef?.type
                  ? ''
                  : filter.value
            onChange({ property: nextName, op: nextOp, value: resetValue })
          }}
          className={sctl + ' flex-1'}
        >
          {props.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={filter.op}
          onChange={(e) => onChange({ op: e.target.value as FilterOp })}
          className={sctl}
        >
          {ops.map((op) => (
            <option key={op} value={op}>
              {operatorLabel(op)}
            </option>
          ))}
        </select>
      </div>
      {opTakesValue(filter.op) && (
        <FilterValueInput
          propDef={propDef}
          value={filter.value}
          onChange={(v) => onChange({ value: v })}
        />
      )}
    </div>
  )
}

function FilterValueInput({
  propDef,
  value,
  onChange
}: {
  propDef: PropertyDef | undefined
  value: unknown
  onChange(v: unknown): void
}): ReactNode {
  const sctl =
    'w-full rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-2 py-[4px] text-[12px]'

  const type = propDef?.type

  if (type === 'select') {
    return (
      <OptionPicker
        propertyName={propDef!.name}
        declared={propDef!.options ?? []}
        mode="single"
        value={typeof value === 'string' ? value : ''}
        onChange={(v) => onChange(v)}
      />
    )
  }

  if (type === 'multiselect') {
    const selected = Array.isArray(value)
      ? (value as unknown[]).filter((v): v is string => typeof v === 'string')
      : []
    return (
      <OptionPicker
        propertyName={propDef!.name}
        declared={propDef!.options ?? []}
        mode="multi"
        value={selected}
        onChange={(v) => onChange(v)}
      />
    )
  }

  if (type === 'checkbox') {
    return (
      <select
        value={String(value ?? 'true')}
        onChange={(e) => onChange(e.target.value === 'true')}
        className={sctl}
      >
        <option value="true">checked</option>
        <option value="false">unchecked</option>
      </select>
    )
  }

  if (type === 'number') {
    return (
      <DebouncedInput
        type="number"
        value={typeof value === 'number' || typeof value === 'string' ? String(value) : ''}
        onCommit={(v) => onChange(v === '' ? '' : Number(v))}
        className={sctl}
      />
    )
  }

  if (type === 'date') {
    return (
      <DebouncedInput
        type="date"
        value={typeof value === 'string' ? value : ''}
        onCommit={(v) => onChange(v)}
        className={sctl}
      />
    )
  }

  if (type === 'datetime') {
    return (
      <DebouncedInput
        type="datetime-local"
        value={typeof value === 'string' ? value : ''}
        onCommit={(v) => onChange(v)}
        className={sctl}
      />
    )
  }

  return (
    <DebouncedInput
      value={typeof value === 'string' ? value : ''}
      onCommit={(v) => onChange(v)}
      placeholder="value"
      className={sctl}
      autoFocus
    />
  )
}

/**
 * Controlled input that buffers keystrokes locally and only calls `onCommit`
 * after the user pauses typing or blurs. Prevents parent re-renders mid-type
 * from swallowing characters (e.g. when every keystroke triggers a disk save).
 */
function DebouncedInput({
  value,
  onCommit,
  type = 'text',
  placeholder,
  className,
  autoFocus
}: {
  value: string
  onCommit(v: string): void
  type?: string
  placeholder?: string
  className?: string
  autoFocus?: boolean
}): ReactNode {
  const [local, setLocal] = useState(value)
  const dirtyRef = useRef(false)
  const timer = useRef<number | null>(null)

  // Pull in external value changes only when we're not mid-edit.
  useEffect(() => {
    if (!dirtyRef.current) setLocal(value)
  }, [value])

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  const schedule = (next: string): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      dirtyRef.current = false
      onCommit(next)
    }, 300)
  }

  return (
    <input
      type={type}
      value={local}
      placeholder={placeholder}
      autoFocus={autoFocus}
      className={className}
      onChange={(e) => {
        dirtyRef.current = true
        setLocal(e.target.value)
        schedule(e.target.value)
      }}
      onBlur={() => {
        if (timer.current !== null) {
          window.clearTimeout(timer.current)
          timer.current = null
        }
        if (dirtyRef.current) {
          dirtyRef.current = false
          onCommit(local)
        }
      }}
    />
  )
}

type OptionPickerProps =
  | {
      propertyName: string
      declared: string[]
      mode: 'single'
      value: string
      onChange(v: string): void
    }
  | {
      propertyName: string
      declared: string[]
      mode: 'multi'
      value: string[]
      onChange(v: string[]): void
    }

function OptionPicker(props: OptionPickerProps): ReactNode {
  const observed = useObservedValues(props.propertyName)
  const candidates = useMemo(
    () => mergeCandidates(props.declared, observed),
    [props.declared, observed]
  )
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return candidates
    return candidates.filter((c) => c.toLowerCase().includes(q))
  }, [candidates, query])

  const selectedSet = useMemo(
    () => new Set(props.mode === 'multi' ? props.value : props.value ? [props.value] : []),
    [props]
  )

  return (
    <div className="flex flex-col">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={candidates.length ? 'Search…' : 'Type a value…'}
        autoFocus
        className="border-b border-[var(--c-border)] bg-transparent px-2 py-1.5 text-[12.5px] outline-none placeholder:text-[var(--c-text-soft)]"
      />
      <div className="max-h-[220px] overflow-auto p-1">
        {filtered.length === 0 && query && (
          <button
            onClick={() => {
              if (props.mode === 'single') props.onChange(query)
              else props.onChange([...props.value, query])
              setQuery('')
            }}
            className="block w-full rounded px-2 py-1.5 text-left text-[12.5px] text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]"
          >
            Create “{query}”
          </button>
        )}
        {filtered.map((o) => {
          const on = selectedSet.has(o)
          return (
            <button
              key={o}
              onClick={() => {
                if (props.mode === 'single') {
                  props.onChange(on ? '' : o)
                } else {
                  props.onChange(on ? props.value.filter((v) => v !== o) : [...props.value, o])
                }
              }}
              className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left hover:bg-[var(--c-bg-hover)]"
            >
              <span className="inline-flex items-center gap-1.5 rounded bg-[var(--c-accent-soft)] px-1.5 py-[1px] text-[12px] text-[var(--c-accent)]">
                {o}
              </span>
              {on && <Check size={12} className="text-[var(--c-accent)]" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function summarizeFilter(f: ViewFilter): string {
  const v = f.value
  if (v == null || v === '') return '…'
  if (Array.isArray(v)) {
    if (v.length === 0) return '…'
    if (v.length === 1) return String(v[0])
    return `${v[0]} +${v.length - 1}`
  }
  return String(v)
}

function SortPill({
  sort,
  props,
  onChange,
  onRemove
}: {
  sort: ViewSort
  props: PropertyDef[]
  onChange(patch: Partial<ViewSort>): void
  onRemove(): void
}): ReactNode {
  const btnRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const sctl =
    'rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-1.5 py-[3px] text-[12px]'

  return (
    <>
      <span className={PILL_BASE + ' !pr-1'}>
        <button
          ref={btnRef}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1"
        >
          {sort.direction === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />}
          <span className="text-[var(--c-text)]">{sort.property}</span>
        </button>
        <button
          onClick={onRemove}
          className="ml-0.5 rounded p-[2px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-danger)]"
          aria-label="Remove sort"
        >
          <X size={11} />
        </button>
      </span>
      {open && btnRef.current && (
        <Popover anchor={btnRef.current} onClose={() => setOpen(false)} minWidth={240}>
          <div className="flex items-center gap-1.5 p-2">
            <select
              value={sort.property}
              onChange={(e) => onChange({ property: e.target.value })}
              className={sctl + ' flex-1'}
            >
              {props.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={sort.direction}
              onChange={(e) => onChange({ direction: e.target.value as 'asc' | 'desc' })}
              className={sctl}
            >
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
          </div>
        </Popover>
      )}
    </>
  )
}
