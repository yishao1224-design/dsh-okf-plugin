/**
 * What the OKF v0.3 spec says about a page's frontmatter, checked with a real
 * YAML parser: the part of `okf.js lint` that is not particular to a team wiki.
 *
 * Ported to TypeScript, and changed, from `validate.py` of the official
 * okf-generate skill (Copyright 2026 Google LLC, Apache License 2.0, see
 * skills/LICENSE.md), so lint needs no Python. The rules lint already had
 * (status values, reserved files, footnotes, links, duplicate source ids) stay
 * in toolchain.ts. `scripts/conformance-smoke.mjs` compares the two on the
 * same pages, and fails when a newer validate.py knows a check this one lacks.
 *
 * @module
 */
import { existsSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parseDocument } from 'yaml'
import { parseInstant } from './time.ts'

/** One thing the spec asks for that a file does not do. */
export interface Finding {
  readonly level: 'error' | 'warning' | 'info'
  /** The line in the file, where one is known. */
  readonly line?: number
  readonly message: string
}

/** A file's frontmatter, as YAML. */
export type Frontmatter =
  | { readonly state: 'absent' }
  | { readonly state: 'broken', readonly line: number, readonly why: string }
  | { readonly state: 'ok', readonly meta: Readonly<Record<string, unknown>> }

const ACTOR_RE = /^([^\s/:]+\/\S+|[A-Za-z][A-Za-z0-9+.-]*:\S+)$/
const SPDX_RE = /^[A-Za-z0-9.+-]+( (AND|OR|WITH) [A-Za-z0-9.+-]+)*$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i

/**
 * Whether a file opens with a frontmatter line, exactly `---` (SPEC §4).
 * @param source - the file's text.
 * @returns true when it does.
 */
export function opensFrontmatter(source: string): boolean {
  return /^\uFEFF?---(\r?\n|$)/.test(source)
}

/**
 * Parse a file's frontmatter (SPEC §4: a YAML 1.2 mapping, core schema, no
 * repeated key, no custom tag).
 * @param source - the file's text.
 * @returns the mapping, or why it cannot be read.
 */
export function readFrontmatter(source: string): Frontmatter {
  if (!opensFrontmatter(source)) return { state: 'absent' }
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/)
  const end = lines.indexOf('---', 1)
  if (end < 0) return { state: 'broken', line: 1, why: 'the closing --- line is missing' }
  // Not strict: layout every YAML reader accepts (a closing bracket at the margin) is no error.
  const doc = parseDocument(lines.slice(1, end).join('\n'), { strict: false, uniqueKeys: true, logLevel: 'silent' })
  const problem = doc.errors[0] ?? doc.warnings.find(warning => warning.code === 'TAG_RESOLVE_FAILED')
  if (problem !== undefined) {
    const at = problem.linePos?.[0].line ?? 0
    const key = /^\s*(?:-\s+)?([^:]+?)\s*:/.exec(lines[at] ?? '')?.[1]
    const why = problem.code === 'DUPLICATE_KEY'
      ? `it repeats the key '${key ?? ''}'; each key appears once`
      : `it is not valid YAML (${(problem.message.split('\n')[0] ?? '').replace(/ at line \d+, column \d+:?$/, '')}); quote a value that holds ': ' or starts with a special character`
    return { state: 'broken', line: at + 1, why }
  }
  let meta: unknown
  try {
    meta = doc.toJS()
  } catch (error) {
    return { state: 'broken', line: 1, why: `it is not valid YAML (${(error as Error).message})` }
  }
  if (meta === null || meta === undefined) return { state: 'ok', meta: {} }
  if (!isMapping(meta)) return { state: 'broken', line: 1, why: 'it is not a list of key: value lines' }
  return { state: 'ok', meta }
}

/**
 * Whether a link or path field names something inside the bundle that is not
 * there (SPEC §6). URLs and paths that leave the bundle are not checked.
 * @param value - the link target or field value.
 * @param file - the file that holds it.
 * @param root - the bundle root.
 * @returns true when it is missing.
 */
export function missingTarget(value: string, file: string, root: string): boolean {
  if (SCHEME_RE.test(value) || value.startsWith('//')) return false
  let path = value.split(/[#?]/)[0] ?? ''
  if (path === '') return false
  try {
    path = decodeURIComponent(path)
  } catch { /* keep it as written */ }
  const target = path.startsWith('/') ? join(root, path) : resolve(dirname(file), path)
  const inside = relative(resolve(root), target)
  if (inside === '..' || inside.startsWith(`..${sep}`) || resolve(inside) === inside) return false
  return !existsSync(target)
}

/**
 * Check a page's frontmatter fields (SPEC §4 to §7 and §10).
 * @param meta - the parsed frontmatter.
 * @param body - the page's Markdown.
 * @param missing - whether a path field's value names a missing file of the bundle.
 * @returns the findings.
 */
export function checkFields(meta: Readonly<Record<string, unknown>>, body: string, missing: (value: string) => boolean): Finding[] {
  const out: Finding[] = []
  const warn = (message: string): void => { out.push({ level: 'warning', message }) }
  const actor = (field: string, value: unknown): void => {
    if (typeof value !== 'string' || !ACTOR_RE.test(value)) warn(`${field} ${show(value)} is not an actor: write <tool>/<model>, or <scheme>:<id> such as human:<id>`)
  }
  const time = (field: string, value: unknown): number | undefined => {
    const at = instant(value)
    if (at === undefined) warn(`${field} ${show(value)} is not a date-time with an offset ("2026-06-30T14:00:00Z") or a date ("2026-06-30")`)
    return at
  }
  /** Times that are compared with each other need more than a day. */
  const exact = (field: string, value: unknown): number | undefined => {
    const at = time(field, value)
    if (at !== undefined && DATE_RE.test(String(value))) warn(`${field} is only a date; write a date-time, because readers compare generated.at with verified[].at`)
    return at
  }
  const path = (field: string, value: unknown): void => {
    if (typeof value === 'string' && value !== '' && missing(value)) warn(`${field} ${value} does not exist in the bundle`)
  }
  const window = (field: string, value: unknown): void => {
    if (!isMapping(value) || blank(value.from) || blank(value.to)) {
      warn(`${field} is a { from, to } pair of dates`)
      return
    }
    time(`${field}.from`, value.from)
    time(`${field}.to`, value.to)
  }

  for (const key of ['type', 'title', 'description', 'status']) {
    const value = meta[key]
    if (value !== null && value !== undefined && typeof value !== 'string') warn(`quote ${key}: YAML reads ${show(value)} as ${Array.isArray(value) ? 'a list' : `a ${typeof value === 'object' ? 'mapping' : typeof value}`}, not text`)
  }
  const tags = meta.tags
  if (!blank(tags) && !Array.isArray(tags)) warn(`tags ${show(tags)} is not a list; write tags: [a, b]`)
  path('superseded_by', meta.superseded_by)
  path('resource', meta.resource)

  // Who wrote it, and who checked it since (SPEC §5.2, §5.3).
  let written: number | undefined
  const generated = meta.generated
  if (!blank(generated)) {
    if (!isMapping(generated) || blank(generated.by)) warn('generated needs a by field: { by: "<tool>/<model>", at: "<date-time>" }')
    else {
      actor('generated.by', generated.by)
      if (!blank(generated.at)) written = exact('generated.at', generated.at)
    }
  }
  const checked: number[] = []
  for (const [index, event] of asList(meta.verified).entries()) {
    const field = `verified[${String(index)}]`
    if (!isMapping(event) || blank(event.by) || blank(event.at)) {
      warn(`${field} needs both by and at, so readers ignore it`)
      continue
    }
    actor(`${field}.by`, event.by)
    const at = exact(`${field}.at`, event.at)
    if (at !== undefined) checked.push(at)
  }
  if (written !== undefined && checked.length > 0 && checked.every(at => at < (written ?? 0))) out.push({ level: 'info', message: 'verified only before its last change, so it counts as unverified' })
  if (!blank(meta.stale_after) && instant(meta.stale_after) === undefined) warn(`stale_after ${show(meta.stale_after)} does not parse, so readers treat the page as stale`)

  // What it rests on (SPEC §5.1).
  if (!blank(meta.usage_window)) window('usage_window', meta.usage_window)
  for (const [index, entry] of asList(meta.sources).entries()) {
    const field = `sources[${String(index)}]`
    if (!isMapping(entry)) {
      warn(`${field} is not a mapping, so readers ignore it; write - { id: …, resource: … }`)
      continue
    }
    if (blank(entry.resource)) {
      out.push({ level: 'error', message: `${field} has no 'resource'` })
      continue
    }
    if (!blank(entry.author)) actor(`${field}.author`, entry.author)
    if (!blank(entry.last_modified)) time(`${field}.last_modified`, entry.last_modified)
    if (!blank(entry.usage_window)) window(`${field}.usage_window`, entry.usage_window)
    if (!blank(entry.usage_count) && blank(entry.usage_window) && blank(meta.usage_window)) warn(`${field}.usage_count needs a usage_window that says over which period`)
  }

  if (meta.type === 'Attested Computation') {
    if (blank(meta.runtime)) warn('an Attested Computation needs runtime')
    const blocks = computationBlocks(body)
    path('computation', meta.computation)
    if (!blank(meta.computation)) {
      if (blocks > 0) warn('it has a computation field, so its Computation section holds no code block too')
    } else if (blocks !== 1) warn(blocks === 0 ? 'no computation: neither a computation field nor a code block in a Computation section' : `put one code block in the Computation section; readers use the first of ${String(blocks)}`)
    for (const [index, entry] of asList(meta.parameters).entries()) {
      if (!isMapping(entry) || blank(entry.name) || blank(entry.type)) warn(`parameters[${String(index)}] needs name and type`)
    }
    for (const key of ['executor', 'attester']) {
      const value = meta[key]
      if (blank(value)) continue
      if (!isMapping(value) || blank(value.resource)) {
        warn(`${key} is a mapping with a resource field`)
        continue
      }
      if (key === 'executor' && !Array.isArray(value.receipt)) warn('executor.receipt lists the fields a run returns')
      path(`${key}.resource`, value.resource)
    }
    if (blank(meta.attester)) out.push({ level: 'info', message: 'without an attester, readers cannot show its values as attested' })
  }
  return out
}

/**
 * Check the root index.md's frontmatter (SPEC §8.1), beyond its version.
 * @param meta - the parsed frontmatter.
 * @param missing - whether a path names a missing file of the bundle.
 * @returns the findings.
 */
export function checkRootIndex(meta: Readonly<Record<string, unknown>>, missing: (value: string) => boolean): Finding[] {
  const out: Finding[] = []
  if (!blank(meta.okf_version) && typeof meta.okf_version !== 'string') out.push({ level: 'warning', message: `quote okf_version: "${String(meta.okf_version)}"` })
  const license = meta.license
  if (typeof license === 'string' && license !== '' && !SPDX_RE.test(license) && missing(license)) out.push({ level: 'warning', message: `license ${show(license)} is neither an SPDX expression (CC-BY-4.0) nor a file in the bundle` })
  return out
}

/**
 * The code blocks in a page's Computation section, up to the next heading of
 * the same or a higher level (SPEC §10.3).
 * @param body - the page's Markdown.
 * @returns how many.
 */
function computationBlocks(body: string): number {
  let level: number | undefined
  let fence: string | undefined
  let count = 0
  for (const line of body.split(/\r?\n/)) {
    const stripped = line.trimStart()
    if (fence !== undefined) {
      if (stripped.startsWith(fence)) fence = undefined
      continue
    }
    if (/^(```|~~~)/.test(stripped)) {
      fence = stripped.slice(0, 3)
      if (level !== undefined) count += 1
      continue
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading === null) continue
    const depth = heading[1]?.length ?? 1
    if (level !== undefined && depth <= level) break
    if (level === undefined && heading[2]?.trim().toLowerCase() === 'computation') level = depth
  }
  return count
}

/** The spec's two timestamp forms, `T` between date and time included. */
function instant(value: unknown): number | undefined {
  return typeof value === 'string' && !/\s/.test(value) ? parseInstant(value) : undefined
}

/** Null, an empty string and an empty list mean an absent key (SPEC §11.2). */
function blank(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
}

/** One item stands for a list with one item (SPEC §11.2). */
function asList(value: unknown): readonly unknown[] {
  return blank(value) ? [] : Array.isArray(value) ? value as readonly unknown[] : [value]
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A value as a message quotes it. */
function show(value: unknown): string {
  return typeof value === 'string' ? `'${value}'` : JSON.stringify(value) ?? String(value)
}
