import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

/** Filter chip (`.chip`); `on` = pressed. With onRemove it is a static chip with its own remove button. */
export function Chip({ on, icon, onClick, onRemove, children }: { on?: boolean; icon?: IconName; onClick?: () => void; onRemove?: () => void; children: ReactNode }) {
  if (onRemove) {
    return (
      <span className={cx('chip', on && 'on')}>
        {icon && <Icon name={icon} />}
        {children}
        <button type="button" className="x" aria-label="Remove" onClick={onRemove}><Icon name="x" size="sm" /></button>
      </span>
    );
  }
  return (
    <button type="button" className="chip" aria-pressed={on ?? undefined} onClick={onClick}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

/** Small neutral label (`.tag`, `.tag.mono` for keys). */
export function Tag({ mono, children }: { mono?: boolean; children: ReactNode }) {
  return <span className={cx('tag', mono && 'mono')}>{children}</span>;
}

export type Outcome = 'pass' | 'partial' | 'fail' | 'cancelled' | 'pending' | 'printing';
export type PillState = Outcome | 'idle' | 'offline' | 'error' | 'ai' | 'accent';

const OUTCOME_LABEL: Record<Outcome, string> = {
  pass: 'Pass', partial: 'Partial', fail: 'Fail', cancelled: 'Cancelled', pending: 'Awaiting review', printing: 'Printing',
};

/** State pill with a leading dot (`.pill`). Outcomes default to their DESIGN.md label. */
export function OutcomePill({ state, label, bare, lg, title }: { state: PillState; label?: ReactNode; bare?: boolean; lg?: boolean; title?: string }) {
  return (
    <span className={cx('pill', state, bare && 'bare', lg && 'lg')} title={title}>
      {label ?? (state in OUTCOME_LABEL ? OUTCOME_LABEL[state as Outcome] : state)}
    </span>
  );
}

/** Solid outcome marker (`.odot`), e.g. in a track record. */
export function OutcomeDot({ state, title }: { state: Outcome | 'error'; title?: string }) {
  return <i className={cx('odot', state)} title={title} />;
}

export type SrcKind = 'auto' | 'printer' | 'you' | 'guide' | 'rule' | 'ai' | 'file';
export const SRC_LABEL: Record<SrcKind, string> = {
  auto: 'Automatic', printer: 'Printer', you: 'You', guide: 'Orca guide', rule: 'Rule', ai: 'Claude', file: 'File',
};

/** Provenance chip (`.src KIND`, DESIGN.md §9.2): where a value or claim came from. */
export function SrcChip({ kind, label, title }: { kind: SrcKind; label?: ReactNode; title?: string }) {
  return <span className={cx('src', kind)} title={title}>{label ?? SRC_LABEL[kind]}</span>;
}

/** Setting value origin (`.origin`): System › User › Project › Object. */
export function OriginChip({ level }: { level: 'system' | 'user' | 'project' | 'object' }) {
  return <span className={cx('origin', level)}>{level}</span>;
}

export type VersionKind = 'imported' | 'design' | 'ai_generated' | 'edited';
const KIND_LABEL: Record<VersionKind, string> = { imported: 'Imported', design: 'Design', ai_generated: 'AI generated', edited: 'Edited' };
/** Uppercase version-kind label (`.kind`), shown in meta lines, never as a corner badge. */
export function KindLabel({ kind }: { kind: VersionKind }) {
  return <span className={cx('kind', kind)}>{KIND_LABEL[kind]}</span>;
}
