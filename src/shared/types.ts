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
  /** Absolute path to the bundle's index document (the child with `wikiview.role: index`). */
  indexPath: string
  /** Every file/subdirectory inside the bundle except the index doc. */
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
  /** Absolute path to the `.wvdb.json` marker file inside this directory. */
  viewPath: string
  /** ViewKind derived from the marker file. */
  viewKind: ViewKind
  /** Per-database schema override from `.wvdb.json`. Merged on top of the global schema. */
  schema?: Schema
  /** Markdown children, same rules as a folder. */
  children: Entry[]
}

export type Entry = DocumentEntry | BundleEntry | FolderEntry | AssetEntry | DatabaseEntry

// ───────────────────────── Workspace ─────────────────────────

export interface Workspace {
  root: string
  /** The root tree. Root is a synthetic FolderEntry whose `path` === `root`. */
  tree: FolderEntry
  /** Display name for the project. Defaults to basename of `root` on first open. */
  name: string
  /** True when `.wikiview/workspace.json` was just created this open — renderer should prompt for a name. */
  isNew: boolean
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

export type NewEntryKind = 'document' | 'bundle' | 'database' | 'file' | 'folder'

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
  /** Display name (filename minus .md; parent directory name if bundle index). */
  name: string
  /** True if this doc carries `wikiview.role: index` frontmatter. */
  isBundleIndex: boolean
  /** Raw frontmatter as parsed YAML. */
  frontmatter: Record<string, unknown>
  /** File mtime in ms. */
  mtimeMs: number
}

/** Bundle role marker; set on the chosen child document's frontmatter. */
export const BUNDLE_INDEX_ROLE = 'index' as const

/** Inspect a frontmatter blob for the nested `wikiview.role` marker. */
export function getWikiviewRole(fm: Record<string, unknown> | undefined): string | undefined {
  const wv = fm?.wikiview
  if (wv && typeof wv === 'object' && !Array.isArray(wv)) {
    const role = (wv as Record<string, unknown>).role
    if (typeof role === 'string') return role
  }
  return undefined
}

export interface IndexSnapshot {
  root: string
  documents: IndexedDocument[]
}

export interface IndexChangeEvent {
  root: string
  documents: IndexedDocument[]
}

// ───────────────────────── Link index ─────────────────────────

/** One outgoing link from a markdown document to another markdown document. */
export interface LinkRef {
  /** Absolute path of the target `.md` file (post URL decode + path resolution). */
  target: string
  /** Original href as it appeared in the source, preserved for rename rewrites. */
  rawHref: string
  /** `#fragment` portion of the original href, if any. */
  fragment?: string
}

export interface BrokenLink {
  rawHref: string
  /** Absolute path we tried to resolve to, for diagnostics. */
  resolvedAttempt: string
}

/** Link state for one source document. Maps alongside IndexedDocument, keyed by abs path. */
export interface DocumentLinks {
  /** Source doc absolute path. */
  path: string
  outgoing: LinkRef[]
  broken: BrokenLink[]
}

export interface LinkSnapshot {
  root: string
  /** Full outgoing table. Consumers invert for incoming on demand, or use server-side helpers. */
  outgoing: DocumentLinks[]
}

export interface LinkChangeEvent {
  root: string
  /** Sources touched since the last event. Renderer patches its local cache. */
  updated: DocumentLinks[]
  /** Source paths that were removed. */
  removed: string[]
  /** Full incoming map snapshot, recomputed on each change. Cheap to send; simplifies the renderer. */
  incoming: Array<{ target: string; sources: string[] }>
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
  /** If false, only direct-child markdown files are rows. Default true. */
  recursive?: boolean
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
  /** Database-scoped schema. When present, overrides the global schema by property name
   *  for docs inside this database. Base properties are never overridden. */
  schema?: Schema
  /** Table-view column widths in pixels, keyed by property name. Clamped to a 60px minimum. */
  columnWidths?: Record<string, number>
}

// ───────────────────────── Annotations (highlights & notes) ─────────────────────────

/** A single highlight (with an optional margin note) over a document's rendered text.
 *  Selectors are computed against *rendered plain text*, never the source — see
 *  `.claude/specifications/annotations-spec.md` §3. */
export interface Annotation {
  /** Stable id, generated once at creation. */
  id: string
  // --- selectors, tried in priority order on load ---
  /** The highlighted rendered text. */
  exact: string
  /** ~32 chars of rendered text before `exact` (disambiguates duplicates). */
  prefix: string
  /** ~32 chars of rendered text after `exact`. */
  suffix: string
  /** Offset into rendered plain text — a resolve HINT, refreshed on each successful anchor. */
  textPosition: { start: number; end: number }
  // --- payload ---
  color: AnnotationColor
  /** Optional plain-text margin note. */
  note: string | null
  /** ISO timestamp. */
  createdAt: string
  /** ISO timestamp. */
  updatedAt: string
}

export type AnnotationColor = 'yellow' | 'green' | 'pink'

export const ANNOTATION_COLORS: AnnotationColor[] = ['yellow', 'green', 'pink']

/** Per-file sidecar shape, stored under `.wikiview/annotations/<hash>.json`. */
export interface AnnotationFile {
  version: 1
  /** Workspace-relative POSIX path of the annotated file, for integrity / rename recovery. */
  docPath: string
  /** Which viewer produced these anchors. v1: markdown only. */
  format: 'markdown' | 'html'
  annotations: Annotation[]
}

// ── HTML annotation bridge (parent ↔ in-frame agent over postMessage) ──
//
// The HTML viewer's iframe is cross-origin to the parent renderer (file:// vs
// wikiview://), so the parent can't touch the frame's DOM. Instead a small agent
// injected into the frame does all DOM work (resolve, paint, select, hit-test)
// and exchanges these messages with the parent. Both sides import these types;
// the agent bundles them in. See `.claude/specifications/annotations-spec.md` §5.2.

/** The selector subset the agent needs to resolve + paint one highlight. */
export interface AnnotationPaintInput {
  id: string
  exact: string
  prefix: string
  suffix: string
  textPosition: { start: number; end: number }
  color: AnnotationColor
}

/** A placed highlight's bounding box, in *frame-viewport* coordinates. */
export interface AnnotationPlacement {
  id: string
  top: number
  left: number
  width: number
  height: number
}

/** A live selection captured in the frame: anchor bundle + rect in frame coords. */
export interface AnnotationSelectionReport {
  bundle: {
    exact: string
    prefix: string
    suffix: string
    textPosition: { start: number; end: number }
  }
  rect: { top: number; left: number; width: number; height: number }
}

/** Messages the parent sends into the frame. */
export type AnnotationHostMessage =
  | { t: 'wv-annot:init' }
  | { t: 'wv-annot:render'; annotations: AnnotationPaintInput[]; dark: boolean }
  | { t: 'wv-annot:scrollto'; id: string }

/** Messages the frame agent sends back to the parent. */
export type AnnotationFrameMessage =
  | { t: 'wv-annot:ready' }
  | { t: 'wv-annot:rendered'; placed: AnnotationPlacement[]; orphans: string[] }
  | { t: 'wv-annot:selection'; selection: AnnotationSelectionReport | null }
  | { t: 'wv-annot:click'; id: string | null }
  | { t: 'wv-annot:contentchange' }

/**
 * Sentinel URL pathname the protocol handler recognizes and serves the agent IIFE
 * from app resources (NOT a workspace file — bypasses the root check). The viewer
 * injects `<script src="wikiview://local/__wikiview/annot-agent.js">`.
 */
export const ANNOTATION_AGENT_PATHNAME = '/__wikiview/annot-agent.js'

// ───────────────────────── Settings (M10) ─────────────────────────

export type ThemePreference = 'light' | 'dark' | 'system'

export interface AppSettings {
  theme: ThemePreference
}

export const DEFAULT_SETTINGS: AppSettings = { theme: 'system' }

// ───────────────────────── Sync (S3) ─────────────────────────

export interface SyncRemote {
  provider: 's3'
  endpoint: string
  region: string
  bucket: string
  /** Key prefix within the bucket. Trailing slash optional; normalized server-side. */
  prefix: string
}

export type SyncInterval = 'manual' | '30s' | '2m' | '5m' | '15m' | '1h'

export interface SyncSizeLimits {
  /** Files at or above this size are still synced but reported as warnings. */
  warnBytes: number
  /** Files at or above this size are hard-skipped (not uploaded, not tombstoned). */
  hardSkipBytes: number
}

export interface SyncConfig {
  enabled: boolean
  interval: SyncInterval
  remote: SyncRemote
  /** Optional per-file size caps; defaults to 50MB warn / 500MB skip. */
  sizeLimits?: SyncSizeLimits
  /** Override for `updatedBy` stamped on manifests; defaults to OS hostname. */
  deviceName?: string
}

export interface ManifestEntry {
  /** sha256 of file contents, hex. */
  hash: string
  size: number
  /** ISO 8601 local mtime at upload time. */
  mtime: string
  deleted?: true
  deletedAt?: string
}

export interface Manifest {
  version: 1
  workspaceId: string
  updatedAt: string
  updatedBy: string
  /** Key: POSIX relative path from workspace root. */
  entries: Record<string, ManifestEntry>
}

export type SyncState = 'disabled' | 'idle' | 'syncing' | 'error'

export interface SyncStatus {
  state: SyncState
  lastSyncedAt: string | null
  lastError: string | null
  inFlight?: {
    phase: 'manifest' | 'download' | 'upload' | 'commit'
    done: number
    total: number
    /** Bytes transferred so far during this phase (download + upload only). */
    bytes?: number
  }
}

export interface SyncResult {
  uploaded: number
  downloaded: number
  deleted: number
  durationMs: number
  /** Files that exceeded `sizeLimits.hardSkipBytes` and were omitted. */
  skipped?: Array<{ relPath: string; size: number }>
  /** Files above `sizeLimits.warnBytes` but still synced. */
  warned?: Array<{ relPath: string; size: number }>
}

export interface SyncGcResult {
  /** Total objects under `prefix/files/` at scan time. */
  scanned: number
  /** Objects referenced by the manifest (including tombstones). */
  referenced: number
  /** Deleted orphans older than the safety window. */
  deleted: number
  /** Orphans present but skipped because they were within the safety window. */
  tooYoung: number
  durationMs: number
}

export interface SyncTestConnectionResult {
  ok: boolean
  error?: string
}

export interface SyncCloneArgs {
  remote: SyncRemote
  credentials: { accessKeyId: string; secretAccessKey: string }
  targetDir: string
}

/** Returned by `sync.probeFirstSync()` — drives the enable-on-existing modal. */
export interface SyncFirstSyncProbe {
  hasLocalState: boolean
  remoteExists: boolean
  remoteEntryCount: number
}

/** One conflict-artifact batch produced by a sync tick. */
export interface SyncConflictBatch {
  /** Timestamp folder name under `.wikiview/conflicts/`. */
  ts: string
  /** Absolute path to the batch folder. */
  path: string
  /** Entries inside, with parsed `.conflict.json` metadata when present. */
  entries: Array<{
    relPath: string
    absPath: string
    reason?: string
    side?: 'local' | 'remote'
    hash?: string
    mtime?: string
    capturedAt?: string
  }>
}

// ───────────────────────── Terminal ─────────────────────────

/**
 * A terminal session lives in the main process as a node-pty instance; the
 * renderer drives it via IPC. `cwd` / `shell` are absolute, resolved paths.
 * On Windows the shell is always `wsl.exe` — plain `cmd`/`pwsh` are refused.
 */
export interface TerminalSession {
  id: string
  cwd: string
  shell: string
  title: string
  cols: number
  rows: number
}

export interface TerminalCreateArgs {
  /** Starting directory. Falls back to workspace root if omitted or missing. */
  cwd?: string
  cols?: number
  rows?: number
}

export interface TerminalCreateResult {
  session: TerminalSession
  /** Any buffered output produced before the first listener attaches. */
  backlog: string
}

export interface TerminalUnsupportedError {
  kind: 'unsupported-platform'
  message: string
}

export interface TerminalDataEvent {
  id: string
  data: string
}

export interface TerminalExitEvent {
  id: string
  exitCode: number | null
  signal: number | null
}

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
    /** Set the active workspace's display name (persisted in `.wikiview/workspace.json`). */
    setName(name: string): Promise<{ name: string }>
  }

  entry: {
    create(args: CreateEntryArgs): Promise<{ path: string }>
    rename(args: RenameEntryArgs): Promise<{ path: string }>
    delete(args: DeleteEntryArgs): Promise<void>
    revealInFileManager(path: string): Promise<void>
    /** Add a .wvdb.json to this directory (converts plain folder → database). */
    convertToDatabase(args: { path: string; kind?: ViewKind }): Promise<{ path: string }>
    /** Write `wikiview.role: index` to the chosen child's frontmatter (folder → bundle). */
    convertToBundle(args: { path: string; indexChildPath: string }): Promise<{ path: string }>
    /** Remove .wvdb.json from directory (database → plain folder). Children untouched. */
    unwrapDatabase(args: { path: string }): Promise<{ path: string }>
    /** Strip `wikiview.role` from the bundle's index doc (bundle → plain folder). */
    unwrapBundle(args: { path: string }): Promise<{ path: string }>
    /** Create a new row inside a database, seeded with filter/groupBy values.
     *  `kind` selects a flat `.md` document (default) or a bundle directory. */
    createRow(args: {
      databasePath: string
      name: string
      kind?: 'document' | 'bundle'
      seed?: Record<string, unknown>
    }): Promise<{ path: string }>
  }

  file: {
    read(path: string): Promise<FileContent>
    /** Read a file as plain UTF-8 text. Used by the code viewer. */
    readText(path: string): Promise<string>
    /** Write raw UTF-8 text. For non-markdown files; does not touch frontmatter. */
    writeText(path: string, text: string): Promise<void>
    writeBody(path: string, body: string): Promise<{ frontmatter: Record<string, unknown> }>
    writeFrontmatter(
      path: string,
      frontmatter: Record<string, unknown>
    ): Promise<{ frontmatter: Record<string, unknown> }>
    /** Render the given HTML into a PDF via a hidden BrowserWindow and prompt
     *  the user for a save location. `scale` is passed directly to
     *  `webContents.printToPDF({ scale })`. Returns null if the save dialog
     *  was cancelled, otherwise the absolute path of the written PDF. */
    printToPdf(args: PrintToPdfArgs): Promise<{ path: string } | null>
  }

  dialog: {
    confirm(args: { title?: string; message: string; danger?: boolean }): Promise<boolean>
    /** Native directory picker. Returns absolute path, or null if cancelled. */
    pickDirectory(args?: { title?: string }): Promise<string | null>
  }

  schema: {
    read(): Promise<Schema>
    write(schema: Schema): Promise<Schema>
  }

  shell: {
    /** Opens a file with the OS default application. Path must be inside the workspace. */
    openPath(path: string): Promise<void>
    /** Opens a file or directory in VS Code via the `code` CLI. Path must be inside the workspace. */
    openInVSCode(path: string): Promise<void>
  }

  index: {
    /** Get the current snapshot of all indexed docs in the active workspace. */
    snapshot(): Promise<IndexSnapshot>
    /** Subscribe to index-updated events. Returns an unsubscribe fn. */
    onChange(listener: (event: IndexChangeEvent) => void): () => void
  }

  links: {
    /** Full link snapshot for the active workspace. */
    snapshot(): Promise<LinkSnapshot>
    /** Subscribe to link-index change events. Returns an unsubscribe fn. */
    onChange(listener: (event: LinkChangeEvent) => void): () => void
  }

  view: {
    /** Read a view definition by absolute path to its `.wvdb.json` file. */
    read(path: string): Promise<ViewDefinition>
    /** Write a view definition by absolute path to its `.wvdb.json` file. */
    write(path: string, def: ViewDefinition): Promise<ViewDefinition>
  }

  annotations: {
    /** Read the annotation sidecar for a document (absolute path). Returns an
     *  empty list when no sidecar exists. */
    read(docPath: string): Promise<AnnotationFile>
    /** Replace the annotation sidecar for a document. Writing an empty list
     *  trashes the sidecar. Returns the persisted file. */
    write(docPath: string, annotations: Annotation[]): Promise<AnnotationFile>
  }

  settings: {
    read(): Promise<AppSettings>
    write(next: AppSettings): Promise<AppSettings>
  }

  terminal: {
    /** True when a terminal can be spawned on this platform (always true on mac/linux;
     *  on Windows, only when WSL is available). */
    isSupported(): Promise<{ supported: boolean; reason?: string }>
    /** Spawn a new session. Returns the session handle + any pre-attach backlog. */
    create(args: TerminalCreateArgs): Promise<TerminalCreateResult>
    /** Send keystrokes (utf-8) to the pty. */
    write(id: string, data: string): Promise<void>
    /** Resize the pty. Clamped to a sane min. */
    resize(id: string, cols: number, rows: number): Promise<void>
    /** Kill + remove the session. */
    dispose(id: string): Promise<void>
    /** List active sessions (used when the renderer remounts). */
    list(): Promise<TerminalSession[]>
    /** Fetch the ring-buffered scrollback for an existing session. */
    getBacklog(id: string): Promise<string>
    /** Subscribe to output. Returns unsubscribe. Delivers to ALL sessions;
     *  consumers filter by id. */
    onData(listener: (event: TerminalDataEvent) => void): () => void
    /** Subscribe to exits. */
    onExit(listener: (event: TerminalExitEvent) => void): () => void
  }

  sync: {
    getConfig(): Promise<SyncConfig | null>
    setConfig(config: SyncConfig): Promise<void>
    setCredentials(creds: { accessKeyId: string; secretAccessKey: string }): Promise<void>
    hasCredentials(): Promise<boolean>
    testConnection(): Promise<SyncTestConnectionResult>
    /** Used from the "Open from Remote" modal — no workspace is open yet. */
    testConnectionDirect(args: {
      remote: SyncRemote
      credentials: { accessKeyId: string; secretAccessKey: string }
    }): Promise<SyncTestConnectionResult>
    cloneFromRemote(args: SyncCloneArgs): Promise<OpenWorkspaceResult>
    syncNow(): Promise<SyncResult>
    /** Probe remote manifest + local state. Used to decide whether to
     *  show the Adopt/Replace modal on first sync with an existing remote. */
    probeFirstSync(): Promise<SyncFirstSyncProbe>
    /** Treat local as authoritative: upload every local body, tombstone
     *  remote-only paths, commit. */
    replaceRemote(): Promise<SyncResult>
    /** Enumerate `.wikiview/conflicts/<ts>/` batches for the active workspace. */
    listConflicts(): Promise<SyncConflictBatch[]>
    /** Trash a single conflict batch folder. */
    deleteConflictBatch(ts: string): Promise<void>
    /** Delete orphan objects under `prefix/files/` older than the safety
     *  window (default 7 days). Safe to run while sync is idle. */
    runOrphanGc(args?: { safetyWindowDays?: number }): Promise<SyncGcResult>
    getStatus(): Promise<SyncStatus>
    onStatus(listener: (status: SyncStatus) => void): () => void
  }

  nav: {
    /** Fires when the main process intercepts a same-window navigation
     *  (typically a workspace asset URL) and hands it back to the renderer
     *  so the pane system opens it instead of replacing the window. */
    onOpenPath(listener: (event: NavOpenPathEvent) => void): () => void
  }

  workspaceState: {
    /** Read persisted UI state for the workspace root. Returns null when no
     *  prior state exists or the file is unreadable — callers start fresh. */
    read(root: string): Promise<PersistedWorkspaceState | null>
    write(root: string, state: PersistedWorkspaceState): Promise<void>
  }
}

export interface PrintToPdfArgs {
  /** Rendered preview HTML (innerHTML of `.markdown-body`). */
  html: string
  /** Extra `<style>` text captured from the renderer so the print window
   *  matches the on-screen preview without needing the Vite dev server. */
  css: string
  /** Suggested filename (no extension); used as the save-dialog default. */
  suggestedName: string
  /** Passed to `webContents.printToPDF({ scale })`. Chromium applies this as
   *  a CSS-px-per-paper-unit ratio *before* pagination — so >1 makes content
   *  bigger and use more pages, <1 makes it smaller and fit more per page.
   *  This is the Notion-style "Scale" knob. */
  scale: number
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
  workspaceSetName: 'wikiview:workspace.setName',

  entryCreate: 'wikiview:entry.create',
  entryRename: 'wikiview:entry.rename',
  entryDelete: 'wikiview:entry.delete',
  entryReveal: 'wikiview:entry.reveal',
  entryConvertToDatabase: 'wikiview:entry.convertToDatabase',
  entryConvertToBundle: 'wikiview:entry.convertToBundle',
  entryUnwrapDatabase: 'wikiview:entry.unwrapDatabase',
  entryUnwrapBundle: 'wikiview:entry.unwrapBundle',
  entryCreateRow: 'wikiview:entry.createRow',

  fileRead: 'wikiview:file.read',
  fileReadText: 'wikiview:file.readText',
  fileWriteText: 'wikiview:file.writeText',
  fileWriteBody: 'wikiview:file.writeBody',
  fileWriteFrontmatter: 'wikiview:file.writeFrontmatter',
  filePrintToPdf: 'wikiview:file.printToPdf',

  dialogConfirm: 'wikiview:dialog.confirm',
  dialogPickDirectory: 'wikiview:dialog.pickDirectory',

  schemaRead: 'wikiview:schema.read',
  schemaWrite: 'wikiview:schema.write',

  shellOpenPath: 'wikiview:shell.openPath',
  shellOpenInVSCode: 'wikiview:shell.openInVSCode',

  indexSnapshot: 'wikiview:index.snapshot',
  indexChanged: 'wikiview:index.changed',

  linksSnapshot: 'wikiview:links.snapshot',
  linksChanged: 'wikiview:links.changed',

  viewRead: 'wikiview:view.read',
  viewWrite: 'wikiview:view.write',

  annotationsRead: 'wikiview:annotations.read',
  annotationsWrite: 'wikiview:annotations.write',

  settingsRead: 'wikiview:settings.read',
  settingsWrite: 'wikiview:settings.write',

  syncGetConfig: 'wikiview:sync.getConfig',
  syncSetConfig: 'wikiview:sync.setConfig',
  syncSetCredentials: 'wikiview:sync.setCredentials',
  syncHasCredentials: 'wikiview:sync.hasCredentials',
  syncTestConnection: 'wikiview:sync.testConnection',
  syncNow: 'wikiview:sync.now',
  syncTestConnectionDirect: 'wikiview:sync.testConnectionDirect',
  syncCloneFromRemote: 'wikiview:sync.cloneFromRemote',
  syncProbeFirstSync: 'wikiview:sync.probeFirstSync',
  syncReplaceRemote: 'wikiview:sync.replaceRemote',
  syncListConflicts: 'wikiview:sync.listConflicts',
  syncDeleteConflictBatch: 'wikiview:sync.deleteConflictBatch',
  syncRunOrphanGc: 'wikiview:sync.runOrphanGc',
  syncGetStatus: 'wikiview:sync.getStatus',
  syncStatusChanged: 'wikiview:sync.statusChanged',

  terminalIsSupported: 'wikiview:terminal.isSupported',
  terminalCreate: 'wikiview:terminal.create',
  terminalWrite: 'wikiview:terminal.write',
  terminalResize: 'wikiview:terminal.resize',
  terminalDispose: 'wikiview:terminal.dispose',
  terminalList: 'wikiview:terminal.list',
  terminalGetBacklog: 'wikiview:terminal.getBacklog',
  terminalData: 'wikiview:terminal.data',
  terminalExit: 'wikiview:terminal.exit',

  navOpenPath: 'wikiview:nav.openPath',

  workspaceStateRead: 'wikiview:workspaceState.read',
  workspaceStateWrite: 'wikiview:workspaceState.write'
} as const

export interface NavOpenPathEvent {
  absPath: string
}

// ───────────────────────── Persisted UI state ─────────────────────────
// Stored in .wikiview/workspace.json. Workspace-relative paths only so the
// file survives moves and cross-platform (WSL/Windows) workspace sharing.

export interface PersistedTab {
  id: string
  /** Workspace-relative POSIX path, or null for an empty tab. */
  relPath: string | null
  /** History of relative paths; empty array is fine. */
  history: string[]
  historyIndex: number
}

export interface PersistedTabGroup {
  id: string
  tabs: PersistedTab[]
  activeTabId: string
}

export interface PersistedWorkspaceState {
  version: 1
  tabGroups: PersistedTabGroup[]
  activeGroupId: string
  splitRatio?: number
  /** Workspace-relative POSIX paths of expanded folders/bundles. */
  expanded?: string[]
}

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]
