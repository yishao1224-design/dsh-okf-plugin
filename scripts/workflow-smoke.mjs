/**
 * The hub's workflow skills, as an agent without the plugin runs them: a hub
 * made from `templates/hub` with `lib/okf.js`, no DSH and no token. Covers
 * new-project, sync-status, sync-record, review-queue and mark-reviewed, that
 * the plugin reads what they write, and that the skills name real commands.
 *
 * The code repositories are bare ones git reaches under GitHub URLs through
 * `url.<file>.insteadOf`.
 *
 * Usage: node scripts/workflow-smoke.mjs (after npm run build)
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const work = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-okf-workflow-')))
const failures = []
const check = (ok, label) => { if (!ok) failures.push(label) }
Object.assign(process.env, { GIT_AUTHOR_NAME: 'smoke', GIT_AUTHOR_EMAIL: 'smoke@example.com', GIT_COMMITTER_NAME: 'smoke', GIT_COMMITTER_EMAIL: 'smoke@example.com' })
const config = [['protocol.file.allow', 'always'], ['init.defaultBranch', 'main']]
const applyConfig = () => {
  process.env.GIT_CONFIG_COUNT = String(config.length)
  config.forEach(([key, value], index) => { process.env[`GIT_CONFIG_KEY_${String(index)}`] = key; process.env[`GIT_CONFIG_VALUE_${String(index)}`] = value })
}
applyConfig()
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** A code repository with a bare origin behind `url`. */
function repository(url, files) {
  const name = url.replace(/\W+/g, '-')
  const seed = join(work, `${name}-seed`)
  const origin = join(work, `${name}.git`)
  const commit = (changes, message) => {
    for (const [path, text] of Object.entries(changes)) {
      mkdirSync(dirname(join(seed, path)), { recursive: true })
      if (text === null) rmSync(join(seed, path))
      else writeFileSync(join(seed, path), text)
    }
    git(seed, 'add', '-A')
    git(seed, 'commit', '-qm', message)
    if (existsSync(origin)) git(seed, 'push', '-qf', origin, 'HEAD:main')
    return git(seed, 'rev-parse', 'HEAD')
  }
  mkdirSync(seed)
  git(seed, 'init', '-q')
  const first = commit(files, 'first')
  git(work, 'clone', '-q', '--bare', seed, origin)
  git(origin, 'config', 'uploadpack.allowFilter', 'true')
  config.push([`url.${pathToFileURL(origin).href}.insteadOf`, url])
  applyConfig()
  return { seed, origin, first, commit }
}

const API = 'https://github.com/acme/shop-api.git'
const WEB = 'https://github.com/acme/shop-web.git'
const GONE = 'https://localhost:1/acme/gone.git'
const api = repository(API, { 'README.md': '# api\n', 'src/main.ts': 'export {}\n', 'src/main.tsx': 'export {}\n', 'app/[id]/page.ts': 'export {}\n' })
const web = repository(WEB, { 'README.md': '# web\n', 'src/main.ts': 'export {}\n' })

const hub = join(work, 'hub')
cpSync(join(root, 'templates', 'hub'), hub, { recursive: true })
mkdirSync(join(hub, 'scripts'))
cpSync(join(root, 'lib', 'okf.js'), join(hub, 'scripts', 'okf.js'))
git(hub, 'init', '-q')
git(hub, 'add', '-A')
git(hub, 'commit', '-qm', 'hub')
const run = (args, cwd = hub) => {
  const result = spawnSync(process.execPath, [join(hub, 'scripts', 'okf.js'), ...args], { cwd, encoding: 'utf8' })
  return { status: result.status, out: `${result.stdout}${result.stderr}` }
}
const read = path => readFileSync(join(hub, path), 'utf8')
const page = (title, url, commit, path, extra = []) => ['---', 'type: Concept', `title: ${title}`, `description: ${title}.`, 'status: draft', 'generated: { by: "copilot/test", at: "2026-01-02T03:04:05Z" }', ...extra, 'sources:', '  - id: main', `    resource: ${url.replace('.git', '')}/blob/${commit}/${path}`, '---', '', `# ${title}`, '', 'It runs.[^main]', '', '[^main]: The code.', ''].join('\n')

try {
  // ── The skills: found by their frontmatter, named in AGENTS.md, and every command they give exists ──
  const usage = run(['nope']).out
  for (const name of ['wiki-sync-from-code', 'wiki-new-project', 'wiki-review']) {
    const text = read(`skills/${name}/SKILL.md`)
    check(new RegExp(`^---\\nname: ${name}\\ndescription: [^\\n:]{80,}\\n---\\n`).test(text), `${name}: frontmatter`)
    check(read('AGENTS.md').includes(`\`skills/${name}/SKILL.md\``), `${name}: AGENTS.md points to it`)
    for (const [, command] of text.matchAll(/okf\.js ([a-z-]+)/g)) check(new RegExp(`[<|]${command}[|>]`).test(usage), `${name}: okf.js ${command} exists`)
    for (const [, path] of text.matchAll(/`(skills\/wiki-[\w/.-]+)`/g)) check(existsSync(join(hub, path)), `${name}: ${path} exists`)
  }

  // ── new-project ──
  let result = run(['new-project', '--name', 'Shop', '--repo', API, '--repo', WEB, '--owner', '@alice', '--summary', 'Sells | ships things'])
  check(result.status === 0 && !result.out.includes('note:'), `new-project: ${result.out}`)
  check(read('AGENTS.md').trimEnd().endsWith(`| Shop | ${API}<br>${WEB} | Sells \\| ships things | @alice | \`shop/\` |`), `its row: ${read('AGENTS.md').slice(-300)}`)
  check(read('shop/SCHEMA.md').includes('wiki_name: "Shop"') && read('shop/index.md').includes('Sells | ships things'), 'its bundle')
  check(run(['lint', '--bundle', 'shop']).status === 0, 'a new bundle lints clean')
  const before = read('AGENTS.md')
  for (const [args, why] of [
    [['--name', 'shop'], 'already has a project'],
    [['--name', 'Shop 2', '--folder', 'shop'], 'overlaps'],
    [['--name', 'Inside', '--folder', 'shop/inside'], 'overlaps'],
    [['--name', '商店'], '--folder'],
    [['--name', 'Tools', '--folder', 'scripts'], 'not for project wikis'],
    [['--name', 'Out', '--folder', '../out'], 'folder name'],
    [['--name', 'Secret', '--repo', 'https://me:token@github.com/acme/x'], 'password or token'],
    [['--name', 'Odd', '--repo', 'ext::sh -c id'], 'not a git URL'],
    [['--repo', API], '--name'],
  ]) {
    result = run(['new-project', ...args])
    check(result.status === 2 && result.out.includes(why) && !result.out.includes('token@'), `new-project ${args.join(' ')}: ${result.out}`)
  }
  check(read('AGENTS.md') === before && !existsSync(join(work, 'out')) && git(hub, 'status', '--porcelain').split('\n').length === 2, `a refusal changes nothing: ${git(hub, 'status', '--porcelain')}`)
  result = run(['new-project', '--name', '商店', '--folder', 'store', '--repo', 'git@github.com:acme/shop-api.git'])
  check(result.status === 0 && result.out.includes('also a repository of Shop') && result.out.includes('no owner'), `remarks: ${result.out}`)

  // ── The first sync reads both through; recording needs a status first ──
  result = run(['sync-record', '--bundle', 'shop'])
  check(result.status === 2 && result.out.includes('sync-status'), `nothing to record yet: ${result.out}`)
  result = run(['sync-status', '--bundle', 'shop'])
  check(result.status === 0 && result.out.includes('## shop-api: NEW') && result.out.includes('## shop-web: NEW') && result.out.includes(`https://github.com/acme/shop-api/blob/${api.first}/<path>`), `first sync: ${result.out}`)
  check(existsSync(join(hub, '.code', 'shop-api', 'src', 'main.ts')) && !git(hub, 'status', '--porcelain').includes('.code'), 'the code is checked out and never committed')
  check(!read('shop/log.md').includes('code_commit'), 'looking records nothing')
  writeFileSync(join(hub, 'shop', 'api.md'), page('Api', API, api.first, 'src/main.ts'))
  writeFileSync(join(hub, 'shop', 'screen.md'), page('Screen', API, api.first, 'src/main.tsx'))
  writeFileSync(join(hub, 'shop', 'detail.md'), page('Detail', API, api.first, 'app/%5Bid%5D/page.ts'))
  writeFileSync(join(hub, 'shop', 'web.md'), page('Web', WEB, web.first, 'src/main.ts'))
  // The code moves on while the agent writes: what it read is recorded, not what is newest.
  const api2 = api.commit({ 'src/main.ts': 'export const a = 2\n', 'app/[id]/page.ts': 'export const b = 2\n' }, 'Api moves')
  result = run(['sync-record', '--bundle', 'shop'])
  check(result.status === 0 && read('shop/log.md').includes(`${API} at \`code_commit: ${api.first}\` (first read-through)`) && read('shop/log.md').includes(`${WEB} at \`code_commit: ${web.first}\``), `recorded what was read: ${result.out} ${read('shop/log.md')}`)
  check(run(['sync-record', '--bundle', 'shop']).status === 2, 'recording twice is refused')

  // ── The next one compares ──
  result = run(['sync-status', '--bundle', 'shop'])
  check(result.out.includes(`## shop-api: CHANGED ${api.first.slice(0, 10)} -> ${api2.slice(0, 10)}`) && result.out.includes('## shop-web: UNCHANGED') && result.out.includes('Api moves'), `second sync: ${result.out}`)
  check(result.out.includes('Pages citing changed files (2):') && result.out.includes('- api.md: src/main.ts\n') && result.out.includes('- detail.md: app/[id]/page.ts'), `affected pages, not main.tsx or the other repository: ${result.out}`)
  // Someone else's sync arrives in the log in between.
  const log = read('shop/log.md')
  writeFileSync(join(hub, 'shop', 'log.md'), log.replace(`${API} at \`code_commit: ${api.first}\``, `${API} at \`code_commit: ${'a'.repeat(40)}\``))
  result = run(['sync-record', '--bundle', 'shop'])
  check(result.status === 2 && result.out.includes('run sync-status again'), `a log that moved: ${result.out}`)
  writeFileSync(join(hub, 'shop', 'log.md'), log)
  check(run(['sync-record', '--bundle', 'shop']).status === 0 && read('shop/log.md').includes(`\`code_commit: ${api2}\` (was ${api.first.slice(0, 10)})`), 'then recorded')
  result = run(['sync-status', '--bundle', 'shop'])
  check(result.status === 0 && result.out.includes('nothing new') && run(['sync-record', '--bundle', 'shop']).status === 2, `up to date: ${result.out}`)

  // ── One that cannot be read does not stop the others, and is not recorded ──
  writeFileSync(join(hub, 'AGENTS.md'), read('AGENTS.md').replace(`${API}<br>${WEB}`, `${API}<br>${GONE}<br>${WEB}`))
  const web2 = web.commit({ 'src/main.ts': null }, 'Web drops main')
  result = run(['sync-status', '--bundle', 'shop'])
  check(result.status === 1 && result.out.includes('## gone: UNREADABLE') && result.out.includes('- deleted: src/main.ts') && result.out.includes('1 could not be read'), `unreadable: ${result.out}`)
  run(['sync-record', '--bundle', 'shop'])
  check(read('shop/log.md').includes(web2) && !read('shop/log.md').includes('gone'), 'only what was read is recorded')
  // History rewritten and cleaned up: the recorded commit is gone, so it is read through again.
  git(web.seed, 'checkout', '-q', '--orphan', 'fresh')
  web.commit({ 'README.md': '# new web\n' }, 'Start over')
  git(web.origin, 'gc', '-q', '--prune=now')
  rmSync(join(hub, '.code', 'shop-web'), { recursive: true, force: true })
  result = run(['sync-status', '--bundle', 'shop'])
  check(result.out.includes('## shop-web: NEW') && result.out.includes('not in this repository\'s history'), `rewritten history: ${result.out}`)
  check(run(['sync-status', '--bundle', 'published']).out.includes('not a project'), 'an unregistered folder is refused')

  // ── review-queue and mark-reviewed ──
  result = run(['review-queue', '--bundle', 'shop'])
  check(result.status === 0 && result.out.includes('Not reviewed yet (4)') && result.out.includes('- api.md — Api: never reviewed, written by copilot/test on 2026-01-02') && !result.out.includes('SCHEMA'), `queue: ${result.out}`)
  result = run(['mark-reviewed', 'api.md', '/web.md', '--by', 'alice', '--bundle', 'shop'])
  check(result.status === 0 && /status: stable\n/.test(read('shop/api.md')) && read('shop/api.md').includes('by: "human:alice"') && read('shop/web.md').includes('stale_after: "') && read('shop/api.md').includes('by: "copilot/test"'), `marked: ${result.out} ${read('shop/api.md')}`)
  check(run(['review-queue', '--bundle', 'shop']).out.includes('2 page(s) waiting, 2 reviewed and current'), 'they leave the queue')
  api.commit({ 'src/main.ts': 'export const a = 3\n' }, 'Again')
  check(run(['sync-status', '--bundle', 'shop']).out.includes('- api.md: src/main.ts [reviewed by alice]'), 'a sync says which pages a person reviewed')
  writeFileSync(join(hub, 'shop', 'web.md'), read('shop/web.md').replace(/stale_after: .*/, 'stale_after: "2026-01-05"'))
  writeFileSync(join(hub, 'shop', 'old.md'), page('Old', WEB, web2, 'README.md').replace('status: draft', 'status: deprecated'))
  writeFileSync(join(hub, 'shop', 'later.md'), page('Later', WEB, web2, 'README.md').replace('2026-01-02T', '2999-01-02T'))
  result = run(['review-queue', '--bundle', 'shop'])
  check(result.out.includes('Check again against the sources (1)') && result.out.includes('- web.md — Web: stale_after 2026-01-05 has passed; last reviewed by alice') && !result.out.includes('old.md'), `overdue: ${result.out}`)
  const untouched = read('shop/screen.md')
  for (const [args, why] of [
    [['screen.md', 'missing.md', '--by', 'alice'], 'does not exist'],
    [['screen.md', 'old.md', '--by', 'alice'], 'is deprecated'],
    [['screen.md', 'later.md', '--by', 'alice'], 'later than now'],
    [['screen.md', 'SCHEMA.md', '--by', 'alice'], 'not a page people review'],
    [['screen.md', '../AGENTS.md', '--by', 'alice'], 'not a page of this wiki'],
    [['screen.md'], '--by'],
    [['screen.md', '--by', 'alice, bob'], '--by needs'],
    [['--by', 'alice'], 'name the pages'],
    [['screen.md', '--by', 'alice', '--stale-after', '2020-01-01'], 'future date'],
  ]) {
    result = run(['mark-reviewed', ...args, '--bundle', 'shop'])
    check(result.status === 2 && result.out.includes(why) && read('shop/screen.md') === untouched, `mark-reviewed ${args.join(' ')}: ${result.out}`)
  }

  // ── What the commands wrote lints, and the plugin reads the same commits from it ──
  run(['index', '--bundle', 'shop'])
  rmSync(join(hub, 'shop', 'later.md'))
  writeFileSync(join(hub, 'shop', 'old.md'), `${read('shop/old.md')}\n## Deprecation\n\nGone.\n`)
  run(['index', '--bundle', 'shop'])
  result = run(['lint', '--bundle', 'shop'])
  check(result.status === 0, `lint: ${result.out}`)
  git(hub, 'add', '-A')
  git(hub, 'commit', '-qm', 'Add the Shop project wiki')
  const HUB = 'https://github.com/acme/hub'
  config.push([`url.${pathToFileURL(hub).href}.insteadOf`, HUB])
  applyConfig()
  const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
  const routes = new Map()
  host.apply({ connection: { fetch: { register: (route) => { routes.set(route.path, route); return async () => {} } } }, inject: () => {} }, { libraryDir: join(work, 'library'), skills: false })
  const answer = await routes.get('/api/okf/team/connect').fetch(new Request('http://127.0.0.1/api/okf/team/connect', { method: 'POST', body: JSON.stringify({ url: HUB }), headers: { 'content-type': 'application/json' } }))
  const status = await answer.json()
  const shop = status.wikis?.find(wiki => wiki.folder === 'shop')
  check(shop?.name === 'Shop' && shop.code?.map(code => code.recorded).join() === `${api2},,${web2}` && status.wikis.length === 2, `the plugin agrees: ${JSON.stringify(shop ?? status)}`)
  check(readdirSync(join(hub, '.code')).sort().join() === 'okf-sync.json,shop-api,shop-web', 'one checkout per repository')
} catch (error) {
  failures.push(error.stack)
}

if (failures.length > 0) {
  console.error(`workflow-smoke: ${String(failures.length)} failed\n${failures.map(item => `- ${item}`).join('\n')}\n(kept ${work})`)
  process.exit(1)
}
rmSync(work, { recursive: true, force: true })
console.log('workflow-smoke: OK')
