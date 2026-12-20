import { useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { InspectorHost } from '../components/Inspector';
import { cx } from '../lib/cx';

export interface Tab { id: string; label: string; icon: IconName; stock?: boolean }

/** Main tabs. Design and Preview are stock Orca tabs (shown dimmer). */
export const TABS: Tab[] = [
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'design', label: 'Design', icon: 'cube', stock: true },
  { id: 'prepare', label: 'Prepare', icon: 'layers' },
  { id: 'preview', label: 'Preview', icon: 'eye', stock: true },
  { id: 'device', label: 'Devices', icon: 'printer' },
  { id: 'journal', label: 'Journal', icon: 'book' },
  { id: 'studio', label: 'Studio', icon: 'sparkles' },
];

export interface PrinterSummary { model: string; state: 'idle' | 'printing' | 'offline'; label: string }

/** Desktop window chrome (DESIGN.md §2): stage › window › title bar (lights, brand, tabs, printer chip,
    settings) › main › status bar. `windowType` sets the pane contract (§9.1). */
export function AppShell({ tab, onTab, windowType, printer, status, statusRight, onSettings, onPrinter, children }: {
  tab: string; onTab: (id: string) => void; windowType?: 'browse' | 'detail' | 'work';
  printer?: PrinterSummary; status?: ReactNode[]; statusRight?: ReactNode;
  onSettings?: () => void; onPrinter?: (anchor: HTMLElement) => void; children: ReactNode;
}) {
  const [main, setMain] = useState<HTMLElement | null>(null);
  return (
    <div className="o2-stage">
      <div className="o2-window">
        <div className="o2-titlebar">
          <div className="o2-lights" aria-hidden="true"><i /><i /><i /></div>
          <div className="o2-brand">
            <span className="mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" /><path d="M12 12v9M12 12l8-4.5M12 12 4 7.5" /></svg></span>
            Orca<sup>v2</sup>
          </div>
          <nav className="o2-tabs" aria-label="Main">
            {TABS.map((t) => (
              <a key={t.id} href={`#/tab/${t.id}`} className={cx('o2-tab', t.stock && 'stock')} data-tab={t.id} aria-current={t.id === tab ? 'page' : undefined}
                onClick={(e) => { e.preventDefault(); onTab(t.id); }}>
                <Icon name={t.icon} /><span>{t.label}</span>
              </a>
            ))}
          </nav>
          <div className="o2-right">
            {printer && (
              <button type="button" className="o2-printer-chip" title="Switch printer" onClick={(e) => onPrinter?.(e.currentTarget)}>
                <span className={cx('dot', printer.state)} /><span>{printer.model}</span><span className="sep">·</span><span className="muted">{printer.label}</span><Icon name="chevronDown" size="sm" />
              </button>
            )}
            <button type="button" className="o2-iconbtn" aria-label="Preferences" onClick={onSettings}><Icon name="settings" /></button>
          </div>
        </div>
        <div ref={setMain} className="o2-main" data-window={windowType}>
          <InspectorHost.Provider value={main}>{children}</InspectorHost.Provider>
        </div>
        <div className="o2-statusbar">
          {(status ?? []).map((s, i) => <span key={i}>{i === 0 && <span className="dot" />}{s}</span>)}
          {statusRight && <span className="right">{statusRight}</span>}
        </div>
      </div>
    </div>
  );
}
