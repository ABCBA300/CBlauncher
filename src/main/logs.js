const fs = require('fs');
const path = require('path');
const { shell } = require('electron');
const { ensureDir } = require('./paths');
const instances = require('./instances');

function logsDir(instanceId) {
  const gameDir = instances.getGameDir(instanceId);
  return ensureDir(path.join(gameDir, 'logs'));
}

function latest(instanceId, lines = 400) {
  const file = path.join(logsDir(instanceId), 'latest.log');
  if (!fs.existsSync(file)) return '';
  try {
    const text = fs.readFileSync(file, 'utf8');
    const all = text.split(/\r?\n/);
    return all.slice(-Math.max(1, lines)).join('\n');
  } catch {
    return '';
  }
}

function crashes(instanceId) {
  const dir = path.join(instances.getGameDir(instanceId), 'crash-reports');
  let ents = [];
  try {
    ents = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return ents
    .map((name) => {
      try {
        const st = fs.statSync(path.join(dir, name));
        return { name, size: st.size, time: st.mtimeMs };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.time - a.time);
}

function readCrash(instanceId, name) {
  const safe = path.basename(String(name || ''));
  const file = path.join(instances.getGameDir(instanceId), 'crash-reports', safe);
  if (!fs.existsSync(file)) throw new Error('Crash report not found');
  const text = fs.readFileSync(file, 'utf8');
  return text.length > 200000 ? text.slice(0, 200000) + '\n...' : text;
}

function openFolder(instanceId) {
  return shell.openPath(logsDir(instanceId));
}

module.exports = { latest, crashes, readCrash, openFolder };
