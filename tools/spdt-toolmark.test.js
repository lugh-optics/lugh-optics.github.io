// Checks of the toolmark model against closed forms and brute force.
// Run: node --test tools/spdt-toolmark.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../assets/js/spdt-toolmark/model.js');

const near = (a, b, rel, msg) =>
  assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg || ''} got ${a}, expected ${b}`);

test('pitch and cusp height', () => {
  near(M.pitchFromFeed(4, 2000), 2, 1e-12);
  near(M.cusp(1, 2).pv, 0.5, 1e-5); // f^2 / 8R = 4 um^2 / 8 mm = 0.5 nm
  near(M.cusp(0.1, 100).pv, (100 - Math.sqrt(100 ** 2 - 50 ** 2)) * 1000, 1e-12);
  assert.equal(M.cusp(0.001, 5), null);
});

test('Ra agrees with overlapping circular tool passes', () => {
  // Lower envelope of the passes: no cusp formula involved
  const R = 312.8;
  const f = 3;
  const N = 100000;
  const z = Array.from({ length: N }, (_, i) => {
    const x = (i / N) * f;
    return 1000 * Math.min(...[-1, 0, 1, 2].map((k) => R - Math.sqrt(R * R - (x - k * f) ** 2)));
  });
  const mean = z.reduce((a, b) => a + b) / N;
  const ra = z.reduce((a, b) => a + Math.abs(b - mean), 0) / N;
  near(M.cusp(R / 1000, f).ra, ra, 1e-4);
  near(ra, 0.923, 1e-3); // 0.032 f^2 / R
});

test('Ra and Rq match a numerical average', () => {
  const N = 200000;
  let a = 0;
  let q = 0;
  for (let i = 0; i < N; i++) {
    const h = M.cuspHeight(i / N, 10);
    a += Math.abs(h) / N;
    q += (h * h) / N;
  }
  near(M.cuspStats(10).ra, a, 1e-4);
  near(M.cuspStats(10).rq, Math.sqrt(q), 1e-4);
});

test('harmonics rebuild the cusp', () => {
  for (const t of [0, 0.13, 0.4]) {
    let h = 0;
    for (let k = 1; k <= 5000; k++) h += M.cuspHarmonic(k, 7) * Math.cos(2 * Math.PI * k * t);
    assert.ok(Math.abs(h - M.cuspHeight(t, 7)) < 2e-3);
  }
});

test('optical transfer equals the overlap of two pupils', () => {
  // Brute-force autocorrelation of a circular pupil, shifted by v pupil diameters
  for (const v of [0.2, 0.5, 0.8]) {
    const n = 1500;
    let both = 0;
    let one = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const x = -1 + (2 * (i + 0.5)) / n;
        const y = -1 + (2 * (j + 0.5)) / n;
        if (x * x + y * y < 1) {
          one++;
          if ((x + 2 * v) ** 2 + y * y < 1) both++;
        }
      }
    }
    near(M.opticalTransfer(v, 1), both / one, 0.01);
  }
  assert.equal(M.opticalTransfer(1, 1), 0);
});

const base = { pv: 0.3, pitch: 1.5, fov: 870, pixels: 1000, resolution: 0.95, angle: 0, offsetMm: 20 };

test('optical resolution', () => {
  near(M.sparrow(570, 0.3), 0.95, 1e-9); // ZYGO chart, 10x objective
  near(M.sparrow(633, 0.3), 1.055, 1e-9);
});

test('the four verdicts', () => {
  const state = (o) => M.classify({ ...base, ...o }).state;
  assert.equal(state({}), 'aliased');
  near(M.classify(base).apparentPitch, 1 / (1 / 0.87 - 1 / 1.5), 1e-9);
  assert.equal(state({ pitch: 0.9 }), 'lost');
  assert.equal(state({ pitch: 2 }), 'attenuated');
  assert.equal(state({ pitch: 20 }), 'resolved');
});

test('camera frame: dominant period is the predicted alias', () => {
  const s = { ...base, fov: 111.36, pixels: 128 };
  const map = M.frame(s);
  const row = map.subarray(64 * 128, 65 * 128);
  let best = 0;
  let at = 0;
  for (let q = 1; q <= 640; q++) { // finely spaced DFT, up to Nyquist
    let re = 0;
    let im = 0;
    row.forEach((h, i) => {
      re += h * Math.cos((Math.PI * q * i) / 640);
      im += h * Math.sin((Math.PI * q * i) / 640);
    });
    const p = Math.hypot(re, im);
    if (p > best) { best = p; at = q; }
  }
  near((2 * 640 * 0.87) / at, M.classify(s).apparentPitch, 0.01);
  const amp = (2 * best) / 128;
  near(amp, Math.abs(M.cuspHarmonic(1, 0.3)) * M.classify(s).transfer, 0.03);
});

test('ISO 25178 height parameters', () => {
  // One period of the cusp: a parabola has closed-form moments
  const h = Float64Array.from({ length: 100000 }, (_, i) => M.cuspHeight((i + 0.5) / 100000, 10) + 3);
  const p = M.heightParameters(h);
  near(p.Sa, M.cuspStats(10).ra, 1e-4);
  near(p.Sq, M.cuspStats(10).rq, 1e-4);
  near(p.Sz, 10, 1e-4);
  near(p.Sp, 20 / 3, 1e-4);
  near(p.Ssk, (2 * Math.sqrt(5)) / 7, 1e-4);
  near(p.Sku, 15 / 7, 1e-4);
  assert.equal(M.heightParameters([0, 0]).Ssk, null);
});

test('pixel averaging matches brute-force integration of the surface', () => {
  const s = { ...base, pitch: 6, resolution: 1e-3, fov: 200, pixels: 100, angle: 25, offsetMm: 30 };
  const turns = M.spiral(s);
  const measure = M.microscope(s);
  for (const [i, j] of [[10, 20], [50, 50], [77, 3]]) {
    const x = M.pixelCenter(i, s);
    const y = M.pixelCenter(j, s);
    let sum = 0;
    const n = 200;
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        sum += M.cuspHeight(turns(x + ((a + 0.5) / n - 0.5) * 2, y + ((b + 0.5) / n - 0.5) * 2), s.pv);
      }
    }
    assert.ok(Math.abs(measure(x, y) - sum / (n * n)) < 0.01 * s.pv);
  }
});

test('grating equation, energy and the weak-grating limit', () => {
  const s = { pitch: 2, pv: 0.5, wavelength: 633, aoi: 0, distanceMm: 100, beamMm: 1, maxOrder: 50 };
  const { list, lowest, highest } = M.orders(s);
  assert.deepEqual([lowest, highest, list.length], [-3, 3, 7]);
  const first = list.find((o) => o.m === 1);
  near(first.angle, (Math.asin(0.3165) * 180) / Math.PI, 1e-9);
  near(first.x, 100 * Math.tan(Math.asin(0.3165)), 1e-9);
  near(first.power, ((2 * Math.PI * M.cuspHarmonic(1, 0.5)) / 633) ** 2, 1e-3);
  let sum = 0;
  for (let m = -200; m <= 200; m++) sum += M.orderPower(m, 200, 633, 0);
  near(sum, 1, 1e-4);
});

test('irradiance of a spot integrates to the power in its order', () => {
  const s = { pitch: 1.5, pv: 60, wavelength: 633, aoi: 10, distanceMm: 400, beamMm: 0.5, maxOrder: 2 };
  const order = M.orders(s).list.find((o) => o.m === 1);
  const r = M.spotRadius(order, s);
  const step = 0.05;
  let sum = 0;
  for (let x = -4; x <= 4; x += step) {
    for (let y = -4; y <= 4; y += step) sum += Math.exp(-2 * (x * x + y * y)) * step * step;
  }
  near(M.peakIrradiance(order, s) * sum * r.along * r.across, order.power, 1e-6);
});
