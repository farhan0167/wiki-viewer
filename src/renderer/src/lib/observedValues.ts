import { useMemo } from 'react'
import { useIndexStore } from '@renderer/stores/index'

/**
 * Collect every distinct string value observed under `propertyName` across the index.
 * Enables Notion-style option discovery from actual data, even when the schema
 * hasn't declared explicit `options`.
 */
export function useObservedValues(propertyName: string): string[] {
  const documents = useIndexStore((s) => s.documents)
  return useMemo(() => {
    const seen = new Set<string>()
    for (const doc of documents) {
      const v = doc.frontmatter[propertyName]
      if (typeof v === 'string' && v) seen.add(v)
      else if (Array.isArray(v)) {
        for (const item of v) if (typeof item === 'string' && item) seen.add(item)
      }
    }
    return [...seen].sort((a, b) => a.localeCompare(b))
  }, [documents, propertyName])
}

/** Merge declared + observed, declared first, dedup preserving order. */
export function mergeCandidates(declared: string[], observed: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const v of declared) {
    if (!seen.has(v)) {
      seen.add(v)
      out.push(v)
    }
  }
  for (const v of observed) {
    if (!seen.has(v)) {
      seen.add(v)
      out.push(v)
    }
  }
  return out
}
