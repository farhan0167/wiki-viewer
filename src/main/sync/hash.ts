/**
 * Streaming sha256 of a file. Hex output, never slurps the whole body into
 * memory — workspaces may contain large assets (PDFs, images).
 */
import { createHash } from 'crypto'
import { createReadStream } from 'fs'

export async function sha256File(absPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(absPath)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}
