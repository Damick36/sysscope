# SYS///SCOPE

A configurable hardware monitor with an old-school Windows Media Player visualizer aesthetic —
spectrum bars, radial analyzer, scrolling waveforms, lightning, a 3D "snake" pipe, and car-style
gauges, each driven by real telemetry. Includes an Instrument Cluster preset and per-panel theming.

Version 1.0.1 — lighter on the CPU (split fast/slow sensor polling, 30fps render cap) and
**auto-updating** from GitHub Releases.

---

## For users: installing

Download the latest **SYS-SCOPE-Setup-x.y.z.exe** from the repo's
[Releases](../../releases) page and run it. Windows may show
"Windows protected your PC" (the app isn't code-signed) — click **More info → Run anyway**.
It installs like any normal program with a Start-menu and desktop shortcut.

Once installed, it **updates itself**: on launch it checks GitHub Releases and quietly downloads
any newer version, installing it the next time you close the app.

### Temperatures (Windows)
Load, memory, clock, and NVIDIA GPU stats work out of the box. CPU/GPU **temperatures** need a
sensor driver that only loads with admin rights:
1. Download **LibreHardwareMonitor** from its GitHub releases.
2. Put `LibreHardwareMonitor.exe` next to SYS-SCOPE's exe (or in a `sensors` folder). The app
   auto-launches it.
3. Run SYS-SCOPE **as administrator** (right-click → Run as administrator, or Properties →
   Compatibility → "Run this program as an administrator").

---

## For the maintainer: releasing updates (this is the whole workflow)

One-time setup:
1. Create a **public** GitHub repo named `sysscope` under your account and push this project to it.
   (The updater/publish config points at `Damick36/sysscope` — change `owner`/`repo` in
   `package.json` → `build.publish` if different.)

To ship an update after editing:
1. Bump `"version"` in `package.json` (e.g. `1.0.2`).
2. Commit, then create a matching tag and push it:
   ```bash
   git commit -am "your change"
   git tag v1.0.2
   git push && git push --tags
   ```
3. The **GitHub Action** builds the Windows installer on GitHub's own machines and publishes it to
   a Release automatically. Every installed copy auto-updates to it.

No local building, no wine, no manual uploads.

### Building locally instead (optional)
Requires Node.js 18+. `npm install` then `npm run build:win` (or double-click
`Build-SYS-SCOPE.bat`). Output lands in `dist/` (installer + portable exe). On PowerShell use
`npm.cmd` if you hit "running scripts is disabled".

---

## Layout

```
src/
  main.js            Electron main: window, split fast/slow telemetry loop, config IPC,
                     sensor auto-launch, auto-updater
  preload.js         contextBridge -> window.sysscope
  lib/metrics.js     hardware reader: readFast (load/mem/net) + readSlow (gpu/temps/clock)
  renderer/
    index.html
    styles.css
    viz.js           bars / radial / wave / lightning / pipes / gauge engine
    renderer.js      panels, config UI, presets, free layout, idle-hide, data sources, 30fps loop
.github/workflows/build-release.yml   builds + publishes on every vX.Y.Z tag
```

## Preview without installing
Open `preview.html` in a browser — it runs the exact renderer on simulated data.
