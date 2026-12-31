---
name: wiki-new-project
description: Add a new project to this team wiki hub - ask for its name, code repositories, owner and summary, create and register its wiki, write the first pages from the code and open a pull request. Use when asked to add, create, register or onboard a project in the team wiki.
---

# Add a project to the hub

Run every command from the hub's folder (the one with `AGENTS.md`).

**In DSH**, the person uses **New project wiki** on the Team Wiki page instead, which does
steps 2 and 3.

## 1. Ask, and check it is new

You need these from the person. Ask for all that are missing in one message:

- **Name** of the project, as the team says it.
- **Code repositories**: the URL of each one (https or ssh, without a password or token).
- **Owner**: who answers for the wiki and reviews its pages, for example `@alice`.
- **Summary**: one line on what the project is. You may suggest one from its README.

Do not guess the owner. Read the registry in `AGENTS.md`: if the project or one of its
repositories is already there, tell the person. More code for an existing project is a new
URL in that row's Repo cell (separated by `<br>`), followed by a sync, not a new project.

## 2. Start a branch

Fetch the base branch and start `wiki/new-<folder>-<4 random hex digits>` from it, as
*Pull request rules* in `AGENTS.md` say.

## 3. Create and register it

```
node scripts/okf.js new-project --name "<Name>" --repo <URL> --owner "<owner>" --summary "<one line>"
```

Repeat `--repo` for several repositories. The folder comes from the name; pass
`--folder <folder>` for another one, or when the name has no Latin letters. The command
creates `SCHEMA.md`, `index.md` and `log.md` and adds the registry row. Do not write those by
hand, and do not run `init` as well. If it refuses, nothing was changed: fix what it says and
run it again. Pass on any `note:` it prints that the person should decide.

## 4. Fill in SCHEMA.md

Read `<folder>/SCHEMA.md`, all of it. Then write the **Domain** paragraph (what the wiki covers, for whom, from
which sources) and the tags the project needs. Leave the type and property registries as they
are, *Folders* empty while the wiki is small, and *Team rules* alone. A rule the team gives for this
wiki only goes under *Project rules*.

## 5. Write the first pages

Follow `skills/wiki-sync-from-code/SKILL.md` from step 2, on this same branch: `sync-status`
reports each repository as `NEW`, you read it through and write the pages as drafts, then
`sync-record` records the commits.

If there is no repository, or you cannot read it, ask the person for other sources, or stop
after step 4 and say that the wiki has no pages yet.

## 6. Check and propose

Finish with the `log`, `links`, `index` and `lint` commands of that skill, then open
the pull request titled `Add the <Name> project wiki`. It changes `AGENTS.md`, so a person
always decides on it, and it gets no `wiki-auto-merge` label.

Tell the person: the pull request's link, the pages you wrote, what you were unsure about, and
that the owner reviews the drafts next (`skills/wiki-review/SKILL.md`).
