import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'ai';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'lg';
  icon?: IconName;
  /** Square icon-only button; give it a `title`. */
  iconOnly?: boolean;
  children?: ReactNode;
}

/** `.btn` (+ primary/ghost/danger/ai, sm/lg, icon). AI buttons are hidden while AI is off (state layer). */
export function Button({ variant = 'default', size, icon, iconOnly, className, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={cx('btn', variant !== 'default' && variant, size, iconOnly && 'icon', className)} {...rest}>
      {icon && <Icon name={icon} />}
      {!iconOnly && children}
    </button>
  );
}

export function ButtonGroup({ children }: { children: ReactNode }) {
  return <div className="btn-group">{children}</div>;
}

/** Title-bar / chrome icon button (`.o2-iconbtn`). */
export function IconButton({ icon, className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName }) {
  return <button type={type} className={cx('o2-iconbtn', className)} {...rest}><Icon name={icon} /></button>;
}
