import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ListValue } from './types';
import { Avatar } from './ui';

// A dropdown whose options can show an avatar, an icon or a coloured tag (a native <select> can't).
// Same contract as a <select>: a string value in, onChange(string) out. Used by the New change form.

export interface RichOption {
  value: string;
  label: string;
  node: ReactNode;
}

export default function RichSelect({ id, value, options, onChange, placeholder = 'Choose…' }: {
  id: string;
  value: string;
  options: RichOption[];
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selected = options.findIndex((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  useEffect(() => {
    if (open) (list.current?.children[active] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active]);

  const show = () => { setActive(Math.max(selected, 0)); setOpen(true); };
  const pick = (i: number) => { const o = options[i]; if (o) onChange(o.value); setOpen(false); };

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return show();
      setActive((a) => Math.min(options.length - 1, Math.max(0, a + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Home' && open) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && open) { e.preventDefault(); setActive(options.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (open) pick(active); else show(); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div ref={root} className="relative">
      <button id={id} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}
        className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-md border border-border-strong bg-surface px-3 py-1.5 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <span className="min-w-0 flex-1 truncate">{selected >= 0 ? options[selected]?.node : <span className="text-text-muted">{placeholder}</span>}</span>
        <svg viewBox="0 0 16 16" className="h-4 w-4 flex-none text-text-muted" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
      </button>
      {open && (
        <ul ref={list} id={listId} role="listbox" className="absolute left-0 z-30 mt-1 max-h-64 w-full min-w-[220px] overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg">
          {options.map((o, i) => (
            <li key={o.value || 'none'} role="option" aria-selected={i === selected}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(i)}
              className={`flex cursor-pointer items-center gap-2 border-l-2 px-3 py-2 text-sm ${i === active ? 'bg-primary-light' : ''} ${i === selected ? 'border-primary' : 'border-transparent'}`}>
              {o.node}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- option contents ------------------------------------------------------------------

const none = (label: string) => <span className="text-text-muted">{label}</span>;
export const noneOption = (label: string): RichOption => ({ value: '', label, node: none(label) });

// Used when an admin hasn't set a colour for a list value, so the tags are never all grey.
const FALLBACK = ['#d97706', '#7c3aed', '#059669', '#0284c7', '#e11d48', '#4f46e5', '#0d9488'];
const tint = (label: string, color: string | null) =>
  color ?? FALLBACK[Array.from(label).reduce((a, ch) => a + ch.charCodeAt(0), 0) % FALLBACK.length]!;

/** A small outlined tag in the value's colour. */
export function Tag({ v }: { v: ListValue }) {
  const c = tint(v.label, v.color);
  return (
    <span style={{ borderColor: c, background: `${c}14`, color: `color-mix(in srgb, ${c} 65%, black)` }}
      className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${v.active ? '' : 'opacity-70 line-through'}`}>
      {v.label}
    </span>
  );
}

export const tagOptions = (values: ListValue[], keep: string[], none_?: string): RichOption[] => [
  ...(none_ ? [noneOption(none_)] : []),
  ...values.filter((v) => v.active || keep.includes(v.id)).map((v) => ({ value: v.id, label: v.label, node: <Tag v={v} /> })),
];

/** Icon for criticality: Blocker / Critical / Urgent / High / Medium / Low / none, matched on the label. */
export function LevelIcon({ label, color }: { label: string; color?: string | null }) {
  const l = label.trim().toLowerCase();
  const p = { viewBox: '0 0 16 16', className: 'h-4 w-4 flex-none', fill: 'none', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (l === 'blocker') return <svg {...p} stroke="#dc2626"><circle cx="8" cy="8" r="6" /><path d="M5 8h6" /></svg>;
  if (l === 'critical') return <svg {...p} stroke="#dc2626"><path d="M4 14V2.5h8l-2 3 2 3H4" /></svg>;
  if (l === 'urgent') return <svg {...p} stroke="#b91c1c"><path d="M8 13V3M4 7l4-4 4 4" /></svg>;
  if (l === 'high') return <svg {...p} stroke="#ea580c"><path d="M4 8l4-4 4 4M4 12l4-4 4 4" /></svg>;
  if (l === 'medium') return <svg {...p} stroke="#4f46e5"><path d="M4 4l4 4 4-4M4 8l4 4 4-4" /></svg>;
  if (l === 'low') return <svg {...p} stroke="#64748b"><circle cx="8" cy="8" r="5.5" /></svg>;
  if (l.startsWith('no ')) return <svg {...p} stroke="#94a3b8"><path d="M4 8h8" /></svg>;
  return <svg {...p} stroke={color ?? '#94a3b8'} fill={color ?? '#94a3b8'}><circle cx="8" cy="8" r="3" /></svg>;
}

export const levelOptions = (values: ListValue[], keep: string[], none_?: string): RichOption[] => [
  ...(none_ ? [noneOption(none_)] : []),
  ...values.filter((v) => v.active || keep.includes(v.id)).map((v) => ({
    value: v.id, label: v.label,
    node: <span className="flex items-center gap-2"><LevelIcon label={v.label} color={v.color} /><span className={v.active ? '' : 'line-through opacity-70'}>{v.label}</span></span>,
  })),
];

/** Risk / impact use the list's fixed key as the value. */
export const riskOptions = (values: ListValue[], none_?: string): RichOption[] => [
  ...(none_ ? [noneOption(none_)] : []),
  ...values.map((v) => ({
    value: v.key ?? '', label: v.label,
    node: <span className="flex items-center gap-2"><LevelIcon label={v.label} color={v.color} /><span>{v.label}</span></span>,
  })),
];

export const personOptions = (people: { id: string; name: string; email: string }[]): RichOption[] =>
  people.map((u) => ({
    value: u.id, label: u.name,
    node: (
      <span className="flex min-w-0 items-center gap-2.5">
        <Avatar name={u.name} />
        <span className="min-w-0 leading-tight">
          <span className="block truncate font-medium text-text-primary">{u.name}</span>
          <span className="block truncate text-xs text-text-muted">{u.email}</span>
        </span>
      </span>
    ),
  }));
