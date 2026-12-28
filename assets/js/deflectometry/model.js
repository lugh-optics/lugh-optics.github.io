/*
 * 2D ray trace of a deflectometer in the XZ plane, camera to UUT to screen.
 * Lengths are in mm and angles in degrees. Z points up, and a tilt turns
 * counterclockwise (from +X towards +Z). With no tilt, the UUT faces up and the
 * screen faces down.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DeflectometryModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEG = Math.PI / 180;
  const SAMPLES = 801; // rays behind the summary numbers, however many are drawn

  const add = (p, d, t) => ({ x: p.x + t * d.x, z: p.z + t * d.z });
  const sub = (p, q) => ({ x: p.x - q.x, z: p.z - q.z });
  const dot = (a, b) => a.x * b.x + a.z * b.z;
  const cross = (a, b) => a.x * b.z - a.z * b.x;
  const unit = (a) => {
    const l = Math.hypot(a.x, a.z);
    return { x: a.x / l, z: a.z / l };
  };
  /** Unit vector along an object tilted by `deg`. */
  const along = (deg) => ({ x: Math.cos(deg * DEG), z: Math.sin(deg * DEG) });

  /** Signed vertex curvature: positive for concave, which rises towards the edge. */
  const curvature = (uut) => (uut.shape === 'flat' ? 0 : (uut.shape === 'concave' ? 1 : -1) / uut.radius);

  /** Conic sag and slope at distance x from the vertex, in the UUT's own frame. */
  function sag(uut, x) {
    const c = curvature(uut);
    const root = Math.sqrt(1 - (1 + uut.conic) * c * c * x * x);
    return { z: (c * x * x) / (1 + root), slope: (c * x) / root };
  }

  /** Does the surface exist, with a finite slope, out to the edge? */
  function surfaceExists(uut) {
    const h = (uut.diameter / 2) * curvature(uut);
    return (1 + uut.conic) * h * h < 1;
  }

  /** Thickness of a lens with a flat back at its edge. It must stay above zero. */
  const edgeThickness = (uut) => uut.thickness + sag(uut, uut.diameter / 2).z;

  /**
   * What the camera's lens sees, as a thin lens at the camera point that looks at the
   * UUT's vertex and focuses there. `width` is the width of the view at the UUT, null if
   * the UUT is too close to focus on.
   */
  function optics(camera, uut) {
    const distance = Math.hypot(uut.x - camera.x, uut.z - camera.z);
    const pupil = camera.focal / camera.fnumber;
    if (distance <= camera.focal) return { distance, pupil, width: null, fov: null };
    const width = (camera.sensor * (distance - camera.focal)) / camera.focal;
    return { distance, pupil, width, fov: (2 * Math.atan(width / 2 / distance)) / DEG };
  }

  /** Is point p inside the camera's field of view? */
  function inView(s, p) {
    const { distance, width } = optics(s.camera, s.uut);
    const axis = unit(sub(s.uut, s.camera));
    const d = sub(p, s.camera);
    const depth = dot(d, axis);
    return depth > 0 && Math.abs(cross(axis, d)) / depth <= width / 2 / distance + 1e-12;
  }

  /** Point and unit normal of the UUT at distance x from its vertex. */
  function surfacePoint(uut, x) {
    const s = sag(uut, x);
    const u = along(uut.tilt);
    const n = { x: -u.z, z: u.x };
    return {
      point: add(add(uut, u, x), n, s.z),
      normal: unit(add({ x: -s.slope * u.x, z: -s.slope * u.z }, n, 1)),
    };
  }

  /**
   * Does the UUT's own rim cut the path between surface point x and point q?
   * A concave conic bulges away from any straight line only once, so it is enough
   * to compare heights at the rim, or at q if q is above the aperture.
   */
  function rimBlocks(uut, x, q) {
    if (uut.shape !== 'concave') return false;
    const u = along(uut.tilt);
    const d = sub(q, uut);
    const local = { x: dot(d, u), z: cross(u, d) };
    if (Math.abs(local.x - x) < 1e-9) return false;
    const edge = Math.sign(local.x - x) * (uut.diameter / 2);
    const end = Math.abs(local.x) < Math.abs(edge) ? local.x : edge;
    if (Math.abs(end - x) < 1e-9) return false;
    const start = sag(uut, x).z;
    const line = start + ((local.z - start) * (end - x)) / (local.x - x);
    return line < sag(uut, end).z - 1e-9;
  }

  const screenEnds = (screen) => [-1, 1].map((s) => add(screen, along(screen.tilt), (s * screen.width) / 2));

  /**
   * Trace the ray that the camera sends to the UUT at distance x from the vertex.
   * status: ok       lands on the screen
   *         miss     crosses the screen's line beyond its edges
   *         away     never reaches the screen's line, or meets it from behind
   *         blocked  the screen is in the way between camera and UUT
   *         unseen   outside the camera's field of view (only if the camera has a lens)
   *         hidden   the camera cannot see this point, or the UUT stops the reflection
   */
  function trace(s, x) {
    const { camera, uut, screen } = s;
    const { point, normal } = surfacePoint(uut, x);
    const d = unit(sub(point, camera));
    const cos = -dot(d, normal);
    const ray = { x, point, cos, aoi: Math.acos(Math.min(1, Math.max(-1, cos))) / DEG, dir: null, land: null, u: null };
    if (s.camera.focal && !inView(s, point)) return { ...ray, status: 'unseen' };
    if (cos <= 1e-9 || rimBlocks(uut, x, camera)) return { ...ray, status: 'hidden' };

    ray.dir = add(d, normal, 2 * cos);
    const axis = along(screen.tilt);
    const face = { x: axis.z, z: -axis.x };

    // Where the reflected ray meets the screen's line
    const closing = -dot(ray.dir, face);
    const t = dot(sub(point, screen), face) / closing;
    if (closing > 1e-9 && t > 0) {
      ray.land = add(point, ray.dir, t);
      ray.u = dot(sub(ray.land, screen), axis);
      ray.path = t;
    }

    // Where the screen cuts the camera's ray, if it does
    const toUut = sub(point, camera);
    const den = cross(toUut, axis);
    if (Math.abs(den) > 1e-12) {
      const f = sub(screen, camera);
      const k = cross(f, axis) / den;
      const w = cross(f, toUut) / den;
      if (k > 0 && k < 1 && Math.abs(w) <= screen.width / 2) {
        return { ...ray, status: 'blocked', stop: add(camera, toUut, k) };
      }
    }
    if (rimBlocks(uut, x, add(point, ray.dir, uut.diameter * 1e3))) return { ...ray, status: 'hidden' };
    if (!ray.land) return { ...ray, status: 'away' };
    return { ...ray, status: Math.abs(ray.u) <= screen.width / 2 + 1e-9 ? 'ok' : 'miss' };
  }

  /** `count` rays, evenly spaced over the UUT's diameter. */
  function fan(s, count) {
    const h = s.uut.diameter / 2;
    return Array.from({ length: count }, (_, i) => trace(s, count === 1 ? 0 : -h + (i * 2 * h) / (count - 1)));
  }

  const span = (rays) => {
    if (!rays.length) return null;
    let lo = Infinity;
    let hi = -Infinity;
    rays.forEach((r) => { lo = Math.min(lo, r.u); hi = Math.max(hi, r.u); });
    return { lo, hi, size: hi - lo, mid: (lo + hi) / 2 };
  };

  /**
   * Distance from the UUT to where neighboring rays cross after reflection, along the
   * central ray (Coddington's tangential equation). Negative: they spread as if from
   * a point behind the UUT. Infinity: they leave parallel.
   */
  function crossing(s) {
    const r = trace(s, 0);
    const from = Math.hypot(r.point.x - s.camera.x, r.point.z - s.camera.z);
    const power = (2 * curvature(s.uut)) / r.cos - 1 / from;
    return Math.abs(power) < 1e-12 ? Infinity : 1 / power;
  }

  /**
   * Width of the patch of screen that one point of the UUT blurs together, because the
   * camera's lens takes in light over its whole pupil. Found at the UUT's vertex.
   */
  function blur(s) {
    const { pupil } = optics(s.camera, s.uut);
    const axis = unit(sub(s.uut, s.camera));
    const [a, b] = [-1, 1].map((k) => trace({ ...s, camera: { x: s.camera.x - (k * axis.z * pupil) / 2, z: s.camera.z + (k * axis.x * pupil) / 2 } }, 0));
    return a.land && b.land && a.status !== 'hidden' && b.status !== 'hidden' ? Math.abs(a.u - b.u) : null;
  }

  function analyze(s) {
    const rays = fan(s, SAMPLES);
    const share = (status) => rays.filter((r) => r.status === status).length / SAMPLES;
    const center = trace(s, 0);
    const [a, b] = [rays[0], rays[SAMPLES - 1]].map((r) => unit(sub(r.point, s.camera)));
    return {
      center,
      /** Where the rays land on the screen's line, on the screen or past its edges */
      footprint: span(rays.filter((r) => r.status === 'ok' || r.status === 'miss')),
      /** The same, as if the screen were not in the camera's way */
      unblocked: span(rays.filter((r) => r.land && r.status !== 'hidden' && r.status !== 'unseen')),
      shares: Object.fromEntries(['ok', 'miss', 'away', 'blocked', 'hidden', 'unseen'].map((k) => [k, share(k)])),
      cameraAngle: Math.abs(Math.atan2(cross(a, b), dot(a, b))) / DEG,
      cameraDistance: Math.hypot(center.point.x - s.camera.x, center.point.z - s.camera.z),
      optics: s.camera.focal ? optics(s.camera, s.uut) : null,
      blur: s.camera.focal ? blur(s) : null,
      screenDistance: center.land ? center.path : null,
      crossing: center.cos > 1e-9 ? crossing(s) : null,
    };
  }

  return { along, add, sag, surfaceExists, edgeThickness, surfacePoint, optics, screenEnds, trace, fan, crossing, analyze };
});
