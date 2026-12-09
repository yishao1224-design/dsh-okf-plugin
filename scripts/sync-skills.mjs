/**
 * Vendor the official OKF agent skills into this plugin, pinned to one commit.
 *
 * - `<okf repo>/skills/okf-generate` and `okf-consume` → `skills/` (served to
 *   DSH as bundled skills, and copied into a team wiki hub's `skills/` so
 *   agents working there without the plugin have them too)
 * - the repository's LICENSE.md → `skills/LICENSE.md` (Apache-2.0)
 * - the commit → `skills/VERSION`
 *
 * The skills are copied unchanged: this plugin depends on them as published.
 * Rules particular to a team wiki live in the hub's AGENTS.md and each
 * bundle's SCHEMA.md, never in the skills.
 *
 * Usage: node scripts/sync-skills.mjs [ref]   (default: the current main)
 * Needs git and network access to github.com.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = 'https://github.com/open-knowledge-format/open-knowledge-format'
const SKILLS = ['okf-generate', 'okf-consume']
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const ref = process.argv[2] ?? 'main'
const temp = mkdtempSync(join(tmpdir(), 'okf-skills-'))
const git = (...args) => execFileSync('git', args, { cwd: temp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
try {
  git('init', '-q')
  git('remote', 'add', 'origin', REPO)
  git('fetch', '-q', '--depth', '1', 'origin', ref)
  git('checkout', '-q', 'FETCH_HEAD')
  const commit = git('rev-parse', 'HEAD')
  const target = join(root, 'skills')
  rmSync(target, { recursive: true, force: true })
  for (const name of SKILLS) {
    if (!existsSync(join(temp, 'skills', name, 'SKILL.md'))) throw new Error(`${REPO} at ${ref} has no skills/${name}/SKILL.md`)
    cpSync(join(temp, 'skills', name), join(target, name), { recursive: true })
  }
  cpSync(join(temp, 'LICENSE.md'), join(target, 'LICENSE.md'))
  writeFileSync(join(target, 'VERSION'), `${REPO}/tree/${commit}/skills\n`)
  console.log(`sync-skills: ${SKILLS.join(', ')} from ${REPO} @ ${commit}`)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
