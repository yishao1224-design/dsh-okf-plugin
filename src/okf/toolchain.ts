/**
 * The OKF toolchain: the bundle chores the okf-generate skill leaves to the
 * project, ported from knowledgeAgent's retired `scripts/okf.py`:
 *
 * - `lint`: conformance to the OKF v0.3 spec (with conformance.ts, ported from
 *   the official validate.py), and the bundle's own conventions (SCHEMA.md's type and property
 *   registries and tag taxonomy, deprecated pages say why, `sources/` files are cited and small,
 *   pinned sources have not drifted, `[[wiki-links]]` are expanded, no orphans);
 * - `index`: regenerate the root `index.md`, keeping its frontmatter (SPEC §8.1),
 *   and one `index.md` per folder (SPEC §8);
 * - `links`: expand `[[slug]]` authoring shorthand into file-relative links;
 * - `log`: add a dated entry to `log.md`;
 * - `drift`: compare pinned `blob:` shas of cited repository files and pinned
 *   `sha256:` hashes of local files and files kept under `sources/`;
 * - `migrate`: the mechanical v0.2 → v0.3 steps and the retired `lifecycle` key;
 * - `rules`: bring SCHEMA.md's shared rules (rules.ts) up to date;
 * - `move`: move a page and repoint every link and path field to it;
 * - `init`: lay out a new bundle.
 *
 * Node built-ins only and synchronous: it runs inside the plugin's Host, and
 * as `lib/okf.js` in a wiki repository's CI and in agents' shells.
 *
 * @module
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { list, parsePage, text } from '../host/frontmatter.ts'
import type { FrontValue } from '../host/frontmatter.ts'
import { dropKeys, joinPage, keyLines, RETIRED_KEYS, reviewState, setKeys, sourceEntries, splitPage } from '../host/review.ts'
import { checkFields, checkRootIndex, missingTarget, opensFrontmatter, readFrontmatter } from './conformance.ts'
import { rulesState, sharedRules, updateRules } from './rules.ts'
import { freshness } from './time.ts'

/** The OKF version the toolchain writes and checks. */
export const OKF_VERSION = '0.3'
/**
 * The toolchain's own version, as a date. Bump it on every change to this
 * module, and to the hub's rules (templates/hub/AGENTS.md), checker and workflows, which travel with it: the plugin compares it with a wiki repository's `scripts/okf.js`
 * to decide whether that copy is out of date.
 */
export const TOOLCHAIN_VERSION = '2026.12.31.5'
/** OKF `status` values (SPEC §5.4). */
export const OKF_STATUSES = new Set(['draft', 'stable', 'deprecated'])
/** The persistent "re-check this" flag on a stable page. */
export const REVIEW_TAG = 'needs-review'
/** Files OKF reserves at every level (SPEC §3.1). */
export const RESERVED = new Set(['index.md', 'log.md'])
/** Top-level folders of a bundle that is its project's root: tools, never pages. */
export const ROOT_TOOL_DIRS = new Set(['scripts', 'skills', 'node_modules', 'dist', '__pycache__'])
/** Project files beside the pages of a bundle that is its project's root. */
export const ROOT_PROJECT_FILES = new Set(['AGENTS.md', 'CLAUDE.md', 'README.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'LICENSE.md'])
/** The top-level properties OKF v0.3 defines (`KNOWN_KEYS` in OKF's own validate.py): always allowed. */
export const OKF_PROPERTIES = new Set([
  'type', 'title', 'description', 'resource', 'tags', 'sources', 'usage_window', 'generated', 'verified', 'status', 'superseded_by',
  'stale_after', 'runtime', 'parameters', 'computation', 'executor', 'attester', 'timestamp',
])
/**
 * Properties lint does not call unregistered: the toolchain's own `supersedes`,
 * and the retired ones old pages keep until their next edit (`lifecycle` and
 * `review_after` have their own warnings).
 */
const TOOLCHAIN_PROPERTIES = new Set<string>(['supersedes', 'review_after', ...RETIRED_KEYS])
/** Properties of SCHEMA.md itself: the project wiki's display name. */
const SCHEMA_PROPERTIES = new Set(['wiki_name'])
/** The retired `lifecycle` key and the status each value maps to. */
const LEGACY_LIFECYCLE_STATUS: Readonly<Record<string, string>> = { draft: 'draft', active: 'stable', needs_review: 'stable', deprecated: 'deprecated', archived: 'deprecated' }
/** A source file past this size is heavy for git; past the second, a git host refuses it. */
const SOURCE_FILE_WARN_BYTES = 50 * 1024 * 1024
const SOURCE_FILE_MAX_BYTES = 100 * 1024 * 1024
const SOURCE_FILE_IGNORE = new Set(['.gitkeep', '.ds_store', 'thumbs.db', 'desktop.ini'])
/** Folders `init` makes. */
export const BUNDLE_DIRS: string[] = []
/** Where saved answers (`type: Query` pages) live, and nothing else. */
export const QUERY_DIR = 'queries'
/** Folders with a fixed meaning: saved answers, files handed over as-is (never Markdown), and retired pages. Never topic folders. */
export const FIXED_DIRS = new Set([QUERY_DIR, 'sources', 'archive'])
/** How an index describes a fixed folder. */
const FIXED_DIR_DESCRIPTIONS: Readonly<Record<string, string>> = { [QUERY_DIR]: 'saved answers to real questions', sources: 'files handed over as-is', archive: 'retired pages' }
/** Above this many pages at the bundle root, lint suggests topic folders. */
export const FLAT_PAGE_LIMIT = 20
/** The index sections, in order; other top-level folders follow alphabetically. */
const SECTION_LAST = ['sources', 'archive']

const LINK_RE = /(?<!!)\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const WIKILINK_RE = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g
const FOOTNOTE_RE = /\[\^([^\]\s]+)\]/g
const TAG_DEF_RE = /^\s*[-*]\s+`([A-Za-z0-9_-]+)`/gm
const TYPE_ROW_RE = /^\|\s*`([A-Za-z0-9 _-]+)`\s*\|/gm
const PROPERTY_ROW_RE = /^\|\s*`([^`\n]+)`\s*\|([^|\n]*)\|/gm
const FOLDER_DEF_RE = /^\s*[-*]\s+`([^`\n]+)`(.*)$/gm
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i

/** What lint found. */
export interface LintReport {
  readonly errors: string[]
  readonly warnings: string[]
  readonly infos: string[]
  /** How many concept files were checked. */
  readonly concepts: number
}

/** A pinned source and whether its file still matches. */
export interface DriftResult {
  readonly page: string
  readonly resource: string
  /** How it is pinned: `blob` (git blob sha) or `sha256` (hash of the bytes). */
  readonly kind: 'blob' | 'sha256'
  readonly state: 'ok' | 'moved' | 'gone'
  readonly pinned: string
  readonly current?: string
}

/** What drift checked. */
export interface DriftReport {
  readonly results: DriftResult[]
  /** True when git is missing, so `blob:` pins went unchecked (`sha256:` pins need no git). */
  readonly gitUnavailable: boolean
}

// ─────────────────────────────────────────────────────────────── files

/**
 * Bundle-relative path with a leading slash and forward slashes.
 * @param root - the bundle root.
 * @param path - an absolute path inside it.
 * @returns the path, e.g. `/concepts/foo.md`.
 */
export function rel(root: string, path: string): string {
  return `/${relative(root, path).split(sep).join('/')}`
}

/**
 * Every file of the bundle (SPEC §3.2): hidden paths are not part of it, and
 * neither are the tool folders and project files at its top level.
 * @param root - the bundle root.
 * @returns absolute paths, sorted.
 */
export function bundleFiles(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string, top: boolean): void => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      if (top && entry.isDirectory() && ROOT_TOOL_DIRS.has(entry.name)) continue
      if (top && entry.isFile() && ROOT_PROJECT_FILES.has(entry.name)) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path, false)
      else if (entry.isFile()) out.push(path)
    }
  }
  walk(root, true)
  return out.sort()
}

/**
 * The markdown files of the bundle, reserved ones included.
 * @param root - the bundle root.
 * @returns absolute paths.
 */
export function markdownFiles(root: string): string[] {
  return bundleFiles(root).filter(path => path.endsWith('.md'))
}

/**
 * The concept candidates: markdown files that are not reserved.
 * @param root - the bundle root.
 * @returns absolute paths.
 */
export function conceptFiles(root: string): string[] {
  return markdownFiles(root).filter(path => !RESERVED.has(path.split(sep).at(-1) ?? ''))
}

/**
 * Files under `sources/` kept as-is (workbooks, PDFs, decks, images …):
 * everything there but the `.md` captures.
 * @param root - the bundle root.
 * @returns absolute paths.
 */
export function sourceFiles(root: string): string[] {
  const base = join(root, 'sources')
  return bundleFiles(root).filter(path => path.startsWith(`${base}${sep}`) && !path.endsWith('.md') && !SOURCE_FILE_IGNORE.has((path.split(sep).at(-1) ?? '').toLowerCase()))
}

/**
 * Source capture pages: Markdown copies of a source (`type: Source`, or any
 * page under `sources/`). A bundle keeps none in git: pages cite their sources
 * by URL in `sources[].resource`, pinned to a commit where it is a repository file.
 * @param root - the bundle root.
 * @returns the files.
 */
export function capturePages(root: string): string[] {
  const base = join(root, 'sources')
  return markdownFiles(root).filter((path) => {
    if (RESERVED.has(path.split(sep).at(-1) ?? '')) return false
    if (path.startsWith(`${base}${sep}`)) return true
    return (text(parsePage(read(path) ?? '').meta, 'type') ?? '').trim().toLowerCase() === 'source'
  })
}

/**
 * Read a file as UTF-8, or undefined.
 * @param path - the file.
 * @returns its text.
 */
function read(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/**
 * Write a file with `\n` line endings, as the toolchain always has.
 * @param path - the file.
 * @param content - its text.
 */
function write(path: string, content: string): void {
  writeFileSync(path, content, 'utf8')
}

/**
 * Resolve a link target or path field value (SPEC §6): a value with a scheme
 * is external, `/x` resolves from the bundle root, anything else from the
 * directory of its file.
 * @param target - the value.
 * @param from - the file that holds it.
 * @param root - the bundle root.
 * @returns the absolute path, or undefined when external or empty.
 */
export function resolveTarget(target: string, from: string, root: string): string | undefined {
  const raw = target.split('#')[0]?.trim() ?? ''
  if (raw === '' || SCHEME_RE.test(raw) || raw.startsWith('//')) return undefined
  let path = raw
  try {
    path = decodeURI(raw)
  } catch { /* keep it as written */ }
  return path.startsWith('/') ? resolve(root, `.${path}`) : resolve(dirname(from), path)
}

/**
 * Whether a path lies inside a folder.
 * @param path - absolute path.
 * @param dir - absolute folder.
 * @returns true when inside (or equal).
 */
function inside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}${sep}`)
}

/**
 * Remove fenced blocks and inline code, so example links are not linted.
 * @param body - markdown.
 * @returns the prose.
 */
function stripCode(body: string): string {
  return body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '')
}

/**
 * Offset ranges of fenced blocks and inline code, where nothing is rewritten.
 * @param body - markdown.
 * @returns [start, end) pairs.
 */
function codeSpans(body: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  for (const match of body.matchAll(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm)) spans.push([match.index, match.index + match[0].length])
  for (const match of body.matchAll(/`[^`\n]*`/g)) {
    if (!spans.some(([start, end]) => start <= match.index && match.index < end)) spans.push([match.index, match.index + match[0].length])
  }
  return spans
}

/**
 * Whether an offset is inside code.
 * @param spans - from {@link codeSpans}.
 * @param at - the offset.
 * @returns true inside code.
 */
function inCode(spans: ReadonlyArray<[number, number]>, at: number): boolean {
  return spans.some(([start, end]) => start <= at && at < end)
}

/**
 * The tag taxonomy SCHEMA.md declares (`# Tag taxonomy` bullets with a backticked tag).
 * @param root - the bundle root.
 * @returns the tags, or undefined when SCHEMA.md or the section is absent.
 */
function taxonomy(root: string): Set<string> | undefined {
  const schema = read(join(root, 'SCHEMA.md'))
  const section = schema === undefined ? undefined : /^#+\s*Tag taxonomy\s*$([\s\S]*?)(?=^#\s|$(?![\s\S]))/m.exec(schema)?.[1]
  if (section === undefined) return undefined
  return new Set([...section.matchAll(TAG_DEF_RE)].map(match => match[1] ?? ''))
}

/**
 * A section of SCHEMA.md: from its heading to the next one of the same or a
 * higher level, so the tables of a following section are never read as its own.
 * HTML comments (examples) are left out.
 * @param root - the bundle root.
 * @param heading - the heading's text.
 * @returns the section's text, or undefined when SCHEMA.md or the section is absent.
 */
function schemaSection(root: string, heading: string): string | undefined {
  const schema = read(join(root, 'SCHEMA.md'))?.replace(/<!--[\s\S]*?-->/g, '')
  const start = schema === undefined ? null : new RegExp(`^(#+)[ \\t]*${heading}[ \\t]*\\r?$`, 'm').exec(schema)
  if (schema === undefined || start === null) return undefined
  const rest = schema.slice(start.index + start[0].length)
  const end = new RegExp(`^#{1,${String(start[1]?.length ?? 1)}}[ \\t]`, 'm').exec(rest)
  return end === null ? rest : rest.slice(0, end.index)
}

/**
 * SCHEMA.md's property registry: the frontmatter properties pages may carry
 * besides OKF's own ({@link OKF_PROPERTIES}), from the `# Property registry`
 * table (`| property | types | meaning |`). A section without rows still
 * counts: it allows nothing extra.
 * @param root - the bundle root.
 * @returns property → the page types it is for (undefined: any), or undefined when there is no such section.
 */
function propertyRegistry(root: string): Map<string, Set<string> | undefined> | undefined {
  const section = schemaSection(root, 'Property registry')
  if (section === undefined) return undefined
  const properties = new Map<string, Set<string> | undefined>()
  for (const match of section.matchAll(PROPERTY_ROW_RE)) {
    const types = (match[2] ?? '').split(/,|<br\s*\/?>/i).map(type => type.replace(/`/g, '').trim()).filter(type => type !== '')
    const any = types.length === 0 || types.some(type => /^(any|all|\*|-|—)$/i.test(type))
    properties.set((match[1] ?? '').trim(), any ? undefined : new Set(types))
  }
  return properties
}

/**
 * The top-level property names of a page's frontmatter, whatever their value
 * (the page reader leaves nested ones out) and however they are written
 * (quoted, with spaces, not in Latin script).
 * @param source - the page.
 * @returns the names, each once.
 */
function propertyNames(source: string): string[] {
  const names = new Set<string>()
  for (const line of splitPage(source)?.block ?? []) {
    const match = /^(?:"([^"]+)"|'([^']+)'|([^\s#"'\-[\]{}][^:]*?))\s*:(?:\s|$)/.exec(line)
    if (match !== null) names.add(match[1] ?? match[2] ?? match[3] ?? '')
  }
  return [...names]
}

/**
 * SCHEMA.md's type registry: the page types it declares (the first column of
 * the `# Type registry` table). Older schemas carried a folder column too; it
 * is ignored, since a page's type is its `type` field, not its folder.
 * @param root - the bundle root.
 * @returns the types, or undefined when SCHEMA.md or the section is absent.
 */
function typeRegistry(root: string): Set<string> | undefined {
  const section = schemaSection(root, 'Type registry')
  if (section === undefined) return undefined
  const types = new Set([...section.matchAll(TYPE_ROW_RE)].map(match => (match[1] ?? '').trim()))
  return types.size === 0 ? undefined : types
}

/**
 * SCHEMA.md's topic folders (`# Folders` bullets with a backticked folder,
 * e.g. ``- `payments/` — taking and refunding payments``), the folders pages
 * may live in besides the bundle root. Nested folders are listed by their path.
 * @param root - the bundle root.
 * @returns folder path → description, or undefined when SCHEMA.md has no `# Folders` section.
 */
export function folderRegistry(root: string): Map<string, string> | undefined {
  const schema = read(join(root, 'SCHEMA.md'))
  const section = schema === undefined ? undefined : /^#+\s*Folders\s*$([\s\S]*?)(?=^#\s|$(?![\s\S]))/m.exec(schema)?.[1]
  if (section === undefined) return undefined
  const folders = new Map<string, string>()
  for (const match of section.replace(/<!--[\s\S]*?-->/g, '').matchAll(FOLDER_DEF_RE)) {
    const folder = (match[1] ?? '').trim().replace(/^\/+|\/+$/g, '')
    if (folder !== '') folders.set(folder, (match[2] ?? '').replace(/^\s*[—–:-]\s*/, '').trim())
  }
  return folders
}

/**
 * The git blob sha of a file (the working tree, so an uncommitted edit counts).
 * @param path - the file.
 * @returns the sha, or undefined when git cannot hash it.
 */
export function gitBlob(path: string): string | undefined {
  try {
    return execFileSync('git', ['hash-object', path], { cwd: dirname(path), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 }).trim() || undefined
  } catch {
    return undefined
  }
}

/**
 * The SHA-256 of a file's bytes, lower-case hex.
 * @param path - the file.
 * @returns the hash, or undefined when the file cannot be read.
 */
export function fileSha256(path: string): string | undefined {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch {
    return undefined
  }
}

/**
 * The local file a `sources[].resource` names: a bundle or relative path
 * (see {@link resolveTarget}) or a `file:` URL.
 * @param resource - the value.
 * @param from - the page that holds it.
 * @param root - the bundle root.
 * @returns the absolute path, or undefined for any other URL.
 */
export function localSource(resource: string, from: string, root: string): string | undefined {
  const raw = resource.trim()
  if (/^file:/i.test(raw)) {
    try {
      return fileURLToPath(raw)
    } catch {
      // `file:///F:/x` off Windows: keep the path part.
      try {
        return decodeURI(raw.replace(/^file:\/*/i, '/'))
      } catch {
        return undefined
      }
    }
  }
  return resolveTarget(raw, from, root)
}

/** A page as the toolchain reads it. */
interface Page {
  readonly path: string
  readonly rel: string
  readonly source: string
  readonly meta: Readonly<Record<string, FrontValue>>
  readonly hasFrontmatter: boolean
  readonly body: string
}

/**
 * Read a page.
 * @param root - the bundle root.
 * @param path - the file.
 * @returns the page.
 */
function load(root: string, path: string): Page {
  const source = read(path) ?? ''
  const page = parsePage(source)
  return { path, rel: rel(root, path), source, meta: page.meta, hasFrontmatter: page.hasFrontmatter, body: page.body }
}

/**
 * Map lower-cased file stems and titles to pages, for `[[slug]]` shorthand.
 * @param pages - the pages.
 * @returns key → pages.
 */
function resolver(pages: readonly Page[]): Map<string, Page[]> {
  const byKey = new Map<string, Page[]>()
  for (const page of pages) {
    const keys = new Set([(page.path.split(sep).at(-1) ?? '').replace(/\.md$/, '').toLowerCase()])
    const title = text(page.meta, 'title')?.trim().toLowerCase()
    if (title !== undefined && title !== '') keys.add(title)
    for (const key of keys) byKey.set(key, [...byKey.get(key) ?? [], page])
  }
  return byKey
}

/**
 * Resolve a `[[target]]`: an explicit path, or a unique stem or title.
 * @param target - the text inside the brackets.
 * @param byKey - from {@link resolver}.
 * @param root - the bundle root.
 * @returns the target file, or why there is none.
 */
function resolveWikilink(target: string, byKey: ReadonlyMap<string, Page[]>, root: string): { path: string } | { missing: true } | { ambiguous: true } {
  const wanted = target.trim()
  if (wanted.includes('/') || wanted.toLowerCase().endsWith('.md')) {
    const path = resolve(root, `.${wanted.startsWith('/') ? '' : '/'}${wanted}`)
    return existsSync(path) ? { path } : { missing: true }
  }
  const hits = byKey.get(wanted.toLowerCase()) ?? []
  if (hits.length === 1 && hits[0] !== undefined) return { path: hits[0].path }
  return hits.length > 1 ? { ambiguous: true } : { missing: true }
}

/**
 * A link from one file to another, relative to the first one's folder (SPEC §6 rule 3).
 * @param from - the linking file.
 * @param to - the target.
 * @returns e.g. `../concepts/foo.md`, percent-encoded where needed.
 */
function relativeLink(from: string, to: string): string {
  return encodeURI(posix.relative(dirname(from).split(sep).join('/'), to.split(sep).join('/')))
}

/**
 * Human size of a byte count.
 * @param bytes - the size.
 * @returns e.g. `1.2 MB`.
 */
function humanSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return unit === 0 ? `${String(value)} B` : `${value.toFixed(1)} ${units[unit] ?? ''}`
}

// ─────────────────────────────────────────────────────────────── drift

/**
 * Compare each pinned source entry with its file: `blob:` with the file's git
 * blob sha (needs git), `sha256:` with the SHA-256 of its bytes (no git: for a
 * local knowledge base, a `file:` URL, or a file under `sources/`). An entry
 * may carry both. Pins match by prefix, case ignored.
 * @param root - the bundle root.
 * @param pages - the concept files; default all.
 * @returns the results, and whether `blob:` pins were skipped for lack of git.
 */
export function drift(root: string, pages: readonly string[] = conceptFiles(root)): DriftReport {
  const results: DriftResult[] = []
  let git: boolean | undefined
  let gitUnavailable = false
  for (const path of pages) {
    const source = read(path)
    if (source === undefined) continue
    for (const entry of sourceEntries(source)) {
      const blob = entry.blob?.trim() ?? ''
      const sha256 = entry.sha256?.trim().toLowerCase() ?? ''
      if (blob === '' && sha256 === '') continue
      const target = localSource(entry.resource, path, root)
      if (target === undefined) continue
      const base = { page: rel(root, path), resource: entry.resource }
      const present = existsSync(target)
      if (sha256 !== '') {
        const current = present ? fileSha256(target) : undefined
        if (!present) results.push({ ...base, kind: 'sha256', state: 'gone', pinned: sha256 })
        else if (current !== undefined) results.push({ ...base, kind: 'sha256', state: current.startsWith(sha256) ? 'ok' : 'moved', pinned: sha256, current })
      }
      if (blob === '') continue
      if (git === undefined) git = gitBlob(path) !== undefined
      if (!git) {
        gitUnavailable = true
        continue
      }
      if (!present) {
        results.push({ ...base, kind: 'blob', state: 'gone', pinned: blob })
        continue
      }
      const current = gitBlob(target)
      if (current === undefined) continue
      results.push({ ...base, kind: 'blob', state: current.startsWith(blob.toLowerCase()) ? 'ok' : 'moved', pinned: blob, current })
    }
  }
  return { results, gitUnavailable }
}

// ──────────────────────────────────────────────────────────────── lint

/** Every page of a bundle, read. */
function pagesOf(root: string): Page[] {
  return conceptFiles(root).map(path => load(root, path))
}

/** Whether a bundle sits in a team wiki hub: an AGENTS.md with a project registry in its folder or above it. */
function teamHub(root: string): boolean {
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    if (/^## Project registry\s*$/m.test(read(join(dir, 'AGENTS.md')) ?? '')) return true
    if (dirname(dir) === dir) return false
  }
}

/** Whether a page's `sources`, in any YAML form, holds an entry with a resource. */
function hasSources(meta: Readonly<Record<string, unknown>>): boolean {
  return [meta.sources].flat().some(entry => typeof entry === 'object' && entry !== null && typeof (entry as { resource?: unknown }).resource === 'string')
}

/** Secrets that are recognisable by their form: private keys, and GitHub, GitLab, AWS, Google, Slack and Anthropic or OpenAI keys. */
const SECRET_RE = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}|glpat-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{35}|xox[abprs]-[A-Za-z0-9-]{20,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,})/

/**
 * Whether a source URL names a repository file at a branch or tag, which
 * moves, instead of at a commit: `…/blob/<ref>/<path>` (GitHub, GitLab), or an
 * Azure DevOps file URL without `version=GC<commit>`.
 * @param resource - the source's URL.
 * @returns true when nothing pins it.
 */
function unpinned(resource: string): boolean {
  if (!/^https?:/i.test(resource)) return false
  const ref = /\/blob\/([^/?#]+)\/[^?#]/.exec(resource)?.[1]
  if (ref !== undefined) return !/^[0-9a-f]{7,64}$/i.test(ref)
  return /\/_git\/[^/?#]+\?(?:[^#]*&)?path=/i.test(resource) && !/[?&]version=GC[0-9a-f]{7,64}/i.test(resource)
}

/**
 * Check a page against the shared rules (rules.ts) that are not already part
 * of the general checks. A stable page nobody reviewed, a page
 * without sources and an exposed secret are errors; the rest are warnings.
 * Deprecated pages need neither a review nor sources of their own.
 * @param page - the page; not an archived one.
 * @param status - its `status`.
 * @param hasSources - whether its `sources` name anything.
 * @param inHub - whether it belongs to a team wiki.
 * @param pageOf - the page a link leads to.
 * @param root - the bundle root.
 * @returns the findings, without the page's name.
 */
function checkRules(page: Page, status: string, hasSources: boolean, inHub: boolean, pageOf: (href: string) => Page | undefined, root: string): { errors: string[], warnings: string[], infos: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const infos: string[] = []
  if (SECRET_RE.test(page.source)) errors.push('it holds what looks like a password, token or key; remove it, say where it is kept instead, and have it replaced, because git keeps the old text')
  const links = [...stripCode(page.body).matchAll(LINK_RE)].map(match => match[1] ?? '')
  if (status === 'deprecated') {
    const superseded = text(page.meta, 'superseded_by')
    const target = superseded === undefined ? undefined : resolveTarget(superseded, page.path, root)
    if (target !== undefined && !links.some(href => resolveTarget(href, page.path, root) === target)) warnings.push(`the body does not link to ${superseded ?? ''}, which replaces it; readers that skip frontmatter miss that`)
    return { errors, warnings, infos }
  }
  if (status === '') warnings.push("no 'status', which readers take as stable; write draft until a person reviews the page")
  if (!('generated' in page.meta) && keyLines(splitPage(page.source)?.block ?? [], 'generated') === undefined) warnings.push('no \'generated\'; write { by: "<tool>/<model>", at: "<date-time>" }, so readers know who wrote it and when')
  const retired = RETIRED_KEYS.filter(key => key !== 'lifecycle' && key in page.meta)
  if (status === 'draft' && retired.length > 0) warnings.push(`retired ${retired.map(key => `'${key}'`).join(' and ')}; the page's date is generated.at`)
  if (status === 'stable') {
    if (reviewState(page.source).tier !== 'human-reviewed') errors.push('stable, but no person has reviewed it since its last change; make it a draft until one does')
    else if (text(page.meta, 'stale_after') === undefined) warnings.push("reviewed, but it has no 'stale_after', so it never comes up for review again")
  }
  const entries = sourceEntries(page.source)
  if (!hasSources) errors.push('no sources; list what it rests on and cite it, or ask a person where it comes from (never invent one)')
  for (const entry of entries) {
    if (entry.blob === undefined && entry.sha256 === undefined && unpinned(entry.resource)) warnings.push(`source ${entry.resource} is at a branch, not at a commit, so nobody notices when it changes`)
    if (inHub && /^file:/i.test(entry.resource.trim())) warnings.push(`source ${entry.resource} is on one machine; cite a URL the team can open, or hand the file over under sources/`)
  }
  const uncited = entries.filter(entry => entry.id !== undefined && !page.body.includes(`[^${entry.id}]`)).map(entry => entry.id)
  if (uncited.length > 0) infos.push(`lists ${uncited.map(id => `'${id ?? ''}'`).join(', ')} in sources, but no footnote cites ${uncited.length === 1 ? 'it' : 'them'}`)
  for (const href of new Set(links)) {
    const target = pageOf(href)
    if (target === undefined || target === page || text(target.meta, 'status') !== 'deprecated') continue
    if (relative(root, target.path).split(sep)[0] === 'archive') warnings.push(`links to the archived page ${target.rel}; link what replaced it`)
    else infos.push(`links to the deprecated page ${target.rel}; link what replaced it`)
  }
  return { errors, warnings, infos }
}

/**
 * Check a bundle against its own conventions and the spec rules it must keep.
 * @param root - the bundle root.
 * @param options - `now` for staleness (ms); default the current time.
 * @returns the findings.
 */
export function lint(root: string, options: { readonly now?: number } = {}): LintReport {
  const errors: string[] = []
  const warnings: string[] = []
  const infos: string[] = []
  const now = options.now ?? Date.now()
  const tagsKnown = taxonomy(root)
  const typesKnown = typeRegistry(root)
  const propertiesKnown = propertyRegistry(root)
  const foldersKnown = folderRegistry(root)
  /** Report the properties of a page that neither OKF nor SCHEMA.md's Property registry defines. */
  const checkProperties = (page: Page, type: string, own: ReadonlySet<string> = new Set()): void => {
    const extra = propertyNames(page.source).filter(name => !OKF_PROPERTIES.has(name) && !TOOLCHAIN_PROPERTIES.has(name) && !own.has(name))
    const quoted = (names: readonly string[]): string => names.map(name => `'${name}'`).join(', ')
    const fix = 'put the facts in the body (a table, with citations), or have a person agree to the property and add it to the registry first'
    const unlisted = extra.filter(name => propertiesKnown?.has(name) !== true)
    if (unlisted.length > 0) {
      if (propertiesKnown === undefined) warnings.push(`${page.rel}: not OKF properties: ${quoted(unlisted)} (SCHEMA.md has no Property registry yet, so this is only a warning); ${fix}`)
      else errors.push(`${page.rel}: properties not in SCHEMA.md's property registry: ${quoted(unlisted)}; ${fix}`)
    }
    for (const name of extra) {
      const types = propertiesKnown?.get(name)
      if (types !== undefined && !types.has(type)) errors.push(`${page.rel}: property '${name}' is registered for ${[...types].join(', ')} pages, not '${type}'; ${fix}`)
    }
  }
  // The shared rules live in SCHEMA.md. Lint holds pages to them only where that file states them.
  const rules = rulesState(read(join(root, 'SCHEMA.md')) ?? '')
  const ruled = rules !== 'absent' && rules !== 'earlier'
  if (rules === 'behind' || rules === 'earlier') warnings.push("/SCHEMA.md: its Team rules are behind this toolchain's; when a person agrees, 'okf.js rules' brings them up to date and keeps the rest of the file")
  const inHub = teamHub(root)
  const pageAt = new Map(pagesOf(root).map(page => [page.path, page]))
  let rootPages = 0
  const pages = [...pageAt.values()]
  const files = pages.map(page => page.path)
  const concepts = pages.filter(page => page.hasFrontmatter && (text(page.meta, 'type') ?? '').trim() !== '')
  const byKey = resolver(concepts)
  const known = new Set(files)

  // Links between pages. index.md and log.md (every folder's) list every page, so
  // they count neither as a link to a page nor as citing a source file: a page is
  // reachable only when another page's body links to it.
  const inbound = new Map<string, Set<string>>()
  const outbound = new Map<string, Set<string>>()
  const cited = new Set<string>()
  const pageFile = (target: string): boolean => known.has(target) && relative(root, target) !== 'SCHEMA.md'
  const linkPages = (from: string, to: string): void => {
    if (from === to) return
    inbound.set(to, new Set([...inbound.get(to) ?? [], from]))
    if (pageFile(to)) outbound.set(from, new Set([...outbound.get(from) ?? [], to]))
  }
  for (const path of markdownFiles(root)) {
    if (RESERVED.has(path.split(sep).at(-1) ?? '')) continue
    const body = stripCode(parsePage(read(path) ?? '').body)
    for (const match of body.matchAll(LINK_RE)) {
      const target = resolveTarget(match[1] ?? '', path, root)
      if (target === undefined) continue
      linkPages(path, target)
      cited.add(target)
    }
    for (const match of body.matchAll(WIKILINK_RE)) {
      const found = resolveWikilink(match[1] ?? '', byKey, root)
      if ('path' in found) linkPages(path, found.path)
    }
  }
  for (const page of concepts) {
    for (const entry of sourceEntries(page.source)) {
      const target = resolveTarget(entry.resource, page.path, root)
      if (target === undefined) continue
      inbound.set(target, new Set([...inbound.get(target) ?? [], page.path]))
      cited.add(target)
    }
    const superseded = text(page.meta, 'superseded_by')
    const replacement = superseded === undefined ? undefined : resolveTarget(superseded, page.path, root)
    if (replacement !== undefined) linkPages(page.path, replacement)
  }

  for (const page of pages) {
    const r = page.rel
    const front = readFrontmatter(page.source)
    if (front.state === 'broken') {
      errors.push(`${r}:${String(front.line)}: the frontmatter cannot be read: ${front.why} (OKF §4)`)
      continue
    }
    const top = relative(root, page.path).split(sep)
    const archived = top[0] === 'archive'
    const isSource = top[0] === 'sources'
    if (isSource && front.state === 'absent') {
      errors.push(`${r}: Markdown under sources/; only files handed over as-is (a workbook, PDF, image) live there, and no capture is kept in git`)
      continue
    }
    if (front.state === 'absent') {
      // SPEC §3.2: not a concept, so consumers skip it.
      warnings.push(`${r}: not a concept (no frontmatter), so OKF readers skip it`)
      continue
    }
    const type = (text(page.meta, 'type') ?? '').trim()
    if (type === '') {
      warnings.push(`${r}: not a concept (no 'type' in the frontmatter), so OKF readers skip it`)
      continue
    }
    for (const finding of checkFields(front.meta, page.body, value => missingTarget(value, page.path, root))) {
      ({ error: errors, warning: warnings, info: infos })[finding.level].push(`${r}: ${finding.message}`)
    }
    if (typesKnown !== undefined && !typesKnown.has(type)) errors.push(`${r}: type '${type}' is not in SCHEMA.md's type registry; use a listed type, or have a person add it to the registry first`)
    // Pages live at the root or in a topic folder SCHEMA.md lists; sources/ and archive/ have fixed meanings.
    const folder = top.slice(0, -1).join('/')
    if (folder === '') {
      if (relative(root, page.path) !== 'SCHEMA.md') rootPages += 1
    } else if (foldersKnown !== undefined && !FIXED_DIRS.has(top[0] ?? '') && !foldersKnown.has(folder)) {
      warnings.push(`${r}: folder '${folder}/' is not in SCHEMA.md's Folders; add it there (a SCHEMA change a person reviews) or move the page with 'okf.js move'`)
    }
    const status = (text(page.meta, 'status') ?? '').trim()
    if (status !== '' && !OKF_STATUSES.has(status)) {
      errors.push(`${r}: status '${status}' is not an OKF value (draft | stable | deprecated); flag a page for review with the '${REVIEW_TAG}' tag instead`)
    }
    if ('lifecycle' in page.meta) {
      const life = (text(page.meta, 'lifecycle') ?? '').trim()
      const implied = LEGACY_LIFECYCLE_STATUS[life]
      if (implied !== undefined && status !== '' && implied !== status) errors.push(`${r}: legacy lifecycle '${life}' implies status '${implied}', found '${status}'`)
      warnings.push(`${r}: legacy 'lifecycle' key; run 'okf.js migrate' to fold it into status (+ tag ${REVIEW_TAG})`)
    }
    if (relative(root, page.path) === 'SCHEMA.md') {
      checkProperties(page, type, SCHEMA_PROPERTIES)
      continue
    }
    if (isSource || type.toLowerCase() === 'source') {
      errors.push(`${r}: a source capture page; no capture is kept in git: cite the source by URL in the citing page's sources[].resource (pinned to a commit for a repository file). 'okf.js migrate' replaces captures that carry a source_url with it`)
      continue
    }
    // Archived pages are history, never edited, so their properties stay as they are.
    if (!archived) checkProperties(page, type)
    // Saved answers live in queries/, and only they do (archived ones excepted).
    if (!archived) {
      const isQuery = type.toLowerCase() === 'query'
      const inQueries = top[0] === QUERY_DIR
      if (isQuery && !inQueries) warnings.push(`${r}: a Query page (saved answer) belongs in ${QUERY_DIR}/; move it with 'okf.js move ${relative(root, page.path).split(sep).join('/')} ${QUERY_DIR}/'`)
      if (!isQuery && inQueries) warnings.push(`${r}: only Query pages (saved answers) live in ${QUERY_DIR}/; this one is '${type}': move it to the root or a topic folder with 'okf.js move'`)
    }
    for (const field of ['title', 'description']) {
      if (text(page.meta, field) === undefined) warnings.push(`${r}: missing '${field}'`)
    }
    if (text(page.meta, 'review_after') !== undefined) warnings.push(`${r}: legacy 'review_after'; OKF names this field 'stale_after'`)
    const superseded = text(page.meta, 'superseded_by')
    if (status === 'deprecated' && !archived && superseded === undefined && !/^##\s*Deprecation\s*$/m.test(page.body)) {
      errors.push(`${r}: deprecated without superseded_by or a '## Deprecation' section`)
    }
    if (superseded !== undefined && status !== 'deprecated') warnings.push(`${r}: superseded_by means something only with status: deprecated`)
    if (archived && status !== '' && status !== 'deprecated') warnings.push(`${r}: under /archive/ but status is '${status}'; archived pages are 'deprecated'`)
    if (ruled && !archived) {
      const found = checkRules(page, status, hasSources(front.meta), inHub, (href) => {
        const target = resolveTarget(href, page.path, root)
        return target === undefined ? undefined : pageAt.get(target)
      }, root)
      errors.push(...found.errors.map(message => `${r}: ${message}`))
      warnings.push(...found.warnings.map(message => `${r}: ${message}`))
      infos.push(...found.infos.map(message => `${r}: ${message}`))
    }
    const tags = list(page.meta, 'tags')
    const fresh = freshness(text(page.meta, 'stale_after'), now)
    if (fresh === 'stale' && (status === '' || status === 'stable') && !tags.includes(REVIEW_TAG)) {
      warnings.push(`${r}: review overdue since ${text(page.meta, 'stale_after') ?? ''}; re-verify it, or tag it ${REVIEW_TAG} if that cannot be done now`)
    }

    // sources: unique ids, files that exist, pins
    const entries = sourceEntries(page.source)
    const ids = new Set<string>()
    for (const entry of entries) {
      const target = resolveTarget(entry.resource, page.path, root)
      if (target !== undefined && entry.blob === undefined && entry.sha256 === undefined && !existsSync(target) && !/\s/.test(entry.resource)) warnings.push(`${r}: source file ${entry.resource} does not exist`)
      // A file outside git's reach (a file: URL) or kept as-is under sources/ is pinned by the hash of its bytes.
      if (entry.sha256 === undefined || entry.sha256 === '') {
        if (/^file:/i.test(entry.resource.trim())) warnings.push(`${r}: local source ${entry.resource} has no sha256; pin it ('okf.js drift --sha256 <file>') so drift notices when the file changes`)
        else if (target !== undefined && inside(target, join(root, 'sources')) && !target.endsWith('.md') && existsSync(target)) warnings.push(`${r}: source file ${entry.resource} has no sha256; pin it ('okf.js drift --sha256 <file>') so drift notices when it is replaced`)
      }
      if (entry.id !== undefined) {
        if (ids.has(entry.id)) errors.push(`${r}: duplicate source id '${entry.id}'`)
        ids.add(entry.id)
      }
    }
    // Per-claim attribution is a footnote whose label is a source id (SPEC §5.1).
    const prose = stripCode(page.body)
    for (const label of new Set([...prose.matchAll(FOOTNOTE_RE)].map(match => match[1] ?? ''))) {
      if (!ids.has(label)) warnings.push(`${r}: footnote [^${label}] has no sources entry with that id`)
    }
    const bare = [...ids].filter(id => new RegExp(`(?<![!^\\]])\\[${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\](?![(:[])`).test(prose))
    if (bare.length > 0) infos.push(`${r}: cites ${bare.map(id => `[${id}]`).join(', ')} inline; OKF v0.3 cites with footnotes ([^id]), which 'okf.js migrate' converts`)
    if (/^#+\s*Citations\s*$/m.test(page.body)) warnings.push(`${r}: '# Citations' section; cite with [^source-id] footnotes and the 'sources' frontmatter instead`)

    if (tagsKnown !== undefined) {
      for (const tag of tags) if (!tagsKnown.has(tag)) warnings.push(`${r}: tag '${tag}' is not in SCHEMA.md's tag taxonomy`)
    }

    // links (no minimum: a page only has to be reachable, see the orphan check below)
    for (const href of new Set([...prose.matchAll(LINK_RE)].map(match => match[1] ?? ''))) {
      if (missingTarget(href, page.path, root)) warnings.push(`${r}: link to ${href}, which does not exist in the bundle`)
    }

    for (const match of prose.matchAll(WIKILINK_RE)) {
      const found = resolveWikilink(match[1] ?? '', byKey, root)
      if ('ambiguous' in found) warnings.push(`${r}: ambiguous wiki-link [[${match[1] ?? ''}]] matches several pages; use [[/path.md|text]]`)
      else if ('missing' in found) infos.push(`${r}: unresolved wiki-link [[${match[1] ?? ''}]] (target not yet written)`)
      else warnings.push(`${r}: unexpanded wiki-link [[${match[1] ?? ''}]]; run 'okf.js links' (OKF readers do not follow [[…]])`)
    }

    // Archived pages are kept for history only; nothing has to reach them or lead on from them.
    // Saved answers (Query pages) are found through queries/index.md, so no page has to link to them.
    if (!archived) {
      if (!inbound.has(page.path) && type.toLowerCase() !== 'query') warnings.push(`${r}: orphan: no other page links to it (index.md and log.md do not count); link it from a related page`)
      if (!outbound.has(page.path)) infos.push(`${r}: dead end: it links to no other page; link the pages a reader goes to next`)
    }
  }

  // Source files kept as-is: cited, dated, and small enough for git.
  for (const path of sourceFiles(root)) {
    const r = rel(root, path)
    const size = statSync(path).size
    if (size > SOURCE_FILE_MAX_BYTES) errors.push(`${r}: ${humanSize(size)}, over the 100 MB a git host accepts; keep it at its own home and cite its URL instead`)
    else if (size > SOURCE_FILE_WARN_BYTES) warnings.push(`${r}: ${humanSize(size)}, large for git; prefer citing the file's own URL`)
    if (!cited.has(path)) warnings.push(`${r}: source file no page cites; add it to a page's sources, or remove it`)
    if (!/^\d{4}-\d{2}-\d{2}-/.test(path.split(sep).at(-1) ?? '')) infos.push(`${r}: source file name lacks the YYYY-MM-DD- prefix`)
  }

  for (const result of drift(root, concepts.map(page => page.path)).results) {
    const pin = result.kind === 'sha256' ? `sha256 ${result.pinned.slice(0, 12)}` : result.pinned
    if (result.state === 'moved') warnings.push(`${result.page}: pinned source ${result.resource} changed since ${pin}; run 'okf.js drift' and re-verify`)
    else if (result.state === 'gone') warnings.push(`${result.page}: pinned source ${result.resource} ${/^file:/i.test(result.resource) ? 'is not on this machine' : 'no longer exists'}`)
  }

  // Reserved files (SPEC §8, §9).
  for (const path of markdownFiles(root)) {
    const name = path.split(sep).at(-1) ?? ''
    if (name === 'index.md' && dirname(path) !== resolve(root) && opensFrontmatter(read(path) ?? '')) errors.push(`${rel(root, path)}: an index.md below the bundle root has no frontmatter (OKF §8)`)
    if (name === 'log.md') {
      const source = read(path) ?? ''
      if (opensFrontmatter(source)) errors.push(`${rel(root, path)}: log.md has no frontmatter (OKF §9)`)
      const dates = [...source.matchAll(/^##\s+(.+?)\s*$/gm)].map(match => match[1] ?? '')
      for (const heading of dates) if (!/^\d{4}-\d{2}-\d{2}$/.test(heading)) errors.push(`${rel(root, path)}: log heading '## ${heading}' is not YYYY-MM-DD (OKF §9)`)
      const sorted = [...dates].sort().reverse()
      if (dates.join() !== sorted.join()) warnings.push(`${rel(root, path)}: log.md puts the newest date first`)
    }
  }
  if (rootPages > FLAT_PAGE_LIMIT) {
    infos.push(`${String(rootPages)} pages at the bundle root; propose topic folders (for a code project, one per main module) in SCHEMA.md's Folders, or use the ones listed there, and move pages with 'okf.js move'`)
  }
  const index = read(join(root, 'index.md'))
  if (index === undefined) warnings.push('/index.md: missing; run \'okf.js index\'')
  else {
    const front = readFrontmatter(index)
    if (front.state === 'broken') errors.push(`/index.md:${String(front.line)}: the frontmatter cannot be read: ${front.why} (OKF §4)`)
    else if (text(parsePage(index).meta, 'okf_version') !== OKF_VERSION) warnings.push(`/index.md: okf_version is not "${OKF_VERSION}"; run 'okf.js migrate'`)
    if (front.state === 'ok') {
      for (const finding of checkRootIndex(front.meta, value => missingTarget(value, join(root, 'index.md'), root))) warnings.push(`/index.md: ${finding.message}`)
    }
  }

  return { errors, warnings, infos, concepts: concepts.length }
}

// ─────────────────────────────────────────────────────────────── index

/**
 * A folder name as a heading: `team-wiki` → `Team Wiki`.
 * @param segment - the folder name.
 * @returns the title.
 */
function folderTitle(segment: string): string {
  return segment.split(/[-_\s]+/).filter(Boolean).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || segment
}

/**
 * Regenerate the bundle's index files from the tree and the frontmatter.
 *
 * Every index lists only its own folder (SPEC §8, progressive disclosure):
 * the pages and kept-as-is files in it, then its subfolders, each linked to
 * its own `index.md`. The root `index.md` keeps its frontmatter (SPEC §8.1),
 * with `okf_version` set to the current version; `title` and `description`
 * are filled in only when given and absent. Every other folder that holds
 * pages or files (`sources/` and `archive/` included) gets an `index.md`
 * without frontmatter.
 * @param root - the bundle root.
 * @param meta - bundle metadata to add when the index has none.
 * @returns how many entries the root index lists (pages and folders).
 */
export function writeIndex(root: string, meta: { readonly title?: string, readonly description?: string } = {}): number {
  const pages = conceptFiles(root).map(path => load(root, path)).filter(page => page.hasFrontmatter && (text(page.meta, 'type') ?? '') !== '')
  const described = folderRegistry(root) ?? new Map<string, string>()
  const relOf = (path: string): string => relative(root, path).split(sep).join('/')
  const entry = (page: Page, fromDir: string): string => {
    const path = relOf(page.path)
    const title = (text(page.meta, 'title') ?? path.split('/').at(-1)?.replace(/\.md$/, '') ?? '').replace(/[[\]]/g, '')
    const description = (text(page.meta, 'description') ?? '').trim()
    const status = (text(page.meta, 'status') ?? '').trim()
    const badge = path.startsWith('archive/') ? ' *(archived)*' : status === 'deprecated' ? ' *(deprecated)*' : (status === 'stable' || status === '') && list(page.meta, 'tags').includes(REVIEW_TAG) ? ' *(needs review)*' : status === 'draft' ? ' *(draft)*' : ''
    return `* [${title}](${encodeURI(posix.relative(fromDir === '' ? '.' : fromDir, path))}) - ${description}${badge}`
  }
  const folderEntry = (folder: string, fromDir: string): string => {
    const link = `${posix.relative(fromDir === '' ? '.' : fromDir, folder)}/`
    return `* [${folderTitle(folder.split('/').at(-1) ?? folder)}](${encodeURI(link)}) - ${described.get(folder) ?? FIXED_DIR_DESCRIPTIONS[folder] ?? `the pages under ${folder}/`}`
  }
  const dirOf = (page: Page): string => posix.dirname(relOf(page.path)).replace(/^\.$/, '')

  // Every folder that holds pages or files, with its ancestors.
  const dirs = new Set<string>()
  const addDirs = (dir: string): void => {
    const parts = dir.split('/').filter(Boolean)
    for (let depth = 1; depth <= parts.length; depth += 1) dirs.add(parts.slice(0, depth).join('/'))
  }
  for (const page of pages) addDirs(dirOf(page))
  // Source files kept as-is, titled by the first page that cites them; listed in their folder's index.
  const titles = new Map<string, string>()
  for (const page of pages) {
    for (const source of sourceEntries(page.source)) {
      const target = resolveTarget(source.resource, page.path, root)
      if (target !== undefined && source.title !== undefined && !titles.has(target)) titles.set(target, source.title)
    }
  }
  const files = sourceFiles(root).map(path => ({ path, dir: posix.dirname(relOf(path)).replace(/^\.$/, '') }))
  for (const file of files) addDirs(file.dir)
  const fileEntry = (path: string, fromDir: string): string => {
    const name = path.split(sep).at(-1) ?? ''
    const kind = name.includes('.') ? (name.split('.').at(-1) ?? '').toUpperCase() : 'binary'
    return `* [${titles.get(path) ?? name}](${encodeURI(posix.relative(fromDir === '' ? '.' : fromDir, relOf(path)))}) - ${kind} file, ${humanSize(statSync(path).size)}, kept as-is`
  }
  /** One folder's listing: its own pages and files, then its subfolders (SPEC §8: progressive disclosure). */
  const listing = (dir: string): { entries: string[], subs: string[] } => ({
    entries: [
      ...pages.filter(page => dirOf(page) === dir).map(page => entry(page, dir)).sort(),
      ...files.filter(file => file.dir === dir).map(file => fileEntry(file.path, dir)).sort(),
    ],
    subs: [...dirs].filter(other => posix.dirname(other).replace(/^\.$/, '') === dir)
      .sort((x, y) => Number(SECTION_LAST.includes(x)) - Number(SECTION_LAST.includes(y)) || x.localeCompare(y))
      .map(other => folderEntry(other, dir)),
  })

  // The root index: the pages at the root, then the folders, each with its own index.md.
  const indexPath = join(root, 'index.md')
  const existing = splitPage(read(indexPath) ?? '')
  const block = existing?.block ?? []
  const values: Record<string, string[]> = { okf_version: [`okf_version: "${OKF_VERSION}"`] }
  if (meta.title !== undefined && keyLines(block, 'title') === undefined) values.title = [`title: ${JSON.stringify(meta.title)}`]
  if (meta.description !== undefined && keyLines(block, 'description') === undefined) values.description = [`description: ${JSON.stringify(meta.description)}`]
  const front = setKeys(block, values)
  const top = listing('')
  const lines = ['# Bundle Index', '', ...top.entries]
  if (top.subs.length > 0) lines.push(...top.entries.length > 0 ? [''] : [], '# Folders', '', ...top.subs)
  write(indexPath, joinPage({ block: front, body: `\n${lines.join('\n')}\n`, eol: '\n' }))
  const total = top.entries.length + top.subs.length

  // Each folder's index.md, without frontmatter (SPEC §8).
  for (const dir of dirs) {
    const own = listing(dir)
    const body = [`# ${folderTitle(dir.split('/').at(-1) ?? dir)}`, '', ...own.entries.length > 0 ? own.entries : ['*(nothing directly in this folder)*']]
    if (own.subs.length > 0) body.push('', '# Folders', '', ...own.subs)
    const path = join(root, ...dir.split('/'), 'index.md')
    const next = `${body.join('\n')}\n`
    if (read(path) !== next) write(path, next)
  }
  return total
}

// ─────────────────────────────────────────────────────────────── move

/**
 * Move a page (or a source file) within the bundle and repoint everything
 * that refers to it: Markdown links in every file, and the path fields
 * (`sources[].resource`, `superseded_by`, `supersedes`) of every page. The
 * moved page's own relative links and path fields are rewritten for its new
 * folder. Index files are not regenerated; run {@link writeIndex} after.
 * @param root - the bundle root.
 * @param from - the file, bundle-relative (`/a.md` or `a.md`).
 * @param to - where it goes, bundle-relative; a path ending in `/` keeps the file name.
 * @returns the new path and how many files were rewritten.
 */
export function movePage(root: string, from: string, to: string): { to: string, rewritten: number } {
  const source = resolve(root, `.${from.startsWith('/') ? '' : '/'}${from}`)
  let target = resolve(root, `.${to.startsWith('/') ? '' : '/'}${to}`)
  if (to.endsWith('/')) target = join(target, source.split(sep).at(-1) ?? '')
  if (!inside(source, root) || !inside(target, root)) throw new Error('both paths must be inside the bundle')
  if (!existsSync(source)) throw new Error(`${rel(root, source)} does not exist`)
  if (existsSync(target)) throw new Error(`${rel(root, target)} already exists`)
  const name = target.split(sep).at(-1) ?? ''
  if (RESERVED.has(name) || RESERVED.has(source.split(sep).at(-1) ?? '')) throw new Error('index.md and log.md are not moved')
  const PATH_FIELD_RE = /^(\s*(?:-\s+)?(?:resource|superseded_by|supersedes):\s*)(["']?)([^"'\s#][^"'\s]*)\2\s*$/
  /** Rewrite one file's references; `was` is where the file itself lived when its relative links were written. */
  const rewrite = (file: string, was: string, now: string): boolean => {
    const before = read(file) ?? ''
    const repoint = (value: string): string | undefined => {
      if (SCHEME_RE.test(value) || value.startsWith('//') || value.startsWith('#')) return undefined
      const [path = '', anchor] = value.split('#', 2)
      const resolved = resolveTarget(path, was, root)
      if (resolved === undefined) return undefined
      const dest = resolved === source ? target : resolved
      if (dest === resolved && was === now) return undefined
      if (path.startsWith('/')) return dest === resolved ? undefined : `/${encodeURI(relative(root, dest).split(sep).join('/'))}${anchor === undefined ? '' : `#${anchor}`}`
      return `${relativeLink(now, dest)}${anchor === undefined ? '' : `#${anchor}`}`
    }
    const page = splitPage(before)
    const front = page === undefined ? undefined : page.block.map((line) => {
      const match = PATH_FIELD_RE.exec(line)
      if (match === null) return line
      const next = repoint(match[3] ?? '')
      return next === undefined ? line : `${match[1] ?? ''}${match[2] ?? ''}${next}${match[2] ?? ''}`
    })
    const body = page === undefined ? before : page.body
    const spans = codeSpans(body)
    const relinked = body.replace(LINK_RE, (whole: string, href: string, offset: number) => {
      if (inCode(spans, offset)) return whole
      const next = repoint(href)
      return next === undefined ? whole : whole.replace(href, next)
    })
    const after = page === undefined || front === undefined ? relinked : joinPage({ ...page, block: front, body: relinked })
    if (after === before) return false
    write(file, after)
    return true
  }
  mkdirSync(dirname(target), { recursive: true })
  renameSync(source, target)
  let rewritten = 0
  for (const file of markdownFiles(root)) {
    if (file === target ? rewrite(file, source, target) : rewrite(file, file, file)) rewritten += 1
  }
  return { to: rel(root, target), rewritten }
}

// ─────────────────────────────────────────────────────────────── links

/**
 * Expand `[[slug]]` / `[[slug|text]]` into file-relative markdown links, in
 * place. Ambiguous and not-yet-written targets stay as written.
 * @param root - the bundle root.
 * @returns how many links were expanded, in how many files, and what was left.
 */
export function expandLinks(root: string): { expanded: number, files: number, ambiguous: number, missing: number } {
  const pages = conceptFiles(root).map(path => load(root, path))
  const byKey = resolver(pages.filter(page => page.hasFrontmatter))
  const titleOf = new Map(pages.map(page => [page.path, (text(page.meta, 'title') ?? (page.path.split(sep).at(-1) ?? '').replace(/\.md$/, '')).trim()]))
  let expanded = 0
  let files = 0
  let ambiguous = 0
  let missing = 0
  for (const page of pages) {
    const spans = codeSpans(page.source)
    let count = 0
    const next = page.source.replace(WIKILINK_RE, (whole: string, target: string, label: string | undefined, offset: number) => {
      if (inCode(spans, offset)) return whole
      const found = resolveWikilink(target, byKey, root)
      if ('ambiguous' in found) {
        ambiguous += 1
        return whole
      }
      if ('missing' in found) {
        missing += 1
        return whole
      }
      count += 1
      return `[${(label ?? titleOf.get(found.path) ?? target).trim()}](${relativeLink(page.path, found.path)})`
    })
    if (count > 0) {
      write(page.path, next)
      files += 1
      expanded += count
    }
  }
  return { expanded, files, ambiguous, missing }
}

// ───────────────────────────────────────────────────────────────── log

/**
 * Today as `YYYY-MM-DD`, local time.
 * @returns the date.
 */
export function localDate(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * Add an entry to `log.md` under today's heading, newest date first.
 * @param root - the bundle root.
 * @param message - the entry, e.g. `**Update**: [Refunds](concepts/refunds.md) — new policy`.
 * @param date - the heading date; default today.
 * @returns how many entries the log holds.
 */
export function appendLog(root: string, message: string, date: string = localDate()): number {
  const path = join(root, 'log.md')
  const source = read(path) ?? '# Bundle Update Log\n'
  const entry = `* ${message.trim()}`
  const heading = `## ${date}`
  const lines = source.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n')
  const at = lines.findIndex(line => line.trim() === heading)
  if (at >= 0) {
    lines.splice(at + 1, 0, entry)
  } else {
    const h1 = lines.findIndex(line => line.startsWith('# '))
    const firstDate = lines.findIndex(line => line.startsWith('## '))
    const insert = firstDate >= 0 ? firstDate : h1 + 1
    lines.splice(insert, 0, ...(insert > 0 && lines[insert - 1]?.trim() !== '' ? [''] : []), heading, entry, ...(firstDate >= 0 ? [''] : []))
  }
  const out = `${lines.join('\n')}\n`
  write(path, out)
  return out.split('\n').filter(line => /^[*-]\s/.test(line)).length
}

// ───────────────────────────────────────────────────────────── migrate

/**
 * Fold a legacy `lifecycle` key into `status` (+ the review tag).
 * @param block - the frontmatter lines.
 * @returns the new lines and what changed.
 */
function foldLifecycle(block: readonly string[]): { block: string[], notes: string[] } {
  const own = keyLines(block, 'lifecycle')
  if (own === undefined) return { block: [...block], notes: [] }
  const life = (own[0] ?? '').replace(/^lifecycle\s*:/, '').replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2')
  const notes = [`lifecycle ${life || '(empty)'} dropped`]
  let next = dropKeys(block, ['lifecycle'])
  const want = LEGACY_LIFECYCLE_STATUS[life]
  const status = (keyLines(next, 'status')?.[0] ?? '').replace(/^status\s*:/, '').replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2')
  if (want !== undefined && status !== want) {
    next = setKeys(next, { status: [`status: ${want}`] })
    notes.push(status === '' ? `status: ${want} added` : `status ${status} -> ${want}`)
  }
  if (life === 'needs_review') {
    const tags = tagLines(next)
    if (!tags.includes(REVIEW_TAG)) next = setKeys(next, { tags: [`tags: [${[...tags, REVIEW_TAG].join(', ')}]`] })
    notes.push(`tag ${REVIEW_TAG}`)
  }
  return { block: next, notes }
}

/**
 * The tags of a frontmatter block, a scalar read as one tag.
 * @param block - the frontmatter lines.
 * @returns the tags.
 */
function tagLines(block: readonly string[]): string[] {
  const own = keyLines(block, 'tags')
  if (own === undefined) return []
  const head = (own[0] ?? '').replace(/^tags\s*:/, '').replace(/\s+#.*$/, '').trim()
  const unquote = (value: string): string => value.trim().replace(/^(['"])(.*)\1$/, '$2')
  if (head.startsWith('[')) return head.replace(/^\[|\]$/g, '').split(',').map(unquote).filter(Boolean)
  if (head !== '') return [unquote(head)]
  return own.slice(1).flatMap(line => /^\s*-\s*(.+)$/.exec(line)?.[1] ?? []).map(unquote).filter(Boolean)
}

/**
 * Migrate one page's text to OKF v0.3. Edits the frontmatter as text, so
 * every other key, comment and the key order survive.
 * @param source - the page.
 * @param path - its absolute path.
 * @param root - the bundle root.
 * @returns the new text and what changed (empty when nothing did).
 */
export function migratePage(source: string, path: string, root: string): { text: string, notes: string[] } {
  const page = splitPage(source)
  if (page === undefined) return { text: source, notes: [] }
  const folded = foldLifecycle(page.block)
  let block = folded.block
  const notes = [...folded.notes]

  // A scalar `tags` value: a comma-separated string becomes a list (SPEC §11.2 reads it as one tag).
  const tagHead = (keyLines(block, 'tags')?.[0] ?? '').replace(/^tags\s*:/, '').replace(/\s+#.*$/, '').trim()
  if (tagHead !== '' && !tagHead.startsWith('[')) {
    const items = tagHead.replace(/^(['"])(.*)\1$/, '$2').split(',').map(item => item.trim()).filter(Boolean)
    block = setKeys(block, { tags: [`tags: [${items.join(', ')}]`] })
    notes.push('tags written as a list')
  }

  // Path fields written from the bundle root without a leading `/` (v0.2 examples) now
  // resolve from the file's folder (SPEC §6.2): add the `/` where only the root form resolves.
  block = block.map((line) => {
    const match = /^(\s*(?:-\s+)?(?:resource|superseded_by|computation)\s*:\s*)(['"]?)([^'"#\s][^'"#]*?)\2(\s*(?:#.*)?)$/.exec(line)
    if (match === null) return line
    const value = match[3] ?? ''
    if (value.startsWith('/') || value.startsWith('.') || SCHEME_RE.test(value) || /\s/.test(value)) return line
    const local = resolveTarget(value, path, root)
    const fromRoot = resolveTarget(`/${value}`, path, root)
    if (local === undefined || fromRoot === undefined || existsSync(local) || !existsSync(fromRoot)) return line
    notes.push(`${value} -> /${value}`)
    return `${match[1] ?? ''}${match[2] ?? ''}/${value}${match[2] ?? ''}${match[4] ?? ''}`
  })

  // Inline citations `[id]` of a source id become footnotes `[^id]` (SPEC §5.1).
  let body = page.body
  const entries = sourceEntries(joinPage({ ...page, block }))
  const spans = codeSpans(body)
  const converted = new Set<string>()
  for (const entry of entries) {
    if (entry.id === undefined) continue
    const id = entry.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    body = body.replace(new RegExp(`(?<![!^\\]\\w])\\[${id}\\](?![(:[])`, 'g'), (whole: string, offset: number) => {
      if (inCode(spans, offset)) return whole
      converted.add(entry.id ?? '')
      return `[^${entry.id ?? ''}]`
    })
  }
  if (converted.size > 0) {
    const missing = entries.filter(entry => entry.id !== undefined && converted.has(entry.id) && !new RegExp(`^\\[\\^${entry.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]:`, 'm').test(body))
    if (missing.length > 0) body = `${body.replace(/\s*$/, '')}\n\n${missing.map(entry => `[^${entry.id ?? ''}]: ${entry.title ?? entry.resource}`).join('\n')}\n`
    notes.push(`citations as footnotes: ${[...converted].join(', ')}`)
  }
  if (notes.length === 0) return { text: source, notes }
  return { text: joinPage({ ...page, block, body }), notes }
}

/**
 * Migrate a bundle to OKF v0.3: every page (captures under `sources/` are
 * immutable and left alone), `log.md` files without frontmatter, and the root
 * `index.md` declaring `okf_version: "0.3"`.
 * @param root - the bundle root.
 * @param options - `dryRun` lists the changes without writing.
 * @returns the changed files and what changed in each.
 */
export function migrateBundle(root: string, options: { readonly dryRun?: boolean } = {}): Array<{ path: string, notes: string[] }> {
  const changed: Array<{ path: string, notes: string[] }> = retireCaptures(root, options)
  for (const path of conceptFiles(root)) {
    if (inside(path, join(root, 'sources'))) continue
    if (!existsSync(path)) continue
    const source = read(path)
    if (source === undefined) continue
    const out = migratePage(source, path, root)
    if (out.notes.length === 0) continue
    changed.push({ path: rel(root, path), notes: out.notes })
    if (options.dryRun !== true) write(path, out.text)
  }
  for (const path of markdownFiles(root).filter(file => file.endsWith(`${sep}log.md`))) {
    const source = read(path) ?? ''
    const page = splitPage(source)
    if (page === undefined) continue
    changed.push({ path: rel(root, path), notes: ['frontmatter removed (OKF §9)'] })
    if (options.dryRun !== true) write(path, page.body.replace(/^\s+/, ''))
  }
  const index = read(join(root, 'index.md'))
  const outdated = index === undefined || text(parsePage(index).meta, 'okf_version') !== OKF_VERSION
  if (outdated) changed.push({ path: '/index.md', notes: [`okf_version "${OKF_VERSION}"`] })
  if ((outdated || changed.length > 0) && options.dryRun !== true) writeIndex(root)
  return changed
}

// ──────────────────────────────────────────────────────────────── init

/**
 * The starter SCHEMA.md: the bundle's own conventions, layered on the OKF
 * v0.3 spec and the okf-generate skill.
 * @param name - the knowledge base's display name.
 * @returns the text.
 */
export function schemaSeed(name: string): string {
  return `---
type: Schema
title: ${JSON.stringify(`${name} — Schema & Conventions`)}
description: Conventions for this OKF bundle — page types, folders, tags and team rules, layered on the OKF v0.3 spec.
status: stable
---

# ${name} — Schema & Conventions

Pages follow [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)
as the \`okf-generate\` skill writes them. **Read this whole file before you write or
change a page:** what the wiki covers, the page types, properties, folders and tags it
allows, and the rules for writing, citing, reviewing and retiring pages.

# Domain

*(one paragraph: what this knowledge base covers, for whom, and which sources it draws on)*

# Type registry

| type | meaning |
|------|---------|
| \`Concept\` | An idea, definition, method, or explanation |
| \`Entity\` | A concrete nameable thing (person, org, system, dataset, tool) |
| \`Comparison\` | Structured X-vs-Y: options set side by side, each of them valid |
| \`Query\` | A saved answer to a real question (see *Saved answers* below) |
| \`Conflict\` | Contradictory claims about the same fact (sources or pages that disagree): what each says, the evidence, and how it was settled or that it is still open. To weigh options, use Comparison |
| \`Schema\` | This file only |

# Property registry

The frontmatter properties a page may carry besides the ones OKF v0.3 defines
(\`type\`, \`title\`, \`description\`, \`resource\`, \`tags\`, \`status\`, \`sources\`,
\`generated\`, \`verified\`, \`stale_after\`, \`superseded_by\` …), which need no row.

| property | types | meaning |
|----------|-------|---------|

*(none yet: pages use OKF's own properties only)*

<!-- one row per property; types is \`any\` or the page types it is for, e.g.
| \`owner_team\` | \`Entity\` | The team that runs the system |
-->

# Folders

The topic folders that may hold pages, besides the bundle root and the fixed
\`queries/\`, \`archive/\` and \`sources/\`.

*(none yet: every page is at the bundle root)*

<!-- one line per folder, e.g.
- \`payments/\` — taking and refunding payments
-->

# Tag taxonomy

- \`unverified\` — claims not yet checked against a second source
- \`contested\` — sources actively disagree
- \`needs-review\` — a stable page to re-check (contradiction found, source changed)

${sharedRules()}

# Project rules

*(none yet)*

<!-- rules for this wiki only; they add to the Team rules above -->
`
}

/**
 * Bring the shared rules in a bundle's SCHEMA.md up to date ({@link updateRules}).
 * @param root - the bundle root.
 * @returns what happened, or undefined when there is no SCHEMA.md.
 */
export function refreshRules(root: string): Omit<ReturnType<typeof updateRules>, 'text'> | undefined {
  const path = join(root, 'SCHEMA.md')
  const before = read(path)
  if (before === undefined) return undefined
  const { text: after, state, kept } = updateRules(before)
  if (after !== before) write(path, after)
  return { state, kept }
}

/**
 * Replace source capture pages ({@link capturePages}) by the URL they were
 * captured from: every link and path field (`sources[].resource`,
 * `superseded_by`, `supersedes`) that points at a capture gets its
 * `source_url` (or `resource`), and the capture is deleted. A capture with
 * no URL is deleted when nothing cites it, else kept and reported.
 * @param root - the bundle root.
 * @param options - `dryRun` reports without writing.
 * @returns what changed (or would).
 */
export function retireCaptures(root: string, options: { readonly dryRun?: boolean } = {}): Array<{ path: string, notes: string[] }> {
  const changed: Array<{ path: string, notes: string[] }> = []
  const urls = new Map<string, string | undefined>()
  for (const path of capturePages(root)) {
    const meta = parsePage(read(path) ?? '').meta
    const url = text(meta, 'source_url') ?? text(meta, 'resource')
    urls.set(path, url === undefined || url.trim() === '' ? undefined : url.trim())
  }
  if (urls.size === 0) return changed
  const cited = new Set<string>()
  const PATH_FIELD_RE = /^(\s*(?:-\s+)?(?:resource|superseded_by|supersedes):\s*)(["']?)([^"'\s#][^"'\s]*)\2\s*$/
  for (const file of markdownFiles(root)) {
    if (urls.has(file)) continue
    const before = read(file) ?? ''
    const swap = (value: string): string | undefined => {
      const target = resolveTarget(value.split('#')[0] ?? '', file, root)
      if (target === undefined || !urls.has(target)) return undefined
      cited.add(target)
      return urls.get(target)
    }
    const page = splitPage(before)
    const front = page?.block.map((line) => {
      const match = PATH_FIELD_RE.exec(line)
      const next = match === null ? undefined : swap(match[3] ?? '')
      return match === null || next === undefined ? line : `${match[1] ?? ''}${JSON.stringify(next)}`
    })
    const body = page === undefined ? before : page.body
    const spans = codeSpans(body)
    const relinked = body.replace(LINK_RE, (whole: string, href: string, offset: number) => {
      if (inCode(spans, offset)) return whole
      const next = swap(href)
      return next === undefined || /\s/.test(next) ? whole : whole.replace(href, next)
    })
    const after = page === undefined || front === undefined ? relinked : joinPage({ ...page, block: front, body: relinked })
    if (after === before) continue
    changed.push({ path: rel(root, file), notes: ['cites the original source instead of a capture page'] })
    if (options.dryRun !== true) write(file, after)
  }
  for (const [path, url] of urls) {
    if (url === undefined && cited.has(path)) {
      changed.push({ path: rel(root, path), notes: ['capture kept: it names no source_url, and a page cites it; cite the original source instead, then delete it'] })
      continue
    }
    changed.push({ path: rel(root, path), notes: [url === undefined ? 'capture deleted (nothing cites it)' : `capture deleted; citations now point at ${url}`] })
    if (options.dryRun !== true) rmSync(path, { force: true })
  }
  // A sources/ folder left with nothing but its index goes too.
  const base = join(root, 'sources')
  if (options.dryRun !== true && existsSync(base) && readdirSync(base).every(name => name === 'index.md')) rmSync(base, { recursive: true, force: true })
  return changed
}

/**
 * Lay out a new bundle: the folders, SCHEMA.md and log.md when missing, and
 * the root index.md with bundle metadata (SPEC §8.1).
 * @param root - the bundle root (made when missing).
 * @param options - the display name, a one-sentence description, and today.
 * @returns the files and folders made.
 */
export function initBundle(root: string, options: { readonly name: string, readonly description?: string, readonly date?: string }): string[] {
  const date = options.date ?? localDate()
  const made: string[] = []
  mkdirSync(root, { recursive: true })
  for (const dir of BUNDLE_DIRS) {
    if (!existsSync(join(root, dir))) {
      mkdirSync(join(root, dir), { recursive: true })
      made.push(`${dir}/`)
    }
  }
  if (!existsSync(join(root, 'SCHEMA.md'))) {
    write(join(root, 'SCHEMA.md'), schemaSeed(options.name))
    made.push('SCHEMA.md')
  }
  if (!existsSync(join(root, 'log.md'))) {
    write(join(root, 'log.md'), `# Bundle Update Log\n\n## ${date}\n* **Initialization**: Bundle skeleton created by \`okf.js init\`.\n`)
    made.push('log.md')
  }
  const fresh = !existsSync(join(root, 'index.md'))
  writeIndex(root, { title: options.name, ...options.description === undefined ? {} : { description: options.description } })
  if (fresh) made.push('index.md')
  return made
}

/**
 * Format lint findings the way the CLI prints them.
 * @param report - the findings.
 * @returns the lines, ending with a count.
 */
export function formatLint(report: Pick<LintReport, 'errors' | 'warnings' | 'infos' | 'concepts'>): string {
  const lines = [
    ...report.errors.map(line => `ERROR: ${line}`),
    ...report.warnings.map(line => `WARN: ${line}`),
    ...report.infos.map(line => `INFO: ${line}`),
  ]
  lines.push('', `lint: ${String(report.errors.length)} error(s), ${String(report.warnings.length)} warning(s), ${String(report.infos.length)} info(s) across ${String(report.concepts)} concept file(s)`)
  return lines.join('\n')
}

/**
 * Find a bundle under a folder: the folder itself when it holds SCHEMA.md,
 * else its one top-level folder that does.
 * @param dir - the folder.
 * @returns the bundle root, or undefined (none, or several).
 */
export function detectBundle(dir: string): string | undefined {
  if (existsSync(join(dir, 'SCHEMA.md'))) return dir
  let found: string[] = []
  try {
    found = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !ROOT_TOOL_DIRS.has(entry.name) && existsSync(join(dir, entry.name, 'SCHEMA.md'))).map(entry => join(dir, entry.name))
  } catch {
    return undefined
  }
  return found.length === 1 ? found[0] : undefined
}
