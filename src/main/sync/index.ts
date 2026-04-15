/**
 * Sync module public entry. Owns IPC registration, the in-memory status
 * singleton, and (in later phases) the interval scheduler.
 *
 * Ticks are serialized — `inFlight` guards concurrent `syncNow` calls so we
 * never have two manifest commits racing from the same device.
 */

import { ipcMain, type BrowserWindow } from 'electron'
import {
  IpcChannels,
  type OpenWorkspaceResult,
  type SyncCloneArgs,
  type SyncConfig,
  type SyncConflictBatch,
  type SyncFirstSyncProbe,
  type SyncGcResult,
  type SyncRemote,
  type SyncResult,
  type SyncStatus,
  type SyncTestConnectionResult,
  type Workspace
} from '@shared/types'
import { cloneFromRemote } from './clone'
import {
  readConfig,
  writeConfig,
  normalizePrefix
} from './config'
import { deleteConflictBatch, listConflicts } from './conflicts'
import {
  hasCredentials as hasWorkspaceCredentials,
  resolveCredentials,
  setCredentials as writeCredentials
} from './credentials'
import {
  probeFirstSync,
  runOrphanGc,
  runReplaceRemoteTick,
  runSyncTick,
  testConnection
} from './engine'
import type { SyncInterval } from '@shared/types'

let currentStatus: SyncStatus = {
  state: 'idle',
  lastSyncedAt: null,
  lastError: null
}
let inFlight = false

// Scheduler state. One timer per process — sync is single-workspace, so a
// singleton is fine. `timerRoot` lets us ignore stale timer fires after a
// workspace switch.
let timer: NodeJS.Timeout | null = null
let timerRoot: string | null = null

const INTERVAL_MS: Record<SyncInterval, number | null> = {
  manual: null,
  '30s': 30_000,
  '2m': 120_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000
}

function clearScheduledTick(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  timerRoot = null
}

async function rescheduleSync(ctx: SyncContext): Promise<void> {
  clearScheduledTick()
  const root = ctx.getActiveRoot()
  if (!root) return
  const config = await readConfig(root)
  if (!config?.enabled) return
  const ms = INTERVAL_MS[config.interval]
  if (ms === null) return
  scheduleTick(ctx, root, ms)
}

function scheduleTick(ctx: SyncContext, root: string, ms: number): void {
  timerRoot = root
  timer = setTimeout(() => {
    timer = null
    // Bail if the workspace changed under us between scheduling and firing.
    if (timerRoot !== ctx.getActiveRoot()) {
      timerRoot = null
      return
    }
    void (async () => {
      try {
        if (!inFlight) {
          await runTickWithStatus(ctx, 'auto')
        }
      } catch {
        // Status broadcast already carries the error; swallow so the
        // scheduler keeps running rather than dying on a transient failure.
      } finally {
        // Chain the next tick using the *current* interval, in case the
        // user changed it mid-run.
        void rescheduleSync(ctx)
      }
    })()
  }, ms)
}

/**
 * Shared tick body used by both `sync.now` (manual) and the scheduler.
 * Broadcasts status transitions and flips `inFlight`. Never throws — it
 * records errors into the status singleton and returns undefined so
 * scheduler callers can ignore failures.
 */
async function runTickWithStatus(
  ctx: SyncContext,
  trigger: 'manual' | 'auto'
): Promise<SyncResult | undefined> {
  const root = ctx.getActiveRoot()
  if (!root) {
    if (trigger === 'manual') throw new Error('No active workspace')
    return undefined
  }
  if (inFlight) {
    if (trigger === 'manual') throw new Error('A sync is already in progress')
    return undefined
  }
  inFlight = true
  const window = ctx.getWindow()
  broadcast(window, {
    state: 'syncing',
    lastSyncedAt: currentStatus.lastSyncedAt,
    lastError: null
  })
  try {
    const result = await runSyncTick(root, window, (phase, done, total, bytes) => {
      broadcast(window, {
        state: 'syncing',
        lastSyncedAt: currentStatus.lastSyncedAt,
        lastError: null,
        inFlight: { phase, done, total, bytes }
      })
    })
    const syncedAt = new Date().toISOString()
    broadcast(window, { state: 'idle', lastSyncedAt: syncedAt, lastError: null })
    return result
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    broadcast(window, {
      state: 'error',
      lastSyncedAt: currentStatus.lastSyncedAt,
      lastError: msg
    })
    if (trigger === 'manual') throw err
    return undefined
  } finally {
    inFlight = false
  }
}

function broadcast(window: BrowserWindow | null, status: SyncStatus): void {
  currentStatus = status
  if (window && !window.isDestroyed()) {
    window.webContents.send(IpcChannels.syncStatusChanged, status)
  }
}

export interface SyncContext {
  getActiveRoot: () => string | null
  getWindow: () => BrowserWindow | null
  /** Caller-supplied bridge into main's `openWorkspaceAt`, so the clone
   *  handler can finish by opening the freshly-cloned directory. */
  openWorkspace: (root: string) => Promise<Workspace>
}

function requireRoot(ctx: SyncContext): string {
  const root = ctx.getActiveRoot()
  if (!root) throw new Error('No active workspace')
  return root
}

function normalizeConfigInput(config: SyncConfig): SyncConfig {
  return {
    ...config,
    remote: { ...config.remote, prefix: normalizePrefix(config.remote.prefix) }
  }
}

export function registerSyncIpc(ctx: SyncContext): void {
  ipcMain.handle(IpcChannels.syncGetConfig, async (): Promise<SyncConfig | null> => {
    const root = requireRoot(ctx)
    return readConfig(root)
  })

  ipcMain.handle(
    IpcChannels.syncSetConfig,
    async (_event, config: SyncConfig): Promise<void> => {
      const root = requireRoot(ctx)
      await writeConfig(root, normalizeConfigInput(config))
      // Reflect new enabled/disabled state in the status singleton.
      broadcast(ctx.getWindow(), {
        ...currentStatus,
        state: config.enabled ? 'idle' : 'disabled'
      })
      // Interval/enabled may have changed — reschedule or cancel.
      await rescheduleSync(ctx)
    }
  )

  ipcMain.handle(
    IpcChannels.syncSetCredentials,
    async (
      _event,
      creds: { accessKeyId: string; secretAccessKey: string }
    ): Promise<void> => {
      const root = requireRoot(ctx)
      if (!creds.accessKeyId || !creds.secretAccessKey) {
        throw new Error('Access key and secret are required')
      }
      await writeCredentials(root, creds)
    }
  )

  ipcMain.handle(IpcChannels.syncHasCredentials, async (): Promise<boolean> => {
    const root = requireRoot(ctx)
    return hasWorkspaceCredentials(root)
  })

  ipcMain.handle(
    IpcChannels.syncTestConnection,
    async (): Promise<SyncTestConnectionResult> => {
      const root = requireRoot(ctx)
      const config = await readConfig(root)
      if (!config) return { ok: false, error: 'No sync config saved yet' }
      const creds = await resolveCredentials(root)
      if (!creds) return { ok: false, error: 'No credentials' }
      return testConnection(config, creds)
    }
  )

  ipcMain.handle(IpcChannels.syncNow, async (): Promise<SyncResult> => {
    requireRoot(ctx)
    const result = await runTickWithStatus(ctx, 'manual')
    // `runTickWithStatus` only returns undefined in the `auto` branch.
    return result as SyncResult
  })

  ipcMain.handle(IpcChannels.syncGetStatus, async (): Promise<SyncStatus> => {
    return currentStatus
  })

  ipcMain.handle(
    IpcChannels.syncTestConnectionDirect,
    async (
      _event,
      args: {
        remote: SyncRemote
        credentials: { accessKeyId: string; secretAccessKey: string }
      }
    ): Promise<SyncTestConnectionResult> => {
      const remote = { ...args.remote, prefix: normalizePrefix(args.remote.prefix) }
      return testConnection({ enabled: true, interval: 'manual', remote }, args.credentials)
    }
  )

  ipcMain.handle(
    IpcChannels.syncProbeFirstSync,
    async (): Promise<SyncFirstSyncProbe> => {
      const root = requireRoot(ctx)
      return probeFirstSync(root)
    }
  )

  ipcMain.handle(IpcChannels.syncReplaceRemote, async (): Promise<SyncResult> => {
    const root = requireRoot(ctx)
    if (inFlight) throw new Error('A sync is already in progress')
    inFlight = true
    const window = ctx.getWindow()
    broadcast(window, {
      state: 'syncing',
      lastSyncedAt: currentStatus.lastSyncedAt,
      lastError: null
    })
    try {
      const result = await runReplaceRemoteTick(
        root,
        window,
        (phase, done, total, bytes) => {
          broadcast(window, {
            state: 'syncing',
            lastSyncedAt: currentStatus.lastSyncedAt,
            lastError: null,
            inFlight: { phase, done, total, bytes }
          })
        }
      )
      const syncedAt = new Date().toISOString()
      broadcast(window, { state: 'idle', lastSyncedAt: syncedAt, lastError: null })
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      broadcast(window, {
        state: 'error',
        lastSyncedAt: currentStatus.lastSyncedAt,
        lastError: msg
      })
      throw err
    } finally {
      inFlight = false
    }
  })

  ipcMain.handle(
    IpcChannels.syncListConflicts,
    async (): Promise<SyncConflictBatch[]> => {
      const root = requireRoot(ctx)
      return listConflicts(root)
    }
  )

  ipcMain.handle(
    IpcChannels.syncDeleteConflictBatch,
    async (_event, ts: string): Promise<void> => {
      const root = requireRoot(ctx)
      await deleteConflictBatch(root, ts)
    }
  )

  ipcMain.handle(
    IpcChannels.syncRunOrphanGc,
    async (
      _event,
      args?: { safetyWindowDays?: number }
    ): Promise<SyncGcResult> => {
      const root = requireRoot(ctx)
      if (inFlight) throw new Error('A sync is already in progress')
      inFlight = true
      try {
        return await runOrphanGc(root, args ?? {})
      } finally {
        inFlight = false
      }
    }
  )

  ipcMain.handle(
    IpcChannels.syncCloneFromRemote,
    async (_event, args: SyncCloneArgs): Promise<OpenWorkspaceResult> => {
      const window = ctx.getWindow()
      broadcast(window, {
        state: 'syncing',
        lastSyncedAt: null,
        lastError: null,
        inFlight: { phase: 'download', done: 0, total: 0 }
      })
      try {
        const { workspacePath } = await cloneFromRemote(args, (phase, done, total) => {
          broadcast(window, {
            state: 'syncing',
            lastSyncedAt: null,
            lastError: null,
            inFlight: { phase: phase === 'manifest' ? 'manifest' : 'download', done, total }
          })
        })
        const workspace = await ctx.openWorkspace(workspacePath)
        broadcast(window, {
          state: 'idle',
          lastSyncedAt: new Date().toISOString(),
          lastError: null
        })
        return { workspace, cancelled: false }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        broadcast(window, { state: 'error', lastSyncedAt: null, lastError: msg })
        throw err
      }
    }
  )
}

/** Called from main/index.ts when a workspace is opened, to initialize
 *  status and (re)arm the scheduler. Safe to call on every workspace
 *  switch — any in-flight timer for the old workspace is cleared. */
export async function initSyncForWorkspace(ctx: SyncContext): Promise<void> {
  clearScheduledTick()
  const root = ctx.getActiveRoot()
  if (!root) return
  const config = await readConfig(root)
  broadcast(ctx.getWindow(), {
    state: config?.enabled ? 'idle' : 'disabled',
    lastSyncedAt: null,
    lastError: null
  })
  await rescheduleSync(ctx)
}
