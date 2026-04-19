import { create } from 'zustand'
import type { TerminalSession } from '@shared/types'

/**
 * Terminal-panel UI state. The actual pty sessions live in the main process;
 * this store only tracks *what we know* about them for tabbing + layout.
 * xterm.js Terminal instances are kept in a module-local Map (not reactive) —
 * see TerminalPanel.
 */
interface TerminalState {
  /** Panel open/closed. */
  open: boolean
  /** Panel height in px. Persisted across opens via localStorage. */
  height: number
  /** Known session metadata, in creation order. */
  sessions: TerminalSession[]
  /** Currently focused session id, or null if none. */
  activeId: string | null
  /** Platform support probe result. `null` until first checked. */
  support: { supported: boolean; reason?: string } | null

  setOpen(open: boolean): void
  toggle(): void
  setHeight(height: number): void
  setSupport(s: { supported: boolean; reason?: string }): void
  setSessions(sessions: TerminalSession[]): void
  upsertSession(s: TerminalSession): void
  removeSession(id: string): void
  setActive(id: string | null): void
}

const HEIGHT_KEY = 'wv.terminal.height'
const DEFAULT_HEIGHT = 280
const MIN_HEIGHT = 120
const MAX_HEIGHT = 1200

function readHeight(): number {
  if (typeof window === 'undefined') return DEFAULT_HEIGHT
  const raw = window.localStorage.getItem(HEIGHT_KEY)
  if (!raw) return DEFAULT_HEIGHT
  const n = Number.parseInt(raw, 10)
  if (!Number.isFinite(n)) return DEFAULT_HEIGHT
  return clamp(n)
}

function clamp(n: number): number {
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, n))
}

export const useTerminalStore = create<TerminalState>((set) => ({
  open: false,
  height: readHeight(),
  sessions: [],
  activeId: null,
  support: null,

  setOpen: (open) => set(() => ({ open })),
  toggle: () => set((s) => ({ open: !s.open })),
  setHeight: (height) => {
    const clamped = clamp(height)
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(HEIGHT_KEY, String(clamped))
    }
    set(() => ({ height: clamped }))
  },
  setSupport: (support) => set(() => ({ support })),
  setSessions: (sessions) =>
    set((s) => ({
      sessions,
      activeId:
        s.activeId && sessions.some((x) => x.id === s.activeId)
          ? s.activeId
          : sessions[0]?.id ?? null
    })),
  upsertSession: (session) =>
    set((s) => {
      const idx = s.sessions.findIndex((x) => x.id === session.id)
      let next: TerminalSession[]
      if (idx === -1) {
        next = [...s.sessions, session]
      } else {
        next = s.sessions.slice()
        next[idx] = session
      }
      return { sessions: next, activeId: s.activeId ?? session.id }
    }),
  removeSession: (id) =>
    set((s) => {
      const next = s.sessions.filter((x) => x.id !== id)
      let activeId = s.activeId
      if (activeId === id) activeId = next[next.length - 1]?.id ?? null
      return { sessions: next, activeId }
    }),
  setActive: (id) => set(() => ({ activeId: id }))
}))
