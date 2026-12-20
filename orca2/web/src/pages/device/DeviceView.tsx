/* One printer: camera, current job and temperature chart on the left; toolhead and bed cards, recent prints, and a
   rail with Move and Speed and cooling on the right. Calibration and Settings open from the header. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SampleBadge, useAppMenuItems } from '../../app/AppMenu';
import { ThemeSwitch } from '../../app/ThemeSwitch';
import { Button } from '../../components/Button';
import { Empty } from '../../components/Card';
import { Progress } from '../../components/Data';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { Menu, MenuButton, type MenuItem } from '../../components/Menu';
import { Segmented } from '../../components/Segmented';
import { Thumb } from '../../components/Thumb';
import { useToast } from '../../components/Toast';
import { cssVars } from '../../lib/cssVars';
import { cx } from '../../lib/cx';
import { useData } from '../../data/source';
import { useDevice, useDeviceApi } from './data';
import { lastSeen, useAct, useOpenJournal } from './actions';
import { CalibrationDialog, SettingsSheet, StopDialog } from './dialogs';
import {
  ago, BedCard, Camera, CameraPill, ChartKeys, clock, day, dur, meshStats, plural, StatusPill, TempChart, ToolheadCard, useSize, type Feed, type SpoolAction, type ToolAction,
} from './parts';
import { heaterOf, type DeviceDetail, type DeviceSummary, type Fan, type History, type Toolhead } from './types';

type Modal = null | 'calib' | 'settings' | 'stop' | 'camera';
const STEPS = ['1', '10', '50'];
const SPEEDS = ['50', '100', '125', '150'];

const kvf = (k: string, v: ReactNode, end?: boolean) => <div className={cx('dv-kvf', end && 'end')}><span className="eyebrow">{k}</span><span className="mono">{v}</span></div>;
const LockNote = () => <span className="small muted row gap-1"><Icon name="lock" size="sm" /> Pause to unlock</span>;

/** `printers` (every device) fill the printer menu on the name: switch to another, add one, remove this one. */
export function DeviceView({ summary, sample, onBack, printers, onSwitch, onAdd, onRemove }: {
  summary: DeviceSummary; sample: boolean; onBack?: () => void;
  printers: DeviceSummary[]; onSwitch: (id: number) => void; onAdd: () => void; onRemove: (d: DeviceSummary) => void;
}) {
  const { api } = useDeviceApi();
  const { client } = useData();
  const menu = useAppMenuItems();
  const toast = useToast();
  const dev = useDevice(summary.id);
  const act = useAct(summary);
  const openJournal = useOpenJournal(summary.id);
  const [modal, setModal] = useState<Modal>(null);
  const [feed, setFeed] = useState<Feed>(25);
  const [step, setStep] = useState('10');
  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null);
  const d: DeviceSummary | DeviceDetail = dev.detail ?? summary;
  const full = dev.detail;
  const off = !d.online || d.state === 'offline';
  const paused = d.state === 'paused', prt = d.state === 'printing' || paused, locked = d.state === 'printing';
  const multi = d.toolheads.length > 1;
  const sub = [plural(d.toolheads.length, 'toolhead'), d.model && d.model !== d.name ? d.model : d.host].filter(Boolean).join(' · ');

  const printerMenu: MenuItem[] = [
    ...printers.map((p) => ({ label: p.name, checked: p.id === d.id, onClick: () => { if (p.id !== d.id) onSwitch(p.id); } })),
    { sep: true },
    { label: 'Add printer…', icon: 'plus', onClick: onAdd },
    { label: 'Remove this printer…', icon: 'trash', danger: true, onClick: () => onRemove(d) },
  ];
  const head = (
    <header className="win-head">
      {onBack && <Button variant="ghost" size="sm" icon="arrowLeft" onClick={onBack}>All devices</Button>}
      <h1><button type="button" className="dv-namebtn" title="Printers" aria-haspopup="menu" aria-expanded={!!menuAt}
        onClick={(e) => setMenuAt(menuAt ? null : e.currentTarget)}>{d.name}<Icon name="chevronDown" /></button></h1>
      {menuAt && <Menu anchor={menuAt} align="start" items={printerMenu} onClose={() => setMenuAt(null)} />}
      <StatusPill d={d} lg />
      <span className="sub">{sub}</span>
      <div className="actions">
        {sample && <SampleBadge />}
        {!off && <><Button icon="target" onClick={() => setModal('calib')}>Calibration</Button><Button icon="settings" onClick={() => setModal('settings')}>Settings</Button></>}
        {menu.length > 0 && <MenuButton items={menu} label="More" />}
        <ThemeSwitch />
      </div>
    </header>
  );
  if (off) {
    return (
      <section className="win-body o2-device">{head}
        <div className="dv-offline">
          <Empty icon="wifi" title="Not responding" action={<Button onClick={() => void act({ action: 'reconnect' }, `Trying to reach ${d.name}`)}>Reconnect</Button>}>
            {lastSeen(d)}. Check power and network, then reconnect.
          </Empty>
        </div>
      </section>
    );
  }

  const toolAct = (i: number, a: ToolAction) => {
    const t = d.toolheads[i];
    if (a === 'extrude' || a === 'retract') void act({ action: a, toolhead: i, length: feed }, `${a === 'extrude' ? 'Extruding' : 'Retracting'} ${feed} mm on ${t.label}`);
    else void act({ action: a, toolhead: i }, { load: `Loading filament on ${t.label}`, unload: `Unloading ${t.label}`, pick: `Picking up ${t.label}`, park: `Parking ${t.label}` }[a]);
  };
  // what the user says about the spool on a toolhead (see SpoolAction); a filament without a tag becomes a spool here
  const spoolAct = (t: Toolhead, a: SpoolAction) => {
    if (!client) return;
    const f = t.filament;
    const generic = !f?.vendor || /^(generic|none)$/i.test(f.vendor);
    const work = a.kind === 'confirm' ? client.updateSpool(a.id, { confirmed: true })
      : a.kind === 'weigh' ? client.weighSpool(a.id, a.grams)
      : a.kind === 'brand' ? client.updateSpool(a.id, { brand: a.brand || null })
      : a.kind === 'attach' ? client.loadSpool(a.id, d.id, t.index)
      : client.createSpool({ brand: generic ? null : f!.vendor, material: f?.type ?? 'PLA', sub_type: f?.sub_type || null, color_hex: f?.color_hex?.replace(/^#/, '') ?? null,
        initial_g: a.initial_g, remaining_g: a.remaining_g }).then((s) => client.loadSpool(s.id, d.id, t.index));
    const done = a.kind === 'confirm' ? 'Tracking it as a new spool' : a.kind === 'weigh' ? `${Math.round(a.grams)} g left on it now`
      : a.kind === 'brand' ? 'Maker saved' : a.kind === 'attach' ? `${t.label} is using that spool` : `Tracking the spool on ${t.label}`;
    work.then(() => { toast(done, 'ok'); dev.refreshAll(); }).catch(() => toast('That did not save. Is the library service running?', 'warn'));
  };
  const job = d.job;
  const range = dev.mesh ? meshStats(dev.mesh).range : null;
  const watching = !!full?.defect_detection?.enabled && prt;
  const cam = { stream: api?.img(d.camera.stream_url) ?? null, snapshot: api?.img(d.camera.snapshot_url) ?? null, at: d.camera.snapshot_at };

  return (
    <section className="win-body o2-device">
      {head}
      <div className="dv-body">
        <div className="dv-left">
          <Camera {...cam}>
            <CameraPill camera={d.camera} />
            {watching && <button type="button" className="pill accent" title="Open detection settings" onClick={() => setModal('settings')}>Watching for defects</button>}
            <span className="spacer" />
            {full?.light && <Button size="sm" icon="sun" aria-pressed={full.light.on} onClick={() => void act({ action: 'set_light', on: !full.light!.on })}>Light {full.light.on ? 'on' : 'off'}</Button>}
            <Button size="sm" iconOnly icon="expand" title="Enlarge" aria-label="Enlarge" onClick={() => setModal('camera')} />
          </Camera>
          {prt && job ? (
            <section className="dv-sect">
              <div className="pane-head"><h3>Current job</h3>
                <div className="actions">
                  <Button size="sm" variant={paused ? 'primary' : 'default'} icon={paused ? 'play' : 'pause'} onClick={() => void act({ action: paused ? 'resume' : 'pause' })}>{paused ? 'Resume' : 'Pause'}</Button>
                  <Button size="sm" variant="danger" icon="stop" onClick={() => setModal('stop')}>Stop</Button>
                </div></div>
              <div className="dv-job">
                <div className="row"><b className="truncate grow">{job.title}</b>{job.layer && <span className="mono small muted">Layer {job.layer.current} / {job.layer.total}</span>}</div>
                <div className="row"><span className="dv-num xl">{paused ? 'Paused' : dur(job.remaining_s)}</span><span className="muted">{paused ? '' : 'left'}</span><span className="spacer" />
                  <span className="dv-num lg">{Math.round(job.progress * 100)}<span className="small muted"> %</span></span></div>
                <Progress pct={job.progress * 100} tone={paused ? 'warn' : undefined} label="Progress" />
                <div className="dv-job-facts">{kvf('Started', clock(job.started_at))}{kvf('Elapsed', dur(job.elapsed_s))}{kvf('Now', clock(Date.now()))}{kvf('Done about', clock(job.eta), true)}</div>
              </div>
            </section>
          ) : (
            <section className="dv-sect">
              <div className="pane-head"><h3>Current job</h3><span className="pill idle">Ready</span></div>
              <div className="dv-job">
                <div><div className="truncate">Nothing printing</div>
                  <div className="small muted truncate">{d.last_job ? `Last job: ${d.last_job.title}${d.last_job.finished_at ? `, finished ${ago(d.last_job.finished_at)}` : ''}${d.last_job.duration_s ? ` in ${dur(d.last_job.duration_s)}` : ''}` : 'No jobs recorded yet'}</div></div>
                <div><Button variant="primary" icon="play" disabled={!d.last_job} onClick={() => d.last_job && void act({ action: 'reprint', filename: d.last_job.filename ?? d.last_job.title }, `Sent ${d.last_job.title} to ${d.name}`)}>Print again</Button></div>
              </div>
            </section>
          )}
          <section className="dv-sect fill">
            <div className="pane-head"><h3>Temperature</h3><ChartKeys toolheads={d.toolheads} /><div className="actions"><span className="small muted">Last hour</span></div></div>
            <TempChart temps={dev.temps} toolheads={d.toolheads} />
          </section>
        </div>

        <div className="dv-right">
          <div className="dv-toolzone">
            <div className="dv-tcards" style={cssVars({ '--n': d.toolheads.length })}>
              {d.toolheads.map((t) => (
                <ToolheadCard key={t.index} t={t} multi={multi} locked={locked} onAction={(a) => toolAct(t.index, a)} supported={full?.tool_actions} onSpool={sample ? undefined : (a) => spoolAct(t, a)}
                  onTarget={(v) => void act({ action: 'set_target', heater: heaterOf(t.index), target: v }, `${t.label} target ${v} °C`)} />
              ))}
              <BedCard bed={d.bed} chamber={d.chamber} meshRange={range} locked={locked} feed={feed} onFeed={setFeed}
                onTarget={(v) => void act({ action: 'set_target', heater: 'heater_bed', target: v }, `Bed target ${v} °C`)} onMap={dev.mesh ? () => setModal('calib') : undefined} />
            </div>
          </div>
          <div className="dv-stack">
            <RecentPrints history={dev.history} busy={prt} onSeeAll={openJournal}
              onReprint={(title, filename) => void act({ action: 'reprint', filename: filename ?? title }, `Sent ${title} to ${d.name}`)}
              onTimelapse={(title) => toast(`The time-lapse of ${title} is on the printer; playback here is not wired up yet`)} />
          </div>
          <div className="dv-stack dv-rail">
            <section className="dv-sect">
              <div className="pane-head"><h3>Move</h3><div className="actions">{locked && <LockNote />}
                <Button size="sm" icon="home" disabled={locked} onClick={() => void act({ action: 'home', axes: 'all' }, 'Homing all axes')}>Home all</Button></div></div>
              <div className="dv-ctrl">
                <div className="dv-dro">{(['x', 'y', 'z'] as const).map((a) => <div key={a}><span className="eyebrow">{a}</span><span className="mono">{full?.position ? +full.position[a].toFixed(2) : '–'}</span></div>)}</div>
                <div className="dv-jog">
                  <div className="col gap-1"><div className="dv-dpad">
                    <span /><Jog l="Y+" axis="y" s={+step} locked={locked} act={act} /><span />
                    <Jog l="X−" axis="x" s={-step} locked={locked} act={act} />
                    <Button icon="home" iconOnly title="Home X and Y" aria-label="Home X and Y" disabled={locked} onClick={() => void act({ action: 'home', axes: 'xy' }, 'Homing X and Y')} />
                    <Jog l="X+" axis="x" s={+step} locked={locked} act={act} />
                    <span /><Jog l="Y−" axis="y" s={-step} locked={locked} act={act} /><span />
                  </div></div>
                  <div className="dv-zcol">
                    <Jog l="Z+" axis="z" s={+step} locked={locked} act={act} />
                    <Button icon="home" iconOnly title="Home Z" aria-label="Home Z" disabled={locked} onClick={() => void act({ action: 'home', axes: 'z' }, 'Homing Z')} />
                    <Jog l="Z−" axis="z" s={-step} locked={locked} act={act} />
                  </div>
                </div>
                <div className="field"><div className="dv-field-row"><label>Step</label><span className="mono">{step} mm</span></div>
                  <Segmented className="dv-block" label="Step" value={step} onChange={setStep} options={STEPS.map((v) => ({ value: v, label: v }))} /></div>
              </div>
            </section>
            <section className="dv-sect">
              <div className="pane-head"><h3>Speed and cooling</h3></div>
              <div className="dv-ctrl">
                <div className="field"><div className="dv-field-row"><label>Print speed</label><span className="mono">{Math.round((full?.speed_factor ?? 1) * 100)} %</span></div>
                  <Segmented className="dv-block" label="Print speed" value={String(Math.round((full?.speed_factor ?? 1) * 100))} onChange={(v) => void act({ action: 'set_speed', factor: +v / 100 })}
                    options={SPEEDS.map((v) => ({ value: v, label: v }))} /></div>
                {full?.fans.map((f) => <FanSlider key={f.key} fan={f} onSet={(speed) => void act({ action: 'set_fan', key: f.key, speed })} />)}
                {full?.purifier && <div className="dv-field-row"><span className="small muted">Air purifier</span><span className="small muted">{full.purifier.attached ? 'Attached' : 'Not attached'}</span></div>}
              </div>
            </section>
          </div>
        </div>
      </div>

      {modal === 'calib' && full && <CalibrationDialog d={full} mesh={dev.mesh} calibration={dev.calibration} onClose={() => setModal(null)}
        run={(kind, label) => void act({ action: 'run_calibration', kind }, label).then(dev.refreshAll)} />}
      {modal === 'settings' && full && <SettingsSheet d={full} onClose={() => setModal(null)} act={(a) => void act(a)} openJournal={openJournal} />}
      {modal === 'stop' && full && <StopDialog d={full} onClose={() => setModal(null)} onStop={() => void act({ action: 'cancel' }, 'Stopping the print').then(dev.refreshAll)} />}
      {modal === 'camera' && <Dialog open size="wide" title={`${d.name} camera`} onClose={() => setModal(null)}><Camera {...cam}><CameraPill camera={d.camera} /></Camera></Dialog>}
    </section>
  );
}

function Jog({ l, axis, s, locked, act }: { l: string; axis: 'x' | 'y' | 'z'; s: number; locked: boolean; act: ReturnType<typeof useAct> }) {
  return <Button disabled={locked} title={`${axis.toUpperCase()} ${s > 0 ? '+' : '−'}${Math.abs(s)} mm`} onClick={() => void act({ action: 'jog', axis, distance: s })}>{l}</Button>;
}

function FanSlider({ fan, onSet }: { fan: Fan; onSet: (speed: number) => void }) {
  const [v, setV] = useState<number | null>(null);
  const shown = v ?? Math.round(fan.speed * 100);
  const commit = () => { if (v != null) { onSet(v / 100); setTimeout(() => setV(null), 2500); } };
  return (
    <div className="field">
      <div className="dv-field-row"><label htmlFor={`fan-${fan.key}`}>{fan.label}</label><span className="mono">{shown} %</span></div>
      <input id={`fan-${fan.key}`} className="range" type="range" min={0} max={100} value={shown} disabled={!fan.controllable}
        onChange={(e) => setV(+e.target.value)} onPointerUp={commit} onKeyUp={commit} />
    </div>
  );
}

const OUTCOME: Record<string, [string, string]> = {
  completed: ['pass', 'Completed'], cancelled: ['cancelled', 'Cancelled'], error: ['fail', 'Failed'], klippy_shutdown: ['fail', 'Failed'],
  klippy_disconnect: ['fail', 'Failed'], interrupted: ['partial', 'Interrupted'], in_progress: ['printing', 'Printing'],
};

interface Fit { compact: boolean; cols: number; rows: number; shown: number }

/** Fit up to 10 recent prints to the pane: up to 5 across and 2 rows, cards as large as the pane allows; when it is too
    short for a picture on top, compact cards put it beside the text. Never scrolls; the rest is behind "See all". */
export function fitPrints(W: number, Hh: number, gap: number, N: number): Fit {
  const BODY = 96, MINW = 150, MINTH = 64;
  const compact = Hh < BODY + MINTH + 24;
  if (compact) {
    const cols = Math.max(1, Math.min(5, Math.floor((W + gap) / (240 + gap)))), rows = Hh >= 2 * 84 + gap ? 2 : 1, shown = Math.min(N, cols * rows);
    return { compact, cols: Math.max(1, Math.min(cols, shown)), rows: Math.max(1, Math.ceil(shown / cols)), shown };
  }
  const maxCols = Math.max(1, Math.min(5, Math.floor((W + gap) / (MINW + gap)))), maxRows = Hh >= 2 * (BODY + MINTH) + gap ? 2 : 1;
  let best: (Fit & { size: number }) | null = null;
  for (let r = 1; r <= maxRows; r++) {
    const cols = Math.max(1, Math.min(maxCols, Math.ceil(Math.min(N, maxCols * r) / r))), shown = Math.min(N, cols * r);
    const size = Math.min((W - gap * (cols - 1)) / cols, (((Hh - gap * (r - 1)) / r - BODY) * 4) / 3);
    if (!best || shown > best.shown || (shown === best.shown && size > best.size)) best = { compact, rows: r, cols, shown, size };
  }
  return { compact, cols: best!.cols, rows: best!.rows, shown: best!.shown };
}

function RecentPrints({ history, busy, onSeeAll, onReprint, onTimelapse }: {
  history: History | null; busy: boolean; onSeeAll: () => void; onReprint: (title: string, filename?: string | null) => void; onTimelapse: (title: string) => void;
}) {
  const { api } = useDeviceApi();
  const wrap = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(wrap);
  const items = (history?.items ?? []).slice(0, 10);
  const [fit, setFit] = useState<Fit>({ compact: false, cols: 4, rows: 2, shown: items.length });
  useLayoutEffect(() => {
    const g = grid.current;
    if (!g || !w || !h) return;
    const cs = getComputedStyle(g), gap = parseFloat(cs.columnGap) || 12, pad = parseFloat(cs.paddingLeft) || 16;
    const next = fitPrints(w - 2 * pad, h - 2 * pad, gap, items.length);
    setFit((o) => (o.compact === next.compact && o.cols === next.cols && o.rows === next.rows && o.shown === next.shown ? o : next));
  }, [w, h, items.length]);
  return (
    <section className="dv-sect fill">
      <div className="pane-head"><h3>Recent prints</h3><span className="small muted">on this printer</span>
        <div className="actions">{!!history?.total && <Button size="sm" onClick={onSeeAll}>See all {plural(history.total, 'print')} <Icon name="arrowRight" /></Button>}</div></div>
      <div className="dv-prints" ref={wrap}>
        {!items.length ? <Empty icon="layers" title={history ? 'No prints recorded yet' : 'Reading prints…'}>Prints from this printer will show up here.</Empty> : (
          <div ref={grid} className={cx('dv-pgrid', fit.compact && 'compact')} style={cssVars({ '--cols': fit.cols, '--rows': fit.rows })}>
            {items.slice(0, fit.shown).map((j) => {
              const [cls, label] = OUTCOME[j.status] ?? ['cancelled', j.status.replace(/_/g, ' ')];
              const ok = j.status === 'completed', running = j.status === 'in_progress';
              return (
                <article key={j.job_id} className="card hover dv-pcard">
                  <Thumb image={api?.img(j.thumbnail_url) ?? undefined}><div className="corner"><span className={cx('pill', cls)}>{label}</span></div></Thumb>
                  <div className="dv-pcard-body">
                    <div className="truncate" title={j.title}><b>{j.title}</b></div>
                    <div className="mono small muted truncate">{running ? day(j.started_at) : `${day(j.started_at)} · ${ok ? `${dur(j.print_duration_s)} · ${+(j.filament_mm / 1000).toFixed(1)} m` : 'stopped early'}`}</div>
                    <div className="row">
                      <Button size="sm" icon="play" className="grow" disabled={busy} onClick={() => onReprint(j.title, j.filename)}>Print again</Button>
                      <Button size="sm" iconOnly icon="film" title="Watch time-lapse" aria-label="Watch time-lapse" disabled={!j.has_timelapse} onClick={() => onTimelapse(j.title)} />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
