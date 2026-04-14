/**
 * IPC contracts shared between main, preload, and renderer.
 * Keep this file dependency-free — it is imported from all three processes.
 */

// ───────────────────────── Entries (sidebar tree) ─────────────────────────

/** Kind of a sidebar entry. See spec §Mental Model. */
export type EntryKind = 'document' | 'bundle' | 'folder' | 'asset' | 'database'

/** Common fields on every entry. `path` is absolute; `relPath` is from workspace root. */
export interface EntryBase {
  kind: EntryKind
  /** Absolute filesystem path. */
  path: string
  /** Path relative to workspace root, using POSIX separators. */
  relPath: string
  /** Display name shown in the sidebar (filename without `.md` for documents). */
  name: string
}

export interface DocumentEntry extends EntryBase {
  kind: 'document'
  /** Markdown files have no children. */
}

export interface BundleEntry extends EntryBase {
  kind: 'bundle'
  /** Absolute path to the bundle's index.md. */
  indexPath: string
  /** Every file/subdirectory inside the bundle except index.md. */
  children: Entry[]
}

export interface FolderEntry extends EntryBase {
  kind: 'folder'
  children: Entry[]
}

export interface AssetEntry extends EntryBase {
  kind: 'asset'
  /** Lowercase extension without the dot, or empty string. */
  ext: string
}

export interface DatabaseEntry extends EntryBase {
  kind: 'database'
  /** ViewKind baked into the file (read from the JSON). */
  viewKind: ViewKind
}

export type Entry =
  | DocumentEntry
  | BundleEntry
  | FolderEntry
  | AssetEntry
  | DatabaseEntry

// ───────────────────────── Workspace ─────────────────────────

export interface Workspace {
  root: string
  /** The root tree. Root is a synthetic FolderEntry whose `path` === `root`. */
  tree: FolderEntry
}

export interface OpenWorkspaceResult {
  workspace: Workspace | null
  /** True if the user cancelled the picker. */
  cancelled: boolean
}

// ───────────────────────── Watcher events ─────────────────────────

/** Fired when the workspace tree changes on disk. Payload is the full refreshed tree. */
export interface WorkspaceChangeEvent {
  root: string
  tree: FolderEntry
}

// ───────────────────────── File contents ─────────────────────────

export interface MarkdownFileContent {
  kind: 'markdown'
  raw: string
  frontmatter: Record<string, unknown>
  body: string
}

export interface BinaryFileContent {
  kind: 'binary'
  base64: string
}

export type FileContent = MarkdownFileContent | BinaryFileContent

// ───────────────────────── Entry mutations ─────────────────────────

export type NewEntryKind = 'document' | 'bundle' | 'database'

export interface CreateEntryArgs {
  /** Parent directory (absolute). Must be inside the workspace. */
  parentDir: string
  name: string
  kind: NewEntryKind
}

export interface RenameEntryArgs {
  /** Absolute path of the entry to rename. */
  path: string
  /** New base name (no slashes). */
  newName: string
}

export interface DeleteEntryArgs {
  /** Absolute path. Will be moved to system trash. */
  path: string
}

// ───────────────────────── Schema (frontmatter properties) ─────────────────────────

export type PropertyType =
  | 'string'
  | 'number'
  | 'date'
  | 'datetime'
  | 'checkbox'
  | 'select'
  | 'multiselect'
  | 'url'

export interface PropertyDef {
  /** Frontmatter key. */
  name: string
  type: PropertyType
  /** For select / multiselect. Displayed in order. */
  options?: string[]
  /** Hide from the properties panel. Base props are shown regardless. */
  hidden?: boolean
}

export interface Schema {
  properties: PropertyDef[]
}

/** Built-in properties every document carries — auto-merged with the user schema. */
export const BASE_PROPERTIES: PropertyDef[] = [
  { name: 'title', type: 'string' },
  { name: 'created', type: 'datetime' },
  { name: 'updated', type: 'datetime' },
  { name: 'tags', type: 'multiselect' }
]

// ───────────────────────── Frontmatter index (M7) ─────────────────────────

/** One row of the index — summary of a single markdown document. */
export interface IndexedDocument {
  /** Absolute path to the .md file. */
  path: string
  /** Workspace-relative POSIX path. */
  relPath: string
  /** Display name (filename minus .md; bundle name if index.md). */
  name: string
  /** True if this is a bundle's index.md (path is .../<bundle>/index.md). */
  isBundleIndex: boolean
  /** Raw frontmatter as parsed YAML. */
  frontmatter: Record<string, unknown>
  /** File mtime in ms. */
  mtimeMs: number
}

export interface IndexSnapshot {
  root: string
  documents: IndexedDocument[]
}

export interface IndexChangeEvent {
  root: string
  documents: IndexedDocument[]
}

// ───────────────────────── Database views (M8/M9) ─────────────────────────

export type ViewKind = 'table' | 'board' | 'list' | 'gallery'

export type FilterOp =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'not-contains'
  | 'has'
  | 'not-has'
  | 'gt'
  | 'lt'
  | 'gte'
  | 'lte'
  | 'empty'
  | 'not-empty'

export interface ViewFilter {
  property: string
  op: FilterOp
  value?: unknown
}

export interface ViewSort {
  property: string
  direction: 'asc' | 'desc'
}

export interface ViewScope {
  /** Workspace-relative POSIX subpath. Empty string = whole workspace. */
  folder?: string
  /** Require all of these tags. */
  tags?: string[]
}

/** Definition of a database view. Stored standalone (.wvdb.json) or embedded in markdown. */
export interface ViewDefinition {
  kind: ViewKind
  /** Display title (standalone uses filename otherwise). */
  title?: string
  /** Source scope; defaults to whole workspace. */
  scope?: ViewScope
  /** Columns to show (table) or card-visible properties (board/list/gallery). */
  properties?: string[]
  /** Filters AND-ed together. */
  filters?: ViewFilter[]
  /** Sort keys applied in order. */
  sort?: ViewSort[]
  /** Group-by property (board: required, becomes columns; list: optional headers). */
  groupBy?: string
  /** Property holding the cover image path for gallery cards. */
  coverProperty?: string
}

// ───────────────────────── Settings (M10) ─────────────────────────

export type ThemePreference = 'light' | 'dark' | 'system'

export interface AppSettings {
  theme: ThemePreference
}

export const DEFAULT_SETTINGS: AppSettings = { theme: 'system' }

// ───────────────────────── IPC surface ─────────────────────────

export interface WikiViewApi {
  ping(message: string): Promise<PingResult>

  workspace: {
    /** Opens the native folder picker. */
    open(): Promise<OpenWorkspaceResult>
    /** Re-opens the most recently opened workspace, if any. */
    openLast(): Promise<OpenWorkspaceResult>
    /** Re-scan the tree from disk. */
    refresh(root: string): Promise<FolderEntry>
    /** Start watching. Safe to call repeatedly for the same root. */
    watch(root: string): Promise<void>
    /** Stop watching. */
    unwatch(root: string): Promise<void>
    /** Subscribe to tree-change events. Returns an unsubscribe fn. */
    onChange(listener: (event: WorkspaceChangeEvent) => void): () => void
  }

  entry: {
    create(args: CreateEntryArgs): Promise<{ path: string }>
    rename(args: RenameEntryArgs): Promise<{ path: string }>
    delete(args: DeleteEntryArgs): Promise<void>
    revealInFileManager(path: string): Promise<void>
  }

  file: {
    read(path: string): Promise<FileContent>
    /** Read a file as plain UTF-8 text. Used by the code viewer. */
    readText(path: string): Promise<string>
    writeBody(path: string, body: string): Promise<{ frontmatter: Record<string, unknown> }>
    writeFrontmatter(
      path: string,
      frontmatter: Record<string, unknown>
    ): Promise<{ frontmatter: Record<string, unknown> }>
  }

  dialog: {
    confirm(args: { title?: string; message: string; danger?: boolean }): Promise<boolean>
  }

  schema: {
    read(): Promise<Schema>
    write(schema: Schema): Promise<Schema>
  }

  shell: {
    /** Opens a file with the OS default application. Path must be inside the workspace. */
    openPath(path: string): Promise<void>
  }

  index: {
    /** Get the current snapshot of all indexed docs in the active workspace. */
    snapshot(): Promise<IndexSnapshot>
    /** Subscribe to index-updated events. Returns an unsubscribe fn. */
    onChange(listener: (event: IndexChangeEvent) => void): () => void
  }

  view: {
    /** Read a standalone view definition (.wvdb.json) by absolute path. */
    read(path: string): Promise<ViewDefinition>
    /** Write a standalone view definition (.wvdb.json) by absolute path. */
    write(path: string, def: ViewDefinition): Promise<ViewDefinition>
    /** Create a new .wvdb.json file. */
    create(args: { parentDir: string; name: string; kind: ViewKind }): Promise<{ path: string }>
  }

  settings: {
    read(): Promise<AppSettings>
    write(next: AppSettings): Promise<AppSettings>
  }
}

export interface PingResult {
  ok: true
  message: string
  receivedAt: string
}

export const IpcChannels = {
  ping: 'wikiview:ping',

  workspaceOpen: 'wikiview:workspace.open',
  workspaceOpenLast: 'wikiview:workspace.openLast',
  workspaceRefresh: 'wikiview:workspace.refresh',
  workspaceWatch: 'wikiview:workspace.watch',
  workspaceUnwatch: 'wikiview:workspace.unwatch',
  workspaceChanged: 'wikiview:workspace.changed',

  entryCreate: 'wikiview:entry.create',
  entryRename: 'wikiview:entry.rename',
  entryDelete: 'wikiview:entry.delete',
  entryReveal: 'wikiview:entry.reveal',

  fileRead: 'wikiview:file.read',
  fileReadText: 'wikiview:file.readText',
  fileWriteBody: 'wikiview:file.writeBody',
  fileWriteFrontmatter: 'wikiview:file.writeFrontmatter',

  dialogConfirm: 'wikiview:dialog.confirm',

  schemaRead: 'wikiview:schema.read',
  schemaWrite: 'wikiview:schema.write',

  shellOpenPath: 'wikiview:shell.openPath',

  indexSnapshot: 'wikiview:index.snapshot',
  indexChanged: 'wikiview:index.changed',

  viewRead: 'wikiview:view.read',
  viewWrite: 'wikiview:view.write',
  viewCreate: 'wikiview:view.create',

  settingsRead: 'wikiview:settings.read',
  settingsWrite: 'wikiview:settings.write'
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]
