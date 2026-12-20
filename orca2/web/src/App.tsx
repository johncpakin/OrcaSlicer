import { useEffect, useState } from 'react';
import { AppShell, TABS } from './app/AppShell';
import { Empty } from './components/Card';
import { InspectorHost } from './components/Inspector';
import { ToastProvider } from './components/Toast';
import { Gallery } from './pages/Gallery';
import { LibraryPage } from './pages/library/LibraryPage';
import { JournalPage } from './pages/journal/JournalPage';
import { StudioPage } from './pages/StudioPage';
import { DevicePage } from './pages/device/DevicePage';
import { getBridge } from './bridge/bridge';
import { Orca2dClient } from './api/client';
import { readBoot } from './app/boot';
import { isHost, type ScreenId } from './app/nav';
import { useTheme } from './app/prefs';
import { DataProvider, useData } from './data/source';

readBoot();   // consume #page=…&token=… before the router reads the hash

/** Tiny hash router: hash routes survive the file:/null-origin bootstrap page (no server rewrites). */
function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '') || 'tab/library';
  const [route, setRoute] = useState(read);
  useEffect(() => { const on = () => setRoute(read()); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  return [route, (r: string) => { location.hash = `/${r}`; }] as const;
}

const SCREENS: ScreenId[] = ['library', 'device', 'journal', 'studio'];

function Screen({ id }: { id: string }) {
  if (id === 'device') return <DevicePage />;
  if (id === 'journal') return <JournalPage />;
  if (id === 'studio') return <StudioPage />;
  return <LibraryPage />;
}

export function App() {
  const [route, go] = useRoute();
  useTheme();   // apply <html data-theme> before any screen paints
  if (route === 'design') return <ToastProvider><Gallery /></ToastProvider>;
  const tab = route.replace(/^tab\//, '');
  return (
    <ToastProvider>
      <DataProvider>
        {isHost() ? <HostFrame page={readBoot().page ?? tab} /> : <DevHarness tab={tab} go={(id) => go(`tab/${id}`)} />}
      </DataProvider>
    </ToastProvider>
  );
}

/** Inside Orca: exactly one screen, full-bleed in its native tab. No title bar, tabs, printer chip or status bar —
    Orca draws all of that. The screen's own header carries the theme switch. */
function HostFrame({ page }: { page: string }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const id = SCREENS.includes(page as ScreenId) ? page : 'library';
  return (
    <div ref={setHost} className="o2-host" data-window="browse" data-screen={id}>
      <InspectorHost.Provider value={host}><Screen id={id} /></InspectorHost.Provider>
    </div>
  );
}

/** Browser dev harness only (mock bridge): a stand-in for Orca's window so the screens can be developed outside
    Orca. The tabs that are native Orca tabs show a note instead of a fake. */
function DevHarness({ tab, go }: { tab: string; go: (id: string) => void }) {
  const { source } = useData();
  const [daemon, setDaemon] = useState('orca2d: connecting…');
  useEffect(() => {
    let live = true;
    getBridge().session().then((s) => new Orca2dClient({ baseUrl: s.orca2dUrl, token: s.token, timeoutMs: 3000 }).health())
      .then((h) => live && setDaemon(`orca2d ${h.version}`))
      .catch(() => live && setDaemon('orca2d: not running'));
    return () => { live = false; };
  }, []);
  const t = TABS.find((x) => x.id === tab) ?? TABS[0];
  const ours = SCREENS.includes(t.id as ScreenId);
  return (
    <AppShell tab={t.id} onTab={go} windowType={ours ? 'browse' : undefined}
      status={['Dev harness — inside Orca only the screen renders', `Bridge: ${getBridge().mode}`, `Data: ${source}`]} statusRight={daemon}>
      {ours ? <Screen id={t.id} /> : (
        <Empty icon={t.icon} title={`${t.label} is a native Orca tab`} action={<a className="btn" href="#/design">Open the component gallery</a>}>
          Orca draws this tab itself; Orca v2 adds the Library, Journal and Studio tabs next to it.
        </Empty>
      )}
    </AppShell>
  );
}
