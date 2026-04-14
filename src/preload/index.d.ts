import { ElectronAPI } from '@electron-toolkit/preload'
import type { WikiViewApi } from '@shared/types'

declare global {
  interface Window {
    electron: ElectronAPI
    api: WikiViewApi
  }
}
