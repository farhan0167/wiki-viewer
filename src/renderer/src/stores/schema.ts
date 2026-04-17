import { create } from 'zustand'
import { BASE_PROPERTIES, type PropertyDef, type PropertyType, type Schema } from '@shared/types'

/** Where a schema mutation should land: the global schema, or a specific database's `.wvdb.json`. */
export type SchemaTarget = { kind: 'global' } | { kind: 'database'; viewPath: string }

interface SchemaState {
  schema: Schema
  loaded: boolean
  load(): Promise<void>
  addProperty(def: PropertyDef, target?: SchemaTarget): Promise<void>
  updateProperty(
    name: string,
    patch: Partial<PropertyDef>,
    target?: SchemaTarget
  ): Promise<void>
  removeProperty(name: string, target?: SchemaTarget): Promise<void>
}

async function mutateDatabaseSchema(
  viewPath: string,
  mutate: (props: PropertyDef[]) => PropertyDef[]
): Promise<void> {
  const def = await window.api.view.read(viewPath)
  const current = def.schema?.properties ?? []
  const nextProps = mutate(current)
  const nextSchema: Schema | undefined =
    nextProps.length > 0 ? { properties: nextProps } : undefined
  await window.api.view.write(viewPath, { ...def, schema: nextSchema })
}

export const useSchemaStore = create<SchemaState>((set, get) => ({
  schema: { properties: [] },
  loaded: false,

  load: async () => {
    const schema = await window.api.schema.read()
    set({ schema, loaded: true })
  },

  addProperty: async (def, target = { kind: 'global' }) => {
    if (BASE_PROPERTIES.some((p) => p.name === def.name)) return
    if (target.kind === 'database') {
      await mutateDatabaseSchema(target.viewPath, (props) =>
        props.some((p) => p.name === def.name) ? props : [...props, def]
      )
      return
    }
    const current = get().schema.properties
    if (current.some((p) => p.name === def.name)) return
    const next: Schema = { properties: [...current, def] }
    const saved = await window.api.schema.write(next)
    set({ schema: saved })
  },

  updateProperty: async (name, patch, target = { kind: 'global' }) => {
    if (target.kind === 'database') {
      await mutateDatabaseSchema(target.viewPath, (props) =>
        props.map((p) => (p.name === name ? { ...p, ...patch } : p))
      )
      return
    }
    const current = get().schema.properties
    const next: Schema = {
      properties: current.map((p) => (p.name === name ? { ...p, ...patch } : p))
    }
    const saved = await window.api.schema.write(next)
    set({ schema: saved })
  },

  removeProperty: async (name, target = { kind: 'global' }) => {
    if (target.kind === 'database') {
      await mutateDatabaseSchema(target.viewPath, (props) =>
        props.filter((p) => p.name !== name)
      )
      return
    }
    const current = get().schema.properties
    const next: Schema = { properties: current.filter((p) => p.name !== name) }
    const saved = await window.api.schema.write(next)
    set({ schema: saved })
  }
}))

/** Merge base + global + optional database schema. Base wins; database overrides global by name. */
export function effectiveProperties(global: Schema, db?: Schema): PropertyDef[] {
  const baseNames = new Set(BASE_PROPERTIES.map((p) => p.name))
  const byName = new Map<string, PropertyDef>()
  for (const p of global.properties) {
    if (baseNames.has(p.name)) continue
    byName.set(p.name, p)
  }
  if (db) {
    for (const p of db.properties) {
      if (baseNames.has(p.name)) continue
      byName.set(p.name, p)
    }
  }
  return [...BASE_PROPERTIES, ...byName.values()]
}

/** Cheap type inference for an "unknown" frontmatter value — used by the Add prompt. */
export function inferType(value: unknown): PropertyType {
  if (typeof value === 'boolean') return 'checkbox'
  if (typeof value === 'number') return 'number'
  if (Array.isArray(value)) return 'multiselect'
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) return 'url'
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return 'datetime'
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date'
  }
  return 'string'
}
