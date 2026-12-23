const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { dialog } = require('electron');
const { dirs, ensureDir } = require('./paths');
const { fetchFirst, downloadToFile, downloadMany } = require('./http');
const store = require('./store');
const instances = require('./instances');
const mojang = require('./mojang');

// Modrinth API: MCIM mirror first (works where api.modrinth.com is blocked), official as fallback
const MODRINTH_BASES = ['https://mod.mcimirror.top/modrinth/v2', 'https://api.modrinth.com/v2'];
const CF_BASE = 'https://api.curseforge.com/v1';
const CF_LOADERS = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };

async function modrinthGet(pathname) {
  const urls = MODRINTH_BASES.map((b) => b + pathname);
  return fetchFirst(urls, { timeoutMs: 10000, rounds: 4 });
}

function loaderName(instance) {
  const t = instance && instance.loader && instance.loader.type;
  return ({ fabric: 'fabric', forge: 'forge', neoforge: 'neoforge', quilt: 'quilt' })[t] || null;
}

/* ---------------- installed registry ---------------- */

function registryPath(instanceId) {
  return path.join(instances.getGameDir(instanceId), '.cblauncher', 'installed.json');
}

function getRegistry(instanceId) {
  try {
    const j = JSON.parse(fs.readFileSync(registryPath(instanceId), 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function saveRegistry(instanceId, reg) {
  const p = registryPath(instanceId);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(reg, null, 2));
}

function recordInstalled(instanceId, entry) {
  const reg = getRegistry(instanceId);
  reg[entry.key] = Object.assign({}, reg[entry.key], entry, { time: Date.now() });
  saveRegistry(instanceId, reg);
}

function forgetInstalled(instanceId, key) {
  const reg = getRegistry(instanceId);
  if (key in reg) {
    delete reg[key];
    saveRegistry(instanceId, reg);
  }
}

/* ---------------- Modrinth ---------------- */

async function modrinthSearch({ query, mcVersion, loader, offset = 0, projectType = 'mod' }) {
  const facets = [[`project_type:${projectType}`]];
  if (mcVersion) facets.push([`versions:${mcVersion}`]);
  if (loader && projectType === 'mod') facets.push([`categories:${loader}`]);
  const url = `/search?query=${encodeURIComponent(query || '')}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=20&offset=${offset}&index=relevance`;
  const data = await modrinthGet(url);
  return {
    total: data.total_hits || 0,
    hits: (data.hits || []).map((h) => ({
      source: 'modrinth',
      id: h.project_id,
      title: h.title,
      description: h.description,
      icon: h.icon_url,
      downloads: h.downloads,
      author: h.author,
      projectType: h.project_type,
    })),
  };
}

async function modrinthVersions(projectId, { mcVersion, loader }) {
  const q = [];
  if (loader) q.push(`loaders=${encodeURIComponent(JSON.stringify([loader]))}`);
  if (mcVersion) q.push(`game_versions=${encodeURIComponent(JSON.stringify([mcVersion]))}`);
  return modrinthGet(`/project/${encodeURIComponent(projectId)}/version${q.length ? '?' + q.join('&') : ''}`);
}

function pickFile(v) {
  const files = v.files || [];
  return files.find((f) => f.primary) || files[0] || null;
}

async function modrinthInstall(projectId, instanceId, task, opts = {}, visited) {
  const inst = instances.getInstance(instanceId);
  if (!inst) throw new Error('Instance not found');
  const ptype = opts.projectType || 'mod';
  const title = opts.title || '';

  if (ptype === 'modpack') {
    const versions = await modrinthVersions(projectId, { mcVersion: inst.mcVersion, loader: null });
    if (!versions || !versions.length) throw Object.assign(new Error('No compatible version found for this instance'), { code: 'MOD_NO_VERSION' });
    const v = versions[0];
    const file = pickFile(v);
    if (!file) throw new Error('Version has no files');
    if (!String(file.filename).toLowerCase().endsWith('.mrpack')) throw new Error('Unsupported modpack format (expected .mrpack)');
    const tmp = path.join(ensureDir(dirs.cache()), file.filename);
    if (task) task.reset('modpack-download', file.filename, file.size || 0);
    await downloadToFile(file.url, tmp, { sha1: file.hashes && file.hashes.sha1, size: file.size, timeoutMs: 180000, onBytes: (d) => task && task.addBytes(d) });
    const newInst = await importMrpackFile(tmp, task);
    return { installed: [], modpack: newInst };
  }

  if (ptype === 'resourcepack' || ptype === 'shader') {
    const versions = await modrinthVersions(projectId, { mcVersion: inst.mcVersion, loader: null });
    if (!versions || !versions.length) throw Object.assign(new Error('No compatible version found for this instance'), { code: 'MOD_NO_VERSION' });
    const v = versions[0];
    const file = pickFile(v);
    if (!file) throw new Error('Version has no files');
    const folder = ptype === 'resourcepack' ? 'resourcepacks' : 'shaderpacks';
    const destDir = ensureDir(path.join(instances.getGameDir(instanceId), folder));
    const fileName = String(file.filename).replace(/[\\/]/g, '_');
    if (task) task.reset('mod-download', file.filename, file.size || 0);
    await downloadToFile(file.url, path.join(destDir, fileName), { sha1: file.hashes && file.hashes.sha1, size: file.size, timeoutMs: 180000, onBytes: (d) => task && task.addBytes(d) });
    recordInstalled(instanceId, {
      key: `modrinth:${projectId}`,
      source: 'modrinth',
      projectId,
      type: ptype,
      versionId: v.id,
      versionNumber: v.version_number || '',
      fileName,
      title: title || projectId,
      folder,
    });
    return { installed: [fileName] };
  }

  // regular mod (with required dependencies)
  if (!visited) visited = new Set();
  visited.add(projectId);
  const loader = loaderName(inst);
  if (!loader) {
    const e = new Error('This instance has no mod loader');
    e.code = 'MOD_NO_LOADER';
    throw e;
  }
  const versions = await modrinthVersions(projectId, { mcVersion: inst.mcVersion, loader });
  if (!versions || !versions.length) throw Object.assign(new Error('No compatible version found for this instance'), { code: 'MOD_NO_VERSION' });
  const v = versions[0];
  const file = pickFile(v);
  if (!file) throw new Error('Version has no files');
  const gameDir = instances.getGameDir(instanceId);
  const modsDir = ensureDir(path.join(gameDir, 'mods'));
  const fileName = String(file.filename).replace(/[\\/]/g, '_');
  const dest = path.join(modsDir, fileName);
  if (task) task.reset('mod-download', file.filename, file.size || 0);
  await downloadToFile(file.url, dest, { sha1: file.hashes && file.hashes.sha1, size: file.size, timeoutMs: 180000, onBytes: (d) => task && task.addBytes(d) });
  recordInstalled(instanceId, {
    key: `modrinth:${projectId}`,
    source: 'modrinth',
    projectId,
    type: 'mod',
    versionId: v.id,
    versionNumber: v.version_number || '',
    fileName,
    title: title || projectId,
    folder: 'mods',
  });
  const installed = [file.filename];
  for (const dep of v.dependencies || []) {
    if (dep.dependency_type !== 'required' || !dep.project_id) continue;
    if (visited.has(dep.project_id)) continue;
    try {
      const r = await modrinthInstall(dep.project_id, instanceId, task, { projectType: 'mod' }, visited);
      installed.push(...(r.installed || []));
    } catch {}
  }
  return { installed };
}

async function importMrpackFile(zipPath, task) {
  const zip = new AdmZip(zipPath);
  const idxEntry = zip.getEntry('modrinth.index.json');
  if (!idxEntry) throw new Error('Not a Modrinth modpack (.mrpack)');
  const index = JSON.parse(idxEntry.getData().toString('utf8'));
  const deps = index.dependencies || {};
  const mcVersion = deps.minecraft;
  if (!mcVersion) throw new Error('Modpack has no Minecraft version');
  let loaderType = 'vanilla';
  let loaderVersion = null;
  if (deps['fabric-loader']) {
    loaderType = 'fabric';
    loaderVersion = deps['fabric-loader'];
  } else if (deps['quilt-loader']) {
    loaderType = 'quilt';
    loaderVersion = deps['quilt-loader'];
  } else if (deps.neoforge) {
    loaderType = 'neoforge';
    loaderVersion = deps.neoforge;
  } else if (deps.forge) {
    loaderType = 'forge';
    loaderVersion = deps.forge;
  }
  const created = instances.createInstance({
    name: index.name || path.basename(zipPath).replace(/\.mrpack$/i, ''),
    mcVersion,
    loader: loaderType,
    loaderVersion,
  });
  const gameDir = instances.getGameDir(created.id);
  for (const e of zip.getEntries()) {
    if (e.isDirectory) continue;
    const name = e.entryName.replace(/\\/g, '/');
    if (name.includes('..') || name.startsWith('/')) continue;
    let rel = null;
    if (name.startsWith('overrides/')) rel = name.slice('overrides/'.length);
    else if (name.startsWith('client-overrides/')) rel = name.slice('client-overrides/'.length);
    if (!rel) continue;
    const out = path.join(gameDir, rel);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, e.getData());
  }
  const files = index.files || [];
  const items = [];
  for (const f of files) {
    const rel = String(f.path || '').replace(/\\/g, '/');
    if (!rel || rel.includes('..') || rel.startsWith('/')) continue;
    items.push({ urls: f.downloads || [], dest: path.join(gameDir, ...rel.split('/')), sha1: f.hashes && f.hashes.sha1, size: f.fileSize });
  }
  const total = items.reduce((s, i) => s + (i.size || 0), 0);
  if (task) task.reset('modpack-files', `${items.length}`, total);
  await downloadMany(items, { concurrency: 8, onBytes: (d) => task && task.addBytes(d) });
  await mojang.installVanilla(gameDir, mcVersion, task);
  if (loaderType !== 'vanilla') {
    const r = await mojang.installLoader(gameDir, mcVersion, loaderType, loaderVersion, task);
    instances.updateInstance(created.id, { versionId: r.versionId });
  }
  return instances.getInstance(created.id);
}

async function importMrpackDialog(win, task) {
  const res = await dialog.showOpenDialog(win, {
    title: 'Install Modrinth modpack',
    properties: ['openFile'],
    filters: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  return importMrpackFile(res.filePaths[0], task);
}

/* ---------------- installed mods (with jar metadata) ---------------- */

function readJarMeta(filePath) {
  try {
    const zip = new AdmZip(filePath);
    const readJsonEntry = (n) => {
      const e = zip.getEntry(n);
      if (!e) return null;
      try {
        return JSON.parse(e.getData().toString('utf8'));
      } catch {
        return null;
      }
    };
    const fm = readJsonEntry('fabric.mod.json');
    if (fm) {
      return {
        title: fm.name || fm.id || '',
        version: fm.version || '',
        authors: Array.isArray(fm.authors)
          ? fm.authors
              .map((a) => (typeof a === 'string' ? a : (a && a.name) || ''))
              .filter(Boolean)
              .join(', ')
          : '',
      };
    }
    const qm = readJsonEntry('quilt.mod.json');
    if (qm) {
      const ql = qm.quilt_loader || {};
      const md = ql.metadata || {};
      return { title: md.name || ql.id || '', version: ql.version || md.version || '', authors: '' };
    }
    for (const tn of ['META-INF/neoforge.mods.toml', 'META-INF/mods.toml']) {
      const e = zip.getEntry(tn);
      if (!e) continue;
      const txt = e.getData().toString('utf8');
      const grab = (key) => {
        const m = txt.match(new RegExp('^\\s*' + key + '\\s*=\\s*"([^"]*)"', 'm'));
        return m ? m[1] : null;
      };
      const modId = grab('modId');
      const displayName = grab('displayName');
      if (modId || displayName) {
        return { title: displayName || modId, version: grab('version') || '', authors: grab('authors') || '' };
      }
    }
  } catch {}
  return null;
}

function installedMods(instanceId) {
  const gameDir = instances.getGameDir(instanceId);
  const dir = path.join(gameDir, 'mods');
  let ents = [];
  try {
    ents = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const reg = getRegistry(instanceId);
  const byFile = {};
  for (const e of Object.values(reg)) if (e && e.fileName) byFile[e.fileName] = e;
  const out = [];
  for (const name of ents) {
    const low = name.toLowerCase();
    if (!low.endsWith('.jar') && !low.endsWith('.zip')) continue;
    const p = path.join(dir, name);
    let size = 0;
    try {
      size = fs.statSync(p).size;
    } catch {}
    const meta = low.endsWith('.jar') ? readJarMeta(p) : null;
    const r = byFile[name] || null;
    out.push({
      name,
      size,
      title: (meta && meta.title) || (r && r.title) || name.replace(/\.(jar|zip)$/i, ''),
      version: (meta && meta.version) || (r && r.versionNumber) || '',
      authors: (meta && meta.authors) || '',
      source: r ? r.source : null,
      projectId: r ? r.projectId : null,
      type: r ? r.type : 'mod',
    });
  }
  out.sort((a, b) => String(a.title || a.name).localeCompare(String(b.title || b.name)));
  return out;
}

function removeMod(instanceId, fileName) {
  const gameDir = instances.getGameDir(instanceId);
  const safe = path.basename(String(fileName || ''));
  const dirsToCheck = [path.join(gameDir, 'mods'), path.join(gameDir, 'resourcepacks'), path.join(gameDir, 'shaderpacks')];
  let removed = false;
  for (const d of dirsToCheck) {
    const f = path.join(d, safe);
    if (fs.existsSync(f)) {
      try {
        fs.unlinkSync(f);
        removed = true;
      } catch {}
    }
  }
  if (removed) {
    const reg = getRegistry(instanceId);
    for (const [key, entry] of Object.entries(reg)) {
      if (entry && entry.fileName === safe) forgetInstalled(instanceId, key);
    }
  }
}

function openModsFolder(instanceId) {
  const dir = ensureDir(path.join(instances.getGameDir(instanceId), 'mods'));
  return require('electron').shell.openPath(dir);
}

/* ---------------- CurseForge ---------------- */

function cfKey() {
  const k = String(store.get().curseforgeKey || '').trim();
  if (!k) {
    const e = new Error('CurseForge API key is not set');
    e.code = 'CF_NO_KEY';
    throw e;
  }
  return k;
}

async function cfFetch(pathname) {
  const res = await fetch(CF_BASE + pathname, {
    headers: { 'x-api-key': cfKey(), Accept: 'application/json', 'User-Agent': 'CBlauncher/1.0.1' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    let text = '';
    try {
      text = await res.text();
    } catch {}
    const e = new Error(`CurseForge HTTP ${res.status}${text ? ' — ' + text.slice(0, 200) : ''}`);
    e.status = res.status;
    if (res.status === 403) e.code = 'CF_BAD_KEY';
    throw e;
  }
  return res.json();
}

// Download URL candidates for a CurseForge file:
// - official downloadUrl (with edge.forgecdn.net swap when the host is the blocked mediafilez)
// - CDN URL constructed from the file id (works even when the API returns downloadUrl: null)
function cfFileUrls(f) {
  const urls = [];
  if (f.downloadUrl) {
    try {
      const u = new URL(f.downloadUrl);
      if (u.host.toLowerCase().includes('mediafilez')) urls.push('https://edge.forgecdn.net' + u.pathname + u.search);
    } catch {}
    urls.push(f.downloadUrl);
  }
  try {
    const a = Math.floor(Number(f.id) / 1000);
    const b = Number(f.id) % 1000;
    const name = encodeURIComponent(f.fileName);
    urls.push(`https://edge.forgecdn.net/files/${a}/${b}/${name}`);
    urls.push(`https://mediafilez.forgecdn.net/files/${a}/${b}/${name}`);
  } catch {}
  return [...new Set(urls.filter(Boolean))];
}

async function curseforgeSearch({ query, mcVersion, loader, offset = 0 }) {
  const params = new URLSearchParams({
    gameId: '432',
    classId: '6',
    searchFilter: query || '',
    sortField: '2',
    sortOrder: 'desc',
    index: String(offset),
    pageSize: '20',
  });
  if (mcVersion) params.set('gameVersion', mcVersion);
  const lt = CF_LOADERS[loader];
  if (lt) params.set('modLoaderType', String(lt));
  const data = await cfFetch(`/mods/search?${params.toString()}`);
  return {
    total: (data.pagination && data.pagination.totalCount) || 0,
    hits: (data.data || []).map((m) => ({
      source: 'curseforge',
      id: m.id,
      title: m.name,
      description: m.summary,
      icon: (m.logo && m.logo.thumbnailUrl) || null,
      downloads: m.downloadCount || 0,
      author: (m.authors && m.authors[0] && m.authors[0].name) || '',
      projectType: 'mod',
    })),
  };
}

async function curseforgeInstall(modId, instanceId, task, opts = {}, visited) {
  if (!visited) visited = new Set();
  visited.add(modId);
  const inst = instances.getInstance(instanceId);
  if (!inst) throw new Error('Instance not found');
  const lt = CF_LOADERS[loaderName(inst)];
  const q = new URLSearchParams({ pageSize: '50' });
  if (inst.mcVersion) q.set('gameVersion', inst.mcVersion);
  if (lt) q.set('modLoaderType', String(lt));
  const data = await cfFetch(`/mods/${modId}/files?${q.toString()}`);
  const files = data.data || [];
  if (!files.length) {
    const e = new Error('No compatible files found for this instance');
    e.code = 'MOD_NO_VERSION';
    throw e;
  }
  const f = files[0];
  const gameDir = instances.getGameDir(instanceId);
  const modsDir = ensureDir(path.join(gameDir, 'mods'));
  const fileName = String(f.fileName).replace(/[\\/]/g, '_');
  const dest = path.join(modsDir, fileName);
  if (task) task.reset('mod-download', f.fileName, f.fileLength || 0);
  await downloadToFile(cfFileUrls(f), dest, { size: f.fileLength || undefined, timeoutMs: 90000, onBytes: (d) => task && task.addBytes(d) });
  recordInstalled(instanceId, {
    key: `curseforge:${modId}`,
    source: 'curseforge',
    projectId: modId,
    type: 'mod',
    versionId: String(f.id),
    versionNumber: f.displayName || '',
    fileName,
    title: opts.title || modId,
    folder: 'mods',
  });
  const installed = [f.fileName];
  for (const dep of f.dependencies || []) {
    if (dep.relationType !== 3 || visited.has(dep.modId)) continue;
    try {
      const r = await curseforgeInstall(dep.modId, instanceId, task, {}, visited);
      installed.push(...(r.installed || []));
    } catch {}
  }
  return { installed };
}

/* ---------------- update all ---------------- */

async function updateAll(instanceId, task) {
  const inst = instances.getInstance(instanceId);
  if (!inst) throw new Error('Instance not found');
  const reg = getRegistry(instanceId);
  const keys = Object.keys(reg);
  if (!keys.length) return { updated: [], total: 0 };
  const updated = [];
  let index = 0;
  for (const key of keys) {
    const entry = reg[key] || {};
    index++;
    if (task) task.set({ stage: 'mod-download', detail: `${entry.title || entry.projectId || key}`.slice(0, 90), current: index - 1, total: keys.length });
    try {
      if (entry.source === 'modrinth') {
        const isMod = (entry.type || 'mod') === 'mod';
        const loader = loaderName(inst);
        if (isMod && !loader) continue;
        const versions = await modrinthVersions(entry.projectId, { mcVersion: inst.mcVersion, loader: isMod ? loader : null });
        const v = versions && versions[0];
        if (!v || String(v.id) === String(entry.versionId)) continue;
        const file = pickFile(v);
        if (!file) continue;
        const folder = entry.folder || (entry.type === 'resourcepack' ? 'resourcepacks' : entry.type === 'shader' ? 'shaderpacks' : 'mods');
        const destDir = ensureDir(path.join(instances.getGameDir(instanceId), folder));
        const newName = String(file.filename).replace(/[\\/]/g, '_');
        if (task) task.reset('mod-download', file.filename, file.size || 0);
        await downloadToFile(file.url, path.join(destDir, newName), { sha1: file.hashes && file.hashes.sha1, size: file.size, timeoutMs: 180000, onBytes: (d) => task && task.addBytes(d) });
        if (entry.fileName && entry.fileName !== newName) {
          try {
            fs.unlinkSync(path.join(destDir, entry.fileName));
          } catch {}
        }
        recordInstalled(instanceId, { key, fileName: newName, versionId: v.id, versionNumber: v.version_number || '', folder });
        updated.push(entry.title || newName);
      } else if (entry.source === 'curseforge') {
        const lt = CF_LOADERS[loaderName(inst)];
        const q = new URLSearchParams({ pageSize: '50' });
        if (inst.mcVersion) q.set('gameVersion', inst.mcVersion);
        if (lt) q.set('modLoaderType', String(lt));
        const data = await cfFetch(`/mods/${entry.projectId}/files?${q.toString()}`);
        const f = (data.data || [])[0];
        if (!f || String(f.id) === String(entry.versionId)) continue;
        const modsDir = ensureDir(path.join(instances.getGameDir(instanceId), 'mods'));
        const newName = String(f.fileName).replace(/[\\/]/g, '_');
        if (task) task.reset('mod-download', f.fileName, f.fileLength || 0);
        await downloadToFile(cfFileUrls(f), path.join(modsDir, newName), { size: f.fileLength || undefined, timeoutMs: 90000, onBytes: (d) => task && task.addBytes(d) });
        if (entry.fileName && entry.fileName !== newName) {
          try {
            fs.unlinkSync(path.join(modsDir, entry.fileName));
          } catch {}
        }
        recordInstalled(instanceId, { key, fileName: newName, versionId: String(f.id), versionNumber: f.displayName || '' });
        updated.push(entry.title || newName);
      }
    } catch {}
  }
  return { updated, total: keys.length };
}

module.exports = {
  modrinthSearch,
  modrinthInstall,
  curseforgeSearch,
  curseforgeInstall,
  importMrpackFile,
  importMrpackDialog,
  installedMods,
  removeMod,
  openModsFolder,
  getRegistry,
  updateAll,
};
