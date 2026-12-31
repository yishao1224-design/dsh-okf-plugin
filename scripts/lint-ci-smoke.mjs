/**
 * Smoke test of the hub's GitHub workflows: runs their own scripts, as written
 * in the files. examples/wiki-lint.yml on merge commits like the ones GitHub
 * checks out; examples/wiki-auto-merge.yml on pull request heads, with a fake
 * `gh` that keeps the pull request's labels and auto-merge state.
 * Needs bash and git; without bash (plain Windows) it is skipped.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
if (process.platform === 'win32' || spawnSync('bash', ['--version']).status !== 0) {
  console.log('lint-ci-smoke: skipped (needs a Unix bash)')
  process.exit(0)
}
/** The bash step of a workflow, as the runner would execute it. */
const stepOf = (file) => {
  const block = /\n {8}shell: bash\n(?: {8}env:\n(?: {10}.*\n)+)?(?: {8})run: \|\n((?: {10}.*\n|\n)+)/.exec(readFileSync(join(root, 'examples', file), 'utf8'))?.[1]
  if (block === undefined) throw new Error(`no bash step in examples/${file}`)
  return block.replace(/^ {10}/gm, '')
}
const script = stepOf('wiki-lint.yml')
const mergeScript = stepOf('wiki-auto-merge.yml')

const work = mkdtempSync(join(tmpdir(), 'okf-lint-ci-'))
const hub = join(work, 'hub')
mkdirSync(hub)
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: hub, encoding: 'utf8' }).trim()
const put = (path, text) => {
  mkdirSync(dirname(join(hub, path)), { recursive: true })
  writeFileSync(join(hub, path), text)
}
const okf = (...args) => execFileSync(process.execPath, [join(root, 'lib', 'okf.js'), ...args], { cwd: hub, encoding: 'utf8' })
const registry = names => `# Hub\n\n## Project registry\n\n| Project | Bundle |\n|---|---|\n${names.map(name => `| ${name} | \`${name}/\` |\n`).join('')}`
// A type the bundle's SCHEMA.md does not list is a lint error.
const BROKEN = '---\ntype: Nonsense\ntitle: Bad\ndescription: Bad.\nstatus: draft\n---\n\n# Bad\n'

let checks = 0
/** Make a pull request from `change`, merge it as GitHub does, and run the step. */
const run = (name, change, expected) => {
  git('checkout', '-q', '-B', 'pr', 'main')
  change()
  git('add', '-A')
  git('commit', '-qm', name)
  git('checkout', '-q', '--detach', 'main')
  git('merge', '-q', '--no-ff', '-m', 'merge', 'pr')
  const result = spawnSync('bash', ['-c', script], { cwd: hub, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: mkdtempSync(join(work, 'tmp-')) } })
  const linted = [...result.stdout.matchAll(/^== (.*)$/gm)].map(match => match[1])
  const ok = result.status === expected.status && linted.join() === expected.linted.join() && (expected.says === undefined || result.stdout.includes(expected.says))
  if (!ok) throw new Error(`${name}: exit ${result.status}, linted [${linted.join()}]\n${result.stdout}\n${result.stderr}`)
  checks += 1
}

try {
  git('init', '-q', '-b', 'main')
  for (const name of ['alpha', 'beta', 'legacy']) okf('init', '--bundle', name, '--name', name)
  put('legacy/bad.md', BROKEN)
  put('AGENTS.md', registry(['alpha', 'beta', 'legacy']))
  put('published/Projects/alpha.md', '# alpha\n')
  cpSync(join(root, 'lib', 'okf.js'), join(hub, 'scripts', 'okf.js'))
  cpSync(join(root, 'skills'), join(hub, 'skills'), { recursive: true })
  put('.github/wiki/check-pr.js', readFileSync(join(root, 'lib', 'check-pr.js')))
  git('add', '-A')
  git('commit', '-qm', 'hub')

  run('only the rules in AGENTS.md', () => put('AGENTS.md', `${registry(['alpha', 'beta', 'legacy'])}\nMore.\n`), { status: 0, linted: [], says: 'nothing to lint' })
  run('only published/', () => put('published/Projects/alpha.md', '# Alpha\n'), { status: 0, linted: [] })
  run('a good change, beside a wiki broken on main', () => put('alpha/log.md', `${readFileSync(join(hub, 'alpha/log.md'), 'utf8')}\n`), { status: 0, linted: ['alpha'] })
  run('a broken page', () => put('alpha/bad.md', BROKEN), { status: 1, linted: ['alpha'], says: 'Lint failed for the project wiki alpha' })
  run('a page with a made-up property', () => put('alpha/bad.md', BROKEN.replace('Nonsense', 'Entity').replace('status: draft', 'status: draft\ngpus: 1')), { status: 1, linted: ['alpha'], says: "properties not in SCHEMA.md's property registry: 'gpus'" })
  run('several wikis, the first broken', () => { put('alpha/bad.md', BROKEN); put('beta/log.md', `${readFileSync(join(hub, 'beta/log.md'), 'utf8')}\n`) }, { status: 1, linted: ['alpha', 'beta'] })
  run('a new project', () => { okf('init', '--bundle', 'gamma', '--name', 'gamma'); put('AGENTS.md', registry(['alpha', 'beta', 'legacy', 'gamma'])) }, { status: 0, linted: ['gamma'] })
  run('a new broken project the registry does not list', () => { okf('init', '--bundle', 'delta', '--name', 'delta'); put('delta/bad.md', BROKEN) }, { status: 1, linted: ['delta'] })
  run('a row for a wiki that is not there', () => put('AGENTS.md', registry(['alpha', 'beta', 'legacy', 'ghost'])), { status: 1, linted: ['ghost'] })
  run('a wiki removed with its row', () => { rmSync(join(hub, 'beta'), { recursive: true }); put('AGENTS.md', registry(['alpha', 'legacy'])) }, { status: 0, linted: [] })
  run('a wiki removed but still registered', () => rmSync(join(hub, 'beta'), { recursive: true }), { status: 1, linted: ['beta'] })
  run('a weaker checker', () => { put('alpha/bad.md', BROKEN); put('.github/wiki/check-pr.js', '') }, { status: 1, linted: ['alpha'] })
  run('a toolchain update', () => { put('scripts/okf.js', `${readFileSync(join(hub, 'scripts/okf.js'), 'utf8')}\n// newer\n`); put('alpha/bad.md', BROKEN) }, { status: 1, linted: ['alpha'], says: '::warning::This pull request changes the linter' })
  // ── wiki-auto-merge.yml ──
  // The fake gh prints what the workflow's --jq filter would, from a state file.
  const bin = join(work, 'bin')
  const stateFile = join(work, 'pr.json')
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh.mjs'), `
import { readFileSync, writeFileSync } from 'node:fs'
const file = ${JSON.stringify(stateFile)}
const pr = JSON.parse(readFileSync(file, 'utf8'))
const args = process.argv.slice(2)
if (args[0] === 'api') {
  console.log(['head=' + pr.head, 'auto=' + pr.auto, ...pr.labels.map(name => 'label=' + name)].join('\\n'))
} else if (args.includes('--disable-auto')) pr.auto = ''
else if (args.includes('--auto')) {
  if (args[args.indexOf('--match-head-commit') + 1] !== pr.head) process.exit(1)
  pr.auto = 'github-actions[bot]'
}
writeFileSync(file, JSON.stringify(pr))
`)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, 'gh.mjs')}" "$@"\n`, { mode: 0o755 })
  git('update-ref', 'refs/remotes/origin/main', 'main')
  const BOT = 'github-actions[bot]'
  const LABEL = 'wiki-auto-merge'
  const judge = (name, change, { labels = [LABEL], auto = '', moved = false }, expected) => {
    git('checkout', '-q', '-f', '-B', 'pr', 'main')
    change()
    git('add', '-A')
    git('commit', '-qm', name)
    const head = git('rev-parse', 'HEAD')
    writeFileSync(stateFile, JSON.stringify({ head: moved ? 'newer' : head, auto, labels }))
    const result = spawnSync('bash', ['-c', mergeScript], { cwd: hub, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: mkdtempSync(join(work, 'tmp-')), REPO: 'acme/hub', PR: '7', HEAD_SHA: head, BASE: 'origin/main' } })
    const after = JSON.parse(readFileSync(stateFile, 'utf8')).auto
    if ((result.status === 0) !== expected.passes || after !== expected.auto) throw new Error(`auto-merge, ${name}: exit ${result.status}, auto "${after}"\n${result.stdout}\n${result.stderr}`)
    checks += 1
  }
  const good = () => put('alpha/log.md', `${readFileSync(join(hub, 'alpha/log.md'), 'utf8')}\n`)
  const needsPerson = () => { good(); put('AGENTS.md', `${registry(['alpha', 'beta', 'legacy'])}\nMore.\n`) }
  judge('eligible', good, {}, { passes: true, auto: BOT })
  judge('eligible, already on', good, { auto: BOT }, { passes: true, auto: BOT })
  judge('eligible, no label', good, { labels: [] }, { passes: true, auto: '' })
  judge('stopped being eligible, label still on', needsPerson, { auto: BOT }, { passes: true, auto: '' })
  judge('stopped being eligible, label gone', needsPerson, { auto: BOT, labels: ['other'] }, { passes: true, auto: '' })
  judge('needs a person, who turned auto-merge on', needsPerson, { auto: 'alice', labels: [] }, { passes: true, auto: 'alice' })
  judge('lint fails', () => put('alpha/bad.md', BROKEN), { auto: BOT }, { passes: false, auto: '' })
  judge('a newer push while judging', good, { moved: true }, { passes: false, auto: '' })
  if (/^ {4}if:/m.test(readFileSync(join(root, 'examples', 'wiki-auto-merge.yml'), 'utf8'))) throw new Error('wiki-check must run on every pull request: a skipped job counts as passed')
  console.log(`lint-ci-smoke: ${checks} checks passed`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
