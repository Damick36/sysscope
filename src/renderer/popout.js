'use strict';
/* Single-panel detached window. Renders one panel's visualization from the shared
   telemetry feed. Frameless, transparent, drag-anywhere, optional always-on-top. */
const params = new URLSearchParams(location.search);
let panel = {};
try { panel = JSON.parse(params.get('cfg') || '{}'); } catch (e) { panel = {}; }

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
let dims = { w: 0, h: 0 };
const rt = Viz.makeRuntime(); rt._needsDraw = true;
let snapshot = { metrics: {} };

function size() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const r = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  dims = { w: r.width, h: r.height };
  rt._needsDraw = true;
}
window.addEventListener('resize', size);
size(); setTimeout(size, 250);

if (window.sysscope && window.sysscope.onTelemetry) {
  window.sysscope.onTelemetry((snap) => {
    snapshot = snap;
    Viz.ingest(rt, panel, snap.metrics[panel.metricId]);
    rt._needsDraw = true;
  });
}

let last = 0; const MS = 1000 / 20;
function frame(ts) {
  requestAnimationFrame(frame);
  if (document.hidden || !rt._needsDraw) return;
  if (ts - last < MS) return;
  last = ts;
  const active = Viz.draw(ctx, dims.w, dims.h, panel, snapshot.metrics[panel.metricId], rt);
  rt._needsDraw = !!active;
}
requestAnimationFrame(frame);

let pinned = (params.get('pinned') === '1');
document.getElementById('pin').classList.toggle('on', pinned);
document.getElementById('pin').addEventListener('click', () => {
  pinned = !pinned;
  if (window.sysscope) window.sysscope.popoutPin(pinned);
  document.getElementById('pin').classList.toggle('on', pinned);
});
document.getElementById('close').addEventListener('click', () => { if (window.sysscope) window.sysscope.popoutClose(); });
