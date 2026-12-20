/* Devices screen dialogs: calibration (bed level map + the other routines, one view), printer settings (side sheet),
   stop confirmation, add printer, remove printer. */
import { useState } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { Field, Input, Switch } from '../../components/Inputs';
import { Segmented } from '../../components/Segmented';
import { MeshMap, meshStats } from './parts';
import type { BedMesh, Calibration, CalibrationKind, DeviceAction, DeviceDetail, DeviceSummary, Sensitivity } from './types';

const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];

export function CalibrationDialog({ d, mesh, calibration, onClose, run }: {
  d: DeviceDetail; mesh: BedMesh | null; calibration: Calibration | null; onClose: () => void; run: (k: CalibrationKind, label: string) => void;
}) {
  const busy = d.state === 'printing' || d.state === 'paused';
  const st = mesh ? meshStats(mesh) : null;
  const n = d.toolheads.length;
  const v = calibration?.vibration, tilt = calibration?.tilt, offs = calibration?.offsets?.filter((o) => o.x != null || o.y != null || o.z != null) ?? [];
  const f = (k: string, val: string) => <div className="dv-kvf"><span className="eyebrow">{k}</span><span className="mono">{val}</span></div>;
  const rows: Array<{ kind: CalibrationKind; label: string; desc: string; result: string; action: string }> = [
    ...(n > 1 ? [{ kind: 'offsets' as const, label: 'Toolhead offsets', desc: `Lines up the ${NUM[n] ?? n} nozzles so colours meet cleanly. Heats each nozzle and takes a few minutes.`,
      result: offs.length ? offs.map((o) => `T${o.toolhead + 1} ${[o.x, o.y, o.z].map((x) => (x == null ? '–' : x.toFixed(2))).join(' / ')}`).join(' · ') : 'No result stored', action: 'Calibrate' }] : []),
    { kind: 'vibration', label: 'Vibration compensation', desc: 'Cancels frame resonance to reduce ripples near sharp corners. Redo after moving the printer.',
      result: v ? `X ${v.x_hz.toFixed(1)} Hz · Y ${v.y_hz.toFixed(1)} Hz · ${v.type.toUpperCase()}` : 'No result stored', action: 'Measure' },
    { kind: 'tilt', label: 'Bed tilt', desc: 'Probes the corners and tells you how far to turn each screw.', result: tilt ? `Tolerance ${tilt.tolerance_mm} mm` : '', action: 'Adjust' },
    { kind: 'nozzle_clean', label: 'Nozzle cleaning', desc: 'Wipes each nozzle so probing is not thrown off by leftover plastic.', result: '', action: 'Clean' },
  ];
  return (
    <Dialog open title="Calibration" onClose={onClose} className="dv-calib" closeLabel="Close" bare
      headExtra={busy && <span className="small muted row gap-1"><Icon name="lock" size="sm" /> Unavailable while printing</span>}>
      <div className="dv-cgrid">
        <section className="dv-cbed">
          <div className="row"><h3>Bed level</h3><span className="spacer" /><Button size="sm" variant="primary" disabled={busy} onClick={() => run('bed_mesh', 'Probing the bed again')}>Re-level bed</Button></div>
          {mesh && st ? (
            <>
              <p className="small muted">Measured at {st.count} points. The printer follows this shape as it prints. Re-level after moving the printer or changing the plate.</p>
              <MeshMap mesh={mesh} />
              <div className="row gap-6">{f('Range', `${st.range.toFixed(2)} mm`)}{f('Mean', `${st.mean.toFixed(2)} mm`)}{f('Lowest', `${st.lo.toFixed(2)} mm`)}{f('Highest', `${st.hi.toFixed(2)} mm`)}
                <span className="spacer" /><div className="col gap-1"><div className="dv-ramp" /><div className="row small muted"><span>Low</span><span className="spacer" /><span>High</span></div></div></div>
            </>
          ) : <p className="small muted">No bed level map stored yet. Re-level to measure the bed; the printer then follows its shape as it prints.</p>}
        </section>
        <section className="dv-cother">
          {rows.map((r) => (
            <div className="dv-crow" key={r.kind}>
              <div className="grow"><b>{r.label}</b><div className="small muted">{r.desc}</div>{r.result && <div className="mono small">{r.result}</div>}</div>
              <Button size="sm" disabled={busy} onClick={() => run(r.kind, `Started: ${r.label}`)}>{r.action}</Button>
            </div>
          ))}
        </section>
      </div>
    </Dialog>
  );
}

const CHECKS: Record<string, [string, string]> = {
  clean_bed: ['Clean bed check', 'Before a print starts'], spaghetti: ['Spaghetti', 'During a print'], residue: ['Residue', ''], nozzle: ['Nozzle', ''],
};
const SENS: Array<{ value: Sensitivity; label: string }> = [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }];

export function SettingsSheet({ d, onClose, act, openJournal }: {
  d: DeviceDetail; onClose: () => void; act: (a: DeviceAction) => void; openJournal: () => void;
}) {
  const dd = d.defect_detection, tl = d.timelapse, tot = d.totals;
  const st = (l: string, v: string | number, u: string) => <div className="stat"><div className="label">{l}</div><div className="value">{v}<small>{u}</small></div></div>;
  const h = (s: number) => +(s / 3600).toFixed(1);
  return (
    <Dialog open sheet title="Printer settings" onClose={onClose} className="dv-settings" closeLabel="Close">
      <div className="col gap-4">
        {dd && (
          <div className="panel"><div className="panel-head"><h3>Defect detection</h3><span className="small muted">Uses the camera</span><span className="spacer" />
            <Switch checked={dd.enabled} label="Defect detection" onChange={(v) => act({ action: 'set_defect_detection', enabled: v })} /></div>
            <div className="panel-body flush">{dd.checks.map((c) => {
              const [label, explain] = CHECKS[c.key] ?? [c.key.replace(/_/g, ' '), ''];
              return (
                <div className="setting" key={c.key}><span className="label">{label}</span>{explain && <span className="explain">{explain}</span>}
                  <span className="control">
                    <Segmented label={`${label} sensitivity`} value={c.sensitivity} options={SENS} onChange={(v) => act({ action: 'set_defect_detection', check: c.key, sensitivity: v })} />
                    <Switch checked={c.enabled} label={label} onChange={(v) => act({ action: 'set_defect_detection', check: c.key, check_enabled: v })} />
                  </span></div>
              );
            })}</div></div>
        )}
        {tl && (
          <div className="panel"><div className="panel-head"><h3>Recording</h3></div>
            <div className="panel-body flush"><div className="setting"><span className="label">Record a time-lapse of every print</span>
              <span className="control"><Switch checked={tl.enabled} label="Time-lapse" onChange={(v) => act({ action: 'set_timelapse', enabled: v })} /></span></div></div></div>
        )}
        <div className="panel"><div className="panel-head"><h3>About this printer</h3></div>
          <div className="panel-body"><dl className="kv">
            <dt>Name</dt><dd>{d.name}</dd>
            {d.model && d.model !== d.name && <><dt>Model</dt><dd>{d.model}</dd></>}
            {d.host && <><dt>Address</dt><dd className="mono">{d.host}</dd></>}
            {d.firmware && <><dt>Connection</dt><dd>{d.firmware} on the local network</dd></>}
            <dt>Toolheads</dt><dd>{d.toolheads.length}</dd>
          </dl></div></div>
        {tot && (
          <div className="panel"><div className="panel-head"><h3>Lifetime</h3><span className="spacer" /><Button size="sm" variant="ghost" onClick={openJournal}>Open Journal <Icon name="arrowRight" /></Button></div>
            <div className="panel-body"><div className="stats">
              {st('Prints', tot.jobs, '')}{st('Print time', h(tot.print_time_s), 'h')}{st('Filament', Math.round(tot.filament_mm / 1000), 'm')}{st('Longest print', h(tot.longest_s), 'h')}
            </div></div></div>
        )}
      </div>
    </Dialog>
  );
}

export function StopDialog({ d, onClose, onStop }: { d: DeviceDetail; onClose: () => void; onStop: () => void }) {
  const l = d.job?.layer;
  return (
    <Dialog open size="narrow" title="Stop the print?" onClose={onClose}
      footer={<><span className="spacer" /><Button onClick={onClose}>Keep printing</Button><Button variant="danger" onClick={() => { onClose(); onStop(); }}>Stop</Button></>}>
      <p>{d.name} stops{l ? ` at layer ${l.current} of ${l.total}` : ''}. The part stays on the plate.</p>
    </Dialog>
  );
}

/** What the user typed → the Moonraker address orca2d stores: `192.168.0.222`, `192.168.0.222:7125` and
    `http://printer.local` all work; without a port it is Moonraker's 7125. null when it is not an address. */
export function normalizeAddress(raw: string): string | null {
  const t = raw.trim().replace(/\/+$/, '');
  const m = /^(?:(https?):\/\/)?([^/\s?#]+)(\/[^\s?#]*)?$/i.exec(t);
  if (!m) return null;
  const [, scheme = 'http', auth, path = ''] = m;
  const withPort = /:\d+$/.test(auth) || /^\[.*\]:\d+$/.test(auth) ? auth : `${auth}:7125`;
  try {
    const u = new URL(`${scheme.toLowerCase()}://${withPort}${path}`);
    return u.hostname ? `${scheme.toLowerCase()}://${withPort}${path.replace(/\/+$/, '')}` : null;
  } catch { return null; }
}

export type AddOutcome = { ok: true; text: string } | { ok: false; text: string; detail?: string };

/** Add a printer by address: Test reads it once through orca2d (which also adds it) and says plainly what it found. */
export function AddPrinterDialog({ onClose, onTest }: { onClose: () => void; onTest: (url: string) => Promise<AddOutcome> }) {
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<AddOutcome | null>(null);
  const url = normalizeAddress(raw);
  const test = async () => {
    if (!url || busy) return;
    setBusy(true);
    try { setOutcome(await onTest(url)); } finally { setBusy(false); }
  };
  const done = outcome?.ok;
  return (
    <Dialog open size="narrow" title="Add printer" onClose={onClose}
      footer={<><span className="spacer" />{done ? <Button variant="primary" onClick={onClose}>Done</Button> : <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!url || busy} onClick={() => void test()}>{busy ? 'Testing…' : 'Test'}</Button></>}</>}>
      <div className="col gap-3">
        <Field label="Address" hint={raw.trim() && !url ? 'Type an address such as 192.168.0.222 or http://printer.local:7125.'
          : url ? `Orca connects to ${url} and reads the printer once. Nothing on the printer changes.` : 'The printer\'s address on your network (Moonraker).'}>
          {(id) => <Input id={id} autoFocus placeholder="e.g. 192.168.0.222" value={raw} disabled={done}
            onChange={(e) => { setRaw(e.target.value); setOutcome(null); }} onKeyDown={(e) => { if (e.key === 'Enter') void test(); }} />}
        </Field>
        {outcome && <div className="col gap-1"><p>{outcome.text}</p>{!outcome.ok && outcome.detail && <p className="small muted">{outcome.detail}</p>}</div>}
      </div>
    </Dialog>
  );
}

/** Confirm removing a printer, saying exactly what happens. */
export function RemovePrinterDialog({ d, onClose, onRemove }: { d: DeviceSummary; onClose: () => void; onRemove: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await onRemove(); onClose(); } finally { setBusy(false); } };
  return (
    <Dialog open size="narrow" title={`Remove ${d.name}?`} onClose={onClose}
      footer={<><span className="spacer" /><Button onClick={onClose}>Keep printer</Button>
        <Button variant="danger" disabled={busy} onClick={() => void go()}>{busy ? 'Removing…' : 'Remove printer'}</Button></>}>
      <div className="col">
        <p>Orca stops watching {d.name}{d.host ? ` at ${d.host}` : ''}: it leaves the Devices screen and its status is no longer read.</p>
        <p>Spools marked as loaded on it go back on the shelf. Its prints and history stay in the Journal.</p>
        <p className="muted">Nothing on the printer itself changes. You can add it again by its address.</p>
      </div>
    </Dialog>
  );
}
