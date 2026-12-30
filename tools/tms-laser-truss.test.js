// Checks of the laser truss lengths against closed forms and the Jacobian of Jeong et al. (2025), Eq. (5).
// Run: node --test tools/tms-laser-truss.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../assets/js/tms-laser-truss/model.js');

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, expected ${b}`);
const pose = (o) => ({ x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, ...o });
const change = (name, o) => M.lengths(name, pose(o)).map((l) => l.change);
const NAMES = Object.keys(M.LAYOUTS);

test('aligned lengths, and no change without motion', () => {
  M.lengths('1-1-1-1-1-1', pose()).forEach((l) => near(l.aligned, Math.hypot(3500, 10000), 1e-9));
  // Law of cosines for a node 120 degrees away
  near(M.lengths('1-2-3', pose())[0].aligned, Math.sqrt(4000 ** 2 + 500 ** 2 + 2 * 4000 * 500 * 0.5 + 1e8), 1e-9);
  NAMES.forEach((n) => change(n).forEach((c) => assert.equal(c, 0)));
});

test('1-2-3 puts one, two and three lasers on its nodes', () => {
  assert.deepEqual([0, 1, 2].map((s) => M.LAYOUTS['1-2-3'].to.filter((t) => t === s).length), [1, 2, 3]);
});

test('neighboring lasers never share a node', () => {
  NAMES.forEach((n) => M.LAYOUTS[n].to.forEach((t, i, to) => assert.notEqual(t, to[(i + 1) % 6])));
});

test('moving towards the Secondary Plane shortens every laser', () => {
  NAMES.forEach((n) => change(n, { z: 1 }).forEach((c) => assert.ok(c < -900)));
});

test('axis signs follow the right-hand rule', () => {
  const up = (i, o) => M.move(M.PRIMARY[i], M.motion(pose(o))).z;
  assert.ok(up(1, { rx: 10 }) > 0); // +Rx lifts +Y
  assert.ok(up(0, { ry: 10 }) < 0); // +Ry lowers +X
  assert.ok(M.move(M.PRIMARY[0], M.motion(pose({ rz: 10 }))).y > 0);
});

test('small motions match the Jacobian', () => {
  const o = { x: 0.01, y: -0.02, z: 0.015, rx: 0.3, ry: -0.2, rz: 0.4 };
  const w = M.motion(pose(o));
  NAMES.forEach((n) => {
    const { secondary, to } = M.LAYOUTS[n];
    change(n, o).forEach((c, i) => {
      const p = M.PRIMARY[i];
      const s = secondary[to[i]];
      const L = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z);
      const e = [(s.x - p.x) / L, (s.y - p.y) / L, (s.z - p.z) / L];
      // The velocity of the node is t + w x p, and the laser shortens along e
      const v = [w.x + w.ry * p.z - w.rz * p.y, w.y + w.rz * p.x - w.rx * p.z, w.z + w.rx * p.y - w.ry * p.x];
      near(c, -1000 * (e[0] * v[0] + e[1] * v[1] + e[2] * v[2]), 1e-3, `${n} L${i + 1}`);
    });
  });
});

test('1-1-1-1-1-1 does not see a turn about Z, or a turn about the point where its lasers would meet', () => {
  change('1-1-1-1-1-1', { rz: 100 }).forEach((c) => near(c, 0, 0.05));
  const apex = (10000 * 4000) / 3500;
  const ry = -(1 / apex) * (180 / Math.PI) * 3600;
  change('1-1-1-1-1-1', { x: 1, ry }).forEach((c) => near(c, 0, 0.1));
  // 1-2-3 sees both
  assert.ok(Math.max(...change('1-2-3', { rz: 100 }).map(Math.abs)) > 50);
  assert.ok(Math.max(...change('1-2-3', { x: 1, ry }).map(Math.abs)) > 5);
});
