import { protocol, net } from 'electron'
import { pathToFileURL } from 'url'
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
 * Serve files from the active workspace over the wikiview:// scheme.
 * URLs look like `wikiview:///absolute/path/to/file`.
 */
export function handleProtocol(getActiveRoot: () => string | null): void {
  protocol.handle(SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      // Pathname starts with '/', keep it to form an absolute posix path.
      const absPath = decodeURIComponent(url.pathname)
      const root = getActiveRoot()
      if (!root) return new Response('No active workspace', { status: 403 })
      assertInsideRoot(root, absPath)
      return net.fetch(pathToFileURL(absPath).toString())
    } catch (err) {
      return new Response(`${(err as Error).message}`, { status: 400 })
    }
  })
}
