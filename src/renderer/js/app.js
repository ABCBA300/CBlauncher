import { LANGUAGES, LOADERS, WALLPAPERS } from './languages.js';
import { SkinPreview, defaultSkinCanvas } from './skinview.js';

const api = window.api;

/* ================= state ================= */
const S = {
  settings: {},
  accounts: [],
  activeId: null,
  instances: [],
  running: null,
  version: '1.0.0',
  view: 'home',
  lang: 'en',
  messages: {},
  enMessages: {},
  task: null,
  game: { state: 'idle' },
  update: { state: 'idle' },
  wallpaper: { type: 'preset', value: 'nebula' },
  servers: {},
  mods: { instanceId: null, source: 'modrinth', projectType: 'mod', query: '', hits: [], total: 0, loading: false, searched: false, installingId: null, error: null, registry: new Set() },
  instQuery: '',
  instSort: 'date',
  backups: [],
  logs: { instanceId: null, text: '', crashes: [], crashName: null },
  skins: { accountId: null, skin: null },
  logoTimes: [],
  autoDownloaded: false,
  stopping: false,
  modal: null,
  modalResolve: null,
};

let skinPreview = null;
let msPollTimer = null;
let createModalState = null;
const avatarCache = {};
let accState = { kind: 'offline', error: null, busy: false, elyby2fa: false, email: '', password: '', totp: '', nick: '', ms: null };
let cmSearchToken = 0;

/* ================= helpers ================= */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function t(key, vars) {
  let str = S.messages[key];
  if (str == null) str = S.enMessages[key];
  if (str == null) str = key;
  if (vars) {
    for (const k of Object.keys(vars)) str = str.split('{' + k + '}').join(String(vars[k]));
  }
  return str;
}

function errMsg(e) {
  let m = String((e && e.message) || e || '');
  m = m.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
  return m;
}

function toast(text, type = '') {
  if (!text) return;
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + (type === 'err' ? 'err' : type === 'ok' ? 'ok' : '');
  el.textContent = String(text);
  box.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  }, 4200);
  while (box.children.length > 5) box.firstChild.remove();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(String(text));
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = String(text);
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function fmtTime(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  if (sec < 60) return sec + 's';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${s}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function loaderLabel(type) {
  const k = 'loader_' + (type || 'vanilla');
  const s = t(k);
  return s === k ? type : s;
}

function stageLabel(stage) {
  const k = 'home_stage_' + stage;
  const s = t(k);
  return s === k ? stage : s;
}

function activeInstance() {
  return S.instances.find((i) => i.id === S.settings.activeInstanceId) || null;
}

function activeAccount() {
  return S.accounts.find((a) => a.id === S.activeId) || null;
}

/* ---------- accent / streamer / avatars / notifications ---------- */
function applyAccent() {
  document.body.dataset.accent = S.settings.accent || 'violet';
}

function streamerOn() {
  return !!S.settings.streamerMode;
}

function maskName(name) {
  name = String(name || '');
  if (!streamerOn() || !name) return name;
  return name[0] + '•'.repeat(Math.max(3, Math.min(8, name.length - 1)));
}

function maskAddr(addr) {
  addr = String(addr || '');
  if (!streamerOn()) return addr;
  return addr.replace(/[^\s.:]/g, '•');
}

function maskLogText(text) {
  let out = String(text || '');
  const acc = activeAccount();
  if (acc && acc.username && acc.username.length >= 3) out = out.split(acc.username).join(maskName(acc.username));
  for (const srv of S.settings.servers || []) {
    if (srv.address) out = out.split(srv.address).join(maskAddr(srv.address));
  }
  out = out.replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '•••.•••.•••.•••');
  return out;
}

function faceFromCanvas(canvas) {
  const c = document.createElement('canvas');
  c.width = 48;
  c.height = 48;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(canvas, 8, 8, 8, 8, 0, 0, 48, 48);
  g.drawImage(canvas, 40, 8, 8, 8, 0, 0, 48, 48);
  return c.toDataURL('image/png');
}

function faceFromDataUrl(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 64;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = false;
        g.drawImage(img, 0, 0);
        resolve(faceFromCanvas(c));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function avatarHTML(acc, cls = '') {
  const url = acc && avatarCache[acc.id];
  if (url) return `<div class="avatar ${cls}"><img src="${url}" alt="" /></div>`;
  return `<div class="avatar ${cls}">${esc(((acc && acc.username) || '?')[0])}</div>`;
}

async function loadAvatars(force) {
  const targets = S.accounts.filter((a) => force || !(a.id in avatarCache));
  if (!targets.length) return;
  await Promise.all(
    targets.map(async (acc) => {
      let url = null;
      try {
        const skin = await api.skins.get(acc.id);
        if (skin && skin.dataUrl) url = await faceFromDataUrl(skin.dataUrl);
        else url = faceFromCanvas(defaultSkinCanvas((skin && skin.model) || 'classic'));
      } catch {
        url = null;
      }
      avatarCache[acc.id] = url;
    })
  );
  updateAccountChip();
  if (S.view === 'home') {
    const el = $('#hero-acc');
    if (el) el.innerHTML = heroAccountHTML();
  }
}

function notify(title, body) {
  try {
    if (typeof Notification === 'undefined') return;
    const show = () => {
      try {
        new Notification(title, { body: body || '' });
      } catch {}
    };
    if (Notification.permission === 'granted') show();
    else if (Notification.permission !== 'denied') Notification.requestPermission().then((p) => p === 'granted' && show()).catch(() => {});
  } catch {}
}

let audioCtx = null;
function clickSound() {
  if (!S.settings.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(760, now);
    o.frequency.exponentialRampToValueAtTime(420, now + 0.06);
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    o.connect(g);
    g.connect(audioCtx.destination);
    o.start(now);
    o.stop(now + 0.1);
  } catch {}
}

/* ================= task rendering ================= */
function renderTaskHTML(task) {
  if (!task) return '';
  const hasTotal = task.total > 0;
  const pct = hasTotal ? Math.min(100, task.percent) : null;
  const done = task.stage === 'done' || task.percent >= 100;
  const bytesInfo = hasTotal ? `${fmtBytes(task.current)} / ${fmtBytes(task.total)}` : task.current > 0 ? fmtBytes(task.current) : '';
  return `<div class="task">
    <div class="task-head">
      <span class="task-stage">${handledSpinner(task)}${esc(stageLabel(task.stage))}</span>
      ${pct != null ? `<span class="task-pct">${pct.toFixed(0)}%</span>` : ''}
    </div>
    <div class="bar ${!hasTotal && !done ? 'indet' : ''}"><i style="width:${pct == null ? 36 : pct}%"></i></div>
    ${task.detail ? `<div class="task-detail">${esc(task.detail)}</div>` : ''}
    <div class="task-meta">
      ${bytesInfo ? `<span>${esc(bytesInfo)}</span>` : ''}
      ${task.speed > 0 ? `<span>${esc(fmtBytes(task.speed))}/s</span>` : ''}
      ${task.eta != null ? `<span>${esc(t('home_eta'))} ${esc(fmtTime(task.eta))}</span>` : ''}
    </div>
  </div>`;
}

function handledSpinner(task) {
  if (task.stage === 'done' || task.percent >= 100) return '';
  return '';
}

function paintTask() {
  $$('[data-task-slot]').forEach((el) => {
    el.innerHTML = S.task ? renderTaskHTML(S.task) : '';
  });
  if (S.view === 'home') renderHomeDynamic();
}

/* ================= background ================= */
function applyBackground() {
  const bg = $('#bg');
  bg.classList.remove('wp-nebula', 'wp-violet', 'wp-ember', 'wp-aurora', 'wp-void');
  if (S.wallpaper.type === 'image' && S.wallpaper.dataUrl) {
    bg.style.backgroundImage = `url("${S.wallpaper.dataUrl}")`;
  } else {
    bg.style.backgroundImage = '';
    bg.classList.add('wp-' + (S.wallpaper.value || 'nebula'));
  }
}

/* ================= modal ================= */
function openModal(html, opts = {}) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="modal ${opts.wide ? 'wide' : ''}">${html}</div></div>`;
  S.modal = opts.name || 'modal';
  const back = $('.modal-backdrop', root);
  back.addEventListener('mousedown', (e) => {
    if (e.target === back && opts.dismissable !== false) closeModal();
  });
}

function closeModal() {
  if (S.modal === 'accounts') stopMsPolling();
  const resolver = S.modalResolve;
  S.modalResolve = null;
  S.modal = null;
  $('#modal-root').innerHTML = '';
  if (resolver) resolver(false);
}

function confirmModal(title, text, okLabel, danger) {
  return new Promise((resolve) => {
    S.modalResolve = resolve;
    openModal(`
      <div class="modal-head"><div class="modal-title">${esc(title)}</div><button class="modal-close" data-act="modal-close">×</button></div>
      <div class="modal-text">${esc(text)}</div>
      <div class="modal-actions">
        <button class="btn" data-act="modal-close">${esc(t('cancel'))}</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-act="modal-ok">${esc(okLabel || t('confirm'))}</button>
      </div>
    `);
  });
}

/* ================= actions (event delegation) ================= */
const ACTIONS = {};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) {
    e.preventDefault();
    fn(el, e);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) closeModal();
});

ACTIONS['modal-close'] = () => closeModal();
ACTIONS['modal-ok'] = () => {
  const r = S.modalResolve;
  S.modalResolve = null;
  closeModal();
  if (r) r(true);
};
ACTIONS['nav'] = (el) => go(el.dataset.view);

/* ================= language ================= */
function showLangScreen() {
  const screen = $('#lang-screen');
  $('#lang-title').textContent = 'Choose your language / Выберите язык';
  $('#lang-hint').textContent = 'You can change it later in Settings / Потом можно сменить в настройках';
  const grid = $('#lang-grid');
  const renderGrid = (query) => {
    const q = String(query || '').trim().toLowerCase();
    const items = LANGUAGES.filter(([code, name]) => !q || name.toLowerCase().includes(q) || code.toLowerCase().includes(q));
    grid.innerHTML = items.map(([code, name]) => `<button class="lang-item" data-act="lang-pick" data-lang="${esc(code)}">${esc(name)}<small>${esc(code)}</small></button>`).join('');
  };
  renderGrid('');
  $('#lang-search').value = '';
  $('#lang-search').placeholder = 'Search / Поиск...';
  $('#lang-search').addEventListener('input', (e) => renderGrid(e.target.value));
  screen.classList.remove('hidden');
}

async function pickLanguage(code, firstRun) {
  await api.settings.set({ language: code });
  S.settings.language = code;
  await loadLocale(code);
  if (firstRun) {
    $('#lang-screen').classList.add('hidden');
    enterShell();
  } else {
    renderNav();
    updateAccountChip();
    renderView();
  }
}

ACTIONS['lang-pick'] = (el) => pickLanguage(el.dataset.lang, true);

async function loadLocale(lang) {
  const r = await api.i18n.get(lang);
  S.messages = r.messages || {};
  S.lang = r.lang || lang;
  document.documentElement.lang = S.lang;
  if (S.lang !== 'en' && !Object.keys(S.enMessages).length) {
    try {
      const en = await api.i18n.get('en');
      S.enMessages = en.messages || {};
    } catch {}
  }
}

/* ================= shell / nav ================= */
const ICONS = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/></svg>',
  instances: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 3 7v10l9 5 9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/></svg>',
  mods: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/></svg>',
  skins: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/></svg>',
  servers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6.5" rx="2"/><rect x="3" y="13.5" width="18" height="6.5" rx="2"/><path d="M7 7.25h.01M7 16.75h.01"/></svg>',
  logs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12.5 15H17"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h8M17 7h3M4 17h3M12 17h8M4 12h3M12 12h8"/><circle cx="14.5" cy="7" r="2"/><circle cx="9.5" cy="17" r="2"/><circle cx="9" cy="12" r="2"/></svg>',
};
const NAV_ITEMS = ['home', 'instances', 'mods', 'skins', 'servers', 'logs', 'settings'];

function renderNav() {
  $('#nav').innerHTML = NAV_ITEMS.map(
    (v) => `<button class="nav-item ${S.view === v ? 'active' : ''}" data-act="nav" data-view="${v}">${ICONS[v]}<span>${esc(t('nav_' + v))}</span></button>`
  ).join('');
}

function updateAccountChip() {
  const acc = activeAccount();
  const el = $('#account-chip');
  if (!el) return;
  if (acc) {
    el.innerHTML = `${avatarHTML(acc)}<div style="min-width:0"><div class="acc-chip-name">${esc(maskName(acc.username))}</div><div class="acc-chip-type">${esc(t('acc_' + acc.type))}</div></div>`;
  } else {
    el.innerHTML = `<div class="avatar">+</div><div class="acc-chip-name">${esc(t('home_add_account'))}</div>`;
  }
}

ACTIONS['account-chip'] = () => openAccountsModal();
ACTIONS['open-accounts'] = () => openAccountsModal();

async function enterShell() {
  $('#shell').classList.remove('hidden');
  renderNav();
  updateAccountChip();
  loadAvatars();
  if (S.running && S.running.running) S.game = { state: 'running', instanceId: S.running.instanceId };
  go('home');
}

function go(view) {
  if (!['home', 'instances', 'mods', 'skins', 'servers', 'logs', 'settings', 'secret'].includes(view)) view = 'home';
  S.view = view;
  $$('#nav .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  renderView();
}

function renderView() {
  if (S.view !== 'skins' && skinPreview) {
    try {
      skinPreview.dispose();
    } catch {}
    skinPreview = null;
  }
  switch (S.view) {
    case 'home':
      renderHome();
      break;
    case 'instances':
      renderInstances();
      break;
    case 'mods':
      renderMods();
      break;
    case 'skins':
      renderSkins();
      break;
    case 'servers':
      renderServers();
      break;
    case 'logs':
      renderLogs();
      break;
    case 'settings':
      renderSettings();
      break;
    case 'secret':
      renderSecret();
      break;
  }
  const main = $('#main');
  if (main) main.scrollTop = 0;
}

/* ================= HOME ================= */
function heroAccountHTML() {
  const acc = activeAccount();
  if (!acc) return `<button class="btn" data-act="open-accounts">${esc(t('home_add_account'))}</button>`;
  return `<div class="hero-account-card" data-act="open-accounts">${avatarHTML(acc, 'lg')}<div><div class="acc-chip-name">${esc(maskName(acc.username))}</div><div class="acc-chip-type">${esc(t('acc_' + acc.type))}</div></div></div>`;
}

function renderHome() {
  const inst = activeInstance();
  const acc = activeAccount();
  const instSelect = inst
    ? `<select class="select hero-select" id="home-instance">${S.instances
        .map((i) => `<option value="${esc(i.id)}" ${i.id === inst.id ? 'selected' : ''}>${esc(i.name)}</option>`)
        .join('')}</select>
       <div class="hero-badges"><span class="badge">${esc(inst.mcVersion)}</span><span class="badge dim">${esc(loaderLabel(inst.loader.type))}${inst.loader.version ? ' ' + esc(inst.loader.version) : ''}</span></div>`
    : `<div class="inst-name" style="opacity:.5">—</div>`;
  $('#view').innerHTML = `<div class="hero">
    <div class="hero-top">
      <div>
        <div class="hero-label">${esc(t('home_instance'))}</div>
        ${instSelect}
      </div>
      <div class="hero-account" id="hero-acc">${heroAccountHTML()}</div>
    </div>
    <div class="hero-main" id="home-dynamic">${homeDynamicHTML()}</div>
  </div>`;
  const sel = $('#home-instance');
  if (sel) sel.addEventListener('change', (e) => setActiveInstance(e.target.value));
}

function renderHomeDynamic() {
  const el = $('#home-dynamic');
  if (el) el.innerHTML = homeDynamicHTML();
}

function homeDynamicHTML() {
  if (S.game.state === 'running') {
    const tail = S.game.tail && S.game.tail.length ? `<div class="console-tail">${esc(S.game.tail.slice(-8).join('\n'))}</div>` : '';
    return `<div class="game-pill"><span class="dot"></span>${esc(t('home_running'))}</div>
      <button class="play-btn stop" data-act="stop">${esc(String(t('stop')).toUpperCase())}</button>
      ${tail}`;
  }
  if (S.game.state === 'launching' || (S.task && S.task.stage !== 'done')) {
    return `<div class="home-task">${S.task ? renderTaskHTML(S.task) : `<div class="ms-wait"><span class="spinner"></span>${esc(t('home_launching'))}</div>`}</div>`;
  }
  if (!S.instances.length) {
    return `<div class="empty" style="border:0;background:transparent"><b>${esc(t('home_no_instances'))}</b><button class="btn primary" data-act="home-create">${esc(t('home_create_instance'))}</button></div>`;
  }
  let status = `<div class="home-status-text">${esc(t('home_ready'))}</div>`;
  if (S.game.state === 'exited') {
    if (S.game.error) status = `<div class="home-error">${esc(S.game.error)}</div>`;
    else if (S.game.crash) status = `<div class="home-error">${esc(t('home_crashed'))}</div>`;
    else status = `<div class="home-status-text">${esc(t('home_exited', { code: S.game.code }))}</div>`;
  }
  return `${status}
    <button class="play-btn" data-act="play">${esc(String(t('play')).toUpperCase())}</button>
    ${!activeAccount() ? `<button class="btn sm" data-act="open-accounts">${esc(t('home_add_account'))}</button>` : ''}`;
}

ACTIONS['home-create'] = () => {
  go('instances');
  openCreateModal();
};

ACTIONS['play'] = () => launchActive();
ACTIONS['stop'] = () => stopGame();

function setActiveInstance(id, quiet) {
  S.settings.activeInstanceId = id;
  api.settings.set({ activeInstanceId: id });
  if (!quiet) {
    if (S.view === 'home') renderHome();
    if (S.view === 'instances') renderInstances();
  }
}

async function launchActive(server) {
  const inst = activeInstance();
  if (!inst) {
    go('instances');
    return;
  }
  if (!activeAccount()) {
    openAccountsModal();
    toast(t('toast_need_account'), 'err');
    return;
  }
  if (S.game.state === 'launching') return;
  S.stopping = false;
  S.task = null;
  S.game = { state: 'launching' };
  if (S.view === 'home') renderHomeDynamic();
  try {
    await api.game.launch({ instanceId: inst.id, taskId: 'launch-' + inst.id, server: server || undefined });
    if (S.game.state === 'launching') {
      S.game = { state: 'running', instanceId: inst.id };
      renderHomeDynamic();
    }
  } catch (e) {
    S.task = null;
    S.game = { state: 'exited', code: null, error: errMsg(e) };
    if (S.view === 'home') renderHomeDynamic();
    toast(errMsg(e), 'err');
  }
}

async function stopGame() {
  S.stopping = true;
  try {
    await api.game.stop();
  } catch {}
}

/* ================= INSTANCES ================= */
async function refreshInstances() {
  S.instances = await api.instances.list();
  if (!S.instances.find((i) => i.id === S.settings.activeInstanceId)) {
    const id = S.instances.length ? S.instances[0].id : null;
    S.settings.activeInstanceId = id;
    api.settings.set({ activeInstanceId: id });
  }
}

function filteredInstances() {
  const q = String(S.instQuery || '').trim().toLowerCase();
  let list = S.instances.slice();
  if (q) {
    list = list.filter((i) => [i.name, i.mcVersion, i.loader && i.loader.type, i.id].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
  }
  const sort = S.instSort || 'date';
  list.sort((a, b) => {
    if (sort === 'name') return String(a.name).localeCompare(String(b.name));
    if (sort === 'version') return String(b.mcVersion).localeCompare(String(a.mcVersion), undefined, { numeric: true }) || String(a.name).localeCompare(String(b.name));
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
  return list;
}

function instancesGridHTML() {
  if (!S.instances.length) {
    return `<div class="empty"><b>${esc(t('instances_empty'))}</b><br/><button class="btn primary" data-act="inst-new" style="margin-top:12px">+ ${esc(t('instances_new'))}</button></div>`;
  }
  const list = filteredInstances();
  if (!list.length) return `<div class="empty">${esc(t('instances_none_found'))}</div>`;
  const cards = list
    .map((inst) => {
      const active = inst.id === S.settings.activeInstanceId;
      return `<div class="card inst-card">
        <div class="inst-head">
          <div class="inst-emoji">${esc(inst.icon || '📦')}</div>
          <div class="grow" style="min-width:0">
            <div class="inst-name">${esc(inst.name)}</div>
            <div class="inst-badges">
              <span class="badge">${esc(inst.mcVersion)}</span>
              <span class="badge dim">${esc(loaderLabel(inst.loader.type))}${inst.loader.version ? ' ' + esc(inst.loader.version) : ''}</span>
              ${active ? `<span class="badge ok">${esc(t('acc_active'))}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="inst-actions">
          <button class="btn primary sm" data-act="inst-play" data-id="${inst.id}">${esc(t('play'))}</button>
          <button class="btn sm ghost" data-act="inst-folder" data-id="${inst.id}">${esc(t('instance_folder'))}</button>
          <button class="btn sm ghost" data-act="inst-rename" data-id="${inst.id}">${esc(t('instance_rename'))}</button>
          <button class="btn sm ghost" data-act="inst-export" data-id="${inst.id}">${esc(t('instance_export'))}</button>
          <button class="btn sm danger" data-act="inst-delete" data-id="${inst.id}">${esc(t('instance_delete'))}</button>
        </div>
      </div>`;
    })
    .join('');
  return `<div class="inst-grid">${cards}</div>`;
}

function renderInstances() {
  $('#view').innerHTML = `<div class="page-head">
      <h2 class="page-title">${esc(t('instances_title'))}</h2>
      <div class="spacer"></div>
      <button class="btn" data-act="inst-import">${esc(t('instances_import'))}</button>
      <button class="btn primary" data-act="inst-new">+ ${esc(t('instances_new'))}</button>
    </div>
    ${
      S.instances.length
        ? `<div class="inst-search-row">
      <input id="inst-search" class="input" placeholder="${esc(t('instances_search'))}" value="${esc(S.instQuery)}" />
      <select id="inst-sort" class="select">
        <option value="date" ${S.instSort === 'date' ? 'selected' : ''}>${esc(t('instances_sort_date'))}</option>
        <option value="name" ${S.instSort === 'name' ? 'selected' : ''}>${esc(t('instances_sort_name'))}</option>
        <option value="version" ${S.instSort === 'version' ? 'selected' : ''}>${esc(t('instances_sort_version'))}</option>
      </select>
    </div>`
        : ''
    }
    <div id="inst-grid">${instancesGridHTML()}</div>
    <div data-task-slot class="inline-progress"></div>`;
  const search = $('#inst-search');
  if (search) {
    search.addEventListener('input', (e) => {
      S.instQuery = e.target.value;
      const g = $('#inst-grid');
      if (g) g.innerHTML = instancesGridHTML();
    });
  }
  const sortEl = $('#inst-sort');
  if (sortEl) {
    sortEl.addEventListener('change', (e) => {
      S.instSort = e.target.value;
      const g = $('#inst-grid');
      if (g) g.innerHTML = instancesGridHTML();
    });
  }
}

function setActiveInstanceKeep(id, quiet) {
  setActiveInstance(id, quiet);
}

ACTIONS['inst-new'] = () => openCreateModal();
ACTIONS['inst-play'] = (el) => {
  setActiveInstance(el.dataset.id, true);
  S.view = 'home';
  renderNav();
  renderHome();
  launchActive();
};
ACTIONS['inst-folder'] = (el) => api.instances.openFolder(el.dataset.id);
ACTIONS['inst-export'] = async (el) => {
  try {
    const p = await api.instances.export(el.dataset.id);
    if (p) toast(t('instance_exported', { path: p }), 'ok');
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['inst-import'] = async () => {
  try {
    const meta = await api.instances.import();
    if (meta) {
      await refreshInstances();
      toast(t('instance_imported', { name: meta.name }), 'ok');
      renderView();
    }
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['inst-delete'] = async (el) => {
  const inst = S.instances.find((i) => i.id === el.dataset.id);
  if (!inst) return;
  const ok = await confirmModal(t('instance_delete'), t('instance_delete_confirm', { name: inst.name }), t('instance_delete'), true);
  if (!ok) return;
  try {
    await api.instances.remove(inst.id);
    await refreshInstances();
    if (S.view === 'instances') renderInstances();
    if (S.view === 'home') renderHome();
    toast(t('instance_delete') + ': ' + inst.name, 'ok');
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['inst-rename'] = (el) => {
  const inst = S.instances.find((i) => i.id === el.dataset.id);
  if (!inst) return;
  openModal(`
    <div class="modal-head"><div class="modal-title">${esc(t('instance_rename'))}</div><button class="modal-close" data-act="modal-close">×</button></div>
    <div class="field"><label>${esc(t('instance_name'))}</label><input id="rn-name" class="input" maxlength="60" value="${esc(inst.name)}" /></div>
    <div class="field"><label>${esc(t('instance_icon'))}</label><input id="rn-icon" class="input" maxlength="8" placeholder="📦" value="${esc(inst.icon || '')}" /></div>
    <div class="modal-actions">
      <button class="btn" data-act="modal-close">${esc(t('cancel'))}</button>
      <button class="btn primary" data-act="rn-ok" data-id="${inst.id}">${esc(t('save'))}</button>
    </div>`);
  const inp = $('#rn-name');
  if (inp) {
    inp.focus();
    inp.select();
  }
};
ACTIONS['rn-ok'] = async (el) => {
  const name = ($('#rn-name') || {}).value || '';
  const icon = ($('#rn-icon') || {}).value || '';
  try {
    await api.instances.rename({ id: el.dataset.id, name, icon: icon.trim() });
    await refreshInstances();
    closeModal();
    toast(t('instance_renamed'), 'ok');
    renderView();
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};

function openCreateModal() {
  cmSearchToken++;
  createModalState = { busy: false, versionsLoaded: false };
  const loaderOpts = LOADERS.map((l) => `<option value="${l}">${esc(loaderLabel(l))}</option>`).join('');
  openModal(
    `
    <div class="modal-head"><div class="modal-title">${esc(t('instances_new'))}</div><button class="modal-close" data-act="modal-close">×</button></div>
    <div class="field"><label>${esc(t('instance_name'))}</label><input id="cm-name" class="input" maxlength="60" placeholder="${esc('My instance')}" /></div>
    <div class="field"><label>${esc(t('instance_icon'))}</label><input id="cm-icon" class="input" maxlength="8" placeholder="📦" /></div>
    <div class="form-row2">
      <div class="field"><label>${esc(t('instance_version'))}</label><select id="cm-version" class="select"><option>${esc(t('loading'))}</option></select></div>
      <div class="field"><label>${esc(t('instance_loader'))}</label><select id="cm-loader" class="select">${loaderOpts}</select></div>
    </div>
    <label class="toggle" style="margin-bottom:12px"><input type="checkbox" id="cm-snapshots" ${S.settings.snapshots ? 'checked' : ''}/><span class="track"></span>${esc(t('instance_show_snapshots'))}</label>
    <div class="field" id="cm-lv-field" style="display:none"><label>${esc(t('instance_loader_version'))}</label><select id="cm-loader-version" class="select"></select></div>
    <div id="cm-progress" data-task-slot class="inline-progress"></div>
    <div class="modal-actions">
      <button class="btn" data-act="modal-close">${esc(t('cancel'))}</button>
      <button class="btn primary" id="cm-create" data-act="cm-create">${esc(t('create'))}</button>
    </div>`,
    { dismissable: true }
  );
  $('#cm-version').addEventListener('change', () => cmLoadLoaderVersions());
  $('#cm-loader').addEventListener('change', () => cmLoadLoaderVersions());
  $('#cm-snapshots').addEventListener('change', async (e) => {
    const v = S.settings.snapshots;
    await api.settings.set({ snapshots: e.target.checked });
    S.settings.snapshots = e.target.checked;
    cmLoadVersions();
  });
  cmLoadVersions();
}

async function cmLoadVersions() {
  const token = ++cmSearchToken;
  const sel = $('#cm-version');
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = `<option value="">${esc(t('instance_loading_versions'))}</option>`;
  try {
    const data = await api.mc.versions({ snapshots: !!S.settings.snapshots });
    if (token !== cmSearchToken || !$('#cm-version')) return;
    const vs = data.versions || [];
    sel.innerHTML = vs.map((v) => `<option value="${esc(v.id)}">${esc(v.id)}${v.type === 'snapshot' ? ' • snapshot' : ''}</option>`).join('');
    if (prev && vs.some((v) => v.id === prev)) sel.value = prev;
    else if (data.latest && vs.some((v) => v.id === data.latest.release)) sel.value = data.latest.release;
    await cmLoadLoaderVersions();
  } catch (e) {
    if (token !== cmSearchToken) return;
    sel.innerHTML = `<option value="">${esc(errMsg(e))}</option>`;
  }
}

async function cmLoadLoaderVersions() {
  const token = ++cmSearchToken;
  const field = $('#cm-lv-field');
  const sel = $('#cm-loader-version');
  const mcSel = $('#cm-version');
  const loaderSel = $('#cm-loader');
  if (!field || !sel || !mcSel || !loaderSel) return;
  const loader = loaderSel.value;
  const mc = mcSel.value;
  if (loader === 'vanilla' || !mc) {
    field.style.display = 'none';
    return;
  }
  field.style.display = '';
  sel.innerHTML = `<option value="">${esc(t('instance_loading_versions'))}</option>`;
  try {
    const list = await api.mc.loaderVersions({ mcVersion: mc, type: loader });
    if (token !== cmSearchToken || !$('#cm-loader-version')) return;
    if (!list || !list.length) {
      sel.innerHTML = `<option value="">${esc(t('instance_no_loader_versions'))}</option>`;
      return;
    }
    sel.innerHTML = list.map((v) => `<option value="${esc(v.version)}">${esc(v.version)}${v.tag ? ` (${esc(v.tag)})` : ''}</option>`).join('');
  } catch (e) {
    if (token !== cmSearchToken || !$('#cm-loader-version')) return;
    sel.innerHTML = `<option value="">${esc(errMsg(e))}</option>`;
  }
}

ACTIONS['cm-create'] = async () => {
  if (createModalState && createModalState.busy) return;
  const nameEl = $('#cm-name');
  const verEl = $('#cm-version');
  const loaderEl = $('#cm-loader');
  const lvEl = $('#cm-loader-version');
  if (!nameEl || !verEl || !loaderEl) return;
  const mcVersion = verEl.value;
  const loader = loaderEl.value;
  const loaderVersion = loader === 'vanilla' ? null : lvEl ? lvEl.value : null;
  if (!mcVersion) {
    toast(t('instance_select_version'), 'err');
    return;
  }
  if (loader !== 'vanilla' && !loaderVersion) {
    toast(t('instance_no_loader_versions'), 'err');
    return;
  }
  createModalState.busy = true;
  const btn = $('#cm-create');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span>${esc(t('instance_creating'))}`;
  }
  const defaultName = `${mcVersion} ${loader === 'vanilla' ? '' : loaderLabel(loader)}`.trim();
  const iconEl = $('#cm-icon');
  const icon = iconEl ? iconEl.value.trim() : '';
  let inst = null;
  try {
    inst = await api.instances.create({ name: nameEl.value.trim() || defaultName, mcVersion, loader, loaderVersion, icon: icon || undefined });
    setActiveInstance(inst.id, true);
    S.task = null;
    await api.mc.install({ instanceId: inst.id, taskId: 'install-' + inst.id });
    S.task = null;
    await refreshInstances();
    closeModal();
    toast(`${inst.name}: ${t('home_stage_done')}`, 'ok');
    renderView();
  } catch (e) {
    S.task = null;
    if (createModalState) createModalState.busy = false;
    const b = $('#cm-create');
    if (b) {
      b.disabled = false;
      b.textContent = t('create');
    }
    const slot = $('#cm-progress');
    const msg = errMsg(e);
    if (slot) slot.innerHTML = `<div class="inline-error">${esc(t('instance_create_failed'))}: ${esc(msg)}</div>`;
    toast(msg, 'err');
    if (inst) await refreshInstances();
  }
};

/* ================= MODS ================= */
function modsInstance() {
  if (S.mods.instanceId) {
    const i = S.instances.find((x) => x.id === S.mods.instanceId);
    if (i) return i;
  }
  const a = activeInstance() || S.instances[0] || null;
  S.mods.instanceId = a ? a.id : null;
  return a;
}

function modsLoaderOf(inst) {
  const tpe = inst && inst.loader && inst.loader.type;
  return ['fabric', 'forge', 'neoforge', 'quilt'].includes(tpe) ? tpe : null;
}

const MOD_TYPE_KEYS = { mod: 'mods_type_mod', modpack: 'mods_type_modpack', resourcepack: 'mods_type_resourcepack', shader: 'mods_type_shader' };

async function modsLoadRegistry() {
  const inst = modsInstance();
  if (!inst) {
    S.mods.registry = new Set();
    return;
  }
  try {
    const keys = await api.mods.registry(inst.id);
    S.mods.registry = new Set(keys || []);
  } catch {
    S.mods.registry = new Set();
  }
  refreshModsResults();
}

function renderMods() {
  const inst = modsInstance();
  const M = S.mods;
  const opts = S.instances.map((i) => `<option value="${esc(i.id)}" ${inst && i.id === inst.id ? 'selected' : ''}>${esc(i.name)} (${esc(i.mcVersion)}${i.loader && i.loader.type !== 'vanilla' ? ', ' + esc(loaderLabel(i.loader.type)) : ''})</option>`).join('');
  const loader = modsLoaderOf(inst);
  const isCf = M.source === 'curseforge';
  const pt = isCf ? 'mod' : M.projectType || 'mod';
  const noLoaderOk = !isCf && pt !== 'mod';
  let body = '';
  if (!inst) {
    body = `<div class="empty"><b>${esc(t('home_no_instances'))}</b><button class="btn primary" style="margin-top:12px" data-act="home-create">${esc(t('home_create_instance'))}</button></div>`;
  } else if (!loader && !noLoaderOk) {
    body = `<div class="empty"><b>${esc(t('mods_no_loader'))}</b><button class="btn primary" style="margin-top:12px" data-act="inst-new">+ ${esc(t('instances_new'))}</button></div>`;
  } else {
    body = `<div class="mods-layout">
      <div>
        <div class="card tight" style="margin-bottom:12px">
          <div class="row wrap" style="margin-bottom:10px">
            <div class="tabs">
              <button class="btn sm ${!isCf ? 'active-tab' : ''}" data-act="mods-source" data-source="modrinth">Modrinth</button>
              <button class="btn sm ${isCf ? 'active-tab' : ''}" data-act="mods-source" data-source="curseforge">CurseForge</button>
            </div>
            ${
              !isCf
                ? `<div class="tabs">
              ${['mod', 'modpack', 'resourcepack', 'shader']
                .map((tp) => `<button class="btn sm ${pt === tp ? 'active-tab' : ''}" data-act="mods-type" data-type="${tp}">${esc(t(MOD_TYPE_KEYS[tp]))}</button>`)
                .join('')}
            </div>
            <div class="spacer"></div>
            <button class="btn sm" data-act="mods-import-mrpack">${esc(t('mods_import_mrpack'))}</button>`
                : ''
            }
          </div>
          <div class="row">
            <input id="mods-q" class="input" placeholder="${esc(t(pt === 'modpack' ? 'mods_search_placeholder_pack' : 'mods_search_placeholder'))}" value="${esc(M.query || '')}" />
            <button class="btn primary" data-act="mods-search-btn">${esc(t('search'))}</button>
          </div>
          <div data-task-slot class="inline-progress"></div>
          ${isCf && !String(S.settings.curseforgeKey || '').trim() ? cfNoKeyHTML() : ''}
        </div>
        <div id="mods-results">${modsResultsHTML()}</div>
      </div>
      <div class="card tight">
        <div class="row" style="margin-bottom:10px">
          <h3 class="section-title" style="margin:0">${esc(t('mods_installed_title'))}</h3>
          <div class="spacer"></div>
          <button class="btn sm ghost" data-act="mods-update-all">${esc(t('mods_update_all'))}</button>
        </div>
        <div class="installed-list" id="mods-installed-list"><div class="hint">${esc(t('loading'))}</div></div>
        <button class="btn sm" style="width:100%" data-act="mods-open-folder">${esc(t('mods_open_folder'))}</button>
      </div>
    </div>`;
  }
  $('#view').innerHTML = `<div class="page-head">
      <h2 class="page-title">${esc(t('mods_title'))}</h2>
      <div class="spacer"></div>
      ${S.instances.length ? `<select id="mods-instance" class="select" style="width:auto;max-width:340px">${opts}</select>` : ''}
    </div>${body}`;
  const sel = $('#mods-instance');
  if (sel) {
    sel.addEventListener('change', (e) => {
      S.mods.instanceId = e.target.value;
      S.mods.hits = [];
      S.mods.total = 0;
      S.mods.searched = false;
      S.mods.error = null;
      S.mods.registry = new Set();
      renderMods();
    });
  }
  const q = $('#mods-q');
  if (q) {
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') modsSearch(true);
    });
  }
  if (inst && (loader || noLoaderOk)) {
    modsLoadRegistry();
    modsLoadInstalled();
  }
}

function cfNoKeyHTML() {
  return `<div class="card tight" style="margin-top:12px;border-color:rgba(251,191,36,0.35);background:rgba(251,191,36,0.06)">
    <div class="row wrap">
      <div class="grow"><div class="set-label">${esc(t('mods_cf_no_key'))}</div><div class="hint" style="margin-top:3px">${esc(t('mods_cf_key_hint'))}</div></div>
      <button class="btn sm" data-act="cf-get-key">${esc(t('mods_cf_get_key'))}</button>
      <button class="btn sm primary" data-act="mods-go-settings">${esc(t('acc_open_settings'))}</button>
    </div>
  </div>`;
}

function modsResultsHTML() {
  const M = S.mods;
  if (M.error) return `<div class="inline-error">${esc(M.error)}</div>`;
  if (M.loading && !M.hits.length) return `<div class="empty"><span class="spinner lg"></span></div>`;
  if (!M.searched) return `<div class="empty">${esc(t('mods_search_first'))}</div>`;
  if (!M.hits.length) return `<div class="empty">${esc(t('mods_no_results'))}</div>`;
  const items = M.hits
    .map((h) => {
      const busy = M.installingId === String(h.id);
      const src = h.source || M.source;
      const installed = M.registry && M.registry.has(`${src}:${h.id}`);
      const typeBadge = h.projectType && h.projectType !== 'mod' && MOD_TYPE_KEYS[h.projectType] ? ` <span class="badge dim">${esc(t(MOD_TYPE_KEYS[h.projectType]))}</span>` : '';
      return `<div class="card tight mod-item">
        <div class="mod-icon">${h.icon ? `<img src="${esc(h.icon)}" alt="" />` : esc((h.title || '?')[0])}</div>
        <div class="mod-body">
          <div class="mod-title">${esc(h.title)}${typeBadge}</div>
          <div class="mod-desc">${esc(h.description || '')}</div>
          <div class="mod-meta"><span>${esc(t('mods_author', { author: h.author || '?' }))}</span><span>${Number(h.downloads || 0).toLocaleString()} ${esc(t('downloads'))}</span></div>
        </div>
        ${
          installed
            ? `<button class="btn sm" disabled>✓ ${esc(t('mods_installed_badge'))}</button>`
            : `<button class="btn primary sm" data-act="mods-install" data-id="${esc(h.id)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner"></span>' : esc(t('mods_install'))}</button>`
        }
      </div>`;
    })
    .join('');
  const more = M.hits.length < M.total ? `<div style="text-align:center;margin-top:12px"><button class="btn" data-act="mods-more">${esc(t('load_more'))}</button></div>` : '';
  return `<div class="mod-list">${items}</div>${more}`;
}

function refreshModsResults() {
  const el = $('#mods-results');
  if (!el) return;
  el.innerHTML = modsResultsHTML();
  $$('.mod-icon img', el).forEach((img) => img.addEventListener('error', () => img.remove()));
}

ACTIONS['mods-source'] = (el) => {
  S.mods.source = el.dataset.source === 'curseforge' ? 'curseforge' : 'modrinth';
  S.mods.hits = [];
  S.mods.total = 0;
  S.mods.searched = false;
  S.mods.error = null;
  renderMods();
};
ACTIONS['mods-type'] = (el) => {
  const tpe = el.dataset.type;
  S.mods.projectType = ['mod', 'modpack', 'resourcepack', 'shader'].includes(tpe) ? tpe : 'mod';
  S.mods.hits = [];
  S.mods.total = 0;
  S.mods.searched = false;
  S.mods.error = null;
  renderMods();
};
ACTIONS['mods-update-all'] = async () => {
  const inst = modsInstance();
  if (!inst) return;
  S.task = null;
  const taskId = 'mods-update-' + Date.now();
  try {
    const res = await api.mods.updateAll({ instanceId: inst.id, taskId });
    S.task = null;
    const updated = (res && res.updated) || [];
    if (updated.length) toast(t('mods_updated_toast', { list: updated.join(', ') }), 'ok');
    else toast(t('mods_up_to_date'), 'ok');
    await modsLoadRegistry();
    await modsLoadInstalled();
  } catch (e) {
    S.task = null;
    toast(errMsg(e), 'err');
  }
};
ACTIONS['mods-search-btn'] = () => modsSearch(true);
ACTIONS['mods-more'] = () => modsSearch(false);
ACTIONS['mods-go-settings'] = () => go('settings');
ACTIONS['cf-get-key'] = () => api.app.openExternal('https://console.curseforge.com/');
ACTIONS['mods-open-folder'] = () => {
  const inst = modsInstance();
  if (inst) api.mods.openFolder(inst.id);
};
ACTIONS['mods-import-mrpack'] = async () => {
  S.task = null;
  const taskId = 'mrpack-' + Date.now();
  try {
    const inst = await api.mods.importMrpack({ taskId });
    S.task = null;
    if (inst) {
      await refreshInstances();
      toast(t('mods_pack_created', { name: inst.name }), 'ok');
      renderMods();
    }
  } catch (e) {
    S.task = null;
    toast(errMsg(e), 'err');
    renderMods();
  }
};

async function modsSearch(reset) {
  const inst = modsInstance();
  const loader = modsLoaderOf(inst);
  const ptype = S.mods.source === 'curseforge' ? 'mod' : S.mods.projectType || 'mod';
  if (!inst || (!loader && ptype === 'mod')) return;
  const q = $('#mods-q');
  if (q) S.mods.query = q.value;
  if (S.mods.source === 'curseforge' && !String(S.settings.curseforgeKey || '').trim()) {
    S.mods.error = t('mods_cf_no_key');
    refreshModsResults();
    return;
  }
  const offset = reset ? 0 : S.mods.hits.length;
  S.mods.loading = true;
  S.mods.searched = true;
  S.mods.error = null;
  if (reset) S.mods.hits = [];
  refreshModsResults();
  try {
    const r = await api.mods.search({
      source: S.mods.source,
      query: S.mods.query,
      mcVersion: inst.mcVersion,
      loader,
      offset,
      projectType: ptype,
    });
    S.mods.hits = reset ? r.hits : S.mods.hits.concat(r.hits);
    S.mods.total = r.total;
  } catch (e) {
    const m = errMsg(e);
    if (/API key is not set/i.test(m)) S.mods.error = t('mods_cf_no_key');
    else if (/403|rejected/i.test(m) && S.mods.source === 'curseforge') S.mods.error = t('mods_cf_bad_key');
    else S.mods.error = m;
  }
  S.mods.loading = false;
  refreshModsResults();
}

async function modsLoadInstalled() {
  const inst = modsInstance();
  if (!inst) return;
  let list = [];
  try {
    list = await api.mods.installed(inst.id);
  } catch {}
  const el = $('#mods-installed-list');
  if (!el) return;
  if (!list.length) {
    el.innerHTML = `<div class="hint" style="padding:4px 2px 8px">${esc(t('mods_none_installed'))}</div>`;
    return;
  }
  el.innerHTML = list
    .map((m) => {
      const sub = [m.version, m.authors].filter(Boolean).join(' · ');
      return `<div class="installed-item"><div class="meta"><span class="installed-title" title="${esc(m.name)}">${esc(m.title || m.name)}</span>${sub ? `<span class="installed-sub">${esc(sub)}</span>` : ''}</div><span class="sz">${esc(fmtBytes(m.size))}</span><button class="x-btn" data-act="mods-remove" data-name="${esc(m.name)}" title="${esc(t('remove'))}">✕</button></div>`;
    })
    .join('');
}

ACTIONS['mods-remove'] = async (el) => {
  const inst = modsInstance();
  if (!inst) return;
  try {
    await api.mods.remove({ instanceId: inst.id, fileName: el.dataset.name });
    modsLoadInstalled();
    modsLoadRegistry();
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};

ACTIONS['mods-install'] = async (el) => {
  const inst = modsInstance();
  const loader = modsLoaderOf(inst);
  const ptype = S.mods.source === 'curseforge' ? 'mod' : S.mods.projectType || 'mod';
  if (!inst || (!loader && ptype === 'mod') || S.mods.installingId) return;
  const id = el.dataset.id;
  const hit = S.mods.hits.find((h) => String(h.id) === String(id));
  S.mods.installingId = String(id);
  refreshModsResults();
  S.task = null;
  const taskId = 'mod-' + Date.now();
  try {
    const res = await api.mods.install({ source: S.mods.source, id: hit ? hit.id : id, instanceId: inst.id, taskId, projectType: ptype, title: hit ? hit.title : '' });
    S.task = null;
    S.mods.installingId = null;
    if (res && res.modpack) {
      await refreshInstances();
      toast(t('mods_pack_created', { name: res.modpack.name }), 'ok');
    } else {
      const list = ((res && res.installed) || []).join(', ');
      toast(t('mods_installed_toast', { list }), 'ok');
      modsLoadInstalled();
    }
    await modsLoadRegistry();
  } catch (e) {
    S.task = null;
    S.mods.installingId = null;
    refreshModsResults();
    toast(errMsg(e), 'err');
  }
};

/* ================= SKINS ================= */
async function renderSkins() {
  if (!S.accounts.length) {
    $('#view').innerHTML = `<div class="page-head"><h2 class="page-title">${esc(t('skins_title'))}</h2></div>
      <div class="empty"><b>${esc(t('skins_need_account'))}</b><br/><button class="btn primary" style="margin-top:12px" data-act="open-accounts">${esc(t('home_add_account'))}</button></div>`;
    return;
  }
  let accId = S.skins.accountId && S.accounts.some((a) => a.id === S.skins.accountId) ? S.skins.accountId : S.activeId || S.accounts[0].id;
  S.skins.accountId = accId;
  const acc = S.accounts.find((a) => a.id === accId) || S.accounts[0];
  const accOpts = S.accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === acc.id ? 'selected' : ''}>${esc(a.username)} (${esc(t('acc_' + a.type))})</option>`).join('');
  const hint = acc.type === 'microsoft' ? t('skins_upload_hint') : acc.type === 'elyby' ? t('skins_elyby_hint') : t('skins_offline_hint');
  $('#view').innerHTML = `<div class="page-head"><h2 class="page-title">${esc(t('skins_title'))}</h2></div>
    <div class="skins-layout">
      <div class="skin-stage" id="skin-stage">
        <span class="badge" id="skin-source-badge">…</span>
        <canvas id="skin-canvas"></canvas>
      </div>
      <div class="col">
        <div class="card">
          <div class="field"><label>${esc(t('skins_account'))}</label><select id="skins-account" class="select">${accOpts}</select></div>
          <div class="row wrap" style="margin-bottom:10px">
            <button class="btn primary" data-act="skins-choose">${esc(t('skins_choose'))}</button>
            ${acc.type === 'microsoft' ? `<button class="btn" data-act="skins-upload">${esc(t('skins_apply_mojang'))}</button>` : ''}
            <button class="btn" data-act="skins-clear">${esc(t('skins_clear'))}</button>
            ${acc.type === 'elyby' ? `<button class="btn" data-act="skins-open-elyby">${esc(t('skins_open_elyby'))}</button>` : ''}
          </div>
          <div class="hint">${esc(hint)}</div>
        </div>
        <div class="card tight" id="skins-info"></div>
      </div>
    </div>`;
  $('#skins-account').addEventListener('change', (e) => {
    S.skins.accountId = e.target.value;
    renderSkins();
  });
  if (skinPreview) {
    try {
      skinPreview.dispose();
    } catch {}
  }
  skinPreview = new SkinPreview($('#skin-canvas'));
  window.__skinPreview = skinPreview;
  await skinsLoad();
}

function skinSourceKey(skin) {
  return { local: 'skins_source_local', elyby: 'skins_source_elyby', mojang: 'skins_source_mojang', default: 'skins_source_default' }[skin && skin.source] || 'skins_source_default';
}

async function applySkinToPreview(skin) {
  S.skins.skin = skin || { source: 'default', model: 'classic' };
  if (!skinPreview || !$('#skin-canvas')) return;
  await skinPreview.setSkin(S.skins.skin.dataUrl || null, S.skins.skin.model || 'classic');
  const b = $('#skin-source-badge');
  if (b) b.textContent = t(skinSourceKey(S.skins.skin));
  const info = $('#skins-info');
  if (info) {
    info.innerHTML = `<div class="row wrap"><span class="badge dim">${esc(t('skins_model'))}: ${esc(t(S.skins.skin.model === 'slim' ? 'skins_slim' : 'skins_classic'))}</span><span class="muted" style="font-size:12px">${esc(t(skinSourceKey(S.skins.skin)))}</span></div>`;
  }
}

async function skinsLoad() {
  const info = $('#skins-info');
  if (info) info.innerHTML = `<div class="ms-wait"><span class="spinner"></span>${esc(t('skins_loading'))}</div>`;
  let skin = { source: 'default', model: 'classic' };
  try {
    skin = await api.skins.get(S.skins.accountId);
  } catch {}
  await applySkinToPreview(skin);
}

ACTIONS['skins-choose'] = async () => {
  try {
    const res = await api.skins.pickLocal(S.skins.accountId);
    if (!res) return;
    await applySkinToPreview(res);
    toast(t('skins_local_set'), 'ok');
    if (S.skins.accountId) {
      delete avatarCache[S.skins.accountId];
      loadAvatars();
    }
    renderSkins();
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['skins-clear'] = async () => {
  try {
    const res = await api.skins.clearLocal(S.skins.accountId);
    await applySkinToPreview(res);
    if (S.skins.accountId) {
      delete avatarCache[S.skins.accountId];
      loadAvatars();
    }
    renderSkins();
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['skins-upload'] = async () => {
  try {
    const res = await api.skins.uploadMojang({ accountId: S.skins.accountId, model: (S.skins.skin && S.skins.skin.model) || 'classic' });
    toast(t('skins_uploaded'), 'ok');
    await applySkinToPreview(res);
    if (S.skins.accountId) {
      delete avatarCache[S.skins.accountId];
      loadAvatars();
    }
    renderSkins();
  } catch (e) {
    const m = errMsg(e);
    if (/Choose a local skin file/i.test(m)) toast(t('skins_upload_needs_file'), 'err');
    else toast(m, 'err');
  }
};
ACTIONS['skins-open-elyby'] = () => api.skins.openElyby();

/* ================= SERVERS ================= */
function renderServers() {
  const list = S.settings.servers || [];
  const items = list
    .map(
      (s, i) => `<div class="card tight server-item" data-idx="${i}">
        <div class="server-main">
          <div class="server-name">${esc(s.name || maskAddr(s.address))}</div>
          <div class="server-addr mono">${esc(maskAddr(s.address))}</div>
          <div class="server-motd" data-motd="${i}"></div>
        </div>
        <div class="server-status" data-srv-status="${i}">${srvStatusHTML(s.address)}</div>
        <div class="row" style="gap:4px">
          <button class="btn sm primary" data-act="servers-play" data-addr="${esc(s.address)}">${esc(t('servers_play'))}</button>
          <button class="btn sm ghost" data-act="servers-ping" data-addr="${esc(s.address)}">${esc(t('servers_ping'))}</button>
          ${streamerOn() ? '' : `<button class="btn sm ghost" data-act="servers-copy" data-addr="${esc(s.address)}">${esc(t('copy'))}</button>`}
          <button class="btn sm danger" data-act="servers-remove" data-addr="${esc(s.address)}">${esc(t('remove'))}</button>
        </div>
      </div>`
    )
    .join('');
  $('#view').innerHTML = `<div class="page-head"><h2 class="page-title">${esc(t('servers_title'))}</h2></div>
    <div class="card tight" style="margin-bottom:14px">
      <div class="row wrap">
        <input id="srv-name" class="input" style="flex:1;min-width:140px" maxlength="40" placeholder="${esc(t('servers_placeholder_name'))}" />
        <input id="srv-addr" class="input" style="flex:2;min-width:200px" placeholder="${esc(t('servers_placeholder_address'))}" />
        <button class="btn primary" data-act="servers-add">+ ${esc(t('servers_add'))}</button>
      </div>
    </div>
    <div class="col">${list.length ? items : `<div class="empty">${esc(t('servers_empty'))}</div>`}</div>`;
  const addrInput = $('#srv-addr');
  if (addrInput) {
    addrInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') ACTIONS['servers-add']();
    });
  }
  list.forEach((s) => srvPing(s.address, true));
}

function srvStatusHTML(addr) {
  const p = S.servers[addr];
  if (!p || p.pending) return `<span class="muted" style="display:inline-flex;align-items:center;gap:6px"><span class="spinner"></span>${esc(t('servers_pinging'))}</span>`;
  if (!p.online) return `<span class="badge bad">${esc(t('servers_offline'))}</span>`;
  const pingCls = p.ping < 80 ? 'ok' : p.ping < 200 ? 'warn' : 'bad';
  return `<span class="badge ok">${esc(t('servers_online'))}</span>
    <span>${esc(t('servers_players', { online: p.players.online, max: p.players.max }))}</span>
    <span><span class="badge ${pingCls}">${esc(t('servers_ping_ms', { ms: p.ping }))}</span> ${esc(p.version || '')}</span>`;
}

async function srvPing(addr, force) {
  const cur = S.servers[addr];
  if (cur && cur.pending && !force) return;
  S.servers[addr] = { pending: true };
  refreshServerRow(addr);
  let res;
  try {
    res = await api.servers.ping(addr);
  } catch (e) {
    res = { online: false, error: errMsg(e) };
  }
  if (res && res.pending) res = { online: false, error: 'timeout' };
  S.servers[addr] = res;
  refreshServerRow(addr);
}

function refreshServerRow(addr) {
  const list = S.settings.servers || [];
  const idx = list.findIndex((s) => s.address === addr);
  if (idx < 0) return;
  const st = $(`[data-srv-status="${idx}"]`);
  const p = S.servers[addr];
  if (st) st.innerHTML = srvStatusHTML(addr);
  const motd = $(`[data-motd="${idx}"]`);
  if (motd) motd.textContent = !streamerOn() && p && p.online && p.description ? p.description.replace(/\s+/g, ' ').trim() : '';
}

async function saveServers(list) {
  S.settings.servers = list;
  await api.settings.set({ servers: list });
}

ACTIONS['servers-add'] = async () => {
  const nameEl = $('#srv-name');
  const addrEl = $('#srv-addr');
  if (!addrEl) return;
  const address = addrEl.value.trim();
  if (!address) {
    toast(t('servers_invalid'), 'err');
    return;
  }
  const list = (S.settings.servers || []).slice();
  if (list.some((s) => s.address.toLowerCase() === address.toLowerCase())) {
    toast(t('servers_already'), 'err');
    return;
  }
  list.push({ name: (nameEl ? nameEl.value.trim() : '') || address, address });
  await saveServers(list);
  renderServers();
};
ACTIONS['servers-remove'] = async (el) => {
  const list = (S.settings.servers || []).filter((s) => s.address !== el.dataset.addr);
  await saveServers(list);
  renderServers();
};
ACTIONS['servers-ping'] = (el) => srvPing(el.dataset.addr, true);
ACTIONS['servers-play'] = (el) => {
  const raw = String(el.dataset.addr || '').trim();
  const m = raw.match(/^(.*):(\d+)$/);
  const host = m ? m[1] : raw;
  const port = m ? parseInt(m[2], 10) : 25565;
  if (!host) return;
  go('home');
  launchActive({ host, port });
};
ACTIONS['servers-copy'] = async (el) => {
  if (await copyText(el.dataset.addr)) toast(t('copied'), 'ok');
};

/* ================= LOGS ================= */
function logsInstance() {
  if (S.logs.instanceId) {
    const i = S.instances.find((x) => x.id === S.logs.instanceId);
    if (i) return i;
  }
  const a = activeInstance() || S.instances[0] || null;
  S.logs.instanceId = a ? a.id : null;
  return a;
}

async function renderLogs() {
  const inst = logsInstance();
  if (!inst) {
    $('#view').innerHTML = `<div class="page-head"><h2 class="page-title">${esc(t('logs_title'))}</h2></div><div class="empty"><b>${esc(t('home_no_instances'))}</b></div>`;
    return;
  }
  let crashes = [];
  try {
    crashes = await api.logs.crashes(inst.id);
  } catch {}
  S.logs.crashes = crashes;
  let text = '';
  let title = t('logs_latest');
  if (S.logs.crashName) {
    title = S.logs.crashName;
    try {
      text = await api.logs.readCrash({ instanceId: inst.id, name: S.logs.crashName });
    } catch (e) {
      text = errMsg(e);
    }
  } else {
    try {
      text = await api.logs.latest({ instanceId: inst.id, lines: 500 });
    } catch {}
  }
  S.logs.text = streamerOn() ? maskLogText(text || '') : text || '';
  const opts = S.instances.map((i) => `<option value="${esc(i.id)}" ${i.id === inst.id ? 'selected' : ''}>${esc(i.name)}</option>`).join('');
  const crashList = crashes.length
    ? crashes
        .slice(0, 12)
        .map((c) => `<div class="crash-item"><span class="fn" title="${esc(c.name)}">${esc(c.name)}</span><button class="x-btn" style="color:var(--accent-3)" data-act="logs-view-crash" data-name="${esc(c.name)}">${esc(t('logs_view'))}</button></div>`)
        .join('')
    : `<div class="hint">${esc(t('logs_no_crashes'))}</div>`;
  $('#view').innerHTML = `<div class="page-head">
      <h2 class="page-title">${esc(t('logs_title'))}</h2>
      <div class="spacer"></div>
      <select id="logs-instance" class="select" style="width:auto;max-width:260px">${opts}</select>
    </div>
    <div class="logs-layout">
      <div class="col">
        <div class="card tight">
          <h3 class="section-title">${esc(t('logs_latest'))}</h3>
          <div class="row wrap">
            <button class="btn sm" data-act="logs-refresh">${esc(t('refresh'))}</button>
            <button class="btn sm" data-act="logs-copy">${esc(t('logs_copy'))}</button>
            <button class="btn sm ghost" data-act="logs-open-folder">${esc(t('logs_open_folder'))}</button>
          </div>
        </div>
        <div class="card tight">
          <h3 class="section-title">${esc(t('logs_crash_reports'))}</h3>
          ${crashList}
        </div>
      </div>
      <div class="card tight">
        <div class="row" style="margin-bottom:10px">
          <h3 class="section-title" style="margin:0">${esc(title)}</h3>
          <div class="spacer"></div>
          ${S.logs.crashName ? `<button class="btn sm" data-act="logs-back">${esc(t('logs_back'))}</button>` : ''}
        </div>
        <pre class="log-pre" id="log-pre">${esc(S.logs.text || t('logs_no_log'))}</pre>
      </div>
    </div>`;
  $('#logs-instance').addEventListener('change', (e) => {
    S.logs.instanceId = e.target.value;
    S.logs.crashName = null;
    renderLogs();
  });
  const pre = $('#log-pre');
  if (pre) pre.scrollTop = pre.scrollHeight;
}

ACTIONS['logs-refresh'] = () => renderLogs();
ACTIONS['logs-copy'] = async () => {
  if (await copyText(S.logs.text || '')) toast(t('logs_copied'), 'ok');
};
ACTIONS['logs-open-folder'] = () => {
  if (S.logs.instanceId) api.logs.openFolder(S.logs.instanceId);
};
ACTIONS['logs-view-crash'] = (el) => {
  S.logs.crashName = el.dataset.name;
  renderLogs();
};
ACTIONS['logs-back'] = () => {
  S.logs.crashName = null;
  renderLogs();
};

/* ================= SETTINGS ================= */
function updStatusText() {
  const u = S.update || { state: 'idle' };
  switch (u.state) {
    case 'checking':
      return t('settings_update_checking');
    case 'none':
      return t('settings_update_none');
    case 'available':
      return t('settings_update_available', { version: u.version || '' });
    case 'downloading':
      return `${t('settings_update_progress')} ${Math.round(u.percent || 0)}%`;
    case 'downloaded':
      return t('settings_update_ready');
    case 'dev':
      return t('settings_update_dev');
    case 'unconfigured':
      return t('settings_update_unconfigured');
    case 'error': {
      const e = String(u.error || '').replace(/\s+/g, ' ').trim();
      return `${t('settings_update_error')}${e ? ': ' + (e.length > 160 ? e.slice(0, 160) + '…' : e) : ''}`;
    }
    default:
      return '';
  }
}

function updExtraHTML() {
  const u = S.update || { state: 'idle' };
  if (u.state === 'downloaded') return `<button class="btn primary sm" data-act="update-restart">${esc(t('settings_update_restart'))}</button>`;
  if (u.state === 'downloading') return `<div class="bar ${!u.percent ? 'indet' : ''}"><i style="width:${u.percent || 36}%"></i></div>`;
  return '';
}

function paintUpdate() {
  const st = $('#upd-status');
  if (st) st.textContent = updStatusText();
  const ex = $('#upd-extra');
  if (ex) ex.innerHTML = updExtraHTML();
  if (S.view === 'settings' && S.update && S.update.state === 'downloaded' && S.modal === null) {
    /* nothing extra */
  }
}

function renderSettings() {
  const s = S.settings;
  const langOpts = LANGUAGES.map(([c, n]) => `<option value="${esc(c)}" ${c === S.lang ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const wpTiles = WALLPAPERS.map(
    (w) => `<div class="wp-tile t-${w} ${S.wallpaper.type === 'preset' && S.wallpaper.value === w ? 'selected' : ''}" data-act="set-wp" data-wp="${w}">${esc(t('wp_' + w))}</div>`
  ).join('');
  const customTile =
    S.wallpaper.type === 'image'
      ? `<div class="wp-tile custom selected" data-act="set-wp-custom" style="background-image:url('${S.wallpaper.dataUrl}')"></div>`
      : `<div class="wp-tile custom" data-act="set-wp-custom">${esc(t('settings_wallpaper_choose'))}</div>`;
  $('#view').innerHTML = `<div class="page-head"><h2 class="page-title">${esc(t('settings_title'))}</h2></div>
  <div class="settings-grid">
    <div class="col">
      <div class="card">
        <h3 class="section-title">${esc(t('settings_appearance'))}</h3>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_language'))}</div></div>
          <div class="set-control wide"><select id="set-lang" class="select">${langOpts}</select></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_sound_clicks'))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-sound" ${s.sound ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_accent'))}</div></div>
          <div class="set-control"><div class="accent-row">${['violet', 'blue', 'emerald', 'red']
            .map((a) => `<button class="accent-dot a-${a} ${(s.accent || 'violet') === a ? 'selected' : ''}" data-act="set-accent" data-accent="${a}" title="${esc(t('accent_' + a))}"></button>`)
            .join('')}</div></div>
        </div>
        <div style="margin-top:14px">
          <div class="set-label" style="margin-bottom:8px">${esc(t('settings_wallpaper'))}</div>
          <div class="wp-grid">${wpTiles}${customTile}</div>
          <div class="row" style="margin-top:8px">
            <span class="hint grow">${esc(t('settings_wallpaper_hint'))}</span>
            <button class="btn sm ghost" data-act="wp-reset">${esc(t('settings_wallpaper_reset'))}</button>
          </div>
        </div>
      </div>
      <div class="card">
        <h3 class="section-title">${esc(t('settings_game'))}</h3>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_ram'))}</div></div>
          <div class="set-control"><input id="set-ram" class="input" type="number" min="512" max="65536" step="256" value="${esc(s.ramMb)}" /></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_width'))} × ${esc(t('settings_height'))}</div></div>
          <div class="set-control"><div class="row"><input id="set-w" class="input" type="number" min="256" max="3840" value="${esc(s.width)}" /><input id="set-h" class="input" type="number" min="240" max="2160" value="${esc(s.height)}" /></div></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_jvm_args'))}</div></div>
          <div class="set-control wide"><input id="set-jvm" class="input" value="${esc(s.jvmArgs || '')}" placeholder="${esc(t('settings_jvm_args_placeholder'))}" /></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_isolation'))}</div><div class="set-sub">${esc(t('settings_isolation_hint'))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-isolation" ${s.isolation !== false ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_minimize'))}</div></div>
          <div class="set-control"><select id="set-minimize" class="select">
            <option value="taskbar" ${(s.minimizeOnLaunch || 'taskbar') === 'taskbar' ? 'selected' : ''}>${esc(t('settings_minimize_opt'))}</option>
            <option value="tray" ${s.minimizeOnLaunch === 'tray' ? 'selected' : ''}>${esc(t('settings_minimize_opt_tray'))}</option>
          </select></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_fps_overlay'))}</div><div class="set-sub">${esc(t('settings_fps_hint'))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-fps" ${s.fpsOverlay !== false ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_streamer'))}</div><div class="set-sub">${esc(t('settings_streamer_hint'))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-streamer" ${s.streamerMode ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
      </div>
      <div class="card">
        <h3 class="section-title">${esc(t('settings_java'))}</h3>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_java_auto'))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-autojava" ${s.autoJava !== false ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_java_manual'))}</div><div class="set-sub">${esc(t('settings_java_hint'))}</div></div>
          <div class="set-control" style="display:flex;flex-direction:column;gap:6px">
            <input id="set-javapath" class="input" value="${esc(s.javaPath || '')}" placeholder="C:\\...\\bin\\java.exe" />
            <div class="row"><button class="btn sm" data-act="java-browse">${esc(t('settings_java_browse'))}</button><button class="btn sm ghost" data-act="java-clear-path">${esc(t('settings_java_clear'))}</button></div>
          </div>
        </div>
        <div style="margin-top:12px">
          <div class="set-label" style="margin-bottom:8px">${esc(t('settings_java_detect'))}</div>
          <div id="java-list"><div class="hint">${esc(t('loading'))}</div></div>
        </div>
        <div class="java-dl-row">
          ${[8, 17, 21].map((m) => `<button class="btn sm" data-act="java-download" data-major="${m}">${esc(t('settings_java_download', { major: m }))}</button>`).join('')}
        </div>
        <div id="java-progress" data-task-slot class="inline-progress"></div>
      </div>
    </div>
    <div class="col">
      <div class="card">
        <h3 class="section-title">${esc(t('settings_updates'))}</h3>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_auto_update'))}</div><div class="set-sub">${esc(t('settings_about_version', { version: S.version }))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-autoupd" ${s.autoUpdate !== false ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
        <div class="row wrap" style="margin-top:12px">
          <button class="btn" data-act="update-check">${esc(t('settings_update_check'))}</button>
          <span class="hint" id="upd-status" style="flex:1">${esc(updStatusText())}</span>
        </div>
        <div id="upd-extra" class="inline-progress">${updExtraHTML()}</div>
      </div>
      <div class="card">
        <h3 class="section-title">CurseForge</h3>
        <div class="field"><label>${esc(t('settings_cf_key'))}</label><input id="set-cfkey" class="input" value="${esc(s.curseforgeKey || '')}" autocomplete="off" spellcheck="false" /></div>
        <div class="hint" style="margin-bottom:8px">${esc(t('settings_cf_key_hint'))}</div>
        <button class="btn sm" data-act="cf-get-key">${esc(t('settings_cf_get'))}</button>
      </div>
      <div class="card">
        <h3 class="section-title">${esc(t('settings_ms'))}</h3>
        <div class="field"><label>${esc(t('settings_ms_client'))}</label><input id="set-msclient" class="input" value="${esc(s.msClientId || '')}" placeholder="00000000-0000-0000-0000-000000000000" autocomplete="off" spellcheck="false" /></div>
        <div class="hint" style="margin-bottom:8px">${esc(t('settings_ms_hint'))}</div>
        <button class="btn sm" data-act="ms-portal">${esc(t('acc_ms_link'))}</button>
      </div>
      <div class="card">
        <h3 class="section-title">${esc(t('settings_discord'))}</h3>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_discord_rpc'))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-discordrpc" ${s.discordRpc !== false ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
        <div class="field" style="margin-top:12px"><label>${esc(t('settings_discord_id'))}</label><input id="set-discordid" class="input" value="${esc(s.discordClientId || '')}" placeholder="123456789012345678" autocomplete="off" spellcheck="false" /></div>
        <div class="hint">${esc(t('settings_discord_hint'))}</div>
      </div>
      <div class="card">
        <h3 class="section-title">${esc(t('settings_cbmod'))}</h3>
        <div class="set-row">
          <div><div class="set-sub">${esc(t('settings_cbmod_hint'))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-cbmod" ${s.cbModEnabled !== false ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_cbmod_zoom'))}</div></div>
          <div class="set-control"><input id="set-cbzoom" class="input" type="number" min="1.25" max="16" step="0.25" value="${esc(s.cbZoomFactor || 3)}" /></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_cbmod_key'))}</div></div>
          <div class="set-control"><input id="set-cbkey" class="input" maxlength="16" value="${esc(s.cbZoomKey || 'C')}" /></div>
        </div>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_cbmod_far'))}</div></div>
          <div class="set-control"><input id="set-cbfar" class="input" type="number" min="2" max="32" step="1" value="${esc(s.cbFarDistance || 24)}" /></div>
        </div>
      </div>
      <div class="card">
        <h3 class="section-title">${esc(t('settings_backups'))}</h3>
        <div class="set-row">
          <div><div class="set-label">${esc(t('settings_backups_auto'))}</div><div class="set-sub">${esc(t('settings_backups_hint'))}</div></div>
          <div class="set-control"><label class="toggle" style="justify-content:flex-end"><input type="checkbox" id="set-autobackup" ${s.autoBackup !== false ? 'checked' : ''}/><span class="track"></span></label></div>
        </div>
        <div class="row" style="margin:12px 0 10px"><button class="btn sm" data-act="backup-now">${esc(t('settings_backup_now'))}</button></div>
        <div id="backup-list"><div class="hint">${esc(t('loading'))}</div></div>
      </div>
      <div class="card">
        <h3 class="section-title">${esc(t('settings_data'))}</h3>
        <div class="row"><button class="btn sm" data-act="open-data">${esc(t('settings_open_data'))}</button></div>
        <div class="hint" style="margin-top:10px">${esc(t('settings_about_version', { version: S.version }))}</div>
      </div>
    </div>
  </div>`;
  bindSettings();
  loadJavaList();
  loadBackups();
}

async function loadBackups() {
  const el = $('#backup-list');
  if (!el) return;
  let list = [];
  try {
    list = await api.backups.list();
  } catch {}
  S.backups = list || [];
  const cur = $('#backup-list');
  if (!cur) return;
  if (!list.length) {
    cur.innerHTML = `<div class="hint">${esc(t('settings_backups_none'))}</div>`;
    return;
  }
  cur.innerHTML = list
    .map((b) => {
      let dateStr = '';
      try {
        dateStr = new Date(b.time).toLocaleString();
      } catch {}
      return `<div class="backup-item"><div class="info"><span class="bname" title="${esc(b.name)}">${esc(dateStr || b.name)}</span><span class="bsub">${esc(fmtBytes(b.size))}</span></div><button class="btn sm" data-act="backup-restore" data-name="${esc(b.name)}" data-date="${esc(dateStr)}">${esc(t('backup_restore'))}</button><button class="btn sm danger" data-act="backup-delete" data-name="${esc(b.name)}">${esc(t('instance_delete'))}</button></div>`;
    })
    .join('');
}

function bindSettings() {
  const on = (sel, ev, fn) => {
    const el = $(sel);
    if (el) el.addEventListener(ev, fn);
  };
  on('#set-lang', 'change', async (e) => {
    await pickLanguage(e.target.value, false);
  });
  on('#set-sound', 'change', async (e) => {
    S.settings.sound = e.target.checked;
    await api.settings.set({ sound: e.target.checked });
  });
  on('#set-ram', 'change', async (e) => {
    let v = parseInt(e.target.value, 10) || 4096;
    v = Math.max(512, Math.min(65536, v));
    e.target.value = v;
    S.settings.ramMb = v;
    await api.settings.set({ ramMb: v });
  });
  const onDim = (sel, key, min, max) => {
    on(sel, 'change', async (e) => {
      let v = parseInt(e.target.value, 10) || min;
      v = Math.max(min, Math.min(max, v));
      e.target.value = v;
      S.settings[key] = v;
      await api.settings.set({ [key]: v });
    });
  };
  onDim('#set-w', 'width', 256, 3840);
  onDim('#set-h', 'height', 240, 2160);
  on('#set-jvm', 'change', async (e) => {
    S.settings.jvmArgs = e.target.value.trim();
    await api.settings.set({ jvmArgs: S.settings.jvmArgs });
  });
  on('#set-isolation', 'change', async (e) => {
    S.settings.isolation = e.target.checked;
    await api.settings.set({ isolation: e.target.checked });
  });
  on('#set-autojava', 'change', async (e) => {
    S.settings.autoJava = e.target.checked;
    await api.settings.set({ autoJava: e.target.checked });
  });
  on('#set-javapath', 'change', async (e) => {
    S.settings.javaPath = e.target.value.trim();
    await api.settings.set({ javaPath: S.settings.javaPath });
    loadJavaList();
  });
  on('#set-autoupd', 'change', async (e) => {
    S.settings.autoUpdate = e.target.checked;
    await api.settings.set({ autoUpdate: e.target.checked });
  });
  on('#set-cfkey', 'change', async (e) => {
    S.settings.curseforgeKey = e.target.value.trim();
    await api.settings.set({ curseforgeKey: S.settings.curseforgeKey });
  });
  on('#set-msclient', 'change', async (e) => {
    S.settings.msClientId = e.target.value.trim();
    await api.settings.set({ msClientId: S.settings.msClientId });
  });
  on('#set-minimize', 'change', async (e) => {
    S.settings.minimizeOnLaunch = e.target.value === 'tray' ? 'tray' : 'taskbar';
    await api.settings.set({ minimizeOnLaunch: S.settings.minimizeOnLaunch });
  });
  on('#set-fps', 'change', async (e) => {
    S.settings.fpsOverlay = e.target.checked;
    await api.settings.set({ fpsOverlay: e.target.checked });
  });
  on('#set-streamer', 'change', async (e) => {
    S.settings.streamerMode = e.target.checked;
    await api.settings.set({ streamerMode: e.target.checked });
    updateAccountChip();
    renderSettings();
  });
  on('#set-discordrpc', 'change', async (e) => {
    S.settings.discordRpc = e.target.checked;
    await api.settings.set({ discordRpc: e.target.checked });
  });
  on('#set-discordid', 'change', async (e) => {
    S.settings.discordClientId = e.target.value.trim();
    await api.settings.set({ discordClientId: S.settings.discordClientId });
  });
  on('#set-autobackup', 'change', async (e) => {
    S.settings.autoBackup = e.target.checked;
    await api.settings.set({ autoBackup: e.target.checked });
  });
  on('#set-cbmod', 'change', async (e) => {
    S.settings.cbModEnabled = e.target.checked;
    await api.settings.set({ cbModEnabled: e.target.checked });
  });
  on('#set-cbzoom', 'change', async (e) => {
    let v = parseFloat(e.target.value);
    if (!isFinite(v)) v = 3;
    v = Math.max(1.25, Math.min(16, v));
    e.target.value = v;
    S.settings.cbZoomFactor = v;
    await api.settings.set({ cbZoomFactor: v });
  });
  on('#set-cbkey', 'change', async (e) => {
    const v = String(e.target.value || '').trim() || 'C';
    e.target.value = v;
    S.settings.cbZoomKey = v;
    await api.settings.set({ cbZoomKey: v });
  });
  on('#set-cbfar', 'change', async (e) => {
    let v = parseInt(e.target.value, 10);
    if (!isFinite(v)) v = 24;
    v = Math.max(2, Math.min(32, v));
    e.target.value = v;
    S.settings.cbFarDistance = v;
    await api.settings.set({ cbFarDistance: v });
  });
}

ACTIONS['set-accent'] = async (el) => {
  const accent = ['violet', 'blue', 'emerald', 'red'].includes(el.dataset.accent) ? el.dataset.accent : 'violet';
  S.settings.accent = accent;
  applyAccent();
  await api.settings.set({ accent });
  renderSettings();
};
ACTIONS['backup-now'] = async () => {
  try {
    const b = await api.backups.create();
    if (b) toast(t('backup_created') + ': ' + b.name, 'ok');
    else toast(t('backup_nothing'), 'err');
    loadBackups();
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['backup-restore'] = async (el) => {
  if (S.game.state === 'running') return;
  const ok = await confirmModal(t('backup_restore'), t('backup_restore_confirm', { date: el.dataset.date || el.dataset.name }), t('backup_restore'), true);
  if (!ok) return;
  try {
    await api.backups.restore(el.dataset.name);
    toast(t('backup_restored'), 'ok');
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['backup-delete'] = async (el) => {
  try {
    await api.backups.remove(el.dataset.name);
    loadBackups();
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};

ACTIONS['set-wp'] = async (el) => {
  const wp = el.dataset.wp;
  S.wallpaper = { type: 'preset', value: wp };
  applyBackground();
  await api.settings.set({ wallpaper: 'preset:' + wp });
  S.settings.wallpaper = 'preset:' + wp;
  renderSettings();
};
ACTIONS['set-wp-custom'] = async () => {
  try {
    const res = await api.app.pickWallpaper();
    if (!res) return;
    S.wallpaper = res;
    applyBackground();
    renderSettings();
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['wp-reset'] = async () => {
  const res = await api.app.clearWallpaper();
  S.wallpaper = res || { type: 'preset', value: 'nebula' };
  applyBackground();
  renderSettings();
};
ACTIONS['java-browse'] = async () => {
  try {
    const p = await api.java.browse();
    if (!p) return;
    S.settings.javaPath = p;
    await api.settings.set({ javaPath: p });
    renderSettings();
  } catch (e) {
    toast(errMsg(e), 'err');
  }
};
ACTIONS['java-clear-path'] = async () => {
  S.settings.javaPath = '';
  await api.settings.set({ javaPath: '' });
  renderSettings();
};
ACTIONS['java-download'] = async (el) => {
  const major = Number(el.dataset.major) || 21;
  S.task = null;
  const taskId = 'java-' + major + '-' + Date.now();
  try {
    await api.java.ensure({ major, taskId });
    S.task = null;
    toast(t('settings_java_ready', { major }), 'ok');
    loadJavaList();
  } catch (e) {
    S.task = null;
    toast(errMsg(e), 'err');
  }
};
ACTIONS['update-check'] = () => api.updater.check();
ACTIONS['update-restart'] = () => api.updater.install();
ACTIONS['open-data'] = () => api.app.openDataFolder();
ACTIONS['ms-portal'] = () => api.app.openExternal('https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade');

async function loadJavaList() {
  const el = $('#java-list');
  if (!el) return;
  let list = [];
  try {
    list = await api.java.list();
  } catch {}
  if (!$('#java-list')) return;
  if (!list.length) {
    $('#java-list').innerHTML = `<div class="hint">${esc(t('settings_java_none'))}</div>`;
    return;
  }
  $('#java-list').innerHTML = list
    .map(
      (j) => `<div class="java-item"><span class="badge">Java ${esc(j.major)}</span><span class="p" title="${esc(j.path)}">${esc(j.path)}</span>${j.managed ? `<span class="badge ok">${esc(t('settings_java_managed'))}</span>` : ''}</div>`
    )
    .join('');
}

/* ================= ACCOUNTS MODAL ================= */
async function refreshAccounts() {
  const st = await api.accounts.list();
  S.accounts = st.accounts;
  S.activeId = st.activeId;
  updateAccountChip();
}

function stopMsPolling() {
  if (msPollTimer) {
    clearTimeout(msPollTimer);
    msPollTimer = null;
  }
}

function openAccountsModal(kind) {
  if (kind) accState.kind = kind;
  accState.error = null;
  accState.busy = false;
  accState.elyby2fa = false;
  accState.ms = null;
  stopMsPolling();
  renderAccountsModal();
}

function renderAccountsModal() {
  const list = S.accounts
    .map(
      (a) => `<div class="acc-item ${a.id === S.activeId ? 'active' : ''}">
        ${avatarHTML(a)}
        <div class="who"><div class="nm">${esc(maskName(a.username))}</div><div class="tp">${esc(t('acc_' + a.type))}${a.id === S.activeId ? ' • ' + esc(t('acc_active')) : ''}</div></div>
        ${a.id !== S.activeId ? `<button class="btn sm" data-act="acc-use" data-id="${esc(a.id)}">${esc(t('acc_switch'))}</button>` : ''}
        <button class="btn sm danger" data-act="acc-logout" data-id="${esc(a.id)}">${esc(t('acc_logout'))}</button>
      </div>`
    )
    .join('');
  const kinds = [
    ['offline', 'acc_offline'],
    ['elyby', 'acc_elyby'],
    ['microsoft', 'acc_microsoft'],
  ];
  let pane = '';
  if (accState.kind === 'offline') {
    pane = `<div class="hint" style="margin-bottom:10px">${esc(t('acc_offline_note'))}</div>
      <div class="field"><label>${esc(t('acc_nickname'))}</label><input id="acc-nick" class="input" maxlength="16" placeholder="${esc(t('acc_nickname_hint'))}" value="${esc(accState.nick)}" /></div>
      ${accState.error ? `<div class="inline-error">${esc(accState.error)}</div>` : ''}
      <button class="btn primary" style="margin-top:4px" data-act="acc-offline-add">${esc(t('acc_offline_add'))}</button>`;
  } else if (accState.kind === 'elyby') {
    pane = `<div class="hint" style="margin-bottom:10px">${esc(t('acc_elyby_note'))}</div>
      <div class="field"><label>${esc(t('acc_email'))}</label><input id="acc-email" class="input" autocomplete="username" value="${esc(accState.email)}" /></div>
      <div class="field"><label>${esc(t('acc_password'))}</label><input id="acc-pass" type="password" class="input" autocomplete="current-password" value="${esc(accState.password)}" /></div>
      ${accState.elyby2fa ? `<div class="field"><label>${esc(t('acc_totp'))}</label><input id="acc-totp" class="input" maxlength="6" placeholder="123456" value="${esc(accState.totp)}" /><div class="hint">${esc(t('acc_totp_hint'))}</div></div>` : ''}
      ${accState.error ? `<div class="inline-error">${esc(accState.error)}</div>` : ''}
      <div class="row wrap" style="margin-top:12px">
        <button class="btn primary" data-act="acc-elyby-login" ${accState.busy ? 'disabled' : ''}>${accState.busy ? '<span class="spinner"></span>' : ''}${esc(t('acc_signin'))}</button>
        <a class="acc-link" data-act="acc-elyby-register">${esc(t('acc_signup_elyby'))}</a>
      </div>`;
  } else {
    if (!String(S.settings.msClientId || '').trim()) {
      pane = `<div class="hint" style="margin-bottom:10px">${esc(t('acc_ms_note'))}</div>
        <div class="inline-error">${esc(t('acc_ms_no_client'))}</div>
        <button class="btn primary" style="margin-top:12px" data-act="acc-open-settings">${esc(t('acc_open_settings'))}</button>`;
    } else if (!accState.ms) {
      pane = `<div class="hint" style="margin-bottom:10px">${esc(t('acc_ms_note'))}</div>
        ${accState.error ? `<div class="inline-error">${esc(accState.error)}</div>` : ''}
        <button class="btn primary" style="margin-top:6px" data-act="acc-ms-start" ${accState.busy ? 'disabled' : ''}>${accState.busy ? '<span class="spinner"></span>' : ''}${esc(t('acc_signin_ms'))}</button>`;
    } else {
      const ms = accState.ms;
      pane = `<div class="ms-code-box">
          <div class="hint">${esc(t('acc_ms_open'))}</div>
          <div class="ms-code">${esc(ms.userCode)}</div>
          <div class="row" style="justify-content:center">
            <button class="btn sm" data-act="acc-ms-copy">${esc(t('acc_ms_copy'))}</button>
            <button class="btn sm" data-act="acc-ms-link">${esc(t('acc_ms_link'))}</button>
          </div>
          <div class="ms-wait"><span class="spinner"></span>${esc(t('acc_ms_waiting'))}</div>
          ${accState.error ? `<div class="inline-error">${esc(accState.error)}</div>` : ''}
        </div>`;
    }
  }
  openModal(
    `
    <div class="modal-head"><div class="modal-title">${esc(t('acc_title'))}</div><button class="modal-close" data-act="modal-close">×</button></div>
    <div>${list || `<div class="hint" style="margin-bottom:6px">${esc(t('home_no_account'))}</div>`}</div>
    <div class="acc-tabs">${kinds.map(([k, key]) => `<button class="btn sm ${accState.kind === k ? 'active-tab' : ''}" data-act="acc-kind" data-kind="${k}">${esc(t(key))}</button>`).join('')}</div>
    <div class="acc-pane">${pane}</div>`,
    { name: 'accounts' }
  );
  const nick = $('#acc-nick');
  if (nick) nick.addEventListener('input', (e) => (accState.nick = e.target.value));
  const em = $('#acc-email');
  if (em) em.addEventListener('input', (e) => (accState.email = e.target.value));
  const pw = $('#acc-pass');
  if (pw) pw.addEventListener('input', (e) => (accState.password = e.target.value));
  const tt = $('#acc-totp');
  if (tt) tt.addEventListener('input', (e) => (accState.totp = e.target.value));
}

ACTIONS['acc-kind'] = (el) => {
  accState.kind = el.dataset.kind;
  accState.error = null;
  accState.elyby2fa = false;
  accState.busy = false;
  accState.ms = null;
  stopMsPolling();
  renderAccountsModal();
};
ACTIONS['acc-use'] = async (el) => {
  await api.accounts.setActive(el.dataset.id);
  await refreshAccounts();
  if (S.view === 'home') renderHome();
  if (S.view === 'skins') renderSkins();
  toast(t('toast_saved'), 'ok');
};
ACTIONS['acc-logout'] = async (el) => {
  await api.accounts.remove(el.dataset.id);
  await refreshAccounts();
  if (S.view === 'home') renderHome();
  if (S.view === 'skins') renderSkins();
  renderAccountsModal();
};
ACTIONS['acc-offline-add'] = async () => {
  try {
    await api.accounts.addOffline(accState.nick);
    accState.nick = '';
    accState.error = null;
    await refreshAccounts();
    if (S.view === 'home') renderHome();
    if (S.view === 'skins') renderSkins();
    renderAccountsModal();
  } catch (e) {
    const m = errMsg(e);
    accState.error = /Nickname must be/i.test(m) ? t('acc_invalid_nick') : m;
    renderAccountsModal();
  }
};
ACTIONS['acc-elyby-login'] = async () => {
  if (accState.busy) return;
  accState.busy = true;
  accState.error = null;
  renderAccountsModal();
  try {
    await api.accounts.elybyLogin({ email: accState.email, password: accState.password, totp: accState.elyby2fa ? accState.totp : '' });
    accState.busy = false;
    accState.elyby2fa = false;
    accState.password = '';
    accState.totp = '';
    accState.error = null;
    await refreshAccounts();
    if (S.view === 'home') renderHome();
    if (S.view === 'skins') renderSkins();
    renderAccountsModal();
  } catch (e) {
    accState.busy = false;
    const m = errMsg(e);
    if (/Two-factor|2FA/i.test(m)) {
      accState.elyby2fa = true;
      accState.error = null;
    } else {
      accState.error = `${t('acc_elyby_failed')}: ${m}`;
    }
    renderAccountsModal();
  }
};
ACTIONS['acc-elyby-register'] = () => api.app.openExternal('https://ely.by/registration');
ACTIONS['acc-ms-start'] = async () => {
  if (accState.busy) return;
  accState.busy = true;
  accState.error = null;
  renderAccountsModal();
  try {
    const dev = await api.accounts.msStart();
    accState.ms = dev;
    accState.busy = false;
    renderAccountsModal();
    api.app.openExternal(dev.verificationUri);
    startMsPolling(dev);
  } catch (e) {
    accState.busy = false;
    accState.error = errMsg(e);
    renderAccountsModal();
  }
};
ACTIONS['acc-ms-copy'] = async () => {
  if (accState.ms && (await copyText(accState.ms.userCode))) toast(t('copied'), 'ok');
};
ACTIONS['acc-ms-link'] = () => {
  if (accState.ms) api.app.openExternal(accState.ms.verificationUri);
};
ACTIONS['acc-open-settings'] = () => {
  closeModal();
  go('settings');
};

function startMsPolling(dev) {
  stopMsPolling();
  let interval = Math.max(3, dev.interval || 5) * 1000;
  const deadline = Date.now() + (dev.expiresIn || 900) * 1000;
  const tick = async () => {
    if (!accState.ms || accState.ms.deviceCode !== dev.deviceCode) return;
    if (Date.now() > deadline) {
      accState.ms = null;
      accState.error = t('acc_ms_expired');
      if (S.modal === 'accounts') renderAccountsModal();
      return;
    }
    try {
      const r = await api.accounts.msPoll(dev.deviceCode);
      if (!accState.ms) return;
      if (r.status === 'pending') {
        msPollTimer = setTimeout(tick, interval);
      } else if (r.status === 'slow_down') {
        interval += 5000;
        msPollTimer = setTimeout(tick, interval);
      } else if (r.status === 'done') {
        accState.ms = null;
        accState.error = null;
        await refreshAccounts();
        if (S.view === 'home') renderHome();
        if (S.view === 'skins') renderSkins();
        if (S.modal === 'accounts') renderAccountsModal();
        toast(t('toast_saved'), 'ok');
      } else {
        accState.ms = null;
        accState.error = t(r.status === 'declined' ? 'acc_ms_declined' : 'acc_ms_expired');
        if (S.modal === 'accounts') renderAccountsModal();
      }
    } catch (e) {
      const m = errMsg(e);
      accState.ms = null;
      accState.error = /does not own Minecraft/i.test(m) ? t('acc_ms_not_owned') : `${t('acc_ms_failed')}: ${m}`;
      if (S.modal === 'accounts') renderAccountsModal();
    }
  };
  msPollTimer = setTimeout(tick, interval);
}

/* ================= SECRET ================= */
function renderSecret() {
  $('#view').innerHTML = `<div class="secret-wrap"><div class="secret-card">
    <div class="secret-glyph">✦</div>
    <h2>${esc(t('secret_title'))}</h2>
    <p>${esc(t('secret_text1'))}</p>
    <p class="vibe">${esc(t('secret_text2'))}</p>
    <p>${esc(t('secret_text3'))}</p>
    <div class="ver">${esc(t('settings_about_version', { version: S.version }))}</div>
  </div></div>`;
}

function bindLogoSecret() {
  const logo = $('#logo');
  if (!logo) return;
  logo.addEventListener('click', () => {
    const now = Date.now();
    S.logoTimes = S.logoTimes.filter((ts) => now - ts < 4000);
    S.logoTimes.push(now);
    if (S.logoTimes.length >= 12) {
      S.logoTimes = [];
      go('secret');
      clickSound();
    }
  });
}

/* ================= API events ================= */
function bindApiEvents() {
  api.on('task:progress', (p) => {
    S.task = p;
    paintTask();
  });
  api.on('task:error', (p) => {
    if (S.task && S.task.id === p.id) {
      S.task = null;
      paintTask();
    }
  });
  api.on('task:done', (p) => {
    if (S.task && S.task.id === p.id) {
      S.task = Object.assign({}, S.task, { stage: 'done', percent: 100 });
      paintTask();
      setTimeout(() => {
        if (S.task && S.task.id === p.id) {
          S.task = null;
          paintTask();
        }
      }, 450);
    }
  });
  api.on('game:state', (p) => {
    if (p.state === 'running') {
      const wasLaunching = S.game.state === 'launching';
      S.game = { state: 'running', instanceId: p.instanceId, tail: [] };
      if (wasLaunching) {
        const inst = activeInstance();
        if (!inst || inst.id === p.instanceId) {
          if (S.settings.minimizeOnLaunch === 'tray') api.window.hide();
          else api.window.minimize();
        }
        const launched = S.instances.find((i) => i.id === p.instanceId);
        notify('CBlauncher', `${t('home_running')}${launched ? ': ' + launched.name : ''}`);
      }
      if (S.view === 'home') renderHomeDynamic();
    } else if (p.state === 'exited') {
      S.task = null;
      if (S.stopping) {
        S.stopping = false;
        S.game = { state: 'idle' };
        if (S.view === 'home') renderHomeDynamic();
        return;
      }
      S.game = { state: 'exited', code: p.code, crash: p.crash || null, tail: p.tail || [], instanceId: p.instanceId };
      if (p.crash) {
        toast(t('home_crashed'), 'err');
        notify('CBlauncher', t('home_crashed'));
      } else {
        toast(t('home_exited', { code: p.code }), p.code === 0 ? 'ok' : 'err');
        notify('CBlauncher', t('home_exited', { code: p.code }));
      }
      if (S.view === 'home') renderHomeDynamic();
      if (S.view === 'logs') renderLogs();
    } else if (p.state === 'error') {
      S.task = null;
      S.game = { state: 'idle' };
      toast(p.error || t('fatal_error'), 'err');
      if (S.view === 'home') renderHomeDynamic();
    }
  });
  api.on('auth:changed', (p) => {
    S.accounts = p.accounts || [];
    S.activeId = p.activeId || null;
    updateAccountChip();
    loadAvatars();
  });
  api.on('update:status', (p) => {
    const prev = S.update ? S.update.state : 'idle';
    S.update = p;
    if (p.state === 'available' && S.settings.autoUpdate && !S.autoDownloaded) {
      S.autoDownloaded = true;
      api.updater.download();
    }
    if (p.state === 'downloaded' && prev !== 'downloaded') toast(t('settings_update_ready'), 'ok');
    paintUpdate();
  });
}

/* ================= boot ================= */
async function boot() {
  $('#win-min').addEventListener('click', () => api.window.minimize());
  $('#win-max').addEventListener('click', () => api.window.maximize());
  $('#win-close').addEventListener('click', () => api.window.close());
  document.addEventListener('click', (e) => {
    if (e.target.closest('button, .wp-tile, .lang-item, .nav-item, .account-chip, .hero-account-card')) clickSound();
  });
  bindLogoSecret();
  bindApiEvents();

  const info = await api.app.info();
  S.settings = info.settings || {};
  S.accounts = (info.accounts && info.accounts.accounts) || [];
  S.activeId = (info.accounts && info.accounts.activeId) || null;
  S.instances = info.instances || [];
  S.running = info.running || null;
  S.version = info.version || '1.0.0';
  if (!S.settings.activeInstanceId && S.instances.length) S.settings.activeInstanceId = S.instances[0].id;
  try {
    S.wallpaper = (await api.app.wallpaper()) || S.wallpaper;
  } catch {}
  applyAccent();
  applyBackground();
  try {
    S.update = (await api.updater.state()) || { state: 'idle' };
  } catch {}

  if (!S.settings.language) {
    showLangScreen();
  } else {
    await loadLocale(S.settings.language);
    await enterShell();
  }

  // test / automation hooks
  window.__ui = {
    go,
    state: () => S,
    setLang: async (lang) => {
      await api.settings.set({ language: lang });
      S.settings.language = lang;
      await loadLocale(lang);
      $('#lang-screen').classList.add('hidden');
      if ($('#shell').classList.contains('hidden')) await enterShell();
      else {
        renderNav();
        updateAccountChip();
        renderView();
      }
    },
    exec: (action, data) => ACTIONS[action] && ACTIONS[action]({ dataset: data || {}, value: '' }),
  };
}

boot().catch((e) => {
  console.error('boot failed', e);
  document.body.innerHTML = `<div style="padding:40px;color:#fff;font-family:Consolas,monospace">CBlauncher failed to start: ${esc(e && e.message)}</div>`;
});
