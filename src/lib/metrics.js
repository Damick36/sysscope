'use strict';
/* metrics.js (main process). readFast = cheap sensors; readSlow = expensive ones.
   GPU is read via a lightweight direct nvidia-smi query (falls back to
   si.graphics() only if nvidia-smi is absent), because si.graphics() on Windows
   spawns nvidia-smi PLUS a heavy WMI/PowerShell sweep that spikes a CPU core. */
const si = require('systeminformation');
const { execFile } = require('child_process');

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
function set(m, id, payload) { if (!m[id]) return; Object.assign(m[id], payload, { available: true }); }
async function safe(fn) { try { return await fn(); } catch (e) { return null; } }

function execP(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout) => resolve(err ? null : stdout));
    } catch (e) { resolve(null); }
  });
}

async function readFast(m) {
  const [load, mem] = await Promise.all([
    safe(() => si.currentLoad()),
    safe(() => si.mem())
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
  return m;
}

// GPU: light-weight. Try direct nvidia-smi first; fall back to si.graphics once.
let gpuMode = 'auto'; // 'auto' | 'nvsmi' | 'si'
async function readGpu(m) {
  if (gpuMode !== 'si') {
    const out = await execP('nvidia-smi', ['--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], 4000);
    if (out) {
      gpuMode = 'nvsmi';
      const parts = out.trim().split('\n')[0].split(',').map((x) => parseFloat(x.trim()));
      const [util, temp, usedMb, totalMb] = parts;
      if (isFinite(util)) set(m, 'gpu.load', { value: +util.toFixed(1) });
      if (isFinite(temp)) set(m, 'gpu.temp', { value: +temp.toFixed(1) });
      if (isFinite(usedMb)) set(m, 'gpu.vram', { value: +(usedMb / 1024).toFixed(2), max: isFinite(totalMb) ? Math.max(1, Math.ceil(totalMb / 1024)) : 12 });
      return;
    }
    if (gpuMode === 'auto') gpuMode = 'si';
  }
  const gfx = await safe(() => si.graphics());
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
}

let slowN = 0;
async function readSlow(m) {
  slowN++;
  const doClock = (slowN % 3 === 1); // cpu clock is a heavy WMI call; sample it rarely
  const [temp, net, speed] = await Promise.all([
    safe(() => si.cpuTemperature()),
    safe(() => si.networkStats()),
    doClock ? safe(() => si.cpuCurrentSpeed()) : Promise.resolve(null)
  ]);
  await readGpu(m);

  if (temp) {
    if (num(temp.main)) set(m, 'cpu.temp', { value: +temp.main.toFixed(1) });
    if (Array.isArray(temp.cores) && temp.cores.some((x) => num(x))) set(m, 'cpu.coretemp', { values: temp.cores.map((x) => (num(x) ? +x.toFixed(1) : 0)) });
  }
  if (speed && Array.isArray(speed.cores) && speed.cores.length) {
    const maxGhz = Math.max(6, Math.ceil((speed.max || 5) + 0.5));
    set(m, 'cpu.clock', { values: speed.cores.map((g) => +(+g).toFixed(2)), max: maxGhz });
  }
  if (net && net.length) {
    const p = net[0];
    if (num(p.rx_sec) !== null) set(m, 'net.rx', { value: +(p.rx_sec * 8 / 1e6).toFixed(2) });
    if (num(p.tx_sec) !== null) set(m, 'net.tx', { value: +(p.tx_sec * 8 / 1e6).toFixed(2) });
  }
  return m;
}

module.exports = { blankMetrics: blank, readFast, readSlow, DESCRIPTORS };
