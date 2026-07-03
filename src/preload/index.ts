import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import {
  IpcChannels,
  type Annotation,
  type AnnotationFile,
  type AppSettings,
  type CreateEntryArgs,
  type DeleteEntryArgs,
  type FileContent,
  type FolderEntry,
  type IndexChangeEvent,
  type IndexSnapshot,
  type LinkChangeEvent,
  type LinkSnapshot,
  type NavOpenPathEvent,
  type OpenWorkspaceResult,
  type PersistedWorkspaceState,
  type PingResult,
  type PrintToPdfArgs,
  type RenameEntryArgs,
  type Schema,
  type SyncCloneArgs,
  type SyncConfig,
  type SyncConflictBatch,
  type SyncFirstSyncProbe,
  type SyncGcResult,
  type SyncRemote,
  type SyncResult,
  type SyncStatus,
  type SyncTestConnectionResult,
  type TerminalCreateArgs,
  type TerminalCreateResult,
  type TerminalDataEvent,
  type TerminalExitEvent,
  type TerminalSession,
  type ViewDefinition,
  type ViewKind,
  type WikiViewApi,
  type WorkspaceChangeEvent
} from '@shared/types'

const api: WikiViewApi = {
  ping: (message: string): Promise<PingResult> => ipcRenderer.invoke(IpcChannels.ping, message),

  workspace: {
    open: (): Promise<OpenWorkspaceResult> => ipcRenderer.invoke(IpcChannels.workspaceOpen),
    openLast: (): Promise<OpenWorkspaceResult> => ipcRenderer.invoke(IpcChannels.workspaceOpenLast),
    refresh: (root: string): Promise<FolderEntry> =>
      ipcRenderer.invoke(IpcChannels.workspaceRefresh, root),
    watch: (root: string): Promise<void> => ipcRenderer.invoke(IpcChannels.workspaceWatch, root),
    unwatch: (root: string): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.workspaceUnwatch, root),
    onChange: (listener: (event: WorkspaceChangeEvent) => void): (() => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: WorkspaceChangeEvent): void =>
        listener(payload)
      ipcRenderer.on(IpcChannels.workspaceChanged, wrapped)
      return () => ipcRenderer.removeListener(IpcChannels.workspaceChanged, wrapped)
    },
    setName: (name: string): Promise<{ name: string }> =>
      ipcRenderer.invoke(IpcChannels.workspaceSetName, name)
  },

  entry: {
    create: (args: CreateEntryArgs): Promise<{ path: string }> =>
      ipcRenderer.invoke(IpcChannels.entryCreate, args),
    rename: (args: RenameEntryArgs): Promise<{ path: string }> =>
      ipcRenderer.invoke(IpcChannels.entryRename, args),
    delete: (args: DeleteEntryArgs): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.entryDelete, args),
    revealInFileManager: (path: string): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.entryReveal, path),
    convertToDatabase: (args: { path: string; kind?: ViewKind }): Promise<{ path: string }> =>
      ipcRenderer.invoke(IpcChannels.entryConvertToDatabase, args),
    convertToBundle: (args: { path: string; indexChildPath: string }): Promise<{ path: string }> =>
      ipcRenderer.invoke(IpcChannels.entryConvertToBundle, args),
    unwrapDatabase: (args: { path: string }): Promise<{ path: string }> =>
      ipcRenderer.invoke(IpcChannels.entryUnwrapDatabase, args),
    unwrapBundle: (args: { path: string }): Promise<{ path: string }> =>
      ipcRenderer.invoke(IpcChannels.entryUnwrapBundle, args),
    createRow: (args: {
      databasePath: string
      name: string
      kind?: 'document' | 'bundle'
      seed?: Record<string, unknown>
    }): Promise<{ path: string }> => ipcRenderer.invoke(IpcChannels.entryCreateRow, args)
  },

  file: {
    read: (path: string): Promise<FileContent> => ipcRenderer.invoke(IpcChannels.fileRead, path),
    readText: (path: string): Promise<string> => ipcRenderer.invoke(IpcChannels.fileReadText, path),
    writeText: (path: string, text: string): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.fileWriteText, path, text),
    writeBody: (path: string, body: string) =>
      ipcRenderer.invoke(IpcChannels.fileWriteBody, path, body),
    writeFrontmatter: (path: string, frontmatter: Record<string, unknown>) =>
      ipcRenderer.invoke(IpcChannels.fileWriteFrontmatter, path, frontmatter),
    printToPdf: (args: PrintToPdfArgs): Promise<{ path: string } | null> =>
      ipcRenderer.invoke(IpcChannels.filePrintToPdf, args)
  },

  dialog: {
    confirm: (args: { title?: string; message: string; danger?: boolean }): Promise<boolean> =>
      ipcRenderer.invoke(IpcChannels.dialogConfirm, args),
    pickDirectory: (args?: { title?: string }): Promise<string | null> =>
      ipcRenderer.invoke(IpcChannels.dialogPickDirectory, args ?? {})
  },

  schema: {
    read: (): Promise<Schema> => ipcRenderer.invoke(IpcChannels.schemaRead),
    write: (schema: Schema): Promise<Schema> => ipcRenderer.invoke(IpcChannels.schemaWrite, schema)
  },

  shell: {
    openPath: (path: string): Promise<void> => ipcRenderer.invoke(IpcChannels.shellOpenPath, path),
    openInVSCode: (path: string): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.shellOpenInVSCode, path)
  },

  index: {
    snapshot: (): Promise<IndexSnapshot> => ipcRenderer.invoke(IpcChannels.indexSnapshot),
    onChange: (listener: (event: IndexChangeEvent) => void): (() => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: IndexChangeEvent): void =>
        listener(payload)
      ipcRenderer.on(IpcChannels.indexChanged, wrapped)
      return () => ipcRenderer.removeListener(IpcChannels.indexChanged, wrapped)
    }
  },

  links: {
    snapshot: (): Promise<LinkSnapshot> => ipcRenderer.invoke(IpcChannels.linksSnapshot),
    onChange: (listener: (event: LinkChangeEvent) => void): (() => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: LinkChangeEvent): void =>
        listener(payload)
      ipcRenderer.on(IpcChannels.linksChanged, wrapped)
      return () => ipcRenderer.removeListener(IpcChannels.linksChanged, wrapped)
    }
  },

  view: {
    read: (path: string): Promise<ViewDefinition> => ipcRenderer.invoke(IpcChannels.viewRead, path),
    write: (path: string, def: ViewDefinition): Promise<ViewDefinition> =>
      ipcRenderer.invoke(IpcChannels.viewWrite, path, def)
  },

  annotations: {
    read: (docPath: string): Promise<AnnotationFile> =>
      ipcRenderer.invoke(IpcChannels.annotationsRead, docPath),
    write: (docPath: string, annotations: Annotation[]): Promise<AnnotationFile> =>
      ipcRenderer.invoke(IpcChannels.annotationsWrite, docPath, annotations)
  },

  settings: {
    read: (): Promise<AppSettings> => ipcRenderer.invoke(IpcChannels.settingsRead),
    write: (next: AppSettings): Promise<AppSettings> =>
      ipcRenderer.invoke(IpcChannels.settingsWrite, next)
  },

  terminal: {
    isSupported: (): Promise<{ supported: boolean; reason?: string }> =>
      ipcRenderer.invoke(IpcChannels.terminalIsSupported),
    create: (args: TerminalCreateArgs): Promise<TerminalCreateResult> =>
      ipcRenderer.invoke(IpcChannels.terminalCreate, args),
    write: (id: string, data: string): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.terminalWrite, id, data),
    resize: (id: string, cols: number, rows: number): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.terminalResize, id, cols, rows),
    dispose: (id: string): Promise<void> => ipcRenderer.invoke(IpcChannels.terminalDispose, id),
    list: (): Promise<TerminalSession[]> => ipcRenderer.invoke(IpcChannels.terminalList),
    getBacklog: (id: string): Promise<string> =>
      ipcRenderer.invoke(IpcChannels.terminalGetBacklog, id),
    onData: (listener: (event: TerminalDataEvent) => void): (() => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: TerminalDataEvent): void =>
        listener(payload)
      ipcRenderer.on(IpcChannels.terminalData, wrapped)
      return () => ipcRenderer.removeListener(IpcChannels.terminalData, wrapped)
    },
    onExit: (listener: (event: TerminalExitEvent) => void): (() => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: TerminalExitEvent): void =>
        listener(payload)
      ipcRenderer.on(IpcChannels.terminalExit, wrapped)
      return () => ipcRenderer.removeListener(IpcChannels.terminalExit, wrapped)
    }
  },

  sync: {
    getConfig: (): Promise<SyncConfig | null> => ipcRenderer.invoke(IpcChannels.syncGetConfig),
    setConfig: (config: SyncConfig): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.syncSetConfig, config),
    setCredentials: (creds: { accessKeyId: string; secretAccessKey: string }): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.syncSetCredentials, creds),
    hasCredentials: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.syncHasCredentials),
    testConnection: (): Promise<SyncTestConnectionResult> =>
      ipcRenderer.invoke(IpcChannels.syncTestConnection),
    testConnectionDirect: (args: {
      remote: SyncRemote
      credentials: { accessKeyId: string; secretAccessKey: string }
    }): Promise<SyncTestConnectionResult> =>
      ipcRenderer.invoke(IpcChannels.syncTestConnectionDirect, args),
    cloneFromRemote: (args: SyncCloneArgs): Promise<OpenWorkspaceResult> =>
      ipcRenderer.invoke(IpcChannels.syncCloneFromRemote, args),
    syncNow: (): Promise<SyncResult> => ipcRenderer.invoke(IpcChannels.syncNow),
    probeFirstSync: (): Promise<SyncFirstSyncProbe> =>
      ipcRenderer.invoke(IpcChannels.syncProbeFirstSync),
    replaceRemote: (): Promise<SyncResult> => ipcRenderer.invoke(IpcChannels.syncReplaceRemote),
    listConflicts: (): Promise<SyncConflictBatch[]> =>
      ipcRenderer.invoke(IpcChannels.syncListConflicts),
    deleteConflictBatch: (ts: string): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.syncDeleteConflictBatch, ts),
    runOrphanGc: (args?: { safetyWindowDays?: number }): Promise<SyncGcResult> =>
      ipcRenderer.invoke(IpcChannels.syncRunOrphanGc, args),
    getStatus: (): Promise<SyncStatus> => ipcRenderer.invoke(IpcChannels.syncGetStatus),
    onStatus: (listener: (status: SyncStatus) => void): (() => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: SyncStatus): void => listener(payload)
      ipcRenderer.on(IpcChannels.syncStatusChanged, wrapped)
      return () => ipcRenderer.removeListener(IpcChannels.syncStatusChanged, wrapped)
    }
  },

  nav: {
    onOpenPath: (listener: (event: NavOpenPathEvent) => void): (() => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: NavOpenPathEvent): void =>
        listener(payload)
      ipcRenderer.on(IpcChannels.navOpenPath, wrapped)
      return () => ipcRenderer.removeListener(IpcChannels.navOpenPath, wrapped)
    }
  },

  workspaceState: {
    read: (root: string): Promise<PersistedWorkspaceState | null> =>
      ipcRenderer.invoke(IpcChannels.workspaceStateRead, root),
    write: (root: string, state: PersistedWorkspaceState): Promise<void> =>
      ipcRenderer.invoke(IpcChannels.workspaceStateWrite, root, state)
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
