import { promises as fs } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { DEFAULT_SETTINGS, type AppSettings, type ThemePreference } from '@shared/types'

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function normalize(input: unknown): AppSettings {
  const o = (input ?? {}) as Partial<AppSettings>
  const theme: ThemePreference =
    o.theme === 'light' || o.theme === 'dark' || o.theme === 'system' ? o.theme : 'system'
  return { theme }
}

export async function readSettings(): Promise<AppSettings> {
  try {
    const raw = await fs.readFile(settingsPath(), 'utf8')
    return normalize(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function writeSettings(next: AppSettings): Promise<AppSettings> {
  const clean = normalize(next)
  await fs.mkdir(app.getPath('userData'), { recursive: true })
  await fs.writeFile(settingsPath(), JSON.stringify(clean, null, 2), 'utf8')
  return clean
}
