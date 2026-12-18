// Asset loading & caching (GLTF + textures), with progress tracking.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const A = '/assets/';

const MODELS = {
  // kart kit
  'kart-oobi':  A + '3d/kenney_car-kit/Models/GLB format/kart-oobi.glb',
  'kart-oodi':  A + '3d/kenney_car-kit/Models/GLB format/kart-oodi.glb',
  'kart-ooli':  A + '3d/kenney_car-kit/Models/GLB format/kart-ooli.glb',
  'kart-oopi':  A + '3d/kenney_car-kit/Models/GLB format/kart-oopi.glb',
  'kart-oozi':  A + '3d/kenney_car-kit/Models/GLB format/kart-oozi.glb',
  // toy-car kit (slot track + props)
  'track-straight': A + '3d/kenney_toy-car-kit/Models/GLB format/track-road-wide-straight.glb',
  'track-corner':   A + '3d/kenney_toy-car-kit/Models/GLB format/track-road-wide-corner-small.glb',
  'gate':           A + '3d/kenney_toy-car-kit/Models/GLB format/gate-finish.glb',
  'item-box':       A + '3d/kenney_toy-car-kit/Models/GLB format/item-box.glb',
  'banana':         A + '3d/kenney_toy-car-kit/Models/GLB format/item-banana.glb',
  'cone':           A + '3d/kenney_toy-car-kit/Models/GLB format/item-cone.glb',
  'toy-tree':       A + '3d/kenney_toy-car-kit/Models/GLB format/tree.glb',
  'smoke':          A + '3d/kenney_toy-car-kit/Models/GLB format/smoke.glb',
  // road-block kit nature
  'tree-pine':  A + '3d/kenney_road-block-kit_2.0/Models/GLB format/tree-pine.glb',
  'tree-tall':  A + '3d/kenney_road-block-kit_2.0/Models/GLB format/tree-tall.glb',
  'tree-forest':A + '3d/kenney_road-block-kit_2.0/Models/GLB format/tree.glb',
  'rocks':      A + '3d/kenney_road-block-kit_2.0/Models/GLB format/rocks.glb',
  // road-block kit city furniture (city districts)
  'rocks-grey':   A + '3d/kenney_road-block-kit_2.0/Models/GLB format/rocks-grey.glb',
  'rail-bridge':  A + '3d/kenney_road-block-kit_2.0/Models/GLB format/bridge-long-low-railing.glb',
  // suburban kit extras (park & residential)
  'tree-large':       A + '3d/kenney_city-kit-suburban_20/Models/GLB format/tree-large.glb',
  'tree-small':       A + '3d/kenney_city-kit-suburban_20/Models/GLB format/tree-small.glb',
  'planter':          A + '3d/kenney_city-kit-suburban_20/Models/GLB format/planter.glb',
  'fence-1x4':        A + '3d/kenney_city-kit-suburban_20/Models/GLB format/fence-1x4.glb',
  'path-stones-long': A + '3d/kenney_city-kit-suburban_20/Models/GLB format/path-stones-long.glb',
  'driveway-short':   A + '3d/kenney_city-kit-suburban_20/Models/GLB format/driveway-short.glb',
  // commercial kit details (downtown)
  'awning':       A + '3d/kenney_city-kit-commercial_2.1/Models/GLB format/detail-awning.glb',
  'awning-wide':  A + '3d/kenney_city-kit-commercial_2.1/Models/GLB format/detail-awning-wide.glb',
  'parasol-a':    A + '3d/kenney_city-kit-commercial_2.1/Models/GLB format/detail-parasol-a.glb',
  'parasol-b':    A + '3d/kenney_city-kit-commercial_2.1/Models/GLB format/detail-parasol-b.glb',
  // industrial kit specials (factory zone)
  'chimney-large':      A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/chimney-large.glb',
  'chimney-medium':     A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/chimney-medium.glb',
  'detail-tank':        A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/detail-tank.glb',
  'detail-tank-large':  A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/detail-tank-large.glb',
  'shipping-container-a': A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/shipping-container-a.glb',
  'shipping-container-b': A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/shipping-container-b.glb',
  'shipping-container-c': A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/shipping-container-c.glb',
  'water-tower':        A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/water-tower.glb',
  'windmill':           A + '3d/kenney_city-kit-industrial_2.0/Models/GLB format/windmill.glb',
  // car-kit street traffic (parked decor cars)
  'sedan':       A + '3d/kenney_car-kit/Models/GLB format/sedan.glb',
  'taxi':        A + '3d/kenney_car-kit/Models/GLB format/taxi.glb',
  'van':         A + '3d/kenney_car-kit/Models/GLB format/van.glb',
  'suv':         A + '3d/kenney_car-kit/Models/GLB format/suv.glb',
  'delivery':    A + '3d/kenney_car-kit/Models/GLB format/delivery.glb',
  'truck':       A + '3d/kenney_car-kit/Models/GLB format/truck.glb',
  'garbage-truck': A + '3d/kenney_car-kit/Models/GLB format/garbage-truck.glb',
  'debris-door': A + '3d/kenney_car-kit/Models/GLB format/debris-door.glb',
};

// city buildings lists
const BUILDINGS = {
  commercial: Array.from({ length: 14 }, (_, i) =>
    A + `3d/kenney_city-kit-commercial_2.1/Models/GLB format/building-${String.fromCharCode(97 + i)}.glb`),
  suburban: Array.from({ length: 21 }, (_, i) =>
    A + `3d/kenney_city-kit-suburban_20/Models/GLB format/building-type-${String.fromCharCode(97 + i)}.glb`),
  lowdetail: Array.from({ length: 14 }, (_, i) =>
    A + `3d/kenney_city-kit-commercial_2.1/Models/GLB format/low-detail-building-${String.fromCharCode(97 + i)}.glb`),
  skyscraper: Array.from({ length: 5 }, (_, i) =>
    A + `3d/kenney_city-kit-commercial_2.1/Models/GLB format/building-skyscraper-${String.fromCharCode(97 + i)}.glb`),
  industrial: Array.from({ length: 19 }, (_, i) =>
    A + `3d/kenney_city-kit-industrial_2.0/Models/GLB format/building-${String.fromCharCode(97 + i)}.glb`),
};

export class AssetManager {
  constructor() {
    this.loader = new GLTFLoader();
    this.texLoader = new THREE.TextureLoader();
    this.models = new Map();
    this.textures = new Map();
    this._pending = 0;
    this._done = 0;
    this.onProgress = null;
  }

  _tick() {
    if (this.onProgress) this.onProgress(this._done, this._pending);
  }

  async gltf(key, url) {
    if (this.models.has(key)) return this.models.get(key);
    this._pending++; this._tick();
    try {
      const obj = await this.loader.loadAsync(url);
      const scene = obj.scene;
      scene.traverse(o => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          if (o.material) {
            o.material.side = THREE.FrontSide;
          }
        }
      });
      this.models.set(key, scene);
      return scene;
    } finally {
      this._done++; this._tick();
    }
  }

  async texture(key, url) {
    if (this.textures.has(key)) return this.textures.get(key);
    this._pending++; this._tick();
    try {
      const t = await this.texLoader.loadAsync(url);
      t.colorSpace = THREE.SRGBColorSpace;
      this.textures.set(key, t);
      return t;
    } finally {
      this._done++; this._tick();
    }
  }

  get(key) { return this.models.get(key); }

  /** Instantiate a cached model scene (fresh Object3D, shared geometry/materials). */
  instance(key) {
    const src = this.models.get(key);
    if (!src) throw new Error('model not loaded: ' + key);
    const clone = src.clone(true);
    clone.traverse(o => {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    });
    return clone;
  }

  /** Load everything a given track + all karts need. */
  async preloadTrack(trackData, onStep) {
    const base = ['gate', 'item-box', 'banana', 'cone',
      'tree-pine', 'tree-tall', 'tree-forest', 'rocks', 'toy-tree', 'smoke'];
    const karts = ['kart-oobi', 'kart-oodi', 'kart-ooli', 'kart-oopi', 'kart-oozi'];
    let keys = [...karts, ...base];
    if (trackData.style === 'slot') {
      keys = [...keys, 'track-straight', 'track-corner'];
    }
    if (trackData.decor) {
      // static district decor: load exactly the unique props it references
      const set = new Set();
      for (const e of trackData.decor) set.add(e.k);
      keys = keys.concat([...set]);
    } else if (trackData.buildings) {
      for (const list of trackData.buildings) {
        keys = keys.concat((BUILDINGS[list] || []).map((u, i) => `${list}-${i}`));
      }
    }
    let i = 0;
    for (const k of keys) {
      const url = MODELS[k] || this._buildingUrl(k);
      if (url) await this.gltf(k, url);
      i++;
      if (onStep) onStep(i / keys.length, k);
    }
  }

  _buildingUrl(key) {
    const m = key.match(/^([a-z]+)-(\d+)$/);
    if (!m) return null;
    const list = BUILDINGS[m[1]];
    return list ? list[+m[2]] : null;
  }

  buildingKeys(listName) {
    return (BUILDINGS[listName] || []).map((_, i) => `${listName}-${i}`);
  }

  allBuildingUrls() {
    const out = [];
    for (const [name, urls] of Object.entries(BUILDINGS)) {
      urls.forEach((u, i) => out.push({ key: `${name}-${i}`, url: u }));
    }
    return out;
  }
}
