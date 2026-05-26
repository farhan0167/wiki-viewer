import { create } from 'zustand'
import type { Annotation, AnnotationColor } from '@shared/types'

interface AnnotationState {
  /** Absolute path of the document whose annotations are currently held, or null. */
  docPath: string | null
  annotations: Annotation[]
  loaded: boolean
  /** Hydrate annotations for `docPath`. No-op repeats are cheap; always refreshes. */
  load(docPath: string): Promise<void>
  /** Patch the in-memory list to match an external sidecar change for the open doc. */
  setExternal(docPath: string, annotations: Annotation[]): void
  addAnnotation(
    input: Pick<Annotation, 'exact' | 'prefix' | 'suffix' | 'textPosition'> & {
      color: AnnotationColor
    }
  ): Promise<Annotation>
  updateAnnotation(id: string, patch: Partial<Annotation>): Promise<void>
  removeAnnotation(id: string): Promise<void>
}

function newId(): string {
  return `an-${crypto.randomUUID()}`
}

/** True when two annotation lists are equivalent (same ids + fields, in order). */
function sameAnnotations(a: Annotation[], b: Annotation[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      x.id !== y.id ||
      x.color !== y.color ||
      x.note !== y.note ||
      x.exact !== y.exact ||
      x.updatedAt !== y.updatedAt
    ) {
      return false
    }
  }
  return true
}

export const useAnnotationStore = create<AnnotationState>((set, get) => ({
  docPath: null,
  annotations: [],
  loaded: false,

  load: async (docPath) => {
    set({ docPath, loaded: false })
    try {
      const file = await window.api.annotations.read(docPath)
      // Guard against a stale response if the open doc changed mid-flight.
      if (get().docPath !== docPath) return
      set({ annotations: file.annotations, loaded: true })
    } catch {
      if (get().docPath !== docPath) return
      set({ annotations: [], loaded: true })
    }
  },

  setExternal: (docPath, annotations) => {
    if (get().docPath !== docPath) return
    set({ annotations })
  },

  addAnnotation: async (input) => {
    const now = new Date().toISOString()
    const annotation: Annotation = {
      id: newId(),
      exact: input.exact,
      prefix: input.prefix,
      suffix: input.suffix,
      textPosition: input.textPosition,
      color: input.color,
      note: null,
      createdAt: now,
      updatedAt: now
    }
    const docPath = get().docPath
    const next = [...get().annotations, annotation]
    set({ annotations: next })
    if (docPath) {
      const file = await window.api.annotations.write(docPath, next)
      // Only re-set if the round-trip actually diverged from our optimistic
      // state; re-setting an equivalent list forces a redundant resolve/repaint.
      if (get().docPath === docPath && !sameAnnotations(get().annotations, file.annotations)) {
        set({ annotations: file.annotations })
      }
    }
    return annotation
  },

  updateAnnotation: async (id, patch) => {
    const docPath = get().docPath
    const next = get().annotations.map((a) =>
      a.id === id ? { ...a, ...patch, updatedAt: new Date().toISOString() } : a
    )
    set({ annotations: next })
    if (docPath) {
      const file = await window.api.annotations.write(docPath, next)
      if (get().docPath === docPath && !sameAnnotations(get().annotations, file.annotations)) {
        set({ annotations: file.annotations })
      }
    }
  },

  removeAnnotation: async (id) => {
    const docPath = get().docPath
    const next = get().annotations.filter((a) => a.id !== id)
    set({ annotations: next })
    if (docPath) {
      const file = await window.api.annotations.write(docPath, next)
      if (get().docPath === docPath && !sameAnnotations(get().annotations, file.annotations)) {
        set({ annotations: file.annotations })
      }
    }
  }
}))
