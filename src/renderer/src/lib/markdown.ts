import { unified, type Processor } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
export { parseMarkdown } from '@shared/markdown-parse'
import remarkRehype from 'remark-rehype'
import rehypeKatex from 'rehype-katex'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
import rehypeShikiFromHighlighter from '@shikijs/rehype/core'
import rehypeStringify from 'rehype-stringify'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Highlighter = any

let highlighterPromise: Promise<Highlighter> | null = null
let processorPromise: Promise<Processor> | null = null

export function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [
        import('@shikijs/themes/github-light'),
        import('@shikijs/themes/github-dark')
      ],
      langs: [
        import('@shikijs/langs/bash'),
        import('@shikijs/langs/css'),
        import('@shikijs/langs/diff'),
        import('@shikijs/langs/go'),
        import('@shikijs/langs/html'),
        import('@shikijs/langs/java'),
        import('@shikijs/langs/javascript'),
        import('@shikijs/langs/json'),
        import('@shikijs/langs/jsx'),
        import('@shikijs/langs/markdown'),
        import('@shikijs/langs/python'),
        import('@shikijs/langs/rust'),
        import('@shikijs/langs/shellscript'),
        import('@shikijs/langs/sql'),
        import('@shikijs/langs/toml'),
        import('@shikijs/langs/tsx'),
        import('@shikijs/langs/typescript'),
        import('@shikijs/langs/yaml')
      ],
      engine: createJavaScriptRegexEngine()
    })
  }
  return highlighterPromise
}

async function buildProcessor(): Promise<Processor> {
  const highlighter = await getHighlighter()
  return unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkRehype, { allowDangerousHtml: false })
    .use(rehypeKatex)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .use(rehypeShikiFromHighlighter as any, highlighter, {
      themes: { light: 'github-light', dark: 'github-dark' },
      defaultColor: 'dark'
    })
    .use(rehypeStringify) as unknown as Processor
}

function getProcessor(): Promise<Processor> {
  if (!processorPromise) processorPromise = buildProcessor()
  return processorPromise
}

export async function renderMarkdown(body: string): Promise<string> {
  const processor = await getProcessor()
  const file = await processor.process(body)
  return String(file.value)
}

/** Highlight a code string to HTML using the shared Shiki highlighter. Falls back to plaintext. */
export async function highlightCode(code: string, lang: string): Promise<string> {
  const highlighter = await getHighlighter()
  const loaded: string[] = highlighter.getLoadedLanguages()
  const actual = loaded.includes(lang) ? lang : 'plaintext'
  return highlighter.codeToHtml(code, {
    lang: actual,
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: 'dark'
  })
}
