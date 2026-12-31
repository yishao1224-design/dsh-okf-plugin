/**
 * The team wiki workflows as `okf.js` commands, for agents that work in a hub
 * without the plugin (its Team Wiki page does the same in DSH):
 *
 * - `new-project`: lay out a project's bundle and register it in AGENTS.md;
 * - `sync-status`: check out the project's code read-only under `.code/`, and
 *   list what changed since the commit the wiki records and which pages cite it;
 * - `sync-record`: record in log.md the commits sync-status reported;
 * - `review-queue`: the pages waiting for a person, and why;
 * - `mark-reviewed`: record a person's review on pages they confirmed.
 *
 * The steps that need judgement (what to write, whom to ask) are in the hub's
 * `skills/wiki-*`; these are the ones that go wrong when done by hand.
 *
 * @module
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { affectedPages, linesAbout, parseNameStatus, sameCommit } from '../host/codesync.ts'
import { parsePage, text } from '../host/frontmatter.ts'
import { addRegistryRow, cleanBundle, parseRegistry, REMOTE, splitRepos, wikiSlug, type RegistryEntry } from '../host/registry.ts'
import { markReviewed, REVIEW_VALID_DAYS, reviewState, today } from '../host/review.ts'
import { REVIEW_TAG } from '../host/stage.ts'
import { repoKey, repoLabel, sourceTemplate } from '../shared/gitweb.ts'
import { bundleFrontmatters, recordedCommits, recordSync, setWikiName } from './sync.ts'
import { freshness, parseInstant } from './time.ts'
import { conceptFiles, drift, initBundle, ROOT_TOOL_DIRS } from './toolchain.ts'

/** A command that cannot go on, with the reason for the person or agent. */
export class HubError extends Error {}

/** Where the code checkouts go, in the hub's folder; never committed. */
const CODE_DIR = '.code'
/** What sync-status last reported, per bundle: what sync-record records. */
const STATE_FILE = 'okf-sync.json'
/** Items listed before "and N more". */
const LIST_CAP = 150
/** Clones and fetches, at most. */
const GIT_TIMEOUT_MS = 900_000

/** A hub on disk. */
interface Hub {
  readonly dir: string
  readonly agents: string
  readonly source: string
  readonly entries: readonly RegistryEntry[]
}

/**
 * The hub a folder is in: the nearest folder up whose AGENTS.md holds a project registry.
 * @param from - where to start.
 * @returns the hub.
 */
export function findHub(from: string): Hub {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const agents = join(dir, 'AGENTS.md')
    if (existsSync(agents)) {
      const source = readFileSync(agents, 'utf8')
      const registry = parseRegistry(source)
      if (registry !== undefined) return { dir, agents, source, entries: registry.entries }
    }
    if (dirname(dir) === dir) throw new HubError('no team wiki hub here: no AGENTS.md with a project registry in this folder or above it; run this in a clone of the hub')
  }
}

/**
 * The registered project of a bundle folder.
 * @param root - the bundle root.
 * @returns the hub and the project.
 */
function projectOf(root: string): { hub: Hub, entry: RegistryEntry } {
  const hub = findHub(root)
  const folder = relative(hub.dir, root).split(sep).join('/')
  const entry = hub.entries.find(item => item.bundle === folder)
  if (entry === undefined) throw new HubError(`${folder === '' ? 'the hub folder itself' : `${folder}/`} is not a project in AGENTS.md's registry; registered: ${hub.entries.map(item => `${item.bundle}/`).join(', ') || 'none'}`)
  return { hub, entry }
}

/**
 * Run git without ever waiting for a typed password.
 * @param cwd - the folder.
 * @param args - the arguments.
 * @returns its output.
 */
function git(cwd: string, ...args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
      timeout: GIT_TIMEOUT_MS,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes' },
    })
  } catch (error) {
    const failed = error as { stderr?: string, message: string }
    const lines = (failed.stderr ?? '').split(/\r?\n/).filter(line => line.trim() !== '')
    throw new HubError((lines.length > 0 ? lines.slice(-3).join(' ') : failed.message).slice(0, 400), { cause: error })
  }
}

/**
 * The same, or undefined when git fails.
 * @param cwd - the folder.
 * @param args - the arguments.
 * @returns its output.
 */
function tryGit(cwd: string, ...args: string[]): string | undefined {
  try {
    return git(cwd, ...args)
  } catch {
    return undefined
  }
}

// ───────────────────────────────────────────────────────────── new-project

/** What `new-project` is told. */
export interface NewProject {
  readonly name: string
  /** The bundle folder; default: the name, beside the hub's other projects. */
  readonly folder?: string
  /** One or several URLs, as the registry's Repo cell takes them. */
  readonly repos?: string
  readonly owner?: string
  readonly summary?: string
}

/**
 * Lay out a new project's bundle and register it.
 * @param from - a folder in the hub.
 * @param project - the project.
 * @returns the bundle folder (relative to the hub), its root, and remarks.
 */
export function newProject(from: string, project: NewProject): { folder: string, root: string, notes: string[] } {
  const hub = findHub(from)
  const oneLine = (value: string | undefined): string | undefined => {
    const clean = value?.replace(/\s+/g, ' ').trim()
    return clean === undefined || clean === '' ? undefined : clean.slice(0, 300)
  }
  const name = oneLine(project.name) ?? ''
  if (name === '' || name.length > 80) throw new HubError('give the project a name of at most 80 characters (--name)')
  // Beside the other projects: at the hub's top, or in the one folder that holds them all.
  const parents = new Set(hub.entries.map(entry => entry.bundle.split('/').slice(0, -1).join('/')))
  const parent = parents.size === 1 ? [...parents][0] ?? '' : ''
  const asked = project.folder === undefined ? undefined : cleanBundle(project.folder).split('/').map(wikiSlug)
  const segments = asked === undefined || asked.length === 1 ? [...parent === '' ? [] : parent.split('/'), asked?.[0] ?? wikiSlug(name)] : asked
  if (segments.some(segment => segment === '')) throw new HubError(asked === undefined ? `"${name}" has no letter or digit to make a folder name from; pass --folder` : 'the folder name needs at least one letter or digit, and stays inside the hub')
  const folder = segments.join('/')
  if (ROOT_TOOL_DIRS.has(segments[0] ?? '') || segments[0] === 'published') throw new HubError(`${segments[0] ?? ''}/ is not for project wikis; pass another --folder`)
  if (hub.entries.some(entry => entry.project.toLowerCase() === name.toLowerCase())) throw new HubError(`the registry already has a project named ${name}; update it instead`)
  const clash = hub.entries.find(entry => entry.bundle === folder || entry.bundle.startsWith(`${folder}/`) || folder.startsWith(`${entry.bundle}/`))
  if (clash !== undefined) throw new HubError(`${folder}/ overlaps the project ${clash.project} (${clash.bundle}/); pass another --folder`)
  const root = join(hub.dir, ...segments)
  if (existsSync(root)) throw new HubError(`${folder}/ already exists in the hub; pass another --folder`)
  const repos = splitRepos(project.repos ?? '')
  for (const repo of repos) checkRemote(repo)
  const owner = oneLine(project.owner)
  const summary = oneLine(project.summary)
  const entry: RegistryEntry = { project: name, bundle: folder, ...repos.length === 0 ? {} : { repos }, ...owner === undefined ? {} : { owner }, ...summary === undefined ? {} : { summary } }
  const next = addRegistryRow(hub.source, entry)
  // Read back before anything is written: a name the table cannot hold must not leave a half-made project.
  if (parseRegistry(next)?.entries.some(item => item.bundle === folder) !== true) throw new HubError(`the registry in AGENTS.md cannot take a row for "${name}"`)
  initBundle(root, { name, description: summary ?? `The ${name} project wiki: what the project is, how it works, and how the team works on it.` })
  setWikiName(root, name)
  writeFileSync(hub.agents, next)
  const notes: string[] = []
  for (const repo of repos) {
    const other = hub.entries.find(item => item.repos?.some(url => repoKey(url) === repoKey(repo)) === true)
    if (other !== undefined) notes.push(`${repo} is also a repository of ${other.project} (${other.bundle}/): check that this is a different project`)
  }
  if (repos.length === 0) notes.push('no code repository given (--repo): sync-status has nothing to read until AGENTS.md lists one')
  if (owner === undefined) notes.push('no owner given (--owner): nobody is named to review the drafts')
  if (summary === undefined) notes.push('no summary given (--summary): the registry row and index.md have no description of the project')
  return { folder, root, notes }
}

/**
 * Refuse what is not a plain git URL, or carries a password.
 * @param url - the repository, as registered.
 */
function checkRemote(url: string): void {
  if (/^https?:\/\/[^/@]*:[^/@]*@/i.test(url)) throw new HubError('a repository URL carries a password or token; register it without')
  if (!REMOTE.test(url)) throw new HubError(`"${url}" is not a git URL (https or ssh)`)
}

// ───────────────────────────────────────────────────────────── sync

/** What sync-status leaves for sync-record. */
type SyncState = Record<string, Array<{ readonly repo: string, readonly commit: string, readonly from?: string, readonly recorded?: string }>>

/**
 * Read what sync-status left.
 * @param hub - the hub.
 * @returns the state, empty when there is none.
 */
function readState(hub: Hub): SyncState {
  try {
    return JSON.parse(readFileSync(join(hub.dir, CODE_DIR, STATE_FILE), 'utf8')) as SyncState
  } catch {
    return {}
  }
}

/**
 * Save it, or drop a bundle's part.
 * @param hub - the hub.
 * @param folder - the bundle folder.
 * @param items - its repositories; none removes them.
 */
function writeState(hub: Hub, folder: string, items: SyncState[string]): void {
  const { [folder]: _old, ...rest } = readState(hub)
  writeFileSync(join(hub.dir, CODE_DIR, STATE_FILE), `${JSON.stringify(items.length === 0 ? rest : { ...rest, [folder]: items }, null, 2)}\n`)
}

/**
 * The code folder, kept out of every commit through `.git/info/exclude`.
 * @param hub - the hub.
 * @returns the folder.
 */
function codeDir(hub: Hub): string {
  const path = tryGit(hub.dir, 'rev-parse', '--git-path', 'info/exclude')?.trim()
  if (path === undefined || path === '') throw new HubError('the hub folder is not a git clone')
  const exclude = resolve(hub.dir, path)
  const before = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
  // Unanchored, so it also holds when the hub is a folder inside a larger repository.
  if (!/^\/?\.code\/?$/m.test(before)) {
    mkdirSync(dirname(exclude), { recursive: true })
    writeFileSync(exclude, `${before.replace(/\s*$/, '')}${before.trim() === '' ? '' : '\n'}${CODE_DIR}/\n`)
  }
  const dir = join(hub.dir, CODE_DIR)
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * A repository at its latest commit, detached, in its own folder under
 * `.code/`: cloned with its history but without old file contents, or
 * fetched when an earlier run (or the plugin) cloned it.
 * @param base - the code folder.
 * @param url - the repository.
 * @returns the folder's name and the commit.
 */
function checkout(base: string, url: string): { seg: string, commit: string } {
  checkRemote(url)
  const taken = new Set<string>()
  let seg: string | undefined
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    taken.add(entry.name.toLowerCase())
    const dir = join(base, entry.name)
    if (seg !== undefined || !entry.isDirectory() || !existsSync(join(dir, '.git')) || existsSync(join(dir, '.git', 'shallow'))) continue
    const remote = tryGit(dir, 'config', '--get', 'remote.origin.url')?.trim()
    if (remote !== undefined && repoKey(remote) === repoKey(url)) seg = entry.name
  }
  if (seg !== undefined) {
    const dir = join(base, seg)
    git(dir, 'fetch', '--quiet', 'origin', 'HEAD')
    git(dir, 'checkout', '--quiet', '--force', '--detach', 'FETCH_HEAD')
  } else {
    const name = wikiSlug(repoLabel(url)) || 'code'
    seg = name
    for (let count = 2; taken.has(seg); count += 1) seg = `${name}-${String(count)}`
    git(base, 'clone', '--quiet', '--filter=blob:none', '--single-branch', '--', url, seg)
    git(join(base, seg), 'checkout', '--quiet', '--detach')
  }
  return { seg, commit: git(join(base, seg), 'rev-parse', 'HEAD').trim() }
}

/**
 * Bring a project's code up to date under `.code/` and say what changed since
 * the commit the wiki records for each repository.
 * @param root - the bundle root.
 * @returns the report, and how many repositories could not be read.
 */
export function syncStatus(root: string): { lines: string[], failed: number } {
  const { hub, entry } = projectOf(root)
  const repos = entry.repos ?? []
  if (repos.length === 0) throw new HubError(`${entry.project} has no code repository in AGENTS.md's registry; ask the person for its URL and add it to the Repo cell`)
  const base = codeDir(hub)
  const recorded = recordedCommits(root, repos)
  const pages = bundleFrontmatters(root)
  const short = (sha: string): string => sha.slice(0, 10)
  const labels: Record<string, string> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'type changed' }
  const lines: string[] = [`${entry.project} (${entry.bundle}/), ${String(repos.length)} code ${repos.length === 1 ? 'repository' : 'repositories'}`]
  const state: Array<SyncState[string][number]> = []
  let failed = 0
  let work = 0
  for (const [index, repo] of repos.entries()) {
    const known = recorded[index]
    let code: { seg: string, commit: string }
    try {
      code = checkout(base, repo)
    } catch (error) {
      failed += 1
      lines.push('', `## ${repoLabel(repo)}: UNREADABLE`, `repository: ${repo}`, `error: ${(error as Error).message}`)
      continue
    }
    const dir = join(base, code.seg)
    const at = `${CODE_DIR}/${code.seg}`
    const mark = known === undefined ? {} : { recorded: known.commit }
    const same = known !== undefined && sameCommit(known.commit, code.commit)
    if (same) {
      lines.push('', `## ${repoLabel(repo)}: UNCHANGED at ${short(code.commit)}`, `repository: ${repo}`)
      // A commit that was only inferred gets its own log entry along with the others.
      if (!known.named) state.push({ repo, commit: code.commit, ...mark })
      continue
    }
    work += 1
    const from = known !== undefined && tryGit(dir, 'cat-file', '-e', `${known.commit}^{commit}`) !== undefined ? known.commit : undefined
    state.push({ repo, commit: code.commit, ...from === undefined ? {} : { from }, ...mark })
    lines.push('', `## ${repoLabel(repo)}: ${from === undefined ? `NEW, read it through at ${short(code.commit)}` : `CHANGED ${short(from)} -> ${short(code.commit)}`}`, `repository: ${repo}`, `checkout: ${at}/ (read-only)`, `cite a file as: ${sourceTemplate(repo, code.commit)}`)
    if (from === undefined) {
      if (known !== undefined) lines.push(`note: the wiki records ${short(known.commit)}, which is not in this repository's history any more, so there is nothing to compare with`)
      continue
    }
    const list = (items: readonly string[], more: string): string[] => [...items.slice(0, LIST_CAP).map(item => `- ${item}`), ...items.length > LIST_CAP ? [`- … and ${String(items.length - LIST_CAP)} more: ${more}`] : []]
    const changes = parseNameStatus(git(dir, 'diff', '--name-status', '-z', '-M', from, code.commit))
    const commits = git(dir, 'log', '--no-decorate', '--format=%h %s', `${from}..${code.commit}`).split('\n').filter(line => line !== '')
    const affected = affectedPages(pages.map(page => ({ path: page.path, frontmatter: linesAbout(page.frontmatter, repos, repo) })), changes)
    lines.push(
      `see a change: git -C ${at} diff ${short(from)} ${short(code.commit)} -- <path>`,
      '', `Commits (${String(commits.length)}):`,
      ...list(commits, `git -C ${at} log --oneline ${short(from)}..${short(code.commit)}`),
      '', `Changed files (${String(changes.length)}):`,
      ...list(changes.map(change => `${labels[change.status] ?? change.status}: ${change.path}${change.from === undefined ? '' : ` (from ${change.from})`}`), `git -C ${at} diff --name-status ${short(from)} ${short(code.commit)}`),
      '', `Pages citing changed files (${String(affected.length)}):`,
      ...affected.map((page) => {
        const review = reviewState(readFileSync(join(root, ...page.path.split('/')), 'utf8'))
        return `- ${page.path}: ${page.cites.join(', ')}${review.state === 'reviewed' ? ` [reviewed by ${review.reviewer ?? '?'}]` : review.stage === 'deprecated' ? ' [deprecated]' : ''}`
      }),
    )
  }
  writeState(hub, entry.bundle, work === 0 ? [] : state)
  lines.push('', `sync-status: ${work === 0 ? 'nothing new in the code that could be read' : `${String(work)} ${work === 1 ? 'repository' : 'repositories'} to bring the wiki up to date with; update the pages, then run 'okf.js sync-record --bundle ${entry.bundle}'`}${failed === 0 ? '' : `; ${String(failed)} could not be read`}`)
  return { lines, failed }
}

/**
 * Record the commits the last sync-status reported in the bundle's log.md:
 * those the pages were brought up to date with, not whatever is newest now.
 * @param root - the bundle root.
 * @returns what was recorded.
 */
export function syncRecord(root: string): string[] {
  const { hub, entry } = projectOf(root)
  const items = readState(hub)[entry.bundle] ?? []
  if (items.length === 0) throw new HubError(`nothing to record: run 'okf.js sync-status --bundle ${entry.bundle}' first, and update the pages it affects`)
  const now = recordedCommits(root, entry.repos ?? [])
  for (const item of items) {
    const at = (entry.repos ?? []).findIndex(repo => repoKey(repo) === repoKey(item.repo))
    if (at < 0) throw new HubError(`${item.repo} is no longer a repository of ${entry.project}; run sync-status again`)
    const current = now[at]
    // Another branch, or someone else's sync: what was compared is not what this log says.
    if (current?.named === true && current.commit !== item.recorded) throw new HubError(`the log now records ${current.commit.slice(0, 10)} for ${item.repo}, not what sync-status compared with; run sync-status again`)
  }
  recordSync(root, items.map(item => ({ commit: item.commit, repo: item.repo, ...item.from === undefined ? {} : { from: item.from } })))
  writeState(hub, entry.bundle, [])
  return items.map(item => `recorded ${item.repo} at ${item.commit}`)
}

// ───────────────────────────────────────────────────────────── review

/** A page waiting for a person. */
export interface QueuedPage {
  /** Bundle-relative, without a leading slash. */
  readonly path: string
  readonly title: string
  /** `check`: re-check it against its sources first; `draft`: read it and confirm it. */
  readonly kind: 'check' | 'draft'
  readonly reasons: string[]
}

/**
 * The pages waiting for a person: stable ones due for another look (the
 * `needs-review` tag, a passed `stale_after`), any whose pinned source moved,
 * and the ones nobody has reviewed since they were written or last changed.
 * Retired pages are left out.
 * @param root - the bundle root.
 * @param now - the instant to judge `stale_after` at.
 * @returns the queue, pages to re-check first, and how many pages are fine.
 */
export function reviewQueue(root: string, now: number = Date.now()): { pages: QueuedPage[], reviewed: number, gitUnavailable: boolean } {
  const files = conceptFiles(root).filter(path => reviewable(relative(root, path).split(sep).join('/')) === undefined)
  const report = drift(root, files)
  const moved = new Map<string, string[]>()
  for (const result of report.results) {
    if (result.state === 'ok') continue
    const page = result.page.replace(/^\//, '')
    moved.set(page, [...moved.get(page) ?? [], `source ${result.resource} ${result.state === 'gone' ? 'is missing' : 'changed since it was pinned'}`])
  }
  const pages: QueuedPage[] = []
  let reviewed = 0
  for (const file of files) {
    const path = relative(root, file).split(sep).join('/')
    const source = readFileSync(file, 'utf8')
    const page = parsePage(source)
    const review = reviewState(source)
    if (review.stage === 'deprecated' || review.stage === 'archived') continue
    const due = text(page.meta, 'stale_after')
    const fresh = freshness(due, now)
    const check = [
      ...review.stage === 'needs_review' ? [`tagged ${REVIEW_TAG}`] : [],
      ...review.stage === 'draft' || fresh === 'fresh' ? [] : [fresh === 'stale' ? `stale_after ${due ?? ''} has passed` : `stale_after "${due ?? ''}" is not a date`],
      ...moved.get(path) ?? [],
    ]
    if (check.length === 0 && review.state === 'reviewed') {
      reviewed += 1
      continue
    }
    const by = review.generatedBy === undefined ? '' : ` by ${review.generatedBy}${review.generatedAt === undefined ? '' : ` on ${review.generatedAt.slice(0, 10)}`}`
    pages.push({
      path,
      title: text(page.meta, 'title') ?? path,
      kind: check.length > 0 ? 'check' : 'draft',
      reasons: [...check, ...review.state === 'reviewed' ? [`last reviewed by ${review.reviewer ?? '?'} on ${(review.reviewedAt ?? '?').slice(0, 10)}`] : [review.verifiedBeforeChange === true ? `changed${by} since its last review` : `never reviewed${by === '' ? '' : `, written${by}`}`]],
    })
  }
  return { pages: [...pages.filter(page => page.kind === 'check'), ...pages.filter(page => page.kind === 'draft')], reviewed, gitUnavailable: report.gitUnavailable }
}

/**
 * Why a file can never be marked reviewed, by its path.
 * @param path - bundle-relative.
 * @returns the reason, or undefined for a page.
 */
function reviewable(path: string): string | undefined {
  if (path.split('/').includes('..') || !path.endsWith('.md')) return 'is not a page of this wiki'
  if (path === 'SCHEMA.md' || path === 'log.md' || /(^|\/)index\.md$/.test(path) || path.startsWith('sources/')) return 'is not a page people review'
  return path.startsWith('archive/') ? 'is archived; archived pages are never edited' : undefined
}

/**
 * Record a person's review on the pages they confirmed: all of them, or none
 * when one cannot be marked.
 * @param root - the bundle root.
 * @param paths - bundle-relative pages.
 * @param by - the person's id, as they gave it.
 * @param until - when the pages are due again (`YYYY-MM-DD`); default 182 days from today.
 * @returns the pages marked, the id and the date.
 */
export function markPages(root: string, paths: readonly string[], by: string, until?: string): { marked: string[], reviewer: string, staleAfter: string } {
  const reviewer = by.trim().replace(/^human:/, '')
  if (!/^[^\s"'\\{}[\],:#]+$/.test(reviewer)) throw new HubError('--by needs the id the person gave, without spaces or quotes, for example alice')
  const staleAfter = until ?? today(new Date(Date.now() + REVIEW_VALID_DAYS * 86_400_000))
  if (!/^\d{4}-\d{2}-\d{2}$/.test(staleAfter) || (parseInstant(staleAfter) ?? 0) <= Date.now()) throw new HubError('--stale-after needs a future date, YYYY-MM-DD')
  const wanted = [...new Set(paths.map(path => path.replace(/\\/g, '/').replace(/^(\.?\/)+/, '')))]
  if (wanted.length === 0) throw new HubError('name the pages the person confirmed (bundle-relative paths)')
  const problems: string[] = []
  const out: Array<{ file: string, text: string }> = []
  for (const path of wanted) {
    const file = join(root, ...path.split('/'))
    const refused = reviewable(path) ?? (existsSync(file) && statSync(file).isFile() ? undefined : 'does not exist in this bundle')
    if (refused !== undefined) {
      problems.push(`${path} ${refused}`)
      continue
    }
    const before = readFileSync(file, 'utf8')
    if (reviewState(before).stage === 'deprecated') {
      problems.push(`${path} is deprecated`)
      continue
    }
    let after: string
    try {
      after = markReviewed(before, reviewer, staleAfter)
    } catch (error) {
      problems.push(`${path}: ${(error as Error).message}`)
      continue
    }
    // A generated.at in the future (a local time written as UTC) would outdate the review at once.
    if (reviewState(after).state !== 'reviewed') problems.push(`${path}: its generated.at (${reviewState(before).generatedAt ?? 'none'}) is later than now, so a review would not count; correct that time first`)
    else out.push({ file, text: after })
  }
  if (problems.length > 0) throw new HubError(`nothing was marked:\n${problems.map(problem => `  - ${problem}`).join('\n')}`)
  for (const { file, text: next } of out) writeFileSync(file, next)
  return { marked: wanted, reviewer, staleAfter }
}
