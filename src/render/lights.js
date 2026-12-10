// One sun and one fill. The sun carries the caustics and casts shadows in a box that follows the swimmer;
// the fill is the light of the water above and the bounce off white sand below.
import * as THREE from 'three/webgpu';
import { SUN_DIR, SHADOW_LAYER } from '../core/config.js';
import { SUN_DIR_WATER, sunColorNode } from './optics.js';

export function createLights(scene, { shadowSize = 2048 } = {}) {
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.colorNode = sunColorNode;
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  const box = 22;
  const c = sun.shadow.camera;
  c.left = c.bottom = -box;
  c.right = c.top = box;
  c.near = 1;
  c.far = 110;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 2.5;
  // the reef stands still: the shadow map is redrawn every other frame, and at once when its box moves
  // layer 1 holds stand-ins that exist only to cast shadows (see SHADOW_LAYER in core/config.js)
  sun.shadow.camera.layers.enable(SHADOW_LAYER);
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  scene.add(sun, sun.target);

  const underSky = new THREE.Color('#b4dcf2');
  const underGround = new THREE.Color('#d9c4a0');
  const airSky = new THREE.Color('#b9d4f5');
  const airGround = new THREE.Color('#b9ab87');
  const fill = new THREE.HemisphereLight(underSky, underGround, 1.35);
  scene.add(fill);

  const forward = new THREE.Vector3(), dir = new THREE.Vector3();
  const texel = (box * 2) / shadowSize;
  const lastTarget = new THREE.Vector3(1e9, 0, 0);
  let frame = 0;
  return {
    sun,
    fill,
    update(camera) {
      // ease between the underwater and open-air light so surfacing never pops
      const air = THREE.MathUtils.smoothstep(camera.position.y, -0.5, 0.35);
      dir.copy(SUN_DIR_WATER).lerp(SUN_DIR, air).normalize();
      camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      const tx = camera.position.x + forward.x * 11;
      const tz = camera.position.z + forward.z * 11;
      // snapping the box to whole texels stops shadow edges from crawling as you swim
      const snap = texel * 4;
      sun.target.position.set(Math.round(tx / snap) * snap, -5, Math.round(tz / snap) * snap);
      sun.position.copy(sun.target.position).addScaledVector(dir, 55);
      sun.target.updateMatrixWorld();
      if (++frame % 2 === 0 || !lastTarget.equals(sun.target.position)) sun.shadow.needsUpdate = true;
      lastTarget.copy(sun.target.position);
      fill.color.copy(underSky).lerp(airSky, air);
      fill.groundColor.copy(underGround).lerp(airGround, air);
      fill.intensity = 1.35 + (1.1 - 1.35) * air;
    },
  };
}
