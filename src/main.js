'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { blankMetrics, readFast, readSlow } = require('./lib/metrics');

let win = null;
let fastTimer = null, slowTimer = null;
let fastBusy = false, slowBusy = false;
const metricsState = blankMetrics();

const configPath = () => path.join(app.getPath('userData'), 'config.json');

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); }
  catch { return null; }
}
function saveConfig(cfg) {
  try { fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2)); return true; }
  catch (e) { return false; }
}

function fastPeriod() {
  const cfg = loadConfig();
  return Math.max(250, Math.min(5000, Number(cfg && cfg.intervalMs) || 1000));
}
function slowPeriod() { return Math.max(5000, fastPeriod() * 5); }

async function fastTick() {
  if (fastBusy || !win || win.isDestroyed()) return;
  fastBusy = true;
  try {
    await readFast(metricsState);
    if (win && !win.isDestroyed()) win.webContents.send('telemetry', { t: Date.now(), metrics: metricsState });
  } finally { fastBusy = false; }
}
async function slowTick() {
  if (slowBusy || !win || win.isDestroyed()) return;
  slowBusy = true;
  try { await readSlow(metricsState); } finally { slowBusy = false; }
}

function startLoop() {
  stopLoop();
  fastTimer = setInterval(fastTick, fastPeriod());
  slowTimer = setInterval(slowTick, slowPeriod());
  slowTick(); // prime GPU/temps soon after start
}
function stopLoop() {
  if (fastTimer) clearInterval(fastTimer);
  if (slowTimer) clearInterval(slowTimer);
  fastTimer = slowTimer = null;
}

// Auto-launch a LibreHardwareMonitor.exe placed next to the app (or in a
// "sensors" folder) so CPU/GPU temps are available. Run the app as admin for
// full temp access. Safe no-op if not present.
function attemptStartSensors() {
  if (process.platform !== 'win32') return;
  const dir = path.dirname(process.execPath);
  const candidates = [
    path.join(process.resourcesPath || dir, 'sensors', 'LibreHardwareMonitor.exe'),
    path.join(dir, 'sensors', 'LibreHardwareMonitor.exe'),
    path.join(dir, 'LibreHardwareMonitor.exe')
  ];
  for (const exe of candidates) {
    try {
      if (fs.existsSync(exe)) {
        spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.dirname(exe) }).unref();
        return;
      }
    } catch (e) { /* ignore */ }
  }
}

// Auto-update from GitHub Releases (only in a packaged build).
function initAutoUpdate() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('error', () => { /* offline / no release yet — ignore */ });
    setTimeout(() => { autoUpdater.checkForUpdates().catch(() => {}); }, 5000);
    // re-check every 6 hours while running
    setInterval(() => { autoUpdater.checkForUpdates().catch(() => {}); }, 6 * 60 * 60 * 1000);
  } catch (e) { /* updater unavailable — ignore */ }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 820, minWidth: 760, minHeight: 560,
    backgroundColor: '#03030a', title: 'SYS///SCOPE',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; stopLoop(); });
  startLoop();
}

ipcMain.handle('config:get', () => loadConfig());
ipcMain.handle('config:set', (_e, cfg) => { const ok = saveConfig(cfg); startLoop(); return ok; });
ipcMain.handle('app:version', () => app.getVersion());

app.whenReady().then(() => { attemptStartSensors(); createWindow(); initAutoUpdate(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
