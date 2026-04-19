/**
 * Parse ATX-style headings (`# foo`) out of a markdown body. Used by the
 * Outline (for navigation) and by DocumentPane's split-mode scroll sync
 * (to map a heading's preview position back to its source line number).
 *
 * `line` is zero-based so it plugs straight into CodeMirror's
 * `view.state.doc.line(n + 1)` indexing. Fenced code blocks are skipped so
 * `# foo` inside a shell snippet doesn't get picked up as a heading.
 */

export interface Heading {
  id: string
  level: number
  text: string
  /** Zero-based line index of the `#` line in the source body. */
  line: number
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
}

export function extractHeadings(body: string): Heading[] {
  const out: Heading[] = []
  const seen = new Map<string, number>()
  const lines = body.split('\n')
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const level = m[1].length
    const text = m[2].trim()
    let id = slugify(text)
    if (!id) continue
    const n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    if (n > 0) id = `${id}-${n}`
    out.push({ id, level, text, line: i })
  }
  return out
}
