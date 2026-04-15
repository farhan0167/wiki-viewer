/**
 * Watcher suppression map. Before sync writes a file, it records the expected
 * sha256. When chokidar fires an event for that path, the watcher re-hashes
 * the file and drops the event if the hash matches — preventing sync-induced
 * writes from triggering a follow-up upload on the next tick.
 *
 * Entries are single-shot (consumed on match) and expire after 60s to bound
 * map growth if an expected write never actually lands (e.g. tick aborted).
 */

interface Pending {
  hash: string
  expiresAt: number
}

const EXPIRY_MS = 60_000

const pending = new Map<string, Pending>()

export function setExpected(absPath: string, hash: string): void {
  pending.set(absPath, { hash, expiresAt: Date.now() + EXPIRY_MS })
}

export function clearExpected(absPath: string): void {
  pending.delete(absPath)
}

/**
 * Returns true if `actualHash` matches a pending expectation for this path
 * (and consumes the entry). Returns false otherwise. The caller (watcher)
 * should drop the event when this returns true.
 */
export function consumeIfMatches(absPath: string, actualHash: string): boolean {
  pruneExpired()
  const entry = pending.get(absPath)
  if (!entry) return false
  if (entry.hash !== actualHash) return false
  pending.delete(absPath)
  return true
}

export function hasExpected(absPath: string): boolean {
  pruneExpired()
  return pending.has(absPath)
}

function pruneExpired(): void {
  const now = Date.now()
  for (const [path, entry] of pending) {
    if (entry.expiresAt < now) pending.delete(path)
  }
}
