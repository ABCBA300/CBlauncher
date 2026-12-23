// Resolves Mojmap names to Fabric intermediary ids using client.txt (proguard) + mappings.tiny (tiny v1).
const fs = require('fs');
const path = require('path');

const WORK = path.join(__dirname, '..', '..', '.tools', 'modwork');

const PRIM = { void: 'V', boolean: 'Z', byte: 'B', char: 'C', short: 'S', int: 'I', long: 'J', float: 'F', double: 'D' };

function javaTypeToJvm(t) {
  t = t.trim();
  let dims = 0;
  while (t.endsWith('[]')) {
    dims++;
    t = t.slice(0, -2).trim();
  }
  let base;
  if (PRIM[t]) base = PRIM[t];
  else base = 'L' + t.replace(/\./g, '/') + ';';
  return '['.repeat(dims) + base;
}

function parseMojmap() {
  const lines = fs.readFileSync(path.join(WORK, 'client.txt'), 'utf8').split(/\r?\n/);
  const classes = {};
  let cur = null;
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const cm = /^(\S+) -> (\S+):$/.exec(line);
    if (cm) {
      cur = { moj: cm[1], obf: cm[2], members: [] };
      classes[cm[1]] = cur;
      continue;
    }
    if (!cur || !/^    /.test(line)) continue;
    const s = line.trim();
    if (s.startsWith('#')) continue;
    const arrow = s.lastIndexOf(' -> ');
    if (arrow < 0) continue;
    const left = s.slice(0, arrow);
    const obfName = s.slice(arrow + 4);
    if (left.includes('(')) {
      const sig = left.replace(/^\d+:\d+:/, '');
      const sp = sig.indexOf(' ');
      const ret = sig.slice(0, sp);
      const rest = sig.slice(sp + 1);
      const p = rest.indexOf('(');
      const name = rest.slice(0, p);
      const args = rest.slice(p + 1, rest.lastIndexOf(')'));
      const argList = args ? args.split(',') : [];
      const desc = `(${argList.map(javaTypeToJvm).join('')})${javaTypeToJvm(ret)}`;
      cur.members.push({ kind: 'method', name, desc, argList, ret, obfName });
    } else {
      const sp = left.indexOf(' ');
      const type = left.slice(0, sp);
      cur.members.push({ kind: 'field', name: left.slice(sp + 1), desc: javaTypeToJvm(type), type, obfName });
    }
  }
  return classes;
}

function parseTiny() {
  const lines = fs.readFileSync(path.join(WORK, 'mappings.tiny'), 'utf8').split(/\r?\n/);
  const obfToInter = {};
  const members = {};
  for (const line of lines) {
    const p = line.split('\t');
    if (p[0] === 'CLASS') obfToInter[p[1]] = p[2];
    else if (p[0] === 'FIELD' || p[0] === 'METHOD') members[`${p[0]}|${p[1]}|${p[3]}|${p[2]}`] = p[4];
  }
  return { obfToInter, members };
}

const moj = parseMojmap();
const tiny = parseTiny();

function mojDescToObf(desc) {
  return desc.replace(/L([\w$/]+);/g, (m, cls) => {
    const mojName = cls.replace(/\//g, '.');
    const c = moj[mojName];
    return c ? `L${c.obf};` : m;
  });
}
function obfDescToInter(desc) {
  return desc.replace(/L([\w$]+);/g, (m, cls) => {
    const inter = tiny.obfToInter[cls];
    return inter ? `L${inter};` : m;
  });
}

function resolveMethod(mojClass, name, arity) {
  const c = moj[mojClass];
  if (!c) return { error: 'class not found ' + mojClass };
  const cands = c.members.filter((m) => m.kind === 'method' && m.name === name && (arity == null || m.argList.length === arity));
  const matches = cands.map((m) => {
    const obfDesc = mojDescToObf(m.desc);
    const interName = tiny.members[`METHOD|${c.obf}|${m.obfName}|${obfDesc}`];
    const interDesc = obfDescToInter(obfDesc);
    return { interClass: tiny.obfToInter[c.obf], interName, interDesc, params: m.argList, ret: m.ret, obfName: m.obfName };
  });
  return { mojClass, interClass: tiny.obfToInter[c.obf], matches };
}

function resolveField(mojClass, name) {
  const c = moj[mojClass];
  if (!c) return { error: 'class not found ' + mojClass };
  const cands = c.members.filter((m) => m.kind === 'field' && m.name === name);
  const matches = cands.map((m) => {
    const obfDesc = mojDescToObf(m.desc);
    const interName = tiny.members[`FIELD|${c.obf}|${m.obfName}|${obfDesc}`];
    const interDesc = obfDescToInter(obfDesc);
    return { interClass: tiny.obfToInter[c.obf], interName, interDesc, type: m.type, obfName: m.obfName };
  });
  return { mojClass, interClass: tiny.obfToInter[c.obf], matches };
}

if (require.main === module) {
  const queries = [
    ['method', 'net.minecraft.client.Minecraft', 'getInstance', 0],
    ['method', 'net.minecraft.client.Minecraft', 'getWindow', 0],
    ['method', 'net.minecraft.client.Minecraft', 'tick', 0],
    ['field', 'net.minecraft.client.Minecraft', 'options'],
    ['method', 'net.minecraft.client.renderer.GameRenderer', 'getFov', 3],
    ['method', 'net.minecraft.client.renderer.GameRenderer', 'getRenderDistance', 0],
    ['field', 'net.minecraft.client.Options', 'renderDistance'],
    ['method', 'net.minecraft.client.Options', 'renderDistance', 0],
    ['method', 'net.minecraft.client.Options', 'getEffectiveRenderDistance', 0],
    ['method', 'net.minecraft.client.OptionInstance', 'set', 1],
    ['method', 'net.minecraft.client.OptionInstance', 'get', 0],
    ['method', 'com.mojang.blaze3d.platform.Window', 'getWindow', 0],
    ['method', 'com.mojang.blaze3d.platform.InputConstants', 'isKeyDown', 2],
    ['method', 'net.minecraft.client.MouseHandler', 'onScroll', 3],
  ];
  for (const q of queries) {
    const r = q[0] === 'field' ? resolveField(q[1], q[2]) : resolveMethod(q[1], q[2], q[3]);
    console.log(JSON.stringify(r));
  }
}

module.exports = { moj, tiny, resolveMethod, resolveField };
