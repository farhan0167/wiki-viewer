import { create } from 'zustand'
import { DEFAULT_SETTINGS, type AppSettings, type ThemePreference } from '@shared/types'

interface SettingsState {
  settings: AppSettings
  loaded: boolean
  load(): Promise<void>
  setTheme(theme: ThemePreference): Promise<void>
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: { ...DEFAULT_SETTINGS },
  loaded: false,

  load: async () => {
    try {
      const s = await window.api.settings.read()
      set({ settings: s, loaded: true })
      applyTheme(s.theme)
    } catch {
      set({ loaded: true })
      applyTheme(DEFAULT_SETTINGS.theme)
    }
  },

  setTheme: async (theme) => {
    const next: AppSettings = { ...get().settings, theme }
    const saved = await window.api.settings.write(next)
    set({ settings: saved })
    applyTheme(saved.theme)
  }
}))

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

export function applyTheme(pref: ThemePreference): void {
  const dark = pref === 'dark' || (pref === 'system' && systemPrefersDark())
  const root = document.documentElement
  if (dark) root.classList.add('theme-dark')
  else root.classList.remove('theme-dark')
}

/** Listen to system theme changes; call once at app startup. */
export function wireSystemThemeListener(getPref: () => ThemePreference): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const handler = (): void => {
    if (getPref() === 'system') applyTheme('system')
  }
  mq.addEventListener('change', handler)
  return () => mq.removeEventListener('change', handler)
}
