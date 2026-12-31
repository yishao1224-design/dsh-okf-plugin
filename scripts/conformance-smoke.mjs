/**
 * Compares `okf.js lint` with the official OKF validator it replaced.
 *
 * Each case is one page (or index, log) that breaks one rule of the spec. Lint
 * must report it; where Python with PyYAML is there, the official validate.py
 * (scripts/fixtures/okf-official/, kept for this test only and never shipped)
 * runs on the same files and must report the code the case is named for.
 * `npm run sync-skills` brings a newer validate.py in: a check it gained that
 * has no case here fails this test, with or without Python.
 * Run `npm run build` first.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const okf = join(root, 'lib', 'okf.js')
const validator = join(root, 'scripts', 'fixtures', 'okf-official', 'validate.py')
const NOW = '2027-01-01T00:00:00Z'

/** Official findings lint leaves out on purpose. */
const LEFT_OUT = {
  W119: 'a v0.2 path that resolves only from the root: lint says it does not exist, and to run migrate',
  I201: 'a passed stale_after: lint warns for stable pages, the ones a person has to re-check',
  I203: "extension keys: SCHEMA.md's property registry decides",
}

const page = (front, body = 'Text.') => `---\ntype: Concept\ntitle: T\ndescription: D.\n${front === '' ? '' : `${front}\n`}---\n\n# T\n\n${body}\n`
const computation = (front, body) => `---\ntype: Attested Computation\ntitle: T\ndescription: D.\n${front}\n---\n\n${body}\n`
const SQL = '# Computation\n\n```sql\nselect 1\n```'
const ATTESTED = 'runtime: dbt\nattester: { resource: https://example.com/a }'
/** [official code, file, content, what lint says about that file, as ERROR, WARN or INFO] */
const CASES = [
  ['E002', 'colon.md', page('resource: a: b'), /ERROR: .*:5: the frontmatter cannot be read: it is not valid YAML/],
  ['E002', 'unclosed.md', '---\ntype: Concept\ntitle: T\n', /ERROR: .*closing --- line is missing/],
  ['E002', 'at.md', page('resource: @x'), /ERROR: .*not valid YAML/],
  ['E002', 'tab.md', page('generated:\n\tby: "a/b"'), /ERROR: .*not valid YAML/],
  ['E002', 'tag.md', page('resource: !x y'), /ERROR: .*not valid YAML/],
  ['E002', 'alias.md', page('resource: *x'), /ERROR: .*not valid YAML/],
  ['E002', 'items.md', '---\n- a\n- b\n---\n\nText.\n', /ERROR: .*not a list of key: value/],
  ['E007', 'twice.md', page('status: draft\nstatus: stable'), /ERROR: .*:6: .*repeats the key 'status'/],
  ['E007', 'twice-nested.md', page('sources:\n  - id: a\n    id: b\n    resource: https://example.com'), /ERROR: .*repeats the key 'id'/],
  ['E004', 'sub/index.md', '---\ntitle: x\n---\n# Sub\n', /ERROR: .*no frontmatter/],
  ['E005', 'dates/log.md', '# Log\n\n## Yesterday\n', /ERROR: .*not YYYY-MM-DD/],
  ['E006', 'front/log.md', '---\ntitle: x\n---\n# Log\n', /ERROR: .*no frontmatter/],
  ['W118', 'order/log.md', '# Log\n\n## 2026-01-01\n\n## 2026-02-01\n', /WARN: .*newest date first/],
  ['W101', 'stale.md', page('stale_after: soon'), /WARN: .*stale_after 'soon' does not parse/],
  ['W101', 'stale-space.md', page('stale_after: "2027-06-30 14:00:00Z"'), /WARN: .*stale_after .* does not parse/],
  ['W101', 'no-offset.md', page('generated: { by: "a/b", at: "2026-06-30T14:00:00" }'), /WARN: .*generated\.at .*not a date-time/],
  ['W101', 'modified.md', page('sources:\n  - resource: https://example.com\n    last_modified: June'), /WARN: .*last_modified 'June'/],
  ['W101', 'window.md', page('usage_window: 2026'), /WARN: .*usage_window is a \{ from, to \}/],
  ['W102', 'generated.md', page('generated: me'), /WARN: .*generated needs a by/],
  ['W103', 'actor.md', page('generated: { by: me, at: "2026-06-30T14:00:00Z" }'), /WARN: .*generated\.by 'me' is not an actor/],
  ['W103', 'author.md', page('sources:\n  - resource: https://example.com\n    author: Bob'), /WARN: .*author 'Bob' is not an actor/],
  ['W104', 'verified.md', page('verified:\n  - by: "human:bob"'), /WARN: .*verified\[0\] needs both by and at/],
  ['W105', 'status.md', page('status: active'), /ERROR: .*status 'active' is not an OKF value/],
  ['W106', 'bare.md', page('sources:\n  - https://example.com'), /WARN: .*sources\[0\] is not a mapping/],
  ['W106', 'no-resource.md', page('sources:\n  - id: a'), /ERROR: .*sources\[0\] has no 'resource'/],
  ['W107', 'ids.md', page('sources:\n  - id: a\n    resource: https://example.com/1\n  - id: a\n    resource: https://example.com/2'), /ERROR: .*duplicate source id 'a'/],
  ['W108', 'footnote.md', page('', 'So.[^x]'), /WARN: .*footnote \[\^x\] has no sources entry/],
  ['W108', 'numbered.md', page('', 'So.[^1]\n\n[^1]: Somewhere.'), /WARN: .*footnote \[\^1\] has no sources entry/],
  ['W109', 'usage.md', page('sources:\n  - resource: https://example.com\n    usage_count: 5'), /WARN: .*usage_count needs a usage_window/],
  ['W110', 'tags.md', page('tags: a, b'), /WARN: .*tags 'a, b' is not a list/],
  ['W111', 'runtime.md', computation('attester: { resource: https://example.com/a }', SQL), /WARN: .*needs runtime/],
  ['W112', 'uncomputed.md', computation(ATTESTED, 'Text.'), /WARN: .*no computation/],
  ['W113', 'parameters.md', computation(`${ATTESTED}\nparameters:\n  - { name: a }`, SQL), /WARN: .*parameters\[0\] needs name and type/],
  ['W114', 'executor.md', computation(`${ATTESTED}\nexecutor: run`, SQL), /WARN: .*executor is a mapping/],
  ['W126', 'blocks.md', computation(ATTESTED, `${SQL}\n\n\`\`\`sql\nselect 2\n\`\`\``), /WARN: .*first of 2/],
  ['I205', 'attester.md', computation('runtime: dbt', SQL), /INFO: .*without an attester/],
  ['W115', 'link.md', page('', 'See [gone](gone.md).'), /WARN: .*link to gone\.md, which does not exist/],
  ['W115', 'link-file.md', page('', 'See [gone](/files/gone.pdf).'), /WARN: .*link to \/files\/gone\.pdf, which does not exist/],
  ['W116', 'replaced.md', page('status: deprecated\nsuperseded_by: gone.md'), /WARN: .*superseded_by gone\.md does not exist/],
  ['W116', 'source-file.md', page('sources:\n  - resource: gone.txt'), /WARN: .*source file gone\.txt does not exist/],
  ['W117', 'title.md', page('').replace('title: T', 'title: 2026'), /WARN: .*quote title: YAML reads 2026 as a number/],
  ['W117', 'index.md', '---\nokf_version: 0.3\ntitle: T\nlicense: our own words\n---\n\n# T\n', /WARN: .*quote okf_version: "0\.3"/],
  ['W116', 'index.md', undefined, /WARN: .*license 'our own words'/],
  ['W120', 'plain.md', '# No frontmatter\n', /WARN: .*not a concept/],
  ['W120', 'spaced.md', '--- \ntype: Concept\n---\n', /WARN: .*not a concept/],
  ['W122', 'day.md', page('generated: { by: "a/b", at: "2026-06-30" }'), /WARN: .*generated\.at is only a date/],
  ['W123', 'not-deprecated.md', page('superseded_by: valid.md'), /WARN: .*superseded_by means something only/],
  ['I204', 'older.md', page('generated: { by: "a/b", at: "2026-06-30T14:00:00Z" }\nverified:\n  - { by: "human:bob", at: "2026-06-29T14:00:00Z" }'), /INFO: .*verified only before its last change/],
]
/** Files neither may complain about: layout and values that are fine as they are. */
const VALID = {
  'valid.md': page([
    'tags: [', '  a,', ']', 'status: stable', 'stale_after: "2027-06-30"', 'resource: https://example.com/x',
    'generated: { by: "dsh/agent", at: "2026-06-30T14:00:00+02:00" }', 'verified: { by: "human:bob", at: "2026-06-30T12:00:00Z" }',
    'sources:', '  - id: src', '    resource: https://example.com/?a=b#c', '    last_modified: 2026-06-30', '    usage_count: 5', 'usage_window: { from: "2026-01-01", to: "2026-02-01" }',
  ].join('\n'), 'So.[^src] See [here](#t), [link](link.md?plain=1#t), [up](../elsewhere.md), [comma](a%2Cb.md) and `[code](nowhere.md)`.\n\n[^src]: Source.'),
  'a,b.md': page('description2: "a: b"').replace('description2: "a: b"\n', ''),
  'crlf.md': page('status: draft').replace(/\n/g, '\r\n'),
}

const work = mkdtempSync(join(tmpdir(), 'okf-conformance-'))
const problems = []
try {
  const put = (path, text) => {
    mkdirSync(dirname(join(work, path)), { recursive: true })
    writeFileSync(join(work, path), text)
  }
  for (const [, path, text] of CASES) if (text !== undefined) put(path, text)
  for (const [path, text] of Object.entries(VALID)) put(path, text)

  const known = new Set([...CASES.map(([code]) => code), ...Object.keys(LEFT_OUT)])
  // W125 (no root index, or no okf_version in it) needs a bundle of its own.
  known.add('W125')
  const bare = join(work, 'sub')
  if (!/WARN: \/index\.md: okf_version is not "0\.3"/.test(spawnSync(process.execPath, [okf, 'lint', '--bundle', bare], { encoding: 'utf8' }).stdout)) problems.push('W125: lint does not ask for okf_version')
  const codes = new Set([...readFileSync(validator, 'utf8').matchAll(/"([EWI]\d{3})"/g)].map(match => match[1]))
  for (const code of codes) if (!known.has(code)) problems.push(`${code}: validate.py has this check and lint has no case for it; add it to src/okf/conformance.ts and here`)

  const lint = spawnSync(process.execPath, [okf, 'lint', '--bundle', work], { encoding: 'utf8' }).stdout.split('\n')
  const about = path => lint.filter(line => new RegExp(`^(ERROR|WARN|INFO): /${path.replace(/[.]/g, '\\.')}[: ]`).test(line))
  for (const [code, path, , expected] of CASES) if (!about(path).some(line => expected.test(line))) problems.push(`${code} ${path}: lint does not report ${String(expected)}\n  ${about(path).join('\n  ')}`)
  for (const path of Object.keys(VALID)) {
    const said = about(path).filter(line => !/: (orphan|dead end)/.test(line))
    if (said.length > 0) problems.push(`${path}: lint complains about a valid page\n  ${said.join('\n  ')}`)
  }

  let compared = 'the official validator was not run (needs python3 with PyYAML)'
  const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
  if (spawnSync(python, ['-c', 'import yaml']).status === 0) {
    const run = spawnSync(python, [validator, work, '--json', '--now', NOW], { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } })
    const { findings } = JSON.parse(run.stdout)
    for (const [code, path] of CASES) if (!findings.some(finding => finding.path === path && finding.code === code)) problems.push(`${code} ${path}: the official validator does not report it`)
    // Whatever it says about any file, lint says something about that file too.
    for (const finding of findings) {
      if (finding.code in LEFT_OUT) continue
      if (!CASES.some(([code, path]) => path === finding.path && code === finding.code)) problems.push(`${finding.code} ${finding.path}: only the official validator reports this: ${finding.message}`)
    }
    compared = `the official validator agrees on ${findings.length} finding(s)`
  }
  if (problems.length > 0) {
    console.error(`conformance-smoke: FAIL\n${problems.join('\n')}`)
    process.exitCode = 1
  } else console.log(`conformance-smoke: ok, ${CASES.length} cases; ${compared}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
