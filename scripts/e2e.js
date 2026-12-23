// End-to-end test: installs a vanilla version and launches it with the real main-process pipeline.
// Run: electron scripts/e2e.js   (env: CB_E2E_DATA, CB_E2E_MC, CB_E2E_WAIT)
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
app.setPath('userData', process.env.CB_E2E_DATA || path.join(root, '.e2e-data'));
app.setName('CBLauncher');

const store = require('../src/main/store');
const auth = require('../src/main/auth');
const instances = require('../src/main/instances');
const launch = require('../src/main/launch');
const mojang = require('../src/main/mojang');
const servers = require('../src/main/servers');
const java = require('../src/main/java');

const log = (...a) => console.log('[e2e]', ...a);

app.whenReady().then(async () => {
  try {
    store.init();
    auth.init();
    log('userData', app.getPath('userData'));
    const acc = auth.addOffline('TestPlayer');
    log('account', acc.username, acc.type);
    const mc = process.env.CB_E2E_MC || '1.21.11';
    let inst = instances.listInstances().find((i) => i.name === 'E2E Vanilla');
    if (!inst) inst = instances.createInstance({ name: 'E2E Vanilla', mcVersion: mc, loader: 'vanilla' });
    store.set({ activeInstanceId: inst.id });
    log('instance', inst.id, inst.mcVersion);

    const javas = java.findJavas();
    log('javas', javas.map((j) => j.major + '@' + j.path).join(' | '));
    const vers = await mojang.listVersions(false);
    log('versions listed', vers.versions.length, 'latest', vers.latest && vers.latest.release);
    const ping = await servers.ping('mc.hypixel.net', 4000);
    log('ping hypixel', JSON.stringify(ping).slice(0, 220));

    log('launching (includes download/install)...');
    const t0 = Date.now();
    await launch.launch(inst.id, 'e2e-launch');
    log('spawned, pid', launch.status().pid);
    const maxWait = Number(process.env.CB_E2E_WAIT || 150000);
    const start = Date.now();
    while (launch.status().running && Date.now() - start < maxWait) await new Promise((r) => setTimeout(r, 1000));
    await new Promise((r) => setTimeout(r, 2000));
    log('launch finished after', ((Date.now() - t0) / 1000).toFixed(0) + 's', 'still running:', launch.status().running);
    if (launch.status().running) {
      launch.stop();
      log('stopped by e2e');
      await new Promise((r) => setTimeout(r, 2000));
    }
    const gameDir = instances.getGameDir(inst.id);
    const crashDir = path.join(gameDir, 'crash-reports');
    if (fs.existsSync(crashDir)) {
      for (const f of fs.readdirSync(crashDir)) {
        log('CRASH REPORT', f);
        log(fs.readFileSync(path.join(crashDir, f), 'utf8').slice(0, 700));
      }
    }
    const latest = path.join(gameDir, 'logs', 'latest.log');
    if (fs.existsSync(latest)) {
      const txt = fs.readFileSync(latest, 'utf8');
      log('latest.log tail:\n' + txt.split(/\r?\n/).slice(-22).join('\n'));
    } else log('no latest.log');
    const llog = path.join(gameDir, 'logs', 'cblauncher-last-launch.log');
    if (fs.existsSync(llog)) log('launcher log head:\n' + fs.readFileSync(llog, 'utf8').split(/\r?\n/).slice(0, 3).join('\n').slice(0, 700));
    log('E2E_DONE');
  } catch (e) {
    log('E2E_ERROR', (e && e.stack) || e);
  }
  app.exit(0);
});
