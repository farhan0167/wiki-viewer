# Sync System — Developer's Guide

A design/architecture walkthrough of the S3 sync feature. Written for a
new developer who needs to read the code and reason about it. The
authoritative spec is [`.claude/specifications/s3-sync.md`](../.claude/specifications/s3-sync.md)
and the phased build plan is
[`.claude/specifications/s3-sync-build-plan.md`](../.claude/specifications/s3-sync-build-plan.md) —
if this doc disagrees with those, those win.

---

## 1. What is this?

wiki-view keeps your workspace (markdown + assets + database markers) on
the local filesystem. The sync system lets you mirror that workspace
across your own devices via an S3 bucket you own. It is **explicitly
single-user**: one human, multiple machines, sequential edits.

Everything downstream — conflict handling, atomicity, consistency — is
tuned for that assumption. No CRDTs. No operational transforms. No
Yjs. Just: "figure out what changed since last time and reconcile."

### Non-goals (read these first)

- Real-time collab. If you and a friend edit the same file at the same
  time, the later tick's writer wins; the loser lands in
  `.wikiview/conflicts/` as a sidecar.
- Partial workspace sync. It's all-or-nothing per workspace.
- A CDN / public sharing. The manifest + bodies all sit behind your
  credentials.
- S3 Versioning integration. We rely on conditional PUTs, not versions.

---

## 2. The mental model in one picture

```mermaid
flowchart LR
  subgraph Device_A[Device A]
    FS_A[("Workspace<br/>(filesystem)")]
    State_A[".wikiview/<br/>sync-state.json"]
  end
  subgraph S3[S3 bucket + prefix]
    Manifest[".wikiview/manifest.json<br/>(authoritative truth)"]
    Bodies["files/&lt;sha256&gt;<br/>(content-addressed blobs)"]
  end
  subgraph Device_B[Device B]
    FS_B[("Workspace<br/>(filesystem)")]
    State_B[".wikiview/<br/>sync-state.json"]
  end

  FS_A <--> State_A
  FS_B <--> State_B
  State_A <-->|tick| Manifest
  State_B <-->|tick| Manifest
  Manifest --- Bodies
```

Three key ideas to internalize:

1. **The filesystem is the source of truth on each device.** The local
   copy is what the user sees; sync only exists to reconcile them.
2. **S3 stores two things:** exactly one manifest JSON (the
   authoritative list of paths + hashes + mtimes) and immutable
   content-addressed blobs under `files/<sha256>`. Blobs are never
   rewritten; the manifest is the only thing that moves.
3. **`sync-state.json` is each device's private memory** of "what the
   manifest looked like the last time I uploaded." It's the third leg
   of a three-way diff — without it we can't distinguish "I deleted
   this file" from "the other device created this file."

---

## 3. Storage layout

### Local (per workspace)

```
<workspace-root>/
├── docs/                    ← your actual wiki content
├── .wikiviewignore          ← gitignore-syntax, syncs across devices
└── .wikiview/               ← mostly private state; two paths sync (see below)
    ├── schema.json          ← SYNCS · custom property types (workspace shape)
    ├── annotations/         ← SYNCS · highlights + notes, one JSON per doc
    ├── workspace.json       ← local · { workspaceId: UUID, name: "..." }
    ├── sync.json            ← local · SyncConfig: bucket, prefix, interval, device
    ├── credentials.enc      ← local · safeStorage-encrypted access keys
    ├── sync-state.json      ← local · last manifest this device uploaded (S)
    ├── link-cache.json      ← local · regenerable link graph cache
    ├── staging/<uuid>/      ← local · in-flight downloads, atomic-rename into place
    └── conflicts/<iso-ts>/  ← local · LWW losers + first-sync divergences
```

`.wikiview/` is excluded from the manifest walk **except**
`schema.json` and `annotations/` (the `SYNCED_WIKIVIEW_PATHS`
allow-list in `manifest.ts`). They're workspace content — the
document shape and the user's highlights — so they reconcile through
the same manifest/LWW path as `.md` files. Everything else under
`.wikiview/` is this device's private sync state and stays local.

### Remote (inside `<bucket>/<prefix>`)

```
<prefix>
├── .wikiview/
│   └── manifest.json        ← single authoritative manifest
└── files/
    ├── 3f8a9c...            ← sha256 of a file's contents
    ├── 4e2b1d...
    └── ...
```

The manifest is the only thing any tick ever PUTs at a fixed key. Every
body is content-addressed, so the same bytes on two devices upload to
the same key and HEAD-skip naturally.

---

## 4. Key data structures

All shared in [`src/shared/types.ts`](../src/shared/types.ts).

### Manifest

```ts
interface Manifest {
  version: 1
  workspaceId: string        // UUID — proves manifest belongs to this workspace
  updatedAt: string          // ISO timestamp
  updatedBy: string          // device name / hostname
  entries: Record<string, ManifestEntry>  // key: POSIX relative path
}

interface ManifestEntry {
  hash: string               // sha256, hex; blob key is files/<hash>
  size: number
  mtime: string              // ISO, from the file's stat at upload time
  deleted?: true             // tombstone
  deletedAt?: string
}
```

Everything else — `SyncConfig`, `SyncStatus`, `SyncResult` — is plumbing.
If you understand the manifest you understand 80% of this system.

### The three-way diff inputs

```
L = local.manifest    — what's on disk right now
R = remote.manifest   — what S3's manifest.json currently says
S = prev (sync-state) — what this device uploaded last time
```

The diff function in [`src/main/sync/diff.ts`](../src/main/sync/diff.ts)
takes these three and produces a list of `DiffOp`s.

---

## 5. Code map

Only the main-process side touches S3 or SDK internals. The renderer
only talks through `window.api.sync.*`.

| Path | Role |
|------|------|
| [`src/main/sync/engine.ts`](../src/main/sync/engine.ts) | Orchestrates one tick: manifest → diff → apply → commit. Exposes `runSyncTick`, `runReplaceRemoteTick`, `probeFirstSync`, `runOrphanGc`, `testConnection`. |
| [`src/main/sync/diff.ts`](../src/main/sync/diff.ts) | Pure function: three-way diff → DiffOp[]. Has no I/O. |
| [`src/main/sync/apply.ts`](../src/main/sync/apply.ts) | Applies the pull half of a diff: streaming downloads, hash-verify, staging, atomic rename, conflict sidecars. |
| [`src/main/sync/manifest.ts`](../src/main/sync/manifest.ts) | Walks the workspace, applies `.wikiviewignore` + size caps, hashes files, produces a local `Manifest`. |
| [`src/main/sync/s3.ts`](../src/main/sync/s3.ts) | Thin wrapper around `@aws-sdk/client-s3`. Configures retries. Manifest-key + content-key helpers. |
| [`src/main/sync/hash.ts`](../src/main/sync/hash.ts) | Streaming sha256 of a file. |
| [`src/main/sync/config.ts`](../src/main/sync/config.ts) | Read/write `.wikiview/sync.json`, `sync-state.json`, `workspace.json`. |
| [`src/main/sync/credentials.ts`](../src/main/sync/credentials.ts) | `safeStorage` encrypt/decrypt of access keys. Dev-only env fallback. |
| [`src/main/sync/suppression.ts`](../src/main/sync/suppression.ts) | path→expected-hash map; consulted by watcher to drop self-induced events. |
| [`src/main/sync/clone.ts`](../src/main/sync/clone.ts) | First-time "Open from Remote" flow. |
| [`src/main/sync/conflicts.ts`](../src/main/sync/conflicts.ts) | Enumerate/delete `.wikiview/conflicts/<ts>/` batches. |
| [`src/main/sync/index.ts`](../src/main/sync/index.ts) | IPC registration + status broadcasting + the scheduler. The public seam main-process-side. |
| [`src/main/watcher.ts`](../src/main/watcher.ts) | Chokidar watcher; consults suppression, supports `quiesceWorkspace()`. |
| [`src/preload/index.ts`](../src/preload/index.ts) | Mirror of `sync.*` IPC methods into `window.api`. Pure forwarder. |
| [`src/renderer/src/stores/sync.ts`](../src/renderer/src/stores/sync.ts) | Zustand store holding live `SyncStatus` + config. |
| [`src/renderer/src/components/SyncSettings/*`](../src/renderer/src/components/SyncSettings/) | UI: settings modal, conflicts modal, adopt/replace modal. |
| [`src/renderer/src/components/CloneFromRemote/*`](../src/renderer/src/components/CloneFromRemote/) | UI: the "Open from Remote" picker. |
| [`src/renderer/src/components/Sidebar/Sidebar.tsx`](../src/renderer/src/components/Sidebar/Sidebar.tsx) | Sync-status indicator button (next to Refresh). |

---

## 6. The lifecycle of a single tick

This is the centerpiece. Every manual "Sync now" and every scheduled
fire runs this exact flow.

```mermaid
sequenceDiagram
  participant UI as Renderer
  participant IPC as sync/index.ts
  participant Eng as engine.runSyncTick
  participant FS as Filesystem
  participant W as Watcher
  participant S3 as S3

  UI->>IPC: sync.now() (or scheduler fires)
  IPC->>IPC: check inFlight guard
  IPC->>UI: broadcast { state: "syncing" }
  IPC->>Eng: runSyncTick(root, window)
  Eng->>S3: GET manifest.json (+ETag)
  Eng->>Eng: assertNoCaseCollisions(R)
  Eng->>FS: buildLocalManifest(root, prev=S)
  Note over Eng: hash only files with changed (size,mtime)
  Eng->>Eng: diff(L, R, S) → ops[]
  Eng->>W: quiesceWorkspace(root) (pause tree refresh)
  Eng->>FS: applyPulls(ops)
  Note over Eng,FS: stream → staging → verify → rename
  Eng->>S3: HEAD + PUT bodies for push-upload ops
  Eng->>S3: PUT manifest.json (If-Match: ETag)
  alt ETag mismatch (412)
    S3-->>Eng: PreconditionFailed
    Eng-->>IPC: throw "another device committed"
    IPC->>UI: broadcast { state: "error" }
  else success
    Eng->>FS: writeSyncState(toUpload)  ← new baseline
    Eng->>W: release() + refreshNow(touched)
    Eng-->>IPC: SyncResult
    IPC->>UI: broadcast { state: "idle", lastSyncedAt }
  end
```

The ordering matters — especially:

- **Manifest first.** We fetch R before we hash L so that if we're
  going to abort (e.g. case collision, no creds) we don't spend time
  hashing.
- **Pulls before pushes.** Applying downloads first means the manifest
  we PUT at the end reflects post-pull state. If we pushed first and
  then pulled, we could commit a manifest that says "this file has
  hash X" while the local file is now hash Y.
- **Manifest PUT *after* body PUTs.** Bodies are immutable, so it's
  safe to leave unreferenced blobs behind (orphan GC cleans them
  later); but it's catastrophic to reference a blob that isn't there.
- **`writeSyncState` only after a successful manifest PUT.** If the
  commit fails, we must *not* advance S — otherwise we'd "forget"
  changes on the next tick.

---

## 7. Three-way diff — the decision table

The heart of correctness. Given L/R/S presence + hashes, what do we do?

```mermaid
flowchart TB
  start([for each path in L ∪ R ∪ S]) --> sPresent{S present?}

  sPresent -->|no| firstSync[First-sync branch]
  sPresent -->|yes| baselined[Baselined branch]

  firstSync --> fsLR{L & R present?}
  fsLR -->|"L=R hash"| noop1[noop — adopt as synced]
  fsLR -->|"L≠R hash"| diverge[first-sync-divergence<br/>save remote to conflicts/<br/>leave local alone]
  fsLR -->|"only L"| pushFirst[push-upload]
  fsLR -->|"only R (live)"| pullFirst[pull-write]
  fsLR -->|"only R tombstone"| dropFirst[drop from manifest]

  baselined --> changes{local vs S?<br/>remote vs S?}
  changes -->|both unchanged| noop2[noop — keep S]
  changes -->|local only| pushSide{L present?}
  pushSide -->|yes| pushUpload[push-upload]
  pushSide -->|no - local deleted| pushTomb[push-tombstone]
  changes -->|remote only| pullSide{R present?}
  pullSide -->|yes| pullWrite[pull-write]
  pullSide -->|no - tombstoned| pullDel[pull-delete local]
  changes -->|both changed| conflict[LWW by mtime<br/>ties prefer remote]
  conflict --> lwwR{remote wins?}
  lwwR -->|yes| pullWriteLoser[pull-write<br/>saveLocalLoser=true]
  lwwR -->|no| pushUploadLoser[push-upload<br/>saveRemoteLoser=R entry]
```

Why last-writer-wins is acceptable here: single-user. If you're
typing on two machines at the same second, something has gone weird
already; the sidecar under `.wikiview/conflicts/` preserves the loser
so nothing is destroyed.

Read the code in [`diff.ts`](../src/main/sync/diff.ts) with this chart
open. The function is pure and small; every branch in the chart is a
literal `if`/`continue`.

---

## 8. Two kinds of conflicts

```mermaid
flowchart LR
  subgraph FirstSync[First-sync divergence]
    FS1[S absent, both L & R present, hashes differ]
    FS1 --> FS2[Save REMOTE to .wikiview/conflicts/&lt;ts&gt;/]
    FS2 --> FS3[Do NOT touch local]
    FS3 --> FS4[Do NOT write manifest entry this tick]
    FS4 --> FS5[User reconciles by hand → next tick normalizes]
  end

  subgraph LWW[Baselined LWW conflict]
    LWW1[S present, both sides changed]
    LWW1 --> LWW2{mtime compare<br/>tie → remote wins}
    LWW2 -->|remote wins| LWW3[Download remote → rename into place<br/>Copy local's bytes to conflicts/ first]
    LWW2 -->|local wins| LWW4[Download remote's body to conflicts/<br/>Upload local → PUT manifest]
  end
```

The two cases look similar in UI (a folder of losers) but behave
differently in the engine: first-sync divergence is intentionally
non-destructive and *skips* a manifest entry, while LWW conflicts
always converge — the next tick on any device will see no divergence.

---

## 9. Atomic pulls: staging → verify → rename

```mermaid
sequenceDiagram
  participant Diff as diff ops
  participant Apply as applyPulls
  participant Stage as .wikiview/staging/&lt;uuid&gt;/
  participant Sup as suppression map
  participant Target as target path

  Diff->>Apply: pull-write ops (sorted by identity priority)
  loop per op
    Apply->>Stage: stream download + sha256
    alt hash matches manifest
      Apply->>Sup: setExpected(target, hash)
      Apply->>Target: fs.rename(staging → target)
    else mismatch
      Apply->>Apply: throw — abort tick loudly
    end
  end
  Apply->>Stage: rm -rf staging (best effort)
```

Three things this buys us:

1. **Crash safety.** A mid-stream crash leaves garbage in staging,
   never a half-written file at the real path. Next tick re-downloads.
2. **Integrity.** If the body on S3 was corrupted (or a non-content-
   addressed layer ever snuck in), the hash check catches it and we
   abort instead of writing bad bytes.
3. **Identity-first ordering.** Bundles and databases are identified
   by a marker file (`.wvdb.json`, `index.md` with `wikiview.role:
   index`, etc.). We sort writes so the marker lands *before* its
   siblings — the sidebar never sees a half-built bundle where the
   folder exists but its index.md doesn't yet.

---

## 10. Watcher interaction — why pulls don't echo back

The app has a chokidar watcher that rebuilds the sidebar tree whenever
the workspace changes. Naïvely, applying pulls would fire a hundred
fs events, the watcher would think the user typed them, and the next
tick would try to upload those same bytes back to S3. Two mechanisms
stop that:

```mermaid
flowchart LR
  subgraph Tick
    Pulls[applyPulls]
    Pulls -->|setExpected path→hash| Sup[suppression map<br/>60s TTL]
    Pulls -->|fs.rename| Disk
  end

  Disk -->|chokidar event| W[watcher]
  W -->|re-hash the file| Match{hash matches<br/>suppression?}
  Match -->|yes| Drop[drop event silently]
  Match -->|no| Propagate[rebuild tree + re-index]

  subgraph Quiesce[quiesceWorkspace]
    Q1[reentrant counter] --> Q2[pause debounced tree rebuild]
    Q2 --> Q3[flush one rebuild + broadcast at release]
  end

  Tick -.wraps.-> Quiesce
```

**Suppression map** (`sync/suppression.ts`): every rename/trash in the
pull path calls `setExpected(absPath, hash)` *before* touching disk.
The watcher, on each add/change event, re-hashes the file and calls
`consumeIfMatches` — if it matches, the event is dropped. Entries
expire after 60s so a genuine write that happens to produce the same
hash won't be silently swallowed forever.

**Quiesce** (`watcher.quiesceWorkspace`): a reentrant counter that
pauses the debounced tree rebuild for the duration of a tick. At
release we emit exactly one `refreshNow` covering every touched path,
so the sidebar sees a single consistent state update.

---

## 11. Manifest commit and the 412 dance

The manifest is the single serialization point in the whole system.
Two devices can push bodies concurrently (bodies are content-
addressed and idempotent), but only one manifest PUT can succeed per
tick cycle.

```mermaid
sequenceDiagram
  participant A as Device A
  participant B as Device B
  participant S3

  par A and B run concurrent ticks
    A->>S3: GET manifest → ETag=v1
    B->>S3: GET manifest → ETag=v1
    A->>S3: PUT bodies
    B->>S3: PUT bodies
    A->>S3: PUT manifest If-Match v1 ✓
    S3-->>A: 200, ETag=v2
    B->>S3: PUT manifest If-Match v1
    S3-->>B: 412 PreconditionFailed
  end

  B->>B: abort tick, DO NOT write sync-state
  Note over B: next tick sees v2 and re-runs the diff cleanly
```

The 412 path is why `writeSyncState` is the *last* thing we do. An
aborted tick leaves S unchanged, so next time around we diff against
the same baseline with fresh R and the new local state — no lost work.

### First-ever push

If the manifest doesn't exist yet we use `If-None-Match: *` instead of
`If-Match: <etag>`. Same guarantee: if another device created the
manifest between our GET (404) and our PUT, we get 412.

---

## 12. Scheduler

```mermaid
stateDiagram-v2
  [*] --> Disabled: no config / enabled=false
  Disabled --> Idle: setConfig(enabled=true, interval=5m)
  Idle --> Scheduled: rescheduleSync() arms setTimeout
  Scheduled --> Fired: setTimeout callback
  Fired --> Running: inFlight=false? runTickWithStatus
  Fired --> Scheduled: inFlight=true? skip, reschedule
  Running --> Idle: success or error
  Idle --> Scheduled: reschedule with current interval
  Scheduled --> Disabled: setConfig(enabled=false)
  Idle --> Disabled: setConfig(enabled=false)
```

Key points:

- **One timer per process.** `timer` + `timerRoot` singletons in
  [`sync/index.ts`](../src/main/sync/index.ts). Workspace switches
  clear the timer and re-arm.
- **Scheduled fires during an in-flight tick no-op.** The next
  reschedule picks up from the tail of the running tick, so we never
  queue ticks behind each other.
- **Failures are swallowed at the scheduler level.** The error still
  lands in `SyncStatus.lastError` and is visible in the sidebar
  button — but the scheduler keeps running rather than dying on a
  single transient failure.
- **Retry is in the SDK.** `s3.ts` configures `maxAttempts: 4,
  retryMode: 'standard'`. Transient (5xx, throttling, network) retry
  with backoff; 4xx and 412 surface immediately.

---

## 13. Clone from remote

Used when you install wiki-view on a new device and want to pull your
existing workspace down without ever touching the source device.

```mermaid
sequenceDiagram
  participant UI as CloneFromRemote modal
  participant IPC as sync.cloneFromRemote
  participant Clone as clone.ts
  participant S3
  participant Main as openWorkspaceAt

  UI->>IPC: { remote, credentials, targetDir }
  IPC->>Clone: cloneFromRemote(args)
  Clone->>Clone: assertTargetWritable (empty or new)
  Clone->>S3: HEAD + GET manifest.json
  alt manifest missing
    Clone-->>IPC: throw
  end
  loop concurrency=8 over non-tombstoned entries
    Clone->>S3: GET files/&lt;hash&gt;
    Clone->>Clone: stream + hash-verify
    Clone->>Clone: rename into target
  end
  Clone->>Clone: write .wikiview/{workspace, sync, sync-state, credentials.enc}
  Clone-->>IPC: { workspacePath }
  IPC->>Main: openWorkspaceAt(workspacePath)
  Main-->>UI: Workspace
```

The crucial detail: we write `sync-state.json = the manifest we just
downloaded`. That means the **first tick after clone is a no-op** —
for every path L==S==R so the diff produces only `noop` ops. No
surprise uploads, no accidental re-PUTs.

---

## 14. Orphan GC

Bodies live forever unless something collects them. The engine's
upload path never deletes anything — even a tombstoned entry keeps
its body around so an undelete on another device can still fetch the
content.

Run manually via the "Run orphan GC" button in settings. Flow:

```mermaid
flowchart LR
  A[ListObjectsV2 over prefix/files/] --> B[Enumerate every hash]
  C[GET manifest] --> D[Collect referenced hashes<br/>active + tombstoned]
  B --> E{for each listed}
  D --> E
  E -->|referenced| Keep[keep]
  E -->|unreferenced but LastModified &lt; 7d ago| TooYoung[keep — safety window]
  E -->|unreferenced AND older than 7d| Delete[DeleteObjects batch 1000/req]
```

The safety window exists because another device may have PUT a new
body *just before* committing a manifest that references it. If we
raced and deleted it, that device's commit would leave a dangling
reference. Seven days is way longer than any realistic tick cycle.

---

## 15. Ignore rules + size caps

Two filters decide what goes into the manifest:

1. **Built-in ignores** (hardcoded): `.git/`, `node_modules/`,
   `.wikiview/`, dotfiles/dotfolders. `.DS_Store` explicitly.
   Exceptions: `.wikiviewignore`, `.wvdb.json`, `.wvschema.json`
   (the `SYNCED_DOTFILES` set) sync despite the dotfile rule, and
   `.wikiview/schema.json` + `.wikiview/annotations/` (the
   `SYNCED_WIKIVIEW_PATHS` allow-list) sync despite the `.wikiview/`
   exclusion.
2. **User ignores**: `.wikiviewignore` at workspace root, gitignore
   syntax via the `ignore` npm package. The file itself is exempt
   from the dotfile skip so the ruleset is identical across devices
   by construction.
3. **Size caps** (from `SyncConfig.sizeLimits`, defaults 50MB warn /
   500MB skip): files ≥ `hardSkipBytes` are excluded from the
   manifest and surfaced on `SyncResult.skipped`. Between warn and
   skip they still sync but land on `SyncResult.warned`.

Skipped files are **not** treated as deletes — they're invisible to
the diff altogether.

---

## 16. Hard invariants

Break any of these and things go wrong in subtle ways. If you're
adding code to this system, make sure your change preserves them.

1. **Every main-process handler that accepts a path validates against
   `activeRoot`** via `assertInsideRoot`. No exceptions.
2. **No layer re-serializes file content.** Upload reads raw bytes;
   download writes raw bytes; hash is sha256 of those raw bytes. This
   is what makes Windows↔Mac roundtrips byte-exact.
3. **`.wikiview/` never appears in the tree, and only `schema.json` +
   `annotations/` from it appear in the manifest.** The tree builder
   in `workspace.ts` excludes `.wikiview/` unconditionally; the walker
   in `manifest.ts` excludes it too *except* the `SYNCED_WIKIVIEW_PATHS`
   allow-list. Device-local state (credentials, sync-state, conflicts,
   staging) must never enter the manifest — when adding a file under
   `.wikiview/`, default to local and only allow-list it if it's
   genuinely workspace content.
4. **Deletes go through `shell.trashItem`, never `fs.rm`.** This is
   how the user recovers from a botched pull.
5. **Credentials never leak into `sync.json`, logs, or error
   messages.** Cipher-only on disk, via `safeStorage`.
6. **Preload is a pure forwarder.** No S3 SDK in the renderer. If you
   find yourself wanting to import from `@aws-sdk/*` in `renderer/`,
   stop.
7. **Bodies are immutable.** If you want a new version, you compute a
   new hash; you never overwrite `files/<hash>`.
8. **`sync-state.json` advances only after a successful manifest PUT.**
   If the PUT failed (412, network, 5xx), S stays on the old manifest.
9. **One tick at a time per workspace.** `inFlight` in `sync/index.ts`
   is the only guard.

---

## 17. Tradeoffs and assumptions

Knowing why we picked each compromise makes it easier to push back
when someone asks to change it.

| Choice | Alternative | Why we picked this |
|--------|-------------|--------------------|
| LWW by mtime, ties → remote | OT / CRDT | Single-user; real-time collab is explicitly out of scope. Cost of implementing proper merge >> value. |
| Content-addressed blobs | Versioned object per path | Natural dedupe across devices; HEAD-skip is O(1). S3 versioning would couple us to one provider's feature. |
| Single manifest JSON | Per-path metadata objects | One `If-Match` PUT gives us atomic serialization for free. N objects = N places to race. |
| Three-way diff with S file | Pair-wise diff L↔R | Without S we can't tell "I deleted this" from "the other side created this." |
| No `s3:ObjectCreated` events | Push-based sync | Would require either a public endpoint or SQS polling. For a single-user tool, pull on an interval is simpler and cheaper. |
| Hash on upload + stream verify on download | Trust S3 to preserve bytes | Belt-and-suspenders. Also catches accidental content mutations in the sync layer itself. |
| `.wikiviewignore` synced | Per-device ignore | Guarantees both sides see the same file set. Per-device ignore could silently diverge. |
| Scheduler in main process, not a worker | Separate sync worker process | The watcher, indexer, and FS writes are already main-only; another process would duplicate IPC. |
| `safeStorage` + `WIKIVIEW_` env for dev | Storing plaintext in sync.json | AWS keys in a JSON file would 100% end up in someone's git repo. |

---

## 18. Extension points

If you're here to add a feature, these are the places most changes
fall:

- **New remote backend (B2, R2, Cloudflare, etc).** Implement a new
  wrapper with the same shape as `S3Wrapper` in `s3.ts`. Swap it in at
  `createS3Client`. Everything downstream speaks the wrapper's
  interface; the AWS SDK doesn't leak.
- **Merge strategy per file type** (e.g. three-way merge for `.md`
  with a real algorithm). Plug into the `push-upload` + `pull-write`
  paths in `apply.ts` / `engine.ts` where `saveLocalLoser` /
  `saveRemoteLoser` are handled today. Keep the content-addressed
  upload intact.
- **Multi-user support.** This is a rewrite, not an extension. The
  manifest as a mutex is fine for two devices; at 10 it's a bottleneck.
- **Background scheduler in a separate process.** Move the timer out
  of `sync/index.ts`, make ticks IPC-initiated. `runSyncTick` is
  already pure-enough to be called from elsewhere.
- **Partial sync (only some folders).** `.wikiviewignore` already gives
  you 80% of this — extend it with a "tracked roots" list in
  `SyncConfig` if users want to invert the default.

---

## 19. Reading list — a tour through the code

Work through these in order the first time you need to understand
something deeply:

1. [`src/shared/types.ts`](../src/shared/types.ts) — `Manifest`,
   `ManifestEntry`, `SyncConfig`, `SyncStatus`, `SyncResult`. Spend
   10 minutes here; nothing else makes sense without it.
2. [`src/main/sync/diff.ts`](../src/main/sync/diff.ts) — the whole
   file. It's pure and ~200 lines. Map it onto the decision table in §7.
3. [`src/main/sync/engine.ts:runSyncTick`](../src/main/sync/engine.ts)
   — follow the sequence diagram in §6 line-by-line.
4. [`src/main/sync/apply.ts`](../src/main/sync/apply.ts) — where the
   on-disk atomicity lives.
5. [`src/main/watcher.ts:quiesceWorkspace`](../src/main/watcher.ts) +
   [`src/main/sync/suppression.ts`](../src/main/sync/suppression.ts) —
   why pulls don't echo.
6. [`src/main/sync/index.ts`](../src/main/sync/index.ts) — the IPC
   surface and the scheduler. Everything renderer-side bottoms out
   here.
7. [`src/renderer/src/components/SyncSettings/SyncSettings.tsx`](../src/renderer/src/components/SyncSettings/SyncSettings.tsx)
   — the UI all the backend serves.

After that, the phased build plan is a useful ledger of why each
piece exists and what was explicitly left out.
