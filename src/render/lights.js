// One sun and one fill. The sun carries the caustics and casts shadows in a box that follows the swimmer;
// the fill is the light of the water above and the bounce off white sand below.
import * as THREE from 'three/webgpu';
import { SUN_DIR, SHADOW_LAYER } from '../core/config.js';
import { SUN_DIR_WATER, sunColorNode } from './optics.js';
import { WS } from '../world/weather-uniforms.js';
import { LAND_SHADOW } from '../world/jungle-shadow.js';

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
  const grey = new THREE.Color('#aeb6c0'), white = new THREE.Color('#dfe8ff');
  const texel = (box * 2) / shadowSize;
  const lastTarget = new THREE.Vector3(1e9, 0, 0);
  const UP = new THREE.Vector3(0, 1, 0), lsX = new THREE.Vector3(), lsY = new THREE.Vector3(), landP = new THREE.Vector3();
  let frame = 0;
  return {
    sun,
    fill,
    /** The shadow map is redrawn every this many frames while its box stands still (and at once when it moves). */
    shadowEvery: 2,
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
      // On land (TIER.landShadow, world/jungle-shadow.js) the same sun covers a wider box round the walker, so
      // trees, plants and the ground shade each other; snapped to whole texels along the light's own axes
      const land = LAND_SHADOW.box > 0 && camera.position.y > 0.6;
      if (land !== LAND_SHADOW.on) {
        LAND_SHADOW.on = land;
        const b = land ? LAND_SHADOW.box : box;
        c.left = c.bottom = -b;
        c.right = c.top = b;
        c.far = land ? 420 : 110;
        c.updateProjectionMatrix();
        sun.shadow.bias = land ? -0.0003 : -0.0004;
        sun.shadow.normalBias = land ? 0.07 : 0.025;
        sun.shadow.radius = land ? 1.1 : 2.5; // its few taps are turned by a screen noise: kept tight, it does not show
      }
      if (land) {
        const B = LAND_SHADOW.box, t = (B * 2) / shadowSize;
        landP.set(camera.position.x + forward.x * B * 0.4, camera.position.y - 2, camera.position.z + forward.z * B * 0.4);
        lsX.crossVectors(UP, dir).normalize();
        lsY.crossVectors(dir, lsX);
        const x = Math.round(landP.dot(lsX) / t) * t, y = Math.round(landP.dot(lsY) / t) * t;
        sun.target.position.copy(lsX).multiplyScalar(x).addScaledVector(lsY, y).addScaledVector(dir, landP.dot(dir));
        sun.position.copy(sun.target.position).addScaledVector(dir, 200);
        LAND_SHADOW.centre.copy(sun.target.position);
      }
      sun.target.updateMatrixWorld();
      // behind thick cloud the sun casts nothing worth redrawing a shadow map for, and nor does it this deep
      // (depth-light.js: past 60 m what light there is comes from all round)
      if (WS.sunVis > 0.06 && camera.position.y > -60 && (++frame % this.shadowEvery === 0 || !lastTarget.equals(sun.target.position))) sun.shadow.needsUpdate = true;
      lastTarget.copy(sun.target.position);
      fill.color.copy(underSky).lerp(airSky, air);
      fill.groundColor.copy(underGround).lerp(airGround, air);
      // the weather: a dimmer, greyer dome under cloud; lightning lights everything for an instant
      const overcast = Math.min(1, Math.max(0, (WS.cloud - 0.4) / 0.6));
      fill.color.lerp(grey, overcast * 0.55);
      const flash = WS.flash * (0.3 + air * 0.75);
      fill.intensity = (1.35 + (1.1 - 1.35) * air) * WS.skyLight + flash;
      if (flash > 0) fill.color.lerp(white, flash / (fill.intensity + 1e-3));
    },
  };
}
