import type { IndexedDocument } from '@shared/types'
import { dirname } from './path'

/** Matches `![[target]]` — target is any run of chars except `]` and newlines. */
const EMBED_RE = /!\[\[([^\]\n]+)\]\]/g

export interface TranscludeTarget {
  /** Original text between the brackets. */
  raw: string
  /** Absolute path of the resolved document, or null if not found. */
  absPath: string | null
}

/** Resolve a `![[target]]` string to an absolute markdown path.
 *  Rules: strip `.md`; try relative to current doc first, then first match in the index. */
export function resolveEmbedTarget(
  target: string,
  currentDocDir: string,
  docs: IndexedDocument[]
): string | null {
  const cleaned = target.trim().replace(/\.md$/i, '')
  if (!cleaned) return null

  // 1. Relative-to-current: treat as path segment(s) off the current doc's dir.
  const relCandidate = posixJoin(currentDocDir, cleaned + '.md')
  const relHit = docs.find((d) => d.path === relCandidate)
  if (relHit) return relHit.path

  // 2. Relative-to-current path without extension match (bundle dirs etc).
  const bundleCandidate = posixJoin(currentDocDir, cleaned, 'index.md')
  const bundleHit = docs.find((d) => d.path === bundleCandidate)
  if (bundleHit) return bundleHit.path

  // 3. Workspace-wide: match by name (basename minus .md), then by relPath endsWith.
  const lower = cleaned.toLowerCase()
  const byName = docs.find((d) => d.name.toLowerCase() === lower)
  if (byName) return byName.path
  const byRel = docs.find((d) => d.relPath.toLowerCase().endsWith('/' + lower + '.md'))
  if (byRel) return byRel.path

  return null
}

function posixJoin(base: string, ...parts: string[]): string {
  const all = [base, ...parts].join('/').replace(/\\/g, '/')
  const segs = all.split('/')
  const out: string[] = []
  for (const s of segs) {
    if (s === '' || s === '.') {
      // preserve leading slash by keeping first empty
      if (out.length === 0 && s === '') out.push('')
      continue
    }
    if (s === '..') out.pop()
    else out.push(s)
  }
  return out.join('/')
}

export interface EmbedExtract {
  /** Body with `![[...]]` replaced by sentinels. */
  body: string
  /** One entry per sentinel. */
  embeds: {
    id: string
    raw: string
    absPath: string | null
  }[]
}

export const EMBED_SENTINEL_RE = /%%WIKIVIEW-EMBED:(wv-embed-\d+)%%/g

/**
 * Scan body for `![[target]]` syntax and replace each with a sentinel so the
 * markdown pipeline leaves it alone. Sentinels are later swapped for real
 * placeholder divs after rendering.
 */
export function extractEmbeds(
  body: string,
  docPath: string,
  docs: IndexedDocument[]
): EmbedExtract {
  const embeds: EmbedExtract['embeds'] = []
  let i = 0
  const docDir = dirname(docPath)
  const next = body.replace(EMBED_RE, (_m, raw: string) => {
    const id = `wv-embed-${i++}`
    const absPath = resolveEmbedTarget(raw, docDir, docs)
    embeds.push({ id, raw: raw.trim(), absPath })
    return `\n\n%%WIKIVIEW-EMBED:${id}%%\n\n`
  })
  return { body: next, embeds }
}

export { dirname }
