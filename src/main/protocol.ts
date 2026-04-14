import { protocol, net } from 'electron'
import { pathToFileURL } from 'url'
import { sep } from 'path'
import { assertInsideRoot } from './workspace'

export const SCHEME = 'wikiview'

/** Register the scheme as privileged. Must be called before app.whenReady. */
export function registerSchemesAsPrivileged(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true
      }
    }
  ])
}

/**
 * Convert a URL pathname (always POSIX-style with a leading `/`) back to an
 * absolute OS path. On Windows we need to reconstruct UNC paths (`\\host\...`)
 * and drive paths (`C:\...`) — the URL form is `/host/share/...` or `/C:/...`.
 */
function urlPathToOsPath(pathname: string): string {
  const decoded = decodeURIComponent(pathname)
  if (sep === '\\') {
    // Windows. Strip leading slash, then reshape.
    const stripped = decoded.replace(/^\/+/, '')
    // Drive path: "C:/..." → "C:\..."
    if (/^[A-Za-z]:(\/|$)/.test(stripped)) {
      return stripped.replace(/\//g, '\\')
    }
    // UNC path: anything else becomes "\\host\share\..."
    return '\\\\' + stripped.replace(/\//g, '\\')
  }
  // POSIX: already correct.
  return decoded
}

/**
 * Serve files from the active workspace over the wikiview:// scheme.
 * URLs look like `wikiview://local/<absolute path>` where the path uses
 * forward slashes (drive letters / UNC hosts reconstructed on Windows).
 */
export function handleProtocol(getActiveRoot: () => string | null): void {
  protocol.handle(SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const absPath = urlPathToOsPath(url.pathname)
      const root = getActiveRoot()
      if (!root) return new Response('No active workspace', { status: 403 })
      assertInsideRoot(root, absPath)
      return net.fetch(pathToFileURL(absPath).toString())
    } catch (err) {
      return new Response(`${(err as Error).message}`, { status: 400 })
    }
  })
}
