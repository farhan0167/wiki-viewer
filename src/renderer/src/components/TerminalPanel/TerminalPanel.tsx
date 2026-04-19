import { useCallback, useEffect, useMemo, useRef } from 'react'
import { Plus, X, ChevronDown } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import type { TerminalSession } from '@shared/types'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useSettingsStore } from '@renderer/stores/settings'
import { findEntryByPath } from '@renderer/lib/tree'
import { dirname } from '@renderer/lib/path'

const THEME_LIGHT = {
  background: '#ffffff',
  foreground: '#37352f',
  cursor: '#37352f',
  cursorAccent: '#ffffff',
  selectionBackground: 'rgba(35, 131, 226, 0.18)',
  black: '#37352f',
  red: '#d44c47',
  green: '#448361',
  yellow: '#bf7818',
  blue: '#2383e2',
  magenta: '#9065b0',
  cyan: '#0e8a8a',
  white: '#cccccc',
  brightBlack: '#787774',
  brightRed: '#e36460',
  brightGreen: '#5a9678',
  brightYellow: '#cf8d38',
  brightBlue: '#529ce9',
  brightMagenta: '#a37ec5',
  brightCyan: '#2ca6a6',
  brightWhite: '#ffffff'
}

const THEME_DARK = {
  background: '#191919',
  foreground: 'rgba(255,255,255,0.88)',
  cursor: 'rgba(255,255,255,0.88)',
  cursorAccent: '#191919',
  selectionBackground: 'rgba(82, 156, 233, 0.25)',
  black: '#3a3a3a',
  red: '#e27773',
  green: '#62b088',
  yellow: '#e5a54c',
  blue: '#529ce9',
  magenta: '#b088d5',
  cyan: '#5fb2b2',
  white: '#d0d0d0',
  brightBlack: '#5a5a5a',
  brightRed: '#ef8e8a',
  brightGreen: '#7cc49d',
  brightYellow: '#f0bc6d',
  brightBlue: '#6ab0ed',
  brightMagenta: '#c3a1de',
  brightCyan: '#7cc0c0',
  brightWhite: '#ffffff'
}

interface XtermEntry {
  term: Terminal
  fit: FitAddon
  container: HTMLDivElement
  disposables: Array<() => void>
  /** Set to true once the initial backlog has been painted. */
  backlogApplied: boolean
}

/** Module-level so re-renders (including StrictMode double-mount) don't recreate terminals. */
const xtermMap = new Map<string, XtermEntry>()

function getTheme(): typeof THEME_LIGHT {
  return document.documentElement.classList.contains('theme-dark') ? THEME_DARK : THEME_LIGHT
}

function ensureXterm(id: string, host: HTMLDivElement): XtermEntry {
  const existing = xtermMap.get(id)
  if (existing) {
    if (existing.container.parentElement !== host) host.appendChild(existing.container)
    return existing
  }
  const container = document.createElement('div')
  container.style.width = '100%'
  container.style.height = '100%'
  host.appendChild(container)

  const term = new Terminal({
    fontFamily:
      "'SF Mono', 'JetBrains Mono', 'Fira Code', ui-monospace, Menlo, Monaco, 'Cascadia Code', 'Roboto Mono', monospace",
    fontSize: 13,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 5000,
    theme: getTheme(),
    allowProposedApi: true
  })
  // Ctrl+C is SIGINT in a terminal, so copy uses Ctrl+Shift+C (Cmd+C on mac).
  // Paste is handled by Electron/the shell's default binding — don't intercept it here.
  // Returning false tells xterm to swallow the event instead of forwarding to the pty.
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true
    const mac = navigator.platform.toUpperCase().includes('MAC')
    const mod = mac ? e.metaKey : e.ctrlKey && e.shiftKey
    if (!mod) return true
    if (e.key.toLowerCase() === 'c') {
      const sel = term.getSelection()
      if (sel) {
        void navigator.clipboard.writeText(sel)
        return false
      }
    }
    return true
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.loadAddon(new WebLinksAddon())
  term.open(container)
  try {
    fit.fit()
  } catch {
    /* element may have zero size on first mount */
  }

  const onDataDisposable = term.onData((data) => {
    void window.api.terminal.write(id, data)
  })
  const onResizeDisposable = term.onResize(({ cols, rows }) => {
    void window.api.terminal.resize(id, cols, rows)
  })

  const entry: XtermEntry = {
    term,
    fit,
    container,
    disposables: [() => onDataDisposable.dispose(), () => onResizeDisposable.dispose()],
    backlogApplied: false
  }
  xtermMap.set(id, entry)
  return entry
}

function destroyXterm(id: string): void {
  const e = xtermMap.get(id)
  if (!e) return
  e.disposables.forEach((d) => d())
  try {
    e.term.dispose()
  } catch {
    /* ignore */
  }
  e.container.remove()
  xtermMap.delete(id)
}

export function TerminalPanel(): React.JSX.Element | null {
  const open = useTerminalStore((s) => s.open)
  const height = useTerminalStore((s) => s.height)
  const sessions = useTerminalStore((s) => s.sessions)
  const activeId = useTerminalStore((s) => s.activeId)
  const support = useTerminalStore((s) => s.support)
  const setHeight = useTerminalStore((s) => s.setHeight)
  const setOpen = useTerminalStore((s) => s.setOpen)
  const setSessions = useTerminalStore((s) => s.setSessions)
  const upsertSession = useTerminalStore((s) => s.upsertSession)
  const removeSession = useTerminalStore((s) => s.removeSession)
  const setActive = useTerminalStore((s) => s.setActive)
  const setSupport = useTerminalStore((s) => s.setSupport)

  const themePref = useSettingsStore((s) => s.settings.theme)
  const workspace = useWorkspaceStore((s) => s.workspace)
  const selectedPath = useWorkspaceStore((s) => {
    const group = s.tabGroups.find((g) => g.id === s.activeGroupId)
    if (!group) return null
    const tab = group.tabs.find((t) => t.id === group.activeTabId)
    return tab?.selectedPath ?? null
  })
  const panelRef = useRef<HTMLDivElement>(null)
  const resizingRef = useRef(false)

  const docDir = useMemo(() => {
    if (!workspace || !selectedPath) return null
    const entry = findEntryByPath(workspace.tree, selectedPath)
    if (!entry) return null
    if (entry.kind === 'document') return dirname(entry.path)
    if (entry.kind === 'bundle') return entry.path
    if (entry.kind === 'database' || entry.kind === 'folder') return entry.path
    if (entry.kind === 'asset') return dirname(entry.path)
    return null
  }, [workspace, selectedPath])

  // Probe support + load existing sessions on first open.
  useEffect(() => {
    if (!open) return
    if (!support) {
      void window.api.terminal.isSupported().then(setSupport)
    }
    void window.api.terminal.list().then(setSessions)
  }, [open, support, setSupport, setSessions])

  // Pipe pty data/exit events to the matching xterm.
  useEffect(() => {
    const offData = window.api.terminal.onData((event) => {
      const entry = xtermMap.get(event.id)
      if (entry) entry.term.write(event.data)
    })
    const offExit = window.api.terminal.onExit((event) => {
      const entry = xtermMap.get(event.id)
      if (entry) {
        const msg = `\r\n\x1b[90m[process exited${
          event.exitCode !== null ? ` with code ${event.exitCode}` : ''
        }]\x1b[0m\r\n`
        entry.term.write(msg)
      }
      removeSession(event.id)
      destroyXterm(event.id)
    })
    return () => {
      offData()
      offExit()
    }
  }, [removeSession])

  // Repaint theme when the app theme flips.
  useEffect(() => {
    const theme = getTheme()
    for (const entry of xtermMap.values()) {
      entry.term.options.theme = theme
    }
  }, [themePref])

  // Drag-to-resize handle.
  const onResizeDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      resizingRef.current = true
      const startY = e.clientY
      const startH = height
      const onMove = (ev: MouseEvent): void => {
        if (!resizingRef.current) return
        const next = startH + (startY - ev.clientY)
        setHeight(next)
      }
      const onUp = (): void => {
        resizingRef.current = false
        document.removeEventListener('mousemove', onMove)
        document.removeEventListener('mouseup', onUp)
      }
      document.addEventListener('mousemove', onMove)
      document.addEventListener('mouseup', onUp)
    },
    [height, setHeight]
  )

  // Create a new terminal in the current doc's dir.
  const handleNew = useCallback(async () => {
    if (support && !support.supported) return
    const cwd = docDir ?? workspace?.root
    try {
      const result = await window.api.terminal.create({ cwd })
      upsertSession(result.session)
      setActive(result.session.id)
    } catch (err) {
      console.error('[terminal] create failed', err)
    }
  }, [docDir, workspace, support, upsertSession, setActive])

  const handleClose = useCallback(
    async (id: string) => {
      await window.api.terminal.dispose(id)
      destroyXterm(id)
      removeSession(id)
    },
    [removeSession]
  )

  // Re-fit the active terminal when the panel size or session changes.
  useEffect(() => {
    if (!open) return
    const id = activeId
    if (!id) return
    const entry = xtermMap.get(id)
    if (!entry) return
    const raf = requestAnimationFrame(() => {
      try {
        entry.fit.fit()
        entry.term.focus()
      } catch {
        /* ignore */
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [open, height, activeId, sessions.length])

  if (!open) return null

  return (
    <div
      ref={panelRef}
      className="relative flex shrink-0 flex-col border-t border-[var(--c-border)] bg-[var(--c-bg)]"
      style={{ height }}
    >
      <div
        onMouseDown={onResizeDown}
        className="absolute -top-[3px] left-0 right-0 z-10 h-[6px] cursor-row-resize hover:bg-[var(--c-accent-soft)]"
        aria-label="Resize terminal"
      />
      <div className="flex items-center justify-between border-b border-[var(--c-border)] bg-[var(--c-bg-muted)] px-2 py-1">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {sessions.length === 0 ? (
            <div className="px-2 text-[12px] text-[var(--c-text-soft)]">No terminals</div>
          ) : (
            sessions.map((s) => (
              <TerminalTab
                key={s.id}
                session={s}
                active={s.id === activeId}
                onSelect={() => setActive(s.id)}
                onClose={() => void handleClose(s.id)}
              />
            ))
          )}
          <button
            onClick={() => void handleNew()}
            disabled={support ? !support.supported : false}
            title={
              support && !support.supported
                ? support.reason ?? 'Terminal not supported on this platform'
                : 'New terminal'
            }
            className="ml-1 inline-flex items-center gap-1 rounded px-2 py-[3px] text-[12px] text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={13} /> New
          </button>
        </div>
        <div className="flex items-center gap-1 pl-2">
          <button
            onClick={() => setOpen(false)}
            title="Hide terminal (Ctrl/⌘ `)"
            className="rounded p-1 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]"
          >
            <ChevronDown size={14} />
          </button>
        </div>
      </div>
      <div className="relative flex-1 overflow-hidden">
        {support && !support.supported ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-[var(--c-text-muted)]">
            <p>Terminal unavailable.</p>
            <p className="max-w-md text-[12px] text-[var(--c-text-soft)]">{support.reason}</p>
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[13px] text-[var(--c-text-soft)]">
            Click <span className="mx-1 font-medium">+ New</span> to open a terminal.
          </div>
        ) : (
          sessions.map((s) => (
            <TerminalHost key={s.id} session={s} active={s.id === activeId} />
          ))
        )}
      </div>
    </div>
  )
}

function TerminalTab({
  session,
  active,
  onSelect,
  onClose
}: {
  session: TerminalSession
  active: boolean
  onSelect: () => void
  onClose: () => void
}): React.JSX.Element {
  const label = session.title
  return (
    <div
      onClick={onSelect}
      onAuxClick={(e) => {
        if (e.button === 1) onClose()
      }}
      className={`group inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded px-2 py-[3px] text-[12px] ${
        active
          ? 'bg-[var(--c-bg-sel)] text-[var(--c-text)]'
          : 'text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]'
      }`}
      title={`${label} · ${session.cwd}`}
    >
      <span className="max-w-[160px] truncate">{label}</span>
      <button
        onClick={(e) => {
          e.stopPropagation()
          onClose()
        }}
        className="rounded p-[1px] text-[var(--c-text-soft)] opacity-0 hover:bg-[var(--c-bg-hover)] hover:text-[var(--c-text)] group-hover:opacity-100"
        aria-label="Close terminal"
      >
        <X size={12} />
      </button>
    </div>
  )
}

function TerminalHost({
  session,
  active
}: {
  session: TerminalSession
  active: boolean
}): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const entry = ensureXterm(session.id, host)
    if (!entry.backlogApplied) {
      entry.backlogApplied = true
      void window.api.terminal.getBacklog(session.id).then((backlog) => {
        if (backlog) entry.term.write(backlog)
      })
    }
    return () => {
      // Intentionally do NOT destroy the term here — StrictMode will remount and
      // we want the pty to keep running in the background. Destruction happens
      // on session close / exit events.
    }
  }, [session.id])

  return (
    <div
      ref={hostRef}
      style={{ display: active ? 'block' : 'none' }}
      className="absolute inset-0"
    />
  )
}
