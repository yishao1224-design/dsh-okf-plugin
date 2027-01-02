# dsh-okf

A DeepSeek Harness plugin for **OKF knowledge bundles** ([Open Knowledge Format](https://github.com/open-knowledge-format/open-knowledge-format), v0.3): folders of markdown pages with YAML frontmatter. It builds on the official `okf-generate` and `okf-consume` skills (in `skills/`, the first one changed to follow the project rules) and ships its own toolchain, `lib/okf.js`, which needs only Node.js. It replaces the older `knowledgeAgent` repository (its `kb-*` skills and `okf.py`).

It does four things:

1. **Fetch** a bundle from a git remote (GitHub, Azure DevOps, or any git host) into a local library folder, and update it later.
2. **Preview** any bundle in the library: stats, a filterable catalog, and a page reader.
3. **Attach a bundle to a chat session**, so the agent in that session gets the bundle's catalog and folder each turn and reads the pages itself.
4. **Run a team wiki** from the **Wiki Workbench** sidebar page: every project wiki in the team's wiki repository with its review counts and open pull requests, **New project wiki**, and **Edit wiki** (a session in the wiki's own workspace that ends in a pull request, which merges on its own when it only touches unreviewed pages). See [Team Wiki](#team-wiki).

Like the other `dsh_plugins` bundles it is a **standalone Harness bundle**. Nothing is imported from or written into a DSH source checkout.

```text
 session header:   … [📖 OKF · knowledgeAgent/okf]       <- chip, one per session
                                 │ click
 ┌───────────────────────────────▼──────────────────────────────────────────┐
 │ OKF bundles      This session uses [knowledgeAgent/okf ▾]            ✕ │
 ├──────────────────────┬───────────────────────────────────────────────────┤
 │ LIBRARY              │ knowledgeAgent/okf                                │
 │ ▸ knowledgeAgent/okf │ github.com/…/knowledgeAgent · okf                 │
 │   GitHub · This sess │ 26 pages · OKF 0.2 · Commit 045b394b · active 13 │
 │ ▸ team-kb            │ [Use in this session] [Update] [Remove]           │
 │   Azure DevOps       │ ┌ Filter pages ──────────────────────────────┐   │
 │ [＋ Add bundle]      │ CONCEPTS · 7                                      │
 │                      │   The Knowledge Lifecycle  Concept  active        │
 └──────────────────────┴───────────────────────────────────────────────────┘
```

## Set up

**Install** with the Harness `plugin_manager` tool (needs Full access or approval; Host code runs in the Harness process):

```text
plugin_manager action=install_bundle target=file:F:\project\dsh_plugins\dsh-okf-plugin
```

**Restart `dsh web` after installing**, and after any change to `lib/index.js`. Host code loads only at startup. The browser half hot-loads, so before the restart you will see the OKF chip, but the dialog says the Host does not answer.

`git` must be on the Host's `PATH`, or set `gitPath` (see Config).

## Use

Open a session and click **OKF**. The button sits in two places:

- in the composer's tool row, just left of the model selector. It is always there, including in a blank session before the first message, which is when you usually pick a bundle;
- in the session header, top right. DSH shows the header's utility buttons only after the session has messages.

- **Add bundle → From git:** paste the repository URL, then Fetch. The branch/tag and the bundle folder are optional. Without a folder, the plugin finds the bundle itself: a folder holding a `SCHEMA.md`, or an `index.md` whose frontmatter declares `okf_version`. If the repository holds several bundles it lists them and you pick one.
- **Add bundle → Local folder:** registers a bundle already on disk, for example `F:\project\team-kb\okf` or the project folder above it. Type the path, or press **Browse…** to choose it in DSH's own folder dialog, the one behind Add workspace (the `directory.browser` Component Factory). It always lists folders of **the computer running dsh**: in the page when you reach DSH remotely or its host has no desktop, in the system's dialog when you sit at that computer. On a DSH without that Factory the plugin opens the system dialog itself (Windows `FolderBrowserDialog`, macOS `choose folder`, Linux `zenity`/`kdialog`), and says so when there is no display. The plugin only records the path of a folder that already holds a bundle; it never deletes a local folder.
- **Start a new knowledge base:** choose an **empty** folder (OS litter like `desktop.ini` and an empty `.git` are ignored) and the button turns into **Create knowledge base**. The folder itself becomes the bundle, with no `okf/` subfolder: the plugin lays it out with its own toolchain (SCHEMA.md with the type registry, an empty property registry, an empty Folders list and the tag taxonomy, `index.md` declaring `okf_version: "0.3"` and the bundle's title, `log.md`, `sources/`; pages start at the root), writes a short `AGENTS.md` and the **agent kit** (below), and nothing else: no `scripts/` (DSH sessions also get the command for the plugin's own `lib/okf.js` in their context), no `.gitignore` and no `git init`: nothing in the plugin needs a local knowledge base to be a repository (drift pins local files with `sha256:`, and `blob:` uses `git hash-object`, which works outside a repository); run `git init` yourself when you want history. No Python is needed. **When DSH has the `okf-generate` skill** (the plugin ships it, see *Bundled OKF skills*; a copy found as `okf-generate/SKILL.md` in a `skillDirs` entry, `<DSH home>/skills` or `~/.agents/skills` counts too, unless it sets `user-invocable: false`), the new session opens with `/okf-generate …` prefilled in its composer, asking it to fill in the domain and first pages. Set `setupSkill: ''` on the row to open the session without a prompt, or another name to use a different skill. The new entry is editable at once: the folder is its editing workspace, and DSH opens a session there with the bundle attached.
- **A knowledge base inside a project:** choose a folder that holds files but no bundle (a code project, say) and the form offers **Create knowledge base in this folder**, with a subfolder name that defaults to `wiki` (nested names like `docs/wiki` work; `..` and absolute paths are refused). The subfolder holds only the bundle (SCHEMA.md, index.md, log.md). The agent rules go into the **project's root `AGENTS.md`** as a section marked `<!-- dsh-okf:knowledge-base wiki -->`: a new file when there is none, otherwise appended to its end in its own line endings, and replaced in place (never doubled) when the knowledge base is created again; they run the toolchain as `node .agents/skills/okf-toolchain/okf.js <command> --bundle wiki` from the project root, and the agent kit goes into the project root's `.agents/skills/`, shared by every knowledge base of the project. When the project is a git repository the wiki is versioned with the project, and its `AGENTS.md` tells the agent to cite project files by relative path (`../src/app.ts`) pinned with `blob:`, so `okf.js drift` notices code changes. The editing workspace is the project (its repository's top level), so the session sees the code, and `/okf-generate` is prefilled pointing at the subfolder. A subfolder that already holds a bundle is just added; one holding other files is refused. Apart from `AGENTS.md` and `.agents/skills/`, the project folder itself is never written to.
- **The agent kit: OKF skills for any coding agent.** So that GitHub Copilot, Codex, Claude Code or any other agent can work in a local knowledge base without DSH, the plugin copies into `.agents/skills/` beside the `AGENTS.md` it writes (the project root for a wiki subfolder; the knowledge base folder itself when it stands alone): the `okf-generate` and `okf-consume` skills (with their licence), and an `okf-toolchain` skill holding `okf.js` (Node.js only) and a `SKILL.md` listing its commands. `.agents/skills/` is the cross-agent skill folder Copilot and others scan; `AGENTS.md` also names each `SKILL.md` and the `node .agents/skills/okf-toolchain/okf.js …` command by relative path, so an agent that does not scan skill folders still finds them. `.agents/skills/.dsh-okf.json` records what the plugin wrote and each file's hash. Creating or adding a knowledge base there again refreshes the kit without duplicating it: a missing file is written, an unchanged copy from an older plugin is replaced, a file someone changed (or another installer put there) is kept (CRLF line endings from a Windows checkout do not count as a change), and a file an older kit had that the new one dropped is removed while it is unchanged. A folder the plugin never wrote a kit into is not given one when it is merely added. Commit `.agents/` with the project so the whole team's agents have it.
- **Preview:** select a bundle on the left. Filter the catalog by title, path, description or tag, and open a page to read it. Links between pages open in place. A page lists its `sources` above the body. Files kept as-is under `sources/` (a workbook, PDF or image a page cites, see the bundle's SCHEMA.md) open from that list or from a link in the body: with their default app when you sit at the computer running dsh (`explorer.exe`, `open` or `xdg-open`), and when DSH runs remotely in its right sidebar (PDF, Office, images, text) or, with no session on screen or for any other kind, as a browser download; URLs open in the browser.
- **Attach to the session:** pick the bundle in **This session uses**, or click **Use in this session**. It takes effect from the next turn. Choose **No bundle** to detach it.
- **Update** pulls the latest commit of a git bundle. If the local copy has edits, it refuses, and offers to overwrite them.
- **Remove** forgets a bundle and detaches it from every session. For a git bundle it can also delete the downloaded checkout.

### Wiki graph (right sidebar)

DSH's right sidebar (the panel with Local changes, file previews and the terminal) gets a **Wiki graph** tab type: pick it on the sidebar's start page, next to Workspace files and New terminal. It draws the link graph of the bundle this session uses (another library bundle can be picked at the top), and refreshes by itself every few seconds while visible, so pages the agent writes appear as it writes them.

- **Nodes** are pages, coloured by status (reviewed, unreviewed, draft, needs review including an overdue `stale_after`, deprecated) or, with **By type**, by `type` (a wiki whose pages all share one status, such as a new all-draft one, opens coloured by type); bigger nodes have more links. Every node is labelled with its title; where labels would overlap, the more linked page keeps its name, and zoomed far out only focused nodes are named. Pages that are linked to but not written yet are hollow. **Sources** adds what pages cite in `sources` (URLs, local files) as small squares. The root `index.md`, `log.md` and `SCHEMA.md` are left out: they link to everything.
- **Edges** are Markdown links (`/`-rooted from the bundle root, or relative to the page; `#anchors` ignored, links in code ignored), `[[wiki-links]]` resolved by file stem or title like `okf.js links`, `superseded_by` (dashed) and `sources` citations (dotted).
- **Click** a node to spotlight its neighbours (**2 hops** widens it) and show a card with its path, type, status, link counts and description; **double-click** or **Open** opens the page in the sidebar's own file preview, in a new pane when there is room. Pages already open in this session's sidebar wear a ring. Search dims everything that does not match; Enter jumps to the first hit. Drag to pan, scroll to zoom, drag a node to pin it.

The idea comes from Knowledge Compiler's vault-graph (Apache-2.0); no code is taken from it. The layout is a small force simulation on a canvas with no dependency (`src/client/graph.tsx`); the Host builds the graph (`GET /api/okf/graph?id=`, `src/host/graph.ts`). On a shell without the right sidebar's `sidebarRightTabs` service the tab simply is not registered.

### Editing a bundle

A bundle is edited **where it already is**. There is no second copy.

- **Edit as workspace** on a git bundle turns the library's own checkout (`<library>/repos/<id>`) into a normal clone: `git fetch --unshallow`, with file contents still fetched on demand and only the bundle's folder checked out. Then it registers that folder as a DSH workspace and opens a session there with the bundle attached.
- On a local bundle, the workspace is the git repository the folder sits in, when there is one, so committing stays inside the workspace too. Otherwise it is the bundle folder.
- **Open editing workspace** appears once a bundle is editable. It opens a session in that workspace again.

In a session whose workspace holds the bundle, the agent edits pages with DSH's own `edit` and `write`, with no approval prompt. The prompt context tells it to read `SCHEMA.md` first and follow it, list new pages in `index.md`, add a line to `log.md`, and not to commit or push unless you ask. Everywhere else the bundle is read-only, and the context says where its workspace is. Other sessions read the same folder, so they see edits as soon as they are saved.

Once a bundle is editable, the library protects the work in it:

- **Update** only fast-forwards (`git merge --ff-only`). It refuses while anything is uncommitted, refuses when the branch has commits the remote does not, and cannot be forced.
- **Remove** with *delete the files* refuses while there are uncommitted changes or unpushed commits. Remove without deleting always works.
- **Fetch** refuses to overwrite a checkout left behind by a removed bundle when that checkout still holds unsaved work.

Commit and push with ordinary git from the workspace (your own credentials are used; a `DSH_OKF_*_TOKEN` is never written into the clone).

If the shell does not provide DSH's `workspaces` / `uiWorkspace` services, Edit as workspace still makes the bundle editable and shows its folder. Add it with **Add workspace…** in the sidebar, then pick the bundle in a session there.

### Supported remotes

| Host | Examples |
|---|---|
| GitHub | `https://github.com/owner/repo`, `git@github.com:owner/repo.git` |
| Azure DevOps | `https://dev.azure.com/org/project/_git/repo`, `https://org.visualstudio.com/project/_git/repo`, `git@ssh.dev.azure.com:v3/org/project/repo` |
| Any git host | any `https://`, `ssh://`, `git@host:path` or `file://` remote |

### Authentication

The plugin uses git's own authentication. Git Credential Manager (bundled with Git for Windows) handles GitHub and Azure DevOps sign-in, and SSH remotes use your SSH keys. Git never prompts from the Host: a missing credential comes back as an error in the dialog instead of a hung request. Sign in once from a terminal (for example `git ls-remote <url>`) and the plugin uses the stored credential.

For a token instead, set one of these **before starting `dsh`**. The most specific one wins:

| Variable | Used for |
|---|---|
| `DSH_OKF_AZURE_TOKEN` | Azure DevOps (a PAT with *Code: Read*) |
| `DSH_OKF_GITHUB_TOKEN` | GitHub |
| `DSH_OKF_GIT_TOKEN` | any host, as a fallback |

The token goes to git as an `http.extraHeader` through `GIT_CONFIG_*` environment variables. It never appears in the process arguments, the remote URL, `.git/config`, `library.json`, or an error message. A URL that embeds a password (`https://user:pat@…`) is refused.

## Team Wiki

The **Wiki Workbench** entry in the sidebar (under User stories; *Wiki 工作台* in the Chinese UI, formerly *Team Wiki*) opens a page in the main column.

```text
 Wiki Workbench                        acme/team-wiki ▾  [Refresh]  [+ New project wiki]
 Project wikis | Local library
 [All 3] [Needs attention 2]                                              [Find a project]
 Project                      Reviewed        Code             Pull request
 Onboarding                   4 of 4          ● In sync        ● None open
 Payments                     1 of 16         ● New commits    ● #58 needs review
 Ledger                       No folder yet   No repository    ● None open

 ‹ All projects
 Payments ▾                                                   [Preview] [Continue editing]
 Overview | Pages 16 | Pull requests 2 | Settings
 To do                                                          Reviewed   1 of 16 pages
 ● #58 Describe the refund flow          [Review on GitHub]     Code       payments-service
 ● New commits in payments-service         [Sync from code]     Azure DevOps copy
 ● Pages that need review: 15                [Review pages]                Published 2026-11-18
```

**The project table** has one row per project: reviewed pages, whether the code moved past the wiki, and the pull request that needs work first. **Needs attention** keeps the ones where a pull request waits for a person or failed its checks, the code has new commits or was never read, a page is past its review date, the folder is missing, or a new wiki has no pull request yet; unreviewed pages alone do not count. The repository name opens a menu with the branch and when it was read, **Open repository** and **Change repository**. **Refresh** reads the projects, the code and the pull requests in one go.

**A project's page** starts with what to do next, one button per line, then how far the open round is. **Pages** lists the pages (the ones waiting for review first, or all of them), **Pull requests** the open ones with their verdict, and **Settings** holds what is rarely needed: code repositories, Publish, the AGENTS.md snippet. The name switches to another project. The page comes back to the project last shown.

**The hub repository.** One git repository (GitHub, GitHub Enterprise, or Azure Repos) holds the knowledge of every project of the team:

```text
team-wiki/
├── AGENTS.md              project registry + rules for agents
├── scripts/okf.js         shared toolchain (the plugin's lib/okf.js)
├── skills/okf-*           the okf-generate / okf-consume skills
├── skills/wiki-*          the hub's workflows for agents without DSH: sync from code, new project, review
├── payments/              one OKF bundle per project (SCHEMA.md, index.md, log.md, concepts/, sources/ …)
├── ledger/
└── published/Projects/    what kb-publish rendered, synced to the Azure DevOps wiki's Projects/ section
    ├── Payments.md
    └── Payments/…
```

The **project registry** is the first Markdown table in `AGENTS.md` with a `Project` and a `Bundle` column. `Repo`, `Summary` and `Owner` are optional; columns are matched by name, in any order, and cells may use backticks and links:

```markdown
## Project registry

| Project | Repo | Summary | Owner | Bundle |
|---|---|---|---|---|
| Payments | https://github.acme.com/pay/payments-service | Card and wallet payments | @alice | `payments/` |
```

**A project with several code repositories** lists them all in its `Repo` cell, separated by `<br>` (URLs separated by commas or spaces are read too). New project wiki takes any number of them (**Add repository**), and **Manage repositories** in an existing project's Settings adds or removes some: it rewrites only that cell of `AGENTS.md`, in the project's maintenance round, so the change goes in the round's pull request and a person merges it. Until then the page shows an added repository as "Not merged yet", and Sync from code already reads it. When repositories were added, the dialog runs Sync from code right after saving (a checkbox, on by default). A removed repository is no longer synced; pages that cite it stay.

The page lists the registered projects in that order, with their summary, owner and code repository. A registered project whose folder is not there yet is shown as such. A bundle with a `SCHEMA.md` that is not registered still appears, marked "Not in the AGENTS.md registry". **Without a registry** the page falls back to folders with a `SCHEMA.md` directly under the wiki folder (`team.root`, blank = the repository root; set `okf` for the older `okf/<project>` layout, or for a single-bundle repository).

Each project shows whether `published/Projects/<Project>/` exists and when it last changed on the base branch. Its Settings tab also has the **Snippet for the code repository**: a short section, with Copy, for the project's own code repository so agents there read the bundle in the hub instead of copying pages.

Connect the hub once on the page (URL, optional base branch, wiki folder), or preset it in the row config (`team.url`). **An empty repository** connects too: the page then offers **Set up the hub**, which pushes the hub skeleton as the first commit of the base branch (an empty repository has no branch to open a pull request against). The skeleton is `templates/hub/` (AGENTS.md with an empty registry, README, `scripts/okf.js`, the skills under `skills/` (`okf-generate` and the `wiki-*` workflows), `published/Projects/`) plus `.github/wiki/check-pr.js` and the example workflows under `.github/wiki/workflows/`; they sit outside `.github/workflows/` so the push needs no `workflow` token scope, and the README there says how to turn them on. It refuses once the repository has any branch. Changing the repository closes the old repository's maintenance workspaces in the list (their folders stay on disk). The plugin keeps a clone of the base branch in `<library>/team/main` for the page, and never edits it.

**Page stage.** Pages carry OKF's `status` alone (`draft | stable | deprecated`; a page with no `status` counts as `stable`, as OKF 0.3 says). The plugin reads the lifecycle stage off it: `draft`, `active` (`stable`), `needs_review` (`stable` plus the `needs-review` tag; a `stale_after` that has passed, or one that cannot be parsed, also puts a page in the Needs review tab), `deprecated`, and `archived` (`deprecated` under `archive/`). Pages from before the `lifecycle` key was retired still carry it; the plugin reads it as before, an agent edit or Mark reviewed drops it, and `node scripts/okf.js migrate --bundle <folder>` folds it out of a whole wiki at once (it also moves a v0.2 wiki to 0.3: `[id]` citations become `[^id]` footnotes, scalar tags become lists, root-relative paths get their leading `/`, and `index.md` declares `okf_version: "0.3"`).

**Page date.** A page's date is OKF's `generated.at`, when its content last changed in meaning; the preview and the MCP server's `read_page` (`generated_at`) show it. The older `created` and `updated` keys are retired: nothing writes or reads them, and `okf.js lint` does not ask for them. Existing pages keep them until they next change (an agent edit or Mark reviewed drops them), so no reviewed page has to be touched for it; git history has the creation date.

**Trust tier.** As in OKF 0.3, only a `verified` entry made at or after the latest `generated.at` counts (full timestamps are compared). A page is *human-reviewed* when such an entry is by a `human:` actor, *machine-confirmed* when it is by an agent or `team:` actor, else *unverified*. A review older than the last agent change is shown as "verified before the last change". An agent may record a `human:<id>` entry only when that person confirms in the session and states their id, as the okf-generate skill says; in the Team Wiki the **Mark reviewed** button stays the usual way to do it.

**Review state** needs no new field. A page counts as **reviewed** when it is `status: stable` without the `needs-review` tag and its latest `verified` entry is by `human:<id>` and is not older than `generated.at`. Everything else is **unreviewed**. **Overdue review** is the `needs-review` tag (or a legacy `lifecycle: needs_review`) or a `stale_after` date in the past.

**Mark reviewed** is how a person reviews. The project's Pages tab has a checkbox on each page that waits for review and *Mark N reviewed* for the picked ones; the OKF preview of a Team Wiki page (Preview, or the maintenance entry) has the same button. It works in the project's maintenance round: each page gets `verified` appended with `{ by: human:<login>, at: <today> }` (the GitHub login behind the token; else git's `user.name`), earlier entries kept, and `status: stable`, `stale_after` six months out, and removes a `needs-review` tag (and the retired `lifecycle`, `created` and `updated` keys). Then it opens the round's pull request (titled *Review N pages of the X wiki* when the round has none yet) or adds to the open one. A review always needs a person to merge, and the page shows as reviewed once it has.

**Edit wiki** (**Continue editing** while a round is open; *Maintain* in older versions and in the code) clones the repository into `<library>/team/work/<folder>` (one folder per project wiki) on a new branch `wiki/<folder>-<date>-<hex>`, registers that clone as a DSH workspace (titled `📘 <project> wiki` with the `workspaces.rename` the Harness offers, so it stands out in the sidebar; a title the user set is left alone, and only the title carries the emoji, never the path), and opens a session there with the project wiki attached. The session may edit only that wiki, with DSH's own file tools. Its prompt carries the team rules: every page it writes is an unreviewed draft (`status: draft`, `generated: { by: "dsh/agent", at: "<now, RFC 3339>" }`), it never writes a `human:…` verified entry unless that person confirms and gives their id, it never edits an existing capture, and it does not commit. Continue editing on the same wiki reopens the same workspace until its pull request merges or closes; after that the next Maintain starts a new round in the same folder: it fetches the base branch and switches to a new branch from the latest base, bringing along what the folder's session edited since the last pull request was pushed (uncommitted edits, and commits made after the push); edits that clash with the new base stay in a stash (`git stash list` shows it). A session that keeps editing after its round's pull request merged or closed sees **Open pull request** again (the session bar looks for such edits on focus and every 30 seconds): it starts that next round itself, carrying the edits onto the new branch, points the session's library entry at it, and opens a new pull request. So each project has one folder, one DSH workspace and one library entry. A leftover folder there counts as this hub's when its `origin` names the same repository, ignoring a user name in the URL (Azure DevOps clone URLs carry `org@`), a trailing `.git` or `/`, and case where the host ignores it; a folder of another hub, or one whose `origin` cannot be read, is renamed aside to `work/<folder>-old-<date>-<hex>` (never deleted). On Windows that rename fails while something still has the folder open (a DSH session or file tab, an editor, a terminal, a git or python process): the plugin retries for about a second, then leaves the folder alone and runs this round in a new folder `work/<folder>-<date>-<hex>` instead, and the tools find that round's wiki from either folder. Refresh removes the per-round folders older versions made (`work/<folder>-<date>-<hex>`) once their pull request is finished, unless they hold uncommitted or unpushed work.

**Open pull request** is a button in the maintenance session's header and composer (it shows **PR #n** once there is one). Its dialog lists what changed and takes a title and summary.

**The title and summary are written by the session's agent.** The maintenance session's rules tell its agent to call the `wiki_pr_draft` tool when it finishes a set of edits: after reading the diff it saves a title and a summary of what changed in the content (what the pages now say, and why), which the Host keeps with the round together with a hash of the page changes it describes. The dialog prefills that text and says so ("Written by the agent at 10:32"); when pages changed after it was written the note says it may be out of date. **Ask the agent to write it** (or **Ask the agent again**) types a prompt into the session's message box and sends it, through the `inputActions` DSH gives a session slot; the dialog then looks every 3 seconds and fills in the agent's answer when it arrives (it stops waiting after 10 minutes, or on **Stop waiting**). A message the person has typed but not sent is never overwritten: the dialog asks them to send or clear it first. Without an agent summary, or with **Use the built one instead**, the dialog falls back to the text built from the changed pages' frontmatter titles and descriptions (`suggestPr`). Everything stays editable. Opened from the Wiki Workbench page rather than the session, the dialog cannot reach the agent and says where to press instead; with `tools: false` the agent path is off and only the built text is offered. Open pull request with nothing typed (also `wiki_open_pr` without `summary`) uses the agent's summary while it still matches the pages, else the built one.

Then the Host:

1. resets any reviewed page that was edited without resetting its stamp to an unreviewed draft (its `verified` history stays);
2. runs the toolchain over the wiki in-process: `links`, `index`, `lint`; an error stops here and nothing is committed; then one `log` line per changed page;
3. commits **only the wiki's folder**, its `published/Projects/<Project>/` pages, and `AGENTS.md` (a new project's registry row, or any edit to the hub's rules; a pull request that changes it always needs a person, and the dialog marks it so); other changes are left out and listed. It pushes the branch with the token, and opens or updates the pull request on GitHub or Azure DevOps;
4. judges the whole branch against the base: it is **auto-merge eligible** only when every changed file is an unreviewed (or new) page, a new file handed over as-is under `sources/` (never Markdown), `index.md` or `log.md`. Editing a reviewed page, deleting a page, changing `SCHEMA.md` or `archive/`, touching an existing capture, any change under `published/` or to `AGENTS.md`, anything outside the wiki, or a page claiming a human review needs a person. Eligible pull requests get the `wiki-auto-merge` label (a tag on Azure DevOps); the label comes off when that stops being true. On Azure DevOps the Host also turns **auto-complete** on (squash, delete the branch) for an eligible pull request, and off when it stops being eligible.

**CI decides, not the label.** `examples/wiki-auto-merge.yml` is a workflow for the hub repository: it re-runs the same eligibility check with `lib/check-pr.js` and `node scripts/okf.js lint`, both taken **from the base branch** so a pull request cannot weaken the rules that judge it, and only then turns on GitHub auto-merge. Copy `lib/check-pr.js` to `.github/wiki/check-pr.js` in the hub, enable "Allow auto-merge", and require its job `wiki-check` in branch protection. The job runs again after every push and label change, on every pull request: when one stops being eligible (or loses the label), it turns off the auto-merge it had enabled and passes, so a person can merge by hand. Requiring it is what holds a new push back until it has been judged. Auto-merge a person turned on is left alone. The checker maps each changed file to a project through the registry (on either side of the change), so a pull request must touch exactly one project.

**Every pull request is linted** by `examples/wiki-lint.yml`, label or not: `check-pr.js --wikis` names the project wikis the change touches or registers, and `okf.js lint` runs on each of them as they would be after merging. Require its job `wiki-lint` in branch protection. It passes when no project wiki changed (only `AGENTS.md` rules, `published/`, tooling), and an error in a wiki the pull request does not touch does not block it. The linter comes from the base branch, except in a pull request that changes the linter itself (a toolchain update): that one is linted with its own copy, with a warning on the run, because its pages may already follow the new rules, and it needs a person anyway.

**On Azure DevOps** the same guard is `examples/wiki-auto-complete-ado.yml`, an Azure Pipelines build validation: add it as a pipeline and make it a required Build validation policy on the base branch. It re-runs `check-pr.js` and `okf.js lint` from the base branch (falling back to an old hub's `okf.py`); an eligible change whose lint fails fails the run (blocking completion), and a change that needs a person gets auto-complete turned off, so a reviewer completes it by hand. It needs the project's Build Service account allowed "Contribute to pull requests". A "minimum number of reviewers" policy also holds auto-complete back, so unreviewed-only changes then wait for an approval too.

**Initialize from code** (what **Sync from code** does the first time, and a checkbox in New project wiki, on by default when a code repository URL is given) gives a new project wiki its first pages. The Host clones the project's code repository (history without file contents, `--filter=blob:none`, kept between rounds) (the registry's Repo column, with the same token rules as the hub) read-only into `.code/<folder>/` in the project's maintenance workspace, adds `/.code/` to that clone's `.git/info/exclude` so it is never part of a pull request, and writes a read-through task: survey the tree, README, build files and entry points; read the main modules; write an overview, the architecture, one page per main module, the data model, build/run/test, and conventions, all as unreviewed drafts citing the file at that commit (`<repo>/blob/<commit>/<path>`; on Azure DevOps `<repo>?path=/<path>&version=GC<commit>`, since its `/blob/` URLs are 404s); then links, index and lint. The client opens the workspace's session with that task in the message box through `uiWorkspace.startSession(workspace, { prompt })`, so the user reads it and presses send; on a Harness without `startSession` the task goes to the clipboard and the page shows it. The session's rules say `.code/` is read-only. A failed checkout in New project wiki is reported and does not stop the setup.

**Sync from code** is the project's one code button: the first time it initializes (above), afterwards it keeps the wiki in step with its code. The wiki records which code commit it reflects in its `log.md`: Initialize and every sync add a dated **Sync** entry carrying `` `code_commit: <sha>` `` (and the commit before it), and the newest entry wins (rotated `archive/log-YYYY.md` files are read too). Keeping it in the log, not in SCHEMA.md, means a sync no longer touches the bundle conventions, so its pull request can still be auto-merged when every page it changes is unreviewed. A wiki synced before this kept `code_commit` / `code_synced` in SCHEMA.md's frontmatter: that is still read as the baseline, and the next sync drops those keys (that one pull request needs a person). A wiki with neither falls back to the commit its pages' `sources` cite most (`…/blob/<sha>/…` or `…&version=GC<sha>`). Initialize and Sync also rewrite any Azure DevOps source link an earlier run wrote in GitHub's `/blob/` shape (pages only, never `sources/` captures) and log it as a **Fix** entry; the page viewer and Publish show such links in the working shape too, so old pages work before their next sync. **Refresh** asks each registered code repository for its latest commit with `git ls-remote` (no clone) and marks a project **Code updated** when it moved past the recorded commit; the tooltip shows both commits. **Sync from code** answers "up to date" when nothing moved; otherwise it opens the project's maintenance round, fetches the code into `.code/<folder>/`, lists the commits and changed files since the recorded commit, finds the pages whose frontmatter cites a changed path, adds the **Sync** entry for the new commit to the workspace's log.md, and prefills the session with the task: update the pages that no longer match (as unreviewed drafts, sources re-pointed at the new commit), add pages for new modules, deprecate pages for removed ones, skip changes that do not change what the wiki says, then links, index and lint. Without a usable recorded commit it falls back to Initialize's read-through. Nothing reaches the base branch until the user opens the pull request.

With **several code repositories** each has its own checkout under `.code/` (named after the repository; a checkout an earlier round made keeps its folder) and its own **Sync** entries in `log.md`, which name the repository, so each is compared from its own commit. One sync covers all of them in one task: repositories that moved are diffed, one the wiki has no commit for (just added) is read through, unchanged ones are only mentioned. A changed path counts for a page only when the page's source link is not into another of the project's repositories, so `src/main.ts` in one is not mistaken for the other's. If one of them cannot be fetched, the sync stops before recording anything and names it. **Code updated** shows when any of them moved, or when one was added and not read yet.

**Automatic sync with a DSH automation task.** The plugin gives the model two tools that run the same two steps as the page, so a scheduled reminder can keep a project wiki in step with its code without anyone pressing buttons:

| Tool | What it does |
|---|---|
| `wiki_sync_from_code` | Sync from code. Answers `up-to-date` (one `git ls-remote`, nothing else) when the code has not moved; otherwise opens the project's maintenance round and answers `task` with the workspace, the commits compared, the changed files, the pages that cite them, and the same task text the page prefills. |
| `wiki_open_pr` | Open pull request: stamps agent edits as unreviewed, runs the toolchain's lint (nothing is pushed if it fails), pushes the wiki branch, and opens or updates the round's pull request. It never merges. |
| `wiki_pr_draft` | Saves the pull request title and summary the agent wrote for the round's pending changes (both required). The Open pull request dialog prefills them; nothing is committed or pushed. |

All take an optional `folder` (the wiki folder in the hub, e.g. `payments`). Without it they use the wiki whose maintenance workspace the session runs in, else the only wiki there is, else they ask for it. `wiki_open_pr` also takes `title` and `summary`.

To set one up:

1. On the Wiki Workbench page, open the project and press **Edit wiki** or **Continue editing**. This opens a session in the project's maintenance workspace (`<libraryDir>/team/work/<folder>`; every round reuses that folder, so the session stays valid).
2. Give that session a permission preset that lets it edit files in the workspace and run `node scripts/okf.js` without asking, or each run waits for an approval.
3. Ask it, for example: *"Every weekday at 09:00 Asia/Shanghai: call wiki_sync_from_code. If it gives a task, do it, then call wiki_open_pr with a one-sentence summary. If it is up to date, stop."* The model creates the reminder with `schedule_create`; it appears on DSH's **Automation tasks** page, where its time and text can be edited.

Each time it fires, DSH posts the reminder into that session as a follow-up message. On a quiet day the run ends after one `git ls-remote`. When the code moved, the agent updates the pages and the pull request appears in the Team Wiki's list for a person to review. A sync records its commit in `log.md`, so when every page it changes is unreviewed the pull request is eligible for auto-merge like any other agent edit; a page someone had reviewed makes it need a person. If the previous round's pull request is still open, the new changes go on the same branch and update that pull request.

What DSH's scheduler does and does not do (DSH 0.2.1): reminders run only while DSH is running, and after a restart only the latest missed run fires; every run goes to the same session, so its history grows (compaction keeps it in bounds); a delivered reminder means the message was queued, not that the agent finished, so check the pull request list rather than the task's run log. The tools are registered for every session, but they only act on the connected team wiki and only ever open pull requests. Set `tools: false` in the row config to leave them out.

**Publish** (the plugin's kb-publish) is in the project's Settings. It renders the project's bundle, as it is in its maintenance workspace (made when there is none), into Azure DevOps wiki pages and adds them to that workspace's pull request:

- `published/Projects/<Project>.md` is the landing page: summary, owner and code repository from the registry, then `index.md` with its links rewritten. `published/Projects/<Project>/` holds one page per concept, in the bundle's folders (`Concepts/`, `Entities/` …), plus a page per folder listing its pages.
- File names follow the wiki's rules from each page's `title` (space → `-`; `-`, `:` and the like percent-encoded), so the wiki shows real titles.
- Frontmatter is dropped. Under the title each page says **Reviewed by alice on …**, **Unreviewed** (with who wrote it) or **Due for re-review**. A footer links the source file in the hub and says to edit the bundle, not the page.
- Links between published pages become wiki paths (`/Projects/Payments/Concepts/The-Knowledge-Lifecycle`); links to other bundle files (`SCHEMA.md`, source files) go to the file in the hub, and an embedded image to its raw bytes; broken links become plain text.
- A page's `sources` (stripped with the frontmatter) become a `## Sources` list at its end: a workbook or PDF kept under `sources/` links to the file in the hub, a URL to itself. Source files are never copied into the wiki, so readers need access to the hub to open them.
- Before rendering, Publish regenerates `index.md`, so the landing page lists what Open pull request will commit.
- `index.md`, `log.md`, `SCHEMA.md`, `sources/`, `archive/` and deprecated or archived pages are not published.
- The project's published folder and landing page are regenerated as a whole, so a page removed from the bundle leaves the wiki too; other projects' pages are untouched. Rendering has no clock in it: publishing an unchanged bundle reports "already match" and proposes nothing.

A published change always needs a person, so the pull request is never auto-merged.

**A hub without the toolchain, or with an outdated one.** `scripts/okf.js` carries a `TOOLCHAIN_VERSION` (a date; `node scripts/okf.js version` prints it). When the hub's base branch has no `scripts/okf.js`, or an older one, each round's workspace gets the plugin's hub template (`scripts/okf.js`, the skills under `skills/` (`okf-generate` and the hub's `wiki-*`), `.github/wiki/check-pr.js` and the example workflows) when the round opens and again at Open pull request, and the pull request carries it with a note naming both versions; like any change outside the wiki folder it needs a person once. The hub's `AGENTS.md` rules (the text above `## Project registry`: how to find pages, answer and open pull requests) are replaced by the template's at the same time; the registry is kept. A hub still on `scripts/okf.py` also gets it removed, and so do the files an older plugin put there that the template no longer has: `skills/okf-consume/` (its rules are in the hub's `AGENTS.md`, *Answering rules*) and `skills/okf-generate/scripts/validate.py` (`okf.js lint` does its checks), and the two `okf-generate` references it no longer has. `validate.py` stays while a workflow in `.github/workflows/` still reads it, since removing it would fail every check; the pull request says which one to replace with its new copy from `.github/wiki/workflows/`, and the next round then removes it. A hub copy that is the same version or newer is never touched. So updating the plugin (`git pull`) is enough: the next Edit wiki or Sync brings each hub up to date. Existing wikis move to OKF 0.3 with `node scripts/okf.js migrate --bundle <folder>` in a maintenance round.

**Other agents run the same workflows.** `templates/hub/skills/` holds three skills for agents that work in a clone of the hub without DSH (GitHub Copilot, Claude Code, Codex): `wiki-sync-from-code`, `wiki-new-project` and `wiki-review`. They land in the hub's `skills/`, and its `AGENTS.md` lists them under *Workflows*, since agents do not load that folder on their own. The error-prone steps are `okf.js` commands (see [The toolchain](#the-toolchain-libokfjs)) that share their code with Sync from code, New project wiki and Mark reviewed, so a hub can be maintained from both sides. DSH sessions are not offered these skills: they have the buttons and tools.

**Publishing to the Azure DevOps wiki.** `examples/wiki-publish-to-ado.yml` runs when a merge to `main` changes `published/Projects/**`. It clones the existing ADO wiki repository (`vars.ADO_WIKI_REPO`, branch `vars.ADO_WIKI_BRANCH`, default `wikiMaster`) with `secrets.ADO_WIKI_PAT`, mirrors `published/Projects/` into its `Projects/` folder, and pushes. It refuses to commit if anything outside `Projects/` changed, so hand-written wiki pages are never touched. Since every change under `published/` needs a person, nothing reaches the ADO wiki without a review.

**The pull request list** reads open pull requests from GitHub or Azure DevOps (title, author, labels, checks; on Azure DevOps the pull request statuses that build validations post), fetches their branches into the clone (`refs/pull/<n>/head` on GitHub, the source branch on Azure DevOps), and computes the files and the verdict from git with the same rule. A pull request appears under every project wiki it touches; one that touches no wiki is not listed.

**Discard local round** (only with `team.allowDelete: true`, meant for testing) (the **Discard changes** button) sits in a project's Settings while it has an open round. Type the folder name to confirm. It closes the round's pull request (abandons it on Azure DevOps), deletes the round's branch on the remote, drops the library entry, and deletes the local maintenance folder (a folder still open in a session or editor is reported instead). The hub's base branch is never touched, so a new wiki that only lived in that round disappears from the page and can be created again. With uncommitted or unpushed work in the folder it says so and asks once more. DSH's own workspace for the folder stays in the sidebar (the plugin has no way to remove it); remove it there.

**Delete local team wiki** (also only with `team.allowDelete: true`) sits in the menu of the repository's name. It deletes this computer's whole Team Wiki state under `<libraryDir>/team/`: `team.json`, the `main/` checkout, every `work/<folder>/` and the library entries they back, so the page is back to Connect a repository. The hub repository is not touched: open rounds' pull requests and branches stay, unless you tick **Also close these pull requests** (off by default), which closes each and deletes its branch like Discard local round. Type the repository's name to confirm; uncommitted or unpushed work in any round is listed and asks once more. On Windows a folder still open in a DSH session, editor or terminal cannot be deleted: it is left in place and named in the notice. DSH's workspaces for the deleted folders stay in the sidebar; remove them there. With a `team:` preset in the config, the page connects again at once.

**New project wiki** takes a name, a folder, the code repository URL, an owner, a one-line summary and a starting `SCHEMA.md` (copied from an existing wiki, or the toolchain's default). It adds the project's row to the `AGENTS.md` registry (creating the section, and listing the bundles already there, when the hub has none yet). It makes a workspace on `wiki/new-<folder>-<hex>` (a hub made by hand without `scripts/okf.js` first gets the plugin's toolchain, added in the same pull request) and opens a session there. The plugin lays out the new folder with its toolchain (the chosen `SCHEMA.md`, `index.md`, `log.md`, `wiki_name: <name>` in `SCHEMA.md`). **When DSH has the `okf-generate` skill** (the bundled one, or a copy in a skill folder), the session's message box is prefilled with `/okf-generate …` naming the folder; with Initialize from code, the same prompt asks to fill the wiki from the code and carries the read-through task. Either way **no pull request is opened by itself**: like any round, the person presses **Open pull request** when the wiki is ready, and that first pull request carries the new folder and the registry row (a new `SCHEMA.md` and the registry change always need a person). Until then the wiki waits on the page as not merged, with its Open pull request button. The wiki joins the list once that pull request merges.

**Moving a local knowledge base into the team wiki.** The *Start from* list in New project wiki also offers every local knowledge base in the Library (one added from a folder). Picking one moves it in whole: the Host copies the bundle's files (pages, `SCHEMA.md`, `log.md`, files under `sources/`; never `scripts/`, the local `AGENTS.md`, other project files or hidden folders) into the new folder, runs `migrate` on the copy (OKF v0.3, retired `lifecycle` key, capture pages, inline citations), sets `wiki_name`, rewrites `index.md`, adds an **Import** entry to `log.md` and the registry row, and reports lint's counts. The session's prompt asks the agent to fix what lint reports, to replace sources only this machine can reach with shared URLs, and to keep the pages' content, status and `verified` entries as they are. The local folder is not changed, and its git history does not move. Then Open pull request as for any new wiki.

**Preview** adds the wiki as it is on the base branch to the library (read-only) and opens it in the OKF dialog; any session can then attach it from the OKF chip. **Local library** lists every bundle on this machine: fetched, local folders, previews and maintenance workspaces (the same list the OKF chip attaches from).

**Tokens.** Pushing and opening pull requests use `DSH_OKF_GITHUB_TOKEN` (or `DSH_OKF_GIT_TOKEN`), as a git `http.extraHeader` through `GIT_CONFIG_*` and as a `Bearer` header to the REST API, never in argv, a URL or a config file. Without a token the branch is still pushed when git's own credentials allow it, and the page says the pull request could not be opened. For **GitHub Enterprise** set `team.githubHost` (for example `github.acme.com`); the API defaults to `https://<host>/api/v3`. For an **Azure DevOps** hub (`https://dev.azure.com/{org}/{project}/_git/{repo}`, `{org}.visualstudio.com`, or `ssh.dev.azure.com`) set `DSH_OKF_AZURE_TOKEN` to a personal access token with **Code: Read & Write**; it goes to git and to the REST API as Basic auth. Mark reviewed then records the token's account (usually your email) as `human:<account>`.

**knowledgeAgent is retired.** What it did now lives here: the OKF skills replace the `kb-*` skills, `lib/okf.js` replaces `okf.py`, and each bundle's `SCHEMA.md` carries the rules. Archive that repository read-only once the hubs run on `scripts/okf.js`.

## How the agent uses the bundle

When a session has a bundle, the Host adds a **system-prompt context** (`okf:session-bundle`) on every turn. The context names the bundle and its folder, explains the OKF conventions, and includes the bundle's `index.md` catalog (first 8000 characters by default). DSH sends contexts after the retained history, so switching bundles does not invalidate the cached system-prompt prefix. The agent loop also logs the context whenever it changes.

**The plugin registers no tools for reading bundles** (its only tools are the two Team Wiki tools above). An OKF bundle is a wiki: a catalog, pages with a title and description in their frontmatter, and links between pages. The model is better at choosing pages from that catalog than any keyword ranking the plugin could do, so the context tells it to start from the catalog, open the pages it decides on with the Harness's own `read`, follow links, and `grep` / `glob` under the bundle folder when it wants exact terms. It writes those patterns itself, which also handles Chinese text, where words are not separated by spaces.

A **subagent** inherits the bundle of the session that spawned it (`parentSession`).

The context re-reads `index.md` whenever its modification time changes, so the catalog follows the agent's own edits on the next turn.

The selection is stored in the plugin's own `library.json`, keyed by session id, not in the session log. Choosing a bundle therefore never writes an event that another DSH build would refuse to load.


### Bundled OKF skills

The plugin ships two OKF skills in `skills/`: `okf-generate` (write, migrate, repair and validate a bundle) and `okf-consume` (answer from a bundle, honouring trust and staleness, with `scripts/scan.py`). They come from one commit of [open-knowledge-format](https://github.com/open-knowledge-format/open-knowledge-format) (`skills/VERSION`), with its Apache-2.0 license (`skills/LICENSE.md`). `okf-consume` is unchanged. `okf-generate` is changed where the official text clashed with the rules here: types, properties, folders and tags come from `SCHEMA.md`; when a page is a draft, reviewed or retired is left to `SCHEMA.md`; sources are cited by URL and pinned; `index.md` and `log.md` are written by `okf.js`; and `okf.js lint` replaces `validate.py`. Its templates are for what a code project's wiki holds (modules, interfaces, deployments, procedures), and attested computations, usage counts and the migration guide are left out. A team wiki hub gets `okf-generate` only: its `AGENTS.md` says how to answer. The Host offers them to DSH's skill registry (`ctx.skills.registerProvider`, the way DSH's own Office skill is registered), so every session can run `/okf-generate` and `/okf-consume`, and the model can load them, with nothing to copy. They sit at DSH's bundled rank (600), the lowest: a same-named skill in the project, `~/.dsh/skills` or `~/.agents/skills` wins. Without DSH's skill registry the plugin keeps working and falls back to looking in the skill folders. `skills: false` turns them off.

**The rules for pages are in each bundle's `SCHEMA.md`**, and `AGENTS.md`, the skills and the session context say to read it first. It holds the project's own part (domain, type and property registries, folders, tags, *Project rules*) and *Team rules*, the same in every wiki (`src/okf/rules.ts`): writing, sources, review, retiring pages, saved answers. The ones marked **[lint]** are checked by `lib/okf.js lint` together with the OKF spec.

**When the Team rules change**, no `SCHEMA.md` is changed on its own. `okf.js lint` warns that a wiki's are behind; ask an agent to update them, and `okf.js rules` replaces that marked section and nothing else (`--print` shows the current rules). In a `SCHEMA.md` from before the section was marked, rules a person added there move to *Project rules*. Like any `SCHEMA.md` change, a person merges it. After changing the text, bump `RULES_VERSION` as well as `TOOLCHAIN_VERSION`.

`okf.js lint` cannot check whether a source really says what a page claims, whether a person really confirmed a review, whether a new type or property was agreed, whether two pages cover the same subject (`okf.js similar` helps), or whether a page changed without going back to draft (Open pull request resets those). The spec's part is `src/okf/conformance.ts`, ported from the official `validate.py`; it reads frontmatter with the `yaml` package, which the build puts inside `lib/okf.js`. The official `validate.py` is kept only as a test fixture (`scripts/fixtures/okf-official/`) that `npm run smoke` compares lint with.

**Page types come from the registry.** OKF lets a writer name any type (it has no central registry), so left alone different agents invent different ones. Here a bundle's `SCHEMA.md` *Type registry* is binding: a new bundle starts with `Concept`, `Entity`, `Comparison`, `Query`, `Conflict` (sources or pages that disagree, and how that was settled) and `Schema`. Every prompt and AGENTS.md rule tells agents to use only the listed types and, when none fits, to ask the person and add a type only after they agree; `okf.js lint` fails (an error, so CI blocks the pull request) on a page whose type is not listed. A wiki whose SCHEMA.md has no registry is not checked.

**Page properties come from a registry too.** OKF allows any extra frontmatter key, so agents tend to invent them (`gpus`, `endpoint`, `deploy_status` …). A bundle's `SCHEMA.md` *Property registry* (a table `| property | types | meaning |`; types is `any` or the page types the property is for) lists the ones pages may use besides OKF's own; a new bundle starts with none. Every prompt and AGENTS.md rule tells agents to put such facts in the body, with citations, and to ask the person before registering a property. `okf.js lint` fails on an unlisted property, or one used on another page type, so CI blocks the pull request. An existing wiki whose SCHEMA.md has no such section only gets warnings; adding the section, even with an empty table, turns them into errors. The check covers top-level properties, not the keys inside `sources` or `generated`. It leaves alone `supersedes`, SCHEMA.md's `wiki_name`, the retired keys old pages still carry (`created`, `updated`) and archived pages.

To move to a newer upstream commit, run `npm run sync-skills -- <ref>` (default `main`): it merges what upstream changed into the copies here and leaves conflict markers where both changed the same lines. Review the diff for new text that clashes with the rules here, build, run `npm run smoke` (it fails when the new `validate.py` has a check lint lacks), and commit. Bump `TOOLCHAIN_VERSION` in `src/okf/toolchain.ts` with it, so hubs pick the new skills up. The same goes for a change to `templates/hub/AGENTS.md`: hubs only take them with a newer `TOOLCHAIN_VERSION`.

Every task the plugin writes for a session (New project wiki, Initialize from code, Sync from code, the `wiki_sync_from_code` tool) names the skill to use: it opens with `/okf-generate` when DSH can see the skill, else with a line telling the session to read the bundle's `SCHEMA.md` first and load `okf-generate`. Maintenance sessions get the same instruction in their context. There are no separate review or curation skills: those rules live in each bundle's `SCHEMA.md` (*Team rules*).

### Folders

OKF leaves the folder layout to the bundle (SPEC §3) and makes `index.md` optional in any folder (§8). Folders are for grouping by topic, never by type: the `type` field already says that. So a new bundle keeps its pages at the root, with three fixed folders: `queries/` (saved answers: `type: Query` pages an agent writes with `okf-generate` when the user asks to keep an answer `okf-consume` gave; see *Saved answers* in SCHEMA.md), `sources/` (files handed over as-is) and `archive/` (retired pages). `okf.js lint` warns about a Query page outside `queries/` and any other page inside it; `queries/` pages do not count towards the crowded-root hint. Topic folders are listed in the bundle's `SCHEMA.md` under *Folders*; the owner decides them, an agent proposes one as a `SCHEMA.md` change (which always waits for a person) and never makes one up. `okf.js lint` warns about a page in an unlisted folder, and suggests topic folders once more than 20 pages sit at the root (for a code project, one per main module). `okf.js move` moves pages with their links, and `okf.js index` gives each folder its own `index.md`: the root one lists the root pages and the folders, each folder's lists what is in it (progressive disclosure, OKF §8). Publish turns a link to a folder into that folder's wiki page. Existing wikis laid out by type (`concepts/`, `entities/` …) keep working; their schema has no Folders list, so nothing is enforced until an agent reorganizes them in a Maintain round.

### Sources: cited by URL, never copied

A page cites what it rests on in its `sources` frontmatter, each by its URL (a repository file pinned to a commit, `.../blob/<commit>/<path>`). No source is copied into git as Markdown: `okf.js lint` fails on any `type: Source` page and on any Markdown under `sources/`. `sources/` keeps only files a person hands over as-is (a workbook, PDF, image), never edited. `okf.js migrate` retires old capture pages: every link and `resource` pointing at one gets its `source_url`, and the capture is deleted (one with no URL that a page cites is kept and reported). Hubs with captures from before run `migrate` in a maintenance round; that pull request deletes files under `sources/`, so it waits for a person once.

**Pinning sources.** A source entry may carry one of two extension keys that `okf.js drift` (and lint) checks, chosen by where the source lives:

| Source | Pin | Why |
|---|---|---|
| A file in a git repository | `blob:` (git blob sha, `okf.js drift --hash <file>`), or a URL at a commit (`…/blob/<commit>/<path>`) | drift compares without reading history; the old content can be fetched by its id |
| A local file (`file:///…`, or a local knowledge base that is not committed to git) | `sha256:` (`okf.js drift --sha256 <file>`) | git records nothing there; the hash is the only way to see the file changed |
| A file kept as-is under `sources/` (workbook, PDF, web-page snapshot) | `sha256:` | catches a replaced file |
| An ordinary web page | none: `last_modified` or the date read, plus `stale_after` | ads and timestamps change every fetch, so a hash would always differ |
| A version-pinned URL (`/blob/<commit>/`, `/v2.3/`) | none | the URL fixes the content |

`sha256:` takes the full lower-case hex (a `sha256:` prefix in the value is accepted); either pin matches by prefix. An entry may carry both. Lint warns (never fails) on a `file:` source or a cited `sources/` file without `sha256:`, on a pinned file that changed, and on one that is missing (for a `file:` URL: "not on this machine"). `blob:` was kept as is rather than folded into one `hash: <algo>:<value>` key, so existing pages and `migrate` need nothing. A page moving from a local knowledge base to the team wiki cites each `file:///` source by its copy in a repository or under `sources/` instead.

### The toolchain: `lib/okf.js`

`node lib/okf.js <command> [--bundle DIR]` (in a hub: `node scripts/okf.js`; in a local knowledge base: `node .agents/skills/okf-toolchain/okf.js`, and DSH sessions are also given the plugin's path), Node only:

| Command | What it does |
|---|---|
| `init [--name N] [--description D]` | Lay out a new bundle (SCHEMA.md, index.md, log.md, `sources/`); pages start at the root |
| `lint` | The OKF spec (frontmatter that is not valid YAML or repeats a key is an error; dates, actors, `tags`, `generated`, `verified`, `sources` and missing link targets are warnings) and the project rules (types, properties, status, deprecation, `stale_after`, sources and footnotes, tags, links, orphans (warning: no other page's body links to it; `index.md` and `log.md` do not count), dead ends (info: a page that links to no other page); no minimum link count, drift, index/log shape). In a bundle whose `SCHEMA.md` has the marked *Team rules*, also errors: `stable` without a current review, no sources (deprecated and archived pages excepted), a recognisable token or private key; and warnings: a missing `status` or `generated`, sources at a branch, `file:` sources in a hub, links to retired pages. The old `--official`, `--python` and `--validator` flags are accepted and do nothing |
| `search "QUERY" [--type T] [--limit N] [--deprecated]` | Keyword search (BM25, the MCP server's own ranking). The title weighs ×3; description, tags and headings ×2; path and text ×1. A part of a code name finds the whole (`Workbench` finds `WikiWorkbench`), regular English singular and plural match (`refund` finds `refunds`), and Chinese and Japanese work without a dictionary. A retired page that matches brings up the page its `superseded_by` leads to (through several if need be), marked `replaces <old page>`, so an old name finds the new page; the retired pages themselves are listed only with `--deprecated`, and those with no replacement are counted |
| `rules [--print]` | Bring the *Team rules* in `SCHEMA.md` up to date and leave the rest of it alone; `--print` only shows the current ones |
| `similar "TITLE" [--limit N]` | The duplicate check to run before writing a new page. `SAME NAME`: a page's title or file name is the planned title (case, spacing and punctuation ignored); `SIMILAR`: they share much of their wording; `related`: only the text mentions it. It compares words, not meaning, so it misses synonyms. Retired pages count too, with the page that replaced them. Always exits 0: the agent decides after reading the pages, and every set of agent rules tells it to |
| `index` | Regenerate the index files: each lists only its own folder (its pages and kept-as-is files, then its subfolders linked to their own `index.md`); the root one keeps its frontmatter (`okf_version`, title, description, license), the others have none |
| `move FROM TO` | Move a page (`TO` ending in `/` keeps its name) and repoint every link and path field to it |
| `links` | Expand `[[slug]]` shorthand to file-relative links |
| `log "<Verb>: message"` | Add a dated `log.md` entry, newest first |
| `drift [--hash FILE \| --sha256 FILE]` | Report pinned sources whose file changed or is missing: `blob:` (git blob sha, needs git) and `sha256:` (hash of the bytes, no git); `--hash` prints a file's `blob:` pin, `--sha256` its `sha256:` pin |
| `migrate [--dry-run]` | Bring a v0.2 bundle (or one with `lifecycle:` keys) to OKF 0.3, and replace capture pages with their URL |
| `new-project --name N [--repo URL]… [--owner W] [--summary T] [--folder F]` | In a hub: lay out a project's bundle and add its registry row. Refuses a taken name or folder, a URL with a password, and a reserved folder, and then changes nothing |
| `sync-status` | In a hub: check each of the project's repositories out under `.code/` (git-ignored, with the Git login on the machine), compare it with the commit the wiki records, and list commits, changed files and the pages citing them. A repository without a usable recorded commit is `NEW`; one that cannot be read is named and the exit code is 1 |
| `sync-record` | Then: add the **Sync** entries to `log.md`, for exactly the commits `sync-status` reported. Refused when the log has moved since |
| `review-queue` | The pages waiting for a person: to check again (`needs-review`, a passed `stale_after`, a moved pinned source), and not reviewed yet |
| `mark-reviewed PAGE… --by ID [--stale-after DATE]` | Record a person's review, as Mark reviewed does. All the pages or none; refuses retired pages and a `generated.at` in the future |
| `version` | Print `TOOLCHAIN_VERSION` and the OKF version |

## Team wiki MCP server

`lib/wiki-mcp.js` is a read-only [MCP](https://modelcontextprotocol.io) server over a team wiki hub, so agents outside DSH (Gemini Enterprise, Claude Code, Gemini CLI, Copilot) can use the same wikis. Five tools: `list_projects`, `search` (BM25, Chinese/Japanese included, the same as `okf.js search`), `read_page`, `get_sources`, `lint`; every page comes with its trust (reviewed or not, stage, overdue). It reuses the plugin's own registry, frontmatter, review-state and lint code, and imports only Node built-ins.

It runs as a team service on Cloud Run (Streamable HTTP, Cloud Run IAM), fed by `examples/wiki-sync-to-gcs.yml` in the hub, or locally over stdio against a clone:

```sh
node lib/wiki-mcp.js --stdio --wiki /path/to/hub
```

Deployment, access and client setup: [`deploy/cloudrun-mcp/README.md`](deploy/cloudrun-mcp/README.md).

## Config

Optional settings go under the row in `cordis.patch.yml`. A patch replaces the whole `config` block.

| Key | Default | Meaning |
|---|---|---|
| `libraryDir` | `<DSH home>/okf` (`$DSH_HOME`, else `~/.dsh`) | Where `library.json` and fetched checkouts (`repos/<id>/`) live |
| `gitPath` | `git` | The git executable |
| `gitTimeoutMs` | `300000` | Deadline for one git command |
| `indexChars` | `8000` | Characters of `index.md` sent each turn; `0` sends none |
| `promptContext` | `true` | Add the per-session context |
| `tools` | `true` | Register the Team Wiki tools `wiki_sync_from_code`, `wiki_open_pr` and `wiki_pr_draft` (with `false`, the Open pull request dialog only offers the summary built from the changed pages) |
| `setupSkill` | `okf-generate` | Skill a new knowledge base's session opens with (`/<name>` prefilled) when DSH has it; `''` opens it without a prompt |
| `skillDirs` | `[]` | Extra folders to look for `setupSkill` in (match DSH's `customSkillDirs`), before `<DSH home>/skills` and `~/.agents/skills` |
| `skills` | `true` | Offer the bundled OKF skills to DSH's skill registry |
| `team.url` | — | Team wiki repository to connect when none is connected yet |
| `team.ref` | the remote's default branch | Base branch of the team wiki |
| `team.root` | `''` (repository root) | Where to look for bundles when `AGENTS.md` has no registry |
| `team.okfScript` | `scripts/okf.js` | The toolchain, relative to the repository |
| `team.githubHost` / `team.githubApi` | `github.com` / `https://api.github.com` (`https://<host>/api/v3` for another host) | For GitHub Enterprise |
| `team.azureApi` | `https://dev.azure.com` | Azure DevOps REST root, without the organization |
| `team.autoMergeLabel` | `wiki-auto-merge` | Label on eligible pull requests; `''` sets none |
| `team.agentActor` | `dsh/agent` | `generated.by` the maintenance rules ask for |
| `team.commitAuthor` | `DSH Wiki <dsh-wiki@users.noreply.github.com>` | Committer when git has no identity |
| `team.allowDelete` | `false` | Show **Discard local round** and **Delete local team wiki** on the Team Wiki page, for testing |

## How fetching works

1. `git clone --depth 1 --filter=blob:none --no-checkout` downloads the latest commit's tree and no file contents.
2. `git ls-tree` lists the paths. Only the candidate `index.md` files are read, to find the bundle.
3. `git sparse-checkout set /<bundle folder>/` and a checkout bring down only the bundle's files.

A large monorepo therefore costs little more than the bundle itself. Update runs `git fetch --depth 1` and `git reset --hard FETCH_HEAD` in the same sparse checkout. A clone goes to a temporary folder first and moves into place only after it succeeds, so a failed fetch leaves nothing behind.

## Layout

```text
dsh-okf-plugin/
├── package.json          # dsh.bundle.patch + dsh.client + exports["./client"]
├── cordis.patch.yml      # inserts the one row, named after this package
├── build.mjs             # emits lib/index.js (Host), lib/client.js (browser), lib/check-pr.js (CI)
├── skills/               # okf-generate (changed) / okf-consume from the OKF repository (npm run sync-skills)
├── examples/
│   ├── wiki-lint.yml      # CI: lints every pull request of the team wiki repository
│   ├── wiki-auto-merge.yml # CI: merges the eligible ones
│   └── wiki-sync-to-gcs.yml# hub → Cloud Storage, for the MCP server
├── templates/hub/        # what Set up the hub writes: AGENTS.md rules and the hub's own skills (skills/wiki-*)
├── deploy/cloudrun-mcp/  # Dockerfile, deploy.sh and guide for the MCP server on Cloud Run
├── src/
│   ├── index.ts          # Host: /api/okf/* routes, prompt context, Team Wiki tools
│   ├── host/
│   │   ├── git.ts        # remote parsing (GitHub / Azure DevOps), git runner, clone/pull
│   │   ├── library.ts    # library.json, fetch/update/add/remove, session selections
│   │   ├── bundle.ts     # bundle detection, catalog summary, safe page reads
│   │   ├── graph.ts      # a bundle's link graph for the Wiki graph tab
│   │   ├── frontmatter.ts# small YAML frontmatter reader (no dependencies)
│   │   ├── knowledge.ts  # the per-session prompt context (team rules in maintenance sessions)
│   │   ├── team.ts       # Team Wiki: project wikis, PR list, Maintain, New project wiki, Open pull request
│   │   ├── tools.ts      # the model tools wiki_sync_from_code, wiki_open_pr and wiki_pr_draft
│   │   ├── skills.ts     # the bundled OKF skills as a DSH skill provider
│   │   ├── starter.ts    # an empty local folder → new knowledge base (+ /okf-generate)
│   │   ├── picker.ts     # the system folder dialog behind Browse…
│   │   ├── review.ts     # reviewed/unreviewed from frontmatter; the agent-edit stamp
│   │   ├── eligibility.ts# the auto-merge rule (shared with lib/check-pr.js)
│   │   ├── github.ts     # the few GitHub REST calls
│   │   ├── azure.ts      # the same calls for Azure DevOps (pull requests, tags, statuses, auto-complete)
│   │   └── run.ts        # git child processes with the token header
│   ├── check-pr.ts       # CI checker -> lib/check-pr.js
│   ├── okf/              # okf.js -> lib/okf.js (cli, toolchain, search, hub.ts: the hub workflows, sync.ts: recorded commits, shared with team.ts)
│   ├── mcp/              # team wiki MCP server -> lib/wiki-mcp.js (server, tools, wiki snapshot, tar.gz)
│   ├── types/
│   │   ├── okf.ts        # records and routes shared by both halves
│   │   └── contract.ts   # vendored copy of the Harness contract faces used
│   └── client/
│       ├── index.ts      # apply(): dictionaries + the two slot entries
│       ├── store.ts      # the one store: library, selections, dialog state
│       ├── components.tsx# session chip, dialog, add form, preview, page reader
│       ├── team.tsx      # Team Wiki page, sidebar glyph, Open pull request button + dialog
│       ├── team-status.ts# what the page says about a project: code, pull request, needs attention
│       ├── graph.tsx     # Wiki graph tab in DSH's right sidebar (canvas force layout)
│       ├── markdown.tsx  # markdown → React elements (no innerHTML)
│       ├── styles.ts     # inline style table on the shell's --dsw-* tokens
│       └── locales.ts    # the `okf` namespace copy (zh source of truth, en)
└── scripts/
    ├── smoke.mjs         # both halves end to end, no Harness needed
    ├── team-smoke.mjs    # the Team Wiki end to end against a bare repo + a fake GitHub API
    ├── repos-smoke.mjs   # projects with several code repositories
    ├── workflow-smoke.mjs# the hub's wiki-* skills' commands, without DSH
    ├── ado-smoke.mjs     # the same against a fake Azure DevOps API
    ├── mcp-smoke.mjs     # the MCP server over HTTP and stdio, plain folder and synced archives
    ├── harness-check.mjs # against DSH's real SystemPrompt + ToolRuntime (needs a checkout)
    └── preview-server.mjs# a dev page that mounts the built UI against the real Host routes
```

## Build and test

```sh
npm install
npm run typecheck
npm run build      # -> lib/index.js + lib/client.js + lib/check-pr.js + lib/okf.js + lib/wiki-mcp.js
npm run smoke      # smoke, okf-smoke, conformance-smoke, team-smoke, hub-smoke, lint-ci-smoke, repos-smoke, workflow-smoke, ado-smoke, mcp-smoke
```

`lib/` is committed on purpose. The profile installs the package as it is, with no build toolchain. The Host artifact may import only Node built-ins, and `build.mjs` fails if it imports anything else.

**`npm run smoke`** creates two throwaway git repositories as `file://` remotes and drives both halves through the built artifacts. It covers:

- **Fetching:** a sparse fetch of a nested bundle, auto-detection, the many-bundles choice, duplicate ids, refused URLs, refs and paths (credentials, option injection, `..`), and cleanup after a failed fetch.
- **Preview:** the catalog summary, page reads, and path-traversal refusal.
- **Session use:** select and read back, the prompt context (including subagent inheritance), and that the only tools registered are the two Team Wiki tools.
- **Updating:** a clean update, a new commit, a refused overwrite of local edits, and a forced update.
- **Library changes:** add-local (including a new knowledge base in an empty folder, the refusal of a non-empty one, and a `wiki` subfolder of a project; no `git init` either way), pick-folder answering 501 where no dialog or display exists, source files as downloads (opaque bytes, nothing outside the bundle), and remove (a local folder is never deleted).
- **Editing:** Edit as workspace unshallows the library checkout in place and is idempotent; edit rules reach only a session whose workspace holds the bundle; the catalog follows an edited `index.md`; Update refuses uncommitted changes, refuses to force, fast-forwards a clean bundle, and keeps diverged local commits; Remove refuses to delete unpushed work; Fetch refuses to overwrite a leftover checkout with unsaved work; a local bundle is edited at its git top level. The browser flow runs against stand-ins for `workspaces` and `uiWorkspace`: register, wait for the new row, connect, attach the bundle, open the session, and the fallback when registration fails.
- **Remote parsing:** GitHub and Azure DevOps URL forms, and redaction.
- **Browser half:** the registrations, the shared store, the chip and dialog markup, the offline state, and the markdown safety rules (raw HTML renders as text, no `javascript:` hrefs, external links open with `noopener`).

**`scripts/okf-smoke.mjs`** runs `lib/okf.js`: init, links, index keeping the root frontmatter, log, lint (clean, then project-rule errors, a page without frontmatter only warned, an overdue review), drift catching a moved file (`blob:`) and changed or missing files (`sha256:`, a `sources/` file and a `file:` URL, without git), lint warning on unpinned local sources, search (code names split, singular and plural, headings weighted, Chinese, retired pages left out or leading to their replacement), similar (same name, similar, related, none), and migrate on the v0.2 fixture (dry run, idempotent, lints clean after).

**`scripts/conformance-smoke.mjs`** compares lint with the official validator it replaced: one page per rule of the spec that breaks it, which lint must report and, when Python with PyYAML is there, the official `validate.py` too, plus valid pages neither may complain about. It lists the few official findings lint leaves out on purpose, and fails when `validate.py` has a check that has no case.

**`scripts/team-smoke.mjs`** uses the fixture bundle in `scripts/fixtures/bundle/`. A bare repository with `okf/payments` (that bundle, one page stamped reviewed by `alice`) plays the team wiki; git reaches it under a GitHub URL through `url.<file>.insteadOf`, and a local HTTP server stands in for the GitHub API. It covers connect, review counts, Preview, Maintain (and reuse), the team rules in the prompt context, Open pull request (an eligible new page with its `index.md`/`log.md` lines and a stray change left out; then a reviewed page edited without reset, which is reset and needs a person; then a lint failure that commits nothing), the PR list and its verdicts, `lib/check-pr.js` agreeing in both cases, New project wiki followed by Open pull request for its setup, and a merge that closes the workspace so Maintain starts fresh.

**`scripts/hub-smoke.mjs`** covers the hub layout on a GitHub Enterprise host (`github.acme.com`, API under `/api/v3`): the registry drives the project list (summary, owner, repo link, a registered but missing folder, publish status), a new page is eligible, a change under `published/Projects/Payments/` goes in the same pull request and needs a person while another project's published page is left out, New project wiki opens no pull request by itself and its first Open pull request carries a registry row (with `|` escaped), with the bundled okf-generate the new folder gets a `/okf-generate` prompt, a hub still on `okf.py` gets the new toolchain and rules, a registered name is refused, a local knowledge base moved in whole (migrated, tools left out, logged, registered, the local folder untouched; unknown or Team Wiki entries refused), Publish (into the same pull request, the landing page and folder pages, review lines, rewritten links, a stale published page removed, another project's left alone, an unchanged bundle proposing nothing), and `lib/check-pr.js` maps every case through the registry. The model tools run there too, as an automation task would call them from the payments workspace: an unknown folder is refused with the choices, `wiki_sync_from_code` answers up to date, then after a code commit answers the task (commits, changed file, the page citing it), Initialize and each sync record `code_commit` in a log.md **Sync** entry and leave SCHEMA.md alone, a wiki whose `code_commit` is still in SCHEMA.md syncs from it and loses those keys, `wiki_open_pr` updates the round's pull request with the new entry, a second call updates the same one, unknown arguments are refused, and with two project wikis a call outside any workspace asks for the folder while one from the payments workspace finds it. `wiki_pr_draft` refuses a title alone, saves the agent's title and summary (the changes route returns it beside the built one), marks it out of date after a later page edit (Open pull request then does not use it), and once written again is what Open pull request without text puts in the pull request, still current after the toolchain touched the pages. The real Open pull request dialog then runs under `react-test-renderer` with a session's `inputActions` stub: it prefills the agent's summary, leaves a message box holding unsent text alone, sends the prompt to the agent with **Ask the agent again**, waits, fills in what the agent saves with the tool, and goes back to the built text with **Use the built one instead**.

**`scripts/repos-smoke.mjs`** covers projects with several code repositories: adding one to a project that was synced with one, reading only the new one through, comparing each from its own commit, the same path in two repositories, one that cannot be fetched, removing one, New project wiki with two, a project that had none, and someone else's registry change merging meanwhile.

**`scripts/workflow-smoke.mjs`** runs the hub's `wiki-*` skills' commands in a hub made from the template, with no DSH and no token: new-project and its refusals, sync-status and sync-record over two repositories (first read-through, a later change, a log that moved meanwhile, an unreadable repository, rewritten history), review-queue, mark-reviewed and its refusals. It also checks that every command the skills name exists, and that the plugin reads the recorded commits from the result.

**`scripts/ado-smoke.mjs`** runs the pull request side against a fake Azure DevOps API, with the hub under `https://dev.azure.com/acme/Wiki/_git/team-wiki`: connect, Maintain, an eligible pull request (tagged, auto-complete on with squash), the PR list fetched from the source branch with statuses read (latest per context), a reviewed page edited (tag and auto-complete off, title kept), Mark reviewed with the PAT's account as reviewer, and a completed pull request that closes the workspace and moves the base branch clone. Every call is checked for the PAT and `api-version=7.1`.

**`scripts/mcp-smoke.mjs`** runs `lib/wiki-mcp.js` on a two-project hub: initialize and version negotiation, notifications (202), GET refused (stateless), the five tools and their read-only annotations, Chinese search, trust fields (reviewed, draft, deprecated hidden unless asked), filters, page links and backlinks, `index.md` reads, path traversal refused, sources resolved to GitHub links at the synced commit, lint, foreign `Origin` refused, batches, reload on a new stamp, the optional bearer token, archive mode (a GNU tar with long names unpacked, a new archive swapped in and the old one removed, an archive outside the mount refused), and stdio.

**`scripts/harness-check.mjs`** applies the built Host module next to DSH's real `SystemPrompt` and `ToolRuntime`, provided by sibling plugins as in the Harness. It checks that the module applies under strict injection, that `assemble({ agent })` carries the bundle for the right session only, that `wiki_sync_from_code` and `wiki_open_pr` reach the real registry and run through its pipeline (no `okf_*` tool does), and that disposal removes everything.

```sh
DSH_ROOT=D:/project/dsh node --import file:///D:/project/dsh/node_modules/tsx/dist/esm/index.mjs scripts/harness-check.mjs
```

**`scripts/preview-server.mjs`** serves the built UI at `http://127.0.0.1:4317/`, backed by the real Host routes and real git, with a stand-in sidebar that holds the Team Wiki entry. Add `?panel=okf-team-wiki` to open the Team Wiki page, `?dark` for the dark theme and `?lang=zh` for Chinese; `--github-api <url>` points the Team Wiki at another GitHub API. With `DSH_ROOT` set it uses DSH's own theme CSS.

## Not verified yet

- **The Wiki graph tab has not run in the live Harness yet.** Its registration follows DSH 0.2.3's `ui-sidebar-right` (`sidebarRightTabs.register`, the keyed `sidebar.right.pane.tab` seat, `useTabInfo`, `sidebarRight.openTabs`) and the file address grammar of `util/workspace-path`, read from source; it was checked in `preview-server.mjs` (light and dark) and `smoke.mjs`, not in a running DSH.

- **The MCP server has not run on Cloud Run yet.** `deploy.sh` follows the gcloud reference and Google's docs (Cloud Storage volumes, Workload Identity Federation for GitHub, Gemini Enterprise's custom MCP data store with Cloud Run IAM) but has not been run against a project; the GCS mount, the GitHub OIDC sign-in from the hub and Gemini Enterprise's ID token are untested live.

- **Browse… and opening source files ran in DSH 0.4.0-rc.2 on a Linux host without a desktop** (in-page folder dialog, xlsx in the right sidebar, download of a `.drawio`). On a Windows host, where DSH opens the system's dialog, they have not been run with this version.
- **The bundled skills and the prefilled `/okf-generate` have not run in a live Harness yet.** The skill provider follows `@deepseek-ai/dsh-skill`'s `registerProvider` contract and DSH's own Office provider, but whether an out-of-tree plugin reaches `ctx.skills` is unconfirmed (without it the setup falls back to the skill folders).
- **The Team Wiki tools have not run from a real automation task yet.** `harness-check.mjs` registered and called them in DSH 0.2.1-rc.2's real `ToolRuntime`, and `hub-smoke.mjs` ran them against a stand-in GitHub Enterprise, but a Schedule reminder firing in a live maintenance session, with its permission preset, has not been tried.
- **Published pages have not been opened in a real Azure DevOps wiki.** The file names follow Microsoft's documented title rules, but how the wiki resolves links to pages whose names hold an encoded character (for example `%2D` for a hyphen in a title) is untested. Run Publish once against a test wiki and check those links.

- **The Team Wiki page has not run in the live Harness yet.** The `main` + `sidebar.panellist` registration is the one dsh-ado-stories uses for User stories; `layout.selectPanel(null)` before `openSession` is meant to leave the page for the new session. Against a real GitHub repository only the stand-in API was used: opening a pull request, labels, check runs and `refs/pull/<n>/head` fetches are untested live. The GitHub REST calls use `Bearer`; the git push uses Basic `x-access-token`, which GitHub accepts for both classic and fine-grained tokens.

- **Editing in place has not run in the live Harness yet.** The workspace services did: an earlier build (which cloned a separate copy) registered the workspace, DSH opened a session in it, and the bundle was attached, all from an out-of-tree bundle. Pushing from an edited bundle has not been tried.

- **Not loaded in a running Harness yet.** The Host routes and prompt context were checked against DSH 0.2.1-alpha.1 source: the smoke test, the harness check, and the preview page. The plugin has not been installed with `plugin_manager`, and the agent has not answered from a bundle in a real session.
- **The button's placement in the real Harness is unconfirmed.** DSH does not render `conversation.session.header.utilities` in a blank session (the "hero" phase), so the first install showed no button there; the composer copy (`conversation.input.right`) was added for that reason. The composer row also needs a session id: in a "New session" view that has not created its session yet, neither button can appear.
- **Azure DevOps was not tested against a live organization.** URL parsing and the pull request side are covered by `ado-smoke.mjs` against a stand-in API written from Microsoft's REST reference (Git Pull Requests 7.1: create/update, labels, statuses, `autoCompleteSetBy`, `connectionData`), and the token header follows the documented Basic-PAT scheme, but no real ADO clone, pull request or pipeline (`wiki-auto-complete-ado.yml`) was run. GitHub was tested live earlier with a single-bundle repository.
- **File access to the bundle folder is unconfirmed.** The agent now reads pages with DSH's own `read` / `grep` / `glob`. DSH's `read` resolves paths without a workspace fence in 0.2.1-alpha.1 source, but a session's sandbox or permission profile may still block or prompt for reads under `~/.dsh/okf/`. Check this in a real session.
- **The vendored contract** (`src/types/contract.ts`) was read from DSH 0.2.1-alpha.1. If a Harness upgrade moves one of these shapes, that file is the one to update.
