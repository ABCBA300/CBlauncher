// Shared game state across instances: worlds (saves) and game settings (options.txt).
// With instance isolation enabled, each instance's "saves" is a directory junction
// to a single shared folder, and options.txt is synced by modification time.
const fs = require('fs');
const path = require('path');
const { dirs, ensureDir } = require('./paths');
const store = require('./store');

function sharedRoot() {
  return ensureDir(path.join(dirs.root(), 'shared-game'));
}

function sharedSaves() {
  return ensureDir(path.join(sharedRoot(), 'saves'));
}

function sharedOptions() {
  return path.join(sharedRoot(), 'options.txt');
}

function isLink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function samePath(a, b) {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

// Move everything from a plain instance "saves" folder into the shared folder.
function mergeSavesIntoShared(gameDir) {
  const saves = path.join(gameDir, 'saves');
  if (!fs.existsSync(saves) || isLink(saves)) return;
  const target = sharedSaves();
  let ents = [];
  try {
    ents = fs.readdirSync(saves, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of ents) {
    const src = path.join(saves, ent.name);
    const dest = path.join(target, ent.name);
    try {
      if (!fs.existsSync(dest)) {
        try {
          fs.renameSync(src, dest);
        } catch {
          fs.cpSync(src, dest, { recursive: true });
          fs.rmSync(src, { recursive: true, force: true });
        }
      } else {
        const stSrc = fs.statSync(src);
        const stDest = fs.statSync(dest);
        if (stSrc.mtimeMs > stDest.mtimeMs) {
          fs.rmSync(dest, { recursive: true, force: true });
          fs.renameSync(src, dest);
        }
      }
    } catch {}
  }
  try {
    fs.rmSync(saves, { recursive: true, force: true });
  } catch {}
}

function ensureSavesLink(gameDir) {
  mergeSavesIntoShared(gameDir);
  const saves = path.join(gameDir, 'saves');
  const target = sharedSaves();
  if (isLink(saves)) {
    let ok = false;
    try {
      ok = fs.statSync(saves).isDirectory();
    } catch {}
    if (ok) return;
    try {
      fs.unlinkSync(saves);
    } catch {}
  }
  if (fs.existsSync(saves)) return;
  try {
    fs.symlinkSync(target, saves, 'junction');
  } catch {}
}

function copyFileSafe(src, dest) {
  try {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  } catch {}
}

function fanOutOptions(sharedFile, exceptGameDir) {
  if (store.get().isolation === false) return;
  let instances;
  try {
    instances = require('./instances');
  } catch {
    return;
  }
  let list = [];
  try {
    list = instances.listInstances();
  } catch {
    return;
  }
  for (const meta of list) {
    let gd;
    try {
      gd = instances.getGameDir(meta.id);
    } catch {
      continue;
    }
    if (samePath(gd, exceptGameDir)) continue;
    copyFileSafe(sharedFile, path.join(gd, 'options.txt'));
  }
}

function syncOptionsBeforeLaunch(gameDir) {
  const inst = path.join(gameDir, 'options.txt');
  const shared = sharedOptions();
  const eI = fs.existsSync(inst);
  const eS = fs.existsSync(shared);
  if (!eI && !eS) return;
  if (eS && !eI) {
    copyFileSafe(shared, inst);
    return;
  }
  if (eI && !eS) {
    copyFileSafe(inst, shared);
    fanOutOptions(shared, gameDir);
    return;
  }
  const mi = fs.statSync(inst).mtimeMs;
  const ms = fs.statSync(shared).mtimeMs;
  if (mi > ms + 500) {
    copyFileSafe(inst, shared);
    fanOutOptions(shared, gameDir);
  } else if (ms > mi + 500) {
    copyFileSafe(shared, inst);
  }
}

function syncOptionsAfterExit(gameDir) {
  if (store.get().isolation === false) return;
  const inst = path.join(gameDir, 'options.txt');
  const shared = sharedOptions();
  try {
    if (!fs.existsSync(inst)) return;
    const mi = fs.statSync(inst).mtimeMs;
    const ms = fs.existsSync(shared) ? fs.statSync(shared).mtimeMs : 0;
    if (mi >= ms) {
      fs.mkdirSync(path.dirname(shared), { recursive: true });
      fs.copyFileSync(inst, shared);
      fanOutOptions(shared, gameDir);
    }
  } catch {}
}

function prepareForLaunch(gameDir) {
  if (store.get().isolation === false) return;
  try {
    ensureSavesLink(gameDir);
  } catch {}
  try {
    syncOptionsBeforeLaunch(gameDir);
  } catch {}
}

module.exports = { prepareForLaunch, syncOptionsAfterExit, ensureSavesLink, sharedRoot };
