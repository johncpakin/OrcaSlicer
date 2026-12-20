/* Devices screen (mockups/device-claude/index.html). With one printer it opens straight on that printer; with 2–4
   the fleet is full-height panes side by side (camera, job, facts, toolheads, temperature chart); with 5 or more a
   grid of the same cards without the chart. Clicking a printer opens its device view. */
import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { ApiError } from '../../api/client';
import { SampleBadge, useAppMenuItems } from '../../app/AppMenu';
import { ThemeSwitch } from '../../app/ThemeSwitch';
import { Button } from '../../components/Button';
import { Empty } from '../../components/Card';
import { Progress } from '../../components/Data';
import { Icon } from '../../components/Icon';
import { MenuButton } from '../../components/Menu';
import { useToast } from '../../components/Toast';
import { cssVars } from '../../lib/cssVars';
import { lastSeen, useAct } from './actions';
import { DeviceProvider, useDeviceApi, useDevices, useTemps } from './data';
import { DeviceView } from './DeviceView';
import { AddPrinterDialog, RemovePrinterDialog, type AddOutcome } from './dialogs';
import { Camera, CameraPill, clock, deg, dur, MiniToolhead, plural, StatusPill, TempChart } from './parts';
import type { DeviceSummary } from './types';

export function DevicePage() {
  return <DeviceProvider><DeviceScreen /></DeviceProvider>;
}

function DeviceScreen() {
  const { items, down, refresh, source, api } = useDevices();
  const menu = useAppMenuItems();
  const toast = useToast();
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<DeviceSummary | null>(null);
  const sample = source === 'sample';
  /** Add printer → Test: orca2d reads the printer once (and keeps it); the outcome is said plainly in the dialog. */
  const testPrinter = async (url: string): Promise<AddOutcome> => {
    if (!api) return { ok: false, text: 'orca2d is not running, so no printer can be added.' };
    try {
      const { device, already } = await api.addPrinter(url);
      refresh();
      if (!device) return { ok: true, text: `The printer at ${url} answered and is added.` };
      const what = `${device.model ?? device.name}${device.toolheads.length ? ` with ${plural(device.toolheads.length, 'toolhead')}` : ''}`;
      return { ok: true, text: already ? `Found ${what}. It is already one of your printers.` : `Found ${what}. It is added to your printers.` };
    } catch (e) {
      const detail = e instanceof ApiError ? e.detail : undefined;
      if (e instanceof ApiError && e.status === 502) return { ok: false, text: `No answer from ${url}. Check the address and that the printer is on.`, detail };
      if (e instanceof ApiError && e.status === 400) return { ok: false, text: 'orca2d cannot use that address.', detail };
      return { ok: false, text: detail ?? 'orca2d did not answer.' };
    }
  };
  const removePrinter = async (d: DeviceSummary) => {
    if (!api) return;
    try {
      await api.removePrinter(d.id);
      toast(`${d.name} removed`, 'ok');
      if (open === d.id) setOpen(null);
      refresh();
    } catch (e) {
      toast(e instanceof ApiError && e.detail ? `${d.name} was not removed: ${e.detail}` : `${d.name} was not removed: orca2d did not answer`, 'warn');
    }
  };
  const head = (extra?: ReactNode) => (
    <header className="win-head">
      <h1>Devices</h1>{extra}
      <div className="actions">
        {sample && <SampleBadge />}
        <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add printer</Button>
        {menu.length > 0 && <MenuButton items={menu} label="More" />}
        <ThemeSwitch />
      </div>
    </header>
  );
  const dialogs = <>
    {adding && <AddPrinterDialog onClose={() => setAdding(false)} onTest={testPrinter} />}
    {removing && <RemovePrinterDialog d={removing} onClose={() => setRemoving(null)} onRemove={() => removePrinter(removing)} />}
  </>;

  if (!items) {
    return <section className="win-body o2-device">{head()}
      <Empty icon="printer" title={down ? 'orca2d did not answer' : 'Looking for printers…'}>{down ? 'The printer service is not running, so no printers can be shown.' : 'Reading your printers from orca2d.'}</Empty>{dialogs}</section>;
  }
  if (!items.length) {
    return <section className="win-body o2-device">{head()}
      <Empty icon="printer" title="No printers yet" action={<Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add printer</Button>}>
        Add a Klipper or Moonraker printer by its network address to watch and control it here.
      </Empty>{dialogs}</section>;
  }

  const single = items.length === 1;
  const id = single ? items[0].id : open;
  const cur = items.find((d) => d.id === id);
  if (cur) {
    return <>
      <DeviceView key={cur.id} summary={cur} sample={sample} onBack={single ? undefined : () => setOpen(null)}
        printers={items} onSwitch={setOpen} onAdd={() => setAdding(true)} onRemove={setRemoving} />
      {dialogs}
    </>;
  }

  const on = items.filter((d) => d.online && d.state !== 'offline').length, pr = items.filter((d) => d.state === 'printing' || d.state === 'paused').length;
  const go = (d: DeviceSummary) => { if (!d.online || d.state === 'offline') toast(`${d.name} is not responding`, 'warn'); else setOpen(d.id); };
  // the pane's ⋯ menu (and its portalled list) sits inside the clickable pane: its clicks and keys are not "open"
  const inMenu = (e: MouseEvent | KeyboardEvent) => !!(e.target as Element).closest?.('.o2-menu, [aria-haspopup]');
  const click = (d: DeviceSummary) => (e: MouseEvent) => { if (!inMenu(e)) go(d); };
  const keys = (d: DeviceSummary) => (e: KeyboardEvent) => { if (!inMenu(e) && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(d); } };
  const grid = items.length > 4;
  return (
    <section className="win-body o2-device">
      {head(<><span className="count">{items.length}</span><span className="sub">{on} of {items.length} online{pr ? ` · ${pr} printing` : ''}</span></>)}
      {grid ? (
        <div className="dv-fgrid">
          {items.map((d) => <article key={d.id} className="card hover dv-fpane" tabIndex={0} onClick={click(d)} onKeyDown={keys(d)}><FleetPane d={d} onRemove={() => setRemoving(d)} /></article>)}
        </div>
      ) : (
        <div className="dv-split" style={cssVars({ '--n': items.length })}>
          {items.map((d) => <section key={d.id} className="dv-fpane" tabIndex={0} onClick={click(d)} onKeyDown={keys(d)}><FleetPane d={d} chart onRemove={() => setRemoving(d)} /></section>)}
        </div>
      )}
      {dialogs}
    </section>
  );
}

const F = (k: string, v: ReactNode, big?: boolean) => <div className="dv-kvf"><span className="eyebrow">{k}</span><span className={big ? 'dv-num md truncate' : 'mono truncate'}>{v}</span></div>;
const stop = (f: () => void) => (e: MouseEvent) => { e.stopPropagation(); f(); };

/** One printer in the fleet: name + status, camera, job and progress, quick facts, mini toolheads, and (side-by-side
    panes only) the temperature chart filling the rest. */
export function FleetPane({ d, chart, onRemove }: { d: DeviceSummary; chart?: boolean; onRemove?: () => void }) {
  const { api } = useDeviceApi();
  const act = useAct(d);
  const off = !d.online || d.state === 'offline';
  const temps = useTemps(chart && !off ? d.id : null);
  const paused = d.state === 'paused', prt = d.state === 'printing' || paused, job = d.job;
  const head = (
    <div className="pane-head"><h3 className="truncate">{d.name}</h3><StatusPill d={d} />
      <div className="actions">{off ? <Button size="sm" onClick={stop(() => void act({ action: 'reconnect' }, `Trying to reach ${d.name}`))}>Reconnect</Button>
        : <span className="btn sm ghost">Open <Icon name="arrowRight" /></span>}
        {onRemove && <MenuButton size="sm" label={`${d.name} menu`} items={[{ label: 'Remove printer…', icon: 'trash', danger: true, onClick: onRemove }]} />}</div>
    </div>
  );
  if (off) return <>{head}<div className="dv-cam"><Empty icon="wifi" title="Not responding">{lastSeen(d)}. Check power and network, then reconnect.</Empty></div></>;
  const multi = d.toolheads.length > 1;
  return (
    <>
      {head}
      <Camera stream={api?.img(d.camera.stream_url) ?? null} snapshot={api?.img(d.camera.snapshot_url) ?? null} at={d.camera.snapshot_at} alt=""><CameraPill camera={d.camera} /></Camera>
      <div className="dv-fjob">
        {prt && job ? (
          <>
            <div className="row"><b className="truncate grow">{job.title}</b>
              <Button size="sm" icon={paused ? 'play' : 'pause'} onClick={stop(() => void act({ action: paused ? 'resume' : 'pause' }))}>{paused ? 'Resume' : 'Pause'}</Button></div>
            <Progress pct={job.progress * 100} tone={paused ? 'warn' : undefined} label="Progress" />
          </>
        ) : <div className="row"><b className="grow">Ready to print</b></div>}
        <div className="dv-ffacts">
          {prt && job ? <>
            {F('Time left', paused ? 'Paused' : dur(job.remaining_s), true)}{F('Done', `${Math.round(job.progress * 100)} %`, true)}
            {F('Layer', job.layer ? `${job.layer.current} / ${job.layer.total}` : '–')}{F('Finishes', clock(job.eta))}
          </> : F('Last job', d.last_job?.title ?? 'None yet')}
          {F('Bed', deg(d.bed?.temp), true)}{d.chamber && F('Chamber', deg(d.chamber.temp), true)}
        </div>
      </div>
      <div className="dv-mths" style={cssVars({ '--m2': Math.min(2, d.toolheads.length), '--m4': d.toolheads.length })}>
        {d.toolheads.map((t) => <MiniToolhead key={t.index} t={t} multi={multi} />)}
      </div>
      {chart && <div className="dv-fchart"><TempChart temps={temps} toolheads={d.toolheads} /></div>}
    </>
  );
}
