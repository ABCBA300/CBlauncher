const { BrowserWindow } = require('electron');

function send(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

class Task {
  constructor(id, title) {
    this.id = id || 'task-' + Math.random().toString(36).slice(2);
    this.title = title || '';
    this.stage = '';
    this.detail = '';
    this.current = 0;
    this.total = 0;
    this.percent = 0;
    this.speed = 0;
    this.eta = null;
    this.started = Date.now();
    this._lastSent = 0;
    this._sampleAt = Date.now();
    this._sampleBytes = 0;
    this._flush = this._flush.bind(this);
  }

  set(patch) {
    Object.assign(this, patch);
    this._update();
    this._emit();
    return this;
  }

  reset(stage, detail, total) {
    this.stage = stage || this.stage;
    this.detail = detail || '';
    this.current = 0;
    this.total = total || 0;
    this.percent = 0;
    this.speed = 0;
    this.eta = null;
    this._sampleAt = Date.now();
    this._sampleBytes = 0;
    this._emit();
    return this;
  }

  addBytes(delta) {
    this.current += delta;
    this._update();
    this._emit();
  }

  _update() {
    const now = Date.now();
    if (now - this._sampleAt >= 500) {
      const dt = (now - this._sampleAt) / 1000;
      const bytes = this.current - this._sampleBytes;
      if (bytes > 0 && dt > 0) {
        const inst = bytes / dt;
        this.speed = this.speed ? this.speed * 0.6 + inst * 0.4 : inst;
      } else if (this.speed) {
        this.speed = 0;
      }
      this._sampleAt = now;
      this._sampleBytes = this.current;
    }
    if (this.total > 0) {
      this.percent = Math.max(0, Math.min(99, (this.current / this.total) * 100));
      if (this.speed > 0 && this.current < this.total) {
        this.eta = Math.max(0, Math.round((this.total - this.current) / this.speed));
      } else {
        this.eta = null;
      }
    } else {
      this.percent = 0;
      this.eta = null;
    }
  }

  _emit() {
    const now = Date.now();
    if (now - this._lastSent < 110) {
      if (!this._timer) {
        this._timer = setTimeout(() => {
          this._timer = null;
          this._flush();
        }, 120);
      }
      return;
    }
    this._lastSent = now;
    this._flush();
  }

  _flush() {
    send('task:progress', this.snapshot());
  }

  snapshot() {
    return {
      id: this.id,
      title: this.title,
      stage: this.stage,
      detail: this.detail,
      current: this.current,
      total: this.total,
      percent: this.percent,
      speed: this.speed,
      eta: this.eta,
    };
  }

  async run(fn) {
    try {
      const result = await fn(this);
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      send('task:progress', Object.assign(this.snapshot(), { percent: 100, stage: 'done' }));
      send('task:done', { id: this.id, title: this.title, result: result === undefined ? null : result });
      return result;
    } catch (e) {
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      const payload = { id: this.id, title: this.title, error: String((e && e.message) || e), code: (e && e.code) || null };
      send('task:error', payload);
      throw e;
    }
  }
}

module.exports = { send, Task };
