// The things floating in the water: fine drifting particles that wrap around the swimmer, and a pool of
// bubbles, coral crumbs and spray drops.
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, uv, uniform, hash, instanceIndex, instancedDynamicBufferAttribute, cameraPosition,
  positionWorld, mod, sin, cos, length, smoothstep, mix, color, select,
} from 'three/tsl';
import { uniforms } from '../render/optics.js';
import { rng } from '../core/noise.js';
import { waveHeight } from '../world/waves.js';
import { seabed } from '../world/layout.js';
import { D, deepLight, torchAt } from '../render/depth-light.js';

/**
 * The fine stuff always drifting in the water. Below the shallows it dims with the daylight like everything
 * else and catches the torch (render/depth-light.js); `deep` makes a second, denser fall that only shows down
 * there (fx/deep.js shows and hides it).
 */
export function createMarineSnow(count = 4000, { deep = false } = {}) {
  const box = vec3(18, 9, 18);
  const material = new THREE.SpriteNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  const k = instanceIndex;
  const seed = vec3(hash(k), hash(k.add(7919)), hash(k.add(104729)));
  const t = uniforms.time;
  const drift = vec3(
    t.mul(0.035).add(sin(t.mul(0.23).add(seed.x.mul(40))).mul(0.12)),
    sin(t.mul(0.17).add(seed.y.mul(40))).mul(0.14).sub(t.mul(0.008)),
    t.mul(0.018).add(cos(t.mul(0.19).add(seed.z.mul(40))).mul(0.12)),
  );
  const at = mod(seed.mul(box).add(drift).sub(cameraPosition), box).sub(box.mul(0.5)).add(cameraPosition);
  material.positionNode = at;
  const size = deep ? hash(k.add(31)).pow(2).mul(0.014).add(0.004) : hash(k.add(31)).pow(3).mul(0.011).add(0.0032);
  material.scaleNode = vec2(size, size);
  const distance = length(at.sub(cameraPosition));
  const round = smoothstep(0.5, 0.12, length(uv().sub(0.5)));
  const fade = smoothstep(0.25, 0.9, distance).mul(smoothstep(9, 4, distance)).mul(smoothstep(0.02, -0.3, at.y));
  const twinkle = sin(t.mul(1.7).add(seed.x.mul(90))).mul(0.3).add(0.7);
  // the daylight left at its depth (and the sky's: at night the specks are dark), and the torch's beam
  const lit = vec3(0.86, 0.98, 1.0).mul(deepLight(at.y.negate().max(0))).mul(D.day.max(0.03));
  material.colorNode = deep ? lit.mul(0.8).add(torchAt(at).mul(0.55)) : lit.add(torchAt(at).mul(0.45));
  // seen from above, nothing in the water may draw over the surface
  const show = deep ? smoothstep(0.05, 0.5, D.deep) : float(1);
  material.opacityNode = round.mul(fade).mul(twinkle).mul(deep ? 0.6 : 0.55).mul(smoothstep(0.02, -0.1, cameraPosition.y)).mul(show);
  const sprite = new THREE.Sprite(material);
  sprite.count = count;
  sprite.frustumCulled = false;
  sprite.renderOrder = 6;
  sprite.name = deep ? 'deep-snow' : 'snow';
  return sprite;
}

const BUBBLE = 0, CRUMB = 1, DROP = 2;

export function createParticlePool(max = 900) {
  const data = new Float32Array(max * 4); // xyz, size
  const style = new Float32Array(max * 4); // kind, alpha, seed, unused
  const dataAttr = new THREE.InstancedBufferAttribute(data, 4);
  const styleAttr = new THREE.InstancedBufferAttribute(style, 4);
  dataAttr.setUsage(THREE.DynamicDrawUsage);
  styleAttr.setUsage(THREE.DynamicDrawUsage);
  const d = instancedDynamicBufferAttribute(dataAttr);
  const s = instancedDynamicBufferAttribute(styleAttr);

  const material = new THREE.SpriteNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  // (they shine with the light around them: by night only the torch shows them)
  material.userData.ambient = true;
  material.positionNode = d.xyz;
  // drops in the air are drawn out along their fall
  material.scaleNode = vec2(d.w, d.w.mul(s.w.add(1)));
  const look = Fn(() => {
    const p = uv().sub(0.5).mul(2);
    const r = length(p);
    const disc = smoothstep(1.0, 0.86, r);
    // a bubble is mostly rim: it mirrors the light around its edge and is clear in the middle
    const rim = smoothstep(0.5, 0.95, r);
    const spark = smoothstep(0.34, 0.12, length(p.sub(vec2(-0.32, 0.38))));
    const under = smoothstep(0.3, 0.0, length(p.sub(vec2(0.18, -0.55))));
    const bubbleColor = mix(vec3(0.55, 0.86, 0.92), vec3(1.0), rim.mul(0.7).add(spark)).add(spark.mul(1.2));
    const bubbleAlpha = disc.mul(rim.mul(0.72).add(0.09).add(spark.mul(0.8)).add(under.mul(0.35)));
    const crumb = vec4(color('#d8cbb0'), disc.mul(0.9));
    const drop = vec4(mix(vec3(0.82, 0.93, 1.0), vec3(1.7), spark.add(smoothstep(0.6, 0.0, r).mul(0.5))), smoothstep(1.0, 0.35, r).mul(0.85));
    const bubble = vec4(bubbleColor, bubbleAlpha);
    return select(s.x.lessThan(0.5), bubble, select(s.x.lessThan(1.5), crumb, drop));
  })();
  material.colorNode = look.rgb;
  // bubbles and crumbs are under the surface: hide them from an eye above it
  const hidden = cameraPosition.y.greaterThan(0.0).and(s.x.lessThan(1.5)).and(d.y.lessThan(0.0));
  material.opacityNode = look.a.mul(s.y).mul(select(hidden, float(0), float(1)));

  const sprite = new THREE.Sprite(material);
  sprite.count = max;
  sprite.frustumCulled = false;
  sprite.renderOrder = 7;
  sprite.name = 'bubbles';

  const live = Array.from({ length: max }, () => ({ life: 0, kind: BUBBLE, p: new THREE.Vector3(), v: new THREE.Vector3(), size: 0, age: 0, seed: 0 }));
  const r = rng(31337);
  let next = 0, idle = 0;

  function emit(kind, position, velocity, size, life) {
    const q = live[next];
    next = (next + 1) % max;
    q.kind = kind;
    q.p.copy(position);
    q.v.copy(velocity);
    q.size = size;
    q.life = life;
    q.age = 0;
    q.seed = r() * 100;
    idle = 0;
  }

  const v = new THREE.Vector3(), p = new THREE.Vector3();
  const burst = (kind, at, count, { spread = 0.1, speed = [0, 0.1], up = 0, size = [0.008, 0.02], life = [3, 6] } = {}) => {
    for (let i = 0; i < count; i++) {
      p.set(at.x + r.gauss() * spread * 0.5, at.y + r.gauss() * spread * 0.5, at.z + r.gauss() * spread * 0.5);
      v.set(r.gauss(), r.gauss(), r.gauss()).normalize().multiplyScalar(r.range(...speed));
      v.y += up;
      emit(kind, p, v, size[0] + (size[1] - size[0]) * r() * r(), r.range(...life));
    }
  };

  // little streams that rise from cracks in the reef
  const vents = [[-3.1, 3.0], [5.6, -2.2], [-8.4, -7.6], [2.2, -19.6], [-21, -33], [-30.2, -15], [10.8, -26], [-12, 9]]
    .map(([x, z]) => ({ at: new THREE.Vector3(x, seabed(x, z) + 0.25, z), wait: r() * 5, left: 0 }));

  return {
    sprite,
    bubbles: (at, count, opts) => burst(BUBBLE, at, count, opts),
    crumbs: (at, count, opts) => burst(CRUMB, at, count, { speed: [0.04, 0.22], size: [0.006, 0.016], life: [1.4, 2.8], spread: 0.08, ...opts }),
    spray: (at, count, opts) => burst(DROP, at, count, { speed: [0.5, 2.6], up: 1.4, size: [0.005, 0.017], life: [0.5, 1.1], spread: 0.4, ...opts }),
    update(dt, time, camera) {
      for (const vent of vents) {
        if (vent.at.distanceToSquared(camera.position) > 24 * 24) continue;
        vent.wait -= dt;
        if (vent.wait <= 0) {
          vent.left = 1 + r() * 1.6;
          vent.wait = vent.left + 3 + r() * 6;
        }
        if (vent.left > 0) {
          vent.left -= dt;
          if (r() < dt * 13) burst(BUBBLE, vent.at, 1, { spread: 0.05, size: [0.01, 0.036], life: [7, 10] });
        }
      }
      if (idle > 1) return;
      let alive = 0;      for (let i = 0; i < max; i++) {
        const q = live[i];
        let alpha = 0;
        if (q.life > 0) alive++;
        if (q.life > 0) {
          q.life -= dt;
          q.age += dt;
          const surface = waveHeight(q.p.x, q.p.z, time);
          if (q.kind === BUBBLE) {
            // buoyancy against drag; bigger bubbles rise faster and wobble as they go
            const rise = 0.16 + q.size * 7;
            q.v.y += (rise - q.v.y) * Math.min(1, dt * 2.2);
            q.v.x *= 1 - Math.min(1, dt * 1.8);
            q.v.z *= 1 - Math.min(1, dt * 1.8);
            q.p.addScaledVector(q.v, dt);
            q.p.x += Math.sin(q.age * 9 + q.seed) * q.size * 0.55 * dt * 9;
            q.p.z += Math.cos(q.age * 7.3 + q.seed) * q.size * 0.45 * dt * 9;
            if (q.p.y > surface - 0.015) q.life = 0;
          } else if (q.kind === CRUMB) {
            q.v.y -= dt * 0.16;
            q.v.multiplyScalar(1 - Math.min(1, dt * 1.6));
            q.p.addScaledVector(q.v, dt);
          } else {
            q.v.y -= dt * 9.81 * 0.55;
            q.v.multiplyScalar(1 - Math.min(1, dt * 0.8));
            q.p.addScaledVector(q.v, dt);
            if (q.p.y < surface - 0.05 && q.v.y < 0) q.life = 0;
          }
          alpha = q.life > 0 ? Math.min(1, q.life * 2.5) * Math.min(1, q.age * 8) : 0;
        }
        const k = i * 4;
        data[k] = q.p.x;
        data[k + 1] = q.p.y;
        data[k + 2] = q.p.z;
        data[k + 3] = alpha > 0 ? q.size * (q.kind === BUBBLE ? 1 + Math.max(0, q.p.y + 3) * 0.08 : 1) : 0;
        style[k] = q.kind;
        style[k + 1] = alpha;
        style[k + 3] = q.kind === DROP ? Math.min(2.4, Math.abs(q.v.y) * 0.75) : 0;
      }
      // one more pass after the last one dies writes its zero size; after that there is nothing to do
      idle = alive === 0 ? idle + 1 : 0;
      dataAttr.needsUpdate = true;
      styleAttr.needsUpdate = true;
    },
  };
}
