import { type ReactNode } from 'react'
import type { IndexedDocument, PropertyDef, ViewDefinition } from '@shared/types'
import { dirname } from '@renderer/lib/path'
import { toProtocolUrl } from '@renderer/lib/resolveUrl'
import { formatCell } from './format'

interface Props {
  def: ViewDefinition
  rows: IndexedDocument[]
  props: PropertyDef[]
  workspaceRoot: string
  onOpen(doc: IndexedDocument): void
}

function resolveCover(
  doc: IndexedDocument,
  coverProp: string,
  workspaceRoot: string
): string | null {
  const raw = doc.frontmatter[coverProp]
  if (typeof raw !== 'string' || !raw) return null
  if (/^https?:\/\//i.test(raw)) return raw
  const docDir = dirname(doc.path)
  const isAbs = raw.startsWith('/')
  const base = isAbs ? workspaceRoot : docDir
  const rel = isAbs ? raw.slice(1) : raw
  const absPath = base.replace(/\/+$/, '') + '/' + rel
  return toProtocolUrl(absPath)
}

export function GalleryView({
  def,
  rows,
  props,
  workspaceRoot,
  onOpen
}: Props): ReactNode {
  const cardProps = (def.properties ?? []).filter((p) => p !== 'title')
  const coverProp = def.coverProperty

  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
      {rows.map((doc) => {
        const cover = coverProp ? resolveCover(doc, coverProp, workspaceRoot) : null
        return (
          <button
            key={doc.path}
            onClick={() => onOpen(doc)}
            className="flex flex-col overflow-hidden rounded-md border border-[var(--c-border)] bg-[var(--c-surface)] text-left hover:border-[var(--c-border-strong)]"
          >
            <div className="aspect-[4/3] w-full overflow-hidden bg-[var(--c-bg-muted)]">
              {cover ? (
                <img src={cover} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[var(--c-text-soft)]">
                  —
                </div>
              )}
            </div>
            <div className="flex flex-col gap-1 p-2 text-[13px]">
              <span className="truncate font-medium text-[var(--c-text)]">
                {(doc.frontmatter.title as string) || doc.name}
              </span>
              {cardProps.map((name) => {
                const pd = props.find((p) => p.name === name)
                const v = doc.frontmatter[name]
                if (v == null || v === '') return null
                return (
                  <div key={name} className="truncate text-[12px] text-[var(--c-text-muted)]">
                    {formatCell(pd, v)}
                  </div>
                )
              })}
            </div>
          </button>
        )
      })}
      {rows.length === 0 && (
        <div className="col-span-full px-3 py-8 text-center text-[12.5px] text-[var(--c-text-soft)]">
          No results
        </div>
      )}
    </div>
  )
}
