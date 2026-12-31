/**
 * `okf.js`: the OKF toolchain as a command, for wiki repositories (their CI
 * and the agents working in them) and new knowledge bases. Built to
 * `lib/okf.js`; the plugin copies it to `scripts/okf.js`.
 *
 *     node scripts/okf.js <command> [--bundle DIR] …
 *
 *     init [--name NAME] [--description TEXT]   lay out a new bundle
 *     lint                                     check the bundle against the OKF spec
 *                                              and its own conventions
 *     search "QUERY" [--type T] [--limit N] [--deprecated]
 *                                              find pages by keyword, best first;
 *                                              a retired page brings up the one that
 *                                              replaced it; --deprecated also lists
 *                                              the retired ones
 *     similar "TITLE" [--limit N]              before writing a new page: the pages
 *                                              that may already cover it
 *     index                                    regenerate index.md (and one per folder)
 *     move FROM TO                             move a page (TO ending in / keeps its
 *                                              name) and repoint every link to it
 *     links                                    expand [[wiki-links]]
 *     log "MESSAGE"                            add a log.md entry for today
 *     drift [--hash FILE | --sha256 FILE]      check pinned sources (blob: and sha256:);
 *                                              --hash prints a file's blob pin,
 *                                              --sha256 its sha256 pin
 *     migrate [--dry-run]                      move the bundle to OKF v0.3
 *     rules [--print]                          bring the Team rules in SCHEMA.md up to
 *                                              date, leaving the rest of it alone;
 *                                              --print only shows the current ones
 *     version
 *
 *   In a team wiki hub (see its skills/wiki-*):
 *     new-project --name NAME [--repo URL]… [--owner WHO] [--summary TEXT] [--folder DIR]
 *                                              lay out a project's bundle and register
 *                                              it in AGENTS.md
 *     sync-status                              check the project's code out under .code/
 *                                              and list what changed since the wiki's last
 *                                              sync, and the pages that cite it
 *     sync-record                              then, with the pages updated: record the
 *                                              commits sync-status reported in log.md
 *     review-queue                             the pages waiting for a person, and why
 *     mark-reviewed PAGE… --by ID [--stale-after DATE]
 *                                              record a person's review on pages that
 *                                              person confirmed
 *
 * `--bundle` is relative to the current folder; without it the folder itself
 * is the bundle when it holds SCHEMA.md, else its one subfolder that does.
 * Exit 0 on success, 1 when lint finds errors, drift finds moved sources or
 * sync-status cannot read a repository, 2 on a usage problem.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { HubError, markPages, newProject, reviewQueue, syncRecord, syncStatus } from './hub.ts'
import { sharedRules } from './rules.ts'
import { searchBundle, similarPages } from './search.ts'
import { appendLog, detectBundle, drift, expandLinks, fileSha256, formatLint, gitBlob, initBundle, lint, migrateBundle, movePage, OKF_VERSION, refreshRules, TOOLCHAIN_VERSION, writeIndex } from './toolchain.ts'

const [command, ...rest] = process.argv.slice(2)
const flags = new Map<string, string | true>()
const positional: string[] = []
for (let index = 0; index < rest.length; index += 1) {
  const arg = rest[index] ?? ''
  if (!arg.startsWith('--')) {
    positional.push(arg)
    continue
  }
  const [key, inline] = arg.slice(2).split(/=(.*)/s, 2)
  const next = rest[index + 1]
  // A project may have several repositories: --repo repeats, kept as the registry writes them.
  const add = (value: string): void => {
    const before = flags.get(key ?? '')
    flags.set(key ?? '', key === 'repo' && typeof before === 'string' ? `${before}<br>${value}` : value)
  }
  if (inline !== undefined) add(inline)
  else if (['bundle', 'name', 'description', 'python', 'validator', 'hash', 'sha256', 'type', 'limit', 'repo', 'owner', 'summary', 'folder', 'by', 'stale-after'].includes(key ?? '') && next !== undefined) {
    add(next)
    index += 1
  } else flags.set(key ?? '', true)
}
const flag = (name: string): string | undefined => {
  const value = flags.get(name)
  return typeof value === 'string' ? value : undefined
}

/**
 * Stop with a usage error.
 * @param message - what is wrong.
 * @returns never.
 */
function usage(message: string): never {
  console.error(`okf.js: ${message}`)
  console.error('usage: node okf.js <init|lint|search|similar|index|links|log|move|drift|migrate|rules|version|new-project|sync-status|sync-record|review-queue|mark-reviewed> [--bundle DIR] …')
  process.exit(2)
}

if (command === undefined) usage('no command')
if (command === 'version' || command === '--version') {
  console.log(`okf.js ${TOOLCHAIN_VERSION} (OKF ${OKF_VERSION})`)
  process.exit(0)
}

if (command === 'rules' && flags.has('print')) {
  console.log(sharedRules())
  process.exit(0)
}

if (command === 'new-project') {
  const words = (name: string): string | undefined => {
    if (flags.get(name) === true) usage(`--${name} needs a value`)
    const value = flag(name)
    return value === undefined ? undefined : unmojibake(value)
  }
  const [name, folder, repos, owner, summary] = ['name', 'folder', 'repo', 'owner', 'summary'].map(words)
  hubCommand(() => {
    const made = newProject(process.cwd(), { name: name ?? '', ...folder === undefined ? {} : { folder }, ...repos === undefined ? {} : { repos }, ...owner === undefined ? {} : { owner }, ...summary === undefined ? {} : { summary } })
    console.log(`created ${made.folder}/ (SCHEMA.md, index.md, log.md) and registered it in AGENTS.md`)
    for (const note of made.notes) console.log(`note: ${note}`)
    console.log(`next: fill in the Domain and tags in ${made.folder}/SCHEMA.md${repos === undefined ? '' : `, then run 'okf.js sync-status --bundle ${made.folder}' to check out the code and read it through`}`)
  })
  process.exit(0)
}

const given = flag('bundle')
const root = given !== undefined ? resolve(given) : command === 'init' ? process.cwd() : detectBundle(process.cwd())
if (root === undefined) usage('no bundle here (no SCHEMA.md, or several folders hold one); pass --bundle DIR')
if (command !== 'init' && !existsSync(root)) usage(`bundle not found at ${root}; run 'okf.js init'`)

switch (command) {
  case 'init': {
    const name = flag('name') ?? root.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Knowledge base'
    const description = flag('description')
    for (const made of initBundle(root, { name, ...description === undefined ? {} : { description } })) console.log(`created ${made}`)
    const report = lint(root)
    console.log(`\nhealth check:\n${formatLint(report)}`)
    process.exit(report.errors.length > 0 ? 1 : 0)
    break
  }
  case 'lint': {
    // `--official`, `--python` and `--validator` once ran validate.py beside lint. Its checks are
    // part of lint now; the flags still parse, for workflows copied into a hub before that.
    const report = lint(root)
    console.log(formatLint(report))
    process.exit(report.errors.length > 0 ? 1 : 0)
    break
  }
  case 'search': {
    const query = unmojibake(positional.join(' ').trim())
    if (query === '') usage('search needs a query')
    const type = flag('type')
    const { hits, total, hidden } = searchBundle(root, query, { ...type === undefined ? {} : { type }, limit: limitFlag(10), deprecated: flags.has('deprecated') })
    for (const hit of hits) console.log(`${pageLine(hit)}${hit.replaces.length === 0 ? '' : `, replaces ${hit.replaces.join(', ')}`}${hit.snippet === '' ? '' : `\n    ${hit.snippet}`}`)
    console.log(`${hits.length === 0 ? '' : '\n'}search: ${String(hits.length)} of ${String(total)} matching page(s)${hidden === 0 ? '' : `; ${String(hidden)} deprecated with no replacement left out, --deprecated lists them`}`)
    break
  }
  case 'similar': {
    const title = unmojibake(positional.join(' ').trim())
    if (title === '') usage('similar needs the title of the page you plan to write')
    const pages = similarPages(root, title, limitFlag(5))
    const labels = { same: 'SAME NAME', similar: 'SIMILAR', related: 'related' } as const
    for (const page of pages) console.log(`${labels[page.match]}: ${pageLine(page)}${page.replacedBy === undefined ? '' : `, replaced by ${page.replacedBy}`}`)
    const same = pages.some(page => page.match === 'same')
    const close = pages.some(page => page.match === 'similar')
    console.log(`${pages.length === 0 ? '' : '\n'}similar: ${same
      ? `"${title}" already exists; update that page (if it is deprecated, the one that replaced it) instead of writing a new one`
      : close
        ? 'read the SIMILAR page(s) first; update one if it covers the same thing, write a new page only if none does'
        : `no page covers "${title}" by name${pages.length === 0 ? '' : '; the related page(s) only mention its words and may be worth linking'}`}`)
    break
  }
  case 'index': {
    console.log(`index.md regenerated: ${String(writeIndex(root))} entries`)
    break
  }
  case 'links': {
    const result = expandLinks(root)
    console.log(`links: expanded ${String(result.expanded)} wiki-link(s) in ${String(result.files)} file(s)`)
    if (result.ambiguous > 0) console.log(`  ${String(result.ambiguous)} ambiguous, left as-is; disambiguate with [[/path.md|text]]`)
    if (result.missing > 0) console.log(`  ${String(result.missing)} unresolved, left as-is; the target page is not written yet`)
    break
  }
  case 'log': {
    const message = unmojibake(positional.join(' ').trim())
    if (message === '') usage('log needs a message')
    const count = appendLog(root, message)
    console.log(`logged (${String(count)} entries total)`)
    if (count > 500) console.log('WARN: log.md exceeds 500 entries; move old years to archive/log-YYYY.md')
    break
  }
  case 'drift': {
    const file = flag('hash')
    if (file !== undefined) {
      const sha = gitBlob(resolve(file))
      if (sha === undefined) usage(`cannot hash ${file}`)
      console.log(sha.slice(0, 12))
      break
    }
    const hashed = flag('sha256')
    if (hashed !== undefined) {
      const sha = fileSha256(resolve(hashed))
      if (sha === undefined) usage(`cannot read ${hashed}`)
      console.log(sha)
      break
    }
    const report = drift(root)
    const stale = report.results.filter(result => result.state !== 'ok')
    for (const result of stale) {
      const pinned = result.kind === 'sha256' ? `sha256 ${result.pinned.slice(0, 12)}` : result.pinned
      console.log(result.state === 'gone'
        ? `GONE:  ${result.page} -> ${result.resource} (pinned ${pinned}; the file is missing)`
        : `MOVED: ${result.page} -> ${result.resource} (pinned ${pinned}, now ${(result.current ?? '').slice(0, 12)})`)
    }
    if (report.gitUnavailable) console.log('drift: git unavailable; blob: pins not checked')
    console.log(`\ndrift: ${String(stale.length)} stale of ${String(report.results.length)} pinned source(s)`)
    if (stale.length > 0) console.log("re-verify each page against its file, then re-pin it: 'okf.js drift --hash <file>' for blob:, 'okf.js drift --sha256 <file>' for sha256:; tag the page needs-review if its claims moved")
    process.exit(stale.length > 0 ? 1 : 0)
    break
  }
  case 'move': {
    const [from, to] = positional
    if (from === undefined || to === undefined || positional.length !== 2) usage('move needs FROM and TO (bundle-relative paths)')
    try {
      const moved = movePage(root, from, to)
      console.log(`moved to ${moved.to}; repointed references in ${String(moved.rewritten)} file(s)`)
      console.log('next: run index and lint, and add a log entry')
    } catch (error) {
      usage(`move: ${(error as Error).message}`)
    }
    break
  }
  case 'migrate': {
    const dryRun = flags.has('dry-run')
    const changed = migrateBundle(root, { dryRun })
    for (const item of changed) console.log(`${dryRun ? 'would migrate' : 'migrated'} ${item.path}: ${item.notes.join(', ')}`)
    console.log(`\nmigrate: ${String(changed.length)} file(s) ${dryRun ? 'to change' : 'changed'}`)
    if (changed.length > 0 && !dryRun) console.log('next: run links, index and lint, then add a log entry')
    break
  }
  case 'rules': {
    const done = refreshRules(root)
    if (done === undefined) usage(`no SCHEMA.md in ${root}`)
    if (done.state === 'current') console.log('rules: the Team rules in SCHEMA.md are up to date')
    else if (done.state === 'newer') console.log("rules: SCHEMA.md has newer Team rules than this okf.js; left as they are")
    else {
      console.log(`rules: ${done.state === 'absent' ? 'added the Team rules to' : 'brought the Team rules up to date in'} SCHEMA.md`)
      if (done.kept.length > 0) console.log(`  moved to Project rules, because they are not the plugin's:\n${done.kept.map(line => `    ${line}`).join('\n')}`)
      console.log(`next: read the diff${done.state === 'earlier' ? ' (a change someone made inside one of the old Team rules is not carried over; put it under Project rules)' : ''}, then run lint and add a log entry`)
    }
    break
  }
  case 'sync-status': {
    const failed = hubCommand(() => {
      const report = syncStatus(root)
      console.log(report.lines.join('\n'))
      return report.failed
    })
    // Not process.exit: the report can be long, and a pipe on Windows is written asynchronously.
    process.exitCode = failed > 0 ? 1 : 0
    break
  }
  case 'sync-record': {
    hubCommand(() => { console.log(syncRecord(root).join('\n')) })
    break
  }
  case 'review-queue': {
    const queue = reviewQueue(root)
    const headings = { check: 'Check again against the sources', draft: 'Not reviewed yet' } as const
    for (const kind of ['check', 'draft'] as const) {
      const pages = queue.pages.filter(page => page.kind === kind)
      if (pages.length > 0) console.log(`${headings[kind]} (${String(pages.length)}):\n${pages.map(page => `- ${page.path} — ${page.title}: ${page.reasons.join('; ')}`).join('\n')}\n`)
    }
    if (queue.gitUnavailable) console.log('git unavailable; blob: pins not checked')
    console.log(`review-queue: ${String(queue.pages.length)} page(s) waiting, ${String(queue.reviewed)} reviewed and current`)
    break
  }
  case 'mark-reviewed': {
    const by = flag('by')
    if (by === undefined) usage('mark-reviewed needs --by with the id the person gave')
    if (flags.get('stale-after') === true) usage('--stale-after needs a date, YYYY-MM-DD')
    hubCommand(() => {
      const done = markPages(root, positional, unmojibake(by), flag('stale-after'))
      for (const page of done.marked) console.log(`marked ${page}: reviewed by human:${done.reviewer}, stale after ${done.staleAfter}`)
      console.log('next: run index and lint, and add a log entry')
    })
    break
  }
  default:
    usage(`unknown command '${command}'`)
}

/**
 * Run a hub command, ending with its reason when it cannot go on.
 * @param work - the command.
 * @returns what it returns.
 */
function hubCommand<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    if (!(error instanceof HubError)) throw error
    console.error(`okf.js ${command ?? ''}: ${error.message}`)
    process.exit(2)
  }
}

/**
 * The `--limit` flag.
 * @param fallback - the value without one.
 * @returns the limit.
 */
function limitFlag(fallback: number): number {
  if (!flags.has('limit')) return fallback
  const value = Number(flag('limit'))
  if (!Number.isInteger(value) || value < 1) usage('--limit needs a whole number from 1')
  return value
}

/**
 * One page as search and similar print it.
 * @param page - the page.
 * @returns `path — title (type, stage, reviewed or not)`.
 */
function pageLine(page: { readonly path: string, readonly title: string, readonly type: string, readonly stage?: string, readonly reviewed: boolean }): string {
  return `${page.path} — ${page.title} (${[page.type, page.stage, page.reviewed ? 'reviewed' : 'unreviewed'].filter(part => part !== undefined && part !== '').join(', ')})`
}

/**
 * Undo UTF-8 text read as Windows-1252 on its way in (Windows PowerShell 5.1
 * passing a UTF-8 command line: `—` arrives as `â€”`, `中` as `ä¸­`). Only when
 * the whole message maps back to bytes that are valid UTF-8; else unchanged.
 * @param text - the message as received.
 * @returns the repaired message, or the same text.
 */
function unmojibake(text: string): string {
  if (!/[Â-ô][\u0080-¿ŒœŠšŸŽžƒˆ˜–—‘-‚“-„†-•…‰‹›€™]/.test(text)) return text
  const high: Record<string, number> = {
    '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8A, '‹': 0x8B, 'Œ': 0x8C, 'Ž': 0x8E,
    '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9A, '›': 0x9B, 'œ': 0x9C, 'ž': 0x9E, 'Ÿ': 0x9F,
  }
  const bytes: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    const byte = code <= 0xFF ? code : high[char]
    if (byte === undefined) return text
    bytes.push(byte)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes))
  } catch {
    return text
  }
}
