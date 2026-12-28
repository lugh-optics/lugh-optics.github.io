/* Page logic for the deflectometry raytracer. The ray trace is in model.js. */
(function () {
  'use strict';

  const M = window.DeflectometryModel;
  const $ = (id) => document.getElementById('dfl-' + id);

  // The first two follow Fig. 2 of Jeong et al. (2023). The camera position and lens thicknesses are read off the figure.
  const COMMON = {
    camX: 110, camZ: 360, uutX: 0, uutZ: 0, uutTilt: 0, diameter: 50.8, scrTilt: 0, scrW: 376,
    fov: 10,
  };
  const EXAMPLES = {
    convex: { name: 'Plano-convex lens', ...COMMON, setup: 'lens', shape: 'convex', flat: 'no', radius: 257.5, thickness: 4, scrX: -155, scrZ: 480 },
    concave: { name: 'Plano-concave lens', ...COMMON, setup: 'lens', shape: 'concave', flat: 'no', radius: 200, thickness: 9, scrX: -190, scrZ: 100 },
    flat: { name: 'Flat mirror', ...COMMON, setup: 'mirror', flat: 'yes', scrX: -120, scrZ: 300 },
  };

  const pos = (key, joins, name, axis) => ({
    key, unit: 'mm', min: -10000, max: 10000, label: `${name} ${axis}`, ...(joins ? { joins } : { pair: `${name} X / Z` }),
  });
  const FIELDS = [
    { key: 'setup', label: 'Setup', list: { lens: 'Lens', mirror: 'Mirror' } },
    pos('camX', null, 'Camera', 'X'), pos('camZ', 'camX', 'Camera', 'Z'),
    pos('uutX', null, 'UUT', 'X'), pos('uutZ', 'uutX', 'UUT', 'Z'),
    pos('scrX', null, 'Screen', 'X'), pos('scrZ', 'scrX', 'Screen', 'Z'),
    { key: 'shape', label: 'UUT surface', list: { convex: 'Convex', concave: 'Concave' }, off: () => state.flat === 'yes' },
    { key: 'flat', list: { no: 0, yes: 0 }, hidden: true }, // the button beside the radius
    { key: 'radius', label: 'Radius of curvature', unit: 'mm', min: 1, max: 1e6, off: () => state.flat === 'yes' },
    { key: 'diameter', label: 'UUT diameter', unit: 'mm', min: 0.1, max: 10000, slider: [5, 1000], log: true },
    { key: 'thickness', label: 'Center thickness', unit: 'mm', min: 0.01, max: 10000, slider: [0.5, 200], log: true, off: () => state.setup !== 'lens' },
    { key: 'uutTilt', label: 'UUT tilt', unit: '°', min: -90, max: 90, slider: [-45, 45], step: 0.1 },
    { key: 'scrTilt', label: 'Screen tilt', unit: '°', min: -180, max: 180, slider: [-90, 90], step: 0.5 },
    { key: 'scrW', label: 'Screen width', unit: 'mm', min: 1, max: 10000, slider: [10, 2000], log: true },
    { key: 'fov', label: 'Camera FoV (full angle)', unit: '°', min: 0.1, max: 170, slider: [1, 90], step: 0.1 },
    { key: 'rays', label: 'Rays drawn', unit: '', min: 3, max: 101, slider: [3, 51], step: 2, integer: true, home: 'side-field' },
  ];
  const DEFAULTS = { rays: 7, ...EXAMPLES.convex };
  delete DEFAULTS.name;

  const state = {};
  const controls = {};

  /* ---------- Small helpers ---------- */

  function el(tag, attrs, ...children) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
    e.append(...children);
    return e;
  }
  const NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
    if (text !== undefined) e.textContent = text;
    return e;
  }
  const minus = (v) => String(v).replace('-', '−');
  /** One decimal place, without a negative zero. */
  const mm = (v) => (Math.abs(v) < 0.05 ? 0 : v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).replace('-', '−');
  const num = (v) => minus(Number(v.toPrecision(3)).toLocaleString('en-US', { maximumSignificantDigits: 3 }));
  /** Whole percent, but never 0% or 100% for something that is not quite. */
  const percent = (p) => (p > 0 && p < 0.01 ? '<1%' : p < 1 && p > 0.99 ? '>99%' : Math.round(p * 100) + '%');

  function ticks(lo, hi, count) {
    const raw = (hi - lo) / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].find((s) => s * mag >= raw) * mag;
    const out = [];
    for (let i = Math.ceil(lo / step); i * step <= hi; i++) out.push(Number((i * step).toPrecision(8)));
    return out;
  }

  /* ---------- Inputs ---------- */

  const accepts = (f, v) => Number.isFinite(v) && v >= f.min && v <= f.max && (!f.integer || Number.isInteger(v));
  const toSlider = (f, v) => (f.log ? Math.log(v) : v);
  const fromSlider = (f, v) => (f.log ? Number(Math.exp(v).toPrecision(3)) : Number(v.toFixed(2)));

  function change(values, source) {
    Object.assign(state, values);
    sync(source);
  }

  function buildField(f) {
    if (f.hidden) return '';
    const id = 'dfl-in-' + f.key;
    if (f.list) {
      const s = el('select', { id }, ...Object.entries(f.list).map(([v, t]) => el('option', { value: v }, t)));
      s.addEventListener('change', () => change({ [f.key]: s.value }));
      controls[f.key] = { f, input: s };
      return el('div', { class: 'spdt-field' }, el('label', { for: id }, f.label), s);
    }

    const input = el('input', { id, type: 'number', step: 'any', min: f.min, max: f.max, inputmode: f.min < 0 ? 'text' : 'decimal' });
    if (f.pair || f.joins) input.setAttribute('aria-label', f.label);
    const hint = f.joins ? controls[f.joins].hint : el('p', { class: 'spdt-hint', role: 'status', hidden: '' });
    const c = (controls[f.key] = { f, input, hint });
    const range = `Allowed: ${f.integer ? 'whole numbers, ' : ''}${minus(f.min)} to ${minus(f.max)}${f.unit === '°' ? '' : ' '}${f.unit}`.trim();
    input.addEventListener('input', () => {
      const v = input.valueAsNumber;
      const ok = accepts(f, v);
      input.setAttribute('aria-invalid', String(!ok));
      hint.hidden = ok;
      hint.textContent = ok ? '' : `${range}.`;
      if (ok) change({ [f.key]: v }, input);
    });
    input.addEventListener('change', () => { // drop a value that was out of range, and say so
      if (input.getAttribute('aria-invalid') === 'true') hint.textContent = `${range}. Kept ${minus(state[f.key])}.`;
      sync();
    });
    if (f.joins) {
      controls[f.joins].input.after(input);
      return '';
    }
    const box = el('div', { class: 'spdt-field' }, el('label', { for: id }, f.pair || f.label),
      el('div', { class: 'spdt-input' }, input, el('span', {}, f.unit)));
    if (f.key === 'radius') {
      c.flat = el('button', { type: 'button', class: 'spdt-btn' }, 'Flat');
      c.flat.addEventListener('click', () => {
        hint.hidden = true;
        change({ flat: state.flat === 'yes' ? 'no' : 'yes' });
      });
      input.parentElement.append(c.flat);
    }
    if (f.slider) {
      const [lo, hi] = f.slider.map((v) => toSlider(f, v));
      c.slider = el('input', { type: 'range', min: lo, max: hi, step: f.step || (hi - lo) / 1000, 'aria-label': f.label + ' slider' });
      c.slider.addEventListener('input', () => {
        hint.hidden = true;
        change({ [f.key]: fromSlider(f, Number(c.slider.value)) }, c.slider);
      });
      box.append(c.slider);
    }
    box.append(hint);
    return box;
  }

  /** Write the state into the controls, except the one being used, then redraw. */
  function sync(source) {
    Object.entries(controls).forEach(([key, c]) => {
      if (c.input !== source) {
        c.input.value = state[key];
        if (!c.f.list) c.input.setAttribute('aria-invalid', 'false');
      }
      if (c.slider) {
        if (c.slider !== source) c.slider.value = toSlider(c.f, state[key]);
        c.slider.setAttribute('aria-valuetext', `${state[key]} ${c.f.unit}`);
      }
      if (c.f.off) [c.input, c.slider].filter(Boolean).forEach((i) => { i.disabled = c.f.off(); });
      if (c.flat) {
        c.flat.setAttribute('aria-pressed', String(state.flat === 'yes'));
        c.input.placeholder = '∞';
        if (state.flat === 'yes') c.input.value = '';
      }
    });
    schedule();
  }

  function readHash() {
    Object.assign(state, DEFAULTS);
    const q = new URLSearchParams(location.hash.slice(1));
    if (!q.has('camX')) return;
    FIELDS.forEach((f) => {
      const raw = q.get(f.key);
      if (raw === null) return;
      if (f.list) {
        if (Object.prototype.hasOwnProperty.call(f.list, raw)) state[f.key] = raw;
      } else if (raw !== '' && accepts(f, Number(raw))) state[f.key] = Number(raw);
    });
  }
  function writeHash() {
    const q = new URLSearchParams(FIELDS.map((f) => [f.key, state[f.key]]));
    history.replaceState(history.state, '', '#' + q);
  }

  /** Does the ray reach the UUT, and does its reflection reach the screen's line? */
  const hits = (r) => !['blocked', 'hidden', 'unseen'].includes(r.status);
  const lands = (r) => r.status === 'ok' || r.status === 'miss';

  /* ---------- Layout drawing ---------- */

  /** Same scale on both axes. `box` is {x0, x1, z0, z1} in mm, `m` the margins in pixels. */
  function makeView(box, W, H, m) {
    const w = W - m.l - m.r;
    const h = H - m.t - m.b;
    const k = Math.min(w / (box.x1 - box.x0), h / (box.z1 - box.z0));
    const cx = (box.x0 + box.x1) / 2;
    const cz = (box.z0 + box.z1) / 2;
    return {
      k, W, H, m,
      X: (x) => m.l + w / 2 + (x - cx) * k,
      Y: (z) => m.t + h / 2 - (z - cz) * k,
      x: [cx - w / 2 / k, cx + w / 2 / k],
      z: [cz - h / 2 / k, cz + h / 2 / k],
    };
  }

  function boxOf(points, pad) {
    const xs = points.map((p) => p.x);
    const zs = points.map((p) => p.z);
    const b = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
    const d = pad * Math.max(b.x1 - b.x0, b.z1 - b.z0);
    return { x0: b.x0 - d, x1: b.x1 + d, z0: b.z0 - d, z1: b.z1 + d };
  }

  function layoutBox(s, r) {
    const [a, b] = M.screenEnds(s.screen);
    const edge = [-1, 1].map((k) => M.surfacePoint(s.uut, (k * s.uut.diameter) / 2).point);
    const objects = [s.camera, ...edge, a, b];
    const box = boxOf(objects, 0);
    // Show where rays pass the screen, unless that is so far that the setup would shrink to a dot
    const reach = 0.6 * Math.max(box.x1 - box.x0, box.z1 - box.z0);
    const u = M.along(s.screen.tilt);
    const f = r.footprint;
    const ends = !f ? [] : [f.lo, f.hi].map((v) => M.add(s.screen, u, Math.max(-s.screen.width / 2 - reach, Math.min(s.screen.width / 2 + reach, v))));
    return boxOf([...objects, ...ends], 0.08);
  }

  const line = (v, p, q, cls) => svg('line', { class: cls, x1: v.X(p.x), y1: v.Y(p.z), x2: v.X(q.x), y2: v.Y(q.z) });

  function axes(v) {
    const g = svg('g', { class: 'dfl-axes' });
    const { m, W, H } = v;
    ticks(...v.x, W < 460 ? 4 : 7).forEach((x) => {
      g.append(svg('line', { x1: v.X(x), x2: v.X(x), y1: m.t, y2: H - m.b }));
      g.append(svg('text', { x: v.X(x), y: H - m.b + 16, 'text-anchor': 'middle' }, minus(x)));
    });
    ticks(...v.z, 6).forEach((z) => {
      g.append(svg('line', { x1: m.l, x2: W - m.r, y1: v.Y(z), y2: v.Y(z) }));
      g.append(svg('text', { x: m.l - 6, y: v.Y(z) + 4, 'text-anchor': 'end' }, minus(z)));
    });
    g.append(svg('text', { x: (m.l + W - m.r) / 2, y: H - 4, 'text-anchor': 'middle' }, 'X (mm)'));
    const mid = (m.t + H - m.b) / 2;
    g.append(svg('text', { x: 11, y: mid, 'text-anchor': 'middle', transform: `rotate(-90 11 ${mid})` }, 'Z (mm)'));
    return g;
  }

  /** The UUT's front surface and body. A lens has its real thickness; a mirror's is made up. */
  function part(v, uut) {
    const h = uut.diameter / 2;
    const top = Array.from({ length: 81 }, (_, i) => M.surfacePoint(uut, -h + (i * h) / 40).point);
    const u = M.along(uut.tilt);
    const down = { x: u.z, z: -u.x };
    const depth = uut.lens ? uut.thickness : 0.12 * uut.diameter - Math.min(0, M.sag(uut, h).z);
    const base = [h, -h].map((x) => M.add(M.add(uut, u, x), down, depth));
    const path = (pts) => 'M' + pts.map((p) => `${v.X(p.x).toFixed(2)} ${v.Y(p.z).toFixed(2)}`).join('L');
    const g = svg('g');
    g.append(svg('path', { class: 'dfl-body', d: path([...top, ...base]) + 'Z' }), svg('path', { class: 'dfl-surface', d: path(top) }));
    return g;
  }

  /** The camera's field of view, from the camera to just past the UUT. */
  function viewCone(v, s, r) {
    const distance = r.cameraDistance;
    const half = Math.tan((s.camera.fov * Math.PI) / 360);
    const d = { x: (s.uut.x - s.camera.x) / distance, z: (s.uut.z - s.camera.z) / distance };
    const far = distance + 0.3 * s.uut.diameter;
    const middle = M.add(s.camera, d, far);
    const ends = [-1, 1].map((k) => M.add(middle, { x: -d.z, z: d.x }, k * half * far));
    return svg('path', { class: 'dfl-view', d: 'M' + [s.camera, ...ends].map((p) => `${v.X(p.x)} ${v.Y(p.z)}`).join('L') + 'Z' });
  }

  function rayLines(v, s, rays) {
    const g = svg('g');
    const far = 3 * Math.max(v.x[1] - v.x[0], v.z[1] - v.z[0]);
    // The central ray goes last, on top of the others
    rays.map((r, i) => [r, i]).sort(([a], [b]) => Math.abs(b.x) - Math.abs(a.x)).forEach(([r, i]) => {
      const put = (e) => { e.dataset.ray = i; g.append(e); };
      const cls = 'dfl-ray' + (r.status === 'ok' ? '' : ' lost') + (Math.abs(r.x) < 1e-9 ? ' center' : '');
      if (r.status === 'hidden' || r.status === 'unseen') return;
      put(line(v, s.camera, r.stop || r.point, cls));
      if (r.stop) return;
      const end = r.land && r.path < far ? r.land : M.add(r.point, r.dir, far);
      put(line(v, r.point, end, cls));
      [r.point, ...(end === r.land ? [end] : [])].forEach((p) => put(svg('circle', { class: 'dfl-end', cx: v.X(p.x), cy: v.Y(p.z), r: 4.5 })));
      if (r.status === 'miss') g.append(svg('circle', { class: 'dfl-lost-dot', cx: v.X(end.x), cy: v.Y(end.z), r: 2.5 }));
    });
    return g;
  }

  /** Ray numbers, as in the table. Left out where they would run into each other. */
  function numbers(rays, place, gap) {
    let last = null;
    return rays.map((r, i) => {
      const p = place(r);
      if (!p || (last && Math.hypot(p.x - last.x, p.y - last.y) < gap)) return '';
      last = p;
      return svg('text', { class: 'dfl-number', x: p.x, y: p.y, 'text-anchor': 'middle' }, String(i + 1));
    }).filter(Boolean);
  }

  function clipTo(v, id, ...children) {
    const { m, W, H } = v;
    const clip = svg('clipPath', { id });
    clip.append(svg('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b }));
    const g = svg('g', { 'clip-path': `url(#${id})` });
    g.append(...children);
    return [clip, g];
  }

  let view = null; // of the main drawing
  let drag = null;
  const handles = {};

  function drawLayout(s, r, rays) {
    const root = $('layout');
    const W = Math.max(260, root.parentElement.clientWidth);
    const H = Math.round(Math.min(560, Math.max(380, W * 0.95)));
    // The scale stays put during a drag, so the object keeps up with the pointer
    if (!drag || !view) view = makeView(layoutBox(s, r), W, H, { l: 50, r: 10, t: 10, b: 38 });
    const v = view;
    root.setAttribute('viewBox', `0 0 ${W} ${H}`);
    root.setAttribute('height', H);

    const [a, b] = M.screenEnds(s.screen);
    const u = M.along(s.screen.tilt);
    const back = { x: -u.z, z: u.x };
    const off = 5 / v.k; // the screen's housing, drawn on its back
    const corners = [a, b, M.add(b, back, off), M.add(a, back, off)];
    const screen = svg('g');
    screen.append(svg('path', { class: 'dfl-housing', d: 'M' + corners.map((p) => `${v.X(p.x)} ${v.Y(p.z)}`).join('L') + 'Z' }), line(v, a, b, 'dfl-screen'));

    const d = Math.atan2(v.Y(s.uut.z) - v.Y(s.camera.z), v.X(s.uut.x) - v.X(s.camera.x)) * (180 / Math.PI);
    const camera = svg('g', { class: 'dfl-camera', transform: `translate(${v.X(s.camera.x)} ${v.Y(s.camera.z)}) rotate(${d})` });
    camera.append(svg('rect', { x: -24, y: -8, width: 16, height: 16, rx: 2 }), svg('path', { d: 'M-8 -4L0 -7V7L-8 4Z' }));

    $('scene').replaceChildren(axes(v), ...clipTo(v, 'dfl-clip', viewCone(v, s, r), rayLines(v, s, rays), part(v, s.uut), screen, camera));

    const place = { cam: [s.camera, 0, -34], uut: [s.uut, 0, 30], scr: [s.screen, 0, -14] };
    Object.entries(handles).forEach(([key, h]) => {
      const [p, dx, dy] = place[key];
      const [x, y] = [v.X(p.x), v.Y(p.z)];
      h.setAttribute('transform', `translate(${x} ${y})`);
      const label = h.querySelector('text');
      label.textContent = `${OBJECTS[key][0]} (${[p.x, p.z].map((c) => minus(Number(c.toFixed(1)))).join(', ')})`;
      const half = label.getComputedTextLength() / 2 + 4;
      label.setAttribute('x', Math.max(v.m.l + half - x, Math.min(W - v.m.r - half - x, dx)));
      label.setAttribute('y', Math.max(v.m.t + 12 - y, Math.min(H - v.m.b - 6 - y, dy)));
    });
  }

  /** Large enough to see the rays bounce, like the dashed box in Fig. 2 of the paper. */
  function drawCloseUp(s, r, rays) {
    const root = $('close');
    const W = Math.max(220, root.parentElement.clientWidth);
    const H = 210;
    const c = { x: s.uut.x, z: s.uut.z };
    const h = 0.6 * s.uut.diameter;
    const n = { x: -Math.sin((s.uut.tilt * Math.PI) / 180), z: Math.cos((s.uut.tilt * Math.PI) / 180) };
    const mid = M.add(c, n, 0.22 * s.uut.diameter);
    const v = makeView({ x0: mid.x - h, x1: mid.x + h, z0: mid.z - 0.7 * h, z1: mid.z + 0.7 * h }, W, H, { l: 1, r: 1, t: 1, b: 1 });
    root.setAttribute('viewBox', `0 0 ${W} ${H}`);
    root.setAttribute('height', H);
    root.replaceChildren(...clipTo(v, 'dfl-clip-close', viewCone(v, s, r), rayLines(v, s, rays), part(v, s.uut),
        ...numbers(rays, (q) => (hits(q) ? { x: v.X(q.point.x) - 14 * n.x, y: v.Y(q.point.z) + 14 * n.z + 4 } : null), 16)),
      svg('rect', { class: 'dfl-frame', x: 0.5, y: 0.5, width: W - 1, height: H - 1 }));
  }

  /** The screen's line laid out flat, with the footprint and the rays on it. */
  function drawStrip(s, r, rays) {
    const root = $('strip');
    const W = Math.max(220, root.parentElement.clientWidth);
    const H = 98;
    root.setAttribute('viewBox', `0 0 ${W} ${H}`);
    root.setAttribute('height', H);
    const half = s.screen.width / 2;
    const f = r.footprint;
    const reach = 3 * half;
    const lo = Math.min(-half, f ? Math.max(-reach, f.lo) : 0);
    const hi = Math.max(half, f ? Math.min(reach, f.hi) : 0);
    const X = (u) => 14 + ((u - lo) / (hi - lo)) * (W - 28);
    const at = (u) => X(Math.max(lo, Math.min(hi, u)));
    const out = [svg('rect', { class: 'dfl-strip-screen', x: X(-half), y: 20, width: X(half) - X(-half), height: 36 })];
    if (f) {
      out.push(svg('rect', { class: 'dfl-strip-foot', x: at(f.lo), y: 20, width: Math.max(1, at(f.hi) - at(f.lo)), height: 36 }));
      rays.forEach((q, i) => {
        if (!lands(q) || q.u < lo - 1e-9 || q.u > hi + 1e-9) return;
        out.push(svg('line', { 'data-ray': i, class: 'dfl-ray' + (q.status === 'ok' ? '' : ' lost') + (Math.abs(q.x) < 1e-9 ? ' center' : ''), x1: X(q.u), x2: X(q.u), y1: 14, y2: 62 }));
      });
    }
    ticks(lo, hi, 4).forEach((u) => {
      out.push(svg('line', { class: 'dfl-strip-tick', x1: X(u), x2: X(u), y1: 64, y2: 68 }));
      out.push(svg('text', { x: Math.max(16, Math.min(W - 16, X(u))), y: 81, 'text-anchor': 'middle' }, minus(u)));
    });
    out.push(svg('text', { x: W / 2, y: 96, 'text-anchor': 'middle' }, 'Distance from screen center (mm)'));
    out.push(...numbers(rays.filter(() => f), (q) => (lands(q) && q.u >= lo - 1e-9 && q.u <= hi + 1e-9 ? { x: X(q.u), y: 11 } : null), 14));
    root.replaceChildren(...out);
  }

  /* ---------- Coordinates under the pointer ---------- */

  function segmentDistance(px, py, l) {
    const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k) => l[k].baseVal.value);
    const [dx, dy] = [x2 - x1, y2 - y1];
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
  }

  /** Point out one ray in every drawing and in the table; null for none. */
  function highlight(i) {
    document.querySelectorAll('.dfl .hot').forEach((e) => e.classList.remove('hot'));
    if (i !== null) document.querySelectorAll(`.dfl [data-ray="${i}"]`).forEach((e) => e.classList.add('hot'));
  }

  function describe([n, ux, uz, sx, sz, , , result]) {
    const at = (name, x, z) => (x === null ? '' : `\n${name}  X ${minus(fixed(x))}  Z ${minus(fixed(z))}`);
    return `Ray ${n}${result === SAYS.ok ? '' : ` (${result.toLowerCase()})`}${at('UUT', ux, uz)}${at('Screen', sx, sz)}`;
  }

  function watch(root) {
    const tip = el('div', { class: 'spdt-tip', hidden: '' });
    root.after(tip);
    const clear = () => {
      if (!tip.hidden) highlight(null);
      tip.hidden = true;
    };
    const look = (e) => {
      if (drag) return clear();
      const box = root.getBoundingClientRect();
      const [px, py] = [e.clientX - box.left, e.clientY - box.top]; // drawn at one unit per pixel
      let best = { d: e.pointerType === 'touch' ? 24 : 12 };
      root.querySelectorAll('line[data-ray]').forEach((l) => {
        const d = segmentDistance(px, py, l);
        if (d < best.d) best = { d, i: Number(l.dataset.ray) };
      });
      if (best.i === undefined) return clear();
      highlight(best.i);
      tip.textContent = describe(rayTable[best.i]);
      tip.hidden = false;
      const left = px + 14 + tip.offsetWidth > box.width ? px - tip.offsetWidth - 14 : px + 14;
      tip.style.left = `${Math.max(0, Math.min(box.width - tip.offsetWidth, left))}px`;
      tip.style.top = `${Math.max(0, Math.min(box.height - tip.offsetHeight, py + 14))}px`;
      return undefined;
    };
    root.addEventListener('pointermove', look);
    root.addEventListener('pointerdown', look);
    root.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') clear(); }); // a tap keeps it open
    clears.push(clear);
  }
  const clears = [];

  /* ---------- Moving objects by hand ---------- */

  const OBJECTS = { scr: ['Screen', 'scrX', 'scrZ'], uut: ['UUT', 'uutX', 'uutZ'], cam: ['Camera', 'camX', 'camZ'] };
  const limit = (v) => Math.max(-10000, Math.min(10000, v));

  function buildHandles() {
    const root = $('layout');
    Object.entries(OBJECTS).forEach(([key, [name, kx, kz]]) => {
      const h = svg('g', { class: 'dfl-handle', tabindex: 0, role: 'button', 'aria-label': `${name}. Drag, or press the arrow keys to move it by 1 mm, or 10 mm with Shift` });
      h.append(svg('circle', { class: 'hit', r: 22 }), svg('circle', { class: 'dot', r: 5 }), svg('text', { 'text-anchor': 'middle' }, name));
      h.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        drag = { id: e.pointerId, px: e.clientX, py: e.clientY, x: state[kx], z: state[kz] };
        h.setPointerCapture(e.pointerId);
      });
      h.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const x = limit(Math.round(drag.x + (e.clientX - drag.px) / view.k));
        const z = limit(Math.round(drag.z - (e.clientY - drag.py) / view.k));
        if (e.clientX !== drag.px || e.clientY !== drag.py) change({ [kx]: x, [kz]: z });
      });
      const end = () => { if (drag) { drag = null; schedule(); } };
      h.addEventListener('pointerup', end);
      h.addEventListener('pointercancel', end);
      h.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
        if (!step) return;
        e.preventDefault();
        const by = e.shiftKey ? 10 : 1;
        change({ [kx]: limit(state[kx] + by * step[0]), [kz]: limit(state[kz] + by * step[1]) });
      });
      handles[key] = h;
      root.append(h);
    });
  }

  /* ---------- Results ---------- */

  function verdict(s, r) {
    const { ok, miss, away, blocked, hidden, unseen } = r.shares;
    const howMuch = (p) => (p === 1 ? 'All' : percent(p));
    const lines = [];
    const f = r.footprint;
    if (unseen > 0) lines.push(`${percent(unseen)} of the UUT is outside the camera's field of view.`);
    if (miss > 0 && f) {
      const half = s.screen.width / 2;
      const past = Math.max(0, -half - f.lo, f.hi - half);
      lines.push(`${howMuch(miss)} of the UUT sends its rays past the screen, by up to ${mm(past)} mm.`);
    }
    if (away > 0) lines.push(`${howMuch(away)} of the UUT reflects away from the front of the screen.`);
    if (blocked > 0) lines.push(`The screen stands between the camera and ${blocked === 1 ? 'all' : percent(blocked)} of the UUT.`);
    if (hidden > 0) lines.push(`${howMuch(hidden)} of the UUT is out of the camera's sight, or its own rim stops the light.`);
    const title = ok === 1 ? 'The whole UUT can be measured.' : ok === 0 ? 'No ray reaches the screen.' : `${percent(ok)} of the UUT can be measured.`;
    if (ok === 1) lines.push('The camera sees all of it, and every ray lands on the screen.');
    $('verdict').replaceChildren(el('b', {}, title), lines.join(' '));
  }

  function stats(s, r) {
    const f = r.footprint;
    const across = r.crossing === null ? '–' : !Number.isFinite(r.crossing) || r.crossing > 1e6 ? 'Parallel' : r.crossing < 0 ? 'Never (spreading)' : `${mm(r.crossing)} mm from UUT`;
    const items = [
      ['Footprint on screen', f ? `${mm(f.size)} mm` : '–'],
      ['Footprint / UUT diameter', f ? `${num(f.size / s.uut.diameter)}×` : '–'],
      ['Screen width used', f ? percent(Math.max(0, Math.min(f.hi, s.screen.width / 2) - Math.max(f.lo, -s.screen.width / 2)) / s.screen.width) : '–'],
      ['Reflected rays cross', across],
      ['Camera to UUT', `${mm(r.cameraDistance)} mm`],
      ['UUT to screen, central ray', r.screenDistance === null ? '–' : `${mm(r.screenDistance)} mm`],
      ['Angle of incidence, central ray', r.center.cos > 0 ? `${mm(r.center.aoi)}°` : '–'],
      ['FoV needed for whole UUT', `${mm(r.fovNeeded)}°`],
    ];
    $('stats').replaceChildren(...items.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));
  }

  const cells = (list) => list.map((t, i) => el(i ? 'td' : 'th', i ? {} : { scope: 'row' }, t));

  function tables(s, r, rays) {
    const point = (p) => (p ? [mm(p.x), mm(p.z)] : ['–', '–']);
    const ends = (a, b) => (a.x <= b.x ? [a, b] : [b, a]);
    const h = s.uut.diameter / 2;
    const [ul, ur] = ends(M.surfacePoint(s.uut, -h).point, M.surfacePoint(s.uut, h).point);
    const [sl, sr] = ends(...M.screenEnds(s.screen));
    const f = r.footprint;
    const on = (u) => M.add(s.screen, M.along(s.screen.tilt), u);
    const [fl, fr] = f ? ends(on(f.lo), on(f.hi)) : [null, null];
    const rows = [
      ['Camera', null, s.camera, null],
      ['UUT', ul, s.uut, ur],
      ['Screen', sl, s.screen, sr],
      ['Footprint', fl, f && on(f.mid), fr],
    ];
    $('points').replaceChildren(...rows.map(([name, a, b, c]) => el('tr', {}, ...cells([name, ...point(a), ...point(b), ...point(c)]))));

    rayTable = rays.map((q, i) => [
      i + 1,
      ...(hits(q) ? [q.point.x, q.point.z] : [null, null]),
      ...(lands(q) ? [q.land.x, q.land.z, q.u] : [null, null, null]),
      hits(q) ? q.aoi : null,
      SAYS[q.status],
    ]);
    const show = (v, i) => {
      if (v === null) return '–';
      if (i === 0 || i === 7) return String(v);
      return minus(i === 6 ? v.toFixed(2) : fixed(v));
    };
    $('rays').replaceChildren(...rayTable.map((row) => el('tr', { 'data-ray': row[0] - 1 }, ...cells(row.map(show)))));
  }

  const SAYS = { ok: 'On screen', miss: 'Past the edge', away: 'Never arrives', blocked: 'Blocked by screen', hidden: 'Not visible', unseen: 'Outside FoV' };
  const HEAD = ['Ray', 'UUT X (mm)', 'UUT Z (mm)', 'Screen X (mm)', 'Screen Z (mm)', 'From screen center (mm)', 'Incidence (deg)', 'Result'];
  let rayTable = []; // the numbers behind the table, for copying and saving

  /** Three decimals, without a negative zero. */
  const fixed = (v) => (Math.abs(v) < 0.0005 ? 0 : v).toFixed(3);
  const asText = (sep) => [HEAD, ...rayTable.map((row) => row.map((v, i) => (v === null ? '' : i === 0 || i === 7 ? v : fixed(v))))].map((r) => r.join(sep)).join('\r\n');

  async function copyRays() {
    try {
      await navigator.clipboard.writeText(asText('\t'));
      $('rays-status').textContent = 'Copied. Paste into a spreadsheet.';
    } catch (e) {
      $('rays-status').textContent = 'Could not copy. Use the CSV file instead.';
    }
  }
  function saveRays() {
    const a = el('a', { href: URL.createObjectURL(new Blob([asText(',')], { type: 'text/csv' })), download: 'deflectometry-rays.csv' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- Drawing loop ---------- */

  const setupOf = () => ({
    camera: { x: state.camX, z: state.camZ, fov: state.fov },
    uut: { x: state.uutX, z: state.uutZ, tilt: state.uutTilt, diameter: state.diameter, shape: state.flat === 'yes' ? 'flat' : state.shape, radius: state.radius, conic: 0, lens: state.setup === 'lens', thickness: state.thickness },
    screen: { x: state.scrX, z: state.scrZ, tilt: state.scrTilt, width: state.scrW },
  });

  let queued = false;
  let slow = 0;
  let target = null; // where "Center screen" would put it

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  }

  /** Why these settings cannot be drawn, or nothing. */
  function problemWith({ camera, uut }) {
    if (!M.surfaceExists(uut)) return `A surface with a ${num(uut.radius)} mm radius ends before it reaches a ${num(uut.diameter)} mm diameter. Use a larger radius or a smaller diameter.`;
    if (uut.lens && M.edgeThickness(uut) < 0) return `This lens is too thin: the curve alone is ${num(uut.thickness - M.edgeThickness(uut))} mm deep at the edge. Use a larger center thickness.`;
    if (camera.x === uut.x && camera.z === uut.z) return 'The camera is on the UUT. Move one of them.';
    return '';
  }

  function draw() {
    const s = setupOf();
    clears.forEach((clear) => clear());
    $('status').textContent = '';
    $('rays-status').textContent = '';
    const problem = problemWith(s);
    $('note').hidden = !problem;
    $('note').textContent = problem && `${problem} The drawing and results are still for the last valid settings.`;
    if (problem) return;

    $('lens-note').hidden = !s.uut.lens;
    const r = M.analyze(s);
    const rays = M.fan(s, state.rays);
    drawLayout(s, r, rays);
    drawCloseUp(s, r, rays);
    drawStrip(s, r, rays);
    verdict(s, r);
    stats(s, r);
    tables(s, r, rays);
    const p = r.unblocked && M.add(s.screen, M.along(s.screen.tilt), r.unblocked.mid);
    target = p && Math.max(Math.abs(p.x), Math.abs(p.z)) <= 10000 ? p : null;
    $('center').disabled = !target;

    clearTimeout(slow);
    slow = setTimeout(() => {
      if (FIELDS.some((f) => state[f.key] !== DEFAULTS[f.key]) || location.hash.includes('camX=')) writeHash();
    }, 200);
  }

  function start() {
    FIELDS.forEach((f) => $(f.home || 'fields').append(buildField(f)));
    buildHandles();
    ['layout', 'close', 'strip'].forEach((id) => watch($(id)));
    $('rays').addEventListener('pointerover', (e) => highlight(e.target.closest('tr')?.dataset.ray ?? null));
    $('rays').addEventListener('pointerleave', () => highlight(null));
    readHash();
    sync();

    $('example').append(...Object.entries(EXAMPLES).map(([k, v]) => el('option', { value: k }, v.name)));
    $('example').addEventListener('change', (e) => {
      const { name, ...values } = EXAMPLES[e.target.value];
      e.target.value = ''; // back to its title, since the settings can change from here
      change(values);
    });
    $('center').addEventListener('click', () => {
      if (target) change({ scrX: Number(target.x.toFixed(1)), scrZ: Number(target.z.toFixed(1)) });
    });
    $('reset').addEventListener('click', () => {
      document.querySelectorAll('.spdt-hint').forEach((h) => { h.hidden = true; });
      Object.assign(state, DEFAULTS);
      sync();
    });
    $('copy').addEventListener('click', async () => {
      writeHash();
      try {
        await navigator.clipboard.writeText(location.href);
        $('status').textContent = 'Link copied.';
      } catch (e) {
        $('status').textContent = 'Could not copy. The address bar has the same link.';
      }
    });
    $('rays-copy').addEventListener('click', copyRays);
    $('rays-save').addEventListener('click', saveRays);
    window.addEventListener('hashchange', () => {
      if (!location.hash.includes('camX=')) return; // a jump to a heading
      readHash();
      sync();
    });
    let width = window.innerWidth;
    window.addEventListener('resize', () => {
      if (window.innerWidth === width) return; // phones fire this when the address bar hides
      width = window.innerWidth;
      schedule();
    });
  }

  start();
})();
