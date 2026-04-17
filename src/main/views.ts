import { promises as fs } from 'fs'
import { existsSync } from 'fs'
import { join } from 'path'
import type { PropertyDef, Schema, ViewDefinition, ViewKind, ViewScope } from '@shared/types'
import { assertInsideRoot } from './workspace'

/** The canonical marker filename for a database directory. */
export const VIEW_FILE_NAME = '.wvdb.json'

const DEFAULT_TABLE: ViewDefinition = {
  kind: 'table',
  properties: ['title', 'tags', 'updated']
}
const DEFAULT_BOARD: ViewDefinition = {
  kind: 'board',
  groupBy: 'status',
  properties: ['title', 'tags']
}
const DEFAULT_LIST: ViewDefinition = {
  kind: 'list',
  properties: ['title', 'updated']
}
const DEFAULT_GALLERY: ViewDefinition = {
  kind: 'gallery',
  properties: ['title']
}

export function defaultFor(kind: ViewKind): ViewDefinition {
  switch (kind) {
    case 'table':
      return { ...DEFAULT_TABLE }
    case 'board':
      return { ...DEFAULT_BOARD }
    case 'list':
      return { ...DEFAULT_LIST }
    case 'gallery':
      return { ...DEFAULT_GALLERY }
  }
}

function normalizeScope(input: unknown): ViewScope | undefined {
  if (!input || typeof input !== 'object') return undefined
  const o = input as Partial<ViewScope>
  const out: ViewScope = {}
  if (typeof o.recursive === 'boolean') out.recursive = o.recursive
  if (Array.isArray(o.tags)) out.tags = o.tags.filter((t): t is string => typeof t === 'string')
  return Object.keys(out).length > 0 ? out : undefined
}

const PROPERTY_TYPES = new Set([
  'string',
  'number',
  'date',
  'datetime',
  'checkbox',
  'select',
  'multiselect',
  'url'
])

function normalizePropertyDef(v: unknown): PropertyDef | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.name !== 'string' || typeof o.type !== 'string') return null
  if (!PROPERTY_TYPES.has(o.type)) return null
  const out: PropertyDef = { name: o.name, type: o.type as PropertyDef['type'] }
  if (Array.isArray(o.options)) {
    out.options = o.options.filter((s): s is string => typeof s === 'string')
  }
  if (o.hidden === true) out.hidden = true
  return out
}

function normalizeColumnWidths(input: unknown): Record<string, number> | undefined {
  if (!input || typeof input !== 'object') return undefined
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === 'number' && isFinite(v) && v >= 40) {
      out[k] = Math.round(v)
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeSchema(input: unknown): Schema | undefined {
  if (!input || typeof input !== 'object') return undefined
  const props = (input as { properties?: unknown }).properties
  if (!Array.isArray(props)) return undefined
  const cleaned = props.map(normalizePropertyDef).filter((p): p is PropertyDef => p !== null)
  return cleaned.length > 0 ? { properties: cleaned } : undefined
}

function normalize(input: unknown): ViewDefinition {
  const o = (input ?? {}) as Partial<ViewDefinition>
  const kind: ViewKind =
    o.kind === 'board' || o.kind === 'list' || o.kind === 'gallery' ? o.kind : 'table'
  return {
    kind,
    title: typeof o.title === 'string' ? o.title : undefined,
    scope: normalizeScope(o.scope),
    properties: Array.isArray(o.properties)
      ? o.properties.filter((p): p is string => typeof p === 'string')
      : undefined,
    filters: Array.isArray(o.filters) ? o.filters : undefined,
    sort: Array.isArray(o.sort) ? o.sort : undefined,
    groupBy: typeof o.groupBy === 'string' ? o.groupBy : undefined,
    coverProperty: typeof o.coverProperty === 'string' ? o.coverProperty : undefined,
    schema: normalizeSchema(o.schema),
    columnWidths: normalizeColumnWidths(o.columnWidths)
  }
}

export async function readView(root: string, path: string): Promise<ViewDefinition> {
  assertInsideRoot(root, path)
  const raw = await fs.readFile(path, 'utf8')
  return normalize(JSON.parse(raw))
}

export async function writeView(
  root: string,
  path: string,
  def: ViewDefinition
): Promise<ViewDefinition> {
  assertInsideRoot(root, path)
  const clean = normalize(def)
  await fs.writeFile(path, JSON.stringify(clean, null, 2), 'utf8')
  return clean
}

/** Write a fresh `.wvdb.json` into `dir` with a default definition. */
export async function writeDefaultViewInto(
  root: string,
  dir: string,
  kind: ViewKind = 'table',
  title?: string
): Promise<string> {
  assertInsideRoot(root, dir)
  const target = join(dir, VIEW_FILE_NAME)
  assertInsideRoot(root, target)
  if (existsSync(target)) throw new Error(`${VIEW_FILE_NAME} already exists in ${dir}`)
  const def = defaultFor(kind)
  if (title) def.title = title
  await fs.writeFile(target, JSON.stringify(def, null, 2), 'utf8')
  return target
}

export function isViewFile(name: string): boolean {
  return name.toLowerCase() === VIEW_FILE_NAME
}

/** Peek a `.wvdb.json` file for its ViewKind, returning 'table' on failure. */
export async function peekViewKind(path: string): Promise<ViewKind> {
  return (await peekViewMeta(path)).kind
}

/** Peek a `.wvdb.json` for the fields needed to build a `DatabaseEntry`. */
export async function peekViewMeta(
  path: string
): Promise<{ kind: ViewKind; schema?: Schema }> {
  try {
    const raw = await fs.readFile(path, 'utf8')
    const o = JSON.parse(raw) as { kind?: unknown; schema?: unknown }
    const kind: ViewKind =
      o.kind === 'board' || o.kind === 'list' || o.kind === 'gallery' ? o.kind : 'table'
    return { kind, schema: normalizeSchema(o.schema) }
  } catch {
    return { kind: 'table' }
  }
}
