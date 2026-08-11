'use strict';
/*
 * metrics.js (main process) — reads real hardware telemetry via systeminformation.
 * Split into readFast (cheap sensors, poll often) and readSlow (expensive sensors
 * that spawn WMI/nvidia-smi processes — poll rarely). Both mutate a persistent
 * metrics object so the renderer always receives a full merged snapshot.
 */
const si = require('systeminformation');

const avg = (a) => (a && a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

const DESCRIPTORS = {
  'cpu.load':     { label: 'CPU Load',       short: 'CPU',      unit: '%',   kind: 'single', min: 0,  max: 100 },
  'cpu.cores':    { label: 'CPU Cores',      short: 'CPU',      unit: '%',   kind: 'multi',  min: 0,  max: 100 },
  'cpu.temp':     { label: 'CPU Temp',       short: 'CPU TEMP', unit: '\u00B0C',  kind: 'single', min: 25, max: 95  },
  'cpu.coretemp': { label: 'CPU Core Temps', short: 'CPU TEMP', unit: '\u00B0C',  kind: 'multi',  min: 25, max: 95  },
  'cpu.clock':    { label: 'CPU Clock',      short: 'CLOCK',    unit: 'GHz', kind: 'multi',  min: 0,  max: 6   },
  'mem.load':     { label: 'Memory Used',    short: 'RAM',      unit: '%',   kind: 'single', min: 0,  max: 100 },
  'mem.used':     { label: 'Memory',         short: 'RAM',      unit: 'GB',  kind: 'single', min: 0,  max: 64  },
  'gpu.load':     { label: 'GPU Load',       short: 'GPU',      unit: '%',   kind: 'single', min: 0,  max: 100 },
  'gpu.temp':     { label: 'GPU Temp',       short: 'GPU TEMP', unit: '\u00B0C',  kind: 'single', min: 25, max: 95  },
  'gpu.vram':     { label: 'GPU VRAM',       short: 'VRAM',     unit: 'GB',  kind: 'single', min: 0,  max: 12  },
  'net.rx':       { label: 'Net Down',       short: 'NET \u2193',    unit: 'Mbps', kind: 'single', min: 0, max: 1000 },
  'net.tx':       { label: 'Net Up',         short: 'NET \u2191',    unit: 'Mbps', kind: 'single', min: 0, max: 1000 }
};

function blank() {
  const out = {};
  for (const [id, d] of Object.entries(DESCRIPTORS)) {
    out[id] = Object.assign({}, d, { available: false });
    if (d.kind === 'multi') out[id].values = [];
    else out[id].value = null;
  }
  return out;
}

function set(m, id, payload) {
  if (!m[id]) return;
  Object.assign(m[id], payload, { available: true });
}

async function safe(fn) {
  try { return await fn(); } catch (e) { return null; }
}

async function readFast(m) {
  const [load, mem, net] = await Promise.all([
    safe(() => si.currentLoad()),
    safe(() => si.mem()),
    safe(() => si.networkStats())
  ]);

  if (load) {
    if (num(load.currentLoad) !== null) set(m, 'cpu.load', { value: +load.currentLoad.toFixed(1) });
    if (Array.isArray(load.cpus) && load.cpus.length) set(m, 'cpu.cores', { values: load.cpus.map((c) => +(c.load || 0).toFixed(1)) });
  }
  if (mem && mem.total) {
    const usedGb = (mem.total - mem.available) / 1073741824;
    const totalGb = mem.total / 1073741824;
    set(m, 'mem.used', { value: +usedGb.toFixed(2), max: Math.ceil(totalGb) });
    set(m, 'mem.load', { value: +((usedGb / totalGb) * 100).toFixed(1) });
  }
  if (net && net.length) {
    const p = net[0];
    if (num(p.rx_sec) !== null) set(m, 'net.rx', { value: +(p.rx_sec * 8 / 1e6).toFixed(2) });
    if (num(p.tx_sec) !== null) set(m, 'net.tx', { value: +(p.tx_sec * 8 / 1e6).toFixed(2) });
  }
  return m;
}

async function readSlow(m) {
  const [temp, speed, gfx] = await Promise.all([
    safe(() => si.cpuTemperature()),
    safe(() => si.cpuCurrentSpeed()),
    safe(() => si.graphics())
  ]);

  if (temp) {
    if (num(temp.main)) set(m, 'cpu.temp', { value: +temp.main.toFixed(1) });
    if (Array.isArray(temp.cores) && temp.cores.some((x) => num(x))) set(m, 'cpu.coretemp', { values: temp.cores.map((x) => (num(x) ? +x.toFixed(1) : 0)) });
  }
  if (speed && Array.isArray(speed.cores) && speed.cores.length) {
    const maxGhz = Math.max(6, Math.ceil((speed.max || 5) + 0.5));
    set(m, 'cpu.clock', { values: speed.cores.map((g) => +(+g).toFixed(2)), max: maxGhz });
  }
  if (gfx && Array.isArray(gfx.controllers)) {
    const g = gfx.controllers.find((c) => num(c.utilizationGpu) !== null || num(c.temperatureGpu) !== null || num(c.memoryUsed) !== null);
    if (g) {
      if (num(g.utilizationGpu) !== null) set(m, 'gpu.load', { value: +g.utilizationGpu.toFixed(1) });
      if (num(g.temperatureGpu)) set(m, 'gpu.temp', { value: +g.temperatureGpu.toFixed(1) });
      const usedMb = num(g.memoryUsed);
      const totalMb = num(g.memoryTotal) || num(g.vram);
      if (usedMb !== null) { const total = totalMb ? totalMb / 1024 : 12; set(m, 'gpu.vram', { value: +(usedMb / 1024).toFixed(2), max: Math.max(1, Math.ceil(total)) }); }
    }
  }
  return m;
}

module.exports = { blankMetrics: blank, readFast, readSlow, DESCRIPTORS };
