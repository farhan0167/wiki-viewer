import { promises as fs } from 'fs'
import { existsSync } from 'fs'
import { dirname, join } from 'path'
import { shell } from 'electron'
import matter from 'gray-matter'
import yaml from 'js-yaml'
import {
  BUNDLE_INDEX_ROLE,
  getWikiviewRole,
  type CreateEntryArgs,
  type DeleteEntryArgs,
  type RenameEntryArgs,
  type ViewKind
} from '@shared/types'
import { assertInsideRoot } from './workspace'
import { VIEW_FILE_NAME, writeDefaultViewInto } from './views'
import { toPosix } from '@shared/path'

/** Disallow path separators and a few other footguns in user-entered names. */
function assertValidName(name: string): void {
  if (!name || name.trim() !== name) throw new Error('Name cannot be empty or padded')
  if (/[\\/]/.test(name)) throw new Error('Name cannot contain path separators')
  if (name === '.' || name === '..') throw new Error('Invalid name')
  if (/[\x00-\x1f]/.test(name)) throw new Error('Name contains control characters')
}

function nowIso(): string {
  return new Date().toISOString()
}

function serializeMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  const yamlText = yaml.dump(frontmatter, { lineWidth: -1, sortKeys: false }).trimEnd()
  const trimmedBody = body.replace(/^\r?\n+/, '')
  return `---\n${yamlText}\n---\n\n${trimmedBody}`
}

async function mergeFrontmatter(
  absPath: string,
  patch: Record<string, unknown>
): Promise<void> {
  const raw = await fs.readFile(absPath, 'utf8')
  const parsed = matter(raw)
  const next = { ...(parsed.data as Record<string, unknown>), ...patch }
  await fs.writeFile(absPath, serializeMarkdown(next, parsed.content), 'utf8')
}

async function removeFrontmatterKey(absPath: string, key: string): Promise<void> {
  const raw = await fs.readFile(absPath, 'utf8')
  const parsed = matter(raw)
  const next = { ...(parsed.data as Record<string, unknown>) }
  delete next[key]
  await fs.writeFile(absPath, serializeMarkdown(next, parsed.content), 'utf8')
}

// ───────────────────────── Create ─────────────────────────

export async function createEntry(
  root: string,
  args: CreateEntryArgs
): Promise<{ path: string }> {
  assertInsideRoot(root, args.parentDir)
  assertValidName(args.name)

  const parent = args.parentDir
  await fs.mkdir(parent, { recursive: true })

  if (args.kind === 'document') {
    const fileName = args.name.toLowerCase().endsWith('.md') ? args.name : `${args.name}.md`
    const target = join(parent, fileName)
    assertInsideRoot(root, target)
    if (existsSync(target)) throw new Error(`${fileName} already exists`)
    const title = fileName.slice(0, -3)
    const fm: Record<string, unknown> = {
      title,
      created: nowIso(),
      updated: nowIso(),
      tags: []
    }
    await fs.writeFile(target, serializeMarkdown(fm, ''), 'utf8')
    return { path: toPosix(target) }
  }

  if (args.kind === 'file') {
    const target = join(parent, args.name)
    assertInsideRoot(root, target)
    if (existsSync(target)) throw new Error(`${args.name} already exists`)
    await fs.writeFile(target, '', 'utf8')
    return { path: toPosix(target) }
  }

  if (args.kind === 'folder') {
    const target = join(parent, args.name)
    assertInsideRoot(root, target)
    if (existsSync(target)) throw new Error(`${args.name} already exists`)
    await fs.mkdir(target)
    return { path: toPosix(target) }
  }

  if (args.kind === 'database') {
    const dirPath = join(parent, args.name)
    assertInsideRoot(root, dirPath)
    if (existsSync(dirPath)) throw new Error(`${args.name} already exists`)
    await fs.mkdir(dirPath)
    await writeDefaultViewInto(root, dirPath, 'table', args.name)
    return { path: toPosix(dirPath) }
  }

  // bundle: directory + one seed `index.md` carrying `wikiview.role: index`.
  // The file's name is cosmetic — bundle detection is by frontmatter role —
  // but `index.md` reads better than `<dir-name>.md` when the bundle is
  // later renamed and the index filename would otherwise drift out of sync.
  const dirPath = join(parent, args.name)
  assertInsideRoot(root, dirPath)
  if (existsSync(dirPath)) throw new Error(`${args.name} already exists`)
  await fs.mkdir(dirPath)
  const indexPath = join(dirPath, 'index.md')
  const fm: Record<string, unknown> = {
    title: args.name,
    created: nowIso(),
    updated: nowIso(),
    tags: [],
    wikiview: { role: BUNDLE_INDEX_ROLE }
  }
  await fs.writeFile(indexPath, serializeMarkdown(fm, ''), 'utf8')
  return { path: toPosix(dirPath) }
}

// ───────────────────────── Rename / Delete ─────────────────────────

export async function renameEntry(
  root: string,
  args: RenameEntryArgs
): Promise<{ path: string }> {
  assertInsideRoot(root, args.path)
  // Preserve the markdown extension when renaming a `.md` file. Callers
  // (inline sidebar rename, etc.) typically pass the display name without
  // `.md`; dropping the extension would demote the doc to an extensionless
  // asset.
  const sourceEndsWithMd = args.path.toLowerCase().endsWith('.md')
  const newName =
    sourceEndsWithMd && !args.newName.toLowerCase().endsWith('.md')
      ? `${args.newName}.md`
      : args.newName
  assertValidName(newName)

  const parent = dirname(args.path)
  const target = join(parent, newName)
  assertInsideRoot(root, target)

  if (existsSync(target)) throw new Error(`${newName} already exists`)
  await fs.rename(args.path, target)
  // Normalize to POSIX so renderer lookups (tree, index) — which are all
  // POSIX-keyed — can find the renamed entry without path-style drift.
  return { path: toPosix(target) }
}

export async function deleteEntry(root: string, args: DeleteEntryArgs): Promise<void> {
  assertInsideRoot(root, args.path)
  try {
    await shell.trashItem(args.path)
    return
  } catch (err) {
    // Windows UNC paths (e.g. \\wsl.localhost\...) have no Recycle Bin — fall back
    // to permanent delete. The renderer is responsible for having obtained explicit
    // user confirmation before calling this.
    const msg = (err as Error).message || String(err)
    try {
      await fs.rm(args.path, { recursive: true, force: true })
    } catch (rmErr) {
      throw new Error(
        `Move to trash failed (${msg}); permanent delete also failed: ${
          (rmErr as Error).message
        }`
      )
    }
  }
}

export function revealInFileManager(root: string, path: string): void {
  assertInsideRoot(root, path)
  shell.showItemInFolder(path)
}

// ───────────────────────── Convert / Unwrap ─────────────────────────

/** Add a `.wvdb.json` to an existing directory, turning it into a database. */
export async function convertToDatabase(
  root: string,
  args: { path: string; kind?: ViewKind }
): Promise<{ path: string }> {
  assertInsideRoot(root, args.path)
  const stat = await fs.stat(args.path)
  if (!stat.isDirectory()) throw new Error('Convert to database: target is not a directory')
  const existing = join(args.path, VIEW_FILE_NAME)
  if (existsSync(existing)) throw new Error('This directory is already a database')
  await writeDefaultViewInto(root, args.path, args.kind ?? 'table')
  return { path: toPosix(args.path) }
}

/** Write `wikiview.role: index` to the chosen child doc, making the directory a bundle. */
export async function convertToBundle(
  root: string,
  args: { path: string; indexChildPath: string }
): Promise<{ path: string }> {
  assertInsideRoot(root, args.path)
  assertInsideRoot(root, args.indexChildPath)
  const stat = await fs.stat(args.path)
  if (!stat.isDirectory()) throw new Error('Convert to bundle: target is not a directory')
  if (toPosix(dirname(args.indexChildPath)) !== toPosix(args.path)) {
    throw new Error('Convert to bundle: index child must be a direct child of the directory')
  }
  if (!args.indexChildPath.toLowerCase().endsWith('.md')) {
    throw new Error('Convert to bundle: index child must be a markdown file')
  }
  // Refuse if the directory is a database — database wins; user must unwrap first.
  if (existsSync(join(args.path, VIEW_FILE_NAME))) {
    throw new Error('Directory is a database; remove database lens before making a bundle')
  }
  await mergeFrontmatter(args.indexChildPath, { wikiview: { role: BUNDLE_INDEX_ROLE } })
  return { path: toPosix(args.path) }
}

/** Remove the `.wvdb.json` marker from a database directory. */
export async function unwrapDatabase(
  root: string,
  args: { path: string }
): Promise<{ path: string }> {
  assertInsideRoot(root, args.path)
  const marker = join(args.path, VIEW_FILE_NAME)
  if (!existsSync(marker)) throw new Error('Not a database directory')
  await fs.rm(marker, { force: true })
  return { path: toPosix(args.path) }
}

/** Strip `wikiview.role` from the bundle's index doc, turning it back into a folder. */
export async function unwrapBundle(
  root: string,
  args: { path: string }
): Promise<{ path: string }> {
  assertInsideRoot(root, args.path)
  const stat = await fs.stat(args.path)
  if (!stat.isDirectory()) throw new Error('Unwrap bundle: target is not a directory')
  // Find the child with wikiview.role: index.
  const entries = await fs.readdir(args.path, { withFileTypes: true })
  for (const e of entries) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith('.md')) continue
    const childPath = join(args.path, e.name)
    try {
      const raw = await fs.readFile(childPath, 'utf8')
      const parsed = matter(raw)
      if (getWikiviewRole(parsed.data as Record<string, unknown>) === BUNDLE_INDEX_ROLE) {
        await removeFrontmatterKey(childPath, 'wikiview')
        return { path: toPosix(args.path) }
      }
    } catch {
      /* skip */
    }
  }
  throw new Error('No bundle index marker found in this directory')
}

// ───────────────────────── New row inside a database ─────────────────────────

export async function createRow(
  root: string,
  args: {
    databasePath: string
    name: string
    kind?: 'document' | 'bundle'
    seed?: Record<string, unknown>
  }
): Promise<{ path: string }> {
  assertInsideRoot(root, args.databasePath)
  assertValidName(args.name)
  const stat = await fs.stat(args.databasePath)
  if (!stat.isDirectory()) throw new Error('createRow: database path must be a directory')
  if (!existsSync(join(args.databasePath, VIEW_FILE_NAME))) {
    throw new Error('createRow: target is not a database')
  }
  const kind = args.kind ?? 'document'

  if (kind === 'bundle') {
    // A bundle row is a directory containing an index .md with wikiview.role.
    // The bundle directory's name must not carry the `.md` suffix.
    const bundleName = args.name.toLowerCase().endsWith('.md')
      ? args.name.slice(0, -3)
      : args.name
    assertValidName(bundleName)
    const dirPath = join(args.databasePath, bundleName)
    assertInsideRoot(root, dirPath)
    if (existsSync(dirPath)) throw new Error(`${bundleName} already exists`)
    await fs.mkdir(dirPath)
    const indexPath = join(dirPath, 'index.md')
    const fm: Record<string, unknown> = {
      title: bundleName,
      created: nowIso(),
      updated: nowIso(),
      tags: [],
      ...(args.seed ?? {}),
      wikiview: { role: BUNDLE_INDEX_ROLE }
    }
    await fs.writeFile(indexPath, serializeMarkdown(fm, ''), 'utf8')
    return { path: toPosix(dirPath) }
  }

  const fileName = args.name.toLowerCase().endsWith('.md') ? args.name : `${args.name}.md`
  const target = join(args.databasePath, fileName)
  assertInsideRoot(root, target)
  if (existsSync(target)) throw new Error(`${fileName} already exists`)
  const title = fileName.slice(0, -3)
  const fm: Record<string, unknown> = {
    title,
    created: nowIso(),
    updated: nowIso(),
    tags: [],
    ...(args.seed ?? {})
  }
  await fs.writeFile(target, serializeMarkdown(fm, ''), 'utf8')
  return { path: toPosix(target) }
}
