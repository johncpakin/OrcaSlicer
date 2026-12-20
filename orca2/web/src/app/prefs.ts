import { useCallback, useEffect, useState } from 'react';
import { store } from '../lib/storage';

export type Theme = 'light' | 'dark';
const THEME_KEY = 'orca2.theme', THEME_EVENT = 'orca2:theme';

const darkQuery = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);
const systemTheme = (): Theme => (darkQuery()?.matches ? 'dark' : 'light');
/** what the user picked; null until they first use the switch, and then the page follows the system */
const picked = (): Theme | null => { const t = store(THEME_KEY); return t === 'light' || t === 'dark' ? t : null; };

function applyTheme(t: Theme | null) {
  const root = document.documentElement;
  if (t) root.setAttribute('data-theme', t); else root.removeAttribute('data-theme');
}

/** Light or dark, stored in localStorage. Until the user picks one the page follows the system (and Orca). Every
    hook instance, and every Orca tab (they share this origin's storage), follows the one choice. */
export function useTheme() {
  const [choice, setChoice] = useState<Theme | null>(picked);
  const [system, setSystem] = useState<Theme>(systemTheme);
  useEffect(() => { applyTheme(choice); }, [choice]);
  useEffect(() => {
    const mq = darkQuery();
    const onSystem = () => setSystem(systemTheme());
    const onLocal = () => setChoice(picked());
    const onOther = (e: StorageEvent) => { if (e.key === THEME_KEY) setChoice(picked()); };
    mq?.addEventListener('change', onSystem);
    document.addEventListener(THEME_EVENT, onLocal);
    addEventListener('storage', onOther);
    return () => { mq?.removeEventListener('change', onSystem); document.removeEventListener(THEME_EVENT, onLocal); removeEventListener('storage', onOther); };
  }, []);
  const setTheme = useCallback((t: Theme) => {
    store(THEME_KEY, t);
    setChoice(t);
    document.dispatchEvent(new CustomEvent(THEME_EVENT));
  }, []);
  return { theme: choice ?? system, setTheme };
}
