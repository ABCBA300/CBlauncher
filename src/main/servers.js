const net = require('net');

function writeVarInt(value) {
  const bytes = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function readVarInt(buf, offset) {
  let value = 0;
  let size = 0;
  while (true) {
    if (offset + size >= buf.length) return null;
    const b = buf[offset + size];
    value |= (b & 0x7f) << (7 * size);
    size++;
    if (size > 5) return { error: true };
    if ((b & 0x80) === 0) break;
  }
  return { value, size };
}

function packet(id, payload) {
  const data = Buffer.concat([writeVarInt(id), payload]);
  return Buffer.concat([writeVarInt(data.length), data]);
}

function packString(str) {
  const b = Buffer.from(str, 'utf8');
  return Buffer.concat([writeVarInt(b.length), b]);
}

function flattenMotd(d) {
  if (!d) return '';
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) return d.map(flattenMotd).join('');
  let s = d.text || '';
  if (d.extra) s += d.extra.map(flattenMotd).join('');
  return s;
}

function parseAddress(address) {
  let host = String(address || '').trim();
  let port = 25565;
  const m = host.match(/^(.*):(\d+)$/);
  if (m) {
    host = m[1];
    port = parseInt(m[2], 10);
  }
  return { host, port };
}

function ping(address, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const { host, port } = parseAddress(address);
    if (!host) return resolve({ online: false, error: 'Empty address' });
    const started = Date.now();
    let settled = false;
    const chunks = [];
    const socket = net.connect({ host, port });
    const done = (result) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {}
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => done({ online: false, error: 'timeout' }));
    socket.on('error', (e) => done({ online: false, error: e.code || e.message }));
    socket.on('connect', () => {
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(port);
      const hs = packet(0x00, Buffer.concat([writeVarInt(47), packString(host), portBuf, writeVarInt(1)]));
      socket.write(hs);
      socket.write(packet(0x00, Buffer.alloc(0)));
    });
    socket.on('data', (d) => {
      chunks.push(d);
      try {
        const buf = Buffer.concat(chunks);
        const len = readVarInt(buf, 0);
        if (!len || len.error) return;
        if (buf.length < len.size + len.value) return;
        let off = len.size;
        const pid = readVarInt(buf, off);
        if (!pid || pid.error) return;
        off += pid.size;
        if (pid.value !== 0x00) return done({ online: false, error: 'bad packet' });
        const jl = readVarInt(buf, off);
        if (!jl || jl.error) return;
        off += jl.size;
        if (buf.length < off + jl.value) return;
        const json = JSON.parse(buf.slice(off, off + jl.value).toString('utf8'));
        done({
          online: true,
          ping: Date.now() - started,
          version: (json.version && json.version.name) || '',
          protocol: (json.version && json.version.protocol) || 0,
          players: { online: (json.players && json.players.online) || 0, max: (json.players && json.players.max) || 0 },
          description: flattenMotd(json.description).slice(0, 300),
        });
      } catch {
        // wait for more data
      }
    });
  });
}

module.exports = { ping, parseAddress };
