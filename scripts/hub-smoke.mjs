/**
 * Smoke-test the team wiki hub layout on GitHub Enterprise:
 *
 *     AGENTS.md                 project registry (Project | Repo | Summary | Owner | Bundle)
 *     scripts/okf.js            shared toolchain
 *     payments/                 one OKF bundle per project, at the repository root
 *     published/Projects/Payments/   what kb-publish rendered for the ADO wiki
 *
 * Like team-smoke.mjs: a bare repository behind `url.insteadOf`, a local HTTP
 * server for the GitHub (Enterprise) REST API, the built Host module on a stub
 * context, and the built CI checker. Checks: the registry drives the project
 * list (summary, owner, repo, a registered but missing folder, publish
 * status), a new page is eligible, a change under published/ needs a person,
 * New project wiki adds a registry row and opens one pull request with both,
 * and check-pr maps each change through the registry.
 *
 * Needs a build and the fixture bundle (see team-smoke.mjs). Usage: node scripts/hub-smoke.mjs
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as React from 'react'
import TestRenderer from 'react-test-renderer'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const fixture = resolve(process.env.WIKI_FIXTURE ?? join(root, 'scripts', 'fixtures', 'bundle'))
if (!existsSync(join(fixture, 'SCHEMA.md')) || !existsSync(join(root, 'lib', 'okf.js'))) {
  console.error('hub-smoke: needs the fixture bundle (scripts/fixtures/bundle) and a build (lib/okf.js).')
  process.exit(2)
}
const okfJs = join(root, 'lib', 'okf.js')
const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'dsh-okf-hub-')))
const failures = []
const check = (condition, message) => { if (!condition) failures.push(message) }
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=smoke', '-c', 'user.email=smoke@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' }).trim()

// ── 1 · the hub repository ────────────────────────────────────────────────
const seed = join(work, 'seed')
mkdirSync(join(seed, 'scripts'), { recursive: true })
cpSync(fixture, join(seed, 'payments'), { recursive: true })
// The fixture predates the no-capture rule: drop its sources/*.md captures (lint fails on them).
for (const name of readdirSync(join(seed, 'payments', 'sources'))) if (name.endsWith('.md')) rmSync(join(seed, 'payments', 'sources', name))
cpSync(okfJs, join(seed, 'scripts', 'okf.js'))
mkdirSync(join(seed, 'published', 'Projects', 'Payments'), { recursive: true })
writeFileSync(join(seed, 'published', 'Projects', 'Payments.md'), '# Payments\n')
writeFileSync(join(seed, 'published', 'Projects', 'Payments', 'Overview.md'), '# Overview\n\nRendered by kb-publish.\n')
writeFileSync(join(seed, 'AGENTS.md'), [
  '# Team wiki hub', '',
  'Agents: find a project here, then read its bundle\'s index.md.', '',
  '## Project registry', '',
  '| Project | Repo | Summary | Owner | Bundle |',
  '|---|---|---|---|---|',
  '| Payments | [payments-service](https://github.acme.com/pay/payments-service) | Card and wallet payments | @alice | `payments/` |',
  '| Ledger | — | Double-entry ledger | @bob | `ledger/` |',
  '',
  '## Rules', '', 'Pages an agent writes are unreviewed until a person reviews them.', '',
].join('\n'))
git(seed, 'init', '-q')
git(seed, 'add', '-A')
git(seed, 'commit', '-qm', 'seed hub')
const origin = join(work, 'origin.git')
const emptyOrigin = join(work, 'empty.git')
const plainOrigin = join(work, 'plain.git')
git(work, 'clone', '-q', '--bare', seed, origin)
git(origin, 'symbolic-ref', 'HEAD', 'refs/heads/main')

const URL_ = 'https://github.acme.com/acme/hub'
// The Payments code repository (registry Repo column), for Initialize from code.
const codeSeed = join(work, 'code-seed')
mkdirSync(join(codeSeed, 'src'), { recursive: true })
writeFileSync(join(codeSeed, 'README.md'), '# payments-service\n\nCard and wallet payments.\n')
writeFileSync(join(codeSeed, 'src', 'main.ts'), 'export function pay(): void {}\n')
git(codeSeed, 'init', '-q')
git(codeSeed, 'add', '-A')
git(codeSeed, 'commit', '-qm', 'code')
const codeOrigin = join(work, 'code.git')
git(work, 'clone', '-q', '--bare', codeSeed, codeOrigin)
process.env.GIT_CONFIG_COUNT = '3'
process.env.GIT_CONFIG_KEY_2 = `url.${pathToFileURL(codeOrigin).href}.insteadOf`
process.env.GIT_CONFIG_VALUE_2 = 'https://github.acme.com/pay/payments-service'
process.env.GIT_CONFIG_KEY_0 = `url.${pathToFileURL(origin).href}.insteadOf`
process.env.GIT_CONFIG_VALUE_0 = URL_
process.env.GIT_CONFIG_KEY_1 = 'protocol.file.allow'
process.env.GIT_CONFIG_VALUE_1 = 'always'
process.env.DSH_OKF_GITHUB_TOKEN = 'smoke-token'

// ── 2 · a stand-in for the GitHub Enterprise REST API (/api/v3) ──────────
const pulls = []
let failPulls = false
const seen = []
const server = createServer((request, response) => {
  let body = ''
  request.on('data', (chunk) => { body += chunk })
  request.on('end', () => {
    const url = new URL(request.url ?? '/', 'http://x')
    seen.push(`${request.method} ${url.pathname}`)
    const send = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
    const repoName = url.pathname.startsWith('/api/v3/repos/acme/empty/') ? 'empty' : url.pathname.startsWith('/api/v3/repos/acme/plain/') ? 'plain' : 'hub'
    const base = `/api/v3/repos/acme/${repoName}`
    const bare = repoName === 'empty' ? emptyOrigin : repoName === 'plain' ? plainOrigin : origin
    const json = body === '' ? {} : JSON.parse(body)
    const view = pull => ({ number: pull.number, title: pull.title, html_url: `${URL_}/pull/${String(pull.number)}`, draft: false, updated_at: '2026-11-19T08:00:00Z', user: { login: 'dsh-bot' }, head: { ref: pull.head, sha: git(bare, 'rev-parse', `refs/heads/${pull.head}`) }, base: { ref: pull.base }, labels: pull.labels.map(name => ({ name })), state: pull.state, merged: pull.merged === true })
    if (request.method === 'GET' && url.pathname === '/api/v3/user') return send(200, { login: 'alice-gh' })
    if (request.method === 'GET' && url.pathname === `${base}/pulls`) {
      const head = url.searchParams.get('head')
      return send(200, pulls.filter(pull => pull.state === 'open' && (head === null || `acme:${pull.head}` === head)).map(view))
    }
    if (request.method === 'POST' && url.pathname === `${base}/pulls` && failPulls) {
      failPulls = false
      return send(401, { message: 'Bad credentials' })
    }
    if (request.method === 'POST' && url.pathname === `${base}/pulls`) {
      const pull = { number: pulls.length + 1, title: json.title, body: json.body, head: json.head, base: json.base, labels: [], state: 'open' }
      pulls.push(pull)
      git(bare, 'update-ref', `refs/pull/${String(pull.number)}/head`, `refs/heads/${pull.head}`)
      return send(201, view(pull))
    }
    let match = new RegExp(`^${base}/pulls/(\\d+)$`).exec(url.pathname)
    if (match !== null) {
      const pull = pulls[Number(match[1]) - 1]
      if (pull === undefined) return send(404, { message: 'Not Found' })
      if (request.method === 'PATCH') {
        Object.assign(pull, { ...'title' in json ? { title: json.title } : {}, ...'body' in json ? { body: json.body } : {}, ...'state' in json ? { state: json.state } : {} })
        git(bare, 'update-ref', `refs/pull/${String(pull.number)}/head`, `refs/heads/${pull.head}`)
      }
      return send(200, view(pull))
    }
    match = new RegExp(`^${base}/issues/(\\d+)/labels(?:/(.+))?$`).exec(url.pathname)
    if (match !== null) {
      const pull = pulls[Number(match[1]) - 1]
      if (request.method === 'POST') pull.labels = [...new Set([...pull.labels, ...json.labels])]
      if (request.method === 'DELETE') {
        const name = decodeURIComponent(match[2] ?? '')
        if (!pull.labels.includes(name)) return send(404, { message: 'Label does not exist' })
        pull.labels = pull.labels.filter(label => label !== name)
      }
      return send(200, pull.labels.map(name => ({ name })))
    }
    if (request.method === 'GET' && /\/commits\/[^/]+\/check-runs$/.test(url.pathname)) return send(200, { check_runs: [] })
    return send(404, { message: `no mock for ${request.method} ${url.pathname}` })
  })
})
await new Promise((done) => { server.listen(0, '127.0.0.1', done) })
const githubApi = `http://127.0.0.1:${String(server.address().port)}/api/v3`

// ── 3 · the Host half ─────────────────────────────────────────────────────
const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const routes = new Map()
const libraryDir = join(work, 'library')
const tools = new Map()
// A git that fails `switch` while a flag file exists: a round must never leave the folder's edits in a stash.
const failSwitch = join(work, 'fail-switch')
let gitPath
if (process.platform !== 'win32') {
  gitPath = join(work, 'git-wrap.sh')
  // It also notes a switch or checkout in the hub's clones that runs without the token (a partial clone needs it to fetch files).
  writeFileSync(gitPath, `#!/bin/sh\nif [ "$1" = switch ] && [ -f '${failSwitch}' ]; then echo 'fatal: simulated switch failure' >&2; exit 128; fi\ncase "$1" in switch|checkout) case "$PWD" in '${work}/library/team/main'|'${work}/library/team/work/'*) env | grep -q 'Authorization: Basic' || echo "$PWD $*" >> '${join(work, 'no-token.log')}';; esac;; esac\nexec git "$@"\n`, { mode: 0o755 })
}
host.apply({
  connection: { fetch: { register: (route) => { routes.set(route.path, route); return async () => {} } } },
  inject: (_deps, callback) => { callback({ systemPrompt: { context: () => () => {} }, tools: { register: (tool) => { tools.set(tool.name, tool); return () => {} } } }) },
}, { libraryDir, skills: false, ...gitPath === undefined ? {} : { gitPath }, team: { githubHost: 'github.acme.com', githubApi, agentActor: 'dsh/smoke', allowDelete: true } })

async function api(path, { method = 'GET', query, body } = {}) {
  const route = routes.get(path)
  if (route === undefined) throw new Error(`no route ${path}`)
  const url = `http://127.0.0.1:3080${path}${query === undefined ? '' : `?${new URLSearchParams(query)}`}`
  const response = await route.fetch(new Request(url, { method, ...body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } }))
  const text = await response.text()
  return { status: response.status, body: text === '' ? null : JSON.parse(text) }
}

/**
 * New project wiki, then Open pull request, as a person does: create opens no pull request itself.
 * @param body - the create request.
 * @param label - for failures.
 * @returns the create answer, with `pr` (the open-pr answer) or `prError`.
 */
async function createWiki(body, label) {
  const made = must(await api('/api/okf/team/create', { method: 'POST', body }), label)
  check(made.pr === undefined && made.prError === undefined, `${label}: New project wiki opens no pull request by itself`)
  const opened = await api('/api/okf/team/open-pr', { method: 'POST', body: { id: made.record.id } })
  return opened.status === 200 ? { ...made, pr: opened.body } : { ...made, prError: opened.body.error.message }
}
const must = (answer, label) => {
  if (answer.status !== 200) {
    console.error(`hub-smoke: ${label} answered ${String(answer.status)} ${JSON.stringify(answer.body)}`)
    server.close()
    process.exit(1)
  }
  return answer.body
}
const checker = (cwd, head) => spawnSync(process.execPath, [join(root, 'lib', 'check-pr.js'), 'origin/main', head], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: join(work, 'gh-output') } })

// ── Connect: the registry is the project list ──
let status = must(await api('/api/okf/team/connect', { method: 'POST', body: { url: URL_ } }), 'connect')
check(status.team.provider === 'github' && status.team.root === '' && status.hasToken === true, `GHE remote is GitHub: ${JSON.stringify(status.team)}`)
const [payments, ledger] = status.wikis
check(status.wikis.length === 2 && payments?.folder === 'payments' && payments.name === 'Payments' && payments.registered === true, `registry projects: ${JSON.stringify(status.wikis)}`)
check(payments?.summary === 'Card and wallet payments' && payments.owner === '@alice' && payments.repos?.join() === 'https://github.acme.com/pay/payments-service' && payments.missing !== true, `registry columns: ${JSON.stringify(payments)}`)
check(payments?.published?.path === 'published/Projects/Payments' && /^\d{4}-\d{2}-\d{2}$/.test(payments.published.updated ?? ''), `publish status: ${JSON.stringify(payments?.published)}`)
check(ledger?.folder === 'ledger' && ledger.missing === true && ledger.published === undefined, `registered but missing: ${JSON.stringify(ledger)}`)
check(!status.wikis.some(wiki => wiki.folder === 'published' || wiki.folder === 'scripts'), 'published/ and scripts/ are not projects')

// ── Maintain Payments: a new page alone is eligible ──
const maintained = must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'payments' } }), 'maintain')
const record = maintained.record
const ws = maintained.workspace
check(record.wiki === 'payments' && record.wikiName === 'Payments' && maintained.entry.root === join(ws, 'payments') && maintained.entry.team?.project === 'Payments', `maintain: ${JSON.stringify(maintained.entry)}`)
const today = new Date().toISOString().slice(0, 10)
writeFileSync(join(ws, 'payments', 'concepts', 'refunds.md'), [
  '---', 'type: Concept', 'title: Refunds', 'description: How a card payment is refunded.',
  'status: draft', 'generated:', '  by: dsh/smoke', `  at: ${today}`, 'tags: []', '---', '',
  '# Refunds', '', 'Refunds go back to the original card. See [the lifecycle](/concepts/knowledge-lifecycle.md).', '',
].join('\n'))
const suggested = must(await api('/api/okf/team/changes', { query: { id: record.id } }), 'changes').suggested
check(suggested?.title === 'Add Refunds' && suggested.summary.startsWith('In the Payments wiki, adds 1 page.') && suggested.summary.includes('- Refunds — How a card payment is refunded. (`concepts/refunds.md`)'), `suggested PR text: ${JSON.stringify(suggested)}`)
let pr = must(await api('/api/okf/team/open-pr', { method: 'POST', body: { id: record.id } }), 'open-pr 1')
check(pulls[0]?.title === 'Add Refunds' && pulls[0].body.includes('- Refunds — How a card payment is refunded.'), `the suggestion is used when the dialog is left empty: ${pulls[0]?.title} ${pulls[0]?.body.slice(0, 300)}`)
check(pr.eligible === true && pr.pr?.number === 1 && pr.files.every(path => path.startsWith('payments/')), `pr 1: ${JSON.stringify(pr)}`)
check(pulls[0]?.labels.includes('wiki-auto-merge') && seen.some(line => line === 'POST /api/v3/repos/acme/hub/pulls'), `pr 1 on GHE: ${seen.join(' | ')}`)
const clone = join(work, 'ci')
git(work, 'clone', '-q', origin, clone)
git(clone, 'checkout', '-q', record.branch)
let ci = checker(clone, 'HEAD')
check(ci.status === 0 && ci.stdout.includes('project wiki: payments') && readFileSync(join(work, 'gh-output'), 'utf8').includes('wiki=payments'), `check-pr via registry: ${ci.status} ${ci.stdout} ${ci.stderr}`)

// ── A change to its published pages goes in the same PR and needs a person ──
writeFileSync(join(ws, 'published', 'Projects', 'Payments', 'Overview.md'), '# Overview\n\nRendered again by kb-publish, with refunds.\n')
writeFileSync(join(ws, 'published', 'Projects', 'Other.md'), '# not this project\n')
pr = must(await api('/api/okf/team/open-pr', { method: 'POST', body: { id: record.id } }), 'open-pr 2')
check(pr.eligible === false && pr.files.includes('published/Projects/Payments/Overview.md') && !pr.files.includes('published/Projects/Other.md') && pr.reasons.some(reason => reason.includes('published')), `pr 2: ${JSON.stringify(pr)}`)
check(pr.pr?.reused === true && !pulls[0].labels.includes('wiki-auto-merge'), 'the label comes off')
git(clone, 'fetch', '-q', 'origin')
ci = checker(clone, `origin/${record.branch}`)
check(ci.status === 1 && ci.stdout.includes('project wiki: payments') && ci.stdout.includes('published'), `check-pr published: ${ci.status} ${ci.stdout} ${ci.stderr}`)
let list = must(await api('/api/okf/team/pulls', { query: { refresh: '1' } }), 'pulls')
check(list.pulls.length === 1 && list.pulls[0].wikis.join() === 'payments' && list.pulls[0].eligible === false, `pulls: ${JSON.stringify(list.pulls)}`)

// ── Publish: render the bundle into published/Projects/ in the same workspace and PR ──
// A workbook and a diagram kept as-is under sources/, cited from the page.
mkdirSync(join(ws, 'payments', 'sources'), { recursive: true })
writeFileSync(join(ws, 'payments', 'sources', '2026-11-25-refund-rates.xlsx'), 'PK\x03\x04 workbook')
writeFileSync(join(ws, 'payments', 'sources', '2026-11-25-refund-flow.png'), 'png')
writeFileSync(join(ws, 'payments', 'concepts', 'refunds.md'), readFileSync(join(ws, 'payments', 'concepts', 'refunds.md'), 'utf8')
  .replace('tags: []\n', 'tags: []\nsources:\n  - resource: /sources/2026-11-25-refund-rates.xlsx\n    id: rates\n    title: Refund rates workbook, sheet Summary\n  - resource: https://example.com/refunds\n    id: web\n  - resource: ../../scripts/okf.js\n    id: code\n    title: okf.js\n')
  .replace('Refunds go back', '![flow](/sources/2026-11-25-refund-flow.png)\n\nRefunds go back'))
let published = must(await api('/api/okf/team/publish', { method: 'POST', body: { folder: 'payments' } }), 'publish')
const pub = join(ws, 'published', 'Projects')
check(published.created === false && published.record.id === record.id && published.dir === 'published/Projects/Payments' && published.pr?.pr?.number === 1 && published.pr.pr.reused === true && published.pr.eligible === false, `publish reuses the workspace and PR: ${JSON.stringify({ ...published, skipped: published.skipped.length })}`)
check(published.pr.files.includes('published/Projects/Payments.md') && published.pr.files.includes('published/Projects/Payments/Concepts/Refunds.md') && published.pr.files.includes('published/Projects/Payments/Concepts.md'), `published files: ${published.pr.files.filter(path => path.startsWith('published/')).join(', ')}`)
check(!existsSync(join(pub, 'Payments', 'Overview.md')) && existsSync(join(pub, 'Other.md')) && !published.pr.files.includes('published/Projects/Other.md'), 'regenerates only its own folder: a stale page goes, another project stays')
check(published.skipped.some(item => item.path.startsWith('sources/')) && !existsSync(join(pub, 'Payments', 'Sources')) && !existsSync(join(pub, 'Payments', 'Log.md')), `sources and log are not published: ${JSON.stringify(published.skipped)}`)
const refunds = readFileSync(join(pub, 'Payments', 'Concepts', 'Refunds.md'), 'utf8')
check(refunds.startsWith('# Refunds\n\n> **Unreviewed.** Written by dsh/smoke') && refunds.includes('[the lifecycle](/Projects/Payments/Concepts/The-Knowledge-Lifecycle)') && !refunds.includes('lifecycle: draft') && refunds.includes('https://github.com/acme/hub/blob/main/payments/concepts/refunds.md'.replace('github.com', 'github.acme.com')), `rendered page: ${refunds}`)
check(readFileSync(join(pub, 'Payments', 'Concepts', 'The-Knowledge-Lifecycle.md'), 'utf8').includes('> **Unreviewed.**'), 'the review state is on every page')
const hubBlob = 'https://github.acme.com/acme/hub/blob/main/payments'
check(refunds.includes(`\n## Sources\n\n- \`rates\` [Refund rates workbook, sheet Summary](${hubBlob}/sources/2026-11-25-refund-rates.xlsx)\n- \`web\` [web](https://example.com/refunds)\n- \`code\` okf.js\n`), `the sources become a list linking the workbook in the hub: ${refunds}`)
check(refunds.includes(`![flow](${hubBlob}/sources/2026-11-25-refund-flow.png?raw=true)`), `an embedded source image loads its raw bytes: ${refunds}`)
check(!published.pr.files.some(path => path.startsWith('published/') && /\.(xlsx|png)$/.test(path)), 'source files are not copied into the wiki')
const landing = readFileSync(join(pub, 'Payments.md'), 'utf8')
check(landing.startsWith('# Payments\n\nCard and wallet payments\n\nOwner: @alice · [Code repository](https://github.acme.com/pay/payments-service)') && landing.includes('[Concepts](/Projects/Payments/Concepts)') && !/\]\(\/concepts\//.test(landing), `landing page: ${landing.slice(0, 3000)}`)
git(clone, 'fetch', '-q', 'origin')
ci = checker(clone, `origin/${record.branch}`)
check(ci.status === 1 && ci.stdout.includes('project wiki: payments') && ci.stdout.includes('published/Projects/Payments.md'), `check-pr maps the landing page: ${ci.status} ${ci.stdout} ${ci.stderr}`)
published = must(await api('/api/okf/team/publish', { method: 'POST', body: { folder: 'payments' } }), 'publish again')
check(published.unchanged === true && published.pr === undefined, `publishing an unchanged bundle proposes nothing: ${JSON.stringify({ ...published, record: undefined })}`)

// ── Initialize from code: a read-only checkout in .code/, outside every pull request ──
// The one button: Sync from code on a wiki never synced reads the code through, as Initialize does.
const init = must(await api('/api/okf/team/sync', { method: 'POST', body: { folder: 'payments' } }), 'first sync')
const initCode = init.initialize?.checkouts[0]
check(init.sync?.fallback === true && init.sync.repos.length === 1 && init.sync.repos[0].to === initCode?.commit, `the first sync is a read-through: ${JSON.stringify(init.sync)}`)
check(init.record.id === record.id && initCode?.code === '.code/payments' && initCode.repo === 'https://github.acme.com/pay/payments-service' && /^[0-9a-f]{40}$/.test(initCode.commit), `initialize: ${JSON.stringify(init.initialize ?? init)}`)
check(existsSync(join(ws, '.code', 'payments', 'src', 'main.ts')) && /^\/\.code\/$/m.test(readFileSync(join(ws, '.git', 'info', 'exclude'), 'utf8')) && !git(ws, 'status', '--porcelain').includes('.code'), 'the code is checked out and ignored')
const prompt = init.initialize?.prompt ?? ''
check(prompt.startsWith('First read `payments/SCHEMA.md`') && prompt.includes('use the `okf-generate` skill') && prompt.includes("hub's AGENTS.md"), `the Initialize task names the skill and the rules: ${prompt.slice(0, 300)}`)
check(prompt.includes('`.code/payments/`') && prompt.includes('`payments/`') && prompt.includes('status: draft') && !prompt.includes('lifecycle') && prompt.includes('generated: { by: "dsh/smoke"') && prompt.includes('footnote') && prompt.includes(`https://github.acme.com/pay/payments-service/blob/${initCode?.commit ?? ''}/<path>`) && prompt.includes('Never edit anything under `.code/`'), `prompt: ${prompt}`)
const newestSync = text => /`code_commit:\s*([0-9a-f]{7,40})`/.exec(text)?.[1]
let paymentsLog = readFileSync(join(ws, 'payments', 'log.md'), 'utf8')
check(newestSync(paymentsLog) === initCode?.commit && paymentsLog.includes(`## ${today}\n* **Sync**: the wiki reflects https://github.acme.com/pay/payments-service at \`code_commit: ${initCode?.commit ?? '?'}\` (first read-through).`), `Initialize records the code commit in log.md: ${paymentsLog.slice(0, 400)}`)
check(!readFileSync(join(ws, 'payments', 'SCHEMA.md'), 'utf8').includes('code_commit'), 'SCHEMA.md stays out of it')
writeFileSync(join(ws, 'payments', 'concepts', 'overview.md'), [
  '---', 'type: Concept', 'title: Overview', 'description: What payments-service does.', 'status: draft', 'lifecycle: draft', 'tags: [core, needs-review]', 'updated: 2026-11-20',
  'sources:', `  - id: main`, `    resource: https://github.acme.com/pay/payments-service/blob/${initCode?.commit ?? ''}/src/main.ts`, '---', '', '# Overview', '', 'It pays.', '',
].join('\n'))
pr = must(await api('/api/okf/team/open-pr', { method: 'POST', body: { id: record.id } }), 'open-pr after initialize')
check(!pr.files.some(path => path.startsWith('.code/')) && !pr.notes.some(note => note.includes('.code')), `the checkout stays out of the pull request: ${pr.files.join(', ')} | ${pr.notes.join(' | ')}`)
answer: {
  const noRepo = await api('/api/okf/team/initialize', { method: 'POST', body: { folder: 'ledger' } })
  check(noRepo.status !== 200, `a project without a code repository is refused: ${JSON.stringify(noRepo.body)}`)
}

// ── Sync from code: Refresh notices new code commits; Sync diffs them and names the pages that cite them ──
const codeBefore = initCode?.commit ?? ''
// Land the round's content on main as a squash would (a new commit, not the
// branch itself), so the round stays open: a branch that is an ancestor of main
// counts as merged and closes the round.
const squashed = git(origin, 'commit-tree', `refs/heads/${record.branch}^{tree}`, '-p', 'refs/heads/main', '-m', 'Squash-merge the Initialize round')
git(origin, 'update-ref', 'refs/heads/main', squashed)
status = must(await api('/api/okf/team/refresh', { method: 'POST', body: {} }), 'refresh with code check')
check(status.maintains.some(item => item.id === record.id), `a squash-merged look-alike leaves the round open: ${JSON.stringify(status.maintains.map(item => item.id))}`)
let paymentsCode = status.wikis.find(wiki => wiki.folder === 'payments')?.code?.[0]
check(paymentsCode?.recorded === codeBefore && paymentsCode.head === codeBefore && paymentsCode.behind === undefined, `code in step: ${JSON.stringify(paymentsCode)}`)
const upToDate = must(await api('/api/okf/team/sync', { method: 'POST', body: { folder: 'payments' } }), 'sync up to date')
check(upToDate.upToDate === true && upToDate.repos[0]?.to === codeBefore, `nothing new to sync: ${JSON.stringify(upToDate)}`)
writeFileSync(join(codeSeed, 'src', 'main.ts'), 'export function pay(amount: number): void {}\n')
writeFileSync(join(codeSeed, 'src', 'refund.ts'), 'export function refund(): void {}\n')
git(codeSeed, 'add', '-A')
git(codeSeed, 'commit', '-qm', 'Pay an amount; add refunds')
git(codeSeed, 'push', '-q', codeOrigin, 'HEAD:main')
const codeAfter = git(codeSeed, 'rev-parse', 'HEAD')
status = must(await api('/api/okf/team/refresh', { method: 'POST', body: {} }), 'refresh after a code commit')
paymentsCode = status.wikis.find(wiki => wiki.folder === 'payments')?.code?.[0]
check(paymentsCode?.behind === true && paymentsCode.head === codeAfter && paymentsCode.recorded === codeBefore, `code updated: ${JSON.stringify(paymentsCode)}`)
check(status.wikis.find(wiki => wiki.folder === 'ledger')?.code === undefined, 'a project without a repository has no code state')
// A page an earlier Initialize wrote with a GitHub-shaped Azure DevOps link (a 404 there): Sync rewrites it.
const brokenAdo = 'https://dev.azure.com/acme/pay/_git/legacy/blob/0123456789abcdef0123456789abcdef01234567/app/main.py'
writeFileSync(join(ws, 'payments', 'concepts', 'legacy.md'), [
  '---', 'type: Concept', 'title: Legacy', 'description: The old service.', 'status: draft', 'tags: [core]', 'updated: 2026-11-20',
  'sources:', '  - id: legacy', `    resource: ${brokenAdo}`, '---', '', '# Legacy', '', `See [main.py](${brokenAdo}#L3-L9).`, '',
].join('\n'))
const synced = must(await api('/api/okf/team/sync', { method: 'POST', body: { folder: 'payments' } }), 'sync')
check(synced.record?.id === record.id && synced.sync?.repos[0]?.from === codeBefore && synced.sync.repos[0].to === codeAfter && synced.sync.files === 2 && synced.sync.pages === 1, `sync: ${JSON.stringify(synced.sync)}`)
const syncTask = synced.initialize?.prompt ?? ''
check(syncTask.startsWith('First read `payments/SCHEMA.md`') && syncTask.includes('use the `okf-generate` skill') && syncTask.includes('at: "<now as an RFC 3339 date-time>"'), `the sync task names the skill: ${syncTask.slice(0, 300)}`)
check(syncTask.includes('- concepts/overview.md: src/main.ts') && syncTask.includes('- modified: src/main.ts') && syncTask.includes('- added: src/refund.ts') && syncTask.includes('Pay an amount; add refunds') && syncTask.includes(`blob/${codeAfter}/<path>`), `sync task: ${syncTask}`)
paymentsLog = readFileSync(join(ws, 'payments', 'log.md'), 'utf8')
check(newestSync(paymentsLog) === codeAfter && paymentsLog.includes(`(was ${codeBefore.slice(0, 10)}).`) && existsSync(join(ws, '.code', 'payments', 'src', 'refund.ts')), 'the workspace log records the new commit and the workspace has the new code')
check(syncTask.includes(`log.md already has a **Sync** entry recording \`code_commit: ${codeAfter}\``), 'the task says the sync entry is already there')
const legacy = readFileSync(join(ws, 'payments', 'concepts', 'legacy.md'), 'utf8')
const fixedAdo = 'https://dev.azure.com/acme/pay/_git/legacy?path=/app/main.py&version=GC0123456789abcdef0123456789abcdef01234567'
check(!legacy.includes('/blob/') && legacy.includes(`resource: ${fixedAdo}\n`) && legacy.includes(`(${fixedAdo}&line=3&lineEnd=9&`), `Azure DevOps /blob/ links are rewritten: ${legacy}`)
check(readFileSync(join(ws, 'payments', 'concepts', 'overview.md'), 'utf8').includes(`https://github.acme.com/pay/payments-service/blob/${codeBefore}/src/main.ts`), 'GitHub links stay as they are')
check(paymentsLog.includes('* **Fix**: rewrote 2 Azure DevOps source links'), `the fix is logged: ${paymentsLog.slice(0, 600)}`)

// ── The model tools an automation task calls: sync, edit, open the pull request ──
const callTool = async (name, args, cwd) => {
  const tool = tools.get(name)
  if (tool === undefined) return { error: new Error(`no tool ${name}`) }
  try {
    const value = await tool.execute(args, { ...cwd === undefined ? {} : { agent: { id: 'scheduled', session: { header: { id: 'scheduled', cwd } } } }, signal: new AbortController().signal })
    return { value, text: tool.output.render(args, value).map(block => block.text).join('') }
  } catch (error) {
    return { error }
  }
}
check([...tools.keys()].join(',') === 'wiki_sync_from_code,wiki_open_pr,wiki_pr_draft', `tools: ${[...tools.keys()].join(',')}`)
let toolCall = await callTool('wiki_sync_from_code', { folder: 'nope' })
check(toolCall.error?.message.includes('Project wikis: payments'), `an unknown wiki is refused with the choices: ${toolCall.error?.message}`)
toolCall = await callTool('wiki_sync_from_code', {}, join(ws, 'payments'))
check(toolCall.value?.status === 'up-to-date' && toolCall.value.folder === 'payments' && toolCall.value.repos[0]?.to === codeAfter && toolCall.text.includes('Nothing to do'), `tool: nothing new: ${JSON.stringify(toolCall.value ?? toolCall.error?.message)}`)
writeFileSync(join(codeSeed, 'src', 'main.ts'), 'export function pay(amount: number, currency: string): void {}\n')
git(codeSeed, 'commit', '-qam', 'Pay in a currency')
git(codeSeed, 'push', '-q', codeOrigin, 'HEAD:main')
const codeThird = git(codeSeed, 'rev-parse', 'HEAD')
// A wiki synced before the log entry existed keeps code_commit in SCHEMA.md: it is still the baseline, and is dropped once.
writeFileSync(join(ws, 'payments', 'log.md'), readFileSync(join(ws, 'payments', 'log.md'), 'utf8').split('\n').filter(line => !line.includes('**Sync**')).join('\n'))
const legacySchema = readFileSync(join(ws, 'payments', 'SCHEMA.md'), 'utf8').replace(/^---\n/, `---\ncode_commit: ${codeAfter}\ncode_synced: 2026-11-20\n`)
writeFileSync(join(ws, 'payments', 'SCHEMA.md'), legacySchema)
toolCall = await callTool('wiki_sync_from_code', {}, ws)
check(toolCall.value?.status === 'task' && toolCall.value.folder === 'payments' && toolCall.value.workspace === ws && toolCall.value.repos[0]?.from === codeAfter && toolCall.value.repos[0].to === codeThird && toolCall.value.files === 1 && toolCall.value.pages === 1 && toolCall.value.readThrough === false, `tool: sync task: ${JSON.stringify(toolCall.value ?? toolCall.error?.message)}`)
check(toolCall.value?.task.includes('- modified: src/main.ts') && toolCall.text.includes('Pay in a currency') && toolCall.text.includes('call wiki_open_pr with folder "payments"'), `tool: the task text: ${toolCall.text}`)
writeFileSync(join(ws, 'payments', 'concepts', 'overview.md'), readFileSync(join(ws, 'payments', 'concepts', 'overview.md'), 'utf8') + 'It pays in a currency.\n')
const pullsBefore = pulls.length
toolCall = await callTool('wiki_open_pr', { summary: 'Payments now take a currency.' }, ws)
check(toolCall.value?.status === 'opened' && toolCall.value.reused === true && toolCall.value.files.includes('payments/concepts/overview.md') && toolCall.text.startsWith('Updated pull request #'), `tool: open pr: ${JSON.stringify(toolCall.value ?? toolCall.error?.message)}`)
check(newestSync(readFileSync(join(ws, 'payments', 'log.md'), 'utf8')) === codeThird && !readFileSync(join(ws, 'payments', 'SCHEMA.md'), 'utf8').includes('code_'), 'the pull request records the synced commit in log.md and drops the old SCHEMA.md keys')
check(git(ws, 'show', '--stat', '--format=', 'HEAD').includes('payments/log.md'), 'log.md is in the pushed commit')
toolCall = await callTool('wiki_open_pr', {}, ws)
check(toolCall.value?.status === 'opened' && toolCall.value.reused === true && pulls.length === pullsBefore, `tool: calling it again updates the same pull request: ${JSON.stringify(toolCall.value ?? toolCall.error?.message)}`)
toolCall = await callTool('wiki_open_pr', { folder: 'payments', extra: 'x' })
check(toolCall.error?.message.includes('Unknown argument "extra"'), `tool: unknown arguments are refused: ${toolCall.error?.message}`)

// ── The session's agent writes the pull request title and summary (wiki_pr_draft) ──
{
  const overview = join(ws, 'payments', 'concepts', 'overview.md')
  const roundId = must(await api('/api/okf/team'), 'status for the draft').maintains.find(item => item.wiki === 'payments')?.id
  toolCall = await callTool('wiki_pr_draft', { title: 'Only a title' }, ws)
  check(toolCall.error?.message.includes('Give both'), `draft: a title alone is refused: ${toolCall.error?.message}`)
  writeFileSync(overview, `${readFileSync(overview, 'utf8')}Refunds go back in the payment's currency.\n`)
  const agentSummary = 'The overview now says refunds go back in the currency the payment was made in.'
  toolCall = await callTool('wiki_pr_draft', { title: 'Payments: refunds keep the currency', summary: agentSummary }, ws)
  check(toolCall.value?.status === 'saved' && toolCall.value.folder === 'payments' && toolCall.value.files >= 1 && typeof toolCall.value.pr === 'number' && toolCall.text.includes(`pull request #${String(toolCall.value.pr)}`), `draft: saved: ${JSON.stringify(toolCall.value ?? toolCall.error?.message)}`)
  let changed = must(await api('/api/okf/team/changes', { query: { id: roundId } }), 'changes with a draft')
  check(changed.drafted?.title === 'Payments: refunds keep the currency' && changed.drafted.summary === agentSummary && changed.drafted.stale === undefined && changed.suggested !== undefined, `draft: the dialog gets it, fresh, beside the built one: ${JSON.stringify(changed.drafted)}`)
  writeFileSync(overview, `${readFileSync(overview, 'utf8')}Partial refunds are allowed.\n`)
  changed = must(await api('/api/okf/team/changes', { query: { id: roundId } }), 'changes after a later edit')
  check(changed.drafted?.stale === true, `draft: a later page edit makes it out of date: ${JSON.stringify(changed.drafted)}`)
  // An out-of-date summary is not used by Open pull request without text.
  const staleOpen = await callTool('wiki_open_pr', {}, ws)
  const stalePull = pulls.find(pull => pull.number === staleOpen.value?.number)
  check(staleOpen.value?.status === 'opened' && !stalePull?.body.includes(agentSummary), `draft: an out-of-date one is not used: ${stalePull?.body.slice(0, 300)}`)
  writeFileSync(overview, `${readFileSync(overview, 'utf8')}Refunds take up to five days.\n`)
  const fresher = 'The overview now covers refund currency, partial refunds and how long a refund takes.'
  toolCall = await callTool('wiki_pr_draft', { title: 'Payments: how refunds work', summary: fresher }, ws)
  check(toolCall.value?.status === 'saved', 'draft: written again after the edits')
  const opened = await callTool('wiki_open_pr', {}, ws)
  const pull = pulls.find(item => item.number === opened.value?.number)
  check(opened.value?.status === 'opened' && pull?.body.includes(fresher), `draft: Open pull request without text uses the agent's summary: ${pull?.body.slice(0, 300)}`)
  changed = must(await api('/api/okf/team/changes', { query: { id: roundId } }), 'changes after the pull request')
  check(changed.drafted?.summary === fresher && changed.drafted.stale === undefined, `draft: still current after the toolchain touched the pages: ${JSON.stringify(changed.drafted)}`)

  // ── The dialog asks the session's agent, then fills in what it writes ──
  const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
  let factory
  globalThis.window = { __ModuleLoader__: { load: (registration) => { factory = registration.factory } }, setInterval, clearInterval, setTimeout, clearTimeout, addEventListener: () => {}, removeEventListener: () => {} }
  new Function('window', source)(globalThis.window)
  const table = { react: React, 'react/jsx-runtime': await import('react/jsx-runtime') }
  const client = factory((specifier) => {
    const value = table[specifier]
    if (value === undefined) throw new Error(`module table cannot answer ${specifier}`)
    return value
  })
  // Document-relative calls (the client's) go to the routes; the Host's own calls (the fake GitHub) go out as before.
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith('api/')) return realFetch(input, init)
    const url = new URL(String(input), 'http://127.0.0.1:3080/')
    const route = routes.get(url.pathname)
    if (route === undefined) return new Response('not found', { status: 404 })
    return route.fetch(new Request(url, { method: init?.method ?? 'GET', ...init?.body === undefined ? {} : { body: init.body, headers: init.headers } }))
  }
  const registered = []
  let dictionaries
  const slots = { inject: (_name, contribute) => contribute(), register: (options, component) => { registered.push({ options, component }); return () => {} } }
  client.apply({
    effect: (callback) => { callback(); return () => {} },
    inject: () => {},
    locale: { register: (_ns, dict) => { dictionaries = dict; return () => {} }, getLocale: () => ({ active: 'en' }), bind: () => (k) => k },
    slots,
  })
  const t = (k, params = {}) => String(dictionaries.en[k] ?? k).replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''))
  const button = registered.find(item => item.options.name === 'conversation.session.header.utilities' && item.options.id === 'okf-team-pr')
  const overlay = registered.find(item => item.options.name === 'shell.overlay' && item.options.id === 'okf-team-pr')
  const store = button.options.inject('s-pay').store
  const entryId = must(await api('/api/okf/library'), 'library for the dialog')
  const payEntry = (Array.isArray(entryId) ? entryId : entryId.entries ?? []).find(item => item.team?.maintainId === roundId)
  must(await api('/api/okf/session', { method: 'POST', body: { sessionId: 's-pay', bundleId: payEntry?.id } }), 'select the round in a session')
  await store.refreshLibrary()
  await store.loadSelection('s-pay')
  await store.loadTeam()
  const sent = []
  let typed = ''
  const inputActions = { setDraft: (text) => { sent.push(['draft', text]) }, submit: () => { sent.push(['submit']) } }
  const useInput = (select) => select({ draft: typed })
  const settle = async (ms = 50) => { await TestRenderer.act(async () => { await new Promise((done) => { setTimeout(done, ms) }) }) }
  const view = () => React.createElement(React.Fragment, null,
    React.createElement(button.component, { store, sessionId: 's-pay', t, inputActions, useInput }),
    React.createElement(overlay.component, { store, t }))
  let renderer
  await TestRenderer.act(async () => { renderer = TestRenderer.create(view()) })
  await settle()
  check(store.agentAsker(roundId) !== undefined, 'the session registers its agent for the dialog')
  TestRenderer.act(() => { store.openPrDialog(roundId) })
  // The changes are read with git, which can take a while on a slow machine.
  for (let tries = 0; tries < 100 && store.getSnapshot().team.changes[roundId]?.data === undefined; tries += 1) await settle(100)
  await settle()
  const textOf = (node) => (node.children ?? []).map(child => (typeof child === 'string' ? child : textOf(child))).join('')
  const all = () => textOf({ children: [renderer.toJSON()].flat().filter(Boolean) })
  const summaryBox = () => renderer.root.find(node => node.type === 'textarea' && node.props.id === 'okf-pr-summary')
  check(summaryBox().props.value === fresher && all().includes('Written by the agent at'), `dialog: prefilled with the agent's summary: ${summaryBox().props.value} | ${all().slice(0, 400)}`)
  const buttonNamed = (label) => renderer.root.find(node => node.type === 'button' && textOf(node) === label)
  // Unsent text in the session's message box is left alone.
  typed = 'half a question'
  TestRenderer.act(() => { renderer.update(view()) })
  await TestRenderer.act(async () => { buttonNamed('Ask the agent again').props.onClick() })
  check(sent.length === 0 && all().includes('has text you have not sent'), `dialog: a busy message box is not overwritten: ${JSON.stringify(sent)}`)
  typed = ''
  TestRenderer.act(() => { renderer.update(view()) })
  await TestRenderer.act(async () => { buttonNamed('Ask the agent again').props.onClick() })
  check(sent.length === 2 && sent[0][0] === 'draft' && sent[0][1].includes('wiki_pr_draft') && sent[0][1].includes('Payments') && sent[0][1].includes('payments/') && sent[1][0] === 'submit', `dialog: the prompt goes to the session's agent: ${JSON.stringify(sent)}`)
  check(all().includes('Waiting for the agent'), 'dialog: it waits for the agent')
  await new Promise((done) => { setTimeout(done, 20) })
  const written = 'Refunds: the overview now explains currency, partial refunds and timing.'
  toolCall = await callTool('wiki_pr_draft', { title: 'Payments: refunds explained', summary: written }, ws)
  check(toolCall.value?.status === 'saved', 'dialog: the agent answers with the tool')
  await settle(3600)
  check(summaryBox().props.value === written && all().includes("Filled in the agent's title and summary") && !all().includes('Waiting for the agent'), `dialog: the agent's summary fills in: ${summaryBox().props.value}`)
  await TestRenderer.act(async () => { buttonNamed('Use the built one instead').props.onClick() })
  check(summaryBox().props.value === changed.suggested?.summary || summaryBox().props.value.startsWith('In the Payments wiki'), `dialog: back to the built summary: ${summaryBox().props.value.slice(0, 200)}`)
  check(all().includes("Built from the changed pages' titles"), 'dialog: it says where the text came from')
  TestRenderer.act(() => { renderer.unmount() })
  check(store.agentAsker(roundId) === undefined, 'the session unregisters its agent when it goes away')

  // ── The Wiki Workbench page: one table of projects, then one project ──
  const panel = registered.find(item => item.options.name === 'main')
  await store.loadPulls(true)
  await TestRenderer.act(async () => { renderer = TestRenderer.create(React.createElement(panel.component, { store, t })) })
  await settle()
  const tableRow = (name) => renderer.root.findAllByType('tr').find(node => textOf(node).startsWith(name))
  const press = async (label) => { await TestRenderer.act(async () => { buttonNamed(label).props.onClick() }); await settle() }
  const wikis = store.getSnapshot().team.status.data.wikis
  const paymentsWiki = wikis.find(wiki => wiki.folder === 'payments')
  const roundPull = store.getSnapshot().team.pulls.data.pulls.find(item => item.maintainId === roundId)
  check(renderer.root.findAllByType('tr').length === wikis.length + 1, `workbench: a row per project: ${all().slice(0, 400)}`)
  check(textOf(tableRow('Payments')).includes(`${paymentsWiki.stats.reviewed} of ${paymentsWiki.stats.pages}`) && textOf(tableRow('Payments')).includes(`#${roundPull.number} `), `workbench: reviewed pages and the pull request: ${textOf(tableRow('Payments'))}`)
  check(textOf(tableRow('Ledger')).includes('No folder yet') && textOf(tableRow('Ledger')).includes('No repository'), `workbench: a registered project without a folder: ${textOf(tableRow('Ledger'))}`)
  await TestRenderer.act(async () => { renderer.root.find(node => node.type === 'input' && node.props.type === 'search').props.onChange({ target: { value: '@bob' } }) })
  check(tableRow('Payments') === undefined && tableRow('Ledger') !== undefined, 'workbench: find a project by its owner')
  await press('Ledger')
  check(all().includes('No folder yet') && !all().includes('Pages 0') && buttonNamed('Edit wiki').props.disabled === true, `workbench: a project without a folder cannot be edited: ${all()}`)
  await press('All projects')
  await press('Payments')
  for (let tries = 0; tries < 100 && store.getSnapshot().team.wikis.payments?.data === undefined; tries += 1) await settle(100)
  const waitingPages = store.getSnapshot().team.wikis.payments.data.pages.filter(page => page.review === 'unreviewed' || page.overdue)
  check(all().includes('To do') && all().includes(`Pages that need review: ${waitingPages.length}`) && all().includes('Changes in progress') && all().includes(`PR #${roundPull.number}`), `workbench: what to do next and the open round: ${all()}`)
  check(buttonNamed('Continue editing').props.disabled !== true, 'workbench: the open round is continued')
  await press('Review pages')
  const boxes = () => renderer.root.findAll(node => node.type === 'input' && node.props.type === 'checkbox')
  check(boxes().length === waitingPages.length + (waitingPages.length > 1 ? 1 : 0) && buttonNamed('Mark reviewed').props.disabled === true, `workbench: a checkbox per waiting page: ${boxes().length} of ${waitingPages.length}`)
  await TestRenderer.act(async () => { boxes().at(-1).props.onChange() })
  check(buttonNamed('Mark 1 reviewed').props.disabled !== true, 'workbench: a picked page can be marked')
  await TestRenderer.act(async () => { renderer.root.find(node => node.type === 'input' && node.props.type === 'search').props.onChange({ target: { value: 'no such page' } }) })
  check(buttonNamed('Mark reviewed').props.disabled === true, 'workbench: a picked page the filter hides is not marked')
  await press(`Pull requests ${store.getSnapshot().team.pulls.data.pulls.filter(item => item.wikis.includes('payments')).length}`)
  check(all().includes(roundPull.title) && all().includes('Review on GitHub') && buttonNamed('Open session') !== undefined, `workbench: the pull requests: ${all()}`)
  await press('Settings')
  check(['Manage repositories', 'Sync from code', 'Publish', 'Copy'].every(label => buttonNamed(label).props.disabled !== true) && all().includes('Discard changes') === (store.getSnapshot().team.status.data.allowDiscard === true), `workbench: the settings, Discard only with team.allowDelete: ${all()}`)
  TestRenderer.act(() => { renderer.unmount() })
  await TestRenderer.act(async () => { renderer = TestRenderer.create(React.createElement(panel.component, { store, t })) })
  check(buttonNamed('All projects') !== undefined, 'workbench: coming back lands on the same project')
  await press('All projects')
  check(renderer.root.findAllByType('table').length === 1, 'workbench: back to the table')
  TestRenderer.act(() => { renderer.unmount() })
  delete globalThis.window
  globalThis.fetch = realFetch
}

// ── Mark reviewed: stamps the person behind the token and needs a person to merge ──
answer: {
  const bad = await api('/api/okf/team/review', { method: 'POST', body: { folder: 'payments', paths: ['../AGENTS.md'] } })
  check(bad.status === 400 || bad.status === 422, `a path outside the wiki is refused: ${JSON.stringify(bad.body)}`)
}
const reviewed = must(await api('/api/okf/team/review', { method: 'POST', body: { folder: 'payments', paths: ['concepts/overview.md', 'concepts/missing.md'] } }), 'mark reviewed')
const overviewText = readFileSync(join(ws, 'payments', 'concepts', 'overview.md'), 'utf8')
check(reviewed.reviewer === 'alice-gh' && reviewed.marked.length === 1 && reviewed.skipped.length === 1 && reviewed.record.id === record.id, `review: ${JSON.stringify({ ...reviewed, entry: undefined })}`)
check(/verified:\n {2}- by: "human:alice-gh"\n {4}at: "\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"/.test(overviewText) && !/^(lifecycle|created|updated):/m.test(overviewText) && overviewText.includes('tags: [core]\n') && overviewText.includes('status: stable') && /stale_after: "\d{4}-\d{2}-\d{2}"/.test(overviewText), `marked page: ${overviewText}`)
check(reviewed.pr?.pr !== undefined && reviewed.pr.eligible === false && !reviewed.pr.stamped.includes('concepts/overview.md'), `the review PR needs a person and is not reset: ${JSON.stringify(reviewed.pr ?? reviewed.prError)}`)
const preview = must(await api('/api/okf/team/attach', { method: 'POST', body: { folder: 'payments' } }), 'attach payments')
check(preview.entry.id === 'team-main-payments' && preview.entry.teamWiki === 'payments' && preview.entry.id !== record.entryId, `preview entry stays apart from the workspace entry: ${JSON.stringify(preview.entry)}`)

// ── New project wiki: a bundle at the root plus a registry row, one PR ──
const created = await createWiki({ name: 'Settlement', template: 'copy:payments', repos: ['https://github.acme.com/pay/settlement'], owner: '@carol', summary: 'Daily settlement | batches', initialize: true }, 'create')
check(created.initialize === undefined && typeof created.initializeError === 'string', `an unreachable code repository does not stop New project wiki: ${created.initializeError}`)
const nws = created.workspace
check(created.record.wiki === 'settlement' && created.entry.root === join(nws, 'settlement'), `create: ${JSON.stringify(created.record)}`)
check(created.prError === undefined && created.pr?.files.includes('AGENTS.md') && created.pr.files.includes('settlement/SCHEMA.md') && created.pr.eligible === false && created.pr.reasons.some(reason => reason.includes('AGENTS.md')), `setup PR: ${JSON.stringify(created.pr ?? created.prError)}`)
const agents = readFileSync(join(nws, 'AGENTS.md'), 'utf8')
check(agents.includes('| Settlement | https://github.acme.com/pay/settlement | Daily settlement \\| batches | @carol | `settlement/` |') && agents.indexOf('| Settlement') < agents.indexOf('## Rules'), `registry row: ${agents}`)
check(git(nws, 'status', '--porcelain') === '', 'nothing left uncommitted')
answer: {
  const again = await api('/api/okf/team/create', { method: 'POST', body: { name: 'ledger' } })
  check(again.status === 409, `a registered name is refused: ${JSON.stringify(again.body)}`)
}
git(clone, 'fetch', '-q', 'origin')
ci = checker(clone, `origin/${created.record.branch}`)
check(ci.status === 1 && ci.stdout.includes('project wiki: settlement') && ci.stdout.includes('AGENTS.md'), `check-pr new project: ${ci.status} ${ci.stdout} ${ci.stderr}`)

// New project wiki from a local knowledge base: the bundle is moved in whole, migrated, and the local folder stays as it is.
{
  const localKb = join(work, 'local-kb')
  mkdirSync(localKb, { recursive: true })
  const added = must(await api('/api/okf/add-local', { method: 'POST', body: { path: localKb, name: 'My Notes', initialize: true } }), 'a local knowledge base')
  const kbRoot = added.entry.root
  writeFileSync(join(kbRoot, 'retries.md'), ['---', 'type: Concept', 'title: Retries', 'description: How failed payouts are retried.', 'status: stable', 'lifecycle: active', `updated: ${today}`, 'stale_after: 2099-01-01', 'tags: []', '---', '', '# Retries', '', 'Three tries, then a person looks.', ''].join('\n'))
  mkdirSync(join(kbRoot, 'scripts'), { recursive: true })
  writeFileSync(join(kbRoot, 'scripts', 'okf.js'), '// a tool, not a page\n')
  const notImportable = await api('/api/okf/team/create', { method: 'POST', body: { name: 'Nope', template: 'import:no-such-entry' } })
  check(notImportable.status === 404, `an unknown Library entry is refused: ${JSON.stringify(notImportable.body)}`)
  const teamEntry = (must(await api('/api/okf/library'), 'library').entries ?? []).find(entry => entry.team !== undefined)
  if (teamEntry !== undefined) {
    const refused = await api('/api/okf/team/create', { method: 'POST', body: { name: 'Nope', template: `import:${teamEntry.id}` } })
    check(refused.status === 409, `a Team Wiki workspace entry is not importable: ${JSON.stringify(refused.body)}`)
  }
  const moved = must(await api('/api/okf/team/create', { method: 'POST', body: { name: 'Payouts', template: `import:${added.entry.id}`, repo: 'https://github.acme.com/pay/payouts', owner: '@dave' } }), 'import a local knowledge base')
  const target = join(moved.workspace, 'payouts')
  // The two errors: retries.md is stable with no review, and has no sources. The prompt says what to do about both.
  check(moved.imported?.name === 'My Notes' && moved.imported.files >= 3 && moved.imported.migrated >= 1 && moved.imported.errors === 2, `import summary: ${JSON.stringify(moved.imported)}`)
  check(existsSync(join(target, 'retries.md')) && !existsSync(join(target, 'scripts')) && !existsSync(join(target, 'AGENTS.md')), 'pages move in; tools and the local AGENTS.md do not')
  const page = readFileSync(join(target, 'retries.md'), 'utf8')
  check(!page.includes('lifecycle:') && page.includes('status: stable'), `migrate folds the legacy key: ${page}`)
  const schema = readFileSync(join(target, 'SCHEMA.md'), 'utf8')
  check(schema.includes('wiki_name: "Payouts"') && !/^(created|updated):/m.test(schema.split('\n---')[0]), `SCHEMA.md names the wiki: ${schema.slice(0, 400)}`)
  check(readFileSync(join(target, 'log.md'), 'utf8').includes('**Import**: Moved in from the local knowledge base My Notes'), 'the import is logged')
  check(readFileSync(join(target, 'index.md'), 'utf8').includes('retries.md'), 'index.md lists the moved pages')
  const hubAgents = readFileSync(join(moved.workspace, 'AGENTS.md'), 'utf8')
  check(hubAgents.includes('| Payouts | https://github.acme.com/pay/payouts |') && hubAgents.includes('`payouts/`'), `registry row for the moved wiki: ${hubAgents}`)
  check(moved.setup?.prompt.includes('moved in from the local knowledge base "My Notes"') && moved.setup.prompt.includes('lint --bundle payouts') && moved.setup.prompt.includes('becomes a draft'), `import prompt: ${moved.setup?.prompt}`)
  check(existsSync(join(kbRoot, 'retries.md')) && readFileSync(join(kbRoot, 'retries.md'), 'utf8').includes('lifecycle: active'), 'the local folder is left as it is')
  must(await api('/api/okf/team/discard', { method: 'POST', body: { folder: 'payouts', force: true } }), 'discard the import round')
}

// A setup pull request that failed to open (say, no token yet) can be opened later from its card.
failPulls = true
const shadow = await createWiki({ name: 'Shadow' }, 'create without a pull request')
check(shadow.pr === undefined && typeof shadow.prError === 'string', `the setup PR failed: ${JSON.stringify(shadow.prError)}`)
status = must(await api('/api/okf/team'), 'status with a pending wiki')
check(status.maintains.some(item => item.id === shadow.record.id && item.pr === undefined) && !status.wikis.some(wiki => wiki.folder === 'shadow'), 'the new wiki waits without a pull request')
const reopened = must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'shadow' } }), 'open the pending workspace')
check(reopened.record.id === shadow.record.id && reopened.created === false, 'Open workspace on a pending wiki reuses its workspace')
const shadowPr = must(await api('/api/okf/team/open-pr', { method: 'POST', body: { id: shadow.record.id } }), 'open the missing setup PR')
check(shadowPr.pr?.number !== undefined && shadowPr.files.includes('shadow/SCHEMA.md') && shadowPr.files.includes('AGENTS.md'), `setup PR opened later: ${JSON.stringify(shadowPr)}`)
// Discard local round (testing): unsaved work asks first; then the pull request is closed, the branch and the folder are gone, and so is the pending wiki.
writeFileSync(join(shadow.workspace, 'shadow', 'scratch.md'), 'scratch\n')
let discarded = await api('/api/okf/team/discard', { method: 'POST', body: { folder: 'shadow' } })
check(discarded.status === 409 && discarded.body.error.code === 'unsaved' && existsSync(shadow.workspace), `discard with unsaved work asks first: ${JSON.stringify(discarded.body)}`)
discarded = must(await api('/api/okf/team/discard', { method: 'POST', body: { folder: 'shadow', force: true } }), 'discard')
check(discarded.pr === shadowPr.pr?.number && discarded.prClosed && discarded.branchDeleted && discarded.folderRemoved && discarded.notes.length === 0 && !existsSync(shadow.workspace) && pulls[(shadowPr.pr?.number ?? 1) - 1].state === 'closed' && git(origin, 'branch', '--list', shadow.record.branch).trim() === '', `discard closes the pull request and removes the branch and folder: ${JSON.stringify(discarded)}`)
status = must(await api('/api/okf/team'), 'status after discard')
check(status.allowDiscard === true && !status.maintains.some(record => record.wiki === 'shadow') && !status.wikis.some(wiki => wiki.folder === 'shadow'), `the discarded wiki is gone from the page: ${JSON.stringify(status.maintains.map(record => record.wiki))}`)
check((await api('/api/okf/team/discard', { method: 'POST', body: { folder: 'shadow' } })).status === 404, 'nothing left to discard answers 404')

// With the bundled okf-generate skill, New project wiki lays the bundle out and prefills /okf-generate to fill in the schema.
{
  const skillRoutes = new Map()
  host.apply({
    connection: { fetch: { register: (route) => { skillRoutes.set(route.path, route); return async () => {} } } },
    inject: (_deps, callback) => { callback({ systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} }, skills: { registerProvider: () => () => {} } }) },
  }, { libraryDir, skillDirs: [join(work, 'no-skills')], team: { githubHost: 'github.acme.com', githubApi, agentActor: 'dsh/smoke' } })
  const response = await skillRoutes.get('/api/okf/team/create').fetch(new Request('http://127.0.0.1:3080/api/okf/team/create', { method: 'POST', body: JSON.stringify({ name: 'Ledger Two', template: 'copy:payments' }), headers: { 'content-type': 'application/json' } }))
  const made = await response.json()
  const folder = join(made.workspace ?? work, 'ledger-two')
  check(response.status === 200 && made.pr === undefined && made.setup?.skill === 'okf-generate' && made.setup.prompt.startsWith('/okf-generate ') && made.setup.prompt.includes('`ledger-two/`') && made.setup.prompt.includes('copied from `payments/`') && made.setup.prompt.includes('do not run init again') && !made.setup.prompt.includes('Use the official'), `okf-generate fills in New project wiki: ${JSON.stringify(made.setup ?? made)}`)
  check(['SCHEMA.md', 'index.md', 'log.md'].every(name => readdirSync(folder).includes(name)) && readFileSync(join(made.workspace, 'AGENTS.md'), 'utf8').includes('| Ledger Two |'), `the bundle is laid out and the registry row written: ${readdirSync(folder).join(',')}`)
  check(/^wiki_name: "Ledger Two"$/m.test(readFileSync(join(folder, 'SCHEMA.md'), 'utf8')) && /^okf_version: "0.3"$/m.test(readFileSync(join(folder, 'index.md'), 'utf8')) && /^title: "Ledger Two"$/m.test(readFileSync(join(folder, 'index.md'), 'utf8')), 'SCHEMA.md names the wiki; index.md declares OKF 0.3 and the bundle title')
}

// After merge the registry lists it with its columns.
git(origin, 'update-ref', 'refs/heads/main', `refs/heads/${created.record.branch}`)
status = must(await api('/api/okf/team/refresh', { method: 'POST', body: {} }), 'refresh')
const settlement = status.wikis.find(wiki => wiki.folder === 'settlement')
check(settlement?.name === 'Settlement' && settlement.owner === '@carol' && settlement.summary === 'Daily settlement | batches' && settlement.published === undefined, `after merge: ${JSON.stringify(status.wikis)}`)
// With two project wikis, the tools need a folder or a workspace to tell them apart.
toolCall = await callTool('wiki_open_pr', {})
check(toolCall.error?.message.includes('Name the project wiki') && toolCall.error.message.includes('settlement'), `tool: ambiguous without a workspace: ${JSON.stringify(toolCall.value ?? toolCall.error?.message)}`)
toolCall = await callTool('wiki_open_pr', {}, ws)
check(toolCall.value?.folder === 'payments', `tool: the session's workspace names the wiki: ${JSON.stringify(toolCall.value ?? toolCall.error?.message)}`)

// ── An empty repository: connect, then Set up the hub ──
git(work, 'init', '-q', '--bare', emptyOrigin)
const EMPTY_URL = 'https://github.acme.com/acme/empty'
process.env.GIT_CONFIG_COUNT = '4'
process.env.GIT_CONFIG_KEY_3 = `url.${pathToFileURL(emptyOrigin).href}.insteadOf`
process.env.GIT_CONFIG_VALUE_3 = EMPTY_URL
status = must(await api('/api/okf/team/connect', { method: 'POST', body: { url: EMPTY_URL, ref: 'main' } }), 'connect empty')
check(status.empty === true && status.commit === undefined && status.wikis.length === 0 && status.baseBranch === 'main', `an empty repository connects: ${JSON.stringify(status)}`)
status = must(await api('/api/okf/team/refresh', { method: 'POST', body: {} }), 'refresh empty')
check(status.empty === true, 'refresh keeps it empty')
status = must(await api('/api/okf/team/setup', { method: 'POST', body: {} }), 'setup')
check(status.empty === undefined && /^[0-9a-f]{40}$/.test(status.commit ?? '') && status.wikis.length === 0, `set up: ${JSON.stringify(status)}`)
const tree = git(emptyOrigin, 'ls-tree', '-r', '--name-only', 'main').split('\n')
check(['AGENTS.md', 'README.md', 'scripts/okf.js', 'skills/okf-generate/SKILL.md', 'skills/okf-generate/references/templates.md', 'skills/wiki-sync-from-code/SKILL.md', 'skills/wiki-new-project/SKILL.md', 'skills/wiki-review/SKILL.md', 'skills/LICENSE.md', 'published/Projects/.gitkeep', '.github/wiki/check-pr.js', '.github/wiki/workflows/wiki-lint.yml', '.github/wiki/workflows/wiki-auto-merge.yml', '.github/wiki/workflows/wiki-auto-complete-ado.yml', '.github/wiki/workflows/wiki-publish-to-ado.yml'].every(path => tree.includes(path)) && !tree.some(path => path.startsWith('skills/okf-consume/') || path.endsWith('.py')), `hub skeleton: ${tree.join(', ')}`)
answer: {
  const again = await api('/api/okf/team/setup', { method: 'POST', body: {} })
  check(again.status === 409 && again.body.error.code === 'not-empty', `a second setup is refused: ${JSON.stringify(again.body)}`)
}
const first = await createWiki({ name: 'Payments', owner: '@alice' }, 'create in new hub')
const firstAgents = readFileSync(join(first.workspace, 'AGENTS.md'), 'utf8')
check(first.record.wiki === 'payments' && /\|---\|---\|---\|---\|---\|\n\| Payments \| — \| — \| @alice \| `payments\/` \|/.test(firstAgents) && first.pr?.files.includes('payments/index.md'), `first project in the new hub: ${first.prError ?? ''} ${firstAgents.slice(-300)}`)

// Merged on GitHub: the next pull-request check moves main/ and the new wiki leaves "not merged".
check(first.pr?.pr?.number !== undefined, 'the first project opened a pull request')
for (const pull of pulls) if (pull.number !== first.pr?.pr?.number) pull.state = 'closed'
git(emptyOrigin, 'update-ref', 'refs/heads/main', `refs/heads/${first.record.branch}`)
Object.assign(pulls[(first.pr?.pr?.number ?? 1) - 1], { state: 'closed', merged: true })
const afterMerge = must(await api('/api/okf/team/pulls', { query: { refresh: '1' } }), 'pulls after merge')
check(afterMerge.statusChanged === true, `a merge is reported: ${JSON.stringify(afterMerge)}`)
status = must(await api('/api/okf/team'), 'status after merge')
check(status.wikis.some(wiki => wiki.folder === 'payments') && !status.maintains.some(record => record.id === first.record.id) && status.commit === git(emptyOrigin, 'rev-parse', 'main'), `the merged wiki is listed: ${JSON.stringify(status)}`)
const cached = must(await api('/api/okf/team/pulls'), 'cached pulls')
check(cached.statusChanged === undefined, 'a cached answer does not report the merge again')
check(status.finished?.some(record => record.id === first.record.id && record.closed === 'merged') === true, `the merged round is listed as finished: ${JSON.stringify(status.finished)}`)
{
  const done = must(await api('/api/okf/team/changes', { query: { id: first.record.id } }), 'changes after merge')
  check(done.record.closed === 'merged' && done.files.length === 0, `a merged round has nothing left to open: ${JSON.stringify(done.files.map(file => file.path))}`)
}

// A finished workspace of the older one-folder-per-round layout is tidied on refresh; one with uncommitted work stays.
{
  const teamDir = join(first.workspace, '..', '..')
  const legacy = join(teamDir, 'work', 'payments-20261101-0900-abcd')
  const dirtyLegacy = join(teamDir, 'work', 'payments-20261102-0900-ef01')
  for (const dir of [legacy, dirtyLegacy]) git(join(teamDir, 'work'), 'clone', '--quiet', emptyOrigin, dir)
  writeFileSync(join(dirtyLegacy, 'notes.md'), 'unsaved\n')
  const teamFile = join(teamDir, 'team.json')
  const saved = JSON.parse(readFileSync(teamFile, 'utf8'))
  for (const [id, dir] of [['payments-20261101-0900-abcd', legacy], ['payments-20261102-0900-ef01', dirtyLegacy]]) {
    saved.maintains.push({ id, wiki: 'payments', wikiName: 'Payments', branch: `wiki/${id}`, workspace: realpathSync(dir), entryId: `team-${id}`, createdAt: '2026-11-01T09:00:00Z', closed: 'merged' })
  }
  writeFileSync(teamFile, JSON.stringify(saved, null, 2))
  must(await api('/api/okf/team/refresh', { method: 'POST', body: {} }), 'refresh sweeps')
  check(!existsSync(legacy) && existsSync(join(dirtyLegacy, 'notes.md')) && existsSync(first.workspace), 'old finished workspaces are removed, unsaved ones kept')
}

// The next round reuses the project's one folder, reset to the merged main on a new branch.
writeFileSync(join(first.workspace, 'payments', 'scratch.md'), 'left over\n')
if (gitPath !== undefined) {
  // Switching to the new branch fails (e.g. a partial clone cannot fetch a file): the edits stay in the folder, not in a stash.
  writeFileSync(failSwitch, '')
  const failed = await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'payments' } })
  rmSync(failSwitch)
  check(failed.status >= 400 && String(failed.body?.error?.message ?? JSON.stringify(failed.body)).includes('still in the folder'), `a failed switch says the edits stay: ${JSON.stringify(failed.body)}`)
  check(readFileSync(join(first.workspace, 'payments', 'scratch.md'), 'utf8') === 'left over\n' && git(first.workspace, 'stash', 'list') === '' && git(first.workspace, 'rev-parse', '--abbrev-ref', 'HEAD') === first.record.branch, 'after a failed switch the folder is as it was, nothing stashed')
}
if (gitPath !== undefined) {
  const noToken = existsSync(join(work, 'no-token.log')) ? readFileSync(join(work, 'no-token.log'), 'utf8').split('\n').filter(line => line !== '' && !line.includes('/.code/')) : []
  check(noToken.length === 0, `git switch/checkout in the hub's clones carries the token: ${noToken.slice(0, 5).join(' | ')}`)
}
const round2 = must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'payments' } }), 'maintain after merge')
check(round2.created === true && round2.workspace === first.workspace && round2.record.branch !== first.record.branch && round2.entry.id === first.entry.id, `one folder per project: ${round2.workspace} vs ${first.workspace}`)
check(git(round2.workspace, 'rev-parse', 'HEAD') === git(emptyOrigin, 'rev-parse', 'main') && git(round2.workspace, 'rev-parse', '--abbrev-ref', 'HEAD') === round2.record.branch, 'reset to the latest main on the new branch')
check(readFileSync(join(round2.workspace, 'payments', 'scratch.md'), 'utf8') === 'left over\n' && git(round2.workspace, 'status', '--porcelain').includes('payments/scratch.md') && git(round2.workspace, 'stash', 'list') === '', 'edits left in the folder come along onto the new branch, not into a stash')
const again2 = must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'payments' } }), 'maintain again')
check(again2.created === false && again2.record.id === round2.record.id, 'an open round is reused')

// ── A hub made by hand, without scripts/okf.js: New project wiki brings the toolchain ──
{
  const plainSeed = join(work, 'plain-seed')
  mkdirSync(plainSeed)
  writeFileSync(join(plainSeed, 'AGENTS.md'), '# Team hub\n')
  writeFileSync(join(plainSeed, 'README.md'), '# Team hub\n')
  git(plainSeed, 'init', '-q')
  git(plainSeed, 'add', '-A')
  git(plainSeed, 'commit', '-qm', 'hand-made hub')
  git(work, 'clone', '-q', '--bare', plainSeed, plainOrigin)
  const PLAIN_URL = 'https://github.acme.com/acme/plain'
  process.env.GIT_CONFIG_COUNT = '5'
  process.env.GIT_CONFIG_KEY_4 = `url.${pathToFileURL(plainOrigin).href}.insteadOf`
  process.env.GIT_CONFIG_VALUE_4 = PLAIN_URL
  must(await api('/api/okf/team/connect', { method: 'POST', body: { url: PLAIN_URL, ref: 'main' } }), 'connect a hub without the toolchain')
  const made = await createWiki({ name: 'Translation Hub' }, 'create in a hub without the toolchain')
  const schema = readFileSync(join(made.workspace, 'translation-hub', 'SCHEMA.md'), 'utf8')
  check(schema.includes('# Type registry') && schema.includes('wiki_name: "Translation Hub"') && schema.includes('# Folders') && !existsSync(join(made.workspace, 'translation-hub', 'concepts')), `the full starter schema, not the stub: ${schema.slice(0, 400)}`)
  check(made.pr?.files.includes('scripts/okf.js') && made.pr.files.includes('skills/okf-generate/SKILL.md') && made.pr.files.includes('.github/wiki/check-pr.js') && made.pr.files.includes('translation-hub/SCHEMA.md') && made.pr.eligible === false && made.pr.notes.some(note => note.includes('brings the hub\'s tooling up')), `the setup pull request carries the toolchain: ${JSON.stringify(made.pr ?? made.prError)}`)
  check(!made.pr?.notes.some(note => note.includes('is not in the repository')), 'lint and index ran')
}
// A round in a hub whose base branch has no scripts/okf.js: the workspace gets it when the round opens.
{
  const plainRound = join(work, 'plain-round')
  const teamDir = join(libraryDir, 'team')
  mkdirSync(plainRound)
  writeFileSync(join(plainRound, 'AGENTS.md'), '# Team hub\n\n| Project | Bundle |\n|---|---|\n| Glossary | `glossary/` |\n')
  cpSync(fixture, join(plainRound, 'glossary'), { recursive: true })
  for (const name of readdirSync(join(plainRound, 'glossary', 'sources'))) if (name.endsWith('.md')) rmSync(join(plainRound, 'glossary', 'sources', name))
  git(plainRound, 'init', '-q')
  git(plainRound, 'add', '-A')
  git(plainRound, 'commit', '-qm', 'hand-made hub with a wiki')
  git(plainRound, 'push', '-q', '--force', plainOrigin, 'HEAD:main')
  must(await api('/api/okf/team/refresh', { method: 'POST', body: {} }), 'refresh the hand-made hub')
  // A workspace left from before whose origin is spelled a little differently (a trailing slash)
  // is the same hub: it is reused, not renamed aside (a rename fails on Windows while it is open).
  const leftover = join(teamDir, 'work', 'glossary')
  git(join(teamDir, 'work'), 'clone', '-q', plainOrigin, leftover)
  git(leftover, 'remote', 'set-url', 'origin', 'https://github.acme.com/acme/plain/')
  const round = must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'glossary' } }), 'maintain in a hub without the toolchain')
  check(existsSync(join(round.workspace, 'scripts', 'okf.js')) && existsSync(join(round.workspace, 'skills', 'okf-generate', 'SKILL.md')), `the round's workspace has scripts/okf.js and the skills: ${round.workspace}`)
  check(realpathSync.native(round.workspace) === realpathSync.native(leftover) && !readdirSync(join(teamDir, 'work')).some(name => name.startsWith('glossary-old-')), `the leftover workspace is reused, not set aside: ${round.workspace} ${readdirSync(join(teamDir, 'work')).join(', ')}`)
  // A hub still on the retired okf.py, with an older okf.js: the round refreshes the tooling, drops okf.py, and its pull request carries both.
  const ours = readFileSync(okfJs, 'utf8')
  const oldScript = ours.replace(/TOOLCHAIN_VERSION = "[\w.-]+"/, 'TOOLCHAIN_VERSION = "2026.01.01"')
  mkdirSync(join(plainRound, 'scripts'), { recursive: true })
  writeFileSync(join(plainRound, 'scripts', 'okf.js'), oldScript)
  writeFileSync(join(plainRound, 'scripts', 'okf.py'), 'TOOLCHAIN_VERSION = "2026.11.25.1"\n')
  writeFileSync(join(plainRound, 'AGENTS.md'), '# Team hub\n\nRun `python scripts/okf.py lint`.\n\n## Project registry\n\n| Project | Bundle |\n|---|---|\n| Glossary | `glossary/` |\n')
  // It also has the skill files an older plugin put there, and a turned-on workflow that reads one of them.
  const retired = ['skills/okf-consume/SKILL.md', 'skills/okf-consume/references/trust.md', 'skills/okf-consume/scripts/scan.py', 'skills/okf-generate/references/attested-computations.md', 'skills/okf-generate/references/migration.md', 'skills/okf-generate/scripts/validate.py']
  const oldWorkflow = '.github/workflows/wiki-lint.yml'
  for (const [path, text] of [...retired.map(path => [path, 'old\n']), [oldWorkflow, 'run: git show "$from:skills/okf-generate/scripts/validate.py"\n']]) {
    mkdirSync(dirname(join(plainRound, path)), { recursive: true })
    writeFileSync(join(plainRound, path), text)
  }
  git(plainRound, 'add', '-A')
  git(plainRound, 'commit', '-qm', 'an older toolchain')
  git(plainRound, 'push', '-q', '--force', plainOrigin, 'HEAD:main')
  git(round.workspace, 'fetch', '-q', 'origin')
  git(round.workspace, 'reset', '-q', '--hard', 'origin/main')
  const again = must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'glossary' } }), 'maintain with an older hub okf.js')
  check(readFileSync(join(again.workspace, 'scripts', 'okf.js'), 'utf8') === ours && !existsSync(join(again.workspace, 'scripts', 'okf.py')), 'the older okf.js is refreshed from the plugin and okf.py is dropped')
  const rules = readFileSync(join(again.workspace, 'AGENTS.md'), 'utf8')
  check(rules.includes('okf-generate') && !rules.includes('python scripts/okf.py') && rules.includes('SCHEMA.md` first') && rules.includes('## Pull request rules') && rules.includes('| Glossary | `glossary/` |'), `AGENTS.md gets the new rules and keeps its registry: ${rules.slice(0, 300)}`)
  writeFileSync(join(again.workspace, 'glossary', 'concepts', 'term.md'), '---\ntype: Concept\ntitle: Term\ndescription: A term.\nstatus: draft\nupdated: 2026-11-23\n---\n\n# Term\n')
  const refreshed = must(await api('/api/okf/team/open-pr', { method: 'POST', body: { id: again.record.id } }), 'open-pr with a refreshed okf.js')
  check(refreshed.files.includes('scripts/okf.js') && refreshed.files.includes('skills/okf-generate/SKILL.md') && refreshed.files.includes('skills/wiki-review/SKILL.md') && refreshed.files.includes('AGENTS.md') && refreshed.notes.some(note => note.includes('scripts/okf.py is retired')) && refreshed.eligible === false, `the pull request carries the refreshed tooling: ${JSON.stringify({ files: refreshed.files, notes: refreshed.notes, eligible: refreshed.eligible })}`)
  const validator = retired.at(-1)
  check(retired.slice(0, -1).every(path => refreshed.files.includes(path) && !existsSync(join(again.workspace, path))), `the retired skill files leave the hub: ${JSON.stringify(refreshed.files)}`)
  check(existsSync(join(again.workspace, validator)) && !refreshed.files.includes(validator) && refreshed.notes.some(note => note.includes('validate.py is retired') && note.includes(oldWorkflow)), `validate.py stays while a workflow reads it, and a note says so: ${JSON.stringify(refreshed.notes)}`)
  // Once the workflow is the new one, the next round drops it, though the toolchain is current.
  cpSync(join(again.workspace, '.github', 'wiki', 'workflows', 'wiki-lint.yml'), join(again.workspace, oldWorkflow))
  must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'glossary' } }), 'maintain with the new workflow')
  check(!existsSync(join(again.workspace, validator)), 'validate.py goes once no workflow reads it')
  // A hub copy that is not older is left alone.
  const newer = ours.replace(/TOOLCHAIN_VERSION = "[\w.-]+"/, 'TOOLCHAIN_VERSION = "2099.01.01"')
  writeFileSync(join(again.workspace, 'scripts', 'okf.js'), newer)
  must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'glossary' } }), 'maintain with a newer hub okf.js')
  check(readFileSync(join(again.workspace, 'scripts', 'okf.js'), 'utf8') === newer, 'a newer hub okf.js is kept')
  // A hub already on okf.js, only older: the update brings the current rules above the registry too.
  writeFileSync(join(again.workspace, 'scripts', 'okf.js'), oldScript)
  writeFileSync(join(again.workspace, 'AGENTS.md'), '# Team hub\n\nRun `node scripts/okf.js lint`.\n\n## Project registry\n\n| Project | Bundle |\n|---|---|\n| Glossary | `glossary/` |\n')
  must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'glossary' } }), 'maintain with an older okf.js and older rules')
  const updated = readFileSync(join(again.workspace, 'AGENTS.md'), 'utf8')
  check(readFileSync(join(again.workspace, 'scripts', 'okf.js'), 'utf8') === ours && updated.includes('SCHEMA.md` first') && updated.includes('## Pull request rules') && !updated.includes('Run `node scripts/okf.js lint`.') && updated.includes('| Glossary | `glossary/` |'), `an older okf.js hub gets the current AGENTS.md rules: ${updated.slice(0, 200)}`)
  // Merged on GitHub while the session is open: the dialog's changes notice it without the Team Wiki page.
  {
    const merged = pulls.find(pull => pull.number === refreshed.pr?.number)
    check(merged !== undefined, `the refreshed round has a pull request: ${JSON.stringify(refreshed.pr)}`)
    if (merged !== undefined) Object.assign(merged, { state: 'closed', merged: true })
    git(plainOrigin, 'update-ref', 'refs/heads/main', `refs/heads/${again.record.branch}`)
    const done = must(await api('/api/okf/team/changes', { query: { id: again.record.id } }), 'changes after a merge on GitHub')
    check(git(again.workspace, 'rev-parse', 'origin/main') === git(plainOrigin, 'rev-parse', 'main') && git(again.workspace, 'diff', '--name-only', 'origin/main...HEAD') === '', 'the workspace\'s origin/main moves to the merged main, so Local changes is empty')
    check(done.record.closed === 'merged' && done.files.length === 0, `a round merged on GitHub has nothing left to open: ${JSON.stringify({ closed: done.record.closed, files: done.files.map(file => file.path) })}`)
    const after = must(await api('/api/okf/team'), 'status after a merge seen by changes')
    check(!after.maintains.some(record => record.id === again.record.id) && after.finished?.some(record => record.id === again.record.id) === true, 'the round moves to finished')
    const refused = await api('/api/okf/team/open-pr', { method: 'POST', body: { id: again.record.id } })
    check(refused.status === 409, `a finished round cannot open another pull request: ${JSON.stringify(refused.body)}`)

    // The session keeps editing after the merge, one edit committed and one not: Open pull request on the
    // finished round carries both onto a new branch from the latest main, in a new pull request.
    writeFileSync(join(again.workspace, 'glossary', 'concepts', 'after-merge.md'), '---\ntype: Concept\ntitle: After merge\ndescription: Written after the merge.\nstatus: draft\nupdated: 2026-12-14\n---\n\n# After merge\n')
    // AGENTS.md comes along too, and makes the pull request wait for a person.
    const agentsPath = join(again.workspace, 'AGENTS.md')
    writeFileSync(agentsPath, `${readFileSync(agentsPath, 'utf8')}\nA note the session added.\n`)
    git(again.workspace, 'add', '-A', '--', 'glossary')
    git(again.workspace, '-c', 'user.name=Session', '-c', 'user.email=session@example.com', 'commit', '-qm', 'the session commits after the merge')
    writeFileSync(join(again.workspace, 'glossary', 'concepts', 'term.md'), '---\ntype: Concept\ntitle: Term\ndescription: A term, edited after the merge.\nstatus: draft\nupdated: 2026-12-14\n---\n\n# Term\n\nMore.\n')
    const left = must(await api('/api/okf/team/changes', { query: { id: again.record.id } }), 'changes after editing past the merge')
    const leftPaths = left.files.map(file => file.path)
    check(left.leftover === true && leftPaths.includes('glossary/concepts/after-merge.md') && leftPaths.includes('glossary/concepts/term.md') && !leftPaths.includes('scripts/okf.js'), `edits after the merge are offered for a new pull request: ${JSON.stringify({ leftover: left.leftover, leftPaths })}`)
    const next = must(await api('/api/okf/team/open-pr', { method: 'POST', body: { id: again.record.id } }), 'open-pr for edits after the merge')
    check(next.round !== undefined && next.round !== again.record.id && next.pr?.reused === false && next.pr.number !== refreshed.pr?.number && next.branch !== again.record.branch, `a new round and a new pull request: ${JSON.stringify({ round: next.round, pr: next.pr, branch: next.branch })}`)
    check(next.files.includes('glossary/concepts/after-merge.md') && next.files.includes('glossary/concepts/term.md') && next.notes.some(note => note.includes('already merged')), `it carries both edits, and says why: ${JSON.stringify({ files: next.files, notes: next.notes })}`)
    check(leftPaths.includes('AGENTS.md') && next.files.includes('AGENTS.md') && next.eligible === false && next.reasons.some(reason => reason.includes('AGENTS.md')), `AGENTS.md goes in, and the pull request needs a person: ${JSON.stringify({ files: next.files, eligible: next.eligible, reasons: next.reasons })}`)
    check(git(again.workspace, 'rev-parse', '--abbrev-ref', 'HEAD') === next.branch && git(again.workspace, 'rev-parse', 'HEAD~1') === git(plainOrigin, 'rev-parse', 'main') && git(again.workspace, 'stash', 'list') === '', 'one commit on the new branch, on top of the merged main')
    const nextStatus = must(await api('/api/okf/team'), 'status after the next round')
    check(nextStatus.maintains.some(record => record.id === next.round && record.workspace === again.record.workspace) && nextStatus.finished?.some(record => record.id === again.record.id) === true, 'the new round is open in the same folder, the old one stays finished')
    const library = must(await api('/api/okf/library'), 'library after the next round')
    const entry = (Array.isArray(library) ? library : library.entries ?? []).find(item => item.id === again.entry.id)
    check(entry?.team?.maintainId === next.round, `the session's library entry follows the new round: ${JSON.stringify(entry?.team)}`)
    const done2 = must(await api('/api/okf/team/changes', { query: { id: again.record.id } }), 'changes of the old round after the next one')
    check(done2.leftover === undefined && done2.files.length === 0, 'the old round has nothing left once its edits moved on')
  }
}

// ── Delete local team wiki (testing): unsaved work asks first; the hub is untouched unless asked to close pull requests ──
{
  const teamDir = join(libraryDir, 'team')
  const openRound = async () => {
    const round = must(await api('/api/okf/team/maintain', { method: 'POST', body: { folder: 'glossary' } }), 'a round to delete')
    writeFileSync(join(round.workspace, 'glossary', 'concepts', `reset-${round.record.id}.md`), '---\ntype: Concept\ntitle: Reset\ndescription: A page.\nstatus: draft\nupdated: 2026-12-10\n---\n\n# Reset\n')
    const opened = must(await api('/api/okf/team/open-pr', { method: 'POST', body: { id: round.record.id } }), 'open-pr before delete')
    return { round, number: opened.pr?.number }
  }
  const first = await openRound()
  writeFileSync(join(first.round.workspace, 'unsaved.md'), 'unsaved\n')
  let reset = await api('/api/okf/team/reset', { method: 'POST', body: {} })
  check(reset.status === 409 && reset.body.error.code === 'unsaved' && reset.body.error.message.includes('glossary') && existsSync(join(teamDir, 'team.json')), `delete with unsaved work asks first: ${JSON.stringify(reset.body)}`)
  reset = must(await api('/api/okf/team/reset', { method: 'POST', body: { force: true } }), 'delete local team wiki')
  check(reset.rounds >= 1 && reset.pullsClosed === 0 && reset.branchesDeleted === 0 && reset.removed && reset.notes.length === 0, `delete answer: ${JSON.stringify(reset)}`)
  check(!existsSync(join(teamDir, 'team.json')) && !existsSync(join(teamDir, 'main')) && !existsSync(join(teamDir, 'work')) && readdirSync(teamDir).length === 0, `the team folder is empty: ${existsSync(teamDir) ? readdirSync(teamDir).join(', ') : ''}`)
  check(pulls.find(pull => pull.number === first.number)?.state === 'open' && git(plainOrigin, 'branch', '--list', first.round.record.branch).trim() !== '', 'without closePulls the pull request and its branch stay on the hub')
  status = must(await api('/api/okf/team'), 'status after delete')
  check(status.team === undefined && status.maintains.length === 0 && status.wikis.length === 0, `the page is back to Connect: ${JSON.stringify(status)}`)
  const entries = must(await api('/api/okf/library'), 'library after delete')
  const list = Array.isArray(entries) ? entries : entries.entries ?? []
  check(!list.some(entry => entry.teamWiki !== undefined || String(entry.id).startsWith('team-')), `team library entries are gone: ${JSON.stringify(list.map(entry => entry.id))}`)
  // Connect again and delete with closePulls: the open round's pull request is closed and its branch deleted.
  must(await api('/api/okf/team/connect', { method: 'POST', body: { url: 'https://github.acme.com/acme/plain', ref: 'main' } }), 'connect again after delete')
  const second = await openRound()
  reset = must(await api('/api/okf/team/reset', { method: 'POST', body: { closePulls: true } }), 'delete and close pull requests')
  check(reset.rounds === 1 && reset.pullsClosed === 1 && reset.branchesDeleted === 1 && reset.removed && pulls.find(pull => pull.number === second.number)?.state === 'closed' && git(plainOrigin, 'branch', '--list', second.round.record.branch).trim() === '' && git(plainOrigin, 'rev-parse', 'main') !== '', `closePulls closes the pull request and deletes the branch, main stays: ${JSON.stringify(reset)}`)
}

server.close()
rmSync(work, { recursive: true, force: true })
if (failures.length > 0) {
  for (const failure of failures) console.error(`hub-smoke: FAIL — ${failure}`)
  process.exit(1)
}
console.log('hub-smoke: OK')
console.log(`  fixture        ${fixture}`)
console.log(`  github calls   ${String(seen.length)}`)
process.exit(0)
