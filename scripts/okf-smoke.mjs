// Smoke test for lib/okf.js, the OKF toolchain the plugin ships into hubs
// and new knowledge bases (init, lint, index, links, log, drift, migrate).
// What lint takes from the OKF spec is conformance-smoke.mjs's to test.
// Run `npm run build` first.
import { spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const okf = join(root, 'lib', 'okf.js')
const work = mkdtempSync(join(tmpdir(), 'dsh-okf-toolchain-'))

/**
 * Fail the smoke test.
 * @param ok - the condition.
 * @param message - what went wrong.
 */
function check(ok, message) {
  if (!ok) {
    console.error(`okf-smoke: FAIL — ${message}`)
    process.exit(1)
  }
}

/**
 * Run lib/okf.js.
 * @param args - its arguments.
 * @param cwd - the folder to run it in.
 * @returns status and output.
 */
function run(args, cwd = work) {
  const result = spawnSync(process.execPath, [okf, ...args], { cwd, encoding: 'utf8' })
  return { status: result.status, out: `${result.stdout}${result.stderr}` }
}

try {
  const version = run(['version'])
  check(version.status === 0 && /^okf\.js \d{4}\.\d{2}\.\d{2}(\.\d+)? \(OKF 0\.3\)/.test(version.out), `version ${version.out}`)
  check(readFileSync(okf, 'utf8').includes('// okf.js TOOLCHAIN_VERSION = '), 'lib/okf.js carries its version banner')

  // init lays out a clean v0.3 bundle.
  const kb = join(work, 'kb')
  mkdirSync(kb)
  let result = run(['init', '--name', 'Demo KB', '--description', 'A demo.'], kb)
  check(result.status === 0 && result.out.includes('lint: 0 error(s)'), `init ${result.out}`)
  for (const file of ['SCHEMA.md', 'index.md', 'log.md']) check(existsSync(join(kb, file)), `init made ${file}`)
  check(!existsSync(join(kb, 'concepts')) && !existsSync(join(kb, 'entities')) && !existsSync(join(kb, 'sources')), 'init makes no folders: a new bundle starts flat')
  check(readFileSync(join(kb, 'SCHEMA.md'), 'utf8').includes('# Folders') && !readFileSync(join(kb, 'SCHEMA.md'), 'utf8').includes('lives in'), 'SCHEMA.md lists folders, and types without folders')
  const index = readFileSync(join(kb, 'index.md'), 'utf8')
  check(index.startsWith('---\n') && index.includes('okf_version: "0.3"') && index.includes('title: "Demo KB"') && index.includes('description: "A demo."'), `root index frontmatter ${index}`)

  // The general checks first, in a bundle without the shared Team rules; those have their own part at the end.
  const fullSchema = readFileSync(join(kb, 'SCHEMA.md'), 'utf8')
  writeFileSync(join(kb, 'SCHEMA.md'), fullSchema.replace(/<!-- okf\.js rules [\s\S]*rules end -->\n/, ''))

  // A page written with a wiki-link and a footnote citation.
  mkdirSync(join(kb, 'sources'))
  writeFileSync(join(kb, 'sources', '2026-12-09-note.txt'), 'Widgets are blue.\n')
  writeFileSync(join(kb, 'widget.md'), [
    '---', 'type: Concept', 'title: Widget', 'description: What a widget is.', 'status: stable', 'stale_after: "2027-06-09"',
    'sources:', '  - id: note', '    resource: sources/2026-12-09-note.txt', `    sha256: ${createHash('sha256').update('Widgets are blue.\n').digest('hex')}`, '---', '', '# Widget', '',
    'Widgets are blue.[^note] See [[gadget]] and [the schema](SCHEMA.md).', '', '[^note]: The captured note.', '',
  ].join('\n'))
  writeFileSync(join(kb, 'gadget.md'), [
    '---', 'type: Concept', 'title: Gadget', 'description: What a gadget is.', 'status: draft', '---', '', '# Gadget', '', 'Goes with a [widget](widget.md).', '',
  ].join('\n'))
  result = run(['links'], kb)
  check(result.status === 0 && result.out.includes('expanded 1'), `links ${result.out}`)
  check(readFileSync(join(kb, 'widget.md'), 'utf8').includes('[Gadget](gadget.md)'), 'links writes a file-relative link')
  result = run(['index'], kb)
  const reindexed = readFileSync(join(kb, 'index.md'), 'utf8')
  check(result.status === 0 && reindexed.includes('title: "Demo KB"') && reindexed.includes('description: "A demo."') && reindexed.includes('(widget.md)') && reindexed.includes('*(draft)*'), `index keeps the root frontmatter and lists pages ${reindexed}`)
  result = run(['log', 'Add: [Widget](widget.md)'], kb)
  check(result.status === 0 && /^## \d{4}-\d{2}-\d{2}$/m.test(readFileSync(join(kb, 'log.md'), 'utf8')), `log ${result.out}`)
  // Windows PowerShell 5.1 hands a UTF-8 message over read as Windows-1252: log repairs it, and leaves real Latin-1 text alone.
  run(['log', 'Update: dash \u00e2\u20ac\u201d \u00e4\u00b8\u00ad\u00e6\u2013\u2021'], kb)
  run(['log', 'Update: caf\u00e9 \u2013 plain \u2014 \u4e2d\u6587'], kb)
  const logged = readFileSync(join(kb, 'log.md'), 'utf8')
  check(logged.includes('Update: dash \u2014 \u4e2d\u6587') && logged.includes('Update: caf\u00e9 \u2013 plain \u2014 \u4e2d\u6587') && !logged.includes('\u00e2\u20ac'), `log repairs mojibake ${logged}`)
  result = run(['lint'], kb)
  check(result.status === 0 && result.out.includes('lint: 0 error(s), 0 warning(s)'), `the bundle lints clean ${result.out}`)
  // Workflows copied into a hub while lint could also run validate.py still pass these flags.
  result = run(['lint', '--official', '--validator', join(work, 'no-such-validate.py')], kb)
  check(result.status === 0 && result.out.includes('lint: 0 error(s), 0 warning(s)'), `the retired --official flags change nothing: ${result.out}`)

  // Orphans and dead ends: only links from page bodies count; index.md and log.md list everything.
  writeFileSync(join(kb, 'lonely.md'), '---\ntype: Concept\ntitle: Lonely\ndescription: Links nowhere.\nstatus: stable\nstale_after: "2027-06-09"\n---\n\n# Lonely\n\nNo links here.\n')
  run(['index'], kb)
  run(['log', 'Add: [Lonely](lonely.md)'], kb)
  result = run(['lint'], kb)
  check(result.status === 0 && /WARN: \/lonely\.md: orphan/.test(result.out) && /INFO: \/lonely\.md: dead end/.test(result.out) && !/outbound/.test(result.out), `a page only index.md and log.md link to is an orphan (a warning, not an error) and a dead end: ${result.out}`)
  check(!/(widget|gadget)\.md: (orphan|dead end)/.test(result.out), `linked pages are neither orphans nor dead ends: ${result.out}`)
  const gadgetPage = readFileSync(join(kb, 'gadget.md'), 'utf8')
  writeFileSync(join(kb, 'gadget.md'), gadgetPage.replace('Goes with a', 'Unlike [[lonely]], goes with a'))
  result = run(['lint'], kb)
  check(!/lonely\.md: orphan/.test(result.out) && /INFO: \/lonely\.md: dead end/.test(result.out) && /unexpanded wiki-link \[\[lonely\]\]/.test(result.out), `a wiki-link from a body page counts as inbound: ${result.out}`)
  writeFileSync(join(kb, 'lonely.md'), readFileSync(join(kb, 'lonely.md'), 'utf8').replace('No links here.', 'Unlike a [widget](widget.md), or [itself](lonely.md).'))
  run(['links'], kb)
  result = run(['lint'], kb)
  check(result.status === 0 && result.out.includes('lint: 0 error(s), 0 warning(s), 0 info(s)'), `a page linked both ways lints clean: ${result.out}`)
  writeFileSync(join(kb, 'lonely.md'), readFileSync(join(kb, 'lonely.md'), 'utf8').replace('Unlike a [widget](widget.md), or', 'Only'))
  result = run(['lint'], kb)
  check(/INFO: \/lonely\.md: dead end/.test(result.out), `a link to itself is no way out: ${result.out}`)
  writeFileSync(join(kb, 'gadget.md'), gadgetPage)
  rmSync(join(kb, 'lonely.md'))
  run(['index'], kb)

  // Saved answers live in queries/, and only they do.
  writeFileSync(join(kb, 'why-widget.md'), '---\ntype: Query\ntitle: Why does the widget need a gadget?\ndescription: A saved answer.\nstatus: draft\n---\n\n# Why does the widget need a gadget?\n\nSee [Widget](widget.md).\n')
  run(['index'], kb)
  result = run(['lint'], kb)
  check(/WARN: \/why-widget\.md: a Query page \(saved answer\) belongs in queries\//.test(result.out), `a Query page outside queries/ is flagged: ${result.out}`)
  result = run(['move', 'why-widget.md', 'queries/'], kb)
  check(result.status === 0 && existsSync(join(kb, 'queries', 'why-widget.md')), `move into queries/ ${result.out}`)
  writeFileSync(join(kb, 'queries', 'stray.md'), '---\ntype: Concept\ntitle: Stray\ndescription: Not an answer.\nstatus: draft\n---\n\n# Stray\n')
  run(['index'], kb)
  result = run(['lint'], kb)
  check(/WARN: \/queries\/stray\.md: only Query pages/.test(result.out) && !/why-widget\.md: a Query/.test(result.out) && !/not in SCHEMA\.md's Folders/.test(result.out), `queries/ is a fixed folder for Query pages only: ${result.out}`)
  rmSync(join(kb, 'queries', 'stray.md'))
  run(['index'], kb)
  result = run(['lint'], kb)
  check(result.status === 0 && result.out.includes('0 warning(s)') && readFileSync(join(kb, 'index.md'), 'utf8').includes('[Queries](queries/) - saved answers to real questions') && readFileSync(join(kb, 'queries', 'index.md'), 'utf8').includes('why-widget.md'), `queries/ gets its own index and lints clean: ${result.out}`)
  rmSync(join(kb, 'queries'), { recursive: true })
  run(['index'], kb)

  // Lint catches what the project rules forbid.
  writeFileSync(join(kb, 'bad.md'), [
    '---', 'type: Concept', 'title: Bad', 'description: Broken.', 'status: active', 'lifecycle: active', 'stale_after: someday', '---', '', '# Bad', '',
  ].join('\n'))
  writeFileSync(join(kb, 'old.md'), '---\ntype: Concept\ntitle: Old\ndescription: Gone.\nstatus: deprecated\n---\n\n# Old\n')
  writeFileSync(join(kb, 'notes.md'), '# not a concept\n')
  result = run(['lint'], kb)
  check(result.status === 1, `lint fails on bad pages ${result.out}`)
  for (const expected of ['bad.md', 'old.md', 'stale_after', 'lifecycle']) check(result.out.includes(expected), `lint reports ${expected}: ${result.out}`)
  check(/WARN: .*notes\.md/.test(result.out) && !/ERROR: .*notes\.md/.test(result.out), `a .md without frontmatter is a warning, not an error ${result.out}`)
  rmSync(join(kb, 'bad.md'))
  rmSync(join(kb, 'old.md'))
  rmSync(join(kb, 'notes.md'))

  // Overdue stale_after is reported; malformed is never fresh.
  const widget = join(kb, 'widget.md')
  writeFileSync(widget, readFileSync(widget, 'utf8').replace('stale_after: "2027-06-09"', 'stale_after: "2020-01-01"'))
  result = run(['lint'], kb)
  check(/WARN: \/widget\.md: review overdue/.test(result.out), `an overdue page is reported ${result.out}`)
  writeFileSync(widget, readFileSync(widget, 'utf8').replace('stale_after: "2020-01-01"', 'stale_after: "2027-06-09"'))

  // Types come from SCHEMA.md's registry: a made-up one fails lint; a listed one passes.
  writeFileSync(join(kb, 'invented.md'), '---\ntype: Design Doc\ntitle: Invented\ndescription: A made-up type.\nstatus: draft\n---\n\n# Invented\n\nSee [widget](widget.md).\n')
  writeFileSync(join(kb, 'model.md'), '---\ntype: Conflict\ntitle: Model\ndescription: A listed type.\nstatus: draft\n---\n\n# Model\n\nSee [widget](widget.md).\n')
  result = run(['lint'], kb)
  check(result.status !== 0 && /ERROR: \/invented\.md: type 'Design Doc' is not in SCHEMA\.md's type registry/.test(result.out) && !/model\.md: type/.test(result.out), `an unlisted type is an error, a listed one is not: ${result.out}`)
  rmSync(join(kb, 'invented.md'))
  rmSync(join(kb, 'model.md'))

  // Properties come from SCHEMA.md's registry too: OKF's own and the toolchain's need no row.
  const schemaFile = join(kb, 'SCHEMA.md')
  const seeded = readFileSync(schemaFile, 'utf8')
  const model = (type, ...extra) => writeFileSync(join(kb, 'model.md'), ['---', `type: ${type}`, 'title: Model', 'description: A served model.', 'status: draft', ...extra, '---', '', '# Model', '', 'See [widget](widget.md).', ''].join('\n'))
  model('Entity', 'created: 2026-11-03', 'updated: 2026-12-15', 'generated: { by: "dsh/agent", at: "2026-12-15T08:45:00Z" }', 'tags: [unverified]', 'resource: https://example.com/m', 'supersedes: widget.md', 'sources:', '  - id: s', '    resource: https://example.com/a', '    last_modified: "2026-12-01"')
  result = run(['lint'], kb)
  check(result.status === 0 && !/propert/.test(result.out), `standard, plugin and retired properties are not reported: ${result.out}`)
  model('Entity', 'gpus: 1', 'deploy:', '  state: running', '"max context": 262144', '部署状态: running', 'x-owner: me')
  result = run(['lint'], kb)
  check(result.status === 1 && /ERROR: \/model\.md: properties not in SCHEMA\.md's property registry: 'gpus', 'deploy', 'max context', '部署状态', 'x-owner';/.test(result.out), `made-up properties are errors, nested, quoted and x- ones too: ${result.out}`)
  mkdirSync(join(kb, 'archive'))
  writeFileSync(join(kb, 'archive', 'past.md'), '---\ntype: Entity\ntitle: Past\ndescription: Gone.\nstatus: deprecated\ngpus: 1\n---\n\n# Past\n')
  writeFileSync(schemaFile, seeded.replace('# Property registry', '# Other notes'))
  result = run(['lint'], kb)
  check(result.status === 0 && /WARN: \/model\.md: not OKF properties: 'gpus'/.test(result.out) && !/past\.md: .*propert/.test(result.out), `without a registry they are warnings; archived pages are left alone: ${result.out}`)
  rmSync(join(kb, 'archive'), { recursive: true })
  model('Entity', 'gpus: 1')
  const row = types => writeFileSync(schemaFile, seeded.replace('|----------|-------|---------|\n', `|----------|-------|---------|\n| \`gpus\` | ${types} | GPUs it runs on |\n`).replace('status: stable\n', 'status: stable\nwiki_name: Demo\n'))
  for (const types of ['any', '`Entity`', '`Concept`, `Entity`']) {
    row(types)
    result = run(['lint'], kb)
    check(result.status === 0 && !/propert/.test(result.out), `a registered property passes (${types}): ${result.out}`)
  }
  row('`Concept`')
  result = run(['lint'], kb)
  check(result.status === 1 && /ERROR: \/model\.md: property 'gpus' is registered for Concept pages, not 'Entity'/.test(result.out), `a property on another page type is an error: ${result.out}`)
  // Second-level headings: a property row is not read as a page type.
  writeFileSync(schemaFile, readFileSync(schemaFile, 'utf8').replace(/^# /gm, '## '))
  model('gpus')
  result = run(['lint'], kb)
  check(result.status === 1 && /type 'gpus' is not in SCHEMA\.md's type registry/.test(result.out), `the registries are read apart: ${result.out}`)
  writeFileSync(schemaFile, seeded)
  rmSync(join(kb, 'model.md'))

  // Topic folders: only the ones SCHEMA.md lists; move repoints every link; each folder gets an index.md.
  mkdirSync(join(kb, 'stray'))
  writeFileSync(join(kb, 'stray', 'lost.md'), '---\ntype: Concept\ntitle: Lost\ndescription: In an unlisted folder.\nstatus: draft\n---\n\n# Lost\n\nSee [widget](../widget.md).\n')
  result = run(['lint'], kb)
  check(result.status === 0 && /folder 'stray\/' is not in SCHEMA/.test(result.out), `a new bundle lists no folders, so a page in one is reported: ${result.out}`)
  const schemaPath = join(kb, 'SCHEMA.md')
  writeFileSync(schemaPath, readFileSync(schemaPath, 'utf8').replace('*(none yet: every page is at the bundle root)*', '- `parts/` — the parts of a widget'))
  result = run(['lint'], kb)
  check(/WARN: \/stray\/lost\.md: folder 'stray\/' is not in SCHEMA\.md's Folders/.test(result.out) && !/payments/.test(result.out), `a page in an unlisted folder is reported (the commented example is not a folder): ${result.out}`)
  rmSync(join(kb, 'stray'), { recursive: true })
  result = run(['move', 'gadget.md', 'parts/'], kb)
  check(result.status === 0 && existsSync(join(kb, 'parts', 'gadget.md')) && !existsSync(join(kb, 'gadget.md')), `move ${result.out}`)
  check(readFileSync(widget, 'utf8').includes('[Gadget](parts/gadget.md)') && readFileSync(join(kb, 'parts', 'gadget.md'), 'utf8').includes('[widget](../widget.md)'), `move repoints links to the page and from it: ${readFileSync(widget, 'utf8')}`)
  result = run(['index'], kb)
  const folderIndex = readFileSync(join(kb, 'parts', 'index.md'), 'utf8')
  const rootIndex = readFileSync(join(kb, 'index.md'), 'utf8')
  check(folderIndex.startsWith('# Parts\n') && folderIndex.includes('* [Gadget](gadget.md)') && rootIndex.includes('# Folders\n\n* [Parts](parts/) - the parts of a widget\n* [Sources](sources/)') && !rootIndex.includes('gadget.md') && rootIndex.includes('(widget.md)') && readFileSync(join(kb, 'sources', 'index.md'), 'utf8').includes('(2026-12-09-note.txt) - TXT file'), `each index lists only its own folder; the root links the folder indexes: ${rootIndex}\n${folderIndex}`)
  result = run(['lint'], kb)
  check(result.status === 0 && result.out.includes('lint: 0 error(s), 0 warning(s)'), `the bundle with a topic folder lints clean ${result.out}`)
  writeFileSync(join(kb, 'parts', 'index.md'), '---\ntitle: x\n---\n# Parts\n')
  check(run(['lint'], kb).status === 1, 'an index.md below the root with frontmatter is an error')
  run(['index'], kb)
  for (let n = 0; n < 21; n += 1) writeFileSync(join(kb, `page-${String(n)}.md`), `---\ntype: Concept\ntitle: Page ${String(n)}\ndescription: Filler.\nstatus: draft\n---\n\n# Page\n`)
  result = run(['lint'], kb)
  check(/INFO: 2\d pages at the bundle root; propose topic folders/.test(result.out), `a crowded root suggests topic folders: ${result.out}`)
  for (let n = 0; n < 21; n += 1) rmSync(join(kb, `page-${String(n)}.md`))
  run(['index'], kb)

  // No capture pages in git: a type: Source page, or any Markdown under sources/, fails lint; migrate replaces it with its URL.
  writeFileSync(join(kb, 'sources', '2026-12-09-readme.md'), '---\ntype: Source\ntitle: README capture\ndescription: A copy.\nsource_url: https://example.com/readme\n---\n\nCopied text.\n')
  writeFileSync(join(kb, 'copy.md'), '---\ntype: Source\ntitle: Loose capture\ndescription: A copy at the root.\n---\n\nCopied.\n')
  writeFileSync(widget, readFileSync(widget, 'utf8').replace("sources:\n", "sources:\n  - id: readme\n    resource: sources/2026-12-09-readme.md\n").replace('Widgets are blue.[^note]', 'Widgets are blue.[^note] Read [the README](sources/2026-12-09-readme.md).'))
  result = run(['lint'], kb)
  check(result.status === 1 && /ERROR: \/sources\/2026-12-09-readme\.md: a source capture page/.test(result.out) && /ERROR: \/copy\.md: a source capture page/.test(result.out), `capture pages fail lint: ${result.out}`)
  result = run(['migrate'], kb)
  const migrated = readFileSync(widget, 'utf8')
  check(!existsSync(join(kb, 'sources', '2026-12-09-readme.md')) && !existsSync(join(kb, 'copy.md')) && existsSync(join(kb, 'sources', '2026-12-09-note.txt')) && migrated.includes('resource: "https://example.com/readme"') && migrated.includes('[the README](https://example.com/readme)'), `migrate replaces captures with their URL and keeps handed-over files: ${result.out}\n${migrated}`)
  writeFileSync(widget, migrated.replace('  - id: readme\n    resource: "https://example.com/readme"\n', '').replace(' Read [the README](https://example.com/readme).', ''))
  run(['index'], kb)
  result = run(['lint'], kb)
  check(result.status === 0 && result.out.includes('lint: 0 error(s), 0 warning(s)'), `clean again after migrate: ${result.out}`)

  // drift pins a repo file by blob and notices when it moves.
  const repo = join(work, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q'], { cwd: repo })
  writeFileSync(join(repo, 'config.yml'), 'colour: blue\n')
  cpSync(kb, join(repo, 'kb'), { recursive: true })
  const blob = run(['drift', '--hash', join(repo, 'config.yml')], repo).out.trim()
  check(/^[0-9a-f]{12}$/.test(blob), `drift --hash ${blob}`)
  const pinned = join(repo, 'kb', 'widget.md')
  writeFileSync(pinned, readFileSync(pinned, 'utf8').replace('sources:\n', `sources:\n  - id: config\n    resource: ../config.yml\n    blob: ${blob}\n`))
  result = run(['drift', '--bundle', join(repo, 'kb')], repo)
  check(result.status === 0 && result.out.includes('0 stale of 2'), `drift is quiet while the file holds ${result.out}`)
  writeFileSync(join(repo, 'config.yml'), 'colour: red\n')
  result = run(['drift', '--bundle', join(repo, 'kb')], repo)
  check(result.out.includes('1 stale of 2'), `drift reports the moved file ${result.out}`)

  // sha256 pins, no git needed: a file kept under sources/ and a local file: URL.
  const local = join(work, 'local')
  cpSync(kb, local, { recursive: true })
  const outside = join(work, 'outside-notes.txt')
  writeFileSync(outside, 'Gadgets are green.\n')
  const digest = run(['drift', '--sha256', outside], local).out.trim()
  check(digest === createHash('sha256').update('Gadgets are green.\n').digest('hex'), `drift --sha256 prints the full hash: ${digest}`)
  const gadget = join(local, 'parts', 'gadget.md')
  const unpinned = readFileSync(gadget, 'utf8').replace('status: draft\n', `status: draft\nsources:\n  - id: notes\n    resource: ${pathToFileURL(outside).href}\n`)
  writeFileSync(gadget, unpinned)
  result = run(['lint'], local)
  check(/WARN: \/parts\/gadget\.md: local source file:\/\/\S+ has no sha256/.test(result.out), `lint warns on a file: source without sha256: ${result.out}`)
  writeFileSync(gadget, unpinned.replace(`resource: ${pathToFileURL(outside).href}\n`, `resource: ${pathToFileURL(outside).href}\n    sha256: "sha256:${digest}"\n`))
  result = run(['lint'], local)
  check(result.status === 0 && result.out.includes('lint: 0 error(s), 0 warning(s)'), `pinned local sources lint clean: ${result.out}`)
  result = run(['drift', '--bundle', local])
  check(result.status === 0 && result.out.includes('0 stale of 2'), `drift checks sha256 pins without git: ${result.out}`)
  writeFileSync(join(local, 'sources', '2026-12-09-note.txt'), 'Widgets are red.\n')
  writeFileSync(outside, 'Gadgets are grey.\n')
  result = run(['drift', '--bundle', local])
  check(result.status === 1 && result.out.includes('2 stale of 2') && /MOVED: \/widget\.md -> sources\/2026-12-09-note\.txt \(pinned sha256 [0-9a-f]{12}, now/.test(result.out), `drift reports changed sha256 pins: ${result.out}`)
  rmSync(outside)
  result = run(['lint'], local)
  check(/WARN: \/parts\/gadget\.md: pinned source file:\/\/\S+ is not on this machine/.test(result.out) && /WARN: \/widget\.md: pinned source sources\/2026-12-09-note\.txt changed since sha256/.test(result.out), `lint reports a missing and a changed sha256 source: ${result.out}`)
  writeFileSync(join(local, 'widget.md'), readFileSync(join(local, 'widget.md'), 'utf8').replace(/    sha256: \w+\n/, ''))
  result = run(['lint'], local)
  check(/WARN: \/widget\.md: source file sources\/2026-12-09-note\.txt has no sha256/.test(result.out), `lint warns on a sources/ file without sha256: ${result.out}`)

  // search and similar: code names, headings, Chinese, retired pages.
  const find = join(work, 'find')
  mkdirSync(join(find, 'archive'), { recursive: true })
  run(['init', '--name', 'Find KB'], find)
  const page = (path, front, body) => writeFileSync(join(find, path), ['---', 'type: Concept', ...front, '---', '', body, ''].join('\n'))
  page('wiki-workbench.md', ['title: WikiWorkbench', 'description: The sidebar page.', 'status: draft'], '# WikiWorkbench\n\nOpened from the sidebar.')
  page('refunds.md', ['title: Refund policy', 'description: When money goes back.', 'status: stable'], '# Refund policy\n\n## Chargeback window\n\nSixty days.')
  page('ledger.md', ['title: Ledger', 'description: Bookkeeping.', 'status: stable'], '# Ledger\n\nA chargeback is booked here.\n\n```sh\n# Nightly export\n```')
  page('refund-flow-zh.md', ['title: 退款流程说明', 'description: 退款如何处理', 'status: stable'], '# 退款流程说明\n\n先审核，再打款。')
  page('old-ledger.md', ['title: Ledger v1', 'description: The old books.', 'status: deprecated', 'superseded_by: ledger.md'], '# Ledger v1\n\nSee [Ledger](ledger.md).')
  page('archive/paper-ledger.md', ['title: Paper ledger', 'description: Before computers.', 'status: deprecated'], '# Paper ledger\n\nLedger books.')
  const lines = args => run(args, find).out.split('\n').filter(line => line !== '')
  check(lines(['search', 'workbench'])[0].startsWith('/wiki-workbench.md — WikiWorkbench (Concept, draft, unreviewed)'), `a part of a code name finds the page: ${lines(['search', 'workbench'])}`)
  check(lines(['search', 'wikiworkbench'])[0].startsWith('/wiki-workbench.md'), 'the whole code name still finds the page')
  // Singular and plural find each other; words that only look plural are left alone.
  const pairs = [['voucher', 'vouchers'], ['policy', 'policies'], ['class', 'classes'], ['box', 'boxes'], ['branch', 'branches'], ['cache', 'caches'], ['database', 'databases'], ['alias', 'aliases'], ['status', 'statuses'], ['api', 'APIs'], ['id', 'IDs'], ['menu', 'menus'], ['key', 'keys'], ['size', 'sizes'], ['RefundJob', 'RefundJobs']]
  const words = join(work, 'plurals')
  mkdirSync(words)
  run(['init', '--name', 'Plurals'], words)
  const word = (path, body) => writeFileSync(join(words, path), `---\ntype: Concept\ntitle: ${path}\n---\n\n${body}\n`)
  word('one.md', pairs.map(pair => pair[0]).join(' '))
  word('two.md', pairs.map(pair => pair[1]).join(' '))
  word('three.md', 'https aws')
  for (const query of pairs.flat()) check(run(['search', query], words).out.includes('2 of 2 matching'), `singular and plural of ${query}: ${run(['search', query], words).out}`)
  check(run(['search', 'http'], words).out.includes('0 of 0') && run(['search', 'aws'], words).out.includes('1 of 1'), 'https and aws are no plurals')
  check(lines(['search', '退款'])[0].startsWith('/refund-flow-zh.md'), 'Chinese search')
  const chargeback = lines(['search', 'chargeback']).filter(line => line.startsWith('/'))
  check(chargeback.length === 2 && chargeback[0].startsWith('/refunds.md'), `a heading outranks body text: ${chargeback}`)
  const ledger = run(['search', 'ledger'], find)
  check(ledger.status === 0 && !/^\/old-ledger/m.test(ledger.out) && ledger.out.includes('replaces /old-ledger.md') && ledger.out.includes('1 deprecated with no replacement left out'), `retired pages are left out and counted: ${ledger.out}`)
  const all = run(['search', 'ledger', '--deprecated'], find).out
  check(all.includes('/old-ledger.md — Ledger v1 (Concept, deprecated') && all.includes('/archive/paper-ledger.md — Paper ledger (Concept, archived'), `--deprecated lists them: ${all}`)
  // An old name finds the page that replaced it, through a chain; a circle or a missing target stays hidden.
  page('cashbook.md', ['title: Cashbook', 'description: Older still.', 'status: deprecated', 'superseded_by: /old-ledger.md'], '# Cashbook\n\nMoved.')
  page('ring-a.md', ['title: Zeppelin', 'description: A.', 'status: deprecated', 'superseded_by: ring-b.md'], '# Zeppelin')
  page('ring-b.md', ['title: Ring B', 'description: B.', 'status: deprecated', 'superseded_by: ring-a.md'], '# Ring B')
  page('lost.md', ['title: Dirigible', 'description: C.', 'status: deprecated', 'superseded_by: nowhere.md'], '# Dirigible')
  const old = lines(['search', 'cashbook']).filter(line => line.startsWith('/'))
  check(old.length === 1 && old[0] === '/ledger.md — Ledger (Concept, active, unreviewed), replaces /cashbook.md', `an old name finds the new page: ${old}`)
  check(run(['search', 'zeppelin'], find).out.startsWith('search: 0 of 0') && run(['search', 'dirigible'], find).out.includes('1 deprecated with no replacement'), 'a circle and a missing replacement stay hidden')
  check(lines(['similar', 'Cashbook'])[0].endsWith('replaced by /ledger.md'), `similar names the replacement: ${lines(['similar', 'Cashbook'])}`)
  check(lines(['search', 'ledger', '--deprecated', '--limit', '1']).filter(line => line.startsWith('/')).length === 1, '--limit')
  check(run(['search', 'ledger', '--type', 'Entity'], find).out.includes('0 of 0'), '--type')
  check(run(['search', 'ledger', '--limit', '0'], find).status === 2 && run(['search'], find).status === 2 && run(['similar'], find).status === 2, 'usage errors')
  for (const name of ['Wiki Workbench', 'wiki-workbench', 'WikiWorkbench']) {
    check(lines(['similar', name])[0].startsWith('SAME NAME: /wiki-workbench.md'), `similar ${name}: ${lines(['similar', name])}`)
  }
  for (const [name, path] of [['Refunds policy for cards', '/refunds.md'], ['退款流程', '/refund-flow-zh.md'], ['Chargeback window', '/refunds.md']]) {
    const top = lines(['similar', name])[0]
    check(top.startsWith(`SIMILAR: ${path}`), `similar ${name}: ${top}`)
  }
  check(lines(['similar', 'Paper Ledger'])[0].startsWith('SAME NAME: /archive/paper-ledger.md'), 'a retired page still holds its name')
  check(lines(['similar', 'Chargeback dispute letters'])[0].startsWith('related: '), `a shared word alone is only related: ${lines(['similar', 'Chargeback dispute letters'])}`)
  const none = run(['similar', 'Kubernetes ingress'], find)
  check(none.status === 0 && none.out.startsWith('similar: no page covers'), `nothing similar: ${none.out}`)

  // migrate brings a v0.2 bundle (the knowledgeAgent fixture) to v0.3.
  const legacy = join(work, 'legacy')
  cpSync(join(root, 'scripts', 'fixtures', 'bundle'), legacy, { recursive: true })
  result = run(['migrate', '--dry-run', '--bundle', legacy])
  check(result.status === 0 && result.out.includes('would migrate'), `migrate --dry-run ${result.out}`)
  check(readFileSync(join(legacy, 'index.md'), 'utf8').includes('0.2'), 'a dry run changes nothing')
  result = run(['migrate', '--bundle', legacy])
  check(result.status === 0 && result.out.includes('migrated'), `migrate ${result.out}`)
  check(readFileSync(join(legacy, 'index.md'), 'utf8').includes('okf_version: "0.3"'), 'migrate declares OKF 0.3')
  result = run(['index', '--bundle', legacy])
  result = run(['lint', '--bundle', legacy])
  check(result.out.includes('lint: 0 error(s)'), `the migrated bundle lints clean ${result.out}`)
  check(run(['migrate', '--bundle', legacy]).out.includes('migrate: 0 file(s)'), 'migrate is idempotent')

  // Its own scope: the checks above use some of the same names.
  {
    // The shared Team rules: `rules` puts them in SCHEMA.md and touches nothing else.
    const ruled = join(work, 'hub', 'ruled')
    mkdirSync(ruled, { recursive: true })
    run(['init', '--name', 'Ruled'], ruled)
    const seed = readFileSync(join(ruled, 'SCHEMA.md'), 'utf8')
    const block = run(['rules', '--print'], ruled).out.trim()
    check(seed.includes(block) && run(['rules'], ruled).out.includes('up to date'), 'a new SCHEMA.md has the current rules')
    const inSchema = text => writeFileSync(join(ruled, 'SCHEMA.md'), text)
    const schemaNow = () => readFileSync(join(ruled, 'SCHEMA.md'), 'utf8')
    const behind = () => /WARN: \/SCHEMA\.md: its Team rules are behind/.test(run(['lint'], ruled).out)
    check(!behind(), 'nothing to say about current rules')
    const mine = seed.replace('*(one paragraph', 'Mine. *(one paragraph').replace('# Project rules\n\n*(none yet)*', '# Project rules\n\n- Ask Bob.')
    inSchema(mine.replace('Never make one up.', 'Make some up.'))
    check(behind(), 'an edited or older rules section is reported')
    run(['rules'], ruled)
    check(schemaNow() === mine, 'rules restores the section and keeps the rest')
    inSchema(mine.replace(/rules \d{4}\./, 'rules 2999.').replace('Never make one up.', 'New text.'))
    check(!behind() && run(['rules'], ruled).out.includes('newer') && schemaNow().includes('New text.'), 'rules from a newer toolchain are left alone')
    const old = seed.replace(/<!-- okf\.js rules [\s\S]*$/, '# Team rules\n\n- **Drafts first.** Old\n  text.\n- **Ask Bob first.** He\n  knows.\n- **Link** pages.\n\n# Tag extras\n\nKept.\n')
    inSchema(old.replace(/\n/g, '\r\n'))
    check(behind(), 'a section from before the marks is reported')
    result = run(['rules'], ruled)
    const moved = schemaNow()
    const expected = old.replace(/# Team rules[\s\S]*(?=# Tag extras)/, () => `${block}\n\n# Project rules\n\n- **Ask Bob first.** He\n  knows.\n\n`)
    check(moved === expected.replace(/\n/g, '\r\n') && result.out.includes('Ask Bob first'), `own rules move to Project rules, line ends stay: ${moved.slice(-900)}`)
    inSchema(seed)

    // What lint checks of them, in a bundle that belongs to a hub.
    writeFileSync(join(work, 'hub', 'AGENTS.md'), '# Hub\n\n## Project registry\n')
    mkdirSync(join(ruled, 'archive'))
    const by = 'generated: { by: "a/b", at: "2026-06-01T00:00:00Z" }'
    const src = 'sources:\n  - { id: s, resource: "https://github.com/o/r/blob/0123456789abcdef0123456789abcdef01234567/a.ts" }'
    const put = (name, front, body) => writeFileSync(join(ruled, name), `---\ntype: Concept\ntitle: ${name}\ndescription: D.\n${front}\n---\n\n# T\n\n${body}\n`)
    const reviewed = 'status: stable\nverified:\n  - { by: "human:al", at: "2026-06-02T00:00:00Z" }'
    put('good.md', `${reviewed}\nstale_after: "2999-01-01"\n${by}\n${src}`, 'Fine.[^s] See [draft](draft.md).\n\n[^s]: a.ts')
    put('draft.md', `status: draft\n${by}\n${src}`, 'Fine.[^s] See [good](good.md).\n\n[^s]: a.ts')
    run(['index'], ruled)
    result = run(['lint'], ruled)
    check(result.out.includes('lint: 0 error(s), 0 warning(s), 0 info(s)'), `pages that follow the rules lint clean: ${result.out}`)
    put('flow.md', `status: stable\nstale_after: "2999-01-01"\nverified: [{ by: "human:al", at: "2026-06-02T00:00:00Z" }]\n${by}\nsources: [{ id: s, resource: "https://example.com/a" }]`, 'Fine.[^s] See [good](good.md).')
    result = run(['lint'], ruled)
    check(!/flow\.md: (stable|no sources)/.test(result.out), `reviews and sources written on one line count: ${result.out}`)
    put('bare.md', 'tags: [unverified]', 'Text.')
    put('old.md', `status: draft\ncreated: 2026-01-01\n${by}\n${src}`, 'See [past](archive/past.md) and [gone](gone.md).')
    put('unread.md', `status: stable\n${by}\n${src}`, 'Fine.[^s]')
    put('undated.md', `${reviewed}\n${by}\n${src}`, 'Fine.[^s]')
    put('gone.md', 'status: deprecated\nsuperseded_by: good.md', 'Replaced.')
    put('gone-ok.md', 'status: deprecated\nsuperseded_by: good.md', 'See [good](good.md).')
    put('archive/past.md', 'status: deprecated\nsuperseded_by: ../good.md', 'Gone.')
    put('pins.md', `status: draft\n${by}\nsources:\n  - { id: a, resource: "https://github.com/o/r/blob/main/a.ts" }\n  - { id: b, resource: "https://dev.azure.com/o/p/_git/r?path=/a.ts&version=GBmain" }\n  - { id: c, resource: "https://dev.azure.com/o/p/_git/r?path=/a.ts&version=GC0123456789abcdef" }\n  - { id: d, resource: "file:///tmp/x.txt" }`, 'x[^a] x[^b] x[^c] x[^d]')
    put('secret.md', `status: draft\n${by}\n${src}`, `Use ghp_${'a1'.repeat(18)} here.[^s]`)
    result = run(['lint'], ruled)
    for (const want of [
      /WARN: \/bare\.md: no 'status'/, /WARN: \/bare\.md: no 'generated'/, /ERROR: \/bare\.md: no sources/,
      /WARN: \/old\.md: retired 'created'/, /WARN: \/old\.md: links to the archived page \/archive\/past\.md/, /INFO: \/old\.md: links to the deprecated page \/gone\.md/, /INFO: \/old\.md: lists 's' in sources, but no footnote/,
      /ERROR: \/unread\.md: stable, but no person/, /WARN: \/undated\.md: reviewed, but it has no 'stale_after'/, /WARN: \/gone\.md: the body does not link to good\.md/,
      /WARN: \/pins\.md: source \S+blob\/main\/a\.ts is at a branch/, /WARN: \/pins\.md: source \S+GBmain is at a branch/, /WARN: \/pins\.md: source file:\S+ is on one machine/,
      /ERROR: \/secret\.md: it holds what looks like a password/,
    ]) check(want.test(result.out), `${want} in ${result.out}`)
    check(result.status === 1 && !/GC0123456789abcdef is at/.test(result.out) && !/gone-ok\.md: the body/.test(result.out) && !/archive\/past\.md: (no |the body)/.test(result.out) && !result.out.includes('ghp_') && /lint: 3 error/.test(result.out), `and nothing more: ${result.out}`)
  }

  console.log('okf-smoke: OK')
} finally {
  rmSync(work, { recursive: true, force: true })
}
