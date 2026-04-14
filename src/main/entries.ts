import { promises as fs } from 'fs'
import { existsSync } from 'fs'
import { dirname, join } from 'path'
import { shell } from 'electron'
import type { CreateEntryArgs, DeleteEntryArgs, RenameEntryArgs } from '@shared/types'
import { assertInsideRoot } from './workspace'
import { createView } from './views'

/** Disallow path separators and a few other footguns in user-entered names. */
function assertValidName(name: string): void {
  if (!name || name.trim() !== name) throw new Error('Name cannot be empty or padded')
  if (/[\\/]/.test(name)) throw new Error('Name cannot contain path separators')
  if (name === '.' || name === '..') throw new Error('Invalid name')
  if (/[\x00-\x1f]/.test(name)) throw new Error('Name contains control characters')
}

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
    const now = new Date().toISOString()
    const title = fileName.endsWith('.md') ? fileName.slice(0, -3) : fileName
    const frontmatter = `---\ntitle: ${title}\ncreated: ${now}\nupdated: ${now}\ntags: []\n---\n\n`
    await fs.writeFile(target, frontmatter, 'utf8')
    return { path: target }
  }

  if (args.kind === 'database') {
    // Default new database is a table view.
    return createView(root, parent, args.name, 'table')
  }

  // bundle
  const dirPath = join(parent, args.name)
  assertInsideRoot(root, dirPath)
  if (existsSync(dirPath)) throw new Error(`${args.name} already exists`)
  await fs.mkdir(dirPath)
  const indexPath = join(dirPath, 'index.md')
  const now = new Date().toISOString()
  const frontmatter = `---\ntitle: ${args.name}\ncreated: ${now}\nupdated: ${now}\ntags: []\n---\n\n`
  await fs.writeFile(indexPath, frontmatter, 'utf8')
  return { path: dirPath }
}

export async function renameEntry(
  root: string,
  args: RenameEntryArgs
): Promise<{ path: string }> {
  assertInsideRoot(root, args.path)
  assertValidName(args.newName)

  const parent = dirname(args.path)
  const target = join(parent, args.newName)
  assertInsideRoot(root, target)

  if (existsSync(target)) throw new Error(`${args.newName} already exists`)
  await fs.rename(args.path, target)
  return { path: target }
}

export async function deleteEntry(root: string, args: DeleteEntryArgs): Promise<void> {
  assertInsideRoot(root, args.path)
  try {
    await shell.trashItem(args.path)
    return
  } catch (err) {
    // Windows UNC paths (e.g. \\wsl.localhost\...) have no Recycle Bin — fall back
    // to permanent delete. The renderer is responsible for having already obtained
    // explicit user confirmation before calling this.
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
