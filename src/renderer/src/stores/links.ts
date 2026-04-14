import { create } from 'zustand'
import type {
  BrokenLink,
  DocumentLinks,
  LinkChangeEvent,
  LinkRef,
  LinkSnapshot
} from '@shared/types'

interface LinksState {
  root: string | null
  loaded: boolean
  /** Source path → outgoing links + broken list. */
  outgoing: Map<string, DocumentLinks>
  /** Target path → source paths that link to it. */
  incoming: Map<string, string[]>
  load(): Promise<void>
  apply(event: LinkChangeEvent): void
  reset(): void
}

function buildIncoming(outgoing: DocumentLinks[]): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const doc of outgoing) {
    for (const link of doc.outgoing) {
      let arr = m.get(link.target)
      if (!arr) {
        arr = []
        m.set(link.target, arr)
      }
      arr.push(doc.path)
    }
  }
  return m
}

export const useLinksStore = create<LinksState>((set) => ({
  root: null,
  loaded: false,
  outgoing: new Map(),
  incoming: new Map(),

  load: async () => {
    const snap: LinkSnapshot = await window.api.links.snapshot()
    const outgoing = new Map<string, DocumentLinks>()
    for (const d of snap.outgoing) outgoing.set(d.path, d)
    set({
      root: snap.root,
      outgoing,
      incoming: buildIncoming(snap.outgoing),
      loaded: true
    })
  },

  apply: (event) =>
    set((state) => {
      const outgoing = new Map(state.outgoing)
      for (const p of event.removed) outgoing.delete(p)
      for (const doc of event.updated) outgoing.set(doc.path, doc)
      const incoming = new Map<string, string[]>()
      for (const { target, sources } of event.incoming) {
        incoming.set(target, sources)
      }
      return { root: event.root, outgoing, incoming }
    }),

  reset: () => set({ root: null, loaded: false, outgoing: new Map(), incoming: new Map() })
}))

const EMPTY_STRINGS: string[] = []
const EMPTY_LINKS: LinkRef[] = []
const EMPTY_BROKEN: BrokenLink[] = []

export function useBacklinks(path: string | null): string[] {
  return useLinksStore((s) => (path && s.incoming.get(path)) || EMPTY_STRINGS)
}

export function useOutgoing(path: string | null): LinkRef[] {
  return useLinksStore((s) => (path && s.outgoing.get(path)?.outgoing) || EMPTY_LINKS)
}

export function useBrokenLinks(path: string | null): BrokenLink[] {
  return useLinksStore((s) => (path && s.outgoing.get(path)?.broken) || EMPTY_BROKEN)
}
