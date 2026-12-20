/* Print & Slice inspector — Split Sheet (Hairline) layout. */
import { useEffect, useState, type ReactNode } from 'react';
import { Button, IconButton } from '../../components/Button';
import { Chip, OutcomeDot, type Outcome } from '../../components/Chip';
import { Progress } from '../../components/Data';
import { Filmstrip } from '../../components/Filmstrip';
import { Icon } from '../../components/Icon';
import type { MenuItem } from '../../components/Menu';
import { openInPrepare } from '../../app/nav';
import type { DiffRow } from '../../data/sample/journalExtra';
import { loadEntryDetail, useData } from '../../data/source';
import type { JournalEntry } from '../../data/types';
import { cssVars } from '../../lib/cssVars';
import { cx } from '../../lib/cx';
import { Mono, Notes, PhotoSvg } from './bits';
import { AllSettingsDialog } from './dialogs';
import { BRIM, SUPPORT, cost, metres } from './facts';
import { MediaViewer, type MediaView } from './MediaViewer';
import { printAgain } from './PartView';
import { matchFilament } from './spoolMatch';
import { BackButton, HeadTail, MenuTrigger, PrepareSplitButton, type View } from './view';
import { presetLabel } from '../journal/logic';

export function entryOf(x: View) { return x.m.entryById(x.st.id)!; }

function statusMeta(x: View, e: JournalEntry): { label: string; cls: string } {
  if (e.type === 'slice') return { label: 'Sliced · not sent', cls: 'accent' };
  if (e.state === 'printing') return { label: 'Printing', cls: 'printing' };
  const cls = x.m.outcomeClass(e);
  if (cls === 'pass') return { label: 'Good print', cls: 'ok' };
  if (cls === 'partial') return { label: `Partial${e.defects?.length ? ` · ${x.m.defectLabel(e.defects[0])}` : ''}`, cls: 'warn' };
  if (cls === 'fail') return { label: `Failed${e.defects?.length ? ` · ${x.m.defectLabel(e.defects[0])}` : ''}`, cls: 'fail' };
  if (cls === 'pending') return { label: 'Awaiting verdict', cls: 'warn' };
  return { label: x.m.outcomeLabel(e), cls };
}

export function PrintHead({ x }: { x: View }) {
  const { client } = useData();
  const m = x.m, e = entryOf(x), p = m.partById(e.partId)!, pr = m.printerById(e.printerId);
  const runs = m.journal.runsOf(e.partId), i = runs.findIndex((r) => r.id === e.id);
  const prev = runs[i - 1], next = runs[i + 1], plan = m.printAgainPlan(e);
  const isSlice = e.type === 'slice', hasRealPart = !p.id.startsWith('job:');
  const st = statusMeta(x, e);
  const printerLabel = pr?.name || (typeof e.printerName === 'string' ? e.printerName : '') || '';

  const revealGcode = () => {
    if (e.sliceId != null && client) {
      client.reveal({ slice_id: e.sliceId }).catch(() => x.toast('G-code file not found on disk', 'warn'));
      return;
    }
    x.toast(`Shows ${m.journal.gcodeFile(e)} in Finder${e.gcodeCached ? '' : ' (not cached: re-slice first)'}`);
  };

  const menu: MenuItem[] = [
    { label: 'View all settings', icon: 'sliders', onClick: () => x.dialog(<AllSettingsDialog m={m} e={e} onClose={() => x.dialog(null)} />) },
    { label: 'Reveal G-code', icon: 'external', onClick: revealGcode },
  ];

  const run = (r?: JournalEntry) => r && x.open('print', r.id, { stack: x.st.stack });
  const whenPrefix = isSlice ? 'Sliced ' : e.state === 'printing' ? 'Started ' : 'Printed ';
  const ver = p.versions.find((y) => y.no === e.versionNo) ?? p.versions[p.versions.length - 1];
  const is3mf = !!ver && (ver.format.toLowerCase() === '3mf' || (ver.fileName?.toLowerCase().endsWith('.3mf') ?? false));

  return <>
    <BackButton x={x} />
    <div className="ttl">
      <div className="line">
        <h1>{p.name}</h1>
        <span className="vpill">v{e.versionNo}</span>
        <span className={cx('insp-status', st.cls)}><i className="dot" />{st.label}</span>
      </div>
      <div className="sub">
        <span>{whenPrefix + m.fmt.dateTime(e.createdAt)}</span>
        {printerLabel && <><span className="sep">·</span><span>{printerLabel}</span></>}
        {runs.length > 1 && <>
          <span className="sep">·</span>
          <span>Run {i + 1} of {runs.length}</span>
          <IconButton icon="chevronLeft" disabled={!prev} title={prev ? `Previous run · ${m.fmt.date(prev.createdAt)}` : undefined} aria-label="Previous run" onClick={() => run(prev)} />
          <IconButton icon="chevronRight" disabled={!next} title={next ? `Next run · ${m.fmt.date(next.createdAt)}` : undefined} aria-label="Next run" onClick={() => run(next)} />
        </>}
      </div>
    </div>
    <div className="acts">
      {isSlice ? <>
        {hasRealPart && <PrepareSplitButton partId={p.id} versionNo={e.versionNo} is3mf={is3mf} variant="primary" toast={x.toast} />}
        {e.gcodeCached && <Button variant={hasRealPart ? 'default' : 'primary'} icon="external" onClick={revealGcode}>Reveal G-code</Button>}
      </> : <>
        {e.state !== 'printing' && <Button variant="primary" icon="printer" title={plan.reason} onClick={() => printAgain(x, e.id)}>Print again</Button>}
        {hasRealPart && <Button icon="box" onClick={() => x.push('part', p.id, { versionNo: e.versionNo })}>Open part</Button>}
      </>}
      <MenuTrigger iconBtn items={menu} />
    </div>
    <HeadTail x={x} />
  </>;
}

function compareItems(x: View, e: JournalEntry): MenuItem[] {
  const runs = x.m.journal.runsOf(e.partId);
  const items: MenuItem[] = runs.filter((r) => r.id !== e.id).map((r) => ({
    label: `Run ${runs.indexOf(r) + 1} · ${x.m.fmt.date(r.createdAt)} · ${x.m.outcomeLabel(r).toLowerCase()}${x.st.compare === r.id ? ' ✓' : ''}`,
    icon: 'compare', onClick: () => x.set({ compare: r.id }),
  }));
  return x.st.compare ? [...items, { sep: true }, { label: 'Back to the automatic baseline', icon: 'undo', onClick: () => x.set({ compare: null }) }] : items;
}

export function PrintLeft({ x }: { x: View }) {
  const { client, spools, toolheads } = useData();
  const m = x.m, J = m.journal, e = entryOf(x), p = m.partById(e.partId)!, photos = J.photosOf(e), pr = m.printerById(e.printerId);
  const live = e.state === 'printing' && !!pr?.camera;
  const view: MediaView = x.st.view || (photos.length ? 'photo' : live ? 'camera' : '3d');
  const runs = J.runsOf(e.partId);

  const revealGcode = () => {
    if (e.sliceId != null && client) {
      client.reveal({ slice_id: e.sliceId }).catch(() => x.toast('G-code file not found on disk', 'warn'));
      return;
    }
    x.toast(`Shows ${J.gcodeFile(e)} in Finder`);
  };

  /* Filaments used from G-code slots (or fallback single filament) */
  const slots = e.slots?.length ? e.slots
    : e.filament ? [{ t: e.toolhead ?? 0, color: J.toolheadsOf(e)[0]?.color ?? '', colorName: '', material: J.materialOf(e.filament), filament: e.filament, grams: e.grams }] : [];

  return <>
    <MediaViewer m={m} part={p} entry={e} version={e.versionNo} view={view} onView={(v) => x.set({ view: v })} photo={x.st.photo} onPhoto={(photo) => x.set({ photo })} />

    {photos.length >= 2 && (
      <Filmstrip current={String(x.st.photo)} onSelect={(id) => x.set({ photo: +id, view: 'photo' })}
        items={photos.map((ph, idx) => ({
          id: String(idx), title: idx + 1, sub: <span>{ph.source === 'camera_snapshot' ? 'camera' : 'your photo'}</span>, label: ph.caption,
          thumb: <PhotoSvg className="thumb" html={J.photoSVG(p, ph, { w: 160, h: 120 })} />,
        }))} />
    )}

    {/* Filaments used (read from G-code & matched to U1/tracked spools) */}
    {slots.length > 0 && (
      <div className="left-sec dock-after">
        <div className="sheet-head">
          <span className="sheet-title">Filaments used ({slots.length})</span>
          <span className="sheet-sub">Read from G-code</span>
        </div>
        <div className="fil-rows">
          {slots.map((s) => {
            const cleanName = s.filament.replace(/\s*@.*$/, '').trim() || s.material || 'Filament';
            const hit = matchFilament(s.color, s.material || J.materialOf(s.filament), spools, toolheads);
            return (
              <div className="fil-row" key={s.t}>
                <div className="left">
                  <span className="slot">T{s.t + 1}</span>
                  <span className="dot" style={cssVars({ '--swatch': s.color || 'var(--filament-grey)' })} />
                  <span className="nm" title={s.filament}>{cleanName}</span>
                </div>
                <div className="right">
                  {s.grams != null && <span className="g">{m.fmt.grams(s.grams)}</span>}
                  {hit && <span className={cx('st', hit.tone === 'ok' && 'ok', hit.tone === 'accent' && 'accent')}>{hit.status}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    )}

    {/* Runs of this part (ONLY shown when runs exist — never an empty "Runs 0" box!) */}
    {runs.length > 0 ? (
      <div className="left-sec dock-after">
        <div className="sheet-head">
          <span className="sheet-title">Runs of this part ({runs.length})</span>
          {runs.length > 1 && <MenuTrigger size="sm" icon="compare" title="Compare this run with another run" items={compareItems(x, e)}>Compare with…</MenuTrigger>}
        </div>
        <div className="run-grid">
          {runs.slice(-6).map((r, idx) => {
            const prevRun = idx > 0 ? runs[idx - 1] : null;
            const ch = prevRun ? J.diffCount(r, prevRun) : null;
            const me = r.id === e.id;
            return (
              <button type="button" className="run-tile" key={r.id} aria-current={me}
                onClick={() => { if (!me) x.open('print', r.id, { stack: x.st.stack }); }}>
                <span className="top">
                  <b>Run {runs.indexOf(r) + 1}<span className="ver">v{r.versionNo}</span></b>
                  <span className="dt">{m.fmt.date(r.createdAt)}</span>
                </span>
                <span className="st">
                  <OutcomeDot state={m.outcomeClass(r) as Outcome} />
                  <span>{m.outcomeLabel(r)}</span>
                </span>
                <span className="chg">{ch == null ? 'First run' : ch === 0 ? 'Same settings' : `${ch} setting${ch > 1 ? 's' : ''} changed`}</span>
              </button>
            );
          })}
        </div>
      </div>
    ) : (
      <div className="left-sec dock-after">
        <div className="sheet-head">
          <span className="sheet-title">G-code &amp; provenance</span>
          {e.gcodeCached && (
            <button type="button" className="sheet-link" onClick={revealGcode}>
              Reveal G-code<Icon name="external" size="sm" />
            </button>
          )}
        </div>
        <div className="metric-grid">
          <div className="metric"><span className="k">G-code</span><span className={cx('v', e.gcodeCached && 'ok')}>{e.gcodeCached ? 'Cached ✓' : 'Not cached'}</span></div>
          <div className="metric"><span className="k">Sliced with</span><span className="v mono">{e.orcaVersion || '—'}</span></div>
          <div className="metric"><span className="k">End state</span><span className="v">{m.endState(e)?.label || '—'}</span></div>
        </div>
      </div>
    )}
  </>;
}

export function PrintRight({ x }: { x: View }) {
  const { client } = useData();
  const [showExtra, setShowExtra] = useState(false);
  const m = x.m, J = m.journal, e = entryOf(x), p = m.partById(e.partId)!, pr = m.printerById(e.printerId);
  const baseId = (x.st.compare ? m.entryById(x.st.compare) : m.baselineFor(e).entry)?.id;

  useEffect(() => {
    if (m.sample || !client) return;
    const want = [e, baseId ? m.entryById(baseId) : undefined].filter((y): y is JournalEntry => !!y && y.sliceId != null && !y.detail);
    if (want.length) void Promise.all(want.map((y) => loadEntryDetail(client, y))).then(() => x.refresh());
  }, [m, client, e, baseId, x]);

  const real = !m.sample, loaded = e.detail === 'loaded', isSlice = e.type === 'slice';
  const live = e.state === 'printing', job = live && pr?.job?.entryId === e.id ? pr.job : null, r = J.resolved(e);

  /* 1. Live card OR Verdict bar */
  let topSec: ReactNode = null;
  if (live) {
    const pct = job ? Math.round(job.progress) : 0;
    const tn = pr?.toolheads[0]?.temps ?? [null, 0], tb = pr?.temps.bed ?? [null, 0];
    topSec = (
      <section className="sheet-sec">
        <div className="sheet-head">
          <span className="sheet-title">{job ? `${pct}% · Layer ${job.layer[0]} of ${job.layer[1]}` : `Printing on ${pr?.name || 'printer'}`}</span>
          {job && <span className="sheet-sub info">{m.fmt.duration(job.remaining_s)} left · ETA {m.fmt.clock(job.eta)}</span>}
        </div>
        <Progress pct={pct} tone="info" label="Print progress" />
        <div className="metric-grid">
          <div className="metric"><span className="k">Nozzle</span><span className="v mono">{(tn[0] != null ? tn[0].toFixed(0) : '—') + ' / ' + tn[1] + ' °C'}</span></div>
          <div className="metric"><span className="k">Bed</span><span className="v mono">{(tb[0] != null ? tb[0].toFixed(0) : '—') + ' / ' + tb[1] + ' °C'}</span></div>
          {pr?.temps.chamber != null && <div className="metric"><span className="k">Chamber</span><span className="v mono">{pr.temps.chamber.toFixed(0)} °C</span></div>}
        </div>
      </section>
    );
  } else if (e.type === 'print') {
    const o = e.outcome;
    const setV = (v: 'pass' | 'partial' | 'fail') => {
      J.setVerdict(e, { outcome: v, defects: v === 'pass' ? [] : e.defects || [] }); x.refresh();
      if (v === 'pass') x.toast('Marked as Pass — saved as baseline for this part.', 'ok');
    };
    const toggle = (code: string) => {
      const d = (e.defects || []).slice(), idx = d.indexOf(code);
      if (idx >= 0) d.splice(idx, 1); else d.push(code);
      J.setVerdict(e, { defects: d }); x.refresh();
    };
    topSec = (
      <section className="sheet-sec">
        <div className="sheet-head">
          <span className="sheet-title">Verdict</span>
          <span className="sheet-sub">{o === 'pass' ? 'Saved as baseline' : o ? 'Click to change' : 'Pass sets this as baseline'}</span>
        </div>
        <div className="verdict-grid" role="radiogroup" aria-label="Outcome">
          {(['pass', 'partial', 'fail'] as const).map((v) => (
            <button type="button" key={v} className={v} aria-pressed={o === v} onClick={() => setV(v)}>
              {v === 'pass' ? 'Pass' : v === 'partial' ? 'Partial' : 'Fail'}
            </button>
          ))}
        </div>
        {(o === 'fail' || o === 'partial') && (
          <div className="chip-set">
            <span className="lbl">What went wrong?</span>
            {m.data.defectTypes.map((d) => <Chip key={d.code} on={(e.defects || []).includes(d.code)} onClick={() => toggle(d.code)}>{d.label}</Chip>)}
          </div>
        )}
      </section>
    );
  }

  /* 2. Output & Slicer Settings sections */
  const est = e.est_time_s || 0, act = live && job ? job.elapsed_s : e.actual_time_s;
  const delta = est && act ? Math.round((act - est) / est * 100) : null;
  const pctBar = est && act ? Math.min(100, Math.round((act / est) * 100)) : 100;
  const mtr = metres(m, e.grams, e.filament), layers = J.layers(e);
  const brim = String(r.brim_type ?? 'no_brim'), support = String(r.support_type ?? '');
  const supLbl = r.enable_support && r.enable_support !== '0' ? (SUPPORT[support] || 'On') : 'Off';
  const brimLbl = (BRIM[brim] || brim) + (brim !== 'no_brim' && r.brim_width ? ` ${J.fmtVal('brim_width', r.brim_width)}` : '');
  const nozzleTemp = r.nozzle_temperature != null ? `${r.nozzle_temperature}°` : '—';
  const bedTemp = r.hot_plate_temp != null ? `${r.hot_plate_temp} °C` : '—';

  const outputAndSettings = <>
    <section className="sheet-sec">
      <div className="sheet-head">
        <span className="sheet-title">{isSlice ? 'Slice output' : 'Print output'}</span>
        {delta != null && !live
          ? <span className={cx('sheet-sub', delta > 5 ? 'warn' : 'ok')}>{delta >= 0 ? '+' : ''}{delta}% vs est.</span>
          : <span className="sheet-sub">{pr?.name || (typeof e.printerName === 'string' ? e.printerName : '') || ''}</span>}
      </div>

      {act != null && !live && (
        <div className="time-progress">
          <div className="top">
            <span className="act-v">{m.fmt.duration(act)}<span>actual</span></span>
            {est > 0 && <span className="est-v">est {m.fmt.duration(est)}</span>}
          </div>
          <div className={cx('track-bar', e.outcome === 'fail' && 'fail')}>
            <i style={cssVars({ '--pct': `${pctBar}%` })} />
          </div>
        </div>
      )}

      <div className="metric-grid cols-4">
        <div className="metric">
          <span className="k">{isSlice || live || act == null ? 'Est. time' : 'Layers'}</span>
          <span className="v mono">{isSlice || live || act == null ? (est ? m.fmt.duration(est) : '—') : (layers ? String(layers) : '—')}</span>
        </div>
        <div className="metric">
          <span className="k">Filament</span>
          <span className="v mono">{e.grams != null ? m.fmt.grams(e.grams) : '—'}</span>
        </div>
        <div className="metric">
          <span className="k">Length</span>
          <span className="v mono">{mtr != null ? `${mtr.toFixed(1)} m` : '—'}</span>
        </div>
        <div className="metric">
          <span className="k">Est. cost</span>
          <span className="v mono">{cost(m, e.grams, e.filament) || '—'}</span>
        </div>
      </div>
    </section>

    <section className="sheet-sec">
      <div className="sheet-head">
        <span className="sheet-title">Slicer settings</span>
        {(!real || loaded) && (
          <button type="button" className="sheet-link" onClick={() => setShowExtra((s) => !s)}>
            {showExtra ? 'Hide speeds & seam ▴' : 'Speeds & seam (+6) ▾'}
          </button>
        )}
      </div>
      {e.preset && <div className="sheet-prose" title={presetLabel(e).title}>{e.preset}{presetLabel(e).edited && e.layerHeight != null ? ` · layer height changed to ${e.layerHeight.toFixed(2)}\u00a0mm` : ''}</div>}
      {e.timelapse && (
        <div className="sheet-prose">
          <div>Timelapse recorded by the printer{e.timelapseFile ? ` (${e.timelapseFile})` : ''}. It streams from the printer, so the printer must be on.</div>
          {/* preload none: nothing is read from the printer until Play */}
          <video className="o2-timelapse" controls preload="none" src={e.timelapse} />
        </div>
      )}

      {real && !loaded ? (
        <div className="sheet-prose">{e.detail === 'failed' ? 'Saved settings could not be read.' : 'Reading saved settings…'}</div>
      ) : <>
        <div className="metric-grid">
          <div className="metric"><span className="k">Layer height</span><span className="v mono">{J.fmtVal('layer_height', r.layer_height)}</span></div>
          <div className="metric"><span className="k">Walls</span><span className="v mono">{r.wall_loops != null ? `${String(r.wall_loops)} loops` : '—'}</span></div>
          <div className="metric"><span className="k">Infill</span><span className="v mono">{`${J.fmtVal('sparse_infill_density', r.sparse_infill_density)} ${String(r.sparse_infill_pattern || '')}`.trim()}</span></div>
          <div className="metric"><span className="k">Nozzle / Bed</span><span className="v mono">{`${nozzleTemp} / ${bedTemp}`}</span></div>
          <div className="metric"><span className="k">Supports</span><span className="v mono">{supLbl}</span></div>
          <div className="metric"><span className="k">Brim</span><span className="v mono">{brimLbl}</span></div>
        </div>
        {showExtra && (
          <div className="metric-grid extra">
            <div className="metric"><span className="k">Seam</span><span className="v mono">{String(r.seam_position || '—')}</span></div>
            <div className="metric"><span className="k">Outer wall</span><span className="v mono">{J.fmtVal('outer_wall_speed', r.outer_wall_speed)}</span></div>
            <div className="metric"><span className="k">Inner wall</span><span className="v mono">{J.fmtVal('inner_wall_speed', r.inner_wall_speed)}</span></div>
            <div className="metric"><span className="k">Infill speed</span><span className="v mono">{J.fmtVal('sparse_infill_speed', r.sparse_infill_speed)}</span></div>
            <div className="metric"><span className="k">Travel</span><span className="v mono">{J.fmtVal('travel_speed', r.travel_speed)}</span></div>
            <div className="metric"><span className="k">Sliced with</span><span className="v mono">{e.orcaVersion || '—'}</span></div>
          </div>
        )}
      </>}
    </section>
  </>;

  /* 3. Diff section */
  const picked = x.st.compare ? m.entryById(x.st.compare) : null;
  const base = picked ? J.pickedBaseline(e, picked) : m.baselineFor(e);
  const rel: Record<string, string> = {};
  J.tagsOf(e).forEach((t) => J.TAGS[t]?.family.forEach((k) => { if (!rel[k]) rel[k] = J.TAGS[t].label; }));
  let rows: DiffRow[] = [], baseLabel = '', canUse = false;
  if (base.entry && (base.rule === 'version' || base.rule === 'part' || base.rule === 'picked')) {
    rows = J.diff(e, base.entry).flatMap((g) => g.rows);
    const runNum = J.runsOf(e.partId).findIndex((y) => y.id === base.entry!.id) + 1;
    baseLabel = runNum > 0 ? `Run ${runNum} · ${m.fmt.date(base.entry.createdAt)}` : m.fmt.date(base.entry.createdAt);
    canUse = rows.length > 0;
  }
  rows.sort((a, b) => (rel[b.key] ? 1 : 0) - (rel[a.key] ? 1 : 0) || b.weight - a.weight);

  const applyOld = (keys: string[] | null) => {
    if (!base.entry) return;
    const a = J.resolved(e), b = J.resolved(base.entry), vals: Record<string, unknown> = {};
    (keys ?? Object.keys(a)).forEach((k) => { if (String(a[k]) !== String(b[k])) vals[k] = b[k]; });
    const n = Object.keys(vals).length;
    x.toast(n === 1 ? `${Object.keys(vals)[0]} → ${J.fmtVal(Object.keys(vals)[0], Object.values(vals)[0])}` : `${n} baseline values queued for Prepare`);
    if (!p.id.startsWith('job:')) void openInPrepare(e.partId, e.versionNo, x.toast);
  };

  const diffSec = rows.length > 0 ? (
    <section className="sheet-sec">
      <div className="sheet-head">
        <span className="sheet-title">Changed vs. last good ({rows.length})</span>
        <span className="sheet-sub">{baseLabel}</span>
      </div>
      <div className="diff-rows">
        {rows.map((rw) => (
          <div className="diff-item" key={rw.key}>
            <div className="top">
              <span className="nm">{rw.label}{rel[rw.key] && <span className="rel">· {rel[rw.key]}</span>}</span>
              {canUse && <Button size="sm" onClick={() => applyOld([rw.key])}>Use {J.fmtVal(rw.key, rw.from)}</Button>}
            </div>
            <div className="vals">
              <span className="from">{J.fmtVal(rw.key, rw.from)}</span>
              <span className="arrow">→</span>
              <span className="to">{J.fmtVal(rw.key, rw.to)}</span>
            </div>
            <div className="why">{rw.why}</div>
          </div>
        ))}
      </div>
      <div className="sheet-head">
        {canUse && <Button size="sm" icon="undo" onClick={() => applyOld(null)}>Apply all to Prepare</Button>}
      </div>
    </section>
  ) : (
    <section className="sheet-sec inline-row">
      <span className="sheet-prose">
        {base.entry
          ? <>Same settings as <strong>{baseLabel}</strong> — no changes.</>
          : e.outcome === 'pass'
            ? 'This print is the baseline — later runs compare against it.'
            : 'No good baseline yet — mark a finished print Pass to diff settings.'}
      </span>
    </section>
  );

  const leadDiff = e.outcome === 'fail' || e.outcome === 'partial' || (e.defects || []).length > 0;
  const end = m.endState(e);

  return <>
    {topSec}
    {leadDiff ? <>{diffSec}{outputAndSettings}</> : <>{outputAndSettings}{diffSec}</>}
    <section className="sheet-sec dock-last">
      <div className="sheet-head">
        <span className="sheet-title">Notes</span>
        {e.finishedAt ? <span className="sheet-sub">{m.fmt.dateTime(e.finishedAt)}</span> : end && <span className="sheet-sub">{end.label}</span>}
      </div>
      <Notes key={e.id} initial={e.notes || ''} placeholder="What you noticed (saved as you type)…" onSave={(v) => J.setVerdict(e, { notes: v })} />
    </section>
  </>;
}

// keep Mono imported cleanly if needed by siblings
export { Mono };
