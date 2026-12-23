// Generates algorithmic "joke" locales from en.json: binary, cipher (ROT13), reversed, leet, pirate, emoji.
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'src', 'renderer', 'locales');
const en = JSON.parse(fs.readFileSync(path.join(dir, 'en.json'), 'utf8'));

function mapText(value, fn) {
  // keep {placeholders} verbatim, transform the rest
  return String(value)
    .split(/(\{\w+\})/g)
    .map((part) => (/^\{\w+\}$/.test(part) ? part : fn(part)))
    .join('');
}

function rot13(s) {
  return s.replace(/[a-zA-Z]/g, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function binary(s) {
  const bytes = Buffer.from(s, 'utf8');
  return Array.from(bytes)
    .map((b) => b.toString(2).padStart(8, '0'))
    .join(' ');
}

function reverse(s) {
  return Array.from(s).reverse().join('');
}

function leet(s) {
  const m = { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7', g: '9', l: '1', b: '8', A: '4', E: '3', I: '1', O: '0', S: '5', T: '7', G: '9', L: '1', B: '8' };
  return s.replace(/[aeiostglbAEIOSTGLB]/g, (c) => m[c] || c);
}

const PIRATE = {
  is: 'be', are: 'be', am: 'be', was: 'were', you: 'ye', your: 'yer', yours: 'yers', yourself: 'yerself',
  friend: 'matey', friends: 'mateys', hello: 'ahoy', hi: 'ahoy', hey: 'ahoy', yes: 'aye', no: 'nay',
  the: "th'", this: 'dis', that: 'dat', them: 'dem', there: 'thar', their: 'thar', these: 'dese', those: 'dose',
  with: 'wit', of: "o'", for: 'fer', to: 'ter', and: "an'", everything: "everythin'", nothing: "nothin'",
  something: "somethin'", thing: "thin'", because: "'cause", before: 'afore', after: 'aft', never: "ne'er",
  ever: "e'er", over: "o'er", through: "thro'", though: "tho'", people: 'scallywags', man: 'matey', men: 'mateys',
  boy: 'lad', girl: 'lass', money: 'gold', drink: 'grog', food: 'grub', error: 'mutiny', crash: 'shipwreck',
  game: 'voyage', play: 'sail', stop: 'heave to', go: 'sail', run: 'sail', fast: 'full sail', very: 'mighty',
  really: 'truly', good: 'fine', great: 'grand', big: 'mighty', small: 'tiny', happy: 'jolly', bad: 'scurvy',
  save: 'stow', delete: 'keelhaul', open: 'unlock', close: 'batten down', download: 'plunder', search: 'scour',
  settings: "riggin'", language: 'tongue', account: 'quartermaster', accounts: 'quartermasters', server: 'port',
  servers: 'ports', world: 'island', worlds: 'islands', skin: 'flag', skins: 'flags', mod: 'cargo', mods: 'cargo',
  log: 'logbook', logs: 'logbooks', version: 'chart', backup: 'buried treasure', backups: 'buried treasures',
  find: 'spy', found: 'spied', hidden: 'buried', secret: 'treasure', window: 'ship', windows: 'ships', add: 'loot',
  remove: 'scuttle', please: 'if ye please', want: 'crave', need: 'be needin', not: "n't", it: "it", its: "its",
  all: 'all hands', where: 'whar', what: 'what be', who: 'who be', why: 'why be', how: 'how be', can: 'kin',
  could: 'could', will: 'shall', would: 'wouldst', should: 'shouldst', do: 'do', does: 'does', did: 'did',
  have: 'have', has: 'has', had: 'had', be: 'be', been: 'been', new: 'fresh', old: 'ancient', here: 'hyar',
  now: 'now', soon: 'soon', always: 'evermore', away: 'aboard', off: 'aboard', on: 'aboard', back: 'aft',
  up: 'aloft', down: 'below', out: 'overboard', in: 'aboard', into: 'aboard', from: 'from', about: 'about',
  one: 'one', two: 'two', zero: 'nil', first: 'first', last: 'last', next: 'next', other: 'other', more: 'more',
  less: 'less', maximum: 'aplenty', minimum: 'scant', memory: 'hold', speed: 'speed', sound: 'shanty',
  music: 'shanty', image: 'portrait', images: 'portraits', file: 'scroll', files: 'scrolls', folder: 'chest',
  name: 'flag', size: 'girth', width: 'beam', height: 'mast', java: 'Java', javaScript: 'JavaScript',
};

function pirate(s) {
  return s.replace(/\b[A-Za-z']+\b/g, (w) => {
    const low = w.toLowerCase();
    if (!(low in PIRATE)) return w;
    const rep = PIRATE[low];
    if (w[0] === w[0].toUpperCase() && w[0] !== w[0].toLowerCase()) return rep.charAt(0).toUpperCase() + rep.slice(1);
    return rep;
  });
}

const EMOJI = {
  play: '▶️', stop: '⏹️', cancel: '❌', close: '❌', delete: '🗑️', save: '💾', create: '✨', confirm: '✅',
  yes: '✅', no: '🚫', error: '💥', loading: '⏳', search: '🔍', download: '⬇️', copy: '📋', remove: '🧹',
  add: '➕', name: '🏷️', version: '📌', home: '🏠', instances: '📦', instance: '📦', mods: '🧩', mod: '🧩',
  skins: '🎭', skin: '🎭', servers: '🌐', server: '🌐', logs: '📜', log: '📜', settings: '⚙️', language: '🌍',
  languages: '🌍', sound: '🔊', wallpaper: '🖼️', game: '🎮', memory: '🧠', java: '☕', updates: '🔄',
  update: '🔄', data: '💼', files: '📁', file: '📁', folder: '📂', account: '👤', accounts: '👤',
  nickname: '🏷️', password: '🔑', email: '📧', login: '➡️', logout: '🚪', online: '🟢', offline: '🔴',
  players: '👥', player: '👤', ping: '⚡', world: '🌍', worlds: '🌍', backup: '💾', backups: '💾',
  streamer: '🎥', discord: '🎮', fps: '📈', tray: '📥', quit: '🚪', install: '⬇️', installed: '✅',
  crash: '💥', crashes: '💥', success: '🎉', ok: '👌', back: '🔙', refresh: '🔄', window: '🪟',
  width: '↔️', height: '↕️', auto: '🤖', local: '📌', global: '🌐', default: '⬜', custom: '🎨',
  light: '💡', dark: '🌑', fast: '⚡', slow: '🐢', good: '👍', bad: '👎', new: '🆕', old: '🕰️',
  all: '💯', none: '🚫', unknown: '❓', time: '⏰', date: '📅', type: '🔤', list: '📋', page: '📄',
  next: '➡️', previous: '⬅️', up: '⬆️', down: '⬇️', left: '⬅️', right: '➡️', top: '🔝', bottom: '🔚',
};

function emoji(s) {
  return s.replace(/\b[A-Za-z]+\b/g, (w) => {
    const low = w.toLowerCase();
    return low in EMOJI ? EMOJI[low] : w;
  });
}

const variants = {
  bin: binary,
  cipher: rot13,
  reverse: reverse,
  leet: leet,
  pirate: pirate,
  emoji: emoji,
};

for (const [code, fn] of Object.entries(variants)) {
  const out = {};
  for (const [k, v] of Object.entries(en)) out[k] = mapText(v, fn);
  fs.writeFileSync(path.join(dir, `${code}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(code, '->', Object.keys(out).length, 'keys | sample play:', JSON.stringify(out.play).slice(0, 60));
}
