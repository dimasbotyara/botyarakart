// Procedural audio: engine, skid, boosts, hits, countdown + UI clicks.
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.master = null;
    this.engine = null;
    this._uiCache = new Map();
    this._started = false;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);
    this._buildEngine();
    this._started = true;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
    return this.muted;
  }

  _buildEngine() {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = 0;
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 60;
    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.value = 30;
    const sub = ctx.createGain();
    sub.gain.value = 0.5;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 800;
    lp.Q.value = 2;
    osc1.connect(lp);
    osc2.connect(sub).connect(lp);
    lp.connect(g).connect(this.master);
    osc1.start(); osc2.start();
    this.engine = { g, osc1, osc2, lp };
  }

  /** speed0..24 m/s, throttle 0..1, grass bool */
  updateEngine(speed, throttle, grass, racing) {
    if (!this.engine || this.muted) {
      if (this.engine) this.engine.g.gain.value = 0;
      return;
    }
    const e = this.engine;
    const t = this.ctx.currentTime;
    const s = Math.abs(speed);
    const base = 55 + s * 11 + throttle * 18;
    e.osc1.frequency.setTargetAtTime(base, t, 0.05);
    e.osc2.frequency.setTargetAtTime(base * 0.5, t, 0.05);
    e.lp.frequency.setTargetAtTime(500 + s * 120 + throttle * 500, t, 0.08);
    const target = racing ? (0.10 + throttle * 0.12 + Math.min(1, s / 20) * 0.10) : 0.04;
    e.g.gain.setTargetAtTime(target, t, 0.1);
    if (grass) e.lp.frequency.setTargetAtTime(350, t, 0.05);
  }

  stopEngine() {
    if (this.engine) this.engine.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
  }

  _env(node, t0, a, peak, d) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + a + d);
    node.connect(g).connect(this.master);
    return g;
  }

  blip(freq = 880, dur = 0.12, type = 'square', vol = 0.25) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    this._env(o, t, 0.005, vol, dur);
    o.start(t); o.stop(t + dur + 0.05);
  }

  sweep(f0, f1, dur = 0.3, type = 'sawtooth', vol = 0.3) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    this._env(o, t, 0.01, vol, dur);
    o.start(t); o.stop(t + dur + 0.05);
  }

  noise(dur = 0.3, vol = 0.3, filterFreq = 1200) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filterFreq;
    src.connect(f);
    this._env(f, t, 0.005, vol, dur);
    src.start(t);
  }

  pickup() { this.blip(700, 0.07, 'square', 0.22); setTimeout(() => this.blip(1050, 0.1, 'square', 0.22), 70); }
  use() { this.sweep(500, 1400, 0.18, 'square', 0.2); }
  fire() { this.noise(0.35, 0.35, 2400); this.sweep(900, 180, 0.35, 'sawtooth', 0.22); }
  boom() { this.noise(0.5, 0.5, 700); this.sweep(160, 40, 0.5, 'square', 0.3); }
  boost() { this.sweep(240, 1200, 0.45, 'sawtooth', 0.3); }
  hit() { this.sweep(300, 60, 0.3, 'square', 0.4); this.noise(0.25, 0.35, 900); }
  shieldBreak() { this.sweep(1400, 300, 0.3, 'triangle', 0.3); }
  lap() { this.blip(660, 0.1, 'square', 0.25); setTimeout(() => this.blip(880, 0.14, 'square', 0.25), 90); }
  finish() {
    [523, 659, 784, 1047].forEach((f, i) =>
      setTimeout(() => this.blip(f, 0.22, 'square', 0.3), i * 130));
  }

  countdownBeep(final = false) {
    this.blip(final ? 880 : 440, final ? 0.4 : 0.15, 'square', final ? 0.35 : 0.25);
  }

  uiClick() {
    if (!this.ctx || this.muted) return;
    this._playUi('click-a.ogg');
  }
  uiSwitch() {
    if (!this.ctx || this.muted) return;
    this._playUi('switch-a.ogg');
  }

  _playUi(file) {
    let el = this._uiCache.get(file);
    if (!el) {
      el = new Audio(`/assets/ui/kenney_ui-pack/Sounds/${file}`);
      el.volume = 0.5;
      this._uiCache.set(file, el);
    }
    try { el.currentTime = 0; el.play().catch(() => {}); } catch {}
  }
}
