/**
 * Take a newer version of the official OKF agent skills into this plugin.
 *
 * `skills/` holds okf-generate and okf-consume from one commit of the OKF
 * repository (`skills/VERSION`), with its LICENSE.md (Apache-2.0). They are not
 * plain copies: okf-generate is changed here to follow a bundle's SCHEMA.md and
 * okf.js. So this merges, file by file, what upstream changed since that commit
 * into what is here (`git merge-file`), and leaves conflict markers where both
 * changed the same lines: settle those by hand.
 *
 * validate.py is not shipped, since `okf.js lint` does its checks
 * (src/okf/conformance.ts). The official one goes to scripts/fixtures/okf-official/,
 * where `scripts/conformance-smoke.mjs` compares lint with it, and fails when it
 * has a check lint lacks.
 *
 * Usage: node scripts/sync-skills.mjs [ref]   (default: the current main)
 * Needs git and network access to github.com.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = 'https://github.com/open-knowledge-format/open-knowledge-format'
const SKILLS = ['okf-generate', 'okf-consume']
/** Upstream files kept somewhere else than `skills/<path>`, as they are. */
const VALIDATOR = 'okf-generate/scripts/validate.py'
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const target = join(root, 'skills')
const ref = process.argv[2] ?? 'main'
const versionFile = join(target, 'VERSION')
const version = readFileSync(versionFile, 'utf8')
const current = /\/tree\/([0-9a-f]{40})\/skills/.exec(version)?.[1]
if (current === undefined) throw new Error('skills/VERSION names no commit')

const temp = mkdtempSync(join(tmpdir(), 'okf-skills-'))
/** The skills' files at a commit: path under `skills/` → its text; and the commit. */
const upstream = (name, wanted) => {
  const dir = join(temp, name)
  mkdirSync(dir)
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
  git('init', '-q')
  git('config', 'core.autocrlf', 'false')
  git('remote', 'add', 'origin', REPO)
  git('fetch', '-q', '--depth', '1', 'origin', wanted)
  git('checkout', '-q', 'FETCH_HEAD')
  const files = new Map([['LICENSE.md', readFileSync(join(dir, 'LICENSE.md'), 'utf8')]])
  for (const skill of SKILLS) {
    if (!existsSync(join(dir, 'skills', skill, 'SKILL.md'))) throw new Error(`${REPO} at ${wanted} has no skills/${skill}/SKILL.md`)
    for (const entry of readdirSync(join(dir, 'skills', skill), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const path = join(entry.parentPath, entry.name)
      files.set(path.slice(join(dir, 'skills').length + 1).replaceAll('\\', '/'), readFileSync(path, 'utf8'))
    }
  }
  return { files, commit: git('rev-parse', 'HEAD') }
}

try {
  const before = upstream('before', current)
  const after = upstream('after', ref)
  const conflicts = []
  const put = (path, text) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  for (const path of new Set([...before.files.keys(), ...after.files.keys()])) {
    const was = before.files.get(path)
    const now = after.files.get(path)
    if (path === VALIDATOR) {
      if (now === undefined) throw new Error(`${REPO} at ${ref} has no skills/${VALIDATOR}`)
      put(join(root, 'scripts', 'fixtures', 'okf-official', 'validate.py'), now)
      continue
    }
    if (was === now) continue
    const file = join(target, path)
    const ours = existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : undefined
    if (now === undefined) {
      if (ours === was) rmSync(file)
      else if (ours !== undefined) conflicts.push(`${path} (removed upstream, changed here)`)
    } else if (ours === undefined) {
      if (was === undefined) put(file, now)
      else conflicts.push(`${path} (changed upstream, removed here)`)
    } else if (ours === was) put(file, now)
    else {
      const [mine, base, theirs] = [ours, was ?? '', now].map((text, index) => {
        const copy = join(temp, `side-${String(index)}`)
        writeFileSync(copy, text)
        return copy
      })
      const merged = spawnSync('git', ['merge-file', '-p', '-L', 'here', '-L', 'before', '-L', 'upstream', mine, base, theirs], { encoding: 'utf8' })
      if (merged.status === null || merged.status < 0 || merged.status > 127) throw new Error(`git merge-file failed on ${path}: ${merged.stderr}`)
      put(file, merged.stdout)
      if (merged.status > 0) conflicts.push(path)
    }
  }
  writeFileSync(versionFile, version.replace(current, after.commit))
  console.log(`sync-skills: ${SKILLS.join(', ')} from ${REPO}, ${current.slice(0, 12)} -> ${after.commit.slice(0, 12)}`)
  if (conflicts.length > 0) {
    console.error(`Settle by hand:\n${conflicts.map(path => `- skills/${path}`).join('\n')}`)
    process.exitCode = 1
  }
  console.log('Next: review the diff for rules that clash with SCHEMA.md, bump TOOLCHAIN_VERSION, build, and run npm run smoke.')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
