// Living light in the dark water, all of it drawn as small additive sprites (no light sources):
//   sparks     plankton that flash blue-green when something moves through it: your own wake (a trail of
//              where the eye has been, fading), and the creature's body, so in the dark you can see where it
//              is moving by what it sets alight
//   glowers    small glowing things on the floor and the walls round you: dots, clusters, the odd worm
//   far        faint drifting lights out in the open water, too far to make out
//   vents      the black smokers in the trench: a dull glow at each chimney's mouth and the plume above it
//              (dark particles, lit only by the torch)
// None of it is drawn or updated above about forty metres. The glowers and far lights go out while the
// creature is about (`hush`), as everything small does when something big comes.
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, uv, uniform, uniformArray, hash, instanceIndex, cameraPosition, mod, sin, cos, length,
  smoothstep, mix, exp, dot, max, min, fract, Loop, int, instancedBufferAttribute, select,
} from 'three/tsl';
import { uniforms } from '../render/optics.js';
import { D } from '../render/depth-light.js';
import { floorAt } from '../world/archipelago.js';
import { FEATURES } from '../world/features.js';
import { rng } from '../core/noise.js';

const TRAIL = 8, BODY = 6;

function glowMaterial() {
  const m = new THREE.SpriteNodeMaterial();
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  return m;
}
/** Light from a glowing thing seen through `d` m of water. */
const through = (d) => exp(d.mul(uniforms.haze).mul(-1.1));

export function createDeepLife({ scene, quality, camera }) {
  const tier = (quality?.snow ?? 5000) >= 5000 ? 2 : (quality?.snow ?? 5000) >= 3000 ? 1 : 0;
  const r = rng(90210);
  const group = new THREE.Group();
  group.name = 'deep-life';
  group.visible = false;
  scene.add(group);
  const show = uniform(0); // 0 above ~40 m .. 1 in the dark
  const hush = uniform(0); // 1: the small lights are out

  // ---------------------------------------------------------------- sparks
  const trail = Array.from({ length: TRAIL }, () => new THREE.Vector4(0, 1e4, 0, 0));
  const body = Array.from({ length: BODY }, () => new THREE.Vector4(0, 1e4, 0, 0));
  const trailU = uniformArray(trail, 'vec4'), bodyU = uniformArray(body, 'vec4');
  {
    const N = [700, 1500, 2600][tier];
    const box = vec3(16, 11, 16);
    const m = glowMaterial();
    const k = instanceIndex;
    const seed = vec3(hash(k.add(3)), hash(k.add(9187)), hash(k.add(77713)));
    const t = uniforms.time;
    const drift = vec3(sin(t.mul(0.11).add(seed.x.mul(50))).mul(0.3), sin(t.mul(0.07).add(seed.y.mul(50))).mul(0.25), cos(t.mul(0.09).add(seed.z.mul(50))).mul(0.3));
    const at = mod(seed.mul(box).add(drift).sub(cameraPosition), box).sub(box.mul(0.5)).add(cameraPosition);
    m.positionNode = at;
    const stir = Fn(() => {
      const sum = float(0).toVar();
      Loop(TRAIL, ({ i }) => {
        const q = trailU.element(i);
        const d = at.sub(q.xyz);
        sum.addAssign(exp(dot(d, d).mul(-1.6)).mul(q.w));
      });
      Loop(BODY, ({ i }) => {
        const q = bodyU.element(i);
        const d = at.sub(q.xyz);
        sum.addAssign(exp(dot(d, d).mul(-0.35)).mul(q.w));
      });
      return sum;
    })();
    // each one flashes on its own beat once stirred, and a few go off by themselves
    const beat = sin(t.mul(seed.y.mul(9).add(6)).add(seed.x.mul(80))).mul(0.5).add(0.5);
    const lone = smoothstep(0.985, 1.0, sin(t.mul(0.37).add(seed.z.mul(200))));
    const flash = min(stir.mul(beat.mul(0.7).add(0.3)), 1.4).add(lone.mul(0.35).mul(float(1).sub(hush)));
    const dist = length(at.sub(cameraPosition));
    const size = hash(k.add(41)).mul(0.012).add(0.012).mul(flash.mul(0.6).add(0.5));
    m.scaleNode = vec2(size, size);
    const round = smoothstep(0.5, 0.0, length(uv().sub(0.5)));
    m.colorNode = mix(vec3(0.25, 0.85, 1.0), vec3(0.45, 1.0, 0.75), seed.z).mul(round.pow(1.6));
    m.opacityNode = flash.mul(show).mul(through(dist)).mul(smoothstep(0.25, 0.8, dist)).mul(smoothstep(8, 5.5, dist)).mul(1.6);
    const sprite = new THREE.Sprite(m);
    sprite.count = N;
    sprite.frustumCulled = false;
    sprite.renderOrder = 6;
    sprite.name = 'deep-sparks';
    group.add(sprite);
  }

  // ---------------------------------------------------------------- glowers on the floor and walls
  const G = [60, 120, 180][tier];
  const gData = new Float32Array(G * 4); // x, y, z, kind + seed
  const gAttr = new THREE.InstancedBufferAttribute(gData, 4);
  gAttr.setUsage(THREE.DynamicDrawUsage);
  const slots = Array.from({ length: G }, () => ({ x: 0, z: 0, on: false }));
  {
    const m = glowMaterial();
    const a = instancedBufferAttribute(gAttr);
    m.positionNode = a.xyz;
    const kind = a.w.floor(), seed = fract(a.w);
    const t = uniforms.time;
    const pulse = sin(t.mul(seed.mul(1.3).add(0.35)).add(seed.mul(60))).mul(0.4).add(0.6);
    const size = select(kind.lessThan(0.5), float(0.05), select(kind.lessThan(1.5), float(0.16), float(0.09))).mul(seed.mul(0.8).add(0.6));
    m.scaleNode = vec2(size, size);
    const p = uv().sub(0.5);
    // dots are round; clusters are a few dots; worms a short glowing line
    const dot1 = smoothstep(0.5, 0.0, length(p));
    const cluster = smoothstep(0.16, 0.0, length(p.sub(vec2(0.12, 0.05)))).add(smoothstep(0.14, 0.0, length(p.add(vec2(0.14, -0.08))))).add(smoothstep(0.12, 0.0, length(p.add(vec2(-0.02, 0.17)))));
    const worm = smoothstep(0.08, 0.0, length(vec2(p.x, p.y.sub(sin(p.x.mul(12).add(t.add(seed.mul(9)))).mul(0.08))))).mul(smoothstep(0.5, 0.3, p.x.abs()));
    const shape = select(kind.lessThan(0.5), dot1, select(kind.lessThan(1.5), cluster, worm));
    const col = select(kind.lessThan(0.5), vec3(0.3, 0.8, 1.0), select(kind.lessThan(1.5), vec3(0.35, 1.0, 0.6), vec3(0.9, 0.35, 1.0)));
    m.colorNode = col.mul(shape);
    const dist = length(a.xyz.sub(cameraPosition));
    m.opacityNode = pulse.mul(show).mul(float(1).sub(hush)).mul(through(dist)).mul(smoothstep(45, 30, dist)).mul(0.9);
    const sprite = new THREE.Sprite(m);
    sprite.count = G;
    sprite.frustumCulled = false;
    sprite.renderOrder = 6;
    sprite.name = 'deep-glowers';
    group.add(sprite);
  }

  // ---------------------------------------------------------------- far lights in the open water
  {
    const N = [14, 24, 36][tier];
    const box = vec3(110, 60, 110);
    const m = glowMaterial();
    const k = instanceIndex;
    const seed = vec3(hash(k.add(501)), hash(k.add(6007)), hash(k.add(30011)));
    const t = uniforms.time;
    const drift = vec3(t.mul(0.05), sin(t.mul(0.03).add(seed.y.mul(30))).mul(2), t.mul(-0.03));
    const at = mod(seed.mul(box).add(drift).sub(cameraPosition), box).sub(box.mul(0.5)).add(cameraPosition);
    m.positionNode = at;
    const dist = length(at.sub(cameraPosition));
    const size = seed.x.mul(0.25).add(0.18);
    m.scaleNode = vec2(size, size);
    const pulse = smoothstep(0.2, 1.0, sin(t.mul(seed.z.mul(0.8).add(0.25)).add(seed.x.mul(40)))).mul(0.8).add(0.1);
    const round = smoothstep(0.5, 0.0, length(uv().sub(0.5))).pow(2);
    m.colorNode = mix(vec3(0.3, 0.6, 1.0), vec3(0.4, 1.0, 0.8), seed.y).mul(round);
    m.opacityNode = pulse.mul(show).mul(smoothstep(0.4, 1.0, D.deep)).mul(float(1).sub(hush)).mul(through(dist)).mul(smoothstep(14, 24, dist)).mul(smoothstep(55, 40, dist)).mul(2.2);
    const sprite = new THREE.Sprite(m);
    sprite.count = N;
    sprite.frustumCulled = false;
    sprite.renderOrder = 6;
    sprite.name = 'deep-far';
    group.add(sprite);
  }

  // ---------------------------------------------------------------- the vents (built when one is near)
  let vents = null, ventList = null, ventGroup = null;
  ventList = (FEATURES ?? []).filter((f) => f.kind === 'vents' && Array.isArray(f.chimneys));
  function buildVents(f) {
    ventGroup?.removeFromParent();
    const tops = f.chimneys.slice(0, 8);
    const P = 48; // puffs a chimney
    const N = tops.length * P;
    const data = new Float32Array(N * 4);
    tops.forEach((c, i) => { for (let k = 0; k < P; k++) data.set([c.x, c.y, c.z, c.h], (i * P + k) * 4); });
    const attr = new THREE.InstancedBufferAttribute(data, 4);
    const a = instancedBufferAttribute(attr);
    const k = instanceIndex;
    const t = uniforms.time;
    const seed = vec2(hash(k.add(13)), hash(k.add(1709)));
    // a puff's age: they leave the chimney one after another and rise, spreading and slowing
    const age = fract(t.mul(0.07).add(seed.x));
    const rise = age.pow(0.7).mul(a.w.mul(1.2).add(10));
    const spread = age.mul(age).mul(3.5).add(0.25);
    const ang = seed.y.mul(6.283).add(t.mul(0.2));
    const at = a.xyz.add(vec3(cos(ang).mul(spread).add(age.mul(2.5)), rise, sin(ang).mul(spread).add(age.mul(-1.2))));
    // the plume: dark, soft, lit by the torch like anything else (fog on)
    const smoke = new THREE.SpriteNodeMaterial();
    smoke.transparent = true;
    smoke.depthWrite = false;
    smoke.positionNode = at;
    const size = age.mul(5).add(0.8);
    smoke.scaleNode = vec2(size, size);
    const soft = smoothstep(0.5, 0.1, length(uv().sub(0.5)));
    smoke.colorNode = vec3(0.07, 0.065, 0.06);
    smoke.opacityNode = soft.mul(smoothstep(0.0, 0.06, age)).mul(smoothstep(1.0, 0.5, age)).mul(0.5);
    const plume = new THREE.Sprite(smoke);
    plume.count = N;
    plume.frustumCulled = false;
    plume.renderOrder = 5;
    // and a dull red glow at each mouth
    const glow = glowMaterial();
    const ga = instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(tops.flatMap((c) => [c.x, c.y + 0.3, c.z, c.h])), 4));
    glow.positionNode = ga.xyz;
    const gs = ga.w.mul(0.12).add(1.2);
    glow.scaleNode = vec2(gs, gs);
    const flick = sin(t.mul(3.1).add(hash(k).mul(30))).mul(0.15).add(sin(t.mul(7.7)).mul(0.08)).add(0.77);
    glow.colorNode = vec3(1.0, 0.38, 0.12).mul(smoothstep(0.5, 0.0, length(uv().sub(0.5))).pow(2.2));
    glow.opacityNode = flick.mul(through(length(ga.xyz.sub(cameraPosition)))).mul(0.7);
    const mouths = new THREE.Sprite(glow);
    mouths.count = tops.length;
    mouths.frustumCulled = false;
    mouths.renderOrder = 6;
    ventGroup = new THREE.Group();
    ventGroup.name = 'vent-plumes';
    ventGroup.add(plume, mouths);
    scene.add(ventGroup);
    return f;
  }

  // ---------------------------------------------------------------- the CPU side
  let trailAt = 0, trailNext = 0, placeIdx = 0, ventCheck = 0;
  const last = new THREE.Vector3(), cam = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  let haveLast = false;

  function placeGlower(i, cx, cz) {
    const s = slots[i];
    // a ring of slots round the eye, each a random spot within 40 m, on the floor there if it is deep
    const a = r() * Math.PI * 2, d = 4 + Math.sqrt(r()) * 36;
    const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
    const y = floorAt(x, z);
    s.x = x; s.z = z; s.on = y < -60;
    const kind = r() < 0.55 ? 0 : r() < 0.75 ? 1 : 2;
    gData.set([x, s.on ? y + 0.06 : -1e4, z, kind + r() * 0.98], i * 4);
  }

  return {
    group,
    show, hush,
    /**
     * Once a frame. creature: { points: [Vector3...], strength } or null; hush 0..1 (the creature's presence).
     */
    update(dt, time, { creature = null, quiet = 0 } = {}) {
      const depth = D.depth.value;
      const want = Math.min(1, Math.max(0, (depth - 38) / 30));
      show.value = want;
      group.visible = want > 0.001;
      hush.value += (quiet - hush.value) * (1 - Math.exp(-dt * (quiet > hush.value ? 0.6 : 0.25)));
      if (!group.visible) {
        haveLast = false;
        if (ventGroup) ventGroup.visible = false;
        return;
      }
      cam.copy(camera.position);
      // the trail of where you have been, every 0.12 s, stronger the faster you went
      trailAt -= dt;
      if (!haveLast) { last.copy(cam); haveLast = true; }
      if (trailAt <= 0 && dt > 0) {
        const sp = cam.distanceTo(last) / Math.max(0.12 - trailAt, 1e-3);
        last.copy(cam);
        trailAt = 0.12;
        const q = trail[trailNext++ % TRAIL];
        q.set(cam.x, cam.y - 0.3, cam.z, Math.min(1.5, Math.max(0, sp - 0.15) * 0.9));
      }
      for (const q of trail) q.w *= Math.exp(-dt * 1.3);
      // the creature's body sets them off too
      for (let i = 0; i < BODY; i++) {
        const p = creature?.points?.[i];
        if (p) body[i].set(p.x, p.y, p.z, creature.strength ?? 1);
        else body[i].w = 0;
      }
      // glowers: re-place the ones left behind, a few a frame
      for (let n = 0; n < 6; n++) {
        const i = placeIdx++ % G;
        const s = slots[i];
        if (!s.on || Math.hypot(s.x - cam.x, s.z - cam.z) > 42 || r() < 0.002) placeGlower(i, cam.x, cam.z);
      }
      gAttr.needsUpdate = true;
      // vents: build the plume for one within reach
      ventCheck -= dt;
      if (ventList && ventCheck <= 0) {
        ventCheck = 1;
        let near = null;
        for (const f of ventList) if (Math.hypot(f.x - cam.x, f.z - cam.z) < 170) near = f;
        if (near && near !== vents) vents = buildVents(near);
        if (ventGroup) ventGroup.visible = !!near;
      }
      void time; void tmp;
    },
  };
}
