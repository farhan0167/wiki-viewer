/**
 * Resolve a URL found in a markdown document body.
 *
 * Rules:
 *  - `http(s):` or `mailto:` → external
 *  - Absolute workspace path (`/foo/bar`) → relative to workspace root
 *  - Anything else → relative to the document's directory
 */

export type ResolvedUrl =
  | { type: 'external'; href: string }
  | { type: 'asset'; absPath: string; protocolUrl: string }
  | { type: 'document'; absPath: string }

function isExternal(href: string): boolean {
  return /^(https?:|mailto:|tel:|ftp:)/i.test(href)
}

function isAnchorOnly(href: string): boolean {
  return href.startsWith('#')
}

export function toProtocolUrl(absPath: string): string {
  // wikiview://local/<encoded absolute path>
  // We use a fixed "local" host so the URL always has a host segment; Electron's
  // standard-scheme parser otherwise folds an empty host into the path.
  const encoded = encodeURI(absPath).replace(/#/g, '%23').replace(/\?/g, '%3F')
  return 'wikiview://local' + encoded
}

function isMarkdown(path: string): boolean {
  return path.toLowerCase().endsWith('.md')
}

/**
 * @param href           The raw href from the markdown
 * @param docDir         Absolute directory of the document containing the href
 * @param workspaceRoot  Absolute workspace root
 */
export function resolveUrl(
  href: string,
  docDir: string,
  workspaceRoot: string
): ResolvedUrl | null {
  if (!href) return null
  if (isExternal(href)) return { type: 'external', href }
  if (isAnchorOnly(href)) return null

  // Strip fragment / query for filesystem purposes.
  const [pathPart] = href.split(/[?#]/)
  if (!pathPart) return null

  // Decode any %20 etc. so the real path matches.
  let decoded: string
  try {
    decoded = decodeURI(pathPart)
  } catch {
    decoded = pathPart
  }

  const isAbs = decoded.startsWith('/')
  const base = isAbs ? workspaceRoot : docDir
  const rel = isAbs ? decoded.slice(1) : decoded
  // Normalise with POSIX semantics.
  const absPath = posixJoin(base, rel)

  if (isMarkdown(absPath)) return { type: 'document', absPath }
  return { type: 'asset', absPath, protocolUrl: toProtocolUrl(absPath) }
}

/** POSIX path join that collapses `.` and `..` segments. Does not normalise Windows separators. */
function posixJoin(base: string, rel: string): string {
  const normalizedBase = base.replace(/\\/g, '/').replace(/\/+$/, '')
  const parts = (normalizedBase + '/' + rel.replace(/\\/g, '/')).split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') stack.pop()
    else stack.push(part)
  }
  // Preserve leading slash for absolute paths
  return (base.startsWith('/') ? '/' : '') + stack.join('/')
}
