/* Timeline view: entries grouped by day (or one flat table when sorted by length), one dense row each. */
import type { KeyboardEvent } from 'react';
import { KindLabel } from '../../components/Chip';
import { Progress } from '../../components/Data';
import { Icon } from '../../components/Icon';
import { PartThumb } from '../../components/Thumb';
import type { JournalEntry } from '../../data/types';
import { cssVars } from '../../lib/cssVars';
import { cx } from '../../lib/cx';
import { defectLabels, groupByDay, isPending, localDayKey, nowOf, overPct, partOf, presetLabel, runPos, sliceNote, stripPreset, type Sort } from './logic';
import { EntryPill, PhotoThumb, PrintAgainButton, VerdictButtons, stop, type JournalActions } from './shared';

export const activate = (fn: () => void) => (ev: KeyboardEvent) => {
  if (ev.target !== ev.currentTarget || (ev.key !== 'Enter' && ev.key !== ' ')) return;
  ev.preventDefault(); fn();
};

function EntryTimes({ a, e }: { a: JournalActions; e: JournalEntry }) {
  const { fmt } = a.model;
  if (e.state === 'printing') {
    const pr = a.model.printerById(e.printerId);
    const job = pr?.job && pr.job.entryId === e.id ? pr.job : null;
    return (
      <div className="live">
        <Progress pct={job ? job.progress : 0} tone="info" label="Print progress" />
        <small>{job ? `${fmt.pct(job.progress)} · ${fmt.duration(job.remaining_s)} left` : 'starting'}</small>
      </div>
    );
  }
  if (e.type === 'slice') return <div className="times"><span>est {fmt.duration(e.est_time_s)}</span><span className="est">not printed</span></div>;
  const over = overPct(e);
  return (
    <div className="times">
      <span>{fmt.duration(e.actual_time_s)}{over != null && <span className={cx('d', over > 5 ? 'over' : 'under')}>{over > 0 ? '+' : ''}{over}%</span>}</span>
      <span className="est">est {fmt.duration(e.est_time_s)}</span>
    </div>
  );
}

function EntryRow({ a, e }: { a: JournalActions; e: JournalEntry }) {
  const m = a.model, p = partOf(m, e), pr = m.printerById(e.printerId);
  const ths = m.journal.toolheadsOf(e), ph = m.journal.photosOf(e);
  const ver = p.versions.find((v) => v.no === e.versionNo);
  const note = e.notes || (e.type === 'slice' ? sliceNote(e.trigger) : '');
  const ps = presetLabel(e);
  const rp = runPos(m, e), pending = isPending(e);
  const open = () => a.openPrint(e.id);
  return (
    <div className="entry hover-host" role="link" tabIndex={0} data-id={e.id} onClick={open} onKeyDown={activate(open)}>
      <span className="time">{m.fmt.clock(e.createdAt)}<span className="type"><Icon name={e.type === 'slice' ? 'layers' : 'printer'} size="sm" />{e.type === 'slice' ? 'Slice' : 'Print'}</span></span>
      <PartThumb part={p} shape="sq" />
      <div className="what">
        <div className="name"><span className="truncate">{p.name}</span><span className="v">v{e.versionNo}</span></div>
        <div className="meta">
          {ver?.kind === 'ai_generated' && <KindLabel kind="ai_generated" />}
          {rp && (
            <button type="button" className="runb" title={`Every run of ${p.name} with what changed between them`} onClick={stop(open)}>
              <Icon name="history" size="sm" />run {rp.n} of {rp.of}
            </button>
          )}
          {defectLabels(m, e).map((d) => <span className="tag" key={d}>{d}</span>)}
          {note && <span className="note">{note}</span>}
        </div>
      </div>
      <div className="printer">
        <span className="truncate">{pr?.name ?? '—'}</span>
        {ths.map((th) => <span key={th.t} className="sw" style={cssVars({ '--swatch': th.color })} title={`T${th.t} ${th.colorName} ${th.material}`} />)}
      </div>
      <div className="preset"><span title={ps.title}>{ps.text}</span><span className="fil" title={e.filament}>{stripPreset(e.filament)}</span></div>
      <EntryTimes a={a} e={e} />
      <span className="g" title={e.type === 'slice' ? 'Estimated filament' : 'Filament used'}>{m.fmt.grams(e.grams)}</span>
      <div className={cx('out', pending && 'pending')}>
        {e.type === 'slice' ? <span className="pill bare accent">Sliced</span> : <EntryPill model={m} e={e} />}
        {pending && <VerdictButtons a={a} e={e} mini />}
      </div>
      <div className="tail">
        <span className="act on-hover"><PrintAgainButton a={a} e={e} /></span>
        {e.timelapse ? <span className="tl" title="The printer recorded a timelapse of this print"><Icon name="film" size="sm" /></span>
          : ph.length > 0 && <PhotoThumb model={m} part={p} spec={ph[0]} w={80} h={60} />}
        <Icon name="chevronRight" size="sm" className="chev" />
      </div>
    </div>
  );
}

/** Column headers (one row above the list; sticky while it scrolls). */
function Head() {
  return (
    <div className="head" role="row">
      <span>Time</span><span /><span>Part</span><span>Printer</span><span title="Layer height actually sliced, preset name, filament">Layer · preset</span>
      <span title="Actual print time vs the slicer's estimate">Duration</span><span className="r" title="Filament used (estimate for slices)">Weight</span><span>Outcome</span><span />
    </div>
  );
}

function DayHead({ a, dayKeyStr, n }: { a: JournalActions; dayKeyStr: string; n: number }) {
  const d = new Date(dayKeyStr + 'T12:00:00');
  const today = new Date(localDayKey(nowOf(a.model)) + 'T12:00:00');
  const diff = Math.round((today.getTime() - d.getTime()) / 86400000);
  const rel = diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : diff < 7 ? d.toLocaleDateString('en-GB', { weekday: 'long' }) : diff < 60 ? `${diff} days ago` : '';
  return (
    <div className="dh">
      <b>{d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</b>
      <span className="rel">{rel}</span>
      <small>{n}{n > 1 ? ' entries' : ' entry'}</small>
    </div>
  );
}

export function Timeline({ a, sorted, sort }: { a: JournalActions; sorted: JournalEntry[]; sort: Sort }) {
  if (sort === 'longest') {
    return <div className="card"><div className="entries"><Head />{sorted.map((e) => <EntryRow key={e.id} a={a} e={e} />)}</div></div>;
  }
  return (
    <>
      {groupByDay(sorted).map((day, i) => (
        <div className="day" key={day.key}>
          <DayHead a={a} dayKeyStr={day.key} n={day.entries.length} />
          <div className="card"><div className="entries">{i === 0 && <Head />}{day.entries.map((e) => <EntryRow key={e.id} a={a} e={e} />)}</div></div>
        </div>
      ))}
    </>
  );
}
