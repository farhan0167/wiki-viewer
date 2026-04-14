import { unified, type Processor } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import type { Root } from 'mdast'

let parser: Processor | null = null

export function parseMarkdown(body: string): Root {
  if (!parser) {
    parser = unified().use(remarkParse).use(remarkGfm) as unknown as Processor
  }
  return parser.parse(body) as unknown as Root
}
