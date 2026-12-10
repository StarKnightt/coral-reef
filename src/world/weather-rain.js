// Rain: thin streaks falling through a box that travels with the eye, one instanced draw. Every drop is placed by
// the vertex shader from its index and an offset the CPU integrates from the wind and the fall speed (so a
// change in the wind never makes the rain jump), stretched along its velocity relative to the eye (from a boat
// at speed it comes at you), at least a pixel wide and fainter for it, so it never sparkles or aliases.
// No buffer is touched after start-up: how hard it rains is only how many instances are drawn.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec2, vec3, vec4, float, uniform, hash, instanceIndex, cameraPosition, mod, normalize, cross,
  length, smoothstep, varying, max, min, mix, sin, clamp,
} from 'three/tsl';
import { W } from './weather-uniforms.js';
import { uniforms } from '../render/optics.js';
import { eyeLevelNode, eyeLevel } from './waves.js';

const BOX = new THREE.Vector3(30, 20, 30);
/** Drops at `level` 1; the tier's level multiplies it (0 = no streaks at all). */
const PER_LEVEL = 4200;
const FALL = 8.5; // m/s, a typical big tropical drop

export function createRain({ level = 2 } = {}) {
  if (!(level > 0)) return null;
  const capacity = Math.round(PER_LEVEL * level);

  const geometry = new THREE.InstancedBufferGeometry();
  // x across the streak (-0.5..0.5), y along it (0 tail .. 1 head)
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3));
  geometry.setIndex([0, 2, 1, 1, 2, 3]);
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const offset = uniform(new THREE.Vector3()); // integrated fall and drift, metres
  const eyeVel = uniform(new THREE.Vector3()); // how the eye moves, m/s
  const pixel = uniform(0.0011); // radians per pixel
  const light = uniform(new THREE.Color(0.6, 0.63, 0.66));

  const corner = attribute('position', 'vec3');
  const id = instanceIndex;
  const seed = vec3(hash(id), hash(id.add(7919)), hash(id.add(104729)));
  const big = hash(id.add(31)); // drop size: bigger ones fall faster and show brighter
  const speedK = big.mul(0.45).add(0.78);
  const box = vec3(BOX.x, BOX.y, BOX.z);
  const at = mod(seed.mul(box).add(offset.mul(vec3(1, speedK, 1))).sub(cameraPosition), box).sub(box.mul(0.5)).add(cameraPosition);
  const vel = vec3(W.wind.x.mul(0.92), speedK.mul(-FALL), W.wind.y.mul(0.92)).sub(eyeVel);
  const axis = normalize(vel);
  const toEye = cameraPosition.sub(at);
  const dist = length(toEye);
  const side = normalize(cross(axis, toEye.div(max(dist, 1e-3))).add(vec3(1e-5, 0, 0)));
  // a streak is what the eye sees of a drop in about 1/25 s
  const len = clamp(length(vel).mul(0.042), 0.22, 1.4);
  const width = max(float(0.0016).add(big.mul(0.0014)), dist.mul(pixel).mul(1.15));
  const thin = min(float(1), float(0.0016).add(big.mul(0.0014)).div(width));
  const vFade = varying(
    thin.mul(smoothstep(0.35, 1.4, dist)).mul(float(1).sub(smoothstep(BOX.x * 0.32, BOX.x * 0.5, dist)))
      // never under the water: the sea hides what falls into it
      .mul(smoothstep(-0.05, 0.25, at.y.sub(eyeLevelNode))).mul(big.mul(0.6).add(0.55)),
    'vRainFade',
  );

  const material = new THREE.MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  material.side = THREE.DoubleSide;
  material.positionNode = at.add(axis.mul(corner.y.sub(0.5).mul(len))).add(side.mul(corner.x.mul(width)));
  // a drop shows the sky's light bent through it: brighter than the air behind it, brightest in a flash
  material.colorNode = Fn(() => uniforms.airColor.mul(1.8).add(vec3(light).mul(0.3)).add(vec3(0.8, 0.86, 1.0).mul(W.flash.mul(1.6))))();
  material.opacityNode = Fn(() => {
    const across = float(1).sub(corner.x.mul(2).abs()).pow(1.5);
    const along = sin(corner.y.mul(Math.PI)).mul(mix(float(0.55), float(1), corner.y));
    return across.mul(along).mul(vFade).mul(W.rain.mul(0.3).add(0.3));
  })();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'rain';
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  mesh.visible = false;

  const last = new THREE.Vector3(), v = new THREE.Vector3();
  let first = true;
  return {
    mesh,
    capacity,
    /** rain 0..1, wind {x, z}; light: the colour the streaks catch. */
    update(dt, camera, rain, wind, renderer, skyLight) {
      if (first || dt <= 0) { last.copy(camera.position); first = false; }
      if (dt > 0) {
        v.copy(camera.position).sub(last).divideScalar(dt);
        if (v.lengthSq() > 60 * 60) v.setScalar(0); // a jump (teleport), not a speed
        eyeVel.value.lerp(v, 1 - Math.exp(-dt * 8));
        last.copy(camera.position);
        offset.value.x += wind.x * 0.92 * dt;
        offset.value.y -= FALL * dt;
        offset.value.z += wind.z * 0.92 * dt;
        // keep the numbers small: the pattern repeats every box anyway (the y repeat is per drop speed, so it
        // is wrapped by a whole number of boxes times every speed only rarely: let it run, it is a float32 of
        // metres and stays exact enough for hours)
        offset.value.x %= BOX.x * 1000; offset.value.z %= BOX.z * 1000;
      }
      const above = camera.position.y > eyeLevel() - 0.05;
      const n = Math.round(capacity * Math.min(1, rain * 1.1));
      geometry.instanceCount = n;
      mesh.visible = above && n > 0;
      const h = renderer?.domElement?.height || 1080;
      pixel.value = (2 * Math.tan(((camera.fov ?? 62) * Math.PI) / 360)) / h;
      light.value.setRGB(0.42, 0.45, 0.5).multiplyScalar(0.55 + 0.6 * skyLight);
    },
    get count() { return geometry.instanceCount; },
  };
}
void vec2; void vec4;
