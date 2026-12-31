/**
 * Keyword search over wiki pages: a small BM25 index, used by the MCP server's
 * `search` tool and by `okf.js search`, and the duplicate check behind
 * `okf.js similar`.
 *
 * Tokens are lower-cased runs of letters and digits. A code name also yields
 * its parts (`WikiWorkbench` → `wikiworkbench`, `wiki`, `workbench`), and
 * an English plural counts as its singular (`refunds` → `refund`). A run of
 * CJK characters becomes its character bigrams (a lone character stays
 * itself), so Chinese and Japanese text matches without a dictionary. Fields
 * are weighted by repeating their tokens: title ×3, description,
 * tags and headings ×2, path and body ×1.
 *
 * @module
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { list, parsePage, text as field } from '../host/frontmatter.ts'
import { reviewState } from '../host/review.ts'
import { pageStage, type PageStage } from '../host/stage.ts'
import { conceptFiles, rel, resolveTarget } from './toolchain.ts'

const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/u
const WORD = /[\p{L}\p{N}]+/gu
/** Where a code name splits: `wiki|Workbench`, `v2|Api`, `HTTP|Server` (but not the plural `APIs`). */
const CASE_BOUNDARY = /(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll}{2})/u

/** Words that end like a plural and are none. */
const NOT_PLURAL = new Set(['always', 'does', 'https', 'perhaps'])
/** Three-letter plurals; other short words in -s are mostly names (`aws`, `dns`, `ios`). */
const SHORT_PLURAL = new Set(['dbs', 'ids', 'kbs', 'prs', 'uis', 'vms'])

/**
 * Fold a regular English plural to its singular. It runs on pages and queries
 * alike, so a word it cuts oddly still matches itself; irregular plurals
 * (`indices`) stay as they are.
 * @param word - a lower-cased token.
 * @returns the singular, or the word unchanged.
 */
function singular(word: string): string {
  if (!/^[a-z]{3,}s$/.test(word)) return SHORT_PLURAL.has(word) ? word.slice(0, -1) : word
  if (NOT_PLURAL.has(word)) return word
  // policies → policy
  if (/[a-z]{2}[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`
  // classes, boxes, pushes, batches, aliases, statuses; but caches → cache
  if (/(?:ss|x|sh|[^a]ch|ias|[bt]us)es$/.test(word)) return word.slice(0, -2)
  // class, alias, analysis, status; but apis → api, menus → menu
  if (/(?:s|ia|[^pu]i|[^np]u)s$/.test(word)) return word
  return word.slice(0, -1)
}

/**
 * Split text into search tokens.
 * @param text - any text.
 * @param whole - also keep a code name unsplit, beside its parts.
 * @returns the tokens, in order, repeats kept.
 */
export function tokenize(text: string, whole = true): string[] {
  const out: string[] = []
  const latin = (word: string): void => {
    const parts = word.split(CASE_BOUNDARY)
    if (whole && parts.length > 1) parts.unshift(word)
    for (const part of parts) if (part.length > 1 || /\d/.test(part)) out.push(singular(part.toLowerCase()))
  }
  for (const match of text.matchAll(WORD)) {
    const word = match[0]
    if (!CJK.test(word)) {
      latin(word)
      continue
    }
    // Split mixed runs (e.g. "api接口") into Latin and CJK parts.
    for (const part of word.match(/[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]+|[^぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]+/gu) ?? []) {
      if (!CJK.test(part)) {
        latin(part)
        continue
      }
      const chars = [...part]
      if (chars.length === 1) out.push(part)
      for (let index = 0; index + 1 < chars.length; index += 1) out.push(`${chars[index]}${chars[index + 1]}`)
    }
  }
  return out
}

/**
 * The headings of a page, without those inside code fences.
 * @param body - markdown.
 * @returns their text.
 */
export function headings(body: string): string[] {
  const out: string[] = []
  let fence: string | undefined
  for (const line of body.split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence !== undefined) {
      if (mark !== undefined && mark.startsWith(fence) && line.trim() === mark) fence = undefined
      continue
    }
    if (mark !== undefined) {
      fence = mark
      continue
    }
    const heading = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line)?.[1]
    if (heading !== undefined) out.push(heading)
  }
  return out
}

/**
 * How a page's trust moves its score: what a person has checked first, retired pages down.
 * @param reviewed - whether a person's review of it stands.
 * @param retired - whether it is deprecated or archived.
 * @returns the factor.
 */
export function trustWeight(reviewed: boolean, retired: boolean): number {
  return (reviewed ? 1.15 : 1) * (retired ? 0.5 : 1)
}

/** The text of one document, by field. */
export interface SearchFields {
  readonly title: string
  readonly description: string
  readonly tags: readonly string[]
  readonly path: string
  readonly body: string
}

/** A BM25 index over documents identified by their position. */
export class Bm25 {
  private readonly freqs: Array<Map<string, number>> = []
  private readonly lengths: number[] = []
  private readonly docFreq = new Map<string, number>()
  private average = 0

  /**
   * Index the documents.
   * @param docs - one entry per document.
   * @param k1 - term-frequency saturation.
   * @param b - length normalization.
   */
  constructor(docs: readonly SearchFields[], private readonly k1 = 1.2, private readonly b = 0.75) {
    for (const doc of docs) {
      const tokens = [
        ...repeat(tokenize(doc.title), 3),
        ...repeat(tokenize(`${doc.description} ${doc.tags.join(' ')}`), 2),
        ...tokenize(doc.path.replace(/[/_.-]/g, ' ')),
        ...tokenize(doc.body),
        // The body already holds the headings once; the title's own heading earns nothing more.
        ...tokenize(headings(doc.body).filter(heading => heading !== doc.title).join(' ')),
      ]
      const freq = new Map<string, number>()
      for (const token of tokens) freq.set(token, (freq.get(token) ?? 0) + 1)
      for (const token of freq.keys()) this.docFreq.set(token, (this.docFreq.get(token) ?? 0) + 1)
      this.freqs.push(freq)
      this.lengths.push(tokens.length)
    }
    this.average = this.lengths.reduce((sum, length) => sum + length, 0) / Math.max(1, this.lengths.length)
  }

  /**
   * Score every document against a query.
   * @param query - the query text.
   * @returns score per document position (0 when nothing matches).
   */
  scores(query: string): number[] {
    const terms = [...new Set(tokenize(query))]
    const total = this.freqs.length
    return this.freqs.map((freq, index) => {
      let score = 0
      const norm = this.k1 * (1 - this.b + this.b * ((this.lengths[index] ?? 0) / (this.average || 1)))
      for (const term of terms) {
        const tf = freq.get(term) ?? 0
        if (tf === 0) continue
        const df = this.docFreq.get(term) ?? 0
        const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5))
        score += idf * (tf * (this.k1 + 1)) / (tf + norm)
      }
      return score
    })
  }
}

/**
 * Repeat a list.
 * @param items - the list.
 * @param times - how often.
 * @returns the concatenation.
 */
function repeat<T>(items: readonly T[], times: number): T[] {
  const out: T[] = []
  for (let index = 0; index < times; index += 1) out.push(...items)
  return out
}

/**
 * A short excerpt of a body around the first line that holds a query term.
 * @param body - markdown.
 * @param query - the query.
 * @param width - the most characters to return.
 * @returns the excerpt, '' for an empty body.
 */
export function snippet(body: string, query: string, width = 240): string {
  const terms = [...new Set(tokenize(query))]
  const lines = body.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '' && !line.startsWith('```'))
  const matches = (line: string): boolean => {
    const tokens = new Set(tokenize(line))
    return terms.some(term => tokens.has(term))
  }
  const prose = lines.filter(line => !line.startsWith('#'))
  const hit = prose.find(matches) ?? lines.find(matches) ?? prose[0] ?? ''
  return hit.length > width ? `${hit.slice(0, width - 1)}…` : hit
}

/** What {@link followReplacements} needs of a page. */
export interface Replaceable {
  /** Absolute path. */
  readonly file: string
  readonly stage?: PageStage
  /** Absolute path of the page its `superseded_by` names. */
  readonly supersededBy?: string
}

/**
 * The current page that replaced a retired one, following `superseded_by` from page to page.
 * @param page - the page.
 * @param byFile - every page, by its absolute path.
 * @returns the replacement; undefined when the page is current, or the trail ends nowhere or in a circle.
 */
function replacementOf<T extends Replaceable>(page: T, byFile: ReadonlyMap<string, T>): T | undefined {
  const seen = new Set<T>()
  let current: T | undefined = page
  while (current !== undefined && isRetired(current)) {
    if (seen.has(current)) return undefined
    seen.add(current)
    current = current.supersededBy === undefined ? undefined : byFile.get(current.supersededBy)
  }
  return current === page ? undefined : current
}

/**
 * Let a match on a retired page count for the page that replaced it, so an old name finds the new page.
 * @param pages - the pages.
 * @param scores - the score of each.
 * @returns the scores with each replacement at least as high as the pages it
 *   replaced, and per replacement the matching pages it replaced, best first.
 */
export function followReplacements<T extends Replaceable>(pages: readonly T[], scores: readonly number[]): { scores: number[], replaced: Map<T, T[]> } {
  const byFile = new Map(pages.map(page => [page.file, page]))
  const position = new Map(pages.map((page, index) => [page, index]))
  const out = [...scores]
  const replaced = new Map<T, T[]>()
  const matches = pages.map((page, index) => ({ page, score: scores[index] ?? 0 })).filter(match => match.score > 0).sort((a, b) => b.score - a.score)
  for (const { page, score } of matches) {
    const next = replacementOf(page, byFile)
    const index = next === undefined ? undefined : position.get(next)
    if (next === undefined || index === undefined) continue
    out[index] = Math.max(out[index] ?? 0, score)
    replaced.set(next, [...replaced.get(next) ?? [], page])
  }
  return { scores: out, replaced }
}

/** One page of a bundle, as `okf.js search` and `okf.js similar` see it. */
interface BundlePage extends SearchFields, Replaceable {
  readonly type: string
  readonly reviewed: boolean
}

/** A page found by {@link searchBundle}. */
export interface BundleHit {
  /** Bundle-relative, leading slash: `/payments/refunds.md`. */
  readonly path: string
  readonly title: string
  readonly type: string
  readonly stage?: PageStage
  readonly reviewed: boolean
  readonly score: number
  readonly snippet: string
  /** The retired pages it replaces that match the query. */
  readonly replaces: readonly string[]
}

/** A page that may already cover a planned one. */
export interface SimilarPage extends Omit<BundleHit, 'score' | 'snippet' | 'replaces'> {
  /** For a retired page, the current page that replaced it. */
  readonly replacedBy?: string
  /**
   * `same`: its title or file name is the planned name;
   * `similar`: they share much of their wording; `related`: only the text matches.
   */
  readonly match: 'same' | 'similar' | 'related'
}

/**
 * Load a bundle's pages (SCHEMA.md holds conventions, not knowledge, so it is left out).
 * @param root - the bundle root.
 * @returns the pages.
 */
function loadPages(root: string): BundlePage[] {
  return conceptFiles(root).filter(file => file !== join(root, 'SCHEMA.md')).map((file) => {
    const source = readFileSync(file, 'utf8')
    const { meta, body } = parsePage(source)
    const path = rel(root, file)
    const tags = list(meta, 'tags')
    const stage = pageStage({ status: field(meta, 'status') ?? 'stable', lifecycle: field(meta, 'lifecycle'), tags, path })
    const superseded = field(meta, 'superseded_by')
    const supersededBy = superseded === undefined ? undefined : resolveTarget(superseded, file, root)
    return {
      file,
      ...supersededBy === undefined ? {} : { supersededBy },
      path,
      title: field(meta, 'title') ?? headings(body)[0] ?? path,
      description: field(meta, 'description') ?? '',
      tags,
      type: field(meta, 'type') ?? '',
      ...stage === undefined ? {} : { stage },
      reviewed: reviewState(source).state === 'reviewed',
      body,
    }
  })
}

/**
 * Whether a page is deprecated or archived.
 * @param page - the page.
 * @returns true when it is.
 */
function isRetired(page: { readonly stage?: PageStage }): boolean {
  return page.stage === 'deprecated' || page.stage === 'archived'
}

/**
 * Search one bundle. A retired page that matches brings up the page that replaced it.
 * @param root - the bundle root.
 * @param query - keywords or a short question.
 * @param options - `type` keeps one page type, `limit` the best hits, `deprecated` also returns retired pages.
 * @returns the hits, best first, how many pages match in all, and how many retired ones were left out with no replacement to show.
 */
export function searchBundle(root: string, query: string, options: { readonly type?: string, readonly limit?: number, readonly deprecated?: boolean } = {}): { hits: BundleHit[], total: number, hidden: number } {
  const pages = loadPages(root)
  const { scores, replaced } = followReplacements(pages, new Bm25(pages).scores(query))
  const followed = new Set([...replaced.values()].flat())
  const type = options.type?.trim().toLowerCase()
  const hits: BundleHit[] = []
  let hidden = 0
  pages.forEach((page, index) => {
    const score = scores[index] ?? 0
    if (score <= 0 || (type !== undefined && page.type.toLowerCase() !== type)) return
    if (isRetired(page) && options.deprecated !== true) {
      if (!followed.has(page)) hidden += 1
      return
    }
    hits.push({ path: page.path, title: page.title, type: page.type, ...page.stage === undefined ? {} : { stage: page.stage }, reviewed: page.reviewed, score: score * trustWeight(page.reviewed, isRetired(page)), snippet: snippet(page.body, query), replaces: (replaced.get(page) ?? []).map(old => old.path) })
  })
  hits.sort((a, b) => b.score - a.score)
  return { hits: hits.slice(0, options.limit ?? 10), total: hits.length, hidden }
}

/** Words that say nothing about what a page covers. */
const FILLER = new Set(['an', 'and', 'are', 'as', 'at', 'by', 'do', 'does', 'for', 'from', 'how', 'in', 'is', 'it', 'its', 'of', 'on', 'or', 'our', 'the', 'to', 'we', 'what', 'when', 'why', 'with'])

/** From this share of common words on, two names count as similar. */
const SIMILAR_NAMES = 0.45
/** From this share of the planned name's words found in a page's title and one heading on, the page counts as similar. */
const SIMILAR_COVERAGE = 0.6

/**
 * A name reduced to what must be equal for two names to be the same: case,
 * spacing and punctuation do not count (`Wiki Workbench`, `wiki-workbench`,
 * `WikiWorkbench`), but digits stay apart (`1.1` is not `11`) and so do `C++` and `C#`.
 * @param name - a title or file stem.
 * @returns the key.
 */
function nameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/(\d)[^\p{L}\p{N}]+(?=\d)/gu, '$1.').replace(/[^\p{L}\p{N}.+#]+|(?<!\d)\.|\.(?!\d)/gu, '')
}

/**
 * The words of a name that carry its meaning: code names split, filler dropped.
 * @param name - a title, file stem or heading.
 * @returns the words.
 */
function nameWords(name: string): Set<string> {
  const words = tokenize(name.normalize('NFKC'), false)
  const telling = words.filter(word => !FILLER.has(word))
  return new Set(telling.length > 0 ? telling : words)
}

/**
 * How many of a set's words another set holds.
 * @param a - the words counted.
 * @param b - the words looked in.
 * @returns the count.
 */
function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let count = 0
  for (const word of a) if (b.has(word)) count += 1
  return count
}

/**
 * Look for pages that may already cover a page about to be written. Retired
 * pages count too: the name is taken, and what replaced them may be the page to update.
 * @param root - the bundle root.
 * @param name - the planned title.
 * @param limit - the most pages to return.
 * @returns the pages, closest first.
 */
export function similarPages(root: string, name: string, limit = 5): SimilarPage[] {
  const pages = loadPages(root)
  const scores = new Bm25(pages).scores(name)
  const byFile = new Map(pages.map(page => [page.file, page]))
  const key = nameKey(name)
  const words = nameWords(name)
  const found: Array<{ page: SimilarPage, rank: number, closeness: number, score: number }> = []
  pages.forEach((page, index) => {
    const stem = page.path.replace(/^.*\//, '').replace(/\.md$/i, '')
    const names = [page.title, stem]
    const score = scores[index] ?? 0
    let closeness = 0
    let match: SimilarPage['match'] | undefined
    if (key !== '' && names.some(other => nameKey(other) === key)) {
      match = 'same'
      closeness = 1
    } else if (words.size > 0) {
      const nameSets = names.map(nameWords)
      const overlap = Math.max(...nameSets.map((other) => {
        const common = shared(words, other)
        return common === 0 ? 0 : common / (words.size + other.size - common)
      }))
      const title = new Set(nameSets.flatMap(other => [...other]))
      const coverage = Math.max(...['', ...headings(page.body)].map(heading => shared(words, new Set([...title, ...nameWords(heading)])) / words.size))
      closeness = Math.max(overlap, coverage * 0.85)
      if (overlap >= SIMILAR_NAMES || coverage >= SIMILAR_COVERAGE) match = 'similar'
      else if (score > 0) match = 'related'
    }
    if (match === undefined) return
    const replacedBy = replacementOf(page, byFile)?.path
    found.push({
      page: { path: page.path, title: page.title, type: page.type, ...page.stage === undefined ? {} : { stage: page.stage }, reviewed: page.reviewed, match, ...replacedBy === undefined ? {} : { replacedBy } },
      rank: match === 'same' ? 2 : match === 'similar' ? 1 : 0,
      closeness: match === 'related' ? 0 : closeness,
      score,
    })
  })
  return found.sort((a, b) => b.rank - a.rank || b.closeness - a.closeness || b.score - a.score).slice(0, limit).map(entry => entry.page)
}
