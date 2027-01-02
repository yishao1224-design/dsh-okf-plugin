/**
 * Vendored contract faces for the DeepSeek Harness plugin surface this bundle uses.
 *
 * Like the other `dsh_plugins` bundles, this package is independent of the DSH
 * source tree: nothing at runtime, development, or type-check time reaches into
 * that checkout. These shapes were read from DSH source 0.2.1-alpha.1:
 *
 * - `packages/client/connection/src` — `connection.fetch.register` (exact Fetch routes).
 * - `packages/core/system-prompt/src/index.ts` — `systemPrompt.context(PromptContext)`.
 * - `packages/core/agent/src/runtime-types.ts` — `Agent` (`id`, `session.header`).
 * - `packages/core/tools/src/index.ts` — `tools.register(ToolDefinition)` (read from 0.2.1-rc.2).
 * - `packages/client/ui-conversation/src/client/contract/slots.ts` — `conversation.session.header.utilities`.
 * - `packages/client/ui-conversation/src/client/contract/input.ts` (0.2.3) — a session slot's `inputActions`
 *   (`setDraft`, `submit`) and `useInput` standard props; `team.tsx` reads them as optional.
 * - `packages/client/ui-layout/src/client/index.ts` — `main` (keyed), `shell.overlay`, `layout.selectPanel`.
 * - `packages/client/ui-sidebar/src/client/contract/slots.ts` — `sidebar.panellist`.
 * - `packages/api/workspace-controller/src/client/service.ts` — `workspaces` (`create`, `list`, `rename`).
 *   A Workspace's sidebar row has a fixed folder icon and shows its `title`
 *   (`packages/client/ui-workspace/src/client/rows/Rows.tsx`), which defaults to
 *   the folder name and must be non-empty and unique (`workspace/name-conflict`).
 * - `packages/client/ui-workspace/src/client/navigation.ts` — `uiWorkspace` (`connectWorkspace`, `openSession`).
 * - `packages/client/ui-sidebar-right/src/client` (0.2.3) — `sidebarRightTabs.register`, the keyed
 *   `sidebar.right.pane.tab` seat and its `useTabInfo` hook, `sidebarRight.openTabs`.
 * - `packages/host/directory-picker-auto/src` (0.4.0-rc.2) — the `directory.browser` Factory and the page global
 *   `__DSH_DIRECTORY_PICKER_BACKEND__` (`native` when the person sits at the Host's display, else `browse`).
 * - `packages/util/workspace-path/src/file-address.ts` — the `dsh-resource://file/session/…` address grammar.
 *
 * When a DSH upgrade moves one of these shapes, update only this file.
 */

// ── Host ─────────────────────────────────────────────────────────────────────

/** One exact, transport-independent Fetch route owned by a Host feature. */
export interface ConnectionFetchRoute {
  /** Absolute path below `/api`; query parameters stay available on the request URL. */
  readonly path: string
  readonly methods: readonly ('GET' | 'HEAD' | 'POST')[]
  /** How the node:http bridge presents the request body; `buffered` is capped by Connection. */
  readonly requestBody: 'buffered' | 'streaming'
  /** Handle one request after Connection has applied its Host/Origin fence and cookie check. */
  readonly fetch: (request: Request) => Promise<Response>
}

/** The Host's Connection service, reduced to route registration. */
export interface HostConnection {
  readonly fetch: {
    register(route: ConnectionFetchRoute): () => Promise<void>
  }
}

/** The part of a session header this bundle reads. */
export interface SessionHeader {
  readonly id: string
  readonly cwd?: string
  /** Set on subagent sessions: the session that spawned it. */
  readonly parentSession?: string
}

/** The part of a running agent this bundle reads. Its id is the session id. */
export interface Agent {
  readonly id: string
  readonly session: { readonly header: SessionHeader }
}

/** What the agent loop passes to a prompt context's text callback. */
export interface AssembleContext {
  readonly agent?: Agent
  readonly signal?: AbortSignal
}

/** A per-turn block that travels after retained history; empty text contributes nothing. */
export interface PromptContext {
  readonly name: string
  /** Numeric order; out-of-tree code cannot use the in-tree name tables. In-tree contexts use 110-120. */
  readonly order: number
  readonly text: string | ((context: AssembleContext) => string)
}

/** The system-prompt service, reduced to contexts. */
export interface SystemPromptService {
  context(context: PromptContext): () => void
}

import type { SkillsService } from '../host/skills.ts'

/** The Host half's context. `connection` is required; the rest arrive through `inject`. */
export interface HostContext {
  readonly connection: HostConnection
  /**
   * Run `callback` once every named service exists, with a context that can
   * reach them; it is disposed when one goes away.
   */
  inject(deps: readonly string[], callback: (scope: HostScope) => void): unknown
}

/** A context that reached the optional services. */
export interface HostScope {
  readonly systemPrompt: SystemPromptService
  readonly tools: ToolsService
  /** DSH's skill registry (`@deepseek-ai/dsh-skill`), reduced to provider registration. */
  readonly skills: SkillsService
}

/**
 * One model-content block (`packages/core/tools/src/index.ts`); the tools here
 * only answer text.
 */
export interface TextBlock {
  readonly type: 'text'
  readonly text: string
}

/**
 * The part of a tool call's context the tools here read
 * (`ToolRunContext` in `packages/core/tools/src/index.ts`).
 */
export interface ToolRunContext {
  /** The agent the call runs for; its session header carries the working directory. */
  readonly agent?: Agent
  /** Cancelled when the caller stops waiting. */
  readonly signal: AbortSignal
}

/**
 * A raw tool definition (`ToolDefinition` in `packages/core/tools/src/index.ts`).
 * Registered without `defineTool`, so the tool validates its own arguments.
 */
export interface ToolDefinition {
  readonly name: string
  /** What the model reads. */
  readonly description: string
  /** JSON Schema of the arguments, object-rooted. */
  readonly parameters: Record<string, unknown>
  readonly output: {
    /** JSON Schema every successful value must satisfy. */
    readonly schema: Record<string, unknown>
    /** Pure: the model-facing content for a value. */
    render(args: unknown, value: unknown): TextBlock[]
  }
  /** Run one call; a throw is reported to the model as a failed call. */
  execute(args: unknown, exec: ToolRunContext): Promise<unknown>
}

/** The Host tool registry (`ctx.tools`), reduced to registration. */
export interface ToolsService {
  /** Register globally; returns the disposer. */
  register(definition: ToolDefinition): () => void
}

// ── Browser ──────────────────────────────────────────────────────────────────

/** Slot keys this bundle contributes to. */
export interface SlotMap {
  /** The main column; keyed panels are shown by `layout.selectPanel(key)`. */
  'main': { kind: 'keyed', scope: 'root' }
  /** Global panel entries in the sidebar; each list `id` addresses the matching `main` key. The sidebar owns the button and its label. */
  'sidebar.panellist': { kind: 'list', scope: 'root' }
  /** Frame-wide floating layer: absolute over every column, click-through. */
  'shell.overlay': { kind: 'list', scope: 'root' }
  /** Compact controls at the right of a session's header. Not rendered while the session is blank. */
  'conversation.session.header.utilities': { kind: 'list', scope: 'session' }
  /** Compact controls before the composer's submit action; rendered in blank sessions too. */
  'conversation.input.right': { kind: 'list', scope: 'session' }
  /** One right-sidebar tab body, keyed by its tab type definition's `id`. */
  'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' }
}

/** Any declared slot key. */
export type SlotKey = keyof SlotMap & string

/** A translate seat over `K` keys, with optional `{name}` template params. */
export type Translate<K extends string = string> = (key: K, params?: Record<string, unknown>) => string

/** A slot component. */
export interface SlotComponent {
  (props: any): unknown
}

/** The subset of `register` options this bundle passes. */
export interface RegisterOptions<Injected extends object = Record<string, unknown>> {
  name: SlotKey
  id?: string
  /** Keyed slots (`main`): the panel key. */
  key?: string
  order?: number
  locale?: string
  /** Label the owner reads (`sidebar.panellist`). */
  label?: () => string
  /** For a session slot the factory receives the session id. */
  inject?: (sessionId?: string) => Injected
}

/** Props the sidebar hands a `sidebar.panellist` occupant. */
export interface PanelIconProps {
  /** Requested glyph edge in pixels. */
  readonly size: number
  readonly selected?: boolean
}

/** The `layout` client service, reduced to panel selection. */
export interface LayoutService {
  /** Show a `main` panel by key; null returns to the Conversation. */
  selectPanel(panelId: string | null): void
}

/** One registered DSH Workspace, as the `workspaces` service reports it. */
export interface WorkspaceView {
  readonly workspaceId: string
  /** Canonical Host folder path. */
  readonly path: string
  readonly title: string
}

/** The `workspaces` client service, reduced to what this bundle calls. */
export interface WorkspacesService {
  /** Register an existing folder as a Workspace; idempotent for a known folder. */
  create(input: { path: string }): Promise<WorkspaceView>
  /** Set a Workspace's title. Absent on older Harness builds. */
  rename?(workspaceId: string, title: string): Promise<unknown>
  /** Host-authoritative Workspace rows. */
  readonly list: {
    getSnapshot(): { readonly items: readonly WorkspaceView[] }
    subscribe(listener: () => void): () => void
  }
}

/** The `uiWorkspace` client service, reduced to what this bundle calls. */
export interface UiWorkspaceService {
  /** Resolve the reusable or newly created blank Session of a Workspace. */
  connectWorkspace(workspaceId: string): Promise<string>
  /** Select a Session and show its Conversation. */
  openSession(target: string): void
  /**
   * Open a Workspace's blank Session with text prefilled in its composer (the
   * user presses send). Absent on older Harness builds.
   */
  startSession?(workspaceId?: string, options?: { readonly prompt?: string, readonly clearPreviousDraft?: boolean }): void
}

/** A guide card glyph's props. */
export interface GuideIconProps {
  readonly size?: number | string
  readonly className?: string
}

/** One entry box a tab type puts on the right sidebar's guide page. */
export interface SidebarRightGuideEntry {
  readonly id: string
  /** Ascending position among every type's entries. */
  readonly order: number
  readonly title: () => string
  readonly description?: () => string
  readonly icon?: (props: GuideIconProps) => unknown
}

/** A right-sidebar tab type (a page type when it names no `patterns`). */
export interface SidebarRightTabDefinition {
  /** Unique implementation id; the key its body registers under in `sidebar.right.pane.tab`. */
  readonly id: string
  /** What `openTab` names. */
  readonly kind: string
  readonly priority?: 'extension' | 'builtin' | 'fallback'
  readonly keepMounted?: boolean
  readonly title: (address: string) => string
  readonly guide?: readonly SidebarRightGuideEntry[]
}

/** The tab-type registry (`ctx.sidebarRightTabs`), reduced to registration. */
export interface SidebarRightTabsService {
  register(definition: SidebarRightTabDefinition): () => void
}

/** One tab open in some session's right sidebar. */
export interface SidebarRightOpenTab {
  readonly sessionId: string
  readonly tabId: string
  readonly kind: string
  /** For a file preview, its `dsh-resource://file/…` address. */
  readonly contentId: string
}

/**
 * DSH's Component Factory seat, which its renderer passes to every slot
 * component (`renderFactorySlot` in `packages/client/ui-slots`, 0.2.3-alpha.3
 * and later), reduced to the folder dialog: `directory.browser` is the dialog
 * behind DSH's own Add workspace, listing the Host's folders in the page, or
 * opening the system's dialog when the person sits at the Host.
 */
export type RenderFactorySlot = (
  name: 'directory.browser',
  props: {
    readonly open: boolean
    readonly busy: boolean
    readonly onPicked: (path: string) => void
    readonly onCancel: () => void
    readonly onError: (message: string) => void
  },
  options?: { readonly fallback?: unknown },
) => unknown

/** A read-only observable value. */
export interface ObservableSnapshot<V> {
  getSnapshot(): V
  subscribe(listener: () => void): () => void
}

/** The right-sidebar controller (`ctx.sidebarRight`), reduced to what this bundle reads. */
export interface SidebarRightService {
  /** Every open tab of every session; absent on older builds. */
  readonly openTabs?: ObservableSnapshot<readonly SidebarRightOpenTab[]>
  /** The session on screen, or undefined while a global panel (such as the Team Wiki page) fills the main column. */
  readonly mounted?: ObservableSnapshot<string | undefined>
  /** Open a resource in the session on screen; throws when no type claims the address. */
  openResource?(address: string, options?: SidebarRightTabPlacement): void
}

/** Where an open from a tab lands. */
export interface SidebarRightTabPlacement {
  readonly paneId?: string
  readonly preferNewPane?: boolean
  readonly revealIfOpened?: boolean
  readonly replaceTab?: boolean
}

/** What one right-sidebar tab body learns from `useTabInfo()`. */
export interface SidebarRightTabInfo {
  readonly sidebar: { readonly expanded: boolean, readonly fullscreen: boolean }
  readonly panel: { readonly id: string, readonly isFloating: boolean }
  readonly tab: {
    readonly id: string
    readonly kind: string
    /** Only the foreground session's selected, shown tab is visible. */
    readonly visible: boolean
    readonly actions: {
      bindCommands?(commands: { readonly refresh?: () => void }): () => void
      openResource(address: string, options?: SidebarRightTabPlacement & { readonly destination?: 'sidebar' | 'float' }): void
    }
  }
}

/** A context that reached the right sidebar's services. */
export interface SidebarRightScope {
  readonly sidebarRightTabs: SidebarRightTabsService
  readonly sidebarRight: SidebarRightService
  readonly slots: ClientContext['slots']
  effect(callback: () => (() => void) | void, label?: string): () => void
}

/** A context that reached the optional browser services. */
export interface ClientScope {
  readonly workspaces: WorkspacesService
  readonly uiWorkspace: UiWorkspaceService
  readonly layout: LayoutService
  effect(callback: () => (() => void) | void, label?: string): () => void
}

/** The web shell's runtime context for this bundle's client half. */
export interface ClientContext {
  effect(callback: () => (() => void) | void, label?: string): () => void
  /**
   * Run `callback` once every named service exists, with a context that can
   * reach them; it is disposed when one goes away or this plugin unloads.
   */
  inject(deps: readonly ['sidebarRightTabs', 'sidebarRight'], callback: (scope: SidebarRightScope) => void): unknown
  inject(deps: readonly string[], callback: (scope: ClientScope) => void): unknown
  slots: {
    inject(name: SlotKey, contribute: () => (() => void) | void): () => void
    register<Injected extends object>(options: RegisterOptions<Injected>, component: SlotComponent): () => void
  }
  locale: {
    register(namespace: string, dictionaries: Readonly<Record<string, Readonly<Record<string, string>>>>): () => void
    getLocale(): { active: string }
    /** A translate seat for one namespace. */
    bind(namespace: string): Translate
  }
}
