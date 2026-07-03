import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { existsSync, statSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import {
  IpcChannels,
  type CreateEntryArgs,
  type DeleteEntryArgs,
  type OpenWorkspaceResult,
  type PingResult,
  type RenameEntryArgs,
  type Workspace
} from '@shared/types'
import { buildTree, readUserConfig, writeUserConfig } from './workspace'
import { toPosix } from '@shared/path'
import { refreshNow, unwatchAll, unwatchWorkspace, watchWorkspace } from './watcher'
import {
  convertToBundle,
  convertToDatabase,
  createEntry,
  createRow,
  deleteEntry,
  renameEntry,
  revealInFileManager,
  unwrapBundle,
  unwrapDatabase
} from './entries'
import { readFile, readText, writeBody, writeFrontmatter, writeText } from './files'
import { printToPdf } from './pdf'
import { readSchema, writeSchema } from './schema'
import { handleProtocol, registerSchemesAsPrivileged } from './protocol'
import type {
  AppSettings,
  PersistedWorkspaceState,
  Schema,
  ViewDefinition,
  ViewKind
} from '@shared/types'
import { readWorkspaceState, writeWorkspaceState } from './workspaceState'
import { assertInsideRoot } from './workspace'
import { buildIndex, clearIndex, getLinkSnapshot, getSnapshot } from './indexer'
import type { DocumentLinks } from '@shared/types'

function invertForBroadcast(
  outgoing: DocumentLinks[]
): Array<{ target: string; sources: string[] }> {
  const incoming = new Map<string, string[]>()
  for (const doc of outgoing) {
    for (const link of doc.outgoing) {
      let arr = incoming.get(link.target)
      if (!arr) {
        arr = []
        incoming.set(link.target, arr)
      }
      arr.push(doc.path)
    }
  }
  return [...incoming].map(([target, sources]) => ({ target, sources }))
}
import { readView, writeView } from './views'
import { readAnnotations, writeAnnotations } from './annotations'
import type { Annotation } from '@shared/types'
import { readSettings, writeSettings } from './settings'
import { registerSyncIpc, initSyncForWorkspace } from './sync'
import { loadOrInitWorkspaceMeta, setWorkspaceName } from './sync/config'
import {
  createSession as createTerminal,
  disposeAll as disposeAllTerminals,
  disposeSession as disposeTerminal,
  getBacklog as getTerminalBacklog,
  isTerminalSupported,
  listSessions as listTerminals,
  resizeSession as resizeTerminal,
  setTerminalWindow,
  writeSession as writeTerminal
} from './terminal'
import type { TerminalCreateArgs } from '@shared/types'

registerSchemesAsPrivileged()

// WSL2/WSLg: hardware-accelerated compositing often renders a black window.
if (process.platform === 'linux' && process.env.WSL_DISTRO_NAME) {
  app.disableHardwareAcceleration()
}

/** Tracks the workspace the main process currently considers active, for path safety. */
let activeRoot: string | null = null
let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  setTerminalWindow(mainWindow)

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    disposeAllTerminals()
    setTerminalWindow(null)
  })

  // Always-on DevTools toggle (F12 / Ctrl+Shift+I / Cmd+Opt+I on mac).
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const toggleByFn = input.key === 'F12'
    const toggleByChord =
      input.key.toLowerCase() === 'i' && (input.control || input.meta) && input.shift
    if (toggleByFn || toggleByChord) {
      event.preventDefault()
      mainWindow?.webContents.toggleDevTools()
    }
  })

  // Nav guard: the renderer owns all navigation. Top-level `will-navigate` and
  // popups for workspace asset URLs are rewritten into IPC events so the pane
  // system picks them up; external URLs open in the OS browser; anything else
  // is denied. Without this, a stray <a href="wikiview://..."> click would
  // replace the window with the raw asset and hide the sidebar.
  const appOrigins = new Set<string>()
  if (process.env['ELECTRON_RENDERER_URL']) {
    try {
      appOrigins.add(new URL(process.env['ELECTRON_RENDERER_URL']).origin)
    } catch {
      // ignore malformed dev URL
    }
  }

  const isAppUrl = (url: string): boolean => {
    if (url.startsWith('file://')) return true
    if (url.startsWith('devtools://')) return true
    try {
      const origin = new URL(url).origin
      return appOrigins.has(origin)
    } catch {
      return false
    }
  }

  const decodeAssetUrl = (url: string): string | null => {
    if (!url.startsWith('wikiview://local')) return null
    try {
      const u = new URL(url)
      // Pathname starts with "/"; keep it for POSIX absolute paths, strip the
      // extra slash for Windows drive paths (e.g. "/C:/foo" → "C:/foo").
      const raw = decodeURIComponent(u.pathname)
      if (/^\/[A-Za-z]:\//.test(raw)) return raw.slice(1)
      return raw
    } catch {
      return null
    }
  }

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return
    event.preventDefault()
    const assetPath = decodeAssetUrl(url)
    if (assetPath) {
      mainWindow?.webContents.send(IpcChannels.navOpenPath, { absPath: assetPath })
      return
    }
    if (/^(https?:|mailto:|tel:|ftp:)/i.test(url)) {
      void shell.openExternal(url)
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    const assetPath = decodeAssetUrl(details.url)
    if (assetPath) {
      mainWindow?.webContents.send(IpcChannels.navOpenPath, { absPath: assetPath })
      return { action: 'deny' }
    }
    if (/^(https?:|mailto:|tel:|ftp:)/i.test(details.url)) {
      void shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

async function openWorkspaceAt(root: string): Promise<Workspace> {
  const stat = statSync(root)
  if (!stat.isDirectory()) {
    throw new Error(`Not a directory: ${root}`)
  }
  const normRoot = toPosix(root)
  if (activeRoot && activeRoot !== normRoot) {
    await unwatchWorkspace(activeRoot)
    clearIndex(activeRoot)
  }
  activeRoot = normRoot
  const tree = await buildTree(normRoot)
  await buildIndex(normRoot)
  const { meta, isNew } = await loadOrInitWorkspaceMeta(normRoot)
  if (mainWindow) watchWorkspace(normRoot, mainWindow)
  await writeUserConfig({ lastWorkspace: normRoot })
  await initSyncForWorkspace({
    getActiveRoot: () => activeRoot,
    getWindow: () => mainWindow,
    openWorkspace: openWorkspaceAt
  })
  return { root: normRoot, tree, name: meta.name, isNew }
}

function registerIpc(): void {
  ipcMain.handle(IpcChannels.ping, (_event, message: string): PingResult => {
    return {
      ok: true,
      message: `pong: ${message}`,
      receivedAt: new Date().toISOString()
    }
  })

  ipcMain.handle(IpcChannels.workspaceOpen, async (): Promise<OpenWorkspaceResult> => {
    if (!mainWindow) return { workspace: null, cancelled: true }
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Open Project',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) {
      return { workspace: null, cancelled: true }
    }
    const workspace = await openWorkspaceAt(result.filePaths[0])
    return { workspace, cancelled: false }
  })

  ipcMain.handle(IpcChannels.workspaceOpenLast, async (): Promise<OpenWorkspaceResult> => {
    const config = await readUserConfig()
    if (!config.lastWorkspace || !existsSync(config.lastWorkspace)) {
      return { workspace: null, cancelled: true }
    }
    try {
      const workspace = await openWorkspaceAt(config.lastWorkspace)
      return { workspace, cancelled: false }
    } catch {
      return { workspace: null, cancelled: true }
    }
  })

  ipcMain.handle(IpcChannels.workspaceRefresh, async (_event, root: string) => {
    if (activeRoot !== root) throw new Error('Workspace is not active')
    // Rebuild the frontmatter index alongside the tree, and broadcast both so
    // any open DatabasePane/Outline/etc. picks up the latest state.
    await buildIndex(root)
    const tree = await buildTree(root)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IpcChannels.workspaceChanged, { root, tree })
      mainWindow.webContents.send(IpcChannels.indexChanged, {
        root,
        documents: getSnapshot(root).documents
      })
      const linkSnap = getLinkSnapshot(root)
      mainWindow.webContents.send(IpcChannels.linksChanged, {
        root,
        updated: linkSnap.outgoing,
        removed: [],
        incoming: invertForBroadcast(linkSnap.outgoing)
      })
    }
    return tree
  })

  ipcMain.handle(IpcChannels.workspaceWatch, async (_event, root: string) => {
    if (activeRoot !== root) throw new Error('Workspace is not active')
    if (mainWindow) watchWorkspace(root, mainWindow)
  })

  ipcMain.handle(IpcChannels.workspaceUnwatch, async (_event, root: string) => {
    await unwatchWorkspace(root)
  })

  ipcMain.handle(IpcChannels.workspaceSetName, async (_event, name: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    const meta = await setWorkspaceName(activeRoot, name)
    return { name: meta.name }
  })

  ipcMain.handle(IpcChannels.entryCreate, async (_event, args: CreateEntryArgs) => {
    if (!activeRoot) throw new Error('No active workspace')
    const result = await createEntry(activeRoot, args)
    await refreshNow(activeRoot, mainWindow, [{ path: result.path, removed: false }])
    return result
  })

  ipcMain.handle(IpcChannels.entryRename, async (_event, args: RenameEntryArgs) => {
    if (!activeRoot) throw new Error('No active workspace')
    const result = await renameEntry(activeRoot, args)
    await refreshNow(activeRoot, mainWindow, [
      { path: args.path, removed: true },
      { path: result.path, removed: false }
    ])
    return result
  })

  ipcMain.handle(IpcChannels.entryDelete, async (_event, args: DeleteEntryArgs) => {
    if (!activeRoot) throw new Error('No active workspace')
    await deleteEntry(activeRoot, args)
    await refreshNow(activeRoot, mainWindow, [{ path: args.path, removed: true }])
  })

  ipcMain.handle(IpcChannels.entryReveal, async (_event, path: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    revealInFileManager(activeRoot, path)
  })

  ipcMain.handle(IpcChannels.fileRead, async (_event, path: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    return readFile(activeRoot, path)
  })

  ipcMain.handle(IpcChannels.fileReadText, async (_event, path: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    return readText(activeRoot, path)
  })

  ipcMain.handle(IpcChannels.fileWriteText, async (_event, path: string, text: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    return writeText(activeRoot, path, text)
  })

  ipcMain.handle(IpcChannels.fileWriteBody, async (_event, path: string, body: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    return writeBody(activeRoot, path, body)
  })

  ipcMain.handle(
    IpcChannels.fileWriteFrontmatter,
    async (_event, path: string, frontmatter: Record<string, unknown>) => {
      if (!activeRoot) throw new Error('No active workspace')
      return writeFrontmatter(activeRoot, path, frontmatter)
    }
  )

  ipcMain.handle(
    IpcChannels.filePrintToPdf,
    async (_event, args: import('@shared/types').PrintToPdfArgs) => {
      if (!activeRoot) throw new Error('No active workspace')
      return printToPdf(args, mainWindow)
    }
  )

  ipcMain.handle(IpcChannels.shellOpenPath, async (_event, path: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    assertInsideRoot(activeRoot, path)
    const err = await shell.openPath(path)
    if (err) throw new Error(err)
  })

  ipcMain.handle(IpcChannels.shellOpenInVSCode, async (_event, path: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    assertInsideRoot(activeRoot, path)
    const { spawn } = await import('child_process')
    const { resolve: resolvePath } = await import('path')
    // Windows ships the CLI as code.cmd, which requires shell resolution.
    const useShell = process.platform === 'win32'
    // Always open the workspace root so VS Code picks up project context
    // (pyproject.toml, .venv, etc.); pass the file as a second arg to focus it.
    const isRoot = resolvePath(path) === resolvePath(activeRoot)

    // Windows-side wiki-view pointed at a WSL share (\\wsl$\... or
    // \\wsl.localhost\...): use --remote so VS Code spawns directly into the
    // WSL extension host. Otherwise it opens a Windows-side window that can't
    // see the Linux interpreter / .venv and prompts "Reopen Folder in WSL".
    const wslMatch =
      process.platform === 'win32'
        ? /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)\\(.*)$/.exec(activeRoot)
        : null

    let args: string[]
    if (wslMatch) {
      const distro = wslMatch[1]
      const uncToLinux = (unc: string): string => {
        const m = /^\\\\(?:wsl\$|wsl\.localhost)\\[^\\]+\\(.*)$/.exec(unc)
        return m ? '/' + m[1].replace(/\\/g, '/') : unc
      }
      const linuxRoot = uncToLinux(activeRoot)
      const linuxPath = uncToLinux(path)
      args = isRoot
        ? ['--remote', `wsl+${distro}`, linuxRoot]
        : ['--remote', `wsl+${distro}`, linuxRoot, linuxPath]
    } else {
      args = isRoot ? [activeRoot] : [activeRoot, path]
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawn('code', args, {
        detached: true,
        stdio: 'ignore',
        shell: useShell
      })
      child.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') {
          reject(
            new Error(
              'VS Code CLI not found. In VS Code, run "Shell Command: Install \'code\' command in PATH".'
            )
          )
        } else {
          reject(err)
        }
      })
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    })
  })

  ipcMain.handle(IpcChannels.schemaRead, async () => {
    if (!activeRoot) throw new Error('No active workspace')
    return readSchema(activeRoot)
  })

  ipcMain.handle(IpcChannels.schemaWrite, async (_event, schema: Schema) => {
    if (!activeRoot) throw new Error('No active workspace')
    return writeSchema(activeRoot, schema)
  })

  ipcMain.handle(IpcChannels.indexSnapshot, async () => {
    if (!activeRoot) throw new Error('No active workspace')
    return getSnapshot(activeRoot)
  })

  ipcMain.handle(IpcChannels.linksSnapshot, async () => {
    if (!activeRoot) throw new Error('No active workspace')
    return getLinkSnapshot(activeRoot)
  })

  ipcMain.handle(IpcChannels.viewRead, async (_event, path: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    return readView(activeRoot, path)
  })

  ipcMain.handle(IpcChannels.viewWrite, async (_event, path: string, def: ViewDefinition) => {
    if (!activeRoot) throw new Error('No active workspace')
    return writeView(activeRoot, path, def)
  })

  ipcMain.handle(IpcChannels.annotationsRead, async (_event, docPath: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    return readAnnotations(activeRoot, docPath)
  })

  ipcMain.handle(
    IpcChannels.annotationsWrite,
    async (_event, docPath: string, annotations: Annotation[]) => {
      if (!activeRoot) throw new Error('No active workspace')
      return writeAnnotations(activeRoot, docPath, annotations)
    }
  )

  ipcMain.handle(
    IpcChannels.entryConvertToDatabase,
    async (_event, args: { path: string; kind?: ViewKind }) => {
      if (!activeRoot) throw new Error('No active workspace')
      const result = await convertToDatabase(activeRoot, args)
      await refreshNow(activeRoot, mainWindow, [{ path: result.path, removed: false }])
      return result
    }
  )

  ipcMain.handle(
    IpcChannels.entryConvertToBundle,
    async (_event, args: { path: string; indexChildPath: string }) => {
      if (!activeRoot) throw new Error('No active workspace')
      const result = await convertToBundle(activeRoot, args)
      await refreshNow(activeRoot, mainWindow, [{ path: args.indexChildPath, removed: false }])
      return result
    }
  )

  ipcMain.handle(IpcChannels.entryUnwrapDatabase, async (_event, args: { path: string }) => {
    if (!activeRoot) throw new Error('No active workspace')
    const result = await unwrapDatabase(activeRoot, args)
    await refreshNow(activeRoot, mainWindow, [{ path: result.path, removed: false }])
    return result
  })

  ipcMain.handle(IpcChannels.entryUnwrapBundle, async (_event, args: { path: string }) => {
    if (!activeRoot) throw new Error('No active workspace')
    const result = await unwrapBundle(activeRoot, args)
    await refreshNow(activeRoot, mainWindow, [{ path: result.path, removed: false }])
    return result
  })

  ipcMain.handle(
    IpcChannels.entryCreateRow,
    async (
      _event,
      args: {
        databasePath: string
        name: string
        kind?: 'document' | 'bundle'
        seed?: Record<string, unknown>
      }
    ) => {
      if (!activeRoot) throw new Error('No active workspace')
      const result = await createRow(activeRoot, args)
      await refreshNow(activeRoot, mainWindow, [{ path: result.path, removed: false }])
      return result
    }
  )

  ipcMain.handle(IpcChannels.settingsRead, async () => {
    return readSettings()
  })

  ipcMain.handle(IpcChannels.settingsWrite, async (_event, next: AppSettings) => {
    return writeSettings(next)
  })

  ipcMain.handle(IpcChannels.workspaceStateRead, async (_event, root: string) => {
    if (!activeRoot || activeRoot !== root) return null
    return readWorkspaceState(root)
  })

  ipcMain.handle(
    IpcChannels.workspaceStateWrite,
    async (_event, root: string, state: PersistedWorkspaceState) => {
      if (!activeRoot || activeRoot !== root) return
      await writeWorkspaceState(root, state)
    }
  )

  ipcMain.handle(
    IpcChannels.dialogPickDirectory,
    async (_event, args: { title?: string }): Promise<string | null> => {
      if (!mainWindow) return null
      const result = await dialog.showOpenDialog(mainWindow, {
        title: args?.title ?? 'Select folder',
        properties: ['openDirectory', 'createDirectory']
      })
      if (result.canceled || result.filePaths.length === 0) return null
      return result.filePaths[0]
    }
  )

  ipcMain.handle(IpcChannels.terminalIsSupported, async () => isTerminalSupported())

  ipcMain.handle(IpcChannels.terminalCreate, async (_event, args: TerminalCreateArgs) => {
    return createTerminal(args ?? {})
  })

  ipcMain.handle(IpcChannels.terminalWrite, async (_event, id: string, data: string) => {
    writeTerminal(id, data)
  })

  ipcMain.handle(
    IpcChannels.terminalResize,
    async (_event, id: string, cols: number, rows: number) => {
      resizeTerminal(id, cols, rows)
    }
  )

  ipcMain.handle(IpcChannels.terminalDispose, async (_event, id: string) => {
    disposeTerminal(id)
  })

  ipcMain.handle(IpcChannels.terminalList, async () => listTerminals())

  ipcMain.handle(IpcChannels.terminalGetBacklog, async (_event, id: string) =>
    getTerminalBacklog(id)
  )

  ipcMain.handle(
    IpcChannels.dialogConfirm,
    async (
      _event,
      args: { title?: string; message: string; danger?: boolean }
    ): Promise<boolean> => {
      if (!mainWindow) return false
      const result = await dialog.showMessageBox(mainWindow, {
        type: args.danger ? 'warning' : 'question',
        buttons: ['Cancel', args.danger ? 'Move to Trash' : 'OK'],
        defaultId: 1,
        cancelId: 0,
        title: args.title ?? 'Confirm',
        message: args.message
      })
      return result.response === 1
    }
  )
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.wikiview')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpc()
  registerSyncIpc({
    getActiveRoot: () => activeRoot,
    getWindow: () => mainWindow,
    openWorkspace: openWorkspaceAt
  })
  handleProtocol(() => activeRoot)
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', async () => {
  disposeAllTerminals()
  await unwatchAll()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
