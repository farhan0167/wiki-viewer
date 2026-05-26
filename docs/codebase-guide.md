# Codebase Guide — Everything Except Sync

A design/architecture walkthrough of wiki-view for a new developer. The
sync subsystem has its own doc at [`docs/sync-system.md`](./sync-system.md);
this one covers everything else: the Electron shell, the indexer, the
tree builder, the renderer stores, the markdown pipeline, the query
engine, and the view layer. Read that one after this one if you'll be
touching S3.

Authoritative spec for the overall shape of the app is
[`CLAUDE.md`](../CLAUDE.md) at the repo root — if this doc disagrees,
that wins.

---

## 1. What is this app?

wiki-view is a **local-first, Notion-style wiki + lightweight database
viewer** built as an Electron desktop app. Two ideas drive every design
decision:

1. **The filesystem is the source of truth.** Documents are plain `.md`
   files with YAML frontmatter. "Databases" are just folders with a
   `.wvdb.json` marker. "Bundles" are folders whose index is a sibling
   `.md` with `wikiview.role: index` in its frontmatter. A user who
   quits wiki-view still has their entire workspace as readable,
   editable files on disk. No proprietary format, no hidden database.
2. **Kind is determined by inspection, not config.** The walker looks at
   what's in a directory and decides whether it's a folder, a bundle,
   or a database. You can convert between them by adding/removing
   marker files. There's no central registry.

Everything downstream flows from those two ideas — the IPC surface, the
indexer, the watcher, the view layer.

### Non-goals (read these first)

- Cloud-native / multi-user editing (see `docs/sync-system.md` for the
  single-user sync story).
- A full relational DB. Databases are just folders; queries are
  in-memory JS over frontmatter.
- WYSIWYG rich text. Markdown source + a rendered preview, split-able.
- Plugins / extensibility. Everything is in-tree today.

---

## 2. The mental model in one picture

```mermaid
flowchart LR
  subgraph MainProcess[Main process — Node/Electron]
    FS[("Workspace<br/>(filesystem)")]
    Tree[workspace.ts<br/>tree builder]
    Idx[indexer.ts<br/>frontmatter + link graph]
    Watch[watcher.ts<br/>chokidar + debounce]
    IPC[index.ts<br/>IPC handlers<br/>+ activeRoot]
    FS --> Tree
    FS --> Idx
    FS --> Watch
    Watch -->|change events| Tree
    Watch -->|change events| Idx
    Tree --> IPC
    Idx --> IPC
  end

  subgraph Preload[Preload — contextBridge]
    API[window.api<br/>typed forwarder]
  end

  subgraph Renderer[Renderer — React + Zustand]
    Stores[Zustand stores<br/>workspace / index / links<br/>schema / settings]
    UI[Components<br/>Sidebar / DocumentPane<br/>DatabasePane / AssetPane]
    Query[query.ts<br/>filters / sorts / groupBy]
    Stores --> UI
    Stores --> Query
    Query --> UI
  end

  IPC <-->|invoke| API
  IPC -->|push events| API
  API <--> Stores
```

Three things to internalize before reading any file:

1. **Main process owns state.** The tree, the frontmatter index, and
   the link graph all live in Node memory. The renderer is a client.
2. **IPC is push-driven.** Mutations come from the renderer as
   `invoke()` calls; updates come back as broadcast events
   (`workspaceChanged`, `indexChanged`, `linksChanged`). The renderer
   never mutates its own stores from the UI without a main-process
   round trip.
3. **Every path-accepting handler validates against `activeRoot`.**
   There's exactly one open workspace at a time; `assertInsideRoot`
   is the single choke point for path safety.

---

## 3. Repo layout

```
wiki-viewer/
├── electron.vite.config.ts     ← three Vite builds: main, preload, renderer
├── tsconfig.{json,node,web}    ← split typecheck: Node code vs DOM code
├── package.json                ← scripts + dep list
├── src/
│   ├── main/                   ← Node-only. Filesystem + IPC.
│   │   ├── index.ts            ← entry, BrowserWindow, IPC registration
│   │   ├── workspace.ts        ← tree builder + kind classification
│   │   ├── indexer.ts          ← frontmatter + link graph
│   │   ├── watcher.ts          ← chokidar + debounced refresh
│   │   ├── entries.ts          ← CRUD + folder↔bundle↔database conversion
│   │   ├── files.ts            ← read/writeBody/writeFrontmatter
│   │   ├── views.ts            ← .wvdb.json read/write
│   │   ├── schema.ts           ← .wikiview/schema.json read/write
│   │   ├── settings.ts         ← app-level prefs (theme)
│   │   ├── protocol.ts         ← wikiview:// asset URL scheme
│   │   └── sync/               ← (see docs/sync-system.md)
│   ├── preload/
│   │   └── index.ts            ← contextBridge → window.api
│   ├── shared/                 ← dependency-free; imported by all layers
│   │   ├── types.ts            ← Entry, ViewDefinition, IPC channels…
│   │   ├── path.ts             ← toPosix() — the only boundary normalizer
│   │   └── markdown-parse.ts   ← shared MDAST parser (remark + gfm)
│   └── renderer/               ← React app. Knows nothing about fs/Electron.
│       └── src/
│           ├── App.tsx         ← lifecycle, IPC subscriptions, routing
│           ├── stores/         ← Zustand; mirror main-process state
│           ├── lib/            ← query, tree, transclusion, markdown…
│           └── components/     ← Sidebar, panes, views, editor, modals
└── docs/
    ├── sync-system.md          ← the other doc
    └── codebase-guide.md       ← you are here
```

Aliases:

- `@shared` → `src/shared` (all three layers)
- `@renderer` → `src/renderer/src` (renderer only)

Prefer them to deep relative paths.

---

## 4. Build + tooling — what runs when

```mermaid
flowchart LR
  Src[src/**] --> TsNode[tsconfig.node.json<br/>main + preload + shared]
  Src --> TsWeb[tsconfig.web.json<br/>renderer + shared + preload .d.ts]
  TsNode --> Check1[typecheck:node]
  TsWeb --> Check2[typecheck:web]
  Check1 & Check2 --> Vite[electron-vite build]
  Vite --> MainOut[out/main]
  Vite --> PreOut[out/preload]
  Vite --> RenOut[out/renderer]
  MainOut & PreOut & RenOut --> Builder[electron-builder<br/>dmg/exe/AppImage]
```

Key scripts (`package.json`):

| Script | What it does |
|--------|--------------|
| `npm run dev` | electron-vite dev server with HMR for the renderer |
| `npm run build` | typecheck both configs, then vite build |
| `npm run typecheck` | both `typecheck:node` and `typecheck:web` |
| `npm run lint` | eslint (flat config) with cache |
| `npm run format` | prettier write |
| `npm run build:{mac,win,linux}` | electron-builder packaging |

There is **no test suite**. `npm run build` (which typechecks first) is
the closest thing to a CI gate. Prefer it over raw typecheck when you
want confidence.

### Why two tsconfigs?

Node code uses `fs`, `electron`, `chokidar` — APIs that don't exist in
the browser. Renderer code uses `document`, React JSX, DOM events —
things Node doesn't have. Splitting the typechecks makes it impossible
to accidentally import Electron internals into a React component (the
build would fail, and then typecheck would fail). This is textbook
Electron discipline.

### Major deps, grouped

- **Shell:** electron, electron-vite, electron-builder, @electron-toolkit/*
- **UI:** React 19, Tailwind 4, Zustand 5, lucide-react (icons)
- **Editor:** CodeMirror 6 (`@codemirror/lang-markdown`, `@codemirror/theme-one-dark`)
- **Markdown pipeline:** remark-parse/gfm/math, rehype-katex, rehype-shiki, rehype-stringify, gray-matter
- **Other renderers:** mermaid 11, react-pdf + pdfjs-dist, shiki for code highlighting
- **Filesystem:** chokidar (watch), ignore (gitignore syntax for `.wikiviewignore`), js-yaml
- **Sync:** `@aws-sdk/client-s3` (main-process only)

---

## 5. The main process, file by file

All ten non-sync files live in [src/main/](../src/main/) and total
~1,900 lines.

### [index.ts](../src/main/index.ts) — the IPC hub

The entry point. Creates the BrowserWindow, registers all ~30 IPC
handlers, and maintains the single mutable `activeRoot` variable that
every path-accepting handler validates against.

Key pieces:

- **`openWorkspaceAt(root)`** — the workspace lifecycle:
  1. unwatch previous workspace
  2. build tree via `buildTree()`
  3. build frontmatter index via `buildIndex()`
  4. start chokidar watcher
  5. hand the `Workspace` object back to the renderer

  The renderer then pulls `.wikiview/workspace.json` via
  `workspaceState.read()` to restore the tab/group layout,
  expanded folders, and split ratio. Missing/malformed state is
  treated as "no prior session" — never an error.
- **`assertInsideRoot(root, target)`** — the guard. Resolves both to
  absolute POSIX, takes `relative(root, target)`, and throws if the
  result starts with `..` or if the round-trip doesn't match. Every
  file-touching handler calls this first.
- **IPC registration block** — a long procedural list of
  `ipcMain.handle(channel, async (...) => ...)` calls. No routing
  framework; it's explicit and greppable.

When adding a new IPC handler, you touch four places:

```mermaid
flowchart LR
  A[shared/types.ts<br/>add channel + signature] --> B[main/index.ts<br/>ipcMain.handle]
  B --> C[preload/index.ts<br/>forward via ipcRenderer.invoke]
  C --> D[renderer uses window.api.X]
```

The channel constants live in `IpcChannels` in [src/shared/types.ts](../src/shared/types.ts).
The renderer never types a channel string directly.

### [workspace.ts](../src/main/workspace.ts) — the tree builder

The heart of "kind is determined by inspection." `buildTree(root)` does
an async recursive walk, classifies each directory, and returns a
`FolderEntry` root node with typed children.

Classification precedence, per directory:

```mermaid
flowchart TB
  start([dir]) --> hasWvdb{contains<br/>.wvdb.json?}
  hasWvdb -->|yes| db[DatabaseEntry<br/>viewPath = .wvdb.json<br/>children = rows]
  hasWvdb -->|no| hasIdx{has child .md with<br/>wikiview.role: index?}
  hasIdx -->|yes| bundle[BundleEntry<br/>indexPath = that .md<br/>children = other siblings]
  hasIdx -->|no| folder[FolderEntry<br/>children = everything]

  subgraph leaves
    md[.md file → DocumentEntry]
    other[everything else → AssetEntry<br/>ext stored lowercase]
  end
```

Hardcoded ignores: `.git`, `node_modules`, `.wikiview`, dotfiles,
`.DS_Store`. Sort order within a directory: folders → databases →
bundles → documents → assets, alphabetical within each bucket.

The bundle case is subtle. The index `.md` does **not** appear in the
bundle's `children` list — the bundle node **is** the document as far
as the UI is concerned. See [src/renderer/src/lib/tree.ts](../src/renderer/src/lib/tree.ts)
for `findDocumentByFilePath`, which handles this aliasing. Don't
bypass that helper; every caller that cares about "given this `.md`
path, what's its UI entry?" needs to go through it.

### [indexer.ts](../src/main/indexer.ts) — frontmatter + link graph

An in-memory cache, keyed by absolute path. For every `.md` in the
workspace we store parsed frontmatter, mtime, and parsed outgoing
links. From outgoing we invert to an incoming map, and from there we
compute broken links.

```mermaid
flowchart LR
  subgraph Scan
    walk[walk workspace] --> each[.md files]
  end

  each --> parse[gray-matter parse<br/>frontmatter + body]
  each --> extract[extract links<br/>remove code blocks first]

  parse --> docs[docs: path → IndexedDocument]
  extract --> outgoing[outgoing: path → LinkRef&#91;&#93;]

  outgoing --> invert[invert]
  invert --> incoming[incoming: target → sources&#91;&#93;]

  outgoing --> check[resolve each target]
  docs --> check
  check --> broken[broken: path → BrokenLink&#91;&#93;]

  docs & outgoing & incoming & broken --> snap[IndexSnapshot]
  snap --> IPC[index.onChange<br/>to renderer]
```

The link regex — `/(?<!\!)\[(?:[^\]]*)\]\(([^)\s]+?)(?:\s+"[^"]*")?\)/g` —
has a negative lookbehind for `!` so image syntax `![](…)` doesn't
count as a link. Before running it we strip fenced code blocks and
inline code so links inside ``` ` ``` spans don't pollute the graph.

**`applyChanges(root, window, changes)`** is the incremental path. When
the watcher reports added/modified/removed files, we:

1. drop removed files from `docs`, `outgoing`, `broken`
2. for each added/modified, reparse and update
3. recompute broken for any doc whose links point to an affected target
4. broadcast `indexChanged` and `linksChanged` events

There's also a disk cache at `.wikiview/link-cache.json`, mtime-keyed,
versioned (`CACHE_VERSION = 1`) — a cold start reuses parsed links
where mtime hasn't changed.

### [watcher.ts](../src/main/watcher.ts) — the filesystem watcher

Chokidar with `awaitWriteFinish` (80ms stability, 40ms poll) and a
120ms debounce on top. Multiple events flush into a single
`flushPending()` which rebuilds the tree and calls `applyChanges()` on
the indexer.

Two hooks for sync (documented fully in sync-system.md, skimmed here):

- **Suppression map** — sync populates `path → expected hash` entries
  before renaming staged blobs into place. Watcher re-hashes on each
  event and drops it if the hash matches. Prevents echo.
- **`quiesceWorkspace(root)`** — a reentrant counter that pauses the
  debounced flush for the duration of a sync tick. At release, one
  `refreshNow` covers all touched paths.

Even if you never touch sync, you'll see these two calls during
mutations driven from [entries.ts](../src/main/entries.ts) — they
prevent the user's own create/rename from firing a redundant tree
rebuild before the IPC call returns.

### [entries.ts](../src/main/entries.ts) — CRUD + conversions

Everything that mutates the workspace goes through here:

| Function | What it does |
|----------|--------------|
| `createEntry` | doc / folder / bundle / database; seeds frontmatter or marker file |
| `renameEntry` | path rename; watcher handles the tree rebuild |
| `deleteEntry` | `shell.trashItem` first, falls back to `fs.rm` only on WSL UNC failures |
| `convertToDatabase` | adds `.wvdb.json` to a folder |
| `convertToBundle` | adds `wikiview.role: index` to a chosen child `.md` |
| `unwrapDatabase` | removes `.wvdb.json` |
| `unwrapBundle` | removes `wikiview.role` from the index doc |
| `createRow` | creates a new `.md` inside a database, seeded from the current view's filters/groupBy |

Frontmatter serialization is centralized in `serializeMarkdown()` — a
single format for the whole app:

```
---
<js-yaml dump, lineWidth: -1, sortKeys: false>
---

<body with leading blank lines trimmed>
```

`lineWidth: -1` means "never wrap"; preserves the user's YAML
structure exactly so round-trips are byte-stable.

### [files.ts](../src/main/files.ts) — the file I/O primitives

Four functions, all boundary-validated:

- `readFile(root, path)` → tagged union: `{ kind: 'markdown', frontmatter, body, raw }` or `{ kind: 'binary', base64 }`
- `readText(root, path)` — plain UTF-8 (used by CodeViewer)
- `writeBody(root, path, body)` — reads existing frontmatter, merges
  `updated` timestamp, writes back
- `writeFrontmatter(root, path, patch)` — inverse; patches
  frontmatter, leaves body alone, always stamps `updated`

**Never hand-roll YAML writes in the renderer.** Always go through
`writeBody` / `writeFrontmatter` IPC. The auto-`updated` stamp is load-
bearing for sort-by-updated and for LWW conflict resolution in sync.

### [views.ts](../src/main/views.ts) — `.wvdb.json` read/write

A database is a folder plus a JSON file that describes one lens over
its contents. The JSON is a `ViewDefinition`:

```ts
interface ViewDefinition {
  kind: 'table' | 'board' | 'list' | 'gallery'
  title?: string
  scope?: { recursive?: boolean; tags?: string[] }
  properties?: string[]         // columns / visible card props
  filters?: ViewFilter[]        // AND-ed
  sort?: ViewSort[]             // applied in order
  groupBy?: string              // board: required; list: optional
  coverProperty?: string        // gallery: path to cover image
}
```

`views.ts` just reads, normalizes (strips unknown fields, coerces
arrays), validates, and writes. The interesting logic — how these
definitions turn into query results — lives in
[src/renderer/src/lib/query.ts](../src/renderer/src/lib/query.ts),
covered in §8.

`peekViewKind(path)` does a fast parse for the tree builder (so it can
label the entry with the correct icon without paying for full
normalization).

### [schema.ts](../src/main/schema.ts) — custom property definitions

`.wikiview/schema.json` stores a list of user-defined `PropertyDef`s:

```ts
interface PropertyDef {
  name: string          // frontmatter key
  type: 'string' | 'number' | 'date' | 'datetime'
      | 'checkbox' | 'select' | 'multiselect' | 'url'
  options?: string[]    // for select / multiselect
  hidden?: boolean
}
```

These live **above** the per-workspace base properties (`title`,
`created`, `updated`, `tags`) defined in [src/shared/types.ts](../src/shared/types.ts)
as `BASE_PROPERTIES`. Base props are always present, never removable;
schema props are additive. Both get rendered by the PropertiesPanel.

### [settings.ts](../src/main/settings.ts) — app preferences

A tiny module. Today's entire schema is `{ theme: 'light' | 'dark' |
'system' }`, persisted to `app.getPath('userData')/settings.json`.
Split out as its own module so future preferences have a home.

### [protocol.ts](../src/main/protocol.ts) — `wikiview://` scheme

Custom protocol registration for asset loading. The renderer would
normally be forbidden from loading arbitrary `file://` URLs for
security; instead, asset components (ImageViewer, PdfViewer) build
`wikiview://local/<encoded abs path>` URLs and this handler:

1. decodes the pathname
2. calls `assertInsideRoot(activeRoot, path)`
3. serves via `net.fetch(pathToFileURL(path))`

Same path-safety story as every IPC handler.

---

## 6. Preload — the one forwarder

[src/preload/index.ts](../src/preload/index.ts) does exactly one job:
mirror every IPC channel into a strongly-typed `window.api` object via
`contextBridge.exposeInMainWorld`. Shape:

```ts
window.api: WikiViewApi = {
  workspace: { open, openLast, refresh, onChange, setName, … },
  entry:     { create, rename, delete, convertToDatabase, convertToBundle, createRow, … },
  file:      { read, readText, writeBody, writeFrontmatter },
  schema:    { read, write },
  view:      { read, write },
  index:     { snapshot, onChange },
  links:     { snapshot, onChange },
  settings:  { read, write },
  shell:     { openPath, revealInFileManager },
  dialog:    { confirm, pickDirectory },
  sync:      { … },  // see sync-system.md
}
```

The type lives in [src/shared/types.ts](../src/shared/types.ts) and is
imported by both the preload and the renderer (`src/preload/index.d.ts`
augments `Window` so TS knows `window.api` is typed everywhere).

No business logic here. If you find yourself wanting to add a
condition or transformation in preload, it belongs in main or the
renderer instead — preload is security-sensitive and should stay
boring.

---

## 7. Shared — the three-layer contract

Three files in [src/shared/](../src/shared/), imported by all layers
via the `@shared` alias:

- **[types.ts](../src/shared/types.ts)** (~630 lines). `Workspace`,
  the `Entry` discriminated union (document / folder / bundle /
  database / asset), `IndexedDocument`, link-graph types,
  `ViewDefinition` + filter/sort/scope, `PropertyDef`, the
  `IpcChannels` enum, and all sync types. **Spend 10 minutes here
  first; nothing else makes sense without it.**
- **[path.ts](../src/shared/path.ts)** — a single function, `toPosix`.
  Every path crossing main↔preload↔renderer goes through it. Windows
  backslashes never make it into the renderer.
- **[markdown-parse.ts](../src/shared/markdown-parse.ts)** — lazy-
  initialized `unified().use(remarkParse).use(remarkGfm)` parser,
  reused across indexer and renderer. Returns an MDAST `Root`.

`@shared` modules **must not import Electron, Node-only fs, or DOM
APIs.** They're the one place where all three layers share code, so
keeping them pure is what makes the split work.

---

## 8. Renderer — state flow

The renderer is a React app with five Zustand stores and a tree of
presentational components. State hydration pattern is the same
everywhere:

```mermaid
sequenceDiagram
  participant App as App.tsx
  participant Store as Zustand store
  participant API as window.api
  participant Main as main process

  App->>Store: load()
  Store->>API: someChannel.snapshot()
  API->>Main: ipcRenderer.invoke
  Main-->>API: initial data
  API-->>Store: set state

  Note over App,Main: Subsequent updates come via push events

  Main->>API: workspace/index/linksChanged
  API->>App: onChange callback
  App->>Store: setTree / setIndex / applyLinks
  Store-->>App: components re-render
```

Mutations always round-trip: component → `window.api.entry.create(…)`
→ main does the fs write → watcher fires → tree rebuild → broadcast
→ renderer stores update → components re-render. **Do not mutate
stores directly from UI handlers.**

### The five stores

File: [src/renderer/src/stores/](../src/renderer/src/stores/)

| Store | State | Hydrated via |
|-------|-------|--------------|
| `useWorkspaceStore` | workspace, tree, expanded set, `tabGroups` (each with its own tabs + active tab), `activeGroupId`, error | `workspace.openLast()` at startup; `onChange` keeps tree fresh; `workspaceState.read()` hydrates the tab/group layout from `.wikiview/workspace.json` |
| `useIndexStore` | `documents: IndexedDocument[]` | `index.snapshot()` on workspace open; `index.onChange` |
| `useLinksStore` | outgoing Map, incoming Map | `links.snapshot()` + `links.onChange` |
| `useSchemaStore` | schema (custom PropertyDefs) | `schema.read()`; rewrites via `schema.write()` |
| `useSettingsStore` | app settings (theme) | `settings.read()`; `applyTheme()` toggles `theme-dark` class |

`useSyncStore` also exists but is documented in the sync doc.

[App.tsx](../src/renderer/src/App.tsx) wires the whole thing up:
subscribes to `openLast` at mount, loads all stores on workspace open,
and registers the three `onChange` listeners (`workspace`, `index`,
`links`).

### The query engine — [lib/query.ts](../src/renderer/src/lib/query.ts)

This is how a `ViewDefinition` + `IndexedDocument[]` becomes a
rendered table/board/list/gallery. It's a pure function tree; no React,
no IPC.

```mermaid
flowchart LR
  Docs[IndexedDocument&#91;&#93;<br/>from useIndexStore] --> Scope
  Def[ViewDefinition<br/>from .wvdb.json] --> Scope
  DBPath[scopeRoot<br/>database dir] --> Scope

  Scope[applyScope<br/>prefix + recursive + tags] --> Filter
  Filter[matchFilter<br/>12 operators] --> Sort
  Sort[multi-key sort<br/>numeric-aware] --> Rows[rows]
  Rows --> GroupBy{view.groupBy?}
  GroupBy -->|yes| Groups[groupBy<br/>multiselect explodes]
  GroupBy -->|no| Flat[flat rows]
```

Filter operators (all in one switch, line ~42):

```
eq, neq, contains, not-contains,        ← string
has, not-has,                           ← array membership (tags, multiselect)
gt, lt, gte, lte,                       ← numeric or lexical
empty, not-empty                        ← presence
```

Type coercion helpers (`asString`, `asNumber`, `asArray`, `isEmpty`)
let filters work against arbitrary frontmatter shapes without
pre-knowing the schema — a tag array stays an array, a stringy date
sorts lexically and still gives reasonable results.

Default sort, applied if the view specifies none: `updated DESC, name
ASC`.

**Performance note:** `runQuery` is called on every React render of a
DatabasePane. There's no memoization today. For workspaces of a few
thousand docs it's fine; if you're looking at a 50k-doc workspace,
that's where you'd start optimizing.

### The render pipeline — `lib/markdown.ts` + companions

Markdown rendering is a multi-stage pipeline because we need to
extract things that remark would otherwise either swallow (mermaid)
or mangle (transclusions, embedded views).

```mermaid
flowchart TB
  Body[raw markdown body] --> Mermaid[extractMermaid<br/>pull ```mermaid blocks]
  Mermaid --> Views[extractEmbeddedViews<br/>pull ```wikiview-view blocks]
  Views --> Embeds[extractEmbeds<br/>pull !&#91;&#91;target&#93;&#93; transclusions]
  Embeds --> Sentinels[body with<br/>%%WIKIVIEW-MERMAID:N%%<br/>%%WIKIVIEW-VIEW:N%%<br/>%%WIKIVIEW-EMBED:N%%]

  Sentinels --> Remark[remark-parse<br/>+ gfm + math]
  Remark --> Rehype[remark-rehype]
  Rehype --> Katex[rehype-katex]
  Katex --> Shiki[rehype-shiki]
  Shiki --> Html[HTML string]

  Html --> Split[split on sentinels]
  Split --> Render[render segments:<br/>raw HTML islands<br/>+ React components]

  Render --> MermaidComp[&lt;MermaidBlock/&gt;]
  Render --> ViewComp[&lt;ViewRenderer/&gt; inline]
  Render --> EmbedComp[&lt;EmbeddedDocument/&gt; recursive]
```

Why the sentinel dance? Because remark would syntax-highlight a
```mermaid``` block as a code fence (wrong), or render a custom
`wikiview-view` fence as escaped text (useless), or treat `![[foo]]`
as an image + an orphan bracket. Pulling them out pre-parse lets the
standard pipeline run on what it understands, and lets us render
React components for the specials.

Notable modules:

- **[lib/embeddedViews.ts](../src/renderer/src/lib/embeddedViews.ts)**
  — extracts ```wikiview-view``` fenced blocks; JSON-parses their
  content into a `ViewDefinition`; same `ViewRenderer` as the
  DatabasePane uses.
- **[lib/transclusion.ts](../src/renderer/src/lib/transclusion.ts)** —
  `![[path/to/doc]]` syntax; resolves relative, then bundle-aware,
  then workspace-wide by name. `MAX_EMBED_DEPTH = 3` prevents
  cycles; EmbeddedDocument recursively calls MarkdownPreview.
- **[lib/mermaidBlocks.ts](../src/renderer/src/lib/mermaidBlocks.ts)**
  — extracts and indexes; MermaidBlock renders via the `mermaid` lib.
- **[lib/resolveUrl.ts](../src/renderer/src/lib/resolveUrl.ts)** —
  decides whether a link's href is external (pass through), a
  document (`.md` → navigate), or an asset (→ `wikiview://local/…`
  protocol URL).
- **[lib/assetKind.ts](../src/renderer/src/lib/assetKind.ts)** —
  extension → `image | pdf | code | unknown` + language mapping for
  Shiki.

### Components — a tour

All under [src/renderer/src/components/](../src/renderer/src/components/).

```mermaid
flowchart LR
  App --> Sidebar
  App --> Groups[TabGroup&#91;&#93;<br/>1 or 2, left-to-right]

  Sidebar --> SidebarRow
  Sidebar --> CreateRow
  Sidebar --> BundleIdxPick[BundleIndexPicker]
  Sidebar --> CtxMenu[ContextMenu]

  Groups --> CP[ContentPane<br/>one per group]
  CP --> TabStrip
  CP -->|active tab → document entry| DocPane[DocumentPane]
  CP -->|active tab → database entry| DbPane[DatabasePane]
  CP -->|active tab → asset entry| AsPane[AssetPane]

  DocPane --> Editor[MarkdownEditor<br/>CodeMirror 6]
  DocPane --> Preview[MarkdownPreview]
  DocPane --> Outline
  DocPane --> Backlinks
  DocPane --> Props[PropertiesPanel]

  DbPane --> VC[ViewConfigPanel]
  DbPane --> VR[ViewRenderer]
  VR --> Table[TableView]
  VR --> Board[BoardView]
  VR --> List[ListView]
  VR --> Gallery[GalleryView]

  AsPane --> Img[ImageViewer]
  AsPane --> Pdf[PdfViewer]
  AsPane --> Code[CodeViewer]
  AsPane --> Unk[UnknownViewer]

  App --> CmdPalette[CommandPalette<br/>Cmd+K]
  App --> SyncMod[SyncSettings modal]
  App --> CloneMod[CloneFromRemote modal]
```

Highlights and gotchas:

- **Sidebar.tsx (~400 lines)** — tree rendering, context menu,
  create/rename/delete/convert/unwrap actions. Large. A candidate for
  breaking up along the "operations" axis (each conversion is its own
  handler path today).
- **DocumentPane.tsx (~330 lines)** — editor + preview + conflict
  resolution. The "external change while editor is dirty" dialog is
  the trickiest bit: `externalChangeToken` in App.tsx increments on
  every tree broadcast, and DocumentPane diffs the disk body against
  the editor body to decide whether to prompt.
- **MarkdownPreview.tsx (~260 lines)** — drives the pipeline from §8
  and stitches React components back into the rendered HTML string.
  The `dangerouslySetInnerHTML` island is safe because remark-rehype
  runs without `allowDangerousHtml`.
- **Views/** — each view (Table/Board/List/Gallery) is a thin render
  over the same rows. `format.tsx` has the per-property cell
  formatters so a tag list looks the same in every view.
- **Properties/PropertiesPanel.tsx (~290 lines)** — renders the
  merged base + schema props. On-add flow infers the type from the
  current value in frontmatter (e.g., array → multiselect). Dispatches
  writes via `window.api.file.writeFrontmatter`.
- **CommandPalette.tsx** — Cmd/Ctrl+K to open; fuzzy filter over
  documents + built-in commands.

---

## 9. Concepts to internalize

### Tab groups and the split view

The top pane is a `TabGroup[]` (capped at 2, rendered left-to-right).
Each group owns an ordered `Tab[]` with its own `activeTabId` and its
own per-tab navigation history. The store's `activeGroupId` names
which group receives sidebar clicks, keyboard nav, and the command
palette.

Split view = two groups. Splitting duplicates the active tab into a
new group; closing the last tab in a group closes the group. The
sidebar stays oblivious — it calls `useSelectedPath()`, which
resolves to the active group's active tab's path.

Layout (tab groups + expanded folders + split ratio) persists to
`.wikiview/workspace.json` via `workspaceState.read/write`. Paths
are stored workspace-relative-POSIX so the file survives moving the
project between machines.

### Bundle aliasing

A bundle is a folder, but the UI wants to treat it as a document. The
children list on a `BundleEntry` excludes its index `.md`, and
[lib/tree.ts](../src/renderer/src/lib/tree.ts)'s
`findDocumentByFilePath(root, filePath)` resolves an `.md` path
up to the bundle entry when that `.md` is a bundle index.

Any code that asks "what UI entry owns this `.md` file?" must go
through `findDocumentByFilePath` — not a raw path lookup.

### Base properties vs schema properties

```
Base (built-in, always present):   title, created, updated, tags
Custom (via .wikiview/schema.json): anything the user defines
```

Both are stored in the same frontmatter map. The PropertiesPanel
merges them via `effectiveProperties()` in
[useSchemaStore](../src/renderer/src/stores/schema.ts). The
`updated` field gets stamped automatically by every write; `created`
is seeded on entry creation and never rewritten.

### The `.wikiview/` directory

App-managed metadata at the workspace root. It never appears in the
tree (it's a hardcoded ignore in `workspace.ts`), but it is **not**
uniformly local: it mixes workspace *content* that must follow the
workspace across devices with device-*local* app state.

```
.wikiview/
├── schema.json        ← SYNCS · custom property types (schema.ts)
├── annotations/       ← SYNCS · highlights + notes, one JSON per doc (annotations.ts)
│   └── <doc-rel-path>.json
├── workspace.json     ← local · tab/group layout + workspace identity
├── sync.json          ← local · sync configuration
├── sync-state.json    ← local · this device's sync bookkeeping
├── credentials.enc    ← local · encrypted sync credentials
├── link-cache.json    ← local · regenerable link graph cache (indexer.ts)
├── conflicts/         ← local · conflict copies from sync
└── staging/           ← local · in-flight sync downloads
```

The sync split is enforced in [sync/manifest.ts](../src/main/sync/manifest.ts):
the walker skips `.wikiview/` wholesale **except** the paths in
`SYNCED_WIKIVIEW_PATHS` (`schema.json`, `annotations/`), which flow
through the normal manifest → hash → last-writer-wins path like any
`.md` file. The rationale: schema defines document *shape* and
annotations are user *content* — both are meaningless if they don't
travel with the workspace. Everything else is per-device or
regenerable. If you add a new file under `.wikiview/`, decide
deliberately which side of this line it sits on.

### Embedded views and transclusions

Two related but distinct features, both implemented via the sentinel
pipeline in §8:

- **Transclusion**: `![[path/to/doc]]` inline-embeds another
  document's rendered content. Resolution order: relative to current
  doc → bundle index of same name → workspace-wide by name.
- **Embedded views**: a fenced code block with language
  `wikiview-view` and a JSON `ViewDefinition` body renders as a
  live table/board/list/gallery inline. The same `ViewRenderer`
  powers these as powers `DatabasePane`, so features stay at parity.

### Path safety

Every main-process handler that accepts a path validates via
`assertInsideRoot`. **No exceptions.** If you add a handler and
forget this check, a malicious workspace file (e.g., a YAML field
with a crafted path) could cause the app to read or write outside
the workspace.

### Trash, never rm

`entries.deleteEntry` uses `shell.trashItem`. Only falls back to
`fs.rm` when `trashItem` fails with a known WSL UNC-path error. This
is how users recover from botched operations.

---

## 10. Hard invariants

Break any of these and things go wrong in subtle, hard-to-debug ways:

1. **Every main-process file handler calls `assertInsideRoot`.**
2. **All path strings crossing process boundaries are POSIX** (via
   `toPosix`). Windows callers must normalize before sending.
3. **Kind is read from the filesystem, never cached independently.**
   If a marker file is deleted, the next tree rebuild reflects it.
4. **`.wikiview/` never appears in the tree.** `workspace.ts` excludes
   it by name. Sync excludes it too — *except* `schema.json` and
   `annotations/`, which are workspace content and do sync (see §9 →
   "The `.wikiview/` directory" and `SYNCED_WIKIVIEW_PATHS`).
5. **Frontmatter is serialized by a single function** — `serializeMarkdown`
   in `entries.ts` + the equivalents in `files.ts`. No renderer writes
   YAML; no handler hand-assembles a `---` block.
6. **`updated` is auto-stamped by `writeBody` and `writeFrontmatter`.**
   Callers don't set it. This is load-bearing for LWW sync and for
   "sort by last modified" views.
7. **Preload contains no business logic.** It's a typed forwarder.
8. **The renderer contains no Node or Electron imports.** No `fs`, no
   `ipcMain`. Only `window.api`. The `tsconfig.web.json` include list
   enforces this.
9. **Bundle index docs are not in their bundle's children.** Callers
   that enumerate children must not re-include it.
10. **Store mutations originate from main.** UI actions → IPC →
    watcher/index rebuild → broadcast → store update. Never short-
    circuit this with a direct `set()`.

---

## 11. Conventions worth following

- **Add a channel, touch four files:** shared/types.ts (channel name +
  signature), main/index.ts (handler), preload/index.ts (forwarder),
  renderer (consumer). If typecheck complains, you missed one.
- **Prefer aliases to deep paths.** `@shared/types`, not
  `../../../shared/types`.
- **Log from main, not renderer.** The renderer's console is in the
  dev-tools window; the main-process console is the terminal you ran
  `npm run dev` from.
- **Don't wrap chokidar events yourself.** If you need to react to a
  file change, subscribe to `index.onChange` or `workspace.onChange`
  in the renderer; the debouncing and broadcast are already centralized.
- **Prefer `writeFrontmatter` over `writeBody + computed FM`** when
  you only need to change metadata. It preserves the body exactly.

---

## 12. Tradeoffs and the reasoning behind them

| Choice | Alternative | Why we picked this |
|--------|-------------|--------------------|
| Files as source of truth | SQLite + sync layer | User can open workspace in any editor; no lock-in; no migration story. |
| Kind by inspection | Config file with a kind registry | Zero bookkeeping; converting is "add/remove a marker file"; no drift. |
| One activeRoot | Multi-workspace tabs | 95% of users have one wiki. Multi-window ports cleanly later (one BrowserWindow per workspace). |
| Chokidar + debounce | `fs.watch` direct | Cross-platform consistency; `awaitWriteFinish` handles atomic-save editors. |
| In-memory frontmatter index | SQLite FTS | Workspaces are small (thousands of docs, not millions); LRU parse + mtime cache is fast enough. |
| Manual IPC channel enum | tRPC / codegen | One more dependency; the surface is small enough that drift is caught at typecheck time. |
| Zustand | Redux / Jotai / Context | Minimal ceremony, selector-based re-render control, no provider wrapping. Fine for a single-window app. |
| Split tsconfig | Single tsconfig with ambient types | Makes accidental cross-imports a typecheck error, not a runtime error. |
| Sentinel-based markdown extraction | Custom remark plugins | Easier to read, easier to debug (sentinels are visible in the HTML mid-pipeline), trivial to unit-test when we add tests. |
| CodeMirror 6 | Monaco | Smaller bundle, better mobile story if we ever need one, markdown plugin is first-class. |
| Shiki | Prism / Highlight.js | Uses VS Code's grammars; output matches the editor theme 1:1. |
| `wikiview://` protocol | Base64-embedded asset URLs | Streaming, cacheable, no memory blowup on large PDFs. Validates path safety at the protocol layer. |

---

## 13. Best-practices assessment

Short version: **the project follows best practices for a
TypeScript-first Electron app, with a few identifiable gaps.**

### What's idiomatic and good

1. **The three-process split is textbook Electron.** `main` owns
   Node/Electron APIs. `preload` is a thin, security-boundary
   forwarder via `contextBridge`. `renderer` is pure UI. No layer
   reaches across an inappropriate boundary.
2. **Split tsconfigs (`node` vs `web`) + a shared module.** This is
   how serious Electron TS projects are laid out. It makes the
   process boundary a *type* boundary, not just a runtime one —
   violations fail at `tsc` time.
3. **A single source of truth for types (`src/shared/types.ts`) with
   path aliases.** `@shared` is imported consistently across all
   three layers. The `IpcChannels` enum prevents stringly-typed
   channel drift.
4. **Discriminated unions for entry kinds.** `Entry` narrows on
   `kind`; TypeScript exhaustiveness-checks give real safety.
5. **Path safety centralized in `assertInsideRoot`.** One function,
   called at every boundary. This is exactly how you'd review an
   Electron app for sandbox-escape vulnerabilities.
6. **Small Zustand stores, each with a single concern.** Selectors
   at the component level prevent the typical "React re-renders the
   universe" problem. No global context wrapping.
7. **Immutability of the data contract.** Frontmatter serialization
   is centralized; `updated` is stamped by one function; POSIX
   normalization happens once at the boundary. These are the small
   invariants that keep a codebase maintainable.
8. **Incremental indexing.** `applyChanges` rather than full rebuild
   on every watcher event. Link-cache versioning (`CACHE_VERSION`)
   is the right pattern for disk caches.

### Gaps

1. **No tests.** Zero. `query.ts`, `indexer.ts` link resolution,
   `transclusion.ts` resolution, `views.ts` normalization, and the
   sync diff function are all pure and **trivially testable**. This
   is the single biggest gap. A vitest setup under `src/**/__tests__/`
   with node and jsdom environments would pay for itself in a week.
2. **A few large components.**
   [Sidebar.tsx](../src/renderer/src/components/Sidebar/Sidebar.tsx)
   (~400 lines),
   [DocumentPane.tsx](../src/renderer/src/components/DocumentPane/DocumentPane.tsx)
   (~330 lines), and
   [MarkdownPreview.tsx](../src/renderer/src/components/MarkdownView/MarkdownPreview.tsx)
   (~260 lines) are past the point where extracting hooks
   (`useFileLoad`, `useConflictResolution`, `useEntryActions`)
   would help.
3. **IPC surface is hand-maintained.** Adding a handler means
   touching four files. At the current size this is fine, but if the
   surface doubles it'll warrant codegen (e.g., a single TS file
   that declares channels and generates the main handler + preload
   forwarder signatures).
4. **No import-cycle lint.** Add `eslint-plugin-import` with
   `import/no-cycle` to catch hidden cycles before they bite (the
   `stores/` + `lib/` + `components/` triangle is where they usually
   show up).
5. **`watcher.ts` imports from `sync/`.** The watcher shouldn't know
   sync exists. A callback-registration API (`watcher.addSuppressor(fn)`)
   would let sync inject its suppression logic without the core
   watcher depending on the feature.
6. **Minimal error handling on IPC.** Most handlers `throw`; the
   renderer mostly shows a toast or silently drops. A shared
   error-typing convention (e.g., `Result<T, AppError>`) would make
   failure modes part of the type surface.
7. **No memoization of query results.** `runQuery` on every render
   of a DatabasePane is fine at small scale but wasteful. A
   `useMemo` keyed on `(docs, def, scope)` would be one line.
8. **Accessibility.** No visible ARIA labels on the sidebar, no
   keyboard nav outside the command palette. Not a blocker for a
   local tool but worth noting.
9. **A few `any` escapes in the markdown module** (Shiki's
   highlighter type). Harmless; easy to fix when Shiki's types
   stabilize upstream.

### Structural verdict

The structure is **sound and idiomatic**. A new hire familiar with
Electron + React + TS will be productive within a day. The biggest
ergonomic improvement is a test suite; the biggest architectural
improvement is decoupling the watcher from sync. Nothing here needs a
rewrite.

---

## 14. Reading list — a tour through the code

Work through these in order the first time you need to understand
something deeply. Compare to the sync doc's reading list; this is the
non-sync half.

1. **[src/shared/types.ts](../src/shared/types.ts)** — `Entry`,
   `Workspace`, `IndexedDocument`, `ViewDefinition`, `PropertyDef`,
   `IpcChannels`. Spend 10 minutes here first.
2. **[src/main/workspace.ts](../src/main/workspace.ts)** — how the
   tree is built and how kind is inferred. Map it onto the
   classification flowchart in §5.
3. **[src/main/index.ts](../src/main/index.ts)** — the IPC surface
   and `assertInsideRoot`. Skim the handler list to build a mental
   index.
4. **[src/main/entries.ts](../src/main/entries.ts)** +
   **[src/main/files.ts](../src/main/files.ts)** — all file
   mutations. Note the frontmatter serialization discipline.
5. **[src/main/indexer.ts](../src/main/indexer.ts)** — frontmatter
   cache, link graph, incremental `applyChanges`.
6. **[src/renderer/src/App.tsx](../src/renderer/src/App.tsx)** —
   renderer lifecycle, store hydration, the three push subscriptions.
7. **[src/renderer/src/lib/query.ts](../src/renderer/src/lib/query.ts)**
   — the query engine. Small and pure; read it in one sitting.
8. **[src/renderer/src/components/MarkdownView/MarkdownPreview.tsx](../src/renderer/src/components/MarkdownView/MarkdownPreview.tsx)**
   — the sentinel-based render pipeline.
9. **[src/renderer/src/components/Views/ViewRenderer.tsx](../src/renderer/src/components/Views/ViewRenderer.tsx)**
   + one view (e.g., TableView) — how a `ViewDefinition` becomes UI.
10. **[src/renderer/src/components/DocumentPane/DocumentPane.tsx](../src/renderer/src/components/DocumentPane/DocumentPane.tsx)**
    — the document editing loop: editor → writeBody → watcher →
    indexChanged → re-render.

After this, `docs/sync-system.md` gives you the other half of the
architecture: how two devices converge a workspace through S3.
