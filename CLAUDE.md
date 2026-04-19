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
- **bundle** — folder containing a direct-child `.md` with `wikiview.role: index` in frontmatter. The folder *is* the document in the UI; the index file is hidden from `children`. `findDocumentByFilePath()` in [src/renderer/src/lib/tree.ts](src/renderer/src/lib/tree.ts) handles this aliasing — don't bypass it.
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

wiki-view ships an example slash command at [docs/workspace-templates/new-seed.md](docs/workspace-templates/new-seed.md). Users copy its contents into `.claude/commands/new-seed.md` in a new workspace and invoke `/new-seed` to have Claude generate a `seed.md` tailored to that workspace. A sibling template [CLAUDE_WORKSPACE_GUIDE.md](CLAUDE_WORKSPACE_GUIDE.md) holds the same wiki-view-facing content in a form users can paste into their workspace's `CLAUDE.md`.

Both files contain a **frozen snapshot of user-facing wiki-view behaviour**. Once a user copies them, wiki-view has no way to push updates — they'll hand stale rules to Claude forever. So: **whenever you change user-facing wiki-view behaviour in this repo, update both template files in the same PR.**

### User-facing claims currently asserted in the templates

Each row lists: the claim, the source of truth in this codebase, and every file that restates it. Keep them aligned.

| Claim | Source of truth | Files that restate it |
|---|---|---|
| Bundle detection: direct-child `.md` with `wikiview.role: index` in frontmatter | [src/main/workspace.ts](src/main/workspace.ts) `:140`, [src/main/entries.ts](src/main/entries.ts) | `CLAUDE_WORKSPACE_GUIDE.md` §Directory kinds; `docs/workspace-templates/new-seed.md` §10 wiki-view block |
| Database detection: `.wvdb.json` presence (wins over bundle marker) | [src/main/workspace.ts](src/main/workspace.ts), [src/main/views.ts](src/main/views.ts) | same as above |
| Transclusion syntax `![[target]]` with trailing `!` | [src/renderer/src/lib/transclusion.ts](src/renderer/src/lib/transclusion.ts) `EMBED_RE` | `CLAUDE_WORKSPACE_GUIDE.md`; `docs/workspace-templates/new-seed.md` |
| Transclusion resolution order: relative → `<dir>/<target>/index.md` (literal `index.md`) → workspace-wide | [src/renderer/src/lib/transclusion.ts](src/renderer/src/lib/transclusion.ts) `resolveEmbedTarget` | same as above |
| Transclusion depth cap | [src/renderer/src/components/MarkdownView/EmbeddedDocument.tsx](src/renderer/src/components/MarkdownView/EmbeddedDocument.tsx) `MAX_EMBED_DEPTH` | `CLAUDE_WORKSPACE_GUIDE.md`; `docs/workspace-templates/new-seed.md` |
| Link URL decoding (`%20` in link targets is decoded before filesystem match) | [src/renderer/src/lib/resolveUrl.ts](src/renderer/src/lib/resolveUrl.ts) `decodeURI` call | `docs/workspace-templates/new-seed.md` §10 Links |
| Built-in sync/tree ignores: `.git`, `node_modules`, `.wikiview`, `.DS_Store`, all dotfiles | [src/main/sync/manifest.ts](src/main/sync/manifest.ts) `IGNORED_DIRS` + `isHidden` | `CLAUDE_WORKSPACE_GUIDE.md`; `docs/workspace-templates/new-seed.md` §9 |
| Sync-exempt dotfiles (sync across devices despite the dotfile rule): `.wikiviewignore`, `.wvdb.json`, `.wvschema.json` | [src/main/sync/manifest.ts](src/main/sync/manifest.ts) `SYNCED_DOTFILES` | `docs/workspace-templates/new-seed.md` §9 |
| Sync-ignore filename `.wikiviewignore` + gitignore syntax (parsed with `ignore` npm package) | [src/main/sync/manifest.ts](src/main/sync/manifest.ts) `WIKIVIEWIGNORE` + `loadIgnore` | `docs/workspace-templates/new-seed.md` §9 |
| Frontmatter base keys: `title`, `created`, `updated`, `tags` | [src/shared/types.ts](src/shared/types.ts) base property definitions | `CLAUDE_WORKSPACE_GUIDE.md` §Document format; `docs/workspace-templates/new-seed.md` §10 |
| Custom frontmatter property types live in `.wikiview/schema.json` | [src/main/schema.ts](src/main/schema.ts) `SCHEMA_REL` | `CLAUDE_WORKSPACE_GUIDE.md`; `docs/workspace-templates/new-seed.md` |
| `wikiview:` frontmatter namespace reserved | shared convention, no single enforcement point | `CLAUDE_WORKSPACE_GUIDE.md`; `docs/workspace-templates/new-seed.md` |
| Embedded view fenced-block language tag `wikiview-view` | [src/renderer/src/lib/embeddedViews.ts](src/renderer/src/lib/embeddedViews.ts) | `CLAUDE_WORKSPACE_GUIDE.md`; `docs/workspace-templates/new-seed.md` |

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

Then re-read both [CLAUDE_WORKSPACE_GUIDE.md](CLAUDE_WORKSPACE_GUIDE.md) and [docs/workspace-templates/new-seed.md](docs/workspace-templates/new-seed.md) end to end — the claim table above is a checklist, not a replacement for reading.
