/* Page logic for the deflectometry raytracer. The ray trace is in model.js. */
(function () {
  'use strict';

  const M = window.DeflectometryModel;
  const $ = (id) => document.getElementById('dfl-' + id);

  // The first two follow Fig. 2 of Jeong et al. (2023). The camera position is read off the figure.
  const PAPER = { camX: 110, camZ: 360, uutX: 0, uutZ: 0, uutTilt: 0, diameter: 50.8, conic: 0, scrTilt: 0, scrW: 376 };
  const SETUPS = {
    convex: { name: 'Plano-convex', ...PAPER, shape: 'convex', radius: 257.5, scrX: -155, scrZ: 480 },
    concave: { name: 'Plano-concave', ...PAPER, shape: 'concave', radius: 200, scrX: -190, scrZ: 100 },
    flat: { name: 'Flat mirror', ...PAPER, shape: 'flat', scrX: -120, scrZ: 300 },
  };

  const pos = (key, joins, name, axis) => ({
    key, unit: 'mm', min: -10000, max: 10000, label: `${name} ${axis}`, ...(joins ? { joins } : { pair: `${name} X / Z` }),
  });
  const FIELDS = [
    { key: 'setup', label: 'Setup', list: { ...Object.fromEntries(Object.entries(SETUPS).map(([k, v]) => [k, v.name])), custom: 'Custom' } },
    pos('camX', null, 'Camera', 'X'), pos('camZ', 'camX', 'Camera', 'Z'),
    pos('uutX', null, 'UUT', 'X'), pos('uutZ', 'uutX', 'UUT', 'Z'),
    pos('scrX', null, 'Screen', 'X'), pos('scrZ', 'scrX', 'Screen', 'Z'),
    { key: 'shape', label: 'UUT surface', list: { convex: 'Convex', concave: 'Concave', flat: 'Flat' } },
    { key: 'radius', label: 'Radius of curvature', unit: 'mm', min: 1, max: 1e6, slider: [20, 5000], log: true, curved: true },
    { key: 'conic', label: 'Conic constant', unit: '', min: -100, max: 100, slider: [-3, 3], step: 0.01, curved: true },
    { key: 'diameter', label: 'UUT diameter', unit: 'mm', min: 0.1, max: 10000, slider: [5, 1000], log: true },
    { key: 'uutTilt', label: 'UUT tilt', unit: '°', min: -90, max: 90, slider: [-45, 45], step: 0.1 },
    { key: 'scrTilt', label: 'Screen tilt', unit: '°', min: -180, max: 180, slider: [-90, 90], step: 0.5 },
    { key: 'scrW', label: 'Screen width', unit: 'mm', min: 1, max: 10000, slider: [10, 2000], log: true },
    { key: 'rays', label: 'Rays drawn', unit: '', min: 3, max: 101, slider: [3, 51], step: 2, integer: true },
  ];
  const DEFAULTS = { setup: 'convex', rays: 7, ...SETUPS.convex };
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

  /** Change some values by hand, which makes the setup a custom one. */
  function change(values, source) {
    Object.assign(state, values);
    if (Object.keys(values).some((k) => k !== 'rays')) state.setup = 'custom';
    sync(source);
  }

  function buildField(f) {
    const id = 'dfl-in-' + f.key;
    if (f.list) {
      const s = el('select', { id }, ...Object.entries(f.list).map(([v, t]) => el('option', { value: v }, t)));
      s.addEventListener('change', () => {
        if (f.key !== 'setup') return change({ [f.key]: s.value });
        const { name, ...values } = SETUPS[s.value] || {};
        Object.assign(state, values, { setup: s.value });
        return sync();
      });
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
      if (c.f.curved) [c.input, c.slider].forEach((i) => { i.disabled = state.shape === 'flat'; });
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
    // A preset name must not claim numbers that differ from it
    const p = SETUPS[state.setup];
    if (p && Object.keys(p).some((k) => k !== 'name' && p[k] !== state[k])) state.setup = 'custom';
  }
  function writeHash() {
    const q = new URLSearchParams(FIELDS.map((f) => [f.key, state[f.key]]));
    history.replaceState(history.state, '', '#' + q);
  }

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

  /** The UUT's front surface, with a body below it that is only there to look like a part. */
  function part(v, uut) {
    const h = uut.diameter / 2;
    const top = Array.from({ length: 81 }, (_, i) => M.surfacePoint(uut, -h + (i * h) / 40).point);
    const u = M.along(uut.tilt);
    const down = { x: u.z, z: -u.x };
    const depth = 0.12 * uut.diameter - Math.min(0, M.sag(uut, h).z);
    const base = [h, -h].map((x) => M.add(M.add(uut, u, x), down, depth));
    const path = (pts) => 'M' + pts.map((p) => `${v.X(p.x).toFixed(2)} ${v.Y(p.z).toFixed(2)}`).join('L');
    const g = svg('g');
    g.append(svg('path', { class: 'dfl-body', d: path([...top, ...base]) + 'Z' }), svg('path', { class: 'dfl-surface', d: path(top) }));
    return g;
  }

  function rayLines(v, s, rays) {
    const g = svg('g');
    const far = 3 * Math.max(v.x[1] - v.x[0], v.z[1] - v.z[0]);
    // The central ray goes last, on top of the others
    [...rays].sort((a, b) => Math.abs(b.x) - Math.abs(a.x)).forEach((r) => {
      const cls = 'dfl-ray' + (r.status === 'ok' ? '' : ' lost') + (Math.abs(r.x) < 1e-9 ? ' center' : '');
      if (r.status === 'hidden') return;
      g.append(line(v, s.camera, r.stop || r.point, cls));
      if (r.stop) return;
      const end = r.land && r.path < far ? r.land : M.add(r.point, r.dir, far);
      g.append(line(v, r.point, end, cls));
      if (r.status === 'miss') g.append(svg('circle', { class: 'dfl-lost-dot', cx: v.X(end.x), cy: v.Y(end.z), r: 2.5 }));
    });
    return g;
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

    $('scene').replaceChildren(axes(v), ...clipTo(v, 'dfl-clip', rayLines(v, s, rays), part(v, s.uut), screen, camera));

    const place = { cam: [s.camera, 0, -34], uut: [s.uut, 0, 30], scr: [s.screen, 0, -14] };
    Object.entries(handles).forEach(([key, h]) => {
      const [p, dx, dy] = place[key];
      const [x, y] = [v.X(p.x), v.Y(p.z)];
      h.setAttribute('transform', `translate(${x} ${y})`);
      const label = h.querySelector('text');
      const half = label.getComputedTextLength() / 2 + 4;
      label.setAttribute('x', Math.max(v.m.l + half - x, Math.min(W - v.m.r - half - x, dx)));
      label.setAttribute('y', Math.max(v.m.t + 12 - y, Math.min(H - v.m.b - 6 - y, dy)));
    });
  }

  /** Large enough to see the rays bounce, like the dashed box in Fig. 2 of the paper. */
  function drawCloseUp(s, rays) {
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
    root.replaceChildren(...clipTo(v, 'dfl-clip-close', rayLines(v, s, rays), part(v, s.uut)),
      svg('rect', { class: 'dfl-frame', x: 0.5, y: 0.5, width: W - 1, height: H - 1 }));
  }

  /** The screen's line laid out flat, with the footprint and the rays on it. */
  function drawStrip(s, r, rays) {
    const root = $('strip');
    const W = Math.max(220, root.parentElement.clientWidth);
    const H = 92;
    root.setAttribute('viewBox', `0 0 ${W} ${H}`);
    root.setAttribute('height', H);
    const half = s.screen.width / 2;
    const f = r.footprint;
    const reach = 3 * half;
    const lo = Math.min(-half, f ? Math.max(-reach, f.lo) : 0);
    const hi = Math.max(half, f ? Math.min(reach, f.hi) : 0);
    const X = (u) => 14 + ((u - lo) / (hi - lo)) * (W - 28);
    const at = (u) => X(Math.max(lo, Math.min(hi, u)));
    const out = [svg('rect', { class: 'dfl-strip-screen', x: X(-half), y: 14, width: X(half) - X(-half), height: 36 })];
    if (f) {
      out.push(svg('rect', { class: 'dfl-strip-foot', x: at(f.lo), y: 14, width: Math.max(1, at(f.hi) - at(f.lo)), height: 36 }));
      rays.filter((q) => (q.status === 'ok' || q.status === 'miss') && q.u >= lo - 1e-9 && q.u <= hi + 1e-9).forEach((q) => {
        out.push(svg('line', { class: 'dfl-ray' + (q.status === 'ok' ? '' : ' lost') + (Math.abs(q.x) < 1e-9 ? ' center' : ''), x1: X(q.u), x2: X(q.u), y1: 8, y2: 56 }));
      });
    }
    ticks(lo, hi, 4).forEach((u) => {
      out.push(svg('line', { class: 'dfl-strip-tick', x1: X(u), x2: X(u), y1: 58, y2: 62 }));
      out.push(svg('text', { x: Math.max(16, Math.min(W - 16, X(u))), y: 75, 'text-anchor': 'middle' }, minus(u)));
    });
    out.push(svg('text', { x: W / 2, y: 90, 'text-anchor': 'middle' }, 'Distance from screen center (mm)'));
    root.replaceChildren(...out);
  }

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
    const { ok, miss, away, blocked, hidden } = r.shares;
    const howMuch = (p) => (p === 1 ? 'All' : percent(p));
    const lines = [];
    const f = r.footprint;
    if (miss > 0 && f) {
      const half = s.screen.width / 2;
      const past = Math.max(0, -half - f.lo, f.hi - half);
      lines.push(`${howMuch(miss)} of the UUT sends its rays past the screen, by up to ${mm(past)} mm.`);
    }
    if (away > 0) lines.push(`${howMuch(away)} of the UUT reflects away from the front of the screen.`);
    if (blocked > 0) lines.push(`The screen stands between the camera and ${blocked === 1 ? 'all' : percent(blocked)} of the UUT.`);
    if (hidden > 0) lines.push(`${howMuch(hidden)} of the UUT is out of the camera's sight, or its own rim stops the light.`);
    const title = ok === 1 ? 'The screen covers the whole UUT.' : ok === 0 ? 'No ray reaches the screen.' : `The screen covers ${percent(ok)} of the UUT.`;
    if (ok === 1) lines.push('Every ray from the camera to the UUT lands on the screen.');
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
      ['Angle the UUT fills at camera', `${mm(r.cameraAngle)}°`],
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

    const says = { ok: 'On screen', miss: 'Past the edge', away: 'Never arrives', blocked: 'Blocked by screen', hidden: 'Not visible' };
    $('rays').replaceChildren(...rays.map((q, i) => {
      const lands = q.status === 'ok' || q.status === 'miss';
      return el('tr', {}, ...cells([i + 1, ...point(q.point), ...point(lands ? q.land : null), lands ? mm(q.u) : '–', q.cos > 0 ? mm(q.aoi) + '°' : '–', says[q.status]]));
    }));
  }

  /* ---------- Drawing loop ---------- */

  const setupOf = () => ({
    camera: { x: state.camX, z: state.camZ },
    uut: { x: state.uutX, z: state.uutZ, tilt: state.uutTilt, diameter: state.diameter, shape: state.shape, radius: state.radius, conic: state.conic },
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

  function draw() {
    const s = setupOf();
    $('status').textContent = '';
    const problem = !M.surfaceExists(s.uut)
      ? `A surface with a ${num(s.uut.radius)} mm radius ends before it reaches a ${num(s.uut.diameter)} mm diameter. Use a larger radius or a smaller diameter.`
      : s.camera.x === s.uut.x && s.camera.z === s.uut.z ? 'The camera is on the UUT. Move one of them.' : '';
    $('note').hidden = !problem;
    $('note').textContent = problem && `${problem} The drawing and results are still for the last valid settings.`;
    if (problem) return;

    const r = M.analyze(s);
    const rays = M.fan(s, state.rays);
    drawLayout(s, r, rays);
    drawCloseUp(s, rays);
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
    FIELDS.forEach((f) => $('fields').append(buildField(f)));
    buildHandles();
    readHash();
    sync();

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
