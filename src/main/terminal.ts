import { existsSync, statSync } from 'fs'
import { execFileSync } from 'child_process'
import * as os from 'os'
import * as pty from 'node-pty'
import type { BrowserWindow } from 'electron'
import { IpcChannels, type TerminalSession } from '@shared/types'

interface Session {
  id: string
  pty: pty.IPty
  cwd: string
  shell: string
  title: string
  cols: number
  rows: number
  /** Ring buffer of recent output so reattach shows scrollback. */
  backlog: string[]
  backlogBytes: number
}

const MAX_BACKLOG_BYTES = 1 << 20 // 1 MiB per session.
const DEFAULT_COLS = 80
const DEFAULT_ROWS = 24

const sessions = new Map<string, Session>()
let nextId = 1
let mainWindow: BrowserWindow | null = null

export function setTerminalWindow(win: BrowserWindow | null): void {
  mainWindow = win
}

function broadcast(channel: string, payload: unknown): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(channel, payload)
}

function pushBacklog(session: Session, chunk: string): void {
  session.backlog.push(chunk)
  session.backlogBytes += chunk.length
  while (session.backlogBytes > MAX_BACKLOG_BYTES && session.backlog.length > 1) {
    const dropped = session.backlog.shift()!
    session.backlogBytes -= dropped.length
  }
}

function toPublic(s: Session): TerminalSession {
  return {
    id: s.id,
    cwd: s.cwd,
    shell: s.shell,
    title: s.title,
    cols: s.cols,
    rows: s.rows
  }
}

// ───────────────────────── Platform detection ─────────────────────────

interface WslInfo {
  available: boolean
  /** The default distro name to pass via `-d`, or null to let wsl pick. */
  defaultDistro: string | null
  reason?: string
}

let wslCache: WslInfo | null = null

function detectWsl(): WslInfo {
  if (wslCache) return wslCache
  try {
    const raw = execFileSync('wsl.exe', ['-l', '-q'], {
      encoding: 'utf16le',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 5000
    })
    const distros = raw
      .split(/\r?\n/)
      .map((l) => l.replace(/\u0000/g, '').trim())
      .filter((l) => l.length > 0)
    if (distros.length === 0) {
      wslCache = {
        available: false,
        defaultDistro: null,
        reason: 'WSL is installed but has no Linux distributions registered.'
      }
    } else {
      wslCache = { available: true, defaultDistro: distros[0] }
    }
  } catch {
    // Don't cache failure — WSL may not be in PATH yet on a cold boot.
    // Next call will retry, and once WSL is ready it will cache successfully.
    return {
      available: false,
      defaultDistro: null,
      reason:
        'WSL was not detected. Install WSL2 and a Linux distribution (wsl --install) to use the terminal on Windows.'
    }
  }
  return wslCache
}

/** Convert `C:\foo\bar baz` → `/mnt/c/foo/bar baz` for passing to `wsl.exe --cd`. */
function toWslPath(winPath: string): string {
  const normalized = winPath.replace(/\\/g, '/')
  const wslUnc = /^\/\/(?:wsl\.localhost|wsl\$)\/[^/]+(\/.*)?$/.exec(normalized)
  if (wslUnc) {
    return wslUnc[1] || '/'
  }
  const drive = /^([a-zA-Z]):\/(.*)$/.exec(normalized)
  if (drive) {
    const [, letter, rest] = drive
    return `/mnt/${letter.toLowerCase()}/${rest}`
  }
  return normalized
}

export function isTerminalSupported(): { supported: boolean; reason?: string } {
  if (process.platform !== 'win32') return { supported: true }
  const wsl = detectWsl()
  return wsl.available ? { supported: true } : { supported: false, reason: wsl.reason }
}

// ───────────────────────── Shell + spawn ─────────────────────────

interface SpawnPlan {
  shell: string
  args: string[]
  cwd: string
  env: Record<string, string>
  /** Title shown on the tab (shell basename or "wsl" etc.). */
  title: string
}

function resolveCwd(requested: string | undefined): string {
  if (requested) {
    try {
      if (existsSync(requested) && statSync(requested).isDirectory()) return requested
    } catch {
      // fall through
    }
  }
  return os.homedir()
}

function planSpawn(requestedCwd: string | undefined): SpawnPlan {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') env[k] = v
  }
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'

  const cwd = resolveCwd(requestedCwd)

  if (process.platform === 'win32') {
    const wsl = detectWsl()
    if (!wsl.available) {
      throw new Error(wsl.reason ?? 'WSL unavailable')
    }
    const args: string[] = []
    if (wsl.defaultDistro) args.push('-d', wsl.defaultDistro)
    args.push('--cd', toWslPath(cwd))
    return {
      shell: 'wsl.exe',
      args,
      cwd,
      env,
      title: wsl.defaultDistro ? `wsl: ${wsl.defaultDistro}` : 'wsl'
    }
  }

  if (process.platform === 'darwin') {
    const shell = env.SHELL || '/bin/zsh'
    return { shell, args: ['-l'], cwd, env, title: basename(shell) }
  }

  const shell = env.SHELL || '/bin/bash'
  return { shell, args: [], cwd, env, title: basename(shell) }
}

function basename(p: string): string {
  const i = p.lastIndexOf('/')
  return i >= 0 ? p.slice(i + 1) : p
}


// ───────────────────────── Public API ─────────────────────────

export interface CreateOptions {
  cwd?: string
  cols?: number
  rows?: number
}

export function createSession(opts: CreateOptions): {
  session: TerminalSession
  backlog: string
} {
  const plan = planSpawn(opts.cwd)
  const cols = Math.max(20, opts.cols ?? DEFAULT_COLS)
  const rows = Math.max(4, opts.rows ?? DEFAULT_ROWS)

  const ptyProcess = pty.spawn(plan.shell, plan.args, {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: plan.cwd,
    env: plan.env
  })

  const id = `t${nextId++}`
  const session: Session = {
    id,
    pty: ptyProcess,
    cwd: plan.cwd,
    shell: plan.shell,
    title: plan.title,
    cols,
    rows,
    backlog: [],
    backlogBytes: 0
  }

  ptyProcess.onData((data) => {
    pushBacklog(session, data)
    broadcast(IpcChannels.terminalData, { id, data })
  })

  ptyProcess.onExit(({ exitCode, signal }) => {
    broadcast(IpcChannels.terminalExit, { id, exitCode, signal: signal ?? null })
    sessions.delete(id)
  })

  sessions.set(id, session)
  return { session: toPublic(session), backlog: '' }
}

export function writeSession(id: string, data: string): void {
  const s = sessions.get(id)
  if (!s) return
  s.pty.write(data)
}

export function resizeSession(id: string, cols: number, rows: number): void {
  const s = sessions.get(id)
  if (!s) return
  const c = Math.max(20, cols | 0)
  const r = Math.max(4, rows | 0)
  try {
    s.pty.resize(c, r)
    s.cols = c
    s.rows = r
  } catch {
    // pty may have exited between write and resize; ignore.
  }
}

export function disposeSession(id: string): void {
  const s = sessions.get(id)
  if (!s) return
  sessions.delete(id)
  try {
    s.pty.kill()
  } catch {
    // already gone
  }
}

export function listSessions(): TerminalSession[] {
  return [...sessions.values()].map(toPublic)
}

export function getBacklog(id: string): string {
  const s = sessions.get(id)
  return s ? s.backlog.join('') : ''
}

export function disposeAll(): void {
  for (const s of sessions.values()) {
    try {
      s.pty.kill()
    } catch {
      // ignore
    }
  }
  sessions.clear()
}
