/* Cross-screen navigation. Inside Orca every screen is its own native tab (Library, Journal, Studio, plus Orca's
   Prepare), so the web app never draws a tab bar there: moving to another screen asks the host to select that tab
   (bridge `select_tab` / `open_in_plater`). The intent (e.g. "Journal, filtered to this part") goes through
   localStorage, which all the plugin's tabs share (same orca2d origin); the target screen picks it up on load or
   on the `storage` event. In the browser dev harness the same call switches the harness tab. */
import { getBridge } from '../bridge/bridge';
import type { OpenInPrepareMode } from '../bridge/types';
import { store } from '../lib/storage';
import { readBoot } from './boot';

export type { OpenInPrepareMode };

export type ScreenId = 'library' | 'device' | 'journal' | 'studio';
export const SCREEN_LABEL: Record<ScreenId | 'prepare', string> = { library: 'Library', device: 'Devices', journal: 'Journal', studio: 'Studio', prepare: 'Prepare' };

export interface Intent { screen: ScreenId; partId?: string; entryId?: string; /** Journal: show this printer's prints */ printerId?: string; at: number }
const INTENT_KEY = 'orca2.intent';

/** True when this page runs inside Orca (the plugin's bridge, or the plugin's boot URL). Host mode draws no chrome. */
export function isHost(): boolean {
  return getBridge().mode === 'host' || !!readBoot().page;
}

export type Notify = (msg: string) => void;

/** Ask for another screen. Returns false when the host could not switch, after telling the user which tab to open. */
export async function openScreen(screen: ScreenId, intent: Omit<Intent, 'screen' | 'at'>, notify: Notify): Promise<boolean> {
  store(INTENT_KEY, JSON.stringify({ ...intent, screen, at: Date.now() } satisfies Intent));
  if (!isHost()) { location.hash = `/tab/${screen}`; return true; }
  const b = getBridge();
  b.post({ kind: 'select_tab', data: { tab: screen } });
  const caps = (await b.session()).capabilities;
  if (!caps.selectTab) { notify(`Open the ${SCREEN_LABEL[screen]} tab above — it is ready for you`); return false; }
  return true;
}

/** Open a part in Orca's Prepare tab. Defaults to `'add'` (geometry-only import onto the current plate). */
export async function openInPrepare(partId: string, versionNo: number, notify: Notify, mode: OpenInPrepareMode = 'add'): Promise<void> {
  const b = getBridge();
  const s = await b.session();
  if (!isHost()) { notify(`Prepare (${mode}) opens the part in Orca's plater (dev harness: no plater here)`); return; }
  if (!s.capabilities.openInSlicer || !s.nonce) { notify('Open in Prepare needs Orca patch P1, which this build does not have yet'); return; }
  b.post({ kind: 'open_in_plater', data: { partId, versionNo, mode } });
}

/** The pending intent for this screen, consumed once. */
export function takeIntent(screen: ScreenId): Intent | null {
  try {
    const i = JSON.parse(store(INTENT_KEY) || 'null') as Intent | null;
    if (!i || i.screen !== screen || Date.now() - i.at > 10 * 60_000) return null;
    store(INTENT_KEY, null);
    return i;
  } catch { return null; }
}

/** Call fn whenever another tab leaves an intent for this screen. */
export function onIntent(screen: ScreenId, fn: (i: Intent) => void): () => void {
  const h = (e: StorageEvent) => { if (e.key === INTENT_KEY && e.newValue) { const i = takeIntent(screen); if (i) fn(i); } };
  addEventListener('storage', h);
  return () => removeEventListener('storage', h);
}
