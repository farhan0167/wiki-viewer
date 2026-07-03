import { useCallback, useRef, type ReactNode } from 'react'
import { MarkdownPreview } from '../MarkdownView/MarkdownPreview'
import { AnnotationPainter, AnnotationNotesGutter } from '../Annotations/AnnotationLayer'
import { useAnnotationLayer } from '@renderer/lib/annotations/useAnnotationLayer'
import { MarkdownAdapter, supportsCustomHighlight } from '@renderer/lib/annotations/markdownAdapter'

interface Props {
  filePath: string
  docDir: string
  workspaceRoot: string
  body: string
  /** Bumped on reload so the annotation layer re-resolves against fresh content. */
  contentVersion: number
  onNavigate(absPath: string): void
  onBodyChange?(next: string): void
}

/**
 * Owns the annotation layer for the markdown preview. Kept as its own component
 * so that selection-driven state (`pending`, resolved highlights) re-renders only
 * this subtree — never DocumentPane. Re-rendering DocumentPane would reconcile
 * MarkdownPreview's `dangerouslySetInnerHTML` segments and replace the text nodes
 * a live selection is anchored to, collapsing the selection the instant the
 * toolbar appears.
 */
export function MarkdownAnnotated({
  filePath,
  docDir,
  workspaceRoot,
  body,
  contentVersion,
  onNavigate,
  onBodyChange
}: Props): ReactNode {
  const wrapRef = useRef<HTMLDivElement>(null)
  const getRoot = useCallback(
    (): HTMLElement | null => wrapRef.current?.querySelector<HTMLElement>('.markdown-body') ?? null,
    []
  )
  const getWrap = useCallback((): HTMLElement | null => wrapRef.current, [])
  const makeAdapter = useCallback(() => new MarkdownAdapter(getRoot), [getRoot])

  const layer = useAnnotationLayer({
    docPath: filePath,
    getGutterParent: getWrap,
    makeAdapter,
    contentVersion
  })

  return (
    <div ref={wrapRef} className="relative mx-auto mt-12 w-full max-w-[740px] px-12 pb-32">
      <MarkdownPreview
        body={body}
        docDir={docDir}
        workspaceRoot={workspaceRoot}
        onNavigate={onNavigate}
        onBodyChange={onBodyChange}
      />
      {supportsCustomHighlight() && (
        <>
          <AnnotationPainter layer={layer} />
          <AnnotationNotesGutter layer={layer} />
        </>
      )}
    </div>
  )
}
