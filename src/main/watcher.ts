import chokidar, { type FSWatcher } from 'chokidar'
import type { BrowserWindow } from 'electron'
import type { FolderEntry, WorkspaceChangeEvent } from '@shared/types'
import { buildTree } from './workspace'
import { IpcChannels } from '@shared/types'
import { applyChanges } from './indexer'

interface PendingChange {
  path: string
  removed: boolean
}

interface WatchedWorkspace {
  watcher: FSWatcher
  debounceTimer: NodeJS.Timeout | null
  pending: Map<string, PendingChange>
}

const watched = new Map<string, WatchedWorkspace>()

const DEBOUNCE_MS = 120

const IGNORED_PATTERN = /(^|[/\\])(\.git|node_modules|\.wikiview|\.DS_Store)([/\\]|$)/

export function watchWorkspace(root: string, window: BrowserWindow): void {
  if (watched.has(root)) return

  const watcher = chokidar.watch(root, {
    ignored: IGNORED_PATTERN,
    ignoreInitial: true,
    persistent: true,
    awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 40 }
  })

  const entry: WatchedWorkspace = {
    watcher,
    debounceTimer: null,
    pending: new Map()
  }
  watched.set(root, entry)

  const scheduleRefresh = (): void => {
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer)
    entry.debounceTimer = setTimeout(async () => {
      entry.debounceTimer = null
      const changes = [...entry.pending.values()]
      entry.pending.clear()
      try {
        const tree: FolderEntry = await buildTree(root)
        const event: WorkspaceChangeEvent = { root, tree }
        if (!window.isDestroyed()) {
          window.webContents.send(IpcChannels.workspaceChanged, event)
        }
        if (changes.length > 0) {
          await applyChanges(root, window, changes)
        }
      } catch (err) {
        console.error('[watcher] tree rebuild failed:', err)
      }
    }, DEBOUNCE_MS)
  }

  const record = (path: string, removed: boolean): void => {
    entry.pending.set(path, { path, removed })
    scheduleRefresh()
  }

  watcher
    .on('add', (p) => record(p, false))
    .on('addDir', () => scheduleRefresh())
    .on('change', (p) => record(p, false))
    .on('unlink', (p) => record(p, true))
    .on('unlinkDir', () => scheduleRefresh())
    .on('error', (err) => console.error('[watcher] error:', err))
}

export async function unwatchWorkspace(root: string): Promise<void> {
  const entry = watched.get(root)
  if (!entry) return
  if (entry.debounceTimer) clearTimeout(entry.debounceTimer)
  await entry.watcher.close()
  watched.delete(root)
}

export async function unwatchAll(): Promise<void> {
  await Promise.all([...watched.keys()].map(unwatchWorkspace))
}

/** Force an immediate tree rebuild and broadcast. Use after our own mutations
 *  (create/rename/delete) to avoid relying on flaky watcher events on network
 *  shares (WSL 9P, SMB) where chokidar may miss unlink/add. */
export async function refreshNow(
  root: string,
  window: BrowserWindow | null,
  changes: PendingChange[] = []
): Promise<void> {
  try {
    const tree: FolderEntry = await buildTree(root)
    if (window && !window.isDestroyed()) {
      const event: WorkspaceChangeEvent = { root, tree }
      window.webContents.send(IpcChannels.workspaceChanged, event)
    }
    if (changes.length > 0) {
      await applyChanges(root, window, changes)
    }
  } catch (err) {
    console.error('[watcher] manual refresh failed:', err)
  }
}
