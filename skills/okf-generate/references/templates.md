# OKF v0.3 templates

*Changed by the dsh-okf plugin from the official okf-generate skill.*

Copy a template, replace each `<placeholder>`, and delete each line and section that you cannot fill from a source. Each `type` is one that the *Type registry* in the bundle's `SCHEMA.md` lists; the templates use the types that a new bundle starts with. Timestamps and actors are quoted, and links in the body are relative to the file.

Never write a password, token or key on a page. Say where it is kept.

## Module

Its frontmatter is the pattern for the other templates, which show only what differs.

````markdown
---
type: Entity
title: <Module name>
description: <One sentence that states what the module is responsible for.>
resource: <URL of its folder in the repository>
tags: [<tag>, <tag>]
status: draft
generated: { by: "<tool>/<model>", at: "<YYYY-MM-DDTHH:MM:SSZ>" }
sources:
  - id: <entry-file>
    resource: <https://host/owner/repo/blob/<commit>/path/to/file>
    title: <path/to/file>
---

# <Module name>

<One to three paragraphs: what it does, what it leaves to other modules, and what to watch out for.>[^<entry-file>]

## Where it starts

| File | What it does |
|---|---|
| `<path/to/file>` | <Its part in the module.>[^<entry-file>] |

## How it works

<The main flow, step by step, and the decisions that the code alone does not explain.>

## Depends on

- [<Other module>](<other-module>.md): <what for>

## Used by

- [<Other module>](<other-module>.md): <what for>

[^<entry-file>]: <path/to/file>
````

## Interface

For an HTTP API, a command, an event or a library function that others call.

````markdown
---
type: Entity
title: <Interface name>
description: <One sentence that states what a caller gets from it.>
---

# <Interface name>

<What it is for, and who calls it.>[^<source>]

| | |
|---|---|
| Address | `<METHOD /path, command or event name>` |
| Authentication | <How a caller proves who it is, and where to request access.> |

## Parameters

| Name | Type | Required | Meaning |
|---|---|---|---|
| `<name>` | `<type>` | <yes or no> | <What it does, and its default.>[^<source>] |

## Result

<What comes back, and the errors that a caller has to handle.>

## Example

```sh
<A call that works, copied from a source or from a run.>
```
````

## Deployment

````markdown
---
type: Entity
title: <System> on <environment>
description: <One sentence that states what runs where.>
---

# <System> on <environment>

<What is deployed, for whom, and what it needs to run.>

| | |
|---|---|
| Environment | <Name and purpose> |
| Address | <URL> |
| Version | <Version>[^<source>] |
| Resources | <CPU, memory, GPU, storage>[^<source>] |
| Configuration | <Where it is kept>[^<source>] |

## Update

1. <Step.>

## Roll back

1. <Step.>

## Check that it runs

<What to open or run, and what a healthy answer looks like.>
````

## Procedure

````markdown
---
type: Concept
title: "<Task>: <situation>"
description: <One sentence that states when to do this.>
---

# <Task>

## When

<The event or condition that starts it, and who may do it.>

## Steps

1. <Step.>[^<source>]
2. <Step.>

## Check the result

<How to tell that it worked.>

## If it fails

<What to look at, how to undo it, and whom to ask.>
````

## Idea or decision

````markdown
---
type: Concept
title: <Name>
description: <One sentence that defines it.>
---

# <Name>

<What it means here, why it is so, and what follows from it.>[^<source>]
````

## Deprecated page

Keep a short page like this at the old path when another page takes over.

````markdown
---
type: <the type it had>
title: <Old name>
description: <One sentence that says the page is retired and what replaces it.>
status: deprecated
superseded_by: <replacement>.md
---

This page is retired. Use [<replacement title>](<replacement>.md). <The reason for the change.>
````

## Index and log files

Do not write these by hand. `okf.js index` writes each `index.md`, and `okf.js log "**Creation**: Added [Refund API](refund-api.md) from the OpenAPI file."` adds a `log.md` entry under today's date. Only the frontmatter of the root `index.md` is yours to fill in:

````markdown
---
okf_version: "0.3"
title: <Bundle name>
description: <One sentence that states the scope of the bundle and when to use it.>
license: <SPDX expression, such as CC-BY-4.0>
---
````
