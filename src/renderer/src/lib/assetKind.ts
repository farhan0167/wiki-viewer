export type AssetKind = 'image' | 'pdf' | 'code' | 'unknown'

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
  if (e in CODE_EXT_TO_LANG) return 'code'
  return 'unknown'
}

export function codeLanguage(ext: string): string {
  return CODE_EXT_TO_LANG[ext.toLowerCase()] ?? 'plaintext'
}
