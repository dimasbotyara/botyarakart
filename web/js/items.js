// Projectile visuals + particle effects.
import * as THREE from 'three';

export class ItemsFX {
  constructor(scene, assets) {
    this.scene = scene;
    this.assets = assets;
    this.proj = new Map();     // id -> {mesh, kind, from, to, t}
    this.parts = [];           // particles

    // rocket mesh template
    this.rocketTpl = (() => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.13, 0.75, 10),
        new THREE.MeshStandardMaterial({ color: 0xd94f3d, roughness: 0.5 }),
      );
      body.rotation.x = Math.PI / 2;
      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(0.13, 0.3, 10),
        new THREE.MeshStandardMaterial({ color: 0xffe08a, roughness: 0.4 }),
      );
      tip.rotation.x = Math.PI / 2;
      tip.position.z = 0.5;
      const fin1 = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 0.05, 0.25),
        new THREE.MeshStandardMaterial({ color: 0x2b3a67 }),
      );
      fin1.position.z = -0.28;
      const fin2 = fin1.clone();
      fin2.rotation.z = Math.PI / 2;
      const glow = new THREE.PointLight(0xffa62b, 1.4, 6);
      glow.position.z = -0.5;
      g.add(body, tip, fin1, fin2, glow);
      return g;
    })();

    // particle pool
    this.particleGeo = new THREE.SphereGeometry(0.12, 6, 5);
  }

  /** Reconcile with server projectile list [[id, kind, x, z, dx, dz, owner], ...] */
  sync(list, dt) {
    const seen = new Set();
    for (const p of list) {
      const [id, kind, x, z, dx, dz] = p;
      seen.add(id);
      let e = this.proj.get(id);
      if (!e) {
        const mesh = this._make(kind);
        mesh.position.set(x, kind === 'banana' ? 0.12 : 0.5, z);
        this.scene.add(mesh);
        e = { mesh, kind, from: [x, z], to: [x, z], t: 1 };
        this.proj.set(id, e);
      } else {
        e.from = e.to;
        e.to = [x, z];
        e.t = 0;
      }
      if (e.mesh && (kind === 'rocket' || kind === 'mini')) {
        e.mesh.rotation.y = Math.atan2(dx, dz);
      }
    }
    for (const [id, e] of this.proj) {
      if (!seen.has(id)) {
        this.scene.remove(e.mesh);
        this.boom(e.mesh.position.x, e.mesh.position.z, e.kind === 'banana' ? 0xffe14d : 0xff7a3c);
        this.proj.delete(id);
      }
    }
    // interpolate
    for (const e of this.proj.values()) {
      if (e.kind === 'banana') {
        e.mesh.rotation.y += dt * 2;
        continue;
      }
      e.t = Math.min(1, e.t + dt * 30);
      const x = e.from[0] + (e.to[0] - e.from[0]) * e.t;
      const z = e.from[1] + (e.to[1] - e.from[1]) * e.t;
      e.mesh.position.x = x;
      e.mesh.position.z = z;
      e.mesh.position.y = 0.5 + Math.sin(performance.now() / 90 + x) * 0.05;
    }
  }

  _make(kind) {
    if (kind === 'banana') {
      const src = this.assets.get('banana');
      if (src) {
        const m = this.assets.instance('banana');
        m.scale.setScalar(1.6);
        return m;
      }
      const fallback = new THREE.Mesh(
        new THREE.TorusGeometry(0.3, 0.1, 6, 10, Math.PI),
        new THREE.MeshStandardMaterial({ color: 0xffe14d }),
      );
      return fallback;
    }
    const m = this.rocketTpl.clone();
    if (kind === 'mini') m.scale.setScalar(0.62);
    return m;
  }

  clear() {
    for (const e of this.proj.values()) this.scene.remove(e.mesh);
    this.proj.clear();
    for (const p of this.parts) {
      this.scene.remove(p.mesh);
      p.mesh.material.dispose();
    }
    this.parts = [];
  }

  boom(x, z, color = 0xff7a3c, big = false) {
    const n = big ? 14 : 8;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.particleGeo,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 }));
      m.position.set(x, 0.5, z);
      const a = Math.random() * Math.PI * 2;
      const sp = 2 + Math.random() * 5;
      this.scene.add(m);
      this.parts.push({
        mesh: m,
        vx: Math.cos(a) * sp, vz: Math.sin(a) * sp,
        vy: 2 + Math.random() * 4,
        life: 0.55 + Math.random() * 0.3,
      });
    }
  }

  update(dt) {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.parts.splice(i, 1);
        continue;
      }
      p.vy -= 9 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.position.y = Math.max(0.1, p.mesh.position.y + p.vy * dt);
      p.mesh.material.opacity = Math.min(1, p.life * 2.5);
      p.mesh.scale.setScalar(0.6 + (1 - p.life) * 1.6);
    }
  }
}
