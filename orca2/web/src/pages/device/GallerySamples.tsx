/* Devices screen components for the /design gallery: toolhead card states, mini toolheads, bed card, a fleet pane and
   the bed level map, on the sample printers. */
import { useState } from 'react';
import { SampleDeviceProvider } from './data';
import { FleetPane } from './DevicePage';
import { BedCard, MeshMap, meshStats, MiniToolhead, TempChart, ToolheadCard, type Feed } from './parts';
import { sampleDevice } from './sample';
import type { Filament } from './types';

export function DeviceGallerySamples() {
  const [feed, setFeed] = useState<Feed>(25);
  const u1 = sampleDevice(0), voron = sampleDevice(1), artisan = sampleDevice(2);
  const t = u1.d.toolheads;
  const noop = () => {};
  const untagged: Filament = { type: 'PLA', sub_type: null, vendor: 'Generic', color_hex: '#000000', color_name: null, detected: true, tag: null, preset: { nozzle_min: 190, nozzle_max: 240, bed_temp: 65 } };
  return (
    <SampleDeviceProvider>
      <div className="eyebrow">Toolhead: printing (locked) · paused, parked · no spool tag</div>
      <div className="gallery-device-tools">
        <ToolheadCard t={t[0]} multi locked onAction={noop} onTarget={noop} />
        <ToolheadCard t={t[1]} multi locked={false} onAction={noop} onTarget={noop} />
        <ToolheadCard t={voron.d.toolheads[0]} multi={false} locked={false} onAction={noop} onTarget={noop} />
      </div>
      <div className="eyebrow">Tracked spool: amount left · running low · just started ("was it new?") · idle with actions</div>
      <div className="gallery-device-tools" data-gallery="spool-cards">
        <ToolheadCard t={{ ...t[0], spool: { id: 1, remaining_g: 645, initial_g: 1000, confirmed: true } }} multi locked onAction={noop} onTarget={noop} onSpool={noop} />
        <ToolheadCard t={{ ...t[1], spool: { id: 2, remaining_g: 96, initial_g: 1000, confirmed: true } }} multi locked onAction={noop} onTarget={noop} onSpool={noop} />
        <ToolheadCard t={{ ...t[1], spool: { id: 3, remaining_g: 1000, initial_g: 1000, confirmed: false } }} multi locked onAction={noop} onTarget={noop} onSpool={noop} />
        <ToolheadCard t={{ ...t[0], spool: { id: 4, remaining_g: 645, initial_g: 1000, confirmed: true } }} multi locked={false} onAction={noop} onTarget={noop} onSpool={noop} />
      </div>
      <div className="eyebrow">Level bar in the filament colour: black · white</div>
      <div className="gallery-device-tools" data-gallery="spool-colours">
        <ToolheadCard t={{ ...t[0], filament: t[0].filament && { ...t[0].filament, color_hex: '#080A0D', color_name: 'Black' }, spool: { id: 5, remaining_g: 645, initial_g: 1000, confirmed: true } }} multi locked onAction={noop} onTarget={noop} onSpool={noop} />
        <ToolheadCard t={{ ...t[1], filament: t[1].filament && { ...t[1].filament, color_hex: '#E2DEDB', color_name: 'Pearl White' }, spool: { id: 6, remaining_g: 820, initial_g: 1000, confirmed: true } }} multi locked onAction={noop} onTarget={noop} onSpool={noop} />
      </div>
      <div className="eyebrow">No tag: asked which spool it is · tracked with a typed maker · tracked, maker not set</div>
      <div className="gallery-device-tools" data-gallery="spool-untagged">
        <ToolheadCard t={{ ...t[0], filament: untagged, spool: null, spool_choices: [
          { id: 7, brand: 'Elegoo', sub_type: null, color_name: 'Black', color_hex: '#000000', remaining_g: 507 },
          { id: 8, brand: null, sub_type: 'Matte', color_name: 'Charcoal', color_hex: '#222222', remaining_g: 1000 }] }} multi locked={false} onAction={noop} onTarget={noop} onSpool={noop} />
        <ToolheadCard t={{ ...t[0], filament: untagged, spool: { id: 9, remaining_g: 507, initial_g: 1000, confirmed: true, brand: 'Elegoo', tagged: false } }} multi locked onAction={noop} onTarget={noop} onSpool={noop} />
        <ToolheadCard t={{ ...t[0], filament: untagged, spool: { id: 10, remaining_g: 1000, initial_g: 1000, confirmed: true, brand: null, tagged: false } }} multi locked onAction={noop} onTarget={noop} onSpool={noop} />
      </div>
      <div className="eyebrow">Mini toolheads with a tracked spool</div>
      <div className="gallery-device-tools" data-gallery="spool-minis">
        <MiniToolhead t={{ ...t[0], spool: { id: 1, remaining_g: 645, initial_g: 1000, confirmed: true } }} multi />
        <MiniToolhead t={{ ...t[1], spool: { id: 3, remaining_g: 1000, initial_g: 1000, confirmed: false } }} multi />
      </div>
      <div className="eyebrow">Mini toolheads · heated bed</div>
      <div className="gallery-device-tools">
        <div className="col">{t.slice(0, 2).map((x) => <MiniToolhead key={x.index} t={x} multi />)}</div>
        <div className="col"><MiniToolhead t={voron.d.toolheads[0]} multi={false} /></div>
        <BedCard bed={u1.d.bed} chamber={u1.d.chamber} meshRange={u1.mesh ? meshStats(u1.mesh).range : null} locked={false} feed={feed} onFeed={setFeed} onTarget={noop} onMap={noop} />
      </div>
      <div className="eyebrow">Fleet pane · offline · temperature chart</div>
      <div className="gallery-device-tools two">
        <section className="dv-fpane gallery-device-pane"><FleetPane d={u1.d} /></section>
        <div className="col">
          <section className="dv-fpane gallery-device-pane short"><FleetPane d={artisan.d} /></section>
          <div className="gallery-device-chart"><TempChart temps={u1.temps} toolheads={t} /></div>
        </div>
      </div>
      {u1.mesh && <><div className="eyebrow">Bed level map</div><MeshMap mesh={u1.mesh} /><div className="dv-ramp" /></>}
    </SampleDeviceProvider>
  );
}
