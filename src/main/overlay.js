// Transparent always-on-top FPS overlay shown while the game is running.
// The overlay is draggable (native drag region) and remembers its position.
const { BrowserWindow, screen, session, desktopCapturer } = require('electron');
const path = require('path');
const store = require('./store');

let win = null;
let saveTimer = null;

const W = 238;
const H = 76;

function registerHandler() {
  try {
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 1, height: 1 } });
        const gameWin = sources.find((s) => /minecraft|javaw|java/i.test(s.name || ''));
        const src = gameWin || sources.find((s) => String(s.id).startsWith('screen:')) || sources[0];
        if (src) callback({ video: src });
        else callback({});
      } catch {
        callback({});
      }
    });
  } catch {}
}

function savePos() {
  if (!win || win.isDestroyed()) return;
  try {
    const [x, y] = win.getPosition();
    const wa = screen.getPrimaryDisplay().workArea;
    store.set({ overlayPos: { x: Math.round(x - wa.x), y: Math.round(y - wa.y) } });
  } catch {}
}

function show(info) {
  hide();
  try {
    const wa = screen.getPrimaryDisplay().workArea;
    let x = wa.x + wa.width - W - 16;
    let y = wa.y + 16;
    const pos = store.get().overlayPos;
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      x = Math.min(Math.max(wa.x, wa.x + pos.x), wa.x + wa.width - W);
      y = Math.min(Math.max(wa.y, wa.y + pos.y), wa.y + wa.height - H);
    }
    win = new BrowserWindow({
      width: W,
      height: H,
      x: Math.round(x),
      y: Math.round(y),
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      webPreferences: { backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    try {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } catch {}
    win.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'), { query: { name: String((info && info.name) || 'Minecraft'), ver: String((info && info.version) || '') } });
    win.once('ready-to-show', () => {
      try {
        win.showInactive();
      } catch {
        try {
          win.show();
        } catch {}
      }
    });
    win.on('move', () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(savePos, 400);
    });
    win.on('moved', savePos);
    win.on('closed', () => {
      clearTimeout(saveTimer);
      win = null;
    });
  } catch {
    win = null;
  }
}

function hide() {
  if (win) {
    clearTimeout(saveTimer);
    try {
      win.destroy();
    } catch {}
    win = null;
  }
}

module.exports = { registerHandler, show, hide };
