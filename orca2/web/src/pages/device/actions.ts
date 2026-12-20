/* Device actions with feedback, shared by the fleet panes and the device view. */
import { useCallback } from 'react';
import { ApiError } from '../../api/client';
import { openScreen } from '../../app/nav';
import { useToast } from '../../components/Toast';
import { useDeviceApi } from './data';
import { clock, relDay } from './parts';
import type { DeviceAction, DeviceSummary } from './types';

/** Send an action, toast what happened. A refusal (409 "not in this state", 501 "not supported on this printer") shows
    the server's own explanation; failures become warnings. */
export function useAct(d: Pick<DeviceSummary, 'id' | 'name'>, after?: () => void) {
  const { api } = useDeviceApi();
  const toast = useToast();
  return useCallback(async (a: DeviceAction, done?: string) => {
    if (!api) return;
    try {
      await api.act(d.id, a);
      if (done) toast(done, 'ok');
      after?.();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.status === 501)) toast(`${d.name}: ${e.detail ?? 'cannot do that right now'}`, 'warn');
      else toast(`${d.name} did not answer. Check that it is on and connected.`, 'danger');
    }
  }, [api, toast, d.id, d.name, after]);
}

export function useOpenJournal(printerId: number) {
  const toast = useToast();
  return useCallback(() => { void openScreen('journal', { printerId: String(printerId) }, toast); }, [printerId, toast]);
}

/** "Last seen yesterday at 6:40 PM" from the last thing the printer reported. */
export const lastSeen = (d: DeviceSummary) => (d.last_job?.finished_at ? `Last seen ${relDay(d.last_job.finished_at)} at ${clock(d.last_job.finished_at)}` : 'No answer since Orca started');

