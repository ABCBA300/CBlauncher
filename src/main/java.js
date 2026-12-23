const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const AdmZip = require('adm-zip');
const { dirs, ensureDir } = require('./paths');
const { downloadToFile, fetchFirst } = require('./http');
const store = require('./store');

function parseJavaVersion(str) {
  const m = String(str || '').match(/^(\d+)(?:\.(\d+))?/);
  if (!m) return 0;
  const a = parseInt(m[1], 10);
  if (a === 1 && m[2]) return parseInt(m[2], 10);
  return a;
}

function versionFromRelease(exePath) {
  try {
    const rel = path.join(path.dirname(path.dirname(exePath)), 'release');
    const txt = fs.readFileSync(rel, 'utf8');
    const m = txt.match(/JAVA_VERSION="([^"]+)"/);
    if (m) return m[1];
  } catch {}
  return null;
}

function versionFromExe(exePath) {
  try {
    const r = spawnSync(exePath, ['-version'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    const out = (r.stderr || '') + (r.stdout || '');
    const m = out.match(/version "([^"]+)"/);
    if (m) return m[1];
  } catch {}
  return null;
}

function findJavaExe(dir, maxDepth = 4) {
  const stack = [[dir, 0]];
  while (stack.length) {
    const [d, depth] = stack.pop();
    let ents = [];
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isFile() && e.name.toLowerCase() === 'java.exe') return p;
      if (e.isDirectory() && depth < maxDepth) stack.push([p, depth + 1]);
    }
  }
  return null;
}

function candidateExes() {
  const list = [];
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const appdata = process.env.APPDATA || '';
  const local = process.env.LOCALAPPDATA || '';
  const roots = [
    path.join(pf, 'Java'),
    path.join(pf, 'Eclipse Adoptium'),
    path.join(pf, 'AdoptOpenJDK'),
    path.join(pf, 'Microsoft'),
    path.join(pf, 'Zulu'),
    path.join(pf, 'BellSoft'),
    path.join(pf, 'Amazon Corretto'),
    path.join(pf, 'Semeru'),
    path.join(pf, 'JetBrains'),
    path.join(pf, 'Temurin'),
    path.join(pf, 'OpenJDK'),
    path.join(pf86, 'Java'),
    path.join(pf86, 'Eclipse Adoptium'),
    path.join(local, 'Programs', 'Eclipse Adoptium'),
    path.join(appdata, '.minecraft', 'runtime'),
    path.join(appdata, '.elyprismlauncher', 'java'),
    path.join(appdata, 'PrismLauncher', 'java'),
    path.join(appdata, '.hmcl', 'java'),
    path.join(appdata, '.minecraft-launcher', 'runtime'),
  ];
  for (const root of roots) {
    let ents = [];
    try {
      ents = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of ents) {
      if (!ent.isDirectory()) continue;
      const exe = findJavaExe(path.join(root, ent.name), 5);
      if (exe) list.push(exe);
    }
  }
  if (local) {
    // per-app folders under %LOCALAPPDATA%\Programs (e.g. ElyPrismLauncher\java\*, launcher bundled runtimes)
    let apps = [];
    try {
      apps = fs.readdirSync(path.join(local, 'Programs'), { withFileTypes: true });
    } catch {}
    for (const app of apps) {
      if (!app.isDirectory()) continue;
      const appDir = path.join(local, 'Programs', app.name);
      for (const sub of ['java', 'jre', 'runtime', 'runtimes', 'java-runtimes']) {
        const subDir = path.join(appDir, sub);
        let ents = [];
        try {
          ents = fs.readdirSync(subDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const ent of ents) {
          if (!ent.isDirectory()) continue;
          const exe = findJavaExe(path.join(subDir, ent.name), 5);
          if (exe) list.push(exe);
        }
        const direct = findJavaExe(subDir, 5);
        if (direct) list.push(direct);
      }
    }
  }
  try {
    const managed = ensureDir(dirs.java());
    for (const ent of fs.readdirSync(managed, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const exe = findJavaExe(path.join(managed, ent.name), 5);
      if (exe) list.push(exe);
    }
  } catch {}
  if (process.env.JAVA_HOME) {
    const c = path.join(process.env.JAVA_HOME, 'bin', 'java.exe');
    if (fs.existsSync(c)) list.push(c);
  }
  try {
    const out = execFileSync('where', ['java'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    for (const line of out.split(/\r?\n/)) {
      const c = line.trim();
      if (c && fs.existsSync(c)) list.push(c);
    }
  } catch {}
  const seen = new Set();
  const out = [];
  for (const c of list) {
    const resolved = path.resolve(c);
    if (!seen.has(resolved.toLowerCase())) {
      seen.add(resolved.toLowerCase());
      out.push(resolved);
    }
  }
  return out;
}

function findJavas() {
  const managedRoot = path.resolve(dirs.java()).toLowerCase();
  const out = [];
  for (const exe of candidateExes()) {
    const version = versionFromRelease(exe) || versionFromExe(exe) || '?';
    const major = parseJavaVersion(version);
    if (!major) continue;
    out.push({ path: exe, version, major, managed: path.resolve(exe).toLowerCase().startsWith(managedRoot) });
  }
  out.sort((a, b) => b.major - a.major || a.path.localeCompare(b.path));
  return out;
}

function requiredJavaForMinecraft(mcVersion) {
  const m = String(mcVersion || '').match(/^1\.(\d+)(?:\.(\d+))?/);
  if (!m) return 21;
  const minor = parseInt(m[1], 10);
  const patch = parseInt(m[2] || '0', 10);
  if (minor <= 16) return 8;
  if (minor <= 19) return 17;
  if (minor === 20) return patch >= 5 ? 21 : 17;
  return 21;
}

async function ensureJava(major, task) {
  const s = store.get();
  if (s.javaPath && fs.existsSync(s.javaPath)) {
    const v = versionFromRelease(s.javaPath) || versionFromExe(s.javaPath);
    return { path: s.javaPath, major: parseJavaVersion(v || '0'), version: v || '?', manual: true };
  }
  const javas = findJavas();
  const exact = javas.find((j) => j.major === major);
  if (exact) return exact;
  const higher = javas.filter((j) => j.major > major).sort((a, b) => a.major - b.major)[0] || null;
  if (!s.autoJava) {
    if (higher) return higher;
    throw new Error(`Java ${major} not found`);
  }
  const targetRoot = ensureDir(path.join(dirs.java(), `jre-${major}`));
  const existing = findJavaExe(targetRoot, 5);
  if (existing) {
    return { path: existing, major, version: versionFromRelease(existing) || String(major), managed: true };
  }
  try {
    return await downloadTemurin(major, targetRoot, task);
  } catch (e) {
    // Download failed (sources unreachable): fall back to the closest newer installed Java
    if (higher) return higher;
    throw e;
  }
}

async function findTemurinPackage(major) {
  // 1. GitHub Releases (adoptium/temurinN-binaries)
  try {
    const rel = await fetchFirst([`https://api.github.com/repos/adoptium/temurin${major}-binaries/releases/latest`], { timeoutMs: 12000, rounds: 1 });
    const re = new RegExp(`^OpenJDK${major}U-jre_x64_windows_hotspot_.*\\.zip$`);
    const asset = (rel.assets || []).find((a) => re.test(a.name));
    if (asset) return { link: asset.browser_download_url, name: asset.name };
  } catch {}
  // 2. Adoptium API
  try {
    const api = `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse`;
    const arr = await fetchFirst([api], { timeoutMs: 12000, rounds: 1 });
    const pkg = arr && arr[0] && arr[0].binary && arr[0].binary.package;
    if (pkg && pkg.link) return { link: pkg.link, name: pkg.name || `temurin-${major}.zip` };
  } catch {}
  // 3. Adoptium direct binary link
  return { link: `https://api.adoptium.net/v3/binary/latest/${major}/ga/windows/x64/jre/hotspot/normal/eclipse`, name: `temurin-${major}.zip` };
}

async function downloadTemurin(major, targetRoot, task) {
  if (task) task.reset('java', `Temurin JRE ${major}`, 0);
  const pkg = await findTemurinPackage(major);
  const zip = path.join(ensureDir(dirs.cache()), pkg.name);
  let first = true;
  await downloadToFile(pkg.link, zip, {
    timeoutMs: 120000,
    onBytes: (d) => {
      if (task) {
        if (first) {
          first = false;
          task.set({ stage: 'java', detail: pkg.name, current: 0, total: 0 });
        }
        task.addBytes(d);
      }
    },
  });
  if (task) task.reset('java-extract', pkg.name, 0);
  const zipObj = new AdmZip(zip);
  zipObj.extractAllTo(targetRoot, true);
  const found = findJavaExe(targetRoot, 5);
  if (!found) throw new Error('Java extraction failed');
  return { path: found, major, version: versionFromRelease(found) || String(major), managed: true };
}

module.exports = { findJavas, ensureJava, requiredJavaForMinecraft, parseJavaVersion, findJavaExe };
