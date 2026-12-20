/* The slide-over Inspector for a part (from the Library) or a print (from the Journal): the port of
   mockups/inspector.js (INSPECTOR-SPEC-R4, rev-5 behaviour) on the generic <Inspector> shell, which owns the motion
   (open slide + staggered sections, close, crossfade on item swap, Esc / F / ↑↓, reduced motion).
   Part ↔ print switches happen inside the panel with a back arrow; ↑/↓ step through the list it was opened from. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Inspector } from '../../components/Inspector';
import { useToast } from '../../components/Toast';
import { useData } from '../../data/source';
import { InspectorCtx, type InspectorApi } from './context';
import { PartHead, PartLeft, PartRight, VersionFileInput } from './PartView';
import { PrintHead, PrintLeft, PrintRight } from './PrintView';
import type { Kind, OpenOpts, St, View } from './view';

/** dialogs and menus take Esc (and the arrow keys) first */
const overlayOpen = () => !!document.querySelector('.o2-scrim, .o2-menu, .o2-pop');

export function InspectorProvider({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  const { model: m } = useData();
  const toastFn = useToast();
  const [st, setSt] = useState<St | null>(null);
  const [isOpen, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [, setRev] = useState(0);
  const [dialog, setDialog] = useState<ReactNode | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stRef = useRef(st); stRef.current = st;
  const openRef = useRef(isOpen); openRef.current = isOpen;
  const onCloseRef = useRef(onClose); onCloseRef.current = onClose;

  const defaultList = useCallback((kind: Kind) => {
    if (!m) return [];
    return kind === 'part' ? m.data.parts.map((p) => p.id)
      : m.data.journal.filter((e) => e.type === 'print').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map((e) => e.id);
  }, [m]);

  const open = useCallback((kind: Kind, id: string, o: OpenOpts = {}) => {
    if (!m) return;
    const part = kind === 'part' ? m.partById(id) : null;
    if (kind === 'part' ? !part : !m.entryById(id)) return;
    const prev = openRef.current ? stRef.current : null;
    const ver = part ? (part.versions.find((v) => v.no === o.versionNo) ?? part.versions[part.versions.length - 1])?.no ?? null : null;
    setSt({ kind, id, list: o.list ?? (prev && prev.kind === kind ? prev.list : defaultList(kind)), stack: o.stack ?? [], ver, view: null, photo: 0, compare: null });
    setOpen(true);
  }, [m, defaultList]);

  const close = useCallback(() => {
    if (!openRef.current) return;
    setOpen(false); setDialog(null);
    onCloseRef.current?.();
  }, []);

  const step = useCallback((dir: -1 | 1) => {
    const s = stRef.current; if (!s || overlayOpen()) return;
    const n = s.list[s.list.indexOf(s.id) + dir]; if (!n) return;
    open(s.kind, n, { list: s.list });
    document.querySelector(`[data-id="${CSS.escape(n)}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  const api = useMemo<InspectorApi>(() => ({
    openPart: (partId, opts) => open('part', partId, { list: opts?.list }),
    openPrint: (entryId, opts) => open('print', entryId, { list: opts?.list }),
  }), [open]);

  // a new item starts at the top of both columns (and highlights its source card/row while docked)
  const itemKey = st ? `${st.kind}:${st.id}` : '';
  useLayoutEffect(() => {
    document.querySelectorAll('.insp .scroll, .insp.docked .insp-body').forEach((s) => { s.scrollTop = 0; });
  }, [itemKey]);
  useEffect(() => {
    document.querySelectorAll('[data-inspected]').forEach((el) => el.removeAttribute('data-inspected'));
    if (!isOpen || !st) return;
    const el = document.querySelector(`[data-id="${CSS.escape(st.id)}"]`);
    el?.setAttribute('data-inspected', 'true');
    return () => { el?.removeAttribute('data-inspected'); };
  }, [isOpen, st]);

  let panel: ReactNode = null;
  if (m && st && (st.kind === 'part' ? m.partById(st.id) : m.entryById(st.id))) {
    const x: View = {
      m, st, expanded, setExpanded,
      set: (patch) => setSt((s) => (s ? { ...s, ...patch } : s)),
      refresh: () => setRev((n) => n + 1),
      open, close, toast: (msg, kind) => toastFn(msg, kind), dialog: setDialog,
      push: (kind, id, o) => open(kind, id, { ...o, list: kind === st.kind ? st.list : undefined, stack: [...st.stack, { kind: st.kind, id: st.id, ver: st.ver }] }),
      pop: () => { const s = st.stack[st.stack.length - 1]; if (s) open(s.kind, s.id, { stack: st.stack.slice(0, -1), versionNo: s.ver }); },
    };
    const isPart = st.kind === 'part';
    panel = (
      <Inspector open={isOpen} label={isPart ? 'Part inspector' : 'Print inspector'}
        onClose={() => { if (!overlayOpen()) close(); }} expanded={expanded} onExpandedChange={(v) => { if (!overlayOpen()) setExpanded(v); }} onStep={step}
        swapKey={`${itemKey}:${st.ver ?? ''}`}
        head={isPart ? <><PartHead x={x} fileInput={() => fileRef.current?.click()} /><VersionFileInput x={x} inputRef={fileRef} /></> : <PrintHead x={x} />}
        left={isPart ? <PartLeft x={x} fileRef={fileRef} /> : <PrintLeft x={x} />}
        right={isPart ? <PartRight x={x} /> : <PrintRight x={x} />} />
    );
  }

  return (
    <InspectorCtx.Provider value={api}>
      {children}
      {panel}
      {dialog}
    </InspectorCtx.Provider>
  );
}
