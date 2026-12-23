const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { dirs, ensureDir } = require('./paths');
const { downloadToFile } = require('./http');
const { send, Task } = require('./events');
const java = require('./java');
const mojang = require('./mojang');
const auth = require('./auth');
const instances = require('./instances');
const shared = require('./shared');

const AUTHlib_VERSION = '1.2.8';
const AUTHlib_URL = `https://github.com/yushijinhun/authlib-injector/releases/download/v${AUTHlib_VERSION}/authlib-injector-${AUTHlib_VERSION}.jar`;

let current = null;

function replaceVars(str, vars) {
  return String(str).replace(/\$\{([^}]+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

function splitArgs(str) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(str || '')))) out.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return out;
}

async function ensureAuthlibInjector() {
  const f = path.join(ensureDir(dirs.agents()), 'authlib-injector.jar');
  if (!fs.existsSync(f) || fs.statSync(f).size < 100000) {
    await downloadToFile(AUTHlib_URL, f, { timeoutMs: 90000 });
  }
  return f;
}

function resolveArgList(list, vars) {
  const flat = [];
  for (const entry of list || []) {
    if (typeof entry === 'string') flat.push(entry);
    else if (entry && entry.value !== undefined) {
      if (entry.rules && !mojang.rulesAllow(entry.rules)) continue;
      const vals = Array.isArray(entry.value) ? entry.value : [entry.value];
      flat.push(...vals);
    }
  }
  return flat.map((a) => replaceVars(a, vars));
}

function findCrash(gameDir, since) {
  const dir = path.join(gameDir, 'crash-reports');
  let ents = [];
  try {
    ents = fs.readdirSync(dir);
  } catch {
    return null;
  }
  let best = null;
  for (const name of ents) {
    try {
      const st = fs.statSync(path.join(dir, name));
      if (st.mtimeMs >= since - 2000 && (!best || st.mtimeMs > best.mtime)) best = { name, mtime: st.mtimeMs };
    } catch {}
  }
  return best ? best.name : null;
}

function sanitizeArgs(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    out.push(args[i]);
    if (args[i] === '--accessToken' || args[i] === '--session') {
      out.push('<hidden>');
      i++;
    }
  }
  return out;
}

function stop() {
  if (!current) return false;
  const pid = current.proc && current.proc.pid;
  try {
    if (process.platform === 'win32' && pid) spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    else current.proc.kill();
  } catch {}
  return true;
}

function status() {
  return current ? { running: true, instanceId: current.instanceId, startedAt: current.startedAt, pid: current.proc.pid } : { running: false };
}

async function launch(instanceId, taskId, opts = {}) {
  if (current) {
    const e = new Error('Game is already running');
    e.code = 'GAME_RUNNING';
    throw e;
  }
  const task = new Task(taskId || 'launch-' + instanceId, 'Launch');
  return task.run(async (t) => {
    const inst = instances.getInstance(instanceId);
    if (!inst) throw new Error('Instance not found');
    const gameDir = instances.getGameDir(instanceId);
    const s = require('./store').get();

    const account = await auth.getLaunchAuth();

    // 1. Vanilla (fast-path: already installed files are skipped)
    await mojang.installVanilla(gameDir, inst.mcVersion, t);

    // 2. Loader
    let profileId = inst.versionId;
    if (inst.loader && inst.loader.type !== 'vanilla') {
      if (!profileId || !mojang.readVersionJson(gameDir, profileId)) {
        const r = await mojang.installLoader(gameDir, inst.mcVersion, inst.loader.type, inst.loader.version, t);
        profileId = r.versionId;
        instances.updateInstance(instanceId, { versionId: profileId });
      }
    } else {
      profileId = inst.mcVersion;
    }

    const profile = mojang.loadFullProfile(gameDir, profileId);
    if (!profile) throw new Error('Version profile is missing: ' + profileId);

    // 3. Java
    const requiredMajor = (profile.javaVersion && profile.javaVersion.majorVersion) || java.requiredJavaForMinecraft(inst.mcVersion);
    t.reset('java', `Java ${requiredMajor}`, 0);
    const javaInfo = await java.ensureJava(requiredMajor, t);

    // 4. Classpath
    const libDir = path.join(gameDir, 'libraries');
    const cp = [];
    for (const lib of profile.libraries || []) {
      if (!mojang.rulesAllow(lib.rules)) continue;
      let rel = null;
      if (lib.downloads && lib.downloads.artifact) rel = lib.downloads.artifact.path || mojang.mavenToPath(lib.name);
      else if (lib.name) rel = mojang.mavenToPath(lib.name);
      if (!rel) continue;
      const p = path.join(libDir, rel);
      if (fs.existsSync(p)) cp.push(p);
    }
    const clientJar = path.join(gameDir, 'versions', profile.jarVersion, `${profile.jarVersion}.jar`);
    if (!fs.existsSync(clientJar)) throw new Error('Client jar is missing: ' + clientJar);
    cp.push(clientJar);
    const cpStr = cp.join(';');

    const nativesDir = ensureDir(path.join(gameDir, 'versions', profileId, 'natives'));
    const assetsRoot = path.join(gameDir, 'assets');
    const assetIndexId = profile.assetIndex ? profile.assetIndex.id : profile.assets || 'legacy';

    const vars = {
      auth_player_name: account.name,
      version_name: profileId,
      game_directory: gameDir,
      assets_root: assetsRoot,
      game_assets: path.join(assetsRoot, 'virtual', assetIndexId),
      assets_index_name: assetIndexId,
      auth_uuid: account.uuid,
      auth_access_token: account.accessToken,
      auth_session: account.accessToken,
      clientid: account.clientId || '',
      auth_xuid: account.xuid || '',
      user_type: account.userType,
      user_properties: '{}',
      version_type: profile.type || 'release',
      natives_directory: nativesDir,
      launcher_name: 'CBlauncher',
      launcher_version: '1.0.0',
      classpath: cpStr,
      classpath_separator: ';',
      library_directory: libDir,
      resolution_width: String(s.width || 854),
      resolution_height: String(s.height || 480),
    };

    const argsObj = profile.arguments || {};
    let jvmArgs;
    if (argsObj.jvm && argsObj.jvm.length) {
      jvmArgs = resolveArgList(argsObj.jvm, vars);
    } else {
      jvmArgs = [`-Djava.library.path=${nativesDir}`, '-cp', cpStr];
    }
    const ram = Math.max(512, parseInt(s.ramMb || 2048, 10));
    jvmArgs.unshift(`-Xmx${ram}M`, `-Xms${Math.min(ram, 512)}M`, '-Dminecraft.launcher.brand=CBlauncher', '-Dminecraft.launcher.version=1.0.0');
    if (s.jvmArgs) jvmArgs.push(...splitArgs(s.jvmArgs));

    if (account.type === 'elyby') {
      t.set({ stage: 'authlib', detail: 'authlib-injector', current: 0, total: 0 });
      const agent = await ensureAuthlibInjector();
      jvmArgs.push(`-javaagent:${agent}=ely.by`);
    }

    let gameArgs;
    if (argsObj.game && argsObj.game.length) {
      gameArgs = resolveArgList(argsObj.game, vars);
    } else {
      gameArgs = String(profile.minecraftArguments || '')
        .split(/\s+/)
        .filter(Boolean)
        .map((a) => replaceVars(a, vars));
    }
    if (opts && opts.server && opts.server.host) {
      gameArgs.push('--server', String(opts.server.host), '--port', String(parseInt(opts.server.port, 10) || 25565));
    }
    if (s.width && s.height && !gameArgs.includes('--width')) {
      gameArgs.push('--width', String(s.width), '--height', String(s.height));
    }

    if (!profile.mainClass) throw new Error('mainClass is missing in version profile');
    const finalArgs = [...jvmArgs, profile.mainClass, ...gameArgs];

    // Shared worlds (saves junction) and game settings (options.txt) across instances
    shared.prepareForLaunch(gameDir);
    // Bundled "CB Enhancements" mod (zoom + far horizon) for Fabric/Quilt instances
    try {
      require('./cbmod').applyForLaunch(gameDir, (inst.loader && inst.loader.type) || 'vanilla');
    } catch {}
    if (s.autoBackup !== false) {
      try {
        const b = shared.createBackup();
        if (b) t.set({ stage: 'backup', detail: b.name, current: 0, total: 0 });
      } catch {}
    }

    // 5. Spawn
    ensureDir(path.join(gameDir, 'logs'));
    const logFile = path.join(gameDir, 'logs', 'cblauncher-last-launch.log');
    fs.writeFileSync(logFile, `[CBlauncher] ${new Date().toISOString()}\n[CBlauncher] java: ${javaInfo.path}\n[CBlauncher] args: ${sanitizeArgs(finalArgs).join(' ')}\n\n`);
    t.set({ stage: 'launching', detail: javaInfo.path, current: 0, total: 0 });

    const startedAt = Date.now();
    const proc = spawn(javaInfo.path, finalArgs, { cwd: gameDir, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const state = { proc, instanceId, startedAt, tail: [], gameDir };
    current = state;
    const out = fs.createWriteStream(logFile, { flags: 'a' });
    const onData = (chunk) => {
      const text = chunk.toString();
      try {
        out.write(text);
      } catch {}
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) state.tail.push(line.slice(0, 400));
      }
      if (state.tail.length > 150) state.tail.splice(0, state.tail.length - 150);
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', (e) => {
      try {
        out.end();
      } catch {}
      try {
        require('./integration').stopped();
      } catch {}
      if (current === state) current = null;
      send('game:state', { state: 'error', instanceId, error: String(e.message || e), code: null });
    });
    proc.on('exit', (code) => {
      try {
        out.end();
      } catch {}
      shared.syncOptionsAfterExit(gameDir);
      try {
        require('./integration').stopped();
      } catch {}
      if (current === state) current = null;
      const crash = code === 0 ? null : findCrash(gameDir, startedAt);
      send('game:state', { state: 'exited', instanceId, code, crash, tail: state.tail.slice(-15) });
    });
    try {
      require('./integration').started(inst);
    } catch {}
    send('game:state', { state: 'running', instanceId, pid: proc.pid, startedAt });
    return { pid: proc.pid };
  });
}

module.exports = { launch, stop, status };
