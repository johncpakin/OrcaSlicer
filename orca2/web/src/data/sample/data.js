/* GENERATED from orca2/mockups/data.js (the locked mockup dataset) — sample data shown while orca2d has no parts.
   Re-run tools/port-sample-data.mjs after the mockup data changes; do not hand-edit beyond the wrapper. */
/* Orca v2 mockups — shared mock data. Load before shell.js.
   Everything hangs off window.Orca2.data. Dates are ISO, 2026. Units: mm, g, seconds. */
export function createSampleData() {
  'use strict';
  var Orca2 = {};

  var meta = {
    orcaVersion: '2.5.0-dev',
    daemonVersion: '0.3.1',
    library: 'Library: ~/Orca2/Library (24 parts)',
    now: '2026-10-25T09:30:00',
    /* product: AI is off until a Claude API key is connected in Settings → AI.
       mockup: the title-bar AI toggle (Orca2.ai) decides, default on; this is the connected key it pretends to have */
    ai: { provider: 'Claude API key', model: 'claude-opus-5-5', keyHint: 'sk-ant-…7Qf2', costPerTurn: '≈ $0.01–0.04' },
    costPerKg: 20
  };

  /* ---------------------------------------------------------------- collections */
  var collections = [
    { id: 'c-workshop', name: 'Workshop', icon: 'folder' },
    { id: 'c-gridfinity', name: 'Gridfinity', icon: 'grid' },
    { id: 'c-camera', name: 'Camera rig', icon: 'camera' },
    { id: 'c-gifts', name: 'Gifts', icon: 'star' },
    { id: 'c-upgrades', name: 'Printer upgrades', icon: 'printer' },
    { id: 'c-household', name: 'Household', icon: 'home' }
  ];

  /* filament colours used for thumbnails */
  var C = {
    black: '#3a3f45', white: '#dfe3e6', orange: '#e8701a', teal: '#1f8f84', blue: '#2f66c4',
    red: '#c8382b', grey: '#8a939c', green: '#4d9a3c', yellow: '#e2b616', purple: '#6b4fd8', clear: '#9fc6d3', wood: '#b07a4a'
  };

  /* ---------------------------------------------------------------- parts */
  function v(no, kind, format, date, notes, extra) {
    return Object.assign({ no: no, kind: kind, format: format, createdAt: date, notes: notes || '' }, extra || {});
  }
  var parts = [
    { id: 'p-pipe-bracket', name: '25 mm pipe wall bracket', shape: 'bracket', color: C.black, collection: 'c-workshop',
      tags: ['bracket', 'wall-mount', 'functional'], dims: [46, 26, 34], formats: ['step', '3mf', 'stl'], createdAt: '2026-03-02T18:12:00', updatedAt: '2026-10-23T21:40:00',
      description: 'Holds 25 mm OD aluminium conduit against a stud wall. Two M4 countersunk screws, one M6 saddle bolt.',
      versions: [
        v(1, 'imported', 'stl', '2026-03-02T18:12:00', 'Downloaded from Printables, 2 mm wall too thin.', { fileName: 'pipe_bracket_25.stl' }),
        v(2, 'design', '3mf', '2026-03-04T20:05:00', 'Thickened base to 4 mm, added gusset.', { fileName: 'pipe_bracket_25_v2.3mf' }),
        v(3, 'ai_generated', 'step', '2026-10-20T19:31:00', 'Claude: added 3 mm fillets on the gusset, M6 clearance hole 6.4 mm.', { fileName: 'pipe_bracket_25_v3.step', prompt: 'Add fillets to the gusset and make the top hole M6 clearance' })
      ] },
    { id: 'p-gf-bin-2x2', name: 'Gridfinity bin 2×2×6', shape: 'bin', color: C.teal, collection: 'c-gridfinity',
      tags: ['gridfinity', 'storage'], dims: [83.5, 83.5, 42], formats: ['3mf'], createdAt: '2026-04-11T10:02:00', updatedAt: '2026-10-18T08:15:00',
      description: 'Standard 2×2 bin, 6 units tall, with stacking lip and magnet pockets.',
      versions: [v(1, 'imported', '3mf', '2026-04-11T10:02:00', 'Gridfinity generator export.', { fileName: 'gf_bin_2x2x6.3mf' })] },
    { id: 'p-gf-bin-1x3', name: 'Gridfinity bin 1×3×3 with label lip', shape: 'binWide', color: C.orange, collection: 'c-gridfinity',
      tags: ['gridfinity', 'storage', 'label'], dims: [125.5, 41.5, 21], formats: ['3mf', 'stl'], createdAt: '2026-04-11T10:20:00', updatedAt: '2026-09-30T17:10:00',
      description: 'Long single-row bin for hex keys, with a 10 mm label lip and one divider.',
      versions: [v(1, 'imported', 'stl', '2026-04-11T10:20:00', '', { fileName: 'gf_bin_1x3x3_label.stl' }), v(2, 'edited', '3mf', '2026-05-02T09:00:00', 'Added centre divider in Orca.', { fileName: 'gf_bin_1x3x3_label_div.3mf' })] },
    { id: 'p-gf-baseplate', name: 'Gridfinity baseplate 4×4', shape: 'tray', color: C.grey, collection: 'c-gridfinity',
      tags: ['gridfinity', 'base'], dims: [168, 168, 5], formats: ['stl'], createdAt: '2026-04-12T15:45:00', updatedAt: '2026-04-14T11:00:00',
      description: 'Lightweight 4×4 baseplate, no magnets.',
      versions: [v(1, 'imported', 'stl', '2026-04-12T15:45:00', '', { fileName: 'gf_baseplate_4x4.stl' })] },
    { id: 'p-cable-clip', name: 'Cable clip 8 mm', shape: 'clip', color: C.white, collection: 'c-workshop',
      tags: ['clip', 'cable', 'functional'], dims: [22, 10, 17.5], formats: ['step', 'stl'], createdAt: '2026-05-20T08:30:00', updatedAt: '2026-10-24T22:05:00',
      description: 'Snap clip for 8 mm cable bundles, single M3 screw.',
      versions: [v(1, 'design', 'step', '2026-05-20T08:30:00', 'FreeCAD.', { fileName: 'cable_clip_8.step' }), v(2, 'ai_generated', 'step', '2026-10-24T22:05:00', 'Claude: opened the jaw by 0.4 mm and added a lead-in chamfer.', { fileName: 'cable_clip_8_v2.step', prompt: 'The clip is too tight on 8 mm cable; loosen the jaw slightly and add a chamfer' })] },
    { id: 'p-cam-mount', name: 'Camera cold-shoe mount', shape: 'mount', color: C.black, collection: 'c-camera',
      tags: ['camera', 'mount', 'functional'], dims: [36, 24, 33], formats: ['3mf', 'step'], createdAt: '2026-06-03T19:00:00', updatedAt: '2026-10-12T12:30:00',
      description: 'Cold-shoe to 1/4-20 riser for a field monitor. Prints solid, 1/4-20 heat-set insert.',
      versions: [v(1, 'design', 'step', '2026-06-03T19:00:00', '', { fileName: 'cold_shoe_riser.step' }), v(2, 'edited', '3mf', '2026-06-05T18:10:00', 'Scaled Z +2 % to clear the monitor foot.', { fileName: 'cold_shoe_riser_v2.3mf' })] },
    { id: 'p-planetary', name: 'Planetary gear set 3:1', shape: 'gearset', color: C.yellow, collection: 'c-workshop',
      tags: ['gear', 'mechanism', 'demo'], dims: [60, 60, 16], formats: ['step', 'stl'], createdAt: '2026-07-14T21:20:00', updatedAt: '2026-10-22T19:55:00',
      description: 'Sun 8T, three planets 7T, ring 24T. Module 2. Printed in place with 0.3 mm clearance.',
      versions: [v(1, 'ai_generated', 'step', '2026-07-14T21:20:00', 'Claude, build123d lane. First working mesh.', { fileName: 'planetary_3to1.step', prompt: 'A planetary gear set, 3:1, module 2, print-in-place with 0.3 mm clearance' }), v(2, 'ai_generated', 'step', '2026-10-22T19:55:00', 'Clearance 0.3 → 0.35 mm after v1 fused.', { fileName: 'planetary_3to1_v2.step', prompt: 'Increase clearance to 0.35 mm; the planets fused to the ring' })] },
    { id: 'p-spiral-vase', name: 'Spiral vase 180 mm', shape: 'vase', color: C.purple, collection: 'c-gifts',
      tags: ['vase', 'decor', 'vase-mode'], dims: [52, 52, 64], formats: ['stl'], createdAt: '2026-02-14T12:00:00', updatedAt: '2026-10-05T14:20:00',
      description: 'Single-wall spiral vase, scaled to 180 mm tall on the U1.',
      versions: [v(1, 'imported', 'stl', '2026-02-14T12:00:00', 'Thingiverse.', { fileName: 'twist_vase.stl' })] },
    { id: 'p-pi-enclosure', name: 'Raspberry Pi 5 enclosure', shape: 'enclosure', color: C.red, collection: 'c-upgrades',
      tags: ['enclosure', 'electronics', 'klipper'], dims: [62, 40, 24.5], formats: ['3mf', 'step'], createdAt: '2026-08-01T17:40:00', updatedAt: '2026-10-19T09:10:00',
      description: 'Snap-fit case for the Pi 5 that runs Klipper on the Voron. Vent slots, USB-C and HDMI cutouts.',
      versions: [v(1, 'design', 'step', '2026-08-01T17:40:00', '', { fileName: 'pi5_case.step' }), v(2, 'edited', '3mf', '2026-08-03T10:00:00', 'Two bodies, lid separated for multi-colour.', { fileName: 'pi5_case_2body.3mf' })] },
    { id: 'p-knob', name: 'Extruder tension knob', shape: 'knob', color: C.orange, collection: 'c-upgrades',
      tags: ['knob', 'printer-part'], dims: [32, 32, 19], formats: ['stl'], createdAt: '2026-08-10T08:00:00', updatedAt: '2026-08-10T20:30:00',
      description: 'Knurled M3 knob for the Voron extruder tension screw.',
      versions: [v(1, 'imported', 'stl', '2026-08-10T08:00:00', '', { fileName: 'tension_knob.stl' })] },
    { id: 'p-spool-holder', name: 'Spool holder arm', shape: 'hook', color: C.black, collection: 'c-upgrades',
      tags: ['spool', 'printer-part', 'functional'], dims: [34, 20, 50], formats: ['step'], createdAt: '2026-08-15T19:15:00', updatedAt: '2026-10-02T18:00:00',
      description: 'Side-mount spool arm for the U1 frame, 2020 extrusion T-nuts.',
      versions: [v(1, 'design', 'step', '2026-08-15T19:15:00', '', { fileName: 'spool_arm.step' })] },
    { id: 'p-u1-fan-duct', name: 'U1 toolhead fan duct', shape: 'duct', color: C.white, collection: 'c-upgrades',
      tags: ['duct', 'printer-part', 'u1'], dims: [30, 30, 20], formats: ['step', 'stl'], createdAt: '2026-09-02T21:00:00', updatedAt: '2026-10-21T23:05:00',
      description: 'Part-cooling duct experiment for toolhead T1. Needs ASA or PETG.',
      versions: [v(1, 'ai_generated', 'step', '2026-09-02T21:00:00', 'Claude, first pass.', { fileName: 'u1_duct.step', prompt: 'A part-cooling fan duct for a 4010 blower aimed 8 mm below the nozzle tip' }), v(2, 'ai_generated', 'step', '2026-09-20T20:10:00', 'Outlet narrowed to 3 mm.', { fileName: 'u1_duct_v2.step' }), v(3, 'design', 'step', '2026-10-21T23:05:00', 'Hand-edited in Design tab: moved mount tab.', { fileName: 'u1_duct_v3.step' })] },
    { id: 'p-arca-plate', name: 'Arca-Swiss plate 60 mm', shape: 'plate', color: C.black, collection: 'c-camera',
      tags: ['camera', 'plate'], dims: [60, 40, 5.2], formats: ['step'], createdAt: '2026-06-10T13:00:00', updatedAt: '2026-06-12T09:30:00',
      description: 'Quick-release plate, 1/4-20 hole, dovetail 38 mm.',
      versions: [v(1, 'design', 'step', '2026-06-10T13:00:00', '', { fileName: 'arca_plate_60.step' })] },
    { id: 'p-lens-cap', name: 'Lens cap 67 mm', shape: 'cap', color: C.black, collection: 'c-camera',
      tags: ['camera', 'cap', 'tpu'], dims: [68, 76, 10], formats: ['stl'], createdAt: '2026-06-20T16:00:00', updatedAt: '2026-09-14T11:00:00',
      description: 'Pinch cap, print in TPU 95A.',
      versions: [v(1, 'imported', 'stl', '2026-06-20T16:00:00', '', { fileName: 'lens_cap_67.stl' })] },
    { id: 'p-hex-spacer', name: 'M3 hex spacer set', shape: 'spacer', color: C.grey, collection: 'c-workshop',
      tags: ['spacer', 'hardware', 'functional'], dims: [38, 22, 12], formats: ['3mf'], createdAt: '2026-05-01T09:00:00', updatedAt: '2026-10-10T07:45:00',
      description: 'M3 hex standoffs 5–12 mm in one plate.',
      versions: [v(1, 'design', '3mf', '2026-05-01T09:00:00', '', { fileName: 'm3_spacers.3mf' })] },
    { id: 'p-drawer-handle', name: 'Drawer handle 96 mm', shape: 'handle', color: C.white, collection: 'c-household',
      tags: ['handle', 'household'], dims: [108, 12, 22], formats: ['step'], createdAt: '2026-09-05T18:30:00', updatedAt: '2026-10-08T20:15:00',
      description: 'Replacement for the kitchen drawers, 96 mm hole centres.',
      versions: [v(1, 'ai_generated', 'step', '2026-09-05T18:30:00', 'Claude: a bar handle, 96 mm centres, M4.', { fileName: 'drawer_handle_96.step', prompt: 'A simple bar drawer handle, 96 mm hole spacing, M4 screws, 10 mm bar' })] },
    { id: 'p-phone-stand', name: 'Phone stand', shape: 'stand', color: C.teal, collection: 'c-gifts',
      tags: ['stand', 'gift'], dims: [60, 70, 76], formats: ['stl'], createdAt: '2026-01-20T12:00:00', updatedAt: '2026-09-28T16:00:00',
      description: 'Angled stand, 65°, with a charging cable slot.',
      versions: [v(1, 'imported', 'stl', '2026-01-20T12:00:00', '', { fileName: 'phone_stand.stl' })] },
    { id: 'p-coaster', name: 'Hex coaster', shape: 'hexplate', color: C.wood, collection: 'c-gifts',
      tags: ['coaster', 'gift', 'multi-colour'], dims: [90, 78, 6.2], formats: ['3mf'], createdAt: '2026-03-20T10:00:00', updatedAt: '2026-10-15T19:40:00',
      description: 'Two-colour hex coaster, wood PLA body with a contrasting inlay.',
      versions: [v(1, 'design', '3mf', '2026-03-20T10:00:00', '', { fileName: 'hex_coaster.3mf' })] },
    { id: 'p-hook', name: 'Headphone hook', shape: 'hook', color: C.white, collection: 'c-household',
      tags: ['hook', 'household'], dims: [34, 20, 50], formats: ['stl'], createdAt: '2026-02-02T14:00:00', updatedAt: '2026-02-03T19:00:00',
      description: 'Under-desk hook, two screws.',
      versions: [v(1, 'imported', 'stl', '2026-02-02T14:00:00', '', { fileName: 'headphone_hook.stl' })] },
    { id: 'p-switch-plate', name: 'Light switch plate', shape: 'plate', color: C.white, collection: 'c-household',
      tags: ['plate', 'household'], dims: [86, 86, 4], formats: ['step'], createdAt: '2026-09-12T11:00:00', updatedAt: '2026-09-13T08:00:00',
      description: 'EU 86 mm plate with a 1 mm recess for a label.',
      versions: [v(1, 'design', 'step', '2026-09-12T11:00:00', '', { fileName: 'switch_plate_86.step' })] },
    { id: 'p-filament-clip', name: 'Filament clip 1.75', shape: 'clip', color: C.green, collection: 'c-upgrades',
      tags: ['clip', 'filament'], dims: [22, 10, 17.5], formats: ['stl'], createdAt: '2026-04-30T09:00:00', updatedAt: '2026-10-11T21:00:00',
      description: 'Spool edge clip for 1.75 mm filament. Print 8 at a time.',
      versions: [v(1, 'imported', 'stl', '2026-04-30T09:00:00', '', { fileName: 'filament_clip.stl' })] },
    { id: 'p-gf-screw-bin', name: 'Gridfinity screw bin 1×1 scoop', shape: 'binTall', color: C.blue, collection: 'c-gridfinity',
      tags: ['gridfinity', 'storage', 'scoop'], dims: [41.5, 41.5, 49], formats: ['3mf'], createdAt: '2026-04-15T10:00:00', updatedAt: '2026-10-17T13:25:00',
      description: '1×1×7 with scoop radius, for M3 hardware.',
      versions: [v(1, 'imported', '3mf', '2026-04-15T10:00:00', '', { fileName: 'gf_scoop_1x1x7.3mf' })] },
    { id: 'p-wrench-rack', name: 'Wrench rack', shape: 'tray', color: C.black, collection: 'c-workshop',
      tags: ['rack', 'tools'], dims: [168, 42, 9], formats: ['step'], createdAt: '2026-07-01T17:00:00', updatedAt: '2026-07-04T19:30:00',
      description: 'Four-slot rack for 8–14 mm combination wrenches.',
      versions: [v(1, 'design', 'step', '2026-07-01T17:00:00', '', { fileName: 'wrench_rack.step' })] },
    { id: 'p-cable-chain', name: 'Cable chain link', shape: 'chain', color: C.black, collection: 'c-upgrades',
      tags: ['cable-chain', 'printer-part', 'voron'], dims: [36, 16, 12], formats: ['stl'], createdAt: '2026-08-20T22:00:00', updatedAt: '2026-10-09T18:30:00',
      description: 'Snap-together link for the Voron X cable chain. Needs 24 per run.',
      versions: [v(1, 'imported', 'stl', '2026-08-20T22:00:00', '', { fileName: 'cable_chain_link.stl' })] }
  ];
  /* where a part came from, when the 3MF or its source page says so (null for your own designs);
     inbox = imported, not yet filed into a collection or tagged; favorite = starred in the sidebar */
  var SOURCE = {
    'p-pipe-bracket': { creator: 'tinkerdan', license: 'CC BY 4.0', sourceUrl: 'printables.com/model/48211' },
    'p-gf-bin-2x2': { creator: 'Zack Freedman', license: 'MIT', sourceUrl: 'gridfinity.xyz' },
    'p-gf-bin-1x3': { creator: 'Zack Freedman', license: 'MIT', sourceUrl: 'gridfinity.xyz' },
    'p-gf-baseplate': { creator: 'Zack Freedman', license: 'MIT', sourceUrl: 'gridfinity.xyz' },
    'p-gf-screw-bin': { creator: 'Zack Freedman', license: 'MIT', sourceUrl: 'gridfinity.xyz' },
    'p-spiral-vase': { creator: 'vasemaker', license: 'CC BY-SA 4.0', sourceUrl: 'thingiverse.com/thing:2794163' },
    'p-knob': { creator: 'Voron Design', license: 'GPL-3.0', sourceUrl: 'github.com/VoronDesign' },
    'p-cable-chain': { creator: 'Voron Design', license: 'GPL-3.0', sourceUrl: 'github.com/VoronDesign' },
    'p-lens-cap': { creator: 'lensprints', license: 'CC BY-NC 4.0', sourceUrl: 'printables.com/model/77310' },
    'p-phone-stand': { creator: 'deskthings', license: 'CC BY 4.0', sourceUrl: 'printables.com/model/12044' },
    'p-hook': { creator: 'mounty', license: 'CC0', sourceUrl: 'thingiverse.com/thing:4410982' },
    'p-filament-clip': { creator: 'spoolfix', license: 'CC BY 4.0', sourceUrl: 'printables.com/model/5520' }
  };
  var INBOX = ['p-hook', 'p-filament-clip', 'p-lens-cap'], FAVORITES = ['p-pipe-bracket', 'p-gf-bin-2x2', 'p-cam-mount', 'p-coaster'];
  parts.forEach(function (p) {
    Object.assign(p, { creator: null, license: null, sourceUrl: null }, SOURCE[p.id] || {});
    p.inbox = INBOX.indexOf(p.id) >= 0; p.favorite = FAVORITES.indexOf(p.id) >= 0;
  });

  /* ---------------------------------------------------------------- printers */
  var printers = [
    { id: 'pr-u1', name: 'Shop U1', model: 'Snapmaker U1', agent: 'Moonraker', host: '192.168.1.42', firmware: 'Klipper 0.13.0 · Moonraker 0.9.3', state: 'idle',
      bed: { w: 270, d: 270, h: 270 }, nozzle: 0.4,
      temps: { bed: [24.1, 0], chamber: 26.3 },
      toolheads: [
        { t: 0, filament: 'Generic PLA @U1 0.4 nozzle', material: 'PLA', color: C.black, colorName: 'Galaxy Black', temps: [23.8, 0], source: 'printer' },
        { t: 1, filament: 'Generic PLA @U1 0.4 nozzle', material: 'PLA', color: C.orange, colorName: 'Safety Orange', temps: [23.6, 0], source: 'printer' },
        { t: 2, filament: 'Generic PETG @U1 0.4 nozzle', material: 'PETG', color: C.clear, colorName: 'Clear', temps: [23.9, 0], source: 'printer' },
        { t: 3, filament: 'Generic PLA @U1 0.4 nozzle', material: 'PLA', color: C.white, colorName: 'Cold White', temps: [23.7, 0], source: 'printer' }
      ],
      camera: true, job: null, lastSeen: '2026-10-25T09:29:50' },
    { id: 'pr-voron', name: 'Voron', model: 'Voron 2.4 350', agent: 'Klipper', host: 'voron.local', firmware: 'Klipper 0.13.0 · Moonraker 0.9.3', state: 'printing',
      bed: { w: 350, d: 350, h: 340 }, nozzle: 0.4,
      temps: { bed: [105.2, 105], chamber: 48.7 },
      toolheads: [{ t: 0, filament: 'Polymaker ASA @Voron 0.4', material: 'ASA', color: C.black, colorName: 'Black', temps: [258.6, 260], source: 'printer' }],
      camera: true, job: { entryId: 'j-030', file: 'cable_chain_link_x24_PLATE_1.gcode', progress: 61.4, layer: [118, 192], elapsed_s: 7420, remaining_s: 4690, eta: '2026-10-25T10:48:00' }, lastSeen: '2026-10-25T09:29:58' },
    { id: 'pr-mk4', name: 'MK4', model: 'Prusa MK4', agent: 'OctoPrint', host: '192.168.1.57', firmware: 'Prusa 6.2.1 · OctoPrint 1.11.2', state: 'offline',
      bed: { w: 250, d: 210, h: 220 }, nozzle: 0.4,
      temps: { bed: [null, 0], chamber: null },
      toolheads: [{ t: 0, filament: 'Prusament PLA @MK4 0.4', material: 'PLA', color: C.grey, colorName: 'Galaxy Silver', temps: [null, 0], source: 'manual' }],
      camera: false, job: null, lastSeen: '2026-10-22T18:04:12' }
  ];

  /* ---------------------------------------------------------------- journal */
  var P_U1 = '0.20 Standard @Snapmaker U1 (0.4 nozzle)', P_U1_FINE = '0.16 Fine @Snapmaker U1 (0.4 nozzle)', P_U1_STRONG = '0.20 Strength @Snapmaker U1 (0.4 nozzle)', P_U1_DRAFT = '0.28 Draft @Snapmaker U1 (0.4 nozzle)';
  var F_PLA = 'Generic PLA @U1 0.4 nozzle', F_PETG = 'Generic PETG @U1 0.4 nozzle', F_ASA = 'Polymaker ASA @Voron 0.4', F_PRUSA = 'Prusament PLA @MK4 0.4', F_TPU = 'Generic TPU @U1 0.4 nozzle';
  var P_VORON = '0.20 Standard @Voron 2.4 350 0.4 nozzle', P_MK4 = '0.20 Structural @MK4 0.4 nozzle';
  var orca = '2.5.0-dev';

  /* entry: {id, type:'slice'|'print', partId, versionNo, printerId, createdAt, finishedAt?, preset, filament, est_time_s, actual_time_s, grams,
             state (uploaded|printing|complete|cancelled|error|interrupted), outcome (pass|fail|partial|cancelled|null), notes, photos:n,
             gcodeCached, defects[], stop_layer?, stop_z? (added below),
             config:{key:value} a few resolved settings that matter for the compare view, trigger } */
  function E(o) { return Object.assign({ type: 'print', orcaVersion: orca, trigger: 'upload', photos: 0, config: {} }, o); }
  var baseCfg = { layer_height: 0.2, wall_loops: 2, sparse_infill_density: '15%', sparse_infill_pattern: 'grid', outer_wall_speed: 200, inner_wall_speed: 300, nozzle_temperature: 220, hot_plate_temp: 60, retraction_length: 0.8, seam_position: 'aligned', enable_support: 0, brim_type: 'auto_brim', fan_max_speed: 100, filament_flow_ratio: 0.98 };
  function cfg(over) { return Object.assign({}, baseCfg, over || {}); }

  var journal = [
    E({ id: 'j-001', partId: 'p-spiral-vase', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-09-02T18:10:00', finishedAt: '2026-09-02T21:52:00', preset: P_U1, filament: F_PLA, toolhead: 0, est_time_s: 12840, actual_time_s: 13320, grams: 38.2, state: 'complete', outcome: 'pass', notes: 'Vase mode, 0.6 mm wall. Lovely finish.', photos: 2, config: cfg({ spiral_mode: 1, wall_loops: 1, line_width: 0.6, sparse_infill_density: '0%' }) }),
    E({ id: 'j-002', partId: 'p-pipe-bracket', versionNo: 2, printerId: 'pr-u1', createdAt: '2026-09-04T19:00:00', finishedAt: '2026-09-04T21:03:00', preset: P_U1_STRONG, filament: F_PLA, toolhead: 0, est_time_s: 6900, actual_time_s: 7380, grams: 21.4, state: 'complete', outcome: 'pass', notes: 'Holds the conduit fine. Slight elephant foot.', photos: 1, config: cfg({ wall_loops: 4, sparse_infill_density: '40%', sparse_infill_pattern: 'gyroid', elefant_foot_compensation: 0.15 }) }),
    E({ id: 'j-003', partId: 'p-gf-bin-2x2', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-09-06T08:20:00', finishedAt: '2026-09-06T12:41:00', preset: P_U1, filament: F_PLA, toolhead: 1, est_time_s: 15000, actual_time_s: 15660, grams: 54.7, state: 'complete', outcome: 'pass', notes: '', photos: 1, config: cfg() }),
    E({ id: 'j-004', partId: 'p-gf-bin-1x3', versionNo: 2, printerId: 'pr-u1', createdAt: '2026-09-06T13:00:00', finishedAt: '2026-09-06T16:12:00', preset: P_U1, filament: F_PLA, toolhead: 1, est_time_s: 10800, actual_time_s: 11520, grams: 41.0, state: 'complete', outcome: 'pass', notes: 'Label lip bridged cleanly.', config: cfg() }),
    E({ id: 'j-005', partId: 'p-u1-fan-duct', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-09-08T20:30:00', finishedAt: '2026-09-08T21:49:00', preset: P_U1_FINE, filament: F_PETG, toolhead: 2, est_time_s: 4200, actual_time_s: 4740, grams: 9.8, state: 'complete', outcome: 'fail', notes: 'Heavy stringing inside the duct, outlet blocked.', photos: 2, config: cfg({ layer_height: 0.16, nozzle_temperature: 250, hot_plate_temp: 80, retraction_length: 0.8, fan_max_speed: 50, outer_wall_speed: 150, filament_flow_ratio: 0.95 }) }),
    E({ id: 'j-006', partId: 'p-u1-fan-duct', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-09-09T19:15:00', finishedAt: '2026-09-09T20:38:00', preset: P_U1_FINE, filament: F_PETG, toolhead: 2, est_time_s: 4260, actual_time_s: 4980, grams: 9.9, state: 'complete', outcome: 'partial', notes: 'Retraction 1.2 mm, 240 °C. Much less stringing; the outlet lip still sagged.', photos: 1, config: cfg({ layer_height: 0.16, nozzle_temperature: 240, hot_plate_temp: 80, retraction_length: 1.2, fan_max_speed: 60, outer_wall_speed: 120, filament_flow_ratio: 0.95 }) }),
    E({ id: 'j-007', partId: 'p-hex-spacer', versionNo: 1, printerId: 'pr-mk4', createdAt: '2026-09-10T09:00:00', finishedAt: '2026-09-10T10:02:00', preset: P_MK4, filament: F_PRUSA, toolhead: 0, est_time_s: 3480, actual_time_s: 3720, grams: 11.3, state: 'complete', outcome: 'pass', notes: '', config: cfg({ wall_loops: 3, sparse_infill_density: '30%' }) }),
    E({ id: 'j-008', partId: 'p-planetary', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-09-12T20:00:00', finishedAt: '2026-09-12T23:14:00', preset: P_U1_FINE, filament: F_PLA, toolhead: 0, est_time_s: 10920, actual_time_s: 11640, grams: 33.1, state: 'complete', outcome: 'fail', notes: 'Planets fused to the ring gear. Clearance too small, or over-extrusion.', photos: 3, config: cfg({ layer_height: 0.16, wall_loops: 3, sparse_infill_density: '25%', filament_flow_ratio: 1.0, outer_wall_speed: 150, xy_hole_compensation: 0 }) }),
    E({ id: 'j-009', partId: 'p-lens-cap', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-09-14T10:30:00', finishedAt: '2026-09-14T12:10:00', preset: P_U1, filament: F_TPU, toolhead: 3, est_time_s: 5400, actual_time_s: 6000, grams: 14.6, state: 'complete', outcome: 'pass', notes: 'TPU at 30 mm/s. Pinch tabs are a bit stiff.', config: cfg({ nozzle_temperature: 225, outer_wall_speed: 30, inner_wall_speed: 40, retraction_length: 2.5, fan_max_speed: 60 }) }),
    E({ id: 'j-010', partId: 'p-u1-fan-duct', versionNo: 2, printerId: 'pr-u1', createdAt: '2026-09-20T21:00:00', finishedAt: '2026-09-20T22:21:00', preset: P_U1_FINE, filament: F_PETG, toolhead: 2, est_time_s: 4320, actual_time_s: 4860, grams: 10.1, state: 'complete', outcome: 'pass', notes: 'Clean. Keep these settings for PETG small parts.', photos: 2, config: cfg({ layer_height: 0.16, nozzle_temperature: 240, hot_plate_temp: 80, retraction_length: 1.2, fan_max_speed: 60, outer_wall_speed: 120, filament_flow_ratio: 0.95, seam_position: 'back' }) }),
    E({ id: 'j-011', partId: 'p-phone-stand', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-09-28T13:00:00', finishedAt: '2026-09-28T15:58:00', preset: P_U1_DRAFT, filament: F_PLA, toolhead: 1, est_time_s: 9600, actual_time_s: 10680, grams: 46.0, state: 'complete', outcome: 'pass', notes: 'Draft layers visible on the slope. Fine for a gift? Reprint at 0.2.', config: cfg({ layer_height: 0.28, outer_wall_speed: 220 }) }),
    E({ id: 'j-012', partId: 'p-gf-bin-1x3', versionNo: 2, printerId: 'pr-u1', createdAt: '2026-09-30T14:00:00', finishedAt: '2026-09-30T17:10:00', preset: P_U1, filament: F_PLA, toolhead: 3, est_time_s: 10800, actual_time_s: 11400, grams: 41.2, state: 'complete', outcome: 'pass', notes: '', config: cfg() }),
    E({ id: 'j-013', partId: 'p-spool-holder', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-02T15:00:00', finishedAt: '2026-10-02T18:00:00', preset: P_U1_STRONG, filament: F_PETG, toolhead: 2, est_time_s: 9900, actual_time_s: 10800, grams: 39.5, state: 'complete', outcome: 'pass', notes: 'Holds a 1 kg spool with no visible flex.', photos: 1, config: cfg({ wall_loops: 4, sparse_infill_density: '40%', sparse_infill_pattern: 'gyroid', nozzle_temperature: 240, hot_plate_temp: 80, retraction_length: 1.2 }) }),
    E({ id: 'j-014', partId: 'p-spiral-vase', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-05T10:30:00', finishedAt: '2026-10-05T12:05:00', preset: P_U1, filament: F_PLA, toolhead: 1, est_time_s: 12840, actual_time_s: 5700, grams: 16.0, state: 'cancelled', outcome: 'cancelled', notes: 'Stopped: wrong colour loaded on T1.', config: cfg({ spiral_mode: 1, wall_loops: 1, line_width: 0.6, sparse_infill_density: '0%' }) }),
    E({ id: 'j-015', partId: 'p-drawer-handle', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-08T17:00:00', finishedAt: '2026-10-08T20:15:00', preset: P_U1, filament: F_PLA, toolhead: 3, est_time_s: 10200, actual_time_s: 11700, grams: 35.8, state: 'complete', outcome: 'pass', notes: 'Printed 4 handles. Fit the drawers.', photos: 1, config: cfg({ wall_loops: 3, sparse_infill_density: '20%' }) }),
    E({ id: 'j-016', partId: 'p-cable-chain', versionNo: 1, printerId: 'pr-voron', createdAt: '2026-10-09T13:00:00', finishedAt: '2026-10-09T18:30:00', preset: P_VORON, filament: F_ASA, toolhead: 0, est_time_s: 18600, actual_time_s: 19800, grams: 62.4, state: 'complete', outcome: 'partial', notes: '24 links; 3 at the back corner warped off the bed.', photos: 2, config: cfg({ nozzle_temperature: 260, hot_plate_temp: 105, fan_max_speed: 20, brim_type: 'no_brim', retraction_length: 0.5 }) }),
    E({ id: 'j-017', partId: 'p-hex-spacer', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-10T06:30:00', finishedAt: '2026-10-10T07:45:00', preset: P_U1, filament: F_PLA, toolhead: 0, est_time_s: 4080, actual_time_s: 4500, grams: 11.1, state: 'complete', outcome: 'pass', notes: '', config: cfg({ wall_loops: 3, sparse_infill_density: '30%' }) }),
    E({ id: 'j-018', partId: 'p-filament-clip', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-11T20:00:00', finishedAt: '2026-10-11T21:00:00', preset: P_U1, filament: F_PLA, toolhead: 1, est_time_s: 3300, actual_time_s: 3600, grams: 7.6, state: 'complete', outcome: 'pass', notes: '8 clips.', config: cfg() }),
    E({ id: 'j-019', partId: 'p-cam-mount', versionNo: 2, printerId: 'pr-u1', createdAt: '2026-10-12T09:00:00', finishedAt: '2026-10-12T12:30:00', preset: P_U1_STRONG, filament: F_PETG, toolhead: 2, est_time_s: 11400, actual_time_s: 12600, grams: 31.7, state: 'complete', outcome: 'pass', notes: 'Solid. Heat-set insert went in cleanly.', photos: 1, config: cfg({ wall_loops: 5, sparse_infill_density: '60%', sparse_infill_pattern: 'gyroid', nozzle_temperature: 240, hot_plate_temp: 80, retraction_length: 1.2 }) }),
    E({ id: 'j-020', partId: 'p-coaster', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-15T16:00:00', finishedAt: '2026-10-15T19:40:00', preset: P_U1, filament: F_PLA, toolhead: 0, toolheads: [0, 1], est_time_s: 11700, actual_time_s: 13200, grams: 48.9, state: 'complete', outcome: 'pass', notes: 'Two colours (T0 + T1). Prime tower used 6.1 g.', photos: 2, config: cfg({ enable_prime_tower: 1, prime_tower_width: 35, flush_into_infill: 1 }) }),
    E({ id: 'j-021', partId: 'p-gf-screw-bin', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-17T09:00:00', finishedAt: '2026-10-17T13:25:00', preset: P_U1, filament: F_PLA, toolhead: 3, est_time_s: 15300, actual_time_s: 15900, grams: 52.3, state: 'complete', outcome: 'pass', notes: '', config: cfg() }),
    E({ id: 'j-022', partId: 'p-gf-bin-2x2', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-18T03:45:00', finishedAt: '2026-10-18T08:15:00', preset: P_U1, filament: F_PLA, toolhead: 0, est_time_s: 15000, actual_time_s: 16200, grams: 54.5, state: 'complete', outcome: 'pass', notes: 'Second one for the drawer.', config: cfg() }),
    E({ id: 'j-023', partId: 'p-pi-enclosure', versionNo: 2, printerId: 'pr-u1', createdAt: '2026-10-19T04:00:00', finishedAt: '2026-10-19T09:10:00', preset: P_U1, filament: F_PETG, toolhead: 2, toolheads: [2, 1], est_time_s: 17100, actual_time_s: 18600, grams: 58.0, state: 'complete', outcome: 'fail', notes: 'Lid warped at one corner and the snap tabs are brittle. PETG too cold?', photos: 2, config: cfg({ nozzle_temperature: 235, hot_plate_temp: 70, fan_max_speed: 80, retraction_length: 1.2, filament_flow_ratio: 0.95, brim_type: 'no_brim' }) }),
    E({ id: 'j-024', type: 'slice', partId: 'p-pipe-bracket', versionNo: 3, printerId: 'pr-u1', createdAt: '2026-10-20T19:45:00', preset: P_U1_STRONG, filament: F_PLA, toolhead: 0, est_time_s: 7140, grams: 22.0, state: 'sliced', outcome: null, notes: '', trigger: 'slice', config: cfg({ wall_loops: 4, sparse_infill_density: '40%', sparse_infill_pattern: 'gyroid', elefant_foot_compensation: 0.15 }) }),
    E({ id: 'j-025', partId: 'p-u1-fan-duct', versionNo: 3, printerId: 'pr-u1', createdAt: '2026-10-21T23:20:00', finishedAt: '2026-10-22T00:42:00', preset: P_U1_FINE, filament: F_PETG, toolhead: 2, est_time_s: 4380, actual_time_s: 4920, grams: 10.3, state: 'complete', outcome: 'pass', notes: 'Mount tab fits T1.', photos: 1, config: cfg({ layer_height: 0.16, nozzle_temperature: 240, hot_plate_temp: 80, retraction_length: 1.2, fan_max_speed: 60, outer_wall_speed: 120, filament_flow_ratio: 0.95, seam_position: 'back' }) }),
    E({ id: 'j-026', partId: 'p-planetary', versionNo: 2, printerId: 'pr-u1', createdAt: '2026-10-22T20:10:00', finishedAt: '2026-10-22T23:30:00', preset: P_U1_FINE, filament: F_PLA, toolhead: 1, est_time_s: 11040, actual_time_s: 12000, grams: 33.4, state: 'complete', outcome: null, notes: '', photos: 0, config: cfg({ layer_height: 0.16, wall_loops: 3, sparse_infill_density: '25%', filament_flow_ratio: 0.97, outer_wall_speed: 120, xy_hole_compensation: 0.05 }) }),
    E({ id: 'j-027', partId: 'p-pipe-bracket', versionNo: 3, printerId: 'pr-u1', createdAt: '2026-10-23T19:30:00', finishedAt: '2026-10-23T21:40:00', preset: P_U1_STRONG, filament: F_PLA, toolhead: 0, est_time_s: 7140, actual_time_s: 7800, grams: 22.1, state: 'complete', outcome: null, notes: '', photos: 1, config: cfg({ wall_loops: 4, sparse_infill_density: '40%', sparse_infill_pattern: 'gyroid', elefant_foot_compensation: 0.15 }) }),
    E({ id: 'j-028', type: 'slice', partId: 'p-cable-clip', versionNo: 2, printerId: 'pr-u1', createdAt: '2026-10-24T22:20:00', preset: P_U1, filament: F_PLA, toolhead: 3, est_time_s: 1560, grams: 3.1, state: 'sliced', outcome: null, notes: '', trigger: 'slice', config: cfg({ wall_loops: 3 }) }),
    E({ id: 'j-029', type: 'slice', partId: 'p-gf-screw-bin', versionNo: 1, printerId: 'pr-u1', createdAt: '2026-10-24T22:40:00', preset: P_U1, filament: F_PLA, toolhead: 3, est_time_s: 15300, grams: 52.3, state: 'sliced', outcome: null, notes: '', trigger: 'export', config: cfg() }),
    E({ id: 'j-030', partId: 'p-cable-chain', versionNo: 1, printerId: 'pr-voron', createdAt: '2026-10-25T07:26:00', preset: P_VORON, filament: F_ASA, toolhead: 0, est_time_s: 12000, grams: 62.4, state: 'printing', outcome: null, notes: 'Retry with 5 mm brim and chamber pre-heated to 48 °C.', config: cfg({ nozzle_temperature: 260, hot_plate_temp: 105, fan_max_speed: 20, brim_type: 'outer_only', brim_width: 5, retraction_length: 0.5 }) })
  ];

  /* defect codes the user can tag on a fail/partial (R2 §4 taxonomy); labels shown in chips */
  var defectTypes = [
    { code: 'stringing', label: 'stringing' }, { code: 'warping', label: 'warping / lifting' }, { code: 'layer_shift', label: 'layer shift' },
    { code: 'under_extrusion', label: 'under-extrusion' }, { code: 'adhesion', label: 'poor bed adhesion' }, { code: 'blobs', label: 'blobs / zits' },
    { code: 'overhangs', label: 'rough overhangs' }, { code: 'fit', label: 'dimensional fit' }, { code: 'other', label: 'other' }
  ];
  /* facts orca2d records per entry beyond the slice itself:
     gcodeCached  the G-code blob is still in the cache (drives Orca2.printAgain: Send sheet vs Prepare)
     defects[]    codes from defectTypes the user tagged
     stop_layer / stop_z  where a cancelled or errored print ended, as the printer reported it */
  var UNCACHED = ['j-001', 'j-003', 'j-004', 'j-005', 'j-006', 'j-007', 'j-008', 'j-009', 'j-011', 'j-014'];
  var ENTRY_FACTS = {
    'j-005': { defects: ['stringing'] }, 'j-006': { defects: ['overhangs'] }, 'j-008': { defects: ['fit'] },
    'j-014': { stop_layer: 118, stop_z: 23.6 }, 'j-016': { defects: ['warping'] }, 'j-023': { defects: ['warping', 'other'] }
  };
  journal.forEach(function (e) { Object.assign(e, { gcodeCached: UNCACHED.indexOf(e.id) < 0, defects: [] }, ENTRY_FACTS[e.id] || {}); });

  /* ---------------------------------------------------------------- settings (real Orca keys) */
  /* {key, label, page, group, type, unit, default, explain, goals:[stronger|faster|smoother|less_stringing]} */
  var settings = [
    { key: 'layer_height', label: 'Layer height', page: 'Quality', group: 'Layer height', type: 'float', unit: 'mm', default: 0.2, explain: 'How thick each printed layer is. Thinner layers look smoother and take longer; 0.2 mm is the everyday compromise for a 0.4 mm nozzle.', goals: ['smoother', 'faster'] },
    { key: 'initial_layer_print_height', label: 'Initial layer height', page: 'Quality', group: 'Layer height', type: 'float', unit: 'mm', default: 0.2, explain: 'Thickness of the very first layer. A slightly thicker first layer forgives an uneven bed.' },
    { key: 'line_width', label: 'Default line width', page: 'Quality', group: 'Line width', type: 'float', unit: 'mm', default: 0.42, explain: 'How wide each extruded line is. Usually a touch wider than the nozzle.' },
    { key: 'wall_loops', label: 'Wall loops', page: 'Strength', group: 'Walls', type: 'int', unit: '', default: 2, explain: 'How many perimeter walls each layer gets. More walls make a part far stronger than more infill does.', goals: ['stronger'] },
    { key: 'top_shell_layers', label: 'Top shell layers', page: 'Strength', group: 'Top/bottom shells', type: 'int', unit: '', default: 5, explain: 'Solid layers on top of the part. Too few and you see the infill pattern through the top.', goals: ['smoother', 'stronger'] },
    { key: 'bottom_shell_layers', label: 'Bottom shell layers', page: 'Strength', group: 'Top/bottom shells', type: 'int', unit: '', default: 3, explain: 'Solid layers at the bottom of the part.', goals: ['stronger'] },
    { key: 'seam_position', label: 'Seam position', page: 'Quality', group: 'Seam', type: 'enum', unit: '', default: 'aligned', options: ['nearest', 'aligned', 'back', 'random'], explain: 'Where each layer starts and ends. "Aligned" puts the seam in one tidy line; "random" hides it as scattered dots.', goals: ['smoother'] },
    { key: 'ironing_type', label: 'Ironing', page: 'Quality', group: 'Ironing', type: 'enum', unit: '', default: 'no ironing', options: ['no ironing', 'top', 'topmost', 'solid'], explain: 'Passes the hot nozzle over flat top surfaces with a trickle of plastic to smooth them. Slow, but very flat tops.', goals: ['smoother'] },
    { key: 'wall_generator', label: 'Wall generator', page: 'Quality', group: 'Walls and surfaces', type: 'enum', unit: '', default: 'arachne', options: ['classic', 'arachne'], explain: 'Arachne varies line width to fill thin features without gaps. Classic uses fixed widths.' },
    { key: 'elefant_foot_compensation', label: 'Elephant foot compensation', page: 'Quality', group: 'Precision', type: 'float', unit: 'mm', default: 0.15, explain: 'Shrinks the first layer slightly inward so the squished base does not bulge out past the walls.' },
    { key: 'xy_hole_compensation', label: 'X-Y hole compensation', page: 'Quality', group: 'Precision', type: 'float', unit: 'mm', default: 0, explain: 'Enlarges holes by this much. Printed holes always come out a little small.' },
    { key: 'only_one_wall_top', label: 'Only one wall on top surfaces', page: 'Quality', group: 'Walls and surfaces', type: 'bool', unit: '', default: 0, explain: 'Prints a single wall on top layers so the ironing or top infill reaches the edge, giving a cleaner top.', goals: ['smoother'] },
    { key: 'sparse_infill_density', label: 'Sparse infill density', page: 'Strength', group: 'Infill', type: 'percent', unit: '%', default: '15%', explain: 'How much of the inside is filled. 15 % is plenty for most parts; walls matter more for strength.', goals: ['stronger', 'faster'] },
    { key: 'sparse_infill_pattern', label: 'Sparse infill pattern', page: 'Strength', group: 'Infill', type: 'enum', unit: '', default: 'grid', options: ['grid', 'gyroid', 'cubic', 'honeycomb', 'rectilinear', 'lightning'], explain: 'The shape of the inside lattice. Gyroid is strong in every direction and quiet; grid is fast; lightning only supports the top.', goals: ['stronger', 'faster'] },
    { key: 'infill_wall_overlap', label: 'Infill/wall overlap', page: 'Strength', group: 'Infill', type: 'percent', unit: '%', default: '15%', explain: 'How far the infill pushes into the inner wall so they bond. Too little and the wall separates from the infill.', goals: ['stronger'] },
    { key: 'top_surface_pattern', label: 'Top surface pattern', page: 'Strength', group: 'Top/bottom shells', type: 'enum', unit: '', default: 'monotonic', options: ['monotonic', 'monotonicline', 'rectilinear', 'concentric', 'hilbertcurve'], explain: 'Pattern of the visible top layer. Monotonic lays every line the same direction so the light catches it evenly.', goals: ['smoother'] },
    { key: 'infill_combination', label: 'Infill combination', page: 'Strength', group: 'Infill', type: 'bool', unit: '', default: 0, explain: 'Prints infill every other layer at double thickness to save time.', goals: ['faster'] },
    { key: 'bridge_flow', label: 'Bridge flow ratio', page: 'Strength', group: 'Advanced', type: 'float', unit: '', default: 1, explain: 'How much plastic to push when printing across a gap with nothing underneath. Slightly less than 1 gives tauter bridges.' },
    { key: 'thick_bridges', label: 'Thick bridges', page: 'Strength', group: 'Advanced', type: 'bool', unit: '', default: 0, explain: 'Prints bridges as thick round lines instead of flat ones. Stronger bridges, rougher underside.' },
    { key: 'detect_thin_wall', label: 'Detect thin walls', page: 'Strength', group: 'Walls', type: 'bool', unit: '', default: 0, explain: 'Prints walls thinner than one line width as a single thin line instead of dropping them.' },
    { key: 'outer_wall_speed', label: 'Outer wall speed', page: 'Speed', group: 'Other layers speed', type: 'float', unit: 'mm/s', default: 200, explain: 'Speed of the visible outside wall. Slower here is the cheapest way to a better surface.', goals: ['smoother', 'faster'] },
    { key: 'inner_wall_speed', label: 'Inner wall speed', page: 'Speed', group: 'Other layers speed', type: 'float', unit: 'mm/s', default: 300, explain: 'Speed of the hidden inner walls. Can go much faster than the outer wall.', goals: ['faster'] },
    { key: 'sparse_infill_speed', label: 'Sparse infill speed', page: 'Speed', group: 'Other layers speed', type: 'float', unit: 'mm/s', default: 270, explain: 'Speed for the inside lattice. Nobody sees it, so this is where speed comes from.', goals: ['faster'] },
    { key: 'travel_speed', label: 'Travel speed', page: 'Speed', group: 'Travel speed', type: 'float', unit: 'mm/s', default: 500, explain: 'How fast the head moves when not printing. Faster travel means less time for the nozzle to ooze.', goals: ['faster', 'less_stringing'] },
    { key: 'initial_layer_speed', label: 'Initial layer speed', page: 'Speed', group: 'Initial layer speed', type: 'float', unit: 'mm/s', default: 50, explain: 'Speed of the first layer. Slow first layers stick far better.' },
    { key: 'top_surface_speed', label: 'Top surface speed', page: 'Speed', group: 'Other layers speed', type: 'float', unit: 'mm/s', default: 200, explain: 'Speed of the visible top layer. Slower gives a smoother finish.', goals: ['smoother'] },
    { key: 'bridge_speed', label: 'Bridge speed', page: 'Speed', group: 'Other layers speed', type: 'float', unit: 'mm/s', default: 50, explain: 'Speed when printing over empty space. Slow lets the plastic cool before it sags.' },
    { key: 'default_acceleration', label: 'Normal printing acceleration', page: 'Speed', group: 'Acceleration', type: 'float', unit: 'mm/s²', default: 10000, explain: 'How hard the printer accelerates between moves. Lower reduces ringing on walls.', goals: ['smoother', 'faster'] },
    { key: 'outer_wall_acceleration', label: 'Outer wall acceleration', page: 'Speed', group: 'Acceleration', type: 'float', unit: 'mm/s²', default: 5000, explain: 'Acceleration for the outside wall only. Lower it to remove ghosting around corners.', goals: ['smoother'] },
    { key: 'enable_support', label: 'Enable support', page: 'Support', group: 'Support', type: 'bool', unit: '', default: 0, explain: 'Adds removable scaffolding under overhangs that would otherwise droop.' },
    { key: 'support_type', label: 'Support type', page: 'Support', group: 'Support', type: 'enum', unit: '', default: 'tree(auto)', options: ['normal(auto)', 'tree(auto)', 'normal(manual)', 'tree(manual)'], explain: 'Tree supports branch up to touch only what needs it and are easier to remove. Normal supports are blocks.' },
    { key: 'support_threshold_angle', label: 'Threshold angle', page: 'Support', group: 'Support', type: 'int', unit: '°', default: 30, explain: 'Overhangs steeper than this get support. 30 ° means anything leaning more than 30 ° from vertical.' },
    { key: 'support_top_z_distance', label: 'Top Z distance', page: 'Support', group: 'Support', type: 'float', unit: 'mm', default: 0.2, explain: 'Gap between the support and the part above it. Bigger pops off easier, smaller gives a cleaner underside.' },
    { key: 'support_interface_spacing', label: 'Top interface spacing', page: 'Support', group: 'Support', type: 'float', unit: 'mm', default: 0.5, explain: 'Spacing of the dense support layer that touches the part. 0 makes it solid.' },
    { key: 'tree_support_branch_angle', label: 'Tree support branch angle', page: 'Support', group: 'Support', type: 'float', unit: '°', default: 45, explain: 'How far tree branches may lean as they grow. Steeper reaches further but is less stable.' },
    { key: 'support_on_build_plate_only', label: 'On build plate only', page: 'Support', group: 'Support', type: 'bool', unit: '', default: 0, explain: 'Only grow support from the bed, never from the part itself.' },
    { key: 'raft_layers', label: 'Raft layers', page: 'Support', group: 'Raft', type: 'int', unit: '', default: 0, explain: 'Prints the part on a thick disposable base. Helps with warping on bad beds; rarely needed on the U1.' },
    { key: 'brim_type', label: 'Brim type', page: 'Others', group: 'Skirt and brim', type: 'enum', unit: '', default: 'auto_brim', options: ['auto_brim', 'outer_only', 'inner_only', 'outer_and_inner', 'no_brim'], explain: 'A flat ring around the first layer to hold the part down. Auto adds one only where the part needs it.' },
    { key: 'brim_width', label: 'Brim width', page: 'Others', group: 'Skirt and brim', type: 'float', unit: 'mm', default: 5, explain: 'How wide the brim is. Wider holds better and takes longer to peel.' },
    { key: 'skirt_loops', label: 'Skirt loops', page: 'Others', group: 'Skirt and brim', type: 'int', unit: '', default: 1, explain: 'A loop around the part that primes the nozzle before it starts printing.' },
    { key: 'enable_prime_tower', label: 'Enable prime tower', page: 'Others', group: 'Prime tower', type: 'bool', unit: '', default: 0, explain: 'A sacrificial tower where the nozzle purges old colour after each toolhead change.' },
    { key: 'prime_tower_width', label: 'Prime tower width', page: 'Others', group: 'Prime tower', type: 'float', unit: 'mm', default: 35, explain: 'Footprint of the prime tower. Bigger is sturdier and wastes more.' },
    { key: 'flush_into_infill', label: 'Flush into objects\' infill', page: 'Others', group: 'Flush options', type: 'bool', unit: '', default: 0, explain: 'Purges old colour into the hidden infill instead of the tower, saving filament.' },
    { key: 'spiral_mode', label: 'Spiral vase', page: 'Others', group: 'Special mode', type: 'bool', unit: '', default: 0, explain: 'Prints the outer wall as one continuous spiral with no seam and no infill. Hollow single-wall objects only.' },
    { key: 'timelapse_type', label: 'Timelapse', page: 'Others', group: 'G-code output', type: 'enum', unit: '', default: '0', options: ['0', '1'], explain: 'Adds a camera trigger each layer. "Smooth" parks the head so the part is clear in every frame.' },
    { key: 'nozzle_temperature', label: 'Nozzle temperature', page: 'Filament', group: 'Temperature', type: 'int', unit: '°C', default: 220, explain: 'How hot the plastic is melted. Hotter bonds layers better and strings more; colder is crisper and weaker.', goals: ['stronger', 'less_stringing'] },
    { key: 'nozzle_temperature_initial_layer', label: 'Nozzle temperature, first layer', page: 'Filament', group: 'Temperature', type: 'int', unit: '°C', default: 220, explain: 'A few degrees hotter on the first layer helps it stick.' },
    { key: 'hot_plate_temp', label: 'Bed temperature', page: 'Filament', group: 'Temperature', type: 'int', unit: '°C', default: 60, explain: 'Bed heat keeps the base soft enough to stay stuck. Too hot and the bottom edge flares out.' },
    { key: 'fan_min_speed', label: 'Fan speed, minimum', page: 'Filament', group: 'Cooling', type: 'percent', unit: '%', default: 60, explain: 'Lowest part-cooling fan speed once past the first layers.' },
    { key: 'fan_max_speed', label: 'Fan speed, maximum', page: 'Filament', group: 'Cooling', type: 'percent', unit: '%', default: 100, explain: 'Part-cooling fan at full tilt for short layers. More cooling freezes strings and overhangs; too much weakens layer bonds.', goals: ['less_stringing', 'smoother'] },
    { key: 'overhang_fan_speed', label: 'Fan speed for overhangs', page: 'Filament', group: 'Cooling', type: 'percent', unit: '%', default: 100, explain: 'Fan speed used only where the part leans out over nothing.' },
    { key: 'slow_down_for_layer_cooling', label: 'Slow down for layer cooling', page: 'Filament', group: 'Cooling', type: 'bool', unit: '', default: 1, explain: 'Lets a tiny layer cool before the next one lands by slowing the print down.' },
    { key: 'filament_flow_ratio', label: 'Flow ratio', page: 'Filament', group: 'Filament', type: 'float', unit: '', default: 0.98, explain: 'Scales how much plastic comes out. Too high makes blobby surfaces and fused moving parts; too low leaves gaps.', goals: ['smoother'] },
    { key: 'pressure_advance', label: 'Pressure advance', page: 'Filament', group: 'Filament', type: 'float', unit: '', default: 0.03, explain: 'Compensates for the squish of melted plastic so corners are sharp instead of bulged.', goals: ['smoother'] },
    { key: 'filament_max_volumetric_speed', label: 'Max volumetric speed', page: 'Filament', group: 'Filament', type: 'float', unit: 'mm³/s', default: 18, explain: 'The most plastic per second this filament can melt cleanly. Orca slows any move that would exceed it.', goals: ['faster'] },
    { key: 'retraction_length', label: 'Retraction length', page: 'Printer', group: 'Retraction', type: 'float', unit: 'mm', default: 0.8, explain: 'How far filament is pulled back before a travel move so it does not ooze. Too much and the nozzle starves on return.', goals: ['less_stringing'] },
    { key: 'retraction_speed', label: 'Retraction speed', page: 'Printer', group: 'Retraction', type: 'float', unit: 'mm/s', default: 30, explain: 'How fast the retraction happens.', goals: ['less_stringing'] },
    { key: 'z_hop', label: 'Z hop when retracting', page: 'Printer', group: 'Retraction', type: 'float', unit: 'mm', default: 0.4, explain: 'Lifts the nozzle on travel so it does not drag across the print.', goals: ['less_stringing'] },
    { key: 'wipe', label: 'Wipe while retracting', page: 'Printer', group: 'Retraction', type: 'bool', unit: '', default: 1, explain: 'Drags the nozzle back along the last line while retracting to leave the blob behind.', goals: ['less_stringing'] }
  ];

  /* tier: which of Simple / Advanced / Expert first shows the row (search always finds all keys).
     provenance: which layer owns the value in the open project (system › user › project › object), sample values */
  var TIER = {
    simple: ['layer_height', 'wall_loops', 'top_shell_layers', 'bottom_shell_layers', 'seam_position', 'ironing_type', 'sparse_infill_density', 'sparse_infill_pattern',
      'enable_support', 'support_type', 'brim_type', 'spiral_mode', 'enable_prime_tower', 'nozzle_temperature', 'hot_plate_temp', 'fan_max_speed'],
    expert: ['wall_generator', 'infill_wall_overlap', 'bridge_flow', 'thick_bridges', 'default_acceleration', 'outer_wall_acceleration', 'support_interface_spacing',
      'tree_support_branch_angle', 'prime_tower_width', 'flush_into_infill', 'timelapse_type', 'pressure_advance', 'filament_max_volumetric_speed', 'retraction_speed']
  };
  var PROVENANCE = { wall_loops: 'project', sparse_infill_density: 'project', sparse_infill_pattern: 'project', elefant_foot_compensation: 'user', nozzle_temperature: 'user', retraction_length: 'user', brim_type: 'object' };
  settings.forEach(function (s) {
    s.tier = TIER.simple.indexOf(s.key) >= 0 ? 'simple' : TIER.expert.indexOf(s.key) >= 0 ? 'expert' : 'advanced';
    s.provenance = PROVENANCE[s.key] || 'system';
  });

  var goals = [
    { id: 'stronger', label: 'Stronger', icon: 'zap', blurb: 'More walls, denser gyroid infill, hotter nozzle. Slower.' },
    { id: 'faster', label: 'Faster', icon: 'gauge', blurb: 'Taller layers, sparser infill, faster inner walls. Rougher.' },
    { id: 'smoother', label: 'Smoother surfaces', icon: 'wand', blurb: 'Slower outer wall, lower acceleration, monotonic top, tidy seam.' },
    { id: 'less_stringing', label: 'Less stringing', icon: 'scissors', blurb: 'Longer retraction, cooler nozzle, faster travel, more fan.' }
  ];

  /* Library "Recent" rail: parts only, last printed or last added (BP review §3.1) */
  var recentParts = [
    { partId: 'p-cable-chain', why: 'printed', at: '2026-10-25T07:26:00' },
    { partId: 'p-cable-clip', why: 'added', at: '2026-10-24T22:05:00' },
    { partId: 'p-pipe-bracket', why: 'printed', at: '2026-10-23T19:30:00' },
    { partId: 'p-planetary', why: 'printed', at: '2026-10-22T20:10:00' },
    { partId: 'p-u1-fan-duct', why: 'printed', at: '2026-10-21T23:20:00' },
    { partId: 'p-pi-enclosure', why: 'printed', at: '2026-10-19T04:00:00' }
  ];

  /* watched folders, indexed in place (state: idle | scanning) */
  var watchFolders = [
    { path: '~/Orca2/Library', state: 'idle', files: 24, missing: 0, lastScan: '2026-10-25T09:14:00' },
    { path: '~/Documents/CAD/Workshop', state: 'scanning', done: 112, total: 340, missing: 0, lastScan: '2026-10-25T09:28:00' },
    { path: '~/Downloads', state: 'idle', files: 41, missing: 3, lastScan: '2026-10-25T09:14:00' }
  ];
  /* duplicate candidates from the hash / geometry scan; nothing is deleted without confirmation */
  var duplicates = [
    { a: 'p-gf-bin-2x2', bFile: '~/Downloads/gf_bin_2x2x6 (1).3mf', reason: 'identical file (same hash)' },
    { a: 'p-hook', b: 'p-spool-holder', reason: 'same mesh, different names' },
    { a: 'p-cable-clip', b: 'p-filament-clip', reason: 'same bounding box and topology' }
  ];

  /* tool permissions Claude may use (Settings → AI). printer.send is never offered. */
  var aiTools = [
    { group: 'CAD · Design tab socket', tools: [
      { name: 'cad.set_variable', d: 'Create or change a named dimension', on: true },
      { name: 'cad.sketch_*', d: 'Sketch rectangles, circles, arcs on a plane', on: true },
      { name: 'cad.extrude / fillet / chamfer', d: 'Build and finish bodies', on: true },
      { name: 'cad.hole_standard', d: 'ISO clearance and countersunk holes', on: true },
      { name: 'cad.mass_properties', d: 'Volume, bbox and centre of mass', on: true },
      { name: 'cad.commit_to_plate', d: 'Hand the body to Prepare', on: true }
    ] },
    { group: 'Orca v2', tools: [
      { name: 'library.search', d: 'Find parts and versions in your library', on: true },
      { name: 'journal.compare', d: 'Read past prints and their settings', on: true },
      { name: 'settings.explain', d: 'Explain any slicer setting in plain words', on: true },
      { name: 'slicer.slice', d: 'Slice with a named preset', on: true }
    ] }
  ];

  /* DEPRECATED: the old "continue where you left off" strip (journal/studio items). Use recentParts. */
  var recent = [
    { kind: 'print', entryId: 'j-030', label: 'Cable chain link ×24 printing on Voron', at: '2026-10-25T07:26:00' },
    { kind: 'slice', entryId: 'j-029', label: 'Gridfinity screw bin exported', at: '2026-10-24T22:40:00' },
    { kind: 'studio', partId: 'p-cable-clip', label: 'Studio: Cable clip 8 mm v2 (Claude)', at: '2026-10-24T22:05:00' },
    { kind: 'print', entryId: 'j-027', label: '25 mm pipe wall bracket v3 finished', at: '2026-10-23T21:40:00' },
    { kind: 'prepare', partId: 'p-u1-fan-duct', label: 'Prepare: U1 toolhead fan duct v3', at: '2026-10-21T23:05:00' }
  ];

  Orca2.data = {
    meta: meta, collections: collections, colors: C, parts: parts, printers: printers, activePrinterId: 'pr-u1',
    journal: journal, settings: settings, goals: goals, recent: recent, recentParts: recentParts,
    defectTypes: defectTypes, watchFolders: watchFolders, duplicates: duplicates, aiTools: aiTools,
    presets: { print: [P_U1, P_U1_FINE, P_U1_STRONG, P_U1_DRAFT, P_VORON, P_MK4], filament: [F_PLA, F_PETG, F_TPU, F_ASA, F_PRUSA] }
  };
  return Orca2.data;
}
