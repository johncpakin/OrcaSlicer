/* The inspector's dialogs (mockups/inspector.js addTag / rename / allSettings, shell.js confirm). Each renders a <Dialog> and calls onClose when it is done. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import type { Model } from '../../data/model';
import type { JournalEntry } from '../../data/types';

export function PromptDialog({ title, label, initial = '', placeholder, ok, onOk, onClose }: {
  title: string; label: string; initial?: string; placeholder?: string; ok: string; onOk: (v: string) => void; onClose: () => void;
}) {
  const [v, setV] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  // the dialog focuses itself on open; the field takes focus right after
  useEffect(() => { const t = setTimeout(() => input.current?.select(), 30); return () => clearTimeout(t); }, []);
  const go = () => { const t = v.trim(); if (t) { onClose(); onOk(t); } };
  return (
    <Dialog open title={title} size="narrow" onClose={onClose}
      footer={<><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={go}>{ok}</Button></>}>
      <label className="field"><span>{label}</span>
        <input ref={input} className="input" value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} />
      </label>
    </Dialog>
  );
}

export function ConfirmDialog({ title, children, ok, danger, cancel = 'Cancel', onOk, onClose }: {
  title: string; children: ReactNode; ok: string; danger?: boolean; cancel?: string; onOk: () => void; onClose: () => void;
}) {
  return (
    <Dialog open title={title} size="narrow" onClose={onClose}
      footer={<><span className="spacer" /><Button onClick={onClose}>{cancel}</Button><Button variant={danger ? 'danger' : 'primary'} onClick={() => { onClose(); onOk(); }}>{ok}</Button></>}>
      {children}
    </Dialog>
  );
}

/** the resolved values a print was sliced with; highlighted values differ from the preset default */
export function AllSettingsDialog({ m, e, onClose }: { m: Model; e: JournalEntry; onClose: () => void }) {
  const r = m.journal.resolved(e);
  const keys = Object.keys(r).sort((a, b) => (m.settingByKey(a)?.page ?? '').localeCompare(m.settingByKey(b)?.page ?? '') || a.localeCompare(b));
  return (
    <Dialog open title={`All settings · ${e.id}`} size="wide" onClose={onClose} footer={<><span className="spacer" /><Button onClick={onClose}>Close</Button></>}>
      <p className="muted small">The resolved values this print was sliced with. Highlighted values differ from the preset default.</p>
      <div className="settings-dump">
        {keys.map((k) => {
          const s = m.settingByKey(k), ch = String(r[k]) !== String(m.journal.defaults[k]);
          return <div key={k}><span className="k">{s ? s.label : k}<code>{k}</code></span><span className={ch ? 'v changed' : 'v'}>{m.journal.fmtVal(k, r[k])}</span></div>;
        })}
      </div>
    </Dialog>
  );
}
