import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Plus, Trash2, Calendar, Hash, CheckSquare, Tag, Link2, Text, List } from 'lucide-react'
import {
  BASE_PROPERTIES,
  type PropertyDef,
  type PropertyType
} from '@shared/types'
import { effectiveProperties, inferType, useSchemaStore } from '@renderer/stores/schema'
import { PropertyEditor } from './PropertyEditor'

interface Props {
  frontmatter: Record<string, unknown>
  onChange(next: Record<string, unknown>): void
}

const PROPERTY_TYPES: PropertyType[] = [
  'string',
  'number',
  'date',
  'datetime',
  'checkbox',
  'select',
  'multiselect',
  'url'
]

const TYPE_ICONS: Record<PropertyType, ReactNode> = {
  string: <Text size={12} />,
  number: <Hash size={12} />,
  date: <Calendar size={12} />,
  datetime: <Calendar size={12} />,
  checkbox: <CheckSquare size={12} />,
  select: <List size={12} />,
  multiselect: <Tag size={12} />,
  url: <Link2 size={12} />
}

export function PropertiesPanel({ frontmatter, onChange }: Props): ReactNode {
  const schema = useSchemaStore((s) => s.schema)
  const addProperty = useSchemaStore((s) => s.addProperty)
  const removeProperty = useSchemaStore((s) => s.removeProperty)
  const [adding, setAdding] = useState(false)

  const props = useMemo(() => effectiveProperties(schema), [schema])
  const knownNames = useMemo(() => new Set(props.map((p) => p.name)), [props])

  const unknownKeys = useMemo(
    () => Object.keys(frontmatter).filter((k) => !knownNames.has(k)),
    [frontmatter, knownNames]
  )

  const setValue = (name: string, value: unknown): void => {
    const next = { ...frontmatter }
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) {
      delete next[name]
    } else {
      next[name] = value
    }
    onChange(next)
  }

  const baseNames = new Set(BASE_PROPERTIES.map((p) => p.name))
  // Skip `title` — it's rendered as the big H1 above the panel.
  const displayed = props.filter((p) => p.name !== 'title')

  return (
    <div className="flex flex-col gap-[2px] text-[13.5px]">
      {displayed.map((def) => (
        <PropertyRow
          key={def.name}
          def={def}
          value={frontmatter[def.name]}
          onChange={(v) => setValue(def.name, v)}
          onDelete={
            baseNames.has(def.name)
              ? undefined
              : () => {
                  if (confirm(`Remove property "${def.name}" from the schema?`)) {
                    void removeProperty(def.name)
                  }
                }
          }
        />
      ))}

      {unknownKeys.length > 0 && (
        <div className="mt-2 space-y-[2px] border-t border-dashed border-[var(--c-border)] pt-2">
          {unknownKeys.map((key) => (
            <UnknownRow
              key={key}
              name={key}
              value={frontmatter[key]}
              onAdd={(type) => void addProperty({ name: key, type } satisfies PropertyDef)}
              onDelete={() => setValue(key, undefined)}
            />
          ))}
        </div>
      )}

      <div className="mt-1">
        {adding ? (
          <AddPropertyForm
            existing={knownNames}
            onCancel={() => setAdding(false)}
            onSubmit={async (def) => {
              await addProperty(def)
              setAdding(false)
            }}
          />
        ) : (
          <button
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[12.5px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text-muted)]"
          >
            <Plus size={12} /> Add a property
          </button>
        )}
      </div>
    </div>
  )
}

function PropertyRow({
  def,
  value,
  onChange,
  onDelete
}: {
  def: PropertyDef
  value: unknown
  onChange(next: unknown): void
  onDelete?: () => void
}): ReactNode {
  return (
    <div className="group grid grid-cols-[170px_1fr_20px] items-center gap-3 rounded px-1.5 py-[5px] hover:bg-[var(--c-bg-hover)]">
      <div className="flex items-center gap-1.5 truncate text-[var(--c-text-muted)]" title={def.name}>
        <span className="text-[var(--c-text-soft)]">{TYPE_ICONS[def.type]}</span>
        <span className="truncate">{def.name}</span>
      </div>
      <div>
        <PropertyEditor def={def} value={value} onChange={onChange} />
      </div>
      <div className="flex items-center justify-end">
        {onDelete && (
          <button
            onClick={onDelete}
            title="Remove from schema"
            className="text-[var(--c-text-soft)] opacity-0 hover:text-[var(--c-danger)] group-hover:opacity-100"
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>
    </div>
  )
}

function UnknownRow({
  name,
  value,
  onAdd,
  onDelete
}: {
  name: string
  value: unknown
  onAdd(type: PropertyType): void
  onDelete(): void
}): ReactNode {
  const [type, setType] = useState<PropertyType>(inferType(value))
  return (
    <div className="grid grid-cols-[170px_1fr_auto] items-center gap-2 rounded px-1.5 py-[3px]">
      <div className="flex items-center gap-1.5 truncate text-[var(--c-text-muted)]" title={name}>
        <span className="text-[var(--c-text-soft)]">?</span>
        <span className="truncate font-[var(--font-mono)] text-[12.5px]">{name}</span>
      </div>
      <span className="truncate text-[12.5px] text-[var(--c-text-soft)]">
        {typeof value === 'string' ? value : JSON.stringify(value)}
      </span>
      <div className="flex items-center gap-1">
        <select
          value={type}
          onChange={(e) => setType(e.target.value as PropertyType)}
          className="rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-1 py-[1px] text-[12px]"
        >
          {PROPERTY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <button
          onClick={() => onAdd(type)}
          className="rounded bg-[var(--c-accent-soft)] px-2 py-[2px] text-[12px] text-[var(--c-accent)] hover:brightness-110"
        >
          Add
        </button>
        <button
          onClick={onDelete}
          className="rounded px-1.5 py-[2px] text-[12px] text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)]"
        >
          Drop
        </button>
      </div>
    </div>
  )
}

function AddPropertyForm({
  existing,
  onSubmit,
  onCancel
}: {
  existing: Set<string>
  onSubmit(def: PropertyDef): void | Promise<void>
  onCancel(): void
}): ReactNode {
  const [name, setName] = useState('')
  const [type, setType] = useState<PropertyType>('string')
  const [options, setOptions] = useState('')
  const needsOptions = type === 'select' || type === 'multiselect'
  const nameErr =
    !name.trim()
      ? null
      : existing.has(name.trim())
        ? 'already exists'
        : !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name.trim())
          ? 'invalid name'
          : null
  const canSubmit = !!name.trim() && !nameErr

  useEffect(() => {
    if (!needsOptions) setOptions('')
  }, [needsOptions])

  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-2 py-1.5 text-[12.5px]">
      <input
        autoFocus
        placeholder="property name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="w-40 rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-2 py-1"
      />
      <select
        value={type}
        onChange={(e) => setType(e.target.value as PropertyType)}
        className="rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-1 py-1"
      >
        {PROPERTY_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      {needsOptions && (
        <input
          placeholder="comma-separated options"
          value={options}
          onChange={(e) => setOptions(e.target.value)}
          className="w-60 rounded border border-[var(--c-border)] bg-[var(--c-surface)] px-2 py-1"
        />
      )}
      {nameErr && <span className="text-[var(--c-danger)]">{nameErr}</span>}
      <span className="flex-1" />
      <button
        disabled={!canSubmit}
        onClick={() =>
          onSubmit({
            name: name.trim(),
            type,
            ...(needsOptions
              ? {
                  options: options
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                }
              : {})
          })
        }
        className="rounded bg-[var(--c-accent)] px-2 py-1 text-white hover:brightness-110 disabled:opacity-40"
      >
        Add
      </button>
      <button
        onClick={onCancel}
        className="rounded px-2 py-1 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]"
      >
        Cancel
      </button>
    </div>
  )
}
