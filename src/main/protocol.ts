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
const HTML_CSP =
  "default-src 'self' wikiview: data: blob:; " +
  "script-src 'unsafe-inline' 'unsafe-eval' wikiview: data: blob:; " +
  "style-src 'unsafe-inline' wikiview: data: blob:; " +
  'img-src * data: blob: wikiview:; ' +
  'connect-src * data: blob: wikiview:; ' +
  'font-src * data: blob: wikiview:;'

export function handleProtocol(getActiveRoot: () => string | null): void {
  protocol.handle(SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const absPath = urlPathToOsPath(url.pathname)
      const root = getActiveRoot()
      if (!root) return new Response('No active workspace', { status: 403 })
      assertInsideRoot(root, absPath)
      const response = await net.fetch(pathToFileURL(absPath).toString())
      // Inject a permissive CSP for HTML files so inline scripts and styles
      // work when the file is loaded in the HTML viewer iframe.
      const ext = absPath.split('.').pop()?.toLowerCase() ?? ''
      if (ext === 'html' || ext === 'htm') {
        const headers = new Headers(response.headers)
        headers.set('Content-Security-Policy', HTML_CSP)
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers
        })
      }
      return response
    } catch (err) {
      return new Response(`${(err as Error).message}`, { status: 400 })
    }
  })
}
