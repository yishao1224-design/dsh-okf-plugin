/**
 * The records the Host and browser halves exchange, and the routes they agree on.
 *
 * Every route is an exact Fetch route below Connection's `/api` channel, so
 * Connection's Host/Origin fence and browser-cookie check run before a handler
 * does. The browser fetches the document-relative form (no leading slash).
 */

/** Where a library entry came from. */
export type BundleOrigin =
  | {
    readonly kind: 'git'
    /** The remote as the user gave it (never carries a credential). */
    readonly url: string
    /** `github`, `azure-devops` or `git` (any other host). */
    readonly provider: GitProvider
    /** Branch or tag that was fetched; absent means the remote's default branch. */
    readonly ref?: string
    /** Bundle directory inside the repository, `''` for the repository root. */
    readonly path: string
    /** Commit the checkout is at. */
    readonly commit?: string
  }
  | {
    readonly kind: 'local'
  }

/** Recognized git hosts. */
export type GitProvider = 'github' | 'azure-devops' | 'git'

/** One bundle the library knows about. */
export interface LibraryEntry {
  /** Stable id: lowercase letters, digits and dashes. */
  readonly id: string
  /** Display name. */
  readonly name: string
  /** Absolute path of the bundle root (the folder holding index.md / SCHEMA.md). */
  readonly root: string
  /** Where it came from. */
  readonly origin: BundleOrigin
  /** ISO time the bundle was added. */
  readonly addedAt: string
  /** ISO time of the last successful fetch or update (git entries). */
  readonly fetchedAt?: string
  /**
   * Present on an editable entry: the absolute folder a DSH Workspace opens on.
   * For a git entry it is the library's own checkout (`repos/<id>`); for a
   * local entry, its git top level or the bundle root. The agent may edit the
   * bundle only from a session whose workspace contains the bundle root,
   * because DSH's sandbox confines writes to the session workspace.
   */
  readonly workspace?: string
  /** Set on an entry the Team Wiki page made for a maintenance workspace. */
  readonly team?: { readonly maintainId: string, readonly wiki: string, readonly project?: string }
  /** A Team Wiki project on the base branch (read-only), by its folder: its pages can be marked reviewed. */
  readonly teamWiki?: string
}

/** One page of a bundle as the catalog lists it. */
export interface PageSummary {
  /** Bundle-relative path with forward slashes, no leading slash (`concepts/foo.md`). */
  readonly path: string
  readonly type?: string
  readonly title: string
  readonly description?: string
  readonly status?: string
  /** The lifecycle stage read off `status`, the `needs-review` tag and the folder (see host/stage.ts). */
  readonly stage?: string
  /** `generated.at`: when the page's content last changed in meaning. */
  readonly generatedAt?: string
  readonly tags: readonly string[]
  /** True for index.md and log.md, which OKF reserves. */
  readonly reserved: boolean
}

/** Whole-bundle facts for the preview header. */
export interface BundleSummary {
  readonly entry: LibraryEntry
  /** `okf_version` from the root index.md, when declared. */
  readonly okfVersion?: string
  /** Every markdown page, sorted by path. */
  readonly pages: readonly PageSummary[]
  /** Count of pages per `type`. */
  readonly types: Readonly<Record<string, number>>
  /** Count of pages per stage (or `status` when no stage can be read). */
  readonly states: Readonly<Record<string, number>>
  /** Non-reserved pages without a `type`, which OKF requires. */
  readonly untyped: readonly string[]
  /** True when the listing stopped at the page cap. */
  readonly truncated: boolean
}

/** One page's content. */
export interface PageContent {
  readonly path: string
  readonly meta: Readonly<Record<string, unknown>>
  readonly body: string
  /** Its `sources` entries, which `meta` leaves out (they are nested mappings). */
  readonly sources?: readonly PageSource[]
}

/** One `sources` entry of a page. */
export interface PageSource {
  /** Bundle-relative (`/sources/…`), document-relative (`../../x`), or a URL. */
  readonly resource: string
  readonly id?: string
  readonly title?: string
}

/** One node of a bundle's link graph. */
export interface GraphNode {
  /** A page or bundle file: its bundle-relative path (`concepts/foo.md`); an outside source: `file:<path>` or `url:<resource>`. */
  readonly id: string
  /** `page`: a written page; `missing`: linked to but not written; `source`: a cited source that is not a page. */
  readonly kind: 'page' | 'missing' | 'source'
  readonly title: string
  readonly type?: string
  readonly description?: string
  /** Lifecycle stage (see host/stage.ts); an overdue `stale_after` reads as `needs_review`. */
  readonly stage?: string
  /** A person reviewed it, and the review is current. */
  readonly reviewed: boolean
  readonly tags?: readonly string[]
  /** For a source: the `resource` as the page wrote it. */
  readonly resource?: string
}

/** One edge of a bundle's link graph. */
export interface GraphEdge {
  readonly from: string
  readonly to: string
  /** `link`: a Markdown or wiki link; `supersedes`: `superseded_by`; `source`: a `sources` citation. */
  readonly kind: 'link' | 'supersedes' | 'source'
}

/** GET graph: a bundle's link graph. */
export interface GraphAnswer {
  readonly bundleId: string
  readonly name: string
  /** Absolute bundle root on the Host, to build file addresses from. */
  readonly root: string
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  /** True when the bundle had more pages than the graph lists. */
  readonly truncated: boolean
  /** Changes whenever a page is added, removed or modified. */
  readonly stamp: string
}

/** POST body of open-file: a file of a bundle, opened with the Host machine's default app. */
export interface OpenFileRequest {
  /** The library entry. */
  readonly id: string
  /** Bundle-relative path (`sources/2026-11-25-budget.xlsx`). */
  readonly path: string
}

/** The bundle chosen for one chat session. */
export interface SessionSelection {
  readonly sessionId: string
  readonly bundleId: string
  /** ISO time it was chosen. */
  readonly selectedAt: string
}

/** A request to fetch a bundle from a git remote. */
export interface FetchRequest {
  /** HTTPS or SSH remote. GitHub, Azure DevOps (dev.azure.com, *.visualstudio.com, ssh.dev.azure.com) and plain git hosts. */
  readonly url: string
  /** Branch or tag. Default: the remote's default branch. */
  readonly ref?: string
  /** Bundle directory inside the repository. Default: found automatically. */
  readonly path?: string
  /** Library id. Default: derived from the repository (and path). */
  readonly id?: string
  /** Display name. Default: derived from the repository. */
  readonly name?: string
}

/** A request to add a bundle already on disk. */
export interface AddLocalRequest {
  /** Absolute path of a bundle root, or of a folder holding exactly one bundle. */
  readonly path: string
  readonly id?: string
  readonly name?: string
  /**
   * When the folder is empty, make it a new knowledge base (an editing
   * workspace that is itself a fresh OKF v0.3 bundle, with `scripts/okf.js`)
   * instead of refusing it. Default false.
   */
  readonly initialize?: boolean
  /**
   * With `initialize`: make (or add) the knowledge base in this subfolder of
   * `path` instead, e.g. `wiki` inside a code project. A subfolder that already
   * holds a bundle is just added; one holding other files is refused. Inside a
   * git repository it gets no repository of its own: it is versioned with the project.
   */
  readonly subfolder?: string
}

/** What add-local answers. */
export interface AddLocalAnswer {
  readonly entry: LibraryEntry
  /** Set when the folder was empty and became a new knowledge base; `entry.workspace` is then that folder. */
  readonly created?: {
    /** The folder that is now the editing workspace. */
    readonly workspace: string
    /**
     * The bundle is always laid out. `skill`: DSH has the setup skill
     * (okf-generate), and `prompt` runs it in the new session to fill in the
     * schema. `toolchain`: no setup skill; the bundle is ready as it is.
     * `skeleton` is no longer produced (kept for older clients).
     */
    readonly setup: 'skill' | 'toolchain' | 'skeleton'
    /** Text to prefill the new session's composer with (the setup skill's `/name` invocation). */
    readonly prompt?: string
    /** Always false: no `git init` runs any more (kept for older clients). */
    readonly gitInit: boolean
    /** True when the bundle was made in a subfolder of the chosen folder; `workspace` is then the project. */
    readonly nested?: boolean
  }
}

/** POST body of the pick-folder route. */
export interface PickFolderRequest {
  /** A folder to open the dialog at. */
  readonly start?: string
}

/** What pick-folder answers. */
export interface PickFolderAnswer {
  /** The chosen folder, or null when the person cancelled. */
  readonly path: string | null
  /** What the chosen folder holds: a bundle (or bundles), nothing at all, or neither. */
  readonly kind?: 'bundle' | 'empty' | 'other'
}

/** What the edit-workspace route answers. */
export interface EditWorkspaceAnswer {
  /** The entry, now editable. */
  readonly entry: LibraryEntry
  /** The folder to open as a DSH Workspace. */
  readonly workspace: string
  /** False when the entry was already editable. */
  readonly created: boolean
}

/** The error body every failing route answers with. */
export interface ApiError {
  readonly error: { readonly code: string, readonly message: string }
}

/** Route prefix shared by both halves. */
export const API_BASE = '/api/okf'

/** Every exact route the Host registers. */
export const ROUTES = {
  /** GET: `{ entries, libraryDir }`. */
  library: `${API_BASE}/library`,
  /** POST `FetchRequest`: clone a remote into the library. */
  fetch: `${API_BASE}/fetch`,
  /** POST `{ id }`: pull the latest commit of a git entry. */
  update: `${API_BASE}/update`,
  /** POST `AddLocalRequest`: register a bundle already on disk. */
  addLocal: `${API_BASE}/add-local`,
  /** POST `PickFolderRequest`: open the system folder dialog on the Host's machine. */
  pickFolder: `${API_BASE}/pick-folder`,
  /** POST `{ path }`: what a folder chosen in DSH's own folder dialog holds (`PickFolderAnswer`). */
  folderKind: `${API_BASE}/folder-kind`,
  /** POST `{ id }`: make a bundle editable in place, in a workspace of its own. */
  editWorkspace: `${API_BASE}/edit-workspace`,
  /** POST `{ id, deleteFiles? }`: forget an entry. */
  remove: `${API_BASE}/remove`,
  /** GET `?id=`: the bundle summary. */
  bundle: `${API_BASE}/bundle`,
  /** GET `?id=&path=`: one page. */
  page: `${API_BASE}/page`,
  /** GET `?id=`: the bundle's link graph (`GraphAnswer`). */
  graph: `${API_BASE}/graph`,
  /** POST `OpenFileRequest`: open a bundle file (a workbook, PDF, image kept under sources/) with its default app on the Host's machine. */
  openFile: `${API_BASE}/open-file`,
  /** GET `?id=&path=`: the same file as a browser download; HEAD checks that it is there. */
  file: `${API_BASE}/file`,
  /** GET `?sessionId=`: the selection, or null. POST `{ sessionId, bundleId|null }`: set or clear it. */
  session: `${API_BASE}/session`,
  team: `${API_BASE}/team`,
  teamConnect: `${API_BASE}/team/connect`,
  teamRefresh: `${API_BASE}/team/refresh`,
  teamWiki: `${API_BASE}/team/wiki`,
  teamPulls: `${API_BASE}/team/pulls`,
  teamCreate: `${API_BASE}/team/create`,
  teamMaintain: `${API_BASE}/team/maintain`,
  teamPublish: `${API_BASE}/team/publish`,
  teamDiscard: `${API_BASE}/team/discard`,
  teamReset: `${API_BASE}/team/reset`,
  teamSetup: `${API_BASE}/team/setup`,
  teamInitialize: `${API_BASE}/team/initialize`,
  teamSync: `${API_BASE}/team/sync`,
  teamRepos: `${API_BASE}/team/repos`,
  teamReview: `${API_BASE}/team/review`,
  teamChanges: `${API_BASE}/team/changes`,
  teamOpenPr: `${API_BASE}/team/open-pr`,
  teamAttach: `${API_BASE}/team/attach`,
} as const

/**
 * The document-relative form of a route, which is what the browser fetches.
 * @param route - an absolute route from {@link ROUTES}.
 * @returns the route without its leading slash.
 */
export function relative(route: string): string {
  return route.replace(/^\//, '')
}

// ── Team Wiki ────────────────────────────────────────────────────────────────

/**
 * The team wiki repository: one git repository whose wiki folder (default
 * `okf`) holds the project wikis, each a folder with its own SCHEMA.md.
 */
export interface TeamConfig {
  readonly url: string
  readonly provider: GitProvider
  /** Base branch; undefined follows the remote's default branch. */
  readonly ref?: string
  /** Where to look for project wikis when the hub has no AGENTS.md registry; '' is the repository root. */
  readonly root: string
  /** Display name, e.g. `github.com/acme/team-wiki`. */
  readonly name: string
  readonly connectedAt: string
}

/** Review counts of one project wiki. */
export interface WikiStats {
  readonly pages: number
  readonly reviewed: number
  readonly unreviewed: number
  /** `needs_review`, or `stale_after` in the past. */
  readonly overdue: number
}

/** One project wiki in the team repository. */
export interface ProjectWiki {
  /** Repository-relative folder, e.g. `okf/payments`. Also its id. */
  readonly folder: string
  readonly name: string
  /** Listed in the hub's AGENTS.md registry (else found by its SCHEMA.md). */
  readonly registered: boolean
  /** From the registry: the project's code repositories, summary and owner. */
  readonly repos?: readonly string[]
  /** The repositories as the open maintenance round has them, when it added or removed some. */
  readonly roundRepos?: readonly string[]
  readonly summary?: string
  readonly owner?: string
  /** Registered, but its bundle folder is not on the base branch. */
  readonly missing?: boolean
  /** `published/Projects/<name>/` on the base branch, and when it last changed. */
  readonly published?: { readonly path: string, readonly updated?: string }
  readonly stats: WikiStats
  /** The open maintenance workspace for it, if any. */
  readonly maintainId?: string
  /** Each of its code repositories (in the order of `repos`) against the wiki. */
  readonly code?: readonly CodeState[]
}

/**
 * A code repository against the project wiki: the commit the wiki records
 * (its log.md sync entry, else the one its sources cite most), and the latest
 * commit Refresh saw (`git ls-remote`).
 */
export interface CodeState {
  readonly repo: string
  readonly recorded?: string
  readonly head?: string
  readonly checkedAt?: string
  readonly error?: string
  /** The code moved past what the wiki records, or the wiki has read the project's other repositories but not this one. */
  readonly behind?: true
}

/** What Sync from code found in one repository. */
export interface SyncedRepo {
  readonly repo: string
  /** `new`: the wiki had no usable commit for it, so it is read through. */
  readonly state: 'changed' | 'new' | 'same'
  readonly from?: string
  readonly to: string
  readonly files: number
}

/** What changing a project's code repositories did, in its maintenance round. */
export interface ReposAnswer {
  readonly record: MaintainRecord
  readonly repos: readonly string[]
  readonly added: readonly string[]
  readonly removed: readonly string[]
}

/** A page of a project wiki, with its review state. */
export interface WikiPage {
  /** Bundle-relative path. */
  readonly path: string
  readonly title: string
  readonly type?: string
  /** The lifecycle stage (see host/stage.ts). */
  readonly stage?: string
  readonly review: 'reviewed' | 'unreviewed'
  readonly reviewer?: string
  readonly reviewedAt?: string
  readonly generatedBy?: string
  readonly generatedAt?: string
  /** The OKF v0.3 trust tier, from verifications not older than `generated.at`. */
  readonly tier?: 'unverified' | 'machine-confirmed' | 'human-reviewed'
  /** Verified, but only before the last change. */
  readonly verifiedBeforeChange?: boolean
  readonly staleAfter?: string
  /** Up for review: tagged needs-review, on or past `stale_after`, or `stale_after` does not parse. */
  readonly overdue: boolean
}

/** A maintenance workspace: its own clone of the team repository on a wiki branch. */
export interface MaintainRecord {
  readonly id: string
  readonly wiki: string
  readonly wikiName: string
  readonly branch: string
  /** Host folder of the clone; registered as the DSH Workspace. */
  readonly workspace: string
  /** The library entry the session selects. */
  readonly entryId: string
  readonly createdAt: string
  /** Base commit `origin/<base>` was at when this round branched. */
  readonly baseCommit?: string
  /** Made by New project wiki. */
  readonly isNew?: boolean
  readonly pr?: { readonly number: number, readonly url: string }
  /** The commit Open pull request last pushed: edits after it are new work once the round ends. */
  readonly pushed?: string
  /** Its pull request merged or closed; Maintain makes a fresh workspace. */
  readonly closed?: 'merged' | 'closed'
  /** Closed by Discard local round, not by its pull request. */
  readonly discarded?: boolean
  /** The pull request title and summary the session's agent wrote (tool `wiki_pr_draft`). */
  readonly draft?: PrDraft
}

/** A pull request title and summary the session's agent wrote for a round. */
export interface PrDraft {
  readonly title: string
  readonly summary: string
  /** When it was written (ISO). */
  readonly at: string
  /** The round's page changes it describes: a hash the dialog compares to tell whether pages changed since. */
  readonly fingerprint: string
}

/** What the Team Wiki page shows. */
export interface TeamStatus {
  readonly team?: TeamConfig
  readonly commit?: string
  readonly refreshedAt?: string
  readonly baseBranch?: string
  /** The repository has no commits yet: offer Set up the hub. */
  readonly empty?: boolean
  readonly wikis: readonly ProjectWiki[]
  readonly maintains: readonly MaintainRecord[]
  /** Rounds whose pull request merged or closed: a session still in one shows it as done. */
  readonly finished?: readonly MaintainRecord[]
  /** Whether a token for the remote is set (pull requests need one). */
  readonly hasToken: boolean
  /** Offer Discard local round (config `team.allowDelete`, for testing). */
  readonly allowDiscard?: boolean
  /** The model tools are registered, so a session's agent can write the pull request summary (`wiki_pr_draft`). */
  readonly agentDraft?: boolean
}

/** One project wiki in detail. */
export interface WikiDetail {
  readonly wiki: ProjectWiki
  readonly pages: readonly WikiPage[]
}

/** How an open pull request stands. */
export interface PullView {
  readonly number: number
  readonly title: string
  readonly url: string
  readonly author: string
  readonly draft: boolean
  readonly branch: string
  readonly updatedAt: string
  readonly labels: readonly string[]
  /** Project wiki folders it touches. */
  readonly wikis: readonly string[]
  readonly checks: 'success' | 'failure' | 'pending' | 'none' | 'unknown'
  /** Only unreviewed pages, new captures, index.md and log.md; recomputed from git here. */
  readonly eligible: boolean
  readonly reasons: readonly string[]
  readonly files: number
  /** The maintenance workspace that opened it, if it was opened here. */
  readonly maintainId?: string
}

/** The pull request list. */
export interface PullsAnswer {
  readonly pulls: readonly PullView[]
  readonly at: string
  /** Why the list is empty or partial, e.g. not a GitHub remote. */
  readonly note?: string
  /**
   * A workspace's pull request merged or closed (and on a merge `main/` moved
   * to the new base commit): the team status is out of date.
   */
  readonly statusChanged?: true
}

/** A changed file in a maintenance workspace. */
export interface ChangedPage {
  readonly path: string
  readonly status: 'added' | 'modified' | 'deleted'
  readonly review?: 'reviewed' | 'unreviewed'
}

/** What a maintenance workspace holds that the base branch does not. */
export interface ChangesAnswer {
  readonly record: MaintainRecord
  readonly files: readonly ChangedPage[]
  readonly uncommitted: number
  /**
   * The round is over, but its folder holds edits made after its pull request
   * was pushed: Open pull request carries them to a new round and a new pull request.
   */
  readonly leftover?: boolean
  /** A title and summary built from the changed pages, for the dialog to prefill. */
  readonly suggested?: { readonly title: string, readonly summary: string }
  /**
   * The title and summary the session's agent wrote for this round, when it
   * wrote one; `stale` when pages changed after it wrote it.
   */
  readonly drafted?: { readonly title: string, readonly summary: string, readonly at: string, readonly stale?: true }
}

/** The answer of Maintain and New project wiki: open this workspace with this entry. */
export interface MaintainAnswer {
  readonly record: MaintainRecord
  readonly entry: LibraryEntry
  readonly workspace: string
  readonly created: boolean
  /** Initialize or Sync from code: where each repository is checked out, and the task to prefill in the session. */
  readonly initialize?: { readonly checkouts: ReadonlyArray<{ readonly code: string, readonly repo: string, readonly commit: string }>, readonly prompt: string }
  readonly initializeError?: string
  /**
   * Sync from code: the commits compared, how many files changed and how many
   * pages cite them, over all of the project's repositories. `upToDate` when
   * nothing changed; `fallback` when the wiki records no usable commit for any
   * of them and the task is the full read-through.
   */
  readonly sync?: { readonly repos: readonly SyncedRepo[], readonly files: number, readonly pages: number, readonly upToDate?: true, readonly fallback?: true }
  /**
   * New project wiki with a setup skill (okf-generate) DSH can run: the bundle
   * is laid out, and `prompt` (which fills in the schema, and carries the
   * Initialize-from-code task too, when one was asked for) is prefilled in the
   * new session.
   */
  readonly setup?: { readonly skill: string, readonly prompt: string }
  /** New project wiki from a local knowledge base: what was moved in. */
  readonly imported?: ImportSummary
  readonly pr?: OpenPrAnswer
  readonly prError?: string
}

/** What moving a local knowledge base into a new project wiki did. */
export interface ImportSummary {
  /** The local bundle root it was copied from (left as it is). */
  readonly from: string
  /** The local knowledge base's Library name. */
  readonly name: string
  /** Files copied. */
  readonly files: number
  /** Files `migrate` changed. */
  readonly migrated: number
  /** Lint findings in the new project wiki after the import. */
  readonly errors: number
  readonly warnings: number
}

/** What Mark reviewed did. */
export interface ReviewAnswer {
  readonly record: MaintainRecord
  readonly entry: LibraryEntry
  readonly workspace: string
  /** Recorded as `human:<reviewer>`. */
  readonly reviewer: string
  /** Bundle-relative paths now marked reviewed. */
  readonly marked: readonly string[]
  readonly skipped: readonly string[]
  readonly pr?: OpenPrAnswer
  readonly prError?: string
}

/** What Sync from code did: nothing when the code has not moved, else the round it started. */
export type SyncAnswer = MaintainAnswer | { readonly upToDate: true, readonly repos: readonly SyncedRepo[] }

/** What Publish did. */
/** What Discard local round did. */
export interface DiscardAnswer {
  readonly folder: string
  /** The round's pull request, when it had one. */
  readonly pr?: number
  /** The pull request was closed (abandoned on Azure DevOps). */
  readonly prClosed: boolean
  /** The round's branch was deleted on the remote. */
  readonly branchDeleted: boolean
  /** The local maintenance folder was deleted. */
  readonly folderRemoved: boolean
  /** What could not be done, in words. */
  readonly notes: readonly string[]
}

/** What Delete local team wiki did. */
export interface ResetAnswer {
  /** Open rounds whose local folders were deleted. */
  readonly rounds: number
  /** Pull requests closed (only when asked to close them). */
  readonly pullsClosed: number
  /** Round branches deleted on the remote (only when asked). */
  readonly branchesDeleted: number
  /** Every local folder went; else `left` names what is still in use. */
  readonly removed: boolean
  readonly left: readonly string[]
  /** What could not be done, in words. */
  readonly notes: readonly string[]
}

export interface PublishAnswer {
  readonly record: MaintainRecord
  /** A maintenance workspace was made for it. */
  readonly created: boolean
  /** The project's published folder, e.g. `published/Projects/Payments`. */
  readonly dir: string
  /** Pages written, the landing page and folder pages included. */
  readonly pages: number
  readonly skipped: readonly { readonly path: string, readonly reason: string }[]
  /** The published pages already match the bundle. */
  readonly unchanged?: boolean
  readonly pr?: OpenPrAnswer
  readonly prError?: string
}

/** What Open pull request did. */
export interface OpenPrAnswer {
  readonly branch: string
  readonly commit: string
  readonly files: readonly string[]
  readonly eligible: boolean
  readonly reasons: readonly string[]
  readonly pushed: boolean
  readonly pr?: { readonly number: number, readonly url: string, readonly reused: boolean }
  readonly stamped: readonly string[]
  readonly notes: readonly string[]
  /** The finished round's later edits went into this new round (its id): the session now maintains it. */
  readonly round?: string
}
