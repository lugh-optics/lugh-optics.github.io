/* Page logic for the SPDT toolmark analyzer. The physics is in model.js. */
(function () {
  'use strict';

  const M = window.SpdtModel;
  const $ = (id) => document.getElementById('spdt-' + id);

  // Objective chart for ZYGO Nexview / NewView 9000: 1.0x zoom, 1000 x 1000 pixels
  const OBJECTIVES = {
    '2.75': { fov: 3130, res: 3.56 },
    '5.5': { fov: 1560, res: 1.9 },
    '10': { fov: 870, res: 0.95 },
    '20': { fov: 430, res: 0.71 },
    '50': { fov: 170, res: 0.52 },
    '100': { fov: 90, res: 0.34 },
  };

  const FIELDS = [
    { group: 'cut', key: 'radius', label: 'Tool nose radius', unit: 'mm', min: 0.01, max: 100, def: 1 },
    { group: 'cut', key: 'rpm', label: 'Spindle speed', unit: 'RPM', min: 10, max: 20000, def: 2000 },
    { group: 'cut', key: 'feed', label: 'Feed', min: 0.001, max: 1000, def: 3, options: { key: 'feedUnit', def: 'mmmin', list: { mmmin: 'mm/min', umrev: 'µm/rev' } } },
    { group: 'cut', key: 'pv', label: 'Measured toolmark PV (optional)', unit: 'nm', min: 0.001, max: 10000, optional: true },
    { group: 'scope', key: 'objective', label: 'Objective', def: '10', list: { ...Object.fromEntries(Object.keys(OBJECTIVES).map((m) => [m, m + '×'])), custom: 'Custom' } },
    { group: 'scope', key: 'fov', label: 'Field of view (width)', unit: 'µm', min: 5, max: 20000, def: 870 },
    { group: 'scope', key: 'res', label: 'Optical resolution (Sparrow)', unit: 'µm', min: 0.1, max: 50, def: 0.95 },
    { group: 'scope', key: 'pixels', label: 'Camera pixels across', unit: 'px', min: 64, max: 2048, def: 1000, integer: true },
    { group: 'scope', key: 'angle', label: 'Groove tilt from camera columns', unit: '°', min: 0, max: 90, def: 0, linear: true },
    { group: 'scope', key: 'offset', label: 'Distance from part center', unit: 'mm', min: 0, max: 500, def: 10, linear: true, sliderMax: 100 },
    { group: 'light', key: 'wl', label: 'Wavelength', unit: 'nm', min: 10, max: 20000, def: 633 },
    { group: 'light', key: 'dist', label: 'Surface to detector', unit: 'mm', min: 0.1, max: 100000, def: 100 },
    { group: 'light', key: 'aoi', label: 'Angle of incidence', unit: '°', min: 0, max: 85, def: 0, linear: true },
    { group: 'light', key: 'beam', label: 'Beam diameter (1/e²)', unit: 'mm', min: 0.01, max: 100, def: 1 },
  ];

  /* ---------- State, inputs and link ---------- */

  const state = {};
  const controls = {};
  const defaults = {};
  FIELDS.forEach((f) => {
    defaults[f.key] = f.optional ? null : f.def;
    if (f.options) defaults[f.options.key] = f.options.def;
  });

  const STEPS = 1000;
  const top = (f) => f.sliderMax || f.max;
  const toSlider = (f, v) => STEPS * (f.linear ? (v - f.min) / (top(f) - f.min) : Math.log(v / f.min) / Math.log(top(f) / f.min));
  const fromSlider = (f, s) => {
    const v = f.linear ? f.min + (s / STEPS) * (top(f) - f.min) : f.min * Math.pow(top(f) / f.min, s / STEPS);
    return f.integer ? Math.round(v) : Number(v.toPrecision(3));
  };

  function accepts(f, v) {
    return Number.isFinite(v) && v >= f.min && v <= f.max && (!f.integer || Number.isInteger(v));
  }

  function el(tag, attrs, ...children) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
    e.append(...children);
    return e;
  }

  function select(id, list) {
    return el('select', { id }, ...Object.entries(list).map(([v, t]) => el('option', { value: v }, t)));
  }

  function buildField(f) {
    const id = 'spdt-in-' + f.key;
    const box = el('div', { class: 'spdt-field' }, el('label', { for: id }, f.label));
    if (f.list) {
      const s = select(id, f.list);
      s.addEventListener('change', () => {
        state[f.key] = s.value;
        const o = OBJECTIVES[s.value];
        if (o) Object.assign(state, { fov: o.fov, res: o.res, pixels: 1000 });
        sync();
      });
      box.append(s);
      controls[f.key] = { f, input: s };
      return box;
    }
    const input = el('input', { id, type: 'number', step: 'any', min: f.min, max: f.max, inputmode: 'decimal' });
    if (f.optional) input.placeholder = 'use theory';
    const row = el('div', { class: 'spdt-input' }, input);
    box.append(row);
    const c = (controls[f.key] = { f, input });

    const set = (v, from) => {
      state[f.key] = v;
      if (['fov', 'res', 'pixels'].includes(f.key)) state.objective = 'custom';
      sync(from);
    };
    input.addEventListener('input', () => {
      const v = input.value === '' && f.optional && !input.validity.badInput ? null : input.valueAsNumber;
      const ok = v === null || accepts(f, v);
      input.setAttribute('aria-invalid', String(!ok));
      if (ok) set(v, input);
    });
    input.addEventListener('change', () => sync()); // drop a value that was out of range

    if (f.options) {
      const s = select(id + '-unit', f.options.list);
      s.setAttribute('aria-label', f.label + ' unit');
      s.addEventListener('change', () => {
        // Keep the same cut; only its unit changes
        const pitch = pitchOf(state);
        state[f.options.key] = s.value;
        const v = s.value === 'umrev' ? pitch : (pitch * state.rpm) / 1000;
        state.feed = Math.min(f.max, Math.max(f.min, Number(v.toPrecision(6))));
        sync();
      });
      row.append(s);
      controls[f.options.key] = { f: { list: f.options.list }, input: s };
    } else {
      row.append(el('span', {}, f.unit));
    }
    if (!f.optional) {
      const slider = el('input', { type: 'range', min: 0, max: STEPS, step: 1, 'aria-label': f.label + ' slider' });
      slider.addEventListener('input', () => set(fromSlider(f, Number(slider.value)), slider));
      box.append(slider);
      c.slider = slider;
    }
    return box;
  }

  /** Write the state into the controls, except the one being used, then redraw. */
  function sync(source) {
    Object.entries(controls).forEach(([key, c]) => {
      if (c.input !== source) {
        c.input.value = state[key] === null ? '' : state[key];
        c.input.setAttribute('aria-invalid', 'false');
      }
      if (c.slider) {
        if (c.slider !== source) c.slider.value = toSlider(c.f, state[key]);
        c.slider.setAttribute('aria-valuetext', `${state[key]} ${c.f.unit || controls.feedUnit.f.list[state.feedUnit]}`);
      }
    });
    schedule();
  }

  function readHash() {
    Object.assign(state, defaults);
    const q = new URLSearchParams(location.hash.slice(1));
    if (!q.has('radius')) return;
    Object.entries(controls).forEach(([key, { f }]) => {
      const raw = q.get(key);
      if (raw === null) return;
      if (f.list) {
        if (Object.prototype.hasOwnProperty.call(f.list, raw)) state[key] = raw;
      } else if (raw !== '' && accepts(f, Number(raw))) state[key] = Number(raw);
    });
    // A preset name must not claim numbers that differ from it
    const o = OBJECTIVES[state.objective];
    if (o && (o.fov !== state.fov || o.res !== state.res || state.pixels !== 1000)) state.objective = 'custom';
  }

  function writeHash() {
    const q = new URLSearchParams();
    Object.keys(controls).forEach((k) => { if (state[k] !== null) q.set(k, state[k]); });
    history.replaceState(history.state, '', '#' + q);
  }

  /* ---------- Formatting ---------- */

  const sup = (n) => String(n).replace(/[-\d]/g, (c) => (c === '-' ? '⁻' : '⁰¹²³⁴⁵⁶⁷⁸⁹'[c]));

  function num(v, digits = 3) {
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (a >= 1e6 || a < 1e-3) {
      const [m, e] = v.toExponential(digits - 1).split('e');
      return `${m} × 10${sup(Number(e))}`;
    }
    return Number(v.toPrecision(digits)).toLocaleString('en-US', { maximumSignificantDigits: digits });
  }
  const signed = (v, digits) => (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v), digits);
  const height = (nm) => (Math.abs(nm) >= 1000 ? num(nm / 1000) + ' µm' : num(nm) + ' nm');
  const length = (um) => (um >= 1000 ? num(um / 1000) + ' mm' : num(um) + ' µm');
  const share = (p) => (p >= 1e-4 ? num(p * 100) + '%' : num(p));

  function stats(target, rows) {
    target.replaceChildren(...rows.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));
  }
  function note(target, lines) {
    const text = lines.filter(Boolean).join(' ');
    target.textContent = text;
    target.hidden = !text;
  }

  /* ---------- Charts ---------- */

  const NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v));
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function linearTicks([lo, hi], count) {
    const raw = (hi - lo) / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].find((s) => s * mag >= raw) * mag;
    const out = [];
    for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) out.push(i * step);
    return out;
  }
  function logTicks([lo, hi], max) {
    const a = Math.ceil(Math.log10(lo) - 1e-9);
    const b = Math.floor(Math.log10(hi) + 1e-9);
    const skip = Math.max(1, Math.ceil((b - a + 1) / max));
    const out = [];
    for (let e = b; e >= a; e -= skip) out.push(Math.pow(10, e));
    return out;
  }

  /**
   * Line/stem chart. series: {type: 'line'|'dots'|'stems', cls, points: [[x, y]]}.
   * `tips` are the hover stops: {x, y, text}.
   */
  function chart(target, o) {
    const W = Math.max(240, target.clientWidth);
    const H = o.height || 240;
    const m = { l: 56, r: 12, t: o.refs ? 28 : 12, b: 40 };
    const scale = (range, log, a, b) => (v) => {
      const t = log ? Math.log(v / range[0]) / Math.log(range[1] / range[0]) : (v - range[0]) / (range[1] - range[0]);
      return a + t * (b - a);
    };
    const X = scale(o.x, o.logX, m.l, W - m.r);
    const Y = scale(o.y, o.logY, H - m.b, m.t);
    const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': o.title });

    (o.logY ? logTicks(o.y, 6) : linearTicks(o.y, 5)).forEach((v) => {
      s.append(svg('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v) }));
      s.append(svg('text', { x: m.l - 6, y: Y(v) + 4, 'text-anchor': 'end' }, tick(v, o.logY)));
    });
    (o.logX ? logTicks(o.x, 6) : linearTicks(o.x, W < 420 ? 4 : 8)).forEach((v) => {
      s.append(svg('text', { x: X(v), y: H - m.b + 16, 'text-anchor': 'middle' }, tick(v, false)));
    });
    s.append(svg('text', { x: (m.l + W - m.r) / 2, y: H - 6, 'text-anchor': 'middle' }, o.xLabel));
    s.append(svg('text', { x: 12, y: (m.t + H - m.b) / 2, 'text-anchor': 'middle', transform: `rotate(-90 12 ${(m.t + H - m.b) / 2})` }, o.yLabel));

    // Labels sit outside the pair of lines so that close lines stay readable
    [...(o.refs || [])].sort((a, b) => a.x - b.x).forEach((r, i) => {
      const x = X(r.x);
      const right = i === 0;
      s.append(svg('line', { class: 'ref', x1: x, x2: x, y1: 10, y2: H - m.b }));
      s.append(svg('text', { x: x + (right ? -5 : 5), y: 18, 'text-anchor': right ? 'end' : 'start' }, r.label));
    });
    o.series.forEach((q) => {
      if (q.type === 'line') {
        s.append(svg('path', { class: q.cls, d: 'M' + q.points.map(([x, y]) => X(x).toFixed(1) + ' ' + Y(y).toFixed(1)).join('L') }));
      }
      if (q.type === 'stems') {
        q.points.forEach(([x, y]) => s.append(svg('line', { class: 'stem ' + q.cls, x1: X(x), x2: X(x), y1: H - m.b, y2: Y(y) })));
      }
      if (q.type !== 'line') {
        const r = q.type === 'stems' ? 5 : Math.min(4, Math.max(2, (W / q.points.length) * 0.3));
        q.points.forEach(([x, y]) => s.append(svg('circle', { class: q.cls, cx: X(x), cy: Y(y), r })));
      }
    });

    const tip = el('div', { class: 'spdt-tip', hidden: '' });
    const cross = svg('line', { class: 'cross', y1: m.t, y2: H - m.b, visibility: 'hidden' });
    s.append(cross);
    s.addEventListener('pointermove', (e) => {
      const px = ((e.clientX - s.getBoundingClientRect().left) / s.clientWidth) * W;
      const t = o.tips.reduce((a, b) => (Math.abs(X(b.x) - px) < Math.abs(X(a.x) - px) ? b : a));
      cross.setAttribute('x1', X(t.x));
      cross.setAttribute('x2', X(t.x));
      cross.setAttribute('visibility', 'visible');
      tip.textContent = t.text;
      tip.hidden = false;
      const left = X(t.x) + 10 + tip.offsetWidth > W ? X(t.x) - tip.offsetWidth - 10 : X(t.x) + 10;
      tip.style.left = Math.max(0, left) + 'px';
    });
    s.addEventListener('pointerleave', () => {
      tip.hidden = true;
      cross.setAttribute('visibility', 'hidden');
    });
    target.replaceChildren(s, tip);
  }

  function tick(v, asPower) {
    if (asPower) return v === 1 ? '1' : '10' + sup(Math.round(Math.log10(v)));
    return String(Number(v.toPrecision(6))).replace('-', '−');
  }

  /* ---------- Height maps ---------- */

  const ramp = (stops) => Array.from({ length: 256 }, (_, i) => {
    const t = (i / 255) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    return stops[k].map((c, j) => Math.round(c + (stops[k + 1][j] - c) * (t - k)));
  });
  const HEIGHT = ramp([[14, 61, 126], [37, 125, 224], [204, 227, 253]]);
  const LIGHT = ramp([[7, 16, 29], [37, 125, 224], [255, 255, 255]]);

  function range(data) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of data) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return [lo, hi];
  }

  /** Paint w x h values; `flat` is the spread below which the map counts as blank. */
  function paint(canvas, data, w, h, colors, [lo, hi], flat) {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const blank = hi - lo <= flat;
    for (let i = 0; i < data.length; i++) {
      const t = blank ? 0.5 : Math.min(1, Math.max(0, (data[i] - lo) / (hi - lo)));
      const c = colors[Math.round(t * 255)];
      img.data[4 * i] = c[0];
      img.data[4 * i + 1] = c[1];
      img.data[4 * i + 2] = c[2];
      img.data[4 * i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  function scaleLabels(name, [lo, hi], flat) {
    const blank = hi - lo <= flat;
    $(name + '-lo').textContent = blank ? 'Flat' : signed(lo) + ' nm';
    $(name + '-hi').textContent = blank ? '' : signed(hi) + ' nm';
  }

  /* ---------- Sections ---------- */

  const pitchOf = (s) => (s.feedUnit === 'umrev' ? s.feed : M.pitchFromFeed(s.feed, s.rpm));

  function drawCut(pitch, theory, used) {
    stats($('cut-stats'), [
      ['Groove pitch (feed per turn)', length(pitch)],
      ['Theoretical PV', height(theory.pv)],
      [state.pv ? 'Ra from measured PV' : 'Ra', height(used.ra)],
      [state.pv ? 'Rq from measured PV' : 'Rq', height(used.rq)],
      ['Spatial frequency', num(1000 / pitch) + ' /mm'],
    ]);
    note($('cut-note'), [
      state.pv && `Using your measured PV of ${height(state.pv)}, ${num(state.pv / theory.pv)} times the theoretical cusp. The cusp shape is kept and only its height changes.`,
    ]);
    const points = [];
    const tips = [];
    const micron = used.pv >= 1000;
    const k = micron ? 1000 : 1;
    for (let i = 0; i <= 600; i++) {
      const t = -2.5 + i / 120;
      const h = (M.cuspHeight(t, used.pv) + used.pv / 3) / k;
      points.push([t * pitch, h]);
      tips.push({ x: t * pitch, text: `${signed(t * pitch)} µm across\n${num(h)} ${micron ? 'µm' : 'nm'} high` });
    }
    chart($('cut-chart'), {
      title: 'Cusp profile across five grooves', x: [-2.5 * pitch, 2.5 * pitch], y: [0, (used.pv / k) * 1.1],
      xLabel: 'Distance across grooves (µm)', yLabel: micron ? 'Height (µm)' : 'Height (nm)',
      series: [{ type: 'line', cls: 'c1', points }], tips,
    });
  }

  function verdict(c, s) {
    const p = length(s.pitch);
    const nyq = length(2 * c.pixel);
    if (c.state === 'lost') {
      return ['Not visible', `The ${p} pitch is at or below the ${length(s.resolution)} optical resolution, so the optics remove the toolmark and the surface looks smooth.`];
    }
    if (c.state === 'aliased') {
      const seen = c.apparentPitch > s.fov ? 'a shape wider than the whole field' : `a false period of ${length(c.apparentPitch)}`;
      return ['Aliased', `The optics pass the ${p} pitch, but the camera needs at least ${nyq} to sample it. The toolmark shows up as ${seen}, at ${num(c.transfer * 100, 2)}% of its true amplitude.`];
    }
    if (c.state === 'attenuated') {
      return ['Right period, wrong height', `The microscope sees the ${p} pitch, but only ${num(c.transfer * 100, 2)}% of its amplitude, so PV and roughness read low.`];
    }
    return ['Resolved', `The microscope sees the ${p} pitch and keeps ${num(c.transfer * 100, 2)}% of its amplitude.`];
  }

  function scopeInput(pitch, pv) {
    return { pitch, pv, fov: state.fov, pixels: state.pixels, resolution: state.res, angle: state.angle, offsetMm: state.offset };
  }

  function drawScope(s) {
    const c = M.classify(s);
    const n = s.pixels;
    const [head, body] = verdict(c, s);
    $('verdict').replaceChildren(el('b', {}, head), body);
    const flat = s.pv * 1e-6;

    // Area shown close up: enough grooves, false periods and pixels, but not so many grooves that the drawing itself aliases
    const alias = c.state === 'aliased' && Number.isFinite(c.apparentPitch) ? 3 * c.apparentPitch : 0;
    const want = Math.max(6 * s.pitch, 12 * c.pixel, Math.min(alias, 40 * s.pitch));
    const count = Math.min(n, Math.ceil(want / c.pixel));
    const first = Math.floor((n - count) / 2);
    const size = count * c.pixel;
    const x0 = M.pixelCenter(first, s) - c.pixel / 2;

    const T = 480;
    const turns = M.spiral(s);
    const actual = new Float32Array(T * T);
    for (let j = 0; j < T; j++) {
      const y = x0 + ((j + 0.5) / T) * size;
      for (let i = 0; i < T; i++) actual[j * T + i] = M.cuspHeight(turns(x0 + ((i + 0.5) / T) * size, y), s.pv);
    }
    const full = [-s.pv / 3, (2 * s.pv) / 3];
    paint($('true'), actual, T, T, HEIGHT, full, flat);
    scaleLabels('true', full, flat);
    $('true-cap').textContent = `${length(size)} wide, at the center of the field`;

    const measure = M.microscope(s);
    const crop = new Float32Array(count * count);
    for (let j = 0; j < count; j++) {
      for (let i = 0; i < count; i++) crop[j * count + i] = measure(M.pixelCenter(first + i, s), M.pixelCenter(first + j, s));
    }
    const cr = range(crop);
    // Whole-number enlargement keeps every camera pixel a crisp square
    const zoom = Math.max(1, Math.round(T / count));
    const big = new Float32Array((count * zoom) ** 2);
    for (let j = 0; j < count * zoom; j++) {
      for (let i = 0; i < count * zoom; i++) big[j * count * zoom + i] = crop[Math.floor(j / zoom) * count + Math.floor(i / zoom)];
    }
    paint($('crop'), big, count * zoom, count * zoom, HEIGHT, cr, flat);
    scaleLabels('crop', cr, flat);
    $('crop-cap').textContent = `${count} × ${count} pixels, own color scale`;

    stats($('scope-stats'), [
      ['Pixel size on the part', length(c.pixel)],
      ['Shortest period the camera can sample', length(2 * c.pixel)],
      ['Shortest period the optics pass', length(s.resolution)],
      ['Measured PV here', cr[1] - cr[0] <= flat ? '0 nm' : height(cr[1] - cr[0])],
      ['Actual PV', height(s.pv)],
    ]);
    note($('scope-note'), [
      s.pv > 70 && 'This toolmark is tall enough that a real microscope may no longer respond linearly, so treat the measured heights as approximate.',
      s.fov < 2 * s.pitch && 'The field of view covers fewer than two grooves.',
    ]);

    drawLine(s, c, measure, first, count);
    drawTransfer(s, c);
  }

  function drawLine(s, c, measure, first, count) {
    const alongRow = s.angle <= 45;
    const mid = M.pixelCenter(Math.floor(s.pixels / 2), s);
    const at = (fn, v) => (alongRow ? fn(v, mid) : fn(mid, v));
    const turns = M.spiral(s);
    const start = M.pixelCenter(first, s) - c.pixel / 2;
    const end = start + count * c.pixel;
    const N = Math.min(6000, Math.max(600, Math.ceil(((end - start) / s.pitch) * 40)));
    const truth = [];
    for (let i = 0; i <= N; i++) {
      const v = start + ((end - start) * i) / N;
      truth.push([v, M.cuspHeight(at(turns, v), s.pv)]);
    }
    const seen = [];
    const tips = [];
    for (let i = 0; i < count; i++) {
      const v = M.pixelCenter(first + i, s);
      const h = at(measure, v);
      const t = M.cuspHeight(at(turns, v), s.pv);
      seen.push([v, h]);
      tips.push({ x: v, text: `${signed(v)} µm\nActual ${signed(t)} nm\nMeasured ${signed(h)} nm` });
    }
    $('line-cap').textContent = alongRow ? 'Along a camera row through the center' : 'Along a camera column through the center';
    chart($('line-chart'), {
      title: 'Actual and measured height along one line of pixels', x: [start, end], y: [-0.45 * s.pv, 0.78 * s.pv],
      xLabel: 'Position in the field (µm)', yLabel: 'Height (nm)', tips,
      series: [
        { type: 'line', cls: 'c1', points: truth },
        { type: 'line', cls: 'c2', points: seen },
        { type: 'dots', cls: 'c2', points: seen },
      ],
    });
  }

  function drawTransfer(s, c) {
    const lo = Math.min(s.resolution, 2 * c.pixel, s.pitch) / 2;
    const hi = Math.max(s.resolution, 2 * c.pixel, s.pitch) * 10;
    const dx = Math.cos((s.angle * Math.PI) / 180);
    const dy = Math.sin((s.angle * Math.PI) / 180);
    const T = (p) => 100 * Math.abs(M.systemTransfer(dx / p, dy / p, s.resolution, c.pixel));
    const points = [];
    const tips = [];
    for (let i = 0; i <= 400; i++) {
      const p = lo * Math.pow(hi / lo, i / 400);
      points.push([p, T(p)]);
      tips.push({ x: p, text: `Period ${length(p)}\n${num(T(p), 2)}% kept` });
    }
    chart($('itf-chart'), {
      title: 'Share of the true height kept, against period', x: [lo, hi], y: [0, 100], logX: true,
      xLabel: 'Period on the surface (µm)', yLabel: 'Amplitude kept (%)', tips,
      refs: [
        { x: 2 * c.pixel, label: `Camera limit ${length(2 * c.pixel)}` },
        { x: s.pitch, label: `Toolmark ${length(s.pitch)}` },
      ],
      series: [{ type: 'line', cls: 'c1', points }, { type: 'dots', cls: 'c2', points: [[s.pitch, T(s.pitch)]] }],
    });
  }

  function drawFull(s) {
    const n = s.pixels;
    const data = M.frame(s);
    const canvas = $('full');
    // One screen dot per camera pixel: shrinking the frame would add moire of its own
    canvas.style.width = n / (window.devicePixelRatio || 1) + 'px';
    const r = range(data);
    const flat = s.pv * 1e-6;
    paint(canvas, data, n, n, HEIGHT, r, flat);
    scaleLabels('full', r, flat);
    $('full-cap').textContent = `${length(s.fov)} wide, one screen dot per camera pixel, own color scale. Scroll to see the rest if it does not fit`;
  }

  function drawLight(pitch, pv) {
    const s = { pitch, pv, wavelength: state.wl, aoi: state.aoi, distanceMm: state.dist, beamMm: state.beam, maxOrder: 5 };
    const { list, lowest, highest } = M.orders(s);
    const zero = list.find((o) => o.m === 0);
    const ones = [-1, 1].map((m) => list.find((o) => o.m === m && o.x !== null)).filter(Boolean);
    const nearest = Math.min(...ones.map((o) => Math.abs(o.x)));
    const pair = (key, unit) => {
      if (!ones.length) return 'None';
      const text = ones.map((o) => num(Math.abs(o[key])));
      if (text.length === 2 && text[0] === text[1]) return `±${text[0]}${unit}`;
      return ones.map((o) => signed(o[key])).join(' / ') + unit;
    };
    const w0 = M.spotRadius(zero, s);
    const total = highest - lowest; // every propagating order, not only those listed

    stats($('light-stats'), [
      ['±1 orders, from specular', pair('x', ' mm')],
      ['±1 orders, angle', pair('deviation', '°')],
      ['Orders besides specular', String(total)],
      ['Light in the ±1 orders', share(list.filter((o) => Math.abs(o.m) === 1).reduce((a, o) => a + o.power, 0))],
      ['Specular spot diameter', num(2 * w0.along) + ' mm'],
    ]);
    note($('light-note'), [
      !total && 'The pitch is too fine for this wavelength to diffract, so all the light stays in the specular beam.',
      nearest < 2 * w0.along && 'The first order lands within one spot diameter of the specular beam, so the two overlap. Move the detector back or use a smaller beam to separate them.',
      total && pitch < (5 * s.wavelength) / 1000 && 'The pitch is under five wavelengths. The positions hold, but treat the power in each order as an estimate.',
    ]);

    // Wide-angle orders would squeeze the rest into a dot, so frame the first few
    const reach = (o) => o.x !== null && Math.abs(o.deviation) <= 80;
    const seen = list.filter((o) => reach(o) && Math.abs(o.m) <= 3);
    const half = Math.max(4 * w0.along, ...seen.map((o) => Math.abs(o.x) * 1.12));
    const view = list.filter((o) => o.x !== null && Math.abs(o.x) <= half);
    const floor = Math.pow(10, Math.floor(Math.log10(Math.max(1e-14, Math.min(...view.map((o) => o.power))))) - 1);
    drawPattern(s, view, half, floor);

    chart($('order-chart'), {
      title: 'Power in each diffraction order against position on the detector', x: [-half, half], y: [floor, 1], logY: true,
      xLabel: 'Distance from specular spot (mm)', yLabel: 'Share of light',
      series: [{ type: 'stems', cls: 'c1', points: view.map((o) => [o.x, Math.max(floor, o.power)]) }],
      tips: view.map((o) => ({ x: o.x, text: `Order ${signed(o.m)}\n${signed(o.x)} mm, ${signed(o.deviation)}°\n${share(o.power)}` })),
    });

    const byOrder = new Map(list.map((o) => [o.m, o]));
    $('order-rows').replaceChildren(...list.map((o) => {
      const inner = byOrder.get(o.m - Math.sign(o.m));
      const gap = o.m && o.x !== null && inner && inner.x !== null ? num(Math.abs(o.x - inner.x)) + ' mm' : '–';
      return el('tr', {}, ...[
        o.m === 0 ? '0 (specular)' : signed(o.m), signed(o.deviation) + '°',
        o.x === null ? 'Misses detector' : signed(o.x) + ' mm', gap, share(o.power),
      ].map((t) => el('td', {}, t)));
    }));
  }

  function drawPattern(s, view, half, floor) {
    const w = 1200;
    const h = 220;
    const mm = (2 * half) / w;
    const SPOT = 5; // smallest radius drawn, in canvas pixels, so small spots stay visible
    const data = new Float32Array(w * h);
    view.forEach((o) => {
      const r = M.spotRadius(o, s);
      const a = Math.max(r.along, SPOT * mm);
      const b = Math.max(r.across, SPOT * mm);
      // Peak shown is the order's power, so spots compare with the chart below
      for (let i = 0; i < w; i++) {
        const x = (-half + (i + 0.5) * mm - o.x) / a;
        if (x * x > 40) continue;
        for (let j = 0; j < h; j++) {
          const y = ((j + 0.5 - h / 2) * mm) / b;
          data[j * w + i] += o.power * Math.exp(-2 * (x * x + y * y));
        }
      }
    });
    const lo = Math.log10(floor);
    for (let i = 0; i < data.length; i++) data[i] = data[i] > floor ? Math.log10(data[i]) : lo;
    paint($('pattern'), data, w, h, LIGHT, [lo, 0], 0);
    $('pattern-lo').textContent = num(floor, 1);
    $('pattern-cap').textContent = `${num(2 * half)} mm wide, log brightness. A camera would show the weak orders far dimmer.` +
      (view.some((o) => M.spotRadius(o, s).across < SPOT * mm) ? ' Spots are drawn larger than life.' : '');
  }

  /* ---------- Drawing loop ---------- */

  let queued = false;
  let slow = 0;

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  }

  function draw() {
    const pitch = pitchOf(state);
    const theory = M.cusp(state.radius, pitch);
    clearTimeout(slow);
    $('status').textContent = '';
    if (!theory) {
      note($('cut-note'), [`A feed of ${length(pitch)} per turn is wider than the tool itself (${length(2000 * state.radius)}), so the passes do not overlap. Lower the feed or use a larger radius. The results below are still for the last valid settings.`]);
      return;
    }
    const used = state.pv ? M.cuspStats(state.pv) : theory;
    const s = scopeInput(pitch, used.pv);
    drawCut(pitch, theory, used);
    drawScope(s);
    drawLight(pitch, used.pv);
    // Every camera pixel is computed, so wait until the slider rests
    slow = setTimeout(() => {
      drawFull(s);
      if (Object.keys(state).some((k) => state[k] !== defaults[k]) || location.hash.includes('radius=')) writeHash();
    }, 150);
  }

  function start() {
    FIELDS.forEach((f) => document.querySelector(`[data-fields="${f.group}"]`).append(buildField(f)));
    readHash();
    sync();

    $('reset').addEventListener('click', () => {
      Object.assign(state, defaults);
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
      if (!location.hash.includes('radius=')) return; // a jump to a heading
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
