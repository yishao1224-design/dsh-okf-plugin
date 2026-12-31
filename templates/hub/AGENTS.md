# Team wiki hub

This repository holds the team's knowledge: one [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)
bundle per project, registered in the table below. Agents working in a
project's code repository are pointed here by that repository's own AGENTS.md.

**Read `<Bundle>/SCHEMA.md` first, all of it, before you write or change a page.** Its
registries and *Team rules* say which types, properties, folders and tags exist, and how pages
are written, cited, reviewed and retired. This file says how to work in the hub: finding
pages, answering, and pull requests. On how pages are written, `SCHEMA.md` decides.

## Workflows

For these jobs, read the skill first and follow it; it names the commands to run.
Your agent may not load `skills/` on its own, so open the file.

| Job | Skill |
|---|---|
| Update a project's wiki after its code changed, or write it from the code for the first time | `skills/wiki-sync-from-code/SKILL.md` |
| Add a new project to this hub | `skills/wiki-new-project/SKILL.md` |
| Work through the pages waiting for review with a person | `skills/wiki-review/SKILL.md` |

## How to use it

1. Find the project in the registry below. Read `<Bundle>/SCHEMA.md`, then `<Bundle>/index.md`
   and the newest entries of `<Bundle>/log.md`.
2. **Find** pages by keyword with `node scripts/okf.js search "<words>" --bundle <Bundle>`.
   **Answer** from what they say, following *Answering rules* below.
3. **Write** with the `okf-generate` skill (`skills/okf-generate/`), following `SCHEMA.md`.
   A new project starts with `node scripts/okf.js new-project`, which lays out its bundle
   and registers it (see `skills/wiki-new-project/`).
4. **Check** with `node scripts/okf.js lint --bundle <Bundle>`, which needs only Node.js. It
   enforces the rules `SCHEMA.md` marks **[lint]**. The commands `SCHEMA.md` names as `okf.js ...` run here as
   `node scripts/okf.js ... --bundle <Bundle>`.
   When lint says the Team rules are behind, follow the current ones
   (`node scripts/okf.js rules --print`) and offer the person to update the file: with their
   agreement, `node scripts/okf.js rules --bundle <Bundle>` does it.
5. **Propose** changes as a pull request that touches one project only, following
   *Pull request rules* below. Never push to the base branch.
6. `published/Projects/` is generated (the Publish button in DSH's Team Wiki page)
   and synced to the Azure DevOps wiki after merge. Do not edit it by hand.
7. `scripts/okf.js`, `skills/`, `.github/wiki/` and this section of AGENTS.md (everything
   above the project registry) are kept up to date by the plugin. Do not edit them.

## Answering rules

- **Answer from the pages.** When the wiki does not cover the question, or part of it, say
  so. Mark anything you add from general knowledge as such.
- **Read more than the first hit.** Search for other pages on the same subject before you
  answer, and follow the links that bear on the question.
- **Say how far to trust each page you use**, and name or link it:
  - *reviewed* or *unreviewed* (see *Review* in `SCHEMA.md`); say so when it was reviewed only
    before its last change;
  - a `draft`, a page tagged `needs-review` or `contested`, or one whose `stale_after` has
    passed (or cannot be parsed): it needs checking, which does not make it wrong;
  - a `deprecated` page is not current: follow its `superseded_by`, or look in its body for
    what replaced it, and say that you did.
- **When pages disagree**, tell the person, and say which one you followed. Prefer a page
  that is not deprecated, then a reviewed one, then one that is not past its
  `stale_after`, then the later `generated.at`.
- **Give the sources** behind the claims you repeat: the title and URL in the page's
  `sources` for each footnote.
- **Answering changes nothing.** To keep an answer the person asks to save, follow
  *Saved answers* in `<Bundle>/SCHEMA.md` (a draft `type: Query` page in `queries/`).

## Pull request rules

In a DSH maintenance session, the plugin does all of this when the person presses
Open pull request: do not commit or push yourself. Any other agent follows these steps.

- **Branch.** Never commit or push to the base branch (usually `main`). Start each round of
  changes from its latest commit, on a new branch:
  - an existing project: `wiki/<folder>-<YYYYMMDDHHMM>-<4 random hex digits>`,
    for example `wiki/payments-202612291430-a3f9`;
  - a new project: `wiki/new-<folder>-<4 random hex digits>`.

  Later edits go to the same branch while its pull request is open. Once it has merged or
  closed, start a new branch. Do not push to a branch someone else is working on.
- **Title.** One line, at most 120 characters, saying what changed:
  - one page: `Add <page title>`, `Update <page title>` or `Remove <page title>`;
  - several pages: `<Project>: <what changed>`, for example `Payments: adds 3 pages and updates 1 page`;
  - a new project: `Add the <Project> project wiki`.
- **Description.** Start with a short summary of what the pages now say and why, not just
  which files changed. Then list the pages under **New pages**, **Updated pages** and
  **Removed pages**, one line each: ``- <page title> — <description> (`<path in the bundle>`)``.
  End with an **Auto-merge** section: either that the change is eligible, or that it needs a
  person and why.
- **Check who may merge it.** After committing, fetch the base branch and run
  `node .github/wiki/check-pr.js origin/<base branch>`. It prints `eligible for auto-merge`,
  or the reasons a person is needed; copy those into the description.
  On GitHub, add the `wiki-auto-merge` label only when it says eligible and lint passes,
  and remove the label if a later push changes that. CI checks again before merging.
- **Push and open it.** Push the branch with `git push -u origin <branch>`, using the Git login
  already on the machine. Then open the pull request with the first of these you can use:
  1. **GitHub CLI**, when `gh auth status --hostname <host>` says it is signed in
     (`<host>` is the hub's: `github.com`, or your GitHub Enterprise host). In the hub's folder:
     - put the description in a file outside the repository, then run
       `gh pr create --base <base branch> --head <branch> --title "<title>" --body-file <file>`;
     - only when the check above allows the label: `gh label create wiki-auto-merge`
       (ignore the error if it already exists), then `gh pr edit <number> --add-label wiki-auto-merge`.
  2. **Your own GitHub tool** (an MCP server or a built-in one), if it reaches the hub's host:
     same base, branch, title, description and label.
  3. **Neither:** give the person this link, with the title and description ready to paste, and
     tell them whether the label applies:
     `https://<host>/<owner>/<repo>/compare/<base branch>...<branch>?expand=1`.

  When the branch already has an open pull request (`gh pr list --head <branch>`), pushing updates
  it: do not open a second one, only bring its title, description and label up to date.
  For a hub on Azure DevOps, use `az repos pr create` when it is signed in, else the link
  `<repository URL>/pullrequestcreate?sourceRef=<branch>&targetRef=<base branch>`;
  leave auto-complete to a person.
  Finish by giving the person the pull request's link and saying whether it needs them.
- **No tokens in the conversation.** Never ask the person to paste a token or password, never look
  for one in files or settings, and never write one to a file, a remote URL or a command.
  If signing in is needed, ask them to run `gh auth login --hostname <host>` themselves.
  If the push is refused, stop and tell them: they need write access to the hub.
- **A person always decides** on a pull request that does any of these (it never merges automatically):
  - changes `AGENTS.md` (adding a project to the registry included) or anything under `published/`;
  - changes a `SCHEMA.md`, an archived page, or a file already under `sources/`;
  - edits a reviewed page, deletes a page, or records a human review;
  - changes anything else outside the project's bundle, such as `scripts/`, `skills/` or `.github/`.

  Only a pull request that just adds or edits unreviewed pages (with their `index.md` and
  `log.md`, and new non-Markdown files under `sources/`) may merge automatically, where the
  hub has that turned on.
- **Merging.** Apart from that automatic merge, merge a pull request only after a person has
  explicitly agreed, in the conversation, to merge that pull request. First tell them what
  it changes and why it needs a person. Asking you to write pages or open the pull request
  is not agreement, and neither is silence or a comment on the pull request. If its content
  changes after they agreed, ask again. Never submit an approving review yourself, and never
  bypass a failing check or a required review.

## Project registry

One row per project. Agents read this table to find a project's OKF bundle in this repository.
A project with several code repositories lists them in its Repo cell, separated by `<br>`.

| Project | Repo | Summary | Owner | Bundle |
|---|---|---|---|---|
