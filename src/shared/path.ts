/**
 * Canonical path form across the app: forward-slash separators.
 *
 * Everything stored in the tree, index, IPC payloads, or compared across the
 * main/renderer boundary goes through `toPosix` at the main-process edge so
 * renderer-side string comparisons (===) work consistently on Windows too.
 *
 * Node's `fs` APIs on Windows accept forward-slash paths, so we don't need to
 * convert back to native form for I/O.
 */

export function toPosix(p: string): string {
  return p.replace(/\\/g, '/')
}
