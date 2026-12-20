/* GENERATED from orca2/mockups/journal.data.js — see data.js. */
/* Orca v2 mockups — Journal / Print detail page data. Load after data.js and shell.js.
   Adds: fuller resolved-config snapshots for the compare view, plain-language impact rules
   for setting changes, photo descriptors + an SVG "photo" renderer, repeat runs of three parts,
   and verdicts (outcome, defect chips, notes) that survive navigation (sessionStorage) so Journal
   and Print detail agree. No star ratings, no photo spot-tagging (owner cut both). */
export function extendJournal(O) {
  'use strict';
  var D = O.data, esc = O.esc;
  var J = {};

  /* ------------------------------------------------------------ taxonomy for the diff */
  /* our grouping for "Why did this come out like this?" — coarser than Orca's pages */
  var AREA = {
    layer_height: 'Quality', initial_layer_print_height: 'Quality', line_width: 'Quality', seam_position: 'Quality', ironing_type: 'Quality',
    wall_generator: 'Quality', elefant_foot_compensation: 'Quality', xy_hole_compensation: 'Quality', only_one_wall_top: 'Quality', top_surface_pattern: 'Quality',
    wall_loops: 'Strength', top_shell_layers: 'Strength', bottom_shell_layers: 'Strength', sparse_infill_density: 'Strength', sparse_infill_pattern: 'Strength',
    infill_wall_overlap: 'Strength', infill_combination: 'Strength', bridge_flow: 'Strength', thick_bridges: 'Strength', detect_thin_wall: 'Strength',
    outer_wall_speed: 'Speed', inner_wall_speed: 'Speed', sparse_infill_speed: 'Speed', travel_speed: 'Speed', initial_layer_speed: 'Speed', top_surface_speed: 'Speed',
    bridge_speed: 'Speed', default_acceleration: 'Speed', outer_wall_acceleration: 'Speed',
    fan_min_speed: 'Cooling', fan_max_speed: 'Cooling', overhang_fan_speed: 'Cooling', slow_down_for_layer_cooling: 'Cooling',
    retraction_length: 'Retraction', retraction_speed: 'Retraction', z_hop: 'Retraction', wipe: 'Retraction',
    nozzle_temperature: 'Temperature', nozzle_temperature_initial_layer: 'Temperature', hot_plate_temp: 'Temperature',
    filament_flow_ratio: 'Flow', pressure_advance: 'Flow', filament_max_volumetric_speed: 'Flow',
    brim_type: 'Adhesion', brim_width: 'Adhesion', skirt_loops: 'Adhesion', raft_layers: 'Adhesion',
    enable_support: 'Support', support_type: 'Support', support_threshold_angle: 'Support', support_top_z_distance: 'Support', support_interface_spacing: 'Support',
    tree_support_branch_angle: 'Support', support_on_build_plate_only: 'Support',
    enable_prime_tower: 'Multi-colour', prime_tower_width: 'Multi-colour', flush_into_infill: 'Multi-colour', spiral_mode: 'Quality', timelapse_type: 'Other'
  };
  J.AREA_ORDER = ['Retraction', 'Temperature', 'Cooling', 'Flow', 'Quality', 'Strength', 'Speed', 'Adhesion', 'Support', 'Multi-colour', 'Other'];
  J.areaOf = function (key) { return AREA[key] || 'Other'; };

  /* defect vocabulary → the setting area a maker should look at first */
  J.DEFECTS = {
    stringing: { label: 'stringing', area: 'Retraction' },
    warping: { label: 'warping', area: 'Adhesion' },
    fused: { label: 'fused moving parts', area: 'Flow' },
    sag: { label: 'overhang sag', area: 'Cooling' },
    elephant: { label: 'elephant foot', area: 'Temperature' },
    crack: { label: 'brittle layers', area: 'Temperature' },
    surface: { label: 'rough surface', area: 'Speed' },
    layers: { label: 'visible layers', area: 'Quality' }
  };

  /* "What went wrong?" tags the maker picks after a Fail/Partial verdict. Each points at a family of
     settings, most suspect first. This is the whole cause model: a lookup table, no inference.
     `effect` names the effect in the impact rules below, so a change that pushes the other way
     (e.g. a longer retraction for stringing) is not called a cause. */
  J.TAGS = {
    stringing: { label: 'stringing', effect: 'stringing', family: ['retraction_length', 'retraction_speed', 'nozzle_temperature', 'travel_speed', 'fan_max_speed', 'wipe'] },
    warping: { label: 'warping / lifting', effect: 'warping', family: ['hot_plate_temp', 'initial_layer_print_height', 'nozzle_temperature_initial_layer', 'brim_type', 'brim_width', 'fan_min_speed', 'fan_max_speed'], note: 'chamber temperature is not in the G-code; check the enclosure' },
    layer_shift: { label: 'layer shift', effect: 'layer shift', family: ['travel_speed', 'default_acceleration', 'outer_wall_acceleration', 'outer_wall_speed', 'inner_wall_speed', 'z_hop'] },
    under_extrusion: { label: 'under-extrusion', effect: 'under-extrusion', family: ['filament_flow_ratio', 'filament_max_volumetric_speed', 'nozzle_temperature', 'outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed', 'line_width'] },
    adhesion: { label: 'poor bed adhesion', effect: 'warping', family: ['hot_plate_temp', 'initial_layer_print_height', 'initial_layer_speed', 'nozzle_temperature_initial_layer', 'brim_type', 'brim_width', 'skirt_loops'] },
    blobs: { label: 'blobs / zits', effect: 'rough surface', family: ['seam_position', 'retraction_length', 'wipe', 'pressure_advance', 'outer_wall_speed', 'nozzle_temperature', 'filament_flow_ratio'] },
    overhangs: { label: 'rough overhangs', effect: 'overhang sag', family: ['fan_max_speed', 'overhang_fan_speed', 'nozzle_temperature', 'bridge_speed', 'bridge_flow', 'enable_support', 'support_threshold_angle', 'outer_wall_speed'] },
    fit: { label: 'dimensional fit', effect: 'fused moving parts', family: ['xy_hole_compensation', 'elefant_foot_compensation', 'filament_flow_ratio', 'line_width', 'wall_generator'] },
    other: { label: 'other', effect: null, family: [] }
  };
  J.TAG_ORDER = D.defectTypes.map(function (d) { return d.code; });
  /* the defect chips the user ticked: entry.defects (codes from data.defectTypes). Nothing is inferred from photos. */
  J.tagsOf = function (e) {
    if (e.outcome !== 'fail' && e.outcome !== 'partial') return [];
    return e.defects || [];
  };
  /* rule-based causes: for each tag, the changed settings in its family that push toward the defect,
     ranked by family order. → [{tag, rows:[diffRow...]}] */
  J.causesFor = function (rows, tags) {
    return tags.map(function (t) {
      var T = J.TAGS[t];
      if (!T) return { tag: t, rows: [] };
      var hit = rows.filter(function (r) {
        if (T.family.indexOf(r.key) < 0) return false;
        return !r.effects.some(function (x) { return x.effect === T.effect && x.dir === 'down'; });
      }).sort(function (a, b) { return T.family.indexOf(a.key) - T.family.indexOf(b.key); });
      return { tag: t, rows: hit };
    });
  };

  /* what the photos of a print show (drives the stylised photo render only; the verdict chips are entry.defects) */
  J.defectsOf = function (e) {
    var out = [];
    J.photosOf(e).forEach(function (p) { if (p.defect !== 'clean' && out.indexOf(p.defect) < 0) out.push(p.defect); });
    return out;
  };

  /* ------------------------------------------------------------ resolved config snapshots */
  /* data.js keeps only the keys that matter per entry; the real CONFIG_BLOCK has them all.
     Snapshot = preset defaults + entry.config + per-entry extras below. */
  var extras = {
    /* the pipe bracket v3 reprint: the Printer preset's retraction had been loosened while chasing
       a different problem, and the Strength preset was bumped hotter/faster in the meantime */
    'j-027': { retraction_length: 0.5, nozzle_temperature: 230, outer_wall_speed: 250, fan_max_speed: 80, seam_position: 'back' },
    'j-024': { retraction_length: 0.5, nozzle_temperature: 230, outer_wall_speed: 250, fan_max_speed: 80, seam_position: 'back' },
    'j-023': { brim_width: 0 },
    'j-016': { brim_width: 0 },
    'j-030': { travel_speed: 400 },
    'j-009': { z_hop: 0, wipe: 0 },
    'j-001': { top_shell_layers: 0, bottom_shell_layers: 3 }, 'j-014': { top_shell_layers: 0, bottom_shell_layers: 3 }
  };
  var defaults = {};
  D.settings.forEach(function (s) { defaults[s.key] = s.default; });
  J.defaults = defaults;
  J.resolved = function (e) {
    return Object.assign({}, defaults, e.config || {}, extras[e.id] || {});
  };
  J.changedFromDefault = function (e) {
    var r = J.resolved(e), n = 0;
    Object.keys(r).forEach(function (k) { if (String(r[k]) !== String(defaults[k])) n++; });
    return n;
  };

  /* ------------------------------------------------------------ formatting values */
  J.fmtVal = function (key, v) {
    var s = O.settingByKey(key);
    if (v == null) return '—';
    if (s && s.type === 'bool') return (v === 1 || v === true || v === '1') ? 'on' : 'off';
    if (s && s.type === 'percent') return String(v).replace('%', '') + ' %';
    if (s && s.unit && s.type !== 'enum') return v + ' ' + s.unit;
    return String(v);
  };
  J.gcodeFile = function (e) {
    var p = O.partById(e.partId), v = p && p.versions.find(function (x) { return x.no === e.versionNo; });
    var base = v ? v.fileName.replace(/\.[^.]+$/, '') : (p ? p.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') : 'part');
    return base + '_PLATE_1.gcode';
  };
  J.layers = function (e) {
    var p = O.partById(e.partId), r = J.resolved(e);
    return p && p.dims ? Math.round(p.dims[2] / (r.layer_height || 0.2)) : null;
  };

  /* ------------------------------------------------------------ impact rules */
  /* each rule: (from, to) → { why, effects:[{effect, dir:'up'|'down', w:1..3}] }.  dir is "more of this effect". */
  function num(v) { return parseFloat(String(v).replace('%', '')); }
  function R(why, effects) { return { why: why, effects: effects }; }
  function E(effect, dir, w) { return { effect: effect, dir: dir, w: w }; }
  var RULES = {
    retraction_length: function (a, b) {
      return num(b) < num(a)
        ? R('Less filament is pulled back before each travel move, so the nozzle keeps oozing on the way across gaps. This is the classic stringing knob.', [E('stringing', 'up', 3)])
        : R('More filament is pulled back before travels, so less ooze is left behind. Past ~2 mm on a direct drive it can starve the start of the next line.', [E('stringing', 'down', 3)]);
    },
    retraction_speed: function (a, b) { return num(b) > num(a) ? R('Faster pull-back snaps the melt off cleaner.', [E('stringing', 'down', 1)]) : R('Slower pull-back leaves more melt in the gap.', [E('stringing', 'up', 1)]); },
    z_hop: function (a, b) { return num(b) < num(a) ? R('The nozzle lifts less on travels, so it is more likely to drag across the top of the part.', [E('rough surface', 'up', 1)]) : R('The nozzle lifts more on travels and is less likely to scar the top surface.', [E('rough surface', 'down', 1)]); },
    wipe: function (a, b) { return b ? R('The nozzle now wipes back along the last line while retracting, leaving the blob behind instead of on the travel.', [E('stringing', 'down', 2)]) : R('No wipe on retract: the blob at the end of each line comes along for the travel.', [E('stringing', 'up', 2)]); },
    nozzle_temperature: function (a, b) {
      var d = num(b) - num(a);
      return d > 0
        ? R('Hotter melt is runnier: layers bond better, but it oozes more on travels and sags more on overhangs. +' + d + ' °C is enough to notice on PLA.', [E('stringing', 'up', 2), E('strength', 'up', 1), E('overhang sag', 'up', 1)])
        : R('Cooler melt is stiffer: crisper details and less ooze, at the cost of weaker layer bonds.', [E('stringing', 'down', 2), E('strength', 'down', 1)]);
    },
    hot_plate_temp: function (a, b) { return num(b) > num(a) ? R('A hotter bed holds the part down better but keeps the first layers soft, so the base flares out.', [E('elephant foot', 'up', 2), E('warping', 'down', 2)]) : R('A cooler bed firms up the first layers sooner; corners are more likely to lift.', [E('warping', 'up', 2), E('elephant foot', 'down', 1)]); },
    fan_max_speed: function (a, b) { return num(b) < num(a) ? R('Less part cooling: strings have more time to form before they freeze and overhangs droop a little more.', [E('stringing', 'up', 1), E('overhang sag', 'up', 2), E('strength', 'up', 1)]) : R('More part cooling freezes strings and overhangs sooner. Very high fan weakens layer bonds slightly.', [E('stringing', 'down', 1), E('overhang sag', 'down', 2)]); },
    fan_min_speed: function (a, b) { return num(b) < num(a) ? R('Less cooling on long layers.', [E('overhang sag', 'up', 1)]) : R('More cooling on long layers.', [E('overhang sag', 'down', 1)]); },
    outer_wall_speed: function (a, b) { return num(b) > num(a) ? R('The visible wall is printed faster, so ringing and small blobs show more. Also finishes sooner.', [E('rough surface', 'up', 2), E('print time', 'down', 1)]) : R('The visible wall is printed slower, the cheapest route to a cleaner surface.', [E('rough surface', 'down', 2), E('print time', 'up', 1)]); },
    inner_wall_speed: function (a, b) { return num(b) > num(a) ? R('Hidden walls go faster. Rarely visible, slightly weaker wall bonding.', [E('print time', 'down', 1)]) : R('Hidden walls go slower.', [E('print time', 'up', 1)]); },
    travel_speed: function (a, b) { return num(b) < num(a) ? R('Slower travels give the nozzle more time to ooze between features.', [E('stringing', 'up', 1)]) : R('Faster travels leave less time to ooze.', [E('stringing', 'down', 1)]); },
    layer_height: function (a, b) { return num(b) > num(a) ? R('Thicker layers print faster and show more as steps on slopes.', [E('visible layers', 'up', 2), E('print time', 'down', 2)]) : R('Thinner layers look smoother and take longer.', [E('visible layers', 'down', 2), E('print time', 'up', 2)]); },
    wall_loops: function (a, b) { return num(b) > num(a) ? R('More perimeters: the single biggest lever for a stronger part, at the cost of time and filament.', [E('strength', 'up', 3), E('print time', 'up', 1)]) : R('Fewer perimeters: lighter and faster, noticeably weaker.', [E('strength', 'down', 3), E('print time', 'down', 1)]); },
    sparse_infill_density: function (a, b) { return num(b) > num(a) ? R('Denser infill adds some stiffness and a lot of time; walls matter more.', [E('strength', 'up', 1), E('print time', 'up', 2)]) : R('Sparser infill saves time and filament; little strength lost if the walls are good.', [E('print time', 'down', 2), E('strength', 'down', 1)]); },
    sparse_infill_pattern: function (a, b) { return R('Changed the inside lattice from ' + a + ' to ' + b + '. ' + (b === 'gyroid' ? 'Gyroid is strong in every direction and quiet.' : b === 'grid' ? 'Grid is fast but crosses itself, which can click and leave blobs.' : b === 'lightning' ? 'Lightning only supports the top surface; very fast, no strength.' : ''), [E('strength', b === 'gyroid' ? 'up' : 'down', 1)]); },
    filament_flow_ratio: function (a, b) { return num(b) > num(a) ? R('More plastic per line. Surfaces get blobbier and small clearances close up, so moving parts can weld together.', [E('fused moving parts', 'up', 3), E('rough surface', 'up', 1)]) : R('Less plastic per line. Clearances open up and surfaces are flatter; too low leaves gaps between lines.', [E('fused moving parts', 'down', 3), E('strength', 'down', 1)]); },
    xy_hole_compensation: function (a, b) { return num(b) > num(a) ? R('Holes and inner clearances are cut ' + (num(b) - num(a)).toFixed(2) + ' mm larger, which frees up print-in-place parts.', [E('fused moving parts', 'down', 2)]) : R('Holes are cut smaller again.', [E('fused moving parts', 'up', 2)]); },
    elefant_foot_compensation: function (a, b) { return num(b) > num(a) ? R('The first layer is shrunk inward more, countering the squished base.', [E('elephant foot', 'down', 2)]) : R('Less first-layer shrink: the squished base shows more.', [E('elephant foot', 'up', 2)]); },
    seam_position: function (a, b) { return R('The layer seam moved from "' + a + '" to "' + b + '". Cosmetic: it changes where the seam line sits, not how the part prints.' + (b === 'back' ? ' "Back" hides it on the side facing away.' : ''), [E('rough surface', 'down', 0)]); },
    brim_type: function (a, b) { return b === 'no_brim' ? R('No brim: nothing extra holds the first layer down, so corners of long flat parts can lift.', [E('warping', 'up', 3)]) : (a === 'no_brim' ? R('A brim now holds the first layer edges down.', [E('warping', 'down', 3)]) : R('Brim placement changed (' + a + ' → ' + b + ').', [E('warping', 'down', 1)])); },
    brim_width: function (a, b) { return num(b) > num(a) ? R('A wider brim grips the bed over more area.', [E('warping', 'down', 2)]) : R('A narrower brim holds less.', [E('warping', 'up', 2)]); },
    enable_support: function (a, b) { return b ? R('Supports added under overhangs.', [E('overhang sag', 'down', 2)]) : R('Supports removed.', [E('overhang sag', 'up', 2)]); },
    top_shell_layers: function (a, b) { return num(b) > num(a) ? R('More solid layers on top hide the infill pattern.', [E('rough surface', 'down', 1)]) : R('Fewer solid top layers; infill may show through.', [E('rough surface', 'up', 1)]); },
    line_width: function (a, b) { return R('Line width ' + a + ' → ' + b + ' mm changes how much each pass covers.', [E('strength', num(b) > num(a) ? 'up' : 'down', 1)]); },
    spiral_mode: function (a, b) { return b ? R('Spiral vase: one continuous wall, no seam, no infill.', []) : R('Spiral vase off.', []); }
  };
  J.explainChange = function (key, from, to) {
    var s = O.settingByKey(key), rule = RULES[key];
    var r = rule ? rule(from, to) : R(s ? s.explain : 'Changed.', []);
    r.key = key; r.label = s ? s.label : key; r.from = from; r.to = to; r.area = J.areaOf(key);
    r.weight = r.effects.reduce(function (m, e) { return Math.max(m, e.w); }, 0);
    r.top = r.effects.slice().sort(function (a, b) { return b.w - a.w; })[0] || null;
    return r;
  };
  /* diff of two resolved configs → [{area, rows:[explainChange...]}] in AREA_ORDER, rows by weight */
  J.diff = function (thisEntry, baseEntry) {
    var a = J.resolved(thisEntry), b = J.resolved(baseEntry), rows = [];
    Object.keys(a).forEach(function (k) { if (String(a[k]) !== String(b[k])) rows.push(J.explainChange(k, b[k], a[k])); });
    var groups = {};
    rows.forEach(function (r) { (groups[r.area] = groups[r.area] || []).push(r); });
    return J.AREA_ORDER.filter(function (g) { return groups[g]; }).map(function (g) {
      return { area: g, rows: groups[g].sort(function (x, y) { return y.weight - x.weight; }) };
    });
  };
  /* the baseline is the shared rule (UX-REVIEW §2.5, Orca2.baselineFor): last pass of this version → of this part →
     same printer and filament preset → none. Always carries the label that says which rule fired.
     An explicit pick from the Compare tab is rule 'picked'. */
  J.baselineFor = function (e) {
    var b = O.baselineFor(e);
    return { entry: b.entry, rule: b.rule, label: b.label };
  };
  J.pickedBaseline = function (e, base) {
    var p = O.partById(base.partId);
    return { entry: base, rule: 'picked', label: 'Compared with ' + (base.partId === e.partId ? 'run ' : '') + (p ? p.name : base.partId) + ' v' + base.versionNo + ' · ' + base.id + ' · ' + O.fmt.date(base.createdAt) + ' — picked by you' };
  };
  /* the "Automatic" summary: one template sentence per state, nothing inferred beyond the tag rules.
     phase: printing | none (no verdict yet) | untagged (fail/partial, no tags) | causes | pass */
  J.baseWas = function (base, rule) {
    var when = O.fmt.date(base.createdAt);
    if (rule === 'version') return 'your last good print of this version (' + when + ')';
    if (rule === 'part') return 'your last good print of this part (v' + base.versionNo + ', ' + when + ')';
    if (rule === 'printer-filament') return 'the preset as last used on ' + O.printerById(base.printerId).name + ' (' + base.id + ', ' + when + ') — no good print of this part yet';
    return base.id + ' (' + when + ', ' + O.outcomeLabel(base).toLowerCase() + ')';
  };
  J.summarize = function (e, base, groups, rule, phase, tags) {
    var rows = []; groups.forEach(function (g) { rows = rows.concat(g.rows); });
    var n = rows.length, baseWas = J.baseWas(base, rule);
    function chg(r) { return r.label.toLowerCase() + ' ' + J.fmtVal(r.key, r.from) + ' → ' + J.fmtVal(r.key, r.to); }
    if (!n) return { text: 'No settings changed since ' + baseWas + '. If this print came out differently, look at the filament spool, the bed surface or the part version, not the slicer.', tone: 'ok', culprit: null, causes: [] };
    var lead = n + ' setting' + (n > 1 ? 's' : '') + ' changed since ' + baseWas + '.';
    if (phase === 'printing') return { text: lead + ' Still printing; mark how it came out when it finishes.', tone: 'info', culprit: null, causes: [] };
    if (phase === 'pass') return { text: lead.slice(0, -1) + ', and this print passed.', tone: 'ok', culprit: null, causes: [] };
    if (phase === 'untagged') return { text: lead + ' Pick what went wrong above to see which of them are likely causes.', tone: 'info', culprit: null, causes: [] };
    if (phase !== 'causes') return { text: lead, tone: 'info', culprit: null, causes: [] };
    var causes = J.causesFor(rows, tags), culprit = null;
    var parts = causes.map(function (c) {
      var T = J.TAGS[c.tag];
      if (c.tag === 'other') return 'No rule covers "other"; describe it in Notes or ask Claude.';
      if (!c.rows.length) return 'For ' + T.label + ', none of the changed settings are in that family' + (T.note ? ' (' + T.note + ')' : '') + '.';
      culprit = culprit || c.rows[0];
      var more = c.rows.slice(1).map(function (r) { return r.label.toLowerCase(); });
      return 'For ' + T.label + ', the most likely cause is ' + chg(c.rows[0]) + '.' + (more.length ? ' ' + more.join(' and ').replace(/^./, function (x) { return x.toUpperCase(); }) + (more.length > 1 ? ' are' : ' is') + ' in the same family.' : '');
    });
    return { text: lead + ' ' + parts.join(' '), tone: culprit ? 'warn' : 'info', culprit: culprit, causes: causes };
  };

  /* ------------------------------------------------------------ photos */
  /* descriptors; entries with a photo count but no descriptor get "clean" shots */
  var photos = {
    'j-027': [{ defect: 'stringing', caption: 'Fine strings between the saddle arms, worst on the gusset side', source: 'camera_snapshot', at: '2026-10-23T21:41:00' }],
    'j-002': [{ defect: 'elephant', caption: 'Slight elephant foot along the base edge', source: 'user', at: '2026-09-04T21:20:00' }],
    'j-005': [{ defect: 'stringing', caption: 'Heavy stringing inside the duct', source: 'user', at: '2026-09-08T21:55:00' }, { defect: 'stringing', caption: 'Outlet blocked by strings', source: 'camera_snapshot', at: '2026-09-08T21:49:00' }],
    'j-006': [{ defect: 'sag', caption: 'Outlet lip sagged ~1 mm', source: 'user', at: '2026-09-09T20:45:00' }],
    'j-008': [{ defect: 'fused', caption: 'Planets fused to the ring gear', source: 'user', at: '2026-09-12T23:30:00' }, { defect: 'fused', caption: 'Sun gear free, planets stuck', source: 'user', at: '2026-09-12T23:31:00' }, { defect: 'clean', caption: 'Top surface, fine', source: 'camera_snapshot', at: '2026-09-12T23:14:00' }],
    'j-016': [{ defect: 'warping', caption: 'Back-corner links lifted off the bed', source: 'camera_snapshot', at: '2026-10-09T18:30:00' }, { defect: 'warping', caption: 'Three warped links, the rest fine', source: 'user', at: '2026-10-09T19:02:00' }],
    'j-023': [{ defect: 'warping', caption: 'Lid corner lifted ~2 mm', source: 'user', at: '2026-10-19T09:20:00' }, { defect: 'crack', caption: 'Snap tab cracked on first fit', source: 'user', at: '2026-10-19T09:24:00' }],
    'j-042': [{ defect: 'warping', caption: 'Front-left corner peeled up ~1.5 mm, bin rocks on the baseplate', source: 'camera_snapshot', at: '2026-09-24T12:05:00' }]
  };
  J.photosOf = function (e) {
    if (photos[e.id]) return photos[e.id];
    var out = []; for (var i = 0; i < (e.photos || 0); i++) out.push({ defect: 'clean', caption: i === 0 ? 'Finished print on the bed' : 'Detail', source: i === 0 ? 'camera_snapshot' : 'user', at: e.finishedAt });
    return out;
  };

  /* stylised "photo": the part render on a dark bed with a defect overlay and callout */
  var uid = 0;
  J.photoSVG = function (part, spec, opts) {
    opts = opts || {}; var w = opts.w || 320, h = opts.h || 240, big = !!opts.big; uid++;
    var id = 'ph' + uid;
    var inner = O.thumbSVG(part.shape, { color: part.color, size: [w, h], rotate: opts.rotate || 1 });
    var cx = w / 2, cy = h / 2 + h * 0.04;
    var ov = '', label = '';
    var d = spec.defect;
    function callout(x, y, r, text) {
      return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="none" stroke="var(--danger)" stroke-width="' + (big ? 2 : 1.5) + '" stroke-dasharray="4 3"/>' +
        (big ? '<line x1="' + (x + r * 0.8) + '" y1="' + (y - r * 0.8) + '" x2="' + (x + r + 26) + '" y2="' + (y - r - 18) + '" stroke="var(--danger)" stroke-width="1.5"/>' +
          '<rect x="' + (x + r + 26) + '" y="' + (y - r - 30) + '" width="' + (text.length * 6.6 + 14) + '" height="20" rx="3" fill="var(--danger)"/>' +
          '<text x="' + (x + r + 33) + '" y="' + (y - r - 16) + '" font-family="JetBrains Mono, monospace" font-size="11" fill="#fff">' + esc(text) + '</text>' : '');
    }
    if (d === 'stringing') {
      var s = '';
      for (var i = 0; i < (big ? 14 : 8); i++) {
        var y0 = cy - h * 0.22 + (i * h * 0.03), x0 = cx - w * 0.2 + (i % 3) * 6, x1 = cx + w * 0.16 - (i % 2) * 8;
        s += '<path d="M' + x0 + ' ' + y0 + ' C ' + (x0 + 30) + ' ' + (y0 + 10 + (i % 3) * 4) + ', ' + (x1 - 30) + ' ' + (y0 - 6 + (i % 2) * 8) + ', ' + x1 + ' ' + (y0 + 4) + '" fill="none" stroke="#f1f1ee" stroke-opacity=".75" stroke-width="' + (big ? 1 : .7) + '"/>';
      }
      ov = s + callout(cx, cy - h * 0.05, big ? 62 : 40, 'stringing');
    } else if (d === 'warping') {
      var bx = cx - w * 0.3, by = cy + h * 0.24;
      ov = '<path d="M' + bx + ' ' + by + ' L ' + (bx + w * 0.22) + ' ' + (by + 6) + ' L ' + (bx + w * 0.22) + ' ' + (by + 14) + ' L ' + bx + ' ' + (by - 10) + ' Z" fill="#000" fill-opacity=".45"/>' +
        '<path d="M' + bx + ' ' + (by - 10) + ' l 0 -10" stroke="var(--danger)" stroke-width="2"/><path d="M' + (bx - 4) + ' ' + (by - 14) + ' l 4 -6 4 6" fill="none" stroke="var(--danger)" stroke-width="2"/>' +
        callout(bx + 10, by - 8, big ? 34 : 24, 'corner lifted');
    } else if (d === 'fused') {
      ov = '<ellipse cx="' + (cx + w * 0.08) + '" cy="' + (cy - h * 0.02) + '" rx="' + (w * 0.09) + '" ry="' + (h * 0.05) + '" fill="var(--warn)" fill-opacity=".35"/>' + callout(cx + w * 0.08, cy - h * 0.02, big ? 46 : 30, 'fused');
    } else if (d === 'sag') {
      var sx = cx + w * 0.1, sy = cy - h * 0.2;
      ov = '<path d="M' + (sx - 30) + ' ' + sy + ' q 30 22 60 0" fill="none" stroke="#f1f1ee" stroke-opacity=".7" stroke-width="2"/><path d="M' + (sx - 24) + ' ' + (sy + 4) + ' q 24 18 48 0" fill="none" stroke="#f1f1ee" stroke-opacity=".5" stroke-width="1.5"/>' + callout(sx, sy + 8, big ? 40 : 26, 'sagged');
    } else if (d === 'elephant') {
      ov = '<ellipse cx="' + cx + '" cy="' + (cy + h * 0.27) + '" rx="' + (w * 0.3) + '" ry="' + (h * 0.025) + '" fill="#000" fill-opacity=".35"/>' + callout(cx - w * 0.22, cy + h * 0.25, big ? 26 : 18, 'elephant foot');
    } else if (d === 'crack') {
      var kx = cx + w * 0.12, ky = cy - h * 0.1;
      ov = '<path d="M' + kx + ' ' + ky + ' l 6 8 -4 7 7 9 -3 8" fill="none" stroke="#111" stroke-width="2"/>' + callout(kx + 4, ky + 16, big ? 34 : 22, 'cracked');
    }
    var stamp = spec.source === 'camera_snapshot' ? '<text x="10" y="' + (h - 10) + '" font-family="JetBrains Mono, monospace" font-size="' + (big ? 11 : 9) + '" fill="#f1f1ee" fill-opacity=".8">CAM ' + esc(O.fmt.dateTime(spec.at || '')) + '</text><circle cx="' + (w - 14) + '" cy="14" r="4" fill="var(--danger)"/>' : '';
    return '<svg class="photo-svg" viewBox="0 0 ' + w + ' ' + h + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' + esc(spec.caption) + '">' +
      '<defs><clipPath id="' + id + '"><rect width="' + w + '" height="' + h + '" rx="0"/></clipPath></defs>' +
      '<g clip-path="url(#' + id + ')"><rect width="' + w + '" height="' + h + '" fill="#1b1e22"/>' +
      '<rect x="' + (w * 0.06) + '" y="' + (h * 0.12) + '" width="' + (w * 0.88) + '" height="' + (h * 0.8) + '" fill="#262a2f"/>' +
      inner.replace('<svg', '<svg x="0" y="0"') + ov + stamp + '</g></svg>';
  };

  /* ------------------------------------------------------------ repeated runs of the same part */
  /* data.js has mostly one-off prints; these give three parts a real history to step through:
     Gridfinity bin 2×2 ×6, pipe bracket ×4 (v2 → v3, j-027 is run 3), cable clip ×5 batches. */
  var P_U1 = '0.20 Standard @Snapmaker U1 (0.4 nozzle)', P_U1_STRONG = '0.20 Strength @Snapmaker U1 (0.4 nozzle)', P_MK4 = '0.20 Structural @MK4 0.4 nozzle';
  var F_PLA = 'Generic PLA @U1 0.4 nozzle', F_PRUSA = 'Prusament PLA @MK4 0.4';
  var j003 = D.journal.find(function (e) { return e.id === 'j-003'; });
  var baseCfg = j003 ? j003.config : {};
  function cfg(over) { return Object.assign({}, baseCfg, over || {}); }
  function run(o) { return Object.assign({ type: 'print', orcaVersion: D.meta.orcaVersion, trigger: 'upload', photos: 0, notes: '', config: {}, gcodeCached: true, defects: [] }, o); }
  var BIN = { partId: 'p-gf-bin-2x2', versionNo: 1, printerId: 'pr-u1', preset: P_U1, filament: F_PLA };
  var CLIP = { partId: 'p-cable-clip', versionNo: 1, printerId: 'pr-u1', preset: P_U1, filament: F_PLA, toolhead: 3 };
  var clipFast = { wall_loops: 3, outer_wall_speed: 250, inner_wall_speed: 350 };
  [
    /* Gridfinity bin 2×2×6: j-003 (#1) and j-022 (#6) already exist */
    run(Object.assign({}, BIN, { id: 'j-040', toolhead: 1, createdAt: '2026-09-13T09:10:00', finishedAt: '2026-09-13T13:12:00', est_time_s: 13800, actual_time_s: 14520, grams: 51.0, state: 'complete', outcome: 'pass', notes: 'Dropped infill to 10 % and moved the seam to the back. Saved 20 min, no visible difference.', config: cfg({ sparse_infill_density: '10%', seam_position: 'back' }) })),
    run(Object.assign({}, BIN, { id: 'j-042', toolhead: 0, createdAt: '2026-09-24T08:00:00', finishedAt: '2026-09-24T12:00:00', est_time_s: 12900, actual_time_s: 14400, grams: 50.6, state: 'complete', outcome: 'fail', defects: ['warping'], notes: 'Front-left corner warped. Turned the brim off and dropped the bed to 55 °C to save time; bad trade.', photos: 1, config: cfg({ sparse_infill_density: '10%', seam_position: 'back', brim_type: 'no_brim', hot_plate_temp: 55, outer_wall_speed: 250 }) })),
    run(Object.assign({}, BIN, { id: 'j-043', toolhead: 1, createdAt: '2026-10-01T17:30:00', finishedAt: '2026-10-01T19:05:00', est_time_s: 14100, actual_time_s: 5700, grams: 19.8, state: 'cancelled', outcome: 'cancelled', stop_layer: 86, stop_z: 17.2, notes: 'Stopped at 40 %: T1 spool ran out and runout detection was off.', config: cfg({ sparse_infill_density: '10%', seam_position: 'back', hot_plate_temp: 65 }) })),
    run(Object.assign({}, BIN, { id: 'j-044', toolhead: 1, createdAt: '2026-10-07T07:40:00', finishedAt: '2026-10-07T11:38:00', est_time_s: 14100, actual_time_s: 14280, grams: 51.3, state: 'complete', outcome: 'pass', notes: 'Bed 65 °C and an 8 mm brim. Flat, snaps into the baseplate. Best one so far.', photos: 1, isBaseline: true, config: cfg({ sparse_infill_density: '10%', seam_position: 'back', hot_plate_temp: 65, brim_width: 8 }) })),
    /* pipe bracket: #1 v2 before j-002 (#2), j-027 is #3, then a v3 reprint on the MK4 */
    run({ id: 'j-041', partId: 'p-pipe-bracket', versionNo: 2, printerId: 'pr-u1', preset: P_U1_STRONG, filament: F_PLA, toolhead: 0, createdAt: '2026-08-21T18:30:00', finishedAt: '2026-08-21T20:28:00', est_time_s: 6600, actual_time_s: 7080, grams: 20.2, state: 'complete', outcome: 'pass', notes: 'First v2. Holds, but the gusset flexes a little when the saddle bolt is tight.', config: cfg({ wall_loops: 3, sparse_infill_density: '30%', elefant_foot_compensation: 0 }) }),
    run({ id: 'j-045', partId: 'p-pipe-bracket', versionNo: 3, printerId: 'pr-mk4', preset: P_MK4, filament: F_PRUSA, toolhead: 0, createdAt: '2026-10-24T11:20:00', finishedAt: '2026-10-24T13:31:00', est_time_s: 7500, actual_time_s: 7860, grams: 22.4, state: 'complete', outcome: null, photos: 1, notes: '', config: cfg({ wall_loops: 4, sparse_infill_density: '40%', sparse_infill_pattern: 'gyroid', retraction_length: 0.8 }) }),
    /* cable clip 8 mm: five batches of 12 clips, faster after the speed tweak on #2 */
    run(Object.assign({}, CLIP, { id: 'j-050', createdAt: '2026-09-03T20:00:00', finishedAt: '2026-09-03T21:01:00', est_time_s: 3360, actual_time_s: 3660, grams: 14.2, state: 'complete', outcome: 'pass', notes: 'Batch of 12. A touch tight on 8 mm cable.', config: cfg({ wall_loops: 3 }) })),
    run(Object.assign({}, CLIP, { id: 'j-051', createdAt: '2026-09-17T19:30:00', finishedAt: '2026-09-17T20:22:00', est_time_s: 2940, actual_time_s: 3120, grams: 14.2, state: 'complete', outcome: 'pass', notes: 'Batch of 12. Walls 250/350 mm/s, no change in fit.', config: cfg(clipFast) })),
    run(Object.assign({}, CLIP, { id: 'j-052', createdAt: '2026-09-26T21:00:00', finishedAt: '2026-09-26T21:48:00', est_time_s: 2760, actual_time_s: 2880, grams: 14.1, state: 'complete', outcome: 'pass', notes: 'Batch of 12. Acceleration 12k.', config: cfg(Object.assign({ default_acceleration: 12000 }, clipFast)) })),
    run(Object.assign({}, CLIP, { id: 'j-053', createdAt: '2026-10-04T18:15:00', finishedAt: '2026-10-04T19:00:00', est_time_s: 2640, actual_time_s: 2700, grams: 14.0, state: 'complete', outcome: 'pass', notes: 'Batch of 12. Infill 350 mm/s. Cleanest batch.', photos: 1, config: cfg(Object.assign({ default_acceleration: 12000, sparse_infill_speed: 350 }, clipFast)) })),
    run(Object.assign({}, CLIP, { id: 'j-054', createdAt: '2026-10-13T20:40:00', finishedAt: '2026-10-13T21:24:00', est_time_s: 2580, actual_time_s: 2640, grams: 14.0, state: 'complete', outcome: 'pass', notes: 'Batch of 12 for the bench wiring.', config: cfg(Object.assign({ default_acceleration: 12000, sparse_infill_speed: 350, travel_speed: 600 }, clipFast)) }))
  ].forEach(function (e) { if (!D.journal.some(function (x) { return x.id === e.id; })) D.journal.push(e); });

  /* runs = prints of one part, oldest first; #1 is the first time it was printed */
  J.runsOf = function (partId) {
    return D.journal.filter(function (e) { return e.type === 'print' && e.partId === partId; }).sort(function (a, b) { return a.createdAt < b.createdAt ? -1 : 1; });
  };
  J.diffCount = function (a, b) { return J.diff(a, b).reduce(function (m, g) { return m + g.rows.length; }, 0); };
  /* the run the next compare starts from: the one marked as baseline, else the latest pass (same as §2.5) */
  J.bestRun = function (runs) {
    var marked = runs.filter(function (e) { return e.isBaseline; }).pop();
    if (marked) return marked;
    return runs.filter(function (e) { return e.outcome === 'pass'; }).pop() || null;
  };
  J.shortDate = function (iso) { return O.fmt.date(iso); };

  /* ------------------------------------------------------------ verdicts that survive navigation */
  var VK = 'orca2.verdicts';
  function loadV() { try { return JSON.parse(O.session(VK) || '{}'); } catch (e) { return {}; } }
  J.applyStoredVerdicts = function () {
    var v = loadV();
    D.journal.forEach(function (e) {
      if (!v[e.id]) return;
      ['outcome', 'notes', 'defects', 'isBaseline'].forEach(function (k) { if (v[e.id][k] !== undefined) e[k] = v[e.id][k]; });
    });
  };
  J.setVerdict = function (e, patch) {
    Object.assign(e, patch);
    var v = loadV(); v[e.id] = Object.assign(v[e.id] || {}, patch); O.session(VK, JSON.stringify(v));
  };
  J.applyStoredVerdicts();

  /* small shared bits */
  J.materialOf = function (filament) { var m = /PLA|PETG|ASA|TPU|ABS/.exec(filament || ''); return m ? m[0] : '—'; };
  J.toolheadsOf = function (e) {
    var pr = O.printerById(e.printerId), ts = e.toolheads || [e.toolhead];
    return ts.map(function (t) { var th = pr && pr.toolheads.find(function (x) { return x.t === t; }); return th ? { t: t, color: th.color, colorName: th.colorName, material: th.material, filament: th.filament } : { t: t, color: '#888', colorName: '', material: J.materialOf(e.filament), filament: e.filament }; });
  };
  return J;
}
