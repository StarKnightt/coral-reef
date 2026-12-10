// Spindrift: in a blow the wind tears the tops off the waves. Soft puffs of spray, one instanced draw, each born
// on a crest of the same sea the surface draws (waves.js), thrown up and carried off down the wind, gone in a
// second and a half. Everything is worked out in the vertex shader from the puff's index and the time; no buffer
// is touched after start-up, and below a strong breeze nothing is drawn at all.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec2, vec3, float, hash, instanceIndex, cameraPosition, mod, fract, floor, length, smoothstep, varying, max,
  normalize, cross,
} from 'three/tsl';
import { W } from './weather-uniforms.js';
import { uniforms } from '../render/optics.js';
import { waveHeightNode, eyeLevel } from './waves.js';

const BOX = 90; // metres of sea round the eye that can throw spray
const LIFE = 1.5; // seconds
const FROM = 10.5, FULL = 17; // m/s of wind: where spray starts, and where it is everywhere

export function createSpray({ level = 2 } = {}) {
  if (!(level > 0)) return null;
  const capacity = Math.round(1100 * level);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const corner = attribute('position', 'vec3');
  const id = instanceIndex;
  const t = uniforms.time;
  // each puff lives again and again: a new place every life, so the spray never repeats on the spot
  const clock = t.div(LIFE).add(hash(id));
  const life = floor(clock), age = fract(clock).mul(LIFE);
  const k = id.add(life.toUint().mul(7919));
  const seed = vec2(hash(k), hash(k.add(104729)));
  const born = t.sub(age);
  const home = mod(seed.mul(BOX).sub(cameraPosition.xz), vec2(BOX)).sub(BOX / 2).add(cameraPosition.xz);
  const h0 = waveHeightNode(home, born);
  // only the tops throw spray: how far this spot stood above the middle of the sea when the puff was born
  const tall = smoothstep(W.sea.mul(0.16).add(0.04), W.sea.mul(0.4).add(0.08), h0);
  const blow = smoothstep(FROM, FULL, W.windSpeed);
  const u = hash(k.add(31));
  const drift = W.wind.mul(age.mul(u.mul(0.25).add(0.45)));
  const up = age.mul(u.mul(1.3).add(0.6)).sub(age.mul(age).mul(1.1));
  const at = vec3(home.x.add(drift.x), h0.add(up).add(0.05), home.y.add(drift.y));
  const toEye = cameraPosition.sub(at);
  const dist = length(toEye);
  const size = age.div(LIFE).mul(1.1).add(0.22).mul(u.mul(0.7).add(0.65));
  // drawn out down the wind, low over the water: a torn veil, not a ball
  const down = normalize(vec3(W.wind.x, 0, W.wind.y).add(vec3(1e-4, 0, 0)));
  const top = normalize(cross(down, toEye).add(vec3(0, 1e-4, 0)));
  const side = down;
  const long = age.div(LIFE).mul(2.6).add(1.1).mul(u.mul(0.6).add(0.7));
  const fade = (
    tall.mul(blow).mul(smoothstep(0, 0.12, age)).mul(float(1).sub(age.div(LIFE)).pow(1.5))
      .mul(smoothstep(1.5, 5, dist)).mul(float(1).sub(smoothstep(BOX * 0.36, BOX * 0.5, dist)))
  );
  const vFade = varying(fade, 'vSprayFade');

  const material = new THREE.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  material.side = THREE.DoubleSide;
  // a puff that is not showing is not rasterised at all
  material.positionNode = at.add(side.mul(corner.x.mul(long))).add(top.mul(corner.y.mul(size).mul(top.y.sign())))
    .add(vec3(0, fade.lessThanEqual(0.004).select(float(-1e5), float(0)), 0));
  material.colorNode = Fn(() => uniforms.airSkyFill.mul(Math.PI * 0.62).add(uniforms.airColor.mul(0.45)).add(vec3(0.8, 0.86, 1.0).mul(W.flash)))();
  material.opacityNode = Fn(() => {
    const r = length(corner.xy);
    // thick at the water, thinning upward and toward its ends
    return smoothstep(1, 0.1, r).mul(smoothstep(1.0, -0.6, corner.y)).mul(vFade).mul(0.85);
  })();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sea-spray';
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  mesh.visible = false;
  return {
    mesh,
    capacity,
    update(camera, windSpeed, sea) {
      const on = windSpeed > FROM && sea > 0.2 && camera.position.y > eyeLevel() - 0.05;
      geometry.instanceCount = on ? Math.round(capacity * Math.min(1, (windSpeed - FROM) / (FULL - FROM) + 0.25)) : 0;
      mesh.visible = on;
    },
    get count() { return mesh.visible ? geometry.instanceCount : 0; },
  };
}
