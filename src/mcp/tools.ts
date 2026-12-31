/**
 * The wiki MCP server's tools: five read-only views of the team wiki.
 *
 * Every page a tool returns carries its trust: whether a person reviewed it,
 * its lifecycle stage and whether its `stale_after` has passed, so an agent
 * can say how far to rely on an answer (the okf-consume skill's rule).
 *
 * @module
 */

import { describeReview } from '../host/review.ts'
import type { Page, Project, Snapshot } from './wiki.ts'

/** A tool's result: text for any client, structured data for those that take it. */
export interface ToolResult {
  readonly content: Array<{ type: 'text', text: string }>
  readonly structuredContent?: Record<string, unknown>
  readonly isError?: boolean
}

/** A tool definition as `tools/list` reports it. */
export interface ToolDef {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
  readonly annotations: Record<string, unknown>
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }

const PROJECT = { type: 'string', description: 'Project name or bundle folder, as list_projects gives it.' }
const PATH = { type: 'string', description: "Page path inside the project's bundle, e.g. /payments/refunds.md (as search gives it)." }

export const TOOLS: ToolDef[] = [
  {
    name: 'list_projects',
    title: 'List wiki projects',
    description: "List the team wiki's projects (from the hub's AGENTS.md registry) with their summary, owner, code repository (or repositories) and page counts. Start here to find which project a question belongs to.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'List wiki projects', ...READ_ONLY },
  },
  {
    name: 'search',
    title: 'Search the wiki',
    description: 'Keyword search (BM25) over page titles, descriptions, tags, headings and text; a part of a code name finds the whole (Workbench finds WikiWorkbench), and English singular and plural match. Each hit carries its trust: reviewed or not, lifecycle stage, and whether it is overdue for review. Deprecated and archived pages are left out unless asked for; when one matches, the page that replaced it is returned, with the old page in `replaces`. Read the best hits with read_page before answering.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for: keywords or a short question.' },
        project: { ...PROJECT, description: 'Only this project (optional).' },
        type: { type: 'string', description: 'Only pages of this OKF type, e.g. Concept, Runbook, Decision, Query (optional).' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
        reviewed_only: { type: 'boolean', default: false, description: 'Only pages a person has reviewed.' },
        include_deprecated: { type: 'boolean', default: false, description: 'Also return deprecated and archived pages.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { title: 'Search the wiki', ...READ_ONLY },
  },
  {
    name: 'read_page',
    title: 'Read a wiki page',
    description: "Read one page: its frontmatter, trust, body, the pages it links to and the pages linking to it. Also reads a bundle's index.md (its catalog), SCHEMA.md (its conventions) and log.md (recent changes).",
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT,
        path: PATH,
        max_chars: { type: 'integer', minimum: 1000, maximum: 200000, default: 60000, description: 'Cut the text after this many characters.' },
      },
      required: ['project', 'path'],
      additionalProperties: false,
    },
    annotations: { title: 'Read a wiki page', ...READ_ONLY },
  },
  {
    name: 'get_sources',
    title: 'Get page sources',
    description: "The sources a page cites (its OKF `sources` entries): URLs, code files pinned to a commit, and files kept in the bundle. Use them to check a claim or to open the code it describes.",
    inputSchema: {
      type: 'object',
      properties: { project: PROJECT, path: PATH },
      required: ['project', 'path'],
      additionalProperties: false,
    },
    annotations: { title: 'Get page sources', ...READ_ONLY },
  },
  {
    name: 'lint',
    title: 'Check wiki health',
    description: "Health check of a project's bundle (okf.js lint): broken links, missing frontmatter, overdue reviews, orphans. Without a project, a summary for every project.",
    inputSchema: {
      type: 'object',
      properties: {
        project: { ...PROJECT, description: 'The project; leave out for a summary of all projects.' },
        max_findings: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Check wiki health', ...READ_ONLY },
  },
]

/** A tool input problem, reported to the caller as a tool error. */
export class ToolInputError extends Error {}

/**
 * The trust of a page, for tool output.
 * @param page - the page.
 * @returns the fields.
 */
export function trust(page: Page): Record<string, unknown> {
  const flags: string[] = []
  if (page.review.state !== 'reviewed') flags.push('unreviewed')
  if (page.stage === 'draft') flags.push('draft')
  if (page.stage === 'needs_review') flags.push('needs-review')
  if (page.freshness === 'stale' && page.stage !== 'deprecated' && page.stage !== 'archived') flags.push('overdue-review')
  if (page.stage === 'deprecated' || page.stage === 'archived') flags.push(page.stage)
  return {
    reviewed: page.review.state === 'reviewed',
    tier: page.review.tier,
    ...page.review.reviewer === undefined ? {} : { reviewer: page.review.reviewer, reviewed_at: page.review.reviewedAt },
    status: page.status,
    ...page.stage === undefined ? {} : { stage: page.stage },
    ...page.staleAfter === undefined ? {} : { stale_after: page.staleAfter },
    overdue: page.freshness === 'stale',
    flags,
    summary: `${describeReview(page.review)}${page.freshness === 'stale' ? `, overdue for review since ${page.staleAfter ?? '?'}` : ''}`,
  }
}

/**
 * Read a string argument.
 * @param args - the arguments.
 * @param key - the key.
 * @param required - whether it must be present.
 * @returns the value.
 */
function str(args: Record<string, unknown>, key: string, required: true): string
function str(args: Record<string, unknown>, key: string, required?: false): string | undefined
function str(args: Record<string, unknown>, key: string, required = false): string | undefined {
  const value = args[key]
  if (value === undefined || value === null || value === '') {
    if (required) throw new ToolInputError(`'${key}' is required`)
    return undefined
  }
  if (typeof value !== 'string') throw new ToolInputError(`'${key}' must be a string`)
  return value
}

/**
 * Read an integer argument.
 * @param args - the arguments.
 * @param key - the key.
 * @param fallback - the default.
 * @param max - the cap.
 * @returns the value.
 */
function int(args: Record<string, unknown>, key: string, fallback: number, max: number): number {
  const value = args[key]
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ToolInputError(`'${key}' must be a number`)
  return Math.max(1, Math.min(Math.floor(value), max))
}

/**
 * Find the project an argument names.
 * @param wiki - the snapshot.
 * @param name - the argument.
 * @returns the project.
 */
function projectOf(wiki: Snapshot, name: string): Project {
  const project = wiki.project(name)
  if (project === undefined) throw new ToolInputError(`no project '${name}'; known: ${wiki.projects.map(item => item.name).join(', ') || '(none)'}`)
  return project
}

/**
 * A result whose text is the JSON of its data.
 * @param data - the data.
 * @returns the result.
 */
function json(data: Record<string, unknown>): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data }
}

/**
 * Run a tool.
 * @param wiki - the snapshot to answer from.
 * @param name - the tool.
 * @param args - its arguments.
 * @returns the result.
 */
export function callTool(wiki: Snapshot, name: string, args: Record<string, unknown>): ToolResult {
  try {
    switch (name) {
      case 'list_projects': return listProjects(wiki)
      case 'search': return search(wiki, args)
      case 'read_page': return readPage(wiki, args)
      case 'get_sources': return getSources(wiki, args)
      case 'lint': return lintTool(wiki, args)
      default: throw new ToolInputError(`unknown tool '${name}'`)
    }
  } catch (error) {
    if (!(error instanceof ToolInputError)) throw error
    return { content: [{ type: 'text', text: error.message }], isError: true }
  }
}

/**
 * `list_projects`.
 * @param wiki - the snapshot.
 * @returns the result.
 */
function listProjects(wiki: Snapshot): ToolResult {
  const projects = wiki.projects.map((project) => {
    const pages = wiki.pages.filter(page => page.project === project.name)
    return {
      name: project.name,
      bundle: project.bundle === '' ? '/' : `${project.bundle}/`,
      ...project.summary === undefined ? {} : { summary: project.summary },
      ...project.owner === undefined ? {} : { owner: project.owner },
      // One repository keeps the field clients already know.
      ...project.repos === undefined ? {} : project.repos.length === 1 ? { repo: project.repos[0] } : { repos: project.repos },
      pages: pages.length,
      reviewed: pages.filter(page => page.review.state === 'reviewed').length,
      overdue: pages.filter(page => page.freshness === 'stale').length,
    }
  })
  return json({
    projects,
    ...wiki.stamp?.commit === undefined ? {} : { commit: wiki.stamp.commit },
    ...wiki.stamp?.synced_at === undefined ? {} : { synced_at: wiki.stamp.synced_at },
  })
}

/**
 * `search`.
 * @param wiki - the snapshot.
 * @param args - the arguments.
 * @returns the result.
 */
function search(wiki: Snapshot, args: Record<string, unknown>): ToolResult {
  const query = str(args, 'query', true)
  const project = str(args, 'project')
  if (project !== undefined) projectOf(wiki, project)
  const type = str(args, 'type')
  const hits = wiki.search(query, {
    ...project === undefined ? {} : { project },
    ...type === undefined ? {} : { type },
    limit: int(args, 'limit', 10, 50),
    reviewedOnly: args.reviewed_only === true,
    includeDeprecated: args.include_deprecated === true,
  })
  return json({
    query,
    results: hits.map((hit) => {
      const owner = wiki.project(hit.page.project)
      const url = owner === undefined ? undefined : wiki.webUrl(owner, hit.page.path)
      return {
        project: hit.page.project,
        path: hit.page.path,
        title: hit.page.title,
        description: hit.page.description,
        type: hit.page.type,
        score: Math.round(hit.score * 1000) / 1000,
        trust: trust(hit.page),
        snippet: hit.snippet,
        ...hit.replaces.length === 0 ? {} : { replaces: hit.replaces },
        ...url === undefined ? {} : { url },
      }
    }),
  })
}

/**
 * Cut text to a length.
 * @param text - the text.
 * @param max - the most characters.
 * @returns the text and whether it was cut.
 */
function cut(text: string, max: number): { text: string, truncated: boolean } {
  return text.length <= max ? { text, truncated: false } : { text: `${text.slice(0, max)}\n\n… (cut at ${max} characters)`, truncated: true }
}

/**
 * `read_page`.
 * @param wiki - the snapshot.
 * @param args - the arguments.
 * @returns the result.
 */
function readPage(wiki: Snapshot, args: Record<string, unknown>): ToolResult {
  const project = projectOf(wiki, str(args, 'project', true))
  const path = str(args, 'path', true)
  const max = int(args, 'max_chars', 60_000, 200_000)
  const page = wiki.page(project, path)
  if (page === undefined) {
    const file = wiki.raw(project, path)
    if (file === undefined) throw new ToolInputError(`no page '${path}' in ${project.name}; use search, or read_page on /index.md for the catalog`)
    const body = cut(file.text, max)
    const url = wiki.webUrl(project, file.path)
    return {
      content: [{ type: 'text', text: body.text }],
      structuredContent: { project: project.name, path: file.path, kind: 'file', truncated: body.truncated, ...url === undefined ? {} : { url } },
    }
  }
  const t = trust(page)
  const body = cut(page.body.replace(/^\s+/, ''), max)
  const url = wiki.webUrl(project, page.path)
  const backlinks = wiki.backlinksOf(page)
  const header = [
    `# ${page.title}`,
    '',
    `Project: ${page.project} · Path: ${page.path} · Type: ${page.type}`,
    `Trust: ${String(t.summary)}${(t.flags as string[]).length > 0 ? ` [${(t.flags as string[]).join(', ')}]` : ''}`,
    ...page.description === '' ? [] : [`Description: ${page.description}`],
    ...url === undefined ? [] : [`URL: ${url}`],
    '',
    '---',
    '',
  ].join('\n')
  const footer = [
    '',
    '---',
    page.links.length === 0 ? 'Links to: (none)' : `Links to: ${page.links.join(', ')}`,
    backlinks.length === 0 ? 'Linked from: (none)' : `Linked from: ${backlinks.join(', ')}`,
  ].join('\n')
  return {
    content: [{ type: 'text', text: `${header}${body.text}\n${footer}` }],
    structuredContent: {
      project: page.project,
      path: page.path,
      kind: 'page',
      title: page.title,
      description: page.description,
      type: page.type,
      tags: page.tags,
      ...page.review.generatedAt === undefined ? {} : { generated_at: page.review.generatedAt },
      trust: t,
      links: page.links,
      backlinks,
      truncated: body.truncated,
      ...url === undefined ? {} : { url },
    },
  }
}

/**
 * `get_sources`.
 * @param wiki - the snapshot.
 * @param args - the arguments.
 * @returns the result.
 */
function getSources(wiki: Snapshot, args: Record<string, unknown>): ToolResult {
  const project = projectOf(wiki, str(args, 'project', true))
  const path = str(args, 'path', true)
  const page = wiki.page(project, path)
  if (page === undefined) throw new ToolInputError(`no page '${path}' in ${project.name}`)
  return json({ project: page.project, path: page.path, title: page.title, trust: trust(page), sources: wiki.sources(page) })
}

/**
 * `lint`.
 * @param wiki - the snapshot.
 * @param args - the arguments.
 * @returns the result.
 */
function lintTool(wiki: Snapshot, args: Record<string, unknown>): ToolResult {
  const name = str(args, 'project')
  const max = int(args, 'max_findings', 100, 500)
  if (name === undefined) {
    return json({
      projects: wiki.projects.map((project) => {
        const report = wiki.lint(project)
        return { name: project.name, pages: report.concepts, errors: report.errors.length, warnings: report.warnings.length, infos: report.infos.length }
      }),
    })
  }
  const project = projectOf(wiki, name)
  const report = wiki.lint(project)
  return json({
    project: project.name,
    pages: report.concepts,
    healthy: report.errors.length === 0,
    errors: report.errors.slice(0, max),
    warnings: report.warnings.slice(0, max),
    infos: report.infos.slice(0, max),
    counts: { errors: report.errors.length, warnings: report.warnings.length, infos: report.infos.length },
  })
}
