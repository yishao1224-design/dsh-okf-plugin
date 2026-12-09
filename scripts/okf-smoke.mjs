// Smoke test for lib/okf.js, the OKF toolchain the plugin ships into hubs
// and new knowledge bases (init, lint, index, links, log, drift, migrate),
// and for its bridge to the official okf-generate validator.
// Run `npm run build` first.
import { spawnSync, execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const okf = join(root, 'lib', 'okf.js')
const validator = join(root, 'skills', 'okf-generate', 'scripts', 'validate.py')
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

const pythonOk = spawnSync('python3', ['-c', 'import yaml'], { encoding: 'utf8' }).status === 0

try {
  const version = run(['version'])
  check(version.status === 0 && /^okf\.js \d{4}\.\d{2}\.\d{2}(\.\d+)? \(OKF 0\.3\)/.test(version.out), `version ${version.out}`)
  check(readFileSync(okf, 'utf8').includes('// okf.js TOOLCHAIN_VERSION = '), 'lib/okf.js carries its version banner')

  // init lays out a clean v0.3 bundle.
  const kb = join(work, 'kb')
  mkdirSync(kb)
  let result = run(['init', '--name', 'Demo KB', '--description', 'A demo.'], kb)
  check(result.status === 0 && result.out.includes('lint: 0 error(s)'), `init ${result.out}`)
  for (const file of ['SCHEMA.md', 'index.md', 'log.md', 'concepts', 'sources']) check(existsSync(join(kb, file)), `init made ${file}`)
  const index = readFileSync(join(kb, 'index.md'), 'utf8')
  check(index.startsWith('---\n') && index.includes('okf_version: "0.3"') && index.includes('title: "Demo KB"') && index.includes('description: "A demo."'), `root index frontmatter ${index}`)

  // A page written with a wiki-link and a footnote citation.
  writeFileSync(join(kb, 'sources', '2026-12-09-note.md'), '---\ntype: Source\ntitle: Note\ndescription: A captured note.\nsource_url: https://example.com/note\n---\n\nWidgets are blue.\n')
  writeFileSync(join(kb, 'concepts', 'widget.md'), [
    '---', 'type: Concept', 'title: Widget', 'description: What a widget is.', 'status: stable', 'updated: 2026-12-09', 'stale_after: "2027-06-09"',
    'sources:', '  - id: note', '    resource: ../sources/2026-12-09-note.md', '---', '', '# Widget', '',
    'Widgets are blue.[^note] See [[gadget]] and [the schema](../SCHEMA.md).', '', '[^note]: The captured note.', '',
  ].join('\n'))
  writeFileSync(join(kb, 'concepts', 'gadget.md'), [
    '---', 'type: Concept', 'title: Gadget', 'description: What a gadget is.', 'status: draft', 'updated: 2026-12-09', '---', '', '# Gadget', '', 'Goes with a [widget](widget.md).', '',
  ].join('\n'))
  result = run(['links'], kb)
  check(result.status === 0 && result.out.includes('expanded 1'), `links ${result.out}`)
  check(readFileSync(join(kb, 'concepts', 'widget.md'), 'utf8').includes('[Gadget](gadget.md)'), 'links writes a file-relative link')
  result = run(['index'], kb)
  const reindexed = readFileSync(join(kb, 'index.md'), 'utf8')
  check(result.status === 0 && reindexed.includes('title: "Demo KB"') && reindexed.includes('description: "A demo."') && reindexed.includes('(concepts/widget.md)') && reindexed.includes('*(draft)*'), `index keeps the root frontmatter and lists pages ${reindexed}`)
  result = run(['log', 'Add: [Widget](concepts/widget.md)'], kb)
  check(result.status === 0 && /^## \d{4}-\d{2}-\d{2}$/m.test(readFileSync(join(kb, 'log.md'), 'utf8')), `log ${result.out}`)
  result = run(['lint'], kb)
  check(result.status === 0 && result.out.includes('lint: 0 error(s), 0 warning(s)'), `the bundle lints clean ${result.out}`)
  if (pythonOk) {
    result = run(['lint', '--official', '--validator', validator], kb)
    check(result.status === 0 && result.out.includes('lint: 0 error(s)') && !result.out.includes('skipped'), `the official validator passes ${result.out}`)
  } else console.log('okf-smoke: python3 with PyYAML not found; official validator not exercised')

  // Lint catches what the project rules forbid.
  writeFileSync(join(kb, 'concepts', 'bad.md'), [
    '---', 'type: Concept', 'title: Bad', 'description: Broken.', 'status: active', 'lifecycle: active', 'updated: 2026-12-09', 'stale_after: someday', '---', '', '# Bad', '',
  ].join('\n'))
  writeFileSync(join(kb, 'concepts', 'old.md'), '---\ntype: Concept\ntitle: Old\ndescription: Gone.\nstatus: deprecated\nupdated: 2026-12-09\n---\n\n# Old\n')
  writeFileSync(join(kb, 'notes.md'), '# not a concept\n')
  result = run(['lint'], kb)
  check(result.status === 1, `lint fails on bad pages ${result.out}`)
  for (const expected of ['concepts/bad.md', 'concepts/old.md', 'stale_after', 'lifecycle']) check(result.out.includes(expected), `lint reports ${expected}: ${result.out}`)
  check(/WARN: .*notes\.md/.test(result.out) && !/ERROR: .*notes\.md/.test(result.out), `a .md without frontmatter is a warning, not an error ${result.out}`)
  rmSync(join(kb, 'concepts', 'bad.md'))
  rmSync(join(kb, 'concepts', 'old.md'))
  rmSync(join(kb, 'notes.md'))

  // Overdue stale_after is reported; malformed is never fresh.
  const widget = join(kb, 'concepts', 'widget.md')
  writeFileSync(widget, readFileSync(widget, 'utf8').replace('stale_after: "2027-06-09"', 'stale_after: "2020-01-01"'))
  result = run(['lint'], kb)
  check(/WARN: \/concepts\/widget\.md: review overdue/.test(result.out), `an overdue page is reported ${result.out}`)
  writeFileSync(widget, readFileSync(widget, 'utf8').replace('stale_after: "2020-01-01"', 'stale_after: "2027-06-09"'))

  // drift pins a repo file by blob and notices when it moves.
  const repo = join(work, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q'], { cwd: repo })
  writeFileSync(join(repo, 'config.yml'), 'colour: blue\n')
  cpSync(kb, join(repo, 'kb'), { recursive: true })
  const blob = run(['drift', '--hash', join(repo, 'config.yml')], repo).out.trim()
  check(/^[0-9a-f]{12}$/.test(blob), `drift --hash ${blob}`)
  const pinned = join(repo, 'kb', 'concepts', 'widget.md')
  writeFileSync(pinned, readFileSync(pinned, 'utf8').replace('sources:\n', `sources:\n  - id: config\n    resource: ../../config.yml\n    blob: ${blob}\n`))
  result = run(['drift', '--bundle', join(repo, 'kb')], repo)
  check(result.status === 0 && result.out.includes('0 stale of 1'), `drift is quiet while the file holds ${result.out}`)
  writeFileSync(join(repo, 'config.yml'), 'colour: red\n')
  result = run(['drift', '--bundle', join(repo, 'kb')], repo)
  check(result.out.includes('1 stale of 1'), `drift reports the moved file ${result.out}`)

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

  console.log('okf-smoke: OK')
} finally {
  rmSync(work, { recursive: true, force: true })
}
