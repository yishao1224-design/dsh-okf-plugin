/**
 * What the Wiki Workbench says about a project: pure functions from the host's
 * answers to one state per question (the code, the pull request, the next
 * steps), so the project table, the project page and its to-do list agree.
 */
import type { CodeState, MaintainRecord, ProjectWiki, PullView, TeamStatus, WikiPage } from '../types/okf.ts'

/** The colour of a status dot. */
export type Tone = 'ok' | 'warn' | 'error' | 'idle'

/** Where a code repository stands against the wiki. */
export type CodeStanding = 'same' | 'changed' | 'unread' | 'unknown' | 'pending'

/** What a pull request waits for. */
export type PullStanding = 'failed' | 'person' | 'auto'

/** One row of the project table: a wiki on the base branch, or one still on its first branch. */
export type ProjectRow =
  | { readonly kind: 'wiki', readonly folder: string, readonly name: string, readonly wiki: ProjectWiki, readonly record: MaintainRecord | undefined, readonly pulls: readonly PullView[] }
  | { readonly kind: 'pending', readonly folder: string, readonly name: string, readonly record: MaintainRecord, readonly pulls: readonly PullView[] }

export const CODE_TONE: Readonly<Record<CodeStanding, Tone>> = { same: 'ok', changed: 'warn', unread: 'warn', unknown: 'idle', pending: 'idle' }
export const PULL_TONE: Readonly<Record<PullStanding, Tone>> = { failed: 'error', person: 'warn', auto: 'ok' }

/**
 * The project's code repositories, as the open round has them when it changed them.
 * @param wiki - the project wiki.
 * @returns the remotes.
 */
export function reposOf(wiki: ProjectWiki): readonly string[] {
  return wiki.roundRepos ?? wiki.repos ?? []
}

/**
 * Where one repository stands.
 * @param wiki - the project wiki.
 * @param repo - one of {@link reposOf}.
 * @returns its standing; `unknown` when the host could not check it.
 */
export function codeStanding(wiki: ProjectWiki, repo: string): CodeStanding {
  if (wiki.repos?.includes(repo) !== true) return 'pending'
  const code: CodeState | undefined = wiki.code?.find(item => item.repo === repo)
  if (code === undefined) return 'unknown'
  if (code.recorded === undefined) return 'unread'
  if (code.behind === true) return 'changed'
  return code.head === undefined ? 'unknown' : 'same'
}

/**
 * The one code state the project table shows: the one that needs work first.
 * @param wiki - the project wiki.
 * @returns the standing, or undefined without code repositories.
 */
export function worstCode(wiki: ProjectWiki): CodeStanding | undefined {
  const all = reposOf(wiki).map(repo => codeStanding(wiki, repo))
  return (['changed', 'unread', 'unknown', 'pending', 'same'] as const).find(state => all.includes(state))
}

/**
 * What a pull request waits for.
 * @param pull - the pull request.
 * @returns failed checks first, then a person, else it merges by itself.
 */
export function pullStanding(pull: PullView): PullStanding {
  if (pull.checks === 'failure') return 'failed'
  return pull.eligible ? 'auto' : 'person'
}

/**
 * The pull request the project table shows.
 * @param pulls - a project's pull requests.
 * @returns the one that needs work first.
 */
export function worstPull(pulls: readonly PullView[]): PullView | undefined {
  return (['failed', 'person', 'auto'] as const).map(state => pulls.find(pull => pullStanding(pull) === state)).find(pull => pull !== undefined)
}

/**
 * Whether a page waits for a person's review.
 * @param page - the page.
 * @returns true when unreviewed or past its review date.
 */
export function needsReview(page: WikiPage): boolean {
  return page.review === 'unreviewed' || page.overdue
}

/**
 * Every project, in registry order, then the new ones not on the base branch yet.
 * @param data - the host's status.
 * @param pulls - the open pull requests, when loaded.
 * @returns the rows.
 */
export function projectRows(data: TeamStatus, pulls: readonly PullView[] | undefined): ProjectRow[] {
  const of = (folder: string): PullView[] => (pulls ?? []).filter(pull => pull.wikis.includes(folder))
  return [
    ...data.wikis.map((wiki): ProjectRow => ({ kind: 'wiki', folder: wiki.folder, name: wiki.name, wiki, record: data.maintains.find(record => record.id === wiki.maintainId), pulls: of(wiki.folder) })),
    ...data.maintains
      .filter(record => record.isNew === true && !data.wikis.some(wiki => wiki.folder === record.wiki))
      .map((record): ProjectRow => ({ kind: 'pending', folder: record.wiki, name: record.wikiName, record, pulls: of(record.wiki) })),
  ]
}

/**
 * Whether someone has to do something about a project. Unreviewed pages alone
 * do not count: most wikis have some, and the table shows how many.
 * @param row - the project.
 * @returns true when it belongs under Needs attention.
 */
export function needsAttention(row: ProjectRow): boolean {
  if (row.pulls.some(pull => pullStanding(pull) !== 'auto')) return true
  if (row.kind === 'pending') return row.record.pr === undefined
  const code = worstCode(row.wiki)
  return row.wiki.missing === true || code === 'changed' || code === 'unread' || row.wiki.stats.overdue > 0
}
