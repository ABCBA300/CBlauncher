const { Tray, Menu, nativeImage, app } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');

let tray = null;
let getWin = null;

function tMain(key) {
  try {
    const lang = String(store.get().language || 'en');
    const base = path.join(__dirname, '..', 'renderer', 'locales');
    for (const code of [lang, 'en']) {
      const f = path.join(base, `${code.replace(/[^A-Za-z\-]/g, '')}.json`);
      if (!fs.existsSync(f)) continue;
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (j[key]) return j[key];
    }
  } catch {}
  return key;
}

function showWin() {
  const w = getWin && getWin();
  if (!w) return;
  try {
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  } catch {}
}

function updateMenu() {
  if (!tray) return;
  try {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: tMain('tray_show'), click: showWin },
        { type: 'separator' },
        { label: tMain('tray_quit'), click: () => app.quit() },
      ])
    );
    tray.setToolTip('CBlauncher');
  } catch {}
}

function create(winGetter) {
  if (tray) return tray;
  getWin = winGetter;
  try {
    const iconPath = path.join(__dirname, '..', '..', 'build', 'icon.png');
    let img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) img = img.resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.on('click', showWin);
    tray.on('double-click', showWin);
    updateMenu();
  } catch {
    tray = null;
  }
  return tray;
}

module.exports = { create, updateMenu, showWin };
