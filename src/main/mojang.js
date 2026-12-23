const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { spawn } = require('child_process');
const { dirs, ensureDir } = require('./paths');
const { fetchJson, fetchText, fetchFirst, downloadToFile, downloadMany } = require('./http');
const java = require('./java');

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const RESOURCES_URL = 'https://resources.download.minecraft.net';
const BMCL = 'https://bmclapi2.bangbang93.com';
const BMCL_MAVEN = 'https://mirrors.cernet.edu.cn/bmclapi/';
const BMCL_MAVEN2 = 'https://bmclapi2.bangbang93.com/maven/';

// Maven artifact URL candidates: BMCLAPI/CERNET mirrors first (work where official hosts are blocked), then official repos.
function mavenUrls(rel, officialBases) {
  const urls = [BMCL_MAVEN + rel, BMCL_MAVEN2 + rel];
  for (const b of officialBases) urls.push(joinUrl(b, rel));
  urls.push('https://maven.aliyun.com/repository/public/' + rel);
  return [...new Set(urls)];
}

let manifestCache = null;

function manifestFile() {
  return path.join(ensureDir(dirs.cache()), 'version_manifest_v2.json');
}

async function getManifest(force = false) {
  if (!force && manifestCache && Date.now() - manifestCache.time < 5 * 60 * 1000) return manifestCache.data;
  const file = manifestFile();
  if (!force && fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < 5 * 60 * 1000) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      manifestCache = { time: Date.now(), data };
      return data;
    } catch {}
  }
  const data = await fetchJson(MANIFEST_URL, { timeout: 25000 });
  try {
    fs.writeFileSync(file, JSON.stringify(data));
  } catch {}
  manifestCache = { time: Date.now(), data };
  return data;
}

async function listVersions(includeSnapshots) {
  const m = await getManifest();
  const versions = (m.versions || []).filter((v) => (includeSnapshots ? v.type === 'release' || v.type === 'snapshot' : v.type === 'release'));
  return { latest: m.latest, versions: versions.map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime })) };
}

async function getVersionJsonRemote(versionId) {
  const cacheDir = path.join(ensureDir(dirs.cache()), 'versions');
  const file = path.join(cacheDir, `${versionId}.json`);
  if (fs.existsSync(file)) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {}
  }
  const m = await getManifest();
  const entry = (m.versions || []).find((v) => v.id === versionId);
  if (!entry) throw new Error(`Unknown Minecraft version: ${versionId}`);
  const json = await fetchJson(entry.url, { timeout: 25000 });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json));
  return json;
}

function rulesAllow(rules) {
  if (!rules || !rules.length) return true;
  let allow = false;
  for (const r of rules) {
    if (r.features) continue; // feature-gated rules (demo, custom resolution) never match
    let match = true;
    if (r.os) {
      if (r.os.name && r.os.name !== 'windows') match = false;
      if (r.os.arch && r.os.arch !== 'x64') match = false;
    }
    if (match) allow = r.action === 'allow';
  }
  return allow;
}

function mavenToPath(name) {
  let ext = 'jar';
  let n = String(name);
  const at = n.indexOf('@');
  if (at >= 0) {
    ext = n.slice(at + 1);
    n = n.slice(0, at);
  }
  const parts = n.split(':');
  const [group, artifact, version, classifier] = parts;
  const file = `${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext}`;
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${file}`;
}

function joinUrl(base, rel) {
  return String(base || '').replace(/\/+$/, '') + '/' + rel;
}

async function ensureLibraries(gameDir, libraries, task, nativesDir) {
  const libDir = path.join(gameDir, 'libraries');
  const items = [];
  const nativeEntries = [];
  for (const lib of libraries || []) {
    if (!rulesAllow(lib.rules)) continue;
    const dl = lib.downloads || {};
    if (dl.artifact) {
      const a = dl.artifact;
      const rel = a.path || mavenToPath(lib.name);
      const dest = path.join(libDir, rel);
      if (a.url) items.push({ url: a.url, dest, size: a.size, sha1: a.sha1 });
      if (lib.natives || /:natives-windows/.test(lib.name || '')) {
        nativeEntries.push({ jar: dest, exclude: lib.extract ? lib.extract.exclude : undefined });
      }
    } else if (lib.name) {
      // maven-style entry (fabric / quilt / forge profiles): mirrors first, then official repos
      const rel = mavenToPath(lib.name);
      const dest = path.join(libDir, rel);
      let bases;
      if (lib.url) bases = [lib.url];
      else if (/^net\.fabricmc/.test(lib.name)) bases = ['https://maven.fabricmc.net/'];
      else if (/^org\.quiltmc/.test(lib.name)) bases = ['https://maven.quiltmc.org/repository/release/'];
      else if (/^net\.minecraftforge|^de\.oceanlabs/.test(lib.name)) bases = ['https://maven.minecraftforge.net/'];
      else if (/^net\.neoforged/.test(lib.name)) bases = ['https://maven.neoforged.net/releases/'];
      else bases = ['https://libraries.minecraft.net/', 'https://repo1.maven.org/maven2/'];
      items.push({ urls: mavenUrls(rel, bases), dest, timeoutMs: 25000 });
    }
    if (lib.natives && lib.natives.windows && dl.classifiers) {
      const arch = '64';
      const clsKey = String(lib.natives.windows).replace('${arch}', arch);
      const art = dl.classifiers[clsKey];
      if (art) {
        const dest = path.join(libDir, art.path || mavenToPath(lib.name + ':' + clsKey));
        if (art.url) items.push({ url: art.url, dest, size: art.size, sha1: art.sha1 });
        nativeEntries.push({ jar: dest, exclude: lib.extract ? lib.extract.exclude : undefined });
      }
    }
  }
  const total = items.reduce((s, i) => s + (i.size || 0), 0);
  if (task) task.reset('libraries', `${items.length}`, total);
  await downloadMany(items, {
    concurrency: 8,
    onBytes: (d) => task && task.addBytes(d),
  });
  if (nativesDir) {
    fs.mkdirSync(nativesDir, { recursive: true });
    for (const n of nativeEntries) {
      if (!fs.existsSync(n.jar)) continue;
      const exclude = n.exclude || ['META-INF/'];
      try {
        const zip = new AdmZip(n.jar);
        for (const entry of zip.getEntries()) {
          if (entry.isDirectory) continue;
          const name = entry.entryName.replace(/\\/g, '/');
          if (exclude.some((ex) => name.startsWith(ex))) continue;
          if (name.includes('..')) continue;
          const out = path.join(nativesDir, name);
          fs.mkdirSync(path.dirname(out), { recursive: true });
          fs.writeFileSync(out, entry.getData());
        }
      } catch {}
    }
  }
}

async function ensureAssets(gameDir, assetIndexInfo, task) {
  const assetsDir = path.join(gameDir, 'assets');
  const idxDir = ensureDir(path.join(assetsDir, 'indexes'));
  const idxFile = path.join(idxDir, `${assetIndexInfo.id}.json`);
  let index;
  if (fs.existsSync(idxFile)) {
    index = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  } else {
    await downloadToFile(assetIndexInfo.url, idxFile, { size: assetIndexInfo.size, sha1: assetIndexInfo.sha1 });
    index = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  }
  const objects = index.objects || {};
  const keys = Object.keys(objects);
  const items = [];
  for (const key of keys) {
    const o = objects[key];
    const sub = o.hash.slice(0, 2);
    items.push({ url: `${RESOURCES_URL}/${sub}/${o.hash}`, dest: path.join(assetsDir, 'objects', sub, o.hash), size: o.size });
  }
  const total = items.reduce((s, i) => s + (i.size || 0), 0);
  if (task) task.reset('assets', `${keys.length}`, total);
  await downloadMany(items, { concurrency: 24, onBytes: (d) => task && task.addBytes(d) });
  if (index.virtual) {
    for (const key of keys) {
      const o = objects[key];
      const dest = path.join(assetsDir, 'virtual', index.id, key);
      if (!fs.existsSync(dest)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(assetsDir, 'objects', o.hash.slice(0, 2), o.hash), dest);
      }
    }
  }
  if (index.map_to_resources) {
    for (const key of keys) {
      const o = objects[key];
      const dest = path.join(gameDir, 'resources', key);
      if (!fs.existsSync(dest)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(assetsDir, 'objects', o.hash.slice(0, 2), o.hash), dest);
      }
    }
  }
}

async function installVanilla(gameDir, versionId, task) {
  task && task.reset('version', versionId, 0);
  const vjson = await getVersionJsonRemote(versionId);
  const vdir = ensureDir(path.join(gameDir, 'versions', versionId));
  const jsonFile = path.join(vdir, `${versionId}.json`);
  fs.writeFileSync(jsonFile, JSON.stringify(vjson));
  if (vjson.downloads && vjson.downloads.client) {
    const c = vjson.downloads.client;
    const jar = path.join(vdir, `${versionId}.jar`);
    task && task.reset('client', `${versionId}.jar`, c.size || 0);
    await downloadToFile(c.url, jar, { size: c.size, sha1: c.sha1, onBytes: (d) => task && task.addBytes(d) });
  }
  await ensureLibraries(gameDir, vjson.libraries || [], task, path.join(vdir, 'natives'));
  if (vjson.assetIndex) await ensureAssets(gameDir, vjson.assetIndex, task);
  try {
    const log = vjson.logging && vjson.logging.client && vjson.logging.client.file;
    if (log && log.url) {
      const f = path.join(gameDir, 'assets', 'log_configs', log.id);
      if (!fs.existsSync(f)) await downloadToFile(log.url, f, { size: log.size, sha1: log.sha1 });
    }
  } catch {}
  return { versionId, json: vjson };
}

function readVersionJson(gameDir, id) {
  const f = path.join(gameDir, 'versions', id, `${id}.json`);
  if (!fs.existsSync(f)) return null;
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
}

function loadFullProfile(gameDir, versionId) {
  const child = readVersionJson(gameDir, versionId);
  if (!child) return null;
  if (!child.inheritsFrom) return Object.assign({ jarVersion: versionId }, child);
  const parent = loadFullProfile(gameDir, child.inheritsFrom);
  if (!parent) throw new Error(`Missing parent version ${child.inheritsFrom}`);
  const merged = Object.assign({}, parent, child);
  merged.libraries = [...(parent.libraries || []), ...(child.libraries || [])];
  merged.mainClass = child.mainClass || parent.mainClass;
  const pa = parent.arguments || {};
  const ca = child.arguments || {};
  merged.arguments = { game: [...(pa.game || []), ...(ca.game || [])], jvm: [...(pa.jvm || []), ...(ca.jvm || [])] };
  merged.minecraftArguments = child.minecraftArguments || parent.minecraftArguments;
  merged.assetIndex = child.assetIndex || parent.assetIndex;
  merged.assets = child.assets || parent.assets;
  merged.javaVersion = child.javaVersion || parent.javaVersion;
  merged.type = child.type || parent.type || 'release';
  merged.jarVersion = parent.jarVersion;
  return merged;
}

/* ---------------- Loaders ---------------- */

function cmpVersionDesc(a, b) {
  const pa = String(a).split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] || 0) - (pa[i] || 0);
    if (d) return d;
  }
  return 0;
}

async function listForgeVersions(mcVersion) {
  // BMCLAPI mirror first (official hosts may be unreachable)
  try {
    const arr = await fetchFirst([`${BMCL}/forge/minecraft/${encodeURIComponent(mcVersion)}`], { timeoutMs: 12000 });
    if (Array.isArray(arr) && arr.length) {
      const seen = new Set();
      const out = [];
      for (const it of arr) {
        const v = String((it && it.version) || '').trim();
        if (!v || seen.has(v)) continue;
        seen.add(v);
        out.push({ version: v, tag: null });
      }
      out.sort((a, b) => cmpVersionDesc(a.version, b.version));
      if (out.length) return out.slice(0, 80);
    }
  } catch {}
  const map = new Map();
  try {
    const promos = await fetchJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', { timeout: 15000 });
    const p = (promos && promos.promos) || {};
    for (const kind of ['recommended', 'latest']) {
      const v = p[`${mcVersion}-${kind}`];
      if (v && !map.has(v)) map.set(v, { version: v, tag: kind });
    }
  } catch {}
  try {
    const xml = await fetchText('https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml', { timeout: 20000 });
    for (const m of xml.matchAll(/<version>([^<]+)<\/version>/g)) {
      const full = m[1];
      if (!full.startsWith(mcVersion + '-')) continue;
      let v = full.slice(mcVersion.length + 1);
      const suffix = '-' + mcVersion;
      if (v.endsWith(suffix)) v = v.slice(0, -suffix.length);
      if (v.includes('-')) continue;
      if (!map.has(v)) map.set(v, { version: v, tag: null });
    }
  } catch {}
  const arr = [...map.values()];
  const order = { recommended: 0, latest: 1 };
  arr.sort((a, b) => {
    const ta = a.tag == null ? 2 : order[a.tag];
    const tb = b.tag == null ? 2 : order[b.tag];
    return ta - tb || cmpVersionDesc(a.version, b.version);
  });
  return arr.slice(0, 80);
}

async function listNeoForgeVersions(mcVersion) {
  // BMCLAPI mirror first (official hosts may be unreachable)
  try {
    const arr = await fetchFirst([`${BMCL}/neoforge/list/${encodeURIComponent(mcVersion)}`], { timeoutMs: 12000 });
    if (Array.isArray(arr) && arr.length) {
      const uniq = [...new Set(arr.map((it) => String((it && it.version) || '').trim()).filter(Boolean))];
      if (uniq.length) {
        uniq.sort(cmpVersionDesc);
        return uniq.slice(0, 80).map((v) => ({ version: v, tag: null }));
      }
    }
  } catch {}
  const m = String(mcVersion).match(/^1\.(\d+)(?:\.(\d+))?/);
  if (!m) return [];
  const minor = parseInt(m[1], 10);
  const patch = parseInt(m[2] || '0', 10);
  let url;
  let filter;
  if (minor === 20 && patch === 1) {
    url = 'https://maven.neoforged.net/releases/net/neoforged/forge/maven-metadata.xml';
    filter = (v) => (v.startsWith(mcVersion + '-') ? v : null);
  } else {
    if (minor < 20 || (minor === 20 && patch < 2)) return [];
    const prefix = `${minor}.${patch}.`;
    url = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml';
    filter = (v) => (v.startsWith(prefix) ? v : null);
  }
  const xml = await fetchText(url, { timeout: 20000 });
  const list = [];
  for (const mm of xml.matchAll(/<version>([^<]+)<\/version>/g)) {
    const v = filter(mm[1]);
    if (v) list.push({ version: v, tag: null });
  }
  list.sort((a, b) => cmpVersionDesc(a.version, b.version));
  return list.slice(0, 80);
}

async function listLoaderVersions(mcVersion, type) {
  if (!type || type === 'vanilla') return [];
  if (type === 'fabric') {
    const mc = encodeURIComponent(mcVersion);
    const arr = await fetchFirst([`${BMCL}/fabric-meta/v2/versions/loader/${mc}`, `https://meta.fabricmc.net/v2/versions/loader/${mc}`], { timeoutMs: 10000 });
    return (arr || []).map((e) => ({ version: e.loader.version, tag: e.loader.stable ? 'stable' : null })).slice(0, 60);
  }
  if (type === 'quilt') {
    const arr = await fetchFirst([`https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}`], { timeoutMs: 8000, rounds: 1 });
    return (arr || []).map((e) => ({ version: e.loader.version, tag: null })).slice(0, 60);
  }
  if (type === 'forge') return listForgeVersions(mcVersion);
  if (type === 'neoforge') return listNeoForgeVersions(mcVersion);
  return [];
}

function runInstaller(javaPath, installerJar, gameDir, task) {
  return new Promise((resolve, reject) => {
    const proc = spawn(javaPath, ['-jar', installerJar, '--installClient', gameDir], { cwd: gameDir, windowsHide: true });
    let out = '';
    const onData = (d) => {
      out = (out + d.toString()).slice(-6000);
      const lines = out.trim().split(/\r?\n/);
      const last = lines[lines.length - 1] || '';
      if (task && last) task.set({ detail: last.replace(/[^\x20-\x7e]/g, '').slice(0, 110) });
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {}
      reject(new Error('Loader installer timed out'));
    }, 10 * 60 * 1000);
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`Loader installer exited with code ${code}: ${out.slice(-250).replace(/\s+/g, ' ')}`));
    });
  });
}

function collectInstallerLibraries(installerPath) {
  const out = new Set();
  const zip = new AdmZip(installerPath);
  const readJson = (name) => {
    const e = zip.getEntry(name);
    if (!e) return null;
    try {
      return JSON.parse(e.getData().toString('utf8'));
    } catch {
      return null;
    }
  };
  const collect = (obj) => {
    if (!obj) return;
    for (const lib of obj.libraries || []) {
      if (lib && lib.name) out.add(String(lib.name));
    }
    const data = obj.data || {};
    for (const v of Object.values(data)) {
      const vals = v && typeof v === 'object' ? Object.values(v) : [v];
      for (const val of vals) {
        const m = /^\[([^\]]+)\]$/.exec(String(val == null ? '' : val).trim());
        if (m) out.add(m[1]);
      }
    }
  };
  collect(readJson('version.json'));
  const prof = readJson('install_profile.json');
  if (prof) {
    collect(prof);
    if (prof.versionInfo) collect(prof.versionInfo);
  }
  return [...out];
}

// Pre-download every library the Forge/NeoForge installer may need (via mirrors) so the installer
// does not depend on official hosts that may be unreachable.
async function prefetchInstallerLibraries(gameDir, installerPath, task) {
  let names = [];
  try {
    names = collectInstallerLibraries(installerPath);
  } catch {
    return;
  }
  if (!names.length) return;
  const libDir = path.join(gameDir, 'libraries');
  const official = [
    'https://maven.minecraftforge.net/',
    'https://maven.neoforged.net/releases/',
    'https://libraries.minecraft.net/',
    'https://maven.fabricmc.net/',
    'https://repo1.maven.org/maven2/',
  ];
  const items = names.map((name) => {
    const rel = mavenToPath(name);
    return { urls: mavenUrls(rel, official), dest: path.join(libDir, rel), timeoutMs: 20000 };
  });
  if (task) task.reset('loader-deps', `${items.length}`, 0);
  await downloadMany(items, { concurrency: 6, onBytes: (d) => task && task.addBytes(d) });
}

async function installForgeFamily(gameDir, mcVersion, loaderVersion, task, family) {
  let urls;
  let installerName;
  if (family === 'forge') {
    const full = `${mcVersion}-${loaderVersion}`;
    const legacy = `${mcVersion}-${loaderVersion}-${mcVersion}`;
    urls = [
      `${BMCL}/forge/download?mcversion=${encodeURIComponent(mcVersion)}&version=${encodeURIComponent(loaderVersion)}&category=installer&format=jar`,
      `${BMCL_MAVEN}net/minecraftforge/forge/${full}/forge-${full}-installer.jar`,
      `${BMCL_MAVEN2}net/minecraftforge/forge/${full}/forge-${full}-installer.jar`,
      `https://maven.minecraftforge.net/net/minecraftforge/forge/${full}/forge-${full}-installer.jar`,
      `https://maven.minecraftforge.net/net/minecraftforge/forge/${legacy}/forge-${legacy}-installer.jar`,
    ];
    installerName = `installer-forge-${full}.jar`;
  } else if (mcVersion === '1.20.1') {
    const v = loaderVersion.startsWith(mcVersion + '-') ? loaderVersion : `${mcVersion}-${loaderVersion}`;
    const rel = `net/neoforged/forge/${v}/forge-${v}-installer.jar`;
    urls = [BMCL_MAVEN + rel, BMCL_MAVEN2 + rel, `https://maven.neoforged.net/releases/${rel}`];
    installerName = `installer-neoforge-${v}.jar`;
  } else {
    const rel = `net/neoforged/neoforge/${loaderVersion}/neoforge-${loaderVersion}-installer.jar`;
    urls = [BMCL_MAVEN + rel, BMCL_MAVEN2 + rel, `https://maven.neoforged.net/releases/${rel}`];
    installerName = `installer-neoforge-${loaderVersion}.jar`;
  }
  const installerPath = path.join(ensureDir(dirs.cache()), installerName);
  task && task.reset('loader-download', `installer ${loaderVersion}`, 0);
  let first = true;
  await downloadToFile(urls, installerPath, {
    timeoutMs: 180000,
    onBytes: (d) => {
      if (task) {
        if (first) {
          first = false;
          task.set({ current: 0, total: 0 });
        }
        task.addBytes(d);
      }
    },
  });
  const j = await java.ensureJava(java.requiredJavaForMinecraft(mcVersion), task);
  const lp = path.join(gameDir, 'launcher_profiles.json');
  if (!fs.existsSync(lp)) {
    fs.writeFileSync(lp, JSON.stringify({ profiles: {}, selectedProfile: '', authentication: {}, version: 3, lastUsed: new Date().toISOString() }));
  }
  const versionsDir = ensureDir(path.join(gameDir, 'versions'));
  const before = new Set(fs.readdirSync(versionsDir));
  try {
    await prefetchInstallerLibraries(gameDir, installerPath, task);
  } catch {}
  task && task.reset('loader-install', `${family} ${loaderVersion}`, 0);
  await runInstaller(j.path, installerPath, gameDir, task);
  const after = fs.readdirSync(versionsDir).filter((n) => !before.has(n));
  let versionId = null;
  for (const dir of after) {
    if (fs.existsSync(path.join(versionsDir, dir, `${dir}.json`))) {
      versionId = dir;
      break;
    }
  }
  if (!versionId) {
    for (const dir of fs.readdirSync(versionsDir)) {
      const f = path.join(versionsDir, dir, `${dir}.json`);
      if (!fs.existsSync(f)) continue;
      try {
        const j2 = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (j2.inheritsFrom === mcVersion && dir.toLowerCase().includes(family)) versionId = dir;
      } catch {}
    }
  }
  if (!versionId) throw new Error(`${family} installer finished but no version profile was created`);
  return { versionId };
}

async function installLoader(gameDir, mcVersion, loaderType, loaderVersion, task) {
  if (!loaderType || loaderType === 'vanilla') return { versionId: mcVersion };
  if (loaderType === 'fabric' || loaderType === 'quilt') {
    const mc = encodeURIComponent(mcVersion);
    const lv = encodeURIComponent(loaderVersion);
    const urls =
      loaderType === 'fabric'
        ? [`${BMCL}/fabric-meta/v2/versions/loader/${mc}/${lv}/profile/json`, `https://meta.fabricmc.net/v2/versions/loader/${mc}/${lv}/profile/json`]
        : [`https://meta.quiltmc.org/v3/versions/loader/${mc}/${lv}/profile/json`];
    const profile = await fetchFirst(urls, { timeoutMs: 15000 });
    const id = profile.id;
    const vdir = ensureDir(path.join(gameDir, 'versions', id));
    fs.writeFileSync(path.join(vdir, `${id}.json`), JSON.stringify(profile));
    if (task) task.reset('loader', id, 0);
    await ensureLibraries(gameDir, profile.libraries || [], task, null);
    return { versionId: id };
  }
  if (loaderType === 'forge' || loaderType === 'neoforge') {
    return installForgeFamily(gameDir, mcVersion, loaderVersion, task, loaderType);
  }
  throw new Error('Unknown loader type: ' + loaderType);
}

module.exports = {
  getManifest,
  listVersions,
  getVersionJsonRemote,
  rulesAllow,
  mavenToPath,
  ensureLibraries,
  ensureAssets,
  installVanilla,
  readVersionJson,
  loadFullProfile,
  listLoaderVersions,
  installLoader,
};
