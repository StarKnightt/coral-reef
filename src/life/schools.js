// Schooling fish, flocking on the GPU: they keep their distance, match their neighbours, stay by their
// patch of reef, keep off the floor and the surface, and split around a swimmer then close up again.
//
// How a school takes you depends on how you behave (see senses.js). Swim at it and it clears a lane well
// ahead of you; drift and it lets you close; hang still and the bold species come to look. A fright passes
// from fish to fish, so the far side of a school turns before it could have seen you. Frightened fish bunch
// and line up; the small reef species drop into the coral. A splash at the surface sends a shock outward,
// everything parts around the turtle, and the pickers gather where a parrotfish is crunching coral.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, float, int, vec2, vec3, vec4, uniform, instancedArray, instanceIndex, texture, normalGeometry,
  normalLocal, positionGeometry, dot, cross, normalize, length, max, min, clamp, sin, cos, mix, hash, exp, step, smoothstep,
} from 'three/tsl';
import { fishGeometry, SHAPES } from './fish-geometry.js';
import { fishMaterial, swimPose, finKind } from './fish-material.js';
import { rng } from '../core/noise.js';
import { seabed, reefness } from '../world/layout.js';
import { SHOCKS, SHOCK_SPEED, shockReach } from './senses.js';

const MAP = { x0: -64, z0: -84, size: 128, res: 192 };

function makeFloorMap() {
  const { x0, z0, size, res } = MAP;
  const data = new Uint16Array(res * res);
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = x0 + ((i + 0.5) / res) * size, z = z0 + ((j + 0.5) / res) * size;
      // the canopy of coral counts as floor
      data[j * res + i] = THREE.DataUtils.toHalfFloat(seabed(x, z) + reefness(x, z) * 0.55);
    }
  }
  const t = new THREE.DataTexture(data, res, res, THREE.RedFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Temperament, per species:
//   curious  how strongly a still swimmer draws them in, and `ring` how close they come (m)
//   shelter  how hard they drop toward the coral when frightened
//   bunch    how much tighter the school pulls together when frightened
//   peck     how keenly they pick at the crumbs a parrotfish leaves
const TEMPER = {
  anthias: { curious: 0.35, ring: 1.7, shelter: 1, bunch: 1.2, peck: 0.7 },
  chromis: { curious: 0.55, ring: 1.4, shelter: 1, bunch: 1.5, peck: 1 },
  sergeant: { curious: 1, ring: 1.0, shelter: 0.3, bunch: 1, peck: 1 },
  snapper: { curious: 0, ring: 0, shelter: 0, bunch: 3, peck: 0 },
  fusilier: { curious: 0, ring: 0, shelter: 0, bunch: 2.2, peck: 0 },
};

// anchor(t) -> [x, y, z]
const FLOCKS = [
  { name: 'anthias-a', species: 'anthias', count: 110, size: 0.105, spread: 1.7, speed: [0.12, 0.65], near: 0.55, gap: 0.2, orbit: 0.1, wander: 0.55, flee: [1.5, 9],
    anchor: (t) => [3.6 + Math.sin(t * 0.09) * 0.7, -3.35 + Math.sin(t * 0.13) * 0.2, 0.7 + Math.cos(t * 0.07) * 0.9] },
  { name: 'anthias-b', species: 'anthias', count: 90, size: 0.1, spread: 1.4, speed: [0.12, 0.65], near: 0.55, gap: 0.2, orbit: 0.1, wander: 0.55, flee: [1.5, 9],
    anchor: (t) => [-4.4 + Math.sin(t * 0.11) * 0.6, -3.7 + Math.sin(t * 0.17) * 0.2, 1.2 + Math.cos(t * 0.08) * 0.8] },
  { name: 'anthias-c', species: 'anthias', count: 130, size: 0.11, spread: 2.2, speed: [0.12, 0.7], near: 0.6, gap: 0.22, orbit: 0.1, wander: 0.55, flee: [1.8, 9],
    anchor: (t) => [12.6 + Math.sin(t * 0.08) * 0.8, -2.9, -20.5 + Math.cos(t * 0.1) * 1.2] },
  // over the sea-fan wall by the drop-off
  { name: 'anthias-d', species: 'anthias', count: 150, size: 0.11, spread: 2.0, speed: [0.12, 0.7], near: 0.6, gap: 0.22, orbit: 0.1, wander: 0.55, flee: [1.6, 9],
    anchor: (t) => [-29.4 + Math.sin(t * 0.09) * 0.8, -2.55 + Math.sin(t * 0.15) * 0.25, -30.6 + Math.cos(t * 0.11) * 1.1] },
  { name: 'chromis', species: 'chromis', count: 150, size: 0.075, spread: 1.5, speed: [0.1, 0.55], near: 0.45, gap: 0.14, orbit: 0.12, wander: 0.5, flee: [1.6, 10],
    anchor: (t) => [-6.6 + Math.sin(t * 0.1) * 0.9, -2.9 + Math.sin(t * 0.2) * 0.2, -8.2 + Math.cos(t * 0.12) * 0.9] },
  { name: 'snappers', species: 'snapper', count: 190, size: 0.24, spread: 2.1, speed: [0.35, 1.5], near: 0.95, gap: 0.36, orbit: 0.5, wander: 0.18, flee: [1.8, 12],
    anchor: (t) => [3.4 + Math.sin(t * 0.055) * 3.4, -3.8 + Math.sin(t * 0.09) * 0.35, -24 + Math.cos(t * 0.055) * 4.5] },
  { name: 'fusiliers', species: 'fusilier', count: 240, size: 0.26, spread: 2.8, speed: [0.8, 2.3], near: 1.2, gap: 0.42, orbit: 0.35, wander: 0.15, flee: [2.0, 12],
    anchor: (t) => [-24 + Math.sin(t * 0.085) * 7, -2.9 + Math.sin(t * 0.12) * 0.6, -26 + Math.cos(t * 0.085) * 13] },
  { name: 'sergeants', species: 'sergeant', count: 46, size: 0.13, spread: 2.4, speed: [0.12, 0.7], near: 0.8, gap: 0.3, orbit: 0.12, wander: 0.5, flee: [1.8, 8],
    anchor: (t) => [-9.5 + Math.sin(t * 0.07) * 1.5, -2.1, -2.4 + Math.cos(t * 0.09) * 1.5] },
];

export function createSchools({ renderer, scale = 1, senses = null }) {
  const floorMap = makeFloorMap();
  const dtU = uniform(1 / 60);
  const timeU = uniform(0);
  const player = uniform(new THREE.Vector3(0, 100, 0));
  const playerVel = uniform(new THREE.Vector3());
  const calm = uniform(0);
  const turtle = uniform(new THREE.Vector3(0, 100, 0));
  const predator = uniform(new THREE.Vector3(0, 100, 0));
  // xyz where it hit the water, w when
  const shocks = Array.from({ length: SHOCKS }, () => ({ at: uniform(new THREE.Vector4(0, 100, 0, -100)), strength: uniform(0) }));
  // xyz where a parrotfish is feeding, w how fresh the crumbs are
  const food = uniform(new THREE.Vector4(0, 100, 0, 0));
  const group = new THREE.Group();
  group.name = 'schools';
  const r = rng(555);

  const flocks = FLOCKS.map((def) => {
    const N = Math.max(12, Math.round(def.count * scale));
    const startAt = def.anchor(0);
    const posData = new Float32Array(N * 4), velData = new Float32Array(N * 4);
    const heading = r() * Math.PI * 2;
    for (let i = 0; i < N; i++) {
      posData.set([startAt[0] + r.gauss() * def.spread * 0.5, startAt[1] + r.gauss() * def.spread * 0.2, startAt[2] + r.gauss() * def.spread * 0.5, r() * 6.28], i * 4);
      velData.set([Math.cos(heading) * def.speed[0] * 1.5, 0, Math.sin(heading) * def.speed[0] * 1.5, 0], i * 4);
    }
    const positions = instancedArray(posData, 'vec4');
    const velocities = instancedArray(velData, 'vec4');
    const anchor = uniform(new THREE.Vector3(...startAt));
    const near2 = def.near * def.near, gap2 = def.gap * def.gap;
    const temper = TEMPER[def.species];

    const flock = Fn(() => {
      const self = positions.element(instanceIndex);
      const mine = velocities.element(instanceIndex);
      const p = self.xyz.toVar();
      const v = mine.xyz.toVar();
      const apart = vec3(0).toVar();
      const heading = vec3(0).toVar();
      const centre = vec3(0).toVar();
      const count = float(0).toVar();
      const alarm = float(0).toVar();
      const scared = mine.w; // how frightened it was a frame ago
      Loop(N, ({ i }) => {
        const q = positions.element(i).xyz.toVar();
        const d = p.sub(q).toVar();
        const d2 = dot(d, d);
        If(d2.lessThan(near2).and(d2.greaterThan(1e-6)), () => {
          count.addAssign(1);
          const other = velocities.element(i);
          heading.addAssign(other.xyz);
          alarm.assign(max(alarm, other.w));
          centre.addAssign(q);
          If(d2.lessThan(gap2), () => {
            apart.addAssign(d.div(d2.sqrt()).mul(float(1).sub(d2.sqrt().div(def.gap))));
          });
        });
      });
      const acc = apart.mul(def.speed[1] * 3.2).toVar();
      If(count.greaterThan(0), () => {
        // frightened fish line up and close ranks
        acc.addAssign(heading.div(count).sub(v).mul(scared.mul(1.5).add(1).mul(1.6)));
        acc.addAssign(centre.div(count).sub(p).mul(scared.mul(temper.bunch).add(1).mul(0.55)));
      });
      // home ground: free within the spread, pulled back beyond it
      const toHome = anchor.sub(p);
      const away = length(toHome).max(1e-3);
      acc.addAssign(toHome.div(away).mul(max(away.sub(def.spread * 0.45), 0).mul(0.9)));
      acc.addAssign(vec3(toHome.z.negate(), 0, toHome.x).div(away).mul(def.orbit));
      const k = float(instanceIndex);
      const t = timeU;
      acc.addAssign(vec3(
        sin(t.mul(0.9).add(k.mul(1.31))),
        sin(t.mul(0.7).add(k.mul(2.17))).mul(0.35),
        cos(t.mul(1.1).add(k.mul(0.73))),
      ).mul(def.wander).mul(float(1).sub(scared.mul(0.7))));

      // ---------- the swimmer ----------
      // The closer, the harder they veer. How close is too close depends on the swimmer: a sprint is seen
      // coming from far off and further still from dead ahead; one who has hung still for a while is let in.
      const fromPlayer = p.sub(player);
      const range = length(fromPlayer).max(1e-3);
      const outward = fromPlayer.div(range);
      const pace = length(playerVel);
      const rush = clamp(pace.div(3.3), 0, 1);
      const course = playerVel.div(pace.max(1e-3));
      const closing = max(dot(playerVel, outward), 0);
      const reach = float(def.flee[0]).mul(rush.mul(0.75).add(0.75)).mul(float(1).sub(calm.mul(0.45))).add(closing.mul(0.25));
      // the lane a moving swimmer is about to sweep through: fish in it feel it coming a second or so ahead
      const ahead = dot(fromPlayer, course);
      const offLine = fromPlayer.sub(course.mul(ahead));
      const lane = clamp(float(1).sub(length(offLine).div(def.flee[0] * 0.8)), 0, 1)
        .mul(clamp(float(1).sub(ahead.div(pace.mul(1.3).add(0.01))), 0, 1)).mul(step(0, ahead)).mul(rush);
      const fear = max(clamp(float(1).sub(range.div(reach)), 0, 1), lane);
      // no fish outruns a swimmer, so the faster it comes the more they go sideways, out of its lane, and the
      // school opens like a curtain. A fish dead ahead has no side to prefer: each has its own tie-break.
      const tie = vec3(hash(instanceIndex.add(int(13))).sub(0.5), hash(instanceIndex.add(int(29))).sub(0.5).mul(0.3), hash(instanceIndex.add(int(41))).sub(0.5)).mul(0.12);
      const sideways = normalize(offLine.add(tie));
      const dodge = normalize(mix(outward, sideways, rush.mul(0.85)));
      acc.addAssign(dodge.add(vec3(0, temper.shelter > 0.5 ? -0.2 : 0.15, 0)).mul(fear.mul(fear.add(0.35)).mul(rush.mul(0.8).add(1)).mul(def.flee[1])));
      if (temper.curious > 0) {
        // a still swimmer is worth a look: gather at arm's length
        const pull = clamp(range.sub(temper.ring), -1, 1).mul(smoothstep(6.5, 3.5, range)).mul(calm).mul(temper.curious * 1.1);
        acc.subAssign(outward.mul(pull));
      }

      // ---------- the turtle: make room, without alarm ----------
      const fromTurtle = p.sub(turtle);
      const turtleRange = length(fromTurtle).max(1e-3);
      const room = clamp(float(1).sub(turtleRange.div(1.5)), 0, 1);
      acc.addAssign(fromTurtle.div(turtleRange).mul(room.mul(def.flee[1] * 0.7)));

      // ---------- the shark: seen from further off than any swimmer, and nobody is curious ----------
      const fromShark = p.sub(predator);
      const sharkRange = length(fromShark).max(1e-3);
      const dread = clamp(float(1).sub(sharkRange.div(def.flee[0] + 1.3)), 0, 1);
      acc.addAssign(fromShark.div(sharkRange).add(vec3(0, temper.shelter > 0.5 ? -0.3 : 0.05, 0)).mul(dread.mul(dread.add(0.4)).mul(def.flee[1] * 1.3)));

      // ---------- a splash overhead: the fright spreads outward from where it hit ----------
      const startle = float(0).toVar();
      for (const s of shocks) {
        const from = p.sub(s.at.xyz);
        const d = length(from).max(1e-3);
        const age = timeU.sub(s.at.w).sub(d.div(SHOCK_SPEED));
        const felt = step(0, age).mul(exp(age.max(0).mul(-3.5))).mul(s.strength)
          .mul(clamp(float(1).sub(d.div(s.strength.mul(shockReach(1) - shockReach(0)).add(shockReach(0)))), 0, 1));
        startle.assign(max(startle, felt));
        // outward and down, away from the surface
        acc.addAssign(vec3(from.x, 0, from.z).div(length(from.xz).max(1e-3)).add(vec3(0, -0.5, 0)).mul(felt.mul(def.flee[1] * 2.6)));
      }

      if (temper.peck > 0) {
        // crumbs drifting off a parrotfish's bite
        const toFood = food.xyz.sub(p);
        const far = length(toFood).max(1e-3);
        acc.addAssign(toFood.div(far).mul(food.w.mul(smoothstep(5.5, 2.5, far)).mul(smoothstep(0.12, 0.45, far)).mul(temper.peck * 3.2)));
      }
      // floor and surface
      const floorY = texture(floorMap, p.xz.sub(vec2(MAP.x0, MAP.z0)).div(MAP.size)).level(0).r;
      // fright is catching: a fish takes on most of the alarm of its most frightened neighbour
      const panicNow = max(max(max(fear, dread), startle), alarm.mul(0.92).sub(0.03));
      if (temper.shelter > 0) {
        // the small reef fish drop toward the coral
        acc.y.addAssign(min(floorY.add(0.5).sub(p.y), 0).mul(max(panicNow, scared)).mul(temper.shelter * 3.5));
      }
      const clearance = floorY.add(0.35).sub(p.y);
      acc.y.addAssign(max(clearance, 0).mul(14));
      acc.y.subAssign(max(p.y.add(0.7), 0).mul(14));
      acc.y.subAssign(v.y.mul(1.1));

      v.addAssign(acc.mul(dtU));
      const panic = max(mine.w.mul(float(1).sub(dtU.mul(1.2))), panicNow).clamp(0, 1);
      const speed = length(v).max(1e-4);
      const top = float(def.speed[1]).mul(panic.mul(1.8).add(1));
      v.assign(v.div(speed).mul(clamp(speed, def.speed[0], top)));
      p.addAssign(v.mul(dtU));
      // tail beats faster the harder the fish works, in body lengths per second
      const beat = float(5).add(length(v).div(def.size).mul(1.7)).min(26);
      self.assign(vec4(p, self.w.add(dtU.mul(beat))));
      mine.assign(vec4(v, panic));
    })().compute(N);

    // ---------- drawing ----------
    // a thousand of these are drawn: fins with fewer facets than the fish you meet one at a time
    const geometry = fishGeometry(SHAPES[def.species], { rings: 12, segments: 10, fins: 0.45 });
    const material = fishMaterial(def.species);
    const P = positions.toAttribute();
    const W = velocities.toAttribute();
    material.positionNode = Fn(() => {
      // a fish climbs and dives at a shallow angle, body near level, however steeply the flock sends it
      const level = length(W.xz).max(1e-4);
      const forward = normalize(vec3(W.x.add(1e-5), clamp(W.y, level.mul(-0.55), level.mul(0.55)), W.z));
      const right = normalize(cross(forward, vec3(0, 1, 0)));
      const up = cross(right, forward);
      const size = hash(instanceIndex.add(int(7))).mul(0.36).add(0.82).mul(def.size);
      const amp = mix(float(0.085), float(0.13), W.w);
      const local = swimPose(positionGeometry, P.w, amp, finKind()).mul(size);
      const n = normalGeometry;
      normalLocal.assign(forward.mul(n.x).add(up.mul(n.y)).add(right.mul(n.z)));
      return P.xyz.add(forward.mul(local.x)).add(up.mul(local.y)).add(right.mul(local.z));
    })();
    const mesh = new THREE.InstancedMesh(geometry, material, N);
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    mesh.name = def.name;
    const identity = new THREE.Matrix4();
    for (let i = 0; i < N; i++) mesh.setMatrixAt(i, identity);
    group.add(mesh);
    return { def, compute: flock, anchor, mesh, positions, velocities, count: N };
  });

  return {
    group,
    flocks,
    /** A parrotfish bit the reef at `at`: the pickers nearby come for the crumbs. */
    feed(at) { food.value.set(at.x, at.y + 0.12, at.z, 1); },
    update(dt, time, camera) {
      if (dt <= 0) return;
      dtU.value = Math.min(dt, 1 / 30);
      timeU.value = time;
      player.value.copy(camera.position);
      food.value.w = Math.max(0, food.value.w - dt / 4);
      if (senses) {
        playerVel.value.copy(senses.player.velocity);
        calm.value = senses.player.calm;
        if (senses.turtle.present) turtle.value.copy(senses.turtle.position);
        if (senses.predator.present) predator.value.copy(senses.predator.position);
        senses.shocks.forEach((s, i) => {
          shocks[i].at.value.set(s.at.x, s.at.y, s.at.z, s.start);
          shocks[i].strength.value = s.strength;
        });
      }
      for (const f of flocks) {
        const [x, y, z] = f.def.anchor(time);
        f.anchor.value.set(x, y, z);
        // schools far away are hidden and left to rest
        const distance = camera.position.distanceTo(f.anchor.value);
        f.mesh.visible = distance < 48;
        if (distance < 60) renderer.compute(f.compute);
      }
    },
  };
}
