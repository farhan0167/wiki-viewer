import chokidar, { type FSWatcher } from 'chokidar'
import type { BrowserWindow } from 'electron'
import type { FolderEntry, WorkspaceChangeEvent } from '@shared/types'
import { buildTree } from './workspace'
import { IpcChannels } from '@shared/types'
import { applyChanges } from './indexer'
import { sha256File } from './sync/hash'
import { consumeIfMatches, hasExpected } from './sync/suppression'

interface PendingChange {
  path: string
  removed: boolean
}

interface WatchedWorkspace {
  watcher: FSWatcher
  debounceTimer: NodeJS.Timeout | null
  pending: Map<string, PendingChange>
  quiesced: number
  window: BrowserWindow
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
    pending: new Map(),
    quiesced: 0,
    window
  }
  watched.set(root, entry)

  const scheduleRefresh = (): void => {
    if (entry.quiesced > 0) return
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer)
    entry.debounceTimer = setTimeout(() => {
      entry.debounceTimer = null
      void flushPending(root, entry)
    }, DEBOUNCE_MS)
  }

  const record = async (path: string, removed: boolean): Promise<void> => {
    // Suppression: if sync just wrote this file, skip the event.
    if (!removed && hasExpected(path)) {
      try {
        const actual = await sha256File(path)
        if (consumeIfMatches(path, actual)) return
      } catch {
        // Fall through — treat as normal event.
      }
    }
    if (removed && consumeIfMatches(path, 'deleted')) return
    entry.pending.set(path, { path, removed })
    scheduleRefresh()
  }

  watcher
    .on('add', (p) => void record(p, false))
    .on('addDir', () => scheduleRefresh())
    .on('change', (p) => void record(p, false))
    .on('unlink', (p) => void record(p, true))
    .on('unlinkDir', () => scheduleRefresh())
    .on('error', (err) => console.error('[watcher] error:', err))
}

async function flushPending(root: string, entry: WatchedWorkspace): Promise<void> {
  const changes = [...entry.pending.values()]
  entry.pending.clear()
  try {
    const tree: FolderEntry = await buildTree(root)
    const event: WorkspaceChangeEvent = { root, tree }
    if (!entry.window.isDestroyed()) {
      entry.window.webContents.send(IpcChannels.workspaceChanged, event)
    }
    if (changes.length > 0) {
      await applyChanges(root, entry.window, changes)
    }
  } catch (err) {
    console.error('[watcher] tree rebuild failed:', err)
  }
}

/**
 * Pause debounced refresh for this workspace. Returns a release fn that
 * decrements the quiesce counter and — when the last holder releases —
 * flushes any events that accumulated while paused. Reentrant-safe.
 */
export function quiesceWorkspace(root: string): () => void {
  const entry = watched.get(root)
  if (!entry) return () => {}
  entry.quiesced++
  if (entry.debounceTimer) {
    clearTimeout(entry.debounceTimer)
    entry.debounceTimer = null
  }
  let released = false
  return () => {
    if (released) return
    released = true
    entry.quiesced = Math.max(0, entry.quiesced - 1)
    if (entry.quiesced === 0) {
      // Let any post-rename chokidar events land before flushing.
      entry.debounceTimer = setTimeout(() => {
        entry.debounceTimer = null
        void flushPending(root, entry)
      }, DEBOUNCE_MS)
    }
  }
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
