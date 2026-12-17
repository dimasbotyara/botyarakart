// Keyboard input.
export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();   // edge-triggered, cleared each frame via consume()
    this._emoteQueue = [];
    this.enabled = true;

    window.addEventListener('keydown', e => {
      if (!this.enabled) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      const k = e.code;
      if (!this.keys.has(k)) this.pressed.add(k);
      this.keys.add(k);
      if (k.startsWith('Digit')) {
        const n = +k.slice(5);
        if (n >= 1 && n <= 5) this._emoteQueue.push(n - 1);
      }
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  get throttle() {
    let t = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) t += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) t -= 1;
    return t;
  }
  get steer() {
    let s = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) s += 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) s -= 1;
    return s;
  }
  get drift() { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'); }

  consumePressed(code) {
    if (this.pressed.has(code)) { this.pressed.delete(code); return true; }
    return false;
  }
  takeEmotes() { const q = this._emoteQueue; this._emoteQueue = []; return q; }
  endFrame() { this.pressed.clear(); }
}
