/**
 * `wiki-mcp.js`: a read-only MCP server for the team wiki.
 *
 *     node wiki-mcp.js [--wiki DIR] [--stdio] [--port N]
 *
 * It serves the hub folder `--wiki` (env `WIKI_DIR`, default the current
 * folder): the AGENTS.md project registry and one OKF bundle per project.
 * Five tools: list_projects, search, read_page, get_sources, lint (tools.ts).
 *
 * Transports:
 * - Streamable HTTP (default): `POST /mcp`, stateless, JSON responses. Port
 *   from `--port` or `PORT` (Cloud Run sets it), default 8080. `GET /healthz`.
 *   On Cloud Run, access is enforced by Cloud Run IAM (`roles/run.invoker`)
 *   before a request reaches this process. `MCP_BEARER_TOKEN`, when set, also
 *   requires `Authorization: Bearer <token>` (for hosts without IAM).
 *   Browser `Origin`s are refused unless listed in `MCP_ALLOWED_ORIGINS`.
 * - stdio (`--stdio`): newline-delimited JSON-RPC, for a local clone of the hub.
 *
 * Node built-ins only, like the rest of the plugin.
 *
 * @module
 */

import { timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { TOOLCHAIN_VERSION } from '../okf/toolchain.ts'
import { callTool, TOOLS } from './tools.ts'
import { WikiStore } from './wiki.ts'

const SERVER_NAME = 'team-wiki'
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const MAX_BODY = 1024 * 1024

const INSTRUCTIONS = [
  "The team wiki: one OKF knowledge bundle per project. Start with list_projects (or search across all projects), read the best hits with read_page, and cite each page you use by its project and path (or URL).",
  "Every page carries its trust. Say so in your answer when a page is unreviewed, a draft, flagged needs-review, overdue for review, or deprecated; prefer reviewed pages when they disagree.",
  "This server is read-only. To change the wiki, propose a pull request to the hub repository.",
].join(' ')

/** A JSON-RPC message. */
interface RpcMessage {
  readonly jsonrpc?: string
  readonly id?: string | number | null
  readonly method?: string
  readonly params?: Record<string, unknown>
}

/** A JSON-RPC response. */
type RpcResponse = { jsonrpc: '2.0', id: string | number | null, result: unknown } | { jsonrpc: '2.0', id: string | number | null, error: { code: number, message: string } }

/**
 * Log a line to stderr (stdout carries the stdio protocol; Cloud Run collects both).
 * @param line - the line.
 */
function log(line: string): void {
  process.stderr.write(`[wiki-mcp] ${line}\n`)
}

/**
 * Handle one JSON-RPC message.
 * @param store - the wiki.
 * @param message - the request or notification.
 * @returns the response, or undefined for a notification.
 */
export async function handle(store: WikiStore, message: RpcMessage): Promise<RpcResponse | undefined> {
  const id = message.id
  const isRequest = id !== undefined && id !== null
  const fail = (code: number, text: string): RpcResponse | undefined => isRequest ? { jsonrpc: '2.0', id, error: { code, message: text } } : undefined
  if (typeof message !== 'object' || message === null || typeof message.method !== 'string') {
    // A response from the client (we send no requests) or garbage.
    return isRequest ? { jsonrpc: '2.0', id, error: { code: -32600, message: 'invalid request' } } : undefined
  }
  if (!isRequest) return undefined // notifications/initialized, cancelled, …
  const ok = (result: unknown): RpcResponse => ({ jsonrpc: '2.0', id, result })
  switch (message.method) {
    case 'initialize': {
      const asked = typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : ''
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: 'Team wiki', version: TOOLCHAIN_VERSION },
        instructions: INSTRUCTIONS,
      })
    }
    case 'ping': return ok({})
    case 'tools/list': return ok({ tools: TOOLS })
    case 'tools/call': {
      const name = message.params?.name
      if (typeof name !== 'string') return fail(-32602, "tools/call needs a 'name'")
      if (!TOOLS.some(tool => tool.name === name)) return fail(-32602, `unknown tool '${name}'`)
      const args = message.params?.arguments
      const wiki = await store.get()
      return ok(callTool(wiki, name, typeof args === 'object' && args !== null ? args as Record<string, unknown> : {}))
    }
    case 'resources/list': return ok({ resources: [] })
    case 'prompts/list': return ok({ prompts: [] })
    default: return fail(-32601, `method not found: ${message.method}`)
  }
}

/**
 * Handle a parsed body: one message or a batch.
 * @param store - the wiki.
 * @param body - the parsed JSON.
 * @returns the reply body, or undefined when nothing needs one.
 */
async function handleBody(store: WikiStore, body: unknown): Promise<unknown> {
  const run = async (message: unknown): Promise<RpcResponse | undefined> => {
    try {
      return await handle(store, message as RpcMessage)
    } catch (error) {
      log(`error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
      const id = (message as RpcMessage | null)?.id
      return id === undefined || id === null ? undefined : { jsonrpc: '2.0', id, error: { code: -32603, message: 'internal error' } }
    }
  }
  if (Array.isArray(body)) {
    const replies = (await Promise.all(body.map(run))).filter(reply => reply !== undefined)
    return replies.length === 0 ? undefined : replies
  }
  return run(body)
}

/**
 * Compare two secrets in constant time.
 * @param a - one.
 * @param b - the other.
 * @returns true when equal.
 */
function same(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * Write a JSON reply.
 * @param res - the response.
 * @param status - HTTP status.
 * @param body - the body.
 */
function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(text)
}

/**
 * Read a request body, up to a cap.
 * @param req - the request.
 * @returns the text, or undefined when too large.
 */
async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > MAX_BODY) return undefined
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Serve Streamable HTTP.
 * @param store - the wiki.
 * @param port - the port.
 * @returns the server.
 */
export function serveHttp(store: WikiStore, port: number): ReturnType<typeof createServer> {
  const token = process.env.MCP_BEARER_TOKEN?.trim() ?? ''
  const origins = new Set((process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').map(origin => origin.trim()).filter(Boolean))
  const path = process.env.MCP_PATH ?? '/mcp'
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname === '/healthz' || url.pathname === '/') {
        if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' })
        try {
          const wiki = await store.get()
          return send(res, 200, { ok: true, projects: wiki.projects.length, pages: wiki.pages.length, loaded_at: wiki.loadedAt, ...wiki.stamp?.commit === undefined ? {} : { commit: wiki.stamp.commit } })
        } catch (error) {
          return send(res, 503, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      }
      if (url.pathname !== path) return send(res, 404, { error: 'not found' })
      // DNS-rebinding guard (MCP transport spec): refuse unknown browser origins.
      const origin = req.headers.origin
      if (origin !== undefined && !origins.has(origin) && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
        return send(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'origin not allowed' } })
      }
      if (token !== '') {
        const given = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1]?.trim() ?? ''
        if (!same(given, token)) {
          res.setHeader('www-authenticate', 'Bearer')
          return send(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'unauthorized' } })
        }
      }
      if (req.method !== 'POST') {
        // Stateless server: no server-initiated stream (GET) and no sessions (DELETE).
        res.setHeader('allow', 'POST')
        return send(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'method not allowed' } })
      }
      const raw = await readBody(req)
      if (raw === undefined) return send(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'body too large' } })
      let body: unknown
      try {
        body = JSON.parse(raw)
      } catch {
        return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
      }
      const reply = await handleBody(store, body)
      if (reply === undefined) {
        res.writeHead(202)
        return res.end()
      }
      return send(res, 200, reply)
    })().catch((error: unknown) => {
      log(`http error: ${error instanceof Error ? error.message : String(error)}`)
      if (!res.headersSent) send(res, 500, { error: 'internal error' })
    })
  })
  server.listen(port, () => log(`serving ${store.hub} on :${port}${path}`))
  return server
}

/**
 * Serve stdio: one JSON-RPC message per line.
 * @param store - the wiki.
 */
export function serveStdio(store: WikiStore): void {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  lines.on('line', (line) => {
    if (line.trim() === '') return
    void (async () => {
      let body: unknown
      try {
        body = JSON.parse(line)
      } catch {
        process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })}\n`)
        return
      }
      const reply = await handleBody(store, body)
      if (reply !== undefined) process.stdout.write(`${JSON.stringify(reply)}\n`)
    })()
  })
  log(`serving ${store.hub} on stdio`)
}

/**
 * Read the command line and start.
 * @param argv - the arguments after the script.
 */
function main(argv: readonly string[]): void {
  const flag = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`)
    if (index >= 0) return argv[index + 1]
    return argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
  }
  if (argv.includes('--version')) {
    console.log(`wiki-mcp ${TOOLCHAIN_VERSION}`)
    return
  }
  const hub = resolve(flag('wiki') ?? process.env.WIKI_DIR ?? process.cwd())
  const refresh = Number(process.env.WIKI_REFRESH_SECONDS ?? '60')
  const cache = process.env.WIKI_CACHE_DIR
  const store = new WikiStore(hub, (Number.isFinite(refresh) && refresh > 0 ? refresh : 60) * 1000, log, ...cache === undefined || cache === '' ? [] : [resolve(cache)])
  // Load at start, so the first call is fast and a bad mount shows in the logs.
  void store.get().catch((error: unknown) => log(error instanceof Error ? error.message : String(error)))
  if (argv.includes('--stdio')) serveStdio(store)
  else serveHttp(store, Number(flag('port') ?? process.env.PORT ?? '8080'))
}

main(process.argv.slice(2))
