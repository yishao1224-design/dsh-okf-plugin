/**
 * The Team Wiki page: a sidebar entry (`sidebar.panellist`) that shows a
 * `main` panel with one table of the team wiki repository's projects (reviewed
 * pages, code, pull request) and, per project, a page with what to do next, its
 * pages, pull requests and settings. New project wiki and Edit wiki each open a
 * session in the project's own maintenance workspace. The Local library tab is
 * the plugin's existing library.
 *
 * Two helpers ride along in a maintenance session: a header button that opens
 * the Open pull request dialog, and that dialog itself (in `shell.overlay`).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { PanelIconProps, Translate } from '../types/contract.ts'
import type { LibraryEntry, MaintainAnswer, MaintainRecord, OpenPrAnswer, ProjectWiki, PullView, ReposAnswer, ReviewAnswer, SyncedRepo, TeamStatus, WikiPage } from '../types/okf.ts'
import { BookIcon, Button, useOkf } from './components.tsx'
import type { ButtonProps, OkfInjected } from './components.tsx'
import type { OkfKey } from './locales.ts'
import type { AgentAsker, OkfState, OkfStore, OpenOutcome } from './store.ts'
import { st, sx } from './styles.ts'
import { CODE_TONE, codeStanding, needsAttention, needsReview, projectRows, PULL_TONE, pullStanding, reposOf, worstCode, worstPull } from './team-status.ts'
import type { CodeStanding, ProjectRow, PullStanding, Tone } from './team-status.ts'
import { repoLabel, webUrl } from '../shared/gitweb.ts'

/** How often an open workspace pull request is checked for a merge. */
const PR_POLL_MS = 3 * 60_000
/** How often a finished round's session looks for edits made since its pull request. */
const LEFTOVER_POLL_MS = 30_000
/** While the dialog waits for the agent's summary: how often it looks, and for how long. */
const DRAFT_POLL_MS = 3_000
const DRAFT_WAIT_MS = 10 * 60_000

type T = Translate<OkfKey>

/**
 * The sidebar glyph.
 * @param props - the size the sidebar asks for.
 * @returns the icon.
 */
export function TeamWikiIcon({ size }: PanelIconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 3.5h4a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 0-1.5-1.5h-4zM13.5 3.5h-4A1.5 1.5 0 0 0 8 5v8a1.5 1.5 0 0 1 1.5-1.5h4z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  )
}

/** Props of {@link TeamWikiPage}. */
export type TeamWikiPageProps = OkfInjected & { readonly t: T }

/** Which project the page last showed, so coming back from a session lands there again. */
const lastProject = new WeakMap<OkfStore, string>()

/**
 * The page: the project table, or one project.
 * @param props - store and translate seat.
 * @returns the page.
 */
export function TeamWikiPage({ store, t }: TeamWikiPageProps): ReactNode {
  const state = useOkf(store)
  const team = state.team
  const [tab, setTab] = useState<'wikis' | 'bundles'>('wikis')
  const [project, setProject] = useState<string | undefined>(() => lastProject.get(store))
  const [creating, setCreating] = useState(false)
  const [changingRepo, setChangingRepo] = useState(false)
  const [resetting, setResetting] = useState(false)
  useEffect(() => {
    if (team.status.status === 'idle') void store.loadTeam()
  }, [store, team.status.status])
  const data = team.status.data
  useEffect(() => {
    if (data?.team !== undefined && team.pulls.status === 'idle') void store.loadPulls()
  }, [store, data?.team, team.pulls.status])
  // While a maintenance round is active, notice when it merges: on coming
  // back to the window (e.g. from merging on GitHub) and every few minutes.
  const waiting = (data?.maintains.length ?? 0) > 0
  useEffect(() => {
    if (!waiting) return
    const check = (force = false): void => { if (store.getSnapshot().team.pulls.status !== 'loading') void store.loadPulls(force) }
    const onFocus = (): void => { check(true) }
    const onTick = (): void => { check(false) }
    window.addEventListener('focus', onFocus)
    const timer = window.setInterval(onTick, PR_POLL_MS)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.clearInterval(timer)
    }
  }, [store, waiting])
  const open = (folder: string | undefined): void => {
    if (folder === undefined) lastProject.delete(store)
    else lastProject.set(store, folder)
    setProject(folder)
  }

  if (data === undefined) {
    return (
      <div style={st('twPage')}>
        <PageHeader t={t} />
        {team.status.status === 'failed'
          ? <div style={st('twForm')}><div style={st('error')}>{team.status.error}</div><div><Button onClick={() => { void store.loadTeam() }}>{t('action.retry')}</Button></div></div>
          : <div style={st('empty')}>{t('team.loading')}</div>}
      </div>
    )
  }
  if (data.team === undefined || changingRepo) {
    return (
      <div style={st('twPage')}>
        <PageHeader t={t} />
        {team.notice !== undefined && <Notice store={store} notice={team.notice} t={t} />}
        <ConnectForm store={store} t={t} current={data.team} onDone={() => { open(undefined); setChangingRepo(false) }} onCancel={data.team === undefined ? undefined : () => { setChangingRepo(false) }} />
      </div>
    )
  }
  const rows = projectRows(data, team.pulls.data?.pulls)
  const row = rows.find(candidate => candidate.folder === project)
  const notices = (
    <>
      {team.notice !== undefined && <Notice store={store} notice={team.notice} t={t} />}
      {team.status.status === 'failed' && <div style={{ ...st('twNotice'), ...st('error'), margin: '12px 32px 0' }}>{team.status.error}</div>}
      {!data.hasToken && data.team.provider === 'github' && <div style={st('twHint')}>{t('team.noToken')}</div>}
      {!data.hasToken && data.team.provider === 'azure-devops' && <div style={st('twHint')}>{t('team.noTokenAzure')}</div>}
    </>
  )
  if (row !== undefined) {
    return (
      <div style={st('twPage')}>
        <ProjectPage key={row.folder} store={store} state={state} data={data} row={row} rows={rows} notices={notices} onOpen={open} t={t} />
      </div>
    )
  }
  const busy = team.status.status === 'loading' || team.pulls.status === 'loading'
  const web = webUrl(data.team.url)
  return (
    <div style={st('twPage')}>
      <PageHeader t={t}>
        <Menu label={<span style={st('twEllipsis')}>{data.team.name.replace(/^[^/]+\//, '')}</span>} title={data.team.url}>
          {close => (
            <>
              <div style={st('twMenuNote')}>{data.refreshedAt === undefined ? data.baseBranch : t('team.repoRead', { branch: data.baseBranch ?? 'main', at: new Date(data.refreshedAt).toLocaleString() })}</div>
              {/^https?:\/\//.test(web) && <a style={st('twMenuItem')} href={web} target="_blank" rel="noreferrer" onClick={close}>{t('team.openRepo')}</a>}
              <MenuItem onClick={() => { close(); setChangingRepo(true) }}>{t('team.changeRepo')}</MenuItem>
              {data.allowDiscard === true && <MenuItem danger title={t('team.resetHint')} onClick={() => { close(); setResetting(true) }}>{t('team.reset')}</MenuItem>}
            </>
          )}
        </Menu>
        <Action quiet disabled={busy} onClick={() => { void store.refreshTeam() }}><RefreshIcon />{busy ? t('team.refreshing') : t('team.refresh')}</Action>
        {data.empty !== true && <Action variant="primary" onClick={() => { setCreating(true) }}>{t('team.new')}</Action>}
      </PageHeader>
      <Tabs items={[{ id: 'wikis', label: t('team.tabWikis') }, { id: 'bundles', label: t('team.tabBundles') }]} current={tab} onPick={setTab} />
      <div style={st('twScroll')}>
        {notices}
        {resetting && <ResetControl store={store} data={data} t={t} onClose={() => { setResetting(false) }} />}
        {tab === 'wikis'
          ? <ProjectsTab store={store} state={state} data={data} rows={rows} t={t} onOpen={open} onCreate={() => { setCreating(true) }} />
          : <BundlesTab store={store} entries={state.library.entries} t={t} />}
      </div>
      {creating && <NewWikiDialog store={store} data={data} t={t} onClose={() => { setCreating(false) }} />}
    </div>
  )
}

/**
 * The page header of the project table.
 * @param props - header actions.
 * @returns the header.
 */
function PageHeader({ t, children }: { readonly t: T, readonly children?: ReactNode }): ReactNode {
  return (
    <div style={st('twHeader')}>
      <h1 style={st('twTitle')}>{t('team.title')}</h1>
      <span style={st('twSpacer')} />
      {children}
    </div>
  )
}

/**
 * A button at the page's size. `quiet` has no border.
 * @param props - as {@link Button}.
 * @returns the button.
 */
function Action({ quiet = false, style, ...rest }: ButtonProps & { readonly quiet?: boolean }): ReactNode {
  return <Button {...rest} style={{ ...sx('twAction', quiet && 'twActionQuiet'), ...style }} />
}

/**
 * A status dot. The words beside it say the same, so it is hidden from screen readers.
 * @param props - its tone.
 * @returns the dot.
 */
function Dot({ tone }: { readonly tone: Tone }): ReactNode {
  return <span aria-hidden="true" style={{ ...st('twDot'), background: TONE_COLOR[tone] }} />
}

const TONE_COLOR: Readonly<Record<Tone, string>> = {
  ok: 'var(--dsw-alias-state-success-primary)',
  warn: 'var(--dsw-alias-state-warn-primary)',
  error: 'var(--dsw-alias-state-error-primary)',
  idle: 'var(--dsw-alias-label-tertiary)',
}

/**
 * A dot and its words.
 * @param props - tone, text, tooltip.
 * @returns the status.
 */
function Status({ tone, title, children }: { readonly tone: Tone, readonly title?: string | undefined, readonly children: ReactNode }): ReactNode {
  return <span style={st('twStatus')} title={title}><Dot tone={tone} /><span>{children}</span></span>
}

/**
 * How many pages are reviewed, as a bar.
 * @param props - the counts.
 * @returns the bar.
 */
function ReviewBar({ reviewed, pages, width }: { readonly reviewed: number, readonly pages: number, readonly width: number | string }): ReactNode {
  return <span aria-hidden="true" style={{ ...st('twBar'), width }}><span style={{ ...st('twBarFill'), width: pages === 0 ? 0 : `${String(Math.round(reviewed / pages * 100))}%` }} /></span>
}

/** @returns the refresh glyph. */
function RefreshIcon(): ReactNode {
  return <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.7-4M13.5 1.5V4.5H10.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

/** @returns the chevron of a menu button. */
function Chevron(): ReactNode {
  return <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ flex: 'none' }}><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
}

/**
 * A button that opens a small menu; Escape or a click elsewhere closes it.
 * @param props - the button's label and style, the items.
 * @returns the button and its menu.
 */
function Menu({ label, title, buttonStyle, align = 'right', children }: { readonly label: ReactNode, readonly title?: string | undefined, readonly buttonStyle?: CSSProperties | undefined, readonly align?: 'left' | 'right', readonly children: (close: () => void) => ReactNode }): ReactNode {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event: PointerEvent): void => { if (box.current?.contains(event.target as Node) !== true) setOpen(false) }
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div ref={box} style={{ position: 'relative', minWidth: 0 }}>
      <button type="button" aria-expanded={open} title={title} style={{ ...sx('button', 'twAction', 'twActionQuiet'), maxWidth: '100%', ...buttonStyle }} onClick={() => { setOpen(!open) }}>{label}<Chevron /></button>
      {open && <div style={{ ...st('twMenu'), [align]: 0 }}>{children(() => { setOpen(false) })}</div>}
    </div>
  )
}

/**
 * One choice of a {@link Menu}.
 * @param props - label, click.
 * @returns the item.
 */
function MenuItem({ onClick, children, danger = false, title }: { readonly onClick: () => void, readonly children: ReactNode, readonly danger?: boolean, readonly title?: string | undefined }): ReactNode {
  const [hover, setHover] = useState(false)
  return <button type="button" title={title} style={{ ...st('twMenuItem'), ...hover ? { background: 'var(--dsw-alias-interactive-bg-hover)' } : {}, ...danger ? st('buttonDanger') : {} }} onPointerEnter={() => { setHover(true) }} onPointerLeave={() => { setHover(false) }} onClick={onClick}>{children}</button>
}

/**
 * One row of tabs.
 * @param props - the tabs, the current one.
 * @returns the row.
 */
function Tabs<Id extends string>({ items, current, onPick }: { readonly items: readonly { readonly id: Id, readonly label: string }[], readonly current: Id, readonly onPick: (id: Id) => void }): ReactNode {
  return (
    <div style={st('twTabs')} role="tablist">
      {items.map(item => <button key={item.id} type="button" role="tab" aria-selected={item.id === current} style={sx('twTab', item.id === current && 'twTabActive')} onClick={() => { onPick(item.id) }}>{item.label}</button>)}
    </div>
  )
}

/**
 * A pair of filters, one of them on.
 * @param props - the filters, the current one.
 * @returns the buttons.
 */
function Filters<Id extends string>({ items, current, onPick }: { readonly items: readonly { readonly id: Id, readonly label: string }[], readonly current: Id, readonly onPick: (id: Id) => void }): ReactNode {
  return items.map(item => (
    <button key={item.id} type="button" aria-pressed={item.id === current} style={{ ...sx('button', 'twAction'), ...item.id === current ? { background: 'var(--dsw-alias-interactive-bg-active)' } : {} }} onClick={() => { onPick(item.id) }}>{item.label}</button>
  ))
}

/**
 * A name that opens something.
 * @param props - the name, click.
 * @returns the button.
 */
function NameButton({ onClick, children, title, style }: { readonly onClick: () => void, readonly children: ReactNode, readonly title?: string | undefined, readonly style?: CSSProperties }): ReactNode {
  const [hover, setHover] = useState(false)
  return <button type="button" title={title} style={{ ...st('twName'), ...style, ...hover ? { textDecoration: 'underline' } : {} }} onPointerEnter={() => { setHover(true) }} onPointerLeave={() => { setHover(false) }} onClick={onClick}>{children}</button>
}

/**
 * Whether an element is narrower than a width: the page's column shrinks with DSH's sidebars, not with the window.
 * @param limit - the width in px.
 * @returns a ref for the element, and the answer.
 */
function useNarrow(limit: number): [RefObject<HTMLDivElement>, boolean] {
  const box = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (box.current === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver((entries) => { setNarrow((entries[0]?.contentRect.width ?? limit) < limit) })
    observer.observe(box.current)
    return () => { observer.disconnect() }
  }, [limit])
  return [box, narrow]
}

/**
 * Connect (or change) the team wiki repository.
 * @param props - store, the current repository, callbacks.
 * @returns the form.
 */
function ConnectForm({ store, t, current, onDone, onCancel }: { readonly store: OkfStore, readonly t: T, readonly current: TeamStatus['team'], readonly onDone: () => void, readonly onCancel: (() => void) | undefined }): ReactNode {
  const [url, setUrl] = useState(current?.url ?? '')
  const [ref, setRef] = useState(current?.ref ?? '')
  const [root, setRoot] = useState(current?.root ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const submit = (): void => {
    setBusy(true)
    setError(undefined)
    store.connectTeam({ url: url.trim(), ...ref.trim() === '' ? {} : { ref: ref.trim() }, root: root.trim() }).then(() => {
      setBusy(false)
      onDone()
    }, (failure: unknown) => {
      setBusy(false)
      setError((failure as Error).message)
    })
  }
  return (
    <form style={st('twForm')} onSubmit={(event) => { event.preventDefault(); submit() }}>
      <h2 style={{ ...st('twDetailName'), fontSize: 16 }}>{t('team.connectTitle')}</h2>
      <p style={st('note')}>{t('team.connectHint')}</p>
      <label style={st('label')} htmlFor="okf-team-url">{t('add.url')}</label>
      <input id="okf-team-url" style={st('input')} value={url} placeholder="https://github.com/acme/team-wiki" onChange={(event) => { setUrl(event.target.value) }} />
      <label style={st('label')} htmlFor="okf-team-ref">{t('team.branch')}</label>
      <input id="okf-team-ref" style={st('input')} value={ref} placeholder="main" onChange={(event) => { setRef(event.target.value) }} />
      <label style={st('label')} htmlFor="okf-team-root">{t('team.root')}</label>
      <input id="okf-team-root" style={st('input')} value={root} placeholder={t('team.rootPlaceholder')} onChange={(event) => { setRoot(event.target.value) }} />
      <p style={st('note')}>{t('add.auth')}</p>
      {error !== undefined && <div style={st('error')}>{error}</div>}
      <div style={{ ...st('row'), marginTop: 10 }}>
        <Button type="submit" variant="primary" disabled={busy || url.trim() === ''}>{busy ? t('team.connecting') : t('team.connect')}</Button>
        {onCancel !== undefined && <Button onClick={onCancel}>{t('add.cancel')}</Button>}
      </div>
    </form>
  )
}

/**
 * The Project wikis tab: every project in one table.
 * @param props - store, state, status, the rows, callbacks.
 * @returns the tab.
 */
function ProjectsTab({ store, state, data, rows, t, onOpen, onCreate }: { readonly store: OkfStore, readonly state: OkfState, readonly data: TeamStatus, readonly rows: readonly ProjectRow[], readonly t: T, readonly onOpen: (folder: string) => void, readonly onCreate: () => void }): ReactNode {
  const [filter, setFilter] = useState<'all' | 'attention'>('all')
  const [query, setQuery] = useState('')
  const [box, narrow] = useNarrow(700)
  if (data.empty === true) return <EmptyHub store={store} data={data} t={t} />
  if (rows.length === 0) {
    return (
      <div style={st('empty')}>
        <p>{t('team.noWikis', { root: data.team?.root || '/' })}</p>
        <Action variant="primary" onClick={onCreate}>{t('team.new')}</Action>
      </div>
    )
  }
  const attention = rows.filter(needsAttention)
  const needle = query.trim().toLowerCase()
  const shown = (filter === 'all' ? rows : attention).filter(row => `${row.name} ${row.folder} ${row.kind === 'wiki' ? `${row.wiki.owner ?? ''} ${row.wiki.summary ?? ''}` : ''}`.toLowerCase().includes(needle))
  const pulls = state.team.pulls
  return (
    <div ref={box} style={st('twContent')}>
      <div style={{ ...st('twToolbar'), marginBottom: 20 }}>
        <Filters items={[{ id: 'all', label: t('team.filterAll', { count: rows.length }) }, { id: 'attention', label: t('team.filterAttention', { count: attention.length }) }]} current={filter} onPick={setFilter} />
        <input type="search" style={st('twSearch')} value={query} placeholder={t('team.findProject')} aria-label={t('team.findProject')} onChange={(event) => { setQuery(event.target.value) }} />
      </div>
      <PullsProblem pulls={pulls} t={t} />
      <table style={st('twTable')}>
        <thead>
          <tr>
            <th scope="col" style={{ ...st('twHeadCell'), width: narrow ? '31%' : '42%' }}>{t('team.colProject')}</th>
            <th scope="col" style={{ ...st('twHeadCell'), width: narrow ? '20%' : '19%' }}>{t('team.statReviewed')}</th>
            <th scope="col" style={{ ...st('twHeadCell'), width: narrow ? '22%' : '17%' }}>{t('team.colCode')}</th>
            <th scope="col" style={{ ...st('twHeadCell'), width: narrow ? '27%' : '22%' }}>{t('team.colPull')}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(row => <ProjectTableRow key={row.folder} row={row} narrow={narrow} known={pulls.data !== undefined && pulls.data.note === undefined} t={t} onOpen={() => { onOpen(row.folder) }} />)}
        </tbody>
      </table>
      {shown.length === 0 && <div style={st('empty')}>{needle === '' ? t('team.noAttention') : t('team.noMatch')}</div>}
    </div>
  )
}

/**
 * One project in the table.
 * @param props - the project, whether the pull requests could be read.
 * @returns the row.
 */
function ProjectTableRow({ row, narrow, known, t, onOpen }: { readonly row: ProjectRow, readonly narrow: boolean, readonly known: boolean, readonly t: T, readonly onOpen: () => void }): ReactNode {
  const wiki = row.kind === 'wiki' ? row.wiki : undefined
  const about = wiki === undefined ? row.folder : [wiki.summary, wiki.owner].filter(Boolean).join(' · ') || `${wiki.folder}/`
  const code = wiki === undefined ? undefined : worstCode(wiki)
  const pull = worstPull(row.pulls)
  return (
    <tr>
      <th scope="row" style={st('twCell')}>
        <NameButton onClick={onOpen}>{row.name}</NameButton>
        {!narrow && <div style={{ ...st('secondary'), ...st('twEllipsis') }} title={about}>{about}</div>}
      </th>
      <td style={st('twCell')}>
        {wiki === undefined
          ? <span style={st('secondary')}>{t('team.pendingWiki')}</span>
          : wiki.missing === true
            ? <Status tone="warn" title={t('team.missing')}>{t('team.missingShort')}</Status>
            : <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px' }}><span>{t('team.reviewedOf', { reviewed: wiki.stats.reviewed, pages: wiki.stats.pages })}</span><ReviewBar reviewed={wiki.stats.reviewed} pages={wiki.stats.pages} width={72} /></span>}
      </td>
      <td style={st('twCell')}>{wiki === undefined || code === undefined ? <span style={st('secondary')}>{wiki === undefined ? '–' : t('team.codeNone')}</span> : <Status tone={CODE_TONE[code]} title={codeTitle(wiki, t)}>{t(CODE_TEXT[code])}</Status>}</td>
      <td style={st('twCell')}>
        {pull !== undefined
          ? <Status tone={PULL_TONE[pullStanding(pull)]} title={pull.title}>{t(PULL_SHORT[pullStanding(pull)], { number: pull.number })}{row.pulls.length > 1 ? ` +${String(row.pulls.length - 1)}` : ''}</Status>
          : row.record?.pr !== undefined
            ? <Status tone="idle">{t('team.prNumber', { number: row.record.pr.number })}</Status>
            : row.kind === 'pending'
              ? <Status tone="warn">{t('team.pendingNoPr')}</Status>
              : <Status tone="idle">{known ? t('team.pullNone') : t('team.pullUnknown')}</Status>}
      </td>
    </tr>
  )
}

const CODE_TEXT: Readonly<Record<CodeStanding, OkfKey>> = { same: 'team.codeSame', changed: 'team.codeUpdated', unread: 'team.repoUnread', unknown: 'team.codeUnknown', pending: 'team.repoPending' }
const PULL_SHORT: Readonly<Record<PullStanding, OkfKey>> = { failed: 'team.pullFailedShort', person: 'team.pullPersonShort', auto: 'team.pullAutoShort' }

/**
 * Why the pull requests are missing or incomplete, if they are.
 * @param props - the host's answer.
 * @returns the line, or nothing.
 */
function PullsProblem({ pulls, t }: { readonly pulls: OkfState['team']['pulls'], readonly t: T }): ReactNode {
  const note = pulls.data?.note
  if (pulls.status === 'failed') return <div style={{ ...st('error'), margin: '0 0 16px' }}>{pulls.error}</div>
  if (note === 'not-github') return <div style={{ ...st('secondary'), marginBottom: 16 }}>{t('team.pullsNotGithub')}</div>
  if (note?.startsWith('fetch-failed') === true) return <div style={{ ...st('secondary'), marginBottom: 16 }}>{t('team.pullsFetchFailed')}</div>
  return null
}

/**
 * The page's notice line.
 * @param props - store, the notice.
 * @returns the line.
 */
function Notice({ store, notice, t }: { readonly store: OkfStore, readonly notice: { readonly kind: 'ok' | 'error', readonly text: string }, readonly t: T }): ReactNode {
  return (
    <div style={{ ...st('twNotice'), ...notice.kind === 'error' ? st('error') : { border: '0.5px solid var(--dsw-alias-state-success-primary)' } }}>
      <span style={{ flex: 1, whiteSpace: 'pre-wrap' }}>{notice.text}</span>
      <Button onClick={() => { store.setNotice(undefined) }} ariaLabel={t('dialog.close')}>×</Button>
    </div>
  )
}

/**
 * Delete local team wiki (testing, `team.allowDelete`): says what goes and
 * what stays, offers to close the open rounds' pull requests (off by
 * default: the hub is not touched), asks to type the repository's name, and
 * asks once more when a round holds unsaved work.
 * @param props - store, the status, close.
 * @returns the panel.
 */
function ResetControl({ store, data, t, onClose }: { readonly store: OkfStore, readonly data: TeamStatus, readonly t: T, readonly onClose: () => void }): ReactNode {
  const [typed, setTyped] = useState('')
  const [closePulls, setClosePulls] = useState(false)
  const [busy, setBusy] = useState(false)
  const [unsaved, setUnsaved] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const name = data.team?.name ?? ''
  const rounds = data.maintains.length
  const pulls = data.maintains.filter(record => record.pr !== undefined).length
  const run = (force: boolean): void => {
    setBusy(true)
    setError(undefined)
    store.resetTeam(force, closePulls).then((answer) => {
      setBusy(false)
      onClose()
      const done = [
        t('team.resetDone'),
        closePulls && answer.pullsClosed > 0 ? t('team.resetPullsClosed', { count: answer.pullsClosed }) : '',
        ...answer.notes,
      ].filter(Boolean).join('\n')
      store.setNotice({ kind: answer.notes.length > 0 ? 'error' : 'ok', text: done })
    }, (failure: unknown) => {
      setBusy(false)
      if ((failure as { code?: string }).code === 'unsaved') setUnsaved((failure as Error).message)
      else setError((failure as Error).message)
    })
  }
  return (
    <div style={{ ...st('note'), display: 'flex', flexDirection: 'column', gap: 6, margin: '12px 32px 0' }}>
      <div>{t('team.resetExplain')}</div>
      {rounds > 0 && <div>{t('team.resetRounds', { count: rounds, pulls })}</div>}
      {pulls > 0 && (
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={closePulls} disabled={busy} onChange={(event) => { setClosePulls(event.target.checked) }} />
          {t('team.resetClosePulls', { count: pulls })}
        </label>
      )}
      <div>{t('team.resetConfirm', { name })}</div>
      <input style={st('input')} value={typed} placeholder={name} aria-label={t('team.resetConfirm', { name })} onChange={(event) => { setTyped(event.target.value) }} />
      {unsaved !== undefined && <div style={st('error')}>{unsaved}</div>}
      {error !== undefined && <div style={st('error')}>{error}</div>}
      <div style={st('row')}>
        <Button variant="primary" disabled={busy || typed.trim() !== name} onClick={() => { run(unsaved !== undefined) }}>
          {busy ? t('team.resetting') : unsaved === undefined ? t('team.reset') : t('team.resetAnyway')}
        </Button>
        <Button disabled={busy} onClick={onClose}>{t('team.cancel')}</Button>
      </div>
    </div>
  )
}

/**
 * Discard local round (testing, `team.allowDelete`): type the folder to
 * confirm; uncommitted or unpushed work asks once more.
 * @param props - store, the wiki folder.
 * @returns the control.
 */
function DiscardControl({ store, folder, t }: { readonly store: OkfStore, readonly folder: string, readonly t: T }): ReactNode {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [unsaved, setUnsaved] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const run = (force: boolean): void => {
    setBusy(true)
    setError(undefined)
    store.discardWiki(folder, force).then((answer) => {
      setBusy(false)
      setOpen(false)
      const done = [
        t('team.discardDone', { folder }),
        answer.pr === undefined ? '' : answer.prClosed ? t('team.discardPrClosed', { number: answer.pr }) : '',
        answer.branchDeleted ? t('team.discardBranch') : '',
        ...answer.notes,
      ].filter(Boolean).join('\n')
      store.setNotice({ kind: answer.notes.length > 0 ? 'error' : 'ok', text: done })
    }, (failure: unknown) => {
      setBusy(false)
      if ((failure as { code?: string }).code === 'unsaved') setUnsaved((failure as Error).message)
      else setError((failure as Error).message)
    })
  }
  if (!open) return <Action variant="danger" title={t('team.discardHint')} onClick={() => { setOpen(true); setTyped(''); setUnsaved(undefined); setError(undefined) }}>{t('team.discard')}</Action>
  return (
    <div style={{ ...st('note'), display: 'flex', flexDirection: 'column', gap: 6, flexBasis: '100%' }}>
      <div>{t('team.discardConfirm', { folder })}</div>
      <input style={st('input')} value={typed} placeholder={folder} aria-label={t('team.discardConfirm', { folder })} onChange={(event) => { setTyped(event.target.value) }} />
      {unsaved !== undefined && <div style={st('error')}>{unsaved}</div>}
      {error !== undefined && <div style={st('error')}>{error}</div>}
      <div style={st('row')}>
        <Button variant="primary" disabled={busy || typed.trim() !== folder} onClick={() => { run(unsaved !== undefined) }}>
          {busy ? t('team.discarding') : unsaved === undefined ? t('team.discard') : t('team.discardAnyway')}
        </Button>
        <Button disabled={busy} onClick={() => { setOpen(false) }}>{t('team.cancel')}</Button>
      </div>
    </div>
  )
}

/** One line of a project's to-do list. */
interface Todo {
  readonly id: string
  readonly tone: Tone
  readonly title: string
  readonly detail: string
  readonly action: ReactNode
}

type ProjectTab = 'overview' | 'pages' | 'pulls' | 'settings'

/**
 * One project: what to do next, its pages, pull requests and settings.
 * @param props - store, state, the project, all projects (to switch), the page's notices.
 * @returns the page.
 */
function ProjectPage({ store, state, data, row, rows, notices, onOpen, t }: { readonly store: OkfStore, readonly state: OkfState, readonly data: TeamStatus, readonly row: ProjectRow, readonly rows: readonly ProjectRow[], readonly notices: ReactNode, readonly onOpen: (folder: string | undefined) => void, readonly t: T }): ReactNode {
  const wiki = row.kind === 'wiki' ? row.wiki : undefined
  const record = row.record
  const [tab, setTab] = useState<ProjectTab>('overview')
  const [busy, setBusy] = useState<'maintain' | 'preview' | 'publish' | 'sync' | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [editingRepos, setEditingRepos] = useState(false)
  const detail = state.team.wikis[row.folder]
  const readable = wiki !== undefined && wiki.missing !== true
  useEffect(() => {
    if (readable && (detail === undefined || detail.status === 'idle')) void store.loadWiki(row.folder)
  }, [store, row.folder, readable, detail])
  const fail = (failure: unknown): void => {
    setBusy(undefined)
    setError((failure as Error).message)
  }
  const maintain = (): void => {
    setBusy('maintain')
    setError(undefined)
    store.maintainWiki(row.folder).then((outcome) => {
      setBusy(undefined)
      if (!outcome.opened) setError(manualText(outcome, t))
    }, fail)
  }
  const syncCode = (): void => {
    setBusy('sync')
    setError(undefined)
    store.syncWiki(row.folder).then((outcome) => {
      setBusy(undefined)
      if ('upToDate' in outcome) {
        store.setNotice({ kind: 'ok', text: upToDateText(outcome.repos, t) })
        return
      }
      if (!outcome.opened) setError(manualText(outcome, t))
      const sync = outcome.answer.sync
      const lead = sync === undefined ? ''
        : sync.upToDate === true ? upToDateText(sync.repos, t)
          : sync.fallback === true ? t('team.syncFallback') : syncedText(sync, t)
      const notice = initText(outcome, t)
      store.setNotice({ kind: notice?.kind ?? 'ok', text: [lead, notice?.text].filter(part => part !== undefined && part !== '').join('\n') })
    }, fail)
  }
  const publish = (): void => {
    setBusy('publish')
    setError(undefined)
    store.publishWiki(row.folder).then((answer) => {
      setBusy(undefined)
      const skipped = answer.skipped.length === 0 ? '' : ` ${t('team.publishSkipped', { count: answer.skipped.length })}`
      if (answer.prError !== undefined) {
        store.setNotice({ kind: 'error', text: `${t('team.publishFailed', { pages: answer.pages, dir: answer.dir })}\n${answer.prError}` })
      } else if (answer.unchanged === true) {
        store.setNotice({ kind: 'ok', text: t('team.publishUnchanged', { dir: answer.dir }) })
      } else if (answer.pr?.pr !== undefined) {
        store.setNotice({ kind: 'ok', text: `${t('team.publishDone', { pages: answer.pages, dir: answer.dir, number: answer.pr.pr.number })}${skipped}` })
      } else {
        store.setNotice({ kind: 'ok', text: `${t('team.publishPushed', { pages: answer.pages, dir: answer.dir, branch: answer.record.branch })}${skipped}${answer.pr?.notes.length ? `\n${answer.pr.notes.join('\n')}` : ''}` })
      }
    }, fail)
  }
  const preview = (page?: string): void => {
    setBusy('preview')
    setError(undefined)
    store.previewWiki(row.folder).then(() => {
      setBusy(undefined)
      if (page !== undefined) store.openPage(page)
    }, fail)
  }
  const repos = wiki === undefined ? [] : reposOf(wiki)
  const reposSaved = (answer: ReposAnswer, read: boolean): void => {
    setEditingRepos(false)
    store.setNotice({ kind: 'ok', text: t('team.reposSaved', { branch: answer.record.branch }) })
    if (read) syncCode()
  }
  const pages = detail?.data?.pages
  const review = pages === undefined ? Math.max(wiki?.stats.unreviewed ?? 0, wiki?.stats.overdue ?? 0) : pages.filter(needsReview).length
  const syncButton = <Action disabled={busy !== undefined || !readable || repos.length === 0} title={wiki === undefined ? undefined : repos.length === 0 ? t('team.initNoRepo') : codeTitle(wiki, t)} onClick={syncCode}>{busy === 'sync' ? t('team.syncing') : t('team.sync')}</Action>
  const editLabel = busy === 'maintain' ? t('team.opening') : record === undefined ? t('team.maintain') : t('team.maintainOpen')
  const host = data.team?.provider === 'azure-devops' ? 'Azure DevOps' : 'GitHub'

  const behind = wiki === undefined ? [] : repos.filter(repo => ['changed', 'unread'].includes(codeStanding(wiki, repo)))
  const todos: Todo[] = [
    ...row.kind === 'pending' && row.record.pr === undefined
      ? [{ id: 'first-pr', tone: 'warn' as const, title: t('team.todoFirstPr'), detail: t('team.todoFirstPrDetail'), action: <Action title={t('team.pendingOpenPrHint')} onClick={() => { store.openPrDialog(row.record.id) }}>{t('team.openPr')}</Action> }]
      : [],
    ...wiki?.missing === true ? [{ id: 'missing', tone: 'warn' as const, title: t('team.missingShort'), detail: t('team.missing'), action: null }] : [],
    ...row.pulls.filter(pull => pullStanding(pull) !== 'auto').map((pull): Todo => {
      const failed = pullStanding(pull) === 'failed'
      return {
        id: `pr-${String(pull.number)}`,
        tone: PULL_TONE[pullStanding(pull)],
        title: `#${String(pull.number)} ${pull.title}`,
        detail: [pullText(pull, t), ...pull.eligible ? [] : pull.reasons.slice(0, 2)].join(' · '),
        action: failed && pull.maintainId !== undefined
          ? <Action disabled={busy !== undefined} onClick={maintain}>{t('team.fixInSession')}</Action>
          : <LinkAction href={pull.url}>{t('team.reviewOn', { host })}</LinkAction>,
      }
    }),
    // One button reads every repository, so the repositories share a line.
    ...behind.length > 0 && wiki !== undefined
      ? [{
          id: 'code',
          tone: 'warn' as const,
          title: behind.every(repo => codeStanding(wiki, repo) === 'unread') ? t('team.todoUnread', { repos: behind.map(repoLabel).join(', ') }) : t('team.todoCode', { repos: behind.map(repoLabel).join(', ') }),
          detail: behind.length === 1 ? commitText(wiki, behind[0] ?? '', t) : t('team.todoCodeMany'),
          action: syncButton,
        }]
      : [],
    ...readable && review > 0
      ? [{ id: 'review', tone: 'idle' as const, title: t('team.todoReview', { count: review }), detail: reviewText(wiki.stats, t), action: <Action onClick={() => { setTab('pages') }}>{t('team.reviewPages')}</Action> }]
      : [],
  ]
  const tabs: { id: ProjectTab, label: string }[] = [
    { id: 'overview', label: t('team.tabOverview') },
    ...readable ? [{ id: 'pages' as const, label: t('team.tabPages', { count: wiki.stats.pages }) }] : [],
    { id: 'pulls', label: t('team.tabPulls', { count: row.pulls.length }) },
    ...wiki !== undefined || data.allowDiscard === true ? [{ id: 'settings' as const, label: t('team.tabSettings') }] : [],
  ]
  return (
    <>
      <div style={{ padding: '14px 32px 0' }}>
        <Action quiet style={{ marginLeft: -12, color: 'var(--dsw-alias-label-secondary)' }} onClick={() => { onOpen(undefined) }}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M6.5 1.5 3 5l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
          {t('team.allProjects')}
        </Action>
        <div style={st('twDetailHead')}>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            <h1 style={st('twDetailName')}>
              <Menu align="left" title={t('team.switchProject')} buttonStyle={st('twProjectMenu')} label={<span style={st('twEllipsis')}>{row.name}</span>}>
                {close => rows.map(item => <MenuItem key={item.folder} onClick={() => { close(); onOpen(item.folder) }}><span style={st('twEllipsis')}>{item.name}</span><Dot tone={needsAttention(item) ? 'warn' : 'ok'} /></MenuItem>)}
              </Menu>
            </h1>
            <div style={{ ...st('secondary'), marginTop: 3, overflowWrap: 'anywhere' }}>
              {[wiki?.summary, wiki?.owner === undefined ? undefined : t('team.owner', { owner: wiki.owner }), wiki === undefined ? t('team.pendingWiki') : undefined, wiki?.registered === false ? t('team.notRegistered') : undefined].filter(Boolean).join(' · ') || `${row.folder}/`}
            </div>
          </div>
          {wiki !== undefined && <Action disabled={busy !== undefined || !readable} title={t('team.previewHint')} onClick={() => { preview() }}>{busy === 'preview' ? t('preview.loading') : t('team.preview')}</Action>}
          <Action variant="primary" disabled={busy !== undefined || wiki?.missing === true} title={t('team.maintainHint')} onClick={maintain}>{editLabel}</Action>
        </div>
      </div>
      <Tabs items={tabs} current={tab} onPick={setTab} />
      <div style={st('twScroll')}>
        {notices}
        {error !== undefined && <div style={{ ...st('error'), margin: '12px 32px 0' }}>{error}</div>}
        <div style={st('twContent')}>
          {tab === 'overview' && <Overview wiki={wiki} record={record} repos={repos} todos={todos} ready={state.team.pulls.data !== undefined && state.team.pulls.data.note === undefined} t={t} />}
          {tab === 'pages' && wiki !== undefined && (
            detail?.status === 'failed' ? <div style={st('error')}>{detail.error}</div>
              : pages === undefined ? <div style={st('empty')}>{t('preview.loading')}</div>
                : <PageList pages={pages} t={t} onRead={preview} onMark={paths => store.reviewPages(row.folder, paths).then((answer) => { store.setNotice(reviewNotice(answer, t)) })} />
          )}
          {tab === 'pulls' && <PullList state={state} pulls={row.pulls} host={host} busy={busy !== undefined} onSession={maintain} t={t} />}
          {tab === 'settings' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 28, maxWidth: 760 }}>
              {wiki !== undefined && (
                <section>
                  <h2 style={st('twSection')}>{t('team.codeRepos')}</h2>
                  <div style={{ ...st('secondary'), margin: '2px 0 6px' }}>{t('team.codeReposHint')}</div>
                  {repos.map(repo => (
                    <div key={repo} style={st('twRow')}>
                      <div style={st('twRowMain')}>
                        <RepoLink repo={repo} />
                        <div style={st('secondary')}>{commitText(wiki, repo, t)}</div>
                      </div>
                    </div>
                  ))}
                  <div style={{ ...st('twToolbar'), marginTop: 12 }}>
                    <Action disabled={busy !== undefined || !readable} title={t('team.editReposHint')} onClick={() => { setEditingRepos(true) }}>{repos.length === 0 ? t('team.addRepo') : t('team.editRepos')}</Action>
                    {repos.length > 0 && syncButton}
                  </div>
                </section>
              )}
              {wiki !== undefined && (
                <Setting title={t('team.publishedCopy')} text={`${publishedText(wiki, t)} · ${t('team.publishNote')}`}>
                  <Action disabled={busy !== undefined || !readable} title={t('team.publishHint')} onClick={publish}>{busy === 'publish' ? t('team.publishing') : t('team.publish')}</Action>
                </Setting>
              )}
              {wiki !== undefined && data.team !== undefined && <Pointer hub={data.team.url} wiki={wiki} t={t} />}
              {data.allowDiscard === true && record !== undefined && (
                <Setting title={t('team.localWorkspace')} text={t('team.maintaining', { branch: record.branch })}>
                  <DiscardControl store={store} folder={row.folder} t={t} />
                </Setting>
              )}
            </div>
          )}
        </div>
      </div>
      {editingRepos && wiki !== undefined && <ReposDialog store={store} wiki={wiki} repos={repos} t={t} onClose={() => { setEditingRepos(false) }} onSaved={reposSaved} />}
    </>
  )
}

/**
 * A project's first tab: what to do next, how far the open round is, and where the wiki stands.
 * @param props - the project, its to-do list, whether the pull requests are in.
 * @returns the tab.
 */
function Overview({ wiki, record, repos, todos, ready, t }: { readonly wiki: ProjectWiki | undefined, readonly record: MaintainRecord | undefined, readonly repos: readonly string[], readonly todos: readonly Todo[], readonly ready: boolean, readonly t: T }): ReactNode {
  const at = record?.pr === undefined ? 0 : 2
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '32px 44px' }}>
      <div style={{ flex: '999 1 420px', minWidth: 0 }}>
        <h2 style={st('twSection')}>{todos.length > 0 ? t('team.todo') : t('team.todoNone')}</h2>
        {todos.length === 0 && wiki !== undefined && <div style={{ ...st('secondary'), marginTop: 6 }}>{ready ? t('team.todoNoneDetail') : t('team.todoNoPulls')}</div>}
        {todos.map(todo => (
          <div key={todo.id} style={{ ...st('twRow'), alignItems: 'center', padding: '14px 0' }}>
            <span style={{ alignSelf: 'flex-start', marginTop: 1 }}><Dot tone={todo.tone} /></span>
            <div style={st('twRowMain')}>
              <div>{todo.title}</div>
              <div style={st('secondary')}>{todo.detail}</div>
            </div>
            {todo.action}
          </div>
        ))}
        {record !== undefined && (
          <>
            <h2 style={{ ...st('twSection'), margin: '30px 0 12px' }}>{t('team.round')}</h2>
            <ol style={st('twStepRow')}>
              {(['team.stepEdit', 'team.openPr', 'team.stepReview', 'team.stepMerged'] as const).map((key, index) => (
                <li key={key} aria-current={index === at ? 'step' : undefined} style={{ ...st('twStep'), ...index <= at ? { borderTopColor: 'var(--dsw-alias-brand-primary)' } : {}, ...index === at ? { color: 'var(--dsw-alias-label-primary)', fontWeight: 600 } : {} }}>{t(key)}</li>
              ))}
            </ol>
            <div style={{ ...st('secondary'), marginTop: 10, overflowWrap: 'anywhere' }}>
              {record.pr === undefined
                ? t('team.roundNoPr', { branch: record.branch })
                : <><a style={st('twLink')} href={record.pr.url} target="_blank" rel="noreferrer">{t('team.prNumber', { number: record.pr.number })}</a> {t('team.roundPr', { branch: record.branch })}</>}
            </div>
          </>
        )}
      </div>
      {wiki !== undefined && wiki.missing !== true && (
        <div style={{ flex: '1 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
          <section>
            <h2 style={{ ...st('twSection'), marginBottom: 8 }}>{t('team.statReviewed')}</h2>
            <ReviewBar reviewed={wiki.stats.reviewed} pages={wiki.stats.pages} width="100%" />
            <div style={{ ...st('secondary'), marginTop: 8 }}>{t('team.reviewedPages', { reviewed: wiki.stats.reviewed, pages: wiki.stats.pages })}</div>
          </section>
          <section>
            <h2 style={{ ...st('twSection'), marginBottom: 4 }}>{t('team.colCode')}</h2>
            {repos.length === 0 && <div style={st('secondary')}>{t('team.codeNone')}</div>}
            {repos.map((repo) => {
              const standing = codeStanding(wiki, repo)
              return (
                <div key={repo} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '4px 0' }} title={commitText(wiki, repo, t)}>
                  <Dot tone={CODE_TONE[standing]} />
                  <span style={{ ...st('twEllipsis'), flex: 1 }}><RepoLink repo={repo} /></span>
                  <span style={st('secondary')}>{t(CODE_TEXT[standing])}</span>
                </div>
              )
            })}
          </section>
          <section>
            <h2 style={{ ...st('twSection'), marginBottom: 4 }}>{t('team.publishedCopy')}</h2>
            <div style={st('secondary')} title={wiki.published?.path}>{publishedText(wiki, t)}</div>
          </section>
        </div>
      )}
    </div>
  )
}

/**
 * One setting: what it is, and its button.
 * @param props - title, text, the button.
 * @returns the section.
 */
function Setting({ title, text, children }: { readonly title: string, readonly text: string, readonly children: ReactNode }): ReactNode {
  return (
    <section style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 16px' }}>
      <div style={{ flex: '1 1 320px', minWidth: 0 }}>
        <h2 style={st('twSection')}>{title}</h2>
        <div style={{ ...st('secondary'), marginTop: 2, overflowWrap: 'anywhere' }}>{text}</div>
      </div>
      {children}
    </section>
  )
}

/**
 * A link that looks like the page's buttons.
 * @param props - address, label.
 * @returns the link.
 */
function LinkAction({ href, children }: { readonly href: string, readonly children: ReactNode }): ReactNode {
  return <a style={{ ...sx('button', 'twAction'), textDecoration: 'none' }} href={href} target="_blank" rel="noreferrer">{children}</a>
}

/**
 * Whether and when the wiki was published.
 * @param wiki - the project wiki.
 * @param t - translate.
 * @returns the text.
 */
function publishedText(wiki: ProjectWiki, t: T): string {
  if (wiki.published === undefined) return t('team.notPublished')
  return wiki.published.updated === undefined ? t('team.published') : t('team.publishedAt', { at: wiki.published.updated })
}

/**
 * The commit the wiki reflects and the one the code is at.
 * @param wiki - the project wiki.
 * @param repo - one of its repositories.
 * @param t - translate.
 * @returns the text.
 */
function commitText(wiki: ProjectWiki, repo: string, t: T): string {
  const standing = codeStanding(wiki, repo)
  if (standing === 'pending') return t('team.repoPendingHint')
  const code = wiki.code?.find(item => item.repo === repo)
  const recorded = code?.recorded === undefined ? t('team.codeNotRecorded') : t('team.codeRecorded', { commit: code.recorded.slice(0, 10) })
  if (code?.error !== undefined) return `${recorded} · ${t('team.codeCheckFailed', { reason: code.error })}`
  return standing === 'changed' && code?.head !== undefined ? `${recorded} · ${t('team.codeAt', { commit: code.head.slice(0, 10) })}` : recorded
}

/**
 * How many pages are unreviewed and overdue.
 * @param stats - the counts.
 * @param t - translate.
 * @returns the text, without the zeros.
 */
function reviewText(stats: ProjectWiki['stats'], t: T): string {
  return [
    stats.unreviewed > 0 ? t('team.countUnreviewed', { count: stats.unreviewed }) : '',
    stats.overdue > 0 ? t('team.countOverdue', { count: stats.overdue }) : '',
  ].filter(Boolean).join(' · ')
}

/**
 * What a pull request waits for, in words.
 * @param pull - the pull request.
 * @param t - translate.
 * @returns the text.
 */
function pullText(pull: PullView, t: T): string {
  const standing = pullStanding(pull)
  if (standing === 'failed') return t('team.checksFailed')
  if (standing === 'person') return t('team.needsHuman')
  return pull.checks === 'pending' ? t('team.eligibleRunning') : t('team.eligible')
}

/**
 * One of a project's code repositories, by its short name.
 * @param props - the repository.
 * @returns the link (plain text when it is not a web URL).
 */
function RepoLink({ repo }: { readonly repo: string }): ReactNode {
  const web = webUrl(repo)
  return /^https?:\/\//.test(web)
    ? <a style={{ ...st('twLink'), color: 'inherit' }} href={web} target="_blank" rel="noreferrer" title={repo}>{repoLabel(repo)}</a>
    : <span title={repo}>{repo}</span>
}

/**
 * The inputs for a project's code repositories, one each, with Add and Remove.
 * @param props - the values, and the first input's id (its label names it).
 * @returns the fields.
 */
function RepoFields({ id, values, onChange, t }: { readonly id: string, readonly values: readonly string[], readonly onChange: (values: string[]) => void, readonly t: T }): ReactNode {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {values.map((value, index) => (
        // The rows have no identity but their place; every input is controlled.
        <div key={index} style={{ display: 'flex', gap: 6 }}>
          <input id={index === 0 ? id : undefined} aria-label={t('team.repoNumber', { number: index + 1 })} style={st('input')} value={value} placeholder="https://github.acme.com/payments/payments-service" onChange={(event) => { onChange(values.map((item, at) => (at === index ? event.target.value : item))) }} />
          {values.length > 1 && <Button ariaLabel={t('team.removeRepo', { number: index + 1 })} title={t('team.removeRepo', { number: index + 1 })} onClick={() => { onChange(values.filter((_, at) => at !== index)) }}>×</Button>}
        </div>
      ))}
      <div><Button onClick={() => { onChange([...values, '']) }}>{t('team.addRepo')}</Button></div>
    </div>
  )
}

/**
 * Change an existing project's code repositories.
 * @param props - the project, its repositories now, what to do once saved.
 * @returns the modal.
 */
function ReposDialog({ store, wiki, repos, t, onClose, onSaved }: { readonly store: OkfStore, readonly wiki: ProjectWiki, readonly repos: readonly string[], readonly t: T, readonly onClose: () => void, readonly onSaved: (answer: ReposAnswer, read: boolean) => void }): ReactNode {
  // An empty row is ready for the one to add.
  const [values, setValues] = useState<string[]>([...repos, ''])
  const [read, setRead] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const next = values.map(value => value.trim()).filter(value => value !== '')
  const adding = next.some(value => !repos.includes(value))
  const removing = repos.some(repo => !next.includes(repo))
  const submit = (): void => {
    setBusy(true)
    setError(undefined)
    store.setRepos(wiki.folder, next).then((answer) => { onSaved(answer, read && answer.added.length > 0) }, (failure: unknown) => {
      setBusy(false)
      setError((failure as Error).message)
    })
  }
  return (
    <div style={st('backdrop')} role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <form style={st('twModal')} role="dialog" aria-label={t('team.reposTitle', { name: wiki.name })} onSubmit={(event) => { event.preventDefault(); submit() }}>
        <div style={st('header')}>
          <h2 style={st('title')}>{t('team.reposTitle', { name: wiki.name })}</h2>
          <span style={st('twSpacer')} />
          <Button disabled={busy} ariaLabel={t('dialog.close')} onClick={onClose}>×</Button>
        </div>
        <div style={st('twModalBody')}>
          <label style={st('label')} htmlFor="okf-edit-repo">{t('team.newRepo')}</label>
          <RepoFields id="okf-edit-repo" values={values} onChange={setValues} t={t} />
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 10, fontSize: 13, opacity: adding ? 1 : 0.5 }}>
            <input type="checkbox" checked={read && adding} disabled={!adding} onChange={(event) => { setRead(event.target.checked) }} />
            <span>{t('team.reposRead')}<br /><span style={st('note')}>{t('team.reposReadHint')}</span></span>
          </label>
          <div style={st('note')}>{t('team.reposWhere')}</div>
          {removing && <div style={st('note')}>{t('team.reposRemoved')}</div>}
          {error !== undefined && <div style={st('error')}>{error}</div>}
        </div>
        <div style={st('twModalFoot')}>
          <Button disabled={busy} onClick={onClose}>{t('add.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={busy || (!adding && !removing)}>{busy ? t('team.reposSaving') : t('team.reposSave')}</Button>
        </div>
      </form>
    </div>
  )
}

/**
 * A connected repository with no commits: offer to lay out the hub.
 * @param props - store, status, translator.
 * @returns the panel.
 */
function EmptyHub({ store, data, t }: { readonly store: OkfStore, readonly data: TeamStatus, readonly t: T }): ReactNode {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const setup = (): void => {
    setBusy(true)
    setError(undefined)
    store.setupHub().then(() => { setBusy(false) }, (failure: unknown) => {
      setBusy(false)
      setError((failure as Error).message)
    })
  }
  return (
    <div style={{ maxWidth: 640, margin: '32px auto', padding: '0 24px' }}>
      <h2 style={st('twDetailName')}>{t('team.emptyTitle')}</h2>
      <p style={st('note')}>{t('team.emptyText', { name: data.team?.name ?? '', branch: data.baseBranch ?? 'main' })}</p>
      <pre style={{ ...st('mdPre'), whiteSpace: 'pre-wrap' }}>{[
        'AGENTS.md                     rules for agents + empty project registry',
        'README.md',
        'scripts/okf.js                shared OKF toolchain (lint, index, links, log, drift, migrate)',
        'skills/                       how agents write, sync and review pages',
        'published/Projects/           pages for the Azure DevOps wiki (generated)',
        '.github/wiki/check-pr.js      pull request checker',
        '.github/wiki/workflows/*.yml  lint, auto-merge and ADO sync (copy to .github/workflows to enable)',
      ].join('\n')}</pre>
      {error !== undefined && <div style={{ ...st('error'), marginBottom: 10, whiteSpace: 'pre-wrap' }}>{error}</div>}
      <Button variant="primary" disabled={busy} onClick={setup}>{busy ? t('team.settingUp') : t('team.setUp')}</Button>
    </div>
  )
}


/**
 * The lines a project's code repository puts in its own AGENTS.md so agents
 * there find its bundle in the hub.
 * @param hub - the hub's remote.
 * @param wiki - the project.
 * @returns markdown.
 */
export function pointerText(hub: string, wiki: Pick<ProjectWiki, 'name' | 'folder'>): string {
  const url = webUrl(hub)
  return [
    '## Team wiki',
    '',
    `Knowledge about this project lives in the team wiki hub ${url}, in \`${wiki.folder}/\` ("${wiki.name}" in the hub's registry). Work in a clone of the hub: use one that is already on this machine, brought up to date, or clone it next to this repository.`,
    '',
    `- **Before answering** questions about this project's architecture, access or conventions, read the hub's \`AGENTS.md\` and \`${wiki.folder}/index.md\`, or search: \`node scripts/okf.js search "<words>" --bundle ${wiki.folder}\`.`,
    `- **To add or correct knowledge**, read \`${wiki.folder}/SCHEMA.md\` first, then change the pages in the hub and open a pull request there, as its \`AGENTS.md\` says. After code changes, follow the hub's \`skills/wiki-sync-from-code/SKILL.md\`.`,
    '- Do not copy wiki pages into this repository.',
    '',
  ].join('\n')
}

/**
 * The AGENTS.md pointer for the project's code repository, with Copy.
 * @param props - hub remote and project.
 * @returns the section.
 */
function Pointer({ hub, wiki, t }: { readonly hub: string, readonly wiki: ProjectWiki, readonly t: T }): ReactNode {
  const [copied, setCopied] = useState(false)
  const text = pointerText(hub, wiki)
  const copy = (): void => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(true) }, () => { setCopied(false) })
  }
  return (
    <div>
      <Setting title={t('team.pointerTitle')} text={t('team.pointerHint')}>
        <Action onClick={copy}>{copied ? t('team.copied') : t('team.copy')}</Action>
      </Setting>
      <details style={{ marginTop: 6 }}>
        <summary style={{ ...st('secondary'), cursor: 'pointer' }}>{t('team.pointerShow')}</summary>
        <pre style={{ ...st('mdPre'), whiteSpace: 'pre-wrap', marginTop: 6 }}>{text}</pre>
      </details>
    </div>
  )
}

/**
 * Explain an outcome that did not open a session.
 * @param outcome - what happened.
 * @param t - translate seat.
 * @returns the text.
 */
/**
 * What to tell the user after Mark reviewed.
 * @param answer - the host's answer.
 * @param t - translate.
 * @returns the notice.
 */
export function reviewNotice(answer: ReviewAnswer, t: T): { kind: 'ok' | 'error', text: string } {
  const count = answer.marked.length
  const lead = answer.prError !== undefined
    ? t('team.reviewFailed', { count, who: answer.reviewer, reason: answer.prError })
    : answer.pr?.pr !== undefined
      ? t('team.reviewDone', { count, who: answer.reviewer, number: answer.pr.pr.number })
      : t('team.reviewPushed', { count, who: answer.reviewer, branch: answer.record.branch })
  const skipped = answer.skipped.length === 0 ? '' : `\n${t('team.reviewSkipped', { list: answer.skipped.join(', ') })}`
  return { kind: answer.prError === undefined && count > 0 ? 'ok' : 'error', text: `${lead}${skipped}` }
}

/**
 * The notice when no code repository has moved.
 * @param repos - the project's repositories.
 * @param t - translate.
 * @returns the text.
 */
function upToDateText(repos: readonly SyncedRepo[], t: T): string {
  return t('team.syncUpToDate', { commit: repos.length === 1 ? (repos[0]?.to ?? '').slice(0, 10) : repos.map(repo => `${repoLabel(repo.repo)} ${repo.to.slice(0, 10)}`).join(', ') })
}

/**
 * The notice for what Sync from code found: one line, or a total and a line per repository.
 * @param sync - what it found.
 * @param t - translate.
 * @returns the text.
 */
function syncedText(sync: NonNullable<MaintainAnswer['sync']>, t: T): string {
  const [only] = sync.repos
  if (sync.repos.length === 1) return t('team.syncFound', { files: sync.files, pages: sync.pages, from: (only?.from ?? '').slice(0, 10), to: (only?.to ?? '').slice(0, 10) })
  return [
    t('team.syncFoundMany', { files: sync.files, pages: sync.pages, repos: sync.repos.length }),
    ...sync.repos.map((repo) => {
      const names = { name: repoLabel(repo.repo), files: repo.files, from: (repo.from ?? '').slice(0, 10), to: repo.to.slice(0, 10) }
      return `- ${repo.state === 'new' ? t('team.syncRepoNew', names) : repo.state === 'same' ? t('team.syncRepoSame', names) : t('team.syncRepoChanged', names)}`
    }),
  ].join('\n')
}

/**
 * Where a project's code stands against its wiki, for a tooltip.
 * @param wiki - the project wiki.
 * @param t - translate.
 * @returns the text.
 */
function codeTitle(wiki: ProjectWiki, t: T): string {
  const parts = [t('team.syncHint')]
  const codes = wiki.code ?? []
  if (codes.length === 0) parts.push(t('team.codeNotRecorded'))
  for (const code of codes) {
    if (codes.length > 1) parts.push('', repoLabel(code.repo))
    parts.push(code.recorded === undefined ? t('team.codeNotRecorded') : t('team.codeRecorded', { commit: code.recorded.slice(0, 10) }))
    if (code.head !== undefined) parts.push(t('team.codeHead', { commit: code.head.slice(0, 10), at: new Date(code.checkedAt ?? '').toLocaleString() }))
    if (code.error !== undefined) parts.push(t('team.codeCheckFailed', { reason: code.error }))
  }
  return parts.join('\n')
}

/** The folders the code is checked out in, e.g. `.code/payments, .code/ledger`. */
function checkoutText(answer: MaintainAnswer): string {
  return answer.initialize?.checkouts.map(item => item.code).join(', ') ?? '.code'
}

/**
 * What to tell the user after Initialize from code.
 * @param outcome - the open outcome.
 * @param t - translator.
 * @returns the notice, or undefined when nothing was initialized.
 */
function initText(outcome: OpenOutcome, t: T): { kind: 'ok' | 'error', text: string } | undefined {
  const answer = outcome.answer
  if (answer.initializeError !== undefined) return { kind: 'error', text: t('team.initFailed', { reason: answer.initializeError }) }
  // New project wiki with okf-generate: one prompt carries the setup (and the read-through, when asked for).
  if (answer.setup !== undefined) {
    if (outcome.prefilled === true) return { kind: 'ok', text: t('team.setupPrefilled', { skill: answer.setup.skill }) }
    void navigator.clipboard?.writeText(answer.setup.prompt).catch(() => undefined)
    return { kind: 'ok', text: `${t('team.initCopied', { code: checkoutText(answer) })}\n\n${answer.setup.prompt}` }
  }
  if (answer.initialize === undefined) return undefined
  if (outcome.prefilled === true) return { kind: 'ok', text: t('team.initPrefilled', { code: checkoutText(answer) }) }
  void navigator.clipboard?.writeText(answer.initialize.prompt).catch(() => undefined)
  return { kind: 'ok', text: `${t('team.initCopied', { code: checkoutText(answer) })}\n\n${answer.initialize.prompt}` }
}

function manualText(outcome: OpenOutcome, t: T): string {
  const base = t('edit.manual', { path: outcome.answer.workspace, name: outcome.answer.entry.name })
  return outcome.reason === undefined || outcome.reason === 'unavailable' ? base : `${base}\n${t('edit.manualReason', { reason: outcome.reason })}`
}

/**
 * The pull requests of a wiki.
 * @param props - state, the list, the git host's name, and opening the round's session.
 * @returns the list.
 */
function PullList({ state, pulls, host, busy, onSession, t }: { readonly state: OkfState, readonly pulls: readonly PullView[], readonly host: string, readonly busy: boolean, readonly onSession: () => void, readonly t: T }): ReactNode {
  const answer = state.team.pulls
  return (
    <div>
      <PullsProblem pulls={answer} t={t} />
      {answer.data === undefined && answer.status === 'loading' && <div style={st('empty')}>{t('preview.loading')}</div>}
      {answer.data !== undefined && pulls.length === 0 && answer.data.note === undefined && <div style={st('secondary')}>{t('team.noPulls')}</div>}
      {pulls.map(pull => (
        <div key={pull.number} style={{ ...st('twRow'), padding: '0 0 16px', marginBottom: 16 }}>
          <div style={st('twRowMain')}>
            <div><span style={{ fontWeight: 600 }}>{pull.title}</span> <span style={st('secondary')}>#{pull.number}{pull.draft ? ` · ${t('team.draft')}` : ''}</span></div>
            <div style={{ marginTop: 4 }}><Status tone={PULL_TONE[pullStanding(pull)]}>{pullText(pull, t)}</Status></div>
            {!pull.eligible && pull.reasons.length > 0 && (
              <ul style={{ ...st('twReasons'), fontSize: 'inherit' }}>{pull.reasons.slice(0, 6).map(reason => <li key={reason}>{reason}</li>)}</ul>
            )}
            <div style={{ ...st('secondary'), marginTop: 4, overflowWrap: 'anywhere' }}>{t('team.pullMeta', { author: pull.author || '?', branch: pull.branch, files: pull.files, at: new Date(pull.updatedAt).toLocaleString() })}</div>
          </div>
          <div style={st('twToolbar')}>
            {pull.maintainId !== undefined && <Action disabled={busy} onClick={onSession}>{t('team.openSession')}</Action>}
            <LinkAction href={pull.url}>{t('team.reviewOn', { host })}</LinkAction>
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * The pages with their review state; the ones waiting for review can be marked.
 * @param props - the pages, reading one, marking some.
 * @returns the list.
 */
function PageList({ pages, t, onRead, onMark }: { readonly pages: readonly WikiPage[], readonly t: T, readonly onRead: (path: string) => void, readonly onMark: (paths: readonly string[]) => Promise<void> }): ReactNode {
  const waiting = useMemo(() => pages.filter(needsReview), [pages])
  const [view, setView] = useState<'review' | 'all'>(waiting.length > 0 ? 'review' : 'all')
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return (view === 'review' ? waiting : pages).filter(page => `${page.title} ${page.path}`.toLowerCase().includes(needle))
  }, [pages, waiting, view, filter])
  if (pages.length === 0) return <div style={st('empty')}>{t('team.noPages')}</div>
  // Only what is on screen is marked: a page hidden by the filter stays as it is.
  const markable = shown.filter(needsReview)
  const chosen = markable.filter(page => picked.has(page.path)).map(page => page.path)
  const allChosen = markable.length > 0 && chosen.length === markable.length
  const mark = (): void => {
    setBusy(true)
    setError(undefined)
    onMark(chosen).then(() => {
      setBusy(false)
      setPicked(new Set())
    }, (failure: unknown) => {
      setBusy(false)
      setError((failure as Error).message)
    })
  }
  const toggle = (path: string): void => {
    setPicked((before) => {
      const next = new Set(before)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }
  return (
    <div>
      <div style={{ ...st('twToolbar'), marginBottom: 12 }}>
        <Filters items={[{ id: 'review', label: t('team.tabReview', { count: waiting.length }) }, { id: 'all', label: t('team.filterAll', { count: pages.length }) }]} current={view} onPick={setView} />
        <input type="search" style={st('twSearch')} value={filter} placeholder={t('team.filterPages')} aria-label={t('team.filterPages')} onChange={(event) => { setFilter(event.target.value) }} />
        {waiting.length > 0 && <Action variant="primary" disabled={busy || chosen.length === 0} title={t('team.markHint')} onClick={mark}>{busy ? t('team.marking') : chosen.length === 0 ? t('team.markReviewed') : t('team.markSelected', { count: chosen.length })}</Action>}
      </div>
      {error !== undefined && <div style={{ ...st('error'), marginBottom: 6 }}>{error}</div>}
      {markable.length > 1 && (
        <label style={{ ...st('twRow'), ...st('secondary'), alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" style={st('twCheck')} checked={allChosen} onChange={() => { setPicked(allChosen ? new Set() : new Set(markable.map(page => page.path))) }} />
          {t('team.selectAll')}
        </label>
      )}
      {shown.length === 0 && <div style={st('empty')}>{filter.trim() === '' ? t('team.noReview') : t('team.noMatch')}</div>}
      {shown.map(page => (
        <div key={page.path} style={{ ...st('twRow'), flexWrap: 'nowrap' }}>
          {needsReview(page)
            ? <input type="checkbox" style={{ ...st('twCheck'), marginTop: 3 }} checked={picked.has(page.path)} onChange={() => { toggle(page.path) }} aria-label={page.title} />
            : markable.length > 0 && <span style={{ flex: 'none', width: 16 }} />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <NameButton style={{ fontSize: 14, fontWeight: 500 }} title={t('team.readPage')} onClick={() => { onRead(page.path) }}>{page.title}</NameButton>
            <div style={{ ...st('secondary'), ...st('twEllipsis') }} title={page.path}>{page.path}{page.type === undefined ? '' : ` · ${page.type}`}</div>
          </div>
          <div style={{ maxWidth: '46%' }}><Status tone={needsReview(page) ? 'warn' : 'ok'}>{pageText(page, t)}</Status></div>
        </div>
      ))}
    </div>
  )
}

/**
 * A page's review state in words.
 * @param page - the page.
 * @param t - translate.
 * @returns the text.
 */
function pageText(page: WikiPage, t: T): string {
  const review = page.review === 'reviewed'
    ? t('team.reviewedBy', { who: page.reviewer ?? '?', at: page.reviewedAt ?? '?' })
    : page.generatedBy === undefined ? t('team.unreviewed') : t('team.unreviewedBy', { who: page.generatedBy, at: page.generatedAt ?? '?' })
  if (!page.overdue) return review
  return `${page.stage === 'needs_review' ? t('team.flagged') : t('team.stale', { at: page.staleAfter ?? '?' })} · ${review}`
}

/**
 * The All bundles tab: the plugin's library.
 * @param props - store and entries.
 * @returns the tab.
 */
function BundlesTab({ store, entries, t }: { readonly store: OkfStore, readonly entries: readonly LibraryEntry[], readonly t: T }): ReactNode {
  return (
    <div style={st('twContent')}>
      <div style={{ ...st('twToolbar'), marginBottom: 8 }}>
        <span style={{ ...st('secondary'), flex: '1 1 260px' }}>{t('team.bundlesHint')}</span>
        <Action onClick={() => { store.openDialog() }}>{t('add.open')}</Action>
      </div>
      {entries.length === 0 && <div style={st('empty')}>{t('library.empty')}</div>}
      {entries.map((entry) => {
        const where = entry.origin.kind === 'git' ? entry.origin.url : entry.root
        return (
          <div key={entry.id} style={{ ...st('twRow'), flexWrap: 'nowrap', alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{entry.name}</div>
              <div style={{ ...st('secondary'), ...st('twEllipsis') }} title={where}>{where}</div>
            </div>
            <span style={{ ...st('secondary'), flex: 'none' }}>{entry.team !== undefined ? t('team.maintainBadge') : [entry.origin.kind === 'git' ? t('origin.git') : t('origin.local'), entry.workspace === undefined ? '' : t('badge.editable')].filter(Boolean).join(' · ')}</span>
            <Action onClick={() => { store.openDialog({ bundleId: entry.id }) }}>{t('team.openInDialog')}</Action>
          </div>
        )
      })}
    </div>
  )
}

/**
 * New project wiki.
 * @param props - store, status, close.
 * @returns the modal.
 */
function NewWikiDialog({ store, data, t, onClose }: { readonly store: OkfStore, readonly data: TeamStatus, readonly t: T, readonly onClose: () => void }): ReactNode {
  const [name, setName] = useState('')
  const [folder, setFolder] = useState('')
  const [folderTouched, setFolderTouched] = useState(false)
  const [repoFields, setRepoFields] = useState([''])
  const repos = repoFields.map(value => value.trim()).filter(value => value !== '')
  const [owner, setOwner] = useState('')
  const [summary, setSummary] = useState('')
  const [initialize, setInitialize] = useState(true)
  const firstWiki = data.wikis[0]?.folder
  const [template, setTemplate] = useState(firstWiki === undefined ? 'default' : `copy:${firstWiki}`)
  const library = useOkf(store).library
  // Local knowledge bases the person added from a folder: the ones New project wiki can move in whole.
  const locals = library.entries.filter(entry => entry.origin.kind === 'local' && entry.team === undefined && entry.teamWiki === undefined)
  const importing = template.startsWith('import:') ? locals.find(entry => entry.id === template.slice('import:'.length)) : undefined
  const pickTemplate = (value: string): void => {
    setTemplate(value)
    const local = value.startsWith('import:') ? locals.find(entry => entry.id === value.slice('import:'.length)) : undefined
    if (local !== undefined && name.trim() === '') setName(local.name)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const shownFolder = folderTouched ? folder : slugify(name)
  const root = data.team?.root ?? 'okf'
  const path = root === '' ? shownFolder : `${root}/${shownFolder}`
  const submit = (): void => {
    setBusy(true)
    setError(undefined)
    store.createWiki({ name: name.trim(), folder: shownFolder, template, ...repos.length === 0 ? {} : { repos }, ...owner.trim() === '' ? {} : { owner: owner.trim() }, ...summary.trim() === '' ? {} : { summary: summary.trim() }, ...initialize && repos.length > 0 ? { initialize: true } : {} }).then((outcome) => {
      setBusy(false)
      const init = initText(outcome, t)
      const moved = outcome.answer.imported
      const importLine = moved === undefined ? '' : `\n${t('team.imported', { name: moved.name, files: moved.files, migrated: moved.migrated, errors: moved.errors, warnings: moved.warnings })}`
      const prText = outcome.answer.pr?.pr !== undefined
        ? t('team.createdPr', { number: outcome.answer.pr.pr.number })
        : outcome.answer.prError !== undefined ? t('team.createdNoPr', { reason: outcome.answer.prError }) : t('team.createdNext')
      store.setNotice({ kind: outcome.answer.prError === undefined ? 'ok' : 'error', text: `${t('team.created', { name: outcome.answer.record.wikiName, branch: outcome.answer.record.branch })} ${prText}${outcome.opened ? '' : `\n${manualText(outcome, t)}`}${importLine}${init === undefined ? '' : `\n${init.text}`}` })
      onClose()
    }, (failure: unknown) => {
      setBusy(false)
      setError((failure as Error).message)
    })
  }
  return (
    <div style={st('backdrop')} role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <form style={st('twModal')} role="dialog" aria-label={t('team.newTitle')} onSubmit={(event) => { event.preventDefault(); submit() }}>
        <div style={st('header')}>
          <h2 style={st('title')}>{t('team.newTitle')}</h2>
          <span style={st('twSpacer')} />
          <Button disabled={busy} ariaLabel={t('dialog.close')} onClick={onClose}>×</Button>
        </div>
        <div style={st('twModalBody')}>
          <label style={st('label')} htmlFor="okf-new-name">{t('team.newName')}</label>
          <input id="okf-new-name" style={st('input')} value={name} placeholder="Settlement Wiki" onChange={(event) => { setName(event.target.value) }} />
          <label style={st('label')} htmlFor="okf-new-folder">{t('team.newFolder')}</label>
          <input id="okf-new-folder" style={{ ...st('input'), fontFamily: 'ui-monospace, monospace' }} value={shownFolder} onChange={(event) => { setFolderTouched(true); setFolder(event.target.value) }} />
          <div style={st('note')}>{t('team.newWhere', { repo: data.team?.name ?? '', path })}</div>
          <label style={st('label')} htmlFor="okf-new-repo">{t('team.newRepo')}</label>
          <RepoFields id="okf-new-repo" values={repoFields} onChange={setRepoFields} t={t} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <div>
              <label style={st('label')} htmlFor="okf-new-owner">{t('team.newOwner')}</label>
              <input id="okf-new-owner" style={st('input')} value={owner} placeholder="@alice" onChange={(event) => { setOwner(event.target.value) }} />
            </div>
            <div>
              <label style={st('label')} htmlFor="okf-new-summary">{t('team.newSummary')}</label>
              <input id="okf-new-summary" style={st('input')} value={summary} onChange={(event) => { setSummary(event.target.value) }} />
            </div>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 10, fontSize: 13, opacity: repos.length === 0 ? 0.5 : 1 }}>
            <input type="checkbox" checked={initialize && repos.length > 0} disabled={repos.length === 0} onChange={(event) => { setInitialize(event.target.checked) }} />
            <span>{t('team.newInitialize')}<br /><span style={st('note')}>{t('team.newInitializeHint')}</span></span>
          </label>
          <label style={st('label')} htmlFor="okf-new-template">{t('team.newTemplate')}</label>
          <select id="okf-new-template" style={{ ...st('select'), maxWidth: '100%' }} value={template} onChange={(event) => { pickTemplate(event.target.value) }}>
            {data.wikis.map(wiki => <option key={wiki.folder} value={`copy:${wiki.folder}`}>{t('team.templateCopy', { name: wiki.name })}</option>)}
            <option value="default">{t('team.templateDefault')}</option>
            {locals.length > 0 && (
              <optgroup label={t('team.templateImportGroup')}>
                {locals.map(entry => <option key={entry.id} value={`import:${entry.id}`}>{t('team.templateImport', { name: entry.name })}</option>)}
              </optgroup>
            )}
          </select>
          {importing !== undefined && <div style={st('note')}>{t('team.importHint', { path: importing.root })}</div>}
          <ol style={st('twSteps')}>
            <li>{t('team.newStep1', { branch: `wiki/new-${shownFolder || '…'}-…` })}</li>
            <li>{t('team.newStep2')}</li>
            <li>{t('team.newStep3')}</li>
          </ol>
          {error !== undefined && <div style={st('error')}>{error}</div>}
        </div>
        <div style={st('twModalFoot')}>
          <Button disabled={busy} onClick={onClose}>{t('add.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={busy || name.trim() === '' || shownFolder === ''}>{busy ? t('team.creating') : t('team.create')}</Button>
        </div>
      </form>
    </div>
  )
}

/**
 * The folder a name suggests.
 * @param name - the wiki name.
 * @returns lowercase ASCII with dashes; a trailing "wiki" is dropped.
 */
export function slugify(name: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-?wiki$/, '').slice(0, 40)
}

/**
 * The maintenance record a session works in, if any.
 * @param state - the store state.
 * @param sessionId - the session.
 * @returns the library entry and its record.
 */
function maintenanceOf(state: OkfState, sessionId: string): { entry: LibraryEntry, record: MaintainRecord | undefined } | undefined {
  const bundleId = state.selections[sessionId]?.bundleId
  if (bundleId === undefined || bundleId === null) return undefined
  const entry = state.library.entries.find(candidate => candidate.id === bundleId)
  if (entry?.team === undefined) return undefined
  const data = state.team.status.data
  const id = entry.team.maintainId
  const record = data?.maintains.find(candidate => candidate.id === id) ?? data?.finished?.find(candidate => candidate.id === id)
  return { entry, record }
}

/**
 * The part of DSH's session input (the `inputActions` and `useInput` standard
 * props of a session slot) the button uses. Absent on older Harness builds.
 */
export interface SessionInputProps {
  readonly inputActions?: { readonly setDraft?: (text: string) => void, readonly submit?: () => void } | undefined
  readonly useInput?: (<V>(select: (state: { readonly draft?: string }) => V) => V) | undefined
}

/** Props of {@link MaintainButton}. */
export type MaintainButtonProps = OkfInjected & SessionInputProps & { readonly sessionId: string, readonly t: T, readonly compact?: boolean | undefined }

/**
 * Let the Open pull request dialog put a prompt to this session's agent, by
 * typing it into the session's message box and sending it.
 * @param store - the store.
 * @param maintainId - the round the session works in.
 * @param props - DSH's session input props.
 */
function useAgentAsker(store: OkfStore, maintainId: string | undefined, { inputActions, useInput }: SessionInputProps): void {
  // The hook is a prop that stays the same for the slot's life, so calling it conditionally is stable.
  const typed = useInput === undefined ? undefined : useInput(state => state.draft ?? '')
  const typedRef = useRef(typed)
  typedRef.current = typed
  const setDraft = inputActions?.setDraft
  const submit = inputActions?.submit
  useEffect(() => {
    if (maintainId === undefined || setDraft === undefined || submit === undefined) return undefined
    const ask: AgentAsker = (prompt) => {
      if ((typedRef.current ?? '').trim() !== '') return 'composer-busy'
      setDraft(prompt)
      submit()
      return 'sent'
    }
    return store.registerAgentAsker(maintainId, ask)
  }, [store, maintainId, setDraft, submit])
}

/**
 * In a maintenance session: Open pull request (or the pull request's number).
 * @param props - store, session id, translate seat.
 * @returns the button, or nothing outside a maintenance session.
 */
export function MaintainButton({ store, sessionId, t, compact = false, inputActions, useInput }: MaintainButtonProps): ReactNode {
  const state = useOkf(store)
  useEffect(() => { void store.loadSelection(sessionId) }, [store, sessionId])
  const found = maintenanceOf(state, sessionId)
  useAgentAsker(store, found?.entry.team?.maintainId, { inputActions, useInput })
  useEffect(() => {
    if (found !== undefined && state.team.status.status === 'idle') void store.loadTeam()
  }, [store, found, state.team.status.status])
  // The session points at an entry this page's list does not have yet (it was
  // just made for a new project wiki): read the list again instead of waiting
  // for a reload.
  const bundleId = state.selections[sessionId]?.bundleId
  const unknown = typeof bundleId === 'string' && state.library.status !== 'loading'
    && !state.library.entries.some(candidate => candidate.id === bundleId)
  const asked = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!unknown || asked.current === bundleId) return
    asked.current = bundleId
    void store.refreshLibrary()
  }, [store, unknown, bundleId])
  // While its pull request is open, notice when it merges (e.g. on GitHub)
  // even when the Team Wiki page is not open: on coming back, every few minutes.
  const waiting = found?.record?.pr !== undefined && found.record.closed === undefined
  useEffect(() => {
    if (!waiting) return
    const check = (): void => { if (store.getSnapshot().team.pulls.status !== 'loading') void store.loadPulls() }
    window.addEventListener('focus', check)
    const timer = window.setInterval(check, PR_POLL_MS)
    return () => {
      window.removeEventListener('focus', check)
      window.clearInterval(timer)
    }
  }, [store, waiting])
  // The round is over, but the session may keep editing: look for edits made
  // since its pull request now and then, so Open pull request comes back for them.
  const finishedId = found?.record?.closed === undefined ? undefined : found.record.id
  useEffect(() => {
    if (finishedId === undefined) return
    const check = (): void => { if (store.getSnapshot().team.changes[finishedId]?.status !== 'loading') void store.loadChanges(finishedId) }
    check()
    window.addEventListener('focus', check)
    const timer = window.setInterval(check, LEFTOVER_POLL_MS)
    return () => {
      window.removeEventListener('focus', check)
      window.clearInterval(timer)
    }
  }, [store, finishedId])
  if (found === undefined) return null
  const pr = found.record?.pr
  const closed = found.record?.closed
  if (closed !== undefined) {
    const leftover = finishedId !== undefined && state.team.changes[finishedId]?.data?.leftover === true
    // Edits since the pull request merged or closed: they go into a new round and pull request.
    if (leftover) {
      return (
        <Button
          variant={compact ? undefined : 'primary'}
          style={compact ? { minHeight: 26, borderColor: 'transparent' } : { minHeight: 26 }}
          title={t('team.leftoverHint')}
          onClick={() => { store.openPrDialog(found.entry.team?.maintainId) }}
        >
          {t('team.openPr')}
        </Button>
      )
    }
    // Nothing left to open; a click looks again.
    return (
      <Button
        variant={compact ? undefined : 'primary'}
        style={compact ? { minHeight: 26, borderColor: 'transparent' } : { minHeight: 26 }}
        title={t('team.roundDoneHint')}
        onClick={() => { store.openPrDialog(found.entry.team?.maintainId) }}
      >
        {pr === undefined ? t('team.roundClosed') : t(closed === 'merged' ? 'team.prMerged' : 'team.prClosed', { number: pr.number })}
      </Button>
    )
  }
  return (
    <Button
      variant={compact ? undefined : 'primary'}
      style={compact ? { minHeight: 26, borderColor: 'transparent' } : { minHeight: 26 }}
      title={t('team.prButtonHint')}
      onClick={() => { store.openPrDialog(found.entry.team?.maintainId) }}
    >
      {pr === undefined ? t('team.openPr') : t('team.prNumber', { number: pr.number })}
    </Button>
  )
}

/** Props of {@link OpenPrDialog}. */
export type OpenPrDialogProps = OkfInjected & { readonly t: T }

/**
 * The Open pull request dialog for one maintenance workspace.
 * @param props - store and translate seat.
 * @returns the dialog while open, else nothing.
 */
export function OpenPrDialog({ store, t }: OpenPrDialogProps): ReactNode {
  const state = useOkf(store)
  const maintainId = state.team.prDialog?.maintainId
  if (maintainId === undefined) return null
  return <OpenPrBody key={maintainId} store={store} state={state} maintainId={maintainId} t={t} />
}

/**
 * The dialog's body.
 * @param props - store, state, the workspace.
 * @returns the dialog.
 */
function OpenPrBody({ store, state, maintainId, t }: { readonly store: OkfStore, readonly state: OkfState, readonly maintainId: string, readonly t: T }): ReactNode {
  // A finished round's later edits move to a new round when sent: the dialog follows it.
  const [active, setActive] = useState(maintainId)
  const changes = state.team.changes[active]
  const data = state.team.status.data
  const record = data?.maintains.find(candidate => candidate.id === active) ?? data?.finished?.find(candidate => candidate.id === active) ?? changes?.data?.record
  const leftover = changes?.data?.leftover === true
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [result, setResult] = useState<OpenPrAnswer | undefined>(undefined)
  const [prefilled, setPrefilled] = useState(false)
  // Its pull request merged or closed and nothing was edited since: the round is done, there is nothing to open.
  const finished = record?.closed ?? changes?.data?.record.closed
  const closed = finished !== undefined && !leftover && result === undefined ? finished : undefined
  useEffect(() => { void store.loadChanges(active) }, [store, active])
  // A new pull request: no round yet, or the finished round's later edits.
  const fresh = record?.pr === undefined || (leftover && record.closed !== undefined)
  // Prefill once: the agent's title and summary when it wrote one, else one built from the changed pages. The user edits from there.
  const suggested = changes?.data?.suggested
  const drafted = changes?.data?.drafted
  const [source, setSource] = useState<'agent' | 'rules' | undefined>(undefined)
  const takesTitle = record?.pr === undefined || leftover
  useEffect(() => {
    if (prefilled || changes?.data === undefined) return
    const pick = drafted ?? suggested
    if (pick === undefined) return
    setPrefilled(true)
    setSource(drafted === undefined ? 'rules' : 'agent')
    setSummary(current => (current.trim() === '' ? pick.summary : current))
    if (takesTitle) setTitle(current => (current.trim() === '' ? pick.title : current))
  }, [prefilled, changes?.data, drafted, suggested, takesTitle])
  // Ask the agent: the prompt goes to the session's agent, and the dialog looks for its answer until it comes.
  const asker = store.agentAsker(active)
  const [asking, setAsking] = useState<string | undefined>(undefined)
  const [askNote, setAskNote] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (asking === undefined) return undefined
    const timer = window.setInterval(() => { void store.loadChanges(active) }, DRAFT_POLL_MS)
    const giveUp = window.setTimeout(() => {
      setAsking(undefined)
      setAskNote(t('team.prAskTimeout'))
    }, DRAFT_WAIT_MS)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(giveUp)
    }
  }, [store, active, asking, t])
  useEffect(() => {
    if (asking === undefined || drafted === undefined || drafted.at < asking) return
    setAsking(undefined)
    setPrefilled(true)
    setSource('agent')
    setSummary(drafted.summary)
    if (takesTitle) setTitle(drafted.title)
    setAskNote(t('team.prAskFilled'))
  }, [asking, drafted, takesTitle, t])
  const ask = (): void => {
    if (asker === undefined || record === undefined) return
    const prompt = t('team.prAskPrompt', { name: record.wikiName, folder: record.wiki, base: data?.baseBranch ?? 'main' })
    if (asker(prompt) === 'composer-busy') {
      setAskNote(t('team.prAskBusy'))
      return
    }
    setAsking(new Date().toISOString())
    setAskNote(t('team.prAskSent'))
  }
  const useRules = (): void => {
    if (suggested === undefined) return
    setSource('rules')
    setSummary(suggested.summary)
    if (takesTitle) setTitle(suggested.title)
  }
  const time = (iso: string): string => {
    const date = new Date(iso)
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  }
  const close = (): void => { if (!busy) store.openPrDialog(undefined) }
  const submit = (): void => {
    setBusy(true)
    setError(undefined)
    store.openPr(active, { ...title.trim() === '' ? {} : { title: title.trim() }, ...summary.trim() === '' ? {} : { summary: summary.trim() } }).then((answer) => {
      setBusy(false)
      setResult(answer)
      const next = answer.round ?? active
      if (next !== active) setActive(next)
      void store.loadChanges(next)
    }, (failure: unknown) => {
      setBusy(false)
      setError((failure as Error).message)
    })
  }
  const files = changes?.data?.files ?? []
  // What the pull request carries: the wiki's files, and AGENTS.md (which always waits for a person).
  const inside = record === undefined ? files : files.filter(file => file.path.startsWith(`${record.wiki}/`) || file.path === 'AGENTS.md')
  return (
    <div style={st('backdrop')} role="presentation" onClick={(event) => { if (event.target === event.currentTarget) close() }}>
      <div style={st('twModal')} role="dialog" aria-label={t('team.openPr')}>
        <div style={st('header')}>
          <BookIcon />
          <h2 style={st('title')}>{fresh ? t('team.openPr') : t('team.updatePr', { number: record.pr.number })}</h2>
          <span style={st('twRepo')}>{record?.wikiName ?? ''}</span>
          <span style={st('twSpacer')} />
          <Button disabled={busy} ariaLabel={t('dialog.close')} onClick={close}>×</Button>
        </div>
        <div style={st('twModalBody')}>
          {closed !== undefined && (
            <div style={{ ...st('form'), marginTop: 4 }}>
              {record?.pr === undefined
                ? <span style={st('success')}>{t('team.roundClosed')}</span>
                : <a style={st('twLink')} href={record.pr.url} target="_blank" rel="noreferrer">{t(closed === 'merged' ? 'team.prMerged' : 'team.prClosed', { number: record.pr.number })}</a>}
              <div style={st('note')}>{t('team.roundDoneHint')}</div>
            </div>
          )}
          {closed === undefined && <>
          {leftover && record?.closed !== undefined && <div style={st('note')}>{t('team.leftoverNote', { pr: record.pr === undefined ? t('team.roundClosed') : t(record.closed === 'merged' ? 'team.prMerged' : 'team.prClosed', { number: record.pr.number }) })}</div>}
          {record !== undefined && !(leftover && record.closed !== undefined) && <div style={st('note')}>{t('team.prBranch', { branch: record.branch, folder: record.wiki })}</div>}
          <div style={{ ...st('group'), marginTop: 8 }}>{t('team.changedFiles', { count: inside.length })}</div>
          {changes?.status === 'loading' && changes.data === undefined && <div style={st('muted')}>{t('preview.loading')}</div>}
          {changes?.status === 'failed' && <div style={st('error')}>{changes.error}</div>}
          {changes?.data !== undefined && inside.length === 0 && <div style={st('muted')}>{t('team.noChanges')}</div>}
          {inside.slice(0, 40).map(file => (
            <div key={file.path} style={{ ...st('row'), fontSize: 12 }}>
              <span style={sx('badge', file.status === 'deleted' ? 'badgeError' : file.status === 'added' ? 'badgeOk' : undefined)}>{file.status}</span>
              <span style={st('twMono')}>{record === undefined || !file.path.startsWith(`${record.wiki}/`) ? file.path : file.path.slice(record.wiki.length + 1)}</span>
              {file.review === 'reviewed' && <span style={sx('badge', 'badgeWarn')}>{t('team.reviewedEdited')}</span>}
              {file.path === 'AGENTS.md' && <span style={sx('badge', 'badgeWarn')} title={t('team.agentsNeedsReviewHint')}>{t('team.agentsNeedsReview')}</span>}
            </div>
          ))}
          {files.length > inside.length && <div style={st('note')}>{t('team.outsideFiles', { count: files.length - inside.length })}</div>}
          <label style={st('label')} htmlFor="okf-pr-title">{t('team.prTitle')}</label>
          <input id="okf-pr-title" style={st('input')} value={title} placeholder={fresh ? t('team.prTitleDefault', { name: record?.wikiName ?? '' }) : t('team.prTitleKeep')} onChange={(event) => { setTitle(event.target.value) }} />
          <label style={st('label')} htmlFor="okf-pr-summary">{t('team.prSummary')}</label>
          <textarea id="okf-pr-summary" style={{ ...sx('input', 'twTextarea'), minHeight: 160 }} value={summary} onChange={(event) => { setSummary(event.target.value) }} />
          <div style={{ ...st('row'), flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            {source === 'agent' && drafted !== undefined && <span style={sx('badge', drafted.stale === true ? 'badgeWarn' : 'badgeBrand')} data-okf="pr-source">{t(drafted.stale === true ? 'team.prFromAgentStale' : 'team.prFromAgent', { time: time(drafted.at) })}</span>}
            {source === 'rules' && <span style={st('badge')} data-okf="pr-source">{t('team.prFromRules')}</span>}
            {asker !== undefined && data?.agentDraft === true && (asking === undefined
              ? <Button disabled={busy || inside.length === 0} title={t('team.prAskHint')} onClick={ask}>{drafted === undefined ? t('team.prAsk') : t('team.prAskAgain')}</Button>
              : <>
                  <span style={st('muted')}>{t('team.prAsking')}</span>
                  <Button onClick={() => { setAsking(undefined); setAskNote(undefined) }}>{t('team.prAskCancel')}</Button>
                </>)}
            {source === 'agent' && suggested !== undefined && asking === undefined && <Button disabled={busy} onClick={useRules}>{t('team.prUseRules')}</Button>}
          </div>
          {asker === undefined && data?.agentDraft === true && drafted === undefined && <div style={st('note')}>{t('team.prAskNoSession')}</div>}
          {askNote !== undefined && <div style={st('note')}>{askNote}</div>}
          <p style={st('note')}>{t('team.prExplain')}</p>
          {error !== undefined && <div style={st('error')}>{error}</div>}
          {result !== undefined && <PrResult result={result} t={t} />}
          </>}
        </div>
        <div style={st('twModalFoot')}>
          <Button disabled={busy} onClick={close}>{result === undefined && closed === undefined ? t('add.cancel') : t('dialog.close')}</Button>
          {closed === undefined && <Button variant="primary" disabled={busy} onClick={submit}>{busy ? t('team.prBusy') : fresh ? t('team.openPr') : t('team.updatePrShort')}</Button>}
        </div>
      </div>
    </div>
  )
}

/**
 * What Open pull request did.
 * @param props - the answer.
 * @returns the summary.
 */
function PrResult({ result, t }: { readonly result: OpenPrAnswer, readonly t: T }): ReactNode {
  return (
    <div style={{ ...st('form'), marginTop: 10 }}>
      <div style={st('row')}>
        {result.pr === undefined
          ? <span style={st('success')}>{t('team.pushed', { branch: result.branch })}</span>
          : <a style={st('twLink')} href={result.pr.url} target="_blank" rel="noreferrer">{result.pr.reused ? t('team.prUpdated', { number: result.pr.number }) : t('team.prOpened', { number: result.pr.number })}</a>}
        <span style={sx('badge', result.eligible ? 'badgeOk' : 'badgeWarn')}>{result.eligible ? t('team.eligible') : t('team.needsHuman')}</span>
      </div>
      {!result.eligible && result.reasons.length > 0 && <ul style={st('twReasons')}>{result.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      {result.stamped.length > 0 && <div style={st('note')}>{t('team.stamped', { pages: result.stamped.join(', ') })}</div>}
      {result.notes.map(note => <div key={note} style={st('note')}>{note}</div>)}
    </div>
  )
}
