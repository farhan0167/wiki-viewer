/**
 * Credential resolution per spec §Credentials.
 *
 *   Packaged: safeStorage only. No env fallback — a packaged app must never
 *   silently pick up AWS_* from the developer's shell.
 *
 *   Dev: WIKIVIEW_-prefixed env → safeStorage fallback. The SDK's default
 *   credential chain (AWS_*, ~/.aws/credentials default profile, IMDS) is
 *   deliberately NOT used — resolution is always explicit.
 *
 * Ciphertext lives at `<workspace>/.wikiview/credentials.enc`. The encryption
 * key is held by the OS keychain via Electron's safeStorage (DPAPI on
 * Windows, Keychain on macOS, libsecret on Linux).
 */

import { promises as fs } from 'fs'
import { join } from 'path'
import { app, safeStorage } from 'electron'

export interface ResolvedCredentials {
  accessKeyId: string
  secretAccessKey: string
}

function credentialsPath(workspaceRoot: string): string {
  return join(workspaceRoot, '.wikiview', 'credentials.enc')
}

function fromEnv(): ResolvedCredentials | null {
  const id = process.env.WIKIVIEW_AWS_ACCESS_KEY_ID
  const secret = process.env.WIKIVIEW_AWS_SECRET_ACCESS_KEY
  if (id && secret) return { accessKeyId: id, secretAccessKey: secret }
  return null
}

async function readFromSafeStorage(
  workspaceRoot: string
): Promise<ResolvedCredentials | null> {
  if (!safeStorage.isEncryptionAvailable()) return null
  let ciphertext: Buffer
  try {
    ciphertext = await fs.readFile(credentialsPath(workspaceRoot))
  } catch {
    return null
  }
  try {
    const plain = safeStorage.decryptString(ciphertext)
    const parsed = JSON.parse(plain) as ResolvedCredentials
    if (!parsed.accessKeyId || !parsed.secretAccessKey) return null
    return parsed
  } catch {
    return null
  }
}

export async function resolveCredentials(
  workspaceRoot: string
): Promise<ResolvedCredentials | null> {
  if (app.isPackaged) {
    return readFromSafeStorage(workspaceRoot)
  }
  const env = fromEnv()
  if (env) return env
  return readFromSafeStorage(workspaceRoot)
}

export async function setCredentials(
  workspaceRoot: string,
  creds: ResolvedCredentials
): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      'System keychain unavailable — on Linux install libsecret and unlock your keyring.'
    )
  }
  const ciphertext = safeStorage.encryptString(JSON.stringify(creds))
  await fs.mkdir(join(workspaceRoot, '.wikiview'), { recursive: true })
  await fs.writeFile(credentialsPath(workspaceRoot), ciphertext)
}

export async function hasCredentials(workspaceRoot: string): Promise<boolean> {
  if (!app.isPackaged && fromEnv()) return true
  try {
    await fs.access(credentialsPath(workspaceRoot))
    return true
  } catch {
    return false
  }
}
