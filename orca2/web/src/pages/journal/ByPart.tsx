/* By part view: one row per part (versions, runs, yield, last outcome, history dots, totals), expandable to its runs
   with what changed between them; tick two runs to Compare two. */
import { Icon } from '../../components/Icon';
import { PartThumb } from '../../components/Thumb';
import type { JournalEntry } from '../../data/types';
import { cx } from '../../lib/cx';
import { defectLabels, overPct, rateTone, stripPreset, type PartRow } from './logic';
import { EntryPill, PrintAgainButton, stop, type JournalActions } from './shared';
import { activate } from './Timeline';

export interface ByPartState {
  expanded: Record<string, boolean>;
  picked: Record<string, string[]>;
  toggle(partId: string): void;
  pick(partId: string, entryId: string): void;
  compare(partId: string): void;
}

const DECIDED = ['pass', 'fail', 'partial'];

function RunRow({ a, r, e, picked, onPick }: { a: JournalActions; r: PartRow; e: JournalEntry; picked: boolean; onPick: () => void }) {
  const m = a.model, { fmt } = m;
  const n = r.all.indexOf(e), prev = r.all[n - 1], pr = m.printerById(e.printerId);
  const d = prev ? m.journal.diffCount(e, prev) : null;
  const over = overPct(e, true), best = m.journal.bestRun(r.all);
  const open = () => a.openPrint(e.id);
  return (
    <div className={cx('prun hover-host', picked && 'picked')} role="link" tabIndex={0} data-id={e.id} onClick={open} onKeyDown={activate(open)}>
      <input type="checkbox" className="cb" checked={picked} onChange={onPick} onClick={(ev) => ev.stopPropagation()}
        title="Tick two runs to compare their settings" aria-label={`Select run ${n + 1}`} />
      <span className="no">#{n + 1}{e === best && <span className="base" title="The run later compares start from">baseline</span>}</span>
      <span className="when">{fmt.date(e.createdAt)}<small>{fmt.clock(e.createdAt)}</small></span>
      <span className="v">v{e.versionNo}</span>
      <span className="pp"><span className="truncate">{pr?.name ?? '—'}</span><small className="truncate" title={e.preset}>{stripPreset(e.preset)}</small></span>
      <span className="tm">
        {e.state === 'printing' ? 'printing' : fmt.duration(e.actual_time_s)}
        <small>est {fmt.duration(e.est_time_s)}{over != null && <> <span className={over > 5 ? 'over' : 'under'}>{over > 0 ? '+' : ''}{over}%</span></>}</small>
      </span>
      <span className="g">{e.state === 'printing' ? '—' : fmt.grams(e.grams)}</span>
      <span className="out"><EntryPill model={m} e={e} /></span>
      <span className="tags">{defectLabels(m, e).map((t) => <span className="tag" key={t}>{t}</span>)}</span>
      <span className="dl">
        {prev ? <span className={cx('dchip', !d && 'zero')}>{d ? `${d} setting${d > 1 ? 's' : ''} changed` : 'same settings'}</span> : <span className="faint">first run</span>}
      </span>
      <span className="act"><PrintAgainButton a={a} e={e} className="on-hover" /></span>
      <Icon name="chevronRight" size="sm" className="chev" />
    </div>
  );
}

function PartGroup({ a, r, s }: { a: JournalActions; r: PartRow; s: ByPartState }) {
  const m = a.model, { fmt } = m, p = r.part;
  const decided = r.runs.filter((e) => DECIDED.includes(e.outcome ?? ''));
  const passes = decided.filter((e) => e.outcome === 'pass').length;
  const rate = decided.length ? Math.round(passes / decided.length * 100) : null;
  const vers: number[] = [];
  (r.runs.length ? r.runs : [r.last]).forEach((e) => { if (!vers.includes(e.versionNo)) vers.push(e.versionNo); });
  vers.sort((x, y) => x - y);
  const lastRun = r.runs[r.runs.length - 1], open = !!s.expanded[p.id], pk = s.picked[p.id] || [];
  const toggle = () => s.toggle(p.id);
  const ticked = pk.map((id) => r.all.findIndex((e) => e.id === id) + 1).sort((x, y) => x - y);
  return (
    <div className={cx('pgroup', open && 'open')} data-part={p.id}>
      <div className="prow hover-host" role="button" tabIndex={0} aria-expanded={open} title={`${open ? 'Hide' : 'Show'} the runs of ${p.name}`} onClick={toggle} onKeyDown={activate(toggle)}>
        <Icon name="chevronRight" size="sm" className="chev" />
        <PartThumb part={p} shape="sq" />
        <div className="pname">
          <b className="truncate">{p.name}</b>
          <span className="vers">
            {vers.map((v) => {
              const ver = p.versions.find((x) => x.no === v);
              return <span className="v" key={v}>v{v}{ver?.kind === 'ai_generated' && <> <span className="kind ai_generated">AI</span></>}</span>;
            })}
            {r.slices > 0 && <span className="sl">+ {r.slices} slice{r.slices > 1 ? 's' : ''}</span>}
          </span>
        </div>
        <div className="pruns"><b>{r.runs.length}</b><small>{r.runs.length === r.all.length ? (r.runs.length === 1 ? 'run' : 'runs') : `of ${r.all.length} runs`}</small></div>
        <div className="prate">
          {rate == null ? <span className="faint">—</span> : <><b className={rateTone(rate, 50)}>{rate}%</b><small>{passes} of {decided.length} good</small></>}
        </div>
        <div className="plast">
          {lastRun ? <><EntryPill model={m} e={lastRun} /><small>{fmt.ago(lastRun.finishedAt || lastRun.createdAt)}</small></>
            : <><span className="pill bare accent">Sliced</span><small>not printed</small></>}
        </div>
        <div className="phist" title="Outcome of each run, oldest first">
          {r.runs.length ? r.runs.map((e) => (
            <i key={e.id} className={cx('hd', m.outcomeClass(e))} title={`#${r.all.indexOf(e) + 1} · ${fmt.date(e.createdAt)} · v${e.versionNo} · ${m.outcomeLabel(e)}`} />
          )) : <span className="faint small">no runs</span>}
        </div>
        <div className="ptot"><span>{r.secs ? fmt.duration(r.secs) : '—'}</span><small>{r.grams ? fmt.grams(r.grams) : '—'}</small></div>
        <div className="pact"><PrintAgainButton a={a} e={m.lastGoodPrint(p.id) || lastRun || r.last} className="on-hover" /></div>
      </div>
      {open && <div className="pruns-list">
        {r.runs.length ? r.runs.slice().reverse().map((e) => (
          <RunRow key={e.id} a={a} r={r} e={e} picked={pk.includes(e.id)} onPick={() => s.pick(p.id, e.id)} />
        )) : <div className="faint small none">Only sliced in this range, never printed.</div>}
        {r.runs.length > 1 && (
          <div className="pfoot">
            {pk.length === 2
              ? <span>Runs <b>#{ticked[0]}</b> and <b>#{ticked[1]}</b> ticked.</span>
              : <span>Tick two runs to see every setting that differs between them.</span>}
            <button type="button" className="btn sm primary" disabled={pk.length !== 2} onClick={stop(() => s.compare(p.id))}>
              <Icon name="compare" size="sm" />Compare two
            </button>
          </div>
        )}
      </div>}
    </div>
  );
}

/** Run ids in document order (every part's runs, newest first, as the mockup's row query), for the inspector's ↑/↓. */
export function byPartIds(rows: PartRow[]) {
  return rows.flatMap((r) => r.runs.slice().reverse().map((e) => e.id));
}

export function ByPart({ a, rows, s }: { a: JournalActions; rows: PartRow[]; s: ByPartState }) {
  return (
    <div className="card">
      <div className="parts">
        <div className="phead"><span /><span /><span>Part · versions</span><span>Runs</span><span>Yield</span><span>Last outcome</span><span>History</span><span className="r">Time · filament</span><span /></div>
        {rows.map((r) => <PartGroup key={r.part.id} a={a} r={r} s={s} />)}
      </div>
    </div>
  );
}
