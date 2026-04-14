import { promises as fs } from 'fs'
import { existsSync } from 'fs'
import { join } from 'path'
import type { ViewDefinition, ViewKind } from '@shared/types'
import { assertInsideRoot } from './workspace'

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

function normalize(input: unknown): ViewDefinition {
  const o = (input ?? {}) as Partial<ViewDefinition>
  const kind: ViewKind =
    o.kind === 'board' || o.kind === 'list' || o.kind === 'gallery' ? o.kind : 'table'
  return {
    kind,
    title: typeof o.title === 'string' ? o.title : undefined,
    scope: o.scope,
    properties: Array.isArray(o.properties) ? o.properties.filter((p) => typeof p === 'string') : undefined,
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

export async function createView(
  root: string,
  parentDir: string,
  name: string,
  kind: ViewKind
): Promise<{ path: string }> {
  assertInsideRoot(root, parentDir)
  if (!name || /[\\/]/.test(name) || name === '.' || name === '..') {
    throw new Error('Invalid name')
  }
  const fileName = name.toLowerCase().endsWith('.wvdb.json') ? name : `${name}.wvdb.json`
  const target = join(parentDir, fileName)
  assertInsideRoot(root, target)
  if (existsSync(target)) throw new Error(`${fileName} already exists`)
  await fs.mkdir(parentDir, { recursive: true })
  const def = defaultFor(kind)
  def.title = name.replace(/\.wvdb\.json$/i, '')
  await fs.writeFile(target, JSON.stringify(def, null, 2), 'utf8')
  return { path: target }
}

export function isViewFile(name: string): boolean {
  return name.toLowerCase().endsWith('.wvdb.json')
}

/** Peek a .wvdb.json file for its ViewKind, returning 'table' on failure. */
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
