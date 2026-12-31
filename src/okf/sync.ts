/**
 * Which code commit a project wiki reflects, read from and written to the
 * bundle on disk. Shared by the plugin's Sync from code (host/team.ts) and
 * `okf.js sync-status` / `sync-record`, so every agent compares from the same
 * commit and records it the same way. The text rules are in host/codesync.ts.
 *
 * @module
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addLogCommit, addLogLine, citedCommit, dropSchemaCommit, frontmatterOf, logCommit, schemaCommit } from '../host/codesync.ts'
import { dropKeys, joinPage, RETIRED_KEYS, setKeys, splitPage, today } from '../host/review.ts'
import { fixSourceLinks, mentionsRepo } from '../shared/gitweb.ts'

/** Pages read per wiki, at most. */
const PAGE_CAP = 5000

/** A recorded commit, and whether a log entry names the repository it is for. */
export interface RecordedCommit {
  readonly commit: string
  readonly named: boolean
}

/**
 * A file's text.
 * @param path - the file.
 * @returns the text, or undefined when it cannot be read.
 */
function read(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/**
 * Every page of a bundle folder (captures and archive left out) with its frontmatter text.
 * @param dir - the bundle root.
 * @returns bundle-relative path and frontmatter of each.
 */
export function bundleFrontmatters(dir: string): { path: string, frontmatter: string }[] {
  const out: { path: string, frontmatter: string }[] = []
  const walk = (folder: string, rel: string): void => {
    let entries
    try {
      entries = readdirSync(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (out.length >= PAGE_CAP || entry.name.startsWith('.')) continue
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (rel === '' && (entry.name === 'sources' || entry.name === 'archive')) continue
        walk(join(folder, entry.name), path)
      } else if (entry.name.endsWith('.md')) {
        out.push({ path, frontmatter: frontmatterOf(read(join(folder, entry.name)) ?? '') })
      }
    }
  }
  walk(dir, '')
  return out
}

/**
 * The commit a bundle folder reflects of each code repository: the newest
 * log.md sync entry (then rotated archive logs, newest year first), else
 * SCHEMA.md's `code_commit` from earlier syncs (when a project had one
 * repository, now its first), else the commit its pages cite most.
 * @param dir - the bundle root.
 * @param repos - the project's repositories.
 * @returns one item per repository, undefined where nothing is recorded.
 */
export function recordedCommits(dir: string, repos: readonly string[]): Array<RecordedCommit | undefined> {
  let rotated: string[] = []
  try {
    rotated = readdirSync(join(dir, 'archive')).filter(name => /^log-\d{4}\.md$/.test(name)).sort().reverse()
  } catch {
    // No archive yet.
  }
  const logs = [join(dir, 'log.md'), ...rotated.map(name => join(dir, 'archive', name))].map(path => read(path) ?? '')
  const out: Array<RecordedCommit | undefined> = repos.map(repo => logCommit(logs, repos, repo))
  if (out.every(item => item !== undefined)) return out
  const fromSchema = schemaCommit(read(join(dir, 'SCHEMA.md')) ?? '')
  if (out.length > 0 && out[0] === undefined && fromSchema !== undefined) out[0] = { commit: fromSchema, named: false }
  if (out.every(item => item !== undefined)) return out
  const pages = bundleFrontmatters(dir)
  return out.map((item, index) => {
    if (item !== undefined) return item
    const repo = repos[index] ?? ''
    // With several repositories only a link into this one says anything about it.
    const commit = citedCommit(pages.map(page => repos.length === 1 ? page.frontmatter : page.frontmatter.split('\n').filter(line => mentionsRepo(line, repo)).join('\n')))
    return commit === undefined ? undefined : { commit, named: false }
  })
}

/**
 * Record in a bundle's log.md which commit of each repository the wiki now
 * reflects, and drop the `code_commit` an earlier sync left in SCHEMA.md (once).
 * @param bundle - the bundle root.
 * @param entries - the repositories, the project's first one first.
 */
export function recordSync(bundle: string, entries: ReadonlyArray<{ commit: string, repo: string, from?: string }>): void {
  const log = join(bundle, 'log.md')
  let text = read(log)
  // Each entry goes on top, so the last one written is the project's first repository.
  for (const entry of [...entries].reverse()) text = addLogCommit(text, entry, today())
  if (text !== undefined) writeFileSync(log, text)
  // Earlier Initialize runs asked for GitHub-shaped links (`…/_git/<repo>/blob/<sha>/<path>`),
  // which Azure DevOps answers with a 404: rewrite them while the pages are open anyway.
  let fixed = 0
  for (const page of bundleFrontmatters(bundle)) {
    const file = join(bundle, ...page.path.split('/'))
    const before = read(file)
    if (before === undefined) continue
    const out = fixSourceLinks(before)
    if (out.count === 0) continue
    writeFileSync(file, out.text)
    fixed += out.count
  }
  if (fixed > 0) writeFileSync(log, addLogLine(read(log), `* **Fix**: rewrote ${String(fixed)} Azure DevOps source link${fixed === 1 ? '' : 's'} from \`/blob/<sha>/<path>\` to \`?path=/<path>&version=GC<sha>\`, the form Azure DevOps serves.`, today()))
  const schema = join(bundle, 'SCHEMA.md')
  const before = read(schema)
  if (before === undefined) return
  const after = dropSchemaCommit(before)
  if (after !== before) writeFileSync(schema, after)
}

/**
 * Name a project wiki in its SCHEMA.md (`wiki_name`), without the retired keys a copied one may carry.
 * @param bundle - the bundle root.
 * @param name - the project's name.
 */
export function setWikiName(bundle: string, name: string): void {
  const path = join(bundle, 'SCHEMA.md')
  const schema = splitPage(readFileSync(path, 'utf8'))
  if (schema !== undefined) {
    writeFileSync(path, joinPage({ ...schema, block: setKeys(dropKeys(schema.block, RETIRED_KEYS), { wiki_name: [`wiki_name: ${JSON.stringify(name)}`] }) }))
  }
}
