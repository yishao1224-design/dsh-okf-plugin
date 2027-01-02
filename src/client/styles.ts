/**
 * Inline style table for the OKF chip and dialog.
 *
 * Same approach as the other dsh_plugins bundles: one object, no stylesheet,
 * every color a shell `--dsw-*` custom property so both themes work. Inline
 * styles cannot address `:hover`, so pressable controls merge explicit hover
 * and pressed entries in the components.
 */
import type { CSSProperties } from 'react'

const feedback = 'background-color 120ms ease, border-color 120ms ease, color 120ms ease, transform 90ms ease'
const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

const table: Readonly<Record<string, CSSProperties>> = {
  // ── session header chip ──
  chip: {
    display: 'inline-flex', alignItems: 'center', gap: 5, height: 26, maxWidth: 200, padding: '0 9px',
    borderWidth: 0.5, borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l3)', borderRadius: 7,
    background: 'transparent', color: 'var(--dsw-alias-label-secondary)', font: 'inherit', fontSize: 12,
    lineHeight: 1, whiteSpace: 'nowrap', cursor: 'pointer', userSelect: 'none', transition: feedback,
  },
  chipActive: { color: 'var(--dsw-alias-label-primary)', borderColor: 'var(--dsw-alias-brand-primary)' },
  // The composer tool row's controls are borderless and narrower.
  chipCompact: { height: 28, maxWidth: 160, borderColor: 'transparent', borderRadius: 8, padding: '0 8px' },
  chipText: { overflow: 'hidden', textOverflow: 'ellipsis' },
  hover: { background: 'var(--dsw-alias-interactive-bg-hover)', color: 'var(--dsw-alias-label-primary)' },
  pressed: { background: 'var(--dsw-alias-interactive-bg-active)', transform: 'scale(0.97)' },

  // ── dialog frame ──
  backdrop: {
    position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: 16, background: 'rgb(0 0 0 / 0.36)', pointerEvents: 'auto', fontFamily: 'inherit',
  },
  dialog: {
    display: 'flex', flexDirection: 'column', width: 'min(1180px, 100%)', height: 'min(820px, 100%)',
    border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 14, overflow: 'hidden',
    background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
    boxShadow: '0 16px 48px rgb(0 0 0 / 0.28)', fontSize: 13,
  },
  header: {
    display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '12px 16px',
    borderBottom: '0.5px solid var(--dsw-alias-border-l3)',
  },
  title: { margin: 0, fontSize: 15, fontWeight: 600, flex: 'none' },
  sessionBar: { display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 240, flexWrap: 'wrap' },
  muted: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 },
  secondary: { color: 'var(--dsw-alias-label-secondary)' },
  body: { display: 'flex', flex: 1, minHeight: 0 },
  side: {
    display: 'flex', flexDirection: 'column', width: 300, flex: 'none', minHeight: 0,
    borderRight: '0.5px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-bg-layer-1, transparent)',
  },
  sideScroll: { flex: 1, overflowY: 'auto', padding: 10 },
  sectionTitle: { margin: '4px 4px 8px', fontSize: 11, fontWeight: 600, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--dsw-alias-label-tertiary)' },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  mainScroll: { flex: 1, overflowY: 'auto', padding: '14px 18px 24px' },

  // ── library list ──
  entry: {
    display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', marginBottom: 4,
    borderWidth: 0.5, borderStyle: 'solid', borderColor: 'transparent', borderRadius: 8,
    background: 'transparent', color: 'inherit', font: 'inherit', cursor: 'pointer', transition: feedback,
  },
  entrySelected: { borderColor: 'var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-interactive-bg-active)' },
  entryName: { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  entryMeta: { marginTop: 3, fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  badge: {
    display: 'inline-block', flex: 'none', padding: '1px 6px', borderRadius: 9, fontSize: 10, fontWeight: 500,
    border: '0.5px solid var(--dsw-alias-border-l3)', color: 'var(--dsw-alias-label-secondary)',
  },
  badgeBrand: { borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)' },
  badgeWarn: { borderColor: 'var(--dsw-alias-state-warn-primary)', color: 'var(--dsw-alias-state-warn-primary)' },
  badgeError: { borderColor: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)' },
  badgeOk: { borderColor: 'var(--dsw-alias-state-success-primary)', color: 'var(--dsw-alias-state-success-primary)' },

  // ── controls ──
  button: {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 28, padding: '3px 10px',
    borderWidth: 0.5, borderStyle: 'solid', borderColor: 'var(--dsw-alias-border-l3)', borderRadius: 7,
    background: 'transparent', color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: 12,
    whiteSpace: 'nowrap', cursor: 'pointer', userSelect: 'none', transition: feedback,
  },
  // Brand is near-black in the light theme and near-white in the dark one, so the base background is the readable text on it.
  buttonPrimary: { background: 'var(--dsw-alias-brand-primary)', borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)' },
  buttonDanger: { color: 'var(--dsw-alias-state-error-primary)' },
  disabled: { opacity: 0.45, cursor: 'not-allowed', transform: 'none' },
  iconButton: { minWidth: 28, padding: '3px 6px' },
  row: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  input: {
    width: '100%', boxSizing: 'border-box', minHeight: 30, padding: '5px 9px',
    border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 7, outline: 'none',
    background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: 12,
  },
  select: {
    minHeight: 28, maxWidth: 320, padding: '3px 8px', border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 7,
    background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: 12,
  },
  label: { display: 'block', margin: '8px 0 4px', fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
  form: { marginTop: 10, padding: 10, border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 10 },
  tabs: { display: 'flex', gap: 4, marginBottom: 4 },
  tab: { flex: 1 },
  tabActive: { borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)' },
  note: { margin: '6px 0 0', fontSize: 11, lineHeight: 1.45, color: 'var(--dsw-alias-label-tertiary)', overflowWrap: 'anywhere' },
  error: { margin: '8px 0 0', padding: '6px 8px', borderRadius: 7, fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: 'var(--dsw-alias-state-error-primary)', border: '0.5px solid var(--dsw-alias-state-error-primary)' },
  success: { margin: '8px 0 0', fontSize: 12, color: 'var(--dsw-alias-state-success-primary)' },
  candidate: { fontFamily: mono, fontSize: 11 },

  // ── preview ──
  previewHead: { display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 12, marginBottom: 12, borderBottom: '0.5px solid var(--dsw-alias-border-l3)' },
  previewTitle: { margin: 0, fontSize: 17, fontWeight: 600, overflowWrap: 'anywhere' },
  stats: { display: 'flex', gap: 6, flexWrap: 'wrap' },
  group: { margin: '14px 0 6px', fontSize: 11, fontWeight: 600, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--dsw-alias-label-tertiary)' },
  pageRow: {
    display: 'block', width: '100%', textAlign: 'left', padding: '7px 9px', borderRadius: 7, border: 'none',
    background: 'transparent', color: 'inherit', font: 'inherit', cursor: 'pointer', transition: feedback,
  },
  pageTitle: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontWeight: 500 },
  pageDesc: { marginTop: 2, fontSize: 12, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.4 },
  pagePath: { fontFamily: mono, fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' },
  metaTable: { width: '100%', borderCollapse: 'collapse', margin: '8px 0 16px', fontSize: 12 },
  metaKey: { width: 140, padding: '3px 8px 3px 0', verticalAlign: 'top', color: 'var(--dsw-alias-label-tertiary)', fontFamily: mono, fontSize: 11 },
  metaValue: { padding: '3px 0', verticalAlign: 'top', overflowWrap: 'anywhere', fontFamily: mono, fontSize: 11, whiteSpace: 'pre-wrap' },
  empty: { padding: '40px 12px', textAlign: 'center', color: 'var(--dsw-alias-label-tertiary)' },

  // ── markdown ──
  markdown: { lineHeight: 1.6, fontSize: 13.5, overflowWrap: 'anywhere' },
  mdHeading: { margin: '18px 0 8px', fontWeight: 600, lineHeight: 1.3 },
  mdParagraph: { margin: '0 0 10px' },
  mdCode: { padding: '1px 5px', borderRadius: 4, background: 'var(--dsw-alias-interactive-bg-hover)', fontFamily: mono, fontSize: '0.9em' },
  mdPre: { margin: '0 0 12px', padding: '10px 12px', borderRadius: 8, overflowX: 'auto', background: 'var(--dsw-alias-interactive-bg-hover)', fontFamily: mono, fontSize: 12, lineHeight: 1.5 },
  mdQuote: { margin: '0 0 12px', padding: '2px 12px', borderLeft: '3px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)' },
  mdList: { margin: '0 0 10px', paddingLeft: 22 },
  mdItem: { margin: '2px 0' },
  mdRule: { margin: '16px 0', border: 'none', borderTop: '0.5px solid var(--dsw-alias-border-l3)' },
  mdLink: { color: 'var(--dsw-alias-link)', textDecoration: 'none', cursor: 'pointer' },
  mdTableWrap: { margin: '0 0 12px', overflowX: 'auto' },
  mdTable: { borderCollapse: 'collapse', fontSize: 12.5 },
  mdCell: { padding: '5px 9px', border: '0.5px solid var(--dsw-alias-border-l3)', verticalAlign: 'top' },
  mdHeadCell: { fontWeight: 600, background: 'var(--dsw-alias-interactive-bg-hover)' },

  // ── Team Wiki page (sidebar panel in the main column) ──
  twPage: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 14, lineHeight: 1.45 },
  twHeader: { display: 'flex', alignItems: 'center', gap: '10px 8px', flexWrap: 'wrap', padding: '18px 32px 0' },
  twTitle: { margin: 0, fontSize: 20, fontWeight: 600 },
  twRepo: { fontFamily: mono, fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  twMono: { fontFamily: mono, fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', overflowWrap: 'anywhere' },
  twSpacer: { flex: 1 },
  twAction: { minHeight: 32, padding: '0 12px', gap: 6, borderRadius: 8, fontSize: 14 },
  twActionQuiet: { borderColor: 'transparent' },
  twTabs: { display: 'flex', flex: 'none', gap: 22, padding: '12px 32px 0', overflowX: 'auto', borderBottom: '0.5px solid var(--dsw-alias-border-l3)' },
  twTab: {
    flex: 'none', minHeight: 38, padding: 0, borderWidth: 0, borderBottomWidth: 2, borderStyle: 'solid', borderColor: 'transparent', background: 'transparent',
    color: 'var(--dsw-alias-label-secondary)', font: 'inherit', fontWeight: 400, cursor: 'pointer', whiteSpace: 'nowrap',
  },
  twTabActive: { color: 'var(--dsw-alias-label-primary)', borderColor: 'var(--dsw-alias-brand-primary)', fontWeight: 600 },
  twScroll: { flex: 1, minHeight: 0, overflowY: 'auto' },
  twContent: { maxWidth: 1120, padding: '22px 32px 36px', boxSizing: 'border-box' },
  twHint: { margin: '12px 32px 0', color: 'var(--dsw-alias-label-secondary)' },
  twToolbar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  twSearch: {
    flex: '0 1 220px', minWidth: 120, height: 32, marginLeft: 'auto', padding: '0 10px', boxSizing: 'border-box', border: '0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l3))', borderRadius: 8,
    background: 'transparent', color: 'inherit', font: 'inherit',
  },
  twEllipsis: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  twMenu: {
    position: 'absolute', top: 'calc(100% + 6px)', zIndex: 5, width: 270, maxHeight: 360, overflowY: 'auto', padding: 6, boxSizing: 'border-box', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 10,
    background: 'var(--dsw-alias-bg-layer-3)', boxShadow: '0 8px 28px rgb(0 0 0 / 0.16)', fontSize: 14, fontWeight: 400,
  },
  twMenuNote: { padding: '6px 10px 8px', fontSize: 13, color: 'var(--dsw-alias-label-secondary)' },
  twMenuItem: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, width: '100%', minHeight: 32, padding: '6px 10px', boxSizing: 'border-box', border: 'none', borderRadius: 6,
    background: 'transparent', color: 'var(--dsw-alias-label-primary)', font: 'inherit', textAlign: 'left', textDecoration: 'none', cursor: 'pointer',
  },
  twTable: { width: '100%', borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed' },
  twHeadCell: { padding: '0 12px 8px 0', borderBottom: '0.5px solid var(--dsw-alias-border-l3)', textAlign: 'left', fontSize: 13, fontWeight: 400, color: 'var(--dsw-alias-label-secondary)' },
  twCell: { padding: '13px 12px 13px 0', borderBottom: '0.5px solid var(--dsw-alias-border-l3)', textAlign: 'left', verticalAlign: 'top', fontWeight: 400, overflowWrap: 'anywhere' },
  twName: { padding: 0, border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: 15, fontWeight: 600, textAlign: 'left', cursor: 'pointer' },
  twDot: { display: 'inline-block', flex: 'none', width: 8, height: 8, borderRadius: '50%' },
  twStatus: { display: 'inline-flex', alignItems: 'baseline', gap: 8 },
  twBar: { display: 'inline-block', height: 5, borderRadius: 3, overflow: 'hidden', background: 'var(--dsw-alias-interactive-bg-active)' },
  twBarFill: { display: 'block', height: '100%', background: 'var(--dsw-alias-brand-primary)' },
  twDetailHead: { display: 'flex', alignItems: 'flex-start', gap: '12px 8px', flexWrap: 'wrap', marginTop: 4 },
  twDetailName: { margin: 0, fontSize: 22, fontWeight: 600, lineHeight: 1.3 },
  twProjectMenu: { minHeight: 0, padding: 0, gap: 8, fontSize: 22, fontWeight: 600 },
  twSection: { margin: 0, fontSize: 15, fontWeight: 600 },
  twStepRow: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, margin: 0, padding: 0, listStyle: 'none' },
  twStep: { paddingTop: 9, borderTop: '3px solid var(--dsw-alias-interactive-bg-active)', color: 'var(--dsw-alias-label-secondary)' },
  twCheck: { flex: 'none', width: 16, height: 16, margin: 0, accentColor: 'var(--dsw-alias-brand-primary)' },
  twRow: { display: 'flex', alignItems: 'flex-start', gap: '8px 14px', flexWrap: 'wrap', padding: '11px 0', borderBottom: '0.5px solid var(--dsw-alias-border-l3)' },
  twRowMain: { flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' },
  twReasons: { margin: '4px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
  twLink: { color: 'var(--dsw-alias-link)', textDecoration: 'none' },
  twForm: { maxWidth: 560, margin: '28px auto', padding: '0 22px', display: 'flex', flexDirection: 'column', gap: 4 },
  twModal: {
    display: 'flex', flexDirection: 'column', width: 'min(620px, 100%)', maxHeight: '100%', overflow: 'hidden',
    border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 14, background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
    boxShadow: '0 16px 48px rgb(0 0 0 / 0.28)', fontSize: 13,
  },
  twModalBody: { padding: '14px 18px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 },
  twModalFoot: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 18px', borderTop: '0.5px solid var(--dsw-alias-border-l3)' },
  twSteps: { margin: '10px 0 0', padding: '10px 12px 10px 30px', borderRadius: 10, background: 'var(--dsw-alias-interactive-bg-hover)', fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' },
  twTextarea: { minHeight: 70, resize: 'vertical', fontFamily: 'inherit' },
  twNotice: { margin: '12px 32px 0', padding: '8px 10px', borderRadius: 8, fontSize: 13, display: 'flex', gap: 8, alignItems: 'flex-start' },
}

/**
 * Read one style by name.
 * @param name - a key of this module's table.
 * @returns the style object.
 * @throws {Error} when the name is missing, which is a build-time mistake.
 */
export function st(name: string): CSSProperties {
  const style = table[name]
  if (style === undefined) throw new Error(`okf: no style named ${JSON.stringify(name)}`)
  return style
}

/**
 * Merge several named styles, skipping falsy names.
 * @param names - style names, or false/undefined to skip.
 * @returns the merged style.
 */
export function sx(...names: (string | false | undefined)[]): CSSProperties {
  return Object.assign({}, ...names.filter((name): name is string => typeof name === 'string').map(st)) as CSSProperties
}
