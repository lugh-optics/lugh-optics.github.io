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

  /**
   * A lens's rear surface as a surface of its own, seen in the same direction as the front.
   * `uut.rear` names its shape from outside the lens, so a convex rear bulges down.
   */
  const rearOf = (uut) => ({
    conic: 0, diameter: uut.diameter, radius: uut.rear.radius,
    shape: { flat: 'flat', convex: 'concave', concave: 'convex' }[uut.rear.shape],
  });

  /** Thickness of a lens at its edge. It must not be negative. */
  const edgeThickness = (uut) => uut.thickness + sag(uut, uut.diameter / 2).z - sag(rearOf(uut), uut.diameter / 2).z;

  /** Angle at the camera between the UUT's vertex, which it looks at, and point p. */
  function offAxis(s, p) {
    const a = sub(s.uut, s.camera);
    const b = sub(p, s.camera);
    return Math.abs(Math.atan2(cross(a, b), dot(a, b))) / DEG;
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

  /** Where a ray from `point` along `dir` meets the screen's line from the front, if it does. */
  function landing(screen, point, dir) {
    const axis = along(screen.tilt);
    const face = { x: axis.z, z: -axis.x };
    const closing = -dot(dir, face);
    const path = dot(sub(point, screen), face) / closing;
    if (!(closing > 1e-9 && path > 0)) return {};
    const land = add(point, dir, path);
    return { land, path, u: dot(sub(land, screen), axis) };
  }
  const arrival = (screen, ray) => (!ray.land ? 'away' : Math.abs(ray.u) <= screen.width / 2 + 1e-9 ? 'ok' : 'miss');

  /**
   * Trace the ray that the camera sends to the UUT at distance x from the vertex.
   * status: ok       lands on the screen
   *         miss     crosses the screen's line beyond its edges
   *         away     never reaches the screen's line, or meets it from behind
   *         blocked  the screen is in the way between camera and UUT
   *         unseen   outside the camera's field of view (only if `camera.fov` is set)
   *         hidden   the camera cannot see this point, or the UUT stops the reflection
   */
  function trace(s, x) {
    const { camera, uut, screen } = s;
    const { point, normal } = surfacePoint(uut, x);
    const d = unit(sub(point, camera));
    const cos = -dot(d, normal);
    const ray = { x, point, normal, cos, aoi: Math.acos(Math.min(1, Math.max(-1, cos))) / DEG, dir: null, land: null, u: null };
    if (s.camera.fov && offAxis(s, point) > s.camera.fov / 2 + 1e-9) return { ...ray, status: 'unseen' };
    if (cos <= 1e-9 || rimBlocks(uut, x, camera)) return { ...ray, status: 'hidden' };

    ray.dir = add(d, normal, 2 * cos);
    Object.assign(ray, landing(screen, point, ray.dir));
    const axis = along(screen.tilt);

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
    return { ...ray, status: arrival(screen, ray) };
  }

  /* The ghost is worked out in the lens's own frame: origin at the front vertex, z up. */

  /** Where a ray from p along d meets a surface with its vertex at height z0, within its diameter. */
  function meet(surface, z0, p, d) {
    const c = curvature(surface);
    const k = 1 + surface.conic;
    const z = p.z - z0;
    // The conic is c (x^2 + k z^2) = 2 z
    const A = c * (d.x * d.x + k * d.z * d.z);
    const B = c * (p.x * d.x + k * z * d.z) - d.z;
    const C = c * (p.x * p.x + k * z * z) - 2 * z;
    const root = Math.sqrt(B * B - A * C); // NaN if the ray passes the surface by
    const t = [-C / (B + root), -C / (B - root)]
      .filter((v) => v > 1e-9 && 1 - k * c * (z + v * d.z) > 0 && Math.abs(p.x + v * d.x) <= surface.diameter / 2 + 1e-9)
      .sort((a, b) => a - b)[0];
    if (t === undefined) return null;
    const point = add(p, d, t);
    return { point, normal: unit({ x: -c * point.x, z: 1 - k * c * (point.z - z0) }) };
  }

  /** Snell's law for a ray along d, with the normal facing it. Null past the critical angle. */
  function refract(d, normal, from, to) {
    const r = from / to;
    const cos = -dot(d, normal);
    const k = 1 - r * r * (1 - cos * cos);
    return k < 0 ? null : unit(add({ x: r * d.x, z: r * d.z }, normal, r * cos - Math.sqrt(k)));
  }

  /**
   * Follow the light of a traced front ray that enters the lens, reflects once at the rear
   * surface, and leaves through the front. `rear` and `exit` are the points on the way.
   * status: as for trace(), and
   *         edge     runs into the side of the lens
   *         trapped  is totally reflected inside the front surface
   */
  function ghost(s, front) {
    const { uut, camera, screen } = s;
    const out = { x: front.x, entry: front.point, rear: null, exit: null, dir: null, land: null, u: null };
    if (!front.dir || front.status === 'blocked') return { ...out, status: front.status };
    const u = along(uut.tilt);
    const n = { x: -u.z, z: u.x };
    const inward = (v) => ({ x: dot(v, u), z: dot(v, n) });
    const outward = (v) => ({ x: v.x * u.x + v.z * n.x, z: v.x * u.z + v.z * n.z });
    const place = (p) => add(outward(p), uut, 1);

    const d1 = refract(inward(unit(sub(front.point, camera))), inward(front.normal), 1, uut.index);
    const rear = meet(rearOf(uut), -uut.thickness, inward(sub(front.point, uut)), d1);
    if (!rear) return { ...out, status: 'edge' };
    out.rear = place(rear.point);
    const d2 = add(d1, rear.normal, -2 * dot(d1, rear.normal));
    const exit = meet(uut, 0, rear.point, d2);
    if (!exit) return { ...out, status: 'edge' };
    out.exit = place(exit.point);
    const d3 = refract(d2, { x: -exit.normal.x, z: -exit.normal.z }, uut.index, 1);
    if (!d3) return { ...out, status: 'trapped' };
    out.dir = outward(d3);
    Object.assign(out, landing(screen, out.exit, out.dir));
    if (rimBlocks(uut, exit.point.x, add(out.exit, out.dir, uut.diameter * 1e3))) return { ...out, status: 'hidden' };
    return { ...out, status: arrival(screen, out) };
  }

  /** `count` rays, evenly spaced from x = lo to hi. */
  const spread = (s, count, lo, hi) => Array.from({ length: count }, (_, i) => trace(s, lo + (i * (hi - lo)) / (count - 1)));

  /** How far from the vertex the field of view reaches on one side (-1 or 1), up to the edge. */
  function reach(s, side) {
    const h = s.uut.diameter / 2;
    const sees = (x) => offAxis(s, surfacePoint(s.uut, side * x).point) <= s.camera.fov / 2;
    if (!s.camera.fov || sees(h)) return h;
    let [lo, hi] = [0, h];
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (sees(mid)) lo = mid; else hi = mid;
    }
    return lo;
  }

  /**
   * `count` rays over the part of the UUT that the camera has in view. An odd count always
   * has a central ray, through the vertex, with even spacing on each side of it.
   */
  function fan(s, count) {
    const [lo, hi] = [-reach(s, -1), reach(s, 1)];
    if (count % 2 === 0) return spread(s, count, lo, hi);
    const half = (count + 1) / 2;
    return [...spread(s, half, lo, 0), ...spread(s, half, 0, hi).slice(1)];
  }

  const span = (rays) => {
    if (!rays.length) return null;
    let lo = Infinity;
    let hi = -Infinity;
    rays.forEach((r) => { lo = Math.min(lo, r.u); hi = Math.max(hi, r.u); });
    return { lo, hi, size: hi - lo, mid: (lo + hi) / 2 };
  };

  function analyze(s) {
    const rays = spread(s, SAMPLES, -s.uut.diameter / 2, s.uut.diameter / 2);
    const lands = (r) => r.status === 'ok' || r.status === 'miss';
    const footprint = span(rays.filter(lands));
    const ghosts = s.uut.lens ? rays.map((r) => ghost(s, r)) : [];
    const ghostFootprint = span(ghosts.filter(lands));
    const shared = footprint && ghostFootprint ? Math.min(footprint.hi, ghostFootprint.hi) - Math.max(footprint.lo, ghostFootprint.lo) : 0;
    const share = (status) => rays.filter((r) => r.status === status).length / SAMPLES;
    const center = trace(s, 0);
    return {
      center,
      /** Where the rays land on the screen's line, on the screen or past its edges */
      footprint,
      /** The same for the light that reflected at a lens's rear surface */
      ghostFootprint,
      ghostOnScreen: ghosts.some((r) => r.status === 'ok'),
      /** Part of the front footprint that the ghost's footprint covers */
      overlap: footprint ? Math.max(0, shared) / footprint.size : 0,
      /** The same, as if the screen were not in the camera's way */
      unblocked: span(rays.filter((r) => r.land && r.status !== 'hidden' && r.status !== 'unseen')),
      shares: Object.fromEntries(['ok', 'miss', 'away', 'blocked', 'hidden', 'unseen'].map((k) => [k, share(k)])),
      /** Field of view that would just take in both edges of the UUT */
      fovNeeded: 2 * Math.max(offAxis(s, rays[0].point), offAxis(s, rays[SAMPLES - 1].point)),
      cameraDistance: Math.hypot(center.point.x - s.camera.x, center.point.z - s.camera.z),
      screenDistance: center.land ? center.path : null,
    };
  }

  return { along, add, sag, rearOf, surfaceExists, edgeThickness, surfacePoint, screenEnds, trace, fan, ghost, analyze };
});
