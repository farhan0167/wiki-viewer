import { protocol, net } from 'electron'
import { promises as fs } from 'fs'
import { pathToFileURL } from 'url'
import { sep } from 'path'
import { ANNOTATION_AGENT_PATHNAME } from '@shared/types'
import { assertInsideRoot } from './workspace'
// Bundled at build time; copied next to the main bundle so the path resolves at runtime.
import agentAssetPath from '../../resources/annot-agent.js?asset'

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

/** Absolute wikiview:// URL the HTML viewer injects to load the in-frame agent. */
export const agentScriptUrl = `${SCHEME}://local${ANNOTATION_AGENT_PATHNAME}`

/** `<script>` tag injected into served HTML so the in-frame annotation agent runs. */
const AGENT_TAG = `<script src="${agentScriptUrl}"></script>`

/** Insert the agent tag just before </head> (fallback: prepend) so it loads with the page. */
function injectAgent(html: string): string {
  const headClose = /<\/head\s*>/i
  if (headClose.test(html)) return html.replace(headClose, `${AGENT_TAG}$&`)
  const bodyOpen = /<body[^>]*>/i
  if (bodyOpen.test(html)) return html.replace(bodyOpen, `$&${AGENT_TAG}`)
  return AGENT_TAG + html
}

export function handleProtocol(getActiveRoot: () => string | null): void {
  protocol.handle(SCHEME, async (request) => {
    try {
      const url = new URL(request.url)

      // App-internal asset: the in-frame annotation agent. Served from packaged
      // resources, NOT the workspace — so it bypasses the root check.
      if (url.pathname === ANNOTATION_AGENT_PATHNAME) {
        const js = await fs.readFile(agentAssetPath, 'utf8')
        return new Response(js, {
          status: 200,
          headers: { 'Content-Type': 'text/javascript; charset=utf-8' }
        })
      }

      const absPath = urlPathToOsPath(url.pathname)
      const root = getActiveRoot()
      if (!root) return new Response('No active workspace', { status: 403 })
      assertInsideRoot(root, absPath)
      const response = await net.fetch(pathToFileURL(absPath).toString())
      // Inject a permissive CSP for HTML files so inline scripts and styles
      // work when the file is loaded in the HTML viewer iframe, plus the
      // annotation agent so highlighting works inside the (cross-origin) frame.
      const ext = absPath.split('.').pop()?.toLowerCase() ?? ''
      if (ext === 'html' || ext === 'htm') {
        const headers = new Headers(response.headers)
        headers.set('Content-Security-Policy', HTML_CSP)
        const html = injectAgent(await response.text())
        return new Response(html, {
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
