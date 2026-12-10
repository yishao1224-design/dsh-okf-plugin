/**
 * A small BM25 index for the wiki MCP server's `search` tool.
 *
 * Tokens are lower-cased runs of letters and digits; a run of CJK characters
 * becomes its character bigrams (a lone character stays itself), so Chinese
 * and Japanese text matches without a dictionary. Fields are weighted by
 * repeating their tokens: title ×3, description and tags ×2, path and body ×1.
 *
 * @module
 */

const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/u
const WORD = /[\p{L}\p{N}]+/gu

/**
 * Split text into search tokens.
 * @param text - any text.
 * @returns the tokens, in order, repeats kept.
 */
export function tokenize(text: string): string[] {
  const out: string[] = []
  for (const match of text.toLowerCase().matchAll(WORD)) {
    const word = match[0]
    if (!CJK.test(word)) {
      if (word.length > 1 || /\d/.test(word)) out.push(word)
      continue
    }
    // Split mixed runs (e.g. "api接口") into Latin and CJK parts.
    for (const part of word.match(/[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]+|[^぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]+/gu) ?? []) {
      if (!CJK.test(part)) {
        if (part.length > 1) out.push(part)
        continue
      }
      const chars = [...part]
      if (chars.length === 1) out.push(part)
      for (let index = 0; index + 1 < chars.length; index += 1) out.push(`${chars[index]}${chars[index + 1]}`)
    }
  }
  return out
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
