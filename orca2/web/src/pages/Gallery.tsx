import { useState, type ReactNode } from 'react';
import { AppShell } from '../app/AppShell';
import { Button, ButtonGroup } from '../components/Button';
import { Callout, Card, Empty, Eyebrow, InfoCard, Panel, SectionHeading } from '../components/Card';
import { Chip, KindLabel, OriginChip, OutcomeDot, OutcomePill, SrcChip, Tag } from '../components/Chip';
import { FactGrid, FactStrip, KeyValue, Progress, ResultsStrip, SpecTable, Swatch, type SpecCell } from '../components/Data';
import { Dialog } from '../components/Dialog';
import { Filmstrip, type FilmItem } from '../components/Filmstrip';
import { Icon, iconNames } from '../components/Icon';
import { Field, Input, NumInput, Search, Switch, Textarea } from '../components/Inputs';
import { Inspector } from '../components/Inspector';
import { MenuButton, type MenuItem } from '../components/Menu';
import { Segmented } from '../components/Segmented';
import { Thumb } from '../components/Thumb';
import { useToast } from '../components/Toast';
import { cssVars } from '../lib/cssVars';
import { DeviceGallerySamples } from './device/GallerySamples';
import './gallery.css';

/* Sample values from the locked mockups (25 mm pipe wall bracket, Shop U1). */
const PROFILE: SpecCell[] = [
  { k: 'Layer height', v: <span className="mono">0.2</span>, unit: 'mm' },
  { k: 'Nozzle', v: <span className="mono">0.4</span>, unit: 'mm' },
  { k: 'Walls', v: <span className="mono">4</span> },
  { k: 'Infill', v: <><span className="mono">40</span><span className="u">%</span> <span className="sub">gyroid</span></> },
  { k: 'Supports', v: <span className="mono">off</span> },
  { k: 'Brim', v: <><span className="mono">auto</span> <span className="sub">5 mm</span></> },
  { k: 'Nozzle temp', v: <span className="mono">220</span>, unit: '°C' },
  { k: 'Bed temp', v: <span className="mono">60</span>, unit: '°C' },
  { k: 'Seam', v: <span className="mono">aligned</span> },
];
const RESULTS = [
  { v: '2 h 03 min', k: 'print time' }, { v: '21.4 g', k: 'filament' }, { v: '$0.43', k: 'cost' }, { v: '4 Sept', k: 'worked' },
];
const FILM: FilmItem[] = [
  { id: 'v1', thumb: <Thumb color="var(--filament-black)" />, title: 'v1', sub: '2 Mar', label: 'Printables download', icon: 'download' },
  { id: 'v2', thumb: <Thumb color="var(--filament-black)" />, title: 'v2', sub: '4 Mar', label: '4 mm base, gusset', icon: 'cube', iconTone: 'design' },
  { id: 'v3', thumb: <Thumb color="var(--filament-black)" />, title: 'v3', sub: '20 Oct', label: 'Fillets, M6 clearance', icon: 'sparkles', iconTone: 'ai' },
];
const MENU: MenuItem[] = [
  { label: 'Share for help', icon: 'external', onClick: () => {} },
  { label: 'View all settings', icon: 'sliders', onClick: () => {} },
  { label: 'Reveal G-code', icon: 'folder', onClick: () => {}, hint: '⌘R' },
  { label: 'Ask Claude', icon: 'sparkles', onClick: () => {}, ai: true },
  { sep: true },
  { label: 'Delete print', icon: 'trash', onClick: () => {}, danger: true },
];
const COLOR_TOKENS = ['bg', 'surface', 'panel', 'panel-2', 'panel-3', 'line', 'line-strong', 'fg', 'fg-2', 'fg-3', 'accent', 'accent-soft', 'ok', 'warn', 'danger', 'info', 'ai', 'hot'];
const FILAMENTS = ['black', 'white', 'orange', 'teal', 'blue', 'red', 'grey', 'green', 'yellow', 'purple', 'clear', 'wood'];

/** #/design — every component in both themes, side by side, plus the app shell with a live inspector. */
export function Gallery() {
  const [insp, setInsp] = useState(false);
  return (
    <div className="gallery">
      <header>
        <h1>Design system</h1>
        <span className="sub">Tokens from design-system/tokens/tokens.json · components from design-system/styles · both themes</span>
      </header>
      <div className="gallery-shell">
        <AppShell tab="library" onTab={() => {}} windowType="browse" printer={{ model: 'Snapmaker U1', state: 'idle', label: 'Idle' }}
          status={['Shop U1 · Moonraker · 192.168.1.42', 'Library: ~/Orca2/Library (24 parts)']} statusRight="OrcaSlicer 2.5.0-dev · orca2d 0.3.1">
          <div className="win-body">
            <header className="win-head">
              <h1>All parts</h1><span className="count">24</span><span className="sub">Every part in ~/Orca2/Library and 2 watched folders</span>
              <div className="actions">
                <Button variant="ai" icon="sparkles">Design with Claude</Button>
                <Button variant="primary" icon="folderPlus">Import…</Button>
                <MenuButton items={MENU} />
              </div>
            </header>
            <div className="pane-body gallery-lib">
              <div className="row"><Button variant="primary" icon="eye" onClick={() => setInsp(true)} data-open-inspector>Open the inspector</Button>
                <span className="muted">Esc closes · F expands · motion from tokens.ts</span></div>
            </div>
          </div>
          <DemoInspector open={insp} onClose={() => setInsp(false)} />
        </AppShell>
      </div>
      <div className="gallery-themes">
        <Themed theme="light" />
        <Themed theme="dark" />
      </div>
    </div>
  );
}

function Sec({ title, cls, children }: { title: string; cls?: string; children: ReactNode }) {
  return <section className="gallery-sec"><Eyebrow>{title}{cls && <code>{cls}</code>}</Eyebrow>{children}</section>;
}

function Themed({ theme }: { theme: 'light' | 'dark' }) {
  const toast = useToast();
  const [seg, setSeg] = useState<'grid' | 'list'>('grid');
  const [verdict, setVerdict] = useState<'pass' | 'partial' | 'fail'>('pass');
  const [sw, setSw] = useState(true);
  const [film, setFilm] = useState('v3');
  const [dlg, setDlg] = useState(false);
  return (
    <div className="gallery-theme" data-theme={theme}>
      <h2><Icon name={theme === 'dark' ? 'moon' : 'sun'} />{theme === 'dark' ? 'Dark' : 'Light'}</h2>

      <Sec title="Colour" cls="var(--token)">
        <div className="gallery-swatches">
          {COLOR_TOKENS.map((t) => <div key={t}><i style={cssVars({ '--sw': `var(--${t})` })} /><code>--{t}</code></div>)}
        </div>
        <div className="gallery-swatches">
          {FILAMENTS.map((f) => <div key={f}><i style={cssVars({ '--sw': `var(--filament-${f})` })} /><code>{f}</code></div>)}
        </div>
      </Sec>

      <Sec title="Type scale" cls="--fs-0…7">
        <div className="gallery-type">
          <span className="fs-7">36 Window display</span><span className="fs-6">28 Window title</span><span className="fs-5">21 Card hero</span>
          <span className="fs-4">17 Empty-state heading</span><span className="fs-3">15 Pane heading, values</span><span className="fs-2">14 Body text, the default</span>
          <span className="fs-1">13 Secondary · <span className="mono">0.20 mm</span></span><span className="fs-0 eyebrow">12 Uppercase label</span>
        </div>
      </Sec>

      <Sec title="Buttons" cls=".btn">
        <div className="row wrap">
          <Button variant="primary" icon="printer">Print again</Button><Button icon="layers">Open in Prepare</Button>
          <Button variant="ghost">Cancel</Button><Button variant="danger" icon="stop">Stop</Button><Button variant="ai" icon="sparkles">Modify with Claude</Button>
          <Button iconOnly icon="more" title="More" />
        </div>
        <div className="row wrap">
          <Button size="sm">Small</Button><Button size="lg" variant="primary">Large</Button><Button disabled>Disabled</Button>
          <ButtonGroup><Button aria-pressed>Day</Button><Button>Week</Button><Button>Month</Button></ButtonGroup>
          <MenuButton items={MENU} />
        </div>
      </Sec>

      <Sec title="Segmented control" cls=".seg">
        <div className="row wrap">
          <Segmented label="View" value={seg} onChange={setSeg} options={[{ value: 'grid', label: 'Grid', icon: 'grid' }, { value: 'list', label: 'List', icon: 'list' }]} />
          <div className="verdict">
            <Segmented label="Outcome" value={verdict} onChange={setVerdict} options={[
              { value: 'pass', label: 'Pass', className: 'pass' }, { value: 'partial', label: 'Partial', className: 'partial' }, { value: 'fail', label: 'Fail', className: 'fail' }]} />
          </div>
        </div>
      </Sec>

      <Sec title="Chips, tags, pills" cls=".chip .tag .pill .kind">
        <div className="row wrap"><Chip on>PLA</Chip><Chip>PETG</Chip><Chip icon="tag">bracket</Chip><Chip onRemove={() => {}}>functional</Chip><Tag>gift</Tag><Tag mono>layer_height</Tag></div>
        <div className="row wrap">
          <OutcomePill state="pass" /><OutcomePill state="partial" /><OutcomePill state="fail" /><OutcomePill state="cancelled" />
          <OutcomePill state="pending" /><OutcomePill state="printing" label="Printing 61 %" /><OutcomePill state="offline" label="Offline" /><OutcomePill state="ai" label="Claude" /><OutcomePill state="pass" lg />
        </div>
        <div className="row wrap"><KindLabel kind="imported" /><KindLabel kind="design" /><KindLabel kind="ai_generated" /><KindLabel kind="edited" />
          <span className="track"><span className="dots"><OutcomeDot state="pass" /><OutcomeDot state="pass" /><OutcomeDot state="partial" /><OutcomeDot state="fail" /><OutcomeDot state="cancelled" /><OutcomeDot state="pending" /><OutcomeDot state="printing" /></span></span>
        </div>
      </Sec>

      <Sec title="Provenance" cls=".src .origin">
        <div className="row wrap">
          <SrcChip kind="auto" /><SrcChip kind="printer" label="from printer" /><SrcChip kind="you" label="your photo" /><SrcChip kind="guide" />
          <SrcChip kind="rule" /><SrcChip kind="ai" /><SrcChip kind="file" />
          <OriginChip level="system" /><OriginChip level="user" /><OriginChip level="project" /><OriginChip level="object" />
        </div>
      </Sec>

      <Sec title="Inputs" cls=".input .search .field .switch">
        <Search placeholder="Search name, tags, notes…" kbd="/" />
        <div className="row">
          <Field label="Name" hint="Files on disk keep their names.">{(id) => <Input id={id} defaultValue="25 mm pipe wall bracket" />}</Field>
          <Field label="Layer height">{(id) => <NumInput id={id} unit="mm" defaultValue="0.20" />}</Field>
        </div>
        <div className="row"><Switch checked={sw} onChange={setSw} label="Timelapse" /><span>Timelapse</span><span className="grow"><Progress pct={61} label="Progress" /></span></div>
        <Textarea rows={2} placeholder="Notes" defaultValue="Holds well. Countersinks a touch tight with M4." />
      </Sec>

      <Sec title="Information card · spec table · results" cls=".info-card .spec-table .results">
        <div className="cq">
          <InfoCard hero title="Print profile that worked" from="Saved from your last good print, 4 Sept · j-002.">
            <div className="ident">
              <div className="i"><span className="ico"><Icon name="printer" /></span><span className="k">Printer</span><span className="v">Shop U1 <span className="sub">Snapmaker U1 · 0.4 mm nozzle</span></span></div>
              <div className="i"><span className="ico"><Swatch color="var(--filament-black)" big /></span><span className="k">Filament</span><span className="v">PLA · Galaxy Black <span className="sub">Snapmaker</span></span></div>
            </div>
            <SpecTable cells={PROFILE} />
            <ResultsStrip items={RESULTS} />
            <div className="card-actions"><Button variant="primary" icon="printer">Print again</Button><Button icon="layers">Open in Prepare</Button>
              <span className="fact-cached"><Icon name="check" size="sm" />G-code cached</span></div>
          </InfoCard>
        </div>
      </Sec>

      <Sec title="Fact grid · fact strip" cls=".fact-grid .factstrip">
        <InfoCard title="Specs" count="v3">
          <FactGrid items={[
            { k: 'Size', v: <span className="mono">46 × 26 × 34 mm</span> }, { k: 'Volume', v: <span className="mono">17.2 cm³</span> },
            { k: 'Est. weight', v: <span className="mono">21.3 g PLA</span> }, { k: 'Triangles', v: <span className="mono">18 204</span> },
            { k: 'Fits', v: <><span className="fit"><Icon name="check" size="sm" />Shop U1</span><span className="fit no"><Icon name="x" size="sm" />MK4</span></>, wide: true },
          ]} />
        </InfoCard>
        <FactStrip facts={[{ k: 'Size', v: '46 × 26 × 34 mm', mono: true }, { k: 'Last print', v: <OutcomePill state="pass" />, sub: '4 Sept' }, { k: 'Filament', v: <><Swatch color="var(--filament-orange)" />PETG</>, grow: true }]} />
      </Sec>

      <Sec title="Filmstrip" cls=".filmstrip .film-tile">
        <Filmstrip items={FILM} current={film} onSelect={setFilm} onAdd={() => toast('Drop a file to add a version')} />
      </Sec>

      <Sec title="Cards, panels, lists" cls=".card .panel .table">
        <SectionHeading title="Recently printed" count="15" more={<a href="#/design">All prints</a>} />
        <div className="row">
          <Card pad hover className="grow">Card with padding and hover lift.</Card>
          <Card pad selected className="grow">Selected card.</Card>
        </div>
        <Panel title="Prints of this part" extra={<span className="count faint mono">4</span>} body="flush">
          <table className="table">
            <thead><tr><th>Date</th><th>Printer</th><th>Outcome</th><th className="num">Time</th><th className="num">Grams</th></tr></thead>
            <tbody>
              <tr className="clickable"><td>4 Sept</td><td>Shop U1</td><td><OutcomePill state="pass" /></td><td className="num">2 h 03 min</td><td className="num">21.4 g</td></tr>
              <tr className="clickable"><td>20 Oct</td><td>Shop U1</td><td><OutcomePill state="pending" /></td><td className="num">2 h 11 min</td><td className="num">22.1 g</td></tr>
            </tbody>
          </table>
        </Panel>
        <KeyValue rows={[['Source', 'Printables'], ['License', 'CC BY 4.0'], ['Added', '2 Mar 2026']]} />
      </Sec>

      <Sec title="Callouts, empty state" cls=".callout .empty">
        <Callout>Compared with your last good print of this version.</Callout>
        <Callout tone="warn" icon="alert">The U1 reports PETG in T1; this print expects PLA.</Callout>
        <Callout tone="ai" icon="sparkles">Claude suggests a 0.35 mm gear clearance.</Callout>
        <Card><Empty icon="search" title="No parts match" action={<Button>Clear filters</Button>}>Nothing in this view matches these filters.</Empty></Card>
      </Sec>

      <Sec title="Dialog, menu, toast" cls=".dialog .menu .toast">
        <div className="gallery-static-dialog">
          <div className="dialog narrow" role="presentation">
            <div className="dialog-head"><h2>Stop the print?</h2></div>
            <div className="dialog-body"><p>Shop U1 stops at layer 118 of 160. The part stays on the plate.</p></div>
            <div className="dialog-foot"><span className="spacer" /><Button>Keep printing</Button><Button variant="danger">Stop</Button></div>
          </div>
        </div>
        <div className="gallery-static-menu">
          <div className="menu" role="presentation">
            {MENU.map((m, i) => ('sep' in m && m.sep) ? <hr key={i} /> : 'label' in m && <button type="button" key={i} className={m.danger ? 'danger' : m.ai ? 'ai-only' : undefined}>{m.icon && <Icon name={m.icon} />}{m.label}{m.hint && <span className="faint">{m.hint}</span>}</button>)}
          </div>
          <div className="toast ok"><Icon name="check" /><span>Sent to Shop U1</span></div>
        </div>
        <div className="row">
          <Button onClick={() => setDlg(true)}>Open dialog</Button>
          <Button onClick={() => toast('Sent to Shop U1', 'ok', { action: { label: 'Open Device', onClick: () => {} } })}>Show toast</Button>
        </div>
        <Dialog open={dlg} title="Rename part" onClose={() => setDlg(false)} size="narrow"
          footer={<><span className="spacer" /><Button onClick={() => setDlg(false)}>Cancel</Button><Button variant="primary" onClick={() => setDlg(false)}>Rename</Button></>}>
          <Field label="Name">{(id) => <Input id={id} defaultValue="25 mm pipe wall bracket" />}</Field>
        </Dialog>
      </Sec>

      <Sec title="Devices" cls=".dv-th .dv-bed .dv-fpane .dv-chart .dv-mesh">
        <DeviceGallerySamples />
      </Sec>

      <Sec title="Icons" cls="<Icon name>">
        <div className="gallery-icons">{iconNames.map((n) => <span key={n} title={n}><Icon name={n} /></span>)}</div>
      </Sec>
    </div>
  );
}

function DemoInspector({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState<'3d' | 'photos' | 'layers'>('3d');
  const [v, setV] = useState('v3');
  return (
    <Inspector open={open} onClose={onClose} expanded={expanded} onExpandedChange={setExpanded} swapKey={v}
      head={<>
        <div className="ttl">
          <div className="line"><h1>25 mm pipe wall bracket</h1><span className="vpill">{v}</span></div>
          <div className="tags"><span className="srcchip"><Icon name="download" />Imported · Printables</span><span className="sep" />
            <Chip onRemove={() => {}}>bracket</Chip><Chip onRemove={() => {}}>wall-mount</Chip><button type="button" className="chip add"><Icon name="plus" />tag</button></div>
        </div>
        <div className="acts">
          <Button variant="ai" icon="sparkles">Modify with Claude</Button><MenuButton items={MENU} />
        </div>
        <div className="win">
          <button type="button" className="o2-iconbtn" title="Expand (F)" onClick={() => setExpanded(!expanded)}><Icon name={expanded ? 'minus' : 'expand'} /></button>
          <button type="button" className="o2-iconbtn" title="Close (Esc)" onClick={onClose}><Icon name="x" /></button>
        </div>
      </>}
      left={<>
        <div className="media">
          <Segmented className="media-seg" label="Media" value={view} onChange={setView} options={[{ value: '3d', label: '3D' }, { value: 'photos', label: 'Photos (3)' }, { value: 'layers', label: 'Layers' }]} />
          <span className="vlabel">{v} · Made with Claude</span>
          <div className="stage"><Thumb color="var(--filament-black)" className="sq" /></div>
          <div className="dims"><span className="dx"><i /><b>X</b> 46 mm</span><span className="dz"><i /><b>Z</b> 34 mm</span></div>
        </div>
        <Filmstrip items={FILM} current={v} onSelect={setV} onAdd={() => {}} />
        <InfoCard title="About this part" className="about">
          <p className="desc">Holds 25 mm OD aluminium conduit against a stud wall. Two M4 countersunk screws, one M6 saddle bolt.</p>
          <div className="meta-grid">
            <div><span className="k">Source</span><span className="v"><a href="#/design">Printables <Icon name="external" /></a></span></div>
            <div><span className="k">Creator</span><span className="v">mkr_tools</span></div>
            <div><span className="k">License</span><span className="v">CC BY 4.0</span></div>
          </div>
        </InfoCard>
      </>}
      right={<>
        <InfoCard hero title="Print profile that worked" from="Saved from your last good print, 4 Sept · j-002.">
          <SpecTable cells={PROFILE} />
          <ResultsStrip items={RESULTS} />
          <div className="card-actions"><Button variant="primary" icon="printer">Print again</Button><Button icon="layers">Open in Prepare</Button></div>
        </InfoCard>
        <InfoCard title="Track record">
          <div className="track"><span className="dots"><OutcomeDot state="pass" /><OutcomeDot state="pass" /><OutcomeDot state="pending" /><OutcomeDot state="pending" /></span>
            <span className="txt"><b>4 prints</b> · 2 good · 2 awaiting review</span></div>
        </InfoCard>
        <InfoCard title="Notes"><Textarea rows={2} placeholder="Add a note" /></InfoCard>
      </>}
    />
  );
}
