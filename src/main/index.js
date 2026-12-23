const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const auth = require('./auth');
const ipc = require('./ipc');
const updater = require('./updater');
const launch = require('./launch');
const tray = require('./tray');
const overlay = require('./overlay');

const args = process.argv.slice(1);

function argValue(name) {
  const p = args.find((a) => a === '--' + name || a.startsWith('--' + name + '='));
  if (!p) return null;
  if (p.includes('=')) return p.slice(p.indexOf('=') + 1);
  return true;
}

const smoke = !!argValue('smoke');
const smokeLogFile = smoke ? path.join(process.cwd(), 'smoke-log.txt') : null;

function smokeLog(...parts) {
  const line = `[${new Date().toISOString().slice(11, 23)}] ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
  try {
    if (smokeLogFile) fs.appendFileSync(smokeLogFile, line);
  } catch {}
  try {
    process.stdout.write(line);
  } catch {}
}

if (smoke) {
  try {
    fs.writeFileSync(smokeLogFile, '');
  } catch {}
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
}

smokeLog('main start, smoke =', smoke);

app.setName('CBLauncher');
if (process.platform === 'win32') app.setAppUserModelId('com.cblauncher.app');
if (smoke && process.env.CB_USER_DATA) app.setPath('userData', process.env.CB_USER_DATA);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock && !smoke) {
  app.quit();
} else {
  let mainWindow = null;

  function smokeHooks(win) {
    smokeLog('smoke hooks attached');
    win.webContents.on('console-message', (e, level, message, line, sourceId) => {
      smokeLog(`renderer:${level}`, message, `(${String(sourceId).split(/[\\/]/).pop()}:${line})`);
    });
    win.webContents.on('preload-error', (e, preloadPath, error) => smokeLog('preload-error', preloadPath, error && error.message));
    win.webContents.on('did-fail-load', (e, code, desc) => smokeLog('did-fail-load', code, desc));
    win.webContents.on('render-process-gone', (e, details) => smokeLog('render-process-gone', details));
    win.webContents.on('did-finish-load', async () => {
      smokeLog('did-finish-load');
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      try {
        await wait(1000);
        const steps = [];
        if (argValue('lang')) steps.push(`window.__ui && window.__ui.setLang(${JSON.stringify(String(argValue('lang')))})`);
        if (argValue('view')) steps.push(`window.__ui && window.__ui.go(${JSON.stringify(String(argValue('view')))})`);
        if (argValue('script')) steps.push(String(argValue('script')));
        for (const code of steps) {
          try {
            const r = await win.webContents.executeJavaScript(code);
            smokeLog('step ok', code.slice(0, 80), r === undefined ? '' : String(r).slice(0, 400));
          } catch (e) {
            smokeLog('step error', code.slice(0, 80), e.message);
          }
        }
        await wait(1600);
        const img = await win.webContents.capturePage();
        const out = argValue('out') || path.join(process.cwd(), 'smoke.png');
        fs.writeFileSync(out, img.toPNG());
        smokeLog('SMOKE_OK', out);
      } catch (e) {
        smokeLog('SMOKE_FAIL', e.message);
      }
      app.exit(0);
    });
    setTimeout(() => {
      smokeLog('SMOKE_TIMEOUT');
      app.exit(1);
    }, 30000);
  }

  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1180,
      height: 760,
      minWidth: 980,
      minHeight: 640,
      frame: false,
      show: false,
      backgroundColor: '#08050f',
      icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    mainWindow.once('ready-to-show', () => {
      mainWindow.show();
    });
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    mainWindow.webContents.on('will-navigate', (e, url) => {
      if (!url.startsWith('file://')) e.preventDefault();
    });
    if (smoke) smokeHooks(mainWindow);
    mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  }

  app.whenReady().then(() => {
    try {
      smokeLog('app ready');
      store.init();
      auth.init();
      smokeLog('stores ready');
      ipc.registerIpc();
      smokeLog('ipc ready');
      updater.setup();
      smokeLog('updater ready');
      Menu.setApplicationMenu(null);
      smokeLog('menu ready');
      overlay.registerHandler();
      createWindow();
      if (!smoke) tray.create(() => mainWindow);
      smokeLog('window created');
    } catch (e) {
      smokeLog('whenReady error', e && e.stack ? e.stack : String(e));
    }
    if (!smoke && app.isPackaged) {
      setTimeout(() => {
        if (store.get().autoUpdate) updater.check();
      }, 4000);
    }
  });

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.on('before-quit', () => {
    try {
      require('./integration').stopped();
    } catch {}
  });

  app.on('window-all-closed', () => {
    try {
      launch.stop();
    } catch {}
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
