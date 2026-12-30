/* Page logic for the TMS laser truss simulator. The geometry is in model.js. */
(function () {
  'use strict';

  const M = window.LaserTrussModel;
  const $ = (id) => document.getElementById('tms-' + id);
  const DRAWN = 500; // motion is enlarged this much in the drawing

  const ABOUT = {
    '1-2-3': 'Gough-Stewart platform: three Secondary nodes at 0°, 120° and 240° take one, two and three lasers.',
    '1-1-1-1-1-1': 'Evenly spaced: six Secondary nodes, every 60°, take one laser each.',
  };
  const SHIFT = { unit: 'mm', max: 5, step: 0.1 };
  const TURN = { unit: '″', max: 300, step: 5, spoken: 'arcsec' };
  const FIELDS = [
    { key: 'x', label: 'Shift X', ...SHIFT }, { key: 'y', label: 'Shift Y', ...SHIFT }, { key: 'z', label: 'Shift Z', ...SHIFT },
    { key: 'rx', label: 'Tilt Rx', ...TURN }, { key: 'ry', label: 'Tilt Ry', ...TURN }, { key: 'rz', label: 'Clocking Rz', ...TURN },
  ];
  const ALIGNED = Object.fromEntries(FIELDS.map((f) => [f.key, 0]));
  // Azimuth and elevation of the viewer, in degrees
  const CAMERAS = { '3D': [-75, 20], Top: [-90, 90], Side: [-90, 0] };

  let name = '1-2-3';
  const pose = { ...ALIGNED, x: 1 };
  let [az, el] = CAMERAS['3D'];
  const inputs = {};

  const NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function html(tag, attrs, ...children) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
    e.append(...children);
    return e;
  }
  const minus = (s) => String(s).replace('-', '−');
  const mm = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  /** Signed, one decimal place, without a signed zero. */
  function um(v) {
    if (Math.abs(v) < 0.05) return '0.0';
    return (v > 0 ? '+' : '−') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }
  const kind = (v) => (Math.abs(v) < 0.05 ? '' : v > 0 ? 'longer' : 'shorter');

  /* ---------- Truss drawing ---------- */

  const DEG = Math.PI / 180;
  function project(p) {
    const depth = p.x * Math.cos(az * DEG) + p.y * Math.sin(az * DEG);
    return { x: p.y * Math.cos(az * DEG) - p.x * Math.sin(az * DEG), y: p.z * Math.cos(el * DEG) - depth * Math.sin(el * DEG) };
  }

  function drawScene(lasers) {
    const box = $('scene');
    const W = box.clientWidth || 460;
    const H = Math.min(460, Math.max(360, W));
    box.setAttribute('viewBox', `0 0 ${W} ${H}`);
    box.style.height = H + 'px';
    const path = (pts) => 'M' + pts.map((p) => at(p).map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z';
    const circle = (r, z) => Array.from({ length: 72 }, (_, i) => ({ x: r * Math.cos(i * 5 * DEG), y: r * Math.sin(i * 5 * DEG), z }));
    const m = M.motion(pose, DRAWN);
    const moved = (p) => M.move(p, m);
    // Fit both planes, aligned and moved, with room for the labels around them
    const all = [circle(M.PRIMARY_RADIUS, 0), circle(M.PRIMARY_RADIUS, 0).map(moved), circle(M.SECONDARY_RADIUS, M.SEPARATION)].flat().map(project);
    const [xs, ys] = [all.map((q) => q.x), all.map((q) => q.y)];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min((W - 60) / (x1 - x0), (H - 80) / (y1 - y0));
    const at = (p) => { const q = project(p); return [W / 2 + (q.x - (x0 + x1) / 2) * k, H / 2 - 8 - (q.y - (y0 + y1) / 2) * k]; };
    const g = document.createDocumentFragment();

    const line = (a, b, cls) => {
      const [[x1, y1], [x2, y2]] = [at(a), at(b)];
      const e = svg('line', { class: cls, x1, y1, x2, y2 });
      g.append(e);
      return e;
    };
    const dot = (p, r, cls) => { const [cx, cy] = at(p); g.append(svg('circle', { class: cls, cx, cy, r })); };
    /** A label pushed `d` pixels away from the point `from`. */
    const label = (p, from, d, text) => {
      const [x, y] = at(p);
      const [fx, fy] = at(from);
      const n = Math.hypot(x - fx, y - fy) || 1;
      g.append(svg('text', { class: 'strong', x: x + ((x - fx) / n) * d, y: y + ((y - fy) / n) * d + 4, 'text-anchor': 'middle' }, text));
    };

    const O = { x: 0, y: 0, z: 0 };
    const isMoved = FIELDS.some((f) => pose[f.key] !== 0);
    g.append(svg('path', { class: 'tms-plane', d: path(circle(M.PRIMARY_RADIUS, 0).map(moved)) }));
    if (isMoved) g.append(svg('path', { class: 'tms-aligned', d: path(circle(M.PRIMARY_RADIUS, 0)) }));
    // Fixed axes at the aligned center
    [['X', { x: 1800, y: 0, z: 0 }], ['Y', { x: 0, y: 1800, z: 0 }], ['Z', { x: 0, y: 0, z: 1800 }]].forEach(([t, end]) => {
      const [a, b] = [at(O), at(end)];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 8) return; // pointing at the viewer
      line(O, end, 'tms-axis');
      label(end, O, 9, t);
    });

    const { secondary } = M.LAYOUTS[name];
    const top = { x: 0, y: 0, z: M.SEPARATION };
    g.append(svg('path', { class: 'tms-plane', d: path(circle(M.SECONDARY_RADIUS, M.SEPARATION)) }));
    lasers.forEach((l, i) => {
      const [a, b] = [moved(M.PRIMARY[l.primary]), secondary[l.secondary]];
      line(a, b, `tms-laser ${kind(l.change)}`).dataset.laser = i;
      line(a, b, 'tms-hit').dataset.laser = i;
    });
    secondary.forEach((s) => dot(s, 3.5, 'tms-node'));
    dot(moved(O), 3.5, 'tms-pivot');
    M.PRIMARY.forEach((p, i) => { dot(moved(p), 4.5, 'tms-node'); label(moved(p), moved(O), 17, 'L' + (i + 1)); });
    if (el < 60) {
      const [x, y] = at(top);
      const rim = circle(M.PRIMARY_RADIUS, 0).map((p) => at(moved(p))[1]);
      g.append(svg('text', { x: x + M.SECONDARY_RADIUS * k + 12, y: y + 4 }, 'Secondary Plane'));
      g.append(svg('text', { x: at(moved(O))[0], y: Math.max(...rim) + 38, 'text-anchor': 'middle' }, 'Primary Plane'));
    }
    box.replaceChildren(g);
  }

  /* ---------- Bar chart ---------- */

  function niceMax(v) {
    const mag = Math.pow(10, Math.floor(Math.log10(v)));
    return [1, 1.5, 2, 3, 5, 7.5, 10].find((s) => s * mag >= v * 0.999) * mag;
  }

  function drawChart(lasers) {
    const box = $('chart');
    const W = box.clientWidth || 360;
    const row = 52;
    const H = 6 * row + 34;
    box.setAttribute('viewBox', `0 0 ${W} ${H}`);
    box.style.height = H + 'px';
    const max = niceMax(Math.max(10, ...lasers.map((l) => Math.abs(l.change))));
    const [left, right] = [92, W - 64]; // room for a number at the end of the longest bar
    const X = (v) => (left + right) / 2 + (v / max) * ((right - left) / 2);
    const g = document.createDocumentFragment();
    [-max, 0, max].forEach((t) => {
      g.append(svg('line', { class: t ? 'tms-grid' : 'tms-zero', x1: X(t), x2: X(t), y1: 0, y2: 6 * row }));
      g.append(svg('text', { x: X(t), y: H - 14, 'text-anchor': 'middle' }, t ? (t > 0 ? '+' : '−') + max.toLocaleString('en-US') : '0'));
    });
    lasers.forEach((l, i) => {
      const y = i * row;
      const c = kind(l.change);
      const back = svg('rect', { class: 'tms-row', x: 0, y, width: W, height: row });
      back.dataset.laser = i;
      const [a, b] = [X(0), X(l.change)];
      const text = [
        svg('text', { class: 'strong', x: 6, y: y + row / 2 + 4 }, 'L' + (i + 1)),
        svg('text', { x: b + (l.change < 0 && c ? -6 : 6), y: y + row / 2 + 4, 'text-anchor': l.change < 0 && c ? 'end' : 'start', class: 'strong' }, um(l.change)),
      ];
      g.append(back);
      if (c) g.append(svg('rect', { class: `tms-mark ${c}`, x: Math.min(a, b), y: y + 14, width: Math.max(1, Math.abs(b - a)), height: row - 28, rx: 2 }));
      g.append(...text);
    });
    g.querySelectorAll('text, .tms-mark').forEach((e) => { e.style.pointerEvents = 'none'; });
    box.replaceChildren(g);
  }

  /* ---------- Table and note ---------- */

  function drawTable(lasers) {
    const { secondary } = M.LAYOUTS[name];
    $('rows').replaceChildren(...lasers.map((l, i) => {
      const cells = [`${M.PRIMARY[l.primary].angle}°`, `${secondary[l.secondary].angle}°`, mm(l.aligned), mm(l.now), um(l.change)];
      const tr = html('tr', {}, html('th', { scope: 'row' }, 'L' + (i + 1)), ...cells.map((c) => html('td', {}, c)));
      tr.dataset.laser = i;
      return tr;
    }));
    // Real motion that no laser reports: say so, or empty bars would look like a fault
    const m = M.motion(pose);
    const travel = Math.max(...M.PRIMARY.map((p) => { const q = M.move(p, m); return Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z); }));
    const unseen = travel > 0.05 && lasers.every((l) => Math.abs(l.change) < 0.5);
    $('note').hidden = !unseen;
    $('note').textContent = unseen ? 'The Primary Plane has moved, but no laser changes length by more than 0.5 µm. This layout barely sees this motion.' : '';
  }

  function draw() {
    const lasers = M.lengths(name, pose);
    drawScene(lasers);
    drawChart(lasers);
    drawTable(lasers);
    $('about').textContent = ABOUT[name];
    document.querySelectorAll('#tms-layouts button').forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === name)));
    document.querySelectorAll('#tms-cameras button').forEach((b) => {
      const [a, e] = CAMERAS[b.textContent];
      b.setAttribute('aria-pressed', String(a === az && e === el));
    });
  }

  /* ---------- Controls ---------- */

  Object.keys(M.LAYOUTS).forEach((n) => {
    const b = html('button', { type: 'button', class: 'spdt-btn' }, n);
    b.addEventListener('click', () => { name = n; draw(); });
    $('layouts').append(b);
  });
  Object.entries(CAMERAS).forEach(([n, view]) => {
    const b = html('button', { type: 'button', class: 'spdt-btn' }, n);
    b.addEventListener('click', () => { [az, el] = view; draw(); });
    $('cameras').append(b);
  });

  FIELDS.forEach((f) => {
    const id = 'tms-in-' + f.key;
    const input = html('input', { id, type: 'number', min: -f.max, max: f.max, step: f.step, value: pose[f.key], inputmode: 'text' });
    if (f.spoken) input.setAttribute('aria-label', `${f.label} (${f.spoken})`);
    const hint = html('p', { class: 'spdt-hint', role: 'status', hidden: '' });
    input.addEventListener('input', () => {
      const v = input.valueAsNumber;
      const ok = Number.isFinite(v) && Math.abs(v) <= f.max;
      input.setAttribute('aria-invalid', String(!ok));
      hint.hidden = ok;
      hint.textContent = ok ? '' : `Allowed: −${f.max} to ${f.max}`;
      if (ok) { pose[f.key] = v; draw(); }
    });
    input.addEventListener('change', () => { // drop a value that was out of range
      if (input.getAttribute('aria-invalid') !== 'true') return;
      input.value = pose[f.key];
      input.setAttribute('aria-invalid', 'false');
      hint.textContent += `. Kept ${minus(pose[f.key])}.`;
    });
    inputs[f.key] = { input, hint };
    $('fields').append(html('div', { class: 'spdt-field' }, html('label', { for: id }, f.label), html('div', { class: 'spdt-input' }, input, html('span', {}, f.unit)), hint));
  });
  $('reset').addEventListener('click', () => {
    Object.assign(pose, ALIGNED);
    Object.entries(inputs).forEach(([k, c]) => {
      c.input.value = pose[k];
      c.input.setAttribute('aria-invalid', 'false');
      c.hint.hidden = true;
    });
    draw();
  });

  const turn = (dx, dy) => {
    az = ((((az - dx + 180) % 360) + 360) % 360) - 180;
    el = Math.max(0, Math.min(90, el + dy));
    draw();
  };
  const scene = $('scene');
  let from = null;
  scene.addEventListener('pointerdown', (e) => { from = e; scene.setPointerCapture(e.pointerId); });
  scene.addEventListener('pointermove', (e) => {
    if (!from) return;
    const last = from;
    from = e;
    turn((e.clientX - last.clientX) * 0.5, (e.clientY - last.clientY) * 0.5);
  });
  ['pointerup', 'pointercancel'].forEach((t) => scene.addEventListener(t, () => { from = null; }));
  scene.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
    if (!step) return;
    e.preventDefault();
    turn(...step);
  });

  // Point at a laser, its bar or its row to pick it out everywhere
  const root = document.querySelector('.tms');
  root.addEventListener('pointerover', (e) => {
    if (from) return;
    const hit = e.target.closest('[data-laser]');
    root.querySelectorAll('[data-laser]').forEach((n) => n.classList.toggle('hot', Boolean(hit) && n.dataset.laser === hit.dataset.laser));
  });

  let width = 0;
  new ResizeObserver(() => {
    if (scene.clientWidth !== width) { width = scene.clientWidth; draw(); }
  }).observe(scene);
  draw();
})();
