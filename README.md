# wiki-view

An Electron application with React and TypeScript

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Project Setup

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```

## Starting a new workspace with Claude

wiki-view ships a slash-command template that interviews you about a new workspace and writes a `seed.md` blueprint tailored to it. A follow-up Claude session then uses the seed to scaffold `CLAUDE.md`, `repo-index.md`, the todo queue, and your content directories.

To use it in an empty workspace:

1. Copy [docs/workspace-templates/new-seed.md](docs/workspace-templates/new-seed.md) into `.claude/commands/new-seed.md` at the workspace root.
2. Open Claude Code in that directory and run `/new-seed`.
3. Answer the interview questions. Claude writes `seed.md` at the root.
4. Start a fresh Claude Code session and say `read seed.md and scaffold this workspace`.

The template is a frozen snapshot of wiki-view's user-facing rules (bundles, transclusions, sync ignores, etc.) — copy the current version each time you start a new workspace so you're working off up-to-date behaviour.
