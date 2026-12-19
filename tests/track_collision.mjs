// Run with: node --experimental-default-type=module tests/track_collision.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../web/vendor/three/three.module.js';
const source = fs.readFileSync(new URL('../web/js/track.js', import.meta.url), 'utf8')
  .replace("from 'three'", `from '${new URL('../web/vendor/three/three.module.js', import.meta.url)}'`);
const { TrackScene } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const data = {centerline: [[0,0],[0,5],[0,10],[5,10],[10,10],[10,5],[10,0],[5,0]], width: 4};
const track = new TrackScene(new THREE.Scene(), data, {});
function block(x, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1));
  m.position.set(x, 1, z);
  return m;
}
assert.equal(track._registerSolid(block(0, 5), 'commercial-1'), false, 'building cannot block road');
assert.equal(track._registerSolid(block(3, 5), 'cone'), true);
const kart = {x: 2.2, z: 5, h: Math.PI / 2, vF: 8, vL: 0};
track.collide(kart, .65);
assert.ok(kart.x <= 1.85 + 1e-6, 'kart pushed out of obstacle');
assert.ok(kart.vF < 8, 'impact slows kart');
assert.equal(track._registerSolid(block(0, 5), 'awning', 2.4), true);
assert.equal(track.solids.length, 1, 'overhead decoration is not solid');
console.log('track collision tests passed');
