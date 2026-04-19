import { createContext, useContext } from 'react'

/**
 * Identifies which editor pane a subtree of the UI belongs to. Embedded links,
 * transclusions, and backlinks route navigation through this ID so they open in
 * the pane that contains them rather than always targeting the active pane.
 */
export const PaneContext = createContext<string | null>(null)

export function usePaneId(): string | null {
  return useContext(PaneContext)
}
