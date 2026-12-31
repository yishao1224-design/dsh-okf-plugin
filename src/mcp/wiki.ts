/**
 * The team wiki as the MCP server sees it: a read-only snapshot of a hub
 * folder (the AGENTS.md registry and one OKF bundle per project), or of a
 * single bundle.
 *
 * The snapshot is rebuilt when the hub changes. On Cloud Run the served
 * folder is a read-only Cloud Storage mount that the sync job
 * (`examples/wiki-sync-to-gcs.yml`) fills with one immutable archive per commit
 * (`snapshots/<commit>.tar.gz`) and then `.wiki-sync.json`, which names that
 * archive and its `repo`/`commit` (for page links). A changed stamp is the
 * reload signal; the archive is unpacked to local disk and served from there,
 * so a request never sees a half-synced hub. A plain folder (a local clone)
 * is served as it is and re-read every refresh period.
 *
 * @module
 */

import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { list, parsePage, text } from '../host/frontmatter.ts'
import { parseRegistry } from '../host/registry.ts'
import { reviewState, sourceEntries, type ReviewState, type SourceRef } from '../host/review.ts'
import { pageStage, type PageStage } from '../host/stage.ts'
import { Bm25, followReplacements, snippet, trustWeight } from '../okf/search.ts'
import { freshness } from '../okf/time.ts'
import { conceptFiles, lint, resolveTarget, type LintReport } from '../okf/toolchain.ts'
import { extractTarGz, snapshotDir } from './archive.ts'

/** The sync stamp the CI job leaves at the hub root. */
export const STAMP_FILE = '.wiki-sync.json'

/** One project of the hub. */
export interface Project {
  readonly name: string
  /** Hub-relative bundle folder, '' for a hub that is itself one bundle. */
  readonly bundle: string
  readonly root: string
  readonly repos?: readonly string[]
  readonly summary?: string
  readonly owner?: string
}

/** One page, as tools report it. */
export interface Page {
  readonly project: string
  /** Bundle-relative, leading slash: `/payments/refunds.md`. */
  readonly path: string
  readonly file: string
  readonly title: string
  readonly description: string
  readonly type: string
  readonly tags: string[]
  readonly status: string
  readonly stage?: PageStage
  /** Absolute path of the page its `superseded_by` names, inside the same bundle. */
  readonly supersededBy?: string
  readonly review: ReviewState
  readonly freshness: 'fresh' | 'stale' | 'malformed'
  readonly staleAfter?: string
  readonly body: string
  readonly source: string
  /** Bundle-relative paths this page links to (inside the bundle only). */
  readonly links: string[]
}

/** The sync stamp's content. */
export interface Stamp {
  readonly repo?: string
  readonly commit?: string
  readonly ref?: string
  readonly synced_at?: string
  /** The hub archive to serve, relative to the synced folder (`snapshots/<commit>.tar.gz`). */
  readonly archive?: string
}

/** A search hit. */
export interface Hit {
  readonly page: Page
  readonly score: number
  readonly snippet: string
  /** The deprecated or archived pages it replaces that match the query. */
  readonly replaces: readonly string[]
}

/**
 * Read a file, or undefined.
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
 * Find the projects of a hub folder.
 * @param hub - the hub root.
 * @returns the projects, in registry order (or folder order without a registry).
 */
export function findProjects(hub: string): Project[] {
  const registry = parseRegistry(read(join(hub, 'AGENTS.md')) ?? '')
  if (registry !== undefined && registry.entries.length > 0) {
    return registry.entries
      .map(entry => ({ name: entry.project, bundle: entry.bundle, root: resolve(hub, entry.bundle), ...entry.repos === undefined ? {} : { repos: entry.repos }, ...entry.summary === undefined ? {} : { summary: entry.summary }, ...entry.owner === undefined ? {} : { owner: entry.owner } }))
      .filter(project => inside(project.root, hub) && existsSync(project.root))
  }
  if (existsSync(join(hub, 'SCHEMA.md'))) return [{ name: projectTitle(hub) ?? hub.split(sep).filter(Boolean).at(-1) ?? 'wiki', bundle: '', root: hub }]
  // No registry: every folder (two levels deep) that holds a SCHEMA.md.
  const out: Project[] = []
  const walk = (dir: string, depth: number): void => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const path = join(dir, entry.name)
      if (existsSync(join(path, 'SCHEMA.md'))) {
        const bundle = relative(hub, path).split(sep).join('/')
        out.push({ name: projectTitle(path) ?? bundle, bundle, root: path })
      } else if (depth < 2) walk(path, depth + 1)
    }
  }
  walk(hub, 1)
  return out.sort((a, b) => a.bundle.localeCompare(b.bundle))
}

/**
 * A bundle's title from its root index.md frontmatter or first heading.
 * @param root - the bundle root.
 * @returns the title, if stated.
 */
function projectTitle(root: string): string | undefined {
  const index = read(join(root, 'index.md'))
  if (index === undefined) return undefined
  const parsed = parsePage(index)
  return text(parsed.meta, 'title') ?? /^#\s+(.+)$/m.exec(parsed.body)?.[1]?.trim()
}

/**
 * Whether a path lies inside a folder (or is it).
 * @param path - absolute path.
 * @param dir - absolute folder.
 * @returns true when inside.
 */
export function inside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}${sep}`)
}

/**
 * The bundle-relative path of a file.
 * @param root - the bundle root.
 * @param file - an absolute path inside it.
 * @returns `/a/b.md`.
 */
function bundlePath(root: string, file: string): string {
  return `/${relative(root, file).split(sep).join('/')}`
}

/**
 * Load one page.
 * @param project - its project.
 * @param file - its absolute path.
 * @param now - the time, for freshness.
 * @returns the page.
 */
function loadPage(project: Project, file: string, now: number): Page | undefined {
  const source = read(file)
  if (source === undefined) return undefined
  const parsed = parsePage(source)
  const type = text(parsed.meta, 'type') ?? ''
  if (!parsed.hasFrontmatter || type.trim() === '') return undefined
  const path = bundlePath(project.root, file)
  const status = text(parsed.meta, 'status') ?? 'stable'
  const lifecycle = text(parsed.meta, 'lifecycle')
  const tags = list(parsed.meta, 'tags')
  const stage = pageStage({ status, lifecycle, tags, path })
  const staleAfter = text(parsed.meta, 'stale_after')
  const superseded = text(parsed.meta, 'superseded_by')
  const supersededBy = superseded === undefined ? undefined : resolveTarget(superseded, file, project.root)
  const links = new Set<string>()
  const prose = parsed.body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  for (const match of prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const target = resolveTarget(match[1] ?? '', file, project.root)
    if (target !== undefined && inside(target, project.root) && target.endsWith('.md')) links.add(bundlePath(project.root, target))
  }
  return {
    project: project.name,
    path,
    file,
    title: text(parsed.meta, 'title') ?? /^#\s+(.+)$/m.exec(parsed.body)?.[1]?.trim() ?? path,
    description: text(parsed.meta, 'description') ?? '',
    type,
    tags,
    status,
    ...stage === undefined ? {} : { stage },
    ...supersededBy === undefined || !inside(supersededBy, project.root) ? {} : { supersededBy },
    review: reviewState(source),
    freshness: freshness(staleAfter, now),
    ...staleAfter === undefined ? {} : { staleAfter },
    body: parsed.body,
    source,
    links: [...links],
  }
}

/** Search options. */
export interface SearchOptions {
  readonly project?: string
  readonly type?: string
  readonly limit?: number
  readonly includeDeprecated?: boolean
  readonly reviewedOnly?: boolean
}

/** One immutable view of the hub. */
export class Snapshot {
  readonly pages: Page[]
  private readonly index: Bm25
  private readonly backlinks = new Map<string, Set<string>>()
  private readonly lints = new Map<string, LintReport>()

  /**
   * Load the hub.
   * @param hub - the hub root.
   * @param stamp - the sync stamp, if any.
   * @param signature - what this snapshot was built from.
   * @param now - the time, for freshness.
   */
  constructor(readonly hub: string, readonly stamp: Stamp | undefined, readonly signature: string, now = Date.now()) {
    this.projects = findProjects(hub)
    this.pages = []
    for (const project of this.projects) {
      for (const file of conceptFiles(project.root)) {
        // A nested project's pages belong to it, not to the hub-root bundle.
        if (this.projects.some(other => other !== project && other.root.length > project.root.length && inside(file, other.root))) continue
        // SCHEMA.md holds conventions, not knowledge: read_page serves it, search skips it.
        if (file === join(project.root, 'SCHEMA.md')) continue
        const page = loadPage(project, file, now)
        if (page !== undefined) this.pages.push(page)
      }
    }
    for (const page of this.pages) {
      for (const link of page.links) {
        const key = `${page.project}\u0000${link}`
        const set = this.backlinks.get(key) ?? new Set<string>()
        set.add(page.path)
        this.backlinks.set(key, set)
      }
    }
    this.index = new Bm25(this.pages)
    this.loadedAt = new Date(now).toISOString()
  }

  readonly projects: Project[]
  readonly loadedAt: string

  /**
   * Find a project by name or bundle folder, case-insensitively.
   * @param name - the name.
   * @returns the project.
   */
  project(name: string): Project | undefined {
    const key = name.trim().toLowerCase().replace(/\/+$/, '')
    return this.projects.find(project => project.name.toLowerCase() === key || project.bundle.toLowerCase() === key)
      ?? (this.projects.length === 1 && key === '' ? this.projects[0] : undefined)
  }

  /**
   * Search the pages. A deprecated page that matches brings up the page that replaced it.
   * @param query - the query.
   * @param options - filters.
   * @returns the best hits, best first.
   */
  search(query: string, options: SearchOptions = {}): Hit[] {
    const { scores, replaced } = followReplacements(this.pages, this.index.scores(query))
    const project = options.project === undefined || options.project === '' ? undefined : this.project(options.project)
    const type = options.type?.trim().toLowerCase()
    const hits: Hit[] = []
    this.pages.forEach((page, index) => {
      const score = scores[index] ?? 0
      if (score <= 0) return
      if (project !== undefined && page.project !== project.name) return
      if (type !== undefined && type !== '' && page.type.toLowerCase() !== type) return
      const retired = page.stage === 'deprecated' || page.stage === 'archived'
      if (retired && options.includeDeprecated !== true) return
      if (options.reviewedOnly === true && page.review.state !== 'reviewed') return
      hits.push({ page, score: score * trustWeight(page.review.state === 'reviewed', retired), snippet: snippet(page.body, query), replaces: (replaced.get(page) ?? []).map(old => old.path) })
    })
    return hits.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(options.limit ?? 10, 50)))
  }

  /**
   * Find a page.
   * @param project - the project.
   * @param path - its bundle-relative path (leading slash optional).
   * @returns the page, if it is a concept page.
   */
  page(project: Project, path: string): Page | undefined {
    const key = `/${path.replace(/\\/g, '/').replace(/^\/+/, '')}`
    return this.pages.find(page => page.project === project.name && (page.path === key || page.path === `${key}.md`))
  }

  /**
   * Read any Markdown file of a bundle (index.md, log.md and SCHEMA.md included).
   * @param project - the project.
   * @param path - bundle-relative.
   * @returns the file's text, or undefined when it is not a Markdown file inside the bundle.
   */
  raw(project: Project, path: string): { path: string, text: string } | undefined {
    const clean = path.replace(/\\/g, '/').replace(/^\/+/, '')
    const file = resolve(project.root, clean.endsWith('.md') ? clean : `${clean}.md`)
    if (!inside(file, project.root) || !file.endsWith('.md')) return undefined
    if (relative(project.root, file).split(sep).some(part => part.startsWith('.'))) return undefined
    try {
      if (!statSync(file).isFile()) return undefined
    } catch {
      return undefined
    }
    const content = read(file)
    return content === undefined ? undefined : { path: bundlePath(project.root, file), text: content }
  }

  /**
   * The pages that link to a page.
   * @param page - the page.
   * @returns bundle-relative paths.
   */
  backlinksOf(page: Page): string[] {
    return [...this.backlinks.get(`${page.project}\u0000${page.path}`) ?? []].sort()
  }

  /**
   * A page's sources.
   * @param page - the page.
   * @returns its `sources` entries, local ones resolved to bundle paths.
   */
  sources(page: Page): Array<SourceRef & { kind: 'url' | 'file', url?: string }> {
    const project = this.project(page.project)
    return sourceEntries(page.source).map((entry) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(entry.resource)) return { ...entry, kind: 'url' as const, url: entry.resource }
      const target = project === undefined ? undefined : resolveTarget(entry.resource, page.file, project.root)
      const local = target !== undefined && project !== undefined && inside(target, project.root) ? bundlePath(project.root, target) : entry.resource
      const url = project === undefined ? undefined : this.webUrl(project, local)
      return { ...entry, resource: local, kind: 'file' as const, ...url === undefined ? {} : { url } }
    })
  }

  /**
   * The web address of a bundle file, when the hub's repository is known.
   * @param project - the project.
   * @param path - bundle-relative.
   * @returns the URL, or undefined.
   */
  webUrl(project: Project, path: string): string | undefined {
    const base = process.env.WIKI_WEB_BASE?.replace(/\/+$/, '')
      ?? (this.stamp?.repo === undefined ? undefined : `${this.stamp.repo.replace(/\.git$/, '').replace(/\/+$/, '')}/blob/${this.stamp.commit ?? this.stamp.ref ?? 'HEAD'}`)
    if (base === undefined) return undefined
    const hubPath = [project.bundle, path.replace(/^\/+/, '')].filter(part => part !== '').join('/')
    return `${base}/${hubPath.split('/').map(encodeURIComponent).join('/')}`
  }

  /**
   * Lint a project's bundle (cached for this snapshot).
   * @param project - the project.
   * @returns the report.
   */
  lint(project: Project): LintReport {
    const cached = this.lints.get(project.name)
    if (cached !== undefined) return cached
    const report = lint(project.root)
    this.lints.set(project.name, report)
    return report
  }
}

/** Keeps the current snapshot and rebuilds it when the hub changes. */
export class WikiStore {
  private current: Snapshot | undefined
  private checkedAt = 0
  private loading: Promise<void> | undefined

  /**
   * @param hub - the folder to serve: a hub (or one bundle), or a synced
   *   folder whose `.wiki-sync.json` names an `archive` of the hub.
   * @param refreshMs - how often to look for a change.
   * @param log - diagnostics sink.
   * @param cache - where archives are unpacked.
   */
  constructor(readonly hub: string, private readonly refreshMs = 60_000, private readonly log: (line: string) => void = () => {}, private readonly cache = join(tmpdir(), 'wiki-mcp')) {}

  /**
   * The change signal: the stamp's content, or the time bucket without one.
   * @returns the signature and the parsed stamp.
   */
  private async signature(): Promise<{ signature: string, stamp?: Stamp }> {
    let raw: string | undefined
    try {
      raw = await readFile(join(this.hub, STAMP_FILE), 'utf8')
    } catch {
      raw = undefined
    }
    if (raw !== undefined) {
      try {
        return { signature: `stamp:${raw}`, stamp: JSON.parse(raw) as Stamp }
      } catch {
        return { signature: `stamp:${raw}` }
      }
    }
    // No stamp: rebuild every refresh period.
    return { signature: `time:${Math.floor(Date.now() / Math.max(this.refreshMs, 1000))}` }
  }

  /**
   * The current snapshot, loading the first one if needed. Later changes are
   * picked up in the background, so a request never waits for a rebuild.
   * @returns the snapshot.
   */
  async get(): Promise<Snapshot> {
    if (this.current === undefined) {
      this.reload()
      await this.loading
      if (this.current === undefined) throw new Error(`could not load the wiki at ${this.hub}`)
      return this.current
    }
    if (Date.now() - this.checkedAt >= this.refreshMs && this.loading === undefined) {
      this.checkedAt = Date.now()
      const current = this.current
      this.loading = (async () => {
        const { signature } = await this.signature()
        this.loading = undefined
        if (signature !== current.signature) this.reload()
      })().catch(() => { this.loading = undefined })
    }
    return this.current
  }

  /**
   * Where to serve a stamp from: the unpacked archive it names, or the hub folder itself.
   * @param stamp - the stamp.
   * @returns the folder to load.
   */
  private async prepare(stamp: Stamp | undefined): Promise<string> {
    if (stamp?.archive === undefined) return this.hub
    const file = resolve(this.hub, stamp.archive)
    if (!inside(file, this.hub)) throw new Error(`archive ${stamp.archive} is outside ${this.hub}`)
    const dir = snapshotDir(this.cache, stamp.commit ?? stamp.archive)
    if (existsSync(join(dir, '.complete'))) return dir
    rmSync(dir, { recursive: true, force: true })
    const files = extractTarGz(await readFile(file), dir)
    writeFileSync(join(dir, '.complete'), '')
    this.log(`unpacked ${stamp.archive}: ${files} file(s)`)
    return dir
  }

  /** Rebuild the snapshot (one at a time). */
  private reload(): void {
    if (this.loading !== undefined) return
    this.loading = (async () => {
      const started = Date.now()
      try {
        const { signature, stamp } = await this.signature()
        const root = await this.prepare(stamp)
        const next = new Snapshot(root, stamp, signature)
        const previous = this.current
        this.current = next
        this.checkedAt = Date.now()
        // Drop the previous unpacked archive.
        if (previous !== undefined && previous.hub !== root && previous.hub !== this.hub && inside(previous.hub, this.cache)) rmSync(previous.hub, { recursive: true, force: true })
        this.log(`loaded ${next.projects.length} project(s), ${next.pages.length} page(s)${stamp?.commit === undefined ? '' : ` at ${stamp.commit.slice(0, 12)}`} in ${Date.now() - started} ms`)
      } catch (error) {
        this.log(`reload failed: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        this.loading = undefined
      }
    })()
  }
}
