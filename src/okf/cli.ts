/**
 * `okf.js`: the OKF toolchain as a command, for wiki repositories (their CI
 * and the agents working in them) and new knowledge bases. Built to
 * `lib/okf.js`; the plugin copies it to `scripts/okf.js`.
 *
 *     node scripts/okf.js <command> [--bundle DIR] …
 *
 *     init [--name NAME] [--description TEXT]   lay out a new bundle
 *     lint [--official] [--python PY] [--validator FILE]
 *                                              the bundle's conventions; with
 *                                              --official also the official
 *                                              OKF validator (validate.py)
 *     index                                    regenerate index.md (and one per folder)
 *     move FROM TO                             move a page (TO ending in / keeps its
 *                                              name) and repoint every link to it
 *     links                                    expand [[wiki-links]]
 *     log "MESSAGE"                            add a log.md entry for today
 *     drift [--hash FILE | --sha256 FILE]      check pinned sources (blob: and sha256:);
 *                                              --hash prints a file's blob pin,
 *                                              --sha256 its sha256 pin
 *     migrate [--dry-run]                      move the bundle to OKF v0.3
 *     version
 *
 * `--bundle` is relative to the current folder; without it the folder itself
 * is the bundle when it holds SCHEMA.md, else its one subfolder that does.
 * Exit 0 on success, 1 when lint finds errors or drift finds moved sources,
 * 2 on a usage problem.
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appendLog, detectBundle, drift, expandLinks, fileSha256, formatLint, gitBlob, initBundle, lint, migrateBundle, movePage, OKF_VERSION, runOfficialValidator, TOOLCHAIN_VERSION, writeIndex } from './toolchain.ts'

const [command, ...rest] = process.argv.slice(2)
const flags = new Map<string, string | true>()
const positional: string[] = []
for (let index = 0; index < rest.length; index += 1) {
  const arg = rest[index] ?? ''
  if (!arg.startsWith('--')) {
    positional.push(arg)
    continue
  }
  const [key, inline] = arg.slice(2).split(/=(.*)/s, 2)
  const next = rest[index + 1]
  if (inline !== undefined) flags.set(key ?? '', inline)
  else if (['bundle', 'name', 'description', 'python', 'validator', 'hash', 'sha256'].includes(key ?? '') && next !== undefined) {
    flags.set(key ?? '', next)
    index += 1
  } else flags.set(key ?? '', true)
}
const flag = (name: string): string | undefined => {
  const value = flags.get(name)
  return typeof value === 'string' ? value : undefined
}

/**
 * Stop with a usage error.
 * @param message - what is wrong.
 * @returns never.
 */
function usage(message: string): never {
  console.error(`okf.js: ${message}`)
  console.error('usage: node okf.js <init|lint|index|links|log|move|drift|migrate|version> [--bundle DIR] …')
  process.exit(2)
}

if (command === undefined) usage('no command')
if (command === 'version' || command === '--version') {
  console.log(`okf.js ${TOOLCHAIN_VERSION} (OKF ${OKF_VERSION})`)
  process.exit(0)
}

const given = flag('bundle')
const root = given !== undefined ? resolve(given) : command === 'init' ? process.cwd() : detectBundle(process.cwd())
if (root === undefined) usage('no bundle here (no SCHEMA.md, or several folders hold one); pass --bundle DIR')
if (command !== 'init' && !existsSync(root)) usage(`bundle not found at ${root}; run 'okf.js init'`)

switch (command) {
  case 'init': {
    const name = flag('name') ?? root.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Knowledge base'
    const description = flag('description')
    for (const made of initBundle(root, { name, ...description === undefined ? {} : { description } })) console.log(`created ${made}`)
    const report = lint(root)
    console.log(`\nhealth check:\n${formatLint(report)}`)
    process.exit(report.errors.length > 0 ? 1 : 0)
    break
  }
  case 'lint': {
    const report = lint(root)
    const official = flags.has('official')
    if (official) {
      const here = dirname(fileURLToPath(import.meta.url))
      const validator = flag('validator') ?? [join(process.cwd(), 'skills', 'okf-generate', 'scripts', 'validate.py'), join(process.cwd(), '.agents', 'skills', 'okf-generate', 'scripts', 'validate.py'), join(here, '..', 'skills', 'okf-generate', 'scripts', 'validate.py'), join(here, '..', 'okf-generate', 'scripts', 'validate.py')].find(path => existsSync(path))
      const python = flag('python') ?? process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
      const result = validator === undefined ? { ran: false, errors: [], warnings: [], infos: [], skipped: 'no skills/okf-generate/scripts/validate.py found' } : runOfficialValidator(root, validator, python)
      if (result.ran) {
        report.errors.push(...result.errors.map(line => `official ${line}`))
        report.warnings.push(...result.warnings.map(line => `official ${line}`))
        report.infos.push(...result.infos.map(line => `official ${line}`))
      } else {
        report.warnings.push(`official validator skipped: ${result.skipped ?? 'it could not run'} (it needs Python 3.9+ and PyYAML)`)
      }
    }
    console.log(formatLint(report))
    process.exit(report.errors.length > 0 ? 1 : 0)
    break
  }
  case 'index': {
    console.log(`index.md regenerated: ${String(writeIndex(root))} entries`)
    break
  }
  case 'links': {
    const result = expandLinks(root)
    console.log(`links: expanded ${String(result.expanded)} wiki-link(s) in ${String(result.files)} file(s)`)
    if (result.ambiguous > 0) console.log(`  ${String(result.ambiguous)} ambiguous, left as-is; disambiguate with [[/path.md|text]]`)
    if (result.missing > 0) console.log(`  ${String(result.missing)} unresolved, left as-is; the target page is not written yet`)
    break
  }
  case 'log': {
    const message = unmojibake(positional.join(' ').trim())
    if (message === '') usage('log needs a message')
    const count = appendLog(root, message)
    console.log(`logged (${String(count)} entries total)`)
    if (count > 500) console.log('WARN: log.md exceeds 500 entries; move old years to archive/log-YYYY.md')
    break
  }
  case 'drift': {
    const file = flag('hash')
    if (file !== undefined) {
      const sha = gitBlob(resolve(file))
      if (sha === undefined) usage(`cannot hash ${file}`)
      console.log(sha.slice(0, 12))
      break
    }
    const hashed = flag('sha256')
    if (hashed !== undefined) {
      const sha = fileSha256(resolve(hashed))
      if (sha === undefined) usage(`cannot read ${hashed}`)
      console.log(sha)
      break
    }
    const report = drift(root)
    const stale = report.results.filter(result => result.state !== 'ok')
    for (const result of stale) {
      const pinned = result.kind === 'sha256' ? `sha256 ${result.pinned.slice(0, 12)}` : result.pinned
      console.log(result.state === 'gone'
        ? `GONE:  ${result.page} -> ${result.resource} (pinned ${pinned}; the file is missing)`
        : `MOVED: ${result.page} -> ${result.resource} (pinned ${pinned}, now ${(result.current ?? '').slice(0, 12)})`)
    }
    if (report.gitUnavailable) console.log('drift: git unavailable; blob: pins not checked')
    console.log(`\ndrift: ${String(stale.length)} stale of ${String(report.results.length)} pinned source(s)`)
    if (stale.length > 0) console.log("re-verify each page against its file, then re-pin it: 'okf.js drift --hash <file>' for blob:, 'okf.js drift --sha256 <file>' for sha256:; tag the page needs-review if its claims moved")
    process.exit(stale.length > 0 ? 1 : 0)
    break
  }
  case 'move': {
    const [from, to] = positional
    if (from === undefined || to === undefined || positional.length !== 2) usage('move needs FROM and TO (bundle-relative paths)')
    try {
      const moved = movePage(root, from, to)
      console.log(`moved to ${moved.to}; repointed references in ${String(moved.rewritten)} file(s)`)
      console.log('next: run index and lint, and add a log entry')
    } catch (error) {
      usage(`move: ${(error as Error).message}`)
    }
    break
  }
  case 'migrate': {
    const dryRun = flags.has('dry-run')
    const changed = migrateBundle(root, { dryRun })
    for (const item of changed) console.log(`${dryRun ? 'would migrate' : 'migrated'} ${item.path}: ${item.notes.join(', ')}`)
    console.log(`\nmigrate: ${String(changed.length)} file(s) ${dryRun ? 'to change' : 'changed'}`)
    if (changed.length > 0 && !dryRun) console.log('next: run links, index and lint, then add a log entry')
    break
  }
  default:
    usage(`unknown command '${command}'`)
}

/**
 * Undo UTF-8 text read as Windows-1252 on its way in (Windows PowerShell 5.1
 * passing a UTF-8 command line: `—` arrives as `â€”`, `中` as `ä¸­`). Only when
 * the whole message maps back to bytes that are valid UTF-8; else unchanged.
 * @param text - the message as received.
 * @returns the repaired message, or the same text.
 */
function unmojibake(text: string): string {
  if (!/[Â-ô][\u0080-¿ŒœŠšŸŽžƒˆ˜–—‘-‚“-„†-•…‰‹›€™]/.test(text)) return text
  const high: Record<string, number> = {
    '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8A, '‹': 0x8B, 'Œ': 0x8C, 'Ž': 0x8E,
    '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9A, '›': 0x9B, 'œ': 0x9C, 'ž': 0x9E, 'Ÿ': 0x9F,
  }
  const bytes: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    const byte = code <= 0xFF ? code : high[char]
    if (byte === undefined) return text
    bytes.push(byte)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes))
  } catch {
    return text
  }
}
