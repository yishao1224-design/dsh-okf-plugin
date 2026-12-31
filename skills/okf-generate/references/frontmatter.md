# OKF v0.3 frontmatter fields

*Changed by the dsh-okf plugin from the official okf-generate skill.*

This file lists the frontmatter fields that pages here use. Section numbers refer to [`SPEC.md`](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md). OKF lets a producer add other keys. In these bundles a page carries only the fields below and those that the *Property registry* in the bundle's `SCHEMA.md` lists.

## Syntax (section 4)

- The file starts with a line that is exactly `---`. The frontmatter ends at the next line that is exactly `---`.
- The frontmatter parses as a YAML 1.2 mapping with the core schema.
- A key does not repeat.
- Quote each value that looks like a number or a boolean, for example `okf_version: "0.3"`.
- Do not use custom YAML tags.
- When you change a file, do not rewrite the values that you did not change.

## Core fields (section 4.1)

| Field | Status | Value |
|---|---|---|
| `type` | Required | A type that the *Type registry* in the bundle's `SCHEMA.md` lists, spelled exactly as listed. A file without `type` is not a concept. |
| `title` | Optional | The display name. A consumer can derive one from the file name. |
| `description` | Optional | One sentence. Index files, search snippets, and previews use it. |
| `resource` | Optional | The URL of the thing that the page describes, such as a repository or a service. Omit it for an idea or a procedure. |
| `tags` | Optional | A YAML list of short strings from the *Tag taxonomy* in `SCHEMA.md`. A scalar value is one tag. |

## Provenance (section 5.1)

| Field | Status | Value |
|---|---|---|
| `sources` | Optional | A list of source entries. |
| `sources[].resource` | Required in each entry | A URL, or a path in the bundle or the repository. |
| `sources[].id` | Required when the body cites the source | A stable key. Footnote labels use it. |
| `sources[].title` | Optional | The display label. |
| `sources[].author` | Optional | The actor (section 7) that produced the source. It shows authority. |
| `sources[].last_modified` | Optional | When the source last changed. It shows recency. |
| `sources[].blob` | Not OKF, read by `okf.js drift` | The git blob hash of a file in the repository, to notice when it changes (`okf.js drift --hash <file>`). |
| `sources[].sha256` | Not OKF, read by `okf.js drift` | The hash of a file under `sources/` or on this machine (`okf.js drift --sha256 <file>`). |

## Trust (sections 5.2 and 5.3)

| Field | Status | Value |
|---|---|---|
| `generated` | Optional | `{ by, at }`. It records how the current content was produced. |
| `generated.by` | Required in `generated` | An actor (section 7). |
| `generated.at` | Optional | The time of the last change. It is the page's date. |
| `verified` | Optional | A list of `{ by, at }` confirmation events. Both keys are required in an event. A single mapping counts as a list with one entry. |

A consumer derives the trust tier from the current events only. An event is current when its `at` is equal to or later than `generated.at`, or when `generated` is absent.

| Current events | Trust tier |
|---|---|
| None | unverified |
| Only actors without the `human:` scheme | machine-confirmed |
| At least one `human:` actor | human-reviewed |

## Lifecycle (sections 5.4 and 5.5)

| Field | Status | Value |
|---|---|---|
| `status` | Write it on every page | `draft`, `stable`, or `deprecated`. A missing value means `stable`. |
| `superseded_by` | Optional | The path of the concept that replaces this one. It has a meaning only with `status: deprecated`. |
| `stale_after` | Optional | A timestamp. The concept is stale when the current time is at or after it. A value that does not parse counts as stale. |

## Root index only (section 8.1)

These keys are allowed only in the frontmatter of the bundle-root `index.md`. An `index.md` below the root has no frontmatter. `log.md` has no frontmatter.

| Field | Value |
|---|---|
| `okf_version` | The OKF version, as a quoted string such as `"0.3"`. |
| `title` | The display name of the bundle. |
| `description` | One sentence that states the scope of the bundle and when to use it. Agents use it to choose a bundle. |
| `license` | An SPDX expression, such as `CC-BY-4.0`, or the path of a license file in the bundle. |

## Value formats

- **Timestamp (section 5).** The timestamp keys are `generated.at`, `verified[].at`, `stale_after`, and `sources[].last_modified`. Each value is an RFC 3339 date-time with an offset, for example `"2026-06-30T14:00:00Z"`, or a date, for example `"2026-06-30"`, which means the start of that day in UTC. Use the date-time form for `generated.at` and `verified[].at`.
- **Actor (section 7).** `<producer>/<version>` for an agent or a tool, or `<scheme>:<id>`. The defined schemes are `human:` for a person, `team:` for a group, and `process:` for an automated process. Only `human:` gives the human-reviewed trust tier.
- **Path (section 6).** A URL, a path that starts with `/` and resolves from the bundle root, or another path that resolves from the directory of its file. Percent-encode a space as `%20`. Paths are case-sensitive.
