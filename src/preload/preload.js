const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

const EVENTS = ['task:progress', 'task:done', 'task:error', 'game:state', 'auth:changed', 'update:status'];

const api = {
  app: {
    info: invoke('app:info'),
    openExternal: invoke('app:openExternal'),
    openDataFolder: invoke('app:openDataFolder'),
    wallpaper: invoke('app:wallpaper'),
    pickWallpaper: invoke('app:pickWallpaper'),
    clearWallpaper: invoke('app:clearWallpaper'),
  },
  window: {
    minimize: invoke('window:minimize'),
    maximize: invoke('window:maximize'),
    close: invoke('window:close'),
    hide: invoke('window:hide'),
  },
  backups: {
    list: invoke('backups:list'),
    create: invoke('backups:create'),
    restore: invoke('backups:restore'),
    remove: invoke('backups:delete'),
  },
  settings: {
    set: invoke('settings:set'),
  },
  i18n: {
    get: invoke('i18n:get'),
  },
  accounts: {
    list: invoke('accounts:list'),
    addOffline: invoke('accounts:addOffline'),
    elybyLogin: invoke('accounts:elybyLogin'),
    msStart: invoke('accounts:msStart'),
    msPoll: invoke('accounts:msPoll'),
    setActive: invoke('accounts:setActive'),
    remove: invoke('accounts:remove'),
  },
  instances: {
    list: invoke('instances:list'),
    create: invoke('instances:create'),
    remove: invoke('instances:remove'),
    rename: invoke('instances:rename'),
    export: invoke('instances:export'),
    import: invoke('instances:import'),
    openFolder: invoke('instances:openFolder'),
  },
  mc: {
    versions: invoke('mc:versions'),
    loaderVersions: invoke('mc:loaderVersions'),
    install: invoke('mc:install'),
  },
  game: {
    launch: invoke('game:launch'),
    stop: invoke('game:stop'),
    status: invoke('game:status'),
  },
  mods: {
    search: invoke('mods:search'),
    install: invoke('mods:install'),
    installed: invoke('mods:installed'),
    registry: invoke('mods:registry'),
    updateAll: invoke('mods:updateAll'),
    remove: invoke('mods:remove'),
    openFolder: invoke('mods:openFolder'),
    importMrpack: invoke('mods:importMrpack'),
  },
  servers: {
    ping: invoke('servers:ping'),
  },
  logs: {
    latest: invoke('logs:latest'),
    crashes: invoke('logs:crashes'),
    readCrash: invoke('logs:readCrash'),
    openFolder: invoke('logs:openFolder'),
  },
  java: {
    list: invoke('java:list'),
    browse: invoke('java:browse'),
    ensure: invoke('java:ensure'),
  },
  skins: {
    get: invoke('skins:get'),
    pickLocal: invoke('skins:pickLocal'),
    clearLocal: invoke('skins:clearLocal'),
    uploadMojang: invoke('skins:uploadMojang'),
    openElyby: invoke('skins:openElyby'),
  },
  updater: {
    state: invoke('updater:state'),
    check: invoke('updater:check'),
    download: invoke('updater:download'),
    install: invoke('updater:install'),
  },
  on: (channel, cb) => {
    if (!EVENTS.includes(channel)) return () => {};
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
};

contextBridge.exposeInMainWorld('api', api);
