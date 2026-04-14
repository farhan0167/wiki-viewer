import type { ViewDefinition } from '@shared/types'

const FENCE_RE = /^[ \t]*```wikiview-view[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*$/gm

export interface EmbeddedViewExtract {
  /** Modified body text with fences replaced by text sentinels. */
  body: string
  /** One entry per placeholder, aligned by id. */
  views: { id: string; def: ViewDefinition; error?: string }[]
}

/** Regex used to replace text sentinels in rendered HTML with real placeholder divs. */
export const SENTINEL_HTML_RE = /%%WIKIVIEW-VIEW:(wv-view-\d+)%%/g

/**
 * Scan a markdown body for fenced blocks of the form:
 *   ```wikiview-view
 *   { "kind": "table", ... }
 *   ```
 * Replace each with a <div data-wikiview-id="..."></div> placeholder and
 * return the parsed definitions. Invalid JSON is captured as an error.
 */
export function extractEmbeddedViews(body: string): EmbeddedViewExtract {
  const views: EmbeddedViewExtract['views'] = []
  let i = 0
  const next = body.replace(FENCE_RE, (_m, inner: string) => {
    const id = `wv-view-${i++}`
    try {
      const parsed = JSON.parse(inner) as ViewDefinition
      views.push({ id, def: parsed })
    } catch (err) {
      views.push({
        id,
        def: { kind: 'table' },
        error: (err as Error).message
      })
    }
    // Use a plain-text sentinel that will survive remark/rehype and land in the
    // rendered HTML. We swap it for a real placeholder div after rendering.
    return `\n\n%%WIKIVIEW-VIEW:${id}%%\n\n`
  })
  return { body: next, views }
}
