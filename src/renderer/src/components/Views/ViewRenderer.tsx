import { useMemo, type ReactNode } from 'react'
import type { IndexedDocument, Schema, ViewDefinition } from '@shared/types'
import { useIndexStore } from '@renderer/stores/index'
import { useSchemaStore, effectiveProperties } from '@renderer/stores/schema'
import { asString, runQuery } from '@renderer/lib/query'
import { TableView } from './TableView'
import { BoardView } from './BoardView'
import { ListView } from './ListView'
import { GalleryView } from './GalleryView'

interface Props {
  def: ViewDefinition
  workspaceRoot: string
  /** Workspace-relative POSIX path of the scope directory. Undefined = whole workspace. */
  scopeRoot?: string
  /** Owning database's schema, if this view is rendered as a database view. */
  dbSchema?: Schema
  /** If provided, the view definition is persisted (e.g. standalone database view). */
  onDefChange?: (next: ViewDefinition) => void
  /** Client-side row filter applied after the query: matches any visible property. */
  searchQuery?: string
  onOpen(doc: IndexedDocument): void
}

export function ViewRenderer({
  def,
  workspaceRoot,
  scopeRoot,
  dbSchema,
  onDefChange,
  searchQuery,
  onOpen
}: Props): ReactNode {
  const documents = useIndexStore((s) => s.documents)
  const schema = useSchemaStore((s) => s.schema)
  const props = useMemo(() => effectiveProperties(schema, dbSchema), [schema, dbSchema])
  const queried = useMemo(
    () => runQuery(documents, def, { scopeRoot }),
    [documents, def, scopeRoot]
  )
  const rows = useMemo(() => {
    const q = searchQuery?.trim().toLowerCase()
    if (!q) return queried
    const cols = def.properties?.length ? def.properties : ['title', 'tags', 'updated']
    return queried.filter((doc) => {
      for (const col of cols) {
        const v =
          col === 'title'
            ? doc.name
            : (doc.frontmatter as Record<string, unknown>)[col]
        if (asString(v).toLowerCase().includes(q)) return true
      }
      return false
    })
  }, [queried, searchQuery, def.properties])

  if (def.kind === 'board') return <BoardView def={def} rows={rows} props={props} onOpen={onOpen} />
  if (def.kind === 'list') return <ListView def={def} rows={rows} props={props} onOpen={onOpen} />
  if (def.kind === 'gallery')
    return (
      <GalleryView
        def={def}
        rows={rows}
        props={props}
        workspaceRoot={workspaceRoot}
        onOpen={onOpen}
      />
    )
  return (
    <TableView
      def={def}
      rows={rows}
      props={props}
      onDefChange={onDefChange}
      onOpen={onOpen}
    />
  )
}
