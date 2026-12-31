# Team wiki MCP server on Cloud Run

A read-only [MCP](https://modelcontextprotocol.io) server for the team wiki hub,
so Gemini Enterprise, Claude Code, Gemini CLI, GitHub Copilot and any other MCP
client can search and read the team's project wikis.

```
hub repo (GitHub) ──merge to main──▶ GitHub Actions ──keyless (WIF)──▶ gs://<bucket>
                                     wiki-sync-to-gcs.yml               snapshots/<commit>.tar.gz
                                                                        .wiki-sync.json
                                                                              │ read-only mount
clients ──HTTPS + Google ID token──▶ Cloud Run IAM ──▶ team-wiki-mcp (lib/wiki-mcp.js) ◀┘
```

- **Content.** After each merge the hub's workflow uploads the hub as one
  archive per commit and then a stamp naming it. The server checks the stamp
  every 30 seconds, unpacks a new archive to local disk and swaps it in, so it
  never serves a half-synced hub. The service holds no GitHub credentials.
- **Access.** Cloud Run IAM: only principals with `roles/run.invoker` get
  through (a Google group of the team, and the Gemini Enterprise service agent).
  Nothing is public. The server itself is read-only and writes nothing back.
- **Code.** `lib/wiki-mcp.js`, built from `src/mcp/` with the plugin's own OKF
  parsing (registry, frontmatter, review state, lint). One file, Node built-ins
  only. Test: `npm run build && node scripts/mcp-smoke.mjs`.

## Tools

All five are annotated `readOnlyHint: true`, so Gemini Enterprise runs them
without asking for confirmation each time.

| Tool | What it does |
|---|---|
| `list_projects` | Projects from the hub's AGENTS.md registry: summary, owner, code repo, page / reviewed / overdue counts. |
| `search` | BM25 keyword search (Chinese and Japanese via character bigrams) over titles, descriptions, tags, headings and text; a part of a code name finds the whole (`Workbench` finds `WikiWorkbench`), and regular English singular and plural match. Filters: `project`, `type`, `reviewed_only`, `include_deprecated`. Every hit carries its trust. A deprecated page that matches brings up the page that replaced it, with the old one in `replaces`. |
| `read_page` | One page: frontmatter, trust, body, links out and backlinks, and a GitHub link at the synced commit. Also reads a bundle's `index.md`, `SCHEMA.md`, `log.md`. |
| `get_sources` | The page's `sources` entries: URLs, code files pinned to a commit, files kept in the bundle. |
| `lint` | `okf.js lint` for one project, or a summary of all. |

*Trust* is `reviewed` (a current `verified` entry by `human:<id>` on a stable
page), the OKF trust tier, the lifecycle stage, whether `stale_after` has
passed, and flags (`unreviewed`, `draft`, `needs-review`, `overdue-review`,
`deprecated`). The server's instructions ask agents to mention these in answers.

## Deploy

Prerequisites: `gcloud` signed in (`gcloud auth login`) as someone who can
create buckets, service accounts, Workload Identity pools and Cloud Run
services in the project (Owner, or Editor + Security Admin + Workload Identity
Pool Admin), Node 20+ for the build.

```bash
npm ci && npm run build
PROJECT_ID=ai-agentspace-poc \
REGION=europe-west1 \
HUB_REPO=<org>/<hub-repo> \
INVOKERS=group:<team-group>@<company-domain> \
  deploy/cloudrun-mcp/deploy.sh
```

On Windows run it from Git Bash or WSL. It is safe to run again (to redeploy a
new build, or after Gemini Enterprise is enabled). It creates:

| What | Name |
|---|---|
| Bucket (uniform access, no public access, archives deleted after 7 days) | `<project>-team-wiki` |
| Runtime service account (reads the bucket) | `wiki-mcp-run@…` |
| Sync service account (writes the bucket) | `wiki-sync@…` |
| Workload Identity pool / provider, limited to `HUB_REPO` on `main` | `github-actions` / `wiki-hub` |
| Cloud Run service, IAM required, bucket mounted read-only at `/wiki` | `team-wiki-mcp` |

Then, in the hub repository:

1. Copy `examples/wiki-sync-to-gcs.yml` to `.github/workflows/`.
2. Set the three Actions variables that `deploy.sh` prints
   (`WIKI_GCP_WIF_PROVIDER`, `WIKI_GCP_SYNC_SA`, `WIKI_GCS_BUCKET`).
3. Run the workflow once by hand; after that every merge to `main` syncs.

If your GitHub Enterprise uses a custom OIDC issuer (an enterprise-level
setting), set `GITHUB_OIDC_ISSUER=https://token.actions.githubusercontent.com/<enterprise-slug>`
before running `deploy.sh`.

Check it:

```bash
gcloud run services proxy team-wiki-mcp --project ai-agentspace-poc --region europe-west1 --port 8080
curl http://localhost:8080/healthz      # {"ok":true,"projects":…,"pages":…,"commit":…}
```

## Connect clients

### Gemini Enterprise

The service agent `service-<PROJECT_NUMBER>@gcp-sa-discoveryengine.iam.gserviceaccount.com`
of the project that hosts the Gemini Enterprise app needs `roles/run.invoker`
(`deploy.sh` grants it; set `GE_PROJECT_NUMBER` if the app lives in another
project). Gemini Enterprise then sends a Google-signed ID token itself, but
only to the default `*.run.app` URL, not a custom domain.

1. Google Cloud console → **Gemini Enterprise** → **Apps** → your app →
   **Connected data stores** → **New data store**.
2. Search **Custom MCP Server** → **Add MCP server**.
3. Authentication: **No authentication** (Cloud Run IAM does the check).
   MCP Server URL: `https://team-wiki-mcp-<…>.run.app/mcp`.
4. Description (Advanced options): *Team wiki: project knowledge with review status.*
5. Create, wait until **Active**, then **Actions → Reload custom actions**, select
   the five tools and **Enable actions**.

Reference: [Set up your custom MCP server data store](https://docs.cloud.google.com/gemini/enterprise/docs/connectors/custom-mcp-server/set-up-custom-mcp-server).

### Claude Code, Gemini CLI, GitHub Copilot (developer machines)

Each person needs `roles/run.invoker` (through the team group) and the gcloud
CLI. The proxy signs every request with their own Google identity:

```bash
gcloud run services proxy team-wiki-mcp --project ai-agentspace-poc --region europe-west1 --port 8080
```

Then point the client at `http://localhost:8080/mcp`:

- **Claude Code:** `claude mcp add --transport http team-wiki http://localhost:8080/mcp`
- **Gemini CLI** (`~/.gemini/settings.json`):
  `{"mcpServers": {"team-wiki": {"httpUrl": "http://localhost:8080/mcp"}}}`
- **VS Code / Copilot** (`.vscode/mcp.json`):
  `{"servers": {"team-wiki": {"type": "http", "url": "http://localhost:8080/mcp"}}}`

### Local, without Cloud Run

Against a clone of the hub, over stdio:

```bash
claude mcp add team-wiki -- node /path/to/dsh-okf-plugin/lib/wiki-mcp.js --stdio --wiki /path/to/hub
```

## Settings

| Env | Default | Meaning |
|---|---|---|
| `WIKI_DIR` | `/wiki` in the image, else the current folder | The hub folder, or the synced bucket mount. |
| `WIKI_REFRESH_SECONDS` | `30` in the image, else `60` | How often to look for a new sync stamp. |
| `WIKI_CACHE_DIR` | `$TMPDIR/wiki-mcp` | Where archives are unpacked (in memory on Cloud Run). |
| `WIKI_WEB_BASE` | from the stamp | Base for page links, e.g. `https://github.com/org/hub/blob/main`. |
| `MCP_PATH` | `/mcp` | The MCP endpoint. |
| `MCP_BEARER_TOKEN` | unset | Also require `Authorization: Bearer <token>` (for a host without IAM). |
| `MCP_ALLOWED_ORIGINS` | unset | Browser origins allowed besides localhost. |

## Later

- Per-user access (some projects visible to some people): Gemini Enterprise can
  pass the signed-in user's OAuth token; the server would then check it and
  filter projects. Not needed while the whole team reads every project.
- Private-only ingress through Gemini Enterprise's Agent Gateway, if security
  asks for no public endpoint at all.
