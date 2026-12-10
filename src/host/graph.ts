/**
 * The link graph of one bundle, for the Wiki graph tab in DSH's right sidebar.
 *
 * Nodes are the bundle's pages (reserved `index.md` / `log.md` and the root
 * SCHEMA.md left out: they link to everything and would hide the structure), pages that are linked to
 * but not written yet, and the `sources` a page cites. Edges are Markdown links
 * between pages (`/`-rooted from the bundle root or relative to the page,
 * `[[wiki-link]]` shorthand resolved like `okf.js links` does), `superseded_by`,
 * and page → source citations.
 *
 * The idea follows Knowledge Compiler's vault-graph (link graph, epistemic
 * edges, spotlight on neighbours); no code is taken from it.
 *
 * @module
 */
import { readFileSync, statSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { list, parsePage, text } from './frontmatter.ts'
import { reviewState, sourceEntries } from './review.ts'
import { pageStage } from './stage.ts'
import { localSource, markdownFiles, resolveTarget } from '../okf/toolchain.ts'
import { freshness } from '../okf/time.ts'
import type { GraphAnswer, GraphEdge, GraphNode, LibraryEntry } from '../types/okf.ts'

/** Past this many pages the graph lists the first ones only. */
export const GRAPH_PAGE_CAP = 1500

const LINK_RE = /(?<!!)\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const WIKILINK_RE = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g
const RESERVED = new Set(['index.md', 'log.md'])

/**
 * Remove fenced blocks and inline code, so example links are not graphed.
 * @param body - markdown.
 * @returns the prose.
 */
function stripCode(body: string): string {
  return body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '')
}

/**
 * A bundle-relative path with forward slashes and no leading slash.
 * @param root - the bundle root.
 * @param path - an absolute path.
 * @returns e.g. `concepts/foo.md`, or undefined when outside the bundle.
 */
function inBundle(root: string, path: string): string | undefined {
  const r = relative(root, path)
  if (r === '' || r.startsWith('..') || resolve(root, r) !== path) return undefined
  return r.split(sep).join('/')
}

/**
 * A short label for a cited URL: its last path segment and host.
 * @param url - the resource.
 * @returns the label.
 */
function urlLabel(url: string): string {
  try {
    const parsed = new URL(url)
    const last = parsed.pathname.split('/').filter(part => part !== '').at(-1)
    return last === undefined ? parsed.host : `${decodeURIComponent(last)} · ${parsed.host}`
  } catch {
    return url
  }
}

/**
 * Build the graph of a bundle.
 * @param entry - the library entry.
 * @param now - the time `stale_after` is checked against.
 * @returns nodes, edges and a stamp that changes when any page does.
 */
export function bundleGraph(entry: LibraryEntry, now: number = Date.now()): GraphAnswer {
  const root = resolve(entry.root)
  // SCHEMA.md at the root describes the bundle; it is not one of its pages.
  const files = markdownFiles(root).filter(path => !RESERVED.has(path.split(sep).at(-1) ?? '') && path !== resolve(root, 'SCHEMA.md'))
  const truncated = files.length > GRAPH_PAGE_CAP
  const pages = files.slice(0, GRAPH_PAGE_CAP)
  const nodes = new Map<string, GraphNode>()
  const edges = new Map<string, GraphEdge>()
  let stamp = `${String(pages.length)}`
  const loaded: Array<{ id: string, path: string, body: string, source: string, meta: ReturnType<typeof parsePage>['meta'] }> = []

  for (const path of pages) {
    const id = inBundle(root, path)
    if (id === undefined) continue
    let source = ''
    try {
      stamp += `|${id}:${String(statSync(path).mtimeMs)}`
      source = readFileSync(path, 'utf8')
    } catch { /* listed but unreadable: still a node */ }
    const { meta, body } = parsePage(source)
    const tags = list(meta, 'tags')
    const status = text(meta, 'status')
    const stage = pageStage({ status, lifecycle: text(meta, 'lifecycle'), tags, path: id })
    const stale = stage === 'active' && freshness(text(meta, 'stale_after'), now) === 'stale'
    const review = reviewState(source)
    const name = id.split('/').at(-1) ?? id
    const type = text(meta, 'type')
    const description = text(meta, 'description')
    nodes.set(id, {
      id,
      kind: 'page',
      title: text(meta, 'title') ?? /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? name.replace(/\.md$/i, ''),
      ...type === undefined ? {} : { type },
      ...description === undefined ? {} : { description },
      ...stage === undefined ? {} : { stage: stale ? 'needs_review' : stage },
      reviewed: review.state === 'reviewed',
      ...tags.length === 0 ? {} : { tags },
    })
    loaded.push({ id, path, body, source, meta })
  }

  // `[[slug]]` shorthand: unique file stems and titles.
  const byKey = new Map<string, string[]>()
  for (const node of nodes.values()) {
    for (const key of new Set([(node.id.split('/').at(-1) ?? '').replace(/\.md$/i, '').toLowerCase(), node.title.trim().toLowerCase()])) {
      if (key !== '') byKey.set(key, [...byKey.get(key) ?? [], node.id])
    }
  }

  const edge = (from: string, to: string, kind: GraphEdge['kind']): void => {
    if (from === to) return
    const key = `${kind}\u0000${from}\u0000${to}`
    if (!edges.has(key)) edges.set(key, { from, to, kind })
  }
  const pageTarget = (target: string, from: string): string | undefined => {
    const absolute = resolveTarget(target, from, root)
    if (absolute === undefined || !absolute.toLowerCase().endsWith('.md')) return undefined
    const id = inBundle(root, absolute)
    if (id === undefined || RESERVED.has(id.split('/').at(-1) ?? '')) return undefined
    if (!nodes.has(id)) {
      // Linked to but not written yet (or past the cap): a ghost node.
      nodes.set(id, { id, kind: 'missing', title: (id.split('/').at(-1) ?? id).replace(/\.md$/i, ''), reviewed: false })
    }
    return id
  }

  for (const page of loaded) {
    const prose = stripCode(page.body)
    for (const match of prose.matchAll(LINK_RE)) {
      const to = pageTarget(match[1] ?? '', page.path)
      if (to !== undefined) edge(page.id, to, 'link')
    }
    for (const match of prose.matchAll(WIKILINK_RE)) {
      const wanted = (match[1] ?? '').trim()
      const to = wanted.includes('/') || wanted.toLowerCase().endsWith('.md')
        ? pageTarget(wanted.startsWith('/') ? wanted : `/${wanted}`, page.path)
        : byKey.get(wanted.toLowerCase())?.length === 1 ? byKey.get(wanted.toLowerCase())?.[0] : undefined
      if (to !== undefined) edge(page.id, to, 'link')
    }
    const superseded = text(page.meta, 'superseded_by')
    if (superseded !== undefined) {
      const to = pageTarget(superseded, page.path)
      if (to !== undefined) edge(page.id, to, 'supersedes')
    }
    for (const cited of sourceEntries(page.source)) {
      const local = localSource(cited.resource, page.path, root)
      const inside = local === undefined ? undefined : inBundle(root, local)
      let id: string
      let title: string
      if (inside !== undefined && inside.toLowerCase().endsWith('.md') && nodes.has(inside)) {
        edge(page.id, inside, 'source')
        continue
      }
      if (inside !== undefined) {
        id = inside
        title = cited.title ?? inside.split('/').at(-1) ?? inside
      } else if (local !== undefined) {
        id = `file:${local}`
        title = cited.title ?? local.split(/[\\/]/).at(-1) ?? local
      } else {
        id = `url:${cited.resource}`
        title = cited.title ?? urlLabel(cited.resource)
      }
      if (!nodes.has(id)) nodes.set(id, { id, kind: 'source', title, resource: cited.resource, reviewed: false })
      edge(page.id, id, 'source')
    }
  }

  return {
    bundleId: entry.id,
    name: entry.name,
    root: entry.root,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    truncated,
    stamp: String(hash(stamp)),
  }
}

/**
 * A small non-cryptographic string hash (FNV-1a), for the change stamp.
 * @param value - the text.
 * @returns a 32-bit unsigned number.
 */
function hash(value: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}
