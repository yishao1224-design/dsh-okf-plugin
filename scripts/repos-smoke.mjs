/**
 * Projects with several code repositories, end to end through `lib/index.js`:
 * New project wiki with two of them, adding one to an existing project, and
 * Sync from code comparing each from its own commit.
 *
 * The hub and the code are bare repositories git reaches under GitHub URLs
 * through `url.<file>.insteadOf`. There is no token, so Open pull request only
 * pushes the branch and nothing talks to an API.
 *
 * Usage: node scripts/repos-smoke.mjs (after npm run build)
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const work = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-okf-repos-')))
const failures = []
const check = (ok, label) => { if (!ok) failures.push(label) }
for (const name of ['DSH_OKF_GITHUB_TOKEN', 'DSH_OKF_GIT_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN']) delete process.env[name]
Object.assign(process.env, { GIT_AUTHOR_NAME: 'smoke', GIT_AUTHOR_EMAIL: 'smoke@example.com', GIT_COMMITTER_NAME: 'smoke', GIT_COMMITTER_EMAIL: 'smoke@example.com' })
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const config = [['protocol.file.allow', 'always'], ['init.defaultBranch', 'main']]
const applyConfig = () => {
  process.env.GIT_CONFIG_COUNT = String(config.length)
  config.forEach(([key, value], index) => { process.env[`GIT_CONFIG_KEY_${String(index)}`] = key; process.env[`GIT_CONFIG_VALUE_${String(index)}`] = value })
}
applyConfig()

/** A repository with a bare origin behind `url`. */
function repository(url, files) {
  const name = url.replace(/\W+/g, '-')
  const seed = join(work, `${name}-seed`)
  const origin = join(work, `${name}.git`)
  const commit = (changes, message) => {
    for (const [path, text] of Object.entries(changes)) {
      mkdirSync(dirname(join(seed, path)), { recursive: true })
      writeFileSync(join(seed, path), text)
    }
    git(seed, 'add', '-A')
    git(seed, 'commit', '-qm', message)
    if (existsSync(origin)) git(seed, 'push', '-q', origin, 'HEAD:main')
    return git(seed, 'rev-parse', 'HEAD')
  }
  mkdirSync(seed)
  git(seed, 'init', '-q')
  const first = commit(files, 'first')
  git(work, 'clone', '-q', '--bare', seed, origin)
  git(origin, 'config', 'uploadpack.allowFilter', 'true')
  config.push([`url.${pathToFileURL(origin).href}.insteadOf`, url])
  applyConfig()
  return { url, origin, first, commit }
}

const schema = name => ['---', 'type: Schema', `wiki_name: ${name}`, '---', '', `# ${name}`, ''].join('\n')
const API = 'https://github.com/acme/shop-api'
const WEB = 'https://github.com/acme/shop-web'
const JOBS = 'https://github.com/acme/shop' // the start of the other two names, on purpose
const api = repository(`${API}.git`, { 'README.md': '# api\n', 'src/main.ts': 'export {}\n' })
const web = repository(`${WEB}.git`, { 'README.md': '# web\n', 'src/main.ts': 'export {}\n' })
const jobs = repository(`${JOBS}.git`, { 'README.md': '# jobs\n', 'src/main.ts': 'export {}\n' })
const HUB = 'https://github.com/acme/hub'
const pageCiting = (title, url, commit) => ['---', 'type: Concept', `title: ${title}`, `description: ${title}.`, 'status: draft', 'updated: 2026-12-01', 'sources:', '  - id: main', `    resource: ${url}/blob/${commit}/src/main.ts`, '---', '', `# ${title}`, ''].join('\n')
const hub = repository(HUB, {
  'AGENTS.md': [
    '# Hub', '', '## Project registry', '',
    '| Bundle | Project | Repo | Team \\| notes |', '|---|---|---|---|',
    // Written before the plugin knew several repositories, and synced then.
    `| \`shop/\` | Shop | [shop-api](${API}.git) | keep \\| this |`,
    '| `plain/` | Plain | — | |',
    '', '## Rules', '', 'None.', '',
  ].join('\n'),
  'shop/SCHEMA.md': schema('Shop'),
  'shop/index.md': '# Shop\n',
  'shop/log.md': `# Bundle Update Log\n\n## 2026-12-01\n* **Sync**: the wiki reflects ${API}.git at \`code_commit: ${api.first}\` (first read-through).\n`,
  'shop/api.md': pageCiting('Api', API, api.first),
  'plain/SCHEMA.md': schema('Plain'),
  'plain/index.md': '# Plain\n',
})

const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const routes = new Map()
const tools = new Map()
host.apply({
  connection: { fetch: { register: (route) => { routes.set(route.path, route); return async () => {} } } },
  inject: (_deps, callback) => { callback({ systemPrompt: { context: () => () => {} }, tools: { register: (tool) => { tools.set(tool.name, tool); return () => {} } } }) },
}, { libraryDir: join(work, 'library'), skills: false, team: { agentActor: 'dsh/smoke' } })
const call = async (path, body, method = 'POST') => {
  const response = await routes.get(`/api/okf/${path}`).fetch(new Request(`http://127.0.0.1/api/okf/${path}`, { method, ...method === 'GET' ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } }))
  return { status: response.status, body: await response.json() }
}
const must = async (path, body, method) => {
  const answer = await call(path, body, method)
  if (answer.status !== 200) throw new Error(`${path} answered ${String(answer.status)} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const shopOf = status => status.wikis.find(wiki => wiki.folder === 'shop')
const states = sync => sync?.repos.map(repo => `${repo.repo.split('/').at(-1).replace('.git', '')}:${repo.state}`).join(',')

try {
  // ── An existing project with one repository works as before ──
  let status = await must('team/connect', { url: HUB })
  check(shopOf(status).repos?.join() === `${API}.git` && shopOf(status).code?.[0]?.recorded === api.first, `one repository: ${JSON.stringify(shopOf(status))}`)
  let sync = await must('team/sync', { folder: 'shop' })
  check(sync.upToDate === true && sync.record === undefined, `nothing new, no round: ${JSON.stringify(sync)}`)

  // ── Add a repository to it ──
  let refused = await call('team/repos', { folder: 'shop', repos: [`${API}.git`, 'not a url'] })
  check(refused.status === 409 && refused.body.error.message.includes('not a url'), `a new repository must be a URL: ${JSON.stringify(refused.body)}`)
  refused = await call('team/repos', { folder: 'shop', repos: [API, 'git@github.com:acme/shop-api.git'] })
  check(refused.status === 200 || refused.body.error.code === 'nothing-changed', `the same repository twice is one: ${JSON.stringify(refused.body)}`)
  const added = await must('team/repos', { folder: 'shop', repos: [`${API}.git`, `${WEB}.git`] })
  check(added.added.join() === `${WEB}.git` && added.removed.length === 0, `added: ${JSON.stringify(added)}`)
  const ws = added.record.workspace
  const agents = () => readFileSync(join(ws, 'AGENTS.md'), 'utf8')
  check(agents().includes(`| \`shop/\` | Shop | ${API}.git<br>${WEB}.git | keep \\| this |`) && agents().includes('| `plain/` | Plain | — | |') && agents().endsWith('## Rules\n\nNone.\n'), `only the Repo cell changes: ${agents()}`)
  status = await must('team', undefined, 'GET')
  check(shopOf(status).repos.length === 1 && shopOf(status).roundRepos?.length === 2, `the page knows it is not merged yet: ${JSON.stringify(shopOf(status))}`)
  refused = await call('team/repos', { folder: 'shop', repos: [`${API}.git`, `${WEB}.git`] })
  check(refused.status === 409 && refused.body.error.code === 'nothing-changed', `saving the same list: ${JSON.stringify(refused.body)}`)

  // ── Sync reads the new one through and leaves the other alone ──
  sync = await must('team/sync', { folder: 'shop' })
  const dirs = sync.initialize.checkouts.map(item => item.code)
  check(states(sync.sync) === 'shop-api:same,shop-web:new' && sync.sync.fallback === undefined, `sync after adding: ${JSON.stringify(sync.sync)}`)
  check(new Set(dirs).size === 2 && dirs.every(dir => existsSync(join(ws, dir, 'src', 'main.ts'))), `each has its own checkout: ${dirs.join()}`)
  let prompt = sync.initialize.prompt
  check(prompt.includes('## shop-web (read through)') && !prompt.includes('## shop-api') && prompt.includes(`${WEB}/blob/${web.first}/<path>`), `task: ${prompt}`)
  const log = () => readFileSync(join(ws, 'shop', 'log.md'), 'utf8')
  check(log().includes(`${WEB}.git at \`code_commit: ${web.first}\` (first read-through)`) && log().split(`${API}.git at`).length === 2, `the log records the new one only: ${log()}`)
  check((await must('team/sync', { folder: 'shop' })).upToDate === true, 'then both are up to date')

  // ── Each is compared from its own commit; the same path in the other is not mistaken for it ──
  writeFileSync(join(ws, 'shop', 'web.md'), pageCiting('Web', WEB, web.first))
  const web2 = web.commit({ 'src/main.ts': 'export const web = 2\n' }, 'Web moves')
  sync = await must('team/sync', { folder: 'shop' })
  prompt = sync.initialize.prompt
  check(states(sync.sync) === 'shop-api:same,shop-web:changed' && sync.sync.files === 1 && sync.sync.pages === 1 && sync.sync.repos[1].from === web.first, `only web moved: ${JSON.stringify(sync.sync)}`)
  check(prompt.includes('- web.md: src/main.ts') && !prompt.includes('- api.md: src/main.ts') && prompt.includes('Web moves'), `only its page is named: ${prompt}`)
  const api2 = api.commit({ 'src/main.ts': 'export const api = 2\n' }, 'Api moves')
  const web3 = web.commit({ 'src/extra.ts': 'export {}\n' }, 'Web moves again')
  const tool = tools.get('wiki_sync_from_code')
  const value = await tool.execute({ folder: 'shop' }, { signal: new AbortController().signal })
  const text = tool.output.render({}, value).map(block => block.text).join('')
  check(value.status === 'task' && value.repos.map(repo => repo.to).join() === `${api2},${web3}` && text.includes('shop-api moved from') && text.includes('shop-web moved from'), `the tool names both: ${text.slice(0, 600)}`)
  check(value.task.includes(`shop-api at \`code_commit: ${api2}\``) && value.task.includes(`diff ${web2.slice(0, 10)} ${web3.slice(0, 10)}`), `both in one task: ${value.task}`)

  // ── One that cannot be read is named, and nothing is recorded ──
  await must('team/repos', { folder: 'shop', repos: [`${API}.git`, `${WEB}.git`, 'file-less@localhost:nope/gone.git', `${JOBS}.git`] })
  const before = log()
  refused = await call('team/sync', { folder: 'shop' })
  check(refused.status !== 200 && refused.body.error.message.includes('nope/gone.git') && log() === before, `an unreachable repository is named: ${JSON.stringify(refused.body)}`)
  await must('team/repos', { folder: 'shop', repos: [`${API}.git`, `${WEB}.git`, `${JOBS}.git`] })
  sync = await must('team/sync', { folder: 'shop' })
  check(states(sync.sync) === 'shop-api:same,shop-web:same,shop:new', `a name the others start with: ${JSON.stringify(sync.sync)}`)

  // ── Removing one stops its sync and drops its checkout ──
  const gone = sync.initialize.checkouts.find(item => item.repo === `${JOBS}.git`).code
  await must('team/repos', { folder: 'shop', repos: [`${API}.git`, `${WEB}.git`] })
  api.commit({ 'README.md': '# api 3\n' }, 'Api again')
  sync = await must('team/sync', { folder: 'shop' })
  check(states(sync.sync) === 'shop-api:changed,shop-web:same' && !existsSync(join(ws, gone)), `after removing: ${JSON.stringify(sync.sync)}`)

  // ── Published, merged, and refreshed: the base branch lists both, each with its commits ──
  const published = await must('team/publish', { folder: 'shop' })
  check(readFileSync(join(ws, 'published', 'Projects', 'Shop.md'), 'utf8').includes(`Code repositories: [shop-api](${API}.git), [shop-web](${WEB}.git)`), 'the landing page lists both')
  git(hub.origin, 'update-ref', 'refs/heads/main', `refs/heads/${published.record.branch}`)
  jobs.commit({ 'README.md': '# jobs 2\n' }, 'not ours')
  web.commit({ 'README.md': '# web 4\n' }, 'Web once more')
  status = await must('team/refresh', {})
  check(shopOf(status).repos?.length === 2 && shopOf(status).roundRepos === undefined && shopOf(status).code.map(code => code.behind === true).join() === 'false,true', `after the merge: ${JSON.stringify(shopOf(status))}`)

  // ── New project wiki with two repositories (one field may hold several URLs) ──
  const made = await must('team/create', { name: 'Both', repos: [`${WEB}.git, ${JOBS}.git`, ''], initialize: true })
  check(made.initialize?.checkouts.length === 2 && made.setup.prompt.includes('code is in 2 repositories') && made.setup.prompt.includes('which repository does what'), `created: ${JSON.stringify(made.initialize ?? made.initializeError)}`)
  check(readFileSync(join(made.workspace, 'AGENTS.md'), 'utf8').includes(`| \`both/\` | Both | ${WEB}.git<br>${JOBS}.git | — |`), 'its registry row lists both')

  // ── A project that had none ──
  refused = await call('team/sync', { folder: 'plain' })
  check(refused.status === 409 && refused.body.error.code === 'no-repo', `nothing to sync yet: ${JSON.stringify(refused.body)}`)
  await must('team/repos', { folder: 'plain', repos: [`${JOBS}.git`] })
  sync = await must('team/sync', { folder: 'plain' })
  check(sync.sync?.fallback === true && sync.initialize.checkouts[0].code === '.code/plain', `its first repository is read through: ${JSON.stringify(sync.sync)}`)

  // ── Someone else's merged addition is not undone by a round that started before it ──
  const other = join(work, 'someone-else')
  git(work, 'clone', '-q', hub.origin, other)
  writeFileSync(join(other, 'AGENTS.md'), readFileSync(join(other, 'AGENTS.md'), 'utf8').replace('| Plain | — |', `| Plain | ${API}.git |`))
  git(other, 'commit', '-qam', 'Plain has the api too')
  git(other, 'push', '-q', 'origin', 'HEAD:main')
  status = await must('team/refresh', {})
  const plain = status.wikis.find(wiki => wiki.folder === 'plain')
  check(plain.repos?.join() === `${API}.git` && plain.roundRepos?.join() === `${API}.git,${JOBS}.git`, `both additions count: ${JSON.stringify(plain)}`)
} catch (error) {
  failures.push(error.stack)
}

if (failures.length > 0) {
  console.error(`repos-smoke: ${String(failures.length)} failed\n${failures.map(item => `- ${item}`).join('\n')}\n(kept ${work})`)
  process.exit(1)
}
rmSync(work, { recursive: true, force: true })
console.log('repos-smoke: OK')
