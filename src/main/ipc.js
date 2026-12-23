const { ipcMain, dialog, shell, app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { dirs, ensureDir } = require('./paths');
const store = require('./store');
const { Task } = require('./events');
const auth = require('./auth');
const java = require('./java');
const mojang = require('./mojang');
const instances = require('./instances');
const launch = require('./launch');
const mods = require('./mods');
const skins = require('./skins');
const servers = require('./servers');
const logs = require('./logs');
const updater = require('./updater');
const shared = require('./shared');
const tray = require('./tray');

function winOf(e) {
  return BrowserWindow.fromWebContents(e.sender) || BrowserWindow.getAllWindows()[0];
}

function registerIpc() {
  /* ---- app / settings ---- */
  ipcMain.handle('app:info', () => {
    const s = store.get();
    return {
      settings: s,
      accounts: auth.publicState(),
      instances: instances.listInstances(),
      running: launch.status(),
      version: app.getVersion(),
      packaged: app.isPackaged,
      locale: app.getLocale(),
      platform: process.platform,
    };
  });

  ipcMain.handle('settings:set', (e, patch) => {
    const clean = {};
    for (const k of Object.keys(patch || {})) {
      if (k in store.DEFAULTS) clean[k] = patch[k];
    }
    const next = store.set(clean);
    if ('language' in clean) {
      try {
        tray.updateMenu();
      } catch {}
    }
    return next;
  });

  ipcMain.handle('i18n:get', (e, lang) => {
    const base = path.join(__dirname, '..', 'renderer', 'locales');
    const safe = String(lang || 'en').replace(/[^A-Za-z\-]/g, '');
    for (const candidate of [safe, 'en']) {
      const f = path.join(base, `${candidate}.json`);
      if (fs.existsSync(f)) {
        try {
          return { lang: candidate, messages: JSON.parse(fs.readFileSync(f, 'utf8')) };
        } catch {}
      }
    }
    return { lang: 'en', messages: {} };
  });

  ipcMain.handle('app:openExternal', (e, url) => {
    if (typeof url === 'string' && /^https:\/\//i.test(url)) return shell.openExternal(url);
    return null;
  });
  ipcMain.handle('app:openDataFolder', () => shell.openPath(ensureDir(dirs.root())));

  ipcMain.handle('app:wallpaper', () => {
    const w = String(store.get().wallpaper || 'preset:nebula');
    if (w.startsWith('preset:')) return { type: 'preset', value: w.slice(7) };
    if (w.startsWith('file:')) {
      const name = path.basename(w.slice(5));
      const f = path.join(dirs.wallpapers(), name);
      if (fs.existsSync(f)) {
        const ext = path.extname(f).toLowerCase();
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
        return { type: 'image', dataUrl: `data:${mime};base64,${fs.readFileSync(f).toString('base64')}` };
      }
    }
    return { type: 'preset', value: 'nebula' };
  });

  ipcMain.handle('app:pickWallpaper', async (e) => {
    const res = await dialog.showOpenDialog(winOf(e), {
      title: 'Choose wallpaper',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const src = res.filePaths[0];
    const st = fs.statSync(src);
    if (st.size > 25 * 1024 * 1024) throw new Error('Image is too large (max 25 MB)');
    const dir = ensureDir(dirs.wallpapers());
    const ext = path.extname(src).toLowerCase() || '.png';
    const name = 'wallpaper' + ext;
    for (const f of fs.readdirSync(dir)) {
      try {
        fs.unlinkSync(path.join(dir, f));
      } catch {}
    }
    fs.copyFileSync(src, path.join(dir, name));
    store.set({ wallpaper: 'file:' + name });
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
    return { type: 'image', dataUrl: `data:${mime};base64,${fs.readFileSync(path.join(dir, name)).toString('base64')}` };
  });

  ipcMain.handle('app:clearWallpaper', () => {
    store.set({ wallpaper: 'preset:nebula' });
    return { type: 'preset', value: 'nebula' };
  });

  /* ---- window ---- */
  ipcMain.handle('window:minimize', (e) => winOf(e) && winOf(e).minimize());
  ipcMain.handle('window:maximize', (e) => {
    const w = winOf(e);
    if (!w) return;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
  });
  ipcMain.handle('window:close', (e) => winOf(e) && winOf(e).close());
  ipcMain.handle('window:hide', (e) => winOf(e) && winOf(e).hide());

  /* ---- accounts ---- */
  ipcMain.handle('accounts:list', () => auth.publicState());
  ipcMain.handle('accounts:addOffline', (e, name) => auth.addOffline(name));
  ipcMain.handle('accounts:elybyLogin', (e, { email, password, totp }) => auth.elybyLogin(email, password, totp));
  ipcMain.handle('accounts:msStart', () => auth.msStartDevice());
  ipcMain.handle('accounts:msPoll', (e, deviceCode) => auth.msPollDevice(deviceCode));
  ipcMain.handle('accounts:setActive', (e, id) => auth.setActive(id));
  ipcMain.handle('accounts:remove', (e, id) => auth.remove(id));

  /* ---- instances ---- */
  ipcMain.handle('instances:list', () => instances.listInstances());
  ipcMain.handle('instances:create', (e, payload) => {
    const meta = instances.createInstance(payload || {});
    if (!store.get().activeInstanceId) store.set({ activeInstanceId: meta.id });
    return meta;
  });
  ipcMain.handle('instances:remove', async (e, id) => {
    instances.removeInstance(id);
    return instances.listInstances();
  });
  ipcMain.handle('instances:rename', (e, { id, name, icon }) => {
    const patch = { name: String(name || '').trim() || 'Instance' };
    if (icon !== undefined) patch.icon = icon;
    return instances.updateInstance(id, patch);
  });
  ipcMain.handle('instances:export', (e, id) => instances.exportInstance(id, winOf(e)));
  ipcMain.handle('instances:import', (e) => instances.importInstance(winOf(e)));
  ipcMain.handle('instances:openFolder', (e, id) => instances.openFolder(id));

  /* ---- minecraft versions / install ---- */
  ipcMain.handle('mc:versions', (e, opts) => mojang.listVersions(!!(opts && opts.snapshots)));
  ipcMain.handle('mc:loaderVersions', (e, { mcVersion, type }) => mojang.listLoaderVersions(mcVersion, type));

  ipcMain.handle('mc:install', async (e, { instanceId, taskId }) => {
    const inst = instances.getInstance(instanceId);
    if (!inst) throw new Error('Instance not found');
    const task = new Task(taskId || 'install-' + instanceId, 'Install ' + inst.name);
    return task.run(async (t) => {
      const gameDir = instances.getGameDir(instanceId);
      await mojang.installVanilla(gameDir, inst.mcVersion, t);
      let versionId;
      if (inst.loader && inst.loader.type !== 'vanilla') {
        const r = await mojang.installLoader(gameDir, inst.mcVersion, inst.loader.type, inst.loader.version, t);
        versionId = r.versionId;
      } else {
        versionId = inst.mcVersion;
      }
      instances.updateInstance(instanceId, { versionId });
      return instances.getInstance(instanceId);
    });
  });

  /* ---- game launch ---- */
  ipcMain.handle('game:launch', (e, { instanceId, taskId, server }) => launch.launch(instanceId, taskId, { server }));
  ipcMain.handle('game:stop', () => launch.stop());
  ipcMain.handle('game:status', () => launch.status());

  /* ---- mods ---- */
  ipcMain.handle('mods:search', async (e, opts) => {
    const source = opts && opts.source === 'curseforge' ? 'curseforge' : 'modrinth';
    if (source === 'modrinth') return mods.modrinthSearch(opts);
    return mods.curseforgeSearch(opts);
  });
  ipcMain.handle('mods:install', async (e, { source, id, instanceId, taskId, projectType, title }) => {
    const inst = instances.getInstance(instanceId);
    if (!inst) throw new Error('Instance not found');
    const task = new Task(taskId || 'mod-' + instanceId, 'Mod install');
    return task.run((t) =>
      source === 'curseforge'
        ? mods.curseforgeInstall(id, instanceId, t, { title })
        : mods.modrinthInstall(id, instanceId, t, { projectType: projectType || 'mod', title })
    );
  });
  ipcMain.handle('mods:installed', (e, instanceId) => mods.installedMods(instanceId));
  ipcMain.handle('mods:registry', (e, instanceId) => Object.keys(mods.getRegistry(instanceId)));
  ipcMain.handle('mods:updateAll', async (e, { instanceId, taskId }) => {
    const inst = instances.getInstance(instanceId);
    if (!inst) throw new Error('Instance not found');
    const task = new Task(taskId || 'mods-update-' + instanceId, 'Mod updates');
    return task.run((t) => mods.updateAll(instanceId, t));
  });
  ipcMain.handle('mods:remove', (e, { instanceId, fileName }) => {
    mods.removeMod(instanceId, fileName);
    return mods.installedMods(instanceId);
  });
  ipcMain.handle('mods:openFolder', (e, instanceId) => mods.openModsFolder(instanceId));
  ipcMain.handle('mods:importMrpack', async (e, { taskId }) => {
    const task = new Task(taskId || 'mrpack', 'Modpack install');
    return task.run((t) => mods.importMrpackDialog(winOf(e), t));
  });

  /* ---- backups ---- */
  ipcMain.handle('backups:list', () => shared.listBackups());
  ipcMain.handle('backups:create', () => shared.createBackup());
  ipcMain.handle('backups:restore', (e, name) => shared.restoreBackup(name));
  ipcMain.handle('backups:delete', (e, name) => shared.deleteBackup(name));

  /* ---- servers ---- */
  ipcMain.handle('servers:ping', (e, address) => servers.ping(address));

  /* ---- logs ---- */
  ipcMain.handle('logs:latest', (e, { instanceId, lines }) => logs.latest(instanceId, lines || 400));
  ipcMain.handle('logs:crashes', (e, instanceId) => logs.crashes(instanceId));
  ipcMain.handle('logs:readCrash', (e, { instanceId, name }) => logs.readCrash(instanceId, name));
  ipcMain.handle('logs:openFolder', (e, instanceId) => logs.openFolder(instanceId));

  /* ---- java ---- */
  ipcMain.handle('java:list', () => java.findJavas());
  ipcMain.handle('java:browse', async (e) => {
    const res = await dialog.showOpenDialog(winOf(e), {
      title: 'Select java.exe',
      properties: ['openFile'],
      filters: [{ name: 'Java executable', extensions: ['exe'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });
  ipcMain.handle('java:ensure', async (e, { major, taskId }) => {
    const task = new Task(taskId || 'java-' + major, 'Download Java ' + major);
    return task.run((t) => java.ensureJava(Number(major) || 21, t));
  });

  /* ---- skins ---- */
  ipcMain.handle('skins:get', (e, accountId) => skins.getSkin(accountId));
  ipcMain.handle('skins:pickLocal', (e, accountId) => skins.pickLocalSkin(accountId));
  ipcMain.handle('skins:clearLocal', (e, accountId) => {
    skins.clearLocalSkin(accountId);
    return skins.getSkin(accountId);
  });
  ipcMain.handle('skins:uploadMojang', (e, { accountId, model }) => skins.uploadToMojang(accountId, model));
  ipcMain.handle('skins:openElyby', () => skins.openElybyPage());

  /* ---- updater ---- */
  ipcMain.handle('updater:state', () => updater.state());
  ipcMain.handle('updater:check', () => updater.check());
  ipcMain.handle('updater:download', () => updater.download());
  ipcMain.handle('updater:install', () => updater.install());
}

module.exports = { registerIpc };
