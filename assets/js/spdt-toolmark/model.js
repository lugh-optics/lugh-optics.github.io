/*
 * SPDT toolmark model: pure functions, no DOM. Lengths are in micrometers unless the
 * name says otherwise; heights and wavelengths are in nanometers.
 * Loaded by the page as `window.SpdtModel` and by tools/spdt-toolmark.test.js in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SpdtModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TAU = 2 * Math.PI;
  const DEG = Math.PI / 180;

  /* ---------- 1. Cutting geometry ---------- */

  /** Feed per revolution (um) from feed rate (mm/min) and spindle speed. */
  const pitchFromFeed = (feedMmMin, rpm) => (feedMmMin / rpm) * 1000;

  /**
   * Cusp left by a round-nosed tool. PV is the exact circular-arc value,
   * R - sqrt(R^2 - (f/2)^2), which tends to f^2 / 8R. Ra and Rq are those of a
   * parabolic cusp of the same PV.
   */
  function cusp(radiusMm, pitchUm) {
    const R = radiusMm * 1000;
    const half = pitchUm / 2;
    if (half >= R) return null; // passes no longer overlap
    // Rationalised form: R - sqrt(R^2 - half^2) loses all its digits for small cusps
    const pvNm = ((half * half) / (R + Math.sqrt(R * R - half * half))) * 1000;
    return cuspStats(pvNm);
  }

  const cuspStats = (pvNm) => ({
    pv: pvNm,
    ra: (4 * pvNm) / (9 * Math.sqrt(3)),
    rq: (2 * pvNm) / (3 * Math.sqrt(5)),
  });

  /** Mean-free cusp height; `turns` is the position across the grooves in pitches. */
  function cuspHeight(turns, pv) {
    const u = turns - Math.round(turns);
    return pv * (4 * u * u - 1 / 3);
  }

  /** Amplitude of the k-th harmonic of cuspHeight (k >= 1). */
  const cuspHarmonic = (k, pv) => ((k % 2 ? -1 : 1) * 4 * pv) / (Math.PI * Math.PI * k * k);

  /* ---------- 2. Interference microscope ---------- */

  const sinc = (x) => (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

  /** Optical resolution (um) by the Sparrow criterion. */
  const sparrow = (wavelengthNm, na) => (0.5 * wavelengthNm) / 1000 / na;

  /**
   * Optical transfer of small surface heights: the diffraction-limited incoherent MTF.
   * `resolution` is the Sparrow limit 0.5 lambda/NA, so the cutoff 2NA/lambda is 1/resolution.
   */
  function opticalTransfer(freq, resolution) {
    const v = Math.abs(freq) * resolution;
    if (v >= 1) return 0;
    return (2 / Math.PI) * (Math.acos(v) - v * Math.sqrt(1 - v * v));
  }

  /** Optics times the averaging over one square pixel. fx, fy in cycles/um. */
  const systemTransfer = (fx, fy, resolution, pixel) =>
    opticalTransfer(Math.hypot(fx, fy), resolution) * sinc(fx * pixel) * sinc(fy * pixel);

  /** Frequency a camera with this pixel pitch reports for a true frequency. */
  const foldFrequency = (f, pixel) => f - Math.round(f * pixel) / pixel;

  /** What the microscope does to the fundamental of the toolmark. */
  function classify(s) {
    const pixel = s.fov / s.pixels;
    const F = 1 / s.pitch;
    const fx = F * Math.cos(s.angle * DEG);
    const fy = F * Math.sin(s.angle * DEG);
    const optical = opticalTransfer(F, s.resolution);
    const transfer = systemTransfer(fx, fy, s.resolution, pixel);
    const ax = foldFrequency(fx, pixel);
    const ay = foldFrequency(fy, pixel);
    const nyquist = (1 / (2 * pixel)) * (1 + 1e-9);
    const aliased = Math.abs(fx) > nyquist || Math.abs(fy) > nyquist;
    const apparent = Math.hypot(ax, ay);
    let state = 'resolved';
    if (optical === 0) state = 'lost';
    else if (aliased) state = 'aliased';
    else if (Math.abs(transfer) < 0.5) state = 'attenuated';
    return {
      pixel, optical, transfer: Math.abs(transfer), state, aliased,
      apparentPitch: apparent > 1e-9 ? 1 / apparent : Infinity,
    };
  }

  /**
   * Returns turns(x, y): position across the spiral groove, in pitches, for a point
   * (um) relative to the center of the field. The field center sits `offsetMm` from the
   * spindle axis, in the direction `angle` from the camera's rows.
   */
  function spiral(s) {
    const r0 = s.offsetMm * 1000;
    const cx = r0 * Math.cos(s.angle * DEG);
    const cy = r0 * Math.sin(s.angle * DEG);
    return function (x, y) {
      const X = cx + x;
      const Y = cy + y;
      return Math.sqrt(X * X + Y * Y) / s.pitch - Math.atan2(Y, X) / TAU;
    };
  }

  /**
   * Returns measure(x, y): height the microscope reports at a pixel center. Each harmonic
   * of the cusp is scaled by the system transfer for the local groove direction, then
   * evaluated at the exact pixel center, so aliasing arises from the sampling itself.
   */
  function microscope(s) {
    const pixel = s.fov / s.pixels;
    const SIZE = 4096;
    const BINS = 45; // the pixel response repeats every 45 degrees of groove direction
    const kMax = Math.min(400, Math.floor(s.pitch / s.resolution));
    const tables = new Array(BINS + 1);
    const turnsAt = spiral(s);
    const cx = s.offsetMm * 1000 * Math.cos(s.angle * DEG);
    const cy = s.offsetMm * 1000 * Math.sin(s.angle * DEG);

    function table(bin) {
      const dir = ((bin / BINS) * Math.PI) / 4;
      const amp = [];
      for (let k = 1; k <= kMax; k++) {
        const f = k / s.pitch;
        amp.push(cuspHarmonic(k, s.pv) *
          systemTransfer(f * Math.cos(dir), f * Math.sin(dir), s.resolution, pixel));
      }
      const t = new Float32Array(SIZE);
      for (let i = 0; i < SIZE; i++) {
        let h = 0;
        for (let k = 1; k <= kMax; k++) h += amp[k - 1] * Math.cos((TAU * ((k * i) % SIZE)) / SIZE);
        t[i] = h;
      }
      return t;
    }

    return function (x, y) {
      if (kMax < 1) return 0;
      const ax = Math.abs(cx + x);
      const ay = Math.abs(cy + y);
      const dir = Math.atan2(Math.min(ax, ay), Math.max(ax, ay));
      const bin = Math.round((dir / (Math.PI / 4)) * BINS);
      const t = tables[bin] || (tables[bin] = table(bin));
      const turns = turnsAt(x, y);
      return t[Math.floor((turns - Math.floor(turns)) * SIZE) % SIZE];
    };
  }

  /** Center of pixel i (um), measured from the center of the field. */
  const pixelCenter = (i, s) => ((i + 0.5) / s.pixels - 0.5) * s.fov;

  /** Full camera frame, row by row. */
  function frame(s) {
    const n = s.pixels;
    const measure = microscope(s);
    const out = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      const y = pixelCenter(j, s);
      for (let i = 0; i < n; i++) out[j * n + i] = measure(pixelCenter(i, s), y);
    }
    return out;
  }

  /** ISO 25178 height parameters of a levelled map, in the unit of its heights. */
  function heightParameters(map) {
    const n = map.length;
    let mean = 0;
    for (const v of map) mean += v / n;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    let s4 = 0;
    let Sp = 0;
    let Sv = 0;
    for (const v of map) {
      const d = v - mean;
      s1 += Math.abs(d);
      s2 += d * d;
      s3 += d * d * d;
      s4 += d * d * d * d;
      if (d > Sp) Sp = d;
      if (-d > Sv) Sv = -d;
    }
    const Sq = Math.sqrt(s2 / n);
    return {
      Sq, Ssk: Sq ? s3 / n / Sq ** 3 : null, Sku: Sq ? s4 / n / Sq ** 4 : null,
      Sp, Sv, Sz: Sp + Sv, Sa: s1 / n,
    };
  }

  /* ---------- 3. Diffraction ---------- */

  /** Share of the reflected light in order m, for a perfectly reflecting phase grating. */
  function orderPower(m, pv, wavelengthNm, aoiDeg) {
    const N = 4096;
    const scale = (4 * Math.PI * Math.cos(aoiDeg * DEG)) / wavelengthNm;
    let re = 0;
    let im = 0;
    for (let i = 0; i < N; i++) {
      const u = i / N;
      const p = scale * cuspHeight(u, pv) - TAU * ((m * i) % N) / N;
      re += Math.cos(p);
      im += Math.sin(p);
    }
    return (re * re + im * im) / (N * N);
  }

  /**
   * Orders of the toolmark grating on a flat detector `distanceMm` away, facing the
   * specular beam. Plane of incidence is across the grooves. Positions in mm from the
   * specular spot; null when the order never reaches the detector plane.
   */
  function orders(s) {
    const ti = s.aoi * DEG;
    const ratio = s.wavelength / 1000 / s.pitch;
    const list = [];
    const lo = Math.ceil((-1 - Math.sin(ti)) / ratio);
    const hi = Math.floor((1 - Math.sin(ti)) / ratio);
    for (let m = Math.max(lo, -s.maxOrder); m <= Math.min(hi, s.maxOrder); m++) {
      const sin = Math.sin(ti) + m * ratio;
      if (Math.abs(sin) >= 1) continue;
      const tm = Math.asin(sin);
      const dev = tm - ti;
      list.push({
        m, angle: tm / DEG, deviation: dev / DEG,
        x: Math.abs(dev) < 89 * DEG ? s.distanceMm * Math.tan(dev) : null,
        power: orderPower(m, s.pv, s.wavelength, s.aoi),
      });
    }
    return { list, lowest: lo, highest: hi };
  }

  /** 1/e^2 radii (mm) of an order's spot on the detector: along and across the orders. */
  function spotRadius(order, s) {
    const w0 = s.beamMm / 2;
    const div = s.wavelength * 1e-6 / (Math.PI * w0);
    const ci = Math.cos(s.aoi * DEG);
    const cm = Math.cos(order.angle * DEG);
    const cd = Math.cos(order.deviation * DEG);
    return {
      along: Math.hypot((w0 * cm) / ci / cd, (div * (ci / cm) * s.distanceMm) / (cd * cd)),
      across: Math.hypot(w0, (div * s.distanceMm) / cd),
    };
  }

  /** Irradiance at the center of an order's spot (1/mm^2), as a fraction of the reflected power. */
  function peakIrradiance(order, s) {
    const r = spotRadius(order, s);
    return (2 * order.power) / (Math.PI * r.along * r.across);
  }

  return {
    pitchFromFeed, cusp, cuspStats, cuspHeight, cuspHarmonic, sinc, sparrow, opticalTransfer,
    systemTransfer, foldFrequency, classify, spiral, microscope, pixelCenter, frame, heightParameters,
    orderPower, orders, spotRadius, peakIrradiance,
  };
});
