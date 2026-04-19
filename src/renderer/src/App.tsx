import { Fragment, useEffect, useRef, useState } from 'react'
import { CloudDownload, FolderOpen } from 'lucide-react'
import { useWorkspaceStore } from './stores/workspace'
import { useSchemaStore } from './stores/schema'
import { useIndexStore } from './stores/index'
import { useLinksStore } from './stores/links'
import { useSettingsStore, wireSystemThemeListener } from './stores/settings'
import { useSyncStore } from './stores/sync'
import { Sidebar } from './components/Sidebar/Sidebar'
import { CommandPalette } from './components/CommandPalette/CommandPalette'
import { SyncSettings } from './components/SyncSettings/SyncSettings'
import { CloneFromRemote } from './components/CloneFromRemote/CloneFromRemote'
import { ProjectNamePrompt } from './components/ProjectNamePrompt/ProjectNamePrompt'
import { TerminalPanel } from './components/TerminalPanel/TerminalPanel'
import { ContentPane } from './components/ContentPane/ContentPane'
import { PaneSplitter } from './components/ContentPane/PaneSplitter'
import { useTerminalStore } from './stores/terminal'
import { navigateToPath as navigateToPathHelper } from './lib/navigate'
import { hydrateTabGroups, serializeState, toAbsolute } from './lib/persistWorkspaceState'

function App(): React.JSX.Element {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const tabGroups = useWorkspaceStore((s) => s.tabGroups)
  const activeGroupId = useWorkspaceStore((s) => s.activeGroupId)
  const error = useWorkspaceStore((s) => s.error)
  const setWorkspace = useWorkspaceStore((s) => s.setWorkspace)
  const setTree = useWorkspaceStore((s) => s.setTree)
  const setWorkspaceName = useWorkspaceStore((s) => s.setName)
  const setError = useWorkspaceStore((s) => s.setError)
  const goBack = useWorkspaceStore((s) => s.goBack)
  const goForward = useWorkspaceStore((s) => s.goForward)
  const setActiveGroup = useWorkspaceStore((s) => s.setActiveGroup)
  const splitGroup = useWorkspaceStore((s) => s.splitGroup)
  const loadSchema = useSchemaStore((s) => s.load)
  const loadIndex = useIndexStore((s) => s.load)
  const setIndex = useIndexStore((s) => s.setDocuments)
  const loadLinks = useLinksStore((s) => s.load)
  const applyLinks = useLinksStore((s) => s.apply)
  const loadSettings = useSettingsStore((s) => s.load)
  const themePref = useSettingsStore((s) => s.settings.theme)
  const loadSync = useSyncStore((s) => s.load)
  const setSyncStatus = useSyncStore((s) => s.setStatus)
  const toggleTerminal = useTerminalStore((s) => s.toggle)

  const [externalChangeToken, setExternalChangeToken] = useState(0)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [syncSettingsOpen, setSyncSettingsOpen] = useState(false)
  const [cloneOpen, setCloneOpen] = useState(false)
  const [splitRatio, setSplitRatio] = useState(0.5)

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  useEffect(() => {
    return wireSystemThemeListener(() => themePref)
  }, [themePref])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await window.api.workspace.openLast()
      if (!cancelled && result.workspace) setWorkspace(result.workspace)
    })()
    return () => {
      cancelled = true
    }
  }, [setWorkspace])

  useEffect(() => {
    if (!workspace) return
    void loadSchema()
    void loadIndex()
    void loadLinks()
    void loadSync()
  }, [workspace, loadSchema, loadIndex, loadLinks, loadSync])

  // Hydrate persisted tab/group layout when a workspace opens. Runs once per
  // `workspace.root` change; the store's `hydrated` flag gates the saver so
  // we don't immediately overwrite the file with the initial default state.
  useEffect(() => {
    if (!workspace) return
    // `workspace` identity changes on every tree refresh (setTree spreads a new
    // object), but hydration should run at most once per mount — otherwise we
    // re-read the persisted state and clobber live expand/tab state, and can
    // race the 500ms debounced saver.
    if (useWorkspaceStore.getState().hydrated) return
    let cancelled = false
    void (async () => {
      try {
        const state = await window.api.workspaceState.read(workspace.root)
        if (cancelled || !state) {
          useWorkspaceStore.getState().markHydrated()
          return
        }
        const groups = hydrateTabGroups(state.tabGroups, workspace.root)
        const expandedAbs = state.expanded
          ?.map((rel) => toAbsolute(rel, workspace.root))
          .filter((p): p is string => p !== null)
        useWorkspaceStore
          .getState()
          .hydrateLayout(groups, state.activeGroupId, expandedAbs)
        if (typeof state.splitRatio === 'number' && isFinite(state.splitRatio)) {
          setSplitRatio(Math.max(0.15, Math.min(0.85, state.splitRatio)))
        }
      } catch {
        useWorkspaceStore.getState().markHydrated()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspace])

  // Keep the latest splitRatio readable by the saver without re-binding the
  // Zustand subscription on every drag frame.
  const splitRatioRef = useRef(splitRatio)
  splitRatioRef.current = splitRatio

  // Debounced persistence of tab/group layout. Subscribes to store changes
  // directly (not React state) so we only write when the layout actually
  // shifts. 500ms debounce balances responsiveness vs. disk thrash.
  useEffect(() => {
    if (!workspace) return
    let timer: number | null = null
    const scheduleSave = (): void => {
      if (timer != null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        const s = useWorkspaceStore.getState()
        if (!s.hydrated || !s.workspace) return
        const payload = serializeState(
          s.tabGroups,
          s.activeGroupId,
          splitRatioRef.current,
          s.expanded,
          s.workspace.root
        )
        void window.api.workspaceState.write(s.workspace.root, payload)
      }, 500)
    }
    const unsub = useWorkspaceStore.subscribe((state, prev) => {
      if (!state.hydrated) return
      if (
        state.tabGroups !== prev.tabGroups ||
        state.activeGroupId !== prev.activeGroupId ||
        state.expanded !== prev.expanded
      ) {
        scheduleSave()
      }
    })
    return () => {
      unsub()
      if (timer != null) window.clearTimeout(timer)
    }
  }, [workspace])

  // Persist splitRatio changes on their own timer so the subscription effect
  // above isn't torn down on every drag frame.
  useEffect(() => {
    if (!workspace) return
    const t = window.setTimeout(() => {
      const s = useWorkspaceStore.getState()
      if (!s.hydrated || !s.workspace) return
      const payload = serializeState(
        s.tabGroups,
        s.activeGroupId,
        splitRatio,
        s.expanded,
        s.workspace.root
      )
      void window.api.workspaceState.write(s.workspace.root, payload)
    }, 500)
    return () => window.clearTimeout(t)
  }, [workspace, splitRatio])

  useEffect(() => {
    return window.api.sync.onStatus(setSyncStatus)
  }, [setSyncStatus])


  useEffect(() => {
    if (!workspace) return
    const offTree = window.api.workspace.onChange((event) => {
      if (event.root === workspace.root) {
        setTree(event.tree)
        setExternalChangeToken((n) => n + 1)
      }
    })
    const offIndex = window.api.index.onChange((event) => {
      if (event.root === workspace.root) {
        setIndex(event.root, event.documents)
      }
    })
    const offLinks = window.api.links.onChange((event) => {
      if (event.root === workspace.root) applyLinks(event)
    })
    return () => {
      offTree()
      offIndex()
      offLinks()
    }
  }, [workspace, setTree, setIndex, applyLinks])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'k') {
        // Let CodeMirror handle its own Ctrl-K chords (e.g. Ctrl-K Ctrl-C to comment).
        const target = e.target as Element | null
        if (target?.closest('.cm-editor')) return
        e.preventDefault()
        setPaletteOpen((p) => !p)
        return
      }
      if (mod && e.key === '[') {
        e.preventDefault()
        goBack()
        return
      }
      if (mod && e.key === ']') {
        e.preventDefault()
        goForward()
        return
      }
      if (mod && e.key === '`') {
        e.preventDefault()
        toggleTerminal()
        return
      }
      if (mod && e.key === '\\') {
        e.preventDefault()
        const state = useWorkspaceStore.getState()
        if (state.tabGroups.length === 1) state.splitGroup()
        else state.closeGroup(state.activeGroupId)
        return
      }
      // Ctrl/Cmd+T: new empty tab in the active group.
      if (mod && !e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault()
        useWorkspaceStore.getState().openTab(null)
        return
      }
      // Ctrl/Cmd+W: close active tab (closes group if it's the last).
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'w') {
        e.preventDefault()
        const state = useWorkspaceStore.getState()
        const group = state.tabGroups.find((g) => g.id === state.activeGroupId)
        if (group) state.closeTab(group.id, group.activeTabId)
        return
      }
      // Ctrl+Tab / Ctrl+Shift+Tab: cycle tabs in the active group.
      if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault()
        useWorkspaceStore.getState().cycleTab(e.shiftKey ? -1 : 1)
        return
      }
    }
    const onMouse = (e: MouseEvent): void => {
      if (e.button === 3) {
        e.preventDefault()
        goBack()
      } else if (e.button === 4) {
        e.preventDefault()
        goForward()
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [goBack, goForward, toggleTerminal])

  const handleOpen = async (): Promise<void> => {
    try {
      const result = await window.api.workspace.open()
      if (result.workspace) setWorkspace(result.workspace)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  // Command-palette navigation targets the currently-active pane.
  const navigateToPath = (absPath: string): void => {
    navigateToPathHelper(absPath)
  }

  // Stable ref so the nav listener effect doesn't need to rebind every render.
  const navigateToPathRef = useRef(navigateToPath)
  navigateToPathRef.current = navigateToPath

  // Main process hands us back any navigation it intercepted (asset URL
  // clicks that would otherwise replace the window).
  useEffect(() => {
    return window.api.nav.onOpenPath(({ absPath }) => {
      navigateToPathRef.current(absPath)
    })
  }, [])

  return (
    <div className="flex h-full w-full bg-[var(--c-bg)] text-[var(--c-text)]">
      {workspace ? (
        <>
          <Sidebar
            onOpenProject={handleOpen}
            onOpenSyncSettings={() => setSyncSettingsOpen(true)}
          />
          <main className="flex min-w-0 flex-1 flex-col">
            <div id="pane-container" className="flex flex-1 overflow-hidden">
              {tabGroups.map((group, i) => {
                const isLast = i === tabGroups.length - 1
                const flex =
                  tabGroups.length === 2 ? (i === 0 ? splitRatio : 1 - splitRatio) : 1
                const activeTab =
                  group.tabs.find((t) => t.id === group.activeTabId) ?? group.tabs[0]
                return (
                  <Fragment key={group.id}>
                    <div style={{ flexGrow: flex, flexBasis: 0 }} className="flex min-w-0">
                      <ContentPane
                        group={group}
                        activeTab={activeTab}
                        workspaceRoot={workspace.root}
                        externalChangeToken={externalChangeToken}
                        isActive={group.id === activeGroupId && tabGroups.length > 1}
                        canSplit={tabGroups.length < 2}
                        onFocus={() => setActiveGroup(group.id)}
                        onSplit={() => splitGroup()}
                      />
                    </div>
                    {!isLast && <PaneSplitter ratio={splitRatio} onChange={setSplitRatio} />}
                  </Fragment>
                )
              })}
            </div>
            <TerminalPanel />
            {error && (
              <div className="flex items-center justify-between border-t border-[var(--c-border)] bg-[var(--c-bg-muted)] px-4 py-2 text-[12.5px] text-[var(--c-danger)]">
                <span className="truncate">{error}</span>
                <button
                  onClick={() => setError(null)}
                  className="ml-4 rounded px-1.5 py-0.5 text-[var(--c-text-muted)] hover:bg-[var(--c-bg-hover)]"
                >
                  Dismiss
                </button>
              </div>
            )}
          </main>
          {paletteOpen && (
            <CommandPalette
              onClose={() => setPaletteOpen(false)}
              onNavigate={(p) => {
                navigateToPath(p)
                setPaletteOpen(false)
              }}
              onOpenSyncSettings={() => {
                setPaletteOpen(false)
                setSyncSettingsOpen(true)
              }}
              onOpenCloneFromRemote={() => {
                setPaletteOpen(false)
                setCloneOpen(true)
              }}
            />
          )}
          {syncSettingsOpen && <SyncSettings onClose={() => setSyncSettingsOpen(false)} />}
          {cloneOpen && (
            <CloneFromRemote
              onClose={() => setCloneOpen(false)}
              onOpened={(ws) => {
                setCloneOpen(false)
                setWorkspace(ws)
              }}
            />
          )}
          {workspace.isNew && (
            <ProjectNamePrompt
              defaultName={workspace.name}
              onSubmit={async (name) => {
                const res = await window.api.workspace.setName(name)
                setWorkspaceName(res.name)
              }}
            />
          )}
        </>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-6">
          <h1 className="font-[var(--font-serif)] text-[44px] font-bold tracking-[-0.02em]">
            wiki-view
          </h1>
          <p className="text-[14px] text-[var(--c-text-muted)]">
            A local-first Notion for your markdown files.
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={handleOpen}
              className="inline-flex items-center gap-2 rounded-md bg-[var(--c-accent)] px-4 py-2 text-[13.5px] font-medium text-white shadow-sm hover:brightness-110"
            >
              <FolderOpen size={16} /> Open project
            </button>
            <button
              onClick={() => setCloneOpen(true)}
              className="inline-flex items-center gap-2 rounded-md border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-4 py-2 text-[13.5px] font-medium text-[var(--c-text)] hover:bg-[var(--c-bg-hover)]"
            >
              <CloudDownload size={16} /> Open from remote
            </button>
          </div>
          {error && (
            <code className="rounded bg-[var(--c-bg-muted)] px-3 py-1 text-[12px] text-[var(--c-danger)]">
              {error}
            </code>
          )}
          {cloneOpen && (
            <CloneFromRemote
              onClose={() => setCloneOpen(false)}
              onOpened={(ws) => {
                setCloneOpen(false)
                setWorkspace(ws)
              }}
            />
          )}
        </div>
      )}
    </div>
  )
}

export default App
