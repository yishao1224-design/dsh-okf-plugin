/**
 * Turn an empty folder into a new knowledge base: an editing workspace that
 * holds one OKF v0.3 bundle and the toolchain that maintains it.
 *
 *     <folder>/            the folder IS the bundle (no subfolder):
 *       SCHEMA.md index.md log.md
 *       scripts/okf.js     the plugin's toolchain (lint, index, links, log, drift, migrate)
 *       AGENTS.md          how an agent works in this knowledge base
 *       .gitignore
 *
 * The toolchain treats `scripts/` and the project files (AGENTS.md, README.md …)
 * at the top of a bundle as tools, never pages. The plugin lays the bundle out
 * itself; the folder becomes a git repository (no commit) when git is
 * available, so it is a workspace the person can commit from.
 *
 * When DSH can see the setup skill (the official `okf-generate`, by default),
 * in one of its user skill folders or as one this plugin ships (see
 * `skills.ts`), the new session's composer is prefilled with `/okf-generate …`
 * so the agent fills in the schema with the person.
 */
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { run } from './run.ts'
import { initBundle } from '../okf/toolchain.ts'

/** Entries an empty folder may still hold: OS litter and an empty git repository. */
const IGNORABLE = new Set(['.git', '.ds_store', 'thumbs.db', 'desktop.ini'])


/**
 * Whether a folder is empty enough to become a new knowledge base: nothing in
 * it but OS litter and, at most, a `.git` with no commits checked out.
 * @param folder - an existing folder.
 * @returns true when it holds nothing of the person's.
 */
export async function isEmptyFolder(folder: string): Promise<boolean> {
  const names = await readdir(folder)
  return names.every(name => IGNORABLE.has(name.toLowerCase()))
}

/**
 * Find a user-invocable skill the way DSH's filesystem skill provider does:
 * `<root>/<name>/SKILL.md` or `<root>/<name>.md`, first root wins. A skill
 * that sets `user-invocable: false` cannot be typed as `/name`, so it is skipped.
 * @param name - the skill name.
 * @param roots - skill folders, highest priority first.
 * @returns the skill's instruction file, or undefined.
 */
export async function findSkill(name: string, roots: readonly string[]): Promise<string | undefined> {
  for (const root of roots) {
    for (const file of [join(root, name, 'SKILL.md'), join(root, `${name}.md`)]) {
      let text: string
      try {
        text = await readFile(file, 'utf8')
      } catch {
        continue
      }
      const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
      if (front === undefined) continue
      const named = /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(front)?.[1]
      if (named !== name) continue
      if (/^user-invocable:\s*["']?(false|no|off|0)["']?\s*$/im.test(front)) continue
      return file
    }
  }
  return undefined
}

/**
 * The composer text that runs the setup skill in the new workspace.
 * @param skill - the skill name.
 * @returns the prompt.
 */
export function setupPrompt(skill: string, place?: NestedPlace): string {
  if (place !== undefined) {
    return `/${skill} The folder \`${place.path}/\` of this project is a new, empty OKF v0.3 bundle: SCHEMA.md, index.md and log.md are laid out at its top level. Work in that folder and follow \`${place.path}/AGENTS.md\` (not this project's own instructions) for the bundle. Ask me what this knowledge base covers and which sources to read (this project's code and docs are the likely ones), then fill in SCHEMA.md (Domain, type registry, tag taxonomy) and write the first pages from those sources.`
  }
  return `/${skill} This folder is a new, empty OKF v0.3 bundle: SCHEMA.md, index.md and log.md are laid out at the top level. Ask me what this knowledge base covers and which sources to read, then fill in SCHEMA.md (Domain, type registry, tag taxonomy) following AGENTS.md, and write the first pages from those sources.`
}

/**
 * Where a knowledge base made inside a project folder sits.
 */
export interface NestedPlace {
  /** The bundle's path from the workspace the person opens, with forward slashes, e.g. `wiki`. */
  readonly path: string
  /** True when the project is a git repository, so the bundle is versioned with it and gets no repository of its own. */
  readonly inRepo: boolean
}

/** What the starter needs. */
export interface StarterOptions {
  /** The plugin's own `okf.js`, copied into the new folder as `scripts/okf.js`; undefined when this build has none. */
  readonly okfScript?: string
  /** The git executable. */
  readonly git: string
  readonly timeoutMs: number
  /** A setup skill to prefill when it exists, e.g. `okf-generate`; undefined or '' never does. */
  readonly setupSkill?: string
  /** Where DSH looks for skills, highest priority first. */
  readonly skillRoots?: readonly string[]
  /** The instruction file of a skill this plugin itself serves to DSH, when it does. */
  readonly bundledSkill?: (name: string) => Promise<string | undefined>
  /** Set when the knowledge base is a subfolder of a project rather than a folder of its own. */
  readonly nested?: NestedPlace
}

/** What the starter did. */
export interface StarterResult {
  /** The new bundle root. */
  readonly root: string
  /**
   * What happens next: `skill` (the setup skill fills in the schema, its
   * prompt is in `prompt`) or `toolchain` (the laid-out bundle is ready as it
   * is). `skeleton` is no longer produced.
   */
  readonly setup: 'skill' | 'toolchain' | 'skeleton'
  /** The composer text for the new session: the setup skill's invocation. */
  readonly prompt?: string
  /** The setup skill's instruction file, when `setup` is `skill`. */
  readonly skillFile?: string
  /** True when the folder became a git repository (never for a bundle inside a project's repository). */
  readonly gitInit: boolean
}

/**
 * Whether a path is a file.
 * @param path - the path.
 * @returns true for a file.
 */
async function isFile(path: string): Promise<boolean> {
  return stat(path).then(info => info.isFile(), () => false)
}

/**
 * AGENTS.md for a new knowledge base.
 * @param name - its display name.
 * @returns the text.
 */
function agentsText(name: string, nested?: NestedPlace): string {
  const pin = nested?.inRepo === true
    ? '- Pin what can change, so `node scripts/okf.js drift` notices. This bundle is committed with the project, so cite a project file by its path relative to the page (e.g. `../src/app.ts`) and pin it with `blob:` (`node scripts/okf.js drift --hash <file>`); a file under `sources/` or outside the project (`file:///…`) gets `sha256:` (`--sha256 <file>`); an ordinary web page gets no hash, only `last_modified` or the date read, and `stale_after` brings it back for review.'
    : '- Pin what can change, so `node scripts/okf.js drift` notices: a local file (`file:///…`; this folder is not committed to git, so git cannot tell) or a file under `sources/` gets `sha256:` (`node scripts/okf.js drift --sha256 <file>`); a file in a git repository gets `blob:` (`--hash <file>`), or is cited at a commit; an ordinary web page gets no hash, only `last_modified` or the date read, and `stale_after` brings it back for review. Before a page moves to the team wiki, cite each `file:///` source by its copy in a repository or under `sources/`.'
  return [
    `# ${name}`,
    '',
    nested === undefined
      ? 'A knowledge base kept as an [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md) bundle: this folder is the bundle.'
      : `A knowledge base kept as an [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md) bundle: this folder (\`${nested.path}/\` of the project) is the bundle. These rules apply to the bundle; the rest of the project keeps its own.`,
    '',
    '## Before writing',
    '',
    '1. Read `SCHEMA.md`: page types, tags and this bundle\'s Team rules.',
    '2. Read `index.md` so you update an existing page instead of writing a duplicate.',
    '3. Read the newest entries of `log.md`.',
    '',
    '## Rules',
    '',
    '- Write and change pages with the official `okf-generate` skill; answer questions from the bundle with `okf-consume`. To keep an answer the user asks to save, follow *Saved answers* in SCHEMA.md (a draft `type: Query` page in `queries/`).',
    '- A page you write or change is `status: draft`, with `generated: { by, at }` (`at` an RFC 3339 date-time).',
    '- Never mark content you wrote or changed as reviewed. Record a `human:<id>` verification only when that person confirmed the content and gave you their id.',
    '- A stable page to re-check carries the `needs-review` tag; one whose `stale_after` has passed is due for review too.',
    '- Deprecate, don\'t delete: a replaced page gets `status: deprecated` with `superseded_by` (merge, split, rename, move), or a `## Deprecation` section; archive it under `archive/` only once nothing links to it.',
    '- Cite sources by URL in a page\'s `sources`; never copy a source into the bundle as Markdown (lint fails on a `type: Source` page or any Markdown under `sources/`). `sources/` only keeps files handed over as-is (a workbook, PDF, image), never edited.',
    pin,
    '- Put a page at the bundle root, or in a folder SCHEMA.md lists under Folders; never make up a folder and never group pages by type. When the root holds more than about 20 pages, propose topic folders (for a code project, one per main module) as a SCHEMA.md change for a person to review, then move pages with `node scripts/okf.js move`.',
    '- `scripts/`, this file and other hidden or tool folders are not pages.',
    `- After editing, run ${nested === undefined ? '' : `from this folder (\`cd ${nested.path}\`) `}` + "`node scripts/okf.js links`, `index`, `log \"**Update**: …\"` and `lint`, and fix what lint reports (`lint --official` also runs the official validator, which needs Python and PyYAML).",
    '',
  ].join('\n')
}

/**
 * Lay out a new knowledge base in an empty folder.
 * @param folder - the folder (must exist and be empty, see {@link isEmptyFolder}).
 * @param name - its display name, for AGENTS.md, SCHEMA.md and index.md.
 * @param options - toolchain settings.
 * @returns where the bundle is and what happens next.
 */
export async function initKnowledgeBase(folder: string, name: string, options: StarterOptions): Promise<StarterResult> {
  const root = folder
  initBundle(root, { name: name.trim() || basename(folder) })
  if (options.okfScript !== undefined && await isFile(options.okfScript)) {
    await mkdir(join(folder, 'scripts'), { recursive: true })
    await copyFile(options.okfScript, join(folder, 'scripts', 'okf.js'))
  }
  const nested = options.nested
  if (!(await isFile(join(folder, 'AGENTS.md')))) await writeFile(join(folder, 'AGENTS.md'), agentsText(name, nested))
  if (!(await isFile(join(folder, '.gitignore')))) await writeFile(join(folder, '.gitignore'), '__pycache__/\n*.pyc\n.DS_Store\nThumbs.db\n')
  // A bundle inside a project's repository is versioned with the project: no nested repository.
  const gitInit = nested?.inRepo === true ? false : await gitInitOnce(folder, options)
  const skill = options.setupSkill === undefined || options.setupSkill === '' ? undefined : options.setupSkill
  // A copy in a skill folder wins in DSH, so it is looked for first; then the plugin's own.
  const skillFile = skill === undefined ? undefined : await findSkill(skill, options.skillRoots ?? []) ?? await options.bundledSkill?.(skill)
  if (skill !== undefined && skillFile !== undefined) return { root, setup: 'skill', prompt: setupPrompt(skill, nested), skillFile, gitInit }
  return { root, setup: 'toolchain', gitInit }
}

/**
 * Make a folder a git repository unless it is one; never fails.
 * @param folder - the folder.
 * @param options - git settings.
 * @returns whether the folder is a repository afterwards.
 */
async function gitInitOnce(folder: string, options: StarterOptions): Promise<boolean> {
  if (await stat(join(folder, '.git')).then(() => true, () => false)) return true
  return run(options.git, ['init', '--quiet'], { cwd: folder, timeoutMs: options.timeoutMs }).then(() => true, (error: unknown) => {
    console.warn('[okf] git init failed; the new knowledge base is not a repository:', error)
    return false
  })
}
