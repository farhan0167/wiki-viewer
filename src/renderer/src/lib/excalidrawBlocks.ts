const FENCE_RE = /^[ \t]*```excalidraw[ \t]+([^\r\n`]+?)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*$/gm

export interface ExcalidrawExtract {
  body: string
  blocks: { id: string; file: string }[]
}

export const EXCALIDRAW_SENTINEL_RE = /%%WIKIVIEW-EXCALIDRAW:(wv-excalidraw-\d+)%%/g

/**
 * Pull ```excalidraw <relative-path> fenced blocks out of the markdown
 * before the remark pipeline, replacing each with a plain-text sentinel
 * that survives rendering. The `file` is a path (relative to the host
 * document's directory, or workspace-root-anchored with a leading `/`)
 * to the `.excalidraw` sidecar JSON file.
 */
export function extractExcalidraw(body: string): ExcalidrawExtract {
  const blocks: ExcalidrawExtract['blocks'] = []
  let i = 0
  const next = body.replace(FENCE_RE, (_m, file: string) => {
    const id = `wv-excalidraw-${i++}`
    blocks.push({ id, file: file.trim() })
    return `\n\n%%WIKIVIEW-EXCALIDRAW:${id}%%\n\n`
  })
  return { body: next, blocks }
}
