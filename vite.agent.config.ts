import { resolve } from 'path'
import { defineConfig } from 'vite'

/**
 * Standalone build for the in-frame annotation agent (see
 * src/renderer/src/lib/annotations/agent.ts). It runs inside the HTML viewer's
 * cross-origin iframe, so it must be a single self-contained IIFE with no shared
 * chunks — emitted to resources/ where the wikiview:// protocol handler reads it
 * and serves it at ANNOTATION_AGENT_PATHNAME.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer/src'),
      '@shared': resolve('src/shared')
    }
  },
  build: {
    emptyOutDir: false,
    outDir: 'resources',
    lib: {
      entry: resolve('src/renderer/src/lib/annotations/agent.ts'),
      formats: ['iife'],
      name: 'WikiViewAnnotAgent',
      fileName: () => 'annot-agent.js'
    },
    rollupOptions: {
      output: {
        // Inline everything; no ext. deps so the agent is one file.
        inlineDynamicImports: true
      }
    }
  }
})
