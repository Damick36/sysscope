'use strict';
/* renderer.js — dashboard shell, config UI, data sources, loop. */

const NATIVE = !!(window.sysscope && window.sysscope.isNative);

const VIZ_OPTIONS = [
  { id: 'bars', label: 'Spectrum bars' },
  { id: 'radial', label: 'Radial analyzer' },
  { id: 'wave', label: 'Scrolling wave' },
  { id: 'lightning', label: 'Lightning' },
  { id: 'pipes', label: '3D pipes' },
  { id: 'gauge', label: 'Dial / gauge' }
];
const FILL_OPTIONS = [
  { id: 'auto', label: 'Auto (channels if multi, scroll if single)' },
  { id: 'channels', label: 'Channels (one bar per source)' },
  { id: 'history', label: 'History (scroll through time)' }
];

const CONFIG_VERSION = 3;

const DEFAULT_CONFIG = {
  v: CONFIG_VERSION,
  layout: 'grid',
  intervalMs: 1000,
  panels: [
    { id: 'p1', metricId: 'cpu.cores', viz: 'bars',      fill: 'auto', bars: 24,  w: 2 },
    { id: 'p2', metricId: 'gpu.load',  viz: 'pipes',     fill: 'auto', bars: 24,  w: 2 },
    { id: 'p3', metricId: 'cpu.temp',  viz: 'lightning', fill: 'auto', bars: 24,  w: 1 },
    { id: 'p4', metricId: 'mem.load',  viz: 'radial',    fill: 'auto', bars: 64,  w: 1 },
    { id: 'p5', metricId: 'mem.used',  viz: 'wave',      fill: 'auto', bars: 120, w: 2 }
  ]
};

const CLUSTER_CONFIG = {
  v: CONFIG_VERSION,
  layout: 'cluster',
  intervalMs: 1000,
  panels: [
    { id: 'cl-cpu',   metricId: 'cpu.load', viz: 'gauge', pos: { col: 2, row: 1, rowSpan: 2 } },
    { id: 'cl-gpu',   metricId: 'gpu.load', viz: 'gauge', pos: { col: 3, row: 1, rowSpan: 2 } },
    { id: 'cl-ram',   metricId: 'mem.load', viz: 'gauge', pos: { col: 1, row: 1 } },
    { id: 'cl-ctemp', metricId: 'cpu.temp', viz: 'gauge', pos: { col: 1, row: 2 } },
    { id: 'cl-vram',  metricId: 'gpu.vram', viz: 'gauge', pos: { col: 4, row: 1 } },
    { id: 'cl-gtemp', metricId: 'gpu.temp', viz: 'gauge', pos: { col: 4, row: 2 } },
    { id: 'cl-rx',    metricId: 'net.rx',   viz: 'gauge', pos: { col: 1, row: 3, colSpan: 2 } },
    { id: 'cl-tx',    metricId: 'net.tx',   viz: 'gauge', pos: { col: 3, row: 3, colSpan: 2 } }
  ]
};

const PRESETS = { default: DEFAULT_CONFIG, cluster: CLUSTER_CONFIG };

const memStore = {};
function safeStorageGet(k) { try { return localStorage.getItem(k); } catch { return memStore[k] || null; } }
function safeStorageSet(k, v) { try { localStorage.setItem(k, v); } catch { memStore[k] = v; } }

let config = null;
let snapshot = { t: 0, metrics: {} };
const panelEls = new Map();
const runtimes = new Map();
let maxZ = 0;

// ===== data sources =====
const SIM_DESC = {
  'cpu.load':     { label: 'CPU Load',       short: 'CPU',      unit: '%',   kind: 'single', min: 0,  max: 100 },
  'cpu.cores':    { label: 'CPU Cores',      short: 'CPU',      unit: '%',   kind: 'multi',  min: 0,  max: 100 },
  'cpu.temp':     { label: 'CPU Temp',       short: 'CPU TEMP', unit: '\u00B0C',  kind: 'single', min: 25, max: 95  },
  'cpu.coretemp': { label: 'CPU Core Temps', short: 'CPU TEMP', unit: '\u00B0C',  kind: 'multi',  min: 25, max: 95  },
  'cpu.clock':    { label: 'CPU Clock',      short: 'CLOCK',    unit: 'GHz', kind: 'multi',  min: 0,  max: 5.5 },
  'mem.load':     { label: 'Memory Used',    short: 'RAM',      unit: '%',   kind: 'single', min: 0,  max: 100 },
  'mem.used':     { label: 'Memory',         short: 'RAM',      unit: 'GB',  kind: 'single', min: 0,  max: 32  },
  'gpu.load':     { label: 'GPU Load',       short: 'GPU',      unit: '%',   kind: 'single', min: 0,  max: 100 },
  'gpu.temp':     { label: 'GPU Temp',       short: 'GPU TEMP', unit: '\u00B0C',  kind: 'single', min: 25, max: 95  },
  'gpu.vram':     { label: 'GPU VRAM',       short: 'VRAM',     unit: 'GB',  kind: 'single', min: 0,  max: 12  },
  'net.rx':       { label: 'Net Down',       short: 'NET \u2193',    unit: 'Mbps', kind: 'single', min: 0, max: 1000 },
  'net.tx':       { label: 'Net Up',         short: 'NET \u2191',    unit: 'Mbps', kind: 'single', min: 0, max: 1000 }
};

function makeSim() {
  const N = 16;
  let cores = Array.from({ length: N }, () => 0.15 + Math.random() * 0.1);
  let cpuTemp = 45, gpuLoad = 0.25, gpuTemp = 42, mem = 11, rx = 0.05, tx = 0.03;
  const walk = (v, step, spike) => { if (Math.random() < spike) v += (Math.random() - 0.2) * 0.6; v += (Math.random() - 0.5) * step; return Math.max(0.02, Math.min(1, v)); };
  const lp = (c, t, k) => c + (t - c) * k;
  let timer = null;
  function tick(cb) {
    cores = cores.map((c) => walk(c, 0.1, 0.03));
    const load = cores.reduce((a, b) => a + b, 0) / N;
    cpuTemp = lp(cpuTemp, 35 + load * 53, 0.06);
    gpuLoad = walk(gpuLoad, 0.06, 0.02);
    gpuTemp = lp(gpuTemp, 34 + gpuLoad * 52, 0.05);
    mem = Math.max(4, Math.min(31, mem + (Math.random() - 0.5) * 0.25));
    rx = walk(rx, 0.05, 0.05); tx = walk(tx, 0.04, 0.04);
    const vram = 1.2 + gpuLoad * 10;
    const D = (id, extra) => Object.assign({}, SIM_DESC[id], { available: true }, extra);
    cb({
      t: Date.now(),
      metrics: {
        'cpu.load':     D('cpu.load',     { value: +(load * 100).toFixed(1) }),
        'cpu.cores':    D('cpu.cores',    { values: cores.map((c) => +(c * 100).toFixed(1)) }),
        'cpu.temp':     D('cpu.temp',     { value: +cpuTemp.toFixed(1) }),
        'cpu.coretemp': D('cpu.coretemp', { values: cores.map((c) => +(35 + c * 50).toFixed(1)) }),
        'cpu.clock':    D('cpu.clock',    { values: cores.map((c) => +(1.2 + c * 4).toFixed(2)) }),
        'mem.load':     D('mem.load',     { value: +((mem / 32) * 100).toFixed(1) }),
        'mem.used':     D('mem.used',     { value: +mem.toFixed(2) }),
        'gpu.load':     D('gpu.load',     { value: +(gpuLoad * 100).toFixed(1) }),
        'gpu.temp':     D('gpu.temp',     { value: +gpuTemp.toFixed(1) }),
        'gpu.vram':     D('gpu.vram',     { value: +vram.toFixed(2) }),
        'net.rx':       D('net.rx',       { value: +(rx * 1000).toFixed(1) }),
        'net.tx':       D('net.tx',       { value: +(tx * 1000).toFixed(1) })
      }
    });
  }
  return {
    native: false,
    start(cb, ms) { this.stop(); tick(cb); timer = setInterval(() => tick(cb), ms); },
    stop() { if (timer) clearInterval(timer); timer = null; },
    setInterval(cb, ms) { this.start(cb, ms); }
  };
}
const sim = NATIVE ? null : makeSim();

// ===== config =====
async function loadConfig() {
  if (NATIVE) {
    const c = await window.sysscope.getConfig();
    if (c && c.panels && c.v === CONFIG_VERSION) return c;
    return structuredClone(DEFAULT_CONFIG);
  }
  const raw = safeStorageGet('sysscope.config');
  if (raw) { try { const c = JSON.parse(raw); if (c && c.panels && c.v === CONFIG_VERSION) return c; } catch {} }
  return structuredClone(CLUSTER_CONFIG);
}
async function persistConfig() {
  config.v = CONFIG_VERSION;
  if (NATIVE) { await window.sysscope.setConfig(config); }
  else { safeStorageSet('sysscope.config', JSON.stringify(config)); }
}
let _persistTimer = null;
function schedulePersist() { clearTimeout(_persistTimer); _persistTimer = setTimeout(persistConfig, 400); }

async function applyPreset(name) {
  const preset = PRESETS[name];
  if (!preset) return;
  config = JSON.parse(JSON.stringify(preset));
  config.intervalMs = parseInt(intervalSel.value, 10) || config.intervalMs;
  await persistConfig();
  rebuildAll();
}
function uid() { return 'p' + Math.random().toString(36).slice(2, 8); }

// ===== DOM =====
const grid = document.getElementById('grid');

function metricHeadline(metric) {
  if (!metric || !metric.available) return '--';
  const v = metric.kind === 'multi' ? Viz.avg(metric.values) : metric.value;
  if (v == null) return '--';
  const dec = (metric.unit === 'GB' || metric.unit === 'GHz') ? 1 : 0;
  return v.toFixed(dec) + metric.unit;
}
function modeBadge(panel, metric) {
  if (!metric) return '';
  if (panel.viz === 'wave') return 'WAVE';
  if (panel.viz === 'lightning') return 'ARC';
  if (panel.viz === 'pipes') return '3D';
  return Viz.resolveMode(panel, metric) === 'channels' ? 'CHANNELS' : 'SCROLL';
}

function buildPanel(panel) {
  const root = document.createElement('div');
  root.className = 'panel';
  root.dataset.w = panel.w || 1;
  if (config.free) {
    if (!panel.rect) panel.rect = { x: 24, y: 24, w: 340, h: 230 };
    if (!panel.z) panel.z = ++maxZ;
    root.style.position = 'absolute';
    root.style.left = panel.rect.x + 'px';
    root.style.top = panel.rect.y + 'px';
    root.style.width = panel.rect.w + 'px';
    root.style.height = panel.rect.h + 'px';
    root.style.zIndex = String(panel.z);
  } else if (config.layout === 'cluster' && panel.pos) {
    root.style.gridColumn = panel.pos.colSpan ? `${panel.pos.col} / span ${panel.pos.colSpan}` : String(panel.pos.col);
    root.style.gridRow = panel.pos.rowSpan ? `${panel.pos.row} / span ${panel.pos.rowSpan}` : String(panel.pos.row);
  }

  const screen = document.createElement('div');
  screen.className = 'screen';
  const label = document.createElement('div');
  label.className = 'p-label';
  const value = document.createElement('div');
  value.className = 'p-value';
  const gear = document.createElement('button');
  gear.className = 'gear'; gear.title = 'Panel settings'; gear.textContent = '\u2699';
  gear.addEventListener('click', () => openModal(panel.id));

  const canvas = document.createElement('canvas');
  canvas.addEventListener('wheel', (e) => {
    if (panel.viz !== 'pipes') return;
    e.preventDefault();
    const z = (panel.zoom || 1) * (e.deltaY < 0 ? 1.1 : 1 / 1.1);
    panel.zoom = Math.max(0.4, Math.min(3.5, z));
    schedulePersist();
  }, { passive: false });

  screen.append(label, value, gear, canvas);
  if (config.free) {
    const handle = document.createElement('div');
    handle.className = 'resize-handle';
    screen.append(handle);
    makeInteractive(root, panel, gear, handle);
  }
  root.append(screen);
  grid.append(root);

  const ctx = canvas.getContext('2d');
  panelEls.set(panel.id, { root, screen, canvas, ctx, label, value, dims: { w: 0, h: 0 } });
  const rt = Viz.makeRuntime(); rt._needsDraw = true;
  runtimes.set(panel.id, rt);
}

function rebuildAll() {
  grid.innerHTML = '';
  panelEls.clear();
  runtimes.clear();
  grid.className = config.free ? 'free' : (config.layout === 'cluster' ? 'cluster' : '');
  maxZ = config.panels.reduce((m, p) => Math.max(m, p.z || 0), 0);
  config.panels.forEach(buildPanel);
  sizeCanvases();
  resetIdle();
}

function sizeCanvases() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  for (const [, el] of panelEls) {
    const r = el.canvas.getBoundingClientRect();
    el.canvas.width = Math.max(1, Math.round(r.width * dpr));
    el.canvas.height = Math.max(1, Math.round(r.height * dpr));
    el.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    el.dims = { w: r.width, h: r.height };
  }
  for (const [, rt] of runtimes) rt._needsDraw = true;
}

function captureRects() {
  const c = grid.getBoundingClientRect();
  for (const panel of config.panels) {
    const el = panelEls.get(panel.id);
    if (!el) continue;
    const r = el.root.getBoundingClientRect();
    panel.rect = { x: Math.round(r.left - c.left), y: Math.round(r.top - c.top), w: Math.round(r.width), h: Math.round(r.height) };
  }
}

function makeInteractive(root, panel, gear, handle) {
  let start = null;
  function begin(e, mode) {
    start = { mode, mx: e.clientX, my: e.clientY, x: panel.rect.x, y: panel.rect.y, w: panel.rect.w, h: panel.rect.h };
    panel.z = ++maxZ; root.style.zIndex = String(panel.z);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    e.preventDefault();
  }
  function move(e) {
    if (!start) return;
    const dx = e.clientX - start.mx, dy = e.clientY - start.my;
    const cw = grid.clientWidth, ch = grid.clientHeight;
    if (start.mode === 'move') {
      panel.rect.x = Math.max(0, Math.min(cw - 24, start.x + dx));
      panel.rect.y = Math.max(0, Math.min(ch - 24, start.y + dy));
      root.style.left = panel.rect.x + 'px'; root.style.top = panel.rect.y + 'px';
    } else {
      panel.rect.w = Math.max(90, start.w + dx);
      panel.rect.h = Math.max(90, start.h + dy);
      root.style.width = panel.rect.w + 'px'; root.style.height = panel.rect.h + 'px';
      sizeCanvases();
    }
  }
  function end() {
    start = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    sizeCanvases(); schedulePersist();
  }
  root.addEventListener('pointerdown', (e) => {
    if (e.target === gear || gear.contains(e.target) || e.target === handle) return;
    begin(e, 'move');
  });
  handle.addEventListener('pointerdown', (e) => { e.stopPropagation(); begin(e, 'resize'); });
}

function updateFreeBtn() {
  const b = document.getElementById('free-toggle');
  if (!b) return;
  b.textContent = config.free ? '\uD83D\uDD13 Free: on' : '\uD83D\uDD12 Free: off';
  b.classList.toggle('primary', !!config.free);
}

// ===== modal =====
const backdrop = document.getElementById('backdrop');
let editingId = null;

function opt(sel, list, cur) {
  sel.innerHTML = '';
  for (const it of list) {
    const o = document.createElement('option');
    o.value = it.value; o.textContent = it.text;
    if (it.disabled) o.disabled = true;
    if (it.value === cur) o.selected = true;
    sel.append(o);
  }
}
function metricOptions() {
  const entries = Object.entries(snapshot.metrics);
  const list = entries.map(([id, m]) => ({ value: id, text: `${m.label} (${m.unit}${m.kind === 'multi' ? ', multi' : ''})${m.available ? '' : ' \u2014 no data'}` }));
  return list.length ? list : Object.entries(SIM_DESC).map(([id, m]) => ({ value: id, text: m.label }));
}
function openModal(id) {
  editingId = id;
  const panel = config.panels.find((p) => p.id === id);
  if (!panel) return;
  opt(document.getElementById('m-metric'), metricOptions(), panel.metricId);
  opt(document.getElementById('m-viz'), VIZ_OPTIONS.map((v) => ({ value: v.id, text: v.label })), panel.viz);
  opt(document.getElementById('m-fill'), FILL_OPTIONS.map((v) => ({ value: v.id, text: v.label })), panel.fill);
  opt(document.getElementById('m-w'), [{ value: '1', text: '1\u00D7 width' }, { value: '2', text: '2\u00D7 width' }], String(panel.w || 1));
  document.getElementById('m-bars').value = panel.bars || 24;
  document.getElementById('m-color-auto').checked = !panel.color;
  document.getElementById('m-color').value = panel.color || '#00e5ff';
  document.getElementById('m-needle-auto').checked = !panel.needle;
  document.getElementById('m-needle').value = panel.needle || '#eaf1ff';
  document.getElementById('m-bl-on').checked = !!panel.backlight;
  document.getElementById('m-backlight').value = panel.backlight || '#3d5afe';
  document.getElementById('m-text-auto').checked = !panel.textColor;
  document.getElementById('m-text').value = panel.textColor || '#cdd6f4';
  document.getElementById('m-warn').value = Math.round((panel.warn != null ? panel.warn : 0.85) * 100);
  syncModalDynamic();
  backdrop.classList.add('show');
}
function syncModalDynamic() {
  const viz = document.getElementById('m-viz').value;
  const hasFill = (viz === 'bars' || viz === 'radial');
  const hasCount = (viz === 'bars' || viz === 'radial' || viz === 'wave');
  const isGauge = (viz === 'gauge');
  document.getElementById('row-fill').style.display = hasFill ? '' : 'none';
  document.getElementById('row-bars').style.display = hasCount ? '' : 'none';
  document.getElementById('bars-label').textContent = viz === 'radial' ? 'Segments' : (viz === 'wave' ? 'History points' : 'Bars');
  document.getElementById('row-color').style.display = isGauge ? '' : 'none';
  document.getElementById('row-needle').style.display = isGauge ? '' : 'none';
  document.getElementById('row-backlight').style.display = isGauge ? '' : 'none';
  document.getElementById('row-textcolor').style.display = isGauge ? '' : 'none';
  document.getElementById('row-warn').style.display = isGauge ? '' : 'none';
}
function closeModal() { backdrop.classList.remove('show'); editingId = null; }

document.getElementById('m-viz').addEventListener('change', syncModalDynamic);
document.getElementById('m-cancel').addEventListener('click', closeModal);
backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });

document.getElementById('m-save').addEventListener('click', async () => {
  const panel = config.panels.find((p) => p.id === editingId);
  if (!panel) return closeModal();
  panel.metricId = document.getElementById('m-metric').value;
  panel.viz = document.getElementById('m-viz').value;
  panel.fill = document.getElementById('m-fill').value;
  panel.w = parseInt(document.getElementById('m-w').value, 10) || 1;
  panel.bars = Math.max(4, Math.min(256, parseInt(document.getElementById('m-bars').value, 10) || 24));
  panel.color = document.getElementById('m-color-auto').checked ? null : document.getElementById('m-color').value;
  panel.needle = document.getElementById('m-needle-auto').checked ? null : document.getElementById('m-needle').value;
  panel.backlight = document.getElementById('m-bl-on').checked ? document.getElementById('m-backlight').value : null;
  panel.textColor = document.getElementById('m-text-auto').checked ? null : document.getElementById('m-text').value;
  const warnPct = parseInt(document.getElementById('m-warn').value, 10);
  panel.warn = isNaN(warnPct) ? 0.85 : Math.max(0, Math.min(1, warnPct / 100));
  await persistConfig();
  rebuildAll();
  closeModal();
});

function readAppearance() {
  const warnPct = parseInt(document.getElementById('m-warn').value, 10);
  return {
    color: document.getElementById('m-color-auto').checked ? null : document.getElementById('m-color').value,
    needle: document.getElementById('m-needle-auto').checked ? null : document.getElementById('m-needle').value,
    backlight: document.getElementById('m-bl-on').checked ? document.getElementById('m-backlight').value : null,
    textColor: document.getElementById('m-text-auto').checked ? null : document.getElementById('m-text').value,
    warn: isNaN(warnPct) ? 0.85 : Math.max(0, Math.min(1, warnPct / 100))
  };
}
document.getElementById('m-applyall').addEventListener('click', async () => {
  const a = readAppearance();
  for (const p of config.panels) { p.color = a.color; p.needle = a.needle; p.backlight = a.backlight; p.textColor = a.textColor; p.warn = a.warn; }
  await persistConfig();
  rebuildAll();
  closeModal();
});

document.getElementById('m-remove').addEventListener('click', async () => {
  config.panels = config.panels.filter((p) => p.id !== editingId);
  await persistConfig();
  rebuildAll();
  closeModal();
});

document.getElementById('add-panel').addEventListener('click', async () => {
  config.panels.push({ id: uid(), metricId: 'cpu.load', viz: 'bars', fill: 'auto', bars: 24, w: 1 });
  await persistConfig();
  rebuildAll();
});

const intervalSel = document.getElementById('interval');
intervalSel.addEventListener('change', async () => {
  config.intervalMs = parseInt(intervalSel.value, 10);
  await persistConfig();
  if (!NATIVE) sim.setInterval(onData, config.intervalMs);
});

document.getElementById('preset').addEventListener('change', async (e) => {
  const v = e.target.value; e.target.value = '';
  if (v) await applyPreset(v);
});

document.getElementById('free-toggle').addEventListener('click', async () => {
  if (!config.free) { captureRects(); config.free = true; }
  else { config.free = false; }
  updateFreeBtn();
  await persistConfig();
  rebuildAll();
});

const _wc = (id, fn) => { const b = document.getElementById(id); if (b) b.addEventListener('click', fn); };
_wc('wc-min', () => window.sysscope && window.sysscope.winMinimize());
_wc('wc-max', () => window.sysscope && window.sysscope.winMaximize());
_wc('wc-close', () => window.sysscope && window.sysscope.winClose());

document.getElementById('m-popout').addEventListener('click', () => {
  const panel = config.panels.find((p) => p.id === editingId);
  if (panel && window.sysscope && window.sysscope.popoutPanel) window.sysscope.popoutPanel(panel);
  closeModal();
});

function updatePowerBtn() {
  const b = document.getElementById('power-toggle');
  if (!b) return;
  b.textContent = (config && config.lowPower) ? '\u26A1 Low power: on' : '\u26A1 Low power: off';
  b.classList.toggle('primary', !!(config && config.lowPower));
}
document.getElementById('power-toggle').addEventListener('click', async () => {
  config.lowPower = !config.lowPower;
  applyPowerMode();
  updatePowerBtn();
  await persistConfig();
  if (!NATIVE) sim.setInterval(onData, config.lowPower ? Math.max(2000, config.intervalMs || 1000) : (config.intervalMs || 1000));
});

function clampFreePanels() {
  if (!config.free) return;
  const cw = grid.clientWidth, ch = grid.clientHeight;
  for (const panel of config.panels) {
    if (!panel.rect) continue;
    panel.rect.w = Math.min(panel.rect.w, cw);
    panel.rect.h = Math.min(panel.rect.h, ch);
    panel.rect.x = Math.max(0, Math.min(cw - panel.rect.w, panel.rect.x));
    panel.rect.y = Math.max(0, Math.min(ch - panel.rect.h, panel.rect.y));
    const el = panelEls.get(panel.id);
    if (el) { el.root.style.left = panel.rect.x + 'px'; el.root.style.top = panel.rect.y + 'px'; el.root.style.width = panel.rect.w + 'px'; el.root.style.height = panel.rect.h + 'px'; }
  }
  schedulePersist();
}
let resizeTimer = null;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { clampFreePanels(); sizeCanvases(); }, 120); });

// idle chrome-hide for cluster on a second monitor
let idleTimer = null;
function resetIdle() {
  document.body.classList.remove('chrome-hidden');
  clearTimeout(idleTimer);
  if (grid.classList.contains('cluster')) {
    idleTimer = setTimeout(() => document.body.classList.add('chrome-hidden'), 30000);
  }
}
['pointermove', 'pointerdown', 'wheel'].forEach((ev) => grid.addEventListener(ev, resetIdle, { passive: true }));

// hide chrome when the mouse leaves the window (fires only at the viewport edge -> no flicker)
document.documentElement.addEventListener('mouseleave', () => document.body.classList.add('mouse-out'));
document.documentElement.addEventListener('mouseenter', () => document.body.classList.remove('mouse-out'));

// ===== loop =====
function onData(snap) {
  snapshot = snap;
  for (const panel of config.panels) {
    const rt = runtimes.get(panel.id);
    const metric = snap.metrics[panel.metricId];
    if (rt) { Viz.ingest(rt, panel, metric); rt._needsDraw = true; }
    const el = panelEls.get(panel.id);
    if (el) {
      if (panel.viz === 'gauge') { el.label.innerHTML = ''; el.value.textContent = ''; }
      else {
        el.label.innerHTML = `${(metric && metric.label) || panel.metricId}<span class="badge">${modeBadge(panel, metric)}</span>`;
        el.value.textContent = metricHeadline(metric);
      }
    }
  }
}

let _lastDraw = 0;
let DRAW_MS = 1000 / 20;
function applyPowerMode() { DRAW_MS = (config && config.lowPower) ? 1000 / 10 : 1000 / 20; }
function frame(ts) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  if (ts - _lastDraw < DRAW_MS) return;
  _lastDraw = ts;
  for (const panel of config.panels) {
    const el = panelEls.get(panel.id);
    const rt = runtimes.get(panel.id);
    if (!el || !rt || !rt._needsDraw) continue;
    const active = Viz.draw(el.ctx, el.dims.w, el.dims.h, panel, snapshot.metrics[panel.metricId], rt);
    rt._needsDraw = !!active;
  }
}

(async function boot() {
  config = await loadConfig();
  intervalSel.value = String(config.intervalMs || 1000);
  document.getElementById('mode-tag').textContent = NATIVE ? 'LIVE HARDWARE' : 'SIMULATED DATA';
  try { const ver = NATIVE ? await window.sysscope.getVersion() : null; if (ver) document.title = 'SYS///SCOPE  v' + ver; } catch (e) {}
  applyPowerMode();
  updateFreeBtn();
  updatePowerBtn();
  rebuildAll();
  setTimeout(sizeCanvases, 250);
  if (NATIVE) { window.sysscope.onTelemetry(onData); }
  else { sim.start(onData, config.intervalMs || 1000); }
  requestAnimationFrame(frame);
})();
