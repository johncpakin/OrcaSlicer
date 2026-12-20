/* GENERATED from orca2/mockups/shell.js (procedural part shapes) — see data.js. */
  function ring(cx, cy, r, n, rot) {
    var pts = []; n = n || 28;
    for (var i = 0; i < n; i++) { var a = (rot || 0) + i / n * Math.PI * 2; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return pts;
  }
  function gearPts(cx, cy, r, teeth, depth) {
    var pts = [], n = teeth * 4;
    for (var i = 0; i < n; i++) {
      var k = i % 4, rr = (k === 1 || k === 2) ? r : r - depth;
      var a = i / n * Math.PI * 2; pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
    }
    return pts;
  }
  function hexPts(cx, cy, r) { return ring(cx, cy, r, 6, Math.PI / 6); }

  var shapes = {
    bracket: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 46, d: 26, h: 4 },
      { k: 'box', x: 0, y: 0, z: 4, w: 4, d: 26, h: 30 },
      { k: 'box', x: 4, y: 11, z: 4, w: 14, d: 4, h: 14 },
      { k: 'hole', x: 32, y: 7, z: 4, r: 2.4, axis: 'z' }, { k: 'hole', x: 32, y: 19, z: 4, r: 2.4, axis: 'z' },
      { k: 'hole', x: 4, y: 13, z: 25, r: 3.2, axis: 'x' }
    ] },
    bin: { prims: [
      { k: 'box', x: 2, y: 2, z: 0, w: 38, d: 38, h: 4 },
      { k: 'box', x: 0, y: 0, z: 4, w: 42, d: 42, h: 30 },
      { k: 'box', x: 3, y: 3, z: 33.2, w: 36, d: 36, h: 1, inner: true },
      { k: 'box', x: 0, y: 0, z: 34, w: 42, d: 3, h: 1.5 }
    ] },
    binTall: { prims: [
      { k: 'box', x: 2, y: 2, z: 0, w: 38, d: 38, h: 4 },
      { k: 'box', x: 0, y: 0, z: 4, w: 42, d: 42, h: 44 },
      { k: 'box', x: 3, y: 3, z: 47.2, w: 36, d: 36, h: 1, inner: true }
    ] },
    binWide: { prims: [
      { k: 'box', x: 2, y: 2, z: 0, w: 80, d: 38, h: 4 },
      { k: 'box', x: 0, y: 0, z: 4, w: 84, d: 42, h: 20 },
      { k: 'box', x: 3, y: 3, z: 23.2, w: 78, d: 36, h: 1, inner: true },
      { k: 'box', x: 42, y: 3, z: 4, w: 1.6, d: 36, h: 20 }
    ] },
    clip: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 22, d: 10, h: 3 },
      { k: 'box', x: 0, y: 0, z: 3, w: 3, d: 10, h: 12 },
      { k: 'box', x: 19, y: 0, z: 3, w: 3, d: 10, h: 12 },
      { k: 'box', x: 0, y: 0, z: 15, w: 6, d: 10, h: 2.5 },
      { k: 'box', x: 16, y: 0, z: 15, w: 6, d: 10, h: 2.5 },
      { k: 'hole', x: 11, y: 5, z: 3, r: 1.8, axis: 'z' }
    ] },
    gear: { prims: [
      { k: 'prism', pts: gearPts(0, 0, 24, 18, 3.2), z: 0, h: 8 },
      { k: 'cyl', x: 0, y: 0, z: 8, r: 7, h: 4 },
      { k: 'hole', x: 0, y: 0, z: 12, r: 2.6, axis: 'z' },
      { k: 'hole', x: 13, y: 0, z: 8, r: 3.5, axis: 'z' }, { k: 'hole', x: -13, y: 0, z: 8, r: 3.5, axis: 'z' },
      { k: 'hole', x: 0, y: 13, z: 8, r: 3.5, axis: 'z' }, { k: 'hole', x: 0, y: -13, z: 8, r: 3.5, axis: 'z' }
    ] },
    gearset: { prims: [
      { k: 'prism', pts: gearPts(0, 0, 30, 24, 3), z: 0, h: 8 },
      { k: 'prism', pts: gearPts(0, 0, 10, 8, 2.6), z: 8, h: 8 },
      { k: 'prism', pts: gearPts(19, 0, 8, 7, 2.4), z: 8, h: 8 },
      { k: 'prism', pts: gearPts(-9.5, 16.5, 8, 7, 2.4), z: 8, h: 8 },
      { k: 'prism', pts: gearPts(-9.5, -16.5, 8, 7, 2.4), z: 8, h: 8 },
      { k: 'hole', x: 0, y: 0, z: 16, r: 2.5, axis: 'z' }
    ] },
    mount: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 36, d: 24, h: 5 },
      { k: 'box', x: 14, y: 10, z: 5, w: 8, d: 4, h: 22 },
      { k: 'cyl', x: 18, y: 12, z: 27, r: 7, h: 6 },
      { k: 'hole', x: 18, y: 12, z: 33, r: 2.3, axis: 'z' },
      { k: 'hole', x: 6, y: 6, z: 5, r: 2, axis: 'z' }, { k: 'hole', x: 30, y: 6, z: 5, r: 2, axis: 'z' },
      { k: 'hole', x: 6, y: 18, z: 5, r: 2, axis: 'z' }, { k: 'hole', x: 30, y: 18, z: 5, r: 2, axis: 'z' }
    ] },
    vase: { prims: [
      { k: 'cone', x: 0, y: 0, z: 0, r0: 16, r1: 20, h: 10 },
      { k: 'cone', x: 0, y: 0, z: 10, r0: 20, r1: 26, h: 14 },
      { k: 'cone', x: 0, y: 0, z: 24, r0: 26, r1: 22, h: 16 },
      { k: 'cone', x: 0, y: 0, z: 40, r0: 22, r1: 14, h: 14 },
      { k: 'cone', x: 0, y: 0, z: 54, r0: 14, r1: 17, h: 10 },
      { k: 'hole', x: 0, y: 0, z: 64, r: 15, axis: 'z' }
    ] },
    enclosure: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 62, d: 40, h: 22 },
      { k: 'box', x: 0, y: 0, z: 22, w: 62, d: 40, h: 2.5, lid: true },
      { k: 'box', x: 62, y: 6, z: 3, w: 1.2, d: 8, h: 7, inner: true },
      { k: 'box', x: 62, y: 18, z: 3, w: 1.2, d: 8, h: 7, inner: true },
      { k: 'box', x: 62, y: 30, z: 3, w: 1.2, d: 6, h: 3, inner: true },
      { k: 'box', x: 8, y: 40, z: 6, w: 10, d: 1.2, h: 10, inner: true },
      { k: 'hole', x: 10, y: 8, z: 24.5, r: 1.4, axis: 'z' }, { k: 'hole', x: 52, y: 8, z: 24.5, r: 1.4, axis: 'z' },
      { k: 'hole', x: 10, y: 32, z: 24.5, r: 1.4, axis: 'z' }, { k: 'hole', x: 52, y: 32, z: 24.5, r: 1.4, axis: 'z' }
    ] },
    knob: { prims: [
      { k: 'cyl', x: 0, y: 0, z: 0, r: 16, h: 6, n: 10 },
      { k: 'cyl', x: 0, y: 0, z: 6, r: 12, h: 8 },
      { k: 'cyl', x: 0, y: 0, z: 14, r: 5, h: 5 },
      { k: 'hole', x: 0, y: 0, z: 19, r: 1.6, axis: 'z' }
    ] },
    spacer: { prims: [
      { k: 'prism', pts: hexPts(0, 0, 5), z: 0, h: 12 }, { k: 'hole', x: 0, y: 0, z: 12, r: 1.7, axis: 'z' },
      { k: 'prism', pts: hexPts(14, 0, 5), z: 0, h: 8 }, { k: 'hole', x: 14, y: 0, z: 8, r: 1.7, axis: 'z' },
      { k: 'prism', pts: hexPts(28, 0, 5), z: 0, h: 5 }, { k: 'hole', x: 28, y: 0, z: 5, r: 1.7, axis: 'z' },
      { k: 'prism', pts: hexPts(7, 12, 5), z: 0, h: 10 }, { k: 'hole', x: 7, y: 12, z: 10, r: 1.7, axis: 'z' },
      { k: 'prism', pts: hexPts(21, 12, 5), z: 0, h: 6 }, { k: 'hole', x: 21, y: 12, z: 6, r: 1.7, axis: 'z' }
    ] },
    hook: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 4, d: 20, h: 50 },
      { k: 'box', x: 4, y: 0, z: 0, w: 30, d: 20, h: 4 },
      { k: 'box', x: 30, y: 0, z: 4, w: 4, d: 20, h: 12 },
      { k: 'hole', x: 4, y: 10, z: 42, r: 2.2, axis: 'x' }, { k: 'hole', x: 4, y: 10, z: 14, r: 2.2, axis: 'x' }
    ] },
    tray: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 84, d: 42, h: 5 },
      { k: 'box', x: 0, y: 0, z: 5, w: 84, d: 2.5, h: 4 }, { k: 'box', x: 0, y: 39.5, z: 5, w: 84, d: 2.5, h: 4 },
      { k: 'box', x: 0, y: 0, z: 5, w: 2.5, d: 42, h: 4 }, { k: 'box', x: 81.5, y: 0, z: 5, w: 2.5, d: 42, h: 4 },
      { k: 'box', x: 20.5, y: 0, z: 5, w: 1.6, d: 42, h: 4 }, { k: 'box', x: 41, y: 0, z: 5, w: 1.6, d: 42, h: 4 }, { k: 'box', x: 61.5, y: 0, z: 5, w: 1.6, d: 42, h: 4 }
    ] },
    plate: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 60, d: 40, h: 4 },
      { k: 'box', x: 4, y: 4, z: 4, w: 52, d: 32, h: 1.2, inner: true },
      { k: 'hole', x: 12, y: 20, z: 4, r: 3, axis: 'z' }, { k: 'hole', x: 48, y: 20, z: 4, r: 3, axis: 'z' }
    ] },
    hexplate: { prims: [
      { k: 'prism', pts: hexPts(0, 0, 45), z: 0, h: 5 },
      { k: 'prism', pts: hexPts(0, 0, 40), z: 5, h: 1.2, inner: true }
    ] },
    stand: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 60, d: 70, h: 4 },
      { k: 'box', x: 0, y: 56, z: 4, w: 60, d: 6, h: 10 },
      { k: 'box', x: 0, y: 0, z: 4, w: 60, d: 6, h: 62 },
      { k: 'box', x: 24, y: 56, z: 4, w: 12, d: 6, h: 10, inner: true }
    ] },
    duct: { prims: [
      { k: 'box', x: 0, y: 0, z: 10, w: 30, d: 30, h: 10 },
      { k: 'hole', x: 15, y: 15, z: 20, r: 11, axis: 'z' },
      { k: 'prism', pts: [[2, 2], [28, 2], [20, 10], [10, 10]], z: 0, h: 10 },
      { k: 'box', x: 10, y: 25, z: 0, w: 10, d: 5, h: 10 }
    ] },
    cap: { prims: [
      { k: 'cyl', x: 0, y: 0, z: 0, r: 34, h: 3 },
      { k: 'cyl', x: 0, y: 0, z: 3, r: 34, h: 7, n: 48 },
      { k: 'hole', x: 0, y: 0, z: 10, r: 31, axis: 'z' },
      { k: 'box', x: -8, y: 32, z: 3, w: 16, d: 4, h: 7 }, { k: 'box', x: -8, y: -36, z: 3, w: 16, d: 4, h: 7 }
    ] },
    chain: { prims: [
      { k: 'box', x: 0, y: 0, z: 0, w: 22, d: 16, h: 2 },
      { k: 'box', x: 0, y: 0, z: 2, w: 22, d: 2, h: 10 }, { k: 'box', x: 0, y: 14, z: 2, w: 22, d: 2, h: 10 },
      { k: 'cyl', x: 22, y: 2, z: 7, r: 4, h: 2, axis: 'y' },
      { k: 'box', x: 22, y: 1, z: 0, w: 14, d: 14, h: 2 },
      { k: 'box', x: 22, y: 1, z: 2, w: 14, d: 2, h: 10 }, { k: 'box', x: 22, y: 13, z: 2, w: 14, d: 2, h: 10 }
    ] },
    handle: { prims: [
      { k: 'cyl', x: 0, y: 0, z: 0, r: 6, h: 14 }, { k: 'cyl', x: 96, y: 0, z: 0, r: 6, h: 14 },
      { k: 'box', x: -6, y: -5, z: 14, w: 108, d: 10, h: 8 },
      { k: 'hole', x: 0, y: 0, z: 0, r: 2, axis: 'z' }
    ] }
  };
export { shapes, ring };
