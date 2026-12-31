/**
 * The project registry of a team wiki hub: a Markdown table in the hub's
 * `AGENTS.md`, one row per project.
 *
 *     ## Project registry
 *
 *     | Project | Repo | Summary | Owner | Bundle |
 *     |---|---|---|---|---|
 *     | Payments | https://dev.azure.com/acme/pay/_git/payments | Card and wallet payments | @alice | `payments/` |
 *
 * Columns are found by header name, case-insensitively and in any order:
 * `Project` (or Name), `Repo` (Repository, Code), `Summary` (Description),
 * `Owner` (Owners), `Bundle` (Bundle dir, Directory, Folder, Path). Only
 * `Project` and `Bundle` are required. Cells may use backticks and
 * `[text](url)` links. The first table with both required columns wins.
 *
 * A project whose code is in several repositories lists them all in its Repo
 * cell, separated by `<br>` (commas or spaces between URLs are read too).
 *
 * Pure text in, data out: the Host, the CI checker and the tests share it.
 */

import { repoKey } from '../shared/gitweb.ts'

/**
 * A folder name for a project wiki.
 * @param value - a name or folder.
 * @returns lowercase ASCII letters, digits and dashes.
 */
export function wikiSlug(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

/** One registered project. */
export interface RegistryEntry {
  readonly project: string
  /** Repository-relative bundle folder, `/` separators, no trailing slash. */
  readonly bundle: string
  /** The project's code repositories; left out when the cell is empty. */
  readonly repos?: readonly string[]
  readonly summary?: string
  readonly owner?: string
}

/** The registry table's location in the file, for appending. */
export interface Registry {
  readonly entries: RegistryEntry[]
  /** Index of the table's header line. */
  readonly startLine: number
  /** Index of each entry's row, in the order of `entries`. */
  readonly rows: readonly number[]
  /** Index of the line after the table's last row. */
  readonly endLine: number
}

const COLUMNS: Readonly<Record<keyof RegistryEntry, RegExp>> = {
  project: /^(project|name|project name)$/,
  bundle: /^(bundle|bundle dir|bundle directory|bundle folder|directory|folder|path|wiki)$/,
  repos: /^(repos?|repository|repositories|repo urls?|code|code repos?)$/,
  summary: /^(summary|description|about)$/,
  owner: /^(owner|owners|maintainer|contact)$/,
}

/**
 * Split a table row into cells.
 * @param line - `| a | b |`.
 * @returns the trimmed cells.
 */
function cells(line: string): string[] {
  const body = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return body.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'))
}

/**
 * A cell as plain text: backticks dropped, a link reduced to its target or text.
 * @param cell - the cell.
 * @param preferUrl - take a link's URL rather than its text.
 * @returns the text.
 */
function plain(cell: string, preferUrl = false): string {
  const link = /\[([^\]]*)\]\(([^)\s]+)\)/.exec(cell)
  const value = link === null ? cell : preferUrl ? link[2] ?? '' : cell.replace(link[0], link[1] ?? '')
  return value.replace(/`/g, '').replace(/<([^>]+)>/g, '$1').trim()
}

/** A git remote: https, ssh:// or scp-style. */
export const REMOTE = /^(https?:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)\S+$/

/**
 * The repositories a Repo cell (or a form field) names.
 * @param value - one, or several separated by `<br>`; URLs may also be separated by commas or spaces.
 * @returns the repositories as written, without repeats.
 */
export function splitRepos(value: string): string[] {
  const out: string[] = []
  for (const piece of value.split(/<br\s*\/?>/i)) {
    const links = [...piece.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map(match => match[1] ?? '')
    const text = plain(piece)
    const words = text.split(/[\s,;]+/).filter(word => word !== '')
    // Anything that is not a list of URLs (a path, a note) stays one value.
    out.push(...links.length > 0 ? links : words.length > 1 && words.every(word => REMOTE.test(word)) ? words : [text])
  }
  return uniqueRepos(out.filter(repo => repo !== '' && repo !== '-' && repo !== '—'))
}

/**
 * Drop repeats of the same repository, however its URL is written.
 * @param repos - the repositories.
 * @returns the first of each.
 */
export function uniqueRepos(repos: readonly string[]): string[] {
  const seen = new Set<string>()
  return repos.filter((repo) => {
    const key = repoKey(repo)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Normalize a bundle folder.
 * @param value - as written.
 * @returns `a/b`, or '' when it names the repository root or is unsafe.
 */
export function cleanBundle(value: string): string {
  const path = value.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/+$/, '').trim()
  if (path === '.' || path.split('/').some(part => part === '..' || part === '')) return ''
  return path
}

/**
 * Parse the registry out of AGENTS.md.
 * @param source - the file.
 * @returns the registry, or undefined when the file has no registry table.
 */
export function parseRegistry(source: string): Registry | undefined {
  const lines = source.split(/\r?\n/)
  for (let index = 0; index + 1 < lines.length; index += 1) {
    const header = lines[index] ?? ''
    const rule = lines[index + 1] ?? ''
    if (!header.trim().startsWith('|') || !/^\s*\|?\s*:?-{3,}/.test(rule)) continue
    const names = cells(header).map(name => plain(name).toLowerCase())
    const column = (key: keyof RegistryEntry): number => names.findIndex(name => COLUMNS[key].test(name))
    const at = { project: column('project'), bundle: column('bundle'), repos: column('repos'), summary: column('summary'), owner: column('owner') }
    if (at.project < 0 || at.bundle < 0) continue
    const entries: RegistryEntry[] = []
    const rows: number[] = []
    let line = index + 2
    for (; line < lines.length && (lines[line] ?? '').trim().startsWith('|'); line += 1) {
      const row = cells(lines[line] ?? '')
      const project = plain(row[at.project] ?? '')
      const bundle = cleanBundle(plain(row[at.bundle] ?? ''))
      if (project === '' || bundle === '') continue
      const optional = (key: 'summary' | 'owner'): string | undefined => {
        const value = at[key] < 0 ? '' : plain(row[at[key]] ?? '')
        return value === '' || value === '-' || value === '—' ? undefined : value
      }
      const repos = at.repos < 0 ? [] : splitRepos(row[at.repos] ?? '')
      const summary = optional('summary')
      const owner = optional('owner')
      entries.push({ project, bundle, ...repos.length === 0 ? {} : { repos }, ...summary === undefined ? {} : { summary }, ...owner === undefined ? {} : { owner } })
      rows.push(line)
    }
    return { entries, startLine: index, rows, endLine: line }
  }
  return undefined
}

/**
 * Escape a value for a table cell.
 * @param value - the text.
 * @returns the cell text.
 */
function cell(value: string | undefined): string {
  return value === undefined || value.trim() === '' ? '—' : value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
}

/**
 * The Repo cell for a project's repositories.
 * @param repos - the repositories.
 * @returns the cell text, one repository per line where the table is rendered.
 */
function repoCell(repos: readonly string[] | undefined): string {
  return cell(repos?.join('<br>'))
}

/**
 * Set a registered project's code repositories. Its other cells, and every
 * other row, stay as they are; a table without a Repo column gets one.
 * @param source - the AGENTS.md text.
 * @param bundle - the project's bundle folder.
 * @param repos - its repositories from now on.
 * @returns the new file, or undefined when the registry has no such project.
 */
export function setRegistryRepos(source: string, bundle: string, repos: readonly string[]): string | undefined {
  const registry = parseRegistry(source)
  const row = registry?.rows[registry.entries.findIndex(entry => entry.bundle === bundle)]
  if (registry === undefined || row === undefined) return undefined
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(/\r?\n/)
  const names = cells(lines[registry.startLine] ?? '').map(name => plain(name).toLowerCase())
  let column = names.findIndex(name => COLUMNS.repos.test(name))
  if (column < 0) {
    column = names.length
    for (let index = registry.startLine; index < registry.endLine; index += 1) {
      const line = (lines[index] ?? '').trimEnd().replace(/(?<!\\)\|$/, '').trimEnd()
      // A short row is filled up first, so the new cell lands in the new column.
      const missing = index === registry.startLine + 1 ? '' : ' | —'.repeat(Math.max(0, names.length - cells(line).length))
      lines[index] = index === registry.startLine ? `${line} | Repo |` : index === registry.startLine + 1 ? `${line}|---|` : `${line}${missing} | — |`
    }
  }
  // Only the one cell is rewritten; the others keep their exact text.
  const line = (lines[row] ?? '').trim()
  const parts = line.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/)
  while (parts.length <= column) parts.push(' — ')
  parts[column] = ` ${repoCell(repos)} `
  lines[row] = `|${parts.join('|')}|`
  return lines.join(eol)
}

/**
 * Add a project to AGENTS.md: a row at the end of the registry table, or a new
 * `## Project registry` section when the file has none.
 * @param source - the file ('' when it does not exist).
 * @param entry - the project.
 * @returns the new file.
 */
export function addRegistryRow(source: string, entry: RegistryEntry): string {
  const row = `| ${cell(entry.project)} | ${repoCell(entry.repos)} | ${cell(entry.summary)} | ${cell(entry.owner)} | \`${entry.bundle}/\` |`
  const registry = parseRegistry(source)
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  if (registry === undefined) {
    const section = [
      '## Project registry',
      '',
      'One row per project. Agents read this table to find a project\'s OKF bundle in this repository. A project with several code repositories lists them in its Repo cell, separated by `<br>`.',
      '',
      '| Project | Repo | Summary | Owner | Bundle |',
      '|---|---|---|---|---|',
      row,
      '',
    ].join(eol)
    return source.trim() === '' ? `# Agent instructions${eol}${eol}${section}` : `${source.replace(/\s*$/, '')}${eol}${eol}${section}`
  }
  const lines = source.split(/\r?\n/)
  // A registry with a different column order gets the cells in its own order.
  const header = cells(lines[registry.startLine] ?? '')
  const names = header.map(name => plain(name).toLowerCase())
  const ordered = names.some(name => !/^(project|repo|summary|owner|bundle)$/.test(name))
    ? `| ${names.map((name) => {
      if (COLUMNS.project.test(name)) return cell(entry.project)
      if (COLUMNS.bundle.test(name)) return `\`${entry.bundle}/\``
      if (COLUMNS.repos.test(name)) return repoCell(entry.repos)
      if (COLUMNS.summary.test(name)) return cell(entry.summary)
      if (COLUMNS.owner.test(name)) return cell(entry.owner)
      return '—'
    }).join(' | ')} |`
    : `| ${names.map(name => ({ project: cell(entry.project), repo: repoCell(entry.repos), summary: cell(entry.summary), owner: cell(entry.owner), bundle: `\`${entry.bundle}/\`` })[name] ?? '—').join(' | ')} |`
  lines.splice(registry.endLine, 0, names.length > 0 ? ordered : row)
  return lines.join(eol)
}
