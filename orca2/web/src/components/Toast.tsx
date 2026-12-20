import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/cx';
import { Icon, type IconName } from './Icon';

export type ToastKind = 'ok' | 'warn' | 'danger';
export interface ToastOptions { ms?: number; action?: { label: string; onClick: () => void } }
interface Item { id: number; msg: ReactNode; kind?: ToastKind; out?: boolean; action?: ToastOptions['action'] }

const ICON: Record<ToastKind | 'info', IconName> = { ok: 'check', warn: 'alert', danger: 'x', info: 'info' };
const Ctx = createContext<(msg: ReactNode, kind?: ToastKind, o?: ToastOptions) => void>(() => {});

/** Toasts (`.o2-toasts` > `.toast`). Wrap the app once; call `useToast()(msg, kind?, {ms, action})`. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const toast = useCallback((msg: ReactNode, kind?: ToastKind, o: ToastOptions = {}) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, msg, kind, action: o.action }]);
    setTimeout(() => {
      setItems((xs) => xs.map((x) => (x.id === id ? { ...x, out: true } : x)));
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 220);
    }, o.ms ?? (o.action ? 5200 : 2600));
  }, []);
  const value = useMemo(() => toast, [toast]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {createPortal(
        <div className="o2-toasts" role="status" aria-live="polite">
          {items.map((t) => (
            <div key={t.id} className={cx('toast', t.kind, t.out && 'out')}>
              <Icon name={ICON[t.kind ?? 'info']} /><span>{t.msg}</span>
              {t.action && <button type="button" className="btn sm" onClick={t.action.onClick}>{t.action.label}</button>}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </Ctx.Provider>
  );
}

export function useToast() { return useContext(Ctx); }
