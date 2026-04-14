import { useState, type ReactNode } from 'react'
import { Link2, AlertTriangle, ChevronRight } from 'lucide-react'
import { useBacklinks, useBrokenLinks } from '../../stores/links'
import { useIndexStore } from '../../stores/index'
import { useWorkspaceStore } from '../../stores/workspace'
import { findDocumentByFilePath } from '../../lib/tree'

interface Props {
  filePath: string
  onNavigate(absPath: string): void
}

export function Backlinks({ filePath, onNavigate }: Props): ReactNode {
  const backlinks = useBacklinks(filePath)
  const documents = useIndexStore((s) => s.documents)
  const tree = useWorkspaceStore((s) => s.workspace?.tree ?? null)
  // Collapsed by default once there are more than a few — avoids bloating the header.
  const [open, setOpen] = useState(backlinks.length <= 3)

  if (backlinks.length === 0) return null

  const rows = backlinks.map((sourcePath) => {
    const doc = documents.find((d) => d.path === sourcePath)
    const entry = tree ? findDocumentByFilePath(tree, sourcePath) : null
    const displayName =
      (typeof doc?.frontmatter.title === 'string' && (doc.frontmatter.title as string).trim()) ||
      entry?.name ||
      doc?.name ||
      sourcePath
    const relPath = doc?.relPath ?? sourcePath
    return { sourcePath, displayName, relPath }
  })

  return (
    <section className="mt-6">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="mb-1 flex w-full items-center gap-2 rounded px-1 py-1 text-left text-[12px] font-medium uppercase tracking-wide text-[var(--c-text-soft)] hover:bg-[var(--c-bg-hover)]"
      >
        <ChevronRight
          size={12}
          className={`transition-transform ${open ? 'rotate-90' : ''}`}
        />
        <Link2 size={12} />
        <span>Linked from</span>
        <span className="text-[var(--c-text-muted)]">({backlinks.length})</span>
      </button>
      {open && (
        <ul className="flex flex-col gap-1">
          {rows.map((r) => (
            <li key={r.sourcePath}>
              <button
                onClick={() => onNavigate(r.sourcePath)}
                className="flex w-full flex-col items-start rounded px-2 py-1.5 text-left hover:bg-[var(--c-bg-hover)]"
              >
                <span className="text-[14px] text-[var(--c-text)]">{r.displayName}</span>
                <span className="text-[11px] text-[var(--c-text-soft)]">{r.relPath}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface BrokenProps {
  filePath: string
}

export function BrokenLinksStrip({ filePath }: BrokenProps): ReactNode {
  const broken = useBrokenLinks(filePath)
  if (broken.length === 0) return null
  return (
    <div className="flex items-start gap-2 border-y border-[var(--c-border)] bg-[var(--c-bg-muted)] px-4 py-2 text-[12.5px] text-[var(--c-text)]">
      <AlertTriangle size={14} className="mt-[2px] shrink-0 text-[var(--c-danger)]" />
      <div className="min-w-0">
        <div>
          {broken.length === 1
            ? '1 link in this doc points to a missing file.'
            : `${broken.length} links in this doc point to missing files.`}
        </div>
        <ul className="mt-1 flex flex-col gap-[2px] text-[var(--c-text-soft)]">
          {broken.map((b, i) => (
            <li key={`${b.rawHref}-${i}`} className="truncate font-mono text-[11.5px]">
              {b.rawHref}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
