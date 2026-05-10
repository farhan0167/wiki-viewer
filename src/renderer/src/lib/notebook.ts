/**
 * Parse a Jupyter notebook (.ipynb) JSON document into a flat list of cells
 * with normalized source strings and outputs. Read-only; no execution semantics.
 */

export type NotebookCell = MarkdownCell | CodeCell | RawCell

export interface MarkdownCell {
  type: 'markdown'
  source: string
}

export interface CodeCell {
  type: 'code'
  source: string
  executionCount: number | null
  outputs: NotebookOutput[]
}

export interface RawCell {
  type: 'raw'
  source: string
}

export type NotebookOutput =
  | { kind: 'stream'; name: 'stdout' | 'stderr'; text: string }
  | { kind: 'text'; text: string; executionCount: number | null }
  | { kind: 'image'; mime: string; dataUrl: string; executionCount: number | null }
  | { kind: 'html'; html: string; textFallback: string | null; executionCount: number | null }
  | { kind: 'error'; ename: string; evalue: string; traceback: string }
  | { kind: 'unknown'; mimes: string[]; executionCount: number | null }

export interface ParsedNotebook {
  cells: NotebookCell[]
  /** Lowercase language name from metadata.language_info.name; falls back to 'python'. */
  language: string
}

const ANSI_RE =
  // eslint-disable-next-line no-control-regex
  /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '')
}

function flattenSource(src: unknown): string {
  if (Array.isArray(src)) return src.map((s) => (typeof s === 'string' ? s : '')).join('')
  if (typeof src === 'string') return src
  return ''
}

function normalizeData(data: unknown): Record<string, string> {
  if (!data || typeof data !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [mime, value] of Object.entries(data as Record<string, unknown>)) {
    if (Array.isArray(value))
      out[mime] = value.map((s) => (typeof s === 'string' ? s : '')).join('')
    else if (typeof value === 'string') out[mime] = value
    else if (value && typeof value === 'object') {
      // application/json comes as object; serialize it.
      try {
        out[mime] = JSON.stringify(value, null, 2)
      } catch {
        out[mime] = String(value)
      }
    }
  }
  return out
}

const IMAGE_MIME_PREFIX = 'image/'

function pickRichOutput(
  data: Record<string, string>,
  executionCount: number | null
): NotebookOutput {
  // Prefer images, then HTML, then plain text.
  for (const [mime, value] of Object.entries(data)) {
    if (mime.startsWith(IMAGE_MIME_PREFIX)) {
      const dataUrl =
        mime === 'image/svg+xml'
          ? `data:${mime};utf8,${encodeURIComponent(value)}`
          : `data:${mime};base64,${value.trim()}`
      return { kind: 'image', mime, dataUrl, executionCount }
    }
  }
  if (data['text/html']) {
    return {
      kind: 'html',
      html: data['text/html'],
      textFallback: data['text/plain'] ?? null,
      executionCount
    }
  }
  if (data['text/markdown']) {
    return { kind: 'text', text: data['text/markdown'], executionCount }
  }
  if (data['text/plain']) {
    return { kind: 'text', text: data['text/plain'], executionCount }
  }
  return { kind: 'unknown', mimes: Object.keys(data), executionCount }
}

function parseOutput(raw: unknown): NotebookOutput | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const type = o.output_type
  const executionCount =
    typeof o.execution_count === 'number' ? (o.execution_count as number) : null

  if (type === 'stream') {
    const name = o.name === 'stderr' ? 'stderr' : 'stdout'
    return { kind: 'stream', name, text: flattenSource(o.text) }
  }
  if (type === 'execute_result' || type === 'display_data') {
    return pickRichOutput(normalizeData(o.data), executionCount)
  }
  if (type === 'error') {
    const traceback = Array.isArray(o.traceback)
      ? (o.traceback as unknown[]).map((s) => (typeof s === 'string' ? s : '')).join('\n')
      : ''
    return {
      kind: 'error',
      ename: typeof o.ename === 'string' ? (o.ename as string) : 'Error',
      evalue: typeof o.evalue === 'string' ? (o.evalue as string) : '',
      traceback: stripAnsi(traceback)
    }
  }
  return null
}

export function parseNotebook(rawText: string): ParsedNotebook {
  let json: unknown
  try {
    json = JSON.parse(rawText)
  } catch (err) {
    throw new Error(`Invalid notebook JSON: ${(err as Error).message}`)
  }
  if (!json || typeof json !== 'object') {
    throw new Error('Notebook is not an object')
  }
  const nb = json as Record<string, unknown>
  const meta = (nb.metadata as Record<string, unknown> | undefined) ?? {}
  const langInfo = (meta.language_info as Record<string, unknown> | undefined) ?? {}
  const language =
    (typeof langInfo.name === 'string' ? (langInfo.name as string).toLowerCase() : '') || 'python'

  const rawCells = Array.isArray(nb.cells) ? (nb.cells as unknown[]) : []
  const cells: NotebookCell[] = []
  for (const rc of rawCells) {
    if (!rc || typeof rc !== 'object') continue
    const c = rc as Record<string, unknown>
    const source = flattenSource(c.source)
    if (c.cell_type === 'markdown') {
      cells.push({ type: 'markdown', source })
    } else if (c.cell_type === 'code') {
      const rawOutputs = Array.isArray(c.outputs) ? (c.outputs as unknown[]) : []
      const outputs: NotebookOutput[] = []
      for (const o of rawOutputs) {
        const parsed = parseOutput(o)
        if (parsed) outputs.push(parsed)
      }
      cells.push({
        type: 'code',
        source,
        executionCount:
          typeof c.execution_count === 'number' ? (c.execution_count as number) : null,
        outputs
      })
    } else if (c.cell_type === 'raw') {
      cells.push({ type: 'raw', source })
    }
  }

  return { cells, language }
}
