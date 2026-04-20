import { BrowserWindow, dialog } from 'electron'
import { writeFile } from 'fs/promises'
import type { PrintToPdfArgs } from '@shared/types'

const PAGE_HTML = (body: string, css: string): string => `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <base href="wikiview://local/" />
    <style>
      @page { size: Letter; margin: 0.5in; }
      html, body {
        margin: 0;
        padding: 0;
        background: white;
        color: #111;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      ${css}
      /* Page-break hygiene. Loaded *after* the app stylesheet so these rules
         win against any more-specific selectors from markdown.css. Keeps
         indivisible blocks (code, tables, images, diagrams) from being
         sliced across pages, and avoids stranding single lines of a
         paragraph (widows/orphans) at page boundaries. Blocks taller than
         one page still have to break — the engine silently ignores
         break-inside when it has no choice. */
      pre, .code-block, table, blockquote, figure, img,
      .mermaid, .excalidraw-block {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      h1, h2, h3, h4, h5, h6 {
        break-after: avoid;
        page-break-after: avoid;
      }
      p, li {
        orphans: 3;
        widows: 3;
      }
      /* Printed document title. Sits above the body as a proper H1 and
         stays on the same page as whatever follows it. margin-top: 0 so
         the title hugs the page's top margin instead of inheriting the
         markdown H1's top spacing. */
      .print-title {
        margin-top: 0;
        margin-bottom: 0.75em;
        break-after: avoid;
        page-break-after: avoid;
      }
    </style>
  </head>
  <body>
    <div class="markdown-body">${body}</div>
  </body>
</html>`

/**
 * Render `args.html` into a PDF via a hidden BrowserWindow, then prompt the
 * user for a save location. Uses a data: URL so no dev-server / file on disk
 * is needed. wikiview:// asset references continue to resolve because the
 * scheme is registered as privileged at app start.
 */
export async function printToPdf(
  args: PrintToPdfArgs,
  parent: BrowserWindow | null
): Promise<{ path: string } | null> {
  const save = parent
    ? await dialog.showSaveDialog(parent, {
        title: 'Save as PDF',
        defaultPath: `${args.suggestedName}.pdf`,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
    : await dialog.showSaveDialog({
        title: 'Save as PDF',
        defaultPath: `${args.suggestedName}.pdf`,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
  if (save.canceled || !save.filePath) return null

  const win = new BrowserWindow({
    show: false,
    width: 850,
    height: 1100,
    webPreferences: { sandbox: true, offscreen: true, javascript: false }
  })

  try {
    const dataUrl =
      'data:text/html;charset=utf-8,' + encodeURIComponent(PAGE_HTML(args.html, args.css))
    await win.loadURL(dataUrl)
    // Give async resources (images over wikiview://) a beat to settle.
    await new Promise<void>((resolve) => setTimeout(resolve, 100))
    const pdf = await win.webContents.printToPDF({
      pageSize: 'Letter',
      printBackground: true,
      scale: args.scale,
      margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }
    })
    await writeFile(save.filePath, pdf)
    return { path: save.filePath }
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}
