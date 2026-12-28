/* Page logic for the SPDT toolmark analyzer. The physics is in model.js. */
(function () {
  'use strict';

  const M = window.SpdtModel;
  const $ = (id) => document.getElementById('spdt-' + id);

  // Field width and NA from the ZYGO Nexview / NewView 9000 objective chart, square field at 1.0x zoom
  const OBJECTIVES = {
    '2.75': { fov: 3130, na: 0.08 },
    '5.5': { fov: 1560, na: 0.15 },
    '10': { fov: 870, na: 0.3 },
    '20': { fov: 430, na: 0.4 },
    '50': { fov: 170, na: 0.55 },
    '100': { fov: 90, na: 0.85 },
  };

  const FIELDS = [
    { group: 'cut', key: 'radius', label: 'Tool nose radius', unit: 'mm', min: 0.01, max: 100, def: 0.5 },
    { group: 'cut', key: 'rpm', label: 'Spindle speed', unit: 'RPM', min: 10, max: 20000, def: 1000 },
    { group: 'cut', key: 'feed', label: 'Feed', min: 0.001, max: 1000, def: 5, options: { key: 'feedUnit', def: 'mmmin', list: { mmmin: 'mm/min', umrev: 'µm/rev' } } },
    { group: 'cut', key: 'pv', label: 'Measured PV (optional)', unit: 'nm', min: 0.001, max: 10000, optional: true, placeholder: 'use theory' },
    { group: 'scope', key: 'objective', label: 'Objective', def: '20', list: { ...Object.fromEntries(Object.keys(OBJECTIVES).map((m) => [m, m + '×'])), custom: 'Custom' } },
    { group: 'scope', key: 'fov', label: 'Field of view (width)', unit: 'µm', min: 5, max: 20000, def: 430 },
    { group: 'scope', key: 'na', label: 'Numerical aperture (NA)', unit: '', min: 0.01, max: 0.95, def: 0.4 },
    { group: 'scope', key: 'scopeWl', label: 'Microscope wavelength', unit: 'nm', min: 200, max: 2000, def: 633 },
    { group: 'scope', key: 'pixels', label: 'Camera pixels across', unit: 'px', min: 64, max: 2048, def: 1024, integer: true },
    { group: 'scope', key: 'angle', label: 'Groove tilt from columns', unit: '°', min: 0, max: 90, def: 0, linear: true },
    { group: 'scope', key: 'offset', label: 'Distance from part center', unit: 'mm', min: 0, max: 500, def: 5, linear: true, sliderMax: 100 },
    { group: 'scope', key: 'barMin', label: 'Color bar min / max', alone: 'Color bar minimum', unit: 'nm', min: -100000, max: 100000, optional: true, placeholder: 'auto' },
    { group: 'scope', key: 'barMax', joins: 'barMin', label: 'Color bar maximum', unit: 'nm', min: -100000, max: 100000, optional: true, placeholder: 'auto' },
    { group: 'light', key: 'wl', label: 'Wavelength', unit: 'nm', min: 10, max: 20000, def: 633 },
    { group: 'light', key: 'dist', label: 'Surface to detector', unit: 'mm', min: 0.1, max: 100000, def: 100 },
    { group: 'light', key: 'detW', label: 'Detector width / height', alone: 'Detector width', unit: 'mm', min: 0.1, max: 2000, def: 36 },
    { group: 'light', key: 'detH', joins: 'detW', label: 'Detector height', unit: 'mm', min: 0.1, max: 2000, def: 24 },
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

  const plain = (v) => String(v).replace('-', '−');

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
        if (o) Object.assign(state, o);
        sync();
      });
      box.append(s);
      controls[f.key] = { f, input: s };
      return box;
    }
    const input = el('input', { id, type: 'number', step: 'any', min: f.min, max: f.max, inputmode: 'decimal' });
    if (f.optional) input.placeholder = f.placeholder;
    const row = el('div', { class: 'spdt-input' }, input);
    if (f.joins) { // second input of a pair, in the first one's box
      controls[f.joins].input.after(input);
      input.setAttribute('aria-label', f.label);
    } else box.append(row);
    if (f.alone) input.setAttribute('aria-label', f.alone);
    // Says what is allowed when a number is out of range; a pair of inputs shares one line
    const hint = f.joins ? controls[f.joins].hint : el('p', { class: 'spdt-hint', role: 'status', hidden: '' });
    const c = (controls[f.key] = { f, input, hint });
    const unit = () => (f.options ? f.options.list[state[f.options.key]] : f.unit);
    const range = () => `Allowed: ${f.integer ? 'whole numbers, ' : ''}${plain(f.min)} to ${plain(f.max)} ${unit()}`.trim();

    const set = (v, from) => {
      state[f.key] = v;
      if (['fov', 'na'].includes(f.key)) state.objective = 'custom';
      sync(from);
    };
    input.addEventListener('input', () => {
      const v = input.value === '' && f.optional && !input.validity.badInput ? null : input.valueAsNumber;
      const ok = v === null || accepts(f, v);
      input.setAttribute('aria-invalid', String(!ok));
      hint.hidden = ok;
      hint.textContent = ok ? '' : `${range()}.`;
      if (ok) set(v, input);
    });
    input.addEventListener('change', () => { // drop a value that was out of range, and say so
      if (input.getAttribute('aria-invalid') === 'true') {
        hint.textContent = `${range()}. ` + (state[f.key] === null ? 'Cleared.' : `Kept ${plain(state[f.key])}.`);
      }
      sync();
    });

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
    if (!f.optional && !f.alone && !f.joins) {
      const slider = el('input', { type: 'range', min: 0, max: STEPS, step: 1, 'aria-label': f.label + ' slider' });
      slider.addEventListener('input', () => {
        hint.hidden = true;
        set(fromSlider(f, Number(slider.value)), slider);
      });
      box.append(slider);
      c.slider = slider;
    }
    if (!f.joins) box.append(hint);
    return f.joins ? '' : box;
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
        c.slider.setAttribute('aria-valuetext', `${state[key]} ${c.f.unit ?? controls.feedUnit.f.list[state.feedUnit]}`);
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
    if (o && (o.fov !== state.fov || o.na !== state.na)) state.objective = 'custom';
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
  const percent = (p) => (p >= 1e-4 ? num(p * 100) + '%' : num(p));

  /** Each argument after the target is one line of [title, value] pairs. */
  function stats(target, ...lines) {
    target.replaceChildren(...lines.flatMap((line) => line.map(([k, v], i) =>
      el('div', i ? {} : { class: 'first' }, el('dt', {}, k), el('dd', {}, v)))));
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
   * Line/stem chart. series: {type: 'line'|'stems', cls, points: [[x, y]]}.
   * `tips` are the hover stops: {x, y, text}.
   */
  function chart(target, o) {
    const W = Math.max(240, target.clientWidth);
    const H = o.height || 240;
    const m = { l: 56, r: 12, t: 12, b: 40 };
    const scale = (range, log, a, b) => (v) => {
      const t = log ? Math.log(v / range[0]) / Math.log(range[1] / range[0]) : (v - range[0]) / (range[1] - range[0]);
      return a + t * (b - a);
    };
    const X = scale(o.x, false, m.l, W - m.r);
    const Y = scale(o.y, o.logY, H - m.b, m.t);
    const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': o.title });

    (o.logY ? logTicks(o.y, 6) : linearTicks(o.y, 5)).forEach((v) => {
      s.append(svg('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v) }));
      s.append(svg('text', { x: m.l - 6, y: Y(v) + 4, 'text-anchor': 'end' }, tick(v, o.logY)));
    });
    linearTicks(o.x, W < 420 ? 4 : 8).forEach((v) => {
      s.append(svg('text', { x: X(v), y: H - m.b + 16, 'text-anchor': 'middle' }, tick(v, false)));
    });
    s.append(svg('text', { x: (m.l + W - m.r) / 2, y: H - 6, 'text-anchor': 'middle' }, o.xLabel));
    s.append(svg('text', { x: 12, y: (m.t + H - m.b) / 2, 'text-anchor': 'middle', transform: `rotate(-90 12 ${(m.t + H - m.b) / 2})` }, o.yLabel));

    if (o.edges && o.edges.at < o.x[1]) {
      [-1, 1].forEach((side) => {
        const x = X(side * o.edges.at);
        s.append(svg('line', { class: 'ref', x1: x, x2: x, y1: m.t, y2: H - m.b }));
      });
      s.append(svg('text', { x: X(o.edges.at) + 5, y: m.t + 10 }, o.edges.label));
    }
    o.series.forEach((q) => {
      if (q.type === 'line') {
        s.append(svg('path', { class: q.cls, d: 'M' + q.points.map(([x, y]) => X(x).toFixed(1) + ' ' + Y(y).toFixed(1)).join('L') }));
      }
      if (q.type === 'stems') {
        q.points.forEach(([x, y]) => {
          s.append(svg('line', { class: 'stem ' + q.cls, x1: X(x), x2: X(x), y1: H - m.b, y2: Y(y) }));
          s.append(svg('circle', { class: q.cls, cx: X(x), cy: Y(y), r: 5 }));
        });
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
  // Low to high, after the palette of the TalyMap reports that people compare this map with
  const PALETTE = [
    [0, 0, 0], [0, 0, 127], [0, 5, 255], [0, 67, 255], [0, 135, 255], [0, 197, 255], [0, 255, 244],
    [0, 255, 183], [15, 255, 117], [111, 255, 53], [198, 255, 0], [229, 255, 0], [255, 247, 0],
    [255, 196, 0], [255, 149, 0], [255, 99, 0], [255, 79, 23], [255, 148, 127], [255, 199, 199],
    [255, 227, 227], [255, 252, 252],
  ];
  const HEIGHT = ramp(PALETTE);
  const GRAY = ramp([[0, 0, 0], [255, 255, 255]]);

  /** Paint w x h values, clipped to the range lo to hi. */
  function paint(canvas, data, w, h, colors, [lo, hi]) {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < data.length; i++) {
      const t = Math.min(1, Math.max(0, (data[i] - lo) / (hi - lo)));
      const c = colors[Math.round(t * 255)];
      img.data[4 * i] = c[0];
      img.data[4 * i + 1] = c[1];
      img.data[4 * i + 2] = c[2];
      img.data[4 * i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  /* ---------- Sections ---------- */

  const pitchOf = (s) => (s.feedUnit === 'umrev' ? s.feed : M.pitchFromFeed(s.feed, s.rpm));

  function drawCut(pitch, theory, used) {
    stats($('cut-stats'), [
      ['Groove pitch (feed per turn)', length(pitch)],
      ['Spatial frequency', num(1000 / pitch) + ' /mm'],
    ], [
      ['Theoretical PV', height(theory.pv)],
      [state.pv ? 'Ra from measured PV' : 'Theoretical Ra', height(used.ra)],
      [state.pv ? 'Rq from measured PV' : 'Theoretical Rq', height(used.rq)],
    ]);
    $('cut-ra').textContent = `Ra = (1/f) ∫ |h(x) − mean| dx = 4 PV / (9√3) ≈ 0.257 × ${height(used.pv)} = ${height(used.ra)}` +
      (state.pv ? '' : ', the same as 0.032 f² / R');
    note($('cut-note'), [
      state.pv && `Using your measured PV of ${height(state.pv)}, ${num(state.pv / theory.pv)} times the theoretical cusp. The cusp shape is kept and only its height changes.`,
      !state.pv && 'These are the geometric minimum. Real surfaces are rougher, especially at fine feeds, so enter a measured PV if you have one.',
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

  function purpose(c, s) {
    const camera = `the camera can sample periods down to ${length(2 * c.pixel)}`;
    if (c.state === 'lost') return `Here the ${length(s.pitch)} pitch is too fine for the optics, so the toolmark disappears instead of aliasing.`;
    if (c.state === 'aliased') return `Here the pitch is ${length(s.pitch)} and ${camera}, so the stripes in this map are aliased.`;
    return `Here the pitch is ${length(s.pitch)} and ${camera}, so the toolmark does not alias.`;
  }

  function scopeInput(pitch, pv) {
    return { pitch, pv, fov: state.fov, pixels: state.pixels, resolution: M.sparrow(state.scopeWl, state.na), angle: state.angle, offsetMm: state.offset };
  }

  function drawScope(s) {
    const c = M.classify(s);
    const [head, body] = verdict(c, s);
    $('verdict').replaceChildren(el('b', {}, head), body);
    $('purpose').textContent = purpose(c, s);
    stats($('scope-stats'), [
      ['Pixel size on the part', length(c.pixel)],
      ['Shortest period, camera', length(2 * c.pixel)],
      ['Shortest period, optics', length(s.resolution)],
    ], [
      ['Measured PV', measuredPv],
      ['Actual PV', height(s.pv)],
    ]);
    note($('scope-note'), [
      s.pv > state.scopeWl / 8 && 'This toolmark is tall enough that a real microscope may no longer respond linearly, so treat the measured heights as approximate.',
      map && map.rejected && 'The color bar minimum is not below the maximum, so the map uses the automatic range.',
      s.fov < 2 * s.pitch && 'The field of view covers fewer than two grooves.',
    ]);
  }

  let measuredPv = ''; // read off the full frame, so it follows a moment after the rest
  let map = null; // last frame: heights with y upwards, and the color bar's range

  const RULER = 44 + 78; // width taken by the vertical ruler and the color bar

  /** Ruler along one side of a map; minor ticks at a fifth of the labelled step. */
  function ruler(target, side, size, [lo, hi], unit) {
    const across = side === 'x';
    const box = across ? [size, 34] : [44, size];
    const s = svg('svg', { width: box[0], height: box[1], viewBox: `0 0 ${box.join(' ')}`, 'aria-hidden': 'true' });
    let count = Math.min(8, Math.ceil(size / 60));
    let major = linearTicks([lo, hi], count);
    while (major.length < 2 && size > 80) major = linearTicks([lo, hi], ++count); // a lone 0 gives no scale
    const minor = (major.length > 1 ? major[1] - major[0] : hi - lo) / 5;
    const at = (v) => (across ? (v - lo) / (hi - lo) : (hi - v) / (hi - lo)) * size;
    for (let i = Math.ceil(lo / minor - 1e-9); i * minor <= hi + minor * 1e-9; i++) {
      const p = at(i * minor);
      const len = i % 5 ? 3 : 7;
      s.append(svg('line', across ? { x1: p, x2: p, y1: 0, y2: len } : { x1: 44 - len, x2: 44, y1: p, y2: p }));
    }
    major.forEach((v, i) => {
      const p = at(v);
      const text = tick(v, false);
      if (across) {
        const last = i === major.length - 1;
        s.append(svg('text', { x: Math.min(size - 2, p), y: 20, 'text-anchor': p < 8 ? 'start' : p > size - 24 ? 'end' : 'middle' }, last ? `${text} ${unit}` : text));
      } else s.append(svg('text', { x: 34, y: Math.min(size - 2, Math.max(10, p + 4)), 'text-anchor': 'end' }, text));
    });
    target.replaceChildren(s);
  }

  /** Labels of a color bar: [text, distance from the top as a fraction]. */
  function bar(target, labels) {
    target.replaceChildren(...labels.map(([text, at]) => {
      const e = el('span', {}, text);
      e.style.top = 100 * at + '%';
      return e;
    }));
  }

  /** Draw the whole field at the width of the page. */
  function sizeFull(s) {
    const dpr = window.devicePixelRatio || 1;
    const room = Math.max(160, $('map-body').clientWidth - RULER);
    const n = s.pixels;
    paint($('full'), map.data, n, n, HEIGHT, map.range);
    // Whole dots per pixel when they fit. Otherwise the browser shrinks the map smoothly.
    const size = Math.min(room, (n * Math.max(1, Math.floor((room * dpr) / n))) / dpr);
    const fit = (size * dpr) / n;
    $('full').style.width = size + 'px';
    $('full').style.imageRendering = fit < 1 ? 'auto' : 'pixelated';
    const mm = s.fov >= 100;
    const span = [0, mm ? s.fov / 1000 : s.fov];
    ruler($('axis-x'), 'x', size, span, mm ? 'mm' : 'µm');
    ruler($('axis-y'), 'y', size, span, mm ? 'mm' : 'µm');
    $('axis-unit').textContent = mm ? 'mm' : 'µm';
    $('full-cap').textContent = `${n} × ${n} pixels.` +
      (fit < 1 ? ` Shown at ${Math.round(fit * 100)}% of actual size to fit your screen, which can add bands that are not in the data.` : '');
  }

  function drawFull(s) {
    const n = s.pixels;
    const data = M.frame(s);
    const iso = M.heightParameters(data);

    const peak = Math.max(iso.Sp, iso.Sv);
    const major = peak > s.pv * 1e-6 ? linearTicks([0, peak], 5)[1] : 1;
    const limit = major * Math.ceil(Math.max(peak, major) / major - 1e-9);
    const upright = new Float32Array(n * n); // y runs upwards on the map
    for (let j = 0; j < n; j++) upright.set(data.subarray(j * n, (j + 1) * n), (n - 1 - j) * n);
    const chosen = [state.barMin ?? -limit, state.barMax ?? limit];
    const rejected = chosen[0] >= chosen[1];
    const range = rejected ? [-limit, limit] : chosen;
    map = { data: upright, range, rejected };
    const [lo, hi] = range;
    const inner = linearTicks(range, 6).filter((v) => Math.min(v - lo, hi - v) > 0.05 * (hi - lo));
    bar($('bar'), [hi, ...inner, lo].map((v) => [tick(v, false), (hi - v) / (hi - lo)]));

    $('full-title').textContent = `${state.objective === 'custom' ? 'Custom objective' : state.objective + '×'}, ${num(state.offset)} mm from part center`;
    const cell = (v) => (v === null ? '–' : v.toFixed(4));
    $('iso').replaceChildren(el('table', {},
      el('caption', {}, 'ISO 25178'),
      el('thead', {}, el('tr', {}, el('th', { colspan: 6, scope: 'colgroup' }, 'Height Parameters'))),
      el('tbody', {}, ...[['Sq', 'Sv'], ['Ssk', 'Sz'], ['Sku', 'Sa'], ['Sp', null]].map((pair) => el('tr', {}, ...pair.flatMap((k) => (k
        ? [el('th', { scope: 'row' }, k), el('td', {}, cell(iso[k])), el('td', {}, k === 'Ssk' || k === 'Sku' ? '' : 'nm')]
        : [el('td', { colspan: 3 })])))))));

    measuredPv = height(iso.Sz);
    drawScope(s);
    sizeFull(s);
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
    const hits = (o) => o.x !== null && Math.abs(o.x) <= state.detW / 2;
    const total = highest - lowest; // every propagating order, not only those listed

    stats($('light-stats'), [
      ['±1 orders, from specular', pair('x', ' mm')],
      ['±1 orders, angle', pair('deviation', '°')],
      ['Orders besides specular', String(total)],
    ], [
      ['Efficiency, ±1 orders total', percent(list.filter((o) => Math.abs(o.m) === 1).reduce((a, o) => a + o.power, 0))],
      ['Spots on the detector', String(list.filter(hits).length)],
      ['Specular spot diameter', num(2 * w0.along) + ' mm'],
    ]);
    note($('light-note'), [
      !total && 'The pitch is too fine for this wavelength to diffract, so all the light stays in the specular beam.',
      nearest < 2 * w0.along && 'The first order lands within one spot diameter of the specular beam, so the two overlap. Move the detector back or use a smaller beam to separate them.',
      total && pitch < (5 * s.wavelength) / 1000 && 'The pitch is under five wavelengths. The positions hold, but treat the efficiencies as an estimate.',
    ]);

    // Wide-angle orders would squeeze the rest into a dot, so frame the first few
    const reach = (o) => o.x !== null && Math.abs(o.deviation) <= 80;
    const seen = list.filter((o) => reach(o) && Math.abs(o.m) <= 3);
    const half = Math.max(4 * w0.along, ...seen.map((o) => Math.abs(o.x) * 1.12));
    const view = list.filter((o) => o.x !== null && Math.abs(o.x) <= half);
    const floor = Math.pow(10, Math.floor(Math.log10(Math.max(1e-14, Math.min(...view.map((o) => o.power))))) - 1);
    drawPattern(s, list.filter((o) => o.x !== null));

    chart($('order-chart'), {
      title: 'Diffraction efficiency of each order against position on the detector', x: [-half, half], y: [floor, 1], logY: true,
      xLabel: 'Distance from specular spot (mm)', yLabel: 'Diffraction efficiency',
      edges: { at: state.detW / 2, label: 'Detector edge' },
      series: [{ type: 'stems', cls: 'c1', points: view.map((o) => [o.x, Math.max(floor, o.power)]) }],
      tips: view.map((o) => ({ x: o.x, text: `Order ${signed(o.m)}\n${signed(o.x)} mm, ${signed(o.deviation)}°\nEfficiency ${percent(o.power)}` })),
    });

    const byOrder = new Map(list.map((o) => [o.m, o]));
    $('order-rows').replaceChildren(...list.map((o) => {
      const inner = byOrder.get(o.m - Math.sign(o.m));
      const gap = o.m && o.x !== null && inner && inner.x !== null ? num(Math.abs(o.x - inner.x)) + ' mm' : '–';
      return el('tr', {}, ...[
        o.m === 0 ? '0 (specular)' : signed(o.m), signed(o.deviation) + '°',
        o.x === null ? 'Never arrives' : signed(o.x) + ' mm' + (hits(o) ? '' : ' (off detector)'), gap, percent(o.power),
      ].map((t) => el('td', {}, t)));
    }));
  }

  /** The detector face to scale, with the specular beam at its center. */
  function drawPattern(s, spots) {
    const peaks = spots.map((o) => M.peakIrradiance(o, s));
    const brightest = Math.max(...peaks);
    const visible = peaks.filter((_, i) => Math.abs(spots[i].x) <= state.detW / 2).map((e) => e / brightest);
    // One decade below the weakest spot on the detector
    const lo = Math.floor(Math.log10(Math.min(1e-2, Math.max(1e-14, Math.min(...visible))))) - 1;
    const floor = Math.pow(10, lo);
    const long = 1200;
    const mm = Math.max(state.detW, state.detH) / long;
    const w = Math.max(1, Math.round(state.detW / mm));
    const h = Math.max(1, Math.round(state.detH / mm));
    const SPOT = 5; // smallest radius drawn, in canvas pixels, so small spots stay visible
    const data = new Float32Array(w * h);
    spots.forEach((o, n) => {
      const r = M.spotRadius(o, s);
      const a = Math.max(r.along, SPOT * mm);
      const b = Math.max(r.across, SPOT * mm);
      for (let i = 0; i < w; i++) {
        const x = ((i + 0.5 - w / 2) * mm - o.x) / a;
        if (x * x > 40) continue;
        for (let j = 0; j < h; j++) {
          const y = ((j + 0.5 - h / 2) * mm) / b;
          data[j * w + i] += (peaks[n] / brightest) * Math.exp(-2 * (x * x + y * y));
        }
      }
    });
    for (let i = 0; i < data.length; i++) data[i] = data[i] > floor ? Math.log10(data[i]) : lo;
    paint($('pattern'), data, w, h, GRAY, [lo, 0]);

    const room = Math.max(160, $('pattern-map').parentElement.clientWidth - 28 - RULER);
    const width = Math.min(room, (520 * w) / h); // keeps a tall detector on screen
    $('pattern').style.width = width + 'px';
    ruler($('pattern-x'), 'x', width, [-state.detW / 2, state.detW / 2], 'mm');
    ruler($('pattern-y'), 'y', (width * h) / w, [-state.detH / 2, state.detH / 2], 'mm');
    const skip = [1, 2, 3, 4, 5, 6, 7].find((k) => lo % k === 0 && -lo / k <= 7) || -lo;
    bar($('pattern-bar'), Array.from({ length: -lo / skip + 1 }, (_, i) => [tick(Math.pow(10, -i * skip), true), (i * skip) / -lo]));
    $('pattern-title').textContent = `${num(state.detW)} × ${num(state.detH)} mm detector, ${num(state.dist)} mm from surface`;
    $('pattern-cap').textContent = 'Specular beam at the center. Irradiance is divided by its highest peak and drawn on a log scale, so a camera would show the weak orders far dimmer.' +
      (spots.some((o) => M.spotRadius(o, s).across < SPOT * mm) ? ' Spots are drawn larger than life.' : '');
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
      document.querySelectorAll('.spdt-hint').forEach((h) => { h.hidden = true; });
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
