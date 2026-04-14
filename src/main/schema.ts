import { promises as fs } from 'fs'
import { join } from 'path'
import type { PropertyDef, Schema } from '@shared/types'

const SCHEMA_REL = '.wikiview/schema.json'

function schemaPath(root: string): string {
  return join(root, SCHEMA_REL)
}

function isPropertyDef(v: unknown): v is PropertyDef {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return typeof o.name === 'string' && typeof o.type === 'string'
}

export async function readSchema(root: string): Promise<Schema> {
  try {
    const raw = await fs.readFile(schemaPath(root), 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object') {
      const props = (parsed as { properties?: unknown }).properties
      if (Array.isArray(props)) {
        return { properties: props.filter(isPropertyDef) }
      }
    }
    return { properties: [] }
  } catch {
    return { properties: [] }
  }
}

export async function writeSchema(root: string, schema: Schema): Promise<Schema> {
  const clean: Schema = {
    properties: schema.properties.filter(isPropertyDef).map((p) => ({
      name: p.name,
      type: p.type,
      ...(p.options ? { options: p.options } : {}),
      ...(p.hidden ? { hidden: true } : {})
    }))
  }
  await fs.mkdir(join(root, '.wikiview'), { recursive: true })
  await fs.writeFile(schemaPath(root), JSON.stringify(clean, null, 2), 'utf8')
  return clean
}
