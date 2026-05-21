import type { Extension } from '@codemirror/state'
import { python } from '@codemirror/lang-python'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { sql } from '@codemirror/lang-sql'
import { rust } from '@codemirror/lang-rust'
import { go } from '@codemirror/lang-go'
import { cpp } from '@codemirror/lang-cpp'
import { xml } from '@codemirror/lang-xml'
import { yaml } from '@codemirror/lang-yaml'
import { java } from '@codemirror/lang-java'
import { php } from '@codemirror/lang-php'
import { markdown } from '@codemirror/lang-markdown'

export type AssetKind = 'image' | 'pdf' | 'code' | 'notebook' | 'html' | 'unknown'

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico'])

/** Extensions we render as read-only source with syntax highlighting. */
const CODE_EXT_TO_LANG: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  fish: 'shellscript',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  xml: 'xml',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  lua: 'lua',
  r: 'r',
  dart: 'dart',
  ex: 'elixir',
  exs: 'elixir',
  hs: 'haskell',
  clj: 'clojure',
  scala: 'scala',
  vue: 'vue',
  svelte: 'svelte',
  proto: 'proto',
  graphql: 'graphql',
  gql: 'graphql',
  dockerfile: 'docker',
  makefile: 'makefile',
  ini: 'ini',
  env: 'ini',
  txt: 'plaintext',
  log: 'plaintext',
  md: 'markdown',
  mdx: 'markdown',
  csv: 'plaintext',
  tsv: 'plaintext'
}

export function classifyAsset(ext: string): AssetKind {
  const e = ext.toLowerCase()
  if (IMAGE_EXTS.has(e)) return 'image'
  if (e === 'pdf') return 'pdf'
  if (e === 'ipynb') return 'notebook'
  if (e === 'html' || e === 'htm') return 'html'
  if (e in CODE_EXT_TO_LANG) return 'code'
  return 'unknown'
}

export function codeLanguage(ext: string): string {
  return CODE_EXT_TO_LANG[ext.toLowerCase()] ?? 'plaintext'
}

/** CodeMirror language extension for an editor. Returns null for plaintext fallback. */
export function codeMirrorLanguage(ext: string): Extension | null {
  const e = ext.toLowerCase()
  switch (e) {
    case 'ts':
    case 'tsx':
      return javascript({ typescript: true, jsx: e === 'tsx' })
    case 'js':
    case 'mjs':
    case 'cjs':
      return javascript()
    case 'jsx':
      return javascript({ jsx: true })
    case 'py':
      return python()
    case 'json':
      return json()
    case 'html':
    case 'htm':
    case 'svelte':
    case 'vue':
      return html()
    case 'css':
    case 'scss':
      return css()
    case 'sql':
      return sql()
    case 'rs':
      return rust()
    case 'go':
      return go()
    case 'c':
    case 'h':
    case 'cpp':
    case 'cc':
    case 'hpp':
      return cpp()
    case 'xml':
      return xml()
    case 'yaml':
    case 'yml':
      return yaml()
    case 'java':
      return java()
    case 'php':
      return php()
    case 'md':
    case 'mdx':
      return markdown()
    default:
      return null
  }
}
