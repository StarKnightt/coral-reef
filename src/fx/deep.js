// Everything the deep adds, run as one system from main.js: the light dying with depth and the torch
// (render/depth-light.js), the things you see in the dark (fx/deep-life.js, a denser fall of marine snow),
// silt where you swim near the bottom, and what lives down there (life/abyss.js). Near the surface it costs a
// few numbers a frame: nothing deep is drawn, and the creature is not even built until you first go down.
//
//   deep.state       DEEP: depth, daylight level, eye gain, torch (render/depth-light.js)
//   deep.creature    the creature (life/abyss.js): state, force(phase), on(cb)
//   deep.on(cb)      cb(type, data): the torch switching ('torch'), and everything the creature does
import * as THREE from 'three/webgpu';
import { updateDepthLight, settleEye, onDeep, DEEP, D } from '../render/depth-light.js';
import { waveHeight } from '../world/waves.js';
import { floorAt } from '../world/archipelago.js';
import { createMarineSnow } from './particles.js';
import { createDeepLife } from './deep-life.js';
import { createAbyss } from '../life/abyss.js';

export function createDeep({ scene, camera, swimmer, particles = null, post = null, boat = null, quality = null }) {
  const listeners = [];
  const emit = (type, data) => { for (const l of listeners) l(type, data); };
  swimmer?.on?.((type) => { if (type === 'teleport') settleEye(); });
  onDeep((type, data) => emit(type, data));

  // a second, thicker fall of marine snow that only shows in the deep
  const snow = createMarineSnow(Math.round((quality?.snow ?? 5000) * 0.5), { deep: true });
  snow.visible = false;
  scene.add(snow);
  const life = createDeepLife({ scene, quality, camera });
  const creature = createAbyss({ scene, camera, swimmer, post, boat, deep: DEEP });
  creature.on((type, data) => emit(type, data));

  const points = Array.from({ length: 6 }, () => new THREE.Vector3());
  const stir = { points, strength: 0 };
  const lifeIn = { creature: null, quiet: 0 };
  let siltIn = 0;
  const silt = new THREE.Vector3();

  return {
    state: DEEP,
    uniforms: D,
    creature,
    life,
    on(cb) { listeners.push(cb); },
    /** Settle the eye's adaptation at once (fixed shots and tests). */
    settle: settleEye,
    update(dt, time) {
      updateDepthLight(dt, time, camera, waveHeight(camera.position.x, camera.position.z, time));
      creature.update(dt, time);
      snow.visible = D.deep.value > 0.03;

      // the plankton the creature's body sets alight, and the small lights going out while it is about
      const c = creature.state;
      const here = c.phase !== 'absent' && creature.body;
      if (here) {
        for (let i = 0; i < points.length; i++) creature.body.pointAt(1 - (i / (points.length - 1)) * 0.9, points[i]);
        stir.strength = Math.min(1.4, 0.35 + creature.body.u.amp.value * 3);
      }
      const quiet = here ? (c.phase === 'presence' ? 0.7 : 1) : 0;
      // the breath comes quicker when something is after you
      if (swimmer) swimmer.breathRate = 1 + c.heart * 1.6;
      lifeIn.creature = here ? stir : null;
      lifeIn.quiet = quiet;
      life.update(dt, time, lifeIn);

      // silt kicked up when you swim close over the bottom
      siltIn -= dt;
      if (particles && siltIn <= 0 && dt > 0 && DEEP.depth > 6) {
        siltIn = 0.1;
        const p = camera.position, floor = floorAt(p.x, p.z);
        const v = swimmer?.velocity?.length?.() ?? 0;
        if (p.y - floor < 2.4 && v > 0.35) {
          silt.set(p.x - (swimmer.velocity.x / v) * 0.6, floor + 0.15, p.z - (swimmer.velocity.z / v) * 0.6);
          particles.crumbs(silt, Math.round(2 + v * 2), { speed: [0.05, 0.3], up: 0.12, size: [0.012, 0.04], life: [2.5, 4.5], spread: 0.7 });
        }
      }
    },
  };
}
