/**
 * The Team Wiki page: a sidebar entry (`sidebar.panellist`) that shows a
 * `main` panel listing the team wiki repository's project wikis, their review
 * counts and open pull requests, with New project wiki and Maintain (each opens
 * a session in its own maintenance workspace). The All bundles tab is the
 * plugin's existing library.
 *
 * Two helpers ride along in a maintenance session: a header button that opens
 * the Open pull request dialog, and that dialog itself (in `shell.overlay`).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PanelIconProps, Translate } from '../types/contract.ts'
import type { LibraryEntry, MaintainAnswer, MaintainRecord, OpenPrAnswer, ProjectWiki, PullView, ReposAnswer, ReviewAnswer, SyncedRepo, TeamStatus, WikiPage } from '../types/okf.ts'
import { BookIcon, Button, useOkf } from './components.tsx'
import type { OkfInjected } from './components.tsx'
import type { OkfKey } from './locales.ts'
import type { AgentAsker, OkfState, OkfStore, OpenOutcome } from './store.ts'
import { st, sx } from './styles.ts'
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

/**
 * The page.
 * @param props - store and translate seat.
 * @returns the page.
 */
export function TeamWikiPage({ store, t }: TeamWikiPageProps): ReactNode {
  const state = useOkf(store)
  const team = state.team
  const [tab, setTab] = useState<'wikis' | 'bundles'>('wikis')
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
        <ConnectForm store={store} t={t} current={data.team} onDone={() => { setChangingRepo(false) }} onCancel={data.team === undefined ? undefined : () => { setChangingRepo(false) }} />
      </div>
    )
  }
  const busy = team.status.status === 'loading'
  return (
    <div style={st('twPage')}>
      <PageHeader t={t} repo={data.team.name} branch={data.baseBranch}>
        <Button disabled={busy} title={data.refreshedAt === undefined ? undefined : t('team.refreshedAt', { at: new Date(data.refreshedAt).toLocaleString() })} onClick={() => { void store.refreshTeam() }}>{busy ? t('team.refreshing') : t('team.refresh')}</Button>
        <Button onClick={() => { setChangingRepo(true) }}>{t('team.changeRepo')}</Button>
        {data.allowDiscard === true && <Button title={t('team.resetHint')} onClick={() => { setResetting(true) }}>{t('team.reset')}</Button>}
        {data.empty !== true && <Button variant="primary" onClick={() => { setCreating(true) }}>{t('team.new')}</Button>}
      </PageHeader>
      <div style={st('twTabs')} role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'wikis'} style={sx('twTab', tab === 'wikis' && 'twTabActive')} onClick={() => { setTab('wikis') }}>{t('team.tabWikis')}</button>
        <button type="button" role="tab" aria-selected={tab === 'bundles'} style={sx('twTab', tab === 'bundles' && 'twTabActive')} onClick={() => { setTab('bundles') }}>{t('team.tabBundles')}</button>
      </div>
      {resetting && <ResetControl store={store} data={data} t={t} onClose={() => { setResetting(false) }} />}
      {team.notice !== undefined && <Notice store={store} notice={team.notice} t={t} />}
      {!data.hasToken && data.team.provider === 'github' && <div style={{ ...st('note'), margin: '8px 22px 0' }}>{t('team.noToken')}</div>}
      {!data.hasToken && data.team.provider === 'azure-devops' && <div style={{ ...st('note'), margin: '8px 22px 0' }}>{t('team.noTokenAzure')}</div>}
      {tab === 'wikis'
        ? <WikisTab store={store} state={state} data={data} t={t} onCreate={() => { setCreating(true) }} />
        : <BundlesTab store={store} entries={state.library.entries} t={t} />}
      {creating && <NewWikiDialog store={store} data={data} t={t} onClose={() => { setCreating(false) }} />}
    </div>
  )
}

/**
 * The page header.
 * @param props - repository name, base branch, header actions.
 * @returns the header.
 */
function PageHeader({ t, repo, branch, children }: { readonly t: T, readonly repo?: string | undefined, readonly branch?: string | undefined, readonly children?: ReactNode }): ReactNode {
  return (
    <div style={st('twHeader')}>
      <h1 style={st('twTitle')}>{t('team.title')}</h1>
      {repo !== undefined && <span style={st('twRepo')} title={repo}>· {repo}{branch === undefined ? '' : ` (${branch})`}</span>}
      <span style={st('twSpacer')} />
      {children}
    </div>
  )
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
 * Open pull requests that touch a project wiki.
 * @param pulls - all listed pull requests.
 * @param folder - the wiki.
 * @returns its pull requests.
 */
function pullsOf(pulls: readonly PullView[] | undefined, folder: string): PullView[] {
  return (pulls ?? []).filter(pull => pull.wikis.includes(folder))
}

/**
 * The Project wikis tab: list on the left, the selected wiki on the right.
 * @param props - store, state, status.
 * @returns the tab.
 */
function WikisTab({ store, state, data, t, onCreate }: { readonly store: OkfStore, readonly state: OkfState, readonly data: TeamStatus, readonly t: T, readonly onCreate: () => void }): ReactNode {
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const pulls = state.team.pulls.data?.pulls
  // A wiki being created is not on the base branch yet; its workspace still shows.
  const pending = data.maintains.filter(record => record.isNew === true && !data.wikis.some(wiki => wiki.folder === record.wiki))
  // Until the user picks one, show the wiki with work in flight.
  const current = data.wikis.find(wiki => wiki.folder === selected)
    ?? data.wikis.find(wiki => wiki.maintainId !== undefined || pullsOf(pulls, wiki.folder).length > 0)
    ?? data.wikis[0]
  if (data.empty === true) return <EmptyHub store={store} data={data} t={t} />
  if (data.wikis.length === 0 && pending.length === 0) {
    return (
      <div style={st('empty')}>
        <p>{t('team.noWikis', { root: data.team?.root || '/' })}</p>
        <Button variant="primary" onClick={onCreate}>{t('team.new')}</Button>
      </div>
    )
  }
  return (
    <div style={st('twBody')}>
      <div style={st('twList')}>
        {data.wikis.map((wiki) => {
          const open = pullsOf(pulls, wiki.folder).length
          return (
            <button key={wiki.folder} type="button" style={sx('twCard', current?.folder === wiki.folder && 'twCardActive')} onClick={() => { setSelected(wiki.folder) }}>
              <div style={st('twCardName')}>
                <span>{wiki.name}</span>
                {wiki.maintainId !== undefined && <span style={sx('badge', 'badgeBrand')}>{t('team.beingMaintained')}</span>}
                {wiki.code?.some(item => item.behind === true) === true && <span style={sx('badge', 'badgeWarn')} title={codeTitle(wiki, t)}>{t('team.codeUpdated')}</span>}
              </div>
              <div style={st('twMono')}>{wiki.folder}/{wiki.owner === undefined ? '' : ` · ${wiki.owner}`}</div>
              {wiki.summary !== undefined && <div style={{ ...st('twMeta'), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={wiki.summary}>{wiki.summary}</div>}
              <div style={st('twMeta')}>
                {wiki.missing === true ? t('team.missing') : t('team.cardMeta', { pages: wiki.stats.pages, unreviewed: wiki.stats.unreviewed })}
                {open > 0 && ` · ${t('team.cardPrs', { count: open })}`}
              </div>
            </button>
          )
        })}
        {pending.map(record => <PendingCard key={record.id} store={store} record={record} allowDiscard={data.allowDiscard === true} t={t} />)}
      </div>
      <div style={st('twDetail')}>
        {current === undefined
          ? <div style={st('empty')}>{t('team.pickWiki')}</div>
          : <WikiDetailPane key={current.folder} store={store} state={state} data={data} wiki={current} t={t} />}
      </div>
    </div>
  )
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
    <div style={{ ...st('note'), display: 'flex', flexDirection: 'column', gap: 6, margin: '8px 22px 0' }}>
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
  if (!open) return <Button style={{ minHeight: 24 }} title={t('team.discardHint')} onClick={() => { setOpen(true); setTyped(''); setUnsaved(undefined); setError(undefined) }}>{t('team.discard')}</Button>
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

/**
 * A new project wiki not on the base branch yet: its workspace, and its
 * pull request once opened (else the Open pull request button).
 * @param props - store, the workspace record.
 * @returns the card.
 */
function PendingCard({ store, record, allowDiscard, t }: { readonly store: OkfStore, readonly record: MaintainRecord, readonly allowDiscard: boolean, readonly t: T }): ReactNode {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const open = (): void => {
    setBusy(true)
    setError(undefined)
    store.maintainWiki(record.wiki).then((outcome) => {
      setBusy(false)
      if (!outcome.opened) setError(manualText(outcome, t))
    }, (failure: unknown) => {
      setBusy(false)
      setError((failure as Error).message)
    })
  }
  return (
    <div style={{ ...st('twCard'), cursor: 'default' }}>
      <div style={st('twCardName')}><span>{record.wikiName}</span><span style={sx('badge', 'badgeWarn')}>{t('team.pendingWiki')}</span></div>
      <div style={st('twMono')}>{record.wiki}</div>
      <div style={st('twMeta')}>{record.pr === undefined ? t('team.pendingNoPr') : <a style={st('twLink')} href={record.pr.url} target="_blank" rel="noreferrer">{t('team.prNumber', { number: record.pr.number })}</a>}</div>
      <div style={{ ...st('row'), marginTop: 6 }}>
        {record.pr === undefined && <Button variant="primary" style={{ minHeight: 24 }} title={t('team.pendingOpenPrHint')} onClick={() => { store.openPrDialog(record.id) }}>{t('team.openPr')}</Button>}
        <Button style={{ minHeight: 24 }} disabled={busy} title={t('team.maintainHint')} onClick={open}>{busy ? t('team.opening') : t('team.maintainOpen')}</Button>
        {allowDiscard && <DiscardControl store={store} folder={record.wiki} t={t} />}
      </div>
      {error !== undefined && <div style={{ ...st('error'), marginTop: 6 }}>{error}</div>}
    </div>
  )
}

/**
 * One project wiki: actions, counts, and its pull requests and pages.
 * @param props - store, state, the wiki.
 * @returns the pane.
 */
function WikiDetailPane({ store, state, data, wiki, t }: { readonly store: OkfStore, readonly state: OkfState, readonly data: TeamStatus, readonly wiki: ProjectWiki, readonly t: T }): ReactNode {
  const [tab, setTab] = useState<'pulls' | 'pages' | 'review'>('pulls')
  const [busy, setBusy] = useState<'maintain' | 'preview' | 'publish' | 'sync' | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [editingRepos, setEditingRepos] = useState(false)
  const detail = state.team.wikis[wiki.folder]
  useEffect(() => {
    if (detail === undefined || detail.status === 'idle') void store.loadWiki(wiki.folder)
  }, [store, wiki.folder, detail])
  const pulls = pullsOf(state.team.pulls.data?.pulls, wiki.folder)
  const record = data.maintains.find(candidate => candidate.id === wiki.maintainId)
  const maintain = (): void => {
    setBusy('maintain')
    setError(undefined)
    store.maintainWiki(wiki.folder).then((outcome) => {
      setBusy(undefined)
      if (!outcome.opened) setError(manualText(outcome, t))
    }, (failure: unknown) => {
      setBusy(undefined)
      setError((failure as Error).message)
    })
  }
  const syncCode = (): void => {
    setBusy('sync')
    setError(undefined)
    store.syncWiki(wiki.folder).then((outcome) => {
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
    }, (failure: unknown) => {
      setBusy(undefined)
      setError((failure as Error).message)
    })
  }
  const publish = (): void => {
    setBusy('publish')
    setError(undefined)
    store.publishWiki(wiki.folder).then((answer) => {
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
    }, (failure: unknown) => {
      setBusy(undefined)
      setError((failure as Error).message)
    })
  }
  const preview = (): void => {
    setBusy('preview')
    setError(undefined)
    store.previewWiki(wiki.folder).then(() => { setBusy(undefined) }, (failure: unknown) => {
      setBusy(undefined)
      setError((failure as Error).message)
    })
  }
  const repos = wiki.roundRepos ?? wiki.repos ?? []
  const reposSaved = (answer: ReposAnswer, read: boolean): void => {
    setEditingRepos(false)
    store.setNotice({ kind: 'ok', text: t('team.reposSaved', { branch: answer.record.branch }) })
    if (read) syncCode()
  }
  const pages = detail?.data?.pages ?? []
  const needsReview = pages.filter(page => page.review === 'unreviewed' || page.overdue)
  return (
    <div>
      <div style={st('twDetailHead')}>
        <div style={{ flex: '1 1 240px', minWidth: 0 }}>
          <h2 style={st('twDetailName')}>{wiki.name}</h2>
          <div style={st('twMono')}>{wiki.folder}/</div>
          {wiki.summary !== undefined && <div style={{ ...st('twMeta'), marginTop: 4 }}>{wiki.summary}</div>}
          <div style={{ ...st('note'), marginTop: 4 }}>
            {wiki.owner !== undefined && <span>{t('team.owner', { owner: wiki.owner })} · </span>}
            {wiki.published === undefined
              ? <span>{t('team.notPublished')}</span>
              : <span title={wiki.published.path}>{wiki.published.updated === undefined ? t('team.published') : t('team.publishedAt', { at: wiki.published.updated })}</span>}
            {!wiki.registered && <span> · {t('team.notRegistered')}</span>}
          </div>
          <div style={{ ...st('note'), marginTop: 4, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <span>{t('team.codeRepos')}</span>
            {repos.length === 0 && <span>{t('team.noRepos')}</span>}
            {repos.map(repo => <RepoLink key={repo} repo={repo} wiki={wiki} t={t} />)}
            <Button style={{ minHeight: 22 }} disabled={busy !== undefined || wiki.missing === true} title={t('team.editReposHint')} onClick={() => { setEditingRepos(true) }}>{repos.length === 0 ? t('team.addRepo') : t('team.editRepos')}</Button>
          </div>
          {record !== undefined && (
            <div style={{ ...st('note'), marginTop: 4 }}>
              {t('team.maintaining', { branch: record.branch })}
              {record.pr !== undefined && <> · <a style={st('twLink')} href={record.pr.url} target="_blank" rel="noreferrer">{t('team.prNumber', { number: record.pr.number })}</a></>}
            </div>
          )}
        </div>
        <div style={st('row')}>
          <Button variant="primary" disabled={busy !== undefined || wiki.missing === true} title={t('team.maintainHint')} onClick={maintain}>
            {busy === 'maintain' ? t('team.opening') : record === undefined ? t('team.maintain') : t('team.maintainOpen')}
          </Button>
          <Button disabled={busy !== undefined || wiki.missing === true || repos.length === 0} title={repos.length === 0 ? t('team.initNoRepo') : codeTitle(wiki, t)} onClick={syncCode}>{busy === 'sync' ? t('team.syncing') : t('team.sync')}</Button>
          <Button disabled={busy !== undefined || wiki.missing === true} title={t('team.publishHint')} onClick={publish}>{busy === 'publish' ? t('team.publishing') : t('team.publish')}</Button>
          <Button disabled={busy !== undefined || wiki.missing === true} title={t('team.previewHint')} onClick={preview}>{busy === 'preview' ? t('preview.loading') : t('team.preview')}</Button>
          {data.allowDiscard === true && record !== undefined && <DiscardControl store={store} folder={wiki.folder} t={t} />}
        </div>
      </div>
      {error !== undefined && <div style={{ ...st('error'), marginBottom: 12 }}>{error}</div>}
      <div style={st('twStats')}>
        <Stat label={t('team.statPages')} value={wiki.stats.pages} />
        <Stat label={t('team.statReviewed')} value={wiki.stats.reviewed} />
        <Stat label={t('team.statUnreviewed')} value={wiki.stats.unreviewed} />
        <Stat label={t('team.statOverdue')} value={wiki.stats.overdue} />
      </div>
      <div style={{ ...st('twTabs'), padding: 0, marginBottom: 6 }} role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'pulls'} style={sx('twTab', tab === 'pulls' && 'twTabActive')} onClick={() => { setTab('pulls') }}>{t('team.tabPulls', { count: pulls.length })}</button>
        <button type="button" role="tab" aria-selected={tab === 'pages'} style={sx('twTab', tab === 'pages' && 'twTabActive')} onClick={() => { setTab('pages') }}>{t('team.tabPages', { count: pages.length })}</button>
        <button type="button" role="tab" aria-selected={tab === 'review'} style={sx('twTab', tab === 'review' && 'twTabActive')} onClick={() => { setTab('review') }}>{t('team.tabReview', { count: needsReview.length })}</button>
      </div>
      {tab === 'pulls' && <PullList store={store} state={state} pulls={pulls} folder={wiki.folder} t={t} />}
      {tab !== 'pulls' && detail?.status === 'failed' && <div style={st('error')}>{detail.error}</div>}
      {tab !== 'pulls' && detail?.data === undefined && detail?.status !== 'failed' && <div style={st('empty')}>{t('preview.loading')}</div>}
      {tab === 'pages' && detail?.data !== undefined && <PageList pages={pages} t={t} empty={t('team.noPages')} />}
      {tab === 'review' && detail?.data !== undefined && <PageList pages={needsReview} t={t} empty={t('team.noReview')} onMark={paths => store.reviewPages(wiki.folder, paths).then((answer) => { store.setNotice(reviewNotice(answer, t)) })} />}
      {data.team !== undefined && <Pointer hub={data.team.url} wiki={wiki} t={t} />}
      {editingRepos && <ReposDialog store={store} wiki={wiki} repos={repos} t={t} onClose={() => { setEditingRepos(false) }} onSaved={reposSaved} />}
    </div>
  )
}

/**
 * One of a project's code repositories: its short name, and whether the wiki is behind it.
 * @param props - the repository, its project.
 * @returns the link (plain text when it is not a web URL).
 */
function RepoLink({ repo, wiki, t }: { readonly repo: string, readonly wiki: ProjectWiki, readonly t: T }): ReactNode {
  const web = webUrl(repo)
  const code = wiki.code?.find(item => item.repo === repo)
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      {/^https?:\/\//.test(web)
        ? <a style={st('twLink')} href={web} target="_blank" rel="noreferrer" title={repo}>{repoLabel(repo)}</a>
        : <span title={repo}>{repo}</span>}
      {wiki.repos?.includes(repo) !== true && <span style={sx('badge', 'badgeBrand')} title={t('team.repoPendingHint')}>{t('team.repoPending')}</span>}
      {code?.behind === true && <span style={sx('badge', 'badgeWarn')}>{code.recorded === undefined ? t('team.repoUnread') : t('team.codeUpdated')}</span>}
    </span>
  )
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
    <details style={{ marginTop: 18 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 500 }}>{t('team.pointerTitle')}</summary>
      <p style={st('note')}>{t('team.pointerHint')}</p>
      <pre style={{ ...st('mdPre'), whiteSpace: 'pre-wrap', marginTop: 6 }}>{text}</pre>
      <Button onClick={copy}>{copied ? t('team.copied') : t('team.copy')}</Button>
    </details>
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
 * One count tile.
 * @param props - label and value.
 * @returns the tile.
 */
function Stat({ label, value }: { readonly label: string, readonly value: number }): ReactNode {
  return (
    <div style={st('twStat')}>
      <div style={st('twStatValue')}>{value}</div>
      <div style={st('twStatLabel')}>{label}</div>
    </div>
  )
}

/**
 * The pull requests of a wiki.
 * @param props - store, state, the list.
 * @returns the list.
 */
function PullList({ store, state, pulls, folder, t }: { readonly store: OkfStore, readonly state: OkfState, readonly pulls: readonly PullView[], readonly folder: string, readonly t: T }): ReactNode {
  const answer = state.team.pulls
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const note = answer.data?.note
  const openSession = (): void => {
    setOpening(true)
    setError(undefined)
    store.maintainWiki(folder).then((outcome) => {
      setOpening(false)
      if (!outcome.opened) setError(manualText(outcome, t))
    }, (failure: unknown) => {
      setOpening(false)
      setError((failure as Error).message)
    })
  }
  return (
    <div>
      <div style={{ ...st('row'), justifyContent: 'space-between', margin: '6px 0' }}>
        <span style={st('muted')}>{answer.data === undefined ? '' : t('team.pullsAt', { at: new Date(answer.data.at).toLocaleTimeString() })}</span>
        <Button disabled={answer.status === 'loading'} onClick={() => { void store.loadPulls(true) }}>{answer.status === 'loading' ? t('team.refreshing') : t('team.refreshPulls')}</Button>
      </div>
      {answer.status === 'failed' && <div style={st('error')}>{answer.error}</div>}
      {note === 'not-github' && <div style={st('note')}>{t('team.pullsNotGithub')}</div>}
      {note?.startsWith('fetch-failed') === true && <div style={st('note')}>{t('team.pullsFetchFailed')}</div>}
      {error !== undefined && <div style={st('error')}>{error}</div>}
      {answer.data !== undefined && pulls.length === 0 && note === undefined && <div style={st('empty')}>{t('team.noPulls')}</div>}
      {pulls.map(pull => (
        <div key={pull.number} style={st('twRow')}>
          <div style={st('twRowMain')}>
            <div style={st('twRowTitle')}>
              <span>{pull.title}</span>
              <span style={st('muted')}>#{pull.number}</span>
              <PullBadge pull={pull} t={t} />
              {pull.draft && <span style={st('badge')}>{t('team.draft')}</span>}
            </div>
            <div style={st('twMeta')}>{t('team.pullMeta', { author: pull.author || '?', branch: pull.branch, files: pull.files, at: new Date(pull.updatedAt).toLocaleString() })}</div>
            {!pull.eligible && pull.reasons.length > 0 && (
              <ul style={st('twReasons')}>{pull.reasons.slice(0, 6).map(reason => <li key={reason}>{reason}</li>)}</ul>
            )}
          </div>
          <div style={st('row')}>
            {pull.maintainId !== undefined && <Button disabled={opening} onClick={openSession}>{opening ? t('team.opening') : t('team.openSession')}</Button>}
            <a style={{ ...st('button'), textDecoration: 'none' }} href={pull.url} target="_blank" rel="noreferrer">{t('team.reviewOnHost')}</a>
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * The verdict badge of a pull request.
 * @param props - the pull request.
 * @returns the badge.
 */
function PullBadge({ pull, t }: { readonly pull: PullView, readonly t: T }): ReactNode {
  if (pull.checks === 'failure') return <span style={sx('badge', 'badgeError')}>{t('team.checksFailed')}</span>
  if (!pull.eligible) return <span style={sx('badge', 'badgeWarn')}>{t('team.needsHuman')}</span>
  if (pull.checks === 'pending') return <span style={sx('badge', 'badgeOk')}>{t('team.eligibleRunning')}</span>
  return <span style={sx('badge', 'badgeOk')}>{t('team.eligible')}</span>
}

/**
 * Pages with their review state.
 * @param props - the pages.
 * @returns the list.
 */
function PageList({ pages, t, empty, onMark }: { readonly pages: readonly WikiPage[], readonly t: T, readonly empty: string, readonly onMark?: (paths: readonly string[]) => Promise<void> }): ReactNode {
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return needle === '' ? pages : pages.filter(page => `${page.title} ${page.path}`.toLowerCase().includes(needle))
  }, [pages, filter])
  if (pages.length === 0) return <div style={st('empty')}>{empty}</div>
  const mark = (paths: readonly string[], key: string): void => {
    if (onMark === undefined || paths.length === 0) return
    setBusy(key)
    setError(undefined)
    onMark(paths).then(() => {
      setBusy(undefined)
      setPicked(new Set())
    }, (failure: unknown) => {
      setBusy(undefined)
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
  const allShown = shown.length > 0 && shown.every(page => picked.has(page.path))
  return (
    <div>
      <input style={{ ...st('input'), margin: '6px 0' }} value={filter} placeholder={t('team.filterPages')} onChange={(event) => { setFilter(event.target.value) }} />
      {onMark !== undefined && (
        <div style={{ ...st('row'), margin: '2px 0 6px' }}>
          <label style={{ ...st('row'), gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={allShown} onChange={() => { setPicked(allShown ? new Set() : new Set(shown.map(page => page.path))) }} />
            <span style={st('note')}>{t('team.selectAll')}</span>
          </label>
          <Button variant="primary" disabled={busy !== undefined || picked.size === 0} title={t('team.markHint')} onClick={() => { mark([...picked], 'batch') }}>{busy === 'batch' ? t('team.marking') : t('team.markSelected', { count: picked.size })}</Button>
        </div>
      )}
      {error !== undefined && <div style={{ ...st('error'), marginBottom: 6 }}>{error}</div>}
      {shown.map(page => (
        <div key={page.path} style={st('twRow')}>
          {onMark !== undefined && <input type="checkbox" style={{ marginRight: 8 }} checked={picked.has(page.path)} onChange={() => { toggle(page.path) }} aria-label={page.title} />}
          <div style={st('twRowMain')}>
            <div style={st('twRowTitle')}>
              <span>{page.title}</span>
              {page.review === 'reviewed'
                ? <span style={sx('badge', 'badgeOk')}>{t('team.reviewedBy', { who: page.reviewer ?? '?', at: page.reviewedAt ?? '?' })}</span>
                : <span style={sx('badge', 'badgeWarn')}>{page.generatedBy === undefined ? t('team.unreviewed') : t('team.unreviewedBy', { who: page.generatedBy, at: page.generatedAt ?? '?' })}</span>}
              {page.overdue && <span style={sx('badge', 'badgeError')}>{page.stage === 'needs_review' ? 'needs review' : t('team.stale', { at: page.staleAfter ?? '?' })}</span>}
            </div>
            <div style={st('twMono')}>{page.path}{page.type === undefined ? '' : ` · ${page.type}`}</div>
          </div>
          {onMark !== undefined && <Button style={{ minHeight: 24 }} disabled={busy !== undefined} title={t('team.markHint')} onClick={() => { mark([page.path], page.path) }}>{busy === page.path ? t('team.marking') : t('team.markReviewed')}</Button>}
        </div>
      ))}
    </div>
  )
}

/**
 * The All bundles tab: the plugin's library.
 * @param props - store and entries.
 * @returns the tab.
 */
function BundlesTab({ store, entries, t }: { readonly store: OkfStore, readonly entries: readonly LibraryEntry[], readonly t: T }): ReactNode {
  return (
    <div style={{ ...st('twDetail'), flex: 1 }}>
      <div style={{ ...st('row'), justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={st('note')}>{t('team.bundlesHint')}</span>
        <Button onClick={() => { store.openDialog() }}>{t('add.open')}</Button>
      </div>
      {entries.length === 0 && <div style={st('empty')}>{t('library.empty')}</div>}
      {entries.map(entry => (
        <div key={entry.id} style={st('twRow')}>
          <div style={st('twRowMain')}>
            <div style={st('twRowTitle')}>
              <span>{entry.name}</span>
              <span style={st('badge')}>{entry.origin.kind === 'git' ? t('origin.git') : t('origin.local')}</span>
              {entry.team !== undefined && <span style={sx('badge', 'badgeBrand')}>{t('team.maintainBadge')}</span>}
              {entry.workspace !== undefined && entry.team === undefined && <span style={sx('badge', 'badgeBrand')}>{t('badge.editable')}</span>}
            </div>
            <div style={st('twMono')}>{entry.origin.kind === 'git' ? entry.origin.url : entry.root}</div>
          </div>
          <Button onClick={() => { store.openDialog({ bundleId: entry.id }) }}>{t('team.openInDialog')}</Button>
        </div>
      ))}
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
