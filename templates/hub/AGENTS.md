# Team wiki hub

This repository holds the team's knowledge: one [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)
bundle per project, registered in the table below. Agents working in a
project's code repository are pointed here by that repository's own AGENTS.md.

## How to use it

1. Find the project in the registry, then read `<Bundle>/index.md` and the pages it lists.
   To answer from a bundle, use the official `okf-consume` skill (`skills/okf-consume/`):
   it reports each page's trust tier, status and freshness.
2. To write or change pages, use the official `okf-generate` skill (`skills/okf-generate/`),
   and follow `<Bundle>/SCHEMA.md` (page types, tags and Team rules) on top of it.
   - Every page an agent writes or changes is an unreviewed draft: `status: draft`,
     `generated: { by: "<tool>/<model>", at: "<RFC 3339 date-time>" }`.
   - Record a `verified` entry by `human:<id>` only when that person confirmed the
     content and gave their id. A pull request that records a human review always
     waits for a person. People can also use Mark reviewed on DSH's Team Wiki page.
3. Never edit anything under a bundle's `sources/`; capture a new dated file instead.
4. Run `node scripts/okf.js lint --bundle <Bundle> --official` before proposing a change
   (`--official` adds the official validator, which needs Python 3.9+ and PyYAML).
   `node scripts/okf.js links|index|log|drift|migrate --bundle <Bundle>` do the other chores.
5. Propose changes as a pull request that touches one project only.
   A pull request that only adds or edits unreviewed pages may merge automatically;
   anything else waits for a person.
6. `published/Projects/` is generated (the Publish button in DSH's Team Wiki page)
   and synced to the Azure DevOps wiki after merge. Do not edit it by hand.
7. `scripts/okf.js`, `skills/` and `.github/wiki/` are kept up to date by the plugin. Do not edit them.

## Project registry

One row per project. Agents read this table to find a project's OKF bundle in this repository.

| Project | Repo | Summary | Owner | Bundle |
|---|---|---|---|---|
