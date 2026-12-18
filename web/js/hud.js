// DOM HUD: position, laps, item slot, speed, minimap, countdown, toasts, results.
import { ITEM_META, ITEMS } from './config.js';

const $ = (id) => document.getElementById(id);

const ITEM_SVG = {
  rocket: `<svg viewBox="0 0 64 64"><path d="M32 4c8 6 12 16 12 26l6 8-8 2c-2 6-6 10-10 12-4-2-8-6-10-12l-8-2 6-8C20 20 24 10 32 4z" fill="#e05038"/><circle cx="32" cy="26" r="5" fill="#ffe9a8"/><path d="M26 52l6 8 6-8" fill="#ffb13c"/></svg>`,
  banana: `<svg viewBox="0 0 64 64"><path d="M12 18c2 18 14 30 34 32-4 6-12 8-20 6C14 52 6 38 8 22c0-4 2-6 4-4z" fill="#ffd93d"/><path d="M12 18c1-4 4-6 8-6l-2 6c-2 1-4 2-6 0z" fill="#8a6a1a"/></svg>`,
  turbo: `<svg viewBox="0 0 64 64"><path d="M36 4L14 36h14l-4 24 24-34H34l2-22z" fill="#ffd23f" stroke="#a37a00" stroke-width="2"/></svg>`,
  shield: `<svg viewBox="0 0 64 64"><path d="M32 4l22 8v16c0 16-10 26-22 32C20 54 10 44 10 28V12l22-8z" fill="#6cc7ff" stroke="#2b6fa8" stroke-width="3"/><path d="M20 30l8 8 16-16" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round"/></svg>`,
  mini: `<svg viewBox="0 0 64 64"><path d="M14 8l6 4-4 16-6-4zM32 4l6 6-6 16-6-16zM50 8l6 4-4 16-6-4z" fill="#e05038"/><circle cx="16" cy="40" r="7" fill="#ffb13c"/><circle cx="32" cy="44" r="7" fill="#ffb13c"/><circle cx="48" cy="40" r="7" fill="#ffb13c"/></svg>`,
};

export class Hud {
  constructor() {
    this.el = {
      hud: $('hud'),
      posNum: $('pos-num'), posTotal: $('pos-total'),
      lapNum: $('lap-num'), lapTotal: $('lap-total'),
      itemSlot: $('item-slot'), itemIcon: $('item-icon'),
      speedNum: $('speed-num'), speedFill: $('speed-fill'),
      shield: $('hud-shield'),
      countdown: $('countdown'), wrongway: $('wrongway'),
      toast: $('toast'), clock: $('race-clock'),
      minimap: $('minimap'), emoteLayer: $('emote-layer'),
      resultsBody: $('results-body'),
    };
    this._toastTimer = null;
    this._lastPos = -1;
    this._lastLap = -1;
    this._lastItem = -2;
    this._emotes = [];
    this.mapCtx = this.el.minimap.getContext('2d');
  }

  show() { this.el.hud.classList.remove('hidden'); }
  hide() { this.el.hud.classList.add('hidden'); this._clearEmotes(); }

  setPosition(pos, total) {
    if (pos !== this._lastPos) {
      this._lastPos = pos;
      this.el.posNum.textContent = pos;
      const suf = ['st', 'nd', 'rd'][pos - 1] || 'th';
      let s = this.el.posNum.parentElement.querySelector('.suffix');
      if (!s) {
        s = document.createElement('span');
        s.className = 'suffix';
        this.el.posNum.after(s);
      }
      s.textContent = suf;
    }
    this.el.posTotal.textContent = '/' + total;
  }

  setLap(lap, total) {
    const shown = Math.min(lap + 1, total + 1);
    if (shown !== this._lastLap) {
      this._lastLap = shown;
      this.el.lapNum.textContent = shown;
      this.el.lapNum.animate(
        [{ transform: 'scale(1.6)', color: '#ffd23f' }, { transform: 'scale(1)' }],
        { duration: 400 });
    }
    this.el.lapTotal.textContent = total;
  }

  setItem(itemIdx) {
    if (itemIdx === this._lastItem) return;
    this._lastItem = itemIdx;
    if (itemIdx < 0 || itemIdx == null) {
      this.el.itemIcon.innerHTML = '';
      this.el.itemSlot.classList.remove('has');
    } else {
      const key = ITEMS[itemIdx];
      this.el.itemIcon.innerHTML = ITEM_SVG[key] || '';
      this.el.itemSlot.classList.add('has');
      this.el.itemSlot.animate(
        [{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }],
        { duration: 250 });
    }
  }

  setSpeed(v) {
    const kmh = Math.round(Math.max(0, v) * 3.6);
    this.el.speedNum.textContent = kmh;
    const frac = Math.min(1, Math.max(0, v / 24));
    this.el.speedFill.style.width = (frac * 100).toFixed(1) + '%';
  }

  setShield(on) { this.el.shield.classList.toggle('hidden', !on); }

  setWrongWay(on) { this.el.wrongway.classList.toggle('hidden', !on); }

  setCountdown(text, go = false) {
    this.el.countdown.textContent = text || '';
    this.el.countdown.classList.toggle('go', !!go);
  }

  setClock(ms) {
    const s = Math.max(0, ms) / 1000;
    const m = Math.floor(s / 60);
    const sec = (s - m * 60).toFixed(1).padStart(4, '0');
    this.el.clock.textContent = `${m}:${sec}`;
  }

  toast(msg, ms = 1800) {
    const t = this.el.toast;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  // ---------- minimap ----------
  drawMinimap(trackData, dots, meId) {
    const ctx = this.mapCtx;
    const W = this.el.minimap.width, H = this.el.minimap.height;
    ctx.clearRect(0, 0, W, H);
    const pts = trackData.centerline;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of pts) {
      minx = Math.min(minx, x); maxx = Math.max(maxx, x);
      minz = Math.min(minz, z); maxz = Math.max(maxz, z);
    }
    const pad = 14;
    const sx = (W - pad * 2) / Math.max(1, maxx - minx);
    const sz = (H - pad * 2) / Math.max(1, maxz - minz);
    const s = Math.min(sx, sz);
    const ox = pad + ((W - pad * 2) - (maxx - minx) * s) / 2;
    const oz = pad + ((H - pad * 2) - (maxz - minz) * s) / 2;
    const px = (x) => ox + (x - minx) * s;
    const pz = (z) => oz + (z - minz) * s;

    ctx.beginPath();
    pts.forEach(([x, z], i) => i ? ctx.lineTo(px(x), pz(z)) : ctx.moveTo(px(x), pz(z)));
    ctx.closePath();
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = Math.max(4, trackData.width * s);
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.strokeStyle = '#3d5a9e';
    ctx.lineWidth = Math.max(1.5, trackData.width * s * 0.35);
    ctx.stroke();

    // start line marker
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(px(pts[0][0]) - 3, pz(pts[0][1]) - 3, 6, 6);

    for (const d of dots) {
      ctx.beginPath();
      ctx.arc(px(d.x), pz(d.z), d.id === meId ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = d.id === meId ? '#58e07a' : (d.color || '#ff5a3c');
      ctx.fill();
      ctx.strokeStyle = '#10182b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // ---------- emotes ----------
  showEmote(worldPos, camera, emoteFile, canvas) {
    const v = worldPos.clone().project(camera);
    if (v.z > 1) return;
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    const div = document.createElement('div');
    div.className = 'emote-bubble';
    div.style.left = x + 'px';
    div.style.top = y + 'px';
    const img = document.createElement('img');
    img.src = `/assets/ui/kenney_emotes-pack/PNG/Pixel/Style 1/${emoteFile}`;
    div.appendChild(img);
    this.el.emoteLayer.appendChild(div);
    const rec = { div, until: performance.now() + 2600, worldPos };
    this._emotes.push(rec);
    if (this._emotes.length > 6) {
      const old = this._emotes.shift();
      old.div.remove();
    }
  }

  updateEmotes(camera) {
    const now = performance.now();
    for (let i = this._emotes.length - 1; i >= 0; i--) {
      const e = this._emotes[i];
      if (now > e.until) {
        e.div.remove();
        this._emotes.splice(i, 1);
        continue;
      }
      const v = e.worldPos.clone().project(camera);
      e.div.style.left = ((v.x * 0.5 + 0.5) * window.innerWidth) + 'px';
      e.div.style.top = ((-v.y * 0.5 + 0.5) * window.innerHeight - 10) + 'px';
      e.div.style.opacity = Math.min(1, (e.until - now) / 400);
    }
  }

  _clearEmotes() {
    for (const e of this._emotes) e.div.remove();
    this._emotes = [];
  }

  // ---------- results ----------
  renderResults(rows, meId, medals) {
    const body = this.el.resultsBody;
    body.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      if (r.id === meId) tr.className = 'me';
      const timeStr = r.dnf ? '<span class="dnf">не доехал</span>'
        : fmtTime(r.time);
      const medal = r.place <= 3
        ? `<img class="medal" src="/assets/ui/kenney_medals/PNG/shaded_medal${r.place}.png" alt="">`
        : `<b>${r.place}</b>`;
      tr.innerHTML = `
        <td>${medal}</td>
        <td><div class="rname">
          <img src="/assets/3d/kenney_car-kit/Previews/${r.kart}.png" alt="">
          <span>${escapeHtml(r.name)}${r.bot ? ' 🤖' : ''}</span>
        </div></td>
        <td>${timeStr}</td>`;
      body.appendChild(tr);
    }
  }
}

export function fmtTime(ms) {
  if (ms == null) return '—';
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  const sec = (s - m * 60).toFixed(1).padStart(4, '0');
  return `${m}:${sec}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
