/* Part inspector — Split Sheet (Hairline) layout. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { OutcomePill, type Outcome } from '../../components/Chip';
import { Icon } from '../../components/Icon';
import type { MenuItem } from '../../components/Menu';
import { PartThumb } from '../../components/Thumb';
import { openInPrepare, openScreen } from '../../app/nav';
import { loadEntryDetail, useData } from '../../data/source';
import type { Part, PartVersion, Printer } from '../../data/types';
import { cssVars } from '../../lib/cssVars';
import { cx } from '../../lib/cx';
import { Notes, PhotoSvg } from './bits';
import { ConfirmDialog, PromptDialog } from './dialogs';
import {
  BRIM, SUPPORT, activePrinter, cost, fmtBytes, meshMeta, partDesc, partNotes, partPhotos, partTags, saveTags, siteOf, versionLabel, volumeOf,
} from './facts';
import { setFavorite } from '../library/persist';
import { MediaViewer } from './MediaViewer';
import { matchFilament } from './spoolMatch';
import { BackButton, HeadTail, MenuTrigger, PrepareSplitButton, type View } from './view';

const longDate: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

export function partOf(x: View) { return x.m.partById(x.st.id)!; }
export function verOf(x: View, p: Part): PartVersion { return p.versions.find((v) => v.no === x.st.ver) ?? p.versions[p.versions.length - 1]; }

/** Print again: opens the part in Prepare with that print's version. A print from the printer's history uses the
    library part its file name matched, if any. */
export function printAgain(x: View, target: string) {
  const plan = x.m.printAgainPlan(target);
  if (plan.mode === 'send' && plan.entry) {
    const lib = plan.part && !plan.part.id.startsWith('job:') ? plan.part : plan.entry.libPartId ? x.m.partById(plan.entry.libPartId) : undefined;
    if (lib) void openInPrepare(lib.id, lib === plan.part ? plan.entry.versionNo : lib.versions[lib.versions.length - 1]?.no ?? 1, x.toast);
    else x.toast('This print is not linked to a part in your library, so there is nothing to open in Prepare');
    return;
  }
  if (plan.mode === 'prepare' && plan.part) {
    void openInPrepare(plan.part.id, plan.entry?.versionNo ?? plan.part.versions[plan.part.versions.length - 1]?.no ?? 1, x.toast);
    return;
  }
  x.toast('Nothing to print');
}

function addVersion(x: View, p: Part, name: string) {
  const ext = (name.split('.').pop() || 'step').toLowerCase();
  const v: PartVersion = { no: p.versions.length + 1, kind: 'imported', format: ext === 'stp' ? 'step' : ext, fileName: name, createdAt: x.m.data.meta.now, notes: '' };
  p.versions.push(v); p.updatedAt = v.createdAt;
  let extra: PartVersion[] = [];
  try { extra = JSON.parse(x.m.session('orca2.part.extraVersions.' + p.id) || '[]'); } catch { /* fresh */ }
  x.m.session('orca2.part.extraVersions.' + p.id, JSON.stringify([...extra, v]));
  x.set({ ver: v.no }); x.refresh();
  x.toast(`Added v${v.no} from ${name}`, 'ok');
}

function BedFitDiagram({ dims, bed, fits }: { dims: [number, number, number]; bed: { w: number; d: number }; fits: boolean }) {
  const px = 64;
  const w = Math.min(px - 6, Math.max(8, (dims[0] / bed.w) * px));
  const d = Math.min(px - 6, Math.max(8, (dims[1] / bed.d) * px));
  const rx = (px - w) / 2, ry = (px - d) / 2;
  return (
    <svg className="bed-svg" viewBox={`0 0 ${px} ${px}`} aria-hidden="true">
      <line className="axis" x1={px / 2} y1={0} x2={px / 2} y2={px} />
      <line className="axis" x1={0} y1={px / 2} x2={px} y2={px / 2} />
      <rect className={cx('part-rect', !fits && 'no')} x={rx} y={ry} width={w} height={d} rx={1.5} />
    </svg>
  );
}

export function PartHead({ x, fileInput }: { x: View; fileInput: () => void }) {
  const { client, reload } = useData();
  const p = partOf(x), v = verOf(x, p), m = x.m;
  const good = m.lastGoodPrint(p.id);
  const coll = m.data.collections.find((c) => c.id === p.collection);
  const mm = meshMeta(m, p, v);
  const fileSize = mm.sizes[v.format] ?? mm.sizes.stl;
  const plan = good ? m.printAgainPlan(good) : null;

  const reveal = () => {
    if (p.real && client) {
      client.reveal({ part_id: Number(p.id), version_no: v.no })
        .catch(() => x.toast(`Could not locate ${v.fileName || p.name} on disk`, 'warn'));
      return;
    }
    x.toast(`Shows ${v.fileName || p.name} in Finder`);
  };

  const menu: MenuItem[] = [
    {
      label: 'Rename…', icon: 'edit', onClick: () => x.dialog(
        <PromptDialog title="Rename part" label="Name" initial={p.name} ok="Rename" onClose={() => x.dialog(null)}
          onOk={(n) => {
            p.name = n; x.refresh();
            if (p.real && client) client.updatePart(p.id, { name: n }).then(() => reload()).catch(() => {});
            x.toast(`Renamed to ${n}`, 'ok');
          }} />,
      ),
    },
    { label: 'Add version…', icon: 'plus', onClick: fileInput },
    { label: 'Reveal in Finder', icon: 'external', onClick: reveal },
    { sep: true },
    {
      label: 'Archive', icon: 'trash', danger: true, onClick: () => x.dialog(
        <ConfirmDialog title={`Archive ${p.name}?`} ok="Archive" danger onClose={() => x.dialog(null)}
          onOk={() => {
            if (p.real && client) client.updatePart(p.id, { archived: true }).then(() => reload()).catch(() => {});
            x.toast(`Archived ${p.name}`); x.close();
          }}>Hides it from the library. Files on disk stay where they are.</ConfirmDialog>,
      ),
    },
  ];

  const is3mfVer = (ver?: PartVersion) => !!ver && (ver.format.toLowerCase() === '3mf' || (ver.fileName?.toLowerCase().endsWith('.3mf') ?? false));
  const goodVer = good ? p.versions.find((y) => y.no === good.versionNo) ?? v : v;

  return <>
    <BackButton x={x} />
    <div className="ttl">
      <div className="line">
        <h1>{p.name}</h1>
        {!p.id.startsWith('job:') && (
          <button type="button" className={cx('insp-fav', p.favorite && 'on')} aria-pressed={p.favorite} title={p.favorite ? 'Remove from favorites' : 'Add to favorites'}
            onClick={() => setFavorite(client, p, !p.favorite, x.refresh, () => x.toast(`Could not save the favorite for ${p.name}`, 'warn'))}>
            <Icon name={p.favorite ? 'starFill' : 'star'} />
          </button>
        )}
        <span className="vpill">v{v.no}</span>
        {good && <span className="insp-status ok"><i className="dot" />Verified good</span>}
      </div>
      <div className="sub">
        <span>{coll ? coll.name : 'Unfiled'}</span>
        {v.fileName && <><span className="sep">·</span><span className="mono">{v.fileName}</span></>}
        {fileSize != null && <><span className="sep">·</span><span className="mono">{fmtBytes(fileSize)}</span></>}
      </div>
    </div>
    <div className="acts">
      {good ? <>
        <Button variant="primary" icon="printer" title={plan?.reason} onClick={() => printAgain(x, good.id)}>Print again</Button>
        <PrepareSplitButton partId={p.id} versionNo={good.versionNo} is3mf={is3mfVer(goodVer)} toast={x.toast} />
      </> : (
        <PrepareSplitButton partId={p.id} versionNo={v.no} is3mf={is3mfVer(v)} variant="primary" toast={x.toast} />
      )}
      <MenuTrigger iconBtn items={menu} />
    </div>
    <HeadTail x={x} />
  </>;
}

export function PartLeft({ x, fileRef }: { x: View; fileRef: React.RefObject<HTMLInputElement> }) {
  const { client } = useData();
  const p = partOf(x), v = verOf(x, p), m = x.m, photos = partPhotos(m, p);
  const v0 = p.versions[0];
  const desc = useRef<HTMLParagraphElement>(null);
  const [over, setOver] = useState(false);

  const saveDesc = () => {
    const t = desc.current?.textContent?.trim() ?? '';
    m.session('orca2.insp.desc.' + p.id, t);
    p.description = t;
    if (p.real && client) client.updatePart(p.id, { description: t }).catch(() => {});
  };

  const reveal = () => {
    if (p.real && client) {
      client.reveal({ part_id: Number(p.id), version_no: v.no })
        .catch(() => x.toast(`Could not locate ${v.fileName || p.name} on disk`, 'warn'));
      return;
    }
    x.toast(`Shows ${v.fileName || p.name} in Finder`);
  };

  const sourceText = p.sourceUrl ? siteOf(p.sourceUrl)
    : v0?.kind === 'ai_generated' ? 'Made in Studio'
      : v0?.kind === 'design' ? 'Designed in Orca'
        : `Imported ${(v0?.format || '').toUpperCase() || 'file'}`;

  const drag = (on: boolean) => (e: React.DragEvent) => { e.preventDefault(); setOver(on); };

  return <>
    <MediaViewer m={m} part={p} version={v.no}
      onStats={(s) => {
        const sameMesh = p.mesh?.tris === s.triangles && p.mesh?.volumeCm3 === s.volumeCm3 && p.dims;
        if (sameMesh && p.profile3mf === s.profile3mf) return;
        p.dims = s.size.map((n) => Math.round(n * 10) / 10) as [number, number, number];
        p.mesh = { tris: s.triangles, bodies: s.bodies, volumeCm3: s.volumeCm3 };
        if (s.profile3mf) p.profile3mf = s.profile3mf;
        x.refresh();
      }}
      view={x.st.view === 'photos' && photos.length ? 'photos' : x.st.view === 'layers' ? 'layers' : '3d'}
      onView={(view) => x.set({ view })} photo={x.st.photo} onPhoto={(photo) => x.set({ photo })} />

    {/* Compact inline version bar (drop a file here to add a version) */}
    <div className={cx('ver-bar', over && 'over')}
      onDragEnter={drag(true)} onDragOver={drag(true)} onDragLeave={drag(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); addVersion(x, p, e.dataTransfer?.files?.[0]?.name || 'dropped_file.step'); }}>
      <div className="ver-pills" role="listbox" aria-label="Versions">
        {p.versions.map((y) => {
          const lbl = versionLabel(p, y) || y.notes || (y.format ? `Original ${y.format.toUpperCase()}` : 'Version');
          return (
            <button type="button" key={y.no} className="ver-pill" role="option" aria-selected={y.no === v.no} aria-current={y.no === v.no}
              title={`v${y.no} · ${y.fileName || ''}`} onClick={() => { if (y.no !== v.no) x.set({ ver: y.no }); }}>
              <span className="vno">v{y.no}</span>
              <span>{lbl}</span>
              <span className="dt">· {m.fmt.date(y.createdAt)}</span>
            </button>
          );
        })}
      </div>
      <button type="button" className="sheet-link" onClick={() => fileRef.current?.click()}>+ Add version</button>
    </div>

    {/* About & provenance */}
    <div className="left-sec dock-after">
      <div className="sheet-head">
        <span className="sheet-title">About</span>
        <button type="button" className="sheet-link" onClick={reveal}>
          Reveal in Finder<Icon name="external" size="sm" />
        </button>
      </div>
      <p ref={desc} key={p.id} className="desc" contentEditable suppressContentEditableWarning spellCheck={false}
        data-placeholder="No description yet — click to add tolerances, hardware, or assembly notes."
        onBlur={saveDesc} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}>{partDesc(m, p)}</p>
      <div className="metric-grid">
        <div className="metric"><span className="k">Creator</span><span className="v">{p.creator || 'You'}</span></div>
        <div className="metric"><span className="k">Added</span><span className="v">{m.fmt.date(p.createdAt, longDate)}</span></div>
        <div className="metric"><span className="k">Source</span><span className="v">{sourceText}</span></div>
      </div>
    </div>
  </>;
}

export function PartRight({ x }: { x: View }) {
  const { client, spools, toolheads } = useData();
  const p = partOf(x), v = verOf(x, p), m = x.m, J = m.journal;
  const prints = m.printsForPart(p.id), good = m.lastGoodPrint(p.id), latest = m.entriesForPart(p.id)[0];
  const src = good || latest;
  const tags = partTags(m, p);

  // the journal list carries no settings: fetch this entry's (as the print view does) before showing them
  useEffect(() => {
    if (m.sample || !client || !src || src.sliceId == null || src.detail) return;
    void loadEntryDetail(client, src).then(() => x.refresh());
  }, [m, client, src, x]);

  const updateTags = (next: string[]) => {
    saveTags(m, p, next);
    if (p.real && client) client.updatePart(p.id, { tags: next }).catch(() => {});
    x.refresh();
  };
  const addTag = () => x.dialog(
    <PromptDialog title="Add tag" label="Tag" placeholder="e.g. functional" ok="Add" onClose={() => x.dialog(null)}
      onOk={(t) => { const n = t.toLowerCase(); if (!tags.includes(n)) updateTags([...tags, n]); }} />,
  );

  /* 1. Print Setup section */
  let setupSec: ReactNode;
  if (src) {
    const r = J.resolved(src), pr = m.printerById(src.printerId);
    const brim = String(r.brim_type ?? 'no_brim'), support = String(r.support_type ?? '');
    const supLbl = r.enable_support && r.enable_support !== '0' ? (SUPPORT[support] || 'On') : 'Off';
    const brimLbl = (BRIM[brim] || brim) + (brim !== 'no_brim' && r.brim_width ? ` ${m.journal.fmtVal('brim_width', r.brim_width)}` : '');
    const dur = m.fmt.duration(good ? good.actual_time_s : (src.actual_time_s || src.est_time_s));
    const g = src.grams != null ? m.fmt.grams(src.grams) : null;
    const c = cost(m, src.grams, src.filament);
    const metaLine = [dur, g, c].filter(Boolean).join(' · ');

    setupSec = (
      <section className="sheet-sec">
        <div className="sheet-head">
          <span className="sheet-title">{good ? 'Print profile that worked' : 'Last sliced setup'}</span>
          <span className="sheet-sub" title={src.preset}>{src.preset || '—'}</span>
        </div>
        <div className="sheet-prose">
          {good ? `Saved from your last good print, ${m.fmt.date(good.createdAt)}` : `Sliced ${m.fmt.date(src.createdAt)} · not yet confirmed good`}
          {metaLine ? ` · ${metaLine}` : ''}
        </div>
        {!m.sample && src.detail !== 'loaded' ? (
          <div className="sheet-prose">{src.sliceId == null ? 'No slicer settings were recorded for this print.'
            : src.detail === 'failed' ? 'Saved settings could not be read.' : 'Reading saved settings…'}</div>
        ) : (
        <div className="metric-grid">
          <div className="metric"><span className="k">Layer height</span><span className="v mono">{J.fmtVal('layer_height', r.layer_height)}</span></div>
          <div className="metric"><span className="k">Nozzle</span><span className="v mono">{pr ? `${pr.nozzle} mm` : '0.4 mm'}</span></div>
          <div className="metric"><span className="k">Walls</span><span className="v mono">{r.wall_loops != null ? `${String(r.wall_loops)} loops` : '—'}</span></div>
          <div className="metric"><span className="k">Infill</span><span className="v mono">{`${J.fmtVal('sparse_infill_density', r.sparse_infill_density)} ${String(r.sparse_infill_pattern || '')}`.trim()}</span></div>
          <div className="metric"><span className="k">Supports</span><span className="v mono">{supLbl}</span></div>
          <div className="metric"><span className="k">Brim</span><span className="v mono">{brimLbl}</span></div>
        </div>
        )}
      </section>
    );
  } else if (p.profile3mf && (p.profile3mf.layerHeight || p.profile3mf.walls || p.profile3mf.infill)) {
    const pf = p.profile3mf;
    setupSec = (
      <section className="sheet-sec">
        <div className="sheet-head">
          <span className="sheet-title">3MF print settings</span>
          {pf.preset && <span className="sheet-sub" title={pf.preset}>{pf.preset}</span>}
        </div>
        <div className="sheet-prose">
          Saved in {v.fileName || '3MF'} · not printed by you yet{pf.printer ? ` · ${pf.printer}` : ''}
        </div>
        <div className="metric-grid">
          <div className="metric"><span className="k">Layer height</span><span className="v mono">{pf.layerHeight || '—'}</span></div>
          <div className="metric"><span className="k">Nozzle</span><span className="v mono">{pf.nozzle || '—'}</span></div>
          <div className="metric"><span className="k">Walls</span><span className="v mono">{pf.walls || '—'}</span></div>
          <div className="metric"><span className="k">Infill</span><span className="v mono">{pf.infill || '—'}</span></div>
          <div className="metric"><span className="k">Supports</span><span className="v mono">{pf.supports || '—'}</span></div>
          <div className="metric"><span className="k">Brim</span><span className="v mono">{pf.brim || '—'}</span></div>
        </div>
      </section>
    );
  } else {
    const pr = activePrinter(m);
    setupSec = (
      <section className="sheet-sec">
        <div className="sheet-head">
          <span className="sheet-title">Prepare setup</span>
          <span className="sheet-sub">Not sliced yet</span>
        </div>
        <div className="sheet-prose">
          No print settings saved for this {(v.format || 'file').toUpperCase()} yet. Open in Prepare to slice — your settings and results will appear here automatically.
        </div>
        {pr && (
          <div className="quick-prep">
            <div className="qp-box">
              <span className="k">Target printer</span>
              <span className="qp-val"><span>{pr.name}</span>{pr.bed.w > 0 && <span className="mono">{pr.bed.w}×{pr.bed.d}</span>}</span>
            </div>
            <div className="qp-box">
              <span className="k">File format</span>
              <span className="qp-val"><span>{(v.format || '—').toUpperCase()}</span><span className="mono">{meshMeta(m, p, v).sizes[v.format] != null ? fmtBytes(meshMeta(m, p, v).sizes[v.format]!) : ''}</span></span>
            </div>
          </div>
        )}
      </section>
    );
  }

  /* 2. Filaments section (from 3MF project_settings or last print's toolheads, matched against U1 + tracked spools) */
  const filList = p.profile3mf?.filaments?.length
    ? p.profile3mf.filaments.map((f) => ({ slot: `C${f.slot}`, hex: f.hex, material: f.material, name: f.name }))
    : src?.slots?.length
      ? src.slots.map((s) => ({ slot: `T${s.t + 1}`, hex: s.color, material: s.material, name: s.filament.replace(/\s*@.*$/, '') || s.material }))
      : [];

  const filamentsSec = filList.length > 0 && (
    <section className="sheet-sec">
      <div className="sheet-head">
        <span className="sheet-title">Filaments ({filList.length})</span>
        <span className="sheet-sub">{spools.length || toolheads.length ? 'Matched to printer and spools' : 'Read from file'}</span>
      </div>
      <div className="fil-rows">
        {filList.map((f, idx) => {
          const hit = matchFilament(f.hex, f.material, spools, toolheads);
          return (
            <div className="fil-row" key={`${f.slot}-${idx}`}>
              <div className="left">
                <span className="dot" style={cssVars({ '--swatch': f.hex || 'var(--filament-grey)' })} />
                <span className="nm" title={f.name}>{f.name}</span>
              </div>
              <div className="right">
                {hit ? <>
                  <span className={cx('st', hit.tone === 'ok' && 'ok', hit.tone === 'accent' && 'accent')}>{hit.status}</span>
                  {hit.detail && <span className="rem">· {hit.detail}</span>}
                </> : <span className="rem">{f.material}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );

  /* 3. Geometry & bed fit */
  const vol = volumeOf(m, p), mm = meshMeta(m, p, v);
  const bedPrinter: Printer | undefined = m.data.printers.find((q) => q.bed.w > 0 && q.bed.d > 0);
  const fit = bedPrinter && p.dims ? m.fitsPrinter(p, bedPrinter) : null;
  const solidG = vol != null ? (vol * 1.24 >= 10 ? Math.round(vol * 1.24) : Math.round(vol * 1.24 * 10) / 10) : null;

  const geometrySec = (
    <section className="sheet-sec">
      <div className="sheet-head">
        <span className="sheet-title">{fit ? 'Geometry & bed fit' : 'Geometry'}</span>
        {fit && bedPrinter && (
          <span className={cx('sheet-sub', fit.fits ? 'ok' : 'warn')}>
            {fit.fits ? `Fits ${bedPrinter.name} (${bedPrinter.bed.w}×${bedPrinter.bed.d} mm)` : `Exceeds ${bedPrinter.name} bed`}
          </span>
        )}
      </div>
      <div className="bed-fit">
        {fit && bedPrinter && p.dims && <BedFitDiagram dims={p.dims} bed={bedPrinter.bed} fits={fit.fits} />}
        <div className="metric-grid cols-2">
          <div className="metric"><span className="k">Volume</span><span className="v mono">{vol != null ? `${vol} cm³` : '—'}</span></div>
          <div className="metric"><span className="k">Solid PLA</span><span className="v mono">{solidG != null ? `~${solidG} g` : '—'}</span></div>
          <div className="metric"><span className="k">Bodies</span><span className="v mono">{mm.tris != null ? `${mm.bodies} · ${mm.tris.toLocaleString('en-GB')} tris` : '—'}</span></div>
          <div className="metric"><span className="k">Dimensions</span><span className="v mono">{p.dims ? `${p.dims[0]} × ${p.dims[1]} × ${p.dims[2]} mm` : '—'}</span></div>
        </div>
      </div>
    </section>
  );

  /* 4. Print history (only when printed) */
  const printsSec = prints.length > 0 && (
    <section className="sheet-sec">
      <div className="sheet-head">
        <span className="sheet-title">Print history ({prints.length})</span>
        {prints.length > 4 && (
          <button type="button" className="sheet-link" onClick={() => { x.close(); void openScreen('journal', { partId: p.id }, x.toast); }}>
            All in Journal<Icon name="arrowRight" size="sm" />
          </button>
        )}
      </div>
      <div className="prints">
        {prints.slice(0, 4).map((e) => {
          const pr2 = m.printerById(e.printerId), ph = J.photosOf(e)[0];
          return (
            <button type="button" className="print-row" key={e.id} data-id={e.id} onClick={() => x.push('print', e.id)}>
              <span className="th">{ph ? <PhotoSvg html={J.photoSVG(p, ph, { w: 64, h: 48 })} /> : <PartThumb part={p} />}</span>
              <span className="d">{m.fmt.date(e.createdAt)}<small>{m.fmt.clock(e.createdAt)}</small></span><span className="v">v{e.versionNo}</span>
              <span className="pr truncate">{pr2?.name ?? ''}</span>
              <OutcomePill state={m.outcomeClass(e) as Outcome} label={m.outcomeLabel(e)} />
              <span className="num">{e.state === 'printing' ? '' : m.fmt.duration(e.actual_time_s)}</span><span className="num">{e.grams != null ? m.fmt.grams(e.grams) : ''}</span>
            </button>
          );
        })}
      </div>
    </section>
  );

  /* 5. Notes & tags */
  const notesSec = (
    <section className="sheet-sec dock-last">
      <div className="sheet-head">
        <span className="sheet-title">Notes &amp; tags</span>
      </div>
      <Notes key={p.id} initial={partNotes(m, p)} placeholder="Add a note for this part (auto-saved)…"
        onSave={(val) => m.session('orca2.part.notes.' + p.id, val)} />
      <div className="tag-row">
        {tags.map((t) => (
          <button type="button" key={t} className="tag-pill" title="Remove tag" onClick={() => updateTags(tags.filter((y) => y !== t))}>
            {t}<Icon name="x" />
          </button>
        ))}
        <button type="button" className="tag-pill add" onClick={addTag}><Icon name="plus" />Add tag</button>
      </div>
    </section>
  );

  return <>{setupSec}{filamentsSec}{geometrySec}{printsSec}{notesSec}</>;
}

/** the hidden file input behind "Add version" */
export function VersionFileInput({ x, inputRef }: { x: View; inputRef: React.RefObject<HTMLInputElement> }) {
  return <input ref={inputRef} type="file" accept=".step,.stp,.stl,.3mf" hidden
    onChange={(e) => { const f = e.target.files?.[0]; if (f) addVersion(x, partOf(x), f.name); e.target.value = ''; }} />;
}
