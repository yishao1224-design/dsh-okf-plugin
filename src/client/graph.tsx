/**
 * The Wiki graph: a tab type in DSH's right sidebar (next to the file preview,
 * Local changes and the terminal) that draws the link graph of the session's
 * knowledge bundle.
 *
 * - Nodes are pages, coloured by review status (reviewed / unreviewed / draft /
 *   needs review / deprecated) or by `type`, sized by how many links they have.
 *   Pages linked to but not written yet are hollow; cited sources (toggle) are
 *   small squares.
 * - Edges are Markdown and `[[wiki]]` links, `superseded_by` (dashed) and
 *   `sources` citations (dotted).
 * - Click spotlights a node's neighbours (one or two hops) and shows a card;
 *   double-click opens the page in the sidebar's own file preview. Pages already
 *   open in this session's sidebar wear a ring.
 *
 * Layout is a small force simulation on a canvas, with no dependency. The idea
 * is borrowed from Knowledge Compiler's vault-graph; no code is.
 *
 * @module
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MutableRefObject, type ReactNode } from 'react'
import type { ObservableSnapshot, SidebarRightOpenTab, SidebarRightTabInfo, Translate } from '../types/contract.ts'
import type { GraphAnswer, GraphEdge, GraphNode } from '../types/okf.ts'
import { Button, useOkf } from './components.tsx'
import type { OkfInjected } from './components.tsx'
import type { OkfKey } from './locales.ts'
import { st } from './styles.ts'

type T = Translate<OkfKey>

/** The tab kind `openTab` names. */
export const GRAPH_KIND = 'okf-graph'
/** This implementation's id, the key its body registers under. */
export const GRAPH_ID = '@local/dsh-okf/graph'
/** How often a visible graph checks the bundle for changes. */
const POLL_MS = 8000

/** Status colours: mid tones that read on both themes. */
export const STAGE_COLORS: Readonly<Record<string, string>> = {
  reviewed: '#2f9e5f',
  active: '#3b82f6',
  draft: '#d99a26',
  needs_review: '#e8590c',
  deprecated: '#8a8f98',
  source: '#8b5cf6',
  missing: '#8a8f98',
}
const TYPE_PALETTE = ['#3b82f6', '#2f9e5f', '#d99a26', '#e8590c', '#8b5cf6', '#0ea5a4', '#db2777', '#65a30d', '#a16207', '#6366f1']

/**
 * The status bucket a node is coloured by.
 * @param node - the node.
 * @returns a key of {@link STAGE_COLORS}.
 */
export function stageKey(node: Pick<GraphNode, 'kind' | 'stage' | 'reviewed'>): string {
  if (node.kind !== 'page') return node.kind
  if (node.stage === 'deprecated' || node.stage === 'archived') return 'deprecated'
  if (node.stage === 'draft' || node.stage === 'needs_review') return node.stage
  return node.reviewed ? 'reviewed' : 'active'
}

/**
 * Build a `dsh-resource://file/session/<id>/<path>` address, as DSH's
 * workspace-path utility spells it (`:` kept for drive letters).
 * @param sessionId - the session whose Host reads the file.
 * @param path - an absolute path.
 * @returns the address.
 */
export function sessionFileAddress(sessionId: string, path: string): string {
  const segment = (part: string): string => encodeURIComponent(part).replace(/%3A/gi, ':')
  const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  return `dsh-resource://file/session/${segment(sessionId)}/${normalized.split('/').map(segment).join('/')}`
}

/**
 * The bundle page a file address points at, if any.
 * @param address - a `dsh-resource://file/…` address.
 * @param root - the bundle root on the Host.
 * @returns the bundle-relative path (`concepts/foo.md`), or undefined.
 */
export function pageOfAddress(address: string, root: string): string | undefined {
  const match = /^dsh-resource:\/\/file\/(?:session\/[^/]+|absolute)\/(.*?)(?:[?#].*)?$/.exec(address)
  if (match === null) return undefined
  let path: string
  try {
    path = (match[1] ?? '').split('/').map(decodeURIComponent).join('/')
  } catch {
    return undefined
  }
  const forward = (/^[A-Za-z]:/.test(path) || path.startsWith('/') ? path : `/${path}`).replace(/\\/g, '/')
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '')
  // Windows paths compare without case, as the file system does.
  const inside = /^[A-Za-z]:/.test(base) ? forward.toLowerCase().startsWith(`${base.toLowerCase()}/`) : forward.startsWith(`${base}/`)
  return inside ? forward.slice(base.length + 1) : undefined
}

/** Props of {@link GraphTab}. */
export type GraphTabProps = OkfInjected & {
  readonly sessionId: string
  readonly t: T
  readonly useTabInfo: () => SidebarRightTabInfo
  readonly openTabs?: ObservableSnapshot<readonly SidebarRightOpenTab[]> | undefined
}

const NO_TABS: readonly SidebarRightOpenTab[] = []

/**
 * The tab body.
 * @param props - store, session, translate seat and the sidebar's tab hook.
 * @returns the graph page.
 */
export function GraphTab({ store, sessionId, t, useTabInfo, openTabs }: GraphTabProps): ReactNode {
  const { tab } = useTabInfo()
  const state = useOkf(store)
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const [answer, setAnswer] = useState<{ status: 'idle' | 'loading' | 'ready' | 'failed', value?: GraphAnswer, error?: string }>({ status: 'idle' })
  const [refreshTick, setRefreshTick] = useState(0)

  useEffect(() => { void store.loadSelection(sessionId) }, [store, sessionId])
  useEffect(() => {
    if (state.library.status !== 'ready') void store.refreshLibrary().catch(() => undefined)
  // Once per mount: the store keeps the library fresh after that.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store])

  const selection = state.selections[sessionId]
  const sessionBundle = selection?.bundleId ?? undefined
  const entries = state.library.entries
  const bundleId = picked ?? sessionBundle ?? undefined
  const current = entries.find(entry => entry.id === bundleId)

  // Load, then poll while visible; a same stamp keeps the drawn graph.
  const stampRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (bundleId === undefined) return undefined
    let alive = true
    stampRef.current = undefined
    setAnswer({ status: 'loading' })
    const load = async (): Promise<void> => {
      try {
        const value = await store.graph(bundleId)
        if (!alive) return
        if (value.stamp === stampRef.current) return
        stampRef.current = value.stamp
        setAnswer({ status: 'ready', value })
      } catch (error) {
        if (alive && stampRef.current === undefined) setAnswer({ status: 'failed', error: (error as Error).message })
      }
    }
    void load()
    if (!tab.visible) return () => { alive = false }
    const timer = setInterval(() => { void load() }, POLL_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [store, bundleId, tab.visible, refreshTick])

  const refresh = useCallback(() => { setRefreshTick(value => value + 1) }, [])
  useEffect(() => tab.actions.bindCommands?.({ refresh }), [tab.actions, refresh])

  const subscribeTabs = useCallback((listener: () => void) => openTabs?.subscribe(listener) ?? (() => undefined), [openTabs])
  const getTabs = useCallback(() => openTabs?.getSnapshot() ?? NO_TABS, [openTabs])
  const allTabs = useSyncExternalStore(subscribeTabs, getTabs, getTabs)
  const root = answer.value?.root
  const openPages = useMemo(() => {
    const out = new Set<string>()
    if (root === undefined) return out
    for (const open of allTabs) {
      if (open.sessionId !== sessionId) continue
      const page = pageOfAddress(open.contentId, root)
      if (page !== undefined) out.add(page)
    }
    return out
  }, [allTabs, sessionId, root])

  const openPage = useCallback((id: string) => {
    if (root === undefined) return
    const full = `${root.replace(/[\\/]+$/, '')}/${id}`
    tab.actions.openResource(sessionFileAddress(sessionId, full), { preferNewPane: true })
  }, [root, sessionId, tab.actions])

  const openSource = useCallback((node: GraphNode) => {
    if (node.id.startsWith('url:')) {
      window.open(node.resource ?? node.id.slice(4), '_blank', 'noopener')
    } else if (bundleId !== undefined && !node.id.startsWith('file:')) {
      void store.openFile(bundleId, node.id).catch(() => undefined)
    }
  }, [bundleId, store])

  const wrap = { display: 'flex', flexDirection: 'column' as const, height: '100%', minHeight: 0, fontSize: 12, color: 'var(--dsw-alias-label-primary)' }

  if (state.library.status === 'offline') return <div style={{ ...wrap, padding: 16 }}><span style={st('muted')}>{t('graph.offline')}</span></div>

  if (bundleId === undefined) {
    return (
      <div style={{ ...wrap, padding: 16, gap: 10, overflowY: 'auto' }}>
        <span style={st('secondary')}>{entries.length === 0 ? t('graph.noEntries') : t('graph.noBundle')}</span>
        {entries.map(entry => (
          <Button key={entry.id} onClick={() => { setPicked(entry.id) }} style={{ justifyContent: 'flex-start' }}>{entry.name}</Button>
        ))}
      </div>
    )
  }

  return (
    <div style={wrap}>
      {entries.length > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px 0' }}>
          <span style={st('muted')}>{t('graph.bundle')}</span>
          <select
            value={bundleId}
            onChange={(event) => { setPicked(event.target.value === sessionBundle ? undefined : event.target.value) }}
            style={{ flex: 1, minWidth: 0, font: 'inherit', fontSize: 12, padding: '3px 6px', borderRadius: 6, border: '0.5px solid var(--dsw-alias-border-l3)', background: 'transparent', color: 'inherit' }}
          >
            {entries.map(entry => (
              <option key={entry.id} value={entry.id}>{entry.id === sessionBundle ? t('graph.sessionBundle', { name: entry.name }) : entry.name}</option>
            ))}
          </select>
        </div>
      )}
      {answer.status === 'failed' && <div style={{ padding: 16, ...st('muted') }}>{t('graph.failed', { message: answer.error ?? '' })}</div>}
      {(answer.status === 'loading' || answer.status === 'idle') && <div style={{ padding: 16, ...st('muted') }}>{t('graph.loading')}</div>}
      {answer.status === 'ready' && answer.value !== undefined && (
        answer.value.nodes.length === 0
          ? <div style={{ padding: 16, ...st('muted') }}>{t('graph.empty')}</div>
          : <GraphView key={answer.value.bundleId} graph={answer.value} name={current?.name ?? answer.value.name} openPages={openPages} visible={tab.visible} t={t} onOpenPage={openPage} onOpenSource={openSource} onRefresh={refresh} />
      )}
    </div>
  )
}

/** A node the simulation moves. */
interface SimNode {
  readonly node: GraphNode
  x: number
  y: number
  vx: number
  vy: number
  /** Held where the user dropped it. */
  fixed: boolean
  degree: number
  radius: number
}

/** A view transform: screen = world * scale + offset. */
interface View { x: number, y: number, scale: number }

/**
 * A stable pseudo-random number in [0, 1) for a string, so a graph lays out the same way each time.
 * @param value - the seed.
 * @param salt - a second seed.
 * @returns the number.
 */
function seeded(value: string, salt: number): number {
  let h = 2166136261 ^ salt
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619)
  return ((h >>> 0) % 100000) / 100000
}

/**
 * One step of the force layout.
 * @param nodes - the nodes.
 * @param links - index pairs.
 * @param alpha - the cooling factor.
 */
export function tick(nodes: SimNode[], links: ReadonlyArray<readonly [number, number]>, alpha: number): void {
  const n = nodes.length
  const k = 42
  // Repulsion: every pair for small graphs; nearby cells for big ones.
  const cell = k * 4
  if (n <= 500) {
    for (let i = 0; i < n; i++) {
      const a = nodes[i] as SimNode
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j] as SimNode
        repel(a, b, k, alpha)
      }
    }
  } else {
    const grid = new Map<string, number[]>()
    nodes.forEach((node, index) => {
      const key = `${String(Math.floor(node.x / cell))},${String(Math.floor(node.y / cell))}`
      const bucket = grid.get(key)
      if (bucket === undefined) grid.set(key, [index])
      else bucket.push(index)
    })
    nodes.forEach((a, i) => {
      const cx = Math.floor(a.x / cell)
      const cy = Math.floor(a.y / cell)
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const j of grid.get(`${String(cx + dx)},${String(cy + dy)}`) ?? []) if (j > i) repel(a, nodes[j] as SimNode, k, alpha)
        }
      }
    })
  }
  // Springs along links.
  for (const [from, to] of links) {
    const a = nodes[from] as SimNode
    const b = nodes[to] as SimNode
    const dx = b.x - a.x
    const dy = b.y - a.y
    const d = Math.max(1, Math.hypot(dx, dy))
    const pull = (d - k * 1.6) * 0.04 * alpha
    const fx = (dx / d) * pull
    const fy = (dy / d) * pull
    a.vx += fx; a.vy += fy
    b.vx -= fx; b.vy -= fy
  }
  // Gravity keeps islands near the middle; damping settles it.
  for (const node of nodes) {
    node.vx -= node.x * 0.012 * alpha
    node.vy -= node.y * 0.012 * alpha
    if (node.fixed) { node.vx = 0; node.vy = 0; continue }
    node.vx *= 0.6
    node.vy *= 0.6
    node.x += Math.max(-40, Math.min(40, node.vx))
    node.y += Math.max(-40, Math.min(40, node.vy))
  }
}

/**
 * Push two nodes apart.
 * @param a - one node.
 * @param b - another.
 * @param k - the ideal distance.
 * @param alpha - the cooling factor.
 */
function repel(a: SimNode, b: SimNode, k: number, alpha: number): void {
  let dx = a.x - b.x
  let dy = a.y - b.y
  let d2 = dx * dx + dy * dy
  if (d2 < 0.01) { dx = 0.1; dy = 0.1; d2 = 0.02 }
  if (d2 > 90000) return
  const force = (k * k * alpha) / d2
  a.vx += dx * force; a.vy += dy * force
  b.vx -= dx * force; b.vy -= dy * force
}

/** Props of {@link GraphView}. */
interface GraphViewProps {
  readonly graph: GraphAnswer
  readonly name: string
  readonly openPages: ReadonlySet<string>
  readonly visible: boolean
  readonly t: T
  readonly onOpenPage: (id: string) => void
  readonly onOpenSource: (node: GraphNode) => void
  readonly onRefresh: () => void
}

/**
 * The toolbar, canvas, detail card and legend.
 * @param props - the graph and callbacks.
 * @returns the view.
 */
function GraphView({ graph, name, openPages, visible, t, onOpenPage, onOpenSource, onRefresh }: GraphViewProps): ReactNode {
  // When every page has the same status (a new wiki is all drafts), status colours say
  // nothing: start with type colours instead, if the pages have more than one type.
  const [colorBy, setColorBy] = useState<'stage' | 'type'>(() => initialColoring(graph.nodes))
  const [showSources, setShowSources] = useState(false)
  const [twoHop, setTwoHop] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const [hovered, setHovered] = useState<string | undefined>(undefined)

  // What is drawn: sources only when asked for.
  const shown = useMemo(() => {
    const nodes = graph.nodes.filter(node => showSources || node.kind !== 'source')
    const ids = new Set(nodes.map(node => node.id))
    const edges = graph.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to))
    return { nodes, edges }
  }, [graph, showSources])

  const typeColors = useMemo(() => {
    const counts = new Map<string, number>()
    for (const node of graph.nodes) if (node.kind === 'page') counts.set(node.type ?? '', (counts.get(node.type ?? '') ?? 0) + 1)
    const order = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([type]) => type)
    return new Map(order.map((type, index) => [type, type === '' ? '#8a8f98' : TYPE_PALETTE[index % TYPE_PALETTE.length] ?? '#8a8f98']))
  }, [graph])

  const colorOf = useCallback((node: GraphNode): string => {
    if (colorBy === 'type' && node.kind === 'page') return typeColors.get(node.type ?? '') ?? '#8a8f98'
    return STAGE_COLORS[stageKey(node)] ?? '#8a8f98'
  }, [colorBy, typeColors])

  const neighbours = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const edge of shown.edges) {
      map.set(edge.from, new Set([...map.get(edge.from) ?? [], edge.to]))
      map.set(edge.to, new Set([...map.get(edge.to) ?? [], edge.from]))
    }
    return map
  }, [shown])

  const focus = selected ?? hovered
  const lit = useMemo(() => {
    if (focus === undefined) return undefined
    const out = new Set([focus])
    const first = neighbours.get(focus) ?? new Set<string>()
    for (const id of first) out.add(id)
    if (twoHop) for (const id of first) for (const next of neighbours.get(id) ?? []) out.add(next)
    return out
  }, [focus, neighbours, twoHop])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q === '') return undefined
    return new Set(shown.nodes.filter(node => node.title.toLowerCase().includes(q) || node.id.toLowerCase().includes(q) || (node.tags ?? []).some(tag => tag.toLowerCase().includes(q))).map(node => node.id))
  }, [query, shown])

  const canvasApi = useRef<{ fit: () => void, center: (id: string) => void } | null>(null)
  const pageCount = graph.nodes.filter(node => node.kind === 'page').length
  const linkCount = graph.edges.filter(edge => edge.kind === 'link').length
  const selectedNode = selected === undefined ? undefined : graph.nodes.find(node => node.id === selected)

  const legend = colorBy === 'stage'
    ? (['reviewed', 'active', 'draft', 'needs_review', 'deprecated'] as const).map(key => ({ key, color: STAGE_COLORS[key] ?? '', label: t(`graph.stage.${key}`), count: graph.nodes.filter(node => stageKey(node) === key).length })).filter(item => item.count > 0)
    : [...typeColors.entries()].map(([type, color]) => ({ key: type, color, label: type === '' ? t('graph.untyped') : type, count: graph.nodes.filter(node => node.kind === 'page' && (node.type ?? '') === type).length }))

  const chip = (on: boolean): CSSProperties => ({
    font: 'inherit', fontSize: 11, padding: '3px 8px', borderRadius: 6, cursor: 'pointer',
    border: `0.5px solid ${on ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l3)'}`,
    background: on ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent', color: on ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
  })

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '8px 10px' }}>
        <input
          type="search"
          value={query}
          placeholder={t('graph.search')}
          aria-label={t('graph.search')}
          onChange={(event) => { setQuery(event.target.value) }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || matches === undefined) return
            const first = [...matches][0]
            if (first !== undefined) { setSelected(first); canvasApi.current?.center(first) }
          }}
          style={{ flex: '1 1 120px', minWidth: 90, font: 'inherit', fontSize: 12, padding: '3px 8px', borderRadius: 6, border: '0.5px solid var(--dsw-alias-border-l3)', background: 'transparent', color: 'inherit' }}
        />
        <button type="button" style={chip(colorBy === 'stage')} onClick={() => { setColorBy('stage') }}>{t('graph.colorStage')}</button>
        <button type="button" style={chip(colorBy === 'type')} onClick={() => { setColorBy('type') }}>{t('graph.colorType')}</button>
        <button type="button" style={chip(showSources)} title={t('graph.sourcesHint')} onClick={() => { setShowSources(value => !value) }}>{t('graph.sources')}</button>
        <button type="button" style={chip(twoHop)} title={t('graph.twoHopHint')} onClick={() => { setTwoHop(value => !value) }}>{t('graph.twoHop')}</button>
        <button type="button" style={chip(false)} onClick={() => { canvasApi.current?.fit() }}>{t('graph.fit')}</button>
        <button type="button" style={chip(false)} onClick={onRefresh}>{t('graph.refresh')}</button>
      </div>
      <div style={{ padding: '0 10px 4px', ...st('muted'), fontSize: 11 }}>
        {name} · {t('graph.counts', { pages: pageCount, links: linkCount })}
        {graph.truncated ? ` · ${t('graph.truncated', { count: pageCount })}` : ''}
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 160 }}>
        <GraphCanvas
          nodes={shown.nodes}
          edges={shown.edges}
          colorOf={colorOf}
          lit={lit}
          matches={matches}
          selected={selected}
          openPages={openPages}
          running={visible}
          apiRef={canvasApi}
          onHover={setHovered}
          onSelect={setSelected}
          onOpen={(node) => { if (node.kind === 'page') onOpenPage(node.id); else if (node.kind === 'source') onOpenSource(node) }}
        />
        {selectedNode !== undefined && (
          <div style={{ position: 'absolute', left: 8, right: 8, bottom: 8, padding: '8px 10px', borderRadius: 8, border: '0.5px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-bg-base)', boxShadow: '0 4px 16px rgb(0 0 0 / 0.12)', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 8, height: 8, borderRadius: 4, flex: 'none', background: colorOf(selectedNode) }} />
              <strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedNode.title}</strong>
              <button type="button" aria-label={t('graph.clear')} title={t('graph.clear')} style={{ ...chip(false), padding: '0 6px' }} onClick={() => { setSelected(undefined) }}>×</button>
            </div>
            <span style={{ ...st('muted'), fontSize: 11, wordBreak: 'break-all' }}>
              {selectedNode.kind === 'source' ? selectedNode.resource ?? selectedNode.id : selectedNode.id}
              {selectedNode.type === undefined ? '' : ` · ${selectedNode.type}`}
              {selectedNode.kind === 'page' ? ` · ${t(`graph.stage.${stageKey(selectedNode)}` as OkfKey)}` : ''}
              {' · '}{t('graph.degree', { out: shown.edges.filter(edge => edge.from === selectedNode.id).length, in: shown.edges.filter(edge => edge.to === selectedNode.id).length })}
            </span>
            {selectedNode.kind === 'missing' && <span style={st('secondary')}>{t('graph.missingHint')}</span>}
            {selectedNode.description !== undefined && <span style={{ ...st('secondary'), display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{selectedNode.description}</span>}
            <div style={{ display: 'flex', gap: 6 }}>
              {selectedNode.kind === 'page' && <Button variant="primary" onClick={() => { onOpenPage(selectedNode.id) }}>{t('graph.open')}</Button>}
              {selectedNode.kind === 'source' && selectedNode.id.startsWith('url:') && <Button onClick={() => { onOpenSource(selectedNode) }}>{t('graph.openLink')}</Button>}
              {selectedNode.kind === 'source' && !selectedNode.id.startsWith('url:') && !selectedNode.id.startsWith('file:') && <Button onClick={() => { onOpenSource(selectedNode) }}>{t('graph.openFile')}</Button>}
            </div>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', padding: '6px 10px 8px', fontSize: 11, color: 'var(--dsw-alias-label-secondary)', borderTop: '0.5px solid var(--dsw-alias-border-l3)' }}>
        {legend.map(item => (
          <span key={item.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: item.color }} />{item.label} {item.count}
          </span>
        ))}
        {graph.nodes.some(node => node.kind === 'missing') && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, border: '1px dashed #8a8f98', boxSizing: 'border-box' }} />{t('graph.missing')}
          </span>
        )}
        {showSources && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 7, height: 7, background: STAGE_COLORS.source }} />{t('graph.source')}
          </span>
        )}
        {openPages.size > 0 && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: 5, border: '2px solid var(--dsw-alias-brand-primary)', boxSizing: 'border-box' }} />{t('graph.openNow')}
          </span>
        )}
        <span style={{ flexBasis: '100%', color: 'var(--dsw-alias-label-tertiary)' }}>{t('graph.hint')}</span>
      </div>
    </>
  )
}

/**
 * The colouring a graph opens with: by status, unless every page shares one status and the pages have several types.
 * @param nodes - the graph's nodes.
 * @returns `stage` or `type`.
 */
export function initialColoring(nodes: readonly GraphNode[]): 'stage' | 'type' {
  const pages = nodes.filter(node => node.kind === 'page')
  const stages = new Set(pages.map(stageKey))
  const types = new Set(pages.map(node => node.type ?? ''))
  return stages.size <= 1 && types.size > 1 ? 'type' : 'stage'
}

/** Props of {@link GraphCanvas}. */
interface GraphCanvasProps {
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  readonly colorOf: (node: GraphNode) => string
  readonly lit: ReadonlySet<string> | undefined
  readonly matches: ReadonlySet<string> | undefined
  readonly selected: string | undefined
  readonly openPages: ReadonlySet<string>
  /** False while the tab is hidden: no animation frames. */
  readonly running: boolean
  readonly apiRef: MutableRefObject<{ fit: () => void, center: (id: string) => void } | null>
  readonly onHover: (id: string | undefined) => void
  readonly onSelect: (id: string | undefined) => void
  readonly onOpen: (node: GraphNode) => void
}

/**
 * The canvas: simulation, drawing and pointer handling.
 * @param props - what to draw and the callbacks.
 * @returns the canvas.
 */
function GraphCanvas({ nodes, edges, colorOf, lit, matches, selected, openPages, running, apiRef, onHover, onSelect, onOpen }: GraphCanvasProps): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const sim = useRef<{ nodes: SimNode[], byId: Map<string, number>, links: Array<readonly [number, number]>, alpha: number }>({ nodes: [], byId: new Map(), links: [], alpha: 1 })
  const view = useRef<View>({ x: 0, y: 0, scale: 1 })
  const size = useRef({ width: 0, height: 0 })
  const touched = useRef(false)
  const hoverRef = useRef<string | undefined>(undefined)
  const frame = useRef(0)
  const props = useRef({ colorOf, lit, matches, selected, openPages, edges })
  props.current = { colorOf, lit, matches, selected, openPages, edges }

  // (Re)build the simulation, keeping positions of nodes already placed.
  useEffect(() => {
    const before = new Map(sim.current.nodes.map(node => [node.node.id, node]))
    const degree = new Map<string, number>()
    for (const edge of edges) {
      degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1)
      degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1)
    }
    const spread = 40 * Math.sqrt(nodes.length + 1)
    const next = nodes.map((node): SimNode => {
      const old = before.get(node.id)
      const d = degree.get(node.id) ?? 0
      const radius = node.kind === 'source' ? 3.5 : Math.min(14, 3.5 + Math.sqrt(d) * 1.6)
      if (old !== undefined) return { ...old, node, degree: d, radius }
      const angle = seeded(node.id, 1) * Math.PI * 2
      const r = spread * Math.sqrt(seeded(node.id, 2))
      return { node, x: Math.cos(angle) * r, y: Math.sin(angle) * r, vx: 0, vy: 0, fixed: false, degree: d, radius }
    })
    const byId = new Map(next.map((node, index) => [node.node.id, index]))
    const links: Array<readonly [number, number]> = []
    for (const edge of edges) {
      const a = byId.get(edge.from)
      const b = byId.get(edge.to)
      if (a !== undefined && b !== undefined) links.push([a, b])
    }
    const added = next.length - [...byId.keys()].filter(id => before.has(id)).length
    sim.current = { nodes: next, byId, links, alpha: before.size === 0 ? 1 : Math.max(sim.current.alpha, added > 0 ? 0.6 : 0.25) }
    // A new graph lays out off screen first, so the first frame is already calm.
    if (before.size === 0) {
      for (let i = 0; i < 120 && sim.current.alpha > 0.02; i++) {
        tick(next, links, sim.current.alpha)
        sim.current.alpha *= 0.975
      }
      touched.current = false
    }
  }, [nodes, edges])

  const fit = useCallback(() => {
    const list = sim.current.nodes
    const { width, height } = size.current
    if (list.length === 0 || width === 0) return
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity
    for (const node of list) {
      minX = Math.min(minX, node.x); minY = Math.min(minY, node.y)
      maxX = Math.max(maxX, node.x); maxY = Math.max(maxY, node.y)
    }
    // Room for the labels: half a label beside the outermost nodes, one line under the lowest.
    const padX = 64
    const padY = 30
    const scale = Math.min(2, Math.max(0.05, Math.min((width - padX * 2) / Math.max(1, maxX - minX), (height - padY * 2 - 14) / Math.max(1, maxY - minY))))
    view.current = { scale, x: width / 2 - ((minX + maxX) / 2) * scale, y: (height - 14) / 2 - ((minY + maxY) / 2) * scale }
  }, [])

  const center = useCallback((id: string) => {
    const index = sim.current.byId.get(id)
    const node = index === undefined ? undefined : sim.current.nodes[index]
    if (node === undefined) return
    const { width, height } = size.current
    const scale = Math.max(view.current.scale, 1)
    view.current = { scale, x: width / 2 - node.x * scale, y: height / 2 - node.y * scale }
    touched.current = true
  }, [])

  useEffect(() => {
    apiRef.current = { fit: () => { fit(); touched.current = true }, center }
    return () => { apiRef.current = null }
  }, [apiRef, fit, center])

  // Size the canvas to its box, at the screen's pixel density.
  useEffect(() => {
    const canvas = canvasRef.current
    const box = canvas?.parentElement
    if (canvas === null || box === null || box === undefined) return undefined
    const measure = (): void => {
      const rect = box.getBoundingClientRect()
      const ratio = window.devicePixelRatio || 1
      size.current = { width: rect.width, height: rect.height }
      canvas.width = Math.max(1, Math.round(rect.width * ratio))
      canvas.height = Math.max(1, Math.round(rect.height * ratio))
      canvas.style.width = `${String(rect.width)}px`
      canvas.style.height = `${String(rect.height)}px`
      if (!touched.current) fit()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => { observer.disconnect() }
  }, [fit])

  // The draw loop: runs while visible; the simulation cools and then only redraws.
  useEffect(() => {
    if (!running) return undefined
    let alive = true
    const draw = (): void => {
      if (!alive) return
      const s = sim.current
      if (s.alpha > 0.01) {
        tick(s.nodes, s.links, s.alpha)
        s.alpha *= 0.985
        if (!touched.current) fit()
      }
      paint()
      frame.current = requestAnimationFrame(draw)
    }
    const paint = (): void => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (canvas === null || canvas === undefined || ctx === null || ctx === undefined) return
      const ratio = window.devicePixelRatio || 1
      const { x, y, scale } = view.current
      const { colorOf: color, lit: on, matches: found, selected: chosen, openPages: opened, edges: lines } = props.current
      const ink = getComputedStyle(canvas).color || '#888'
      const brand = getComputedStyle(canvas).getPropertyValue('--dsw-alias-brand-primary').trim() || '#3b82f6'
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.clearRect(0, 0, size.current.width, size.current.height)
      ctx.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * x, ratio * y)
      const dim = (id: string): boolean => (on !== undefined && !on.has(id)) || (found !== undefined && !found.has(id))
      // Edges.
      for (const edge of lines) {
        const ai = s().byId.get(edge.from)
        const bi = s().byId.get(edge.to)
        const a = ai === undefined ? undefined : s().nodes[ai]
        const b = bi === undefined ? undefined : s().nodes[bi]
        if (a === undefined || b === undefined) continue
        const faded = dim(edge.from) || dim(edge.to)
        const strong = on !== undefined && !faded
        ctx.globalAlpha = faded ? 0.06 : strong ? 0.75 : 0.28
        ctx.strokeStyle = edge.kind === 'supersedes' ? STAGE_COLORS.needs_review ?? ink : edge.kind === 'source' ? STAGE_COLORS.source ?? ink : ink
        ctx.lineWidth = (strong ? 1.4 : 0.8) / scale
        ctx.setLineDash(edge.kind === 'supersedes' ? [5 / scale, 3 / scale] : edge.kind === 'source' ? [1.5 / scale, 2.5 / scale] : [])
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
        // A small arrowhead when zoomed in enough to see it.
        if (scale > 0.7 && !faded) {
          const dx = b.x - a.x
          const dy = b.y - a.y
          const d = Math.hypot(dx, dy)
          if (d > b.radius + 6) {
            const ux = dx / d; const uy = dy / d
            const tipX = b.x - ux * (b.radius + 1.5); const tipY = b.y - uy * (b.radius + 1.5)
            const head = 5 / Math.max(scale, 1)
            ctx.setLineDash([])
            ctx.beginPath()
            ctx.moveTo(tipX, tipY)
            ctx.lineTo(tipX - ux * head - uy * head * 0.6, tipY - uy * head + ux * head * 0.6)
            ctx.lineTo(tipX - ux * head + uy * head * 0.6, tipY - uy * head - ux * head * 0.6)
            ctx.closePath()
            ctx.fillStyle = ctx.strokeStyle
            ctx.fill()
          }
        }
      }
      ctx.setLineDash([])
      // Nodes.
      const few = s().nodes.length <= 12
      for (const node of s().nodes) {
        const id = node.node.id
        const faded = dim(id)
        ctx.globalAlpha = faded ? 0.15 : 1
        const fill = color(node.node)
        ctx.beginPath()
        if (node.node.kind === 'source') {
          ctx.rect(node.x - node.radius, node.y - node.radius, node.radius * 2, node.radius * 2)
          ctx.fillStyle = fill
          ctx.fill()
        } else if (node.node.kind === 'missing') {
          ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2)
          ctx.setLineDash([2 / scale, 2 / scale])
          ctx.strokeStyle = fill
          ctx.lineWidth = 1.2 / scale
          ctx.stroke()
          ctx.setLineDash([])
        } else {
          ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2)
          ctx.fillStyle = fill
          ctx.fill()
        }
        if (opened.has(id) || id === chosen) {
          ctx.beginPath()
          ctx.arc(node.x, node.y, node.radius + 3 / scale, 0, Math.PI * 2)
          ctx.strokeStyle = id === chosen ? ink : brand
          ctx.lineWidth = 2 / scale
          ctx.stroke()
        }
      }
      // Labels, in screen space: every page is named by default; where two would
      // overlap, the more important one wins (focus, hover, search hits, then the
      // most linked). Zoomed far out only the focused ones keep their names.
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.font = '11px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.fillStyle = ink
      const hovered = hoverRef.current
      const rank = (node: SimNode): number => {
        const id = node.node.id
        if (id === chosen) return 1e9
        if (id === hovered) return 1e8
        if (on?.has(id) === true || found?.has(id) === true) return 1e6 + node.degree
        return node.degree
      }
      const placed: Array<[number, number, number, number]> = []
      for (const node of [...s().nodes].sort((a, b) => rank(b) - rank(a))) {
        const id = node.node.id
        if (dim(id)) continue
        const important = id === chosen || id === hovered || on?.has(id) === true || found?.has(id) === true
        if (!few && !important && scale < 0.45) continue
        const label = node.node.title.length > 24 ? `${node.node.title.slice(0, 23)}…` : node.node.title
        const width = ctx.measureText(label).width
        const cx = node.x * scale + x
        const top = (node.y + node.radius) * scale + y + 2
        const box: [number, number, number, number] = [cx - width / 2 - 2, top - 1, cx + width / 2 + 2, top + 13]
        if (!important && placed.some(([l, t, r, b]) => box[0] < r && box[2] > l && box[1] < b && box[3] > t)) continue
        placed.push(box)
        ctx.globalAlpha = important ? 1 : 0.85
        ctx.fillText(label, cx, top)
      }
      ctx.globalAlpha = 1
    }
    const s = (): typeof sim.current => sim.current
    frame.current = requestAnimationFrame(draw)
    return () => { alive = false; cancelAnimationFrame(frame.current) }
  }, [running, fit])

  // Pointer: drag a node, pan the background, click to select, double-click to open, wheel to zoom.
  const lastClick = useRef<{ id: string, at: number } | undefined>(undefined)
  const drag = useRef<{ kind: 'node' | 'pan', index?: number, startX: number, startY: number, moved: boolean, viewX: number, viewY: number } | null>(null)
  const toWorld = (clientX: number, clientY: number): { x: number, y: number } => {
    const rect = canvasRef.current?.getBoundingClientRect()
    const { x, y, scale } = view.current
    return { x: (clientX - (rect?.left ?? 0) - x) / scale, y: (clientY - (rect?.top ?? 0) - y) / scale }
  }
  const hit = (clientX: number, clientY: number): number | undefined => {
    const point = toWorld(clientX, clientY)
    const slop = 4 / view.current.scale
    let best: number | undefined
    let bestD = Infinity
    sim.current.nodes.forEach((node, index) => {
      const d = Math.hypot(node.x - point.x, node.y - point.y)
      if (d <= node.radius + slop && d < bestD) { best = index; bestD = d }
    })
    return best
  }

  return (
    <canvas
      ref={canvasRef}
      data-okf-graph=""
      style={{ position: 'absolute', inset: 0, display: 'block', cursor: 'grab', touchAction: 'none', color: 'var(--dsw-alias-label-secondary)' }}
      onPointerDown={(event) => {
        const index = hit(event.clientX, event.clientY)
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { kind: index === undefined ? 'pan' : 'node', ...index === undefined ? {} : { index }, startX: event.clientX, startY: event.clientY, moved: false, viewX: view.current.x, viewY: view.current.y }
      }}
      onPointerMove={(event) => {
        const current = drag.current
        if (current === null) {
          const index = hit(event.clientX, event.clientY)
          const id = index === undefined ? undefined : sim.current.nodes[index]?.node.id
          if (id !== hoverRef.current) {
            hoverRef.current = id
            onHover(id)
            event.currentTarget.style.cursor = id === undefined ? 'grab' : 'pointer'
            event.currentTarget.title = id === undefined ? '' : sim.current.nodes[index ?? -1]?.node.title ?? ''
          }
          return
        }
        if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 3) current.moved = true
        if (!current.moved) return
        touched.current = true
        if (current.kind === 'pan') {
          view.current = { ...view.current, x: current.viewX + event.clientX - current.startX, y: current.viewY + event.clientY - current.startY }
        } else if (current.index !== undefined) {
          const node = sim.current.nodes[current.index]
          if (node !== undefined) {
            const point = toWorld(event.clientX, event.clientY)
            node.x = point.x; node.y = point.y; node.fixed = true
            sim.current.alpha = Math.max(sim.current.alpha, 0.3)
          }
        }
      }}
      onPointerUp={() => {
        const current = drag.current
        drag.current = null
        if (current === null || current.moved) return
        const node = current.index === undefined ? undefined : sim.current.nodes[current.index]
        // A second press on the same node soon after is a double-click: open it.
        const now = Date.now()
        const last = lastClick.current
        lastClick.current = node === undefined ? undefined : { id: node.node.id, at: now }
        if (node !== undefined && last !== undefined && last.id === node.node.id && now - last.at < 450) {
          lastClick.current = undefined
          onOpen(node.node)
          return
        }
        onSelect(node?.node.id)
      }}
      onPointerCancel={() => { drag.current = null }}
      onWheel={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const { x, y, scale } = view.current
        const next = Math.min(6, Math.max(0.05, scale * Math.exp(-event.deltaY * 0.0015)))
        const px = event.clientX - rect.left
        const py = event.clientY - rect.top
        view.current = { scale: next, x: px - ((px - x) / scale) * next, y: py - ((py - y) / scale) * next }
        touched.current = true
      }}
    />
  )
}

/**
 * The guide card's glyph: three linked nodes.
 * @param props - the size the guide asks for.
 * @returns the icon.
 */
export function GraphGlyph({ size = 16, className }: { readonly size?: number | string, readonly className?: string }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M4.5 11.5 7.6 4.6M5 12h6.2M8.6 4.4l3 7" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="8" cy="3.6" r="2" fill="currentColor" />
      <circle cx="3.6" cy="12" r="2" fill="currentColor" />
      <circle cx="12.4" cy="12" r="2" fill="currentColor" />
    </svg>
  )
}
