/**
 * Turn an empty folder, or a subfolder of a project, into a new knowledge base:
 * one OKF v0.3 bundle.
 *
 *     <folder>/            the folder IS the bundle:
 *       SCHEMA.md index.md log.md
 *       AGENTS.md          how an agent works in this knowledge base
 *       .agents/skills/    the agent kit: okf-generate, okf-consume, okf-toolchain (okf.js)
 *
 *     <project>/           a subfolder of a project:
 *       AGENTS.md          the project's own, with a marked knowledge-base section appended
 *       .agents/skills/    the agent kit, shared by every knowledge base of the project
 *       wiki/SCHEMA.md index.md log.md
 *
 * The agent kit (see `agentkit.ts`) puts the official skills and `okf.js`
 * where any coding agent finds them, beside AGENTS.md, which names them by
 * relative path; DSH sessions are also given the plugin's own `okf.js`. No
 * `scripts/`, `.gitignore` or `git init`: the person makes
 * the folder a repository when they want history (inside a project's
 * repository it is versioned with the project). The toolchain treats project
 * files (AGENTS.md, README.md …) at the top of a bundle as tools, never pages.
 *
 * When DSH can see the setup skill (the official `okf-generate`, by default),
 * in one of its user skill folders or as one this plugin ships (see
 * `skills.ts`), the new session's composer is prefilled with `/okf-generate …`
 * so the agent fills in the schema with the person.
 */
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { initBundle } from '../okf/toolchain.ts'
import { type AgentKitResult, type AgentKitSource, hasAgentKit, KIT_DIR, KIT_OKF, writeAgentKit } from './agentkit.ts'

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
    return `/${skill} The folder \`${place.path}/\` of this project is a new, empty OKF v0.3 bundle: SCHEMA.md, index.md and log.md are laid out at its top level. Work in that folder, following the *Knowledge base (\`${place.path}/\`)* section of this project's AGENTS.md. Ask me what this knowledge base covers and which sources to read (this project's code and docs are the likely ones), then fill in SCHEMA.md's Domain and tag taxonomy (keep its Type and Property registries as they are; ask me before adding a type or a property) and write the first pages from those sources.`
  }
  return `/${skill} This folder is a new, empty OKF v0.3 bundle: SCHEMA.md, index.md and log.md are laid out at the top level. Ask me what this knowledge base covers and which sources to read, then fill in SCHEMA.md's Domain and tag taxonomy following AGENTS.md (keep its Type and Property registries as they are; ask me before adding a type or a property), and write the first pages from those sources.`
}

/**
 * Where a knowledge base made inside a project folder sits.
 */
export interface NestedPlace {
  /** The bundle's path from the workspace the person opens, with forward slashes, e.g. `wiki`. */
  readonly path: string
  /** True when the project is a git repository, so the bundle is versioned with it. */
  readonly inRepo: boolean
  /** The project folder whose AGENTS.md gets the knowledge base's section. */
  readonly workspace: string
}

/** What the starter needs. */
export interface StarterOptions {
  /** A setup skill to prefill when it exists, e.g. `okf-generate`; undefined or '' never does. */
  readonly setupSkill?: string
  /** Where DSH looks for skills, highest priority first. */
  readonly skillRoots?: readonly string[]
  /** The instruction file of a skill this plugin itself serves to DSH, when it does. */
  readonly bundledSkill?: (name: string) => Promise<string | undefined>
  /** Set when the knowledge base is a subfolder of a project rather than a folder of its own. */
  readonly nested?: NestedPlace
  /** The plugin's skills and okf.js, copied into `.agents/skills/` beside AGENTS.md; undefined copies nothing. */
  readonly agentKit?: AgentKitSource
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
  /** Always false now: the starter no longer runs `git init` (kept for older clients). */
  readonly gitInit: boolean
  /** What writing the agent kit did, when it was written. */
  readonly agentKit?: AgentKitResult
}

/**
 * Whether a path is a file.
 * @param path - the path.
 * @returns true for a file.
 */
async function isFile(path: string): Promise<boolean> {
  return stat(path).then(info => info.isFile(), () => false)
}

/** Marks the knowledge base's section in a project's AGENTS.md, so a re-run replaces it instead of adding another. */
const SECTION_START = (path: string): string => `<!-- dsh-okf:knowledge-base ${path} -->`
const SECTION_END = (path: string): string => `<!-- /dsh-okf:knowledge-base ${path} -->`

/**
 * The rules an agent follows in a new knowledge base.
 * @param name - its display name.
 * @param nested - where it sits in a project, or undefined when the folder is the bundle.
 * @returns the Markdown lines, without a title.
 */
function agentRules(name: string, nested?: NestedPlace, kit = false): string[] {
  const at = nested === undefined ? '' : `${nested.path}/`
  const bundle = nested === undefined ? '' : ` --bundle ${nested.path}`
  const okf = (command: string): string => kit ? `\`node ${KIT_OKF} ${command}${bundle}\`` : `\`okf.js ${command}${bundle}\``
  const skill = (id: string): string => kit ? `\`${id}\` skill (\`${KIT_DIR}/${id}/SKILL.md\`)` : `\`${id}\` skill`
  const pin = nested?.inRepo === true
    ? `- Pin what can change, so ${okf('drift')} notices. The knowledge base is committed with this project, so cite a project file by its path relative to the page (e.g. \`../src/app.ts\`) and pin it with \`blob:\` (${okf('drift --hash <file>')}); a file under \`${at}sources/\` or outside the project (\`file:///…\`) gets \`sha256:\` (\`--sha256 <file>\`); an ordinary web page gets no hash, only \`last_modified\` or the date read, and \`stale_after\` brings it back for review.`
    : `- Pin what can change, so ${okf('drift')} notices: a local file (\`file:///…\`; this folder is not committed to git, so git cannot tell) or a file under \`${at}sources/\` gets \`sha256:\` (${okf('drift --sha256 <file>')}); a file in a git repository gets \`blob:\` (\`--hash <file>\`), or is cited at a commit; an ordinary web page gets no hash, only \`last_modified\` or the date read, and \`stale_after\` brings it back for review. Before a page moves to the team wiki, cite each \`file:///\` source by its copy in a repository or under \`sources/\`.`
  return [
    nested === undefined
      ? `${name} is a knowledge base kept as an [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md) bundle: this folder is the bundle.`
      : `\`${at}\` is this project's knowledge base (${name}), kept as an [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md) bundle. These rules apply to the files under \`${at}\`; the rest of the project keeps its own.`,
    '',
    'Before writing:',
    '',
    `1. Read \`${at}SCHEMA.md\`: page types, tags and the bundle's Team rules.`,
    `2. Read \`${at}index.md\`, and before every new page run ${okf('similar "<planned title>"')}: read the pages it marks SAME NAME or SIMILAR, update one that covers the subject, and write a new page only when none does. ${okf('search "<words>"')} finds pages by keyword.`,
    `3. Read the newest entries of \`${at}log.md\`.`,
    '',
    'Rules:',
    '',
    `- Write and change pages with the official ${skill('okf-generate')}; answer questions from the bundle with the ${skill('okf-consume')}${kit ? " (read each skill's SKILL.md first if your agent has not loaded it)" : ''}. To keep an answer the user asks to save, follow *Saved answers* in SCHEMA.md (a draft \`type: Query\` page in \`queries/\`).`,
    '- A page you write or change is `status: draft`, with `generated: { by, at }` (`at` an RFC 3339 date-time). Write no `created` or `updated` key; remove them from a page you change.',
    "- Give every page a `type` from SCHEMA.md's *Type registry*, spelled exactly as listed; okf-generate's example types do not apply. Never make up a type: when none fits, ask the user, and add a new type to the registry only after they agree, before any page uses it (lint fails on an unlisted type).",
    "- Never make up a frontmatter property either: besides OKF's own, use only those in SCHEMA.md's *Property registry*, for the page types it names (okf-generate's freedom to add extension keys does not apply). Facts such as versions, sizes, endpoints and states go in the body, in a table with citations. When a property is really needed, ask the user, and add it to the registry only after they agree, before any page uses it. lint fails on an unlisted property once SCHEMA.md has that registry, and warns until then.",
    '- Never mark a page reviewed on your own initiative. When the user asks you to, confirms the content and gives you their id, append `{ by: "human:<id>", at: "<now, RFC 3339 date-time>" }` to its `verified`, set `status: stable` and `stale_after` (182 days from today unless they give a date), drop a `needs-review` tag, and leave the body and `generated` alone.',
    '- A stable page to re-check carries the `needs-review` tag; one whose `stale_after` has passed is due for review too.',
    '- Deprecate, don\'t delete: a replaced page gets `status: deprecated` with `superseded_by` (merge, split, rename, move), or a `## Deprecation` section; archive it under `archive/` only once nothing links to it.',
    `- Cite sources by URL in a page's \`sources\`; never copy a source into the bundle as Markdown (lint fails on a \`type: Source\` page or any Markdown under \`sources/\`). \`${at}sources/\` only keeps files handed over as-is (a workbook, PDF, image), never edited.`,
    pin,
    `- Put a page at the bundle root, or in a folder SCHEMA.md lists under Folders; never make up a folder and never group pages by type. When the root holds more than about 20 pages, propose topic folders (for a code project, one per main module) as a SCHEMA.md change for a person to review, then move pages with ${okf('move FROM TO')}.`,
    ...nested === undefined ? ['- This file and hidden or tool folders (such as `.agents/`) are not pages.'] : [],
    kit
      ? `- The OKF toolchain is \`${KIT_OKF}\` (Node.js 18+, no install; the ${skill('okf-toolchain')} lists its commands). After editing, run ${okf('links')}, ${okf('index')}, ${okf('log "**Update**: …"')} and ${okf('lint')} from ${nested === undefined ? 'this folder' : 'the project root'}, and fix what lint reports (\`lint --official\` also runs the official validator, which needs Python and PyYAML).`
      : `- \`okf.js\` is the OKF toolchain shipped with the dsh-okf plugin; in DSH the session context gives the command that runs it (\`node <path>/okf.js …\`). After editing, run ${okf('links')}, ${okf('index')}, ${okf('log "**Update**: …"')} and ${okf('lint')}${nested === undefined ? '' : ' from the project root'}, and fix what lint reports (\`lint --official\` also runs the official validator, which needs Python and PyYAML).`,
    ...kit ? [`- \`${KIT_DIR}/\` is copied from the dsh-okf plugin and refreshed when a knowledge base is created or added here again; a file you change there is kept as it is.`] : [],
  ].filter((line, index, all) => line !== '' || all[index - 1] !== '')
}

/**
 * AGENTS.md for a knowledge base that is its own folder.
 * @param name - its display name.
 * @returns the text.
 */
function agentsText(name: string, kit: boolean): string {
  return [`# ${name}`, '', ...agentRules(name, undefined, kit), ''].join('\n')
}

/**
 * Put the knowledge base's section into a project's AGENTS.md: a new file when
 * there is none, otherwise at its end (or in place of an earlier copy of the
 * section), keeping the file's own line endings.
 * @param file - the project's AGENTS.md.
 * @param name - the knowledge base's display name.
 * @param nested - where the knowledge base sits.
 */
async function writeProjectAgents(file: string, name: string, nested: NestedPlace, kit: boolean): Promise<void> {
  const existing = await readFile(file, 'utf8').catch(() => undefined)
  const eol = existing?.includes('\r\n') === true ? '\r\n' : '\n'
  const section = [SECTION_START(nested.path), `## Knowledge base (\`${nested.path}/\`)`, '', ...agentRules(name, nested, kit), SECTION_END(nested.path)].join(eol)
  if (existing === undefined || existing.trim() === '') {
    await writeFile(file, `# AGENTS.md${eol}${eol}${section}${eol}`)
    return
  }
  const start = existing.indexOf(SECTION_START(nested.path))
  const stop = start < 0 ? -1 : existing.indexOf(SECTION_END(nested.path), start)
  if (start >= 0 && stop >= 0) {
    await writeFile(file, existing.slice(0, start) + section + existing.slice(stop + SECTION_END(nested.path).length))
    return
  }
  await writeFile(file, `${existing.replace(/\s*$/, '')}${eol}${eol}${section}${eol}`)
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
  const nested = options.nested
  initBundle(root, { name: name.trim() || basename(folder) })
  // No scripts/okf.js, .gitignore or git init: the agent kit beside AGENTS.md carries the
  // skills and okf.js for any agent, DSH sessions also get the plugin's own copy, and nothing
  // needs a repository (drift uses sha256: or `git hash-object`, which works anywhere).
  // Inside a project the rules and the kit go to the project root, never into the subfolder.
  const home = nested === undefined ? folder : nested.workspace
  const agentKit = options.agentKit === undefined ? undefined : await writeAgentKit(home, options.agentKit)
  const kit = agentKit !== undefined
  if (nested === undefined) {
    if (!(await isFile(join(folder, 'AGENTS.md')))) await writeFile(join(folder, 'AGENTS.md'), agentsText(name, kit))
  } else {
    await writeProjectAgents(join(nested.workspace, 'AGENTS.md'), name, nested, kit)
  }
  const gitInit = false
  const skill = options.setupSkill === undefined || options.setupSkill === '' ? undefined : options.setupSkill
  // A copy in a skill folder wins in DSH, so it is looked for first; then the plugin's own.
  const skillFile = skill === undefined ? undefined : await findSkill(skill, options.skillRoots ?? []) ?? await options.bundledSkill?.(skill)
  const extra = agentKit === undefined ? {} : { agentKit }
  if (skill !== undefined && skillFile !== undefined) return { root, setup: 'skill', prompt: setupPrompt(skill, nested), skillFile, gitInit, ...extra }
  return { root, setup: 'toolchain', gitInit, ...extra }
}

/**
 * Bring an existing knowledge base's agent kit up to the plugin's version,
 * when the plugin wrote one there before (a folder the person set up some
 * other way is left alone). Changed files are kept.
 * @param home - the folder holding AGENTS.md: the project root, or the knowledge base itself.
 * @param source - the plugin's files.
 * @returns what changed, or undefined when there is no kit to refresh.
 */
export async function refreshAgentKit(home: string, source: AgentKitSource): Promise<AgentKitResult | undefined> {
  return await hasAgentKit(home) ? writeAgentKit(home, source) : undefined
}
