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
  // We normalize backslashes to forward slashes first so Windows UNC paths
  // (`\\host\share\...`) and drive paths (`C:\...`) round-trip cleanly through
  // the URL parser. The leading `\\` on a UNC path becomes `//` which we then
  // fold into a single `/` segment after the `local` host.
  const fwd = absPath.replace(/\\/g, '/')
  // Ensure exactly one leading slash (UNC double-slash collapses, drive paths get one prefix).
  const withSlash = fwd.startsWith('/') ? fwd : '/' + fwd
  const single = withSlash.replace(/^\/+/, '/')
  const encoded = encodeURI(single).replace(/#/g, '%23').replace(/\?/g, '%3F')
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
  const baseFwd = base.replace(/\\/g, '/')
  // Preserve UNC (`//host/share/...`) prefixes — collapsing to a single slash breaks
  // path equality against the tree/index on Windows viewing WSL or network shares.
  const isUnc = /^\/\//.test(baseFwd)
  const prefix = isUnc ? '//' : baseFwd.startsWith('/') ? '/' : ''
  const normalizedBase = baseFwd.replace(/\/+$/, '')
  const parts = (normalizedBase + '/' + rel.replace(/\\/g, '/')).split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') stack.pop()
    else stack.push(part)
  }
  return prefix + stack.join('/')
}
