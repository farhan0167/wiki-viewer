import { promises as fs } from 'fs'
import { existsSync } from 'fs'
import { join } from 'path'
import type { ViewDefinition, ViewKind, ViewScope } from '@shared/types'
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
    coverProperty: typeof o.coverProperty === 'string' ? o.coverProperty : undefined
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
  try {
    const raw = await fs.readFile(path, 'utf8')
    const o = JSON.parse(raw) as { kind?: unknown }
    if (o.kind === 'board' || o.kind === 'list' || o.kind === 'gallery') return o.kind
  } catch {
    /* fall through */
  }
  return 'table'
}
