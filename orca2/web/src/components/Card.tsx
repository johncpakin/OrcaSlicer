import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

/** `.card` (+ pad, hover, selected). */
export function Card({ pad, hover, selected, className, ...rest }: HTMLAttributes<HTMLDivElement> & { pad?: boolean; hover?: boolean; selected?: boolean }) {
  return <div className={cx('card', pad && 'pad', hover && 'hover', selected && 'selected', className)} {...rest} />;
}

/** `.panel` with `.panel-head` (h3 + extras) and `.panel-body`. */
export function Panel({ title, extra, body = 'normal', children }: { title: ReactNode; extra?: ReactNode; body?: 'normal' | 'tight' | 'flush'; children: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head"><h3>{title}</h3>{extra}</div>
      <div className={cx('panel-body', body !== 'normal' && body)}>{children}</div>
    </section>
  );
}

/** Inspector-style information card (`.info-card`): uppercase header, optional count, source sentence, extras. */
export function InfoCard({ title, count, from, extra, hero, className, children }: {
  title: ReactNode; count?: ReactNode; from?: ReactNode; extra?: ReactNode; hero?: boolean; className?: string; children?: ReactNode;
}) {
  return (
    <section className={cx('info-card', hero && 'hero', className)}>
      <header>
        <h3>{title}{count != null && <span className="count">{count}</span>}{extra && <span className="extra">{extra}</span>}</h3>
        {from && <p className="from">{from}</p>}
      </header>
      {children}
    </section>
  );
}

/** Section heading (`.section-title`): h2 + count + "more" link. */
export function SectionHeading({ title, count, more }: { title: ReactNode; count?: ReactNode; more?: ReactNode }) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      {count != null && <span className="count">{count}</span>}
      {more && <span className="more">{more}</span>}
    </div>
  );
}

/** Uppercase label (`.eyebrow`). */
export function Eyebrow({ children }: { children: ReactNode }) {
  return <div className="eyebrow">{children}</div>;
}

export function Callout({ tone, icon = 'info', children }: { tone?: 'warn' | 'danger' | 'ok' | 'ai'; icon?: IconName; children: ReactNode }) {
  return <div className={cx('callout', tone)}><Icon name={icon} /><div>{children}</div></div>;
}

/** One empty state per pane: icon, h3, one sentence, one action (DESIGN.md §9.1). */
export function Empty({ icon, title, children, action }: { icon: IconName; title: ReactNode; children: ReactNode; action?: ReactNode }) {
  return <div className="empty"><Icon name={icon} /><h3>{title}</h3><p>{children}</p>{action}</div>;
}
