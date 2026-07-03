import { promises as fs } from 'fs'
import { existsSync } from 'fs'
import { createHash } from 'crypto'
import { join, relative } from 'path'
import { shell } from 'electron'
import {
  ANNOTATION_COLORS,
  type Annotation,
  type AnnotationColor,
  type AnnotationFile
} from '@shared/types'
import { toPosix } from '@shared/path'
import { assertInsideRoot } from './workspace'

const ANNOTATIONS_DIR = '.wikiview/annotations'

/** Workspace-relative POSIX path of `docPath`, the identity an annotation file is keyed by. */
function relKey(root: string, docPath: string): string {
  return toPosix(relative(root, docPath))
}

/** Diagnostic `format` tag, derived from the target file's extension. */
function formatFor(docPath: string): AnnotationFile['format'] {
  return /\.html?$/i.test(docPath) ? 'html' : 'markdown'
}

/** Sidecar path for a document: hash of its workspace-relative path, kept flat and fs-safe. */
function sidecarPath(root: string, docPath: string): string {
  const hash = createHash('sha1').update(relKey(root, docPath)).digest('hex').slice(0, 16)
  return join(root, ANNOTATIONS_DIR, `${hash}.json`)
}

const COLOR_SET = new Set<string>(ANNOTATION_COLORS)

function normalizeColor(v: unknown): AnnotationColor {
  return typeof v === 'string' && COLOR_SET.has(v) ? (v as AnnotationColor) : 'yellow'
}

function normalizeAnnotation(v: unknown): Annotation | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.id !== 'string' || typeof o.exact !== 'string') return null
  const pos = o.textPosition as { start?: unknown; end?: unknown } | undefined
  const start = typeof pos?.start === 'number' ? pos.start : 0
  const end = typeof pos?.end === 'number' ? pos.end : 0
  return {
    id: o.id,
    exact: o.exact,
    prefix: typeof o.prefix === 'string' ? o.prefix : '',
    suffix: typeof o.suffix === 'string' ? o.suffix : '',
    textPosition: { start, end },
    color: normalizeColor(o.color),
    note: typeof o.note === 'string' ? o.note : null,
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : new Date().toISOString()
  }
}

/** Read a document's annotation sidecar. Missing/corrupt sidecar → empty list (backward-compatible by absence). */
export async function readAnnotations(root: string, docPath: string): Promise<AnnotationFile> {
  assertInsideRoot(root, docPath)
  const docRel = relKey(root, docPath)
  const empty: AnnotationFile = {
    version: 1,
    docPath: docRel,
    format: formatFor(docPath),
    annotations: []
  }
  try {
    const raw = await fs.readFile(sidecarPath(root, docPath), 'utf8')
    const parsed = JSON.parse(raw) as Partial<AnnotationFile>
    if (parsed.version !== 1) return empty // unknown future version: ignore, don't corrupt
    const annotations = Array.isArray(parsed.annotations)
      ? parsed.annotations.map(normalizeAnnotation).filter((a): a is Annotation => a !== null)
      : []
    return {
      version: 1,
      docPath: docRel,
      format: parsed.format === 'html' ? 'html' : 'markdown',
      annotations
    }
  } catch {
    return empty
  }
}

/** Replace a document's annotation sidecar. Empty list trashes the sidecar (no empty files left behind). */
export async function writeAnnotations(
  root: string,
  docPath: string,
  annotations: Annotation[]
): Promise<AnnotationFile> {
  assertInsideRoot(root, docPath)
  const docRel = relKey(root, docPath)
  const clean = annotations.map(normalizeAnnotation).filter((a): a is Annotation => a !== null)
  const target = sidecarPath(root, docPath)

  if (clean.length === 0) {
    if (existsSync(target)) await shell.trashItem(target)
    return { version: 1, docPath: docRel, format: formatFor(docPath), annotations: [] }
  }

  const file: AnnotationFile = {
    version: 1,
    docPath: docRel,
    format: formatFor(docPath),
    annotations: clean
  }
  await fs.mkdir(join(root, ANNOTATIONS_DIR), { recursive: true })
  await fs.writeFile(target, JSON.stringify(file, null, 2), 'utf8')
  return file
}
