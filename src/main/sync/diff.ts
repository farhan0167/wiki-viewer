/**
 * Three-way diff between local (L), remote (R), and last-synced (S) manifests.
 * Produces the per-path operations the engine applies in one tick.
 *
 * Semantics follow s3-sync.md §Sync algorithm step 3 exactly. See that doc
 * for the decision table and first-sync special cases.
 */

import type { Manifest, ManifestEntry } from '@shared/types'

export type DiffOp =
  /** Already in sync — emit entry into next manifest unchanged. */
  | { kind: 'noop'; relPath: string; entry: ManifestEntry }
  /** Download remote body, write atomically. Optionally save local bytes as
   *  sidecar first (LWW conflict where local lost). */
  | {
      kind: 'pull-write'
      relPath: string
      entry: ManifestEntry
      saveLocalLoser?: boolean
    }
  /** Remote tombstoned this path — move local copy to trash. */
  | {
      kind: 'pull-delete'
      relPath: string
      entry: ManifestEntry
      saveLocalLoser?: boolean
    }
  /** Upload local body. Optionally save remote body as sidecar (LWW where
   *  remote lost). */
  | {
      kind: 'push-upload'
      relPath: string
      entry: ManifestEntry
      saveRemoteLoser?: ManifestEntry
    }
  /** Local deleted this path — emit tombstone into manifest. */
  | { kind: 'push-tombstone'; relPath: string; entry: ManifestEntry }
  /** First-sync hash divergence: save remote body to .wikiview/conflicts/
   *  and leave local alone. DO NOT emit a manifest entry this tick — the
   *  next tick will re-evaluate once the user resolves. */
  | {
      kind: 'first-sync-divergence'
      relPath: string
      remoteEntry: ManifestEntry
      localEntry: ManifestEntry
    }

export interface DiffResult {
  ops: DiffOp[]
  /** Paths where both L and R have the same hash as S (the common case). */
}

const EMPTY_ENTRIES: Record<string, ManifestEntry> = {}

export function diff(local: Manifest, remote: Manifest, prev: Manifest | null): DiffResult {
  const L = local.entries
  const R = remote.entries
  const S = prev?.entries ?? EMPTY_ENTRIES

  const paths = new Set<string>([...Object.keys(L), ...Object.keys(R), ...Object.keys(S)])

  const ops: DiffOp[] = []

  for (const path of paths) {
    const l = L[path]
    const r = R[path]
    const s = S[path]

    const lPresent = Boolean(l) && !l!.deleted
    const rPresent = Boolean(r) && !r!.deleted
    const sPresent = Boolean(s) && !s!.deleted

    const lTomb = Boolean(l) && l!.deleted === true
    const rTomb = Boolean(r) && r!.deleted === true

    // Classify change vs S.
    const localChanged = sPresent
      ? !lPresent || l!.hash !== s!.hash
      : lPresent || lTomb
    const remoteChanged = sPresent
      ? !rPresent || r!.hash !== s!.hash
      : rPresent || rTomb

    // First-sync special cases (S absent).
    if (!sPresent && !s?.deleted) {
      // L present, R present, hashes equal → adopt as synced.
      if (lPresent && rPresent && l!.hash === r!.hash) {
        ops.push({ kind: 'noop', relPath: path, entry: r! })
        continue
      }
      // L present, R present, hashes differ → non-destructive divergence.
      if (lPresent && rPresent && l!.hash !== r!.hash) {
        ops.push({
          kind: 'first-sync-divergence',
          relPath: path,
          remoteEntry: r!,
          localEntry: l!
        })
        continue
      }
      // L present, R absent (or tombstoned) → upload.
      if (lPresent && !rPresent) {
        ops.push({ kind: 'push-upload', relPath: path, entry: l! })
        continue
      }
      // L absent, R present, not tombstoned → download.
      if (!lPresent && rPresent) {
        ops.push({ kind: 'pull-write', relPath: path, entry: r! })
        continue
      }
      // L absent, R tombstoned → no-op, drop from manifest.
      if (!lPresent && rTomb) {
        continue
      }
      // Both absent — shouldn't happen since path came from union.
      continue
    }

    // S was present (baseline exists).
    if (!localChanged && !remoteChanged) {
      // Unchanged — keep S's snapshot.
      ops.push({ kind: 'noop', relPath: path, entry: s! })
      continue
    }

    if (localChanged && !remoteChanged) {
      // Push our side.
      if (lPresent) {
        ops.push({ kind: 'push-upload', relPath: path, entry: l! })
      } else {
        // Local deleted — tombstone.
        ops.push({
          kind: 'push-tombstone',
          relPath: path,
          entry: tombstoneFrom(s!)
        })
      }
      continue
    }

    if (!localChanged && remoteChanged) {
      // Pull remote.
      if (rPresent) {
        ops.push({ kind: 'pull-write', relPath: path, entry: r! })
      } else {
        // Remote tombstoned — delete local (if still there).
        if (lPresent) {
          ops.push({ kind: 'pull-delete', relPath: path, entry: r! })
        }
        // Carry the tombstone forward into the next manifest.
        if (rTomb) ops.push({ kind: 'noop', relPath: path, entry: r! })
      }
      continue
    }

    // Both sides changed — conflict. LWW by mtime, ties prefer remote.
    // `mtime` on tombstones is the original mtime; we compare `deletedAt`
    // when present to keep deletes orderable.
    const lWhen = l ? tsFor(l) : 0
    const rWhen = r ? tsFor(r) : 0
    const remoteWins = rWhen >= lWhen

    if (remoteWins) {
      if (rPresent) {
        ops.push({
          kind: 'pull-write',
          relPath: path,
          entry: r!,
          saveLocalLoser: lPresent
        })
      } else if (rTomb) {
        // Remote deletion wins — save local as sidecar, then trash.
        if (lPresent) {
          ops.push({ kind: 'pull-delete', relPath: path, entry: r!, saveLocalLoser: true })
        }
        ops.push({ kind: 'noop', relPath: path, entry: r! })
      }
    } else {
      if (lPresent) {
        ops.push({
          kind: 'push-upload',
          relPath: path,
          entry: l!,
          saveRemoteLoser: rPresent ? r! : undefined
        })
      } else {
        // Local deletion wins.
        ops.push({ kind: 'push-tombstone', relPath: path, entry: tombstoneFrom(l ?? s!) })
      }
    }
  }

  return { ops }
}

function tsFor(entry: ManifestEntry): number {
  const stamp = entry.deleted ? entry.deletedAt ?? entry.mtime : entry.mtime
  const t = Date.parse(stamp)
  return Number.isFinite(t) ? t : 0
}

function tombstoneFrom(prev: ManifestEntry): ManifestEntry {
  return {
    hash: prev.hash,
    size: prev.size,
    mtime: prev.mtime,
    deleted: true,
    deletedAt: new Date().toISOString()
  }
}
