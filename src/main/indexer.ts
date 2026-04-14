import { promises as fs } from 'fs'
import { join, relative, resolve, basename, dirname, isAbsolute } from 'path'
import matter from 'gray-matter'
import type { BrowserWindow } from 'electron'
import {
  BUNDLE_INDEX_ROLE,
  getWikiviewRole,
  IpcChannels,
  type BrokenLink,
  type DocumentLinks,
  type IndexChangeEvent,
  type IndexSnapshot,
  type IndexedDocument,
  type LinkChangeEvent,
  type LinkRef,
  type LinkSnapshot
} from '@shared/types'
import { toPosix } from '@shared/path'

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.wikiview', '.DS_Store'])
const CACHE_DIR = '.wikiview'
const CACHE_FILE = 'link-cache.json'
const CACHE_VERSION = 1

interface CachedEntry {
  mtimeMs: number
  outgoing: LinkRef[]
}

interface DiskCache {
  version: number
  entries: Record<string, CachedEntry>
}

interface WorkspaceIndex {
  root: string
  docs: Map<string, IndexedDocument>
  outgoing: Map<string, LinkRef[]>
  /** Derived from `outgoing` — rebuilt on full build, patched incrementally. */
  incoming: Map<string, Set<string>>
  broken: Map<string, BrokenLink[]>
  /** mtime-keyed parse cache for link extraction. */
  linkCache: Map<string, CachedEntry>
  /** Whether the in-memory cache differs from disk. */
  cacheDirty: boolean
}

const indices = new Map<string, WorkspaceIndex>()

// ───────────────────────── Link extraction ─────────────────────────

function isExternalHref(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href)
}

/**
 * Resolve a markdown link href to an absolute `.md` path inside `root`.
 * Returns null for external, anchor-only, asset, out-of-root, or self-links.
 */
function resolveLinkTarget(
  root: string,
  sourceAbsPath: string,
  href: string
): { target: string; fragment?: string } | null {
  if (!href) return null
  if (isExternalHref(href)) return null
  if (href.startsWith('#')) return null

  let decoded: string
  try {
    decoded = decodeURI(href)
  } catch {
    decoded = href
  }

  const hashIdx = decoded.indexOf('#')
  const queryIdx = decoded.indexOf('?')
  const cutIdx =
    hashIdx >= 0 && queryIdx >= 0
      ? Math.min(hashIdx, queryIdx)
      : hashIdx >= 0
        ? hashIdx
        : queryIdx
  const pathPart = cutIdx >= 0 ? decoded.slice(0, cutIdx) : decoded
  const fragment =
    hashIdx >= 0 ? decoded.slice(hashIdx + 1).split('?')[0] : undefined
  if (!pathPart) return null

  const base = pathPart.startsWith('/') ? root : dirname(sourceAbsPath)
  const rel = pathPart.startsWith('/') ? pathPart.slice(1) : pathPart
  const absPath = toPosix(resolve(base, rel))

  if (!absPath.toLowerCase().endsWith('.md')) return null
  if (absPath === sourceAbsPath) return null

  const rootResolved = toPosix(resolve(root))
  const relFromRoot = relative(rootResolved, absPath)
  if (relFromRoot.startsWith('..') || isAbsolute(relFromRoot)) return null

  return fragment ? { target: absPath, fragment } : { target: absPath }
}

/**
 * Strip fenced code blocks and inline code before regex-matching so we don't
 * pick up links inside code samples. Returns the body with those regions
 * blanked out (same length, newlines preserved to keep positions sane).
 */
function stripCode(body: string): string {
  return body
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/~~~[\s\S]*?~~~/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length))
}

// Match markdown inline links: [text](url). Skips image links (leading `!`)
// via the negative lookbehind. URL is everything up to the next unescaped `)`.
const LINK_RE = /(?<!\!)\[(?:[^\]]*)\]\(([^)\s]+?)(?:\s+"[^"]*")?\)/g

function extractLinksFromBody(
  root: string,
  sourceAbsPath: string,
  body: string
): LinkRef[] {
  const stripped = stripCode(body)
  const out: LinkRef[] = []
  const seen = new Set<string>()
  let m: RegExpExecArray | null
  LINK_RE.lastIndex = 0
  while ((m = LINK_RE.exec(stripped)) !== null) {
    const url = m[1]
    if (typeof url !== 'string') continue
    const resolved = resolveLinkTarget(root, sourceAbsPath, url)
    if (!resolved) continue
    const key = `${resolved.target}#${resolved.fragment ?? ''}|${url}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      target: resolved.target,
      rawHref: url,
      ...(resolved.fragment ? { fragment: resolved.fragment } : {})
    })
  }
  return out
}

// ───────────────────────── Disk cache ─────────────────────────

function cachePath(root: string): string {
  return join(resolve(root), CACHE_DIR, CACHE_FILE)
}

async function loadCache(root: string): Promise<Map<string, CachedEntry>> {
  try {
    const raw = await fs.readFile(cachePath(root), 'utf8')
    const parsed = JSON.parse(raw) as DiskCache
    if (parsed.version !== CACHE_VERSION || !parsed.entries) return new Map()
    return new Map(Object.entries(parsed.entries))
  } catch {
    return new Map()
  }
}

async function saveCache(idx: WorkspaceIndex): Promise<void> {
  if (!idx.cacheDirty) return
  const entries: Record<string, CachedEntry> = {}
  for (const [path, entry] of idx.linkCache) entries[path] = entry
  const payload: DiskCache = { version: CACHE_VERSION, entries }
  const dir = join(idx.root, CACHE_DIR)
  try {
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(
      join(dir, CACHE_FILE),
      JSON.stringify(payload),
      'utf8'
    )
    idx.cacheDirty = false
  } catch (err) {
    console.error('[indexer] failed to persist link cache:', err)
  }
}

// ───────────────────────── Parsing ─────────────────────────

interface ParsedDoc {
  doc: IndexedDocument
  outgoing: LinkRef[]
}

async function readOne(
  root: string,
  absPath: string,
  cache: Map<string, CachedEntry>
): Promise<ParsedDoc | null> {
  try {
    const stat = await fs.stat(absPath)
    const raw = await fs.readFile(absPath, 'utf8')
    const parsed = matter(raw)
    const fm = (parsed.data ?? {}) as Record<string, unknown>
    const file = basename(absPath)
    const isBundleIndex = getWikiviewRole(fm) === BUNDLE_INDEX_ROLE
    const name = isBundleIndex
      ? basename(dirname(absPath))
      : file.endsWith('.md')
        ? file.slice(0, -3)
        : file
    const posixPath = toPosix(absPath)
    const doc: IndexedDocument = {
      path: posixPath,
      relPath: toPosix(relative(root, absPath)),
      name,
      isBundleIndex,
      frontmatter: fm,
      mtimeMs: stat.mtimeMs
    }

    const cached = cache.get(posixPath)
    let outgoing: LinkRef[]
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      outgoing = cached.outgoing
    } else {
      try {
        outgoing = extractLinksFromBody(root, posixPath, parsed.content)
      } catch (err) {
        console.error('[indexer] link extraction failed for', absPath, err)
        outgoing = []
      }
    }
    return { doc, outgoing }
  } catch (err) {
    console.error('[indexer] readOne failed for', absPath, err)
    return null
  }
}

async function walkMarkdown(root: string, dir: string, out: string[]): Promise<void> {
  let dirents: import('fs').Dirent[]
  try {
    dirents = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const d of dirents) {
    if (d.name.startsWith('.')) continue
    if (IGNORED_DIRS.has(d.name)) continue
    const abs = join(dir, d.name)
    if (d.isDirectory()) {
      await walkMarkdown(root, abs, out)
    } else if (d.isFile() && d.name.toLowerCase().endsWith('.md')) {
      out.push(abs)
    }
  }
}

// ───────────────────────── Link bookkeeping ─────────────────────────

function computeBroken(
  outgoing: LinkRef[],
  docs: Map<string, IndexedDocument>
): BrokenLink[] {
  const broken: BrokenLink[] = []
  for (const link of outgoing) {
    if (!docs.has(link.target)) {
      broken.push({ rawHref: link.rawHref, resolvedAttempt: link.target })
    }
  }
  return broken
}

function addIncoming(
  incoming: Map<string, Set<string>>,
  source: string,
  target: string
): void {
  let set = incoming.get(target)
  if (!set) {
    set = new Set()
    incoming.set(target, set)
  }
  set.add(source)
}

function removeIncoming(
  incoming: Map<string, Set<string>>,
  source: string,
  target: string
): void {
  const set = incoming.get(target)
  if (!set) return
  set.delete(source)
  if (set.size === 0) incoming.delete(target)
}

function incomingToArray(
  incoming: Map<string, Set<string>>
): Array<{ target: string; sources: string[] }> {
  const out: Array<{ target: string; sources: string[] }> = []
  for (const [target, sources] of incoming) {
    out.push({ target, sources: [...sources] })
  }
  return out
}

function toDocumentLinks(
  path: string,
  outgoing: LinkRef[],
  broken: BrokenLink[]
): DocumentLinks {
  return { path, outgoing, broken }
}

// ───────────────────────── Public API ─────────────────────────

export async function buildIndex(root: string): Promise<void> {
  const absRoot = toPosix(resolve(root))
  const files: string[] = []
  await walkMarkdown(absRoot, absRoot, files)
  const cache = await loadCache(absRoot)
  const docs = new Map<string, IndexedDocument>()
  const outgoingMap = new Map<string, LinkRef[]>()
  const newCache = new Map<string, CachedEntry>()

  const rows = await Promise.all(files.map((f) => readOne(absRoot, f, cache)))
  for (const r of rows) {
    if (!r) continue
    docs.set(r.doc.path, r.doc)
    outgoingMap.set(r.doc.path, r.outgoing)
    newCache.set(r.doc.path, { mtimeMs: r.doc.mtimeMs, outgoing: r.outgoing })
  }

  // Invert outgoing → incoming.
  const incoming = new Map<string, Set<string>>()
  for (const [source, links] of outgoingMap) {
    for (const link of links) addIncoming(incoming, source, link.target)
  }

  // Compute broken per source, now that the full doc set is known.
  const brokenMap = new Map<string, BrokenLink[]>()
  for (const [source, links] of outgoingMap) {
    const broken = computeBroken(links, docs)
    if (broken.length > 0) brokenMap.set(source, broken)
  }

  const idx: WorkspaceIndex = {
    root: absRoot,
    docs,
    outgoing: outgoingMap,
    incoming,
    broken: brokenMap,
    linkCache: newCache,
    cacheDirty: cache.size !== newCache.size || !mapsSameByMtime(cache, newCache)
  }
  indices.set(absRoot, idx)
  void saveCache(idx)
}

function mapsSameByMtime(
  a: Map<string, CachedEntry>,
  b: Map<string, CachedEntry>
): boolean {
  if (a.size !== b.size) return false
  for (const [k, v] of a) {
    const other = b.get(k)
    if (!other || other.mtimeMs !== v.mtimeMs) return false
  }
  return true
}

export function getSnapshot(root: string): IndexSnapshot {
  const idx = indices.get(toPosix(resolve(root)))
  if (!idx) return { root: toPosix(resolve(root)), documents: [] }
  return { root: idx.root, documents: [...idx.docs.values()] }
}

export function getLinkSnapshot(root: string): LinkSnapshot {
  const idx = indices.get(toPosix(resolve(root)))
  if (!idx) return { root: toPosix(resolve(root)), outgoing: [] }
  const out: DocumentLinks[] = []
  for (const [path, outgoing] of idx.outgoing) {
    out.push(toDocumentLinks(path, outgoing, idx.broken.get(path) ?? []))
  }
  return { root: idx.root, outgoing: out }
}

export function clearIndex(root: string): void {
  indices.delete(toPosix(resolve(root)))
}

/** Apply filesystem changes to the index, recompute affected links, and broadcast. */
export async function applyChanges(
  root: string,
  window: BrowserWindow | null,
  changes: { path: string; removed: boolean }[]
): Promise<void> {
  const absRoot = toPosix(resolve(root))
  const idx = indices.get(absRoot)
  if (!idx) return

  const mdChanges = changes
    .filter((c) => c.path.toLowerCase().endsWith('.md'))
    .map((c) => ({ path: toPosix(c.path), removed: c.removed }))
  if (mdChanges.length === 0) return

  const affectedTargets = new Set<string>()
  const updatedSources = new Map<string, DocumentLinks>()
  const removedSources: string[] = []

  for (const c of mdChanges) {
    const prevOutgoing = idx.outgoing.get(c.path)
    if (prevOutgoing) {
      for (const link of prevOutgoing) {
        removeIncoming(idx.incoming, c.path, link.target)
        affectedTargets.add(link.target)
      }
    }

    if (c.removed) {
      if (idx.docs.delete(c.path)) {
        idx.outgoing.delete(c.path)
        idx.broken.delete(c.path)
        idx.linkCache.delete(c.path)
        idx.cacheDirty = true
        removedSources.push(c.path)
        // Removing a doc may invalidate inbound links from other docs.
        affectedTargets.add(c.path)
      }
      continue
    }

    const parsed = await readOne(absRoot, c.path, idx.linkCache)
    if (!parsed) continue
    idx.docs.set(parsed.doc.path, parsed.doc)
    idx.outgoing.set(parsed.doc.path, parsed.outgoing)
    idx.linkCache.set(parsed.doc.path, {
      mtimeMs: parsed.doc.mtimeMs,
      outgoing: parsed.outgoing
    })
    idx.cacheDirty = true
    for (const link of parsed.outgoing) {
      addIncoming(idx.incoming, parsed.doc.path, link.target)
      affectedTargets.add(link.target)
    }
    // Adding/updating a doc may turn prior broken inbound links into valid ones.
    affectedTargets.add(parsed.doc.path)
    const broken = computeBroken(parsed.outgoing, idx.docs)
    if (broken.length > 0) idx.broken.set(parsed.doc.path, broken)
    else idx.broken.delete(parsed.doc.path)
    updatedSources.set(
      parsed.doc.path,
      toDocumentLinks(parsed.doc.path, parsed.outgoing, broken)
    )
  }

  // Any doc that links to an affected target must have its broken list recomputed.
  for (const target of affectedTargets) {
    const sources = idx.incoming.get(target)
    if (!sources) continue
    for (const source of sources) {
      if (updatedSources.has(source)) continue
      const outgoing = idx.outgoing.get(source) ?? []
      const broken = computeBroken(outgoing, idx.docs)
      if (broken.length > 0) idx.broken.set(source, broken)
      else idx.broken.delete(source)
      updatedSources.set(source, toDocumentLinks(source, outgoing, broken))
    }
  }

  if (window && !window.isDestroyed()) {
    const docEvent: IndexChangeEvent = {
      root: absRoot,
      documents: [...idx.docs.values()]
    }
    window.webContents.send(IpcChannels.indexChanged, docEvent)

    const linkEvent: LinkChangeEvent = {
      root: absRoot,
      updated: [...updatedSources.values()],
      removed: removedSources,
      incoming: incomingToArray(idx.incoming)
    }
    window.webContents.send(IpcChannels.linksChanged, linkEvent)
  }

  void saveCache(idx)
}
