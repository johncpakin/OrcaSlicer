import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

export interface SegOption<T extends string> { value: T; label: ReactNode; icon?: IconName; disabled?: boolean; className?: string }

/** Segmented control (`.seg`): exclusive choice, pressed state via aria-pressed. */
export function Segmented<T extends string>({ options, value, onChange, label, className }: {
  options: SegOption<T>[]; value: T; onChange: (v: T) => void; label?: string; className?: string;
}) {
  return (
    <div className={cx('seg', className)} role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.value} className={o.className} aria-pressed={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} />}{o.label}
        </button>
      ))}
    </div>
  );
}
