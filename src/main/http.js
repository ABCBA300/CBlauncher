const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UA = 'CBlauncher/1.0.0 (https://github.com/CBlauncher/CBlauncher)';
// Some mirror WAFs (e.g. cernet/nyist) block non-browser User-Agents with 403
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rawFetch(url, opts = {}, timeoutMs = 30000) {
  const headers = Object.assign({ 'User-Agent': UA }, opts.headers || {});
  return fetch(url, Object.assign({}, opts, { headers, signal: AbortSignal.timeout(timeoutMs) }));
}

async function httpError(res) {
  let text = '';
  try {
    text = await res.text();
  } catch {}
  const err = new Error(`HTTP ${res.status} ${res.statusText || ''}${text ? ' — ' + text.slice(0, 300) : ''}`.trim());
  err.status = res.status;
  err.body = text;
  return err;
}

async function fetchJson(url, opts = {}) {
  const res = await rawFetch(url, opts, opts.timeout || 30000);
  if (!res.ok) throw await httpError(res);
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  return JSON.parse(text);
}

async function fetchText(url, opts = {}) {
  const res = await rawFetch(url, opts, opts.timeout || 30000);
  if (!res.ok) throw await httpError(res);
  return res.text();
}

function sha1File(file) {
  return new Promise((resolve) => {
    try {
      const h = crypto.createHash('sha1');
      const s = fs.createReadStream(file);
      s.on('data', (d) => h.update(d));
      s.on('end', () => resolve(h.digest('hex')));
      s.on('error', () => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

async function downloadToFile(input, dest, opts = {}) {
  const urls = Array.isArray(input) ? input : [input];
  const { sha1, size, onBytes } = opts;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) {
    const st = fs.statSync(dest);
    if (size ? st.size === size : st.size > 0) {
      if (onBytes) onBytes(st.size);
      return dest;
    }
  }
  const tmp = dest + '.part';
  let res = null;
  let lastErr = null;
  // Mirrors may 404/403/timeout on bursts (lazy caching, rate limits), so retry the whole URL list with backoff
  const attempts = opts.attempts || (urls.length > 1 ? 6 : 2);
  outer: for (let attempt = 0; attempt < attempts; attempt++) {
    for (const url of urls) {
      try {
        res = await rawFetch(url, urls.length > 1 ? { headers: { 'User-Agent': BROWSER_UA } } : {}, opts.timeoutMs || 90000);
        if (res.ok) break outer;
        lastErr = await httpError(res);
        res = null;
      } catch (e) {
        lastErr = e;
      }
    }
    if (attempt + 1 < attempts) await sleep(700 * (attempt + 1) + Math.floor(Math.random() * 400));
  }
  if (!res) throw lastErr || new Error('Download failed: ' + urls[0]);
  const ws = fs.createWriteStream(tmp);
  let done = 0;
  let reported = 0;
  try {
    for await (const chunk of res.body) {
      done += chunk.length;
      if (!ws.write(chunk)) await new Promise((r) => ws.once('drain', r));
      if (done - reported >= 65536) {
        if (onBytes) onBytes(done - reported);
        reported = done;
      }
    }
    await new Promise((resolve, reject) => ws.end((err) => (err ? reject(err) : resolve())));
  } catch (e) {
    try {
      ws.destroy();
    } catch {}
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw e;
  }
  if (onBytes && done > reported) onBytes(done - reported);
  if (sha1) {
    const actual = await sha1File(tmp);
    if (actual && actual.toLowerCase() !== String(sha1).toLowerCase()) {
      try {
        fs.unlinkSync(tmp);
      } catch {}
      throw new Error(`SHA1 mismatch for ${path.basename(dest)}`);
    }
  }
  try {
    fs.renameSync(tmp, dest);
  } catch {
    fs.writeFileSync(dest, fs.readFileSync(tmp));
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
  return dest;
}

async function downloadMany(items, opts = {}) {
  const concurrency = Math.max(1, opts.concurrency || 16);
  const queue = items.slice();
  let idx = 0;
  let failed = null;
  async function worker() {
    while (idx < queue.length && !failed) {
      const item = queue[idx++];
      try {
        const urls = item.urls || [item.url];
        await downloadToFile(urls, item.dest, { sha1: item.sha1 || null, size: item.size, onBytes: opts.onBytes, timeoutMs: item.timeoutMs });
      } catch (e) {
        failed = failed || e;
      }
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker());
  await Promise.all(workers);
  if (failed) throw failed;
}

// Try several endpoints (mirrors first) until one returns valid JSON/text.
async function fetchFirst(urls, opts = {}) {
  const { timeoutMs = 9000, parse = 'json', rounds = 2 } = opts;
  let lastErr = null;
  for (let round = 0; round < rounds; round++) {
    for (const url of urls) {
      try {
        const res = await rawFetch(url, {}, timeoutMs);
        if (!res.ok) {
          lastErr = await httpError(res);
          continue;
        }
        const text = await res.text();
        if (parse === 'json') {
          const data = JSON.parse(text);
          if (data == null) throw new Error('Empty JSON response');
          return data;
        }
        return text;
      } catch (e) {
        lastErr = e;
      }
    }
    if (round + 1 < rounds) await sleep(500);
  }
  throw lastErr || new Error('All endpoints failed');
}

module.exports = { UA, rawFetch, fetchJson, fetchText, fetchFirst, downloadToFile, downloadMany, sha1File, sleep };
