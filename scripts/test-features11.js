// Feature tests for 1.1.0: Modrinth via MCIM mirror, registry, CF null-url fallback, backups.
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-feat11-'));
app.setPath('userData', base);
app.setName('CBLauncher');

const store = require('../src/main/store');
const instances = require('../src/main/instances');
const mods = require('../src/main/mods');
const shared = require('../src/main/shared');

let pass = 0;
let fail = 0;
const ok = (cond, msg) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (cond) pass++;
  else fail++;
};
const fakeTask = { reset() {}, set() {}, addBytes() {} };

app.whenReady().then(async () => {
  try {
    store.init();
    // copy the user's CurseForge key into the temp store (not printed)
    try {
      const real = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'CBlauncher', 'settings.json'), 'utf8'));
      if (real.curseforgeKey) store.set({ curseforgeKey: real.curseforgeKey });
    } catch {}

    // 1. Modrinth search via mirror
    const sr = await mods.modrinthSearch({ query: 'sodium', mcVersion: '1.21.1', loader: 'fabric', projectType: 'mod' });
    ok(sr.hits.length > 0, 'modrinth search hits: ' + sr.hits.length + ' first: ' + (sr.hits[0] && sr.hits[0].title));
    const rp = await mods.modrinthSearch({ query: '', mcVersion: '1.21.1', loader: null, projectType: 'resourcepack' });
    ok(Array.isArray(rp.hits), 'modrinth resourcepack search hits: ' + rp.hits.length);

    // 2. install lithium (small mod) into a fresh fabric instance
    const inst = instances.createInstance({ name: 'T', mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9' });
    const before = Date.now();
    let res = null;
    try {
      res = await mods.modrinthInstall('gvQqBUqZ', inst.id, fakeTask, { projectType: 'mod', title: 'Lithium' });
      ok(res && res.installed && res.installed.length >= 1, 'modrinth install lithium: ' + JSON.stringify(res && res.installed));
    } catch (e) {
      ok(false, 'modrinth install lithium failed: ' + e.message);
    }
    const reg = mods.getRegistry(inst.id);
    ok(!!reg['modrinth:gvQqBUqZ'], 'registry has modrinth:gvQqBUqZ');
    const instList = mods.installedMods(inst.id);
    ok(instList.length >= 1 && !!instList[0].title, 'installedMods metadata: ' + JSON.stringify(instList[0] || {}).slice(0, 140));

    // 3. updateAll should be a no-op for a fresh mod
    const up = await mods.updateAll(inst.id, fakeTask);
    ok(up && Array.isArray(up.updated), 'updateAll returned: ' + JSON.stringify(up));

    // 4. CurseForge install of a mod whose API downloadUrl is null (constructed CDN url fallback)
    if (store.get().curseforgeKey) {
      try {
        const r2 = await mods.curseforgeInstall(1751215, inst.id, fakeTask, { title: 'Glintsmith' });
        ok(r2 && r2.installed && r2.installed.length >= 1, 'CF null-url install: ' + JSON.stringify(r2 && r2.installed));
        const reg2 = mods.getRegistry(inst.id);
        ok(!!reg2['curseforge:1751215'], 'registry has curseforge:1751215');
      } catch (e) {
        ok(false, 'CF install failed: ' + e.message);
      }
    } else {
      console.log('SKIP CF test (no key)');
    }

    // 5. Backups
    const savesDir = path.join(shared.sharedRoot(), 'saves', 'TestWorld');
    fs.mkdirSync(savesDir, { recursive: true });
    fs.writeFileSync(path.join(savesDir, 'level.dat'), 'v1');
    const b = shared.createBackup();
    ok(!!b && !!b.name, 'backup created: ' + (b && b.name));
    ok(shared.listBackups().length === 1, 'listBackups = 1');
    fs.writeFileSync(path.join(savesDir, 'level.dat'), 'v2-broken');
    fs.writeFileSync(path.join(savesDir, 'extra.txt'), 'x');
    shared.restoreBackup(b.name);
    const restored = fs.readFileSync(path.join(savesDir, 'level.dat'), 'utf8');
    ok(restored === 'v1', 'restore rolled back level.dat: ' + restored);
    ok(!fs.existsSync(path.join(savesDir, 'extra.txt')), 'restore removed extra file');
    shared.deleteBackup(b.name);
    ok(shared.listBackups().length === 0, 'deleteBackup works');

    console.log('RESULT pass=' + pass + ' fail=' + fail);
  } catch (e) {
    console.log('TEST_ERROR', (e && e.stack) || e);
  }
  try {
    fs.rmSync(base, { recursive: true, force: true });
  } catch {}
  app.exit(fail ? 1 : 0);
});
