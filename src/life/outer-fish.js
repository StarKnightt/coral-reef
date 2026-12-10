// The fish of the other islands' reefs, on the GPU. There is a fixed pool of each species, in groups: a group
// is handed a home on the reef near you (a coral head, or a stretch of the reef edge) and lives there until
// you have left it well behind, when it is given a new home ahead of you, somewhere out of sight. So the reef
// round you is always lived on, and what is out of reach costs nothing.
//
// Three ways of life:
//   resident  hovers over its own coral head, each fish on its own small loop, and dives into the coral when
//             anything comes too close; it comes out again once you have gone or kept still long enough
//   school    a shoal over the reef edge and the slope, roaming round its home, parting round a swimmer
//   grazer    picks its way along the floor round its patch, bolts out of your path and drifts back
// How they take you is the home reef's (life/schools.js): a sprint is seen from further off than a drift,
// fish in your lane go sideways, fright spreads through a group, a splash overhead sends everything down, and
// a still swimmer is let in close and even looked at.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, Return, float, int, uint, vec2, vec3, vec4, uniform, instancedArray, instanceIndex, texture,
  normalGeometry, normalLocal, positionGeometry, dot, cross, normalize, length, max, min, clamp, sin, cos, mix,
  hash, exp, step, smoothstep,
} from 'three/tsl';
import { fishGeometry, SHAPES } from './fish-geometry.js';
import { fishMaterial, swimPose, finKind } from './fish-material.js';
import { SHOCKS, SHOCK_SPEED, shockReach } from './senses.js';

// group: fish per group; groups: how many groups (at full quality); size: body length (m)
// speed: [cruising, flat out] (m/s); near/gap: who counts as a neighbour, and how close is too close
// spread: how far from home it ranges; lift: how high over its home it keeps
// flee: [how near a drifting swimmer may come (m), how hard it gets away]
// curious/ring: how keenly a still swimmer is looked at, and from how close; align: how much a group swims as one
export const SPECIES = [
  { species: 'chromis', role: 'resident', group: 20, groups: 18, size: 0.09, speed: [0.08, 0.5], near: 0.45, gap: 0.13, spread: 0.8, lift: 0.45, flee: [2.4, 10], wander: 0.45, curious: 0.5, ring: 1.4, align: 0.5 },
  { species: 'anthias', role: 'resident', group: 28, groups: 14, size: 0.12, speed: [0.1, 0.6], near: 0.55, gap: 0.2, spread: 1.3, lift: 0.85, flee: [2.6, 9], wander: 0.55, curious: 0.35, ring: 1.7, align: 0.7 },
  { species: 'butterfly', role: 'resident', group: 2, groups: 14, size: 0.15, speed: [0.12, 0.5], near: 0.9, gap: 0.22, spread: 1.6, lift: 0.3, flee: [1.8, 8], wander: 0.35, align: 1.2, detail: true },
  { species: 'sergeant', role: 'school', group: 20, groups: 8, size: 0.15, speed: [0.12, 0.7], near: 0.8, gap: 0.3, spread: 2.4, lift: 1.5, orbit: 0.12, roam: 1.5, flee: [1.8, 8], wander: 0.5, curious: 1, ring: 1.0, align: 1.6 },
  { species: 'snapper', role: 'school', group: 36, groups: 5, size: 0.24, speed: [0.35, 1.5], near: 0.95, gap: 0.36, spread: 2.2, lift: 1.3, orbit: 0.5, roam: 2.5, flee: [1.8, 12], wander: 0.18, bunch: 3, align: 1.6 },
  { species: 'fusilier', role: 'school', group: 56, groups: 5, size: 0.26, speed: [0.8, 2.3], near: 1.2, gap: 0.42, spread: 3.2, lift: 2.6, orbit: 0.35, roam: 7, flee: [2.0, 12], wander: 0.15, bunch: 2.2, align: 1.6 },
  { species: 'bluetang', role: 'grazer', group: 7, groups: 8, size: 0.2, speed: [0.15, 0.6], near: 0.9, gap: 0.35, spread: 3.5, lift: 0.45, flee: [1.4, 10], wander: 0.3, curious: 0.4, ring: 1.3, align: 0.9, detail: true },
  { species: 'parrot', role: 'grazer', group: 3, groups: 8, size: 0.42, speed: [0.15, 0.55], near: 1.4, gap: 0.6, spread: 4.5, lift: 0.4, flee: [1.6, 9], wander: 0.25, align: 0.8, detail: true },
  // the shallows: small fry over the sand flats and along the beach, in knee-deep water (shallow: true gives
  // them homes on the flats, see outer-life.js); every island has them
  { species: 'sergeant', shallow: true, role: 'school', group: 30, groups: 14, size: 0.13, speed: [0.15, 0.9], near: 0.6, gap: 0.2, spread: 1.8, lift: 0.3, orbit: 0.25, roam: 2.2, flee: [2.2, 10], wander: 0.5, curious: 0.6, ring: 1.2, align: 1.5 },
  { species: 'chromis', shallow: true, role: 'school', group: 48, groups: 12, size: 0.085, speed: [0.12, 0.8], near: 0.45, gap: 0.14, spread: 1.4, lift: 0.25, orbit: 0.3, roam: 1.6, flee: [2.4, 11], wander: 0.5, curious: 0.4, ring: 1.3, align: 1.7 },
  { species: 'snapper', shallow: true, role: 'school', group: 14, groups: 7, size: 0.27, speed: [0.3, 1.4], near: 0.9, gap: 0.34, spread: 2.6, lift: 0.4, orbit: 0.45, roam: 4, flee: [2.6, 12], wander: 0.2, bunch: 2.4, align: 1.6 },
];
const ROLE = { resident: 0, school: 1, grazer: 2 };

/**
 * floor: a two-channel texture of the world, wrapping every `floorSize` metres: r the top of the coral
 * canopy (or the floor where nothing grows), g the bare floor.
 */
export function createOuterFish({ floor, floorSize, scale = 1 }) {
  const group = new THREE.Group();
  group.name = 'outer-fish';
  const dtU = uniform(1 / 60);
  const timeU = uniform(0);
  const player = uniform(new THREE.Vector3(0, 100, 0));
  const playerVel = uniform(new THREE.Vector3());
  const calm = uniform(0);
  const predator = uniform(new THREE.Vector3(0, 100, 0));
  const shocks = Array.from({ length: SHOCKS }, () => ({ at: uniform(new THREE.Vector4(0, 100, 0, -100)), strength: uniform(0) }));
  const floorAt = (xz) => texture(floor, xz.div(floorSize)).level(0);

  const kinds = [];
  const running = [];
  /** One species: its buffers, its kernel, its mesh. */
  function makeKind(def) {
    const G = def.group;
    // fewer, smaller groups on a slower machine; pairs stay pairs
    const groups = Math.max(2, Math.round(def.groups * Math.min(1, scale + 0.15)));
    const per = G > 4 ? Math.max(4, Math.round(G * scale)) : G;
    const N = per * groups;
    const posData = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) posData.set([0, -1000, 0, Math.random() * 6.28], i * 4);
    const positions = instancedArray(posData, 'vec4');
    const velocities = instancedArray(N, 'vec4');
    const gens = instancedArray(new Float32Array(N).fill(-1), 'float');
    // per group: home (x, top, z, radius) and (generation, active, floor under it, seed)
    const homeA = instancedArray(groups, 'vec4');
    const homeB = instancedArray(groups, 'vec4');
    const role = ROLE[def.role];
    const near2 = def.near * def.near, gap2 = def.gap * def.gap;

    const kernel = Fn(() => {
      const g = instanceIndex.div(uint(per));
      const A = homeA.element(g);
      const B = homeB.element(g);
      const self = positions.element(instanceIndex);
      const mine = velocities.element(instanceIndex);
      const seen = gens.element(instanceIndex);
      If(B.y.lessThan(0.5), () => {
        self.assign(vec4(A.x, -1000, A.z, self.w));
        seen.assign(-1);
        Return();
      });
      const p = self.xyz.toVar();
      const v = mine.xyz.toVar();
      const scared = mine.w.toVar();
      const k = float(instanceIndex);
      const h = vec3(hash(instanceIndex.add(int(3))), hash(instanceIndex.add(int(17))), hash(instanceIndex.add(int(31)))).sub(0.5).toVar();
      // a new home: the group starts there, spread out and cruising
      If(seen.notEqual(B.x), () => {
        p.assign(A.xyz.add(vec3(0, def.lift, 0)).add(h.mul(vec3(def.spread, def.spread * 0.35, def.spread))));
        p.y.assign(min(p.y, -0.8));
        v.assign(normalize(vec3(h.z, 0.01, h.x.negate()).add(1e-3)).mul(def.speed[0]));
        scared.assign(0);
        seen.assign(B.x);
      });

      // ---------- the group ----------
      const apart = vec3(0).toVar();
      const heading = vec3(0).toVar();
      const centre = vec3(0).toVar();
      const count = float(0).toVar();
      const alarm = float(0).toVar();
      const first = int(g.mul(uint(per)));
      Loop({ start: first, end: first.add(int(per)), type: 'int', condition: '<' }, ({ i }) => {
        const q = positions.element(i).xyz;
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
        acc.addAssign(heading.div(count).sub(v).mul(scared.mul(1.5).add(1).mul(def.align)));
        acc.addAssign(centre.div(count).sub(p).mul(scared.mul(def.bunch ?? 1.2).add(1).mul(0.5)));
      });

      // ---------- the swimmer ----------
      const fromPlayer = p.sub(player);
      const range = length(fromPlayer).max(1e-3);
      const outward = fromPlayer.div(range);
      const pace = length(playerVel);
      const rush = clamp(pace.div(3.3), 0, 1);
      const course = playerVel.div(pace.max(1e-3));
      const closing = max(dot(playerVel, outward), 0);
      // residents care about you nearing their coral, not just themselves
      const reach = float(def.flee[0]).mul(rush.mul(0.75).add(0.75)).mul(float(1).sub(calm.mul(0.45))).add(closing.mul(0.25));
      const ahead = dot(fromPlayer, course);
      const offLine = fromPlayer.sub(course.mul(ahead));
      const lane = clamp(float(1).sub(length(offLine).div(def.flee[0] * 0.8)), 0, 1)
        .mul(clamp(float(1).sub(ahead.div(pace.mul(1.3).add(0.01))), 0, 1)).mul(step(0, ahead)).mul(rush);
      let fear = max(clamp(float(1).sub(range.div(reach)), 0, 1), lane);
      if (role === 0) {
        const toHead = length(A.xyz.sub(player));
        fear = max(fear, clamp(float(1).sub(toHead.div(reach.add(A.w))), 0, 1).mul(0.9));
      }
      const tie = vec3(h.x, h.y.mul(0.3), h.z).mul(0.12);
      const sideways = normalize(offLine.add(tie));
      const dodge = normalize(mix(outward, sideways, rush.mul(0.85)));
      acc.addAssign(dodge.add(vec3(0, role === 1 ? 0.15 : -0.2, 0)).mul(fear.mul(fear.add(0.35)).mul(rush.mul(0.8).add(1)).mul(def.flee[1] * (role === 0 ? 0.5 : 1))));
      if (def.curious) {
        const pull = clamp(range.sub(def.ring), -1, 1).mul(smoothstep(6.5, 3.5, range)).mul(calm).mul(def.curious * 1.1);
        acc.subAssign(outward.mul(pull));
      }

      // ---------- a shark: nobody waits ----------
      const fromShark = p.sub(predator);
      const sharkRange = length(fromShark).max(1e-3);
      const dread = clamp(float(1).sub(sharkRange.div(def.flee[0] + 2)), 0, 1);
      acc.addAssign(fromShark.div(sharkRange).add(vec3(0, role === 1 ? 0.05 : -0.3, 0)).mul(dread.mul(dread.add(0.4)).mul(def.flee[1] * 1.3)));

      // ---------- a splash overhead ----------
      const startle = float(0).toVar();
      for (const s of shocks) {
        const from = p.sub(s.at.xyz);
        const d = length(from).max(1e-3);
        const age = timeU.sub(s.at.w).sub(d.div(SHOCK_SPEED));
        const felt = step(0, age).mul(exp(age.max(0).mul(-3.5))).mul(s.strength)
          .mul(clamp(float(1).sub(d.div(s.strength.mul(shockReach(1) - shockReach(0)).add(shockReach(0)))), 0, 1));
        startle.assign(max(startle, felt));
        acc.addAssign(vec3(from.x, 0, from.z).div(length(from.xz).max(1e-3)).add(vec3(0, -0.5, 0)).mul(felt.mul(def.flee[1] * 2.6)));
      }
      const panicNow = max(max(max(fear, dread), startle), alarm.mul(0.92).sub(0.03));
      const panic = max(scared.mul(float(1).sub(dtU.mul(role === 0 ? 0.9 : 1.2))), panicNow).clamp(0, 1);
      const calmNow = float(1).sub(panic);

      // ---------- home ----------
      const t = timeU;
      const hide = role === 0 ? smoothstep(0.12, 0.4, panic) : float(0);
      if (role === 0) {
        // each fish keeps to its own small loop over the coral; frightened, it goes in among the branches
        const loop = vec3(
          sin(t.mul(h.x.mul(0.3).add(0.45)).add(k.mul(1.7))).mul(A.w.mul(0.75).add(def.spread * 0.4)),
          sin(t.mul(0.37).add(k.mul(2.3))).mul(0.18).add(def.lift * 0.5).add(h.y.mul(def.lift)),
          cos(t.mul(h.z.mul(0.3).add(0.4)).add(k.mul(1.1))).mul(A.w.mul(0.75).add(def.spread * 0.4)),
        );
        const over = A.xyz.add(loop);
        const into = vec3(A.x.add(h.x.mul(A.w)), max(A.y.sub(A.w.mul(0.45)).sub(0.12), B.z.add(0.1)), A.z.add(h.z.mul(A.w)));
        const goal = mix(over, into, hide);
        const to = goal.sub(p);
        acc.addAssign(to.mul(mix(float(1.4), float(9), hide)).sub(v.mul(mix(float(0.6), float(2.5), hide))));
      } else if (role === 1) {
        // a shoal roams round its spot on a slow loop of its own
        const seed = B.w;
        const roam = vec3(cos(t.mul(0.045).add(seed)).mul(def.roam), sin(t.mul(0.07).add(seed.mul(2))).mul(0.3), sin(t.mul(0.045).add(seed)).mul(def.roam));
        const anchor = A.xyz.add(vec3(0, def.lift, 0)).add(roam).toVar();
        anchor.y.assign(min(anchor.y, -1.1));
        const toHome = anchor.sub(p);
        const away = length(toHome).max(1e-3);
        acc.addAssign(toHome.div(away).mul(max(away.sub(def.spread * 0.45), 0).mul(0.9)));
        acc.addAssign(vec3(toHome.z.negate(), 0, toHome.x).div(away).mul(def.orbit));
      } else {
        // grazers go from place to place round their patch, every few seconds somewhere new
        const leg = t.div(7).add(B.w).floor();
        const spot = vec2(hash(g.add(uint(7)).add(uint(leg.mul(13)))).sub(0.5), hash(g.add(uint(19)).add(uint(leg.mul(29)))).sub(0.5)).mul(def.spread * 2);
        const goal = vec3(A.x.add(spot.x), 0, A.z.add(spot.y));
        const to = vec3(goal.x.sub(p.x), 0, goal.z.sub(p.z));
        const far = length(to).max(1e-3);
        acc.addAssign(to.div(far).mul(min(far, 2).mul(0.5).mul(calmNow)));
        // close over the floor, nosing down to it
        const ground = floorAt(p.xz).r;
        acc.y.addAssign(ground.add(def.lift).add(h.y.mul(0.3)).sub(p.y).mul(1.2).mul(calmNow));
      }
      acc.addAssign(vec3(
        sin(t.mul(0.9).add(k.mul(1.31))),
        sin(t.mul(0.7).add(k.mul(2.17))).mul(0.35),
        cos(t.mul(1.1).add(k.mul(0.73))),
      ).mul(def.wander).mul(float(1).sub(panic.mul(0.7))));

      // ---------- floor and surface ----------
      const ground = floorAt(p.xz);
      const clearance = ground.r.add(mix(float(0.3), float(-1.5), hide)).sub(p.y);
      acc.y.addAssign(max(clearance, 0).mul(14));
      acc.y.subAssign(max(p.y.add(0.7), 0).mul(14));
      acc.y.subAssign(v.y.mul(1.1));

      v.addAssign(acc.mul(dtU));
      const speed = length(v).max(1e-4);
      const top = float(def.speed[1]).mul(panic.mul(1.8).add(1));
      v.assign(v.div(speed).mul(clamp(speed, mix(float(def.speed[0]), float(0.03), hide), top)));
      p.addAssign(v.mul(dtU));
      // never into the sand, never out of the water
      p.y.assign(clamp(p.y, ground.g.add(0.06), -0.2));
      const beat = float(5).add(length(v).div(def.size).mul(1.7)).min(26);
      self.assign(vec4(p, self.w.add(dtU.mul(beat))));
      mine.assign(vec4(v, panic));
    })().compute(N);

    // ---------- drawing ----------
    const geometry = def.detail
      ? fishGeometry(SHAPES[def.species], { rings: 16, segments: 12, fins: 0.7 })
      : fishGeometry(SHAPES[def.species], { rings: 10, segments: 8, fins: 0.4 });
    const material = fishMaterial(def.species);
    const P = positions.toAttribute();
    const W = velocities.toAttribute();
    material.positionNode = Fn(() => {
      const level = length(W.xz).max(1e-4);
      const forward = normalize(vec3(W.x.add(1e-5), clamp(W.y, level.mul(-0.55), level.mul(0.55)), W.z));
      const right = normalize(cross(forward, vec3(0, 1, 0)));
      const up = cross(right, forward);
      // parked fish are not drawn
      const size = hash(instanceIndex.add(int(7))).mul(0.4).add(0.8).mul(def.size).mul(step(-500, P.y));
      const amp = mix(float(0.085), float(0.13), W.w);
      const local = swimPose(positionGeometry, P.w, amp, finKind()).mul(size);
      const n = normalGeometry;
      normalLocal.assign(forward.mul(n.x).add(up.mul(n.y)).add(right.mul(n.z)));
      return P.xyz.add(forward.mul(local.x)).add(up.mul(local.y)).add(right.mul(local.z));
    })();
    const mesh = new THREE.InstancedMesh(geometry, material, N);
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    mesh.name = `outer-${def.species}`;
    mesh.count = 0;
    mesh.visible = false;
    const identity = new THREE.Matrix4();
    for (let i = 0; i < N; i++) mesh.setMatrixAt(i, identity);
    group.add(mesh);
    const homes = Array.from({ length: groups }, () => ({ x: 0, y: 0, z: 0, r: 0, floor: 0, gen: 0, active: false, spot: null }));
    return { def, role, kernel, mesh, positions, velocities, homeA, homeB, homes, groups, per, N, active: 0, dirty: false };
  }

  /** Writes group `g`'s home; a new home moves the whole group there. */
  function setHome(kind, g, spot) {
    const h = kind.homes[g];
    const A = kind.homeA.value.array, B = kind.homeB.value.array;
    if (spot) {
      h.x = spot.x; h.y = spot.y; h.z = spot.z; h.r = spot.r; h.floor = spot.floor;
      h.gen++;
      h.active = true;
      A.set([h.x, h.y, h.z, h.r], g * 4);
      B.set([h.gen, 1, h.floor, (g * 2.399) % 6.283], g * 4);
    } else {
      h.active = false;
      B[g * 4 + 1] = 0;
    }
    h.spot = spot;
    kind.dirty = true;
  }

  return {
    group,
    kinds,
    /** Builds the species one at a time, yielding between them. */
    *build() {
      for (const def of SPECIES) {
        kinds.push(makeKind(def));
        yield;
      }
    },
    setHome,
    /** Feeds in what the fish sense, uploads changed homes and runs the kernels. */
    update(dt, time, senses, camera, renderer, shark) {
      dtU.value = Math.min(dt, 1 / 30);
      timeU.value = time;
      player.value.copy(camera.position);
      if (senses) {
        playerVel.value.copy(senses.player.velocity);
        calm.value = senses.player.calm;
        senses.shocks.forEach((s, i) => {
          shocks[i].at.value.set(s.at.x, s.at.y, s.at.z, s.start);
          shocks[i].strength.value = s.strength;
        });
      }
      if (shark) predator.value.copy(shark);
      else predator.value.set(0, 100, 0);
      running.length = 0;
      for (const kind of kinds) {
        if (kind.dirty) {
          for (const attr of [kind.homeA.value, kind.homeB.value]) {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, kind.groups * 4);
            attr.needsUpdate = true;
          }
          kind.dirty = false;
        }
        const n = kind.active;
        kind.mesh.count = n * kind.per;
        kind.mesh.visible = n > 0;
        if (n > 0 && dt > 0) running.push(kind.kernel);
      }
      // all of them in one compute pass: one pass to begin and end instead of one per species
      if (running.length) renderer.compute(running);
    },
    hide() { for (const kind of kinds) kind.mesh.visible = false; },
  };
}
