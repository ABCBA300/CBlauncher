const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { dialog } = require('electron');
const { dirs, ensureDir } = require('./paths');
const { fetchJson, downloadToFile, downloadMany } = require('./http');
const store = require('./store');
const instances = require('./instances');
const mojang = require('./mojang');

const MODRINTH = 'https://api.modrinth.com/v2';
const CF_BASE = 'https://api.curseforge.com/v1';
const CF_LOADERS = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };

function loaderName(instance) {
  const t = instance && instance.loader && instance.loader.type;
  return ({ fabric: 'fabric', forge: 'forge', neoforge: 'neoforge', quilt: 'quilt' })[t] || null;
}

/* ---------------- Modrinth ---------------- */

async function modrinthSearch({ query, mcVersion, loader, offset = 0, projectType = 'mod' }) {
  const facets = [[`project_type:${projectType}`]];
  if (mcVersion) facets.push([`versions:${mcVersion}`]);
  if (loader && projectType === 'mod') facets.push([`categories:${loader}`]);
  const url = `${MODRINTH}/search?query=${encodeURIComponent(query || '')}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=20&offset=${offset}&index=relevance`;
  const data = await fetchJson(url, { timeout: 20000 });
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
  const url = `${MODRINTH}/project/${encodeURIComponent(projectId)}/version${q.length ? '?' + q.join('&') : ''}`;
  return fetchJson(url, { timeout: 20000 });
}

async function modrinthInstall(projectId, instanceId, task, visited) {
  if (!visited) visited = new Set();
  visited.add(projectId);
  const inst = instances.getInstance(instanceId);
  if (!inst) throw new Error('Instance not found');
  const loader = loaderName(inst);
  const versions = await modrinthVersions(projectId, { mcVersion: inst.mcVersion, loader });
  if (!versions || !versions.length) {
    const e = new Error('No compatible version found for this instance');
    e.code = 'MOD_NO_VERSION';
    throw e;
  }
  const v = versions[0];
  const files = v.files || [];
  const file = files.find((f) => f.primary) || files[0];
  if (!file) throw new Error('Version has no files');
  if (String(file.filename).toLowerCase().endsWith('.mrpack')) {
    const tmp = path.join(ensureDir(dirs.cache()), file.filename);
    if (task) task.reset('modpack-download', file.filename, file.size || 0);
    await downloadToFile(file.url, tmp, { sha1: file.hashes && file.hashes.sha1, size: file.size, onBytes: (d) => task && task.addBytes(d) });
    const newInst = await importMrpackFile(tmp, task);
    return { installed: [], modpack: newInst };
  }
  const gameDir = instances.getGameDir(instanceId);
  const modsDir = ensureDir(path.join(gameDir, 'mods'));
  const dest = path.join(modsDir, String(file.filename).replace(/[\\/]/g, '_'));
  if (task) task.reset('mod-download', file.filename, file.size || 0);
  await downloadToFile(file.url, dest, { sha1: file.hashes && file.hashes.sha1, size: file.size, timeoutMs: 180000, onBytes: (d) => task && task.addBytes(d) });
  const installed = [file.filename];
  for (const dep of v.dependencies || []) {
    if (dep.dependency_type !== 'required' || !dep.project_id) continue;
    if (visited.has(dep.project_id)) continue;
    try {
      const r = await modrinthInstall(dep.project_id, instanceId, task, visited);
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
  // overrides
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
  // pack files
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
  // loader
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

function installedMods(instanceId) {
  const dir = path.join(instances.getGameDir(instanceId), 'mods');
  let ents = [];
  try {
    ents = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return ents
    .filter((n) => n.toLowerCase().endsWith('.jar') || n.toLowerCase().endsWith('.zip'))
    .map((name) => {
      try {
        const st = fs.statSync(path.join(dir, name));
        return { name, size: st.size };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function removeMod(instanceId, fileName) {
  const dir = path.join(instances.getGameDir(instanceId), 'mods');
  const safe = path.basename(String(fileName || ''));
  const f = path.join(dir, safe);
  if (fs.existsSync(f)) fs.unlinkSync(f);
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
    headers: { 'x-api-key': cfKey(), Accept: 'application/json', 'User-Agent': 'CBlauncher/1.0.0' },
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

async function curseforgeInstall(modId, instanceId, task, visited) {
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
  if (!f.downloadUrl) {
    const e = new Error('The author disabled third-party downloads for this file');
    e.code = 'CF_NO_URL';
    throw e;
  }
  const gameDir = instances.getGameDir(instanceId);
  const modsDir = ensureDir(path.join(gameDir, 'mods'));
  const dest = path.join(modsDir, String(f.fileName).replace(/[\\/]/g, '_'));
  if (task) task.reset('mod-download', f.fileName, f.fileLength || 0);
  await downloadToFile(f.downloadUrl, dest, { size: f.fileLength, timeoutMs: 180000, onBytes: (d) => task && task.addBytes(d) });
  const installed = [f.fileName];
  for (const dep of f.dependencies || []) {
    if (dep.relationType !== 3 || visited.has(dep.modId)) continue;
    try {
      const r = await curseforgeInstall(dep.modId, instanceId, task, visited);
      installed.push(...(r.installed || []));
    } catch {}
  }
  return { installed };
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
};
