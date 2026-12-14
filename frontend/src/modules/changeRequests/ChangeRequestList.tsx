import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getErrorMessage } from '../../services/api';
import { crApi } from './api';
import type { ChangeListItem, CrStatus } from './types';
import { useLists } from '../../hooks/useLists';
import { usePermissions } from '../../hooks/usePermissions';
import { Avatar, PriorityTag, STATUS_FLOW, STATUS_META, StatusPill, btnGhost, btnPrimary, card, crNo, crZone, fmtGoLive, inputCls, relDays, Level } from './ui';
import { dayIn, timeIn } from '../../utils/zoneTime';

const RECENT_DAYS = 30;

// Accent colour per status: the bar segment, the card's top edge and the table row's left edge.
const STATUS_COLOR: Record<CrStatus, string> = {
  NEW: '#64748b', ASSESS: '#d97706', SCHEDULED: '#0284c7', IMPLEMENT: '#4f46e5', REVIEW: '#7c3aed', CLOSED: '#059669', CANCELLED: '#e11d48',
};

const selectCls ='px-3 py-2 min-h-[40px] border border-border-strong rounded-md bg-surface text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

export default function ChangeRequestList() {
  const [sp, setSp] = useSearchParams();
  const view = sp.get('view') === 'board' ? 'board' : 'table';
  const [items, setItems] = useState<ChangeListItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const { lists } = useLists();
  const risk = lists?.risk ?? [];
  const [q, setQ] = useState(sp.get('q') ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [showOlder, setShowOlder] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    crApi
      .list({ status: sp.get('status') ?? '', product: sp.get('product') ?? '', q: sp.get('q') ?? '', mine: sp.get('mine') === '1', conflicts: sp.get('conflicts') === '1', project: sp.get('project') ?? '' })
      .then((r) => { setItems(r.data.data); setCounts(r.data.counts); setError(null); })
      .catch((e) => setError(getErrorMessage(e)))
      .finally(() => setLoading(false));
  }, [sp]);

  useEffect(load, [load]);
  const { can } = usePermissions();

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v); else next.delete(k);
    setSp(next, { replace: true });
  };

  const total = Object.values(counts).reduce((a, n) => a + n, 0);
  const clearAll = () => { setQ(''); setSp(new URLSearchParams(view === 'board' ? { view } : {})); };
  const now = Date.now();
  const live7 = items.filter((c) => STATUS_FLOW.slice(0, 5).includes(c.status) && Date.parse(c.plannedGoLive) >= now && Date.parse(c.plannedGoLive) < now + 7 * 86400000).length;
  const conflicts = items.filter((c) => c.hasConflict).length;
  const filtered = ['status', 'product', 'q', 'mine', 'conflicts', 'project'].some((k) => sp.get(k));

  const tiles = [
    { label: 'Awaiting approval', value: counts.ASSESS ?? 0, tone: 'bg-amber-50 text-amber-800 ring-amber-200', on: () => setParam('status', 'ASSESS') },
    { label: 'Going live in 7 days', value: live7, tone: 'bg-emerald-50 text-emerald-800 ring-emerald-200', on: undefined },
    { label: 'Date conflicts', value: conflicts, tone: conflicts ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-slate-50 text-text-secondary ring-slate-200', on: () => setParam('conflicts', '1') },
  ];
  // Board: the open stages share the width; Closed (incl. cancelled) is a narrow strip until opened.
  const onlyStatus = sp.get('status') as CrStatus | null;
  const columns: CrStatus[] = onlyStatus ? [onlyStatus] : STATUS_FLOW;
  const inColumn = (s: CrStatus) => items.filter((c) => (s === 'CLOSED' && !onlyStatus ? c.status === 'CLOSED' || c.status === 'CANCELLED' : c.status === s));
  const recentCutoff = Date.now() - RECENT_DAYS * 86400000;

  const filterBar = (
    <div className="flex flex-wrap items-center gap-3 p-3">
      <form onSubmit={(e) => { e.preventDefault(); setParam('q', q.trim() || null); }} className="w-full sm:w-64">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by title, customer…" className={inputCls} aria-label="Search" />
      </form>
      <select value={sp.get('product') ?? ''} onChange={(e) => setParam('product', e.target.value || null)} className={selectCls} aria-label="Product">
        <option value="">All Products</option>
        {lists?.product.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
      <label className="flex items-center gap-1.5 text-sm text-text-secondary"><input type="checkbox" checked={sp.get('mine') === '1'} onChange={(e) => setParam('mine', e.target.checked ? '1' : null)} />Assigned to me</label>
      <label className="flex items-center gap-1.5 text-sm text-text-secondary"><input type="checkbox" checked={sp.get('conflicts') === '1'} onChange={(e) => setParam('conflicts', e.target.checked ? '1' : null)} />Conflicts only</label>
      <button type="button" onClick={clearAll} disabled={!filtered && !q} className={`${btnGhost} !min-h-[36px] !px-3`}>Reset</button>
      <div className="ml-auto inline-flex rounded-lg border border-border-strong bg-surface p-0.5 text-sm">
        {(['table', 'board'] as const).map((v) => (
          <button key={v} type="button" onClick={() => setParam('view', v === 'board' ? 'board' : null)} className={`rounded-md px-3 py-1.5 capitalize ${view === v ? 'bg-primary text-white' : 'text-text-secondary'}`}>{v}</button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="p-4 sm:p-6 space-y-6 max-w-[1400px] mx-auto">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-text-primary">Change Requests</h2>
            <p className="mt-1 text-sm text-text-secondary">Track and manage all change requests across your projects.</p>
          </div>
          {can('cr.create') && <Link to="/change-requests/new" className={btnPrimary}>+ New Change Request</Link>}
        </div>

        <section className={`${card} space-y-3 p-4`} aria-label="Change request status">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-text-primary">Change request status</h3>
            <span className="text-xs text-text-muted">{total} change requests in total</span>
          </div>
          <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            {STATUS_FLOW.map((s) => (counts[s] ?? 0) > 0 && <div key={s} style={{ flex: counts[s], background: STATUS_COLOR[s] }} />)}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            <button type="button" onClick={clearAll} aria-pressed={!onlyStatus}
              className={`rounded-lg border-t-[3px] px-3 py-2 text-left shadow-card transition ${!onlyStatus ? 'bg-primary text-white' : 'bg-surface text-text-primary hover:shadow-card-hover'}`}
              style={{ borderTopColor: 'var(--color-primary, #4f46e5)' }}>
              <span className="block text-2xl font-bold leading-none">{total}</span>
              <span className="mt-1 block truncate text-xs font-medium">All statuses</span>
            </button>
            {STATUS_FLOW.map((s) => (
              <button key={s} type="button" onClick={() => setParam('status', onlyStatus === s ? null : s)} aria-pressed={onlyStatus === s} title={STATUS_META[s].hint}
                className={`rounded-lg border border-border border-t-[3px] px-3 py-2 text-left shadow-card transition hover:shadow-card-hover ${onlyStatus === s ? 'bg-primary-light ring-2 ring-primary' : 'bg-surface'}`}
                style={{ borderTopColor: STATUS_COLOR[s] }}>
                <span className="block text-2xl font-bold leading-none text-text-primary">{counts[s] ?? 0}</span>
                <span className="mt-1 block truncate text-xs font-medium text-text-secondary">{STATUS_META[s].label}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            {tiles.map((t) => (
              <button key={t.label} type="button" onClick={t.on} disabled={!t.on}
                className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset disabled:cursor-default ${t.tone}`}>
                {t.label} <b className="ml-0.5">{t.value}</b>
              </button>
            ))}
          </div>
        </section>

        {error && <p className="text-sm text-destructive bg-destructive-light p-3 rounded">{error}</p>}
        {loading && items.length === 0 && <p className="text-sm text-text-muted">Loading…</p>}

        {view === 'board' && <div className={card}>{filterBar}</div>}

        {view === 'board' ? (
          <div className="flex gap-3 overflow-x-auto pb-3">
            {columns.map((s) => {
              const all = inColumn(s);
              const closedCol = s === 'CLOSED' && !onlyStatus;
              const recent = closedCol && !showOlder ? all.filter((c) => new Date(c.updatedAt).getTime() >= recentCutoff) : all;
              const collapsed = !onlyStatus && (closedCol ? !showClosed : all.length === 0);
              const label = closedCol ? 'Closed' : STATUS_META[s].label;
              if (collapsed) {
                return (
                  <button key={s} type="button" disabled={!closedCol} onClick={() => setShowClosed(true)}
                    title={closedCol ? `Show recently closed (${all.length} closed in total)` : `${label}: empty`}
                    className="flex w-11 flex-none flex-col items-center gap-2 rounded-card bg-slate-100/80 py-3 text-text-secondary enabled:hover:bg-slate-200/80 disabled:cursor-default">
                    <span className="rounded-full bg-surface px-2 text-xs font-semibold">{all.length}</span>
                    <span className="text-sm font-semibold [writing-mode:vertical-rl]">{label}</span>
                  </button>
                );
              }
              return (
                <div key={s} className="min-w-[220px] flex-1 rounded-card bg-slate-100/80 p-2.5 lg:min-w-0">
                  <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
                    <span className="truncate text-sm font-semibold text-text-primary">{closedCol ? 'Recently closed' : label}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="rounded-full bg-surface px-2 text-xs font-semibold text-text-secondary">{recent.length}</span>
                      {closedCol && <button type="button" onClick={() => { setShowClosed(false); setShowOlder(false); }} className="text-xs text-text-secondary hover:text-primary" title="Collapse" aria-label="Collapse closed">✕</button>}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {recent.map((c) => <Card key={c.id} c={c} />)}
                    {recent.length === 0 && <p className="py-6 text-center text-xs text-text-muted">{closedCol ? `None in the last ${RECENT_DAYS} days` : 'Empty'}</p>}
                    {closedCol && !showOlder && all.length > recent.length && (
                      <button type="button" onClick={() => setShowOlder(true)} className="w-full py-1 text-xs text-primary hover:underline">Show {all.length - recent.length} older</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className={`${card} overflow-hidden`}>
            {filterBar}
            <div className="overflow-x-auto border-t border-border">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-text-secondary">
                  <tr>{['CR #', 'Title', 'Product', 'Status', 'Priority', 'Impact / Risk', 'Go-live', 'Project', 'Assignee'].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {items.map((c) => (
                    <tr key={c.id} className="border-t border-border hover:bg-surface-hover">
                      <td className="whitespace-nowrap px-4 py-3.5" style={{ boxShadow: `inset 4px 0 0 ${STATUS_COLOR[c.status]}` }}>
                        <Link to={`/change-requests/${c.id}`} className="font-mono text-xs font-semibold text-primary hover:underline">{crNo(c.number)}</Link>
                      </td>
                      <td className="px-4 py-3.5"><Link to={`/change-requests/${c.id}`} className="font-semibold text-text-primary hover:text-primary">{c.title}</Link></td>
                      <td className="px-4 py-3.5">{c.products.map((p) => p.label).join(', ')}</td>
                      <td className="px-4 py-3.5"><StatusPill status={c.status} /></td>
                      <td className="px-4 py-3.5"><PriorityTag priority={c.priority} /></td>
                      <td className="whitespace-nowrap px-4 py-3.5"><Level label="I" value={c.impact} risk={risk} /> · <Level label="R" value={c.risk} risk={risk} /></td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        {fmtGoLive(c.plannedGoLive, crZone(c))}
                        {c.hasConflict && <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-300">Conflict</span>}
                        <span className="block text-xs text-text-muted">{relDays(c.plannedGoLive, crZone(c))}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs">{c.project ? <><span className="font-mono">{c.project.code}</span>{c.cutover && c.cutover.total > 0 && <span className="block text-text-muted">{c.cutover.completed}/{c.cutover.total} done</span>}</> : '-'}</td>
                      <td className="px-4 py-3.5"><span className="flex items-center gap-2 whitespace-nowrap"><Avatar name={c.assignee.name} small />{c.assignee.name}</span></td>
                    </tr>
                  ))}
                  {!loading && items.length === 0 && <tr><td colSpan={9} className="py-10 text-center text-text-muted">No change requests match these filters.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="border-t border-border px-4 py-2.5 text-xs text-text-muted">Showing {items.length} of {total}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Card({ c }: { c: ChangeListItem }) {
  const pct = c.cutover && c.cutover.total ? (c.cutover.completed / c.cutover.total) * 100 : 0;
  return (
    <Link to={`/change-requests/${c.id}`} className={`block rounded-lg border bg-surface p-3 shadow-card transition hover:-translate-y-0.5 hover:shadow-card-hover ${c.hasConflict ? 'border-rose-300' : 'border-border hover:border-primary/40'}`}>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="font-mono text-xs text-text-muted">{crNo(c.number)}</span>
        <PriorityTag priority={c.priority} />
      </div>
      <p className="mb-2 text-sm font-semibold text-text-primary line-clamp-2">{c.title}</p>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {c.products.map((p) => <span key={p.id} className="rounded bg-primary-light px-1.5 py-0.5 text-[11px] font-medium text-primary">{p.label}</span>)}
        {c.releaseType && <span className="rounded bg-surface-hover px-1.5 py-0.5 text-[11px] text-text-secondary">{c.releaseType.label}</span>}
        {c.status === 'CLOSED' && c.decision === 'REJECTED' && <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700">Rejected</span>}
      </div>
      {c.cutover && c.cutover.total > 0 && (
        <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-slate-100" title={`Cutover ${c.cutover.completed}/${c.cutover.total}`}>
          <div className="h-full bg-brand-gradient" style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className="flex items-center justify-between text-xs text-text-secondary">
        <span title={fmtGoLive(c.plannedGoLive, crZone(c))}>Go-live {dayIn(c.plannedGoLive, crZone(c))}, {timeIn(c.plannedGoLive, crZone(c))}</span>
        <Avatar name={c.assignee.name} small />
      </div>
      {c.hasConflict && <p className="mt-2 text-xs font-semibold text-rose-600">⚠ Same-day go-live, same product</p>}
    </Link>
  );
}
