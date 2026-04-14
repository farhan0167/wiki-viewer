import { create } from 'zustand'
import type { IndexedDocument, IndexSnapshot } from '@shared/types'

interface IndexState {
  root: string | null
  documents: IndexedDocument[]
  loaded: boolean
  load(): Promise<void>
  setDocuments(root: string, documents: IndexedDocument[]): void
}

export const useIndexStore = create<IndexState>((set) => ({
  root: null,
  documents: [],
  loaded: false,

  load: async () => {
    const snap: IndexSnapshot = await window.api.index.snapshot()
    set({ root: snap.root, documents: snap.documents, loaded: true })
  },

  setDocuments: (root, documents) => set({ root, documents })
}))
