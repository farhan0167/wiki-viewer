## wiki-view workspace

This workspace is managed by **wiki-view**. The filesystem is the source of truth — plain `.md` files with YAML frontmatter, organised into folders, bundles, and databases. No database server, no hidden state beyond `.wikiview/`.

### Document format

Every `.md` file is `---` YAML frontmatter, blank line, body:

```markdown
---
title: My Document
created: 2026-04-14T10:00:00.000Z
updated: 2026-04-14T10:00:00.000Z
tags: [draft]
---

Body…
```

Base keys (implicit on every doc): `title`, `created`, `updated` (ISO-8601), `tags` (string array). Custom keys are user-defined; their types live in `.wikiview/schema.json`. The `wikiview:` namespace is reserved — don't invent keys under it.

**Always** preserve the frontmatter fence and the blank line after it. Corrupting `---` makes the file unparseable.

### Directory kinds (inferred from contents)

| Inside the directory | Kind | Meaning |
|---|---|---|
| `.wvdb.json` | **database** | `.md` children are rows |
| A direct-child `.md` with `wikiview.role: index` frontmatter | **bundle** | Directory behaves as one document |
| Neither | **folder** | Plain organisational folder |

Database wins if both markers exist.

#### Bundles — use these liberally

A bundle is a directory that looks like one document in the sidebar but holds multiple files. The index doc is the entry point; siblings are sub-notes or attachments.

```
Apollo/
  Apollo.md          ← wikiview.role: index
  design.md
  meeting-notes.md
  diagram.png
```

**Reach for a bundle whenever a single `.md` is growing unwieldy or a topic has multiple facets.** Don't let one doc balloon past a few screens — promote it: keep the overview in the index doc, split the rest into siblings. Convention: `<Name>/<Name>.md` for the index. Set `wikiview: { role: index }` in its frontmatter.

#### Databases — read-only for you

Databases are created and configured by the user through the UI. **Don't author `.wvdb.json` or invent databases.** When you find one, read the JSON to understand:

- `properties` — which frontmatter keys the user surfaces in the view
- `filters` / `groupBy` — which values partition rows into visible columns/sections
- `scope.recursive` — whether nested `.md` files are also rows

Use this to edit rows (plain `.md` files) sensibly: if the view groups by `status`, don't drop `status` from a row. Don't create new rows unless asked — that's a UI action. If asked, just write a `.md` file in the database directory with matching frontmatter and let the existing view place it.

### Links

**Inline markdown links** `[text](path/to/doc.md)` are tracked — the app computes backlinks and broken-link warnings automatically. Relative paths resolve from the current doc's dir; absolute `/…` from the workspace root. Links inside code blocks are ignored. When you rename or move a doc, update inbound links.

**Transclusions** `![[target]]` embed another doc's body inline. Target resolves by: relative path → bundle index at `<dir>/<target>/index.md` (literal `index.md`) → workspace-wide filename match. Recursion depth capped at 3.

### Embedded views

A fenced block with live query results:

````markdown
```wikiview-view
{ "kind": "list", "filters": [{ "property": "status", "op": "eq", "value": "active" }] }
```
````

JSON body is a view definition; scope defaults to the host doc's directory. Keep JSON valid — invalid JSON renders as an error.

### `.wikiview/` directory

App-managed, at the workspace root. `schema.json` is the only file you read (to learn custom property types). Everything else (`link-cache.json`, etc.) is regenerable — don't edit, don't commit decisions about it. Never put user content here.

### Rules for editing

- **Preserve frontmatter** — don't reflow existing YAML; don't reorder keys unless asked.
- **Bump `updated`** on every meaningful change — the app stamps this on its own writes, but your edits bypass that path and `updated` drives the default sort in most views. Get the timestamp with:
  ```bash
  date -u +"%Y-%m-%dT%H:%M:%S.000Z"
  ```
- **Minimum frontmatter** for a new document: `title`, `created`, `updated`, `tags: []`.
- **New bundle**: make `<Name>/`, put `<Name>.md` inside with `wikiview: { role: index }` in frontmatter.
- **Paths**: forward slashes in links and frontmatter. No `/`, `\`, `.`, `..`, or control chars in filenames.
- **Hidden/ignored**: dotfiles, `.git`, `node_modules`, `.wikiview`, `.DS_Store` never appear in the tree.
- **Don't touch** `.wvdb.json` files unless the user explicitly asks.

### At a glance

| On disk | Meaning |
|---|---|
| `foo.md` | document |
| `foo/` + child `.md` with `wikiview.role: index` | bundle `foo` |
| `foo/` + `.wvdb.json` | database `foo` |
| `.wvdb.json` | view definition (read-only for you) |
| `.wikiview/schema.json` | custom property types |
| `[text](other.md)` | tracked inline link |
| `![[other]]` | transclusion |
| ` ```wikiview-view ` fence | embedded live view |
