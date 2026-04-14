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
import { refreshNow, unwatchAll, unwatchWorkspace, watchWorkspace } from './watcher'
import { createEntry, deleteEntry, renameEntry, revealInFileManager } from './entries'
import { readFile, readText, writeBody, writeFrontmatter } from './files'
import { readSchema, writeSchema } from './schema'
import { handleProtocol, registerSchemesAsPrivileged } from './protocol'
import type { AppSettings, Schema, ViewDefinition, ViewKind } from '@shared/types'
import { assertInsideRoot } from './workspace'
import { buildIndex, clearIndex, getSnapshot } from './indexer'
import { createView, readView, writeView } from './views'
import { readSettings, writeSettings } from './settings'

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

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  // Always-on DevTools toggle (F12 / Ctrl+Shift+I / Cmd+Opt+I on mac).
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const toggleByFn = input.key === 'F12'
    const toggleByChord =
      input.key.toLowerCase() === 'i' &&
      (input.control || input.meta) &&
      input.shift
    if (toggleByFn || toggleByChord) {
      event.preventDefault()
      mainWindow?.webContents.toggleDevTools()
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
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
  if (activeRoot && activeRoot !== root) {
    await unwatchWorkspace(activeRoot)
    clearIndex(activeRoot)
  }
  activeRoot = root
  const tree = await buildTree(root)
  await buildIndex(root)
  if (mainWindow) watchWorkspace(root, mainWindow)
  await writeUserConfig({ lastWorkspace: root })
  return { root, tree }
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
    return buildTree(root)
  })

  ipcMain.handle(IpcChannels.workspaceWatch, async (_event, root: string) => {
    if (activeRoot !== root) throw new Error('Workspace is not active')
    if (mainWindow) watchWorkspace(root, mainWindow)
  })

  ipcMain.handle(IpcChannels.workspaceUnwatch, async (_event, root: string) => {
    await unwatchWorkspace(root)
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

  ipcMain.handle(
    IpcChannels.fileWriteBody,
    async (_event, path: string, body: string) => {
      if (!activeRoot) throw new Error('No active workspace')
      return writeBody(activeRoot, path, body)
    }
  )

  ipcMain.handle(
    IpcChannels.fileWriteFrontmatter,
    async (_event, path: string, frontmatter: Record<string, unknown>) => {
      if (!activeRoot) throw new Error('No active workspace')
      return writeFrontmatter(activeRoot, path, frontmatter)
    }
  )

  ipcMain.handle(IpcChannels.shellOpenPath, async (_event, path: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    assertInsideRoot(activeRoot, path)
    const err = await shell.openPath(path)
    if (err) throw new Error(err)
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

  ipcMain.handle(IpcChannels.viewRead, async (_event, path: string) => {
    if (!activeRoot) throw new Error('No active workspace')
    return readView(activeRoot, path)
  })

  ipcMain.handle(IpcChannels.viewWrite, async (_event, path: string, def: ViewDefinition) => {
    if (!activeRoot) throw new Error('No active workspace')
    return writeView(activeRoot, path, def)
  })

  ipcMain.handle(
    IpcChannels.viewCreate,
    async (_event, args: { parentDir: string; name: string; kind: ViewKind }) => {
      if (!activeRoot) throw new Error('No active workspace')
      return createView(activeRoot, args.parentDir, args.name, args.kind)
    }
  )

  ipcMain.handle(IpcChannels.settingsRead, async () => {
    return readSettings()
  })

  ipcMain.handle(IpcChannels.settingsWrite, async (_event, next: AppSettings) => {
    return writeSettings(next)
  })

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
  handleProtocol(() => activeRoot)
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', async () => {
  await unwatchAll()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
