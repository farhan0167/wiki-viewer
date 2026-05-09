# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

wiki-view is a local-first, Notion-style wiki/database viewer built with Electron + React + TypeScript. The filesystem is the source of truth: every document is a plain `.md` file with YAML frontmatter, and "databases" are just folders marked with a `.wvdb.json` view file.

## Commands

```bash
npm run dev              # electron-vite dev server
npm run build            # typecheck + electron-vite build
npm run build:win|mac|linux
npm run start            # preview production build
npm run typecheck        # runs both typecheck:node and typecheck:web
npm run typecheck:node   # tsconfig.node.json (main + preload + shared)
npm run typecheck:web    # tsconfig.web.json (renderer)
npm run lint             # eslint --cache .
npm run format           # prettier --write .
```

There is no test suite configured. `npm run build` runs typecheck first — prefer it over typecheck alone when validating changes.

## Architecture

Three-layer Electron split with a shared types module:

- `src/main/` — Node/Electron main process. Owns filesystem, indexer, watcher, and all IPC handlers.
- `src/preload/` — Bridges main ↔ renderer via `contextBridge`; exposes the `WikiViewApi` as `window.api`.
- `src/renderer/` — React UI (Vite + Tailwind v4). Zustand stores mirror main-process state via IPC events.
- `src/shared/types.ts` — Single source of truth for Entry/IPC/ViewDefinition types. Imported by all three layers via the `@shared` alias.

### Main process modules

- [src/main/index.ts](src/main/index.ts) — BrowserWindow + IPC handler registration. Tracks `activeRoot`; every path-accepting handler must validate against it.
- [src/main/workspace.ts](src/main/workspace.ts) — `buildTree(root)` recursively classifies entries into kinds (`document`, `folder`, `bundle`, `database`, `asset`). Ignores `.git`, `node_modules`, `.wikiview`, dotfiles.
- [src/main/indexer.ts](src/main/indexer.ts) — Parses frontmatter from every `.md` with `gray-matter`, keyed by absolute path. `applyChanges()` does incremental updates from watcher events.
- [src/main/watcher.ts](src/main/watcher.ts) — Chokidar watcher, 120ms debounce; rebuilds tree and incrementally re-indexes changed files, then broadcasts to renderer.
- [src/main/entries.ts](src/main/entries.ts) — CRUD: create/rename/delete docs, convert folder ↔ bundle/database, `createRow()` seeds new docs from the current view's filters/groupBy.
- [src/main/views.ts](src/main/views.ts) — Read/write `.wvdb.json` `ViewDefinition` files with kind-specific defaults.

### Entry kinds (determined by inspection, not config)

- **document** — `.md` file.
- **bundle** — folder containing a direct-child `.md` with `wikiview.role: index` in frontmatter. The folder *is* the document in the UI; the index file is hidden from `children`. `findDocumentByFilePath()` in [src/renderer/src/lib/tree.ts](src/renderer/src/lib/tree.ts) handles this aliasing — don't bypass it. The query engine (`applyScope` in [src/renderer/src/lib/query.ts](src/renderer/src/lib/query.ts)) extends bundle semantics to database/embedded views: a query rooted outside a bundle never crosses into the bundle's interior, only its index. Bundle paths are derived from the workspace tree via `collectBundlePaths()` and passed through `QueryOptions.bundles`.
- **database** — folder containing `.wvdb.json`. Children are queryable rows for table/board/list/gallery views.
- **folder** / **asset** — everything else.

### Renderer state

Zustand stores in `src/renderer/src/lib/` (`useWorkspaceStore`, `useIndexStore`, `useSchemaStore`, `useSettingsStore`) are populated from IPC snapshots on mount and kept live via `api.workspace.onChange()` / `api.index.onChange()`. Treat IPC events as the authoritative stream — do not mutate stores from the UI without a corresponding main-process call.

[src/renderer/src/lib/query.ts](src/renderer/src/lib/query.ts) is the query engine: `runQuery(docs, def, scope)` applies filters, sorts, and grouping from a `ViewDefinition` against indexed documents.

## Conventions & gotchas

- **Path safety**: every main-process handler that touches the filesystem must validate paths against `activeRoot` (`assertInsideRoot`). Don't add new handlers without this.
- **Frontmatter round-trip**: files are always serialized as `---\nYAML\n---\n\nBody`. Use `mergeFrontmatter` / `writeFrontmatter` IPC — never hand-roll YAML writes in the renderer.
- **Base properties** (`title`, `created`, `updated`, `tags`) are implicit on every document; custom properties live in `.wikiview/schema.json` (see [src/main/schema.ts](src/main/schema.ts)) and are exposed to the renderer via `useSchemaStore`. `.wvschema.json` at workspace root is reserved in the sync-exempt dotfile list but not currently written by any code path.
- **Embedded views**: markdown can contain `:::view` fenced blocks or `%%WIKIVIEW-VIEW:wv-view-N%%` sentinels, extracted by `lib/embeddedViews.ts` and rendered as live `ViewRenderer`s.
- **Transclusions**: `![[path/to/doc]]` embeds another doc's body inline ([src/renderer/src/lib/transclusion.ts](src/renderer/src/lib/transclusion.ts)); depth is capped at `MAX_EMBED_DEPTH = 3` ([src/renderer/src/components/MarkdownView/EmbeddedDocument.tsx](src/renderer/src/components/MarkdownView/EmbeddedDocument.tsx)) to prevent cycles. Resolution order: relative to current doc → `<currentDir>/<target>/index.md` → workspace-wide filename match.
- **Deletes** go to system trash via `shell.moveItemToTrash`, never `fs.rm`.
- **`.wikiview/` backward compatibility**: any change to files inside `.wikiview/` (schema, sync config, new additions) must be backward-compatible — older workspaces without the file/field must continue to open and behave sensibly (treat missing as empty/default). If a breaking change is unavoidable, ship a migration script or documented guide alongside it. Same rule applies to `.wvdb.json`, `.wvschema.json`, and any other dotted wikiview metadata file.
- **WSL2**: hardware acceleration is disabled on Linux when `WSL_DISTRO_NAME` is set (black-window workaround). Leave this in place.
- **Aliases**: `@shared` (all layers), `@renderer` (renderer only). Prefer them over deep relative paths.

## Keeping the workspace-template command in sync

wiki-view ships an example slash command at [docs/workspace-templates/new-seed.md](docs/workspace-templates/new-seed.md). Users copy its contents into `.claude/commands/new-seed.md` in a new workspace and invoke `/new-seed` to have Claude generate a `seed.md` tailored to that workspace. The seed's §10 block carries a verbatim wiki-view reference (frontmatter, bundles, databases, transclusions, links, sync ignores) that gets copied into the workspace's `CLAUDE.md` during scaffolding.

That §10 block is a **frozen snapshot of user-facing wiki-view behaviour**. Once a user copies the template into a workspace, wiki-view has no way to push updates — they'll hand stale rules to Claude forever. So: **whenever you change user-facing wiki-view behaviour in this repo, update [docs/workspace-templates/new-seed.md](docs/workspace-templates/new-seed.md) in the same PR.**

### User-facing claims currently asserted in the seed template

Each row lists: the claim, the source of truth in this codebase, and where it appears in the seed. Keep them aligned.

| Claim | Source of truth | Where in the seed |
|---|---|---|
| Bundle detection: direct-child `.md` with `wikiview.role: index` in frontmatter | [src/main/workspace.ts](src/main/workspace.ts) `:140`, [src/main/entries.ts](src/main/entries.ts) | §10 wiki-view block → Directory kinds |
| Database detection: `.wvdb.json` presence (wins over bundle marker) | [src/main/workspace.ts](src/main/workspace.ts), [src/main/views.ts](src/main/views.ts) | §10 Directory kinds |
| Transclusion syntax `![[target]]` with trailing `!` | [src/renderer/src/lib/transclusion.ts](src/renderer/src/lib/transclusion.ts) `EMBED_RE` | §10 Transclusions |
| Transclusion resolution order: relative → `<dir>/<target>/index.md` (literal `index.md`) → workspace-wide | [src/renderer/src/lib/transclusion.ts](src/renderer/src/lib/transclusion.ts) `resolveEmbedTarget` | §10 Transclusions |
| Transclusion depth cap | [src/renderer/src/components/MarkdownView/EmbeddedDocument.tsx](src/renderer/src/components/MarkdownView/EmbeddedDocument.tsx) `MAX_EMBED_DEPTH` | §10 Transclusions |
| Link URL decoding (`%20` in link targets is decoded before filesystem match) | [src/renderer/src/lib/resolveUrl.ts](src/renderer/src/lib/resolveUrl.ts) `decodeURI` call | §10 Links |
| Built-in sync/tree ignores: `.git`, `node_modules`, `.wikiview`, `.DS_Store`, all dotfiles | [src/main/sync/manifest.ts](src/main/sync/manifest.ts) `IGNORED_DIRS` + `isHidden` | §9 Sync hygiene; §10 Rules for editing |
| Sync-exempt dotfiles (sync across devices despite the dotfile rule): `.wikiviewignore`, `.wvdb.json`, `.wvschema.json` | [src/main/sync/manifest.ts](src/main/sync/manifest.ts) `SYNCED_DOTFILES` | §9 Sync hygiene |
| Sync-ignore filename `.wikiviewignore` + gitignore syntax (parsed with `ignore` npm package) | [src/main/sync/manifest.ts](src/main/sync/manifest.ts) `WIKIVIEWIGNORE` + `loadIgnore` | §9 Sync hygiene |
| Frontmatter base keys: `title`, `created`, `updated`, `tags` | [src/shared/types.ts](src/shared/types.ts) base property definitions | §10 Document format |
| Custom frontmatter property types live in `.wikiview/schema.json` | [src/main/schema.ts](src/main/schema.ts) `SCHEMA_REL` | §10 Document format; `.wikiview/` directory |
| `wikiview:` frontmatter namespace reserved | shared convention, no single enforcement point | §10 Document format |
| Embedded view fenced-block language tag `wikiview-view` | [src/renderer/src/lib/embeddedViews.ts](src/renderer/src/lib/embeddedViews.ts) | §10 Embedded views |
| Database/embedded views respect bundle boundaries: only the bundle index appears as a row when the query is rooted outside the bundle | [src/renderer/src/lib/query.ts](src/renderer/src/lib/query.ts) `applyScope` + `isAllowedAcrossBundles` | §10 Bundles |

### Grep targets

If you change a user-facing mechanic, grep the repo for these terms and audit every hit before merging:

```
wikiview.role
\.wikiviewignore
MAX_EMBED_DEPTH
SYNCED_DOTFILES
IGNORED_DIRS
\.wvdb\.json
wikiview-view
```

Then re-read [docs/workspace-templates/new-seed.md](docs/workspace-templates/new-seed.md) end to end — the claim table above is a checklist, not a replacement for reading.
