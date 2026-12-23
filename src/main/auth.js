const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');
const store = require('./store');
const { send } = require('./events');

const ELY_AUTH = 'https://authserver.ely.by/auth';
const MS_DEVICECODE = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
const MS_TOKEN = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
const MS_SCOPE = 'XboxLive.signin offline_access';

let state = { accounts: [], activeId: null };
let file = null;

function init() {
  file = path.join(app.getPath('userData'), 'accounts.json');
  const loaded = store.loadJson(file, null);
  state = loaded && Array.isArray(loaded.accounts) ? loaded : { accounts: [], activeId: null };
}

function save() {
  store.saveJson(file, state);
  send('auth:changed', publicState());
}

function encrypt(obj) {
  const s = JSON.stringify(obj);
  try {
    if (safeStorage.isEncryptionAvailable()) return { enc: safeStorage.encryptString(s).toString('base64') };
  } catch {}
  return { plain: s };
}

function decrypt(box) {
  try {
    if (!box) return {};
    if (box.enc) return JSON.parse(safeStorage.decryptString(Buffer.from(box.enc, 'base64')));
    if (box.plain) return JSON.parse(box.plain);
  } catch {}
  return {};
}

function publicAccount(a) {
  return { id: a.id, type: a.type, username: a.username, uuid: a.uuid, skinModel: a.skinModel || null, hasLocalSkin: !!a.skinFile };
}

function publicState() {
  return { accounts: state.accounts.map(publicAccount), activeId: state.activeId };
}

function listAccounts() {
  return publicState();
}

function getAccount(id) {
  return state.accounts.find((a) => a.id === (id || state.activeId)) || null;
}

function getActiveId() {
  return state.activeId;
}

function offlineUuid(name) {
  const h = crypto.createHash('md5').update('OfflinePlayer:' + name).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function uuidDashed(id) {
  if (!id) return '';
  const s = String(id).replace(/-/g, '');
  if (s.length !== 32) return String(id);
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

function addOffline(name) {
  name = String(name || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
    const e = new Error('Nickname must be 3-16 chars: A-Z, a-z, 0-9, _');
    e.code = 'INVALID_NICKNAME';
    throw e;
  }
  const uuid = offlineUuid(name);
  let acc = state.accounts.find((a) => a.type === 'offline' && a.uuid === uuid);
  if (!acc) {
    acc = { id: 'offline:' + uuid, type: 'offline', username: name, uuid };
    state.accounts.push(acc);
  }
  state.activeId = acc.id;
  save();
  return publicAccount(acc);
}

function setActive(id) {
  if (!state.accounts.find((a) => a.id === id)) throw new Error('Account not found');
  state.activeId = id;
  save();
  return publicState();
}

function remove(id) {
  state.accounts = state.accounts.filter((a) => a.id !== id);
  if (state.activeId === id) state.activeId = state.accounts.length ? state.accounts[0].id : null;
  save();
  return publicState();
}

function setAccountSkinFile(id, skinFile) {
  const acc = getAccount(id);
  if (!acc) return;
  acc.skinFile = skinFile || null;
  save();
}

function setMsSkin(id, skinUrl, skinModel) {
  const acc = getAccount(id);
  if (!acc) return;
  if (skinUrl) acc.skinUrl = skinUrl;
  if (skinModel) acc.skinModel = skinModel;
  save();
}

/* ---------------- Ely.by ---------------- */

async function elyPost(endpoint, body) {
  const res = await fetch(ELY_AUTH + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {}
  if (!res.ok) {
    const err = new Error(json.errorMessage || `Ely.by HTTP ${res.status}`);
    err.code = json.error || 'ELY_ERROR';
    err.status = res.status;
    err.errorMessage = json.errorMessage || '';
    throw err;
  }
  return json;
}

async function elybyLogin(email, password, totp) {
  email = String(email || '').trim();
  password = String(password || '');
  if (!email || !password) {
    const e = new Error('Email and password are required');
    e.code = 'ELY_EMPTY';
    throw e;
  }
  const clientToken = crypto.randomUUID();
  const body = { username: email, password: totp ? `${password}:${totp}` : password, clientToken, requestUser: true };
  let auth;
  try {
    auth = await elyPost('/authenticate', body);
  } catch (e) {
    if (e.status === 401 && /two factor/i.test(e.errorMessage || '')) {
      const err = new Error('Two-factor authentication required');
      err.code = 'ELY_2FA';
      throw err;
    }
    const err = new Error(e.errorMessage || e.message || 'Ely.by login failed');
    err.code = 'ELY_LOGIN_FAILED';
    throw err;
  }
  const p = auth.selectedProfile || (auth.availableProfiles || [])[0];
  if (!p) throw new Error('No profile in Ely.by response');
  const uuid = uuidDashed(p.id);
  let acc = state.accounts.find((a) => a.type === 'elyby' && a.uuid === uuid);
  if (!acc) {
    acc = { id: 'elyby:' + uuid, type: 'elyby', username: p.name, uuid };
    state.accounts.push(acc);
  }
  acc.username = p.name;
  acc.tokens = encrypt({ accessToken: auth.accessToken, clientToken: auth.clientToken || clientToken });
  state.activeId = acc.id;
  save();
  return publicAccount(acc);
}

async function elyEnsure(acc) {
  const t = decrypt(acc.tokens);
  if (t.accessToken) {
    try {
      const res = await fetch(ELY_AUTH + '/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: t.accessToken }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return t;
    } catch {}
    try {
      const r = await elyPost('/refresh', { accessToken: t.accessToken, clientToken: t.clientToken, requestUser: true });
      t.accessToken = r.accessToken;
      t.clientToken = r.clientToken || t.clientToken;
      if (r.selectedProfile && r.selectedProfile.name) acc.username = r.selectedProfile.name;
      acc.tokens = encrypt(t);
      save();
      return t;
    } catch {}
  }
  const e = new Error('Ely.by session expired, please sign in again');
  e.code = 'ELY_RELOGIN';
  throw e;
}

/* ---------------- Microsoft ---------------- */

function msClientId() {
  const id = String(store.get().msClientId || '').trim();
  if (!id) {
    const e = new Error('Microsoft Client ID is not configured');
    e.code = 'MS_NO_CLIENT_ID';
    throw e;
  }
  return id;
}

async function msStartDevice() {
  const client_id = msClientId();
  const res = await fetch(MS_DEVICECODE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id, scope: MS_SCOPE }),
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(json.error_description || json.error || `Microsoft HTTP ${res.status}`);
    e.code = 'MS_DEVICE_FAILED';
    throw e;
  }
  return {
    deviceCode: json.device_code,
    userCode: json.user_code,
    verificationUri: json.verification_uri,
    interval: json.interval || 5,
    expiresIn: json.expires_in || 900,
  };
}

async function msPollDevice(deviceCode) {
  const client_id = msClientId();
  const res = await fetch(MS_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      client_id,
      device_code: deviceCode,
    }),
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (json.error === 'authorization_pending') return { status: 'pending' };
    if (json.error === 'slow_down') return { status: 'slow_down' };
    if (json.error === 'expired_token') return { status: 'expired' };
    if (json.error === 'authorization_declined') return { status: 'declined' };
    const e = new Error(json.error_description || json.error || `Microsoft HTTP ${res.status}`);
    e.code = 'MS_AUTH_FAILED';
    throw e;
  }
  const account = await msCompleteLogin(json.access_token, json.refresh_token);
  return { status: 'done', account };
}

async function msXboxToMinecraft(msAccessToken) {
  const xblRes = await fetch('https://user.auth.xboxlive.com/user/authenticate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${msAccessToken}` },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT',
    }),
    signal: AbortSignal.timeout(20000),
  });
  const xbl = await xblRes.json().catch(() => ({}));
  if (!xblRes.ok || !xbl.Token) throw new Error('Xbox Live authentication failed');
  const xstsRes = await fetch('https://xsts.auth.xboxlive.com/xsts/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT',
    }),
    signal: AbortSignal.timeout(20000),
  });
  const xsts = await xstsRes.json().catch(() => ({}));
  if (!xstsRes.ok || !xsts.Token) {
    const map = {
      2148916233: 'This Microsoft account has no Xbox profile',
      2148916238: 'Child accounts must be added to a Microsoft family',
      2148916235: 'Xbox Live is not available in your region',
    };
    const e = new Error(map[xsts.XErr] || `XSTS authorization failed (${xsts.XErr || xstsRes.status})`);
    e.code = 'MS_XSTS';
    throw e;
  }
  const xui = (xsts.DisplayClaims && xsts.DisplayClaims.xui && xsts.DisplayClaims.xui[0]) || {};
  const mcRes = await fetch('https://api.minecraftservices.com/authentication/login_with_xbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identityToken: `XBL3.0 x=${xui.uhs};${xsts.Token}` }),
    signal: AbortSignal.timeout(20000),
  });
  const mc = await mcRes.json().catch(() => ({}));
  if (!mcRes.ok || !mc.access_token) throw new Error('Minecraft authentication failed');
  return { accessToken: mc.access_token, expiresIn: mc.expires_in || 86400, xuid: xui.xid || '' };
}

async function msProfile(mcAccessToken) {
  const res = await fetch('https://api.minecraftservices.com/minecraft/profile', {
    headers: { Authorization: `Bearer ${mcAccessToken}` },
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 404) {
    const e = new Error('This Microsoft account does not own Minecraft: Java Edition');
    e.code = 'MS_NO_GAME';
    throw e;
  }
  if (!res.ok) throw new Error('Failed to fetch Minecraft profile');
  return res.json();
}

async function msCompleteLogin(msAccessToken, msRefreshToken) {
  const mc = await msXboxToMinecraft(msAccessToken);
  const profile = await msProfile(mc.accessToken);
  const uuid = uuidDashed(profile.id);
  let acc = state.accounts.find((a) => a.type === 'microsoft' && a.uuid === uuid);
  if (!acc) {
    acc = { id: 'microsoft:' + uuid, type: 'microsoft', username: profile.name, uuid };
    state.accounts.push(acc);
  }
  acc.username = profile.name;
  const skins = profile.skins || [];
  const skin = skins.find((s) => s.state === 'ACTIVE') || skins[0];
  if (skin) {
    acc.skinUrl = skin.url;
    acc.skinModel = skin.variant === 'SLIM' ? 'slim' : 'classic';
  }
  acc.tokens = encrypt({
    mcToken: mc.accessToken,
    mcExpiresAt: Date.now() + (mc.expiresIn || 86400) * 1000,
    xuid: mc.xuid,
    msRefreshToken: msRefreshToken || '',
    msClientIdUsed: msClientId(),
  });
  state.activeId = acc.id;
  save();
  return publicAccount(acc);
}

async function msEnsure(acc) {
  const t = decrypt(acc.tokens);
  if (t.mcToken && t.mcExpiresAt && t.mcExpiresAt > Date.now() + 5 * 60 * 1000) {
    return { accessToken: t.mcToken, xuid: t.xuid || '', clientId: t.msClientIdUsed || store.get().msClientId || '' };
  }
  if (!t.msRefreshToken) {
    const e = new Error('Microsoft session expired, please sign in again');
    e.code = 'MS_RELOGIN';
    throw e;
  }
  const client_id = String(store.get().msClientId || t.msClientIdUsed || '').trim();
  if (!client_id) {
    const e = new Error('Microsoft Client ID is not configured');
    e.code = 'MS_NO_CLIENT_ID';
    throw e;
  }
  const res = await fetch(MS_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id, refresh_token: t.msRefreshToken, scope: MS_SCOPE }),
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error('Microsoft refresh failed: ' + (json.error_description || json.error || res.status));
    e.code = 'MS_RELOGIN';
    throw e;
  }
  const mc = await msXboxToMinecraft(json.access_token);
  t.mcToken = mc.accessToken;
  t.mcExpiresAt = Date.now() + (mc.expiresIn || 86400) * 1000;
  t.xuid = mc.xuid || t.xuid || '';
  if (json.refresh_token) t.msRefreshToken = json.refresh_token;
  t.msClientIdUsed = client_id;
  acc.tokens = encrypt(t);
  save();
  return { accessToken: t.mcToken, xuid: t.xuid, clientId: client_id };
}

async function getLaunchAuth() {
  const acc = getAccount(state.activeId);
  if (!acc) {
    const e = new Error('No account selected');
    e.code = 'NO_ACCOUNT';
    throw e;
  }
  if (acc.type === 'offline') {
    return { accountId: acc.id, type: 'offline', name: acc.username, uuid: acc.uuid, accessToken: '0', userType: 'legacy', xuid: '', clientId: '' };
  }
  if (acc.type === 'elyby') {
    const t = await elyEnsure(acc);
    return { accountId: acc.id, type: 'elyby', name: acc.username, uuid: acc.uuid, accessToken: t.accessToken, userType: 'mojang', xuid: '', clientId: '' };
  }
  const t = await msEnsure(acc);
  return { accountId: acc.id, type: 'microsoft', name: acc.username, uuid: acc.uuid, accessToken: t.accessToken, userType: 'msa', xuid: t.xuid, clientId: t.clientId };
}

module.exports = {
  init,
  listAccounts,
  publicState,
  getAccount,
  getActiveId,
  addOffline,
  setActive,
  remove,
  setAccountSkinFile,
  setMsSkin,
  elybyLogin,
  msStartDevice,
  msPollDevice,
  msEnsure,
  getLaunchAuth,
};
