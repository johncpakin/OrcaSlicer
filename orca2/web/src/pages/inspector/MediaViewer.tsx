/* The framed media viewer of both inspector views (mockups/inspector.js renderMedia): one stage with a segmented
   control — 3D · Photos · Layers (part), Photo · Camera · Layers · 3D (print).
   The three.js viewer is not in the web app yet: the 3D tab shows the large isometric render of the part instead,
   with quarter-turn buttons, plus the X/Y/Z dimension callouts. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { IconButton } from '../../components/Button';
import { OutcomeDot, SrcChip, type Outcome } from '../../components/Chip';
import { Segmented, type SegOption } from '../../components/Segmented';
import { Thumb } from '../../components/Thumb';
import type { Model } from '../../data/model';
import type { JournalEntry, Part, PartVersion } from '../../data/types';
import type { PhotoSpec } from '../../data/sample/journalExtra';
import { cssVars } from '../../lib/cssVars';
import { areColorsDark, useDarkStageMode, type DarkStageMode } from '../../lib/imageLuma';
import { renderIso } from '../../lib/iso';
import { ModelViewer, type ModelStats } from '../../components/ModelViewer';
import { animate, easings, motion } from '../../lib/motion';
import { KIND_LABEL, partPhotos } from './facts';
import { PhotoSvg } from './bits';

export type MediaView = '3d' | 'photos' | 'photo' | 'camera' | 'layers';
interface PhotoItem { entry: JournalEntry; ph: PhotoSpec }

/** 3:2 of the column width (4:3, then 5:4 as the window gets taller), capped so the filmstrip (or run cards) and the
    next card's heading stay in view without scrolling */
function useMediaSize(ref: React.RefObject<HTMLDivElement>, isPart: boolean) {
  const [size, setSize] = useState({ w: 460, h: 320 });
  useLayoutEffect(() => {
    const host = ref.current;
    const panel = host?.closest('.insp') as HTMLElement | null;
    const col = (host?.closest('.insp.docked .insp-body') ?? host?.closest('.scroll')) as HTMLElement | null;
    if (!host || !col) return;
    let tm = 0;
    const fit = () => {
      // Measure outer container width so scrollbar toggles inside `.insp-body` can never trigger a resize feedback loop
      const docked = !!panel?.classList.contains('docked');
      const w = docked && panel ? Math.max(240, panel.clientWidth - 48) : host.clientWidth;
      const H = panel ? panel.clientHeight : col.clientHeight;
      const h = docked
        ? Math.max(240, Math.min(Math.round(w * 0.64), Math.round(H * 0.44), 480))
        : Math.max(280, Math.min(Math.round(w / 1.28), H - (isPart ? 240 : 220), 540));
      setSize((s) => (Math.abs(s.w - w) < 2 && Math.abs(s.h - h) < 2 ? s : { w, h }));
    };
    fit();
    const target = panel ?? col;
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { clearTimeout(tm); tm = window.setTimeout(fit, 60); }) : null;
    ro?.observe(target);
    return () => { ro?.disconnect(); clearTimeout(tm); };
  }, [ref, isPart]);
  return size;
}

export function MediaViewer({ m, part, entry, version, view, onView, photo, onPhoto, onStats }: {
  m: Model; part: Part; entry?: JournalEntry | null; version: number; /** real parts: the loaded mesh's size and counts */ onStats?: (s: ModelStats) => void;
  view: MediaView; onView: (v: MediaView) => void; photo: number; onPhoto: (i: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const isPart = !entry;
  const { w, h } = useMediaSize(host, isPart);
  const pr = entry ? m.printerById(entry.printerId) : null;
  const live = !!(entry && entry.state === 'printing' && pr?.camera);
  const photos: PhotoItem[] = useMemo(() => (entry ? m.journal.photosOf(entry).map((ph) => ({ entry, ph })) : partPhotos(m, part)), [m, entry, part]);

  // Auto dark-model detection + Option 1 (Light grid) vs Option 2 (Studio halo) user toggle
  const [darkStageMode, setDarkStageMode] = useDarkStageMode();
  const [imgDark, setImgDark] = useState(false);
  const [meshDark, setMeshDark] = useState(false);
  const [override, setOverride] = useState<'auto' | 'dark' | DarkStageMode>('auto');
  const itemKey = `${part.id}:${entry?.id ?? ''}:${version}`;
  useEffect(() => { setImgDark(false); setMeshDark(false); setOverride('auto'); }, [itemKey]);

  const colorDark = useMemo(() => {
    if (entry?.slots?.length) return areColorsDark(entry.slots.map((s) => s.color));
    if (part.profile3mf?.filaments?.length) return areColorsDark(part.profile3mf.filaments.map((f) => f.hex));
    return false;
  }, [entry?.slots, part.profile3mf?.filaments]);

  const autoDark = imgDark || meshDark || colorDark;
  const activeStage: 'dark' | DarkStageMode = override !== 'auto' ? override : autoDark ? darkStageMode : 'dark';
  const pickStage = (val: 'dark' | DarkStageMode) => {
    setOverride(val);
    if (val === 'light' || val === 'halo') setDarkStageMode(val);
  };

  // fall back when the chosen tab has nothing to show
  let v = view;
  if ((v === 'photos' || v === 'photo') && !photos.length) v = live ? 'camera' : '3d';
  if (v === 'camera' && !live) v = '3d';
  // real parts have no drawn layer preview (the mockup's is a sketch of a sample shape), only what was really made
  if (v === 'layers' && part.real) v = '3d';

  const options: SegOption<MediaView>[] = isPart
    ? [{ value: '3d', label: '3D' }, { value: 'photos', label: `Photos (${photos.length})`, disabled: !photos.length }, ...(part.real ? [] : [{ value: 'layers' as const, label: 'Layers' }])]
    : [{ value: 'photo', label: `Photo (${photos.length})`, disabled: !photos.length },
      ...(live ? [{ value: 'camera' as const, label: <><span className="livedot" />Camera</> }] : []),
      ...(part.real ? [] : [{ value: 'layers' as const, label: 'Layers' }]), { value: '3d', label: part.real ? 'Preview' : '3D' }];

  const stageOptions: SegOption<'dark' | DarkStageMode>[] = [
    { value: 'dark', label: 'Dark' },
    { value: 'halo', label: 'Halo' },
    { value: 'light', label: 'Light' },
  ];

  // media tab, photo step: fade the stage and its overlays, never the segmented controls
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    const d = motion();
    host.current?.querySelectorAll(':scope > :not(.media-seg):not(.stage-seg)').forEach((el) =>
      animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: d['swap-in'], easing: easings.standard }));
  }, [v, photo]);

  const handleStats = (s: ModelStats) => {
    if (s.isDarkModel != null) setMeshDark(s.isDarkModel);
    onStats?.(s);
  };

  let body: ReactNode = null;
  if (v === '3d') body = <ThreeD part={part} entry={entry} m={m} file={entry ? undefined : part.versions.find((x) => x.no === version)} onStats={handleStats} onImgDark={setImgDark} label={entry ? `v${version} render` : `v${version} · ${KIND_LABEL[part.versions.find((x) => x.no === version)?.kind ?? ''] ?? ''}`} />;
  else if (v === 'photos' || v === 'photo') body = <Photos m={m} part={part} list={photos} i={Math.min(photo, photos.length - 1)} onPhoto={onPhoto} w={w} h={h} isPart={isPart} />;
  else if (v === 'camera' && entry && pr) body = <>
    <PhotoSvg as="div" className="stage" html={m.journal.photoSVG(part, { defect: 'clean', caption: 'Live camera', source: 'user', at: m.data.meta.now }, { w, h, big: true })} />
    <span className="vlabel"><span className="live" />Live · {pr.name} camera</span>
    <div className="cap"><span className="txt">{pr.model} · layer {pr.job ? `${pr.job.layer[0]} of ${pr.job.layer[1]}` : '—'}</span>
      <span className="meta"><SrcChip kind="printer" label="camera" /><span className="mono">{m.fmt.clock(m.data.meta.now)}</span></span></div>
  </>;
  else if (v === 'layers') body = <Layers m={m} part={part} entry={entry} version={version} w={w} h={h} />;

  return (
    <div ref={host} className="media" data-view={v} data-stage={v === '3d' && activeStage !== 'dark' ? activeStage : undefined} style={cssVars({ '--media-h': `${h}px` })}>
      <Segmented className="media-seg" label="Media" options={options} value={v} onChange={onView} />
      {v === '3d' && <Segmented className="stage-seg" label="Preview backdrop" options={stageOptions} value={activeStage} onChange={pickStage} />}
      {body}
    </div>
  );
}

function ThreeD({ part, entry, m, file, onStats, onImgDark, label }: { part: Part; entry?: JournalEntry | null; m: Model; file?: PartVersion; onStats?: (s: ModelStats) => void; onImgDark?: (dark: boolean) => void; label: string }) {
  const [turn, setTurn] = useState(0);
  const d = part.dims;
  const thumb = <Thumb geometry={part.real ? undefined : part.shape} image={part.image} color={part.color} rotate={((part.rotate || 0) + turn + 4) % 4} onDarkChange={onImgDark} />;
  // a real part with its file: the actual mesh, orbit by dragging; everything else: the picture
  if (part.real) {
    const layers = entry ? m.journal.layers(entry) : undefined;
    const lh = entry ? m.journal.resolved(entry).layer_height : undefined;
    const dimText = !entry && d ? `${d[0]} × ${d[1]} × ${d[2]} mm`
      : entry && layers ? `${layers} layers${lh ? ` · ${m.journal.fmtVal('layer_height', lh)}` : ''}` : null;
    return <>
      <div className="stage">{file?.fileUrl ? <ModelViewer key={file.fileUrl} url={file.fileUrl} format={file.format} fallback={thumb} onStats={onStats} /> : thumb}</div>
      {dimText && <span className="media-dim">{dimText}</span>}
    </>;
  }
  return <>
    <div className="stage">{thumb}</div>
    <span className="vlabel">{label}</span>
    <div className="orbit">
      <IconButton icon="undo" title="Turn left" aria-label="Turn left" onClick={() => setTurn((t) => t - 1)} />
      <IconButton icon="refresh" title="Turn right" aria-label="Turn right" onClick={() => setTurn((t) => t + 1)} />
    </div>
    {d && <div className="dims">
      <span className="dx"><i /><b>X</b>{d[0]} mm</span>
      <span className="dy"><i /><b>Y</b>{d[1]} mm</span>
      <span className="dz"><i /><b>Z</b>{d[2]} mm</span>
    </div>}
  </>;
}

/** the photo renderer stamps its own "CAM …" text and dot; the caption bar below replaces them */
function bigPhoto(m: Model, p: Part, ph: PhotoSpec, w: number, h: number) {
  return m.journal.photoSVG(p, ph, { w, h, big: true }).replace(/<text x="10" y="[^"]*"[^>]*>CAM [^<]*<\/text><circle [^>]*\/>/, '')
    .replace(`viewBox="0 0 ${w} ${h}"`, `viewBox="${w * 0.16} ${h * 0.1} ${w * 0.68} ${h * 0.78}"`);
}

function Photos({ m, part, list, i, onPhoto, w, h, isPart }: { m: Model; part: Part; list: PhotoItem[]; i: number; onPhoto: (i: number) => void; w: number; h: number; isPart: boolean }) {
  const it = list[i], e = it.entry, n = list.length;
  const html = useMemo(() => bigPhoto(m, part, it.ph, w, h), [m, part, it.ph, w, h]);
  const cam = it.ph.source === 'camera_snapshot';
  return <>
    <PhotoSvg as="div" className="stage" html={html} />
    <div className="cap">
      {n > 1 && <><IconButton icon="chevronLeft" title="Previous photo" onClick={() => onPhoto((i - 1 + n) % n)} /><span className="n mono">{i + 1} / {n}</span></>}
      <span className="txt truncate" title={it.ph.caption}>{it.ph.caption}</span>
      <span className="meta">
        <SrcChip kind={cam ? 'printer' : 'you'} label={cam ? 'camera' : 'your photo'} />
        <span className="mono">{m.fmt.dateTime(it.ph.at)}</span>
        {isPart ? <><OutcomeDot state={m.outcomeClass(e) as Outcome} title={m.outcomeLabel(e)} /><span className="mono">v{e.versionNo}</span></>
          : (e.defects || []).map((d) => <span key={d} className="pill fail bare">{m.defectLabel(d)}</span>)}
      </span>
      {n > 1 && <IconButton icon="chevronRight" title="Next photo" onClick={() => onPhoto((i + 1) % n)} />}
    </div>
  </>;
}

/** sliced preview: the render with layer lines through the part only (masked), cut at the chosen layer, and the
    end-state line for stopped prints */
function Layers({ m, part, entry, version, w, h }: { m: Model; part: Part; entry?: JournalEntry | null; version: number; w: number; h: number }) {
  const src = entry ?? (m.entriesForPart(part.id).find((x) => x.versionNo === version) || m.entriesForPart(part.id)[0]);
  const lh = Number(src ? m.journal.resolved(src).layer_height : m.journal.defaults.layer_height) || 0.2;
  const total = Math.max(1, Math.round((part.dims?.[2] ?? 10) / lh));
  const [layer, setLayer] = useState(total);
  useEffect(() => setLayer(total), [total]);
  const iso = useMemo(() => renderIso(part.shape, { color: part.color, size: [w, h], rotate: part.rotate || 0 }), [part, w, h]);
  const id = useMemo(() => 'ly' + Math.random().toString(36).slice(2, 8), []);
  const top = h * 0.12, bot = h * 0.88, cut = top + (bot - top) * (1 - layer / total);
  const stopFrac = src?.stop_layer ? src.stop_layer / total : null;
  const stopLabel = src?.stop_layer ? `stopped · layer ${src.stop_layer} · ${src.stop_z} mm` : '';
  const stop = stopFrac != null ? top + (bot - top) * (1 - stopFrac) : null;
  const faces = (white: boolean) => iso.faces.map((f, i) => <polygon key={i} points={f.points} fill={white ? '#fff' : f.fill}
    stroke={white ? '#fff' : f.edge === 'line' ? iso.edge : f.edge === 'self' ? f.fill : undefined} strokeWidth={f.edge === 'none' ? undefined : 0.7} />);
  return <>
    <div className="stage">
      <svg className="layers-svg" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        <defs>
          <pattern id={`${id}p`} width="8" height="3" patternUnits="userSpaceOnUse"><rect className="line" width="8" height="1.2" /></pattern>
          {/* the mask is luminance: white keeps, black drops — functional values, not colours of the design */}
          <mask id={`${id}m`}><rect width={w} height={h} fill="#000" /><g>{faces(true)}</g></mask>
        </defs>
        <ellipse className="iso-shadow" cx={iso.shadow.cx} cy={iso.shadow.cy} rx={iso.shadow.rx} ry={iso.shadow.ry} />
        {faces(false)}
        <rect width={w} height={h} fill={`url(#${id}p)`} mask={`url(#${id}m)`} />
        <rect className="cut" x="0" y="0" width={w} height={cut} />
        {stop != null && <>
          <line className="stop-line" x1="0" x2={w} y1={stop} y2={stop} />
          <rect className="stop-tag" x={w - 10 - stopLabel.length * 7.4} y={stop - 24} width={stopLabel.length * 7.4 + 4} height="20" rx="3" />
          <text className="stop-text" x={w - 8 - stopLabel.length * 7.4} y={stop - 10}>{stopLabel}</text>
        </>}
      </svg>
    </div>
    <span className="vlabel">{src ? `${src.id} · ` : 'not sliced yet · '}{m.journal.fmtVal('layer_height', lh)} layers</span>
    <div className="cap layers">
      <span className="txt">Layer <span className="mono">{layer}</span> of <span className="mono">{total}</span> · <span className="mono">{(layer * lh).toFixed(1)} mm</span></span>
      <input type="range" className="range" min={1} max={total} value={layer} aria-label="Layer" onChange={(e) => setLayer(+e.target.value)} />
      <span className="meta"><SrcChip kind="auto" label="from the slice" /></span>
    </div>
  </>;
}

