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
  near(a.crossing, -a.cameraDistance, 1e-9);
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
  near(M.crossing(s), 200, 1e-9);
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

test('crossing distance matches two neighboring rays', () => {
  const s = setup({ uut: { shape: 'concave' } });
  const [p, q] = [M.trace(s, -1e-3), M.trace(s, 1e-3)];
  const d = { x: q.point.x - p.point.x, z: q.point.z - p.point.z };
  const t = (d.x * q.dir.z - d.z * q.dir.x) / (p.dir.x * q.dir.z - p.dir.z * q.dir.x);
  near(M.crossing(s), t, 0.01);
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

test('field of view and aperture', () => {
  const camera = { x: 0, z: 1e9, focal: 35, fnumber: 8, sensor: 6.784 };
  const uut = { x: 0, z: 0 };
  // Far away: 2 atan(w / 2F)
  near(M.optics(camera, uut).fov, (2 * Math.atan(6.784 / 70) * 180) / Math.PI, 1e-6);
  near(M.optics(camera, uut).pupil, 4.375, 1e-12);
  // At twice the focal length the image is life size
  near(M.optics({ ...camera, z: 70 }, uut).width, 6.784, 1e-12);
  assert.equal(M.optics({ ...camera, z: 30 }, uut).width, null);
});

test('only the part of the UUT inside the field of view counts', () => {
  const s = setup({ camera: { x: 0, z: 400, focal: 50, fnumber: 4, sensor: 5 }, screen: { x: 0, z: 500 } });
  const w = M.optics(s.camera, s.uut).width; // 35 mm of 50.8
  near(w, 35, 1e-12);
  const a = M.analyze(s);
  near(a.shares.unseen, 1 - 35 / 50.8, 2 / 801);
  near(a.shares.ok, 35 / 50.8, 2 / 801);
  near(a.footprint.size, 35 * (1 + 500 / 400), 0.4);
});

test('aperture blur on a mirror is the pupil scaled by the two distances', () => {
  // The pupil's edges reflect through one point, so similar triangles give the patch
  const s = setup({ camera: { x: 0, z: 400, focal: 50, fnumber: 4, sensor: 5 }, screen: { x: 0, z: 500 } });
  near(M.analyze(s).blur, (12.5 * 500) / 400, 1e-9);
  // The curve of the surface makes no difference at a single point
  near(M.analyze({ ...s, uut: { ...s.uut, shape: 'convex' } }).blur, (12.5 * 500) / 400, 1e-9);
});

test('edge thickness of a lens', () => {
  const uut = { ...setup().uut, shape: 'convex', radius: 257.5, thickness: 4 };
  near(M.edgeThickness(uut), 4 - (257.5 - Math.sqrt(257.5 ** 2 - 25.4 ** 2)), 1e-9);
});

test('surface must reach the edge', () => {
  assert.equal(M.surfaceExists(setup({ uut: { shape: 'concave', radius: 20 } }).uut), false);
  assert.equal(M.surfaceExists(setup({ uut: { shape: 'concave', radius: 20, conic: -1 } }).uut), true);
});
