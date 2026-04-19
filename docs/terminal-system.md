# Terminal System — Developer's Guide

A design/architecture walkthrough of the integrated terminal (VS-Code-
style dock at the bottom of the window). Written for a new developer
who needs to read the code and reason about it. The root design rules
in [`CLAUDE.md`](../CLAUDE.md) still apply — if this doc disagrees,
that wins.

---

## 1. What is this?

wiki-view embeds a real PTY-backed terminal so you can run `claude`,
`python`, `git`, or anything else inside the app without alt-tabbing to
Terminal / iTerm / Windows Terminal. Design goals:

- **Real shell, no sandbox.** If you can run it in a normal terminal,
  you can run it here. No cwd gating against the workspace root, no
  allowlist of binaries. `cd /`, `sudo`, `ssh`, a 300-line shell
  pipeline — all fair game.
- **Context-aware cwd.** Opening a new terminal spawns you in the
  directory of the currently-open document (not the workspace root).
  That means hitting `+ New` from inside a docs folder drops you
  exactly where you'd want to run `ls` or `rg`.
- **Platform-native when possible, refuse cleanly otherwise.** macOS
  and Linux get the user's `$SHELL`. Windows gets WSL — *only* WSL.
  No cmd.exe, no PowerShell, no Git Bash. If WSL isn't installed, the
  terminal panel shows an install prompt instead of opening a broken
  shell.

### Non-goals (read these first)

- Remote terminals (SSH pane, container pane). Sessions are local
  processes on the user's machine.
- Terminal profiles / per-folder shell configs. The shell is picked
  by platform, not configured.
- Persistence across app restarts. Closing the window kills every pty.
- Multiple windows / multiple workspaces. One `mainWindow`, one bus.

---

## 2. The mental model in one picture

```mermaid
flowchart LR
  subgraph MainProcess["Main process — Node/Electron"]
    PTY["node-pty IPty sessions<br/>Map&lt;id, Session&gt;"]
    Ring["Per-session ring buffer<br/>1 MiB scrollback"]
    Probe["WSL probe<br/>Windows only"]
    IPC["terminal.ts IPC handlers"]
    PTY --> Ring
    PTY --> IPC
    Probe --> IPC
  end

  subgraph Preload
    API["window.api.terminal.*"]
  end

  subgraph Renderer["Renderer — React + Zustand"]
    Store["useTerminalStore<br/>open, height, sessions, activeId"]
    XMap[("module-local<br/>xterm Map&lt;id, Terminal&gt;")]
    Panel["TerminalPanel.tsx<br/>tabs + xterm hosts"]
    Store --> Panel
    XMap --> Panel
  end

  IPC <-->|invoke| API
  IPC -->|data / exit events| API
  API --> Store
  API --> XMap
```

Three key ideas to internalize:

1. **The pty is the source of truth.** xterm.js in the renderer is a
   dumb display/input surface; it owns no shell state. Everything
   interesting (cwd drift from `cd`, environment changes, the shell's
   idea of its own size) lives in the `IPty` object in the main
   process.
2. **Sessions outlive the React tree.** xterm Terminal instances are
   held in a module-level `Map<id, XtermEntry>` — *not* in component
   state. StrictMode double-mounting, the user closing the panel,
   switching tabs — none of those dispose the Terminal. Only explicit
   close (`×` button) or the pty exiting does.
3. **`mainWindow` is the only data sink.** Main broadcasts
   `terminal:data` / `terminal:exit` via `mainWindow.webContents.send`.
   If `mainWindow` is null (no window, or closed), the events drop on
   the floor. That's fine; `disposeAll` also runs on `closed`, so we
   never broadcast to a dead window.

---

## 3. Storage

There is no on-disk state. Sessions are purely in-memory. Two things
live across sessions (but not across app restart):

| State | Where | Persisted? |
|-------|-------|-----------|
| Panel height | `localStorage['wv.terminal.height']` | ✅ |
| Open/closed, activeId, session list | Zustand store (in-memory) | ❌ |
| xterm.js Terminal instances | `xtermMap` module-local Map | ❌ |
| `IPty` instances | `sessions` Map in [`src/main/terminal.ts`](../src/main/terminal.ts) | ❌ |
| Per-session scrollback backlog | Ring buffer inside each `Session` | ❌ (1 MiB cap) |

Killing the window kills every pty — by design. If you want shells
that survive restarts, run `tmux` inside the wiki-view terminal and
reattach.

---

## 4. Key data structures

All in [`src/shared/types.ts`](../src/shared/types.ts).

### Session

```ts
interface TerminalSession {
  id: string              // "t1", "t2", ... assigned sequentially in main
  cwd: string             // resolved absolute path at spawn time
  shell: string           // "/bin/zsh" on mac, "wsl.exe" on windows, ...
  title: string           // tab label — "zsh", "wsl: Ubuntu-24.04", etc.
  cols: number            // current pty dimensions
  rows: number
}
```

Note there's no `pid`, no env. The `IPty` and its environment stay in
main-process memory; the renderer only needs the metadata for tabs.

### IPC events

```ts
interface TerminalDataEvent { id: string; data: string }       // pty → renderer
interface TerminalExitEvent {                                   // pty → renderer
  id: string
  exitCode: number | null
  signal: number | null
}
```

Events carry the session id so the receiver (a single listener across
all sessions) can dispatch by looking up the xterm instance.

### Platform support

```ts
interface TerminalSupport { supported: boolean; reason?: string }
```

Only Windows can return `supported: false`. The `reason` is a
user-facing string rendered in the panel empty-state — write it
carefully.

---

## 5. Code map

| Path | Role |
|------|------|
| [`src/main/terminal.ts`](../src/main/terminal.ts) | Owns the `sessions` Map, spawns ptys, WSL detection + path translation, ring-buffer scrollback, broadcast to renderer. |
| [`src/main/index.ts`](../src/main/index.ts) | Registers IPC handlers; calls `setTerminalWindow(mainWindow)` on create, `disposeAll` on window-closed + window-all-closed. |
| [`src/shared/types.ts`](../src/shared/types.ts) | `TerminalSession`, `TerminalCreateArgs/Result`, `TerminalDataEvent`, `TerminalExitEvent`, `IpcChannels.terminal*`, `WikiViewApi.terminal`. |
| [`src/preload/index.ts`](../src/preload/index.ts) | Mirrors `terminal.*` IPC into `window.api`. Pure forwarder. |
| [`src/renderer/src/stores/terminal.ts`](../src/renderer/src/stores/terminal.ts) | Zustand store: `open`, `height` (localStorage-persisted), `sessions`, `activeId`, `support`. |
| [`src/renderer/src/components/TerminalPanel/TerminalPanel.tsx`](../src/renderer/src/components/TerminalPanel/TerminalPanel.tsx) | Panel UI. Module-level `xtermMap`, `ensureXterm`/`destroyXterm`. `TerminalTab` + `TerminalHost` subcomponents. |
| [`src/renderer/src/components/Sidebar/Sidebar.tsx`](../src/renderer/src/components/Sidebar/Sidebar.tsx) | Toggle button (next to Refresh). |
| [`src/renderer/src/App.tsx`](../src/renderer/src/App.tsx) | Mounts `<TerminalPanel />` inside `<main>`, binds `Ctrl/⌘+\`` to toggle. |
| [`electron.vite.config.ts`](../electron.vite.config.ts) | `rollupOptions.external: ['node-pty']` so the native `.node` binding is never bundled. |

---

## 6. The lifecycle of a single session

```mermaid
sequenceDiagram
  participant UI as TerminalPanel
  participant Store as Zustand store
  participant API as window.api.terminal
  participant Term as terminal.ts
  participant PTY as node-pty IPty
  participant Xterm as xterm Terminal

  UI->>Store: click "+ New"
  UI->>UI: compute cwd = docDir or workspaceRoot
  UI->>API: create with cwd
  API->>Term: createSession
  Term->>Term: planSpawn — pick shell, translate path
  Term->>PTY: pty.spawn
  PTY-->>Term: IPty
  Term->>Term: sessions.set id -> Session
  Term-->>API: session + empty backlog
  API-->>Store: upsertSession + setActive
  Note over UI: next render mounts TerminalHost

  UI->>UI: ensureXterm id, host
  UI->>Xterm: new Terminal + fit + open
  UI->>API: getBacklog — empty for new session
  Xterm->>API: onData keystrokes -> write
  PTY->>Term: onData bytes -> push ring + broadcast
  Term->>API: terminal.data event
  API->>Xterm: term.write data

  Note over UI,PTY: ... normal use ...

  UI->>API: dispose — click close
  API->>Term: disposeSession
  Term->>PTY: ptyProcess.kill
  PTY-->>Term: onExit fires
  Term->>API: broadcast terminal.exit
  API->>Store: removeSession
  API->>UI: destroyXterm — dispose + remove
```

The ordering matters:

- **Main creates the session before the renderer mounts the
  xterm.** This is why `getBacklog` returns `''` for a brand-new
  session — there is no output yet. The useful case for backlog is
  *remount* (panel closed and reopened), where the pty kept
  producing output while the renderer wasn't listening.
- **`onData` is the renderer's only write path.** xterm emits keys
  as a string; we send that string straight to the pty. No
  keybinding layer inside xterm is allowed to swallow input, so
  things like `Ctrl+C` / `Ctrl+D` / `Ctrl+L` land in the shell, not
  the browser.
- **`onExit` cleans up both sides.** The pty emits exit, main
  deletes from `sessions`, broadcasts, the renderer writes
  `[process exited]` into the xterm buffer, disposes the xterm, and
  removes the session from the store. One code path for both "user
  hit `exit`" and "process crashed."

---

## 7. Platform detection & shell selection

The `planSpawn(requestedCwd)` function in
[`terminal.ts`](../src/main/terminal.ts) is the only place shells are
picked. It goes:

```mermaid
flowchart TB
  Start(["planSpawn"]) --> Plat{"process.platform"}
  Plat -->|darwin| Mac["shell = $SHELL or /bin/zsh<br/>args: -l<br/>title = basename shell"]
  Plat -->|linux| Lin["shell = $SHELL or /bin/bash<br/>args: none<br/>title = basename shell"]
  Plat -->|win32| Probe["detectWsl cached"]
  Probe --> Avail{"available?"}
  Avail -->|no| Throw["throw with install message"]
  Avail -->|yes| Wsl["shell = wsl.exe<br/>args: -d distro --cd toWslPath cwd<br/>title = 'wsl: distro'"]
```

### macOS: login shell

We pass `-l` so the shell runs login rc files (`~/.zprofile`,
`~/.profile`). This is how pyenv, nvm, asdf, Homebrew `$PATH`
additions etc. are available in a freshly-spawned pty. Skipping `-l`
causes the common "why can't I find `node` in the terminal" bug.

### Linux: non-login, interactive

No `-l`. Linux users overwhelmingly put their interactive setup in
`.bashrc` / `.zshrc`, not `.profile`. `xterm-256color` + `TERM`
forcing is enough to make everything from starship to vim render.

### Windows: WSL, or nothing

Detection is a cached `execFileSync('wsl.exe', ['-l', '-q'])`:

- **UTF-16LE decoding.** `wsl.exe -l -q` outputs UTF-16 on Windows.
  Not UTF-8. Decoding as UTF-8 gives you garbage and empty lines.
- **Timeout 5s.** WSL is sometimes slow to initialize; 5s is enough
  for a real WSL install, short enough that a broken install fails
  fast and shows the banner.
- **First registered distro wins.** We don't try to read the Windows
  registry for the default — `-l -q` lists in default order. If
  users want a specific distro, they can swap the default with
  `wsl --set-default <distro>`.

### Path translation: Windows → WSL

When the user's cwd is `C:\Users\farhan\notes`, WSL can't `cd` there
by that name — it needs `/mnt/c/Users/farhan/notes`. `toWslPath`
rewrites the drive letter:

```
C:\Users\farhan\notes                              →  /mnt/c/Users/farhan/notes
D:\work\stuff                                      →  /mnt/d/work/stuff
\\wsl.localhost\Ubuntu-22.04\home\farhan\notes     →  /home/farhan/notes
\\wsl$\Ubuntu-22.04\home\farhan\notes              →  /home/farhan/notes
\\server\share                                     →  //server/share  (UNC pass-through)
```

The `\\wsl.localhost\<distro>\...` (and legacy `\\wsl$\<distro>\...`)
forms are how Windows exposes a WSL distro's filesystem to Explorer.
If Electron's `activeRoot` is set while the user is browsing that
view, the path arrives here as a UNC — passing it verbatim to
`wsl.exe --cd` fails with `chdir(//wsl.localhost/...) failed 2`,
because WSL's internal `chdir` can't resolve the UNC form from inside
Linux. Stripping the `\\wsl.localhost\<distro>\` prefix recovers the
native Linux path.

We pass the translated path to `wsl.exe --cd` rather than trying to
`cd` inside the shell. That avoids shell-quoting nightmares around
spaces and special chars.

---

## 8. Scrollback: the ring buffer

Each `Session` holds a `backlog: string[]` plus `backlogBytes`. Every
chunk the pty emits appends; when total bytes exceed `MAX_BACKLOG_BYTES`
(1 MiB) we shift from the front. That means the renderer calling
`getBacklog(id)` on remount sees the last ~1 MiB of output.

xterm.js also has its own scrollback buffer (`scrollback: 5000` lines
in the Terminal ctor). Those are independent — the main-process ring
is for *reattach*, the xterm buffer is for *scroll up within an open
panel*.

We don't stream backlog through `terminal:data` events — we fetch it
once on mount via `getBacklog`. That avoids a thundering-herd of
events when the panel is hidden and later opened (the pty might have
written 500 KB in the meantime).

---

## 9. xterm.js in the renderer — why a module-level Map?

React + xterm + StrictMode is a classic mismatch. Each of:

- StrictMode double-mounting every effect in dev
- The user hiding the terminal panel (`setOpen(false)` unmounts
  the panel subtree)
- The user switching between tabs (`display: none` vs `block`)

...would naïvely dispose the xterm Terminal — destroying its DOM,
losing its scrollback, and orphaning the `onData` handler. To avoid
that, xterm instances live outside React:

```ts
const xtermMap = new Map<string, XtermEntry>()
```

`ensureXterm(id, host)` checks the map first; if an entry exists we
just re-parent its container into the new host DOM node. `destroyXterm`
is only called from `onExit` and from the `×` close button.

Consequences:

- **HMR reload kills the terminal.** When you edit
  `TerminalPanel.tsx`, Vite HMRs the module, blowing away `xtermMap`.
  The ptys keep running main-side, but the xterm instances are gone
  and need to be recreated. On remount we call `getBacklog` and
  repaint, so UX-wise it looks like a flicker.
- **TerminalHost has no cleanup on unmount.** Read the empty return
  statement as intentional — it's guarding against exactly the
  lifecycle surprises above.

### Active vs inactive tabs

All `TerminalHost` children render simultaneously; inactive ones are
`display: none`. We don't conditionally render them because:

- Hiding preserves xterm's layout so it doesn't reflow on switch.
- Fit addon only fits the active one; CSS-hidden terms pick up the
  last known size and reapply on switch via the `useEffect` keyed on
  `activeId`.

---

## 10. Theming

Two hardcoded themes in `TerminalPanel.tsx` — `THEME_LIGHT` and
`THEME_DARK` — are applied to every `Terminal` instance based on
`document.documentElement.classList.contains('theme-dark')`. When the
app's theme changes (via settings → theme picker), a `useEffect` keyed
on the theme pref rewrites `term.options.theme` on every live xterm.

The colors are hand-picked to sit next to Notion's palette; they are
not generic ANSI defaults. If you add new terminal widgets (e.g. a
mini-preview), reuse these constants rather than importing from
xterm's built-ins.

---

## 11. The IPC surface

```mermaid
sequenceDiagram
  participant R as Renderer
  participant P as Preload
  participant M as Main

  R->>P: window.api.terminal.isSupported
  P->>M: invoke wikiview:terminal.isSupported
  M-->>P: supported + optional reason
  P-->>R: resolve

  R->>P: window.api.terminal.create with cwd
  P->>M: invoke wikiview:terminal.create
  M-->>P: session + backlog
  P-->>R: resolve

  R->>P: window.api.terminal.write id, data
  P->>M: invoke wikiview:terminal.write
  Note right of M: no reply — fire-and-forget

  M-->>P: send wikiview:terminal.data with id + data
  P-->>R: onData callback

  M-->>P: send wikiview:terminal.exit with id + code + signal
  P-->>R: onExit callback
```

Two things to notice:

- **All methods are promise-based invoke/handle**, except the two
  broadcast events (`data`, `exit`) which are pushed from main. This
  matches the rest of the app (workspace, index, sync).
- **`write` has no backpressure.** We rely on IPC's own queue; at
  the input rates a human can type, this is fine. If you ever wire a
  stream-writer (e.g. "paste a 10 MB file"), add chunking.

---

## 12. Path handling (why no `assertInsideRoot`)

Every other main-process handler that accepts a path runs it through
`assertInsideRoot` — the sync layer, the file read/write handlers, the
entry mutators. The terminal **does not**. Intentional.

Justification:

1. **The terminal is the escape hatch.** If you're in wiki-view, you
   chose to run arbitrary processes. Gating cwd to the workspace
   would make `git clone` into a sibling directory, editing files in
   `~/.config`, or SSH'ing into another machine impossible.
2. **Defense-in-depth doesn't apply here.** `assertInsideRoot`
   protects against a compromised renderer convincing main to read
   `/etc/passwd`. But a compromised renderer can already `create`
   a terminal with any cwd and then type `cat /etc/passwd` — the
   gate buys you nothing.
3. **The validation we *do* keep** is `resolveCwd`: if the caller
   passes a nonexistent path, we silently fall back to `os.homedir()`
   instead of letting pty spawn fail. That's UX, not security.

If you add new terminal-related main-process handlers (e.g. "reveal
this file from the terminal"), don't re-introduce `assertInsideRoot`
out of muscle memory. Just make sure the new handler doesn't *bypass*
the rest of the app's guarantees (e.g. don't let the terminal layer
be used to write to files the file-IPC would reject — there's no
reason to).

---

## 13. Hard invariants

Break any of these and things will misbehave in subtle ways.

1. **Every `Session` must be in `sessions` or killed.** The only
   codepath that removes without killing is `onExit`, which runs
   *because* the process already exited.
2. **`mainWindow` ref is swapped via `setTerminalWindow(win|null)`.**
   Do not capture `mainWindow` at module load — it's null before
   `createWindow` runs.
3. **Never broadcast to a destroyed window.** `broadcast()` checks
   `isDestroyed()` before `send`. If you add another broadcast site,
   preserve the check.
4. **`node-pty` must be in `rollupOptions.external`.** It ships a
   native `.node` binding that Vite can't bundle. If you import it
   elsewhere, add that import path to `external` too.
5. **The spawn-helper bit must be `+x`.** On mac/linux, npm
   install can clear the executable bit on
   `node_modules/node-pty/prebuilds/<platform>/spawn-helper`. If
   `pty.spawn` ever throws `posix_spawnp failed`, run
   `chmod +x node_modules/node-pty/prebuilds/*/spawn-helper`.
6. **Ring buffer cap stays ≤ a few MB.** Scrollback memory scales
   linearly with `MAX_BACKLOG_BYTES × sessions`. At 1 MiB × 10
   sessions = 10 MiB, we're fine. Don't accidentally raise this to
   100 MiB without capping session count.
7. **Windows path translation happens at the `--cd` boundary.**
   Don't pass native Windows paths to WSL — it'll fail cryptically
   ("no such file or directory: C:"). This covers both drive-letter
   paths (`C:\...` → `/mnt/c/...`) and WSL-UNC paths
   (`\\wsl.localhost\<distro>\...` → `/...`); the latter fails with
   `chdir(//wsl.localhost/...) failed 2` if passed through raw.
8. **xterm instances live in `xtermMap`, never in component state.**
   If you refactor, keep the map module-scoped.

---

## 14. Tradeoffs and assumptions

| Choice | Alternative | Why we picked this |
|--------|-------------|--------------------|
| `node-pty` NAPI prebuilds, no build-from-source | Rebuild native on install | NAPI prebuilds are ABI-stable; rebuilding requires Xcode/MSVC on every dev machine + fails without a C++ toolchain. |
| WSL-only on Windows | cmd / PowerShell / Git Bash fallbacks | Keeps one code path instead of three. cmd has a terrible line editor; PowerShell needs ConPTY quirks; Git Bash ties us to a MinGW env. WSL is what Windows devs already use. |
| Terminal panel is global (one per window) | Per-document terminals | Matches VS Code mental model. Per-document panes encourage users to think of ptys as document state (they aren't). |
| cwd = docDir, not workspace root | Always workspace root | Users doing focused work in a subfolder want to land there. If you want root, just `cd ~/work/project`. |
| Sessions don't persist across restart | tmux-style persistence | Adds a disk format we'd have to maintain forever. Real answer: run tmux inside. |
| Ring buffer fetched on remount, not streamed | Replay every `data` event | One IPC call vs hundreds-of-thousands. Also bounds memory. |
| No cwd validation against `activeRoot` | Enforce workspace boundary | See §12. The terminal is the escape hatch. |
| Fixed ANSI palette | Read from user config | Nobody wants to ship a theme picker just for the terminal. |

---

## 15. Extension points

If you're here to add a feature, these are the places most changes
fall:

- **A `Reveal in Terminal` context menu entry.** Wire it into the
  Sidebar's context-menu builder in
  [`Sidebar.tsx`](../src/renderer/src/components/Sidebar/Sidebar.tsx);
  call `window.api.terminal.create({ cwd })` with the entry's path
  (resolve bundles to the bundle dir, not the index file).
- **Split terminals.** Change `TerminalPanel`'s render from
  `sessions.map(...)` to a grid keyed by a `layout` field in the
  store. The xterm Map already keeps instances alive per id — you
  just need to place them differently.
- **Rename tab.** Add a `title` setter to the store and a
  `terminal.setTitle(id, title)` passthrough. The pty doesn't need
  to know.
- **A floating / detached window.** New BrowserWindow; pass the
  same preload; call `setTerminalWindow(newWindow)` when focused.
  Non-trivial because broadcast assumes a single sink — you'd need
  a multi-window broadcast helper.
- **Search across scrollback.** xterm has `SearchAddon`. Drop it in
  the same way we drop `FitAddon` / `WebLinksAddon`.

---

## 16. Reading list — a tour through the code

Work through these in order the first time you need to understand
something deeply:

1. [`src/shared/types.ts`](../src/shared/types.ts) — the
   `TerminalSession` / `TerminalCreateArgs` / events block, and the
   `terminal.*` methods on `WikiViewApi`. 5 minutes.
2. [`src/main/terminal.ts`](../src/main/terminal.ts) — the whole
   file. `planSpawn` is the interesting function; the rest is
   plumbing.
3. [`src/preload/index.ts`](../src/preload/index.ts) — the
   `terminal` block. Pure forwarder — nothing sneaky.
4. [`src/renderer/src/stores/terminal.ts`](../src/renderer/src/stores/terminal.ts)
   — the Zustand shape.
5. [`src/renderer/src/components/TerminalPanel/TerminalPanel.tsx`](../src/renderer/src/components/TerminalPanel/TerminalPanel.tsx)
   — focus on `xtermMap`, `ensureXterm`, and `TerminalHost`. These
   three together explain §9.
6. [`src/main/index.ts`](../src/main/index.ts) — the IPC handlers
   and the two disposal hooks (`closed`, `window-all-closed`).

---

## 17. Running & building the project

### On macOS

The hot path is dead simple once:

```bash
npm install          # runs electron-builder install-app-deps postinstall
npm run dev          # electron-vite dev + Electron auto-spawns
```

Some environment notes:

1. **`ELECTRON_RUN_AS_NODE`** — if this variable is set in your
   shell, Electron starts as a plain Node process and every `app.*`
   API is undefined. You'll see
   `TypeError: Cannot read properties of undefined (reading 'isPackaged')`.
   Check with `echo $ELECTRON_RUN_AS_NODE`. If anything prints, find
   the `export` line in your shell rc files and remove it. Workaround
   for a single run: `env -u ELECTRON_RUN_AS_NODE npm run dev`.

2. **spawn-helper execute bit.** `node-pty`'s prebuilds ship a
   `spawn-helper` binary. npm sometimes strips the executable bit on
   install. If the first terminal you open fails with
   `posix_spawnp failed`, run:
   ```bash
   chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper
   ```
   This is a one-time fix per `npm install`.

3. **The `electron-builder install-app-deps` rebuild error.** You
   may see this during `npm install`:
   ```
   node-addon-api/napi.h:14:10: fatal error: 'functional' file not found
   ```
   **Ignore it.** `node-pty` v1.1+ ships NAPI prebuilds for
   darwin-arm64, darwin-x64, win32-x64, win32-arm64. The rebuild
   attempt is redundant; the prebuilt `pty.node` is loaded at
   runtime just fine. It's only an issue if you need to rebuild from
   source (e.g. unusual architecture), and then you need to fix your
   Xcode Command Line Tools: `xcode-select --install`.

4. **Production build for Mac:**
   ```bash
   npm run build:mac        # .dmg + zipped .app in dist/
   ```

### On Windows

You need one of: a Windows machine (easiest), or macOS with Wine
installed for cross-build (for the NSIS installer).

**Required before `build:win`** — add `node-pty` to `asarUnpack` in
[`electron-builder.yml`](../electron-builder.yml). Without this,
Electron can't `dlopen` the native `.node` binding from inside the
asar and the terminal will fail to open with no obvious error:

```yaml
asarUnpack:
  - resources/**
  - node_modules/node-pty/**
  - '!node_modules/node-pty/{src,deps,scripts,binding.gyp,third_party}/**'
```

The `!` lines trim sources, build scripts, and node-pty's bundled
`third_party/conpty` binaries (we only use WSL on Windows).

**Building:**

```bash
# On Windows:
npm install
npm run build:win              # picks your host arch
npm run build:win -- --x64     # explicit
npm run build:win -- --arm64   # Surface / ARM Windows

# On macOS cross-building to Windows:
brew install --cask wine-stable
npm run build:win
```

**Runtime requirements for Windows users:**

- **WSL2 + a distro installed.** Our terminal refuses to open
  without WSL. First-run users who don't have it will see the
  unsupported banner with this message:
  > WSL was not detected. Install WSL2 and a Linux distribution
  > (`wsl --install`) to use the terminal on Windows.
  `wsl --install` in an admin PowerShell does both in one shot;
  requires a reboot.
- **No code signing.** The unsigned NSIS installer will get
  SmartScreen-blocked on first run ("unknown publisher"). Testers
  need to click *More info → Run anyway*. For distribution you'll
  need a code signing certificate (DigiCert, SSL.com, etc.) wired
  through electron-builder's `win.certificateFile` + password env
  var.

**Gotchas specific to `build:win`:**

- `npmRebuild: false` in `electron-builder.yml` is intentional —
  `node-pty` has NAPI prebuilds, so no rebuild is needed. If you
  ever flip it to `true`, you'll need node-gyp + MSVC Build Tools
  on the host.
- The packaged binary runs in `%LOCALAPPDATA%\Programs\wiki-view\`
  (unpacked asar at `resources\app.asar.unpacked\node_modules\node-pty\`).
  If you're debugging a missing-binding issue, check that path.
- `wsl.exe` detection uses UTF-16 decoding — if you add more WSL
  commands, remember the encoding.
- `--cd` was added to WSL in the WSL 2 era; users on WSL 1 only
  may fail to land in the requested cwd. We could fall back to
  `cd '<wsl-path>' && exec $SHELL`, but haven't needed it.

### Production build for Linux

```bash
npm run build:linux   # AppImage + snap + deb
```

Same note as macOS about `spawn-helper +x`. No WSL detection path
on Linux — the platform check just returns `{ supported: true }`.

### Cheat sheet

| Task | Command |
|------|---------|
| Dev (hot reload) | `npm run dev` |
| Typecheck only | `npm run typecheck` |
| Full build (typecheck + electron-vite build) | `npm run build` |
| Package for Mac | `npm run build:mac` |
| Package for Windows | `npm run build:win` |
| Package for Linux | `npm run build:linux` |
| Fix terminal-failed-to-spawn after install | `chmod +x node_modules/node-pty/prebuilds/*/spawn-helper` |
| Reset the dev build output | `rm -rf out dist && npm run build` |
