/*
 * Laser truss between a Primary Plane and a Secondary Plane.
 * Lengths are in mm and angles in degrees unless a name says otherwise. The
 * origin is the center of the aligned Primary Plane, and Z points at the
 * Secondary Plane. Only the Primary Plane moves, and it turns about its center.
 */
(function (root) {
  'use strict';

  const PRIMARY_RADIUS = 4000;
  const SECONDARY_RADIUS = 500;
  const SEPARATION = 10000;
  const RAD = Math.PI / 180;
  const ARCSEC = RAD / 3600;

  const ring = (angles, r, z) => angles.map((a) => ({ angle: a, x: r * Math.cos(a * RAD), y: r * Math.sin(a * RAD), z }));
  const PRIMARY = ring([0, 60, 120, 180, 240, 300], PRIMARY_RADIUS, 0);

  // `to[i]` is the Secondary node that the laser from Primary node i ends on
  const layout = (angles, to) => ({ secondary: ring(angles, SECONDARY_RADIUS, SEPARATION), to });
  const LAYOUTS = {
    // Neighboring lasers never share a node. Six wirings allow that with these counts, two of them cannot
    // tell all six motions apart, and this one has the largest smallest singular value of the other four.
    '1-2-3': layout([0, 120, 240], [2, 0, 2, 1, 2, 1]),
    '1-1-1-1-1-1': layout([0, 60, 120, 180, 240, 300], [0, 1, 2, 3, 4, 5]),
  };

  /** Turn about the fixed X axis, then Y, then Z (radians), then shift. */
  function move(p, m) {
    const [cx, sx, cy, sy, cz, sz] = [m.rx, m.ry, m.rz].flatMap((a) => [Math.cos(a), Math.sin(a)]);
    const y1 = p.y * cx - p.z * sx;
    const z1 = p.y * sx + p.z * cx;
    const x2 = p.x * cy + z1 * sy;
    const z2 = -p.x * sy + z1 * cy;
    return { x: x2 * cz - y1 * sz + m.x, y: x2 * sz + y1 * cz + m.y, z: z2 + m.z };
  }

  /** A pose as typed (mm and arcsec) in mm and radians. `gain` enlarges it for drawing. */
  const motion = (pose, gain = 1) => ({
    x: pose.x * gain, y: pose.y * gain, z: pose.z * gain,
    rx: pose.rx * ARCSEC * gain, ry: pose.ry * ARCSEC * gain, rz: pose.rz * ARCSEC * gain,
  });

  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  /** Each laser's aligned and present length (mm), and the change (um). */
  function lengths(name, pose) {
    const { secondary, to } = LAYOUTS[name];
    const m = motion(pose);
    return PRIMARY.map((p, i) => {
      const s = secondary[to[i]];
      const aligned = distance(p, s);
      const now = distance(move(p, m), s);
      return { primary: i, secondary: to[i], aligned, now, change: (now - aligned) * 1000 };
    });
  }

  const api = { PRIMARY_RADIUS, SECONDARY_RADIUS, SEPARATION, PRIMARY, LAYOUTS, motion, move, lengths };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LaserTrussModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
