/**
 * The Team Wiki: one hub repository holding every project's OKF bundle, with
 * the projects listed in its AGENTS.md registry (see registry.ts), the shared
 * toolchain `scripts/okf.js` and the official OKF skills under `skills/`
 * (okf-generate, okf-consume), and `published/Projects/<project>/`
 * (pages kb-publish renders for people, synced to the Azure DevOps wiki after
 * merge). Without a registry, every folder holding a SCHEMA.md under the wiki
 * root (default: the repository root) is a project.
 *
 *     <libraryDir>/team/
 *       team.json          the connected repository + maintenance workspaces
 *       main/              a clone of the base branch, read for the page (never edited)
 *       work/<folder>/     one clone per project wiki, reused for each round on a new wiki/… branch
 *
 * The page lists the project wikis with their review counts (read from
 * `main/`), the open pull requests that touch each one (GitHub REST for the
 * list and checks; git itself for the files and the auto-merge verdict, the
 * same {@link judge} CI runs), and starts two kinds of work:
 *
 * - **Maintain** clones the repository into `work/<folder>` (or, after the
 *   last round's pull request finished, resets that clone to the latest base)
 *   on a new branch and
 *   registers the project wiki there as a library entry with `workspace` set,
 *   so the session the browser opens in that DSH Workspace may edit it.
 * - **New project wiki** does the same, then lays the bundle out (SCHEMA.md,
 *   index.md, log.md) and, when the okf-generate skill is available, opens the
 *   session with it prefilled to fill in the schema.
 *
 * **Open pull request** runs the OKF toolchain (`links`, `index`, `lint` with
 * the official validator, `log`; see okf/toolchain.ts) over the project's
 * bundle in the workspace, resets any reviewed page that was edited
 * without resetting its stamp, commits only the project wiki's folder, pushes
 * the branch and opens or updates the pull request, labelled for auto-merge
 * when the change only touches unreviewed pages.
 *
 * Tokens come from the same variables as the library (`DSH_OKF_GITHUB_TOKEN`,
 * `DSH_OKF_AZURE_TOKEN`, `DSH_OKF_GIT_TOKEN`) and travel as a git
 * `http.extraHeader` through `GIT_CONFIG_*`, never argv, URL or config.
 */
import { createHash, randomBytes } from 'node:crypto'
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { judge } from './eligibility.ts'
import type { ChangedFile } from './eligibility.ts'
import { parsePage, text as metaText } from './frontmatter.ts'
import { parseRemote } from './git.ts'
import { addRegistryRow, parseRegistry, setRegistryRepos, splitRepos, uniqueRepos } from './registry.ts'
import { suggestPr } from './summary.ts'
import type { SummaryFile } from './summary.ts'
import { adoName, publishedDir, publishedProject, renderBundle, webUrl } from './publish.ts'
import { fixSourceLinks, mentionsRepo, repoKey, repoLabel, sourceTemplate } from '../shared/gitweb.ts'
import type { BundleFile } from './publish.ts'
import { GitHub, parseGitHubRemote } from './github.ts'
import type { ChecksState, PullRequest, PullSummary } from './github.ts'
import { AzureDevOps } from './azure.ts'
import { canonical, cleanRepoPath, LibraryError, TOKEN_ENV } from './library.ts'
import type { Library } from './library.ts'
import { addLogCommit, addLogLine, affectedPages, citedCommit, skillPreamble, dropSchemaCommit, frontmatterOf, linesAbout, logCommit, parseNameStatus as parseCodeChanges, sameCommit, schemaCommit, syncPrompt, type SyncTaskRepo } from './codesync.ts'
import { describeReview, dropKeys, markReviewed, joinPage, RETIRED_KEYS, reviewState, setKeys, splitPage, stampAgentEdit, today } from './review.ts'
import { run } from './run.ts'
import { appendLog, bundleFiles, expandLinks, formatLint, initBundle, lint as lintBundle, migrateBundle, runOfficialValidator, writeIndex } from '../okf/toolchain.ts'
import { freshness } from '../okf/time.ts'
import type {
  ChangedPage, ChangesAnswer, DiscardAnswer, ResetAnswer, GitProvider, ImportSummary, LibraryEntry, MaintainAnswer, MaintainRecord, OpenPrAnswer, ProjectWiki, PublishAnswer, ReposAnswer, ReviewAnswer, SyncAnswer, SyncedRepo,
  PullsAnswer, PullView, TeamConfig, TeamStatus, WikiDetail, WikiPage, WikiStats,
} from '../types/okf.ts'

/**
 * The pull request side of the hub's host, GitHub or Azure DevOps, behind
 * one shape so the page treats both alike.
 */
interface PullHost {
  /** For notes: `GitHub` or `Azure DevOps`. */
  readonly name: string
  /** The environment variable a token for it is read from. */
  readonly tokenEnv: string
  readonly login: (signal?: AbortSignal) => Promise<string>
  readonly openOrUpdate: (input: { title: string, body: string, head: string, base: string }) => Promise<PullRequest>
  readonly setLabel: (number: number, label: string, present: boolean) => Promise<void>
  readonly openPulls: () => Promise<PullSummary[]>
  readonly pullState: (number: number) => Promise<'open' | 'merged' | 'closed'>
  /** Close a pull request without merging it (abandon on Azure DevOps). */
  readonly closePull: (number: number) => Promise<void>
  readonly checks: (pull: PullSummary) => Promise<ChecksState>
  /** The remote ref holding a pull request's head, for `git fetch`. */
  readonly headRef: (pull: PullSummary) => string
  /**
   * Turn the host's own auto-merge on or off, where the plugin drives it
   * (Azure DevOps auto-complete; on GitHub the workflow does it).
   */
  readonly setAutoMerge?: (number: number, on: boolean) => Promise<void>
}

/** Team Wiki settings from the plugin row. */
export interface TeamOptions {
  /** `<libraryDir>/team`. */
  readonly dir: string
  readonly library: Library
  readonly git: string
  /** The Python executable that runs the official OKF validator. */
  readonly python: string
  /** Where the hub keeps the toolchain command (`scripts/okf.js`), relative to the repository. */
  readonly okfScript: string
  /** The official validator the plugin ships (`skills/okf-generate/scripts/validate.py`). */
  readonly okfValidator?: string
  /**
   * What Set up the hub writes: a folder copied as is, plus single files
   * (repository path → source file): the toolchain, the official skills, the
   * CI checker and the workflows. The single files are the hub's tooling,
   * which a later round refreshes when the plugin's toolchain is newer.
   */
  readonly hubTemplate?: { readonly dir: string, readonly files: Readonly<Record<string, string>> }
  readonly githubHost: string
  readonly githubApi: string
  /** Azure DevOps REST root (organization-less). Default `https://dev.azure.com`. */
  readonly azureApi?: string
  /** Label set on eligible pull requests; `''` sets none. */
  readonly autoMergeLabel: string
  /** `generated.by` written when a reviewed page is reset. */
  readonly agentActor: string
  /** Offer Discard local round (config `team.allowDelete`). Default false. */
  readonly allowDiscard?: boolean
  /** The model tools are registered, so the dialog can ask the session's agent for the summary. */
  readonly agentDraft?: boolean
  /** `Name <email>` used when the repository has no committer identity. */
  readonly commitAuthor: string
  readonly timeoutMs: number
  /** Environment to read tokens from (a seam for tests). */
  readonly env?: NodeJS.ProcessEnv
  /** A repository to connect when none is yet (row config `team:`). */
  readonly preset?: { readonly url: string, readonly ref?: string, readonly root?: string }
  /**
   * The setup skill DSH can run now (e.g. `okf-generate`), or undefined. With
   * one, New project wiki opens the session with `/<skill> …` prefilled to fill
   * in the schema the plugin laid out.
   */
  readonly setupSkill?: () => Promise<string | undefined>
}

/** The state file. */
interface TeamFile {
  v: 1
  team?: TeamConfig
  base?: string
  commit?: string
  refreshedAt?: string
  /** The repository has no commits yet (Set up the hub fills it). */
  empty?: boolean
  maintains: MaintainRecord[]
  /** The latest commit of each code repository, by its `repoKey`, as Refresh last saw it. */
  code?: Record<string, { head?: string, checkedAt: string, error?: string }>
}

/** The Team Wiki service the routes call. */
export interface Team {
  status(): Promise<TeamStatus>
  connect(request: { url: string, ref?: string, root?: string }): Promise<TeamStatus>
  refresh(): Promise<TeamStatus>
  wiki(folder: string): Promise<WikiDetail>
  pulls(force?: boolean): Promise<PullsAnswer>
  create(request: CreateRequest): Promise<MaintainAnswer>
  maintain(folder: string): Promise<MaintainAnswer>
  changes(id: string): Promise<ChangesAnswer>
  openPr(id: string, request: { title?: string, summary?: string }): Promise<OpenPrAnswer>
  /**
   * Keep the pull request title and summary the session's agent wrote for a
   * project wiki's round: the open one, else the finished one whose folder
   * holds later edits. The dialog prefills it; Open pull request falls back to
   * it when nothing is typed.
   */
  draftPr(folder: string, request: { title: string, summary: string }): Promise<DraftAnswer>
  /** Fill an empty repository with the hub skeleton and push it as the base branch's first commit. */
  setupHub(): Promise<TeamStatus>
  /** kb-publish: render the bundle into published/Projects/ and open its pull request. */
  publish(folder: string): Promise<PublishAnswer>
  /** Check out the project's code read-only in its workspace and write the read-through task. */
  initialize(folder: string): Promise<MaintainAnswer>
  /** Bring the project's code up to date in its workspace and write the task to update the pages its changes affect. */
  sync(folder: string): Promise<SyncAnswer>
  /** Set a project's code repositories (its registry row) in its maintenance round. */
  setRepos(folder: string, repos: readonly string[]): Promise<ReposAnswer>
  /** Mark pages reviewed by the person behind the token, in the project's round, and open or update its pull request. */
  review(folder: string, paths: readonly string[]): Promise<ReviewAnswer>
  /**
   * A read-only library entry for a project wiki on the base branch (the
   * `main/` checkout), so any session can attach it from the OKF chip.
   */
  attach(folder: string): Promise<LibraryEntry>
  /**
   * The project wiki whose maintenance workspace holds `path` (the folder
   * every round of that wiki reuses), so a session there needs no folder name.
   */
  wikiAt(path: string): Promise<string | undefined>
  /** Discard a project wiki's open round (testing; needs team.allowDelete). */
  discard(folder: string, force: boolean): Promise<DiscardAnswer>
  /** Delete all local Team Wiki state (testing; needs team.allowDelete); the hub is untouched unless closePulls. */
  reset(request: { force: boolean, closePulls: boolean }): Promise<ResetAnswer>
}

/** What keeping an agent-written pull request summary did. */
export interface DraftAnswer {
  readonly id: string
  readonly folder: string
  readonly at: string
  /** Changed files of the wiki the summary describes. */
  readonly files: number
  /** The round's pull request, when it has one: the summary goes to it on the next Open pull request. */
  readonly pr?: { readonly number: number, readonly url: string }
}

/** A project as the registry (or a folder scan) names it. */
interface ProjectInfo {
  readonly folder: string
  readonly name: string
  readonly registered: boolean
  readonly repos?: readonly string[]
  readonly summary?: string
  readonly owner?: string
}

/** What New project wiki takes. */
export interface CreateRequest {
  readonly name: string
  readonly folder?: string
  /**
   * How the bundle starts: `default` (the starter SCHEMA.md), `copy:<folder>`
   * (another project wiki's SCHEMA.md) or `import:<library id>` (a local
   * knowledge base from the Library, moved in whole: its pages, SCHEMA.md,
   * log.md and source files, migrated to the current OKF rules).
   */
  readonly template?: string
  /** The project's code repositories, for the registry row. */
  readonly repos?: readonly string[]
  readonly owner?: string
  readonly summary?: string
  /** Also check out the code repository and hand the session the read-through task. */
  readonly initialize?: boolean
}

/** A code repository checked out in a maintenance workspace. */
interface CodeCheckout {
  readonly url: string
  /** Workspace-relative, e.g. `.code/payments-service`. */
  readonly rel: string
  readonly target: string
  readonly commit: string
  /** Its clone has no file contents until they are read, so git there may need to fetch. */
  readonly token: string | undefined
}

/** How many code repositories a project may have. */
const REPO_CAP = 20

export { publishedDir } from './publish.ts'

/** Folders inside a bundle that are never project wikis of their own. */
const BUNDLE_PARTS = new Set(['concepts', 'entities', 'comparisons', 'queries', 'archive', 'sources'])
/** Top-level folders the OKF toolchain never treats as bundles. */
const NON_BUNDLE_DIRS = new Set(['.git', '.github', '.claude', '.agents', '.cursor', 'node_modules', 'scripts', 'skills', 'dist', '__pycache__'])
/** How long a pull request list is served from memory. */
const PULLS_TTL_MS = 60_000
/** Pages read per wiki, at most. */
const PAGE_CAP = 5000
/** How long a review holds before the page is due for another look. The agent rules (templates/hub/AGENTS.md, knowledge.ts, starter.ts) name it too. */
const REVIEW_VALID_DAYS = 182

/**
 * Whether a path is a file.
 * @param path - the path.
 * @returns true for an existing file.
 */
async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * Whether a path exists.
 * @param path - the path.
 * @returns true when something is there.
 */
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/**
 * A folder name for a project wiki.
 * @param value - a name or folder.
 * @returns lowercase ASCII letters, digits and dashes.
 */
export function wikiSlug(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

/**
 * `payments-ops` → `Payments Ops`.
 * @param value - a folder or repository name.
 * @returns a display name.
 */
function humanize(value: string): string {
  return value.split(/[-_\s]+/).filter(Boolean).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

/**
 * A short display name for a remote.
 * @param url - the remote.
 * @returns e.g. `github.com/acme/team-wiki`.
 */
export function remoteName(url: string): string {
  const text = url.trim().replace(/\.git$/, '')
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(text)
  if (scp !== null && !text.includes('://')) return `${scp[1] ?? ''}/${scp[2] ?? ''}`
  try {
    const parsed = new URL(text)
    return parsed.protocol === 'file:' ? parsed.pathname : `${parsed.hostname}${parsed.pathname}`
  } catch {
    return text
  }
}

/** A compact local timestamp for ids and branches: `20261119-0932`. */
function stamp(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
}

/**
 * Parse `git diff --name-status -z` output.
 * @param output - the raw output.
 * @returns paths with their change.
 */
function parseNameStatus(output: string): { path: string, status: ChangedFile['status'] }[] {
  const parts = output.split('\0')
  const out: { path: string, status: ChangedFile['status'] }[] = []
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const code = parts[index] ?? ''
    const path = parts[index + 1] ?? ''
    if (path === '') continue
    out.push({ path, status: code.startsWith('A') ? 'added' : code.startsWith('D') ? 'deleted' : 'modified' })
  }
  return out
}

/**
 * Parse `git status --porcelain=v1 -z` output.
 * @param output - the raw output.
 * @returns paths with their two status letters.
 */
function parseStatus(output: string): { path: string, code: string }[] {
  const out: { path: string, code: string }[] = []
  const parts = output.split('\0')
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index] ?? ''
    if (entry.length < 4) continue
    const code = entry.slice(0, 2)
    out.push({ path: entry.slice(3), code })
    if (code.includes('R') || code.includes('C')) index += 1
  }
  return out
}

/**
 * Whether a bundle-relative page path is a wiki page the counts include.
 * @param rel - the path.
 * @returns false for index.md, log.md, files under sources/ and archived pages.
 */
function countsAsPage(rel: string): boolean {
  if (!rel.endsWith('.md')) return false
  if (rel === 'index.md' || rel.endsWith('/index.md') || rel === 'log.md') return false
  return !rel.startsWith('sources/') && !rel.startsWith('archive/')
}

/**
 * Read every page of a project wiki with its review state.
 * @param dir - the wiki folder on disk.
 * @returns the pages, sorted by path.
 */
export async function readWikiPages(dir: string): Promise<WikiPage[]> {
  const pages: WikiPage[] = []
  const now = Date.now()
  const walk = async (folder: string, rel: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (pages.length >= PAGE_CAP) return
      if (entry.name.startsWith('.')) continue
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`
      const full = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (rel === '' && (entry.name === 'sources' || entry.name === 'archive')) continue
        // A nested project wiki is listed on its own.
        if (rel === '' && !BUNDLE_PARTS.has(entry.name) && await isFile(join(full, 'SCHEMA.md'))) continue
        await walk(full, path)
        continue
      }
      if (!countsAsPage(path)) continue
      let source: string
      try {
        source = await readFile(full, 'utf8')
      } catch {
        continue
      }
      const meta = parsePage(source).meta
      const review = reviewState(source)
      const staleAfter = metaText(meta, 'stale_after')
      // Stale on or after stale_after; a value that does not parse is never fresh (OKF §5.5).
      const overdue = review.stage === 'needs_review' || freshness(staleAfter, now) !== 'fresh'
      const type = metaText(meta, 'type')
      pages.push({
        path,
        title: metaText(meta, 'title') ?? path,
        ...type === undefined ? {} : { type },
        ...review.stage === undefined ? {} : { stage: review.stage },
        review: review.state,
        ...review.reviewer === undefined ? {} : { reviewer: review.reviewer },
        ...review.reviewedAt === undefined ? {} : { reviewedAt: review.reviewedAt },
        ...review.generatedBy === undefined ? {} : { generatedBy: review.generatedBy },
        ...review.generatedAt === undefined ? {} : { generatedAt: review.generatedAt },
        tier: review.tier,
        ...review.verifiedBeforeChange === true ? { verifiedBeforeChange: true } : {},
        ...staleAfter === undefined ? {} : { staleAfter },
        overdue,
      })
    }
  }
  await walk(dir, '')
  return pages.sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * Count a wiki's pages by review state.
 * @param pages - its pages.
 * @returns the counts.
 */
export function statsOf(pages: readonly WikiPage[]): WikiStats {
  return {
    pages: pages.length,
    reviewed: pages.filter(page => page.review === 'reviewed').length,
    unreviewed: pages.filter(page => page.review === 'unreviewed').length,
    overdue: pages.filter(page => page.overdue).length,
  }
}

/**
 * Find the project wikis in a checkout: the wiki folder itself when it holds a
 * SCHEMA.md, and each folder directly under it that does. With an empty root,
 * every top-level folder holding a SCHEMA.md (the OKF toolchain's own detection rule).
 * @param repo - the checkout.
 * @param root - the wiki folder, repository-relative.
 * @returns repository-relative folders, sorted.
 */
export async function discoverWikis(repo: string, root: string): Promise<string[]> {
  const base = root === '' ? repo : join(repo, root)
  const found: string[] = []
  if (root !== '' && await isFile(join(base, 'SCHEMA.md'))) found.push(root)
  let entries
  try {
    entries = await readdir(base, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    if (BUNDLE_PARTS.has(entry.name) || (root === '' && NON_BUNDLE_DIRS.has(entry.name))) continue
    if (await isFile(join(base, entry.name, 'SCHEMA.md'))) found.push(root === '' ? entry.name : `${root}/${entry.name}`)
  }
  return found.sort()
}

/**
 * The display name of a project wiki: SCHEMA.md's `wiki_name` extension key,
 * else its folder name, else (for a wiki at the repository's wiki root) the
 * repository name.
 * @param repo - the checkout.
 * @param folder - the wiki folder.
 * @param repoName - the repository name.
 * @returns the name.
 */
async function wikiName(repo: string, folder: string, repoName: string): Promise<string> {
  try {
    const named = metaText(parsePage(await readFile(join(repo, folder, 'SCHEMA.md'), 'utf8')).meta, 'wiki_name')
    if (named !== undefined && named.trim() !== '') return named.trim()
  } catch { /* fall through */ }
  const last = folder.split('/').at(-1) ?? folder
  return humanize(last === 'okf' || last === '' ? repoName : last)
}

/**
 * Open the Team Wiki service.
 * @param options - folders, toolchain and GitHub settings.
 * @returns the service.
 */
export function openTeam(options: TeamOptions): Team {
  const file = join(options.dir, 'team.json')
  const mainDir = join(options.dir, 'main')
  const workDir = join(options.dir, 'work')
  const env = options.env ?? process.env
  let queue: Promise<unknown> = Promise.resolve()
  let pullsCache: { at: number, answer: PullsAnswer } | undefined
  const statsCache = new Map<string, { commit: string, wiki: ProjectWiki, pages: WikiPage[] }>()

  /** Run one change after every change before it. */
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }

  /** The connected hub's token, as of the last load: git in the hub's clones uses it. */
  let hubToken: string | undefined
  const load = async (): Promise<TeamFile> => {
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<TeamFile>
      hubToken = parsed.team === undefined ? undefined : tokenFor(parsed.team.provider)
      if (parsed.v === 1) return { ...parsed, v: 1, maintains: Array.isArray(parsed.maintains) ? parsed.maintains : [] }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    }
    return { v: 1, maintains: [] }
  }

  const save = async (data: TeamFile): Promise<void> => {
    await mkdir(options.dir, { recursive: true })
    const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`
    await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`)
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(temp, file)
        return
      } catch (error) {
        if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(String((error as NodeJS.ErrnoException).code))) throw error
        await new Promise((done) => { setTimeout(done, 40) })
      }
    }
  }

  const tokenFor = (provider: GitProvider): string | undefined => TOKEN_ENV[provider].map(name => env[name]?.trim()).find(value => value !== undefined && value !== '')

  /**
   * The pull request API of the hub's host.
   * @param team - the connected hub.
   * @returns GitHub or Azure DevOps, or undefined for another git host.
   */
  const pullHost = (team: TeamConfig): PullHost | undefined => {
    const token = tokenFor(team.provider)
    const hub = team.provider === 'github' ? parseGitHubRemote(team.url, options.githubHost) : undefined
    if (hub !== undefined) {
      const github = new GitHub(options.githubApi, token, hub)
      return {
        name: 'GitHub',
        tokenEnv: TOKEN_ENV.github[0] ?? 'DSH_OKF_GITHUB_TOKEN',
        login: signal => github.login(signal),
        openOrUpdate: input => github.openOrUpdate(input),
        setLabel: (number, label, present) => github.setLabel(number, label, present),
        openPulls: () => github.openPulls(),
        pullState: number => github.pullState(number),
        closePull: number => github.closePull(number),
        checks: pull => github.checks(pull.headSha),
        headRef: pull => `refs/pull/${String(pull.number)}/head`,
      }
    }
    if (team.provider !== 'azure-devops') return undefined
    let remote: ReturnType<typeof parseRemote>
    try {
      remote = parseRemote(team.url)
    } catch {
      return undefined
    }
    if (remote.owner === undefined || remote.project === undefined) return undefined
    const api = (options.azureApi ?? 'https://dev.azure.com').replace(/\/$/, '')
    const target = { org: remote.owner, project: remote.project, repo: remote.repo }
    const web = `${api}/${[target.org, target.project, '_git', target.repo].map(part => part === '_git' ? part : encodeURIComponent(part)).join('/')}`
    const azure = new AzureDevOps(api, token, target, web)
    return {
      name: 'Azure DevOps',
      tokenEnv: TOKEN_ENV['azure-devops'][0] ?? 'DSH_OKF_AZURE_TOKEN',
      login: signal => azure.login(signal),
      openOrUpdate: input => azure.openOrUpdate(input),
      setLabel: (number, label, present) => azure.setLabel(number, label, present),
      openPulls: () => azure.openPulls(),
      pullState: number => azure.pullState(number),
      closePull: number => azure.closePull(number),
      checks: pull => azure.checks(pull),
      // Azure Repos has no pull/<n>/head ref: the source branch is the head.
      headRef: pull => `refs/heads/${pull.headRef}`,
      setAutoMerge: (number, on) => azure.setAutoMerge(number, on),
    }
  }

  /**
   * Whether a folder is one of the hub's own clones (main/ or a maintenance
   * workspace), not a project's code checkout in `.code/`.
   */
  const hubClone = (cwd: string): boolean => {
    const at = canonical(cwd)
    return at === canonical(mainDir) || dirname(at) === canonical(workDir)
  }

  /**
   * Run git. The hub's clones are partial (`--filter=blob:none`): checkout,
   * switch, stash and merge fetch missing file contents on demand, so git in
   * them always carries the hub's token, even where a call names none.
   */
  const git = (cwd: string, args: string[], token?: string): Promise<string> => {
    const use = token ?? (hubToken !== undefined && hubClone(cwd) ? hubToken : undefined)
    return run(options.git, args, { cwd, timeoutMs: options.timeoutMs, ...use === undefined ? {} : { token: use } })
  }

  const needTeam = (data: TeamFile): TeamConfig => {
    if (data.team === undefined) throw new LibraryError('no-team', 'Connect the team wiki repository first.', 409)
    return data.team
  }

  const baseOf = (data: TeamFile): string => data.team?.ref ?? data.base ?? 'main'

  const repoName = (team: TeamConfig): string => remoteName(team.url).split('/').at(-1) ?? 'wiki'

  /**
   * The projects in a checkout: the hub's AGENTS.md registry when it has one,
   * else every folder holding a SCHEMA.md under the wiki root.
   */
  const projectsIn = async (repo: string, team: TeamConfig): Promise<ProjectInfo[]> => {
    const registry = parseRegistry(await readFile(join(repo, 'AGENTS.md'), 'utf8').catch(() => ''))
    if (registry !== undefined && registry.entries.length > 0) {
      return registry.entries.map(entry => ({
        folder: entry.bundle,
        name: entry.project,
        registered: true,
        ...entry.repos === undefined ? {} : { repos: entry.repos },
        ...entry.summary === undefined ? {} : { summary: entry.summary },
        ...entry.owner === undefined ? {} : { owner: entry.owner },
      }))
    }
    const folders = await discoverWikis(repo, team.root)
    return Promise.all(folders.map(async folder => ({ folder, name: await wikiName(repo, folder, repoName(team)), registered: false })))
  }

  /** When a project's published pages last changed on the base branch. */
  const publishedOf = async (name: string): Promise<ProjectWiki['published']> => {
    const path = publishedDir(name)
    if (!(await exists(join(mainDir, ...path.split('/')))) && !(await isFile(join(mainDir, ...`${path}.md`.split('/'))))) return undefined
    const updated = await git(mainDir, ['log', '-1', '--format=%cs', '--', path, `${path}.md`]).catch(() => '')
    return { path, ...updated === '' ? {} : { updated } }
  }

  /** Every project wiki on the base branch, with counts (cached per commit). */
  /**
   * The commit a bundle folder reflects of each code repository: the newest
   * log.md sync entry (then rotated archive logs, newest year first), else
   * SCHEMA.md's `code_commit` from earlier syncs (when a project had one
   * repository, now its first), else the commit its pages cite most.
   */
  const recordedCommits = async (dir: string, repos: readonly string[]): Promise<Array<{ readonly commit: string, readonly named: boolean } | undefined>> => {
    const rotated = (await readdir(join(dir, 'archive')).catch(() => [] as string[])).filter(name => /^log-\d{4}\.md$/.test(name)).sort().reverse()
    const logs = await Promise.all([join(dir, 'log.md'), ...rotated.map(name => join(dir, 'archive', name))].map(path => readFile(path, 'utf8').catch(() => '')))
    const out: Array<{ readonly commit: string, readonly named: boolean } | undefined> = repos.map(repo => logCommit(logs, repos, repo))
    if (out.every(item => item !== undefined)) return out
    const fromSchema = schemaCommit(await readFile(join(dir, 'SCHEMA.md'), 'utf8').catch(() => ''))
    if (out.length > 0 && out[0] === undefined && fromSchema !== undefined) out[0] = { commit: fromSchema, named: false }
    if (out.every(item => item !== undefined)) return out
    const pages = await bundleFrontmatters(dir)
    return out.map((item, index) => {
      if (item !== undefined) return item
      const repo = repos[index] ?? ''
      // With several repositories only a link into this one says anything about it.
      const commit = citedCommit(pages.map(page => repos.length === 1 ? page.frontmatter : page.frontmatter.split('\n').filter(line => mentionsRepo(line, repo)).join('\n')))
      return commit === undefined ? undefined : { commit, named: false }
    })
  }

  /** Every page of a bundle folder (captures and archive left out) with its frontmatter text. */
  const bundleFrontmatters = async (dir: string): Promise<{ path: string, frontmatter: string }[]> => {
    const out: { path: string, frontmatter: string }[] = []
    const walk = async (folder: string, rel: string): Promise<void> => {
      const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (out.length >= PAGE_CAP || entry.name.startsWith('.')) continue
        const path = rel === '' ? entry.name : `${rel}/${entry.name}`
        if (entry.isDirectory()) {
          if (rel === '' && (entry.name === 'sources' || entry.name === 'archive')) continue
          await walk(join(folder, entry.name), path)
        } else if (entry.name.endsWith('.md')) {
          out.push({ path, frontmatter: frontmatterOf(await readFile(join(folder, entry.name), 'utf8').catch(() => '')) })
        }
      }
    }
    await walk(dir, '')
    return out
  }

  /** A wiki with what Refresh last saw of its code repositories. */
  const withCode = (data: TeamFile, wiki: ProjectWiki): ProjectWiki => {
    if (wiki.code === undefined) return wiki
    const read = wiki.code.some(item => item.recorded !== undefined)
    return {
      ...wiki,
      code: wiki.code.map((item) => {
        const seen = data.code?.[repoKey(item.repo)]
        if (seen === undefined) return item
        // Also a repository the wiki has not read, when it has read the project's others (it was just added).
        const behind = seen.head !== undefined && (item.recorded === undefined ? read : !sameCommit(item.recorded, seen.head))
        return {
          ...item,
          ...seen.head === undefined ? {} : { head: seen.head },
          checkedAt: seen.checkedAt,
          ...seen.error === undefined ? {} : { error: seen.error },
          ...behind ? { behind: true } : {},
        }
      }),
    }
  }

  /** The repositories AGENTS.md text registers for a project. */
  const reposFor = (source: string, folder: string): readonly string[] => parseRegistry(source)?.entries.find(entry => entry.bundle === folder)?.repos ?? []

  /**
   * A project's code repositories as its open round has them: the base
   * branch's, plus what the round added to its own AGENTS.md, less what it
   * removed there. (A round started before someone else's change merged has an
   * older AGENTS.md; that is not a removal.)
   */
  const roundRepos = async (data: TeamFile, record: MaintainRecord): Promise<string[]> => {
    const here = reposFor(await readFile(join(record.workspace, 'AGENTS.md'), 'utf8').catch(() => ''), record.wiki)
    const main = reposFor(await readFile(join(mainDir, 'AGENTS.md'), 'utf8').catch(() => ''), record.wiki)
    if (data.team === undefined || record.isNew === true || here.join('\n') === main.join('\n')) return uniqueRepos([...here])
    const start = record.baseCommit === undefined ? undefined : await git(record.workspace, ['show', `${record.baseCommit}:AGENTS.md`]).catch(() => undefined)
    const base = start === undefined ? main : reposFor(start, record.wiki)
    const has = (list: readonly string[], repo: string): boolean => list.some(item => repoKey(item) === repoKey(repo))
    return uniqueRepos([...main.filter(repo => has(here, repo) || !has(base, repo)), ...here.filter(repo => !has(base, repo))])
  }

  /** The repositories a person typed: trimmed, each once; one field may hold several URLs. */
  const cleanRepos = (repos: readonly string[]): string[] => {
    const out = uniqueRepos(repos.flatMap(repo => splitRepos(repo.trim().slice(0, 2000))))
    if (out.length > REPO_CAP) throw new LibraryError('too-many', `A project wiki takes at most ${String(REPO_CAP)} code repositories.`)
    return out
  }

  /** AGENTS.md with a registry: the first one lists the bundles the repository already has, or they would drop out of the list. */
  const seedRegistry = (source: string, projects: readonly ProjectInfo[]): string => parseRegistry(source) === undefined
    ? projects.reduce((text, project) => addRegistryRow(text, { project: project.name, bundle: project.folder }), source)
    : source

  /** Where a code repository is, and with which token it is read. */
  const codeRemote = (url: string, name: string): { url: string, provider: GitProvider } => {
    if (!/^(https?:\/\/|[\w.-]+@[\w.-]+:|ssh:\/\/)\S+$/.test(url)) {
      throw new LibraryError('no-repo', `"${url}", listed as a code repository of ${name}, is not a git URL (https or ssh).`, 409)
    }
    let remote: ReturnType<typeof parseRemote>
    try {
      remote = parseRemote(url)
    } catch (error) {
      throw new LibraryError('bad-url', (error as Error).message)
    }
    return { url, provider: parseGitHubRemote(url, options.githubHost) !== undefined ? 'github' : remote.provider }
  }

  /** The code repositories of a project, which needs at least one. */
  const codeRemotes = (repos: readonly string[], name: string): Array<{ url: string, provider: GitProvider }> => {
    if (repos.length === 0) throw new LibraryError('no-repo', `${name} has no code repository URL in the AGENTS.md registry. Add one on the project's page first.`, 409)
    return repos.map(repo => codeRemote(repo, name))
  }

  /** A repository's latest commit (`git ls-remote`, no clone). */
  const headOf = async (remote: { url: string, provider: GitProvider }): Promise<string | undefined> =>
    /^([0-9a-f]{40})\s/.exec(await git(options.dir, ['ls-remote', '--', remote.url, 'HEAD'], tokenFor(remote.provider)))?.[1]

  /** Ask each registered code repository for its latest commit (`git ls-remote`, no clone). */
  const checkCode = async (data: TeamFile): Promise<void> => {
    const repos = new Map((await listWikis(data)).flatMap(({ wiki }) => (wiki.missing === true ? [] : wiki.repos ?? []).map(repo => [repoKey(repo), { repo, name: wiki.name }])))
    const checkedAt = new Date().toISOString()
    const code: NonNullable<TeamFile['code']> = {}
    await Promise.all([...repos].map(async ([key, { repo, name }]) => {
      try {
        const head = await headOf(codeRemote(repo, name))
        code[key] = head === undefined ? { checkedAt, error: 'no HEAD' } : { head, checkedAt }
      } catch (error) {
        code[key] = { checkedAt, error: (error as Error).message.split('\n')[0]?.slice(0, 200) ?? 'failed' }
      }
    }))
    data.code = code
  }

  const listWikis = async (data: TeamFile): Promise<{ wiki: ProjectWiki, pages: WikiPage[] }[]> => {
    if (data.team === undefined || !(await exists(mainDir))) return []
    const team = data.team
    const commit = data.commit ?? ''
    const projects = await projectsIn(mainDir, team)
    const out: { wiki: ProjectWiki, pages: WikiPage[] }[] = []
    for (const project of projects) {
      const folder = project.folder
      const open = data.maintains.find(record => record.wiki === folder && record.closed === undefined)
      const cached = statsCache.get(folder)
      if (cached !== undefined && cached.commit === commit && commit !== '') {
        out.push({ wiki: { ...cached.wiki, ...open === undefined ? {} : { maintainId: open.id } }, pages: cached.pages })
        continue
      }
      const missing = !(await exists(join(mainDir, ...folder.split('/'))))
      const pages = missing ? [] : await readWikiPages(join(mainDir, ...folder.split('/')))
      const published = await publishedOf(project.name)
      const repos = project.repos ?? []
      const recorded = missing || repos.length === 0 ? undefined : await recordedCommits(join(mainDir, ...folder.split('/')), repos)
      const code = recorded === undefined ? undefined : repos.map((repo, index) => ({ repo, ...recorded[index] === undefined ? {} : { recorded: recorded[index].commit } }))
      const base: ProjectWiki = { ...project, stats: statsOf(pages), ...missing ? { missing: true } : {}, ...published === undefined ? {} : { published }, ...code === undefined ? {} : { code } }
      statsCache.set(folder, { commit, wiki: base, pages })
      out.push({ wiki: { ...base, ...open === undefined ? {} : { maintainId: open.id } }, pages })
    }
    return out
  }

  const status = async (): Promise<TeamStatus> => {
    let data = await load()
    if (data.team === undefined && options.preset !== undefined) {
      try {
        return await connect(options.preset)
      } catch (error) {
        console.warn('[okf] team wiki preset could not be connected:', error)
        data = await load()
      }
    }
    const wikis = await Promise.all((await listWikis(data)).map(async ({ wiki }): Promise<ProjectWiki> => {
      const known = withCode(data, wiki)
      const open = data.maintains.find(record => record.id === wiki.maintainId)
      if (open === undefined || !(await isFile(join(open.workspace, 'AGENTS.md')))) return known
      const repos = await roundRepos(data, open)
      return repos.join('\n') === (wiki.repos ?? []).join('\n') ? known : { ...known, roundRepos: repos }
    }))
    // Records whose workspace a person deleted by hand are not offered again.
    const maintains = data.maintains.filter(record => record.closed === undefined)
    return {
      ...data.team === undefined ? {} : { team: data.team, baseBranch: baseOf(data) },
      ...data.commit === undefined ? {} : { commit: data.commit },
      ...data.empty === true ? { empty: true } : {},
      ...data.refreshedAt === undefined ? {} : { refreshedAt: data.refreshedAt },
      wikis,
      maintains,
      finished: data.maintains.filter(record => record.closed !== undefined),
      hasToken: data.team === undefined ? false : tokenFor(data.team.provider) !== undefined,
      ...options.allowDiscard === true ? { allowDiscard: true } : {},
      ...options.agentDraft === true ? { agentDraft: true } : {},
    }
  }

  /** Bring `main/` to the remote's base branch. */
  const syncMain = async (data: TeamFile): Promise<void> => {
    const team = needTeam(data)
    const token = tokenFor(team.provider)
    const base = baseOf(data)
    try {
      await git(mainDir, ['fetch', '--quiet', '--prune', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`], token)
    } catch (error) {
      // An empty repository has no branch to fetch yet.
      const heads = await git(mainDir, ['ls-remote', '--heads', 'origin'], token).catch(() => undefined)
      if (heads !== '') throw error
      Object.assign(data, { empty: true, commit: undefined, refreshedAt: new Date().toISOString() })
      return
    }
    await git(mainDir, ['checkout', '--quiet', '--force', '--detach', `origin/${base}`])
    data.commit = await git(mainDir, ['rev-parse', 'HEAD'])
    data.refreshedAt = new Date().toISOString()
    delete data.empty
  }

  /**
   * After a round's pull request merged, move its workspace's `origin/<base>`
   * to the merged base branch, so a diff of the branch against it (the
   * session's Local changes view) no longer lists what already merged.
   */
  const fetchBaseInto = async (data: TeamFile, record: MaintainRecord): Promise<void> => {
    const team = needTeam(data)
    const base = baseOf(data)
    await git(record.workspace, ['fetch', '--quiet', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`], tokenFor(team.provider))
      .catch((error: unknown) => { console.warn(`[okf] could not fetch origin/${base} into ${record.workspace}:`, error) })
  }

  const connect = (request: { url: string, ref?: string, root?: string }): Promise<TeamStatus> => serial(async () => {
    const remote = (() => {
      try {
        return parseRemote(request.url)
      } catch (error) {
        throw new LibraryError('bad-url', (error as Error).message)
      }
    })()
    const ref = request.ref?.trim() || undefined
    if (ref !== undefined && (ref.startsWith('-') || /\s|\.\./.test(ref))) throw new LibraryError('bad-ref', 'That is not a branch name.')
    const root = cleanRepoPath(request.root ?? '') ?? ''
    // A GitHub Enterprise host is GitHub too: its pull requests and token are GitHub's.
    const provider: GitProvider = parseGitHubRemote(request.url, options.githubHost) !== undefined ? 'github' : remote.provider
    const token = tokenFor(provider)
    hubToken = token
    await mkdir(options.dir, { recursive: true })
    const temp = join(options.dir, `main.${randomBytes(3).toString('hex')}.tmp`)
    const clone = (branch: string | undefined): Promise<string> => git(options.dir, ['clone', '--quiet', '--filter=blob:none', ...branch === undefined ? [] : ['--branch', branch], '--', request.url.trim(), temp], token)
    try {
      await clone(ref)
    } catch (error) {
      await rm(temp, { recursive: true, force: true })
      if (ref === undefined) throw error
      // `--branch` fails on an empty repository; a plain clone tells the two apart.
      const empty = await clone(undefined).then(async () => git(temp, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => false, () => true), () => false)
      if (!empty) {
        await rm(temp, { recursive: true, force: true })
        throw error
      }
    }
    await rm(mainDir, { recursive: true, force: true })
    await rename(temp, mainDir)
    const data = await load()
    // A new, empty repository clones fine but has no commit and no branch yet.
    const empty = await git(mainDir, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => false, () => true)
    const base = ref ?? (empty
      ? 'main'
      : await git(mainDir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).then(value => value.replace(/^origin\//, ''), () => undefined)
        ?? await git(mainDir, ['rev-parse', '--abbrev-ref', 'HEAD']))
    // Workspaces of another repository are not this hub's: they leave the list (their folders stay on disk).
    if (data.team !== undefined && data.team.url !== request.url.trim()) {
      for (const record of data.maintains) if (record.closed === undefined) Object.assign(record, { closed: 'closed' })
    }
    data.team = { url: request.url.trim(), provider, ...ref === undefined ? {} : { ref }, root, name: remoteName(request.url), connectedAt: new Date().toISOString() }
    data.base = base
    if (empty) {
      data.empty = true
      delete data.commit
    } else {
      delete data.empty
      await git(mainDir, ['checkout', '--quiet', '--detach'])
      data.commit = await git(mainDir, ['rev-parse', 'HEAD'])
    }
    data.refreshedAt = new Date().toISOString()
    statsCache.clear()
    pullsCache = undefined
    await save(data)
    return status()
  })

  /**
   * Reconcile an open round against the host PR state and the current `main/`
   * checkout: closes rounds whose PR merged/closed, whose `isNew` wiki now
   * exists on the base branch, or whose branch commits are ancestors of base.
   */
  const reconcileRecord = async (
    data: TeamFile,
    record: MaintainRecord,
    opts?: { checkPr?: boolean, openPulls?: readonly PullSummary[] },
  ): Promise<{ changed: boolean, merged: boolean }> => {
    if (record.closed !== undefined) return { changed: false, merged: false }
    if (!(await exists(join(record.workspace, '.git')))) {
      Object.assign(record, { closed: 'closed' })
      return { changed: true, merged: false }
    }
    const team = needTeam(data)
    const host = pullHost(team)
    if (opts?.checkPr !== false && record.pr !== undefined && host !== undefined) {
      const stillOpen = opts?.openPulls?.some(pull => pull.number === record.pr?.number) ?? false
      if (!stillOpen) {
        const state = await host.pullState(record.pr.number).catch(() => 'open' as const)
        if (state !== 'open') {
          Object.assign(record, { closed: state })
          if (state === 'merged') await fetchBaseInto(data, record)
          return { changed: true, merged: state === 'merged' }
        }
      }
    }
    // Fallback when PR state wasn't tracked or couldn't be queried (e.g. merged
    // directly on GitHub without DSH_OKF_GITHUB_TOKEN):
    if (record.isNew === true && await exists(join(mainDir, ...record.wiki.split('/'), 'SCHEMA.md'))) {
      Object.assign(record, { closed: 'merged' })
      await fetchBaseInto(data, record)
      return { changed: true, merged: true }
    }
    if (record.baseCommit !== undefined) {
      const head = await git(record.workspace, ['rev-parse', 'HEAD']).catch(() => undefined)
      if (head !== undefined && head !== record.baseCommit) {
        const base = baseOf(data)
        if (data.commit !== undefined) {
          const remoteBase = await git(record.workspace, ['rev-parse', '--verify', '--quiet', `origin/${base}`]).catch(() => '')
          if (remoteBase !== data.commit) await fetchBaseInto(data, record)
        }
        const ancestor = await git(record.workspace, ['merge-base', '--is-ancestor', head, `origin/${base}`]).then(() => true, () => false)
        if (ancestor) {
          Object.assign(record, { closed: 'merged' })
          return { changed: true, merged: true }
        }
      }
    }
    return { changed: false, merged: false }
  }

  const refresh = (): Promise<TeamStatus> => serial(async () => {
    const data = await load()
    await syncMain(data)
    for (const record of data.maintains) {
      await reconcileRecord(data, record, { checkPr: true })
    }
    await checkCode(data)
    // Tidy what the older one-folder-per-round layout left behind.
    for (const folder of new Set(data.maintains.filter(record => record.closed !== undefined).map(record => record.wiki))) {
      await sweepOld(data, folder, canonical(workspaceDirOf(folder)))
    }
    pullsCache = undefined
    await save(data)
    return status()
  })

  const wiki = async (folder: string): Promise<WikiDetail> => {
    const data = await load()
    const found = (await listWikis(data)).find(item => item.wiki.folder === folder)
    if (found === undefined) throw new LibraryError('unknown-wiki', `There is no project wiki at ${folder} on the base branch.`, 404)
    return { wiki: found.wiki, pages: found.pages }
  }

  /** Which project wiki a repository path belongs to, if any. */
  const wikiOfPath = (path: string, projects: readonly ProjectInfo[], added: readonly string[]): string | undefined => {
    // Pages kb-publish rendered for a project belong to that project.
    const published = publishedProject(path)
    if (published !== undefined) {
      return projects.find(project => adoName(project.name) === published || wikiSlug(project.name) === wikiSlug(published))?.folder
    }
    // A wiki the pull request adds is not on the base branch yet: its new SCHEMA.md marks it.
    const known = [...projects.map(project => project.folder), ...added]
    return known.sort((a, b) => b.length - a.length).find(folder => folder === '' || path.startsWith(`${folder}/`))
  }

  /** Files of a commit range, with the text before and after. */
  const changedFiles = async (repo: string, from: string, to: string | undefined, token: string | undefined): Promise<ChangedFile[]> => {
    const listing = parseNameStatus(await git(repo, ['diff', '--name-status', '--no-renames', '-z', from, ...to === undefined ? [] : [to]], token))
    const files: ChangedFile[] = []
    for (const change of listing) {
      const before = change.status === 'added' ? undefined : await git(repo, ['show', `${from}:${change.path}`], token).catch(() => undefined)
      const after = change.status === 'deleted'
        ? undefined
        : to === undefined
          ? await readFile(join(repo, change.path), 'utf8').catch(() => undefined)
          : await git(repo, ['show', `${to}:${change.path}`], token).catch(() => undefined)
      files.push({ path: change.path, status: change.status, ...before === undefined ? {} : { before }, ...after === undefined ? {} : { after } })
    }
    return files
  }

  const pulls = (force = false): Promise<PullsAnswer> => {
    if (!force && pullsCache !== undefined && Date.now() - pullsCache.at < PULLS_TTL_MS) return Promise.resolve(pullsCache.answer)
    return serial(async () => {
      const data = await load()
      const team = needTeam(data)
      const at = new Date().toISOString()
      const host = pullHost(team)
      if (host === undefined) return { pulls: [], at, note: 'not-github' }
      const token = tokenFor(team.provider)
      const base = baseOf(data)
      const open = (await host.openPulls()).filter(pull => pull.baseRef === base)
      const projects = await projectsIn(mainDir, team)
      let note: string | undefined
      try {
        await git(mainDir, ['fetch', '--quiet', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`, ...open.map(pull => `+${host.headRef(pull)}:refs/okf-pr/${String(pull.number)}`)], token)
      } catch (error) {
        note = `fetch-failed: ${(error as Error).message}`
      }
      let changed = false
      const views: PullView[] = []
      for (const pull of open) {
        const ref = `refs/okf-pr/${String(pull.number)}`
        let files: ChangedFile[] = []
        let judged = false
        try {
          const mergeBase = await git(mainDir, ['merge-base', `origin/${base}`, ref])
          files = await changedFiles(mainDir, mergeBase, ref, token)
          judged = true
        } catch { /* listed without a verdict */ }
        const added = files.filter(file => file.status === 'added' && file.path.endsWith('/SCHEMA.md')).map(file => file.path.slice(0, -'/SCHEMA.md'.length))
        const wikis = [...new Set(files.map(file => wikiOfPath(file.path, projects, added)).filter((folder): folder is string => folder !== undefined))]
        const record = data.maintains.find(candidate => candidate.closed === undefined && candidate.branch === pull.headRef)
        if (record !== undefined && record.pr === undefined) {
          Object.assign(record, { pr: { number: pull.number, url: pull.url } })
          changed = true
        }
        if (judged && wikis.length === 0 && record === undefined) continue
        let eligible = false
        let reasons: string[]
        if (!judged) {
          reasons = ['its changes could not be read']
        } else if (wikis.length > 1) {
          reasons = [`touches ${String(wikis.length)} project wikis: ${wikis.join(', ')}`]
        } else {
          const verdict = judge(wikis[0] ?? team.root, files)
          eligible = verdict.eligible
          reasons = verdict.reasons
        }
        const checks = await host.checks(pull).catch(() => 'unknown' as const)
        views.push({
          number: pull.number,
          title: pull.title,
          url: pull.url,
          author: pull.author,
          draft: pull.draft,
          branch: pull.headRef,
          updatedAt: pull.updatedAt,
          labels: pull.labels,
          wikis,
          checks,
          eligible,
          reasons,
          files: files.length,
          ...record === undefined ? {} : { maintainId: record.id },
        })
      }
      // A maintenance workspace whose pull request merged or closed is done.
      let merged = false
      for (const record of data.maintains) {
        if (record.pr === undefined || record.closed !== undefined || open.some(pull => pull.number === record.pr?.number)) continue
        const res = await reconcileRecord(data, record, { checkPr: true, openPulls: open })
        if (res.changed) changed = true
        if (res.merged) merged = true
      }
      // A merged pull request moved the base branch: bring main/ up to it so
      // the wiki list shows what merged without a manual refresh. Also sync
      // when there are untracked open rounds (no PR recorded yet, e.g. merged
      // directly on GitHub without a token).
      let mainMoved = false
      const hasUntracked = data.maintains.some(record => record.closed === undefined && record.pr === undefined)
      if (merged || hasUntracked) {
        const before = data.commit
        try {
          await syncMain(data)
          mainMoved = data.commit !== before
        } catch (error) {
          console.warn('[okf] could not update the base branch after a merge:', error)
        }
        for (const record of data.maintains) {
          if (record.closed !== undefined) continue
          const res = await reconcileRecord(data, record, { checkPr: false })
          if (res.changed) changed = true
        }
      }
      if (changed || mainMoved) await save(data)
      const answer: PullsAnswer = { pulls: views, at, ...note === undefined ? {} : { note }, ...changed || mainMoved ? { statusChanged: true } : {} }
      // Later cached reads have nothing new to report.
      pullsCache = { at: Date.now(), answer: { pulls: views, at, ...note === undefined ? {} : { note } } }
      return answer
    })
  }

  /** The library entry that lets a session in the workspace edit the wiki. */
  const entryFor = (record: MaintainRecord): LibraryEntry => ({
    id: record.entryId,
    name: `${record.wikiName} · maintain`,
    root: join(record.workspace, ...record.wiki.split('/')),
    origin: { kind: 'local' },
    addedAt: record.createdAt,
    workspace: record.workspace,
    team: { maintainId: record.id, wiki: record.wiki, project: record.wikiName },
  })

  /**
   * Each of the project's code repositories at its latest commit, read-only
   * in its own folder under `.code/` in the maintenance workspace
   * (git-ignored there). Kept between rounds with its history (but no file
   * contents until read), so a sync can diff.
   */
  const prepareCode = async (record: MaintainRecord): Promise<CodeCheckout[]> => {
    const remotes = codeRemotes(await roundRepos(await load(), record), record.wikiName)
    // Never part of a wiki pull request.
    const exclude = join(record.workspace, '.git', 'info', 'exclude')
    const excluded = await readFile(exclude, 'utf8').catch(() => '')
    if (!/^\/?\.code\/?$/m.test(excluded)) {
      await mkdir(join(exclude, '..'), { recursive: true })
      await writeFile(exclude, `${excluded.replace(/\s*$/, '')}${excluded.trim() === '' ? '' : '\n'}/.code/\n`)
    }
    const base = join(record.workspace, '.code')
    await mkdir(base, { recursive: true })
    // A repository keeps the folder an earlier round cloned it into; one whose repository is gone from the project goes.
    const place = new Map<string, string>()
    for (const entry of await readdir(base, { withFileTypes: true })) {
      const dir = join(base, entry.name)
      if (!entry.isDirectory() || !(await exists(join(dir, '.git')))) continue
      const url = await git(dir, ['config', '--get', 'remote.origin.url']).catch(() => '')
      if (remotes.some(remote => remote.url === url) && !place.has(url) && !(await exists(join(dir, '.git', 'shallow')))) place.set(url, entry.name)
      else await rm(dir, { recursive: true, force: true }).catch((error: unknown) => { console.warn(`[okf] could not remove the old checkout ${dir}:`, error) })
    }
    const reused = new Set(place.keys())
    const own = wikiSlug(record.wiki.split('/').at(-1) ?? record.wiki) || 'code'
    for (const { url } of remotes) {
      if (place.has(url)) continue
      const name = remotes.length === 1 ? own : wikiSlug(repoLabel(url)) || own
      const taken = new Set(place.values())
      let seg = name
      for (let count = 2; taken.has(seg); count += 1) seg = `${name}-${String(count)}`
      place.set(url, seg)
    }
    // All of them finish before a failure is reported: none is left running into the next attempt.
    const results = await Promise.allSettled(remotes.map(async ({ url, provider }): Promise<CodeCheckout> => {
      const token = tokenFor(provider)
      const seg = place.get(url) ?? own
      const target = join(base, seg)
      if (reused.has(url)) {
        await git(target, ['fetch', '--quiet', 'origin', 'HEAD'], token)
        await git(target, ['checkout', '--quiet', '--force', '--detach', 'FETCH_HEAD'], token)
      } else {
        await rm(target, { recursive: true, force: true })
        await git(base, ['clone', '--quiet', '--filter=blob:none', '--single-branch', '--', url, seg], token)
      }
      return { url, rel: `.code/${seg}`, target, commit: await git(target, ['rev-parse', 'HEAD']), token }
    }))
    const failures = results.flatMap((result, index) => result.status === 'rejected' ? [`${remotes.length === 1 ? '' : `${remotes[index]?.url ?? ''}: `}${(result.reason as Error).message}`] : [])
    if (failures.length > 0) throw new LibraryError('code-failed', failures.join('\n'), 502)
    return results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
  }

  /**
   * Record in the workspace's log.md which commit of each repository the wiki
   * now reflects, and drop the `code_commit` an earlier sync left in SCHEMA.md (once).
   */
  const recordCommits = async (record: MaintainRecord, entries: ReadonlyArray<{ commit: string, repo: string, from?: string }>): Promise<void> => {
    const bundle = join(record.workspace, ...record.wiki.split('/'))
    const log = join(bundle, 'log.md')
    let text = await readFile(log, 'utf8').catch(() => undefined)
    // Each entry goes on top, so the last one written is the project's first repository.
    for (const entry of [...entries].reverse()) text = addLogCommit(text, entry, today())
    if (text !== undefined) await writeFile(log, text)
    // Earlier Initialize runs asked for GitHub-shaped links (`…/_git/<repo>/blob/<sha>/<path>`),
    // which Azure DevOps answers with a 404: rewrite them while the pages are open anyway.
    let fixed = 0
    for (const page of await bundleFrontmatters(bundle)) {
      const file = join(bundle, ...page.path.split('/'))
      const text = await readFile(file, 'utf8').catch(() => undefined)
      if (text === undefined) continue
      const out = fixSourceLinks(text)
      if (out.count === 0) continue
      await writeFile(file, out.text)
      fixed += out.count
    }
    if (fixed > 0) await writeFile(log, addLogLine(await readFile(log, 'utf8'), `* **Fix**: rewrote ${String(fixed)} Azure DevOps source link${fixed === 1 ? '' : 's'} from \`/blob/<sha>/<path>\` to \`?path=/<path>&version=GC<sha>\`, the form Azure DevOps serves.`, today()))
    const schema = join(bundle, 'SCHEMA.md')
    const before = await readFile(schema, 'utf8').catch(() => undefined)
    if (before === undefined) return
    const after = dropSchemaCommit(before)
    if (after !== before) await writeFile(schema, after)
  }

  /**
   * Check out a project's code and write the session's read-through task.
   * @param record - the round.
   * @param ready - the checkouts, when they are already up to date.
   */
  const checkoutCode = async (record: MaintainRecord, ready?: readonly CodeCheckout[]): Promise<NonNullable<MaintainAnswer['initialize']>> => {
    const codes = ready ?? await prepareCode(record)
    await recordCommits(record, codes.map(code => ({ commit: code.commit, repo: code.url })))
    const folder = record.wiki
    const several = codes.length > 1
    const [first] = codes
    const prompt = [
      skillPreamble(folder),
      '',
      `Initialize the ${record.wikiName} project wiki (the OKF bundle \`${folder}/\`) from the project's code.`,
      '',
      ...several
        ? [
            `The project's code is in ${String(codes.length)} repositories, each checked out read-only. Read all of them through before writing:`,
            ...codes.map(code => `- \`${code.rel}/\`: ${code.url} at ${code.commit.slice(0, 10)}`),
            '',
            'In each repository:',
          ]
        : [`The code is checked out read-only at \`${first?.rel ?? ''}/\` (${first?.url ?? ''} at ${first?.commit.slice(0, 10) ?? ''}). Read it through before writing:`],
      '1. Survey: the directory tree, README and docs, build and dependency files, entry points, configuration, CI, and tests.',
      '2. Then read the main modules in full, following the code from the entry points.',
      '',
      `Write these pages in \`${folder}/\`, following its SCHEMA.md: at the bundle root, or in the folders SCHEMA.md lists under Folders (never one folder per type). If the wiki will hold more than about 20 pages, propose topic folders, one per main module, in SCHEMA.md's Folders first. All pages are unreviewed drafts (status: draft, generated: { by: "${options.agentActor}", at: "<now as an RFC 3339 date-time>" }):`,
      '- an overview: what the project is for, who uses it, its main flows;',
      ...several ? ['- which repository does what, and how they depend on and call each other;'] : [],
      '- the architecture: the components, how they talk to each other, where data lives;',
      '- one page per main module or service: its job, key files, interfaces and dependencies;',
      '- the data model and the important entities;',
      '- how to build, run, test and deploy it, with the exact commands;',
      '- conventions, pitfalls and open questions you noticed.',
      'Give each page a type from SCHEMA.md\'s Type registry. If none fits, stop and ask me which type to use; add a new type to the registry only after I agree. The same goes for frontmatter properties: use OKF\'s own and those in SCHEMA.md\'s Property registry, and put facts such as versions, sizes, endpoints and states in the body.',
      '',
      `Back every claim with the code: list the files a page relies on in its \`sources\`, ${several ? 'each by its URL in its own repository at the commit given below' : `each by its URL at this commit (resource: ${sourceTemplate(first?.url ?? '', first?.commit ?? '')})`}, and cite each claim with a footnote whose label is the source id. Never copy a source into the wiki: no capture pages, nothing under \`${folder}/sources/\` (lint fails on a Markdown copy). Summarize; do not copy code wholesale.`,
      ...several ? codes.map(code => `- ${repoLabel(code.url)}: resource: ${sourceTemplate(code.url, code.commit)}`) : [],
      `Link the pages to each other with relative links, then run \`node ${options.okfScript} links --bundle ${folder}\`, \`index\` and \`lint\`, and fix what lint reports.`,
      `Never edit anything under \`.code/\`. When you are done, give me a short summary of what you wrote and what you were unsure about; I will press Open pull request.`,
    ].join('\n')
    return { checkouts: codes.map(code => ({ code: code.rel, repo: code.url, commit: code.commit })), prompt }
  }

  /** Maintain, or, for a project still in its setup pull request (not on the base branch yet), its open workspace. */
  const openRound = (folder: string): Promise<MaintainAnswer> => maintain(folder).catch(async (error: unknown) => {
    const data = await load()
    const record = data.maintains.find(item => item.wiki === folder && item.closed === undefined)
    if (record === undefined) throw error
    return { record, entry: await options.library.put(entryFor(record)), workspace: record.workspace, created: false }
  })

  const initialize = async (folder: string): Promise<MaintainAnswer> => {
    const opened = await openRound(folder)
    const init = await serial(() => checkoutCode(opened.record))
    return { ...opened, initialize: init }
  }

  /**
   * Sync from code: bring the project's code up to date in its workspace,
   * diff each repository against the commit the wiki records for it, and
   * write the task that updates the pages the changes affect. A repository
   * without a usable recorded commit (one just added) is read through in the
   * same task; when that is all of them it falls back to Initialize's read-through.
   */
  const sync = async (folder: string): Promise<SyncAnswer> => {
    // Nothing new in the code: say so without starting a round.
    const early = await serial(async (): Promise<SyncedRepo[] | undefined> => {
      const data = await load()
      const project = (await projectsIn(mainDir, needTeam(data))).find(candidate => candidate.folder === folder)
      if (project === undefined) return undefined
      const open = data.maintains.find(record => record.wiki === folder && record.closed === undefined)
      const here = open !== undefined && await exists(join(open.workspace, '.git')) ? open : undefined
      const remotes = codeRemotes(here === undefined ? project.repos ?? [] : await roundRepos(data, here), project.name)
      const recorded = await recordedCommits(here === undefined ? join(mainDir, ...folder.split('/')) : join(here.workspace, ...folder.split('/')), remotes.map(remote => remote.url))
      if (recorded.some(item => item === undefined)) return undefined
      const heads = await Promise.all(remotes.map(remote => headOf(remote).catch(() => undefined)))
      const same = remotes.flatMap(({ url }, index): SyncedRepo[] => {
        const head = heads[index]
        const from = recorded[index]?.commit
        return head !== undefined && from !== undefined && sameCommit(from, head) ? [{ repo: url, state: 'same', from, to: head, files: 0 }] : []
      })
      return same.length === remotes.length ? same : undefined
    })
    if (early !== undefined) return { upToDate: true, repos: early }
    const opened = await openRound(folder)
    const answer = await serial(async (): Promise<NonNullable<MaintainAnswer['sync']> & { init?: MaintainAnswer['initialize'] }> => {
      const record = opened.record
      const bundle = join(record.workspace, ...record.wiki.split('/'))
      const codes = await prepareCode(record)
      const urls = codes.map(code => code.url)
      const recorded = await recordedCommits(bundle, urls)
      const pages = await bundleFrontmatters(bundle)
      const plan: Array<{ code: CodeCheckout, state: SyncedRepo['state'], task: SyncTaskRepo }> = []
      for (const [index, code] of codes.entries()) {
        const from = recorded[index]?.commit
        const task = { url: code.url, code: code.rel, to: code.commit, commits: [], changes: [], affected: [], resource: sourceTemplate(code.url, code.commit) }
        const known = from !== undefined && await git(code.target, ['cat-file', '-e', `${from}^{commit}`]).then(() => true, () => false)
        if (!known) {
          // Nothing to diff from: this one is read through.
          plan.push({ code, state: 'new', task })
        } else if (sameCommit(from, code.commit)) {
          plan.push({ code, state: 'same', task: { ...task, from: code.commit } })
        } else {
          const changes = parseCodeChanges(await git(code.target, ['diff', '--name-status', '-z', '-M', from, code.commit], code.token))
          const commits = (await git(code.target, ['log', '--no-decorate', '--format=%h %s', `${from}..${code.commit}`])).split('\n').filter(line => line !== '')
          const affected = affectedPages(pages.map(page => ({ path: page.path, frontmatter: linesAbout(page.frontmatter, urls, code.url) })), changes)
          plan.push({ code, state: 'changed', task: { ...task, from, commits, changes, affected } })
        }
      }
      const info = {
        repos: plan.map(({ code, state, task }): SyncedRepo => ({ repo: code.url, state, ...task.from === undefined ? {} : { from: task.from }, to: code.commit, files: task.changes.length })),
        files: plan.reduce((sum, { task }) => sum + task.changes.length, 0),
        pages: new Set(plan.flatMap(({ task }) => task.affected.map(page => page.path))).size,
      }
      // The wiki has read none of it: read it all through, as Initialize does.
      if (plan.every(item => item.state === 'new')) return { ...info, fallback: true, init: await checkoutCode(record, codes) }
      if (plan.every(item => item.state === 'same')) return { ...info, upToDate: true }
      // An unchanged repository whose commit was only inferred gets its entry too, now that others have one.
      await recordCommits(record, plan.flatMap(({ code, state, task }, index) => state === 'same' && recorded[index]?.named === true
        ? []
        : [{ commit: code.commit, repo: code.url, ...state !== 'changed' || task.from === undefined ? {} : { from: task.from } }]))
      const prompt = syncPrompt({ wikiName: record.wikiName, folder: record.wiki, repos: plan.map(item => item.task), agent: options.agentActor })
      return { ...info, init: { checkouts: codes.map(code => ({ code: code.rel, repo: code.url, commit: code.commit })), prompt } }
    })
    const { init, ...info } = answer
    // Refresh's badge reads the base branch; the workspace now records the new commits.
    return { ...opened, sync: info, ...init === undefined ? {} : { initialize: init } }
  }

  /**
   * Change a project's code repositories: its registry row, in the project's
   * maintenance round (the pull request then carries AGENTS.md, for a person).
   */
  const setRepos = async (folder: string, wanted: readonly string[]): Promise<ReposAnswer> => {
    const repos = cleanRepos(wanted)
    const before = await serial(async () => {
      const data = await load()
      const open = data.maintains.find(record => record.wiki === folder && record.closed === undefined)
      if (open !== undefined && await exists(join(open.workspace, '.git'))) return roundRepos(data, open)
      return (await projectsIn(mainDir, needTeam(data))).find(project => project.folder === folder)?.repos ?? []
    })
    const difference = (from: readonly string[], other: readonly string[]): string[] => from.filter(repo => !other.some(item => repoKey(item) === repoKey(repo)))
    const added = difference(repos, before)
    const removed = difference(before, repos)
    // What is already registered may be anything a person wrote; a new one must be a repository the sync can read.
    for (const repo of added) codeRemote(repo, folder)
    if (repos.join('\n') === before.join('\n')) throw new LibraryError('nothing-changed', `${folder} already has exactly these code repositories.`, 409)
    const { record } = await openRound(folder)
    await serial(async () => {
      const agents = join(record.workspace, 'AGENTS.md')
      const source = await readFile(agents, 'utf8').catch(() => '')
      const next = setRegistryRepos(source, folder, repos)
      // Not registered yet (a hub without a registry, or a wiki found by its SCHEMA.md): register it.
        ?? addRegistryRow(seedRegistry(source, (await projectsIn(record.workspace, needTeam(await load()))).filter(project => project.folder !== folder)), { project: record.wikiName, bundle: folder, repos })
      await writeFile(agents, next)
    })
    return { record, repos, added, removed }
  }

  let reviewerCache: { key: string, id: string } | undefined
  /** Who is reviewing: the GitHub login (or Azure DevOps account) behind the token, else git's user.name. */
  const reviewerId = async (data: TeamFile): Promise<string> => {
    const team = needTeam(data)
    const token = tokenFor(team.provider)
    const host = pullHost(team)
    const key = `${team.url}|${token ?? ''}`
    if (reviewerCache?.key === key) return reviewerCache.id
    let id: string | undefined
    if (host !== undefined && token !== undefined) id = await host.login().catch(() => undefined)
    id ??= (await git(mainDir, ['config', 'user.name']).catch(() => '')).trim().replace(/\s+/g, '-') || undefined
    if (id === undefined) throw new LibraryError('no-reviewer', 'Could not tell who is reviewing: set a GitHub or Azure DevOps token (or git user.name).', 409)
    reviewerCache = { key, id }
    return id
  }

  const review = async (folder: string, paths: readonly string[]): Promise<ReviewAnswer> => {
    const wanted = [...new Set(paths.map(path => path.trim()).filter(path => path !== ''))]
    if (wanted.length === 0) throw new LibraryError('no-pages', 'Pick at least one page to mark reviewed.')
    if (wanted.length > 500) throw new LibraryError('too-many', 'Mark at most 500 pages at once.')
    for (const path of wanted) {
      if (path.startsWith('/') || path.split('/').includes('..') || !path.endsWith('.md') || !countsAsPage(path)) throw new LibraryError('bad-path', `${path} is not a page of the project wiki.`)
    }
    const opened = await openRound(folder)
    const reviewer = await reviewerId(await load())
    const due = new Date(Date.now() + REVIEW_VALID_DAYS * 86_400_000)
    const staleAfter = `${String(due.getFullYear())}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`
    const marked: string[] = []
    const skipped: string[] = []
    await serial(async () => {
      const bundle = join(opened.record.workspace, ...folder.split('/'))
      for (const path of wanted) {
        const file = join(bundle, ...path.split('/'))
        const before = await readFile(file, 'utf8').catch(() => undefined)
        if (before === undefined) {
          skipped.push(`${path} (not in the workspace)`)
          continue
        }
        try {
          await writeFile(file, markReviewed(before, reviewer, staleAfter))
          marked.push(path)
        } catch (error) {
          skipped.push(`${path} (${(error as Error).message})`)
        }
      }
    })
    const base = { record: opened.record, entry: opened.entry, workspace: opened.workspace, reviewer, marked, skipped }
    if (marked.length === 0) return base
    // A round with its own pull request keeps its title; a new one says what it is.
    const fresh = opened.record.pr === undefined
    const request = fresh
      ? { title: `Review ${String(marked.length)} ${marked.length === 1 ? 'page' : 'pages'} of the ${opened.record.wikiName} wiki`, summary: [`${reviewer} read and marked these pages reviewed (stale after ${staleAfter}):`, '', ...marked.map(path => `- \`${path}\``)].join('\n') }
      : {}
    try {
      const pr = await openPr(opened.record.id, request)
      const record = (await load()).maintains.find(item => item.id === opened.record.id) ?? opened.record
      return { ...base, record, pr }
    } catch (error) {
      return { ...base, prError: (error as Error).message }
    }
  }

  /**
   * Discard a project wiki's open round, for testing: close its pull request
   * and delete its branch on the remote, drop its library entry, and delete
   * its local maintenance folder. The hub's base branch is never touched; a
   * new wiki that only lived in this round disappears from the list.
   * Refused unless `team.allowDelete` is set, and, without `force`, while the
   * folder holds uncommitted or unpushed work (409 `unsaved`).
   */
  const discard = (folder: string, force: boolean): Promise<DiscardAnswer> => serial(async () => {
    if (options.allowDiscard !== true) throw new LibraryError('not-allowed', 'Discard is turned off. Set team.allowDelete: true in the plugin config to use it (meant for testing).', 403)
    const data = await load()
    const team = needTeam(data)
    const record = data.maintains.find(item => item.wiki === folder && item.closed === undefined)
    if (record === undefined) throw new LibraryError('no-round', `${folder} has no open maintenance round to discard.`, 404)
    const here = await exists(join(record.workspace, '.git'))
    if (here && !force) {
      const dirty = (await git(record.workspace, ['status', '--porcelain']).catch(() => '')).split('\n').filter(Boolean).length
      const unpushed = (await git(record.workspace, ['log', '--oneline', '--branches', '--not', '--remotes']).catch(() => '')).split('\n').filter(Boolean).length
      if (dirty > 0 || unpushed > 0) throw new LibraryError('unsaved', `${record.workspace} has ${String(dirty)} uncommitted change(s) and ${String(unpushed)} unpushed commit(s). Discarding deletes them.`, 409, { dirty, unpushed })
    }
    const notes: string[] = []
    const { prClosed, branchDeleted } = await closeRemote(team, record, here, notes)
    await options.library.remove(record.entryId, false).catch(() => undefined)
    let folderRemoved = !(await exists(record.workspace))
    if (!folderRemoved) {
      // A folder a session or an editor still has open cannot go on Windows: set it aside instead.
      const aside = `${record.workspace}-discarded-${stamp()}`
      if (await renameUnlessLocked(record.workspace, aside).catch(() => false)) {
        await rm(aside, { recursive: true, force: true }).catch(() => undefined)
        folderRemoved = !(await exists(aside))
        if (!folderRemoved) notes.push(`${aside} could not be deleted; delete it by hand`)
      } else {
        notes.push(`${record.workspace} is in use (a DSH session, editor or terminal); close it and delete the folder by hand`)
      }
    }
    Object.assign(record, { closed: 'closed', discarded: true })
    await save(data)
    pullsCache = undefined
    return { folder, ...record.pr === undefined ? {} : { pr: record.pr.number }, prClosed, branchDeleted, folderRemoved, notes }
  })

  /**
   * Close a round's pull request (if still open) and delete its branch on the
   * remote. What fails goes into `notes`; nothing throws.
   */
  const closeRemote = async (team: TeamConfig, record: MaintainRecord, here: boolean, notes: string[]): Promise<{ prClosed: boolean, branchDeleted: boolean }> => {
    let prClosed = false
    const host = pullHost(team)
    if (record.pr !== undefined) {
      if (host === undefined) notes.push(`pull request #${String(record.pr.number)} was left open: no ${team.provider} API for this hub`)
      else {
        try {
          if (await host.pullState(record.pr.number) === 'open') await host.closePull(record.pr.number)
          prClosed = true
        } catch (error) {
          notes.push(`pull request #${String(record.pr.number)} could not be closed: ${(error as Error).message}`)
        }
      }
    }
    let branchDeleted = false
    const cwd = here ? record.workspace : (await exists(join(mainDir, '.git'))) ? mainDir : options.dir
    try {
      await mkdir(cwd, { recursive: true })
      const listed = await git(cwd, ['ls-remote', '--heads', team.url, record.branch], tokenFor(team.provider))
      if (listed.trim() !== '') {
        await git(cwd, ['push', '--quiet', team.url, '--delete', record.branch], tokenFor(team.provider))
        branchDeleted = true
      }
    } catch (error) {
      notes.push(`branch ${record.branch} could not be deleted on the remote: ${(error as Error).message}`)
    }
    return { prClosed, branchDeleted }
  }

  /** Uncommitted changes and unpushed commits in a round's folder (0, 0 when it is gone). */
  const unsavedIn = async (workspace: string): Promise<{ dirty: number, unpushed: number }> => {
    if (!(await exists(join(workspace, '.git')))) return { dirty: 0, unpushed: 0 }
    const dirty = (await git(workspace, ['status', '--porcelain']).catch(() => '')).split('\n').filter(Boolean).length
    const unpushed = (await git(workspace, ['log', '--oneline', '--branches', '--not', '--remotes']).catch(() => '')).split('\n').filter(Boolean).length
    return { dirty, unpushed }
  }

  /**
   * Delete the whole local Team Wiki, for testing: every round's folder, the
   * `main/` checkout, the library entries they back and team.json, so the page
   * is back to Connect a repository. The hub repository is never touched,
   * except that with `closePulls` each open round's pull request is closed
   * and its branch deleted (as Discard local round does). Refused unless
   * `team.allowDelete` is set, and, without `force`, while any round holds
   * uncommitted or unpushed work (409 `unsaved`).
   */
  const resetAll = (request: { force: boolean, closePulls: boolean }): Promise<ResetAnswer> => serial(async () => {
    if (options.allowDiscard !== true) throw new LibraryError('not-allowed', 'Delete local team wiki is turned off. Set team.allowDelete: true in the plugin config to use it (meant for testing).', 403)
    const data = await load()
    const open = data.maintains.filter(record => record.closed === undefined)
    if (!request.force) {
      const unsaved: { folder: string, dirty: number, unpushed: number }[] = []
      for (const record of open) {
        const found = await unsavedIn(record.workspace)
        if (found.dirty > 0 || found.unpushed > 0) unsaved.push({ folder: record.wiki, ...found })
      }
      if (unsaved.length > 0) {
        const list = unsaved.map(item => `${item.folder} (${String(item.dirty)} uncommitted, ${String(item.unpushed)} unpushed)`).join(', ')
        throw new LibraryError('unsaved', `Unsaved work in ${list}. Deleting the local team wiki deletes it.`, 409, { unsaved })
      }
    }
    const notes: string[] = []
    let pullsClosed = 0
    let branchesDeleted = 0
    if (request.closePulls && data.team !== undefined) {
      for (const record of open) {
        const done = await closeRemote(data.team, record, await exists(join(record.workspace, '.git')), notes)
        if (done.prClosed) pullsClosed += 1
        if (done.branchDeleted) branchesDeleted += 1
      }
    }
    // Library entries for the rounds and for the read-only main/ checkouts.
    const inside = fold(canonical(options.dir)) + sep
    for (const entry of await options.library.list().catch(() => [])) {
      const mine = data.maintains.some(record => record.entryId === entry.id) || (entry.teamWiki !== undefined && fold(canonical(entry.root)).startsWith(inside))
      if (mine) await options.library.remove(entry.id, false).catch(() => undefined)
    }
    // Everything under the team folder except team.json; team.json goes last.
    const left: string[] = []
    const children = await readdir(options.dir).catch(() => [] as string[])
    const targets = [
      ...children.filter(name => name !== 'team.json' && name !== 'work').map(name => join(options.dir, name)),
      ...(await readdir(workDir).catch(() => [] as string[])).map(name => join(workDir, name)),
    ]
    for (const target of targets) {
      if (!(await exists(target))) continue
      // A folder a session or an editor still has open cannot go on Windows: try a rename first, which fails fast and keeps it whole.
      const aside = `${target}-deleted-${stamp()}`
      const moved = await renameUnlessLocked(target, aside).catch(() => false)
      if (!moved) {
        left.push(target)
        continue
      }
      await rm(aside, { recursive: true, force: true }).catch(() => undefined)
      if (await exists(aside)) left.push(aside)
    }
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
    await rm(file, { force: true })
    statsCache.clear()
    pullsCache = undefined
    if (left.length > 0) notes.push(`Still in use (a DSH session, editor or terminal), so not deleted: ${left.join(', ')}. Close it and delete it by hand.`)
    return { rounds: open.length, pullsClosed, branchesDeleted, removed: left.length === 0, left, notes }
  })

  /** A project wiki's one maintenance folder, reused round after round: `work/<folder>`. */
  const workspaceDirOf = (folder: string): string => join(workDir, wikiSlug(folder.replaceAll('/', '-')) || 'wiki')

  /**
   * The project wiki's open workspace, if it still is one: a workspace whose
   * folder is gone, or whose pull request merged or closed, is marked done.
   */
  const openRecordOf = async (data: TeamFile, folder: string): Promise<MaintainRecord | undefined> => {
    const record = data.maintains.find(item => item.wiki === folder && item.closed === undefined)
    if (record === undefined) return undefined
    const res = await reconcileRecord(data, record, { checkPr: true })
    if (!res.changed) return record
    pullsCache = undefined
    return undefined
  }

  /**
   * Remove the folders and library entries the older one-folder-per-round
   * layout left for a project wiki. A folder with uncommitted changes stays.
   */
  const sweepOld = async (data: TeamFile, folder: string, keep: string): Promise<void> => {
    for (const record of data.maintains) {
      if (record.wiki !== folder || record.closed === undefined || record.workspace === keep) continue
      if (record.entryId !== `team-${record.id}`) continue
      await options.library.remove(record.entryId, false).catch(() => undefined)
      if (!(await exists(record.workspace))) continue
      // Only a folder holding nothing that is not on the remote already.
      const dirty = await git(record.workspace, ['status', '--porcelain']).catch(() => 'unknown')
      const unpushed = await git(record.workspace, ['log', '--oneline', '--branches', '--not', '--remotes']).catch(() => 'unknown')
      if (dirty === '' && unpushed === '') await rm(record.workspace, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** The round that last used a folder: only its session's edits are still that folder's. */
  const lastIn = (data: TeamFile, workspace: string): MaintainRecord | undefined => data.maintains.filter(record => record.workspace === workspace).at(-1)

  /**
   * Where a finished round's later edits start: the commit its pull request
   * last pushed, while the folder's HEAD still descends from it; else HEAD.
   * Commits a session made after that push are new work, like uncommitted edits.
   */
  const leftoverBase = async (record: MaintainRecord): Promise<string | undefined> => {
    const head = await git(record.workspace, ['rev-parse', 'HEAD']).catch(() => undefined)
    if (head === undefined) return undefined
    const pushed = record.pushed ?? await git(record.workspace, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${record.branch}`]).catch(() => '')
    if (pushed === '' || pushed === head) return head
    return git(record.workspace, ['merge-base', '--is-ancestor', pushed, head]).then(() => pushed, () => head)
  }

  /**
   * What the next round's pull request would carry: the bundle, its published
   * pages and AGENTS.md (an AGENTS.md change always waits for a person).
   */
  const roundPaths = (record: MaintainRecord): string[] => [record.wiki, publishedDir(record.wikiName), `${publishedDir(record.wikiName)}.md`, 'AGENTS.md']

  /**
   * A finished round whose folder holds edits made after its pull request
   * (a session kept working after the merge): the commit they start from.
   */
  const leftoverOf = async (data: TeamFile, record: MaintainRecord): Promise<string | undefined> => {
    if (record.closed === undefined || record.discarded === true) return undefined
    // A new wiki whose pull request closed unmerged is not on the base branch to build on.
    if (record.isNew === true && record.closed !== 'merged') return undefined
    if (lastIn(data, record.workspace)?.id !== record.id || !(await exists(join(record.workspace, '.git')))) return undefined
    const from = await leftoverBase(record)
    if (from === undefined) return undefined
    const paths = roundPaths(record)
    const committed = await git(record.workspace, ['diff', '--name-only', from, 'HEAD', '--', ...paths]).catch(() => '')
    const pending = await git(record.workspace, ['status', '--porcelain', '--untracked-files=all', '--', ...paths]).catch(() => '')
    return committed === '' && pending === '' ? undefined : from
  }

  /**
   * Start a maintenance round for a project wiki on a new branch from the base
   * branch, in its one folder: cloned the first time, reset to the latest base
   * afterwards. Edits left in the folder since the last round's pull request
   * (uncommitted, or committed after its push) come along onto the new branch;
   * if they clash with the base they are stashed, never thrown away.
   */
  const newWorkspace = async (data: TeamFile, folder: string, name: string, isNew: boolean, out?: { carried?: boolean, stashed?: boolean }): Promise<MaintainRecord> => {
    const team = needTeam(data)
    const token = tokenFor(team.provider)
    const base = baseOf(data)
    const seg = wikiSlug(folder.split('/').at(-1) ?? folder) || 'wiki'
    const suffix = randomBytes(2).toString('hex')
    const id = `${seg}-${stamp()}-${suffix}`
    const branch = isNew ? `wiki/new-${seg}-${suffix}` : `wiki/${seg}-${stamp().replace('-', '')}-${suffix}`
    await mkdir(workDir, { recursive: true })
    let target = workspaceDirOf(folder)
    const busy = data.maintains.find(record => record.closed === undefined && record.workspace === canonical(target))
    if (busy !== undefined) throw new LibraryError('busy', `${busy.wiki} is still being maintained in ${target}.`, 409)
    let reused = false
    if (await exists(join(target, '.git'))) {
      const url = await git(target, ['config', '--get', 'remote.origin.url']).catch(() => '')
      if (sameRemote(url, team.url)) {
        try {
          await git(target, ['fetch', '--quiet', '--prune', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`], token)
          const was = await git(target, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD')
          // Commits made after the last round's push are new work: unwrap them into changes.
          const previous = lastIn(data, canonical(target))
          const head = await git(target, ['rev-parse', 'HEAD']).catch(() => undefined)
          const from = previous === undefined ? head : await leftoverBase(previous)
          const unwrap = head !== undefined && from !== undefined && from !== head
          let stashed = false
          try {
            if (unwrap) await git(target, ['reset', '--quiet', '--soft', from], token)
            if (await git(target, ['status', '--porcelain']) !== '') {
              await git(target, ['stash', 'push', '--quiet', '--include-untracked', '-m', `dsh-okf: left over on ${was}, ${new Date().toISOString()}`], token)
              stashed = true
            }
            await git(target, ['switch', '--quiet', '--force', '-C', branch, `origin/${base}`], token)
            await git(target, ['clean', '-fdq'])
          } catch (error) {
            // Never leave the session's edits behind in a stash: put the folder back as it was.
            const restored = await (async () => {
              // No checkout or switch (they may fail the same way): point HEAD back, then reset in place.
              const at = from ?? head
              if (at !== undefined) {
                if (was === 'HEAD') await git(target, ['update-ref', '--no-deref', 'HEAD', at])
                else {
                  await git(target, ['update-ref', `refs/heads/${was}`, at])
                  await git(target, ['symbolic-ref', 'HEAD', `refs/heads/${was}`])
                }
                await git(target, ['reset', '--quiet', '--hard', at], token)
              }
              await git(target, ['clean', '-fdq'])
              if (stashed) await git(target, ['stash', 'pop', '--quiet'], token)
              if (unwrap) await git(target, ['reset', '--quiet', '--soft', head], token)
            })().then(() => true, (failure: unknown) => {
              console.warn(`[okf] could not restore ${target}:`, failure)
              return false
            })
            const where = restored ? 'Your edits are still in the folder, as they were.' : stashed ? `Your edits are kept in git stash in ${target} (\`git stash list\`); \`git stash pop\` brings them back.` : ''
            throw new Error(`${(error as Error).message.trim()} ${where}`.trim())
          }
          if (stashed) {
            // Bring them onto the new branch; on a clash with the base they stay stashed.
            const popped = await git(target, ['stash', 'pop', '--quiet'], token).then(() => true, () => false)
            if (!popped) {
              await git(target, ['reset', '--quiet', '--hard'], token)
              await git(target, ['clean', '-fdq'])
            }
            if (out !== undefined) Object.assign(out, popped ? { carried: true } : { stashed: true })
          }
          reused = true
        } catch (error) {
          throw new LibraryError('reset-failed', `Could not bring ${target} up to ${base}: ${(error as Error).message}`)
        }
      } else {
        // A folder of another hub (or one whose remote cannot be read): set it aside, never delete it.
        // On Windows a folder that a session, an editor or a process still has open cannot be
        // renamed (EBUSY); then this round uses a fresh folder next to it and leaves it alone.
        if (!(await renameUnlessLocked(target, `${target}-old-${stamp()}-${suffix}`))) target = `${target}-${stamp()}-${suffix}`
      }
    }
    if (!reused) {
      try {
        await git(workDir, ['clone', '--quiet', '--filter=blob:none', '--branch', base, '--', team.url, target], token)
        await git(target, ['switch', '--quiet', '-c', branch])
      } catch (error) {
        await rm(target, { recursive: true, force: true })
        throw error
      }
    }
    const baseCommit = await git(target, ['rev-parse', 'HEAD']).catch(() => undefined)
    const record: MaintainRecord = {
      id,
      wiki: folder,
      wikiName: name,
      branch,
      workspace: canonical(target),
      // One library entry per project wiki, like its folder.
      entryId: `team-${wikiSlug(folder.replaceAll('/', '-')) || 'wiki'}`,
      createdAt: new Date().toISOString(),
      ...baseCommit === undefined ? {} : { baseCommit },
      ...isNew ? { isNew: true } : {},
    }
    await sweepOld(data, folder, record.workspace)
    data.maintains.push(record)
    return record
  }

  const maintain = (folder: string): Promise<MaintainAnswer> => serial(async () => {
    const data = await load()
    const team = needTeam(data)
    const open = await openRecordOf(data, folder)
    if (open !== undefined) {
      // A hub without the current toolchain: the session needs it from the start (the pull request carries it).
      await ensureToolchain(open.workspace)
      const entry = await options.library.put(entryFor(open))
      return { record: open, entry, workspace: open.workspace, created: false }
    }
    const project = (await projectsIn(mainDir, team)).find(candidate => candidate.folder === folder)
    if (project === undefined || !(await exists(join(mainDir, ...folder.split('/'))))) throw new LibraryError('unknown-wiki', `There is no project wiki at ${folder} on the base branch. Refresh, or create it.`, 404)
    const record = await newWorkspace(data, folder, project.name, false)
    await save(data)
    await ensureToolchain(record.workspace)
    const entry = await options.library.put(entryFor(record))
    return { record, entry, workspace: record.workspace, created: true }
  })

  const create = async (request: CreateRequest): Promise<MaintainAnswer> => {
    const answer = await serial(async () => {
      const data = await load()
      const team = needTeam(data)
      const name = request.name.trim()
      if (name === '' || name.length > 80) throw new LibraryError('bad-name', 'Give the project wiki a name (at most 80 characters).')
      const seg = wikiSlug(request.folder?.trim() || name)
      if (seg === '') throw new LibraryError('bad-folder', 'The folder name needs at least one letter or digit.')
      const folder = team.root === '' ? seg : `${team.root}/${seg}`
      const projects = await projectsIn(mainDir, team)
      if (await exists(join(mainDir, folder)) || projects.some(project => project.folder === folder)) throw new LibraryError('exists', `${folder} already exists in the team repository.`, 409)
      if (projects.some(project => project.name.toLowerCase() === name.toLowerCase())) throw new LibraryError('exists', `The registry already has a project named ${name}.`, 409)
      if (await openRecordOf(data, folder) !== undefined) throw new LibraryError('exists', `A workspace for ${folder} is already open. Use Maintain on it.`, 409)
      const template = request.template ?? 'default'
      let schemaFrom: string | undefined
      let importFrom: LibraryEntry | undefined
      if (template.startsWith('import:')) importFrom = await importable(template.slice('import:'.length))
      else if (template.startsWith('copy:')) {
        schemaFrom = template.slice('copy:'.length)
        if (!projects.some(project => project.folder === schemaFrom) || !(await isFile(join(mainDir, schemaFrom, 'SCHEMA.md')))) throw new LibraryError('unknown-wiki', `There is no project wiki at ${schemaFrom} to copy SCHEMA.md from.`, 404)
      }
      const record = await newWorkspace(data, folder, name, true)
      await save(data)
      await ensureToolchain(record.workspace)
      const skill = await options.setupSkill?.().catch(() => undefined)
      // The plugin lays the bundle out; the setup skill, when there is one, fills in the schema in the session.
      const imported = importFrom === undefined
        ? undefined
        : await importBundle(importFrom, record.workspace, folder, name, request.summary?.trim() || undefined)
      if (imported === undefined) await scaffold(record.workspace, folder, name, schemaFrom === undefined ? undefined : join(mainDir, schemaFrom, 'SCHEMA.md'), request.summary?.trim() || undefined)
      // Register the project in the hub's AGENTS.md (created when missing).
      const agents = join(record.workspace, 'AGENTS.md')
      const before = await readFile(agents, 'utf8').catch(() => '')
      const clean = (value: string | undefined): string | undefined => (value === undefined || value.trim() === '' ? undefined : value.trim().slice(0, 300))
      const repos = cleanRepos(request.repos ?? [])
      const owner = clean(request.owner)
      const summary = clean(request.summary)
      await writeFile(agents, addRegistryRow(seedRegistry(before, projects), { project: name, bundle: folder, ...repos.length === 0 ? {} : { repos }, ...owner === undefined ? {} : { owner }, ...summary === undefined ? {} : { summary } }))
      const entry = await options.library.put(entryFor(record))
      return { record, entry, workspace: record.workspace, created: true, skill, copied: schemaFrom, imported }
    })
    let init: Pick<MaintainAnswer, 'initialize' | 'initializeError'> = {}
    if (request.initialize === true) {
      init = await serial(() => checkoutCode(answer.record)).then(value => ({ initialize: value }), (error: unknown) => ({ initializeError: (error as Error).message }))
    }
    const { skill, copied, imported, ...opened } = answer
    // No pull request yet: like any round, the person presses Open pull request when the wiki is ready.
    // The prompt names okf-generate either way: as a slash command when DSH can see it, in words when not.
    const prompt = imported === undefined
      ? wikiSetupPrompt(skill, opened.record, copied, init.initialize?.prompt)
      : importPrompt(skill, opened.record, imported, init.initialize?.prompt)
    return { ...opened, ...init, ...imported === undefined ? {} : { imported }, setup: { skill: skill ?? 'okf-generate', prompt } }
  }

  /**
   * A Library entry New project wiki may move into the hub: a local
   * knowledge base (not a Team Wiki workspace or base-branch copy) whose root
   * holds SCHEMA.md and is not inside this page's own state.
   * @param id - the entry's id.
   * @returns the entry.
   */
  const importable = async (id: string): Promise<LibraryEntry> => {
    const entry = await options.library.get(id).catch(() => undefined)
    if (entry === undefined) throw new LibraryError('unknown-bundle', `There is no knowledge base "${id}" in the Library.`, 404)
    if (entry.origin.kind !== 'local' || entry.team !== undefined || entry.teamWiki !== undefined) throw new LibraryError('not-local', `${entry.name} is not a local knowledge base; only one added from a local folder can be moved into the team wiki.`, 409)
    const inside = (child: string, parent: string): boolean => {
      const path = relative(resolve(parent), resolve(child))
      return path === '' || (!path.startsWith('..') && !path.startsWith(sep) && !/^[a-z]:/i.test(path))
    }
    if (inside(entry.root, options.dir)) throw new LibraryError('not-local', `${entry.name} lives in the Team Wiki's own folder; it is already part of the team wiki.`, 409)
    if (!(await isFile(join(entry.root, 'SCHEMA.md')))) throw new LibraryError('not-bundle', `${entry.name} has no SCHEMA.md at ${entry.root}; it is not an OKF bundle that can be moved.`, 409)
    return entry
  }

  /**
   * Move a local knowledge base into a new project wiki's folder: copy the
   * bundle's files (never its tools, project files or hidden folders), bring
   * them to the current OKF rules (`migrate`), name the wiki in SCHEMA.md,
   * rewrite index.md and log the import. The local folder is left as it is.
   * @param from - the Library entry.
   * @param repo - the workspace.
   * @param folder - the bundle folder in the hub.
   * @param name - the project's name.
   * @param summary - the project's one-line summary, for index.md's description.
   * @returns what was copied and what lint says now.
   */
  const importBundle = async (from: LibraryEntry, repo: string, folder: string, name: string, summary: string | undefined): Promise<ImportSummary> => {
    const target = join(repo, ...folder.split('/'))
    await mkdir(target, { recursive: true })
    const files = bundleFiles(from.root)
    for (const file of files) {
      const to = join(target, relative(from.root, file))
      await mkdir(dirname(to), { recursive: true })
      await copyFile(file, to)
    }
    const migrated = migrateBundle(target).map(item => item.path)
    await setWikiName(target, name)
    const meta = summary === undefined ? { title: name } : { title: name, description: summary }
    writeIndex(target, meta)
    appendLog(target, `**Import**: Moved in from the local knowledge base ${from.name} (${String(files.length)} files${migrated.length > 0 ? `, ${String(migrated.length)} brought to OKF v0.3 by migrate` : ''}).`)
    const report = lintBundle(target)
    return { from: from.root, name: from.name, files: files.length, migrated: migrated.length, errors: report.errors.length, warnings: report.warnings.length }
  }

  /**
   * The composer text for a project wiki moved in from a local knowledge base.
   * @param skill - the skill, e.g. `okf-generate`.
   * @param record - the new wiki's workspace record.
   * @param imported - what the import did.
   * @param code - the Initialize-from-code task to continue with, if any.
   * @returns the prompt.
   */
  const importPrompt = (skill: string | undefined, record: MaintainRecord, imported: ImportSummary, code: string | undefined): string => [
    `${skill === undefined ? `${skillPreamble(record.wiki)}\n\n` : `/${skill} `}The ${record.wikiName} project wiki \`${record.wiki}/\` of this team wiki repository was moved in from the local knowledge base "${imported.name}": the plugin copied its ${String(imported.files)} files, ran \`okf.js migrate\`, set \`wiki_name\` in SCHEMA.md, rewrote index.md and logged the import. Lint now reports ${String(imported.errors)} error(s) and ${String(imported.warnings)} warning(s).`,
    `Bring it in line with the hub's AGENTS.md (writing, review and curation rules), changing only \`${record.wiki}/\`:`,
    `- Run \`node ${options.okfScript} lint --bundle ${record.wiki}\` and fix every error; tell me the warnings you leave.`,
    '- Sources must be URLs the team can open: a page citing a file path on this machine, or a repository only I can reach, needs a shared URL (pinned to a commit for a repository file) or a note in the page that the source is not shared.',
    '- Keep the pages\' content, status and `verified` entries as they are: do not rewrite pages or mark anything reviewed. Update SCHEMA.md\'s Domain for the team, and its Folders if the pages are already grouped by topic.',
    ...code === undefined
      ? ['When it is ready, tell me; I will press Open pull request.']
      : ['Then continue with this task:', '', code.replace(`${skillPreamble(record.wiki)}\n\n`, '')],
  ].join('\n')

  /**
   * The composer text that runs the setup skill for a new project wiki.
   * @param skill - the skill, e.g. `okf-generate`.
   * @param record - the new wiki's workspace record.
   * @param copied - the wiki whose SCHEMA.md was copied in, if any.
   * @param code - the Initialize-from-code task to continue with, if any.
   * @returns the prompt.
   */
  const wikiSetupPrompt = (skill: string | undefined, record: MaintainRecord, copied: string | undefined, code: string | undefined): string => [
    `${skill === undefined ? `${skillPreamble(record.wiki)}\n\n` : `/${skill} `}The ${record.wikiName} project wiki is the new OKF v0.3 bundle \`${record.wiki}/\` of this team wiki repository; the plugin laid it out with \`node ${options.okfScript} init\` (SCHEMA.md, index.md, log.md and the type folders), so do not run init again. Follow the hub's AGENTS.md (writing, review and curation rules) and the bundle's SCHEMA.md (its Team rules), and leave the other project wikis and files outside \`${record.wiki}/\` alone.`,
    copied === undefined
      ? 'Fill in SCHEMA.md for this project: the Domain, and the type registry and tag taxonomy it needs. Leave the Property registry as it is unless I agree to a property. Leave Folders empty while the wiki is small: pages start at the bundle root. Ask me what the project covers if you cannot tell.'
      : `Its SCHEMA.md was copied from \`${copied}/\`: keep its types, properties and tags, rewrite the Domain for this project, and empty its Folders list (this wiki's folders come from its own modules).`,
    ...code === undefined
      ? ['When the schema is ready, tell me; I will press Open pull request.']
      : ['Fill in the Domain, types and tags from the project\'s code instead of asking me, then continue with this task:', '', code.replace(`${skillPreamble(record.wiki)}\n\n`, '')],
  ].join('\n')

  /** The hub's tooling: the single files Set up the hub writes (toolchain, official skills, checker, workflows). */
  const tooling = (): Array<[string, string]> => Object.entries(options.hubTemplate?.files ?? {})
  /** Files of the retired Python toolchain a hub may still carry. */
  const LEGACY_TOOLING = ['scripts/okf.py']

  /**
   * Keep a workspace's tooling current. The plugin's toolchain (`okfScript`)
   * is copied in when the hub has none or an older one (a lower
   * `TOOLCHAIN_VERSION`); the rest of the tooling (official skills, checker,
   * workflows) travels with it then. A hub whose toolchain is the same version
   * or newer is left alone. A hub
   * still on the retired `scripts/okf.py` loses it, and its AGENTS.md rules
   * (above the project registry) are rewritten for the new toolchain.
   * @param repo - the workspace.
   * @returns what changed (the round's pull request then carries it).
   */
  const ensureToolchain = async (repo: string): Promise<{ readonly changed: boolean, readonly migrated: boolean }> => {
    const files = tooling()
    const own = files.find(([path]) => path === options.okfScript)
    if (own === undefined || !(await isFile(own[1]))) return { changed: false, migrated: false }
    const script = join(repo, ...options.okfScript.split('/'))
    const present = await isFile(script)
    let refresh = !present
    if (present) {
      const ours = toolchainVersion(await readFile(own[1], 'utf8'))
      const theirs = toolchainVersion(await readFile(script, 'utf8'))
      refresh = ours !== undefined && compareVersions(theirs ?? '0', ours) < 0
    }
    let changed = false
    for (const [path, source] of refresh ? files : []) {
      const target = join(repo, ...path.split('/'))
      const next = await readFile(source)
      const current = await readFile(target).catch(() => undefined)
      if (current !== undefined && current.equals(next)) continue
      await mkdir(join(target, '..'), { recursive: true })
      await writeFile(target, next)
      changed = true
    }
    let migrated = false
    for (const path of LEGACY_TOOLING) {
      const target = join(repo, ...path.split('/'))
      if (!(await isFile(target))) continue
      await rm(target, { force: true })
      migrated = true
    }
    // The rules above the project registry are the plugin's: they travel with a toolchain update.
    if ((refresh || migrated) && options.hubTemplate !== undefined) {
      const agents = join(repo, 'AGENTS.md')
      const current = await readFile(agents, 'utf8').catch(() => undefined)
      const template = await readFile(join(options.hubTemplate.dir, 'AGENTS.md'), 'utf8').catch(() => undefined)
      const next = current === undefined || template === undefined ? undefined : withAgentRules(current, template)
      if (next !== undefined && next !== current) {
        await writeFile(agents, next)
        changed = true
      }
    }
    return { changed: changed || migrated, migrated }
  }

  /**
   * Lay out a new project wiki in a workspace: the bundle folders, SCHEMA.md
   * (copied from another project, or the starter), log.md, and index.md with
   * the bundle's title and description (OKF §8.1).
   * @param repo - the workspace.
   * @param folder - the bundle folder in the hub.
   * @param name - the project's name.
   * @param schemaFrom - a SCHEMA.md to copy, if any.
   * @param summary - the project's one-line summary, for index.md's description.
   */
  const scaffold = async (repo: string, folder: string, name: string, schemaFrom: string | undefined, summary: string | undefined): Promise<void> => {
    const target = join(repo, ...folder.split('/'))
    await mkdir(target, { recursive: true })
    if (schemaFrom !== undefined) await copyFile(schemaFrom, join(target, 'SCHEMA.md'))
    initBundle(target, { name, description: summary ?? `The ${name} project wiki: what the project is, how it works, and how the team works on it.` })
    await setWikiName(target, name)
  }

  /**
   * Name the project wiki in its SCHEMA.md (`wiki_name`), without the retired keys a copied one may carry.
   * @param target - the bundle folder.
   * @param name - the project's name.
   */
  const setWikiName = async (target: string, name: string): Promise<void> => {
    const schemaPath = join(target, 'SCHEMA.md')
    const schema = splitPage(await readFile(schemaPath, 'utf8'))
    if (schema !== undefined) {
      const values: Record<string, string[]> = { wiki_name: [`wiki_name: ${JSON.stringify(name)}`] }
      await writeFile(schemaPath, joinPage({ ...schema, block: setKeys(dropKeys(schema.block, RETIRED_KEYS), values) }))
    }
  }

  /**
   * A hash of a round's page changes since `mergeBase`: the wiki folder's diff
   * and untracked files, without index.md and log.md, which Open pull request
   * regenerates. An agent-written summary describes the changes it was written for.
   */
  const pagesFingerprint = async (record: MaintainRecord, mergeBase: string): Promise<string> => {
    const spec = ['--', record.wiki, ':(exclude,glob)**/index.md', ':(exclude,glob)**/log.md']
    const hash = createHash('sha256')
    hash.update(await git(record.workspace, ['diff', '--no-renames', '--no-ext-diff', '--no-color', mergeBase, ...spec]))
    const untracked = (await git(record.workspace, ['ls-files', '--others', '--exclude-standard', '-z', ...spec])).split('\0').filter(Boolean).sort()
    for (const path of untracked) {
      hash.update(`\0${path}\0`)
      hash.update(await readFile(join(record.workspace, path)).catch(() => Buffer.alloc(0)))
    }
    return hash.digest('hex')
  }

  /** The record's agent-written summary, if it still describes the changes since `mergeBase`. */
  const freshDraft = async (record: MaintainRecord, mergeBase: string | undefined): Promise<MaintainRecord['draft']> => {
    if (record.draft === undefined || mergeBase === undefined) return undefined
    const now = await pagesFingerprint(record, mergeBase).catch(() => undefined)
    return now === record.draft.fingerprint ? record.draft : undefined
  }

  const findRecord = (data: TeamFile, id: string): MaintainRecord => {
    const record = data.maintains.find(candidate => candidate.id === id)
    if (record === undefined) throw new LibraryError('unknown-workspace', `No maintenance workspace "${id}".`, 404)
    return record
  }

  const changes = async (id: string): Promise<ChangesAnswer> => {
    // Its pull request may have merged since the page last looked: a finished
    // round has nothing left to open, so do not diff its old branch again.
    const record = await serial(async () => {
      const current = await load()
      const found = findRecord(current, id)
      if (found.closed === undefined && found.pr !== undefined && current.team !== undefined) {
        const host = pullHost(current.team)
        const state = host === undefined ? 'open' : await host.pullState(found.pr.number).catch(() => 'open' as const)
        if (state !== 'open') {
          Object.assign(found, { closed: state })
          pullsCache = undefined
          // A merge moved the base branch: bring main/ up to it, as the pull-request check does.
          if (state === 'merged') {
            await syncMain(current).catch((error: unknown) => { console.warn('[okf] could not update the base branch after a merge:', error) })
            await fetchBaseInto(current, found)
          }
          await save(current)
        }
      }
      return found
    })
    const data = await load()
    // A finished round: only what its session edited since the pull request, which Open pull request carries to a new round.
    let mergeBase: string
    let leftover = false
    if (record.closed !== undefined) {
      const from = await leftoverOf(data, record)
      if (from === undefined) return { record, files: [], uncommitted: 0 }
      mergeBase = from
      leftover = true
    } else {
      mergeBase = await git(record.workspace, ['merge-base', 'HEAD', `origin/${baseOf(data)}`])
    }
    const tracked = parseNameStatus(await git(record.workspace, ['diff', '--name-status', '--no-renames', '-z', mergeBase]))
    const untracked = (await git(record.workspace, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean)
    const files: ChangedPage[] = []
    for (const change of [...tracked, ...untracked.map(path => ({ path, status: 'added' as const }))]) {
      let review: ChangedPage['review']
      if (change.status !== 'deleted' && change.path.endsWith('.md')) {
        review = await readFile(join(record.workspace, change.path), 'utf8').then(source => reviewState(source).state, () => undefined)
      }
      files.push({ path: change.path, status: change.status, ...review === undefined ? {} : { review } })
    }
    const uncommitted = parseStatus(await git(record.workspace, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).length
    const suggested = await suggestFor(leftover ? { ...record, isNew: false } : record, files, mergeBase)
    const draft = record.draft
    const drafted = draft === undefined
      ? undefined
      : { title: draft.title, summary: draft.summary, at: draft.at, ...await freshDraft(record, mergeBase) === undefined ? { stale: true as const } : {} }
    return { record, files: files.sort((a, b) => a.path.localeCompare(b.path)), uncommitted, suggested, ...drafted === undefined ? {} : { drafted }, ...leftover ? { leftover: true } : {} }
  }

  /** The dialog's prefilled title and summary: pages by title and description, captures, published pages. */
  const suggestFor = async (record: MaintainRecord, files: readonly { path: string, status: 'added' | 'modified' | 'deleted' }[], mergeBase: string | undefined): Promise<{ title: string, summary: string }> => {
    const prefix = `${record.wiki}/`
    const own: SummaryFile[] = []
    for (const file of files) {
      if (!file.path.startsWith(prefix)) continue
      const rel = file.path.slice(prefix.length)
      let meta: Record<string, unknown> = {}
      if (rel.endsWith('.md')) {
        const source = file.status === 'deleted'
          ? (mergeBase === undefined ? undefined : await git(record.workspace, ['show', `${mergeBase}:${file.path}`]).catch(() => undefined))
          : await readFile(join(record.workspace, file.path), 'utf8').catch(() => undefined)
        if (source !== undefined) meta = parsePage(source).meta
      }
      const title = metaText(meta as never, 'title')
      const description = metaText(meta as never, 'description')
      own.push({ path: rel, status: file.status, ...title === undefined ? {} : { title }, ...description === undefined ? {} : { description } })
    }
    const pub = publishedDir(record.wikiName)
    const published = files.filter(file => file.path === `${pub}.md` || file.path.startsWith(`${pub}/`)).length
    return suggestPr(record.wikiName, own, { ...record.isNew === true ? { isNew: true } : {}, published })
  }

  /**
   * A finished round's session kept editing: start the next round in the same
   * folder, carrying those edits onto a new branch from the latest base, and
   * point the session's library entry at it.
   */
  const rollOver = async (data: TeamFile, finished: MaintainRecord): Promise<{ record: MaintainRecord, note: string }> => {
    const was = finished.pr === undefined ? 'This round' : `Pull request #${String(finished.pr.number)}`
    const how = finished.closed === 'merged' ? 'merged' : 'closed'
    // Maintain already started the next round in this folder: that is where the edits are.
    const open = data.maintains.find(item => item.closed === undefined && item.wiki === finished.wiki && item.workspace === finished.workspace)
    if (open !== undefined) {
      await options.library.put(entryFor(open))
      return { record: open, note: `${was} already ${how}; this goes to the round on ${open.branch}.` }
    }
    if (await leftoverOf(data, finished) === undefined) {
      throw new LibraryError('closed', `${was} already ${how} and nothing in ${finished.wiki} changed since. Edit pages first, or press Maintain to start the next round in the same folder.`, 409)
    }
    const out: { carried?: boolean, stashed?: boolean } = {}
    const record = await newWorkspace(data, finished.wiki, finished.wikiName, false, out)
    await save(data)
    await ensureToolchain(record.workspace)
    await options.library.put(entryFor(record))
    pullsCache = undefined
    if (out.stashed === true) {
      throw new LibraryError('conflict', `${was} already ${how}. A new round started on ${record.branch} from the latest ${baseOf(data)}, but the edits made since clash with it, so they are kept in git stash in ${record.workspace}. Ask the session to run \`git stash pop\`, resolve the conflicts, then press Open pull request again.`, 409)
    }
    return { record, note: `${was} already ${how}, so the edits made since went onto a new branch, ${record.branch}, from the latest ${baseOf(data)}, in a new pull request.` }
  }

  const openPr = (id: string, request: { title?: string, summary?: string }): Promise<OpenPrAnswer> => serial(async () => {
    const data = await load()
    const team = needTeam(data)
    let record = findRecord(data, id)
    const notes: string[] = []
    let round: string | undefined
    if (record.closed !== undefined) {
      // The agent's summary of the later edits moves with them to the new round.
      const carried = record.draft
      const next = await rollOver(data, record)
      record = next.record
      round = record.id
      notes.push(next.note)
      if (carried !== undefined && record.draft === undefined) Object.assign(record, { draft: carried })
    }
    const repo = record.workspace
    const token = tokenFor(team.provider)
    const base = baseOf(data)
    const prefix = `${record.wiki}/`
    // What a wiki pull request may carry: the bundle, the project's published pages, and AGENTS.md.
    // A hub without the current toolchain gets the plugin's copy in this pull request (a person merges it once).
    await ensureToolchain(repo)
    const toolingPaths = [...tooling().map(([path]) => path), ...LEGACY_TOOLING]
    const toolingChanged = parseStatus(await git(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...toolingPaths]).catch(() => '')).map(change => change.path)
    // AGENTS.md (the registry and the hub's rules) comes along too; judge() then marks the pull request for a person.
    const scope = [...roundPaths(record), ...toolingChanged]
    const inScope = (path: string): boolean => scope.some(item => path === item || path.startsWith(`${item}/`))
    if (toolingChanged.length > 0) {
      notes.push(`This pull request also brings the hub's tooling up to the plugin's (${toolingChanged.length > 6 ? `${toolingChanged.slice(0, 6).join(', ')} and ${String(toolingChanged.length - 6)} more` : toolingChanged.join(', ')}). It needs a person once.`)
      if (toolingChanged.some(path => path.startsWith('.github/wiki/workflows/'))) notes.push('The workflows under .github/wiki/workflows/ changed: copy them to .github/workflows/ again after merging, so CI runs the new toolchain.')
    }
    if (toolingChanged.some(path => LEGACY_TOOLING.includes(path))) notes.push('scripts/okf.py is retired: the hub now uses scripts/okf.js and the official OKF skills under skills/, and AGENTS.md says so.')
    let title = request.title?.trim() ?? ''
    let summary = request.summary?.trim() ?? ''

    await git(repo, ['fetch', '--quiet', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`], token).catch(() => { notes.push(`Could not fetch origin/${base}; compared against the local copy.`) })
    const mergeBase = await git(repo, ['merge-base', 'HEAD', `origin/${base}`]).catch(() => undefined)
    // The agent's summary, while it still describes the pages (checked before the toolchain touches them).
    const draft = await freshDraft(record, mergeBase)

    // 0 · A reviewed page edited without resetting its stamp becomes an unreviewed draft.
    const stamped: string[] = []
    if (mergeBase !== undefined) {
      const pending = await changedFiles(repo, mergeBase, undefined, token)
      for (const file of pending) {
        if (!file.path.startsWith(prefix) || file.status !== 'modified' || file.before === undefined || file.after === undefined) continue
        if (!countsAsPage(file.path.slice(prefix.length)) || file.before === file.after) continue
        const before = reviewState(file.before)
        const after = reviewState(file.after)
        if (before.state !== 'reviewed' || after.state !== 'reviewed') continue
        if (after.reviewer !== before.reviewer || after.reviewedAt !== before.reviewedAt) continue
        await writeFile(join(repo, file.path), stampAgentEdit(file.after, options.agentActor))
        stamped.push(file.path.slice(prefix.length))
      }
    }

    // 1 · The repository's own toolchain.
    const changed = parseStatus(await git(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all']))
    const inside = changed.filter(change => change.path.startsWith(prefix))
    const outside = changed.filter(change => !inScope(change.path))
    if (outside.length > 0) notes.push(`Left out (outside ${scope.join(', ')}): ${outside.map(change => change.path).slice(0, 20).join(', ')}`)
    const bundle = join(repo, ...record.wiki.split('/'))
    let lint = ''
    let linted = false
    if (inside.length > 0 && await exists(bundle)) {
      expandLinks(bundle)
      writeIndex(bundle)
      const report = lintBundle(bundle)
      if (options.okfValidator !== undefined) {
        const official = runOfficialValidator(bundle, options.okfValidator, options.python)
        if (official.ran) {
          report.errors.push(...official.errors.map(line => `official ${line}`))
          report.warnings.push(...official.warnings.map(line => `official ${line}`))
          report.infos.push(...official.infos.map(line => `official ${line}`))
        } else {
          notes.push(`The official OKF validator did not run (${official.skipped ?? 'unknown reason'}); it needs Python 3.9+ with PyYAML. CI runs it before merging.`)
        }
      }
      lint = formatLint(report)
      if (report.errors.length > 0) {
        throw new LibraryError('lint-failed', `lint failed, so nothing was committed or pushed. Ask the session to fix these, then try again:\n${lint.slice(0, 6000)}`, 422)
      }
      linted = true
      for (const change of inside) {
        const rel = change.path.slice(prefix.length)
        if (rel === 'index.md' || rel.endsWith('/index.md') || rel === 'log.md' || !rel.endsWith('.md')) continue
        const deleted = change.code.includes('D')
        const added = change.code.includes('?') || change.code.includes('A')
        const verb = rel.startsWith('sources/') ? 'Ingestion' : deleted ? 'Removal' : added ? 'Creation' : 'Update'
        let pageTitle = rel
        if (!deleted) {
          pageTitle = await readFile(join(repo, change.path), 'utf8').then(source => metaText(parsePage(source).meta, 'title') ?? rel, () => rel)
        }
        appendLog(bundle, `**${verb}**: [${pageTitle.replace(/[[\]]/g, '')}](${encodeURI(rel)}) — ${title || record.wikiName}`)
      }
    }

    // 2 · Commit only the project wiki's folder.
    const present: string[] = []
    for (const item of scope) {
      const tracked = await git(repo, ['ls-files', '--', item]).catch(() => '')
      if (tracked !== '' || await exists(join(repo, ...item.split('/')))) present.push(item)
    }
    await git(repo, ['add', '-A', '--', ...present])
    // Nothing typed in the dialog: the agent's summary, else one built from the pages themselves.
    if (draft !== undefined) {
      if (summary === '') summary = draft.summary
      if (title === '' && record.pr === undefined) title = draft.title
    }
    if (summary === '' || (title === '' && record.pr === undefined)) {
      const listing = mergeBase === undefined ? [] : parseNameStatus(await git(repo, ['diff', '--cached', '--name-status', '--no-renames', '-z', mergeBase]))
      const suggested = await suggestFor(record, listing, mergeBase)
      if (summary === '') summary = suggested.summary
      if (title === '' && record.pr === undefined) title = suggested.title
    }
    const staged = await git(repo, ['diff', '--cached', '--name-only'])
    if (staged !== '') {
      const email = await git(repo, ['config', 'user.email']).catch(() => '')
      const identity = email === '' ? (/^(.*?)\s*<([^>]+)>$/.exec(options.commitAuthor) ?? []) : []
      const who = identity.length === 3 ? ['-c', `user.name=${identity[1] ?? ''}`, '-c', `user.email=${identity[2] ?? ''}`] : []
      await git(repo, [...who, 'commit', '--quiet', '-m', `${title || `Update the ${record.wikiName} wiki`}\n\n${summary}\n\nWiki-Workspace: ${record.id}`])
    }
    const ahead = mergeBase === undefined ? '1' : await git(repo, ['rev-list', '--count', `${mergeBase}..HEAD`]).catch(() => '0')
    if (ahead === '0') throw new LibraryError('nothing-changed', `Nothing in ${record.wiki} (or its published pages) has changed yet. Ask the session to write or edit pages first.`, 409)
    const commit = await git(repo, ['rev-parse', 'HEAD'])

    // 3 · Judge the whole branch against the base, as CI will.
    const files = mergeBase === undefined ? [] : await changedFiles(repo, mergeBase, 'HEAD', token)

    const verdict = judge(record.wiki, files)
    const reasons = [...verdict.reasons]
    if (!linted && files.some(file => file.path.startsWith(prefix))) reasons.push('lint did not run')
    if (mergeBase === undefined) reasons.push(`no common history with origin/${base}`)
    const eligible = reasons.length === 0

    // 4 · Push and open the pull request.
    let pr: OpenPrAnswer['pr']
    await git(repo, ['push', '--quiet', '-u', 'origin', `HEAD:refs/heads/${record.branch}`], token)
    const host = pullHost(team)
    if (host === undefined) {
      notes.push(`The branch ${record.branch} is pushed. Pull requests are opened automatically on GitHub and Azure DevOps only; open this one in your Git host.`)
    } else if (token === undefined) {
      notes.push(`The branch ${record.branch} is pushed, but ${host.tokenEnv} is not set, so the pull request was not opened. Set it and press Open pull request again.`)
    } else {
      const body = prBody(summary, verdict.pages.map(page => ({
        path: page.path,
        status: page.status,
        before: page.before === undefined ? 'new' : describeReview(page.before),
        after: page.after === undefined ? 'deleted' : describeReview(page.after),
      })), eligible, reasons, lint, [...stamped.map(path => `Reset to an unreviewed draft because it was edited: ${path}`), ...notes], record.id)
      const opened = await host.openOrUpdate({ title, body, head: record.branch, base })
      pr = opened
      if (options.autoMergeLabel !== '') {
        await host.setLabel(opened.number, options.autoMergeLabel, eligible).catch((error: unknown) => {
          notes.push(`Could not ${eligible ? 'add' : 'remove'} the ${options.autoMergeLabel} label: ${(error as Error).message}`)
        })
      }
      // Azure DevOps: auto-complete merges once the branch policies pass (a
      // build validation re-runs the checker); a change that needs a person has it off.
      if (host.setAutoMerge !== undefined) {
        await host.setAutoMerge(opened.number, eligible).catch((error: unknown) => {
          notes.push(`Could not turn auto-complete ${eligible ? 'on' : 'off'}: ${(error as Error).message}`)
        })
      }
      Object.assign(record, { pr: { number: opened.number, url: opened.url } })
    }
    Object.assign(record, { pushed: commit })
    // The toolchain and the review stamps touched the pages: the summary still describes them.
    if (draft !== undefined && mergeBase !== undefined) {
      const fingerprint = await pagesFingerprint(record, mergeBase).catch(() => undefined)
      if (fingerprint !== undefined) Object.assign(record, { draft: { ...draft, fingerprint } })
    }
    await save(data)
    pullsCache = undefined
    return { branch: record.branch, commit, files: files.map(file => file.path), eligible, reasons, pushed: true, ...pr === undefined ? {} : { pr }, stamped, notes, ...round === undefined ? {} : { round } }
  })

  const draftPr = (folder: string, request: { title: string, summary: string }): Promise<DraftAnswer> => serial(async () => {
    const title = request.title.trim().replace(/\s+/g, ' ').slice(0, 200)
    const summary = request.summary.trim()
    if (title === '' || summary === '') throw new LibraryError('bad-request', 'Give both a title and a summary.', 400)
    const data = await load()
    needTeam(data)
    const ofWiki = data.maintains.filter(candidate => candidate.wiki === folder)
    const open = ofWiki.find(candidate => candidate.closed === undefined)
    let record: MaintainRecord | undefined
    let mergeBase: string | undefined
    if (open !== undefined) {
      record = open
      mergeBase = await git(open.workspace, ['merge-base', 'HEAD', `origin/${baseOf(data)}`]).catch(() => undefined)
    } else {
      // A finished round whose folder holds later edits: they go into the next pull request.
      const last = ofWiki.at(-1)
      const from = last === undefined ? undefined : await leftoverOf(data, last)
      if (last !== undefined && from !== undefined) {
        record = last
        mergeBase = from
      }
    }
    if (record === undefined || mergeBase === undefined) {
      throw new LibraryError('no-round', `The ${folder} wiki has no changes waiting for a pull request, so there is nothing to summarize.`, 409)
    }
    const fingerprint = await pagesFingerprint(record, mergeBase)
    const tracked = parseNameStatus(await git(record.workspace, ['diff', '--name-status', '--no-renames', '-z', mergeBase, '--', record.wiki]))
    const untracked = (await git(record.workspace, ['ls-files', '--others', '--exclude-standard', '-z', '--', record.wiki])).split('\0').filter(Boolean)
    const at = new Date().toISOString()
    Object.assign(record, { draft: { title, summary, at, fingerprint } })
    await save(data)
    return { id: record.id, folder, at, files: tracked.length + untracked.length, ...record.pr === undefined || record.closed !== undefined ? {} : { pr: record.pr } }
  })

  const attach = async (folder: string): Promise<LibraryEntry> => {
    const detail = await wiki(folder)
    const data = await load()
    needTeam(data)
    return options.library.put({
      // Not `team-<folder>`: that is the project's maintenance entry.
      id: `team-main-${wikiSlug(folder.replaceAll('/', '-')) || 'wiki'}`,
      name: detail.wiki.name,
      teamWiki: folder,
      root: join(canonical(mainDir), ...folder.split('/')),
      origin: { kind: 'local' },
      addedAt: data.team?.connectedAt ?? new Date().toISOString(),
      fetchedAt: data.refreshedAt ?? new Date().toISOString(),
      // No workspace: sessions only read it; changes go through Maintain.
    })
  }

  const setupHub = (): Promise<TeamStatus> => serial(async () => {
    const data = await load()
    const team = needTeam(data)
    const token = tokenFor(team.provider)
    const base = baseOf(data)
    if (options.hubTemplate === undefined) throw new LibraryError('no-template', 'This build has no hub template.', 500)
    // Only ever the first commit: a repository with any branch is left alone.
    const heads = await git(mainDir, ['ls-remote', '--heads', 'origin'], token)
    if (heads !== '') {
      await syncMain(data)
      await save(data)
      throw new LibraryError('not-empty', 'The repository is not empty any more, so it was not set up. Refresh to see what it holds.', 409)
    }
    const temp = join(options.dir, `setup.${randomBytes(3).toString('hex')}.tmp`)
    try {
      await mkdir(temp, { recursive: true })
      await git(temp, ['init', '--quiet'])
      await git(temp, ['checkout', '--quiet', '-b', base])
      await cp(options.hubTemplate.dir, temp, { recursive: true })
      for (const [path, source] of Object.entries(options.hubTemplate.files)) {
        const target = join(temp, ...path.split('/'))
        await mkdir(join(target, '..'), { recursive: true })
        await copyFile(source, target)
      }
      await git(temp, ['add', '-A'])
      const email = await git(temp, ['config', 'user.email']).catch(() => '')
      const identity = email === '' ? (/^(.*?)\s*<([^>]+)>$/.exec(options.commitAuthor) ?? []) : []
      const who = identity.length === 3 ? ['-c', `user.name=${identity[1] ?? ''}`, '-c', `user.email=${identity[2] ?? ''}`] : []
      await git(temp, [...who, 'commit', '--quiet', '-m', `Set up the team wiki hub\n\nAGENTS.md with an empty project registry, ${options.okfScript} (the OKF toolchain),\nthe official OKF skills under skills/, published/Projects/,\nand the auto-merge checker and workflows under .github/wiki/.`])
      await git(temp, ['push', '--quiet', team.url, `HEAD:refs/heads/${base}`], token)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
    await syncMain(data)
    statsCache.clear()
    pullsCache = undefined
    await save(data)
    return status()
  })

  /**
   * kb-publish: render the project's bundle (as it is in its maintenance
   * workspace, made when there is none) into published/Projects/, then open or
   * update the workspace's pull request. A published change always needs a person.
   */
  const publish = async (folder: string): Promise<PublishAnswer> => {
    const prepared = await serial(async () => {
      const data = await load()
      const team = needTeam(data)
      const project = (await projectsIn(mainDir, team)).find(candidate => candidate.folder === folder)
      if (project === undefined) throw new LibraryError('unknown-wiki', `There is no project wiki at ${folder}. Refresh, or create it.`, 404)
      let record = await openRecordOf(data, folder)
      let created = false
      if (record === undefined) {
        if (!(await exists(join(mainDir, ...folder.split('/'))))) throw new LibraryError('unknown-wiki', `${folder} is registered but not in the repository yet.`, 404)
        record = await newWorkspace(data, folder, project.name, false)
        await save(data)
        created = true
      }
      const bundle = join(record.workspace, ...folder.split('/'))
      const files: BundleFile[] = []
      const walk = async (dir: string, rel: string): Promise<void> => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue
          const path = rel === '' ? entry.name : `${rel}/${entry.name}`
          if (entry.isDirectory()) await walk(join(dir, entry.name), path)
          else if (entry.isFile()) files.push({ path, source: entry.name.endsWith('.md') ? await readFile(join(dir, entry.name), 'utf8') : '' })
        }
      }
      // index.md becomes the landing page: bring it up to date first, as Open
      // pull request will (a source file just added is listed there), so
      // publishing again right after renders the same pages.
      try {
        writeIndex(bundle)
      } catch (error) {
        console.warn('[okf] index failed before publishing; rendering the index as it is:', error)
      }
      await walk(bundle, '')
      const rendered = renderBundle(files, {
        name: project.name,
        folder,
        hubWeb: webUrl(team.url),
        branch: baseOf(data),
        ...project.summary === undefined ? {} : { summary: project.summary },
        ...project.owner === undefined ? {} : { owner: project.owner },
        repos: await roundRepos(data, record),
      })
      // The project's published pages are regenerated as a whole: a page that is gone from the bundle goes from the wiki too.
      await rm(join(record.workspace, ...rendered.dir.split('/')), { recursive: true, force: true })
      await rm(join(record.workspace, ...rendered.landing.split('/')), { force: true })
      for (const page of rendered.pages) {
        const target = join(record.workspace, ...page.path.split('/'))
        await mkdir(join(target, '..'), { recursive: true })
        await writeFile(target, page.content)
      }
      await options.library.put(entryFor(record))
      const pending = await git(record.workspace, ['status', '--porcelain', '--untracked-files=all', '--', rendered.dir, rendered.landing])
      return { record, created, dir: rendered.dir, pages: rendered.pages.length, skipped: rendered.skipped, ...pending === '' ? { unchanged: true } : {} }
    })
    const { record } = prepared
    if (prepared.unchanged === true) return prepared
    try {
      const pr = await openPr(record.id, {
        ...record.pr === undefined ? { title: `Publish ${record.wikiName} to the wiki` } : {},
        summary: `Renders \`${record.wiki}/\` into \`${prepared.dir}/\` for the Azure DevOps wiki. A person reviews published pages before they are synced.`,
      })
      const fresh = (await load()).maintains.find(item => item.id === record.id) ?? record
      return { ...prepared, record: fresh, pr }
    } catch (error) {
      if (error instanceof LibraryError && error.code === 'nothing-changed') return { ...prepared, unchanged: true }
      return { ...prepared, prError: (error as Error).message }
    }
  }

  const wikiAt = async (path: string): Promise<string | undefined> => {
    const data = await load()
    if (data.team === undefined) return undefined
    const here = fold(canonical(path))
    const inside = (dir: string): boolean => {
      const root = fold(canonical(dir))
      return here === root || here.startsWith(`${root}${sep}`)
    }
    // An open round may sit in a fallback folder (see newWorkspace); it wins over the usual one.
    const open = data.maintains.find(record => record.closed === undefined && inside(record.workspace))
    if (open !== undefined) return open.wiki
    const folders = new Set([...(await projectsIn(mainDir, data.team)).map(project => project.folder), ...data.maintains.map(record => record.wiki)])
    for (const folder of folders) {
      if (inside(workspaceDirOf(folder))) return folder
    }
    return undefined
  }

  return { status, connect, refresh, wiki, pulls, create, maintain: openRound, changes, openPr, draftPr, attach, publish, setupHub, initialize, sync, setRepos, review, wikiAt, discard, reset: resetAll }
}

/**
 * The `TOOLCHAIN_VERSION` a toolchain declares (okf.js in its banner, the retired okf.py as a constant).
 * @param source - the script.
 * @returns the version (a date such as `2026.11.23`), or undefined when it declares none.
 */
export function toolchainVersion(source: string): string | undefined {
  return /^(?:\/\/ okf\.js )?TOOLCHAIN_VERSION\s*=\s*["']([\w.-]+)["']/m.exec(source)?.[1]
}

/**
 * A hub AGENTS.md with its rules (everything above `## Project registry`)
 * taken from the template, and its registry kept as it is.
 * @param current - the hub's AGENTS.md.
 * @param template - the plugin's template AGENTS.md.
 * @returns the new text; the current one when either has no registry heading.
 */
export function withAgentRules(current: string, template: string): string {
  const heading = /^## Project registry\s*$/m
  const mine = heading.exec(current)
  const theirs = heading.exec(template)
  if (mine === null || theirs === null) return current
  return template.slice(0, theirs.index) + current.slice(mine.index)
}

/**
 * Compare two dotted versions numerically, part by part.
 * @param a - one version.
 * @param b - the other.
 * @returns negative, zero or positive as a is older, the same or newer.
 */
export function compareVersions(a: string, b: string): number {
  const left = a.split(/[.-]/).map(Number)
  const right = b.split(/[.-]/).map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (Number.isFinite(left[index]) ? left[index] ?? 0 : 0) - (Number.isFinite(right[index]) ? right[index] ?? 0 : 0)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * Whether two remote URLs name the same repository: the same after dropping
 * a user name (Azure DevOps clone URLs carry `org@`), a trailing `.git` or
 * slash, and the case of the host (and, on Azure DevOps, of the whole path,
 * which it treats case-insensitively).
 * @param a - one URL.
 * @param b - the other.
 * @returns whether they match.
 */
export function sameRemote(a: string, b: string): boolean {
  const norm = (value: string): string => {
    const text = value.trim()
    try {
      const url = new URL(text)
      const host = url.hostname.toLowerCase()
      const path = decodeURIComponent(url.pathname).replace(/\/+$/, '').replace(/\.git$/, '')
      const azure = host === 'dev.azure.com' || host.endsWith('.visualstudio.com')
      return `${url.protocol}//${host}${url.port === '' ? '' : `:${url.port}`}${azure ? path.toLowerCase() : path}`
    } catch {
      const scp = /^(?:[\w.-]+@)?([\w.-]+):(.+)$/.exec(text)
      return scp === null ? text : `${(scp[1] ?? '').toLowerCase()}:${(scp[2] ?? '').replace(/\/+$/, '').replace(/\.git$/, '')}`
    }
  }
  return a.trim() !== '' && norm(a) === norm(b)
}

/**
 * Rename a folder, retrying briefly while Windows reports it in use.
 * @param from - the folder.
 * @param to - the new name.
 * @returns false when it stayed locked (EBUSY, EPERM or EACCES after the retries).
 * @throws {Error} any other failure.
 */
async function renameUnlessLocked(from: string, to: string): Promise<boolean> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to)
      return true
    } catch (error) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(String((error as NodeJS.ErrnoException).code))) throw error
      if (attempt >= 4) return false
      await new Promise((done) => { setTimeout(done, 250) })
    }
  }
}

/**
 * A path in the form two spellings of one folder share: case-folded on
 * Windows, whose file system ignores case.
 * @param path - a canonical path.
 * @returns the comparable path.
 */
function fold(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

/**
 * The pull request description.
 * @param summary - what changed, in a sentence.
 * @param pages - each changed page with its review state before and after.
 * @param eligible - the auto-merge verdict.
 * @param reasons - why it needs a person.
 * @param lint - lint output.
 * @param notes - anything the run noticed.
 * @param workspace - the maintenance workspace id.
 * @returns markdown.
 */
export function prBody(summary: string, pages: readonly { path: string, status: string, before: string, after: string }[], eligible: boolean, reasons: readonly string[], lint: string, notes: readonly string[], workspace: string): string {
  return [
    summary,
    '',
    '### Pages',
    '',
    '| Page | Change | Before | After |',
    '|---|---|---|---|',
    ...pages.length === 0 ? ['| (none) | | | |'] : pages.map(page => `| \`${page.path}\` | ${page.status} | ${page.before} | ${page.after} |`),
    '',
    '### Auto-merge',
    '',
    eligible
      ? 'Eligible: lint passed and every page touched was unreviewed. CI re-checks this before merging.'
      : `Needs a person:\n${reasons.map(reason => `- ${reason}`).join('\n')}`,
    '',
    'Pages written by the agent are unreviewed drafts. A person marks a page reviewed with Mark reviewed on the Team Wiki page, which records `verified: { by: "human:<id>", at: <date-time> }`, sets `status: stable` (removing a `needs-review` tag) and a `stale_after` date. A review counts only while it is not older than the page\'s `generated.at` (OKF v0.3).',
    ...lint === '' ? [] : ['', '<details><summary>lint</summary>', '', '```', lint.slice(0, 4000), '```', '</details>'],
    ...notes.length === 0 ? [] : ['', ...notes.map(note => `> ${note}`)],
    '',
    `<!-- dsh-okf team-wiki workspace=${workspace} eligible=${String(eligible)} -->`,
  ].join('\n')
}
