// Minimal Discord Rich Presence client over the local IPC pipe (no external deps).
// Requires a Discord Application ID (free app at discord.com/developers) in settings.discordClientId.
const net = require('net');
const store = require('./store');

let sock = null;
let ready = false;
let pending = [];
let pipeIndex = 0;

function sendFrame(op, obj) {
  if (!sock || sock.destroyed) return;
  try {
    const json = Buffer.from(JSON.stringify(obj), 'utf8');
    const head = Buffer.alloc(8);
    head.writeInt32LE(op, 0);
    head.writeInt32LE(json.length, 4);
    sock.write(Buffer.concat([head, json]));
  } catch {}
}

function cleanup() {
  try {
    if (sock) sock.destroy();
  } catch {}
  sock = null;
  ready = false;
}

function tryConnect(index) {
  if (index > 9) return false;
  try {
    const s = net.connect('\\\\.\\pipe\\discord-ipc-' + index);
    let failed = false;
    s.on('error', () => {
      if (!failed) {
        failed = true;
        if (sock === s) cleanup();
        tryConnect(index + 1);
      }
    });
    s.on('connect', () => {
      sock = s;
      ready = true;
      const id = String(store.get().discordClientId || '').trim();
      sendFrame(0, { v: 1, client_id: id });
      for (const f of pending) sendFrame(f.op, f.obj);
      pending = [];
    });
    s.on('close', () => {
      if (sock === s) cleanup();
    });
    s.on('data', () => {});
    return true;
  } catch {
    return false;
  }
}

function ensure() {
  const id = String(store.get().discordClientId || '').trim();
  if (!id) return false;
  if (sock && !sock.destroyed) return true;
  return tryConnect(pipeIndex);
}

function setActivity(activity) {
  if (!ensure()) return;
  const payload = { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(Date.now()) };
  if (ready) sendFrame(1, payload);
  else pending.push({ op: 1, obj: payload });
}

function setPlaying(inst) {
  setActivity({
    details: String('Playing ' + (inst.name || 'Minecraft')).slice(0, 120),
    state: String('Minecraft ' + (inst.mcVersion || '')).trim().slice(0, 120),
    timestamps: { start: Date.now() },
  });
}

function clear() {
  if (sock && !sock.destroyed) {
    try {
      sendFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null }, nonce: String(Date.now()) });
    } catch {}
    setTimeout(() => cleanup(), 700);
  }
}

module.exports = { setPlaying, clear };
