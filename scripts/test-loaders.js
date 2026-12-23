// Integration test for loader mirrors: lists versions and installs Fabric/Forge/NeoForge.
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-loaders-'));
app.setPath('userData', base);
app.setName('CBLauncher');

const store = require('../src/main/store');
const mojang = require('../src/main/mojang');
const { downloadToFile } = require('../src/main/http');

function fakeTask(label) {
  return {
    reset(stage, detail) {
      console.log(`   [${label}] stage=${stage} ${detail || ''}`.trim());
    },
    set() {},
    addBytes() {},
  };
}

async function ensureVanillaCore(gameDir, versionId) {
  // version json + client jar + libraries only (assets are skipped for test speed)
  const vjson = await mojang.getVersionJsonRemote(versionId);
  const vdir = path.join(gameDir, 'versions', versionId);
  fs.mkdirSync(vdir, { recursive: true });
  fs.writeFileSync(path.join(vdir, `${versionId}.json`), JSON.stringify(vjson));
  const c = vjson.downloads.client;
  await downloadToFile(c.url, path.join(vdir, `${versionId}.jar`), { size: c.size, sha1: c.sha1 });
  await mojang.ensureLibraries(gameDir, vjson.libraries || [], fakeTask('vanilla-libs'), path.join(vdir, 'natives'));
}

const only = process.env.CB_TEST_ONLY || '';

app.whenReady().then(async () => {
  try {
    store.init();
    console.log('userData', base);

    const fl = await mojang.listLoaderVersions('1.21.1', 'fabric');
    console.log('T1 fabric list:', fl.length, 'first:', fl.slice(0, 3).map((v) => v.version + (v.tag ? '(' + v.tag + ')' : '')).join(', '));
    const fo = await mojang.listLoaderVersions('1.20.1', 'forge');
    console.log('T2 forge list:', fo.length, 'has 47.2.0:', fo.some((v) => v.version === '47.2.0'), 'top:', fo.slice(0, 4).map((v) => v.version).join(', '));
    const nf = await mojang.listLoaderVersions('1.21.1', 'neoforge');
    console.log('T3 neoforge list:', nf.length, 'top:', nf.slice(0, 4).map((v) => v.version).join(', '));

    if (!only || only === 'fabric') {
      console.log('T4 fabric install (1.21.1 / ' + fl[0].version + ')...');
      const gF = path.join(base, 'inst-fabric');
      const r4 = await mojang.installLoader(gF, '1.21.1', 'fabric', fl[0].version, fakeTask('fabric'));
      const prof4 = mojang.readVersionJson(gF, r4.versionId);
      console.log(
        'T4 result: profile',
        r4.versionId,
        'libs:',
        prof4 && prof4.libraries.length,
        'loaderJar:',
        fs.existsSync(path.join(gF, 'libraries', 'net', 'fabricmc', 'fabric-loader', fl[0].version, `fabric-loader-${fl[0].version}.jar`))
      );
    }

    if (!only || only === 'forge') {
      console.log('T5 forge install (1.20.1 / 47.2.0)...');
      const gG = path.join(base, 'inst-forge');
      await ensureVanillaCore(gG, '1.20.1');
      console.log('   vanilla core ready');
      const r5 = await mojang.installLoader(gG, '1.20.1', 'forge', '47.2.0', fakeTask('forge'));
      const prof5 = mojang.readVersionJson(gG, r5.versionId);
      console.log('T5 result: profile', r5.versionId, 'mainClass:', prof5 && prof5.mainClass, 'libs:', prof5 && (prof5.libraries || []).length);
    }

    if (!only || only === 'neoforge') {
      console.log('T6 neoforge install (1.21.1 / ' + nf[0].version + ')...');
      const gN = path.join(base, 'inst-neoforge');
      await ensureVanillaCore(gN, '1.21.1');
      console.log('   vanilla core ready');
      const r6 = await mojang.installLoader(gN, '1.21.1', 'neoforge', nf[0].version, fakeTask('neoforge'));
      const prof6 = mojang.readVersionJson(gN, r6.versionId);
      console.log('T6 result: profile', r6.versionId, 'mainClass:', prof6 && prof6.mainClass, 'libs:', prof6 && (prof6.libraries || []).length);
    }

    console.log('ALL_TESTS_DONE');
  } catch (e) {
    console.log('TEST_ERROR', (e && e.stack) || e);
  }
  console.log('KEEP_DIR ' + base);
  app.exit(0);
});
