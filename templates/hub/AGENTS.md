# Team wiki hub

This repository holds the team's knowledge: one [OKF v0.3](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)
bundle per project, registered in the table below. Agents working in a
project's code repository are pointed here by that repository's own AGENTS.md.

## Workflows

For these jobs, read the skill first and follow it; it names the commands to run.
Your agent may not load `skills/` on its own, so open the file.

| Job | Skill |
|---|---|
| Update a project's wiki after its code changed, or write it from the code for the first time | `skills/wiki-sync-from-code/SKILL.md` |
| Add a new project to this hub | `skills/wiki-new-project/SKILL.md` |
| Work through the pages waiting for review with a person | `skills/wiki-review/SKILL.md` |

## How to use it

1. Find the project in the registry, then read `<Bundle>/SCHEMA.md`, `<Bundle>/index.md`
   and the newest entries of `<Bundle>/log.md` before you change anything.
   Update an existing page rather than writing a duplicate: before every new page, run
   `node scripts/okf.js similar "<planned title>" --bundle <Bundle>` and read the pages it
   marks `SAME NAME` or `SIMILAR`. Write a new page only when none of them covers it.
2. **Find** pages by keyword with `node scripts/okf.js search "<words>" --bundle <Bundle>`.
   **Answer** from what they say, following *Answering rules* below.
3. **Write** with the `okf-generate` skill (`skills/okf-generate/`) and
   `<Bundle>/SCHEMA.md` (page types, properties, tags, review cycle and Team rules).
   A new project starts with `node scripts/okf.js new-project`, which lays out its bundle
   and registers it (see `skills/wiki-new-project/`); then fill it in with okf-generate.
4. Run `node scripts/okf.js links`, `index` and `lint` (all with `--bundle <Bundle>`)
   before proposing a change, and add a `log` entry per change. `lint` checks the pages
   against the OKF spec and the bundle's `SCHEMA.md`; it needs only Node.js.
5. Propose changes as a pull request that touches one project only, following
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
  - *reviewed* or *unreviewed* (see *Review rules*); say so when it was reviewed only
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

## Writing rules

- Every page an agent writes or changes is an unreviewed draft: `status: draft`,
  `generated: { by: "<tool>/<model>", at: "<RFC 3339 date-time>" }`.
  `generated.at` is the page's date: write no `created` or `updated` key, and remove
  them from a page you change (leave pages you do not change alone).
  Keep existing `verified` entries: they are history.
- **Types come from the registry.** Every page's `type` is one listed in the bundle's
  `SCHEMA.md` *Type registry*, spelled exactly as listed. Never make up
  a type: when none fits, ask the person, and add a new type to the registry only after
  they agree, before any page uses it. `okf.js lint` fails on an unlisted type.
- **Properties come from the registry too.** Besides the frontmatter properties OKF v0.3
  defines, a page carries only those in the bundle's `SCHEMA.md` *Property registry*, on
  the page types it names. Never make up a property. Facts about the subject (versions,
  sizes, endpoints, states) go in the body, in a table when there are several, each cited. When a property
  is really needed, ask the person, and add it to the registry only after they agree,
  before any page uses it. `okf.js lint` fails on an unlisted property.
  - A bundle whose `SCHEMA.md` has no *Property registry* yet follows the same rule; lint
    only warns there. When a person asks you to add one, first show them the properties lint
    warns about: each is either registered or moved into the page's body. Then add a
    `# Property registry` section with a table `| property | types | meaning |` (the property
    in backticks; types is `any` or the page types it is for).
- Cite each claim with a footnote whose label is a `sources[].id` (`[^id]`), and link
  pages with relative links.
- **No captures in git.** Cite every source by its URL in the page's `sources[].resource`
  (a repository file at a commit: `.../blob/<commit>/<path>`). Never copy a source into
  the hub as Markdown: `okf.js lint` fails on a `type: Source` page or any Markdown under
  `sources/`, and `okf.js migrate` replaces old captures with their URL.
  `sources/` only keeps files a person hands over as-is (a workbook, PDF, image), named
  `YYYY-MM-DD-<slug>.<ext>`, never edited afterwards.
- **Pin what can change**, so `node scripts/okf.js drift` notices:
  - a file in a git repository: cite it at a commit (`.../blob/<commit>/<path>`), or for a
    path in this repository add `blob:` (`node scripts/okf.js drift --hash <file>`);
  - a file under `sources/`: `sha256:` (`node scripts/okf.js drift --sha256 <file>`);
  - an ordinary web page: no hash; give `last_modified` (or the date read) and rely on
    `stale_after`. A page that must not be lost gets a PDF snapshot under `sources/`,
    pinned with `sha256:`, cited next to its URL.
  - No `file:///` sources here: a page brought over from a local knowledge base cites the
    file's copy in a repository (at a commit) or under `sources/` instead.
- Do not change `SCHEMA.md` unless a person asks for it.
- **Folders.** A page lives at the bundle root, or in a folder the bundle's `SCHEMA.md`
  lists under *Folders*. Folders group pages by topic (for a code project: by main
  module), never by type; the `type` field already says that. Never make up a folder.
  When the root holds more than about 20 pages, propose topic folders as a `SCHEMA.md`
  change (a person reviews it), then move pages with
  `node scripts/okf.js move <page> <folder>/`, which repoints every link.
  `sources/` (files handed over as-is) and `archive/` (retired pages) are the only fixed folders.
  `node scripts/okf.js index` gives each folder its own `index.md`.

## Review rules

A page is *reviewed* when its newest `verified` entry is by `human:<id>` and is not
older than its `generated.at`. Anything else is unverified, however good it looks.

- **Reviewing is a person's decision.** Never mark a page reviewed, or set `status: stable`
  on it, on your own initiative, however sure you are of what you wrote.
- **A person can ask you to mark pages reviewed for them**, pages you wrote included.
  Do it when that person, in the conversation, says which pages, confirms they have read them
  and agree with the content, and gives you their id. Ask for whatever is missing; never take
  an id from git, the login or a commit. On each of those pages, and no other, set the same
  fields as **Mark reviewed** on DSH's Team Wiki page (which they can also use instead).
  `node scripts/okf.js mark-reviewed <page>... --by <id> --bundle <Bundle>` does it:
  - add `{ by: "human:<id>", at: "<now, RFC 3339 date-time>" }` at the end of `verified`,
    keeping every earlier entry;
  - `status: stable`;
  - `stale_after: "<YYYY-MM-DD>"`, 182 days from today unless the person gives another date;
  - remove the `needs-review` tag if it is there.

  Leave the body and `generated` as they are. If the content still has to change, change it first
  and have the person confirm the result: a later edit makes the page an unreviewed draft again.
  A pull request that records a human review always waits for a person's decision.
- **The review queue** is every stable page tagged `needs-review`, or whose
  `stale_after` has passed (or cannot be parsed), plus what `node scripts/okf.js drift`
  reports. `node scripts/okf.js review-queue --bundle <Bundle>` lists it, together with the
  pages nobody has reviewed yet. Work it by re-reading each page against its sources:
  - still true: change nothing (any edit makes it an unreviewed draft again) and tell
    the person it is ready to be marked reviewed, which also drops the `needs-review` tag;
  - changed: rewrite it as a draft, re-pin the sources you re-read
    (`node scripts/okf.js drift --hash <file>` for `blob:`, `--sha256 <file>` for `sha256:`);
  - sources disagree: say so in the body, tag it `contested`, and ask a person; when the
    disagreement needs more than a sentence, write a `Conflict` page (if the bundle's registry
    lists that type) that links both sides, and link it from the contested page;
  - wrong or obsolete: deprecate it (see below).
- When you find a contradiction or a moved source and cannot fix it now, tag the
  page `needs-review` and say why in the log entry.

## Curation rules

- **Deprecate, don't delete.** A wrong or replaced page gets `status: deprecated` and
  either `superseded_by: <relative link>` or a `## Deprecation` section saying why.
  The body must say it too, for readers that ignore frontmatter.
- **Merge duplicates** into the better page; the other becomes a short deprecated page
  with `superseded_by` pointing at it. Repoint the links to it.
- **Split** a page that covers several subjects into one page each; the old path keeps
  a short page linking to them (deprecated with `superseded_by` when one page replaces it).
- **Rename or move** a page by leaving a deprecated page at the old path with
  `superseded_by` to the new one, and repoint the links.
- **Archive** a deprecated page by moving it under `<Bundle>/archive/` only once nothing
  links to it (`grep` the bundle for its path; `lint` reports broken links). Archived pages are
  history: never edit them.
- Delete a file only when it is unreferenced and a person asked for it.
- Every curation step is a `log` entry naming the pages involved.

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
