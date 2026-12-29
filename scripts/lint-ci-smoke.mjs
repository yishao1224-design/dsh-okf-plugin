/**
 * Smoke test of examples/wiki-lint.yml: runs the workflow's own lint step, as
 * written in the file, on merge commits like the ones GitHub checks out.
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
const workflow = readFileSync(join(root, 'examples', 'wiki-lint.yml'), 'utf8')
const block = /\n {8}shell: bash\n {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(workflow)?.[1]
if (block === undefined) throw new Error('no lint step in examples/wiki-lint.yml')
const script = block.replace(/^ {10}/gm, '')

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
  run('several wikis, the first broken', () => { put('alpha/bad.md', BROKEN); put('beta/log.md', `${readFileSync(join(hub, 'beta/log.md'), 'utf8')}\n`) }, { status: 1, linted: ['alpha', 'beta'] })
  run('a new project', () => { okf('init', '--bundle', 'gamma', '--name', 'gamma'); put('AGENTS.md', registry(['alpha', 'beta', 'legacy', 'gamma'])) }, { status: 0, linted: ['gamma'] })
  run('a new broken project the registry does not list', () => { okf('init', '--bundle', 'delta', '--name', 'delta'); put('delta/bad.md', BROKEN) }, { status: 1, linted: ['delta'] })
  run('a row for a wiki that is not there', () => put('AGENTS.md', registry(['alpha', 'beta', 'legacy', 'ghost'])), { status: 1, linted: ['ghost'] })
  run('a wiki removed with its row', () => { rmSync(join(hub, 'beta'), { recursive: true }); put('AGENTS.md', registry(['alpha', 'legacy'])) }, { status: 0, linted: [] })
  run('a wiki removed but still registered', () => rmSync(join(hub, 'beta'), { recursive: true }), { status: 1, linted: ['beta'] })
  run('a weaker checker', () => { put('alpha/bad.md', BROKEN); put('.github/wiki/check-pr.js', '') }, { status: 1, linted: ['alpha'] })
  run('a toolchain update', () => { put('scripts/okf.js', `${readFileSync(join(hub, 'scripts/okf.js'), 'utf8')}\n// newer\n`); put('alpha/bad.md', BROKEN) }, { status: 1, linted: ['alpha'], says: '::warning::This pull request changes the linter' })
  console.log(`lint-ci-smoke: ${checks} checks passed`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
