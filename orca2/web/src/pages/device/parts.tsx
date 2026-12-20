/* Building blocks of the Devices screen, shared by the fleet panes, the device view and the gallery. */
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Button } from '../../components/Button';
import { Empty } from '../../components/Card';
import { Icon } from '../../components/Icon';
import { Menu, MenuButton, type MenuItem } from '../../components/Menu';
import { NumInput } from '../../components/Inputs';
import { Segmented } from '../../components/Segmented';
import { cssVars, setCssVar } from '../../lib/cssVars';
import { cx } from '../../lib/cx';
import { heaterOf, type BedMesh, type DeviceSummary, type Filament, type SpoolChoice, type Temperatures, type Toolhead, type TrackedSpool } from './types';

/* ------------------------------------------------------------------ formatting */
export const hexOf = (h: string | null | undefined) => (h ? `#${h.replace(/^#/, '').slice(0, 6)}` : null);
/** Readable text on a filament colour: the dark or the light on-swatch token, by perceived brightness. */
export function onColor(hex: string | null): string {
  if (!hex) return 'var(--fg)';
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? 'var(--on-swatch-light)' : 'var(--on-swatch)';
}
/** --swatch (the filament colour) and --on (readable text on it), for cssVars(). */
export const filamentVars = (f: Filament | null) => {
  const hex = hexOf(f?.color_hex);
  return { '--swatch': hex ?? 'var(--panel-3)', '--on': onColor(hex) } as const;
};
export const materialOf = (f: Filament | null) => (f ? [f.type, f.sub_type].filter(Boolean).join(' ') || 'Unknown filament' : 'No filament');
const NAMED: [string, number, number, number][] = [
  ['Black', 12, 12, 14], ['White', 240, 238, 235], ['Grey', 140, 144, 153], ['Silver', 196, 198, 202], ['Red', 220, 50, 40], ['Orange', 232, 121, 43],
  ['Yellow', 245, 210, 40], ['Olive green', 104, 114, 77], ['Green', 45, 158, 89], ['Teal', 40, 160, 150], ['Blue', 43, 111, 214], ['Navy', 30, 45, 100],
  ['Purple', 108, 91, 177], ['Pink', 235, 120, 170], ['Brown', 120, 80, 50], ['Beige', 215, 195, 160],
];
/** The printer reports only a hex; give it the nearest plain colour name rather than showing the code. */
function nameFor(hex: string): string {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  let best = NAMED[0], d = Infinity;
  for (const c of NAMED) { const e = (c[1] - r) ** 2 + (c[2] - g) ** 2 + (c[3] - b) ** 2; if (e < d) { d = e; best = c; } }
  return best[0];
}
export const colourOf = (f: Filament | null) => f?.color_name ?? (f?.color_hex ? nameFor(hexOf(f.color_hex)!) : '');
export const deg = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v)}°`);
/** 52 min · 1 h 44 min */
export function dur(s: number | null | undefined): string {
  if (s == null) return '–';
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
}
/** 2:52 PM */
export const clock = (d: string | number | Date | null | undefined) => (d == null ? '–' : new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
/** Nov 27 */
export const day = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
/** today · yesterday · 3 days ago · Nov 27 */
export function relDay(d: string): string {
  const t = new Date(d), now = new Date(), a = new Date(t.getFullYear(), t.getMonth(), t.getDate()), b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const n = Math.round((b.getTime() - a.getTime()) / 86400_000);
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? `${n} days ago` : day(d);
}
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** 4 min ago · 6 h ago · yesterday · Nov 27 */
export const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `${Math.max(1, m)} min ago` : m < 24 * 60 ? `${Math.round(m / 60)} h ago` : relDay(iso);
};

export function StatusPill({ d, lg }: { d: Pick<DeviceSummary, 'state' | 'online'>; lg?: boolean }) {
  const s = !d.online ? 'offline' : d.state;
  const [cls, label] = s === 'printing' ? ['printing', 'Printing'] : s === 'paused' ? ['partial', 'Paused'] : s === 'offline' ? ['offline', 'Offline'] : s === 'error' ? ['error', 'Error'] : ['idle', 'Idle'];
  return <span className={cx('pill', cls, lg && 'lg')}>{label}</span>;
}

/** Element size, kept current with a ResizeObserver. */
export function useSize(ref: RefObject<HTMLElement>): { w: number; h: number } {
  const [s, setS] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setS((o) => (o.w === el.clientWidth && o.h === el.clientHeight ? o : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return s;
}

/* ------------------------------------------------------------------ camera */
const isVideo = (u: string) => /\.(mp4|webm|m3u8)(\?|$)/i.test(u);

/** 16:9 camera box: the live stream (MJPEG in an <img>, or a video), else the still. The still is fetched again only
    when the printer wrote a new one (`at`, the device's camera.snapshot_at); without that time, every 10 s.
    Else "No camera found". `children` float over the top edge. */
export function Camera({ stream, snapshot, at, alt = 'Printer camera', children }: {
  stream: string | null; snapshot: string | null; at?: string | null; alt?: string; children?: ReactNode;
}) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (stream || !snapshot) return;   // also with a frame time: each request keeps the printer's camera running
    const t = setInterval(() => setTick((n) => n + 1), 10000);
    return () => clearInterval(t);
  }, [stream, snapshot]);
  const src = stream ?? (snapshot ? `${snapshot}${snapshot.includes('?') ? '&' : '?'}_t=${encodeURIComponent(`${at ?? ''}.${tick}`)}` : null);
  return (
    <div className="dv-cam">
      {!src ? <Empty icon="camera" title="No camera found">This printer has no camera, or it did not report one.</Empty>
        : stream && isVideo(stream) ? <video src={stream} autoPlay muted playsInline loop aria-label={alt} />
          : <img src={src} alt={alt} />}
      {src && children && <div className="dv-cam-over">{children}</div>}
    </div>
  );
}

/** A still counts as live for this long after the printer wrote it: ~10 s, plus orca2d's 10 s probe interval. */
const FRESH_MS = 20_000;

/** The camera's honesty pill: "Live" for a stream or a still written moments ago, else the age of the frame shown. */
export function CameraPill({ camera }: { camera: { stream_url: string | null; snapshot_url: string | null; snapshot_at?: string | null } }) {
  const at = camera.snapshot_at ? new Date(camera.snapshot_at).getTime() : NaN;
  if (camera.stream_url || Date.now() - at < FRESH_MS) return <span className="pill pass">Live</span>;
  return <span className="pill cancelled" title={Number.isNaN(at) ? undefined : new Date(at).toLocaleString()}>{Number.isNaN(at) ? 'Still frame' : `Last frame · ${ago(camera.snapshot_at!)}`}</span>;
}

/* ------------------------------------------------------------------ temperature chart */
interface Line { key: string; a: number[]; cls: 'hot' | 'info' | 'parked'; tg: number }

/** Last hour: the active nozzle, the bed and (averaged) the parked nozzles; dashed targets; labels at the line ends;
    hover shows a crosshair and the readout. Plain lines in token colours. */
export function TempChart({ temps, toolheads }: { temps: Temperatures | null; toolheads: Toolhead[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const { w: W, h: Hh } = useSize(ref);
  const [hi, setHi] = useState<number | null>(null);
  const series = temps?.series ?? [];
  const active = toolheads.find((t) => t.active) ?? toolheads[0];
  const nozzles = series.filter((s) => s.key.startsWith('extruder'));
  const hot = (active && series.find((s) => s.key === heaterOf(active.index))) ?? nozzles[0];
  const bed = series.find((s) => s.key === 'heater_bed');
  const parked = nozzles.filter((s) => s !== hot);
  const lines: Line[] = [];
  const last = (a: number[]) => a[a.length - 1] ?? 0;
  if (hot) lines.push({ key: active?.label ?? hot.label, a: hot.temps, cls: 'hot', tg: last(hot.targets) });
  if (bed) lines.push({ key: 'Bed', a: bed.temps, cls: 'info', tg: last(bed.targets) });
  if (parked.length) lines.push({ key: 'Parked', a: parked[0].temps.map((_, i) => parked.reduce((n, s) => n + (s.temps[i] ?? 0), 0) / parked.length), cls: 'parked', tg: 0 });
  const N = Math.max(0, ...lines.map((l) => l.a.length));
  const total = temps ? Math.round(((N - 1) * temps.step_s) / 60) : 60;

  const L = 40, R = 92, T = 8, B = 22;
  const max = Math.max(250, Math.ceil(Math.max(0, ...lines.flatMap((l) => [...l.a, l.tg])) / 50) * 50);
  const x = (i: number) => L + ((W - L - R) * i) / Math.max(1, N - 1);
  const y = (v: number) => T + (Hh - T - B) * (1 - v / max);

  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!tip || hi == null) return;
    setCssVar(tip, '--x', `${Math.min(Math.max(L, x(hi) - tip.offsetWidth / 2), W - tip.offsetWidth)}px`);
  });

  const ok = W >= 50 && Hh >= 40 && N > 1;
  const labels = lines.map((s) => ({ s, y: y(last(s.a)) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < labels.length; i++) labels[i].y = Math.max(labels[i].y, labels[i - 1].y + 16);
  const over = labels.length ? labels[labels.length - 1].y - (Hh - B) : 0;
  if (over > 0) labels.forEach((l) => { l.y -= over; });
  const path = (a: number[]) => a.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const ago = (i: number) => (temps ? ((N - 1 - i) * temps.step_s) / 60 : 0);
  const allTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const m = Math.round(total * (1 - f));
    return { i: Math.round((N - 1) * f), anchor: (f === 0 ? 'start' : f === 1 ? 'end' : 'middle') as 'start' | 'end' | 'middle', label: m === 0 ? 'now' : f === 0 ? (m % 60 === 0 ? `${m / 60} h ago` : `${m} min ago`) : `${m} min` };
  });
  // a narrow chart drops the in-between time labels that would collide (12 px mono ≈ 7.3 px per character)
  const span = (t: typeof allTicks[number]) => {
    const w = t.label.length * 7.3, at = x(t.i);
    return t.anchor === 'start' ? [at, at + w] : t.anchor === 'end' ? [at - w, at] : [at - w / 2, at + w / 2];
  };
  const ticks = [allTicks[0]];
  for (const t of allTicks.slice(1, -1)) {
    const [l, r] = span(t);
    if (l >= span(ticks[ticks.length - 1])[1] + 8 && r + 8 <= span(allTicks[4])[0]) ticks.push(t);
  }
  ticks.push(allTicks[4]);
  const move = (e: MouseEvent) => {
    if (!ok) return;
    const r = ref.current!.getBoundingClientRect(), px = (e.clientX - r.left) / (r.width / W);
    setHi(Math.max(0, Math.min(N - 1, Math.round(((px - L) / (W - L - R)) * (N - 1)))));
  };
  return (
    <div ref={ref} className="dv-chart" onMouseMove={move} onMouseLeave={() => setHi(null)}>
      {ok && (
        <svg viewBox={`0 0 ${W} ${Hh}`} aria-label="Temperatures over the last hour" role="img">
          {Array.from({ length: max / 50 + 1 }, (_, k) => k * 50).map((v) => (
            <g key={v}><line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />{v % 100 === 0 && <text x={L - 8} y={y(v) + 4} textAnchor="end">{v}°</text>}</g>
          ))}
          {ticks.map((t) => <text key={t.label} x={x(t.i)} y={Hh - 4} textAnchor={t.anchor}>{t.label}</text>)}
          {lines.map((s) => s.tg > 0 && <line key={`t${s.key}`} className={cx('target', s.cls)} x1={L} x2={W - R} y1={y(s.tg)} y2={y(s.tg)} />)}
          {lines.map((s) => <path key={s.key} className={cx('s', s.cls)} d={path(s.a)} />)}
          {labels.map((l) => (
            <g key={l.s.key}>
              <circle className={l.s.cls} cx={x(l.s.a.length - 1)} cy={y(last(l.s.a))} r={4} />
              <text className="end" x={W - R + 12} y={l.y + 4}>{l.s.key} {Math.round(last(l.s.a))}°</text>
            </g>
          ))}
          {hi != null && <line className="cross" x1={x(hi)} x2={x(hi)} y1={T} y2={Hh - B} />}
        </svg>
      )}
      {ok && hi != null && (
        <div ref={tipRef} className="tip tag mono">
          {[ago(hi) ? `${ago(hi)} min ago` : 'now', ...lines.map((s) => `${s.key} ${Math.round(s.a[hi] ?? 0)}°`)].join('  ·  ')}
        </div>
      )}
    </div>
  );
}

/** Legend for the chart's pane head. */
export function ChartKeys({ toolheads }: { toolheads: Toolhead[] }) {
  const active = toolheads.find((t) => t.active) ?? toolheads[0];
  return (
    <>
      {active && <span className="dv-key hot"><i />{active.label} nozzle</span>}
      <span className="dv-key info"><i />Bed</span>
      {toolheads.length > 1 && <span className="dv-key"><i />Parked nozzles</span>}
    </>
  );
}

/* ------------------------------------------------------------------ target temperature input */
export function TargetInput({ value, label, disabled, onSet }: { value: number; label: string; disabled?: boolean; onSet: (v: number) => void }) {
  const [draft, setDraft] = useState(String(Math.round(value)));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setDraft(String(Math.round(value))); }, [value, editing]);
  const commit = () => {
    setEditing(false);
    const v = Number(draft);
    if (Number.isFinite(v) && v >= 0 && Math.round(v) !== Math.round(value)) onSet(Math.round(v));
    else setDraft(String(Math.round(value)));
  };
  return (
    <NumInput unit="°C" aria-label={label} title="Target temperature" value={draft} disabled={disabled}
      onFocus={() => setEditing(true)} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setDraft(String(Math.round(value))); setEditing(false); } }} />
  );
}

/* ------------------------------------------------------------------ toolhead cards */
const grams = (g: number) => (g >= 1000 ? `${+(g / 1000).toFixed(2)} kg` : `${Math.round(g)} g`);

/** What the user can say about the spool on a toolhead. `create` and `attach` are for a filament without a tag, which
    orca2d never guesses: a new spool (full or part used), or one already known. */
export type SpoolAction =
  | { kind: 'confirm'; id: number }                              // a spool tracked by its tag was new
  | { kind: 'weigh'; id: number; grams: number }                 // this much is left on it
  | { kind: 'create'; initial_g: number; remaining_g: number }   // start tracking the untagged filament as a new spool
  | { kind: 'attach'; id: number }                               // it is this spool I already have
  | { kind: 'brand'; id: number; brand: string };                // who made it

type Asking = null | 'left' | 'full';

/** The spool on a toolhead, always two lines high so the card keeps its size in every state: a line of text, then a
    line with the level bar and "Update", or the "New / Used" buttons, or a grams box.
    - tracked: what is left; "Update" takes a weighed amount.
    - tracked by its tag but not confirmed yet: "New" keeps it full, "Used" takes what is left.
    - a filament with no tag and no spool: "New" asks the full weight and starts a spool; "Used" lists the untagged
      spools it could be (`choices`), or takes what is left on one that is not listed. */
function SpoolBlock({ spool, choices, onSpool }: { spool: TrackedSpool | null; choices: SpoolChoice[]; onSpool?: (a: SpoolAction) => void }) {
  const [asking, setAsking] = useState<Asking>(null);
  const [text, setText] = useState('');
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const g = Number(text.replace(',', '.'));
  const valid = text.trim() !== '' && Number.isFinite(g) && g >= 0 && (asking !== 'full' || g > 0);
  const ask = (what: Asking) => { setText(what === 'full' ? '1000' : ''); setAsking(what); };
  const save = () => {
    if (!valid || !onSpool) return;
    if (spool) onSpool({ kind: 'weigh', id: spool.id, grams: g });
    else onSpool(asking === 'full' ? { kind: 'create', initial_g: g, remaining_g: g } : { kind: 'create', initial_g: Math.max(1000, g), remaining_g: g });
    setAsking(null);
  };
  if (asking && onSpool) {
    return (
      <div className="dv-spool"><span className="eyebrow">Spool</span>
        <span className="truncate">{asking === 'full' ? 'Grams on a full spool?' : 'Grams left on it?'}</span>
        <div className="dv-spool-row">
          <input className="input" inputMode="decimal" autoFocus aria-label={asking === 'full' ? 'Grams on a full spool' : 'Grams left on the spool'} placeholder="e.g. 400" value={text}
            onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setAsking(null); }} />
          <Button size="sm" variant="primary" disabled={!valid} onClick={save}>Save</Button>
        </div>
      </div>
    );
  }
  if (spool?.confirmed || (spool && !onSpool)) {
    const pct = spool.initial_g > 0 ? Math.max(0, Math.min(100, (spool.remaining_g / spool.initial_g) * 100)) : 0;
    return (
      <div className="dv-spool"><span className="eyebrow">Spool</span>
        <span className="truncate"><b className={cx(pct < 15 && 'low-amount')}>{grams(spool.remaining_g)}</b> <span className="small muted">left of {grams(spool.initial_g)}</span></span>
        <div className="dv-spool-row">
          <div className={cx('inv-bar', pct < 15 && 'low')}><i style={cssVars({ '--pct': `${pct}%` })} /></div>
          {onSpool && <Button size="sm" onClick={() => ask('left')}>Update</Button>}
        </div>
      </div>
    );
  }
  if (!onSpool) return null;
  const known: MenuItem[] = [
    ...choices.map((c) => ({ label: `${[c.brand, c.sub_type, c.color_name].filter(Boolean).join(' ') || 'Unnamed spool'} · ${grams(c.remaining_g)}`, onClick: () => onSpool({ kind: 'attach', id: c.id }) })),
    { sep: true }, { label: 'Another spool…', onClick: () => ask('left') },
  ];
  return (
    <div className="dv-spool"><span className="eyebrow">Spool</span>
      <span className="truncate">New or used spool?</span>
      <div className="dv-two">
        <Button size="sm" onClick={() => (spool ? onSpool({ kind: 'confirm', id: spool.id }) : ask('full'))}>New</Button>
        <Button size="sm" aria-haspopup={!spool && choices.length ? 'menu' : undefined}
          onClick={(e) => (!spool && choices.length ? setAnchor(anchor ? null : e.currentTarget) : ask('left'))}>Used</Button>
      </div>
      {anchor && <Menu anchor={anchor} align="start" items={known} onClose={() => setAnchor(null)} />}
    </div>
  );
}

/** Who made an untagged spool: typed by the user, edited in place without changing the row's height. */
function Maker({ spool, onSpool }: { spool: TrackedSpool; onSpool?: (a: SpoolAction) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(spool.brand ?? '');
  if (editing && onSpool) {
    const done = () => { setEditing(false); if (text.trim() !== (spool.brand ?? '')) onSpool({ kind: 'brand', id: spool.id, brand: text.trim() }); };
    return <input className="input dv-inline" autoFocus aria-label="Who made this spool" placeholder="e.g. Elegoo" value={text} onChange={(e) => setText(e.target.value)} onBlur={done}
      onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') { setText(spool.brand ?? ''); setEditing(false); } }} />;
  }
  return (
    <span className="row">
      <span className="truncate">{spool.brand || <span className="muted">Not set</span>}</span>
      {onSpool && <button type="button" className="dv-inline-btn" onClick={() => { setText(spool.brand ?? ''); setEditing(true); }}>Edit</button>}
    </span>
  );
}

export type ToolAction = 'load' | 'unload' | 'extrude' | 'retract' | 'pick' | 'park';

/** Device view toolhead: colour column with the label, material, nozzle + target, tracked spool, spool tag and state
    pills. The filament actions are a menu on the material line (disabled while printing), so the card is the same
    height locked or unlocked. */
export function ToolheadCard({ t, multi, locked, onAction, onTarget, onSpool, supported }: {
  t: Toolhead; multi: boolean; locked: boolean; onAction: (a: ToolAction) => void; onTarget: (v: number) => void;
  onSpool?: (a: SpoolAction) => void;
  /** the actions this printer can do (DeviceDetail.tool_actions); the menu leaves the others out. Absent: all. */
  supported?: readonly ToolAction[];
}) {
  const f = t.filament, tag = f?.tag, preset = f?.preset;
  const tagRows: Array<[string, ReactNode]> = [];
  if (tag) {
    // the tracked spool block already says the net weight: the tag then only adds who made it
    const spool = [tag.manufacturer, !t.spool && tag.weight_g ? grams(tag.weight_g) : null].filter(Boolean).join(' · ');
    if (spool) tagRows.push([t.spool ? 'Maker' : 'Spool', <span key="s" className="truncate">{spool}</span>]);
    if (tag.nozzle_min != null && tag.nozzle_max != null) tagRows.push(['Nozzle', <span key="n" className="mono">{tag.nozzle_min}–{tag.nozzle_max} °C</span>]);
    if (tag.bed_temp != null) tagRows.push(['Bed', <span key="b" className="mono">{tag.bed_temp} °C</span>]);
    if (tag.dry_temp != null) tagRows.push(['Drying', <span key="d"><span className="mono">{tag.dry_temp} °C</span>{tag.dry_hours ? ` for ${tag.dry_hours} h` : ''}</span>]);
  } else if (f) {
    // no tag: the maker is what the user typed for the spool, the temperatures are the generic preset for the material
    // the same four rows as a tagged spool, so the card is the same height with or without a tag
    const vendor = f.vendor && !/^(generic|none)$/i.test(f.vendor) ? f.vendor : null;
    tagRows.push(['Maker', t.spool ? <Maker key={`m${t.spool.id}`} spool={t.spool} onSpool={onSpool} /> : <span key="m" className="truncate">{vendor ?? <span className="muted">Not set</span>}</span>]);
    const none = (k: string) => <span key={k} className="muted">Not in preset</span>;
    tagRows.push(['Nozzle', preset ? <span key="n" className="mono">{preset.nozzle_min}–{preset.nozzle_max} °C</span> : none('n')]);
    tagRows.push(['Bed', preset ? <span key="b" className="mono">{preset.bed_temp} °C</span> : none('b')]);
    tagRows.push(['Drying', none('d')]);
  }
  // groups of actions, a separator between the groups that have anything left once unsupported actions are dropped
  const item = (a: ToolAction, label: string) => (!supported || supported.includes(a) ? [{ label, onClick: () => onAction(a) }] : []);
  const groups = [
    [...item('load', 'Load filament'), ...item('unload', 'Unload filament')],
    [...item('extrude', 'Extrude'), ...item('retract', 'Retract')],
    multi ? (t.active ? item('park', `Park ${t.label}`) : item('pick', `Pick up ${t.label}`)) : [],
  ].filter((g) => g.length);
  const actions: MenuItem[] = groups.flatMap((g, i) => (i ? [{ sep: true as const }, ...g] : g));
  return (
    <article className="card dv-th" style={cssVars(filamentVars(f))}>
      <div className="dv-th-side">{t.label}</div>
      <div className="dv-th-body">
        <div className="row">
          <div className="grow"><b className="truncate">{materialOf(f)}</b><div className="small muted truncate">{colourOf(f)}</div></div>
          {locked ? <Button size="sm" iconOnly icon="lock" disabled title="Pause to use the filament actions" aria-label="Filament actions, locked while printing" />
            : actions.length ? <MenuButton size="sm" label={`${t.label} filament actions`} items={actions} /> : null}
        </div>
        <div className="dv-temp-row">
          <div className="dv-kvf"><span className="eyebrow">Nozzle</span><span className="dv-num lg">{deg(t.temp)}</span></div>
          <div className="dv-kvf"><span className="eyebrow">Target</span><TargetInput value={t.target} label={`${t.label} target`} onSet={onTarget} /></div>
        </div>
        {f && <SpoolBlock key={t.spool?.id ?? 'none'} spool={t.spool ?? null} choices={t.spool_choices ?? []} onSpool={onSpool} />}
        <div className="col gap-1"><span className="eyebrow">{tag || !f ? 'Spool tag' : 'Generic preset'}</span>
          {tagRows.length ? <dl className="kv">{tagRows.map(([k, v]) => [<dt key={`k${k}`}>{k}</dt>, <dd key={`v${k}`}>{v}</dd>])}</dl>
            : <span className="small muted">{f ? 'No preset for this material.' : 'Nothing loaded.'}</span>}
        </div>
        <div className="row wrap dv-th-pills">
          {f?.detected && <span className="pill pass">Filament detected</span>}
          {f?.detected === false && <span className="pill cancelled">No filament</span>}
          {multi && (t.active ? <span className="pill accent">On the head</span> : <span className="pill cancelled">Parked</span>)}
        </div>
      </div>
    </article>
  );
}

/** Fleet pane toolhead: colour column, material, temperature → target, colour name. */
export function MiniToolhead({ t, multi }: { t: Toolhead; multi: boolean }) {
  return (
    <article className="card dv-th mini" style={cssVars(filamentVars(t.filament))}>
      <div className="dv-th-side">{t.label}</div>
      <div className="dv-th-body">
        <b className="truncate">{materialOf(t.filament)}</b>
        <div className="dv-trow"><span className="dv-num md">{deg(t.temp)}</span><span className="mono small muted">{t.target > 0 ? `→ ${Math.round(t.target)}°` : 'off'}</span></div>
        <div className="small muted truncate">{colourOf(t.filament)}{multi ? (t.active ? ' · on head' : ' · parked') : ''}</div>
        {t.spool ? <div className="small truncate">{t.spool.confirmed ? `${grams(t.spool.remaining_g)} left` : 'New spool? Open to answer'}</div>
          : t.filament && !t.filament.tag && t.spool_choices && <div className="small truncate">New spool? Open to answer</div>}
      </div>
    </article>
  );
}

export const FEEDS = [10, 25, 50] as const;
export type Feed = typeof FEEDS[number];

/** Heated bed (and chamber) as a fifth card; below ~1080 px of container it becomes a full-width row. */
export function BedCard({ bed, chamber, meshRange, locked, feed, onFeed, onTarget, onMap }: {
  bed: { temp: number; target: number } | null; chamber: { temp: number } | null; meshRange: number | null; locked: boolean;
  feed: Feed; onFeed: (f: Feed) => void; onTarget: (v: number) => void; onMap?: () => void;
}) {
  const tg = bed?.target ?? 0;
  const state = !bed ? 'Not reported' : !tg ? 'Heater off' : Math.abs(bed.temp - tg) <= 3 ? 'Holding at target' : bed.temp < tg ? 'Heating to target' : 'Cooling to target';
  return (
    <article className="card dv-bed">
      <div className="dv-bed-hd"><span className="dv-ficon"><Icon name="layers" /></span><div><b>Heated bed</b>{chamber && <div className="small muted">and chamber</div>}</div></div>
      <div className="dv-th-body">
        <div className="dv-temp-row">
          <div className="dv-kvf"><span className="eyebrow">Bed</span><span className="dv-num lg">{deg(bed?.temp)}</span></div>
          <div className="dv-kvf"><span className="eyebrow">Target</span><TargetInput value={tg} label="Bed target" disabled={!bed} onSet={onTarget} /></div>
        </div>
        <dl className="kv">
          {chamber && <><dt>Chamber</dt><dd className="mono">{Math.round(chamber.temp)} °C</dd></>}
          {meshRange != null && <><dt>Bed level</dt><dd><span className="mono">{meshRange.toFixed(2)} mm</span> range</dd></>}
          <dt>State</dt><dd>{state}</dd>
        </dl>
        <div className="dv-th-acts">
          {!locked && (
            <div className="row"><span className="small muted">Feed length</span>
              <Segmented label="Feed length" value={String(feed)} onChange={(v) => onFeed(Number(v) as Feed)} options={FEEDS.map((n) => ({ value: String(n), label: String(n) }))} />
              <span className="small muted">mm</span></div>
          )}
          {onMap && <div><Button size="sm" onClick={onMap}>Bed level map <Icon name="arrowRight" /></Button></div>}
        </div>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ bed mesh */
export function meshStats(m: BedMesh) {
  const flat = m.points.flat(), lo = Math.min(...flat), hi = Math.max(...flat), mean = flat.reduce((a, b) => a + b, 0) / flat.length;
  return { lo, hi, mean, range: hi - lo, span: Math.max(hi - mean, mean - lo) || 1, count: flat.length };
}

/** Height map: one cell per probe point (front row at the bottom), its value in it, coloured below/above the mean. */
export function MeshMap({ mesh }: { mesh: BedMesh }) {
  const { mean, span } = meshStats(mesh);
  const cols = mesh.points[0]?.length ?? 0;
  const mid = (a: number, b: number) => Math.round((a + b) / 2);
  return (
    <div className="dv-meshbox">
      <div className="yax mono small faint"><span>{Math.round(mesh.max[1])}</span><span>{mid(mesh.min[1], mesh.max[1])}</span><span>{Math.round(mesh.min[1])}</span></div>
      <div className="dv-mesh" style={cssVars({ '--mesh-n': cols })}>
        {[...mesh.points].reverse().flatMap((row, r) => row.map((v, c) => {
          const d = (v - mean) / span;
          return <i key={`${r}-${c}`} title={`${v.toFixed(3)} mm`} style={cssVars({ '--c': d < 0 ? 'var(--info)' : 'var(--hot)', '--p': `${Math.round(Math.abs(d) * 62)}%` })}>{v.toFixed(2)}</i>;
        }))}
      </div>
      <div className="xax mono small faint"><span>{Math.round(mesh.min[0])}</span><span>{mid(mesh.min[0], mesh.max[0])}</span><span>{Math.round(mesh.max[0])} mm</span></div>
      <div className="xax small muted"><span>Front left</span><span>Front right</span></div>
    </div>
  );
}
