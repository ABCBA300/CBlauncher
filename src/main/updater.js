const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const { send } = require('./events');

let autoUpdater = null;
let lastState = { state: 'idle' };

function isConfigured() {
  try {
    const yml = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    if (/YOUR_GITHUB_USERNAME/i.test(yml)) return false;
    return /owner:\s*\S+/.test(yml) && /repo:\s*\S+/.test(yml);
  } catch {
    return false;
  }
}

function report(patch) {
  lastState = Object.assign({}, lastState, patch);
  send('update:status', lastState);
}

function setup() {
  if (autoUpdater) return autoUpdater;
  try {
    autoUpdater = require('electron-updater').autoUpdater;
  } catch (e) {
    report({ state: 'error', error: 'electron-updater unavailable' });
    return null;
  }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => report({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => report({ state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => report({ state: 'none' }));
  autoUpdater.on('download-progress', (p) => report({ state: 'downloading', percent: p.percent || 0 }));
  autoUpdater.on('update-downloaded', (info) => report({ state: 'downloaded', version: info.version, percent: 100 }));
  autoUpdater.on('error', (e) => report({ state: 'error', error: String((e && e.message) || e) }));
  return autoUpdater;
}

function check() {
  if (!app.isPackaged) {
    report({ state: 'dev' });
    return;
  }
  if (!isConfigured()) {
    report({ state: 'unconfigured', error: null });
    return;
  }
  const u = setup();
  if (!u) return;
  u.checkForUpdates().catch((e) => report({ state: 'error', error: String((e && e.message) || e) }));
}

function download() {
  const u = setup();
  if (u) u.downloadUpdate().catch((e) => report({ state: 'error', error: String((e && e.message) || e) }));
}

function install() {
  const u = setup();
  if (u) setImmediate(() => u.quitAndInstall());
}

function state() {
  return lastState;
}

module.exports = { setup, check, download, install, state };
