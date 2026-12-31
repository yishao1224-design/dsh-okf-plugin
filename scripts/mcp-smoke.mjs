// Smoke test for lib/wiki-mcp.js, the team wiki's read-only MCP server:
// a hub (AGENTS.md registry + two bundles) served over Streamable HTTP and
// stdio, every tool, the trust fields, path safety, the Origin guard, the
// optional bearer token and reload on a new sync stamp.
// Run `npm run build` first.
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const server = join(root, 'lib', 'wiki-mcp.js')
const work = mkdtempSync(join(tmpdir(), 'dsh-okf-mcp-'))
const hub = join(work, 'hub')
const children = []

/**
 * Fail the smoke test.
 * @param ok - the condition.
 * @param message - what went wrong.
 */
function check(ok, message) {
  if (!ok) {
    console.error(`mcp-smoke: FAIL — ${message}`)
    for (const child of children) child.kill()
    process.exit(1)
  }
}

// ── the hub
mkdirSync(hub, { recursive: true })
cpSync(join(root, 'scripts', 'fixtures', 'bundle'), join(hub, 'payments'), { recursive: true })
mkdirSync(join(hub, 'search-svc'), { recursive: true })
writeFileSync(join(hub, 'search-svc', 'SCHEMA.md'), '---\ntype: Schema\ntitle: Search service wiki\ndescription: Conventions\n---\n# Schema\n')
writeFileSync(join(hub, 'search-svc', 'index.md'), '# Search service\n\n- [Ranking](/ranking.md)\n')
writeFileSync(join(hub, 'search-svc', 'ranking.md'), [
  '---',
  'type: Concept',
  'title: 检索排序',
  'description: 搜索服务如何给结果排序',
  'status: stable',
  'stale_after: 2099-01-01',
  'tags: [search]',
  'generated:',
  '  by: claude/test',
  '  at: 2026-12-01T00:00:00Z',
  'verified:',
  '  - by: human:alice',
  '    at: 2026-12-02T00:00:00Z',
  'sources:',
  '  - id: ranker',
  '    resource: https://github.com/acme/search/blob/0123abc/src/ranker.ts',
  '  - id: deck',
  '    resource: /sources/2026-12-01-ranking.pdf',
  '---',
  '',
  '# 检索排序',
  '',
  '结果先按 BM25 打分，再按点击率重排。[^ranker]',
  '',
  'See also [the draft](/draft.md).',
  '',
].join('\n'))
writeFileSync(join(hub, 'search-svc', 'draft.md'), '---\ntype: Concept\ntitle: Query rewriting\ndescription: Synonyms and spelling fixes\nstatus: draft\nupdated: 2026-12-01\n---\n\n# Query rewriting\n\nThe QueryRewriter class does it. Back to [ranking](/ranking.md).\n')
writeFileSync(join(hub, 'search-svc', 'old.md'), '---\ntype: Concept\ntitle: Legacy ranking\ndescription: The old ranker\nstatus: deprecated\nupdated: 2026-01-01\n---\n\n# Legacy ranking\n\nRanking by recency only.\n')
writeFileSync(join(hub, 'search-svc', 'scorer.md'), '---\ntype: Concept\ntitle: Scorer\ndescription: Renamed\nstatus: deprecated\nsuperseded_by: ranking.md\n---\n\n# Scorer\n\nMoved.\n')
writeFileSync(join(hub, 'secret.md'), 'not part of any bundle\n')
writeFileSync(join(hub, 'AGENTS.md'), [
  '# Team wiki hub',
  '',
  '## Project registry',
  '',
  '| Project | Repo | Summary | Owner | Bundle |',
  '|---|---|---|---|---|',
  '| Payments | https://github.com/acme/pay | Card payments | @bob | `payments/` |',
  '| Search | https://github.com/acme/search | Search service | @alice | `search-svc/` |',
  '',
].join('\n'))
writeFileSync(join(hub, '.wiki-sync.json'), JSON.stringify({ repo: 'https://github.com/acme/team-wiki', commit: 'c0ffee1', synced_at: '2026-12-10T00:00:00Z' }))

// ── HTTP
const port = 18_000 + Math.floor(Math.random() * 2000)
const http = spawn(process.execPath, [server, '--wiki', hub, '--port', String(port)], { env: { ...process.env, WIKI_REFRESH_SECONDS: '1' }, stdio: ['ignore', 'ignore', 'pipe'] })
children.push(http)
let httpLog = ''
http.stderr.on('data', (chunk) => { httpLog += chunk })
const base = `http://127.0.0.1:${port}`
for (let tries = 0; ; tries += 1) {
  try {
    const health = await fetch(`${base}/healthz`)
    if (health.ok) break
  } catch { /* not up yet */ }
  check(tries < 100, `server did not start: ${httpLog}`)
  await new Promise(done => setTimeout(done, 100))
}

let nextId = 1
/**
 * POST one JSON-RPC request.
 * @param method - the method.
 * @param params - its params.
 * @param headers - extra headers.
 * @returns status and parsed body.
 */
async function rpc(method, params = {}, headers = {}) {
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }) })
  return { status: res.status, body: res.status === 202 ? undefined : await res.json() }
}
/**
 * Call a tool.
 * @param name - the tool.
 * @param args - its arguments.
 * @returns the tool result.
 */
async function tool(name, args = {}) {
  const { status, body } = await rpc('tools/call', { name, arguments: args })
  check(status === 200 && body.result !== undefined, `${name}: ${status} ${JSON.stringify(body)}`)
  return body.result
}

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } })
check(init.body.result.protocolVersion === '2025-06-18', 'initialize echoes a supported protocol version')
check(init.body.result.capabilities.tools !== undefined, 'initialize declares tools')
const old = await rpc('initialize', { protocolVersion: '1999-01-01' })
check(old.body.result.protocolVersion === '2025-11-25', 'initialize answers an unknown version with the newest')
const note = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })
check(note.status === 202, 'a notification gets 202')
check((await fetch(`${base}/mcp`)).status === 405, 'GET /mcp is 405 (stateless, no SSE stream)')

const list = await rpc('tools/list')
const names = list.body.result.tools.map(item => item.name)
check(JSON.stringify(names) === JSON.stringify(['list_projects', 'search', 'read_page', 'get_sources', 'lint']), `tools: ${names}`)
check(list.body.result.tools.every(item => item.annotations.readOnlyHint === true && item.annotations.destructiveHint === false), 'every tool is annotated read-only')

const projects = (await tool('list_projects')).structuredContent
check(projects.projects.length === 2 && projects.projects[1].name === 'Search', `projects: ${JSON.stringify(projects)}`)
check(projects.projects[1].pages === 4 && projects.projects[1].reviewed === 1, `search-svc counts: ${JSON.stringify(projects.projects[1])}`)
check(projects.commit === 'c0ffee1', 'list_projects reports the synced commit')

// search: CJK, trust, deprecated filtered, project filter
const zh = (await tool('search', { query: '排序' })).structuredContent.results
check(zh[0]?.path === '/ranking.md' && zh[0].project === 'Search', `CJK search: ${JSON.stringify(zh[0])}`)
check(zh[0].trust.reviewed === true && zh[0].trust.reviewer === 'alice' && zh[0].trust.flags.length === 0, `reviewed trust: ${JSON.stringify(zh[0].trust)}`)
check(zh[0].url === 'https://github.com/acme/team-wiki/blob/c0ffee1/search-svc/ranking.md', `url: ${zh[0].url}`)
const ranking = (await tool('search', { query: 'ranking', project: 'search' })).structuredContent.results
check(ranking.every(hit => hit.project === 'Search') && !ranking.some(hit => hit.path === '/old.md'), `deprecated hidden: ${JSON.stringify(ranking.map(hit => hit.path))}`)
const withOld = (await tool('search', { query: 'ranking', project: 'Search', include_deprecated: true })).structuredContent.results
check(withOld.some(hit => hit.path === '/old.md' && hit.trust.flags.includes('deprecated')), 'include_deprecated returns deprecated pages, flagged')
const part = (await tool('search', { query: 'rewriter' })).structuredContent.results
check(part.length === 1 && part[0].path === '/draft.md' && part[0].snippet.includes('QueryRewriter'), `a part of a code name finds the page: ${JSON.stringify(part)}`)
check((await tool('search', { query: 'synonym' })).structuredContent.results[0]?.path === '/draft.md', 'a singular finds the plural')
const renamed = (await tool('search', { query: 'scorer' })).structuredContent.results
check(renamed.length === 1 && renamed[0].path === '/ranking.md' && renamed[0].replaces?.[0] === '/scorer.md', `a deprecated page brings up its replacement: ${JSON.stringify(renamed)}`)
check((await tool('search', { query: 'scorer', project: 'Payments' })).structuredContent.results.length === 0, 'filters apply to the replacement')
const drafts = (await tool('search', { query: 'query rewriting' })).structuredContent.results
check(drafts[0]?.path === '/draft.md' && drafts[0].trust.flags.includes('draft') && drafts[0].trust.flags.includes('unreviewed'), `draft flags: ${JSON.stringify(drafts[0])}`)
const reviewedOnly = (await tool('search', { query: 'ranking rewriting', reviewed_only: true })).structuredContent.results
check(reviewedOnly.length === 1 && reviewedOnly[0].path === '/ranking.md', 'reviewed_only')
const typed = (await tool('search', { query: 'lifecycle', type: 'Concept' })).structuredContent.results
check(typed.length > 0 && typed.every(hit => hit.type === 'Concept'), 'type filter')
const bad = await tool('search', { query: 'x', project: 'nope' })
check(bad.isError === true && /no project/.test(bad.content[0].text), 'unknown project is a tool error')

// read_page
const page = await tool('read_page', { project: 'Search', path: 'ranking.md' })
check(page.structuredContent.kind === 'page' && page.structuredContent.title === '检索排序', 'read_page finds a page without a leading slash')
check(page.content[0].text.includes('结果先按 BM25 打分') && page.content[0].text.includes('Trust: reviewed by alice'), 'read_page text has body and trust')
check(page.structuredContent.generated_at === '2026-12-01T00:00:00Z', `read_page dates the page by generated.at: ${JSON.stringify(page.structuredContent)}`)
check(JSON.stringify(page.structuredContent.links) === '["/draft.md"]' && JSON.stringify(page.structuredContent.backlinks) === '["/draft.md"]', `links: ${JSON.stringify(page.structuredContent)}`)
const index = await tool('read_page', { project: 'search-svc', path: '/index.md' })
check(index.structuredContent.kind === 'file' && index.content[0].text.startsWith('# Search service'), 'read_page reads index.md')
for (const path of ['../secret.md', '/../secret.md', '../../etc/passwd', '/.wiki-sync.json', '/missing.md']) {
  const escaped = await tool('read_page', { project: 'Search', path })
  check(escaped.isError === true, `read_page refuses ${path}`)
}
const cut = await tool('read_page', { project: 'Payments', path: '/concepts/open-knowledge-format.md', max_chars: 1000 })
check(cut.structuredContent.truncated === true, 'max_chars cuts a long page')

// get_sources
const sources = (await tool('get_sources', { project: 'Search', path: '/ranking.md' })).structuredContent.sources
check(sources.length === 2 && sources[0].kind === 'url' && sources[0].url.endsWith('/ranker.ts'), `url source: ${JSON.stringify(sources)}`)
check(sources[1].kind === 'file' && sources[1].resource === '/sources/2026-12-01-ranking.pdf' && sources[1].url === 'https://github.com/acme/team-wiki/blob/c0ffee1/search-svc/sources/2026-12-01-ranking.pdf', `file source: ${JSON.stringify(sources[1])}`)

// lint
const all = (await tool('lint')).structuredContent.projects
check(all.length === 2 && all.every(item => typeof item.errors === 'number'), `lint summary: ${JSON.stringify(all)}`)
const one = (await tool('lint', { project: 'Payments', max_findings: 3 })).structuredContent
check(one.pages > 0 && one.warnings.length <= 3 && typeof one.healthy === 'boolean', `lint report: ${JSON.stringify(one).slice(0, 300)}`)

// errors and guards
const unknown = await rpc('tools/call', { name: 'write_page', arguments: {} })
check(unknown.body.error?.code === -32602, 'unknown tool is a JSON-RPC error')
const missing = await rpc('nope/method')
check(missing.body.error?.code === -32601, 'unknown method')
const foreign = await rpc('tools/list', {}, { origin: 'https://evil.example' })
check(foreign.status === 403, 'foreign browser origin is refused')
const local = await rpc('tools/list', {}, { origin: 'http://localhost:3000' })
check(local.status === 200, 'localhost origin is allowed')
const batch = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }]) })
const batchBody = await batch.json()
check(Array.isArray(batchBody) && batchBody.length === 1 && batchBody[0].id === 'a', 'a batch gets one reply per request')
const junk = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' })
check(junk.status === 400, 'bad JSON is 400')

// reload on a new stamp
writeFileSync(join(hub, 'search-svc', 'new.md'), '---\ntype: Concept\ntitle: Freshly synced page\ndescription: Arrived with the next sync\nstatus: draft\nupdated: 2026-12-10\n---\n\nZebra crossing.\n')
writeFileSync(join(hub, '.wiki-sync.json'), JSON.stringify({ repo: 'https://github.com/acme/team-wiki', commit: 'beef002' }))
let reloaded = false
for (let tries = 0; tries < 50 && !reloaded; tries += 1) {
  await new Promise(done => setTimeout(done, 200))
  const hits = (await tool('search', { query: 'zebra' })).structuredContent.results
  reloaded = hits.length === 1 && hits[0].url.includes('/beef002/')
}
check(reloaded, `a new sync stamp reloads the wiki: ${httpLog}`)
http.kill()

// bearer token
const tokenPort = port + 1
const guarded = spawn(process.execPath, [server, '--wiki', hub, '--port', String(tokenPort)], { env: { ...process.env, MCP_BEARER_TOKEN: 's3cret' }, stdio: 'ignore' })
children.push(guarded)
let guardedOk = false
for (let tries = 0; tries < 100 && !guardedOk; tries += 1) {
  try {
    guardedOk = (await fetch(`http://127.0.0.1:${tokenPort}/healthz`)).ok
  } catch { await new Promise(done => setTimeout(done, 100)) }
}
const ping = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) }
check((await fetch(`http://127.0.0.1:${tokenPort}/mcp`, ping)).status === 401, 'bearer token required when set')
check((await fetch(`http://127.0.0.1:${tokenPort}/mcp`, { ...ping, headers: { ...ping.headers, authorization: 'Bearer s3cret' } })).status === 200, 'right bearer token passes')
guarded.kill()

// archive mode: the synced bucket holds snapshots/<commit>.tar.gz and a stamp naming it
const bucket = join(work, 'bucket')
mkdirSync(join(bucket, 'snapshots'), { recursive: true })
const deep = join(hub, 'search-svc', 'a-very-long-folder-name-to-need-more-than-one-hundred-characters-in-the-tar-header', 'and-deeper-still')
mkdirSync(deep, { recursive: true })
writeFileSync(join(deep, 'long-path-page.md'), '---\ntype: Concept\ntitle: Long path page\ndescription: Deep\nstatus: draft\nupdated: 2026-12-10\n---\n\nWalrus.\n')
mkdirSync(join(hub, '.git'), { recursive: true })
writeFileSync(join(hub, '.git', 'HEAD'), 'ref: refs/heads/main\n')
execFileSync('tar', ['--create', '--gzip', '--file', join(bucket, 'snapshots', 'one.tar.gz'), '--exclude=./.git', '.'], { cwd: hub })
writeFileSync(join(bucket, '.wiki-sync.json'), JSON.stringify({ repo: 'https://github.com/acme/team-wiki', commit: 'one', archive: 'snapshots/one.tar.gz' }))
const cache = join(work, 'cache')
const archivePort = port + 2
const archived = spawn(process.execPath, [server, '--wiki', bucket, '--port', String(archivePort)], { env: { ...process.env, WIKI_REFRESH_SECONDS: '1', WIKI_CACHE_DIR: cache }, stdio: ['ignore', 'ignore', 'pipe'] })
children.push(archived)
let archiveLog = ''
archived.stderr.on('data', (chunk) => { archiveLog += chunk })
/**
 * Search the archive-mode server.
 * @param query - the query.
 * @returns the hits.
 */
async function archiveSearch(query) {
  for (let tries = 0; tries < 100; tries += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${archivePort}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query } } }) })
      if (res.ok) return (await res.json()).result.structuredContent.results
    } catch { /* not up yet */ }
    await new Promise(done => setTimeout(done, 100))
  }
  check(false, `archive server did not answer: ${archiveLog}`)
}
const walrus = await archiveSearch('walrus')
check(walrus.length === 1 && walrus[0].path.endsWith('/and-deeper-still/long-path-page.md') && walrus[0].url.includes('/blob/one/'), `archive mode serves the unpacked hub: ${JSON.stringify(walrus)} ${archiveLog}`)
writeFileSync(join(hub, 'search-svc', 'later.md'), '---\ntype: Concept\ntitle: Later page\ndescription: Second sync\nstatus: draft\nupdated: 2026-12-10\n---\n\nNarwhal.\n')
execFileSync('tar', ['--create', '--gzip', '--file', join(bucket, 'snapshots', 'two.tar.gz'), '--exclude=./.git', '.'], { cwd: hub })
writeFileSync(join(bucket, '.wiki-sync.json'), JSON.stringify({ repo: 'https://github.com/acme/team-wiki', commit: 'two', archive: 'snapshots/two.tar.gz' }))
let second = []
for (let tries = 0; tries < 50 && second.length === 0; tries += 1) {
  await new Promise(done => setTimeout(done, 200))
  second = await archiveSearch('narwhal')
}
check(second.length === 1 && second[0].url.includes('/blob/two/'), `a new archive is picked up: ${archiveLog}`)
check(!existsSync(join(cache, 'one')) && existsSync(join(cache, 'two', '.complete')), 'the previous unpacked archive is removed')
writeFileSync(join(bucket, '.wiki-sync.json'), JSON.stringify({ commit: 'evil', archive: '../hub/x.tar.gz' }))
await new Promise(done => setTimeout(done, 1500))
await archiveSearch('narwhal')
await new Promise(done => setTimeout(done, 500))
check(/outside/.test(archiveLog) && (await archiveSearch('narwhal')).length === 1, 'an archive outside the synced folder is refused, the old snapshot stays')
archived.kill()

// stdio
const stdio = spawn(process.execPath, [server, '--stdio', '--wiki', hub], { stdio: ['pipe', 'pipe', 'ignore'] })
children.push(stdio)
let out = ''
stdio.stdout.on('data', (chunk) => { out += chunk })
stdio.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } })}\n`)
stdio.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
stdio.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search', arguments: { query: '排序' } } })}\n`)
for (let tries = 0; tries < 50 && out.split('\n').filter(Boolean).length < 2; tries += 1) await new Promise(done => setTimeout(done, 100))
const replies = out.split('\n').filter(Boolean).map(line => JSON.parse(line))
check(replies.length === 2 && replies[0].id === 1 && replies[1].result.structuredContent.results[0].path === '/ranking.md', `stdio: ${out}`)
stdio.kill()

rmSync(work, { recursive: true, force: true })
console.log('mcp-smoke: ok')
