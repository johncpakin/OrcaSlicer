/* Small building blocks both inspector views share (mockups/inspector.js: mono, qv, paramCells, identRows, results3). */
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ResultsStrip, SpecTable, Swatch, type SpecCell } from '../../components/Data';
import { Icon } from '../../components/Icon';
import { setCssVar } from '../../lib/cssVars';
import type { Model } from '../../data/model';
import type { JournalEntry, Printer } from '../../data/types';
import type { ToolheadInfo } from '../../data/sample/journalExtra';
import { BRIM, SUPPORT, cost, filInfo } from './facts';

export function Mono({ children }: { children: ReactNode }) { return <span className="mono">{children}</span>; }
export function Sub({ children }: { children: ReactNode }) { return <span className="sub">{children}</span>; }

/** a setting value as number + unit: the digits in mono, the unit in the UI face (narrower, quieter) */
export function qv(m: Model, key: string, v: unknown): ReactNode {
  const t = m.journal.fmtVal(key, v), mt = /^(-?[\d.]+) (.+)$/.exec(t);
  return mt ? <><Mono>{mt[1]}</Mono><span className="u">{mt[2]}</span></> : <Mono>{t}</Mono>;
}

/** the slicing parameters people check first; the print view folds the speeds in (its printer row already names the nozzle) */
export function ParamCells({ m, r, pr, speeds }: { m: Model; r: Record<string, unknown>; pr?: Printer | null; speeds?: boolean }) {
  const s = (x: unknown) => String(x);
  const brim = s(r.brim_type), support = s(r.support_type);
  const cells: Array<SpecCell | null> = [
    { k: 'Layer height', v: qv(m, 'layer_height', r.layer_height) },
    speeds ? null : { k: 'Nozzle', v: <><Mono>{s(pr ? pr.nozzle : 0.4)}</Mono><span className="u">mm</span></> },
    { k: 'Walls', v: <Mono>{r.wall_loops != null ? s(r.wall_loops) : '—'}</Mono> },
    { k: 'Infill', v: <>{qv(m, 'sparse_infill_density', r.sparse_infill_density)} <Sub>{s(r.sparse_infill_pattern)}</Sub></> },
    { k: 'Supports', v: r.enable_support && r.enable_support !== '0' ? <><Mono>on</Mono> <Sub>{SUPPORT[support] || support}</Sub></> : <Mono>off</Mono> },
    { k: 'Brim', v: <><Mono>{BRIM[brim] || brim}</Mono>{brim !== 'no_brim' && r.brim_width ? <> <Sub>{m.journal.fmtVal('brim_width', r.brim_width)}</Sub></> : null}</> },
    { k: 'Nozzle temp', v: qv(m, 'nozzle_temperature', r.nozzle_temperature) },
    { k: 'Bed temp', v: qv(m, 'hot_plate_temp', r.hot_plate_temp) },
    { k: 'Seam', v: <Mono>{s(r.seam_position)}</Mono> },
    ...(speeds ? [
      { k: 'Outer wall', v: qv(m, 'outer_wall_speed', r.outer_wall_speed) },
      { k: 'Inner wall', v: qv(m, 'inner_wall_speed', r.inner_wall_speed) },
      { k: 'Infill speed', v: qv(m, 'sparse_infill_speed', r.sparse_infill_speed) },
      { k: 'Travel', v: qv(m, 'travel_speed', r.travel_speed) },
    ] : []),
  ];
  return <SpecTable cells={cells.filter((c): c is SpecCell => !!c)} />;
}

/** identity rows: printer · process · filament */
export function IdentRows({ m, pr, preset, filament, th }: { m: Model; pr?: Printer | null; preset: string; filament: string; th?: Pick<ToolheadInfo, 'color' | 'colorName'> | null }) {
  const f = filInfo(m, filament), mat = m.journal.materialOf(filament);
  return (
    <div className="ident">
      <div className="i"><span className="ico"><Icon name="printer" /></span><span className="k">Printer</span>
        <span className="v">{pr ? pr.name : '—'}{pr && <> <Sub>{`${pr.model} · ${pr.nozzle} mm nozzle`}</Sub></>}</span></div>
      <div className="i"><span className="ico"><Icon name="sliders" /></span><span className="k">Process</span>
        <span className="v truncate" title={preset}>{preset}</span></div>
      <div className="i"><span className="ico"><Swatch color={th?.color || 'var(--filament-grey)'} big /></span><span className="k">Filament</span>
        <span className="v">{mat}{th?.colorName ? ` · ${th.colorName}` : ''} <Sub>{`${f.brand} · ${filament}`}</Sub></span></div>
    </div>
  );
}

export function Results3({ m, time_s, grams, filament, whenK, whenV, est }: { m: Model; time_s?: number | null; grams?: number | null; filament: string; whenK: string; whenV: string; est?: boolean }) {
  return <ResultsStrip items={[
    { v: m.fmt.duration(time_s), k: est ? 'estimated' : 'print time' },
    { v: m.fmt.grams(grams), k: 'filament' },
    { v: cost(m, grams, filament) || '—', k: 'cost' },
    { v: whenV, k: whenK.toLowerCase() },
  ]} />;
}

/** the "G-code cached ✓" fact next to a Print again button */
export function CachedFact({ m, x }: { m: Model; x: JournalEntry }) {
  const p = m.printAgainPlan(x);
  return p.mode === 'send'
    ? <span className="fact-cached" title={p.reason}><Icon name="check" size="sm" />G-code cached</span>
    : <span className="fact-cached no" title={p.reason}><Icon name="refresh" size="sm" />Re-slices in Prepare</span>;
}

/** a photo render (sample data: an SVG string from fixed templates + escaped text) */
export function PhotoSvg({ html, as: Tag = 'span', className }: { html: string; as?: 'span' | 'div'; className?: string }) {
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Notes: saved as you type, 2–4 lines at rest, grows while focused (the height is a measured value: --notes-h) */
export function Notes({ initial, placeholder, onSave }: { initial: string; placeholder: string; onSave: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null), tm = useRef(0);
  const fit = useCallback(() => {
    const el = ref.current; if (!el) return;
    setCssVar(el, '--notes-h', 'auto');
    setCssVar(el, '--notes-h', `${Math.min(el.scrollHeight + 2, document.activeElement === el ? 320 : 120)}px`);
  }, []);
  useLayoutEffect(fit, [fit]);
  useEffect(() => () => clearTimeout(tm.current), []);
  return <textarea ref={ref} className="textarea" rows={2} defaultValue={initial} placeholder={placeholder} onFocus={fit} onBlur={fit}
    onChange={(e) => { fit(); const v = e.target.value; clearTimeout(tm.current); tm.current = window.setTimeout(() => onSave(v), 300); }} />;
}
