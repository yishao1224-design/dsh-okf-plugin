/**
 * The agent kit: what a local knowledge base needs so that any coding agent,
 * not only DSH, can work in it. Copied into the folder that holds AGENTS.md
 * (the project root for a wiki subfolder, the wiki folder itself when it
 * stands alone):
 *
 *     .agents/skills/
 *       okf-generate/      the official OKF skills, as the plugin pins them
 *       okf-consume/
 *       okf-toolchain/     SKILL.md + okf.js, the toolchain (Node.js only)
 *       .dsh-okf.json      what the plugin wrote, with each file's hash
 *
 * `.agents/skills/` is the cross-agent skill folder (GitHub Copilot, Codex and
 * others look there); AGENTS.md names the files by relative path too, so an
 * agent that does not scan skill folders still finds them.
 *
 * Writing it again is safe: a file that is missing is written, an unchanged
 * copy of an older version is replaced, and a file the person (or another
 * installer) changed is kept as it is. A file an older kit wrote that the new
 * one no longer has is removed if it is still unchanged.
 */
import { createHash } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** The kit's folder, relative to the folder holding AGENTS.md. */
export const KIT_DIR = '.agents/skills'
/** The toolchain command, relative to the folder holding AGENTS.md. */
export const KIT_OKF = `${KIT_DIR}/okf-toolchain/okf.js`
/** The official skills the kit carries. */
export const KIT_SKILLS = ['okf-generate', 'okf-consume'] as const
const MANIFEST = '.dsh-okf.json'

/** Where the kit's files come from: what the plugin ships. */
export interface AgentKitSource {
  /** The plugin's `skills/` folder (okf-generate/, okf-consume/, LICENSE.md, VERSION). */
  readonly skillsDir: string
  /** The plugin's built `okf.js`. */
  readonly okfScript: string
}

/** What writing the kit did, by path relative to the kit folder. */
export interface AgentKitResult {
  /** The kit folder. */
  readonly dir: string
  readonly written: string[]
  readonly updated: string[]
  /** Files that differ from the plugin's copy and were left as they are. */
  readonly kept: string[]
  readonly removed: string[]
}

interface Manifest {
  readonly by: string
  readonly toolchain?: string
  readonly skills?: string
  readonly files: Record<string, string>
}

/**
 * A file's hash for comparing copies: text is compared with LF line endings,
 * so a checkout that git turned into CRLF still counts as unchanged.
 * @param data - the file's bytes.
 * @returns hex sha256.
 */
function fingerprint(data: Buffer): string {
  const text = data.includes(0) ? data : Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
  return createHash('sha256').update(text).digest('hex')
}

/**
 * The files under a folder, skipping hidden entries and caches.
 * @param dir - the folder.
 * @param rel - its path in the result.
 * @param out - path → source file.
 */
async function walk(dir: string, rel: string, out: Map<string, string>): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '__pycache__') continue
    const path = `${rel}/${entry.name}`
    if (entry.isDirectory()) await walk(join(dir, entry.name), path, out)
    else if (entry.isFile()) out.set(path, join(dir, entry.name))
  }
}

/**
 * The toolchain skill's instructions.
 * @param version - okf.js's TOOLCHAIN_VERSION, when known.
 * @returns SKILL.md text.
 */
function toolchainSkill(version: string | undefined): string {
  return [
    '---',
    'name: okf-toolchain',
    'description: Run okf.js, the OKF toolchain for the knowledge base(s) in this folder (see AGENTS.md) - search pages, check for an existing page before writing a new one, expand [[wiki-links]], rebuild index.md, add a log.md entry, lint, move a page and repoint its links, check pinned sources for drift. Use it before writing a new page, and after writing or changing pages with okf-generate.',
    '---',
    '',
    '# OKF toolchain',
    '',
    '`okf.js` (in this folder) is a single file that needs only Node.js 18 or later. Run it from the folder that holds AGENTS.md:',
    '',
    '```',
    `node ${KIT_OKF} <command> [--bundle DIR]`,
    '```',
    '',
    '`--bundle` names the bundle folder (for example `--bundle wiki`). Without it, the current folder is the bundle when it holds SCHEMA.md, otherwise its one subfolder that does. AGENTS.md gives the exact command for each knowledge base.',
    '',
    '| Command | What it does |',
    '|---------|--------------|',
    '| `similar "TITLE"` | Before writing a new page: list the pages that may already cover it. |',
    '| `search "QUERY"` | Find pages by keyword, best first (`--type T`, `--limit N`; `--deprecated` also lists retired ones). |',
    '| `links` | Expand `[[slug]]` / `[[slug\\|text]]` shorthand into canonical links. |',
    '| `index` | Regenerate index.md (one per folder). |',
    '| `log "**Update**: …"` | Add a dated entry to log.md. |',
    '| `lint` | Check the bundle\'s conventions; exit 1 on errors. `lint --official` also runs the official validator (`../okf-generate/scripts/validate.py`, needs Python and PyYAML). |',
    '| `move FROM TO` | Move a page (TO ending in `/` keeps its name) and repoint every link to it. |',
    '| `drift` | Check pinned sources; `drift --hash FILE` prints a git `blob:` pin, `drift --sha256 FILE` a `sha256:` pin. |',
    '| `migrate [--dry-run]` | Move an older bundle to OKF v0.3. |',
    '| `version` | Print the toolchain and OKF versions. |',
    '',
    'After editing pages, run `links`, `index`, `log "…"` and `lint`, and fix what lint reports.',
    '',
    `Copied here by the dsh-okf plugin${version === undefined ? '' : ` (toolchain ${version})`}. Creating a knowledge base here again replaces this copy with the plugin's current one, unless you changed it.`,
    '',
  ].join('\n')
}

/**
 * Everything the kit holds: kit path → contents.
 * @param source - the plugin's files.
 * @returns the files, and the versions for the manifest.
 */
async function kitFiles(source: AgentKitSource): Promise<{ files: Map<string, Buffer>, toolchain?: string, skills?: string }> {
  const files = new Map<string, Buffer>()
  const license = await readFile(join(source.skillsDir, 'LICENSE.md')).catch(() => undefined)
  for (const skill of KIT_SKILLS) {
    const found = new Map<string, string>()
    await walk(join(source.skillsDir, skill), skill, found)
    if (found.size === 0) continue
    for (const [path, file] of found) files.set(path, await readFile(file))
    // The skills' licence sits beside them in the plugin; each copied skill carries it.
    if (license !== undefined && !found.has(`${skill}/LICENSE.md`)) files.set(`${skill}/LICENSE.md`, license)
  }
  const okf = await readFile(source.okfScript)
  const toolchain = /TOOLCHAIN_VERSION = "([\w.-]+)"/.exec(okf.subarray(0, 400).toString('utf8'))?.[1]
  files.set('okf-toolchain/okf.js', okf)
  files.set('okf-toolchain/SKILL.md', Buffer.from(toolchainSkill(toolchain)))
  const skills = (await readFile(join(source.skillsDir, 'VERSION'), 'utf8').catch(() => '')).trim()
  return { files, ...toolchain === undefined ? {} : { toolchain }, ...skills === '' ? {} : { skills } }
}

/**
 * Write or refresh the agent kit under `<home>/.agents/skills/`.
 * @param home - the folder holding AGENTS.md.
 * @param source - the plugin's files.
 * @returns what changed.
 */
export async function writeAgentKit(home: string, source: AgentKitSource): Promise<AgentKitResult> {
  const dir = join(home, ...KIT_DIR.split('/'))
  const result: AgentKitResult = { dir, written: [], updated: [], kept: [], removed: [] }
  const kit = await kitFiles(source)
  const previous = await readFile(join(dir, MANIFEST), 'utf8').then(text => JSON.parse(text) as Partial<Manifest>, () => undefined)
  const recorded = previous?.files !== null && typeof previous?.files === 'object' ? previous.files : {}
  const files: Record<string, string> = {}
  for (const [path, data] of kit.files) {
    const target = join(dir, ...path.split('/'))
    const wanted = fingerprint(data)
    const current = await readFile(target).then(fingerprint, () => undefined)
    if (current === wanted) {
      files[path] = wanted
      continue
    }
    if (current !== undefined && current !== recorded[path]) {
      // Not what the plugin wrote last time: someone changed it, or another installer put it there.
      result.kept.push(path)
      if (recorded[path] !== undefined) files[path] = recorded[path]
      continue
    }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
    if (path.endsWith('.js') || path.endsWith('.py')) await chmod(target, 0o755).catch(() => undefined)
    ;(current === undefined ? result.written : result.updated).push(path)
    files[path] = wanted
  }
  for (const [path, hash] of Object.entries(recorded)) {
    if (kit.files.has(path) || typeof hash !== 'string' || path.includes('..')) continue
    const target = join(dir, ...path.split('/'))
    const current = await readFile(target).then(fingerprint, () => undefined)
    if (current === undefined) continue
    if (current !== hash) {
      result.kept.push(path)
      continue
    }
    await rm(target, { force: true })
    result.removed.push(path)
    // Folders it leaves empty go too, up to the kit folder.
    for (let folder = dirname(target); folder.startsWith(dir) && folder !== dir; folder = dirname(folder)) {
      if (!(await rmdir(folder).then(() => true, () => false))) break
    }
  }
  const manifest: Manifest = {
    by: '@local/dsh-okf',
    ...kit.toolchain === undefined ? {} : { toolchain: kit.toolchain },
    ...kit.skills === undefined ? {} : { skills: kit.skills },
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))),
  }
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`)
  return result
}

/**
 * Whether the plugin has written a kit under a folder before.
 * @param home - the folder holding AGENTS.md.
 * @returns true when its manifest is there.
 */
export async function hasAgentKit(home: string): Promise<boolean> {
  return readFile(join(home, ...KIT_DIR.split('/'), MANIFEST)).then(() => true, () => false)
}
