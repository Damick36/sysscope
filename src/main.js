'use strict';
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { blankMetrics, readFast, readSlow } = require('./lib/metrics');

let win = null;
let quitting = false;
const popouts = new Set();
let fastTimer = null, slowTimer = null;
let fastBusy = false, slowBusy = false;
const metricsState = blankMetrics();

const configPath = () => path.join(app.getPath('userData'), 'config.json');
function loadConfig() { try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch { return null; } }
function saveConfig(cfg) { try { fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2)); return true; } catch (e) { return false; } }

const popoutFile = () => path.join(app.getPath('userData'), 'popouts.json');
function loadPopoutState() { try { const a = JSON.parse(fs.readFileSync(popoutFile(), 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; } }
function savePopoutState() {
  const arr = [];
  for (const p of popouts) {
    if (p.isDestroyed()) continue;
    try { arr.push({ cfg: p._cfg || {}, bounds: p.getBounds(), pinned: p.isAlwaysOnTop() }); } catch (e) {}
  }
  try { fs.writeFileSync(popoutFile(), JSON.stringify(arr, null, 2)); } catch (e) {}
}
let saveTimer = null;
function savePopoutStateDebounced() { clearTimeout(saveTimer); saveTimer = setTimeout(savePopoutState, 400); }

function fastPeriod() {
  const cfg = loadConfig();
  return Math.max(1000, Math.min(5000, Number(cfg && cfg.intervalMs) || 2000));
}
function slowPeriod() { return Math.max(12000, fastPeriod() * 6); }

function broadcast(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  for (const p of popouts) { if (p && !p.isDestroyed()) p.webContents.send(channel, payload); }
}

async function fastTick() {
  if (fastBusy) return;
  fastBusy = true;
  try { await readFast(metricsState); broadcast('telemetry', { t: Date.now(), metrics: metricsState }); }
  finally { fastBusy = false; }
}
async function slowTick() {
  if (slowBusy) return;
  slowBusy = true;
  try { await readSlow(metricsState); } finally { slowBusy = false; }
}
function startLoop() {
  stopLoop();
  fastTimer = setInterval(fastTick, fastPeriod());
  slowTimer = setInterval(slowTick, slowPeriod());
  slowTick();
}
function stopLoop() {
  if (fastTimer) clearInterval(fastTimer);
  if (slowTimer) clearInterval(slowTimer);
  fastTimer = slowTimer = null;
}

function attemptStartSensors() {
  if (process.platform !== 'win32') return;
  const dir = path.dirname(process.execPath);
  const candidates = [
    path.join(process.resourcesPath || dir, 'sensors', 'LibreHardwareMonitor.exe'),
    path.join(dir, 'sensors', 'LibreHardwareMonitor.exe'),
    path.join(dir, 'LibreHardwareMonitor.exe')
  ];
  for (const exe of candidates) {
    try { if (fs.existsSync(exe)) { spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.dirname(exe) }).unref(); return; } }
    catch (e) { /* ignore */ }
  }
}

function initAutoUpdate() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.on('error', () => {});
    autoUpdater.on('update-available', (info) => {
      if (!win || win.isDestroyed()) return;
      dialog.showMessageBox(win, {
        type: 'info', title: 'Update available',
        message: 'SYS///SCOPE ' + (info && info.version ? 'v' + info.version : 'update') + ' is available.',
        detail: 'You are on v' + app.getVersion() + '. Update now, or you will be reminded the next time you open the app.',
        buttons: ['Update now', 'Next time'], defaultId: 0, cancelId: 1, noLink: true
      }).then((r) => { if (r.response === 0) autoUpdater.downloadUpdate().catch(() => {}); });
    });
    autoUpdater.on('update-downloaded', () => {
      if (!win || win.isDestroyed()) return;
      dialog.showMessageBox(win, {
        type: 'info', title: 'Update ready', message: 'The update has been downloaded.',
        detail: 'Restart now to finish updating?', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1, noLink: true
      }).then((r) => { if (r.response === 0) autoUpdater.quitAndInstall(); });
    });
    setTimeout(() => { autoUpdater.checkForUpdates().catch(() => {}); }, 4000);
  } catch (e) {}
}

function createPopout(cfg, bounds, pinned) {
  const opts = {
    width: 280, height: 220, minWidth: 90, minHeight: 90,
    frame: false, transparent: true, resizable: true, alwaysOnTop: !!pinned,
    backgroundColor: '#00000000', title: 'SYS///SCOPE panel',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  };
  if (bounds && typeof bounds.x === 'number') { opts.x = bounds.x; opts.y = bounds.y; opts.width = bounds.width; opts.height = bounds.height; }
  const p = new BrowserWindow(opts);
  p._cfg = cfg || {};
  p.removeMenu();
  p.loadFile(path.join(__dirname, 'renderer', 'popout.html'), { query: { cfg: JSON.stringify(cfg || {}), pinned: pinned ? '1' : '0' } });
  p.on('moved', savePopoutStateDebounced);
  p.on('resized', savePopoutStateDebounced);
  p.on('closed', () => { popouts.delete(p); if (!quitting) savePopoutState(); });
  popouts.add(p);
  if (!quitting) savePopoutState();
  return p;
}
function restorePopouts() {
  for (const s of loadPopoutState()) createPopout(s.cfg, s.bounds, s.pinned);
}

const winFile = () => path.join(app.getPath('userData'), 'window.json');
function loadWinState() { try { return JSON.parse(fs.readFileSync(winFile(), 'utf8')); } catch { return null; } }
function saveWinState() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(winFile(), JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, max: win.isMaximized() }));
  } catch (e) {}
}
let winSaveTimer = null;
function saveWinStateDebounced() { clearTimeout(winSaveTimer); winSaveTimer = setTimeout(saveWinState, 400); }
function visibleOnSomeDisplay(b) {
  try {
    const { screen } = require('electron');
    return screen.getAllDisplays().some((d) => {
      const wa = d.workArea;
      return b.x < wa.x + wa.width && b.x + b.width > wa.x && b.y < wa.y + wa.height && b.y + b.height > wa.y;
    });
  } catch (e) { return true; }
}

function createWindow() {
  const st = loadWinState();
  const opts = {
    width: (st && st.width) || 1180, height: (st && st.height) || 820,
    minWidth: 120, minHeight: 80, frame: false, backgroundColor: '#03030a', title: 'SYS///SCOPE',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  };
  if (st && typeof st.x === 'number' && visibleOnSomeDisplay(st)) { opts.x = st.x; opts.y = st.y; }
  win = new BrowserWindow(opts);
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (st && st.max) win.maximize();
  win.on('moved', saveWinStateDebounced);
  win.on('resized', saveWinStateDebounced);
  win.on('maximize', saveWinState);
  win.on('unmaximize', saveWinState);
  win.on('close', saveWinState);
  win.on('closed', () => {
    win = null; stopLoop();
    quitting = true; // keep the saved popout layout for next launch
    for (const p of popouts) { if (!p.isDestroyed()) p.close(); }
  });
  startLoop();
}

app.on('before-quit', () => { quitting = true; });

ipcMain.handle('config:get', () => loadConfig());
ipcMain.handle('config:set', (_e, cfg) => { const ok = saveConfig(cfg); startLoop(); return ok; });
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.on('win:minimize', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.minimize(); });
ipcMain.on('win:maximize', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (!w) return; w.isMaximized() ? w.unmaximize() : w.maximize(); });
ipcMain.on('win:close', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); });
ipcMain.on('panel:popout', (_e, cfg) => createPopout(cfg));
ipcMain.on('popout:pin', (e, v) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) { w.setAlwaysOnTop(!!v); if (!quitting) savePopoutState(); } });

app.whenReady().then(() => { attemptStartSensors(); createWindow(); restorePopouts(); initAutoUpdate(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
