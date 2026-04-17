const FENCE_RE = /^[ \t]*```mermaid[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*$/gm

export interface MermaidExtract {
  body: string
  blocks: { id: string; source: string }[]
}

export const MERMAID_SENTINEL_RE = /%%WIKIVIEW-MERMAID:(wv-mermaid-\d+)%%/g

/**
 * Pull ```mermaid fenced blocks out of the markdown before it hits the
 * remark/shiki pipeline, replacing each with a plaintext sentinel that
 * survives rendering. Mermaid sources are diagrams, not code — they should
 * never be syntax-highlighted.
 */
export function extractMermaid(body: string): MermaidExtract {
  const blocks: MermaidExtract['blocks'] = []
  let i = 0
  const next = body.replace(FENCE_RE, (_m, inner: string) => {
    const id = `wv-mermaid-${i++}`
    blocks.push({ id, source: inner })
    return `\n\n%%WIKIVIEW-MERMAID:${id}%%\n\n`
  })
  return { body: next, blocks }
}
