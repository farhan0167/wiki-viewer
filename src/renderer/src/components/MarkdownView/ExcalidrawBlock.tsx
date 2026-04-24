import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Excalidraw } from '@excalidraw/excalidraw'
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState
} from '@excalidraw/excalidraw/types'
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import { Maximize2, Minimize2 } from 'lucide-react'
import '@excalidraw/excalidraw/index.css'
import { resolveUrl } from '@renderer/lib/resolveUrl'

interface Props {
  file: string
  docDir: string
  workspaceRoot: string
}

interface SceneFile {
  type: 'excalidraw'
  version: number
  source: string
  elements: readonly OrderedExcalidrawElement[]
  appState: Partial<AppState>
  files?: BinaryFiles
}

const EMPTY_SCENE: SceneFile = {
  type: 'excalidraw',
  version: 2,
  source: 'wiki-view',
  elements: [],
  appState: {}
}

function currentTheme(): 'light' | 'dark' {
  return document.documentElement.classList.contains('theme-dark') ? 'dark' : 'light'
}

export function ExcalidrawBlock({ file, docDir, workspaceRoot }: Props): ReactNode {
  const resolved = useMemo(() => resolveUrl(file, docDir, workspaceRoot), [file, docDir, workspaceRoot])
  const absPath =
    resolved && (resolved.type === 'asset' || resolved.type === 'document')
      ? resolved.absPath
      : null

  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [initialData, setInitialData] = useState<ExcalidrawInitialDataState | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [height, setHeight] = useState(420)
  const [theme, setTheme] = useState<'light' | 'dark'>(currentTheme())
  const resizingRef = useRef(false)
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const saveTimer = useRef<number | null>(null)
  const lastSerialized = useRef<string>('')
  // Only write the sidecar if it already existed on disk. This stops preview
  // re-renders (e.g. typing the fence in the editor) from silently creating
  // half-named files as the path string grows one character at a time.
  const [fileExists, setFileExists] = useState(false)

  useEffect(() => {
    const root = document.documentElement
    const mo = new MutationObserver(() => setTheme(currentTheme()))
    mo.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    setError(null)
    setLoaded(false)
    if (!absPath) {
      setError(`Cannot resolve path: ${file}`)
      return
    }
    setFileExists(false)
    let existsOnDisk = false
    void (async () => {
      try {
        let text: string
        try {
          text = await window.api.file.readText(absPath)
          existsOnDisk = true
        } catch {
          text = JSON.stringify(EMPTY_SCENE)
        }
        if (cancelled) return
        const parsed = text.trim() ? (JSON.parse(text) as SceneFile) : EMPTY_SCENE
        lastSerialized.current = JSON.stringify({
          elements: parsed.elements ?? [],
          appState: stripTransientState(parsed.appState ?? {}),
          files: parsed.files ?? {}
        })
        setInitialData({
          elements: parsed.elements ?? [],
          appState: parsed.appState ?? {},
          files: parsed.files ?? {},
          scrollToContent: true
        })
        setFileExists(existsOnDisk)
        setLoaded(true)
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [absPath, file])

  const persist = useCallback(
    (elements: readonly OrderedExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      if (!absPath) return
      if (!fileExists) return
      const payload: SceneFile = {
        type: 'excalidraw',
        version: 2,
        source: 'wiki-view',
        elements,
        appState: stripTransientState(appState),
        files
      }
      const serialized = JSON.stringify({
        elements,
        appState: payload.appState,
        files
      })
      if (serialized === lastSerialized.current) return
      lastSerialized.current = serialized
      void window.api.file.writeText(absPath, JSON.stringify(payload, null, 2)).catch((err) => {
        setError((err as Error).message)
      })
    },
    [absPath, fileExists]
  )

  const handleChange = useCallback(
    (elements: readonly OrderedExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => persist(elements, appState, files), 400)
    },
    [persist]
  )

  useEffect(() => {
    return () => {
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current)
    }
  }, [])

  const createFile = useCallback(async () => {
    if (!absPath) return
    try {
      await window.api.file.writeText(absPath, JSON.stringify(EMPTY_SCENE, null, 2))
      setFileExists(true)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [absPath])

  if (error) {
    return (
      <div className="my-4 rounded border border-[var(--c-danger)] bg-[var(--c-bg-muted)] p-3 text-[12.5px] text-[var(--c-danger)]">
        <div className="font-semibold">Excalidraw failed</div>
        <div className="mt-1 whitespace-pre-wrap">{error}</div>
      </div>
    )
  }

  const onResizeDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    resizingRef.current = true
    const startY = e.clientY
    const startH = height
    const onMove = (ev: MouseEvent): void => {
      if (!resizingRef.current) return
      const next = startH + (ev.clientY - startY)
      setHeight(Math.min(Math.max(next, 180), Math.round(window.innerHeight * 0.9)))
    }
    const onUp = (): void => {
      resizingRef.current = false
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [height])

  return (
    <figure
      className="markdown-excalidraw group relative my-4 overflow-hidden rounded-md border border-[var(--c-border)] bg-[var(--c-bg)]"
      data-expanded={expanded ? 'true' : undefined}
      style={{ height }}
    >
      {loaded && initialData ? (
        fileExists ? (
          <Excalidraw
            key={theme}
            initialData={initialData}
            theme={theme}
            onChange={handleChange}
            excalidrawAPI={(api) => {
              apiRef.current = api
            }}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-[12.5px] text-[var(--c-text-soft)]">
            <div>
              No drawing at <code className="text-[var(--c-text)]">{file}</code>
            </div>
            <button
              type="button"
              onClick={() => void createFile()}
              className="rounded border border-[var(--c-border)] bg-[var(--c-bg-muted)] px-3 py-1 text-[var(--c-text)] hover:bg-[var(--c-bg)]"
            >
              Create drawing
            </button>
          </div>
        )
      ) : (
        <div className="flex h-full items-center justify-center text-[12.5px] text-[var(--c-text-soft)]">
          Loading drawing…
        </div>
      )}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-label={expanded ? 'Collapse drawing' : 'Expand drawing'}
        title={expanded ? 'Collapse width' : 'Expand width'}
        className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded border border-[var(--c-border)] bg-[var(--c-bg)] text-[var(--c-text-soft)] opacity-0 shadow-sm transition hover:text-[var(--c-text)] group-hover:opacity-100 focus:opacity-100"
      >
        {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
      <div
        onMouseDown={onResizeDown}
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize drawing height"
        title="Drag to resize"
        className="absolute bottom-0 left-0 right-0 z-10 h-[6px] cursor-row-resize hover:bg-[var(--c-accent-soft)]"
      />
    </figure>
  )
}

function stripTransientState(appState: Partial<AppState>): Partial<AppState> {
  const {
    collaborators: _c,
    ...rest
  } = appState as Record<string, unknown> & Partial<AppState>
  return rest
}
