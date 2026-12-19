// Build the 3D scene from track JSON: road, props, decor, lights.
import * as THREE from 'three';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function asphaltTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#3b3f46';
  g.fillRect(0, 0, 256, 256);
  // noise
  for (let i = 0; i < 2600; i++) {
    const v = 46 + Math.random() * 40;
    g.fillStyle = `rgba(${v},${v},${v + 4},0.5)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  // edge lines (u = across road: left edge ~0.035, right ~0.965)
  g.fillStyle = '#e8e8e8';
  g.fillRect(4, 0, 7, 256);
  g.fillRect(245, 0, 7, 256);
  // center dashes
  g.fillStyle = '#f5d84a';
  for (let y = 0; y < 256; y += 64) g.fillRect(124, y, 8, 34);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function grassTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#5fae3f';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const gg = 120 + Math.random() * 70;
    g.fillStyle = `rgba(${60 + Math.random() * 30},${gg},${40 + Math.random() * 30},0.55)`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 3, 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(90, 90);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function concreteTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#9aa0a4';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2400; i++) {
    const v = 138 + Math.random() * 52;
    g.fillStyle = `rgba(${v},${v},${v - 6},0.5)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  // pavement tile seams
  g.strokeStyle = 'rgba(72,76,82,0.35)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 254, 254);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(110, 110);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class TrackScene {
  constructor(scene, data, assets) {
    this.scene = scene;
    this.data = data;
    this.assets = assets;
    this.pts = data.centerline.map(p => [p[0], p[1]]);
    this.n = this.pts.length;
    this.cum = [0];
    for (let i = 0; i < this.n; i++) {
      const a = this.pts[i], b = this.pts[(i + 1) % this.n];
      this.cum.push(this.cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.L = this.cum[this.n];
    this.half = data.width / 2;
    this.surfaceY = data.surfaceY || 0;
    this.solids = [];       // world-space obstacle bounds
    this.boxes = [];        // item box meshes + state
    this.racers = new Map(); // filled by main: id -> {group, ...}
    this.group = new THREE.Group();
    scene.add(this.group);
  }

  // ---------- geometry queries (mirrors server) ----------
  nearest(x, z, hint = null) {
    let bd = Infinity, bs = 0, bi = 0;
    const test = (i) => {
      i = ((i % this.n) + this.n) % this.n;
      const a = this.pts[i], b = this.pts[(i + 1) % this.n];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const L2 = dx * dx + dz * dz;
      let t = L2 < 1e-12 ? 0 : ((x - a[0]) * dx + (z - a[1]) * dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      const d2 = (x - px) ** 2 + (z - pz) ** 2;
      if (d2 < bd) { bd = d2; bs = this.cum[i] + t * Math.sqrt(L2); bi = i; }
    };
    if (hint != null) {
      for (let k = -30; k <= 30; k++) test(hint + k);
      if (bd > 64) { bd = Infinity; for (let i = 0; i < this.n; i++) test(i); }
    } else {
      for (let i = 0; i < this.n; i++) test(i);
    }
    return { dist: Math.sqrt(bd), s: bs % this.L, idx: bi };
  }

  _segAt(s) {
    s = ((s % this.L) + this.L) % this.L;
    let lo = 0, hi = this.n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid + 1] <= s) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  pointAt(s, lat = 0) {
    s = ((s % this.L) + this.L) % this.L;
    const i = this._segAt(s);
    const seg = this.cum[i + 1] - this.cum[i];
    const t = seg > 1e-9 ? (s - this.cum[i]) / seg : 0;
    const a = this.pts[i], b = this.pts[(i + 1) % this.n];
    let px = a[0] + (b[0] - a[0]) * t;
    let pz = a[1] + (b[1] - a[1]) * t;
    const tan = this.tangentAt(s);
    px += -tan[1] * lat;
    pz += tan[0] * lat;
    return [px, pz];
  }

  tangentAt(s) {
    const i = this._segAt(s);
    const a = this.pts[i - 1 < 0 ? this.n - 1 : i - 1], b = this.pts[(i + 1) % this.n];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const m = Math.hypot(dx, dz) || 1;
    return [dx / m, dz / m];
  }

  // ---------- build ----------
  build() {
    const d = this.data;
    // lights
    const hemi = new THREE.HemisphereLight(new THREE.Color(d.sky || '#87c8f0'), 0x557744, 0.85);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    // bbox center
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of this.pts) {
      minx = Math.min(minx, x); maxx = Math.max(maxx, x);
      minz = Math.min(minz, z); maxz = Math.max(maxz, z);
    }
    const cx = (minx + maxx) / 2, cz = (minz + maxz) / 2;
    const span = Math.max(maxx - minx, maxz - minz) + 60;
    sun.position.set(cx + span * 0.4, span * 0.9, cz - span * 0.3);
    sun.target.position.set(cx, 0, cz);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -span / 2; sc.right = span / 2;
    sc.top = span / 2; sc.bottom = -span / 2;
    sc.near = 10; sc.far = span * 2.5;
    sc.updateProjectionMatrix();
    sun.shadow.bias = -0.0008;
    this.scene.add(sun, sun.target);
    this.scene.fog = new THREE.Fog(new THREE.Color(d.sky || '#87c8f0').getHex(), span * 1.4, span * 3.2);

    // ground
    const isCity = d.groundStyle === 'city';
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1200, 1200),
      new THREE.MeshLambertMaterial({
        map: isCity ? concreteTexture() : grassTexture(),
        color: new THREE.Color(isCity ? '#ffffff' : (d.ground || '#6fbf4a')),
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.ground = ground;

    if (d.style === 'slot') this._buildSlot();
    else this._buildRibbon();

    this._buildPatches();
    this._buildGate();
    this._buildBoxes();
    this._buildCrosswalks();
    this._buildLights();
    this._buildDecor();
    return this;
  }

  // district ground patches: [x, z, w, h, color] (x,z = corner)
  _buildPatches() {
    for (const p of this.data.patches || []) {
      const [x, z, w, h, col] = p;
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshLambertMaterial({ color: new THREE.Color(col) }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(x + w / 2, -0.012, z + h / 2);
      m.receiveShadow = true;
      this.group.add(m);
    }
  }

  // zebra crossings: white bars across the road at fixed s values
  _buildCrosswalks() {
    const mat = new THREE.MeshBasicMaterial({ color: 0xf2f2f2 });
    for (const s of this.data.crosswalks || []) {
      const [x, z] = this.pointAt(s);
      const t = this.tangentAt(s);
      const grp = new THREE.Group();
      grp.position.set(x, 0.012, z);
      grp.rotation.y = Math.atan2(t[0], t[1]);
      for (let off = -(this.half - 1.0); off <= this.half - 1.0; off += 1.15) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 3.0), mat);
        bar.rotation.x = -Math.PI / 2;
        bar.position.set(off, 0, 0);
        grp.add(bar);
      }
      this.group.add(grp);
    }
  }

  // procedural traffic lights: pole + 3-lamp head facing the road
  _buildLights() {
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x2c313a });
    const lampCols = [0xff4d4d, 0xffd23f, 0x4dff88];
    for (const e of this.data.lights || []) {
      const side = e.side || 1;
      const [x, z] = this.pointAt(e.s, side * (this.half + 1.1));
      const t = this.tangentAt(e.s);
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = Math.atan2(t[0], t[1]) + (side > 0 ? 0 : Math.PI);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3.2, 8), poleMat);
      pole.position.y = 1.6;
      pole.castShadow = true;
      g.add(pole);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.92, 0.36), poleMat);
      head.position.set(0.16, 3.35, 0);
      head.castShadow = true;
      g.add(head);
      lampCols.forEach((col, i) => {
        const dot = new THREE.Mesh(
          new THREE.CircleGeometry(0.085, 12),
          new THREE.MeshBasicMaterial({ color: col }),
        );
        dot.rotation.y = Math.PI / 2;
        dot.position.set(0.30, 3.66 - i * 0.3, 0);
        g.add(dot);
      });
      this.group.add(g);
    }
  }

  _buildSlot() {
    const style = this.data.pieceStyle || 'track-striped-wide';
    // pieces list already carries absolute placement
    for (const p of this.data.pieces) {
      const key = p.t === 'straight' ? 'track-straight' : 'track-corner';
      const src = this.assets.get(key);
      if (!src) continue;
      const holder = new THREE.Group();
      // toy-car GLB pieces carry a built-in node offset y=-1.0; road surface
      // verts at y=0.1, curbs to y=0.3 -> shift +0.95 puts surface at world y=0.05
      // (safely above the grass plane at y=-0.02).
      holder.position.set(p.x, 0.95, p.z);
      holder.rotation.y = p.ry;
      const mesh = this.assets.instance(key);
      if (p.mirror) mesh.scale.x = -1;
      holder.add(mesh);
      this.group.add(holder);
    }
  }

  _buildRibbon() {
    const d = this.data;
    const w = d.width;
    // shoulder (dark curb)
    const shoulder = this._makeRibbon(w + 1.1, -0.05, null, '#565b63');
    this.group.add(shoulder);
    // asphalt
    const tex = asphaltTexture();
    tex.repeat.set(1, this.L / 7);
    const road = this._makeRibbon(w, 0.0, tex, '#ffffff');
    road.receiveShadow = true;
    this.group.add(road);
    this.road = road;
  }

  _makeRibbon(width, y, map, color) {
    const pos = [], uv = [], idx = [];
    let dist = 0;
    for (let i = 0; i <= this.n; i++) {
      const j = i % this.n;
      if (i > 0) {
        const a = this.pts[(j - 1 + this.n) % this.n], b = this.pts[j];
        dist += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
      const p = this.pts[j];
      const t = this.tangentAt(this.cum[j]);
      const nx = -t[1], nz = t[0];
      pos.push(p[0] + nx * width / 2, y, p[1] + nz * width / 2);
      pos.push(p[0] - nx * width / 2, y, p[1] - nz * width / 2);
      uv.push(0, dist / 7, 1, dist / 7);
      if (i < this.n) {
        const b2 = i * 2;
        idx.push(b2, b2 + 1, b2 + 2, b2 + 1, b2 + 3, b2 + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({
      map, color, side: THREE.DoubleSide,
    }));
    return mesh;
  }

  _buildGate() {
    const src = this.assets.get('gate');
    if (!src) return;
    const scale = Math.max(2, Math.ceil((this.data.width + 1.6) / 1.55));
    const gate = this.assets.instance('gate');
    gate.scale.setScalar(scale);
    const [x, z] = this.pointAt(0);
    const t = this.tangentAt(0);
    gate.position.set(x, 0, z);
    gate.rotation.y = Math.atan2(t[0], t[1]);
    this.group.add(gate);
    this.gate = gate;
    // start line stripe
    const holder = new THREE.Group();
    holder.position.set(x, 0.1, z);
    holder.rotation.y = Math.atan2(t[0], t[1]);
    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(this.data.width, 0.7),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    line.rotation.x = -Math.PI / 2;
    holder.add(line);
    this.group.add(holder);
  }

  _buildBoxes() {
    const src = this.assets.get('item-box');
    if (!src) return;
    for (const [s, lat] of this.data.items) {
      const [x, z] = this.pointAt(s, lat);
      const m = this.assets.instance('item-box');
      m.scale.setScalar(1.5);
      m.position.set(x, 0.62, z);
      this.group.add(m);
      this.boxes.push({ mesh: m, x, z, active: true, phase: Math.random() * 6.28 });
    }
  }

  _buildDecor() {
    if (this.data.decor) return this._buildStaticDecor();
    const rnd = mulberry32(this.data.seed || 1);
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const treeKeys = ['tree-pine', 'tree-tall', 'tree-forest', 'toy-tree'];
    const addTree = (x, z, scale) => {
      const k = pick(treeKeys);
      const src = this.assets.get(k);
      if (!src) return;
      const m = this.assets.instance(k);
      m.scale.setScalar(scale);
      m.position.set(x, 0, z);
      m.rotation.y = rnd() * 6.28;
      if (this._registerSolid(m, k)) this.group.add(m);
    };

    if (this.data.style === 'slot') {
      // trees + rocks around, cones near slow corners
      for (let i = 0; i < this.n; i += 4) {
        const s = this.cum[i];
        const side = rnd() < 0.5 ? 1 : -1;
        const off = this.half + 1.6 + rnd() * 3.5;
        const [x, z] = this.pointAt(s, side * off);
        if (rnd() < 0.72) addTree(x, z, 1.6 + rnd() * 1.6);
        else {
          const rk = this.assets.get('rocks');
          if (rk) {
            const m = this.assets.instance('rocks');
            m.scale.setScalar(1 + rnd() * 1.4);
            m.position.set(x, 0, z);
            m.rotation.y = rnd() * 6.28;
            if (this._registerSolid(m, 'rocks')) this.group.add(m);
          }
        }
        // cones marking tight turns
        if (i > 0 && i < this.n - 1) {
          const v = this.data.speedLimit ? this.data.speedLimit[i] : 99;
          if (v < 8.5 && rnd() < 0.5) {
            const c = this.assets.get('cone');
            if (c) {
              const cm = this.assets.instance('cone');
              const [cx2, cz2] = this.pointAt(s, side * (this.half + 0.55));
              cm.position.set(cx2, 0, cz2);
              cm.scale.setScalar(1.6);
              if (this._registerSolid(cm, 'cone')) this.group.add(cm);
            }
          }
        }
      }
    } else {
      // city: buildings + trees + rocks
      const lists = this.data.buildings || ['commercial'];
      const allKeys = [];
      for (const l of lists) allKeys.push(...this.assets.buildingKeys(l));
      for (let i = 0; i < this.n; i += 5) {
        const s = this.cum[i];
        const side = rnd() < 0.5 ? 1 : -1;
        const off = this.half + 4.5 + rnd() * 6;
        const [x, z] = this.pointAt(s, side * off);
        const t = this.tangentAt(s);
        if (rnd() < 0.62 && allKeys.length) {
          const k = pick(allKeys);
          const src = this.assets.get(k);
          if (src) {
            const m = this.assets.instance(k);
            const sc = 0.9 + rnd() * 1.5;
            m.scale.setScalar(sc);
            m.position.set(x, 0, z);
            // face the road
            m.rotation.y = Math.atan2(-t[0] * side, -t[1] * side) + (rnd() - 0.5) * 0.3;
            this.group.add(m);
          }
        } else if (rnd() < 0.7) {
          addTree(x, z, 1.8 + rnd() * 2);
        } else {
          const rk = this.assets.get('rocks');
          if (rk) {
            const m = this.assets.instance('rocks');
            m.scale.setScalar(1 + rnd());
            m.position.set(x, 0, z);
            this.group.add(m);
          }
        }
        // occasional traffic cone row near road edge
        if (rnd() < 0.18) {
          const c = this.assets.get('cone');
          if (c) {
            for (let k = 0; k < 3; k++) {
              const cm = this.assets.instance('cone');
              const [cx2, cz2] = this.pointAt(s + k * 1.6, side * (this.half - 0.5));
              cm.position.set(cx2, 0, cz2);
              cm.scale.setScalar(1.8);
              if (this._registerSolid(cm, 'cone')) this.group.add(cm);
            }
          }
        }
      }
    }
  }

  // static, hand-authored district decor from the track JSON
  _buildStaticDecor() {
    let placed = 0, skipped = 0;
    for (const e of this.data.decor) {
      const src = this.assets.get(e.k);
      if (!src) { skipped++; continue; }
      const [x, z] = this.pointAt(e.s, e.lat);
      const m = this.assets.instance(e.k);
      m.scale.setScalar(e.sc || 1);
      m.position.set(x, e.y || 0, z);
      m.rotation.y = e.ry || 0;
      if (!this._registerSolid(m, e.k, e.y || 0)) continue;
      this.group.add(m);
      placed++;
    }
    if (skipped) console.warn(`decor: ${skipped} props skipped (model not loaded)`);
    console.log(`decor: ${placed} static props placed`);
  }

  // Ignore flat decorations and overhead canopies; keep the drivable centre
  // clear even where an outside prop is close to a different part of the lap.
  _registerSolid(mesh, kind, height = 0) {
    if (height > 1 || /^(path-|awning|parasol)/.test(kind)) return true;
    mesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(mesh);
    if (box.isEmpty() || box.max.y - box.min.y < 0.3) return true;
    const building = /^(commercial|lowdetail|skyscraper|industrial|suburban)/.test(kind);
    const clearance = building ? this.half + 0.5 : Math.min(this.half * 0.55, 2.0);
    for (const [x, z] of this.pts) {
      const dx = Math.max(box.min.x - x, 0, x - box.max.x);
      const dz = Math.max(box.min.z - z, 0, z - box.max.z);
      if (dx * dx + dz * dz < clearance * clearance) return false;
    }
    this.solids.push(box);
    return true;
  }

  collide(kart, radius) {
    for (const box of this.solids) {
      const x = Math.max(box.min.x, Math.min(box.max.x, kart.x));
      const z = Math.max(box.min.z, Math.min(box.max.z, kart.z));
      let dx = kart.x - x, dz = kart.z - z;
      let d = Math.hypot(dx, dz);
      if (d >= radius) continue;
      if (d < 1e-6) {
        const sides = [kart.x - box.min.x, box.max.x - kart.x,
                       kart.z - box.min.z, box.max.z - kart.z];
        const side = sides.indexOf(Math.min(...sides));
        dx = side === 0 ? -1 : side === 1 ? 1 : 0;
        dz = side === 2 ? -1 : side === 3 ? 1 : 0;
        d = -sides[side];
      } else { dx /= d; dz /= d; }
      kart.x += dx * (radius - d);
      kart.z += dz * (radius - d);
      const fx = Math.sin(kart.h), fz = Math.cos(kart.h);
      const rx = -fz, rz = fx;
      const into = (fx * kart.vF + rx * kart.vL) * dx +
                   (fz * kart.vF + rz * kart.vL) * dz;
      if (into < 0) {
        kart.vF -= into * (fx * dx + fz * dz);
        kart.vL -= into * (rx * dx + rz * dz);
        kart.vF *= 0.75;
      }
    }
  }

  setBoxActive(i, active) {
    const b = this.boxes[i];
    if (b) b.active = active;
  }

  update(time) {
    for (const b of this.boxes) {
      const target = b.active ? 1 : 0.001;
      const s = b.mesh.scale.x;
      const ns = s + (target * 1.5 - s) * 0.15;
      b.mesh.scale.setScalar(ns);
      b.mesh.visible = ns > 0.02;
      if (b.active) {
        b.mesh.rotation.y = time * 2 + b.phase;
        b.mesh.position.y = 0.62 + Math.sin(time * 3 + b.phase) * 0.12;
      }
    }
  }
}
