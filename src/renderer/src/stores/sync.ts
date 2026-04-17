import { create } from 'zustand'
import type { SyncConfig, SyncStatus } from '@shared/types'

interface SyncState {
  status: SyncStatus
  config: SyncConfig | null
  hasCredentials: boolean
  loaded: boolean
  setStatus(status: SyncStatus): void
  load(): Promise<void>
}

const INITIAL_STATUS: SyncStatus = {
  state: 'disabled',
  lastSyncedAt: null,
  lastError: null
}

export const useSyncStore = create<SyncState>((set) => ({
  status: INITIAL_STATUS,
  config: null,
  hasCredentials: false,
  loaded: false,

  setStatus: (status) => set({ status }),

  load: async () => {
    try {
      const [status, config, hasCredentials] = await Promise.all([
        window.api.sync.getStatus(),
        window.api.sync.getConfig(),
        window.api.sync.hasCredentials()
      ])
      set({ status, config, hasCredentials, loaded: true })
    } catch {
      set({ loaded: true })
    }
  }
}))
