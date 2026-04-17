import { useMemo, type ReactNode } from 'react'
import type { IndexedDocument, Schema, ViewDefinition } from '@shared/types'
import { useIndexStore } from '@renderer/stores/index'
import { useSchemaStore, effectiveProperties } from '@renderer/stores/schema'
import { runQuery } from '@renderer/lib/query'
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
  onOpen(doc: IndexedDocument): void
}

export function ViewRenderer({
  def,
  workspaceRoot,
  scopeRoot,
  dbSchema,
  onDefChange,
  onOpen
}: Props): ReactNode {
  const documents = useIndexStore((s) => s.documents)
  const schema = useSchemaStore((s) => s.schema)
  const props = useMemo(() => effectiveProperties(schema, dbSchema), [schema, dbSchema])
  const rows = useMemo(
    () => runQuery(documents, def, { scopeRoot }),
    [documents, def, scopeRoot]
  )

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
