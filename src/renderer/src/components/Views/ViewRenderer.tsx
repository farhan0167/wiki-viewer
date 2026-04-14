import { useMemo, type ReactNode } from 'react'
import type { IndexedDocument, ViewDefinition } from '@shared/types'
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
  onOpen(doc: IndexedDocument): void
}

export function ViewRenderer({ def, workspaceRoot, onOpen }: Props): ReactNode {
  const documents = useIndexStore((s) => s.documents)
  const schema = useSchemaStore((s) => s.schema)
  const props = useMemo(() => effectiveProperties(schema), [schema])
  const rows = useMemo(() => runQuery(documents, def), [documents, def])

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
  return <TableView def={def} rows={rows} props={props} onOpen={onOpen} />
}
