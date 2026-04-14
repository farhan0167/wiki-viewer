/** POSIX-style dirname. Strips trailing slashes and returns the parent. */
export function dirname(p: string): string {
  const normalized = p.replace(/\\/g, '/').replace(/\/+$/, '')
  const idx = normalized.lastIndexOf('/')
  if (idx < 0) return ''
  if (idx === 0) return '/'
  return normalized.slice(0, idx)
}

export function basename(p: string): string {
  const normalized = p.replace(/\\/g, '/').replace(/\/+$/, '')
  const idx = normalized.lastIndexOf('/')
  return idx < 0 ? normalized : normalized.slice(idx + 1)
}
