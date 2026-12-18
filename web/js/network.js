// WebSocket client with server-clock estimation.
export class Net {
  constructor() {
    this.ws = null;
    this.handlers = {};
    this.offset = null;        // serverNow - perfNow (EMA)
    this.connected = false;
    this._pingTimer = null;
    this._samples = [];
  }

  on(type, fn) { this.handlers[type] = fn; }

  connect() {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${location.host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;
      const fail = setTimeout(() => reject(new Error('timeout')), 8000);
      ws.onopen = () => {
        this.connected = true;
        clearTimeout(fail);
        this._pingTimer = setInterval(() => this.send({ t: 'ping', c: performance.now() }), 2000);
        this.send({ t: 'ping', c: performance.now() });
        resolve();
      };
      ws.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.t === 'pong') {
          const rtt = performance.now() - msg.c;
          const sample = msg.s - msg.c - rtt / 2;
          this._samples.push(sample);
          if (this._samples.length > 8) this._samples.shift();
          const avg = this._samples.reduce((a, b) => a + b, 0) / this._samples.length;
          this.offset = this.offset == null ? avg : this.offset * 0.8 + avg * 0.2;
          return;
        }
        if (msg.t === 'tick' && this.offset != null) {
          // refine offset gently with tick timestamps
          const s = msg.now - performance.now();
          this.offset = this.offset * 0.95 + s * 0.05;
        }
        const h = this.handlers[msg.t];
        if (h) h(msg);
      };
      ws.onclose = () => {
        this.connected = false;
        clearInterval(this._pingTimer);
        const h = this.handlers['close'];
        if (h) h();
      };
      ws.onerror = () => { clearTimeout(fail); if (!this.connected) reject(new Error('ws error')); };
    });
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  /** Approximate server time in ms. */
  serverNow() {
    return performance.now() + (this.offset || 0);
  }

  close() {
    clearInterval(this._pingTimer);
    try { this.ws && this.ws.close(); } catch {}
  }
}
