/**
 * Review state of a wiki page, and the frontmatter stamp an agent edit leaves.
 *
 * The bundle has no separate "reviewed" field. A page's OKF v0.3 trust tier
 * (SPEC §5.3) comes from its *current* `verified` events, those whose `at` is
 * on or after `generated.at` (all of them when `generated` is absent):
 * none is `unverified`, only non-`human:` actors is `machine-confirmed`, and a
 * `human:<id>` actor is `human-reviewed`. Earlier events stay in the file as
 * history ("verified before the last change").
 *
 * A page counts as **reviewed** on the Team Wiki page when it is
 * human-reviewed and current knowledge: `status: stable` (or no status, which
 * OKF reads as stable), without the `needs-review` tag (and, on a page that
 * still carries the retired `lifecycle` key, `lifecycle: active`).
 *
 * Everything else is **unreviewed**. An agent edit therefore resets a page to
 * unreviewed by construction: it replaces `generated` with `{ by: <agent>, at:
 * now }`, sets `status: draft` (dropping a legacy `lifecycle` key), and keeps
 * `verified` as history. A `human:` event is written by Mark reviewed, or by
 * an agent only when that person confirmed the content and gave their id
 * (the okf-generate skill's rule).
 *
 * The Host ships with no YAML library, so this edits the frontmatter as text,
 * one top-level key block at a time, and leaves every other key untouched.
 */

import { pageStage, REVIEW_TAG, type PageStage } from './stage.ts'
import { instantText, parseInstant } from '../okf/time.ts'

/** OKF v0.3 trust tiers (SPEC §5.3). */
export type TrustTier = 'unverified' | 'machine-confirmed' | 'human-reviewed'

/** A page's review state. */
export interface ReviewState {
  readonly state: 'reviewed' | 'unreviewed'
  /** The OKF trust tier, from current verification events only. */
  readonly tier: TrustTier
  /** True when `verified` events exist but all are older than `generated.at`. */
  readonly verifiedBeforeChange?: boolean
  /** The lifecycle stage (see stage.ts); an overdue `stale_after` is not counted here. */
  readonly stage?: PageStage
  readonly reviewer?: string
  readonly reviewedAt?: string
  readonly generatedBy?: string
  readonly generatedAt?: string
}

/** One `sources` entry of a page. */
export interface SourceRef {
  /** Bundle-relative (`/sources/…`), document-relative (`../../x`), or a URL. */
  readonly resource: string
  readonly id?: string
  readonly title?: string
  /** The pinned git blob sha (an extension key that `okf.js drift` checks): for a file in a git repository. */
  readonly blob?: string
  /** The pinned SHA-256 of the file's bytes (an extension key that `okf.js drift` checks): for a local file or one kept under `sources/`. */
  readonly sha256?: string
}

/** A file split at its frontmatter. */
export interface SplitPage {
  /** The lines between the `---` fences. */
  readonly block: string[]
  /** Everything after the closing fence. */
  readonly body: string
  /** The line ending the file uses. */
  readonly eol: string
}

/**
 * Split a markdown file into its frontmatter lines and body.
 * @param source - the file.
 * @returns the split, or undefined when the file has no frontmatter.
 */
export function splitPage(source: string): SplitPage | undefined {
  const text = source.replace(/^﻿/, '')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const open = /^---[ \t]*\r?\n/.exec(text)
  if (open === null) return undefined
  const rest = text.slice(open[0].length)
  const close = /^---[ \t]*(\r?\n|$)/m.exec(rest)
  if (close === null) return undefined
  const block = rest.slice(0, close.index).replace(/\r?\n$/, '')
  return { block: block === '' ? [] : block.split(/\r?\n/), body: rest.slice(close.index + close[0].length), eol }
}

/**
 * Put a split page back together.
 * @param page - the split.
 * @returns the file.
 */
export function joinPage(page: SplitPage): string {
  return ['---', ...page.block, '---', ''].join(page.eol) + page.body
}

/** One top-level key with the lines that belong to it. */
interface KeyBlock {
  readonly key: string | undefined
  readonly lines: string[]
}

/**
 * Group frontmatter lines by top-level key. Comment and blank lines stay with
 * the key above them; lines before the first key form a keyless block.
 * @param lines - the frontmatter lines.
 * @returns the blocks in order.
 */
function blocks(lines: readonly string[]): KeyBlock[] {
  const out: KeyBlock[] = []
  for (const line of lines) {
    const match = /^([A-Za-z_][\w-]*)\s*:/.exec(line)
    if (match !== null) out.push({ key: match[1], lines: [line] })
    else if (out.length === 0) out.push({ key: undefined, lines: [line] })
    else out[out.length - 1]?.lines.push(line)
  }
  return out
}

/**
 * The lines of one top-level key.
 * @param lines - the frontmatter lines.
 * @param key - the key.
 * @returns its lines, or undefined when absent.
 */
export function keyLines(lines: readonly string[], key: string): string[] | undefined {
  return blocks(lines).find(block => block.key === key)?.lines
}

/**
 * Remove top-level keys with every line that belongs to them.
 * @param lines - the frontmatter lines.
 * @param keys - the keys.
 * @returns the new frontmatter lines.
 */
export function dropKeys(lines: readonly string[], keys: readonly string[]): string[] {
  return blocks(lines).filter(block => block.key === undefined || !keys.includes(block.key)).flatMap(block => block.lines)
}

/**
 * The `tags` list, inline (`[a, b]`), block (`- a`) or a single scalar.
 * @param lines - the frontmatter lines.
 * @returns the tags.
 */
export function tagsIn(lines: readonly string[]): string[] {
  const own = keyLines(lines, 'tags')
  if (own === undefined) return []
  const head = scalar((own[0] ?? '').replace(/^tags\s*:/, '')) ?? ''
  const unquote = (value: string): string => value.trim().replace(/^(['"])(.*)\1$/, '$2')
  if (head.startsWith('[')) return head.replace(/^\[|\]$/g, '').split(',').map(unquote).filter(tag => tag !== '')
  if (head !== '') return [unquote(head)]
  return own.slice(1).flatMap(line => {
    const item = /^\s*-\s*(.*)$/.exec(line)
    const value = item === null ? undefined : scalar(item[1] ?? '')
    return value === undefined ? [] : [unquote(value)]
  })
}

/**
 * Replace or add top-level keys.
 * @param lines - the frontmatter lines.
 * @param values - key → the replacement lines (the first starts with `key:`).
 * @returns the new frontmatter lines. New keys go at the end, in the given order.
 */
export function setKeys(lines: readonly string[], values: Readonly<Record<string, readonly string[]>>): string[] {
  const all = blocks(lines)
  const done = new Set<string>()
  const out: string[] = []
  for (const block of all) {
    const replacement = block.key === undefined ? undefined : values[block.key]
    if (replacement === undefined || block.key === undefined) {
      out.push(...block.lines)
      continue
    }
    if (done.has(block.key)) continue
    done.add(block.key)
    // Keep trailing comments/blank lines that followed the old value.
    const trailing: string[] = []
    for (let index = block.lines.length - 1; index > 0; index -= 1) {
      const line = block.lines[index] ?? ''
      if (line.trim() === '' || /^#/.test(line)) trailing.unshift(line)
      else break
    }
    out.push(...replacement, ...trailing)
  }
  for (const [key, replacement] of Object.entries(values)) {
    if (!done.has(key)) out.push(...replacement)
  }
  return out
}

/**
 * Read a scalar, dropping quotes and a trailing comment.
 * @param raw - the text after `key:`.
 * @returns the value, or undefined when blank.
 */
function scalar(raw: string): string | undefined {
  const text = raw.replace(/\s+#.*$/, '').trim()
  if (text === '' || text === '~' || text === 'null') return undefined
  const quoted = /^(['"])(.*)\1$/.exec(text)
  return quoted === null ? text : quoted[2]
}

/**
 * Read `{ by, at }` from either flow style (`{by: x, at: y}`) or block style
 * (`by: x` / `at: y` on their own lines).
 * @param lines - the lines holding one actor record.
 * @returns the fields found.
 */
function actor(lines: readonly string[]): { by?: string, at?: string } {
  const joined = lines.join('\n')
  const out: { by?: string, at?: string } = {}
  for (const field of ['by', 'at'] as const) {
    const match = new RegExp(`(?:^|[\\s{,-])${field}\\s*:\\s*([^,}\\n]+)`).exec(joined)
    const value = match === null ? undefined : scalar(match[1] ?? '')
    if (value !== undefined) out[field] = value
  }
  return out
}

/**
 * Read the `verified` list: one actor record per `- ` item.
 * @param lines - the key's lines.
 * @returns the records in file order.
 */
function verifiedEntries(lines: readonly string[]): { by?: string, at?: string }[] {
  const head = lines[0] ?? ''
  const inline = /^verified\s*:\s*\[(.*)\]\s*$/.exec(head)
  if (inline !== null) return [...(inline[1] ?? '').matchAll(/\{[^}]*\}/g)].map(match => actor([match[0]]))
  // One verifier may be written as a bare mapping (SPEC §5.2): a list of one.
  const bare = /^verified\s*:\s*(\{.*\})\s*$/.exec(head)
  if (bare !== null) return [actor([bare[1] ?? ''])]
  if (lines.length > 1 && lines.slice(1).every(line => !/^\s*-/.test(line))) return [actor(lines.slice(1))]
  const items: string[][] = []
  for (const line of lines.slice(1)) {
    if (/^\s*-/.test(line)) items.push([line])
    else if (items.length > 0 && line.trim() !== '') items[items.length - 1]?.push(line)
  }
  return items.map(actor)
}

/**
 * A page's `sources` entries (OKF mappings with a `resource`), block or flow style.
 * @param source - the file.
 * @returns each entry's `resource`, `id` and `title`, in file order; entries without a `resource` are left out.
 */
export function sourceEntries(source: string): SourceRef[] {
  const page = splitPage(source)
  const lines = page === undefined ? undefined : keyLines(page.block, 'sources')
  if (lines === undefined) return []
  const items: string[][] = []
  const inline = /^sources\s*:\s*\[(.*)\]\s*$/.exec(lines[0] ?? '')
  if (inline !== null) {
    for (const match of (inline[1] ?? '').matchAll(/\{[^}]*\}|[^,{}\s][^,{}]*/g)) items.push([match[0]])
  } else {
    for (const line of lines.slice(1)) {
      if (/^\s*-/.test(line)) items.push([line.replace(/^(\s*)-\s*/, '$1  ')])
      else if (items.length > 0 && line.trim() !== '') items[items.length - 1]?.push(line)
    }
  }
  const out: SourceRef[] = []
  for (const item of items) {
    const joined = item.join('\n').trim()
    if (!/^\{|\w+\s*:/.test(joined)) {
      // A legacy bare string: the resource itself.
      const bare = scalar(joined)
      if (bare !== undefined) out.push({ resource: bare })
      continue
    }
    const flow = joined.startsWith('{')
    const field = (name: string): string | undefined => {
      const match = flow
        ? new RegExp(`(?:^|[\\s{,])${name}\\s*:\\s*([^,}\\n]+)`).exec(joined)
        : new RegExp(`^\\s*${name}\\s*:(.*)$`, 'm').exec(joined)
      return match === null ? undefined : scalar(match[1] ?? '')
    }
    const resource = field('resource')
    if (resource === undefined) continue
    const id = field('id')
    const title = field('title')
    const blob = field('blob')
    const sha256 = field('sha256')?.replace(/^sha256:/i, '')
    out.push({ resource, ...id === undefined ? {} : { id }, ...title === undefined ? {} : { title }, ...blob === undefined ? {} : { blob }, ...sha256 === undefined ? {} : { sha256 } })
  }
  return out
}

/**
 * Whether a verification event is current (SPEC §5.3): its `at` is on or
 * after `generated.at`, or the page has no `generated`. Timestamps compare as
 * instants; a date alone is the start of that day in UTC. An `at` that does
 * not parse is never current.
 * @param at - the event's `at`.
 * @param generatedAt - the page's `generated.at`, if any.
 * @returns true when the event counts toward the trust tier.
 */
function isCurrent(at: string | undefined, generatedAt: string | undefined): boolean {
  const when = parseInstant(at)
  if (when === undefined) return false
  if (generatedAt === undefined) return true
  const changed = parseInstant(generatedAt)
  return changed === undefined ? true : when >= changed
}

/**
 * The review state of a page.
 * @param source - the file.
 * @returns the state.
 */
export function reviewState(source: string): ReviewState {
  const page = splitPage(source)
  if (page === undefined) return { state: 'unreviewed', tier: 'unverified' }
  const status = scalar((keyLines(page.block, 'status')?.[0] ?? '').replace(/^status\s*:/, ''))
  const lifecycle = scalar((keyLines(page.block, 'lifecycle')?.[0] ?? '').replace(/^lifecycle\s*:/, ''))
  const stage = pageStage({ status, lifecycle, tags: tagsIn(page.block) })
  const generatedLines = keyLines(page.block, 'generated')
  const generated = generatedLines === undefined ? {} : actor([generatedLines[0]?.replace(/^generated\s*:/, '') ?? '', ...generatedLines.slice(1)])
  const verifiedLines = keyLines(page.block, 'verified')
  // Events need both `by` and `at`; others are ignored (SPEC §5.2).
  const verified = (verifiedLines === undefined ? [] : verifiedEntries(verifiedLines)).filter(item => item.by !== undefined && item.at !== undefined)
  const current = verified.filter(item => isCurrent(item.at, generated.at))
  const humans = current.filter(item => item.by?.startsWith('human:') === true)
  const tier: TrustTier = humans.length > 0 ? 'human-reviewed' : current.length > 0 ? 'machine-confirmed' : 'unverified'
  const base = {
    tier,
    ...verified.length > 0 && current.length === 0 ? { verifiedBeforeChange: true } : {},
    ...stage === undefined ? {} : { stage },
    ...generated.by === undefined ? {} : { generatedBy: generated.by },
    ...generated.at === undefined ? {} : { generatedAt: generated.at },
  }
  // The most recent human check, by its instant.
  const latest = humans.reduce<{ by?: string, at?: string } | undefined>((best, item) => best === undefined || (parseInstant(item.at) ?? 0) >= (parseInstant(best.at) ?? 0) ? item : best, undefined)
  if (stage === 'active' && latest !== undefined) {
    return { state: 'reviewed', ...base, reviewer: latest.by?.slice('human:'.length) ?? '', reviewedAt: latest.at ?? '' }
  }
  return { state: 'unreviewed', ...base }
}

/**
 * One line describing a review state, for tool output.
 * @param review - the state.
 * @returns the line.
 */
export function describeReview(review: ReviewState): string {
  const life = review.stage === undefined ? '' : `, ${review.stage.replace('_', ' ')}`
  if (review.state === 'reviewed') return `reviewed by ${review.reviewer ?? '?'} on ${review.reviewedAt ?? '?'}${life}`
  const by = review.generatedBy === undefined ? '' : `, written by ${review.generatedBy}${review.generatedAt === undefined ? '' : ` on ${review.generatedAt}`}`
  const tier = review.tier === 'unverified' ? (review.verifiedBeforeChange === true ? ', verified only before the last change' : '') : `, ${review.tier}`
  return `unreviewed${by}${tier}${life}`
}

/** How long a review holds before the page is due for another look, in days. The agent rules (templates/hub/AGENTS.md, knowledge.ts, starter.ts) name it too. */
export const REVIEW_VALID_DAYS = 182

/**
 * A day as `YYYY-MM-DD` in local time.
 * @param now - the day; default today.
 * @returns the date.
 */
export function today(now: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * Frontmatter keys the wiki no longer uses, dropped when a page is written:
 * `lifecycle` is read off `status`, and `created` / `updated` repeated OKF's
 * `generated.at` (the last change in meaning) and git's history.
 */
export const RETIRED_KEYS = ['lifecycle', 'created', 'updated'] as const

/**
 * Stamp an agent edit: the page becomes an unreviewed draft written by `actor`.
 * Keeps `verified` (it is history) and every other key, except the retired
 * ones ({@link RETIRED_KEYS}).
 * `generated.at` is a date-time, because consumers compare it with `verified[].at`.
 * @param source - the file after the edit.
 * @param agent - the `generated.by` actor, e.g. `dsh/deepseek-v4`.
 * @param at - the instant of the edit, for `generated.at`; default now.
 * @returns the stamped file.
 * @throws {Error} when the file has no frontmatter.
 */
export function stampAgentEdit(source: string, agent: string, at: string = instantText()): string {
  const page = splitPage(source)
  if (page === undefined) throw new Error('The page has no YAML frontmatter.')
  const values: Record<string, string[]> = {
    status: ['status: draft'],
    generated: ['generated:', `  by: ${JSON.stringify(agent)}`, `  at: ${JSON.stringify(at)}`],
  }
  return joinPage({ ...page, block: setKeys(dropKeys(page.block, RETIRED_KEYS), values) })
}

/**
 * Mark a page reviewed by a person: append `{ by: human:<id>, at: <date> }` to
 * `verified` (earlier entries stay, they are history), set `status: stable`,
 * and `stale_after`, and clear the `needs-review` tag and the retired keys
 * ({@link RETIRED_KEYS}).
 * @param source - the page.
 * @param reviewer - the person's id, without `human:`.
 * @param staleAfter - when the page is due for another look.
 * @param at - the instant of the review, for `verified[].at`; default now.
 * @returns the marked page.
 * @throws {Error} when the page has no frontmatter.
 */
export function markReviewed(source: string, reviewer: string, staleAfter: string, at: string = instantText()): string {
  const page = splitPage(source)
  if (page === undefined) throw new Error('The page has no YAML frontmatter.')
  const entry = { by: `human:${reviewer}`, at }
  const before = keyLines(page.block, 'verified')
  // Rewrite as a block list, keeping every earlier entry.
  const earlier = before === undefined ? [] : verifiedEntries(before).filter(item => item.by !== undefined || item.at !== undefined)
  const quote = (value: string): string => /^".*"$/.test(value) ? value : JSON.stringify(value)
  const verified = ['verified:', ...[...earlier, entry].flatMap(item => [`  - by: ${quote(item.by ?? '?')}`, ...item.at === undefined ? [] : [`    at: ${quote(item.at)}`]])]
  const tags = tagsIn(page.block)
  const kept = tags.filter(tag => tag !== REVIEW_TAG)
  return joinPage({
    ...page,
    block: setKeys(dropKeys(page.block, RETIRED_KEYS), {
      status: ['status: stable'],
      ...kept.length === tags.length ? {} : { tags: [`tags: [${kept.join(', ')}]`] },
      stale_after: [`stale_after: ${JSON.stringify(staleAfter)}`],
      verified,
    }),
  })
}
