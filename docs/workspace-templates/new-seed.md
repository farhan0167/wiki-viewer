---
description: Interview the user about the workspace they want to build, then generate seed.md — a blueprint the next Claude session uses to scaffold the full workspace (CLAUDE.md, repo-index.md, todo/, content directories).
---

<!--
  === wiki-view workspace template: /new-seed ===

  HOW USERS GET THIS FILE
  This file lives in wiki-view's repo at `docs/workspace-templates/new-seed.md`.
  Users who want to start a new wiki-view workspace copy its *contents* (including
  this comment header) into `.claude/commands/new-seed.md` inside their empty workspace.
  They then invoke `/new-seed` and Claude runs the interview below.

  IMPORTANT FOR WIKI-VIEW MAINTAINERS
  This file contains a frozen snapshot of user-facing wiki-view behaviour (frontmatter
  rules, bundle detection, link resolution, transclusion depth, sync ignore rules,
  built-in ignores, exempt synced dotfiles). When any of that behaviour changes in the
  codebase, this file must be updated — otherwise users carrying copies of this
  command will hand stale rules to Claude. See wiki-view's CLAUDE.md section
  "Keeping the workspace-template command in sync" for the list of load-bearing
  claims and where each is asserted below. Search for markers like
  `WIKIVIEW-TRUTH:` to find them quickly.
-->

You are helping the user design a new wiki-view workspace. **Your output is a single file: `seed.md` at the workspace root.** That file is a self-contained blueprint; in the next Claude session the user will hand it back and say *"build this workspace"*, and Claude will scaffold `CLAUDE.md`, `repo-index.md`, `todo/`, content directories, and whatever else the seed specifies.

**Do not scaffold anything else in this session.** No `CLAUDE.md`, no `repo-index.md`, no directories. Just `seed.md`.

---

## Workflow

### 1. Interview

Ask the user, in this order. **One question at a time** — wait for a response before asking the next. If a later answer makes an earlier question moot, skip ahead.

1. **What is this workspace for?** One or two sentences describing the goal. Use the user's own words — don't steer toward any pattern.
2. **What are the primary entities?** The things that accumulate in the workspace. Don't enumerate possibilities; let the user tell you. Common answers are things like companies, papers, concepts, people, products, tasks, entries — but the right answer is whatever matches the user's mental model.
3. **Are there natural groupings?** Axes by which the user thinks about their entities — sectors, themes, status, time periods, sources, etc. Skip if the answer is "not really".
4. **What will the user do with the workspace?** Triage at a glance, deep-dive a few, produce an output, track progress, study, decide between options. This shapes whether you need lists, depth, a timeline, or all three.
5. **Will the workspace hold non-markdown files?** Source code, attachments, PDFs, images, data. If yes, ask which kinds — this decides whether `.wikiviewignore` is needed and what patterns go in it. If the answer is "just markdown", skip the sync-ignore sections entirely.
6. **Versioning with git?** Drives whether the seed prescribes a `.gitignore` (in addition to `.wikiviewignore` if that exists).
7. **Any optional capabilities from day one?** Present these as a menu so the user knows what's on offer, and explain each is optional and can be added later. Ask *"any of these sound useful on day one, or should we defer them all?"*:
   - **Ingest inbox** (`ingest/` drop-zone + `/ingest` command) — a staging area for unstructured input the user drops in throughout the day, triaged on demand into the right home.
   - **Structured attempt log** — a skill that takes rough input from the user (notes, a pasted excerpt, a reflection, a conversation transcript) and appends a dated, structured log entry to the relevant bundle. Useful when the user does repeated work on a single entity over time and wants a clean history.
   - **Daily pick** — a slash command that suggests one thing to work on today (a stale entity to revisit, a new entity to add, a scheduled item) and writes the pick into a dated bundle. Useful in workspaces with a review cadence.
   - **Frontmatter query script** — a small script (language at the user's discretion) that reads every bundle's frontmatter and supports filter / group / count queries. Worth considering only once entities number in the dozens.
   - **Anything domain-specific the user names.** If the user's description of the workspace implies a recurring operation (a review loop, a scoring pass, a sync with an external source), propose a slash command for it and let them accept or defer.

The menu above is illustrative, not exhaustive. If none fit, skip this question.

### 2. Propose a layout

Once you have enough signal (usually after question 4 or 5), **propose a directory layout in chat** with:

- The directory tree.
- Example filenames for the first 2–3 entities.
- Which entities will be single files vs. bundles.
- Which frontmatter fields (if any) beyond the base four.
- Which optional capabilities (from question 7) will be included.
- The first 3–5 todo items.

Frame this as a proposal. Ask the user to redirect if anything's off.

### 3. Iterate until the user confirms

The user may redirect any part. Common redirections: too many directories, wanting a flat structure, wanting entities as a database (wiki-view-UI-authored) rather than a folder tree, combining or splitting groupings, dropping optional capabilities, changing the entity filename convention. Adjust and re-propose until the user says go.

### 4. Write `seed.md`

Only after confirmation, write the file at the workspace root. Use the template in the next section, customising every placeholder.

**Do not create any other files.** Not `CLAUDE.md`, not `repo-index.md`, not empty directories. The seed is the deliverable; the next Claude session consumes it.

### 5. Report

Tell the user:
- That `seed.md` was written.
- The filepath.
- What to do next: *"Start a new Claude Code session in this directory and say 'read seed.md and scaffold this workspace'."*
- Nothing else. Don't offer to start scaffolding now — a fresh session is cleaner.

---

## `seed.md` template

Fill in every `<placeholder>`. Delete sections that don't apply — the template includes optional parts (running non-markdown files, sync hygiene, optional capabilities) that many workspaces won't need. The wiki-view reference block in §10 is the durable part and must be copied verbatim.

````markdown
# Workspace Seed — <workspace name>

<One-paragraph description: what this workspace is for, what accumulates, who maintains it.>

This seed is the contract between the user and the next Claude session. In a fresh conversation, run `read seed.md and scaffold this workspace` — Claude will create `CLAUDE.md`, `repo-index.md`, content directories, and the todo queue based on what's below.

---

## 1. What this is

<2–4 paragraphs describing the workspace in concrete terms. What the user is doing, why a wiki-view workspace fits, what the primary entity is, what accumulates.>

---

## 2. Directory layout

<The agreed tree, with a one-line comment after each directory explaining what lives there. Use real example filenames, not placeholders.>

```
<workspace-root>/
├── CLAUDE.md                  ← created during scaffold
├── repo-index.md              ← created during scaffold
├── seed.md                    ← this file (keep for reference)
├── <content-dir>/             ← <what lives here>
│   └── ...
├── todo/
│   ├── todo.md
│   ├── backlog.md
│   └── completed.md
├── ingest/                    ← (include only if user wants it)
│   └── processed/
├── .claude/                   ← (include only if the workspace has slash commands / skills)
│   ├── commands/
│   └── skills/
├── .wikiviewignore            ← (only if the workspace holds non-markdown files that need excluding)
└── .gitignore                 ← (only if versioning with git)
```

---

## 3. Entity shape

<For each primary entity type, describe: single file or bundle, filename convention, required frontmatter fields beyond the base four (title/created/updated/tags), what the body typically contains. If a wiki-view database is involved, note that `.wvdb.json` is user-configured via the UI and not authored by Claude.>

**Example entity** (<entity type>):

```markdown
---
title: <example>
created: 2026-04-19T10:00:00.000Z
updated: 2026-04-19T10:00:00.000Z
tags: [<tags>]
<any custom fields the user agreed to>
---

<body structure notes>
```

---

## 4. Conventions (the how)

### 4.1. Frontmatter

Every `.md` file carries at minimum:

```yaml
---
title: Human-readable title
created: 2026-04-19T05:30:30.000Z
updated: 2026-04-19T05:30:30.000Z
tags: [tag1]
---
```

Bundle index docs add:

```yaml
wikiview:
  role: index
```

Get a fresh timestamp with:
```bash
date -u +"%Y-%m-%dT%H:%M:%S.000Z"
```

Rules: preserve the `---` fences and the blank line after the closing fence. Don't reorder keys. Bump `updated` on every meaningful edit.

<If custom frontmatter fields were agreed in the interview, list each with its purpose and enum values here.>

### 4.2. `repo-index.md`

One lives in every content directory. Format:

```markdown
---
title: [Directory Name] Index
created: …
updated: …
tags: [index]
---

# [Directory Name] Index

One-line description of what lives here.

| File | Description |
|---|---|
| [Child/Child.md](Child/Child.md) | One-line summary. |
| [sub-dir/repo-index.md](sub-dir/repo-index.md) | Sub-index for X. |
```

Rules:
- Parent indexes link to child `repo-index.md` files, not to individual files inside them.
- **Never** add system/infrastructure files to any `repo-index.md`: `todo/`, `ingest/`, `.archive/`, `.wikiview/`, `.claude/`, `seed.md`, `CLAUDE.md`, `.gitignore`, `.wikiviewignore`.
- Bump `updated` whenever a row is added or removed.

### 4.3. Entity files

<Describe the entity-type-specific shape agreed in the interview. If there are multiple entity types, one sub-section per type.>

---

## 5. Non-markdown files <!-- include only if the workspace holds source code, data, attachments, etc. -->

<Describe what non-markdown files live in the workspace, where they sit, and how they're handled. This section is where a workspace that holds source code would describe how projects are organised and run, where a workspace with attached PDFs would say where those live relative to their bundles, and so on. Omit the section entirely for a pure-markdown workspace.>

---

## 6. Optional capabilities <!-- drop any the user didn't want -->

### Ingest inbox

`ingest/` is a drop-zone for unstructured input. Files dropped there (no frontmatter needed) are triaged on demand via the `/ingest` slash command.

**Workflow:**
1. List files in `ingest/` (ignoring `processed/`) and read each.
2. Propose a disposition per file: **merge** into an existing doc, **create** a new file, **spawn** a todo, or **discard**. Combinations fine.
3. Wait for user confirmation per file.
4. Do the work.
5. Move the source to `ingest/processed/YYYY-MM/`. Never delete.

Do not auto-check `ingest/` at session start — only when asked.

### <other optional capabilities the user asked for — describe each with the same level of detail as the ingest inbox block above>

---

## 7. Todo workflow

Work is tracked in `todo/`:

| File | Purpose |
|---|---|
| `todo/todo.md` | Active queue — pick up from here |
| `todo/backlog.md` | Planned but not yet actionable |
| `todo/completed.md` | Swept done items |

**Status markers:** `[ ]` pending · `[~]` in-progress · `[x]` done.

**How to work the queue:**
1. Find the first `[ ]` item in `todo/todo.md`.
2. Flip it to `[~]` before starting.
3. Do the work — each item names its output artifact.
4. Flip to `[x]` when done.
5. Sweep `[x]` items to `completed.md` when ~20 accumulate.

**Promoting backlog items:** move to `todo.md` only when actionable.

**Ordering matters:** items in `todo.md` are dependency-ordered. Don't skip ahead.

### First items (to be created during scaffold)

```markdown
<3–5 concrete starter items agreed in the interview, each with an explicit output artifact and dependency note>
```

---

## 8. Scaffolding instructions (for the next Claude session)

When the user hands this seed to a new Claude session and asks to scaffold, create:

1. `CLAUDE.md` at the root — based on the template in §10 below, customised to this workspace.
2. `repo-index.md` at the root — listing every top-level content directory.
3. Every top-level content directory named in §2, each with its own `repo-index.md` if it holds content.
4. `todo/todo.md`, `todo/backlog.md`, `todo/completed.md` — seed `todo.md` with the starter items in §7.
5. `ingest/` and `ingest/processed/` if the ingest inbox is included. Copy the standard `/ingest` command into `.claude/commands/ingest.md`.
6. `.wikiviewignore` with the patterns in §9 if that section is present in this seed.
7. `.gitignore` mirroring `.wikiviewignore` if the user is versioning with git.
8. Any optional-capability files agreed in §6 (slash commands, skill markdown files under `.claude/`).

Do not pre-create content files beyond indexes — the user populates those as work progresses.

---

## 9. Sync hygiene — `.wikiviewignore` <!-- include only if this workspace holds non-markdown files that need excluding from sync -->

wiki-view syncs the workspace across devices. The sync-ignore file is named **`.wikiviewignore`**, uses gitignore syntax, and sits at the workspace root. It's itself synced so the ruleset stays consistent across devices.

**What wiki-view already ignores for free** (hardcoded — don't restate in the file):
- `.git/`
- `node_modules/`
- `.wikiview/` (app's own state directory)
- `.DS_Store`
- All dotfiles and dotfolders — **except** three sync-visible exemptions: `.wikiviewignore`, `.wvdb.json` (database view definitions), `.wvschema.json`.

**Patterns to add for this workspace:**

<List only the patterns this specific workspace needs, based on what it actually holds. If the workspace holds source code in a particular language, include that language's toolchain output directories and compile artifacts. If it holds attached datasets, exclude any tmp/cache dirs those tools create. If it holds nothing but markdown, delete this entire §9 — `.wikiviewignore` isn't needed at all.>

```gitignore
<workspace-specific patterns go here — not a one-size-fits-all list>
```

**Per-directory ignores:** `.wikiviewignore` also works at subdirectory scope — drop one inside a sub-directory that produces local artifacts the root file shouldn't have to know about.

**If versioning with git:** keep a parallel `.gitignore` at the root with the same patterns. Git doesn't read `.wikiviewignore`.

---

## 10. `CLAUDE.md` template (for the scaffold step)

<!-- The following block is copied verbatim into the workspace's CLAUDE.md during scaffolding. It is the operating manual for every future Claude session in this workspace. -->

````markdown
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

<One-paragraph description of the workspace, customised from §1 of the seed.>

## Repo index

The index is **distributed** — each directory with content has its own `repo-index.md`. Parent indexes reference child indexes rather than individual files.

Current hierarchy:
- [repo-index.md](repo-index.md) — root; points to sub-trees
- <list each content sub-index>

**Rules:**
- When you create a new content file, add a row to the `repo-index.md` in the same directory.
- When you create a new directory, create a `repo-index.md` in it and add a pointer row to the parent's `repo-index.md`.
- Bump `updated` on every `repo-index.md` you touch.
- **Do not add** system/infrastructure files: `todo/`, `ingest/`, `.archive/`, `.wikiview/`, `.claude/`, `.gitignore`, `.wikiviewignore`, `seed.md`, `CLAUDE.md`.

## Todo system

Work is tracked in `todo/`:

| File | Purpose |
|---|---|
| [todo/todo.md](todo/todo.md) | Active items |
| [todo/backlog.md](todo/backlog.md) | Planned items not yet ready |
| [todo/completed.md](todo/completed.md) | Swept done items |

`[ ]` → `[~]` (claim) → `[x]` (done). Sweep at ~20. Items are dependency-ordered.

<Include a section for every optional capability the user agreed to in §6 of the seed — customised to this workspace. Each section should describe the capability, how it's invoked, and any conventions a future Claude session needs to know about (filenames, frontmatter fields, retention rules). If no optional capabilities, delete this comment and move on.>

## wiki-view workspace

<!-- WIKIVIEW-TRUTH: this section holds user-facing wiki-view behaviour. When any user-facing mechanic changes in the wiki-view codebase, update it here and in the corresponding section above in this seed. -->

This workspace is managed by **wiki-view**, a local-first knowledge-base organiser built as an Electron desktop app. Users capture notes as plain `.md` files with frontmatter metadata; wiki-view indexes that metadata so both the user (through views: table, board, list, gallery) and Claude (through the structured filesystem + frontmatter) can query the knowledge base efficiently. The filesystem is the source of truth — plain `.md` files with YAML frontmatter, organised into folders, bundles, and databases. No database server, no hidden state beyond `.wikiview/`.

### Document format

```markdown
---
title: My Document
created: 2026-04-19T10:00:00.000Z
updated: 2026-04-19T10:00:00.000Z
tags: [draft]
---

Body…
```

Base keys: `title`, `created`, `updated` (ISO-8601), `tags`. Custom keys are user-defined; their types live in `.wikiview/schema.json` (workspace-global) or in the `schema` block of a database's `.wvdb.json` (per-database, overrides workspace by name). The `wikiview:` namespace is reserved.

Always preserve the `---` fences and the blank line after them.

### Directory kinds (inferred from contents)

| Inside the directory | Kind | Meaning |
|---|---|---|
| `.wvdb.json` | **database** | `.md` children are rows |
| A direct-child `.md` with `wikiview.role: index` frontmatter | **bundle** | Directory behaves as one document |
| Neither | **folder** | Plain organisational folder |

Database wins if both markers exist.

#### Bundles

A bundle is a directory with a direct-child `.md` carrying `wikiview: { role: index }`. Sidebar shows one entry; disk holds many files (other markdown, images, source code).

```
Apollo/
  Apollo.md          ← wikiview.role: index
  design.md
  meeting-notes.md
  diagram.png
```

Reach for a bundle whenever a doc grows unwieldy or sits alongside source files. Convention: `<Name>/<Name>.md` for the index (but any filename works — wiki-view identifies the index by frontmatter, not filename).

Bundle boundaries are honoured by database views: if a bundle sits inside a database directory, only the bundle's index appears as a row — non-index `.md` files inside the bundle are bundle content, not separate rows. A database created *inside* a bundle is unaffected and queries normally below itself.

#### Databases — read-only for you

Databases are created and configured by the user through the UI. **Don't author `.wvdb.json` or invent databases.** When you find one, read the JSON to understand:

- `properties` — which frontmatter keys the user surfaces in the view.
- `filters` / `groupBy` — which values partition rows.
- `scope.recursive` — whether nested `.md` files also count as rows.
- `schema` (optional) — per-database custom-property types, same shape as `.wikiview/schema.json` (`{ "properties": [{ "name": ..., "type": ... }] }`). Lets a database define types for properties that only its rows use.

Use this to edit rows sensibly. Don't create new rows unless asked — that's a UI action.

##### Schema resolution

Property types resolve in three layers, with later layers overriding earlier by `name`:

1. Base properties (`title`, `created`, `updated`, `tags`) — immutable.
2. Workspace `.wikiview/schema.json` — properties shared across every database.
3. Database `schema` inside `.wvdb.json` — properties specific to that database; overrides the workspace schema for matching names.

**Design implication:** kind-specific custom properties (e.g. `status` for papers, `modality` for datasets) belong in the per-database `schema`. Only properties that genuinely span databases belong in `.wikiview/schema.json`. This is what keeps unrelated databases from sharing each other's column types.

### Links

Inline markdown links `[text](path/to/doc.md)` are tracked — wiki-view computes backlinks and broken-link warnings automatically. Relative paths resolve from the current doc's dir; absolute `/…` from the workspace root. Links inside code blocks are ignored.

**URL-encode spaces** for portability: `[My Doc](My%20Doc.md)`. The resolver decodes `%20` before matching the filesystem; both raw spaces and `%20` usually work but `%20` is the safe default.

### Transclusions

`![[target]]` embeds another doc's body inline. Resolution order:
1. Relative to current doc's dir: `<currentDir>/<target>.md`.
2. Bundle form: `<currentDir>/<target>/index.md` (literal `index.md`, not `<target>.md`).
3. Workspace-wide filename match.

**Recursion depth is capped at 3** — deeper nesting renders a placeholder.

### Embedded views

A fenced block with live query results:

````wikiview-view
{ "kind": "list", "filters": [{ "property": "status", "op": "eq", "value": "active" }] }
````

JSON body is a view definition; scope defaults to the host doc's directory. Usually authored by the user through the UI — don't invent them.

### `.wikiview/` directory

App-managed, at the workspace root. Mixed contents: `schema.json` carries the user's custom property types (hand-editable only if you know what you're doing); `annotations/` holds the user's highlights and margin notes (see below); `link-cache.json`, `workspace.json`, `sync.json`, `sync-state.json`, `credentials.enc`, `conflicts/`, `staging/` are regenerable or app-private. Never put user content in `.wikiview/`.

### Annotations (highlights & notes)

Users highlight passages and attach margin notes in the wiki-view UI. Each annotation stores the highlighted text plus a short slice of surrounding text (so it survives edits), an optional note, and a colour. They live in `.wikiview/annotations/`, one JSON file per annotated document. **The UI owns these — don't create or edit them by hand — but you can read them** when the user asks (e.g. "list my highlights in X", "summarise what I flagged").

The filename is the SHA-1 of the document's workspace-relative, forward-slash path, truncated to the first 16 hex chars, plus `.json`. To find the sidecar for `docs/foo.md`:

```bash
h=$(printf 'docs/foo.md' | sha1sum | cut -c1-16)   # forward slashes; NO trailing newline (printf, not echo)
cat ".wikiview/annotations/$h.json"
```

The file looks like:

```json
{
  "version": 1,
  "docPath": "docs/foo.md",
  "format": "markdown",
  "annotations": [
    {
      "id": "an-…",
      "exact": "the highlighted text",
      "prefix": "…text just before…",
      "suffix": "…text just after…",
      "color": "yellow",
      "note": "the user's margin note, or null",
      "createdAt": "2026-04-19T10:00:00.000Z",
      "updatedAt": "2026-04-19T10:00:00.000Z"
    }
  ]
}
```

Read `exact` for what was highlighted and `note` for any attached comment; `color` is one of `yellow`/`green`/`pink`. (`prefix`/`suffix`/`textPosition` are anchoring hints — ignore them when reading.) A document with no highlights simply has no file.

### Rules for editing

- **Preserve frontmatter** — don't reflow YAML; don't reorder keys.
- **Bump `updated`** on every meaningful change. Timestamp: `date -u +"%Y-%m-%dT%H:%M:%S.000Z"`.
- **Minimum frontmatter**: `title`, `created`, `updated`, `tags: []`.
- **New bundle**: make `<Name>/`, put `<Name>.md` inside with `wikiview: { role: index }`.
- **Paths**: forward slashes in links and frontmatter. No `/`, `\`, `.`, `..`, or control chars in filenames.
- **Hidden/ignored** (sync + tree): `.git`, `node_modules`, `.wikiview`, `.DS_Store`, all dotfiles — except `.wikiviewignore`, `.wvdb.json`, `.wvschema.json` which sync across devices.
- **Don't touch `.wvdb.json`** files unless the user explicitly asks.

### At a glance

| On disk | Meaning |
|---|---|
| `foo.md` | document |
| `foo/` + child `.md` with `wikiview.role: index` | bundle `foo` |
| `foo/` + `.wvdb.json` | database `foo` |
| `.wvdb.json` | view definition + optional per-database `schema` (read-only for you) |
| `.wikiview/schema.json` | workspace-global custom property types (user-authored) |
| `.wikiview/annotations/<hash>.json` | a doc's highlights + notes (UI-authored; readable, don't hand-edit) |
| `[text](other.md)` | tracked inline link |
| `![[other]]` | transclusion |
| ` ```wikiview-view ` fence | embedded live view |
| `.wikiviewignore` | sync ignore (gitignore syntax) |
````
````

---

## Rules

- **Interview first, write nothing until the user confirms the layout.** Bad layouts are painful to restructure once content exists.
- **One file output: `seed.md`.** Don't create `CLAUDE.md`, `repo-index.md`, or directories in this session. The next session does that.
- **Fill in every placeholder.** Don't ship a seed with `<workspace name>` or `<content-dir>` unreplaced.
- **Drop sections that don't apply.** If the user doesn't run code, drop §5 and §9. If no optional capabilities, shrink §6 to a one-line note.
- **Keep the wiki-view reference sections verbatim.** §10's wiki-view block is load-bearing and must survive the session that wrote it.
- **Don't author `.wvdb.json`.** Databases are user-configured via the UI.
- **Don't mention this template command or wiki-view's repo in the seed.** The seed should read as a self-contained blueprint for the user's workspace, not as output from a tool.
- **End by telling the user to start a fresh session** with `read seed.md and scaffold this workspace`. Don't offer to scaffold now.
