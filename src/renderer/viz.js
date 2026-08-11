'use strict';
/* viz.js — rendering engine (browser global `Viz`). */
(function () {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const avg = (a) => (a && a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

  function heatRGB(t) {
    t = clamp(t, 0, 1);
    let r, g, b;
    if (t < 0.5) { const k = t / 0.5; r = Math.round(255 * k); g = Math.round(230 - 15 * k); b = Math.round(120 - 120 * k); }
    else { const k = (t - 0.5) / 0.5; r = 255; g = Math.round(215 - 215 * k); b = Math.round(30 * k); }
    return { r, g, b };
  }
  function heatColor(t) { const c = heatRGB(t); return `rgb(${c.r},${c.g},${c.b})`; }
  function hexRGB(hex) {
    if (!hex || typeof hex !== 'string') return null;
    let m = hex.replace('#', '');
    if (m.length === 3) m = m.split('').map((c) => c + c).join('');
    if (m.length !== 6) return null;
    const n = parseInt(m, 16);
    if (isNaN(n)) return null;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function resolveMode(panel, metric) {
    if (panel.viz === 'wave') return 'history';
    if (panel.fill === 'channels') return metric.kind === 'multi' ? 'channels' : 'history';
    if (panel.fill === 'history') return 'history';
    return metric.kind === 'multi' ? 'channels' : 'history';
  }
  function normalize(metric, raw) {
    if (raw == null) return 0;
    const span = (metric.max - metric.min) || 1;
    return clamp((raw - metric.min) / span, 0, 1);
  }
  function makeRuntime() {
    return { anim: [], peaks: [], buf: null, head: 0, lastHead: -1, mode: null };
  }
  function ensureLen(rt, key, n) {
    if (!rt[key] || rt[key].length !== n) rt[key] = new Array(n).fill(0);
  }

  function ingest(rt, panel, metric) {
    if (!metric) return;
    if (panel.viz === 'lightning' || panel.viz === 'pipes' || panel.viz === 'gauge') {
      const agg = metric.kind === 'multi' ? avg(metric.values) : metric.value;
      rt.level = normalize(metric, agg);
      rt.mode = 'field';
      return;
    }
    const mode = resolveMode(panel, metric);
    rt.mode = mode;
    if (mode === 'channels') {
      rt.targets = (metric.values || []).map((v) => normalize(metric, v));
    } else {
      const n = Math.max(4, panel.bars || 24);
      if (!rt.buf || rt.buf.length !== n) { rt.buf = new Array(n).fill(0); rt.head = 0; }
      const agg = metric.kind === 'multi' ? avg(metric.values) : metric.value;
      rt.buf[rt.head] = normalize(metric, agg);
      rt.lastHead = rt.head;
      rt.head = (rt.head + 1) % n;
    }
  }

  function barGradient(ctx, floor, top) {
    const g = ctx.createLinearGradient(0, floor, 0, top);
    g.addColorStop(0.0, '#00e676');
    g.addColorStop(0.55, '#c6ff00');
    g.addColorStop(0.8, '#ffab00');
    g.addColorStop(1.0, '#ff1744');
    return g;
  }

  function drawBars(ctx, w, h, panel, metric, rt) {
    const mode = rt.mode || resolveMode(panel, metric);
    const src = mode === 'channels' ? (rt.targets || []) : (rt.buf || []);
    const n = src.length || 1;
    ensureLen(rt, 'anim', n); ensureLen(rt, 'peaks', n);
    const padX = 16, padTop = 30, padBot = 16;
    const gap = n > 40 ? 1 : (n > 24 ? 2 : 4);
    const bw = Math.max(1, (w - padX * 2 - gap * (n - 1)) / n);
    const floor = h - padBot, top = padTop, span = floor - top;
    const grad = barGradient(ctx, floor, top);
    const showIdx = (mode === 'channels' && bw >= 10);
    if (showIdx) { ctx.font = `${Math.max(8, R_ish(bw)) | 0}px "Share Tech Mono", monospace`; ctx.textAlign = 'center'; }

    for (let i = 0; i < n; i++) {
      const t = src[i] || 0;
      rt.anim[i] += (t - rt.anim[i]) * 0.35;
      const v = rt.anim[i];
      const x = padX + i * (bw + gap);
      const bh = v * span;
      // segmented LED bar (no per-segment glow — keeps CPU cost low)
      ctx.fillStyle = grad;
      const seg = 6, sgap = 2, lit = Math.floor(bh / seg);
      for (let s = 0; s < lit; s++) { const sy = floor - (s + 1) * seg + sgap / 2; ctx.fillRect(x, sy, bw, seg - sgap); }
      // peak-hold cap (single glow)
      rt.peaks[i] = Math.max((rt.peaks[i] || 0) - 0.9, bh);
      ctx.fillStyle = '#ffffff'; ctx.shadowColor = '#ffffff'; ctx.shadowBlur = 8;
      ctx.fillRect(x, floor - rt.peaks[i] - 3, bw, 3); ctx.shadowBlur = 0;
      if (mode !== 'channels' && i === rt.lastHead) {
        ctx.strokeStyle = 'rgba(0,229,255,.9)'; ctx.lineWidth = 1.5;
        ctx.shadowColor = '#00e5ff'; ctx.shadowBlur = 10;
        ctx.strokeRect(x - 1, top - 3, bw + 2, span + 4); ctx.shadowBlur = 0;
      }
      if (showIdx) { ctx.fillStyle = 'rgba(150,165,205,.7)'; ctx.fillText(String(i), x + bw / 2, h - 5); }
    }
    if (showIdx) ctx.textAlign = 'start';
  }
  function R_ish(bw) { return Math.min(10, Math.max(7, bw * 0.5)); }

  function drawRadial(ctx, w, h, panel, metric, rt) {
    const mode = rt.mode || resolveMode(panel, metric);
    const src = mode === 'channels' ? (rt.targets || []) : (rt.buf || []);
    const n = src.length || 1;
    ensureLen(rt, 'anim', n);
    const cx = w / 2, cy = h / 2 + 6, rIn = Math.min(w, h) * 0.15, maxLen = Math.min(w, h) * 0.30;
    const lw = Math.max(2, (2 * Math.PI * rIn / n) * 0.55);
    for (let i = 0; i < n; i++) {
      const t = src[i] || 0;
      rt.anim[i] += (t - rt.anim[i]) * 0.3;
      const v = rt.anim[i];
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const len = rIn * 0.25 + v * maxLen;
      const col = heatColor(v);
      const ca = Math.cos(a), sa = Math.sin(a);
      ctx.strokeStyle = col; ctx.lineWidth = lw;
      ctx.shadowColor = col; ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(cx + ca * rIn, cy + sa * rIn);
      ctx.lineTo(cx + ca * (rIn + len), cy + sa * (rIn + len));
      ctx.stroke();
      if (mode !== 'channels' && i === rt.lastHead) {
        ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = Math.max(2, lw * 0.7);
        ctx.shadowColor = '#00e5ff'; ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(cx + ca * rIn, cy + sa * rIn);
        ctx.lineTo(cx + ca * (rIn + maxLen), cy + sa * (rIn + maxLen));
        ctx.stroke();
      }
    }
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, rIn - 3, 0, Math.PI * 2); ctx.stroke();
  }

  function drawWave(ctx, w, h, panel, metric, rt) {
    const buf = rt.buf || [];
    const N = buf.length || 1;
    const base = h - 12, topPad = 30, span = base - topPad;
    const ordered = new Array(N);
    for (let k = 0; k < N; k++) ordered[k] = buf[(rt.head + k) % N] || 0;
    ctx.strokeStyle = 'rgba(124,77,255,.12)'; ctx.lineWidth = 1;
    for (let gy = 0.25; gy < 1; gy += 0.25) { const y = base - gy * span; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(0, base);
    for (let k = 0; k < N; k++) { const x = (k / (N - 1)) * w; ctx.lineTo(x, base - ordered[k] * span); }
    ctx.lineTo(w, base); ctx.closePath();
    const fg = ctx.createLinearGradient(0, topPad, 0, base);
    fg.addColorStop(0, 'rgba(124,77,255,.5)'); fg.addColorStop(1, 'rgba(124,77,255,.02)');
    ctx.fillStyle = fg; ctx.fill();
    ctx.beginPath();
    for (let k = 0; k < N; k++) { const x = (k / (N - 1)) * w; const y = base - ordered[k] * span; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.strokeStyle = '#b388ff'; ctx.lineWidth = 2; ctx.shadowColor = '#7c4dff'; ctx.shadowBlur = 12; ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // ---------- lightning ----------
  function jagged(x1, y1, x2, y2, depth, disp) {
    let pts = [{ x: x1, y: y1 }, { x: x2, y: y2 }];
    for (let d = 0; d < depth; d++) {
      const np = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const nx = -(b.y - a.y), ny = (b.x - a.x);
        const len = Math.hypot(nx, ny) || 1;
        const off = (Math.random() - 0.5) * disp;
        np.push(a, { x: mx + nx / len * off, y: my + ny / len * off });
      }
      np.push(pts[pts.length - 1]);
      pts = np; disp *= 0.55;
    }
    return pts;
  }
  function strokePath(ctx, pts) { ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); ctx.stroke(); }
  function spawnBolt(rt, w, h, level, big) {
    const cx = w / 2, cy = h / 2;
    const ang = Math.random() * Math.PI * 2;
    const reach = (0.32 + Math.random() * 0.16) * Math.min(w, h) * (big ? 1.25 : 1);
    const pts = jagged(cx, cy, cx + Math.cos(ang) * reach, cy + Math.sin(ang) * reach, big ? 7 : 5, big ? 20 : 12);
    rt.bolts.push({ pts, c: heatRGB(level), life: big ? 420 : 240, max: big ? 420 : 240, width: big ? 2.4 : 1.3 });
  }
  function drawLightning(ctx, w, h, panel, metric, rt) {
    const now = performance.now();
    const dt = rt._lt ? Math.min(80, now - rt._lt) : 16; rt._lt = now;
    const level = rt.level || 0;
    if (!rt.bolts) rt.bolts = [];
    rt.spawnAcc = (rt.spawnAcc || 0) + dt * (0.003 + level * 0.05);
    while (rt.spawnAcc > 1) { rt.spawnAcc -= 1; spawnBolt(rt, w, h, level, false); }
    if (level > 0.7 && Math.random() < 0.03) spawnBolt(rt, w, h, level, true);
    const c = heatRGB(level);
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.min(w, h) * 0.55);
    g.addColorStop(0, `rgba(${c.r},${c.g},${c.b},${0.08 + level * 0.22})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = rt.bolts.length - 1; i >= 0; i--) {
      const b = rt.bolts[i]; b.life -= dt;
      if (b.life <= 0) { rt.bolts.splice(i, 1); continue; }
      const a = b.life / b.max;
      ctx.globalAlpha = a * 0.5; ctx.strokeStyle = `rgb(${b.c.r},${b.c.g},${b.c.b})`;
      ctx.lineWidth = b.width * 3; ctx.shadowColor = `rgb(${b.c.r},${b.c.g},${b.c.b})`; ctx.shadowBlur = 16; strokePath(ctx, b.pts);
      ctx.globalAlpha = a; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = b.width; ctx.shadowBlur = 8; strokePath(ctx, b.pts);
    }
    ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
  }

  // ---------- 3D pipes (smooth continuous "snake") ----------
  const KEY = (x, y, z) => x + ',' + y + ',' + z;
  const PIPE_G = 9;
  const PIPE_MAX = 240;
  const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  function newPipeState() { return { occ: new Set(), body: [], dir: null, pending: null, headT: 0, tailT: 0, stuck: 0, G: PIPE_G }; }
  function pipeSeed(p, level) {
    p.occ.clear(); p.body.length = 0; p.dir = null; p.pending = null; p.headT = 0; p.tailT = 0; p.stuck = 0;
    const h = (p.G / 2) | 0, cell = { x: h, y: h, z: h, col: heatRGB(level) };
    p.body.push(cell); p.occ.add(KEY(cell.x, cell.y, cell.z));
  }
  function inBounds(p, x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < p.G && y < p.G && z < p.G; }
  function openness(p, cell) {
    let n = 0;
    for (const d of DIRS) { const x = cell.x + d[0], y = cell.y + d[1], z = cell.z + d[2]; if (inBounds(p, x, y, z) && !p.occ.has(KEY(x, y, z))) n++; }
    return n;
  }
  function pipeChoose(p, level) {
    const head = p.body[p.body.length - 1];
    const cand = [];
    for (const d of DIRS) {
      const x = head.x + d[0], y = head.y + d[1], z = head.z + d[2];
      if (!inBounds(p, x, y, z)) continue;
      const k = KEY(x, y, z);
      if (p.occ.has(k)) continue;
      cand.push({ x, y, z, d, k });
    }
    if (!cand.length) {
      p.body.reverse();
      const a = p.body[p.body.length - 1], b = p.body[p.body.length - 2];
      p.dir = b ? [a.x - b.x, a.y - b.y, a.z - b.z] : null;
      if (++p.stuck > 2) pipeSeed(p, level);
      p.pending = null;
      return;
    }
    p.stuck = 0;
    let next = null;
    if (p.dir) { const s = cand.find((o) => o.d[0] === p.dir[0] && o.d[1] === p.dir[1] && o.d[2] === p.dir[2]); if (s && Math.random() < 0.55) next = s; }
    if (!next) { let best = -1; for (const o of cand) { const f = openness(p, o) + Math.random() * 0.5; if (f > best) { best = f; next = o; } } }
    p.occ.add(next.k);
    p.pending = { x: next.x, y: next.y, z: next.z, col: heatRGB(level), d: next.d };
    p.dir = next.d;
  }
  function pipeUpdate(p, level, dt) {
    if (!p.body.length) pipeSeed(p, level);
    if (!p.pending) pipeChoose(p, level);
    const spd = 0.8 + level * 7;
    const adv = spd * dt / 1000;
    p.headT += adv;
    let guard = 24;
    while (p.pending && p.headT >= 1 && guard-- > 0) {
      p.body.push(p.pending); p.pending = null; p.headT -= 1;
      pipeChoose(p, level);
    }
    if (!p.pending) p.headT = Math.min(p.headT, 0.999);
    if (p.body.length >= PIPE_MAX) {
      p.tailT += adv;
      let g2 = 24;
      while (p.body.length > 2 && p.tailT >= 1 && g2-- > 0) { const old = p.body.shift(); p.occ.delete(KEY(old.x, old.y, old.z)); p.tailT -= 1; }
    } else { p.tailT = 0; }
  }
  function projPipe(cell, p, w, h, yaw, pitch, zoom) {
    const G = p.G, c = (G - 1) / 2, S = (Math.min(w, h) / (G * 1.5)) * (zoom || 1);
    const X = (cell.x - c) * S, Y = (cell.y - c) * S, Z = (cell.z - c) * S;
    const cy = Math.cos(yaw), sy = Math.sin(yaw); const x1 = X * cy - Z * sy, z1 = X * sy + Z * cy, y1 = Y;
    const cp = Math.cos(pitch), sp = Math.sin(pitch); const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp;
    const camZ = S * G * 1.7, f = camZ * 1.15, scale = f / (f + z2 + camZ);
    return { x: w / 2 + x1 * scale, y: h / 2 + y2 * scale, depth: z2, scale, R: S * 0.27 * scale };
  }
  function shadeStr(c, f) { return `rgb(${Math.min(255, c.r * f) | 0},${Math.min(255, c.g * f) | 0},${Math.min(255, c.b * f) | 0})`; }
  function strokeSeg(ctx, A, B) { ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke(); }
  function lerpCell(a, b, t) { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }; }
  function drawPipes(ctx, w, h, panel, metric, rt) {
    const now = performance.now();
    const dt = rt._pt ? Math.min(80, now - rt._pt) : 16; rt._pt = now;
    const level = rt.level || 0;
    if (!rt.pipe) rt.pipe = newPipeState();
    const p = rt.pipe;
    pipeUpdate(p, level, dt);
    const zoom = panel.zoom || 1;
    const yaw = 0.6 + now * 0.0002, pitch = 0.5;
    const body = p.body, L = body.length;
    if (L < 1) return;
    const pts = [], cols = [], node = [];
    if (L >= 2 && p.tailT > 0) { pts.push(lerpCell(body[0], body[1], Math.min(p.tailT, 1))); cols.push(body[1].col); node.push(false); }
    else { pts.push(body[0]); cols.push(body[0].col); node.push(true); }
    for (let i = 1; i < L; i++) { pts.push(body[i]); cols.push(body[i].col); node.push(true); }
    if (p.pending && p.headT > 0) { pts.push(lerpCell(body[L - 1], p.pending, Math.min(p.headT, 1))); cols.push(p.pending.col); node.push(false); }
    const proj = pts.map((pt) => projPipe(pt, p, w, h, yaw, pitch, zoom));
    const items = [];
    for (let i = 0; i < proj.length - 1; i++) items.push({ t: 's', A: proj[i], B: proj[i + 1], c: cols[i + 1], depth: (proj[i].depth + proj[i + 1].depth) / 2 });
    for (let i = 1; i < pts.length - 1; i++) {
      if (!node[i]) continue;
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      if (Math.sign(b.x - a.x) !== Math.sign(c.x - b.x) || Math.sign(b.y - a.y) !== Math.sign(c.y - b.y) || Math.sign(b.z - a.z) !== Math.sign(c.z - b.z)) items.push({ t: 'j', P: proj[i], c: cols[i], depth: proj[i].depth });
    }
    items.push({ t: 'h', P: proj[proj.length - 1], c: cols[cols.length - 1], depth: proj[proj.length - 1].depth - 1 });
    items.sort((a, b) => b.depth - a.depth);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const it of items) {
      if (it.t === 's') {
        const wid = Math.max(2, it.A.R + it.B.R);
        ctx.strokeStyle = shadeStr(it.c, 0.5); ctx.lineWidth = wid; strokeSeg(ctx, it.A, it.B);
        ctx.strokeStyle = shadeStr(it.c, 1.0); ctx.lineWidth = wid * 0.62; strokeSeg(ctx, it.A, it.B);
        ctx.strokeStyle = shadeStr(it.c, 1.75); ctx.lineWidth = wid * 0.2; strokeSeg(ctx, it.A, it.B);
      } else {
        const isHead = it.t === 'h';
        const r = it.P.R * (isHead ? 1.35 : 1.12);
        const g = ctx.createRadialGradient(it.P.x - r * 0.3, it.P.y - r * 0.3, r * 0.1, it.P.x, it.P.y, r);
        const boost = isHead ? 1.25 : 1.0;
        g.addColorStop(0, shadeStr(it.c, 1.8 * boost)); g.addColorStop(0.5, shadeStr(it.c, boost)); g.addColorStop(1, shadeStr(it.c, 0.45));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(it.P.x, it.P.y, r, 0, Math.PI * 2); ctx.fill();
        if (isHead) { ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1; ctx.stroke(); }
      }
    }
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
  }

  // ---------- gauge / dial ----------
  function fmtNum(v, unit) {
    if (v == null) return '--';
    const dec = (unit === 'GB' || unit === 'GHz' || unit === 'Mbps') ? 1 : 0;
    return v.toFixed(dec);
  }
  function drawGauge(ctx, w, h, panel, metric, rt) {
    const now = performance.now();
    const target = rt.level || 0;
    rt._gv = rt._gv == null ? target : rt._gv + (target - rt._gv) * 0.18;
    const v = rt._gv;
    const cx = w / 2, cy = h * 0.52, R = Math.min(w, h) * 0.42;
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, sweep = a1 - a0;
    const na = a0 + v * sweep;
    const small = R < 74;
    const band = Math.max(4, R * 0.12);
    const warn = (panel.warn != null ? panel.warn : 0.85);
    const warning = v >= warn;
    const pulse = 0.5 + 0.5 * Math.sin(now / 200);
    const accent = hexRGB(panel.color);
    const col = accent ? `rgb(${accent.r},${accent.g},${accent.b})` : heatColor(v);
    const txt = hexRGB(panel.textColor);
    const tickCol = txt ? `rgba(${txt.r},${txt.g},${txt.b},.8)` : 'rgba(180,195,230,.75)';
    const valCol = txt ? `rgb(${txt.r},${txt.g},${txt.b})` : '#ffffff';
    const subCol = txt ? `rgba(${txt.r},${txt.g},${txt.b},.92)` : 'rgba(205,216,248,.92)';
    const nd = hexRGB(panel.needle);
    const needleCol = nd ? `rgb(${nd.r},${nd.g},${nd.b})` : '#eaf1ff';
    const needleGlow = nd ? needleCol : col;

    const blCol = warning ? { r: 255, g: 45, b: 60 } : hexRGB(panel.backlight);
    if (blCol) {
      const a = warning ? (0.25 + 0.4 * pulse) : (0.16 + 0.24 * v);
      const bg = ctx.createRadialGradient(cx, cy, R * 0.15, cx, cy, R * 1.5);
      bg.addColorStop(0, `rgba(${blCol.r},${blCol.g},${blCol.b},${a})`);
      bg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    }

    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.lineWidth = band;
    ctx.beginPath(); ctx.arc(cx, cy, R, a0, a1); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,40,60,.75)'; ctx.lineWidth = band;
    ctx.beginPath(); ctx.arc(cx, cy, R, a0 + sweep * 0.8, a1); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = band; ctx.shadowColor = col; ctx.shadowBlur = 14;
    ctx.beginPath(); ctx.arc(cx, cy, R, a0, na); ctx.stroke(); ctx.shadowBlur = 0;

    const majors = 10;
    for (let i = 0; i <= majors; i++) {
      const a = a0 + (i / majors) * sweep;
      const ca = Math.cos(a), sa = Math.sin(a);
      ctx.strokeStyle = 'rgba(200,215,255,.55)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx + ca * (R - R * 0.16), cy + sa * (R - R * 0.16)); ctx.lineTo(cx + ca * (R - R * 0.27), cy + sa * (R - R * 0.27)); ctx.stroke();
      if (!small && i % 2 === 0) {
        const val = metric.min + (i / majors) * (metric.max - metric.min);
        ctx.fillStyle = tickCol; ctx.font = `${Math.max(8, R * 0.1) | 0}px "Share Tech Mono", monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.round(val)), cx + ca * (R - R * 0.4), cy + sa * (R - R * 0.4));
      }
    }
    const minors = majors * 5;
    ctx.strokeStyle = 'rgba(150,165,205,.25)'; ctx.lineWidth = 1;
    for (let i = 0; i <= minors; i++) {
      if (i % 5 === 0) continue;
      const a = a0 + (i / minors) * sweep, ca = Math.cos(a), sa = Math.sin(a);
      ctx.beginPath(); ctx.moveTo(cx + ca * (R - R * 0.17), cy + sa * (R - R * 0.17)); ctx.lineTo(cx + ca * (R - R * 0.23), cy + sa * (R - R * 0.23)); ctx.stroke();
    }

    ctx.strokeStyle = needleCol; ctx.lineWidth = Math.max(2, R * 0.045); ctx.lineCap = 'round';
    ctx.shadowColor = needleGlow; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.moveTo(cx - Math.cos(na) * R * 0.16, cy - Math.sin(na) * R * 0.16); ctx.lineTo(cx + Math.cos(na) * R * 0.84, cy + Math.sin(na) * R * 0.84); ctx.stroke(); ctx.shadowBlur = 0;
    const hg = ctx.createRadialGradient(cx - 2, cy - 2, 1, cx, cy, R * 0.14);
    hg.addColorStop(0, '#cfd8ff'); hg.addColorStop(1, '#1a2138');
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(cx, cy, R * 0.12, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 1; ctx.stroke();

    if (warning) {
      const ly = cy - R * 0.4, lr = Math.max(4, R * 0.09);
      ctx.fillStyle = `rgba(255,70,80,${0.65 + 0.35 * pulse})`;
      ctx.shadowColor = 'rgba(255,40,50,1)'; ctx.shadowBlur = 18 * (0.5 + 0.5 * pulse);
      ctx.beginPath(); ctx.arc(cx, ly, lr, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
      ctx.fillStyle = '#33000a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 ${Math.max(8, lr * 1.3) | 0}px "Orbitron", sans-serif`;
      ctx.fillText('!', cx, ly + 1); ctx.textBaseline = 'alphabetic';
    }

    const raw = metric.kind === 'multi' ? avg(metric.values) : metric.value;
    const shortUnit = (metric.unit === '%' || metric.unit === '\u00B0C');
    const bigTxt = fmtNum(raw, metric.unit) + (shortUnit ? metric.unit : '');
    const name = metric.short || metric.label || '';
    const subTxt = shortUnit ? name : (name + ' \u00B7 ' + metric.unit);
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = valCol; ctx.font = `700 ${Math.max(13, R * 0.3) | 0}px "Orbitron", sans-serif`;
    ctx.shadowColor = col; ctx.shadowBlur = 12;
    ctx.fillText(bigTxt, cx, cy + R * 0.6); ctx.shadowBlur = 0;
    ctx.fillStyle = subCol; ctx.font = `700 ${Math.max(9, R * 0.15) | 0}px "Orbitron", sans-serif`;
    ctx.fillText(subTxt, cx, cy + R * 0.6 + Math.max(12, R * 0.24));
    ctx.textAlign = 'start';
  }

  function drawUnavailable(ctx, w, h, label) {
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.font = '12px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText((label || 'metric') + ' \u2014 no sensor data', w / 2, h / 2);
    ctx.textAlign = 'start';
  }

  function draw(ctx, w, h, panel, metric, rt) {
    ctx.clearRect(0, 0, w, h);
    if (!metric || !metric.available) return drawUnavailable(ctx, w, h, metric && metric.label);
    if (panel.viz === 'lightning') return drawLightning(ctx, w, h, panel, metric, rt);
    if (panel.viz === 'pipes') return drawPipes(ctx, w, h, panel, metric, rt);
    if (panel.viz === 'gauge') return drawGauge(ctx, w, h, panel, metric, rt);
    if (panel.viz === 'radial') return drawRadial(ctx, w, h, panel, metric, rt);
    if (panel.viz === 'wave') return drawWave(ctx, w, h, panel, metric, rt);
    return drawBars(ctx, w, h, panel, metric, rt);
  }

  window.Viz = { heatColor, resolveMode, makeRuntime, ingest, draw, avg, normalize };
})();
