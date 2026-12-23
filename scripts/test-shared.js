const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-shared-test-'));
app.setPath('userData', base);
app.setName('CBLauncher');

const store = require('../src/main/store');
const instances = require('../src/main/instances');
const shared = require('../src/main/shared');

const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1; };

app.whenReady().then(() => {
  try {
    store.init();
    const A = instances.createInstance({ name: 'A', mcVersion: '1.21.1' });
    const B = instances.createInstance({ name: 'B', mcVersion: '1.21.1' });
    const gA = instances.getGameDir(A.id), gB = instances.getGameDir(B.id);

    // 1. prepare A -> saves becomes junction
    shared.prepareForLaunch(gA);
    ok(fs.lstatSync(path.join(gA, 'saves')).isSymbolicLink(), 'A/saves is a junction');

    // 2. world + options in A
    fs.mkdirSync(path.join(gA, 'saves', 'World1'), { recursive: true });
    fs.writeFileSync(path.join(gA, 'saves', 'World1', 'level.dat'), 'w1');
    fs.writeFileSync(path.join(gA, 'options.txt'), 'lang:ru_RU\nfov:0.0\n');
    shared.syncOptionsAfterExit(gA);

    // 3. prepare B -> sees World1 and options
    shared.prepareForLaunch(gB);
    ok(fs.existsSync(path.join(gB, 'saves', 'World1', 'level.dat')), 'B sees World1 through shared saves');
    ok(fs.readFileSync(path.join(gB, 'options.txt'), 'utf8').includes('fov:0.0'), 'B got options from shared');

    // 4. change options in B, exit -> A updated
    fs.writeFileSync(path.join(gB, 'options.txt'), 'lang:en_US\nfov:1.0\n');
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(path.join(gB, 'options.txt'), future, future);
    shared.syncOptionsAfterExit(gB);
    ok(fs.readFileSync(path.join(gA, 'options.txt'), 'utf8').includes('fov:1.0'), 'A options updated after B exit');

    // 5. world from B visible in A immediately
    fs.mkdirSync(path.join(gB, 'saves', 'World2'), { recursive: true });
    fs.writeFileSync(path.join(gB, 'saves', 'World2', 'level.dat'), 'w2');
    ok(fs.existsSync(path.join(gA, 'saves', 'World2', 'level.dat')), 'A sees World2 created in B');

    // 6. legacy instance C with own saves folder -> merged into shared
    const C = instances.createInstance({ name: 'C', mcVersion: '1.21.1' });
    const gC = instances.getGameDir(C.id);
    fs.mkdirSync(path.join(gC, 'saves', 'OldWorld'), { recursive: true });
    fs.writeFileSync(path.join(gC, 'saves', 'OldWorld', 'level.dat'), 'old');
    fs.writeFileSync(path.join(gC, 'options.txt'), 'lang:de_DE\nold:1\n');
    shared.prepareForLaunch(gC);
    ok(fs.lstatSync(path.join(gC, 'saves')).isSymbolicLink(), 'C/saves converted to junction');
    ok(fs.existsSync(path.join(shared.sharedRoot(), 'saves', 'OldWorld', 'level.dat')), 'OldWorld migrated to shared');
    ok(fs.existsSync(path.join(gB, 'saves', 'OldWorld', 'level.dat')), 'B sees migrated OldWorld');

    // 7. delete instance A -> shared worlds survive, B link still works
    instances.removeInstance(A.id);
    ok(fs.existsSync(path.join(shared.sharedRoot(), 'saves', 'World1', 'level.dat')), 'World1 survives instance A deletion');
    ok(fs.existsSync(path.join(gB, 'saves', 'World1', 'level.dat')), 'B still sees World1 after A removal');

    // 8. settings-off isolation: nothing should be linked
    store.set({ isolation: false });
    const gShared = instances.getGameDir(B.id);
    shared.prepareForLaunch(gShared);
    ok(!fs.existsSync(path.join(gShared, 'saves')), 'no junction created in shared-folder mode');
  } catch (e) {
    console.log('ERROR', e && e.stack || e);
    process.exitCode = 1;
  }
  try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
  app.exit(process.exitCode || 0);
});
