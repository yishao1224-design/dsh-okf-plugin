---
name: wiki-review
description: Work through the pages of a project wiki that wait for a person - drafts nobody has reviewed, pages past their review date or tagged needs-review, and pages whose sources changed. Checks each page against its sources, then has the owner confirm it. Use when asked to review wiki pages, work the review queue, or mark pages reviewed.
---

# Review a project wiki with a person

You check pages against their sources. **The person decides that a page is right.** The
rules are *Review* in `<Bundle>/SCHEMA.md`; read that file first.

Run every command from the hub's folder (the one with `AGENTS.md`). `<Bundle>` is the
project's folder in the registry there. Start a branch for the round as *Pull request rules* in
`AGENTS.md` say, unless the pages are on a branch you are already working on.

## 1. List what waits

```
node scripts/okf.js review-queue --bundle <Bundle>
```

- **Check again against the sources**: past its date, tagged `needs-review`, or a pinned
  source changed.
- **Not reviewed yet**: written or changed since a person last confirmed it.

Tell the person how many there are and suggest an order: pages to check again first, then the
overview and architecture, then the rest. Take about five at a time, so that they really read
them. If the project's code moved on, suggest a sync first
(`skills/wiki-sync-from-code/SKILL.md`), or they will review text that is about to change.

## 2. Check each page against its sources

Open the page and every entry in its `sources`, and compare claim by claim. For a file in a
code repository, `sync-status` checks the code out under `.code/`; read the version the page
cites with `git -C .code/<repo> show <commit>:<path>`. A source you cannot open is something
to report, not something to assume.

| You find | Do |
|---|---|
| All claims hold | Change nothing. Any edit makes the page an unreviewed draft again. |
| A claim is wrong or out of date | Correct it as a draft, and re-pin the sources you re-read. |
| Sources disagree | Say so in the body, tag it `contested`, and ask the person. |
| The page is obsolete | Propose deprecating it, and name the page that replaces it. |

## 3. Ask the person to confirm

For each page give its title and path, two or three lines on what it says, what you checked,
what you corrected, and what you could not verify. Then ask them to read the page and say
whether they agree.

Mark a page only when that person, in this conversation:

1. named the page (a clear "all five of these" counts),
2. said that they read it and agree with it, and
3. gave you their id. Never take one from git, the login or a commit.

"Looks fine, go ahead" about your summary does not say they read the pages: ask. When the
registry names another owner, say so; the person decides whether the owner should review it.

## 4. Record it

```
node scripts/okf.js mark-reviewed <page> <page> --by <id> --bundle <Bundle>
```

Pages are paths inside the bundle, for example `architecture.md`. The command adds the
`verified` entry, sets `status: stable` and `stale_after` (182 days from today, or
`--stale-after YYYY-MM-DD` when the person names a date) and drops `needs-review`. Do not
write these by hand, and do not edit the page afterwards. If one page cannot be marked, none
is: fix what it says and run it again.

Pages the person did not confirm stay as they are. Say which ones are left.

## 5. Check and propose

```
node scripts/okf.js log "**Review**: <id> reviewed <pages, with links>" --bundle <Bundle>
node scripts/okf.js index --bundle <Bundle>
node scripts/okf.js lint --bundle <Bundle>
```

Then open the pull request as *Pull request rules* say. It records a human review, so it
always waits for a person's decision and gets no `wiki-auto-merge` label.
