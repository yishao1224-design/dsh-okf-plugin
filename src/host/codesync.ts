/**
 * Sync from code: which code commit a project wiki reflects, which of its
 * pages cite files that changed since, and the task a session gets to bring
 * those pages up to date.
 *
 * The commit is recorded in the bundle's log.md: each sync adds a dated
 * entry carrying `` `code_commit: <sha>` ``, and the newest one wins (log.md
 * is newest first; rotated `archive/log-YYYY.md` files are read too). That
 * keeps SCHEMA.md, the bundle conventions, out of every sync's diff. Wikis
 * synced before that kept `code_commit` in SCHEMA.md's frontmatter, which is
 * still read and is dropped the next time a sync records a commit; wikis
 * with neither fall back to the commit their pages' `sources` cite most
 * often (`…/blob/<sha>/…`, or Azure DevOps' `…&version=GC<sha>`).
 *
 * A project may have several code repositories. Each has its own sync entries
 * (the entry names the repository), so each is compared from its own commit.
 */

import { linkedCommits, mentionsRepo, repoKey, repoLabel } from '../shared/gitweb.ts'
import { splitPage } from './review.ts'

/** A changed file between two commits, from `git diff --name-status`. */
export interface CodeChange {
  /** A added, M modified, D deleted, R renamed (path is the new one, from the old one). */
  readonly status: string
  readonly path: string
  readonly from?: string
}

/** A page whose `sources` cite changed files. */
export interface AffectedPage {
  readonly path: string
  readonly cites: readonly string[]
}

/**
 * The `code_commit` a SCHEMA.md records.
 * @param schema - the SCHEMA.md text.
 * @returns the commit, or undefined.
 */
export function schemaCommit(schema: string): string | undefined {
  const page = splitPage(schema)
  if (page === undefined) return undefined
  for (const line of page.block) {
    const match = /^code_commit:\s*["']?([0-9a-f]{7,40})["']?\s*(#.*)?$/.exec(line)
    if (match !== null) return match[1]
  }
  return undefined
}

/**
 * The commit pages cite most often in source links (`…/blob/<sha>/…`, or
 * `…?path=…&version=GC<sha>` on Azure DevOps).
 * @param frontmatters - the pages' frontmatter text.
 * @returns the commit, or undefined when none cites one.
 */
export function citedCommit(frontmatters: readonly string[]): string | undefined {
  const counts = new Map<string, number>()
  for (const text of frontmatters) {
    for (const sha of linkedCommits(text)) {
      counts.set(sha, (counts.get(sha) ?? 0) + 1)
    }
  }
  let best: string | undefined
  let most = 0
  for (const [sha, count] of counts) {
    if (count > most) {
      best = sha
      most = count
    }
  }
  return best
}

/**
 * The frontmatter of a page, as text.
 * @param source - the page.
 * @returns the frontmatter lines joined, or '' without frontmatter.
 */
export function frontmatterOf(source: string): string {
  return splitPage(source)?.block.join('\n') ?? ''
}

/**
 * The commit a wiki's logs record for one of its code repositories: the
 * newest sync entry naming it. For the project's first repository, an entry
 * naming none, or one the project no longer lists (its URL changed), counts
 * when nothing names it.
 * @param logs - log.md, then the rotated archive logs, each newest first.
 * @param repos - the project's repositories.
 * @param repo - the one asked about.
 * @returns the commit, and whether an entry names this repository; undefined when none is recorded.
 */
export function logCommit(logs: readonly string[], repos: readonly string[], repo: string): { readonly commit: string, readonly named: boolean } | undefined {
  const key = repoKey(repo)
  const known = new Set(repos.map(repoKey))
  let fallback: string | undefined
  for (const line of logs.flatMap(log => log.split(/\r?\n/))) {
    const commit = /`code_commit:\s*([0-9a-f]{7,40})`/.exec(line)?.[1]
    if (commit === undefined) continue
    const name = /\breflects (\S+) at `code_commit:/.exec(line)?.[1]
    if (name !== undefined && repoKey(name) === key) return { commit, named: true }
    if (name === undefined || !known.has(repoKey(name))) fallback ??= commit
  }
  return fallback === undefined || repoKey(repos[0] ?? '') !== key ? undefined : { commit: fallback, named: false }
}

/**
 * The frontmatter lines that can be about one of a project's repositories, so
 * that the same path or a commit in another one is not mistaken for it.
 * @param frontmatter - a page's frontmatter text.
 * @param repos - the project's repositories.
 * @param repo - the one asked about.
 * @returns the text without the lines that link to the project's other repositories.
 */
export function linesAbout(frontmatter: string, repos: readonly string[], repo: string): string {
  const others = repos.filter(other => repoKey(other) !== repoKey(repo))
  if (others.length === 0) return frontmatter
  return frontmatter.split('\n').filter(line => mentionsRepo(line, repo) || !others.some(other => mentionsRepo(line, other))).join('\n')
}

/**
 * Add the sync entry to a log.md, as `okf.js log` adds entries: under
 * today's `## YYYY-MM-DD` heading, newest first.
 * @param log - the log.md text, or undefined when there is none yet.
 * @param entry - what the sync did: the commit, the one before, and the repository.
 * @param entry.commit - the code commit the wiki now reflects.
 * @param entry.from - the commit it reflected before, if any.
 * @param entry.repo - the code repository, for people reading the log.
 * @param date - today, `YYYY-MM-DD`.
 * @returns the new text.
 */
export function addLogCommit(log: string | undefined, entry: { commit: string, from?: string, repo: string }, date: string): string {
  return addLogLine(log, `* **Sync**: the wiki reflects ${entry.repo} at \`code_commit: ${entry.commit}\`${entry.from === undefined ? ' (first read-through)' : ` (was ${entry.from.slice(0, 10)})`}.`, date)
}

/**
 * Add one entry to a log.md, as `okf.js log` adds entries: under today's
 * `## YYYY-MM-DD` heading, newest first.
 * @param log - the log.md text, or undefined when there is none yet.
 * @param line - the entry, e.g. `* **Fix**: …`.
 * @param date - today, `YYYY-MM-DD`.
 * @returns the new text.
 */
export function addLogLine(log: string | undefined, line: string, date: string): string {
  const eol = log?.includes('\r\n') === true ? '\r\n' : '\n'
  const text = log ?? `# Bundle Update Log${eol}`
  const lines = text.split(/\r?\n/)
  const heading = `## ${date}`
  const at = lines.indexOf(heading)
  if (at >= 0) {
    lines.splice(at + 1, 0, line)
  } else {
    const h1 = lines.findIndex(item => item.startsWith('# '))
    lines.splice(h1 < 0 ? 0 : h1 + 1, 0, '', heading, line)
  }
  const out = lines.join(eol)
  return out.endsWith(eol) ? out : out + eol
}

/**
 * Drop the `code_commit` / `code_synced` keys earlier syncs wrote into a SCHEMA.md.
 * @param schema - the SCHEMA.md text.
 * @returns the text without them (the same string when it had none).
 */
export function dropSchemaCommit(schema: string): string {
  const page = splitPage(schema)
  if (page === undefined || !page.block.some(line => /^code_(commit|synced):/.test(line))) return schema
  const block = page.block.filter(line => !/^code_(commit|synced):/.test(line))
  return ['---', ...block, '---', ''].join(page.eol) + page.body
}

/**
 * Set `code_commit` and `code_synced` in a SCHEMA.md (the earlier layout; kept for tests and old callers).
 * @param schema - the SCHEMA.md text.
 * @param commit - the code commit the wiki now reflects.
 * @param date - today, `YYYY-MM-DD`.
 * @returns the new text (unchanged when it has no frontmatter).
 */
export function setSchemaCommit(schema: string, commit: string, date: string): string {
  const page = splitPage(schema)
  if (page === undefined) return schema
  const block = page.block.filter(line => !/^code_(commit|synced):/.test(line))
  block.push(`code_commit: ${commit}`, `code_synced: ${date}`)
  return ['---', ...block, '---', ''].join(page.eol) + page.body
}

/**
 * Same commit, when either may be abbreviated.
 * @param a - one commit.
 * @param b - the other.
 * @returns whether they name the same commit.
 */
export function sameCommit(a: string, b: string): boolean {
  return a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a))
}

/**
 * Read `git diff --name-status -z` output.
 * @param raw - the output.
 * @returns the changes.
 */
export function parseNameStatus(raw: string): CodeChange[] {
  const parts = raw.split('\0').filter(part => part !== '')
  const out: CodeChange[] = []
  for (let index = 0; index < parts.length;) {
    const status = parts[index] ?? ''
    if (/^[RC]/.test(status)) {
      out.push({ status: status[0] ?? 'R', from: parts[index + 1] ?? '', path: parts[index + 2] ?? '' })
      index += 3
    } else {
      out.push({ status: status[0] ?? 'M', path: parts[index + 1] ?? '' })
      index += 2
    }
  }
  return out
}

/**
 * The pages whose frontmatter cites a changed file (by its repository path).
 * @param pages - bundle-relative path and frontmatter text of each page.
 * @param changes - the changed files.
 * @returns the affected pages, with what each cites.
 */
export function affectedPages(pages: readonly { path: string, frontmatter: string }[], changes: readonly CodeChange[]): AffectedPage[] {
  const paths = [...new Set(changes.flatMap(change => change.from === undefined ? [change.path] : [change.path, change.from]))]
  // A link may carry the path percent-encoded (`app/%5Bid%5D/page.tsx`).
  const named = (text: string, path: string): boolean => {
    for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
      // A whole path: not the tail of a longer name, nor the head of one.
      if (/[\s/'"(:,[=]/.test(text[at - 1] ?? ' ') && /[\s'"),#\]&?}:]/.test(text[at + path.length] ?? ' ')) return true
    }
    return false
  }
  const out: AffectedPage[] = []
  for (const page of pages) {
    const cites = paths.filter(path => named(page.frontmatter, path) || named(page.frontmatter, path.split('/').map(encodeURIComponent).join('/')))
    if (cites.length > 0) out.push({ path: page.path, cites })
  }
  return out
}

/**
 * The opening line of every task the plugin writes for a wiki session: which
 * skill to work with and which rules apply, so the session does not have to guess.
 * @param folder - the wiki folder (the OKF bundle).
 * @returns the line.
 */
export function skillPreamble(folder: string): string {
  return `Use the official \`okf-generate\` skill for this (load it first): write and change every page of \`${folder}/\` the way it says (OKF v0.3). On top of it, follow the hub's AGENTS.md (its writing, review and curation rules) and \`${folder}/SCHEMA.md\` (page types, properties, tags, review cycle). Every page's \`type\` comes from SCHEMA.md's Type registry, spelled as listed: never make up a type (okf-generate's example types do not apply); when none fits, ask me, and add one to the registry only after I agree. Never make up a frontmatter property either: besides OKF's own, use only those in SCHEMA.md's Property registry, for the page types it names (okf-generate's freedom to add extension keys does not apply). Facts such as versions, sizes, endpoints and states go in the body, in a table with citations. When a property is really needed, ask me, and add it to the registry only after I agree, before any page uses it.`
}

/** One code repository in a sync task. */
export interface SyncTaskRepo {
  readonly url: string
  /** The code checkout, workspace-relative, e.g. `.code/payments`. */
  readonly code: string
  /** The commit the wiki reflected; undefined for a repository the wiki has not read yet. */
  readonly from?: string
  readonly to: string
  readonly commits: readonly string[]
  readonly changes: readonly CodeChange[]
  readonly affected: readonly AffectedPage[]
  /** `<web>/blob/<to>/<path>` (Azure DevOps: `<web>?path=/<path>&version=GC<to>`), for re-pinned sources. */
  readonly resource: string
}

/** What {@link syncPrompt} needs. */
export interface SyncTask {
  readonly wikiName: string
  readonly folder: string
  /** Every code repository of the project, also those without changes. */
  readonly repos: readonly SyncTaskRepo[]
  readonly agent: string
}

const LIST_CAP = 150

/**
 * The task a session gets to update a project wiki for code changes.
 * @param task - the changes and where things are.
 * @returns the prompt.
 */
export function syncPrompt(task: SyncTask): string {
  const short = (sha: string): string => sha.slice(0, 10)
  const list = <T>(items: readonly T[], line: (item: T) => string): string[] => [
    ...items.slice(0, LIST_CAP).map(line),
    ...items.length > LIST_CAP ? [`- … and ${String(items.length - LIST_CAP)} more`] : [],
  ]
  const label: Record<string, string> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'type changed' }
  const several = task.repos.length > 1
  const fresh = (repo: SyncTaskRepo): boolean => repo.from === undefined
  const moved = (repo: SyncTaskRepo): boolean => repo.from !== undefined && repo.from !== repo.to
  const touched = task.repos.filter(repo => fresh(repo) || moved(repo))
  /** What changed in one repository. */
  const changesIn = (repo: SyncTaskRepo, from: string): string[] => [
    `The code is checked out read-only at \`${repo.code}/\`, at ${short(repo.to)}. See a change with \`git -C ${repo.code} diff ${short(from)} ${short(repo.to)} -- <path>\`, and the history with \`git -C ${repo.code} log ${short(from)}..${short(repo.to)}\`.`,
    '',
    `Commits (${String(repo.commits.length)}):`,
    ...list(repo.commits, commit => `- ${commit}`),
    '',
    `Changed files (${String(repo.changes.length)}):`,
    ...list(repo.changes, change => `- ${label[change.status] ?? change.status}: ${change.path}${change.from === undefined ? '' : ` (from ${change.from})`}`),
    '',
    repo.affected.length === 0
      ? 'No page cites these files in its `sources`, so find the pages they affect by reading the wiki (start from index.md).'
      : `Pages that cite changed files (start here, but other pages may be affected too):`,
    ...list(repo.affected, page => `- ${page.path}: ${page.cites.join(', ')}`),
    '',
  ]
  const only = task.repos[0]
  const lead = !several && only?.from !== undefined
    ? [
        `Update the ${task.wikiName} project wiki (the OKF bundle \`${task.folder}/\`) for the code changes in ${only.url} from ${short(only.from)} to ${short(only.to)}.`,
        '',
        ...changesIn(only, only.from),
      ]
    : [
        `Update the ${task.wikiName} project wiki (the OKF bundle \`${task.folder}/\`) for its code. The project's code is in ${String(task.repos.length)} repositories, each checked out read-only:`,
        ...task.repos.map(repo => `- ${repo.url} at \`${repo.code}/\`: ${repo.from === undefined ? `not read into this wiki yet, now at ${short(repo.to)}` : moved(repo) ? `changed from ${short(repo.from)} to ${short(repo.to)}` : `no changes since ${short(repo.to)}`}`),
        '',
        ...touched.flatMap(repo => repo.from === undefined
          ? [
              `## ${repoLabel(repo.url)} (read through)`,
              '',
              `The wiki records no commit of this repository to compare with, so read \`${repo.code}/\` through (at ${short(repo.to)}): the directory tree, README, build files, configuration and entry points first, then the main modules in full. Write the pages it needs and the wiki does not have yet (its job, main modules, data, how to build, run and test it), and update the existing overview and architecture pages to say how it works with the project's other repositories.`,
              '',
            ]
          : [`## ${repoLabel(repo.url)}`, '', ...changesIn(repo, repo.from)]),
      ]
  return [
    skillPreamble(task.folder),
    '',
    ...lead,
    'Then:',
    `- Update every page whose content no longer matches the code. Write as an unreviewed draft (status: draft, generated: { by: "${task.agent}", at: "<now as an RFC 3339 date-time>" }); never mark your own changes reviewed.`,
    ...several
      ? ['- Cite each file by its URL in its own repository, and re-point the `sources` you re-read at the new commit:', ...touched.map(repo => `  - ${repoLabel(repo.url)}: resource: ${repo.resource}`)]
      : [`- Re-point the \`sources\` you re-read at the new commit (resource: ${only?.resource ?? ''}).`],
    '- Add a page for a new module or concept no page covers, at the root or in the folder SCHEMA.md lists for that area (propose a new folder in SCHEMA.md rather than making one up). For something removed, mark its page deprecated with a `## Deprecation` section (or `superseded_by` when another page replaces it); do not delete it.',
    '- Skip changes that do not change what the wiki says (tests, formatting, refactors with the same behaviour).',
    `- Never copy a source into the wiki (no capture pages, nothing new under \`${task.folder}/sources/\`): cite it by its URL at the new commit.`,
    `- Add a log entry, run \`node scripts/okf.js links --bundle ${task.folder}\`, \`index\` and \`lint\`, and fix what lint reports.`,
    several
      ? `- log.md already has a **Sync** entry for each of these repositories (${touched.map(repo => `${repoLabel(repo.url)} at \`code_commit: ${repo.to}\``).join(', ')}); keep them, and add your own entry for the pages you changed.`
      : `- log.md already has a **Sync** entry recording \`code_commit: ${only?.to ?? ''}\`; keep it, and add your own entry for the pages you changed.`,
    '',
    'Never edit anything under `.code/`. When you are done, give me a short summary of what you changed and what you were unsure about; I will press Open pull request.',
  ].join('\n')
}
