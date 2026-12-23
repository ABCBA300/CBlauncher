// Transparent always-on-top FPS overlay shown while the game is running.
const { BrowserWindow, screen, session, desktopCapturer } = require('electron');
const path = require('path');

let win = null;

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

function show(info) {
  hide();
  try {
    const { workArea } = screen.getPrimaryDisplay();
    const w = 226;
    const h = 72;
    win = new BrowserWindow({
      width: w,
      height: h,
      x: workArea.x + workArea.width - w - 16,
      y: workArea.y + 16,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      webPreferences: { backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true);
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
    win.on('closed', () => {
      win = null;
    });
  } catch {
    win = null;
  }
}

function hide() {
  if (win) {
    try {
      win.destroy();
    } catch {}
    win = null;
  }
}

module.exports = { registerHandler, show, hide };
