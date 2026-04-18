import { promises as fs } from 'fs'
import { join, dirname } from 'path'
import type { PersistedWorkspaceState } from '@shared/types'
import { assertInsideRoot } from './workspace'

const WIKIVIEW_DIR = '.wikiview'
const STATE_FILE = 'workspace.json'

function statePath(root: string): string {
  return join(root, WIKIVIEW_DIR, STATE_FILE)
}

/**
 * Read persisted workspace state. Returns null when the file is missing or
 * malformed — callers treat that as "no previous state" and start fresh.
 *
 * We do NOT throw on parse errors; a corrupted file would otherwise brick
 * workspace open. Unknown extra fields are preserved on write, so a newer
 * app version's data isn't clobbered by an older one (see `writeWorkspaceState`).
 */
export async function readWorkspaceState(
  root: string
): Promise<PersistedWorkspaceState | null> {
  assertInsideRoot(root, root)
  try {
    const raw = await fs.readFile(statePath(root), 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    if (parsed.version !== 1) return null
    if (!Array.isArray(parsed.tabGroups)) return null
    return parsed as PersistedWorkspaceState
  } catch {
    return null
  }
}

/**
 * Atomically write persisted workspace state.
 *
 * Uses temp-file + rename so a crash mid-write leaves either the old file or
 * the new file intact — never a half-written blob that would fail to parse
 * on next open.
 *
 * Preserves unknown top-level keys from the existing file to stay
 * forward-compatible: if a newer app version wrote extra fields and the user
 * downgrades, we don't strip them on the next save.
 */
export async function writeWorkspaceState(
  root: string,
  next: PersistedWorkspaceState
): Promise<void> {
  assertInsideRoot(root, root)
  const target = statePath(root)
  await fs.mkdir(dirname(target), { recursive: true })

  // Merge with any existing unknown fields.
  let merged: Record<string, unknown> = { ...next }
  try {
    const raw = await fs.readFile(target, 'utf8')
    const prev = JSON.parse(raw)
    if (prev && typeof prev === 'object') {
      merged = { ...prev, ...next }
    }
  } catch {
    // No prior file or unreadable — just write ours.
  }

  const tmp = `${target}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(merged, null, 2), 'utf8')
  await fs.rename(tmp, target)
}
