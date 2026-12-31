---
name: okf-generate
description: Create, update, migrate, repair, or validate an Open Knowledge Format (OKF) v0.3 bundle, including recording a verification. An OKF bundle is a directory of Markdown files with YAML frontmatter that documents data assets, metrics, policies, and procedures for people and agents. Use this skill when the user asks to write, generate, bootstrap, enrich, or migrate OKF documents or a knowledge bundle; to document tables, datasets, metrics, APIs, or playbooks in OKF; to add provenance, trust, lifecycle, or attested-computation fields; or to check a bundle for OKF conformance.
license: Apache-2.0
metadata:
  version: "0.1.0"
  publisher: google
  modified-by: dsh-okf (page types, properties, folders, status, sources and validation follow the bundle's SCHEMA.md and okf.js)
---

# Generate an OKF bundle

*Changed by the dsh-okf plugin from the official skill of the same name: its rules now match the ones a team wiki's `SCHEMA.md` and `okf.js lint` enforce.*

This skill produces an OKF v0.3 bundle that conforms to the specification and records the source of each fact. The specification is [`SPEC.md`](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md) in the OKF repository. [references/frontmatter.md](references/frontmatter.md) lists every field. [references/templates.md](references/templates.md) gives a template for each document type.

An OKF bundle is a directory tree. A concept is a Markdown file whose frontmatter has a non-empty `type`. A Markdown file without frontmatter or without `type`, such as a `README.md`, is not a concept. A file whose name does not end in `.md` is an asset. The file names `index.md` and `log.md` are reserved at every level.

Two things are particular to the bundles this skill is used on:

- **`SCHEMA.md`** at the bundle root holds the bundle's own rules: its page types, extra properties, folders, tags and team rules. `AGENTS.md` (in a team wiki hub, at the repository root) adds the rules for review, curation and pull requests. In a bundle without a `SCHEMA.md`, reuse the types, properties and folders its pages already have, and ask the user before you add one.
- **`okf.js`** is the toolchain. It needs only Node.js. `AGENTS.md` or the session context gives the command that runs it: in a team wiki hub `node scripts/okf.js <command> --bundle <Bundle>`, in a local knowledge base `node .agents/skills/okf-toolchain/okf.js <command>`. This skill writes `okf.js <command>` for short.

## Rules

1. **Write only what a source supports.** Do not invent columns, partitions, URLs, owners, numbers, policies, or review dates. If a fact has no source, omit it or ask the user.
2. **Record provenance.** List the sources of each concept in `sources`. Attach each specific claim to its source with a footnote whose label is the source `id`.
3. **Record authorship honestly.** Set `generated.by` to your own actor, `<tool>/<model>`, where `<tool>` is the agent product, such as `claude-code`, `codex`, or `antigravity`.
4. **Do not claim a verification that did not occur.** Do not add a `verified` entry on your own initiative. Add a `human:<id>` entry, also to a page that you wrote, only when that person confirmed the content, asked you to record it, and stated their id. Never infer an id from the machine, such as a login name or git configuration. Without an id, record no verification and say why.
5. **Never write the computation of an Attested Computation.** Copy it exactly from a sanctioned source, such as an approved SQL file, a dbt model, or a query from its owner. Cite that source. If no sanctioned computation exists, describe the metric without one and report the gap. Do not store an unreviewed query in the bundle unless the user explicitly asks; then store it as a draft page of a listed type, never linked as a computation.
6. **Keep what you do not own.** When you update a file, keep its other keys, its `verified` history, and text that a person wrote. Do not rewrite values that you did not change. The retired keys `created`, `updated` and `lifecycle` are the exception: remove them from a page that you change.
7. **Do not make up types, properties, folders or tags.** Use the ones that `SCHEMA.md` lists, spelled exactly as listed. If none fits, ask the user, and add one to `SCHEMA.md` only after they agree, before any page uses it. `okf.js lint` fails on an unlisted type or property.

## Procedure

### 1. Set the scope

1. Find or choose the bundle root. If the bundle exists, read its `SCHEMA.md`, its root `index.md` and the newest entries of its `log.md` first, and note its `okf_version`.
2. List the sources that you can read. Examples are schema metadata, such as `INFORMATION_SCHEMA` views or an OpenAPI file, documentation pages, runbooks, and notes from the user.
3. Tell the user which sources you cannot read.
4. If the scope is not clear, ask the user which assets or topics to include.

### 2. Plan the tree

1. Plan one concept per file. The concept ID is the file path without `.md`. Before each new page, run `okf.js similar "<planned title>"`, and update an existing page instead when one covers the subject.
2. Put pages at the bundle root, or in a folder that `SCHEMA.md` lists under *Folders*. Folders group pages by topic, never by type or kind. `queries/` holds saved answers only, `archive/` retired pages, and `sources/` files that a person handed over as-is, never Markdown.
3. Use stable lowercase file names, and never two paths that differ only by case.
4. Do not name a concept `index.md` or `log.md`.
5. If you plan more than 10 files, show the planned tree to the user before you write them.

### 3. Write each concept

1. Start the file with a line that is exactly `---`, and end the frontmatter with the next `---` line.
2. Set `type` to one that the *Type registry* in `SCHEMA.md` lists, for example `Concept` or `Entity`. Besides the fields in [references/frontmatter.md](references/frontmatter.md), use only properties that its *Property registry* lists for that type. Put facts about the subject, such as versions, sizes, endpoints and states, in the body, in a table when there are several, each cited.
3. Write `description` as one sentence.
4. If the concept describes an asset, set `resource` to the canonical URI of that asset.
5. Write `tags` as a YAML list, for example `[sales, orders]`, from the *Tag taxonomy* in `SCHEMA.md`. A consumer reads a scalar `tags` value as one tag, so `tags: sales, orders` is the single tag `sales, orders`.
6. Write `generated.at` and `verified[].at` as RFC 3339 date-times with an offset, such as `"2026-06-30T14:00:00Z"`. Other timestamps can also be a date, such as `"2026-12-31"`, which means 00:00 UTC on that day.
7. Follow the syntax rules in [references/frontmatter.md](references/frontmatter.md#syntax-section-4). Quote timestamps, actors, and values that look like numbers or booleans. Do not repeat a key.
8. Start the body with one to three paragraphs. Tell what the concept is, its grain or scope, how people use it, and its caveats.
9. Use the conventional headings when they apply: `# Schema` for columns or fields, `# Examples` for usage, and `# Computation` for an Attested Computation.

### 4. Link concepts and write paths

1. When the text names another concept in the bundle, link to it with a standard Markdown link, once per section and not from headings or code.
2. Write links in the body relative to the file, for example `../tables/orders.md`, because that form displays correctly on GitHub.
3. A path field (`resource`, `sources[].resource`, `superseded_by`) with a leading `/` resolves from the bundle root, and one without it from the directory of its file, like a link in the body. Both are correct. `okf.js move` keeps either form right.
4. Percent-encode spaces in paths, such as `my%20concept.md`.
5. Link only to concepts that exist or that you create in this run.

### 5. Record provenance, trust, and lifecycle

1. Give each `sources` entry a stable `id`, the required `resource`, and a `title`. Cite a source by its URL, a repository file at a commit (`.../blob/<commit>/<path>`). Never copy a source into the bundle as Markdown. Pin a file that can change: `blob:` for a file in this repository (`okf.js drift --hash <file>`), `sha256:` for a file under `sources/` or on this machine (`okf.js drift --sha256 <file>`).
2. Add `author` (an actor), `usage_count`, or `last_modified` only when you have the real value. Give each `usage_count` a `usage_window`.
3. List the concept's own `resource` as a source when the content came from it.
4. Cite a specific claim with a footnote, for example `Revenue excludes tax.[^rev-policy]`. Define it as `[^rev-policy]: Revenue recognition policy`. The label must equal a `sources[].id`. Do not use numbered labels such as `[^1]`.
5. Set `generated: { by: "<your actor>", at: "<current UTC time>" }` on each concept that you create or change.
6. Write actors as `<producer>/<version>` or `<scheme>:<id>`, with the schemes `human:`, `team:`, and `process:`. Only `human:` gives the human-reviewed trust tier.
7. Set `status: draft` on every page that you write or change, also when it was `stable`, unless you retire it: any edit makes a reviewed page an unreviewed draft again. So do not edit one only for its format. Only a review by a person makes a page `stable`.
8. To record such a review (rule 4), run `okf.js mark-reviewed <page> --by <id>`, or set the same fields by hand: append the `verified` entry, set `status: stable` and `stale_after`, and remove a `needs-review` tag. Leave the body and `generated` as they are.
9. If a concept is retired, keep the file with its definition and `verified` history, and set `status: deprecated`. If a replacement exists, set `superseded_by` to its path. State the reason in the body, under `## Deprecation` when there is no replacement.
10. To move or rename a concept, keep its `generated` and `verified` values, because a move does not change its meaning. To put a page into another folder, use `okf.js move FROM TO`, which repoints every link. When you rename a page, keep a short deprecated concept at the old path with `superseded_by` set to the new path.
11. A review sets `stale_after` to 182 days ahead, unless the person gives a date. On a draft, set it only when a source has a known review or refresh cycle. Do not guess a date.

### 6. Write an attested computation

Do this step only when you have a sanctioned computation (rule 5) and `SCHEMA.md` lists the type `Attested Computation` (rule 7).

1. Write the computation as its own concept with `type: Attested Computation`, and set its `runtime`.
2. Write its parameters, computation block, executor, and attester as [references/attested-computations.md](references/attested-computations.md) describes.
3. Link to the computation from each concept that uses its value.

### 7. Update the index and log files

1. Run `okf.js links` if you wrote `[[page]]` shorthand. It turns it into links.
2. Run `okf.js index`. It writes the root `index.md` and one per folder from the pages' titles and descriptions, and keeps the root's frontmatter. Do not edit the lists by hand. The root frontmatter holds `okf_version: "0.3"`, a `title`, a one-sentence `description` of the scope of the bundle and when to use it, and a `license` when you know it.
3. Run `okf.js log "**Update**: [Page](page.md) - why"` once for each change. It adds the entry under today's date, newest first.

### 8. Validate

1. Run `okf.js lint`. It checks the bundle against the OKF specification and the rules in `SCHEMA.md`.
2. Fix each error. A pull request with a lint error does not pass its checks.
3. Fix each warning, or tell the user why you kept it.
4. Read the info findings, such as verifications older than the content.

### 9. Report

Tell the user:

- the files that you created or changed,
- the concepts that you marked `deprecated`,
- the drafts that wait for a person's review, and the reviewed pages that your changes made drafts again,
- the facts that you could not source,
- the validation result.

## Update an existing bundle

1. Change only what your sources support. Keep the other content and its exact form.
2. Update `generated` and set `status: draft` on each page that you change, and leave the other pages alone.
3. Keep each `verified` entry. A verification counts only when it is not older than `generated.at`, so a changed page needs a new verification. Tell the user.

## Migrate an older bundle

To migrate a v0.1 or v0.2 bundle to v0.3, follow [references/migration.md](references/migration.md).
