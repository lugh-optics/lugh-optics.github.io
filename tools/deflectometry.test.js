// Checks of the deflectometry ray trace against closed forms and brute force.
// Run: node --test tools/deflectometry.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../assets/js/deflectometry/model.js');

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, expected ${b}`);
const setup = (o = {}) => ({
  camera: { x: 110, z: 360, ...o.camera },
  uut: { x: 0, z: 0, tilt: 0, diameter: 50.8, shape: 'flat', radius: 200, conic: 0, ...o.uut },
  screen: { x: -100, z: 300, tilt: 0, width: 376, ...o.screen },
});

test('flat mirror agrees with the mirror image of the camera', () => {
  const s = setup({ screen: { x: -200 } });
  M.fan(s, 9).forEach((r) => {
    // Line from the image (110, -360) through (x, 0), continued to z = 300
    near(r.land.x, r.x + ((r.x - 110) * 300) / 360, 1e-9);
    near(r.land.z, 300, 1e-9);
  });
  const a = M.analyze(s);
  near(a.footprint.size, 50.8 * (1 + 300 / 360), 1e-9);
});

test('five rays land where Fig. 2(a) of Jeong et al. (2023) shows them', () => {
  // Read off the figure at 1.85 mm per pixel; the outer two rays are cropped there
  const s = setup({ uut: { shape: 'convex', radius: 257.5 }, screen: { z: 480 } });
  const x = M.fan(s, 5).map((r) => r.land.x);
  [-232, -145, -61].forEach((v, i) => near(x[i + 1], v, 8));
});

test('camera at the center of curvature gets its own rays back', () => {
  const s = setup({ camera: { x: 0, z: 200 }, uut: { shape: 'concave' }, screen: { x: 0, z: 200.001 } });
  M.fan(s, 11).forEach((r) => near(r.aoi, 0, 1e-5));
});

test('ellipse sends rays from one focus to the other', () => {
  // Vertex at the end of the major axis, foci at 100 and 400 mm
  const a = 250;
  const c = 150;
  const s = setup({
    camera: { x: 0, z: 100 },
    uut: { shape: 'concave', radius: (a * a - c * c) / a, conic: -((c / a) ** 2) },
    screen: { x: 0, z: 400, width: 10 },
  });
  M.fan(s, 21).forEach((r) => {
    assert.equal(r.status, 'ok');
    near(r.u, 0, 1e-9);
  });
});

test('normals and reflection match a surface found by finite differences', () => {
  for (const shape of ['convex', 'concave']) {
    const s = setup({ uut: { shape, conic: -0.7, tilt: 12, x: 5, z: -8 } });
    for (const x of [-20, 3, 25]) {
      const e = 1e-4;
      const a = M.surfacePoint(s.uut, x - e).point;
      const b = M.surfacePoint(s.uut, x + e).point;
      const { point, normal } = M.surfacePoint(s.uut, x);
      near((b.x - a.x) * normal.x + (b.z - a.z) * normal.z, 0, 1e-9);
      // Fermat: the path camera - UUT - landing point is stationary
      const { land } = M.trace(s, x);
      const path = (p) => Math.hypot(p.x - 110, p.z - 360) + Math.hypot(p.x - land.x, p.z - land.z);
      near((path(b) - path(a)) / (2 * e), 0, 1e-6, shape);
      assert.ok(point);
    }
  }
});

test('moving or turning the whole setup changes nothing', () => {
  const s = setup({ uut: { shape: 'convex' }, screen: { tilt: 10 } });
  const t = 0.6;
  const move = (p) => ({ ...p, x: 40 + p.x * Math.cos(t) - p.z * Math.sin(t), z: -7 + p.x * Math.sin(t) + p.z * Math.cos(t), tilt: (p.tilt || 0) + (t * 180) / Math.PI });
  const m = { camera: move(s.camera), uut: move(s.uut), screen: move(s.screen) };
  M.fan(s, 7).forEach((r, i) => near(M.fan(m, 7)[i].u, r.u, 1e-9));
});

test('what happens to each ray', () => {
  // The screen hangs between the camera and the UUT
  assert.equal(M.trace(setup({ screen: { x: 0, z: 100 } }), 0).status, 'blocked');
  assert.equal(M.trace(setup({ screen: { x: 300 } }), 0).status, 'miss');
  assert.equal(M.trace(setup({ screen: { z: -50, x: -500 } }), 0).status, 'away');
  assert.equal(M.trace(setup({ screen: { tilt: 180 } }), 0).status, 'away'); // faces away
  assert.equal(M.trace(setup({ camera: { z: -10 } }), 0).status, 'hidden');
  const share = Object.values(M.analyze(setup({ screen: { x: 150, z: 200 } })).shares).reduce((a, b) => a + b);
  near(share, 1, 1e-12);
});

test('the rim of a deep bowl hides what a straight line would cross', () => {
  const uut = { shape: 'concave', radius: 30, diameter: 56 };
  const s = setup({ uut, camera: { x: 200, z: 60 } });
  M.fan(s, 41).forEach((r) => {
    // Brute force: walk the camera's line and look for the surface
    let cut = r.cos <= 0;
    for (let i = 1; i < 20000 && !cut; i++) {
      const k = i / 20000;
      const x = r.point.x + k * (200 - r.point.x);
      if (Math.abs(x) <= 28) cut = r.point.z + k * (60 - r.point.z) < M.sag(s.uut, x).z - 1e-6;
    }
    if (cut) assert.equal(r.status, 'hidden', `x = ${r.x}`);
  });
  assert.notEqual(M.trace(s, -22).status, 'hidden');
});

test('only the part of the UUT inside the field of view counts', () => {
  const fov = (2 * Math.atan(17.5 / 400) * 180) / Math.PI; // 35 mm wide at the UUT
  const s = setup({ camera: { x: 0, z: 400, fov }, screen: { x: 0, z: 500 } });
  const a = M.analyze(s);
  near(a.shares.unseen, 1 - 35 / 50.8, 2 / 801);
  near(a.footprint.size, 35 * (1 + 500 / 400), 0.4);
  near(a.fovNeeded, (2 * Math.atan(25.4 / 400) * 180) / Math.PI, 1e-9);
  // The drawn rays fill the visible part, edge to edge
  const x = M.fan(s, 5).map((r) => r.x);
  [-17.5, -8.75, 0, 8.75, 17.5].forEach((v, i) => near(x[i], v, 1e-6));
});

test('an odd number of rays keeps the central ray when the view is lopsided', () => {
  const s = setup({ camera: { fov: 5 } });
  const x = M.fan(s, 7).map((r) => r.x);
  assert.equal(x[3], 0);
  assert.notEqual(-x[0], x[6]);
  M.fan(s, 7).forEach((r) => assert.notEqual(r.status, 'unseen'));
});

test('the needed field of view just takes in the whole UUT', () => {
  for (const shape of ['convex', 'concave']) {
    const s = setup({ uut: { shape, tilt: 8 } });
    const { fovNeeded } = M.analyze(s);
    const seen = (fov) => M.analyze({ ...s, camera: { ...s.camera, fov } }).shares.unseen;
    assert.equal(seen(fovNeeded + 1e-6), 0);
    assert.ok(seen(fovNeeded - 0.05) > 0);
  }
});

const lens = (o = {}) => ({ lens: true, thickness: 9, index: 1.5151, rear: { shape: 'flat', radius: 1 }, ...o });

test('ghost of a flat plate matches the closed form', () => {
  const s = setup({ uut: lens(), screen: { x: -200 } });
  [-12, 0, 25].map((x) => M.trace(s, x)).forEach((r) => {
    const g = M.ghost(s, r);
    const inside = Math.asin(Math.sin((r.aoi * Math.PI) / 180) / 1.5151);
    // It leaves parallel to the front reflection, shifted along the surface by 2 t tan
    near(g.exit.x, r.x - 2 * 9 * Math.tan(inside), 1e-9);
    near(g.dir.x, r.dir.x, 1e-12);
  });
});

test('ghost path is stationary in optical length at all three surfaces', () => {
  // Fermat's principle: a check that uses neither Snell's law nor the intersections
  for (const shape of ['flat', 'convex', 'concave']) {
    for (const rear of ['flat', 'convex', 'concave']) {
      const s = setup({ uut: { shape, tilt: 5, x: 3, z: -4, ...lens({ rear: { shape: rear, radius: 300 } }) }, screen: { z: 480, tilt: 7, width: 2000 } });
      const u = M.along(5);
      const n = { x: -u.z, z: u.x };
      const back = (x) => M.surfacePoint({ ...M.rearOf(s.uut), ...M.add(s.uut, n, -9), tilt: 5 }, x).point;
      const front = (x) => M.surfacePoint(s.uut, x).point;
      const local = (p) => (p.x - s.uut.x) * u.x + (p.z - s.uut.z) * u.z;
      for (const x0 of [-15, 0, 12]) {
        const g = M.ghost(s, M.trace(s, x0));
        const x = [x0, local(g.rear), local(g.exit)];
        const d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
        near(d(back(x[1]), g.rear), 0, 1e-9);
        near(d(front(x[2]), g.exit), 0, 1e-9);
        const path = ([a, b, c]) => d(s.camera, front(a)) + 1.5151 * (d(front(a), back(b)) + d(back(b), front(c))) + d(front(c), g.land);
        [0, 1, 2].forEach((k) => {
          const move = (e) => path(x.map((v, i) => (i === k ? v + e : v)));
          near((move(1e-4) - move(-1e-4)) / 2e-4, 0, 1e-6, `${shape}/${rear} ${k}`);
        });
      }
    }
  }
});

test('ghost rays land where Fig. 2(b) of Jeong et al. (2023) shows them', () => {
  // Read off the figure at 0.65 mm per pixel; its screen is drawn 130 mm above the lens
  const s = setup({ uut: { shape: 'concave', ...lens({ index: 1.457 }) }, screen: { x: -190, z: 130 } });
  const x = M.fan(s, 5).slice(1, 4).map((r) => M.ghost(s, r).land.x);
  [-75.5, -44, -17].forEach((v, i) => near(x[i], v, 5));
});

test('a mirror has no ghost, and a lens reports how far the two footprints overlap', () => {
  const s = setup({ uut: { shape: 'convex', radius: 257.5 }, screen: { x: -155, z: 480 } });
  assert.equal(M.analyze(s).ghostFootprint, null);
  const a = M.analyze({ ...s, uut: { ...s.uut, ...lens({ thickness: 4.6 }) } });
  // Fig. 2(a): it meets near X = -140 mm
  near(-155 + a.ghostFootprint.mid, -140, 8);
  assert.ok(a.ghostFootprint.size < a.footprint.size / 5); // Fig. 2(a): the ghost converges on the screen
  near(a.overlap, a.ghostFootprint.size / a.footprint.size, 1e-12);
});

test('ghosts that never leave the lens are named', () => {
  const thick = setup({ uut: lens({ thickness: 200 }), screen: { x: -200 } });
  assert.equal(M.ghost(thick, M.trace(thick, -25)).status, 'edge');
  const bent = setup({ uut: lens({ index: 3, thickness: 20, rear: { shape: 'concave', radius: 30 } }), camera: { x: 0 }, screen: { x: 0, z: 500 } });
  assert.ok(M.fan(bent, 41).some((r) => M.ghost(bent, r).status === 'trapped'));
});

test('edge thickness of a lens', () => {
  const uut = { ...setup().uut, shape: 'convex', radius: 257.5, thickness: 4, rear: { shape: 'flat', radius: 1 } };
  near(M.edgeThickness(uut), 4 - (257.5 - Math.sqrt(257.5 ** 2 - 25.4 ** 2)), 1e-9);
  // A convex rear thins the edge by the same amount again
  near(M.edgeThickness({ ...uut, rear: { shape: 'convex', radius: 257.5 } }), 4 - 2 * (257.5 - Math.sqrt(257.5 ** 2 - 25.4 ** 2)), 1e-9);
});

test('surface must reach the edge', () => {
  assert.equal(M.surfaceExists(setup({ uut: { shape: 'concave', radius: 20 } }).uut), false);
  assert.equal(M.surfaceExists(setup({ uut: { shape: 'concave', radius: 20, conic: -1 } }).uut), true);
});
