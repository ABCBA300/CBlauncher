// In-game test: installs Fabric 1.21.1, launches the game and checks that CB Enhancements (cbfeatures) loads.
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const reuse = process.env.CB_MODTEST_REUSE || '';
const base = reuse || fs.mkdtempSync(path.join(os.tmpdir(), 'cb-modingame-'));
app.setPath('userData', base);
app.setName('CBLauncher');

const store = require('../src/main/store');
const auth = require('../src/main/auth');
const instances = require('../src/main/instances');
const launch = require('../src/main/launch');

const log = (...a) => console.log('[modtest]', ...a);

app.whenReady().then(async () => {
  try {
    store.init();
    auth.init();
    store.set({ fpsOverlay: false, discordRpc: false, autoBackup: false, cbModEnabled: true, cbZoomFactor: 3, cbZoomKey: 'C', cbFarDistance: 24, isolation: true });
    auth.addOffline('ModTester');
    const inst = (reuse && instances.listInstances()[0]) || instances.createInstance({ name: 'ModTest', mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9' });
    store.set({ activeInstanceId: inst.id });
    log('instance', inst.id, '- installing & launching (may take several minutes on first run)...');
    const t0 = Date.now();
    await launch.launch(inst.id, 'modtest');
    log('spawned after', Math.round((Date.now() - t0) / 1000) + 's');
    const gameDir = instances.getGameDir(inst.id);
    const ll = path.join(gameDir, 'logs', 'cblauncher-last-launch.log');
    const deadline = Date.now() + 150000;
    let ready = 0;
    while (Date.now() < deadline && launch.status().running) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const txt = fs.readFileSync(ll, 'utf8');
        const a = txt.includes('[cbfeatures] active');
        const b = txt.includes('Sound engine started');
        if (a && b) ready++;
        if (ready >= 2) break;
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 3000));
    log('stopping game...');
    if (launch.status().running) launch.stop();
    await new Promise((r) => setTimeout(r, 2500));
    const logFile = fs.existsSync(ll) ? fs.readFileSync(ll, 'utf8') : '';
    const cf = logFile.split(/\r?\n/).filter((l) => /\[cbfeatures\]|cbfeatures|Mixin|mixin/i.test(l));
    log('cbfeatures/mixin lines (' + cf.length + '):');
    for (const l of cf.slice(-25)) log('  ' + l.slice(0, 230));
    const latest = path.join(gameDir, 'logs', 'latest.log');
    if (fs.existsSync(latest)) {
      const lt = fs.readFileSync(latest, 'utf8').split(/\r?\n/);
      log('latest.log tail:');
      for (const l of lt.slice(-5)) log('  ' + l.slice(0, 180));
    }
    const cfg = path.join(gameDir, 'config', 'cbfeatures.json');
    log('config written:', fs.existsSync(cfg), fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8').replace(/\s+/g, ' ') : '');
    log('mod jar in mods:', fs.existsSync(path.join(gameDir, 'mods', 'cbfeatures.jar')));
    log('MODTEST_DONE', 'dir=' + gameDir);
  } catch (e) {
    log('MODTEST_ERROR', (e && e.stack) || e);
  }
  app.exit(0);
});
