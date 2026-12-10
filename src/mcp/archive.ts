/**
 * Unpack a `.tar.gz` snapshot of the hub, with Node built-ins only.
 *
 * The sync job uploads the hub as one immutable archive per commit; the
 * server unpacks it to local disk and serves that, so a request never sees a
 * half-copied hub and page reads never go over the network.
 *
 * Reads ustar, GNU long names (`L`) and pax `path` records. Only regular files
 * are written; links, devices and any path that is absolute or climbs out
 * (`..`) are skipped.
 *
 * @module
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'

/**
 * A NUL-terminated field as text.
 * @param block - the header.
 * @param start - offset.
 * @param length - field length.
 * @returns the text.
 */
function field(block: Buffer, start: number, length: number): string {
  const slice = block.subarray(start, start + length)
  const end = slice.indexOf(0)
  return slice.subarray(0, end < 0 ? length : end).toString('utf8')
}

/**
 * Extract an archive into a folder.
 * @param gz - the `.tar.gz` bytes.
 * @param target - the folder (created).
 * @returns how many files were written.
 */
export function extractTarGz(gz: Buffer, target: string): number {
  const tar = gunzipSync(gz)
  const base = resolve(target)
  mkdirSync(base, { recursive: true })
  let offset = 0
  let count = 0
  let longName: string | undefined
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) break
    const size = Number.parseInt(field(header, 124, 12).trim() || '0', 8)
    const type = String.fromCharCode(header[156] ?? 0)
    const prefix = field(header, 345, 155)
    let name = longName ?? (prefix === '' ? field(header, 0, 100) : `${prefix}/${field(header, 0, 100)}`)
    longName = undefined
    const dataStart = offset + 512
    const data = tar.subarray(dataStart, dataStart + size)
    offset = dataStart + Math.ceil(size / 512) * 512
    if (type === 'L') {
      longName = data.toString('utf8').replace(/\0+$/, '')
      continue
    }
    if (type === 'x') {
      const path = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8'))?.[1]
      if (path !== undefined) longName = path
      continue
    }
    if (type !== '0' && type !== '\0') continue
    name = name.replace(/\\/g, '/').replace(/^(\.\/)+/, '')
    if (name === '' || name.startsWith('/') || name.split('/').some(part => part === '..')) continue
    const file = resolve(base, name)
    if (!file.startsWith(`${base}${sep}`)) continue
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data)
    count += 1
  }
  return count
}

/**
 * The folder an archive is unpacked to.
 * @param cache - the cache root.
 * @param key - a name for this snapshot (the commit).
 * @returns the folder.
 */
export function snapshotDir(cache: string, key: string): string {
  return join(cache, key.replace(/[^\w.-]/g, '_').slice(0, 80) || 'snapshot')
}
