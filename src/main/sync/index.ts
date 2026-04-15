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
import {
  hasCredentials as hasWorkspaceCredentials,
  resolveCredentials,
  setCredentials as writeCredentials
} from './credentials'
import { runSyncTick, testConnection } from './engine'

let currentStatus: SyncStatus = {
  state: 'idle',
  lastSyncedAt: null,
  lastError: null
}
let inFlight = false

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
      const result = await runSyncTick(root, window, (phase, done, total) => {
        broadcast(window, {
          state: 'syncing',
          lastSyncedAt: currentStatus.lastSyncedAt,
          lastError: null,
          inFlight: { phase, done, total }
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
      throw err
    } finally {
      inFlight = false
    }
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

/** Called from main/index.ts when a workspace is opened, to initialize status. */
export async function initSyncForWorkspace(ctx: SyncContext): Promise<void> {
  const root = ctx.getActiveRoot()
  if (!root) return
  const config = await readConfig(root)
  broadcast(ctx.getWindow(), {
    state: config?.enabled ? 'idle' : 'disabled',
    lastSyncedAt: null,
    lastError: null
  })
}
