import { promises as fs } from 'fs'
import matter from 'gray-matter'
import yaml from 'js-yaml'
import { assertInsideRoot } from './workspace'

export interface MarkdownFileContent {
  kind: 'markdown'
  raw: string
  frontmatter: Record<string, unknown>
  body: string
}

export interface BinaryFileContent {
  kind: 'binary'
  base64: string
}

export type FileContent = MarkdownFileContent | BinaryFileContent

export async function readText(root: string, path: string): Promise<string> {
  assertInsideRoot(root, path)
  return fs.readFile(path, 'utf8')
}

export async function readFile(root: string, path: string): Promise<FileContent> {
  assertInsideRoot(root, path)
  const lower = path.toLowerCase()
  if (lower.endsWith('.md')) {
    const raw = await fs.readFile(path, 'utf8')
    const parsed = matter(raw)
    return {
      kind: 'markdown',
      raw,
      frontmatter: parsed.data as Record<string, unknown>,
      body: parsed.content
    }
  }
  const buf = await fs.readFile(path)
  return { kind: 'binary', base64: buf.toString('base64') }
}

/** Re-assemble a markdown file: frontmatter block + blank line + body. */
function serializeMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  const yamlText = yaml.dump(frontmatter, { lineWidth: -1, sortKeys: false }).trimEnd()
  const trimmedBody = body.startsWith('\n') ? body : body.replace(/^\r?\n+/, '')
  return `---\n${yamlText}\n---\n\n${trimmedBody.startsWith('\n') ? trimmedBody.slice(1) : trimmedBody}`
}

/** Read current frontmatter from disk (or return {} if file is missing/empty). */
async function readFrontmatter(path: string): Promise<Record<string, unknown>> {
  try {
    const raw = await fs.readFile(path, 'utf8')
    const parsed = matter(raw)
    return parsed.data as Record<string, unknown>
  } catch {
    return {}
  }
}

export async function writeText(root: string, path: string, text: string): Promise<void> {
  assertInsideRoot(root, path)
  await fs.writeFile(path, text, 'utf8')
}

export async function writeBody(
  root: string,
  path: string,
  body: string
): Promise<{ frontmatter: Record<string, unknown> }> {
  assertInsideRoot(root, path)
  const current = await readFrontmatter(path)
  const next = { ...current, updated: new Date().toISOString() }
  const out = serializeMarkdown(next, body)
  await fs.writeFile(path, out, 'utf8')
  return { frontmatter: next }
}

export async function writeFrontmatter(
  root: string,
  path: string,
  frontmatter: Record<string, unknown>
): Promise<{ frontmatter: Record<string, unknown> }> {
  assertInsideRoot(root, path)
  const raw = await fs.readFile(path, 'utf8')
  const parsed = matter(raw)
  const next = { ...frontmatter, updated: new Date().toISOString() }
  const out = serializeMarkdown(next, parsed.content)
  await fs.writeFile(path, out, 'utf8')
  return { frontmatter: next }
}
