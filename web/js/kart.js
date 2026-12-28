// Arcade kart physics + visual.
import * as THREE from 'three';
import { PHYS, KART_BY_ID } from './config.js';

// set after visual inspection of the model (-1 if kart faces -Z)
let KART_FORWARD = 1;

export function setKartForward(v) { KART_FORWARD = v; }

const WHEEL_NAMES = ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'];
const WHEEL_R = 0.16;

export class Kart {
  constructor(track, kartId, assets, opts = {}) {
    this.track = track;
    this.kartId = KART_BY_ID[kartId] ? kartId : 'kart-oobi';
    this.spec = KART_BY_ID[this.kartId];
    this.isLocal = !!opts.isLocal;

    // physics state
    this.x = 0; this.z = 0; this.h = 0;
    this.vF = 0; this.vL = 0;
    this.spinT = 0;
    this.boostT = 0;
    this.drift = false;
    this.charge = 0;
    this.hint = null;
    this.onGrass = false;
    this.controllable = true;
    this._wheels = [];
    this._tilt = { roll: 0, pitch: 0 };

    // visuals
    this.group = new THREE.Group();
    this.modelHolder = new THREE.Group();
    const model = assets.instance(this.kartId);
    model.position.y = 0.21;           // wheel contact offset
    this.modelHolder.add(model);
    this.group.add(this.modelHolder);
    model.traverse(o => {
      if (o.isMesh && WHEEL_NAMES.includes(o.name)) this._wheels.push(o);
    });

    // boost flame
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.16, 0.7, 8),
      new THREE.MeshBasicMaterial({ color: 0xffa62b, transparent: true, opacity: 0.9 }),
    );
    flame.rotation.x = Math.PI / 2 * KART_FORWARD;
    flame.position.set(0, 0.3, -0.75 * KART_FORWARD);
    flame.visible = false;
    this.flame = flame;
    this.group.add(flame);

    // shield bubble
    const shield = new THREE.Mesh(
      new THREE.SphereGeometry(1.05, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x6cc7ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide }),
    );
    shield.position.y = 0.55;
    shield.visible = false;
    this.shieldMesh = shield;
    this.group.add(shield);

    // shadow blob fallback under kart (in addition to real shadows)
    const blob = new THREE.Mesh(
      new THREE.CircleGeometry(0.75, 20),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.03;
    this.blob = blob;
    this.group.add(blob);
  }

  placeAtSpawn(s, lat) {
    const [x, z] = this.track.pointAt(s, lat);
    const t = this.track.tangentAt(s);
    this.x = x; this.z = z;
    this.h = Math.atan2(t[0], t[1]);
    this.vF = this.vL = 0;
    this.spinT = this.boostT = 0;
    this.charge = 0;
    this.hint = null;
    this._syncHint();
    this._applyTransform(0);
  }

  _syncHint() {
    const n = this.track.nearest(this.x, this.z, this.hint);
    this.hint = n.idx;
    this._lastDist = n.dist;
    return n;
  }

  respawn() {
    const n = this.track.nearest(this.x, this.z, null);
    const [x, z] = this.track.pointAt(n.s);
    const t = this.track.tangentAt(n.s);
    this.x = x; this.z = z;
    this.h = Math.atan2(t[0], t[1]);
    this.vF = this.vL = 0;
    this.spinT = 0;
    this.hint = n.idx;
  }

  hit(spinSec = PHYS.spinTime) {
    this.spinT = Math.max(this.spinT, spinSec);
    this.charge = 0;
    this.drift = false;
  }

  addBoost(sec) {
    this.boostT = Math.max(this.boostT, sec);
  }

  setShield(on) {
    this.shieldMesh.visible = !!on;
  }

  /** Local physics step. input = {throttle, steer, drift} */
  update(dt, input, racing) {
    const spec = this.spec;
    const boost = this.boostT > 0;
    let maxSpeed = PHYS.maxSpeed * spec.speed * (boost ? PHYS.boostFactor : 1);
    const accel = PHYS.accel * spec.accel * (boost ? 1.4 : 1);

    const n = this._syncHint();
    this.onGrass = n.dist > this.track.half + 0.12;
    if (this.onGrass) maxSpeed *= PHYS.grassSpeedFactor;

    const fwdX = Math.sin(this.h), fwdZ = Math.cos(this.h);
    const rgtX = -fwdZ, rgtZ = fwdX;

    // decompose current world velocity
    let wF = this.vF, wL = this.vL;

    if (this.spinT > 0) {
      this.spinT = Math.max(0, this.spinT - dt);
      this.h += 13 * dt;
      wF = Math.max(0, wF - 16 * dt);
      wL *= Math.exp(-2 * dt);
    } else if (racing && this.controllable) {
      // engine / brake
      const th = input.throttle;
      if (th > 0) {
        wF += accel * dt;
      } else if (th < 0) {
        if (wF > 0.3) wF -= PHYS.brake * dt;
        else wF -= accel * 0.45 * dt;      // reverse
      } else {
        wF -= Math.sign(wF) * Math.min(Math.abs(wF), 3.2 * dt);
      }
      if (this.onGrass && Math.abs(wF) > 0.5) {
        wF -= Math.sign(wF) * Math.min(Math.abs(wF), PHYS.grassDrag * dt);
      }
      wF = Math.max(-PHYS.reverseMax, Math.min(maxSpeed, wF));

      // steering + drift
      const speedAbs = Math.abs(wF);
      const dir = wF >= 0 ? 1 : -1;
      const steerAuthority = Math.min(1, speedAbs / 4);
      let turn = input.steer * PHYS.turnRate * steerAuthority * dir;
      const wantDrift = input.drift && Math.abs(input.steer) > 0.1 && speedAbs > 7;
      this.drift = wantDrift;
      if (wantDrift) {
        turn *= 1.55;
        wF -= Math.sign(wF) * Math.min(Math.abs(wF), 2.2 * dt);  // drift scrub
        this.charge = Math.min(2.0, this.charge + dt * 1.1);
      } else if (this.charge > 0) {
        // release: convert charge to boost
        if (this.charge > 0.45) this.addBoost(Math.min(1.6, this.charge) * 0.6);
        this.charge = 0;
      }
      this.h += turn * dt;

      // grip: pull lateral velocity toward 0 (creates natural slip angle)
      const grip = (wantDrift ? PHYS.gripDrift : PHYS.gripNormal) * spec.grip;
      wL *= Math.exp(-grip * dt);
    } else {
      // frozen (countdown / finished): no control, keep velocity decay
      wF -= Math.sign(wF) * Math.min(Math.abs(wF), 8 * dt);
      wL *= Math.exp(-6 * dt);
      this.drift = false;
    }

    // reproject world velocity onto new heading
    const nfX = Math.sin(this.h), nfZ = Math.cos(this.h);
    const nrgX = -nfZ, nrgZ = nfX;
    // current world velocity from old decomposition
    const wx = fwdX * wF + rgtX * wL;
    const wz = fwdZ * wF + rgtZ * wL;
    this.vF = wx * nfX + wz * nfZ;
    this.vL = wx * nrgX + wz * nrgZ;

    // integrate
    this.x += (nfX * this.vF + nrgX * this.vL) * dt;
    this.z += (nfZ * this.vF + nrgZ * this.vL) * dt;

    if (this.boostT > 0) this.boostT = Math.max(0, this.boostT - dt);

    this._applyTransform(dt, input);
  }

  _applyTransform(dt, input) {
    this.group.position.set(this.x, 0, this.z);
    // visual yaw: face of kart may be -Z
    const yaw = this.h + (KART_FORWARD < 0 ? Math.PI : 0);
    // lean from lateral slip + steering
    const targetRoll = Math.max(-0.22, Math.min(0.22, -this.vL * 0.05 - (input ? input.steer * 0.06 : 0)));
    const targetPitch = Math.max(-0.1, Math.min(0.1, -this._accelHint() * 0.02));
    this._tilt.roll += (targetRoll - this._tilt.roll) * Math.min(1, dt ? 10 * dt : 1);
    this._tilt.pitch += (targetPitch - this._tilt.pitch) * Math.min(1, dt ? 10 * dt : 1);
    this.modelHolder.rotation.set(0, yaw, 0);
    const inner = this.modelHolder.children[0];
    if (inner) inner.rotation.set(this._tilt.pitch, 0, this._tilt.roll);

    // wheels spin
    if (dt && this._wheels.length) {
      const rot = (this.vF * dt) / WHEEL_R;
      for (const w of this._wheels) w.rotation.x += rot;
    }

    // flame
    this.flame.visible = this.boostT > 0 && this.vF > 3;
    if (this.flame.visible) {
      const s = 0.8 + Math.random() * 0.5;
      this.flame.scale.set(s, s, s * (1 + Math.random() * 0.4));
    }

    // blob follows grass height (always 0)
    this.blob.position.y = 0.03;
  }

  _accelHint() {
    // crude accel hint from speed change
    if (this._prevVF == null) this._prevVF = this.vF;
    const a = (this.vF - this._prevVF);
    this._prevVF = this.vF;
    return a * 30;
  }

  /** Server-driven transform (remote players / bots) */
  setRemote(x, z, h, flags) {
    this.x = x; this.z = z; this.h = h;
    this.group.position.set(x, 0, z);
    const yaw = h + (KART_FORWARD < 0 ? Math.PI : 0);
    this.modelHolder.rotation.set(0, yaw, 0);
    this.flame.visible = !!(flags & 4);
    this.shieldMesh.visible = !!(flags & 8);
    // spin visual: accumulate rotation over time
    const now = performance.now();
    if (this._lastSpinT == null) this._lastSpinT = now;
    if (flags & 1) {
      this._spinA = (this._spinA || 0) + (now - this._lastSpinT) / 1000 * 13;
      this.modelHolder.rotation.y = yaw + this._spinA;
    } else {
      this._spinA = 0;
    }
    this._lastSpinT = now;
  }
}

/** Push local kart out of an overlapping remote kart (circle collision). */
export function collideLocal(local, other) {
  const dx = local.x - other.x;
  const dz = local.z - other.z;
  const d = Math.hypot(dx, dz);
  const min = PHYS.kartRadius * 2;
  if (d > 1e-4 && d < min) {
    const push = (min - d);
    const nx = dx / d, nz = dz / d;
    local.x += nx * push;
    local.z += nz * push;
    // damp velocity along normal
    const vfX = Math.sin(local.h), vfZ = Math.cos(local.h);
    const vnx = vfX * local.vF, vnz = vfZ * local.vF;
    const into = vnx * nx + vnz * nz;
    if (into < 0) {
      local.vF -= into * 0.8 * (vfX * nx + vfZ * nz);
      local.vL *= 0.9;
    }
    local.vF *= 0.96;
  }
}
