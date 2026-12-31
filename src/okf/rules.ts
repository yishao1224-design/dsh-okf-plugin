/**
 * The rules every wiki shares: the `# Team rules` section of a bundle's
 * SCHEMA.md, between two comment lines. SCHEMA.md belongs to the project, so
 * nothing changes it on its own: `okf.js lint` says when the section is behind
 * this text, and `okf.js rules`, run when a person asks, brings it up to date
 * and leaves the rest of the file alone.
 *
 * @module
 */

/** The date of the text below. Change it with every change to the text: an older toolchain then leaves a newer section alone. */
export const RULES_VERSION = '2026.12.31'

const START_RE = /^<!-- okf\.js rules ([\d.]+) start\b.*-->[ \t]*$/m
const END = '<!-- okf.js rules end -->'
const NO_PROJECT_RULES = '*(none yet)*'
/** How the bullets of the section began before it was marked: these the shared text replaces, any other is the project's own. */
const EARLIER = new Set([
  'Drafts first', 'Reviews are people', 'Review cycle', "Retire, don't delete", 'Cite sources by URL; keep no captures', 'Sources stay as they came',
  'Cite each claim', 'Pin what can change under you', 'Link', 'Saved answers', 'Folders come from this file', 'Log every change',
])

const TEXT = `# Team rules

The same in every project wiki. \`okf.js lint\` checks the rules marked **[lint]**; the
others need your judgement. Do not edit this section: \`okf.js rules\` brings it up to date,
and rules for this wiki alone go under *Project rules*. \`AGENTS.md\` or the session context
gives the command that runs \`okf.js\` here.

## Writing a page

- **Look before you write.** Run \`okf.js similar "<planned title>"\` before every new page, and
  read the pages it marks \`SAME NAME\` or \`SIMILAR\`. Update one that covers the subject.
- **Types, properties, folders and tags come from this file**, spelled as listed **[lint]**.
  Never make one up. When none fits, ask the person, and add it to its table or list only
  after they agree, before a page uses it. Change nothing else in this file unless a person asks.
- **Facts go in the body**, not in properties: versions, sizes, endpoints, states. Use a table
  when there are several, each cited.
- **Folders group pages by topic** (for a code project, by main module), never by type. Past
  about 20 pages at the root **[lint]**, propose topic folders, then move pages with
  \`okf.js move <page> <folder>/\`, which repoints every link. \`queries/\`, \`archive/\` and
  \`sources/\` are fixed and need no listing.
- **Every page you write or change is an unreviewed draft:** \`status: draft\` and
  \`generated: { by: "<tool>/<model>", at: "<now, RFC 3339 date-time>" }\`, both on every page
  **[lint]**. Keep its \`verified\` entries: they are history. Do not touch a page that needs no change.
- **\`generated.at\` is the page's date.** Write no \`created\`, \`updated\` or \`lifecycle\`, and
  remove them from a page you change **[lint, on drafts]**.
- **Link** related pages with relative links where that helps the reader. A page no other page
  links to is reported **[lint]**.
- **Never write a password, token or key.** Say where it is kept. Lint knows common token
  formats only **[lint]**.

## Sources

- **Cite every claim** with a footnote whose label is the \`id\` of an entry in the page's
  \`sources\` (\`…excludes tax.[^refund-policy]\`). A page without sources
  is an error, a label without an entry a warning **[lint]**; whether the source says so, lint
  cannot tell. Leave out what no source supports, or ask. When only a person knows it, cite where
  it is written down (a ticket, the minutes), or keep their note as a \`.txt\` under \`sources/\`.
  Never invent a source.
- **Cite a source by its URL; keep no copy.** A Markdown copy, or a \`type: Source\` page, is an
  error **[lint]**. \`sources/\` only keeps files a person hands over (a workbook, PDF, image),
  named \`YYYY-MM-DD-<slug>.<ext>\` **[lint]** and never edited. Over 50 MB, cite the URL instead **[lint]**.
- **Pin what can change**, so \`okf.js drift\` and lint notice **[lint]**:
  - a file in a git repository: its URL at a commit (\`…/blob/<commit>/<path>\`), never at a
    branch; for a path in this repository, \`blob:\` (\`okf.js drift --hash <file>\`);
  - a file under \`sources/\` or on this machine: \`sha256:\` (\`okf.js drift --sha256 <file>\`);
  - a web page: \`last_modified\` or the date you read it. If losing it would hurt, keep a PDF
    under \`sources/\` and cite both.
- **No \`file:///\` source in a team wiki [lint]:** others cannot open it.
- Re-pin a source only after you read it again.

## Review

A page is *reviewed* when its newest \`verified\` entry is by \`human:<id>\` and is not older than
its \`generated.at\`. Anything else is unreviewed, however good it looks.

- **Reviewing is a person's decision.** Never mark a page reviewed, or set \`status: stable\`, on
  your own initiative. A \`stable\` page without a current review is an error **[lint]**: make it
  a draft, never add a review to pass lint. Lint cannot tell whether the person really agreed.
- **Record a review only when that person**, in the conversation, says which pages, confirms they
  read them and agree, and gives you their id. Never take an id from git, the login or a commit.
  \`okf.js mark-reviewed <page>... --by <id>\` then adds the \`verified\` entry, sets \`status: stable\`
  and \`stale_after\` (182 days from today, or the date they give) and drops \`needs-review\`.
  Do not edit the page afterwards: an edit makes it a draft again.
- **A reviewed page carries \`stale_after\`**, and is due again once that has passed **[lint]**.
- **Checking a page again**, against its sources:
  - still true: change nothing, and tell the person it is ready to be marked reviewed;
  - out of date: rewrite it as a draft, and re-pin the sources you read;
  - sources disagree: say so in the body, tag it \`contested\` and ask a person. When that takes
    more than a sentence, write a \`Conflict\` page linking both sides, if that type is listed;
  - wrong or obsolete: retire it, as below;
  - no time to fix it now: tag it \`needs-review\` and say why in the log entry.

## Retiring and moving pages

- **Deprecate, don't delete.** Set \`status: deprecated\`, with \`superseded_by: <relative link>\` or
  a \`## Deprecation\` section saying why **[lint]**. The body links to the replacement too, for
  readers that skip frontmatter **[lint]**. Delete a file only when nothing links to it and a
  person asked.
- **Merge** duplicates into the better page and deprecate the other. **Split** a page on several
  subjects into one page each. **Rename** a page by deprecating the old path. Each time the old
  path keeps a short page with links, and you repoint the links to it.
- **Archive** a deprecated page (move it under \`archive/\`) only once no page links to it **[lint]**,
  and never edit it afterwards.

## Saved answers

Answering a question writes nothing. When an answer took real work and the person asks to keep
it, write a \`type: Query\` page in \`queries/\` **[lint]**: the question as the title, the conclusion
first, then the reasoning, with links to the pages it drew on and the \`sources\` it relies on. When
it becomes a stable fact, fold it into another page and deprecate the Query.

## Finishing a change

Add a log entry for each change (\`okf.js log "**Update**: [Page](page.md) - why"\`), then run
\`okf.js links\`, \`index\` and \`lint\`. Fix every error; fix each warning or tell the person why it stays.`

/**
 * The shared rules as they stand in SCHEMA.md, with the lines that mark them.
 * @returns the block, without a line end.
 */
export function sharedRules(): string {
  return `<!-- okf.js rules ${RULES_VERSION} start: 'okf.js rules' replaces this part; keep the project's own rules below it -->\n${TEXT}\n${END}`
}

/** Where a SCHEMA.md stands: `newer` came from a newer toolchain, `earlier` is a Team rules section from before the marks, `absent` has neither. */
export type RulesState = 'current' | 'behind' | 'newer' | 'earlier' | 'absent'

/** The marked block's place, or undefined. */
function marked(schema: string): { readonly start: number, readonly end: number, readonly version: string } | undefined {
  const start = START_RE.exec(schema)
  if (start === null) return undefined
  const end = schema.indexOf(END, start.index)
  return end < 0 ? undefined : { start: start.index, end: end + END.length, version: start[1] ?? '' }
}

/** The unmarked `# Team rules` section's place, or undefined. */
function earlier(schema: string): { readonly start: number, readonly body: number, readonly end: number } | undefined {
  const heading = /^# Team rules[ \t]*$/m.exec(schema)
  if (heading === null) return undefined
  const body = heading.index + heading[0].length
  const next = /^# /m.exec(schema.slice(body))
  return { start: heading.index, body, end: next === null ? schema.length : body + next.index }
}

/**
 * Whether a SCHEMA.md carries the shared rules as this toolchain has them.
 * @param source - the SCHEMA.md text.
 * @returns the state.
 */
export function rulesState(source: string): RulesState {
  const schema = source.replace(/\r\n/g, '\n')
  const block = marked(schema)
  if (block === undefined) return earlier(schema) === undefined ? 'absent' : 'earlier'
  // The versions are dates of one form (YYYY.MM.DD, then maybe .N), so they compare as numbers part by part.
  if (block.version.localeCompare(RULES_VERSION, 'en', { numeric: true }) > 0) return 'newer'
  return schema.slice(block.start, block.end) === sharedRules() ? 'current' : 'behind'
}

/**
 * Bring a SCHEMA.md's shared rules up to date. The rest of the file stays as
 * it is. In a section from before the marks, what is not one of the plugin's
 * earlier rules moves to `# Project rules`.
 * @param source - the SCHEMA.md text.
 * @returns the new text, the state it was in, and the project's own rules that moved.
 */
export function updateRules(source: string): { readonly text: string, readonly state: RulesState, readonly kept: readonly string[] } {
  const state = rulesState(source)
  if (state === 'current' || state === 'newer') return { text: source, state, kept: [] }
  const schema = source.replace(/\r\n/g, '\n')
  const kept: string[] = []
  let text: string
  const block = marked(schema)
  const old = earlier(schema)
  if (block !== undefined) text = schema.slice(0, block.start) + sharedRules() + schema.slice(block.end)
  else if (old !== undefined) {
    for (const item of schema.slice(old.body, old.end).split(/\n(?=- |\S)/)) {
      const lead = /^- \*\*(.+?)\.?\*\*/.exec(item.trim())?.[1]
      if (item.trim() !== '' && (lead === undefined || !EARLIER.has(lead))) kept.push(item.trimEnd())
    }
    text = `${schema.slice(0, old.start)}${sharedRules()}\n\n${schema.slice(old.end)}`
  } else text = `${schema.trimEnd()}\n\n${sharedRules()}\n`
  const own = /^# Project rules[ \t]*$/m.exec(text)
  if (own === null) {
    const at = text.indexOf(END) + END.length
    text = `${text.slice(0, at)}\n\n# Project rules\n\n${kept.length === 0 ? NO_PROJECT_RULES : kept.join('\n').trim()}\n\n${text.slice(at).replace(/^\n+/, '')}`
  } else if (kept.length > 0) {
    const at = own.index + own[0].length
    text = `${text.slice(0, at)}\n\n${kept.join('\n').trim()}\n${text.slice(at)}`
  }
  text = `${text.trimEnd()}\n`
  return { text: source.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text, state, kept: kept.map(item => (item.split('\n')[0] ?? '').trim()) }
}
