import type {
  FilterOp,
  IndexedDocument,
  ViewDefinition,
  ViewFilter,
  ViewSort
} from '@shared/types'

/** Safely stringify / coerce a frontmatter value for comparisons. */
function asString(v: unknown): string {
  if (v == null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.join(', ')
  try {
    return JSON.stringify(v)
  } catch {
    return ''
  }
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    if (!Number.isNaN(n)) return n
  }
  return null
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v == null ? [] : [v]
}

function isEmpty(v: unknown): boolean {
  if (v == null) return true
  if (typeof v === 'string') return v.trim() === ''
  if (Array.isArray(v)) return v.length === 0
  return false
}

export function matchFilter(doc: IndexedDocument, f: ViewFilter): boolean {
  const actual = doc.frontmatter[f.property]
  const expected = f.value
  switch (f.op as FilterOp) {
    case 'eq':
      return asString(actual) === asString(expected)
    case 'neq':
      return asString(actual) !== asString(expected)
    case 'contains':
      return asString(actual).toLowerCase().includes(asString(expected).toLowerCase())
    case 'not-contains':
      return !asString(actual).toLowerCase().includes(asString(expected).toLowerCase())
    case 'has':
      return asArray(actual).some((x) => asString(x) === asString(expected))
    case 'not-has':
      return !asArray(actual).some((x) => asString(x) === asString(expected))
    case 'gt': {
      const a = asNumber(actual)
      const b = asNumber(expected)
      if (a != null && b != null) return a > b
      return asString(actual) > asString(expected)
    }
    case 'lt': {
      const a = asNumber(actual)
      const b = asNumber(expected)
      if (a != null && b != null) return a < b
      return asString(actual) < asString(expected)
    }
    case 'gte': {
      const a = asNumber(actual)
      const b = asNumber(expected)
      if (a != null && b != null) return a >= b
      return asString(actual) >= asString(expected)
    }
    case 'lte': {
      const a = asNumber(actual)
      const b = asNumber(expected)
      if (a != null && b != null) return a <= b
      return asString(actual) <= asString(expected)
    }
    case 'empty':
      return isEmpty(actual)
    case 'not-empty':
      return !isEmpty(actual)
  }
}

function cmp(a: IndexedDocument, b: IndexedDocument, sort: ViewSort): number {
  const va = a.frontmatter[sort.property]
  const vb = b.frontmatter[sort.property]
  const na = asNumber(va)
  const nb = asNumber(vb)
  let result: number
  if (na != null && nb != null) result = na - nb
  else result = asString(va).localeCompare(asString(vb), undefined, { sensitivity: 'base' })
  return sort.direction === 'desc' ? -result : result
}

export function runQuery(
  docs: IndexedDocument[],
  def: ViewDefinition
): IndexedDocument[] {
  let rows = docs.slice()

  // Scope: folder prefix
  const scopeFolder = def.scope?.folder?.replace(/^\/+|\/+$/g, '') ?? ''
  if (scopeFolder) {
    rows = rows.filter((d) => d.relPath === scopeFolder || d.relPath.startsWith(scopeFolder + '/'))
  }
  // Scope: required tags
  const requiredTags = def.scope?.tags ?? []
  if (requiredTags.length > 0) {
    rows = rows.filter((d) => {
      const tags = asArray(d.frontmatter.tags).map(asString)
      return requiredTags.every((t) => tags.includes(t))
    })
  }

  // Filters
  for (const f of def.filters ?? []) {
    rows = rows.filter((d) => matchFilter(d, f))
  }

  // Sort
  const sorts = def.sort ?? []
  if (sorts.length > 0) {
    rows.sort((a, b) => {
      for (const s of sorts) {
        const c = cmp(a, b, s)
        if (c !== 0) return c
      }
      return 0
    })
  } else {
    // Default: updated desc, fallback name asc
    rows.sort((a, b) => {
      const ua = asString(a.frontmatter.updated)
      const ub = asString(b.frontmatter.updated)
      if (ua !== ub) return ub.localeCompare(ua)
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })
  }

  return rows
}

/** Group rows by a frontmatter property. Missing values land in the "" bucket. */
export function groupBy(
  rows: IndexedDocument[],
  property: string
): { key: string; rows: IndexedDocument[] }[] {
  const map = new Map<string, IndexedDocument[]>()
  for (const row of rows) {
    const v = row.frontmatter[property]
    const keys = Array.isArray(v) ? (v.length ? v.map(asString) : ['']) : [asString(v)]
    for (const k of keys) {
      const arr = map.get(k) ?? []
      arr.push(row)
      map.set(k, arr)
    }
  }
  return [...map.entries()].map(([key, rows]) => ({ key, rows }))
}

export { asString, asArray, asNumber }
