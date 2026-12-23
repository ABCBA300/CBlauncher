// CB Enhancements: bundled Fabric mod (own zoom + far-horizon module).
// On launch of a Fabric/Quilt instance it copies the jar into mods/ and writes config/cbfeatures.json.
const fs = require('fs');
const path = require('path');
const store = require('./store');

function bundledJar() {
  // works both in dev (src/main/...) and inside app.asar (readFileSync is asar-aware)
  return path.join(__dirname, 'mod-assets', 'cbfeatures.jar');
}

function applyForLaunch(gameDir, loaderType) {
  const s = store.get();
  const modsDir = path.join(gameDir, 'mods');
  const target = path.join(modsDir, 'cbfeatures.jar');
  const supported = loaderType === 'fabric' || loaderType === 'quilt';
  try {
    if (s.cbModEnabled && supported) {
      fs.mkdirSync(modsDir, { recursive: true });
      fs.writeFileSync(target, fs.readFileSync(bundledJar()));
      const cfgDir = path.join(gameDir, 'config');
      fs.mkdirSync(cfgDir, { recursive: true });
      const cfg = {
        zoomEnabled: true,
        zoomFactor: Math.max(1.25, Math.min(16, Number(s.cbZoomFactor) || 3)),
        zoomKey: String(s.cbZoomKey || 'C').trim() || 'C',
        farEnabled: true,
        farDistance: Math.max(2, Math.min(32, parseInt(s.cbFarDistance, 10) || 24)),
      };
      fs.writeFileSync(path.join(cfgDir, 'cbfeatures.json'), JSON.stringify(cfg, null, 2));
      return true;
    }
    if (fs.existsSync(target)) {
      try {
        fs.unlinkSync(target);
      } catch {}
    }
  } catch (e) {
    console.log('[cbmod] apply failed:', e.message);
  }
  return false;
}

module.exports = { applyForLaunch, bundledJar };
