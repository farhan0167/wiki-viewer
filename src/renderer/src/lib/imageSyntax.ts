// Markdown image: ![alt](url). Excludes transclusions (![[...]]) by requiring
// the char after `![` to not be `[`. Alt may contain `]` only if escaped — we
// keep it simple and disallow `]` in alt, matching CommonMark's common case.
// URL stops at the first unescaped `)`. We intentionally keep this conservative;
// the drag handler only operates on images this regex finds.
const IMAGE_RE = /!\[(?!\[)([^\]\n]*)\]\(([^)\n]+)\)/g

export interface ImageMatch {
  /** Index into the source body where `![` starts. */
  start: number
  /** Index into the source body just past `)`. */
  end: number
  alt: string
  url: string
  /** Width parsed from a trailing `|N` or `|NxM` in alt, or null. */
  width: number | null
  /** Height from `|NxM`, or null. */
  height: number | null
  /** Alt with the trailing size token stripped. */
  altWithoutSize: string
}

function parseSize(alt: string): { altWithoutSize: string; width: number | null; height: number | null } {
  const m = alt.match(/^(.*)\|(\d+)(?:x(\d+))?$/)
  if (!m) return { altWithoutSize: alt, width: null, height: null }
  return {
    altWithoutSize: m[1],
    width: Number(m[2]),
    height: m[3] ? Number(m[3]) : null
  }
}

/** Find all markdown images in a body, in source order. */
export function findImages(body: string): ImageMatch[] {
  const out: ImageMatch[] = []
  for (const m of body.matchAll(IMAGE_RE)) {
    const alt = m[1]
    const url = m[2]
    const { altWithoutSize, width, height } = parseSize(alt)
    out.push({
      start: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
      alt,
      url,
      width,
      height,
      altWithoutSize
    })
  }
  return out
}

/** Replace the Nth image's width (and optionally height) in the body. */
export function setImageSize(
  body: string,
  index: number,
  width: number,
  height: number | null = null
): string {
  const images = findImages(body)
  const target = images[index]
  if (!target) return body
  const sizeSuffix = height ? `|${width}x${height}` : `|${width}`
  const newAlt = target.altWithoutSize + sizeSuffix
  const replacement = `![${newAlt}](${target.url})`
  return body.slice(0, target.start) + replacement + body.slice(target.end)
}
