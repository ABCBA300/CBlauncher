const { app } = require('electron');
const path = require('path');
const fs = require('fs');

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function saveJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

const DEFAULTS = {
  language: null,
  wallpaper: 'preset:nebula',
  accent: 'violet',
  sound: true,
  streamerMode: false,
  autoBackup: true,
  fpsOverlay: true,
  overlayPos: null,
  cbModEnabled: true,
  cbZoomFactor: 3,
  cbZoomKey: 'C',
  cbFarDistance: 24,
  discordRpc: true,
  discordClientId: '',
  ramMb: 4096,
  width: 854,
  height: 480,
  jvmArgs: '',
  javaPath: '',
  autoJava: true,
  isolation: true,
  minimizeOnLaunch: 'taskbar',
  autoUpdate: true,
  snapshots: false,
  curseforgeKey: '',
  msClientId: '',
  servers: [],
  activeInstanceId: null,
  modsSource: 'modrinth',
  modsProjectType: 'mod',
};

let file = null;
let data = null;

function init() {
  file = path.join(app.getPath('userData'), 'settings.json');
  data = Object.assign({}, DEFAULTS, loadJson(file, {}));
}

function get() {
  return data;
}

function set(patch) {
  data = Object.assign({}, data, patch);
  saveJson(file, data);
  return data;
}

module.exports = { init, get, set, DEFAULTS, loadJson, saveJson };
