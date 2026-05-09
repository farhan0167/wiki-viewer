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
  // js-yaml decodes unquoted ISO timestamps to Date objects — emit ISO string.
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString()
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

export interface QueryOptions {
  /**
   * Workspace-relative POSIX path of the directory the view is anchored to.
   * For databases, this is the database directory. For embedded views, the
   * host markdown file's directory. Empty/undefined = whole workspace.
   */
  scopeRoot?: string
  /**
   * Workspace-relative POSIX paths of every bundle directory. When provided,
   * the query refuses to cross a bundle boundary on the way down from the
   * scope root: docs inside a bundle that lies strictly between scopeRoot and
   * the doc are dropped, except the bundle's own index. A query rooted inside
   * a bundle is unaffected by that bundle (it only respects bundles deeper
   * than its own root). Omit to disable bundle-aware filtering.
   */
  bundles?: ReadonlySet<string>
}

function normalizeScopeRoot(scopeRoot: string | undefined): string {
  if (!scopeRoot) return ''
  return scopeRoot.replace(/^\/+|\/+$/g, '')
}

/** True when `inner` is a strict descendant of `outer` (both POSIX, no trailing slash). */
function isStrictDescendant(inner: string, outer: string): boolean {
  if (outer === '') return inner !== ''
  return inner.startsWith(outer + '/')
}

/**
 * A bundle stops a query at its boundary when it sits strictly between the
 * scope root and the doc. A doc inside such a bundle is allowed only if it is
 * that bundle's index (one segment past the bundle root, isBundleIndex true).
 *
 * If multiple bundles are nested between scopeRoot and the doc, the outermost
 * one wins — the query never crosses that boundary, so deeper bundles never
 * matter.
 */
function isAllowedAcrossBundles(
  doc: IndexedDocument,
  scopeRoot: string,
  bundles: ReadonlySet<string>
): boolean {
  // Find the outermost bundle B with: scopeRoot ⊏ B ⊏ doc.relPath (strict).
  let outermost: string | null = null
  for (const b of bundles) {
    if (!isStrictDescendant(b, scopeRoot)) continue
    if (!isStrictDescendant(doc.relPath, b)) continue
    if (outermost == null || b.length < outermost.length) outermost = b
  }
  if (outermost == null) return true
  // Allow only the bundle's own index doc (direct child, role=index).
  const slash = doc.relPath.indexOf('/', outermost.length + 1)
  const isDirectChild = slash === -1
  return isDirectChild && doc.isBundleIndex
}

/** Apply scope (directory + recursive flag + tags) to filter the candidate docs. */
export function applyScope(
  docs: IndexedDocument[],
  def: ViewDefinition,
  opts: QueryOptions = {}
): IndexedDocument[] {
  const scopeRoot = normalizeScopeRoot(opts.scopeRoot)
  const recursive = def.scope?.recursive ?? true
  let rows = docs

  if (scopeRoot) {
    const prefix = scopeRoot + '/'
    rows = rows.filter((d) => {
      if (!d.relPath.startsWith(prefix) && d.relPath !== scopeRoot) return false
      if (!recursive) {
        // Only direct children of scopeRoot: one more segment after the prefix.
        const rest = d.relPath.slice(prefix.length)
        return rest.length > 0 && !rest.includes('/')
      }
      return true
    })
  } else if (!recursive) {
    // Whole workspace, shallow: top-level files only (no '/').
    rows = rows.filter((d) => !d.relPath.includes('/'))
  }

  if (opts.bundles && opts.bundles.size > 0) {
    rows = rows.filter((d) => isAllowedAcrossBundles(d, scopeRoot, opts.bundles!))
  }

  const requiredTags = def.scope?.tags ?? []
  if (requiredTags.length > 0) {
    rows = rows.filter((d) => {
      const tags = asArray(d.frontmatter.tags).map(asString)
      return requiredTags.every((t) => tags.includes(t))
    })
  }

  return rows
}

export function runQuery(
  docs: IndexedDocument[],
  def: ViewDefinition,
  opts: QueryOptions = {}
): IndexedDocument[] {
  let rows = applyScope(docs, def, opts)

  // Filters
  for (const f of def.filters ?? []) {
    rows = rows.filter((d) => matchFilter(d, f))
  }

  // Sort
  const sorts = def.sort ?? []
  if (sorts.length > 0) {
    rows = rows.slice().sort((a, b) => {
      for (const s of sorts) {
        const c = cmp(a, b, s)
        if (c !== 0) return c
      }
      return 0
    })
  } else {
    rows = rows.slice().sort((a, b) => {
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
