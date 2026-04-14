import { create } from 'zustand'
import { BASE_PROPERTIES, type PropertyDef, type PropertyType, type Schema } from '@shared/types'

interface SchemaState {
  schema: Schema
  loaded: boolean
  load(): Promise<void>
  addProperty(def: PropertyDef): Promise<void>
  updateProperty(name: string, patch: Partial<PropertyDef>): Promise<void>
  removeProperty(name: string): Promise<void>
}

export const useSchemaStore = create<SchemaState>((set, get) => ({
  schema: { properties: [] },
  loaded: false,

  load: async () => {
    const schema = await window.api.schema.read()
    set({ schema, loaded: true })
  },

  addProperty: async (def) => {
    const current = get().schema.properties
    if (current.some((p) => p.name === def.name)) return
    if (BASE_PROPERTIES.some((p) => p.name === def.name)) return
    const next: Schema = { properties: [...current, def] }
    const saved = await window.api.schema.write(next)
    set({ schema: saved })
  },

  updateProperty: async (name, patch) => {
    const current = get().schema.properties
    const next: Schema = {
      properties: current.map((p) => (p.name === name ? { ...p, ...patch } : p))
    }
    const saved = await window.api.schema.write(next)
    set({ schema: saved })
  },

  removeProperty: async (name) => {
    const current = get().schema.properties
    const next: Schema = { properties: current.filter((p) => p.name !== name) }
    const saved = await window.api.schema.write(next)
    set({ schema: saved })
  }
}))

/** Merge base + user schema, de-duplicating by name (base wins). */
export function effectiveProperties(schema: Schema): PropertyDef[] {
  const baseNames = new Set(BASE_PROPERTIES.map((p) => p.name))
  return [...BASE_PROPERTIES, ...schema.properties.filter((p) => !baseNames.has(p.name))]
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
