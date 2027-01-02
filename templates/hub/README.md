# Team wiki hub

The team's knowledge, one [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format) bundle per project.

| Path | What it is |
|---|---|
| `AGENTS.md` | Rules for agents and the **project registry** |
| `<project>/` | One OKF bundle per project (`SCHEMA.md`, `index.md`, `log.md`, pages; `sources/` only for files handed over as-is) |
| `scripts/okf.js` | The shared toolchain (Node): `lint`, `index`, `links`, `log`, `drift`, `migrate` |
| `skills/` | How agents work here: `okf-generate` (writing pages; changed from the official OKF skill, Apache-2.0, see `skills/VERSION`) and the `wiki-*` workflows |
| `published/Projects/` | Pages rendered for the Azure DevOps wiki; generated, reviewed in pull requests |
| `.github/wiki/` | The pull request checker and the workflows to enable |

Maintain it from DSH's **Wiki Workbench** page: New project wiki, Edit wiki, Open pull request, Publish.

## Turning on the workflows

The workflows are in `.github/wiki/workflows/` so that setting up the hub needs
no `workflow` token permission. To turn them on, copy them to `.github/workflows/`
(copy them again when a toolchain update changes them):

- `wiki-lint.yml` lints every project wiki a pull request changes, on **every** pull
  request. Make its job `wiki-lint` a required check on the base branch. A pull request
  that changes no project wiki passes.
- `wiki-auto-merge.yml` re-checks each pull request with `.github/wiki/check-pr.js`
  and lets eligible ones (only unreviewed pages) merge themselves. Enable
  "Allow auto-merge" in the repository settings and make its job `wiki-check` a required
  check too, before relying on it. When a later push makes a pull request need a person,
  the job turns the auto-merge it had enabled off again; required, it holds the push
  back until then. Pull requests that need a person pass it and are merged by hand.
- `wiki-auto-complete-ado.yml` is the same guard for a hub in **Azure Repos**: add it
  as a pipeline and make it a required Build validation policy on the base branch.
  The plugin turns auto-complete on for eligible pull requests; this pipeline
  re-checks them and turns auto-complete off for any that need a person.
- `wiki-publish-to-ado.yml` syncs `published/Projects/` into the Azure DevOps wiki's
  `Projects/` section after a merge. Set `vars.ADO_WIKI_REPO`, optionally
  `vars.ADO_WIKI_BRANCH`, and `secrets.ADO_WIKI_PAT` first.
