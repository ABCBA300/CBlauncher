const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { dialog, shell } = require('electron');
const { dirs, ensureDir } = require('./paths');
const store = require('./store');

function instancesDir() {
  return ensureDir(dirs.instances());
}

function instanceDir(id) {
  if (!/^[a-f0-9]{8}$/.test(String(id || ''))) throw new Error('Bad instance id');
  return path.join(instancesDir(), id);
}

function getInstance(id) {
  try {
    const f = path.join(instanceDir(id), 'instance.json');
    if (!fs.existsSync(f)) return null;
    const meta = JSON.parse(fs.readFileSync(f, 'utf8'));
    meta.id = id;
    return meta;
  } catch {
    return null;
  }
}

function listInstances() {
  const out = [];
  let ents = [];
  try {
    ents = fs.readdirSync(instancesDir(), { withFileTypes: true });
  } catch {}
  for (const d of ents) {
    if (!d.isDirectory()) continue;
    const meta = getInstance(d.name);
    if (meta) out.push(meta);
  }
  out.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return out;
}

function createInstance({ name, mcVersion, loader, loaderVersion, versionId, icon }) {
  const id = crypto.randomBytes(4).toString('hex');
  const dir = instanceDir(id);
  ensureDir(dir);
  const meta = {
    id,
    name: String(name || mcVersion || 'Instance').slice(0, 60),
    icon: String(icon || '').slice(0, 8) || undefined,
    mcVersion: String(mcVersion),
    loader: { type: loader || 'vanilla', version: loaderVersion || null },
    versionId: versionId || null,
    createdAt: Date.now(),
  };
  fs.writeFileSync(path.join(dir, 'instance.json'), JSON.stringify(meta, null, 2));
  return meta;
}

function updateInstance(id, patch) {
  const meta = getInstance(id);
  if (!meta) throw new Error('Instance not found');
  const allowed = ['name', 'versionId', 'loader', 'mcVersion', 'icon'];
  for (const k of allowed) if (k in patch) meta[k] = k === 'icon' ? String(patch[k] || '').slice(0, 8) : patch[k];
  const dir = path.join(instancesDir(), id);
  fs.writeFileSync(path.join(dir, 'instance.json'), JSON.stringify(meta, null, 2));
  return meta;
}

function removeInstance(id) {
  const dir = instanceDir(id);
  const base = path.resolve(instancesDir());
  if (!path.resolve(dir).toLowerCase().startsWith(base.toLowerCase())) throw new Error('Bad path');
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  if (store.get().activeInstanceId === id) store.set({ activeInstanceId: null });
}

function getGameDir(id) {
  const s = store.get();
  if (s.isolation === false) return ensureDir(dirs.shared());
  return ensureDir(instanceDir(id));
}

function addDirToZip(zip, dir, rel, skipTop) {
  let ents = [];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of ents) {
    if (!rel && skipTop.includes(ent.name)) continue;
    const p = path.join(dir, ent.name);
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    let isDir = ent.isDirectory();
    if (!isDir && ent.isSymbolicLink()) {
      // junctions (e.g. shared "saves") report isDirectory() === false in dirents
      try {
        isDir = fs.statSync(p).isDirectory();
      } catch {}
    }
    if (isDir) addDirToZip(zip, p, r, skipTop);
    else {
      try {
        zip.addFile(r, fs.readFileSync(p));
      } catch {}
    }
  }
}

async function exportInstance(id, win) {
  const meta = getInstance(id);
  if (!meta) throw new Error('Instance not found');
  const res = await dialog.showSaveDialog(win, {
    title: 'Export instance',
    defaultPath: `${String(meta.name).replace(/[^\w\-. ]+/g, '_') || 'instance'}.zip`,
    filters: [{ name: 'CBlauncher instance', extensions: ['zip'] }],
  });
  if (res.canceled || !res.filePath) return null;
  const zip = new AdmZip();
  const metaPath = path.join(instancesDir(), meta.id, 'instance.json');
  if (fs.existsSync(metaPath)) zip.addFile('instance.json', fs.readFileSync(metaPath));
  addDirToZip(zip, getGameDir(meta.id), '', ['libraries', 'assets', 'logs', 'crash-reports', 'versions', 'launcher_profiles.json', 'natives', 'instance.json']);
  zip.writeZip(res.filePath);
  return res.filePath;
}

async function importInstance(win) {
  const res = await dialog.showOpenDialog(win, {
    title: 'Import instance',
    properties: ['openFile'],
    filters: [{ name: 'CBlauncher instance', extensions: ['zip'] }],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  const zip = new AdmZip(res.filePaths[0]);
  const entries = zip.getEntries();
  const idx = entries.find((e) => e.entryName === 'instance.json');
  const meta = { name: path.basename(res.filePaths[0], '.zip'), mcVersion: null, loader: { type: 'vanilla', version: null }, versionId: null };
  if (idx) {
    try {
      Object.assign(meta, JSON.parse(idx.getData().toString('utf8')));
    } catch {}
  }
  if (!meta.mcVersion) throw new Error('Invalid instance archive: missing instance.json');
  const created = createInstance({
    name: meta.name || 'Imported',
    mcVersion: meta.mcVersion,
    loader: (meta.loader && meta.loader.type) || 'vanilla',
    loaderVersion: meta.loader && meta.loader.version,
    versionId: meta.versionId || null,
  });
  const dest = path.join(instancesDir(), created.id);
  for (const e of entries) {
    if (e.isDirectory) continue;
    const name = e.entryName.replace(/\\/g, '/');
    if (name === 'instance.json') continue;
    if (name.includes('..') || name.startsWith('/')) continue;
    const out = path.join(dest, name);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, e.getData());
  }
  return getInstance(created.id);
}

function openFolder(id) {
  return shell.openPath(getGameDir(id));
}

module.exports = {
  listInstances,
  getInstance,
  createInstance,
  updateInstance,
  removeInstance,
  getGameDir,
  exportInstance,
  importInstance,
  openFolder,
};
