/**
 * Thin wrapper over `@aws-sdk/client-s3`. Main process only — the renderer
 * must never import this.
 *
 * Conventions:
 *   - Manifest key:     `<prefix>.wikiview/manifest.json`
 *   - Content key:      `<prefix>files/<sha256>`
 *   - Prefix is normalized to empty or ending in `/` by config.normalizePrefix.
 */

import {
  S3Client as AwsS3Client,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type GetObjectCommandOutput
} from '@aws-sdk/client-s3'
import type { SyncRemote } from '@shared/types'
import type { ResolvedCredentials } from './credentials'

export interface S3Wrapper {
  remote: SyncRemote
  manifestKey: string
  contentKey: (hash: string) => string

  headObject(key: string): Promise<{ exists: boolean; etag?: string }>
  getObject(key: string): Promise<{ body: Buffer; etag: string } | null>
  putObject(
    key: string,
    body: Buffer | string,
    opts?: { contentType?: string; ifMatch?: string; ifNoneMatch?: string }
  ): Promise<{ etag: string }>
  /** Low-level — for parity on reads that want to stream (Phase 2). */
  raw: AwsS3Client
}

export function createS3Client(
  remote: SyncRemote,
  creds: ResolvedCredentials
): S3Wrapper {
  const raw = new AwsS3Client({
    region: remote.region,
    endpoint: remote.endpoint,
    credentials: {
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.secretAccessKey
    },
    forcePathStyle: false,
    // Phase 3 retry policy. The SDK's standard mode already handles
    // transient errors (5xx, Throttling, RequestTimeout, network) with
    // exponential backoff + jitter, and surfaces non-transient errors
    // (4xx, 412 precondition, NoSuchKey) immediately. maxAttempts=4 is
    // 1 try + 3 retries — enough to ride out a brief DNS hiccup without
    // burning the user's tick budget on a genuinely dead bucket.
    maxAttempts: 4,
    retryMode: 'standard'
  })

  const prefix = remote.prefix ?? ''
  const manifestKey = `${prefix}.wikiview/manifest.json`
  const contentKey = (hash: string): string => `${prefix}files/${hash}`

  async function headObject(key: string): Promise<{ exists: boolean; etag?: string }> {
    try {
      const res = await raw.send(new HeadObjectCommand({ Bucket: remote.bucket, Key: key }))
      return { exists: true, etag: stripQuotes(res.ETag) }
    } catch (err: unknown) {
      if (isNotFound(err)) return { exists: false }
      throw err
    }
  }

  async function getObject(key: string): Promise<{ body: Buffer; etag: string } | null> {
    try {
      const res = await raw.send(new GetObjectCommand({ Bucket: remote.bucket, Key: key }))
      const body = await streamToBuffer(res)
      return { body, etag: stripQuotes(res.ETag) ?? '' }
    } catch (err: unknown) {
      if (isNotFound(err)) return null
      throw err
    }
  }

  async function putObject(
    key: string,
    body: Buffer | string,
    opts: { contentType?: string; ifMatch?: string; ifNoneMatch?: string } = {}
  ): Promise<{ etag: string }> {
    const res = await raw.send(
      new PutObjectCommand({
        Bucket: remote.bucket,
        Key: key,
        Body: body,
        ContentType: opts.contentType,
        IfMatch: opts.ifMatch,
        IfNoneMatch: opts.ifNoneMatch
      })
    )
    return { etag: stripQuotes(res.ETag) ?? '' }
  }

  return { remote, manifestKey, contentKey, headObject, getObject, putObject, raw }
}

function stripQuotes(etag: string | undefined): string | undefined {
  if (!etag) return undefined
  return etag.replace(/^"/, '').replace(/"$/, '')
}

function isNotFound(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number }; Code?: string }
  if (e.name === 'NotFound' || e.name === 'NoSuchKey') return true
  if (e.Code === 'NoSuchKey' || e.Code === 'NotFound') return true
  return e.$metadata?.httpStatusCode === 404
}

/** Returns true if an error is a conditional-write precondition failure (412). */
export function isPreconditionFailed(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as {
    name?: string
    $metadata?: { httpStatusCode?: number }
    Code?: string
  }
  if (e.name === 'PreconditionFailed') return true
  if (e.Code === 'PreconditionFailed') return true
  return e.$metadata?.httpStatusCode === 412
}

async function streamToBuffer(res: GetObjectCommandOutput): Promise<Buffer> {
  const body = res.Body as unknown
  if (!body) return Buffer.alloc(0)
  // Node.js Readable stream path.
  if (isAsyncIterable(body)) {
    const chunks: Buffer[] = []
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return Buffer.concat(chunks)
  }
  throw new Error('Unexpected S3 response body type')
}

function isAsyncIterable(x: unknown): x is AsyncIterable<unknown> {
  return typeof x === 'object' && x !== null && Symbol.asyncIterator in x
}
