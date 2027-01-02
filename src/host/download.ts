/**
 * Send a bundle file to the browser as a download, for when the person is not
 * at the Host's machine and DSH's own preview is not at hand.
 *
 * Always an attachment of opaque bytes: a fetched bundle is someone else's
 * content, so an HTML or SVG source must not run on DSH's origin.
 */
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { basename, sep } from 'node:path'
import { Readable } from 'node:stream'
import { LibraryError } from './library.ts'

/**
 * Answer a file as a download.
 * @param root - the bundle root; a link that leads out of it is refused.
 * @param file - the absolute path, already checked to lie under the root by name.
 * @param head - answer the headers only.
 * @returns the response.
 * @throws {LibraryError} `not-found` when there is no such file, `bad-path` when a link leaves the bundle.
 */
export async function downloadFile(root: string, file: string, head: boolean): Promise<Response> {
  const real = await realpath(file).catch(() => undefined)
  const info = real === undefined ? undefined : await stat(real)
  if (real === undefined || info?.isFile() !== true) throw new LibraryError('not-found', 'There is no such file in the bundle.', 404)
  const base = await realpath(root)
  if (!real.startsWith(base.endsWith(sep) ? base : base + sep)) throw new LibraryError('bad-path', 'Not a file inside the bundle.')
  const headers = {
    'content-type': 'application/octet-stream',
    'content-length': String(info.size),
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(file)).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  }
  return new Response(head ? null : Readable.toWeb(createReadStream(real)) as ReadableStream, { headers })
}
