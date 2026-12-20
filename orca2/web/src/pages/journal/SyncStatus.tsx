/* Printer-history sync status in the Journal header. orca2d syncs every Moonraker printer on its own (at start, then
   hourly); opening the Journal asks for a sync when the last one is more than 5 minutes old. This only shows where
   that stands ("Syncing…", "Synced 5 min ago", "Printer not reachable") and reloads the list when a run added prints. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JournalSyncStatus, Orca2dClient } from '../../api/client';
import { Icon } from '../../components/Icon';
import { cx } from '../../lib/cx';

const STALE_S = 300;

function ago(iso: string | null, now: number) {
  if (!iso) return null;
  const m = Math.floor((now - Date.parse(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}\u00a0min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}\u00a0h ago` : `${Math.floor(h / 24)}\u00a0d ago`;
}

export function useJournalSync(client: Orca2dClient | null, enabled: boolean, reload: () => void) {
  const [status, setStatus] = useState<JournalSyncStatus | null>(null);
  const last = useRef<string | null>(null);   // finished_at of the run whose result is already in the list
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  const take = useCallback((s: JournalSyncStatus) => {
    setStatus(s);
    if (s.state !== 'syncing' && s.finished_at && s.finished_at !== last.current) {
      const first = last.current === null;
      last.current = s.finished_at;
      if (!first && s.added + s.updated + s.timelapses > 0) reloadRef.current();
      else if (first && s.added + s.updated + s.timelapses > 0 && s.age_s != null && s.age_s < 10) reloadRef.current();
    }
  }, []);

  // opening the Journal: sync if the last one is stale (orca2d decides; a running sync is left alone)
  useEffect(() => {
    if (!client || !enabled) return;
    client.syncJournal({ max_age_s: STALE_S }).then(take).catch(() => setStatus(null));
  }, [client, enabled, take]);

  // follow it: every 2 s while syncing, otherwise every 30 s (also catches the hourly background run)
  const syncing = status?.state === 'syncing';
  useEffect(() => {
    if (!client || !enabled) return;
    const t = setInterval(() => { client.journalSync().then(take).catch(() => { /* orca2d restarting */ }); }, syncing ? 2000 : 30000);
    return () => clearInterval(t);
  }, [client, enabled, syncing, take]);

  const syncNow = useCallback(() => {
    if (!client) return;
    client.syncJournal({ force: true }).then(take).catch(() => { /* shown by the next poll */ });
  }, [client, take]);

  return { status, syncNow };
}

export function SyncStatus({ status, onSync }: { status: JournalSyncStatus | null; onSync: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  useEffect(() => setNow(Date.now()), [status]);
  if (!status || !status.printers) return null;
  const when = ago(status.last_ok_at, now);
  let text: string, tone = '';
  if (status.state === 'syncing') text = 'Syncing printer history…';
  else if (!status.printers.length && !status.last_ok_at) return null;   // no printer connected yet
  else if (status.state === 'error') { text = `${status.error || 'Sync failed'}${when ? ` · synced ${when}` : ''}`; tone = 'warn'; }
  else text = when ? `Synced ${when}` : 'Not synced yet';
  const names = status.printers.map((p) => p.name).filter(Boolean).join(', ');
  const title = [
    `Print history is read from ${names || 'your printer'} automatically: when the app starts, every hour, and when you open the Journal.`,
    status.state !== 'syncing' && status.finished_at ? `Last run: ${status.added} new, ${status.updated} updated${status.timelapses ? `, ${status.timelapses} timelapses found` : ''}.` : '',
    'Click to sync now.',
  ].filter(Boolean).join(' ');
  return (
    <button type="button" className={cx('o2-sync', tone, status.state === 'syncing' && 'busy')} title={title} onClick={onSync} disabled={status.state === 'syncing'}
      aria-live="polite">
      <Icon name="refresh" size="sm" />
      <span>{text}</span>
    </button>
  );
}
