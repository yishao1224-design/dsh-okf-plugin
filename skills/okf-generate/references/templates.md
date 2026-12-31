# OKF v0.3 templates

*Changed by the dsh-okf plugin from the official okf-generate skill.*

Copy a template, replace each `<placeholder>`, and delete each line that you cannot fill from a source. Each `type` is one that the *Type registry* in the bundle's `SCHEMA.md` lists; the templates use the types that a new bundle starts with. Timestamps and actors are quoted, and links in the body are relative to the file.

## Concept that describes an asset

````markdown
---
type: Entity
title: <Display name>
description: <One sentence that states what one row represents.>
resource: https://console.cloud.google.com/bigquery?p=<project>&d=<dataset>&t=<table>
tags: [<tag>, <tag>]
status: draft
generated: { by: "<tool>/<model>", at: "<YYYY-MM-DDTHH:MM:SSZ>" }
sources:
  - id: <table-schema>
    resource: https://console.cloud.google.com/bigquery?p=<project>&d=<dataset>&t=<table>
    title: <Table name> schema in BigQuery
---

<One to three paragraphs: the grain (one row per X), the time range, how people use the table, and caveats such as sampling.>[^<table-schema>]

# Schema

| Column | Type | Description |
|---|---|---|
| `<column>` | `<TYPE>` | <What the column holds.> |

# Examples

```sql
<A realistic query that uses this table.>
```

[^<table-schema>]: <Table name> schema in BigQuery
````

## Concept that describes an idea

````markdown
---
type: Concept
title: <Metric name>
description: <One sentence that defines the metric.>
tags: [<tag>]
status: draft
generated: { by: "<tool>/<model>", at: "<YYYY-MM-DDTHH:MM:SSZ>" }
sources:
  - id: <policy>
    resource: <URL of the document; a repository file at a commit>
    title: <Document title>
---

# Definition

<What the metric measures, and the rules that define it.>[^<policy>]

[^<policy>]: <Document title>
````

## Attested Computation

Use this template only with a computation from a sanctioned source, in a bundle whose *Type registry* lists `Attested Computation`.

````markdown
---
type: Attested Computation
title: <The value that the computation produces>
description: <One sentence.>
tags: [<tag>]
runtime: bigquery
parameters:
  - { name: <name>, type: integer, required: true }
executor:
  resource: <URL or /path of the run instructions>
  receipt: [job_id, executed_sql, result]
attester:
  resource: <URL or /path of the attester>
stale_after: "<YYYY-MM-DD at the end of the review cycle>"
status: draft
generated: { by: "<tool>/<model>", at: "<YYYY-MM-DDTHH:MM:SSZ>" }
sources:
  - id: <sanctioned-source>
    resource: <URL or /path of the approved query, model, or policy>
    title: <Title>
---

# Computation

```sql
<The sanctioned computation, copied exactly from its source. Each parameter is a bind variable such as @year.>
```

<The rules that the computation implements.>[^<sanctioned-source>]

[^<sanctioned-source>]: <Title>
````

For a working executor and attester, see `bundles/acme_retail/skills/run-on-bq.md` and `bundles/acme_retail/attesters/sql_equality.py` in the OKF repository. An attester returns a mapping with `ok` and an optional `reason`.

## Deprecated concept

Use this template to retire a concept, or to keep a short concept at the old path after a move.

````markdown
---
type: Concept
title: <Old name>
description: <One sentence that says the concept is retired and what replaces it.>
status: deprecated
superseded_by: /<replacement>.md
generated: { by: "<tool>/<model>", at: "<YYYY-MM-DDTHH:MM:SSZ>" }
---

This concept is retired. Use [<replacement title>](<replacement>.md). <The reason for the change.>
````

## Procedure

````markdown
---
type: Concept
title: "<Task>: <situation>"
description: <One sentence that states when to use this procedure.>
tags: [<tag>]
status: draft
generated: { by: "<tool>/<model>", at: "<YYYY-MM-DDTHH:MM:SSZ>" }
---

# Trigger

<The event or condition that starts the procedure.>

# Steps

1. <Step.>
2. <Step.>
````

## Index and log files

Do not write these by hand. `okf.js index` writes each `index.md`, and `okf.js log "**Creation**: Added [Orders](orders.md) from the table schema."` adds a `log.md` entry under today's date. Only the frontmatter of the root `index.md` is yours to fill in:

````markdown
---
okf_version: "0.3"
title: <Bundle name>
description: <One sentence that states the scope of the bundle and when to use it.>
license: <SPDX expression, such as CC-BY-4.0>
---
````
