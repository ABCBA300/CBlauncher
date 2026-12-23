const fs = require('fs');
const path = require('path');
const { dialog, shell } = require('electron');
const { dirs, ensureDir } = require('./paths');
const { fetchJson } = require('./http');
const auth = require('./auth');

function toDataUrl(buf) {
  return 'data:image/png;base64,' + buf.toString('base64');
}

function isValidSkinPng(buf) {
  if (!buf || buf.length < 64 || buf[0] !== 0x89 || buf[1] !== 0x50) return null;
  if (buf.length > 24) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w === 64 && (h === 64 || h === 32)) return { w, h };
  }
  return null;
}

async function downloadBuffer(url, timeoutMs = 7000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'CBlauncher/1.0.0' } });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

async function getSkin(accountId) {
  const acc = auth.getAccount(accountId || auth.getActiveId());
  if (!acc) return { source: 'default', model: 'classic' };
  // 1. local override
  if (acc.skinFile && fs.existsSync(acc.skinFile)) {
    try {
      const buf = fs.readFileSync(acc.skinFile);
      if (isValidSkinPng(buf)) return { dataUrl: toDataUrl(buf), model: acc.skinModel || 'classic', source: 'local', username: acc.username };
    } catch {}
  }
  // 2. official Mojang skin (Microsoft accounts)
  if (acc.type === 'microsoft' && acc.skinUrl) {
    try {
      const cacheFile = path.join(ensureDir(dirs.skins()), `ms-${acc.uuid}.png`);
      let buf = null;
      if (fs.existsSync(cacheFile) && Date.now() - fs.statSync(cacheFile).mtimeMs < 3600 * 1000) {
        buf = fs.readFileSync(cacheFile);
      } else {
        buf = await downloadBuffer(acc.skinUrl);
        if (buf) fs.writeFileSync(cacheFile, buf);
      }
      if (buf && isValidSkinPng(buf)) return { dataUrl: toDataUrl(buf), model: acc.skinModel || 'classic', source: 'mojang', username: acc.username };
    } catch {}
  }
  // 3. Ely.by skin system (also proxies official Mojang skins)
  try {
    const buf = await downloadBuffer(`https://skinsystem.ely.by/skins/${encodeURIComponent(acc.username)}.png`);
    if (buf && isValidSkinPng(buf)) {
      let model = acc.skinModel || 'classic';
      try {
        const tex = await fetchJson(`https://skinsystem.ely.by/textures/${encodeURIComponent(acc.username)}`, { timeout: 10000 });
        if (tex && tex.SKIN && tex.SKIN.metadata && tex.SKIN.metadata.model === 'slim') model = 'slim';
      } catch {}
      return { dataUrl: toDataUrl(buf), model, source: 'elyby', username: acc.username };
    }
  } catch {}
  return { source: 'default', model: acc.skinModel || 'classic', username: acc.username };
}

async function pickLocalSkin(accountId) {
  const acc = auth.getAccount(accountId || auth.getActiveId());
  if (!acc) throw new Error('Select an account first');
  const res = await dialog.showOpenDialog({
    title: 'Choose skin PNG',
    properties: ['openFile'],
    filters: [{ name: 'Minecraft skin', extensions: ['png'] }],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  const buf = fs.readFileSync(res.filePaths[0]);
  if (!isValidSkinPng(buf)) {
    const e = new Error('Skin must be a 64x64 (or legacy 64x32) PNG');
    e.code = 'BAD_SKIN';
    throw e;
  }
  const dir = ensureDir(dirs.skins());
  const name = `${acc.id.replace(/[^a-z0-9]/gi, '_')}.png`;
  const dest = path.join(dir, name);
  fs.writeFileSync(dest, buf);
  auth.setAccountSkinFile(acc.id, dest);
  return getSkin(acc.id);
}

function clearLocalSkin(accountId) {
  const acc = auth.getAccount(accountId || auth.getActiveId());
  if (!acc) return;
  if (acc.skinFile && fs.existsSync(acc.skinFile)) {
    try {
      fs.unlinkSync(acc.skinFile);
    } catch {}
  }
  auth.setAccountSkinFile(acc.id, null);
}

async function uploadToMojang(accountId, model) {
  const acc = auth.getAccount(accountId || auth.getActiveId());
  if (!acc) throw new Error('Select an account first');
  if (acc.type !== 'microsoft') {
    const e = new Error('Uploading skins is available only for Microsoft accounts');
    e.code = 'SKIN_MS_ONLY';
    throw e;
  }
  if (!acc.skinFile || !fs.existsSync(acc.skinFile)) {
    const e = new Error('Choose a local skin file first');
    e.code = 'SKIN_NO_FILE';
    throw e;
  }
  const t = await auth.msEnsure(acc);
  const form = new FormData();
  form.append('variant', model === 'slim' ? 'slim' : 'classic');
  form.append('file', new Blob([fs.readFileSync(acc.skinFile)], { type: 'image/png' }), 'skin.png');
  const res = await fetch('https://api.minecraftservices.com/minecraft/profile/skins', {
    method: 'POST',
    headers: { Authorization: `Bearer ${t.accessToken}` },
    body: form,
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    let text = '';
    try {
      text = await res.text();
    } catch {}
    throw new Error(`Mojang skin upload failed: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  try {
    const profile = await fetch('https://api.minecraftservices.com/minecraft/profile', {
      headers: { Authorization: `Bearer ${t.accessToken}` },
      signal: AbortSignal.timeout(15000),
    }).then((r) => r.json());
    const skin = (profile.skins || []).find((s) => s.state === 'ACTIVE') || (profile.skins || [])[0];
    if (skin) auth.setMsSkin(acc.id, skin.url, skin.variant === 'SLIM' ? 'slim' : 'classic');
  } catch {}
  clearLocalSkin(acc.id);
  return getSkin(acc.id);
}

function openElybyPage() {
  return shell.openExternal('https://ely.by/skins');
}

module.exports = { getSkin, pickLocalSkin, clearLocalSkin, uploadToMojang, openElybyPage, isValidSkinPng };
