/* Bits the Journal's strips and both list views share: the actions they call, Print again, one-click verdict, photo. */
import { useMemo, type MouseEvent } from 'react';
import { Icon } from '../../components/Icon';
import type { Model } from '../../data/model';
import type { JournalEntry, Part } from '../../data/types';
import type { PhotoSpec } from '../../data/sample/journalExtra.js';
import { cx } from '../../lib/cx';

export type Verdict = 'pass' | 'partial' | 'fail';

export interface JournalActions {
  model: Model;
  openPrint(entryId: string): void;
  setVerdict(e: JournalEntry, v: Verdict): void;
  printAgain(e: JournalEntry): void;
}

const stop = (fn: () => void) => (ev: MouseEvent) => { ev.stopPropagation(); fn(); };

/** Print again (UX-REVIEW F1): Send sheet when the G-code is cached for the same printer, else Prepare. Nothing when there is nothing to print. */
export function PrintAgainButton({ a, e, className }: { a: JournalActions; e: JournalEntry | undefined; className?: string }) {
  if (!e) return null;
  const plan = a.model.printAgainPlan(e);
  if (plan.mode === 'none') return null;
  return (
    <button type="button" className={cx('btn sm', className)} title={plan.reason} onClick={stop(() => a.printAgain(e))}>
      <Icon name={plan.mode === 'send' ? 'send' : 'refresh'} size="sm" />Print again
    </button>
  );
}

/** Pass / Partial / Fail. `mini` is the hover version in a timeline row (Partial as a bare minus). */
export function VerdictButtons({ a, e, mini }: { a: JournalActions; e: JournalEntry; mini?: boolean }) {
  return (
    <span className={cx('verdict', mini && 'mini')}>
      <button type="button" className="btn pass" title={mini ? 'Pass' : undefined} onClick={stop(() => a.setVerdict(e, 'pass'))}><Icon name="check" size="sm" />Pass</button>
      <button type="button" className="btn partial" title={mini ? 'Partial' : undefined} onClick={stop(() => a.setVerdict(e, 'partial'))}>{mini ? <Icon name="minus" size="sm" /> : 'Partial'}</button>
      <button type="button" className="btn fail" title={mini ? 'Fail' : undefined} onClick={stop(() => a.setVerdict(e, 'fail'))}><Icon name="x" size="sm" />Fail</button>
    </span>
  );
}

/** A stylised print photo (journalExtra.photoSVG: fixed SVG templates + escaped text). */
export function PhotoThumb({ model, part, spec, w, h }: { model: Model; part: Part; spec: PhotoSpec; w: number; h: number }) {
  const html = useMemo(() => model.journal.photoSVG(part, spec, { w, h }), [model, part, spec, w, h]);
  return <span className="ph" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Outcome pill for an entry (Orca2.outcomePill). */
export function EntryPill({ model, e }: { model: Model; e: JournalEntry }) {
  return <span className={cx('pill', model.outcomeClass(e))}>{model.outcomeLabel(e)}</span>;
}

export { stop };
