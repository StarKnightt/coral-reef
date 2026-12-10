// The open water between the islands. Mostly it is empty, as it should be: blue in every direction and the
// floor too deep to see. But now and then a school of trevally comes through, a manta passes, flying fish
// burst from under the bow of a fast boat, and here and there seabirds are working a ball of bait, circling
// and folding into the water one after another while the bait swirls below them.
//
// Where the bait balls are is a property of the sea, not of the visit: each square of the sea has its own
// chance of one, so the birds you saw from the boat are still there when you come back for a look.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, float, int, vec3, vec4, uniform, instancedArray, instanceIndex, attribute, normalGeometry,
  normalLocal, positionGeometry, positionLocal, dot, cross, normalize, length, max, min, clamp, sin, cos, mix,
  hash, exp, step, smoothstep, abs, pow,
} from 'three/tsl';
import { fishGeometry, SHAPES } from './fish-geometry.js';
import { fishMaterial, swimPose, finKind } from './fish-material.js';
import { ISLANDS, floorAt } from '../world/archipelago.js';
import { HOME } from '../world/layout.js';
import { rng, clamp as clamp01 } from '../core/noise.js';

/** Bait balls: one square of sea this size may hold one. */
export const BAIT_CELL = 240;
const UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);

/** The bait ball in square (i, j) of the sea, if it has one: a pure function of where it is. */
const baits = new Map();
export function baitIn(i, j) {
  const key = i * 100003 + j;
  if (!baits.has(key)) baits.set(key, findBait(i, j));
  return baits.get(key);
}
function findBait(i, j) {
  const r = rng(((i * 92837111) ^ (j * 689287499) ^ 0x5bd1e995) >>> 0);
  if (r() > 0.5) return null;
  const x = (i + 0.2 + r() * 0.6) * BAIT_CELL, z = (j + 0.2 + r() * 0.6) * BAIT_CELL;
  if (floorAt(x, z) > -25 || Math.hypot(x - HOME.x, z - HOME.z) < 420) return null;
  for (const isle of ISLANDS) if (Math.hypot(x - isle.x, z - isle.z) < (isle.reach ?? isle.r * 2.5) + 70) return null;
  return { x, z, seed: r() * 100 };
}

/** The nearest bait ball within `range` of (x, z). */
export function nearestBait(x, z, range = 200) {
  let best = null, d = range;
  const i0 = Math.floor((x - range) / BAIT_CELL), i1 = Math.floor((x + range) / BAIT_CELL);
  const j0 = Math.floor((z - range) / BAIT_CELL), j1 = Math.floor((z + range) / BAIT_CELL);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const b = baitIn(i, j);
    if (!b) continue;
    const e = Math.hypot(b.x - x, b.z - z);
    if (e < d) { d = e; best = b; }
  }
  return best;
}

/**
 * Where a vertex of a bent, flapping body ends up. three applies an InstancedMesh's matrix to positionLocal
 * *before* a material's positionNode, and a positionNode that starts again from the raw geometry (as a body
 * that bends along its own length must) would lose it. So the birds and flying fish carry their place and
 * turn in instanced attributes as well (aAt: position and scale, aTurn: a quaternion) and apply them here;
 * the instance matrix, kept to the same transform, still turns their normals.
 */
const placed = (p) => {
  const at = attribute('aAt', 'vec4'), turn = attribute('aTurn', 'vec4');
  const v = p.mul(at.w);
  const t = cross(turn.xyz, v).mul(2);
  return at.xyz.add(v).add(t.mul(turn.w)).add(cross(turn.xyz, t));
};
/** Adds the attributes `placed` reads to an instanced geometry. */
function placeable(geometry, count) {
  geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
  geometry.setAttribute('aTurn', new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
  return geometry;
}
/** Instance i of a mesh made with `placeable`: its matrix and its place both. */
function place(mesh, i, position, quaternion, scale, m4) {
  m4.compose(position, quaternion, _scale.setScalar(scale));
  mesh.setMatrixAt(i, m4);
  const a = mesh.geometry.attributes;
  a.aAt.array.set([position.x, position.y, position.z, scale], i * 4);
  a.aTurn.array.set([quaternion.x, quaternion.y, quaternion.z, quaternion.w], i * 4);
}
/** Marks the first n instances of a `placeable` mesh for upload. */
function placedUpload(mesh, n) {
  const a = mesh.geometry.attributes;
  for (const [attr, size] of [[mesh.instanceMatrix, 16], [a.aAt, 4], [a.aTurn, 4]]) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, n * size);
    attr.needsUpdate = true;
  }
}
const _scale = new THREE.Vector3();

export function createOuterBlue({ renderer, quality, particles = null }) {
  const group = new THREE.Group();
  group.name = 'outer-blue';
  group.visible = false;
  const scale = quality.school;
  const dtU = uniform(1 / 60), timeU = uniform(0);
  const player = uniform(new THREE.Vector3(0, 100, 0)), playerVel = uniform(new THREE.Vector3()), calm = uniform(0);
  // a bird going in: where (xyz) and when (w)
  const plunge = uniform(new THREE.Vector4(0, 100, 0, -100));

  // ---------- shoals: the trevally passing, the bait in its ball ----------
  function shoal(def) {
    const N = Math.max(24, Math.round(def.count * scale));
    const posData = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) posData.set([0, -1000, 0, Math.random() * 6.28], i * 4);
    const positions = instancedArray(posData, 'vec4');
    const velocities = instancedArray(N, 'vec4');
    const seenGen = instancedArray(new Float32Array(N).fill(-1), 'float');
    const anchor = uniform(new THREE.Vector3(0, -1000, 0));
    const course = uniform(new THREE.Vector3());
    const gen = uniform(0);
    const predator = uniform(new THREE.Vector3(0, 100, 0));
    const near2 = def.near * def.near, gap2 = def.gap * def.gap;
    const kernel = Fn(() => {
      const self = positions.element(instanceIndex);
      const mine = velocities.element(instanceIndex);
      const seen = seenGen.element(instanceIndex);
      const p = self.xyz.toVar(), v = mine.xyz.toVar(), scared = mine.w.toVar();
      const h = vec3(hash(instanceIndex.add(int(5))), hash(instanceIndex.add(int(23))), hash(instanceIndex.add(int(41)))).sub(0.5).toVar();
      If(seen.notEqual(gen), () => {
        p.assign(anchor.add(h.mul(vec3(def.spread, def.spread * 0.4, def.spread))));
        v.assign(course.add(vec3(h.z, 0, h.x.negate()).mul(0.2)));
        scared.assign(0);
        seen.assign(gen);
      });
      const apart = vec3(0).toVar(), heading = vec3(0).toVar(), centre = vec3(0).toVar();
      const count = float(0).toVar(), alarm = float(0).toVar();
      Loop(N, ({ i }) => {
        const q = positions.element(i).xyz;
        const d = p.sub(q).toVar();
        const d2 = dot(d, d);
        If(d2.lessThan(near2).and(d2.greaterThan(1e-6)), () => {
          count.addAssign(1);
          const other = velocities.element(i);
          heading.addAssign(other.xyz);
          alarm.assign(max(alarm, other.w));
          centre.addAssign(q);
          If(d2.lessThan(gap2), () => { apart.addAssign(d.div(d2.sqrt()).mul(float(1).sub(d2.sqrt().div(def.gap)))); });
        });
      });
      const acc = apart.mul(def.speed[1] * 3.2).toVar();
      If(count.greaterThan(0), () => {
        acc.addAssign(heading.div(count).sub(v).mul(scared.mul(1.5).add(1).mul(1.6)));
        acc.addAssign(centre.div(count).sub(p).mul(scared.mul(def.bunch).add(1).mul(0.55)));
      });
      // keep with the shoal's course, and round its middle
      const toHome = anchor.sub(p);
      const away = length(toHome).max(1e-3);
      acc.addAssign(toHome.div(away).mul(max(away.sub(def.spread * 0.4), 0).mul(def.hold)));
      acc.addAssign(course.sub(v).mul(0.35));
      if (def.swirl) {
        // bait wheels round and round inside its ball, each fish on a circuit tilted its own way
        const axis = normalize(vec3(h.x.mul(3.2), 1, h.z.mul(3.2)));
        acc.addAssign(normalize(cross(axis, toHome.negate()).add(1e-4)).mul(def.swirl));
      }
      const k = float(instanceIndex);
      acc.addAssign(vec3(sin(timeU.mul(0.9).add(k.mul(1.31))), sin(timeU.mul(0.7).add(k.mul(2.17))).mul(0.3), cos(timeU.mul(1.1).add(k.mul(0.73)))).mul(def.wander));

      // the swimmer, as on the reef
      const fromPlayer = p.sub(player);
      const range = length(fromPlayer).max(1e-3);
      const outward = fromPlayer.div(range);
      const pace = length(playerVel);
      const rush = clamp(pace.div(3.3), 0, 1);
      const courseP = playerVel.div(pace.max(1e-3));
      const closing = max(dot(playerVel, outward), 0);
      const reach = float(def.flee[0]).mul(rush.mul(0.75).add(0.75)).mul(float(1).sub(calm.mul(0.45))).add(closing.mul(0.25));
      const ahead = dot(fromPlayer, courseP);
      const offLine = fromPlayer.sub(courseP.mul(ahead));
      const lane = clamp(float(1).sub(length(offLine).div(def.flee[0] * 0.8)), 0, 1)
        .mul(clamp(float(1).sub(ahead.div(pace.mul(1.3).add(0.01))), 0, 1)).mul(step(0, ahead)).mul(rush);
      const fear = max(clamp(float(1).sub(range.div(reach)), 0, 1), lane);
      const sideways = normalize(offLine.add(h.mul(0.12)));
      acc.addAssign(normalize(mix(outward, sideways, rush.mul(0.85))).mul(fear.mul(fear.add(0.35)).mul(rush.mul(0.8).add(1)).mul(def.flee[1])));
      // what hunts it, and a bird coming in from above
      const fromHunter = p.sub(predator);
      const hunterRange = length(fromHunter).max(1e-3);
      const dread = clamp(float(1).sub(hunterRange.div(def.flee[0] + 2.5)), 0, 1);
      acc.addAssign(fromHunter.div(hunterRange).mul(dread.mul(dread.add(0.4)).mul(def.flee[1] * 1.3)));
      const fromBird = p.sub(plunge.xyz);
      const birdRange = length(fromBird).max(1e-3);
      const age = timeU.sub(plunge.w);
      const startle = step(0, age).mul(exp(age.max(0).mul(-2.5))).mul(clamp(float(1).sub(birdRange.div(4.5)), 0, 1));
      acc.addAssign(fromBird.div(birdRange).add(vec3(0, -0.6, 0)).mul(startle.mul(def.flee[1] * 2.4)));

      // the surface above, and below the light runs out
      acc.y.subAssign(max(p.y.add(def.ceiling), 0).mul(14));
      acc.y.addAssign(max(float(-22).sub(p.y), 0).mul(6));
      acc.y.subAssign(v.y.mul(def.level ?? 0.9));
      const panicNow = max(max(max(fear, dread), startle), alarm.mul(0.92).sub(0.03));
      v.addAssign(acc.mul(dtU));
      const panic = max(scared.mul(float(1).sub(dtU.mul(1.2))), panicNow).clamp(0, 1);
      const speed = length(v).max(1e-4);
      v.assign(v.div(speed).mul(clamp(speed, def.speed[0], float(def.speed[1]).mul(panic.mul(1.8).add(1)))));
      p.addAssign(v.mul(dtU));
      p.y.assign(min(p.y, -0.25));
      const beat = float(5).add(length(v).div(def.size).mul(1.7)).min(26);
      self.assign(vec4(p, self.w.add(dtU.mul(beat))));
      mine.assign(vec4(v, panic));
    })().compute(N);

    const geometry = fishGeometry(SHAPES[def.species], { rings: 10, segments: 8, fins: 0.4 });
    const material = fishMaterial(def.species, { roughness: 0.28 });
    const P = positions.toAttribute(), W = velocities.toAttribute();
    material.positionNode = Fn(() => {
      const level = length(W.xz).max(1e-4);
      const forward = normalize(vec3(W.x.add(1e-5), clamp(W.y, level.mul(-0.55), level.mul(0.55)), W.z));
      const right = normalize(cross(forward, vec3(0, 1, 0)));
      const up = cross(right, forward);
      const size = hash(instanceIndex.add(int(7))).mul(0.35).add(0.83).mul(def.size).mul(step(-500, P.y));
      const local = swimPose(positionGeometry, P.w, mix(float(0.08), float(0.13), W.w), finKind()).mul(size);
      const n = normalGeometry;
      normalLocal.assign(forward.mul(n.x).add(up.mul(n.y)).add(right.mul(n.z)));
      return P.xyz.add(forward.mul(local.x)).add(up.mul(local.y)).add(right.mul(local.z));
    })();
    const mesh = new THREE.InstancedMesh(geometry, material, N);
    mesh.frustumCulled = false;
    mesh.name = `outer-${def.species}`;
    mesh.visible = false;
    const identity = new THREE.Matrix4();
    for (let i = 0; i < N; i++) mesh.setMatrixAt(i, identity);
    group.add(mesh);
    return { def, N, kernel, mesh, positions, velocities, anchor, course, gen, predator, on: false };
  }

  // ---------- the animals, built only when first needed, a piece at a time ----------
  const BIRDS = 8, FLYERS = 14;
  let both = null;
  let jacks = null, bait = null, birds = null, birdGeometry = null, flock = null, flyers = null, flyerGeometry = null, flights = null, manta = null;
  let built = false;
  function* build() {
    jacks = shoal({ species: 'jack', count: 120, size: 0.68, speed: [0.9, 2.4], near: 2.0, gap: 0.85, spread: 6.5, hold: 0.5, bunch: 2, flee: [2.8, 11], wander: 0.2, ceiling: 1.2 });
    yield;
    bait = shoal({ species: 'bait', count: 360, size: 0.2, speed: [0.25, 1.3], near: 0.65, gap: 0.26, spread: 3.2, hold: 2.2, bunch: 2.5, swirl: 0.45, level: 0.1, flee: [1.8, 12], wander: 0.2, ceiling: 0.6 });

    yield;
    // ---------- seabirds working the bait ----------
    birdGeometry = (() => {
      // a gannet: white, with black wingtips, a long wedge of a tail and a dagger of a bill. aWing: 0 body,
      // out along the wing 0..1 (signed by side); aDark: 1 on the black tips.
      const pos = [], wing = [], dark = [], index = [];
      const v = (x, y, z, w = 0, d = 0) => { pos.push(x, y, z); wing.push(w); dark.push(d); return pos.length / 3 - 1; };
      // body: a slim diamond in section, x forward
      const ring = (x, r) => [v(x, r * 0.8, 0), v(x, 0, r), v(x, -r * 0.7, 0), v(x, 0, -r)];
      const rings = [ring(0.46, 0.006), ring(0.34, 0.035), ring(0.18, 0.07), ring(-0.02, 0.075), ring(-0.22, 0.05), ring(-0.4, 0.02)];
      for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < 4; k++) {
        const a = rings[i][k], b = rings[i][(k + 1) % 4], c = rings[i + 1][k], d = rings[i + 1][(k + 1) % 4];
        index.push(a, c, b, b, c, d);
      }
      // the bill
      const tip = v(0.6, -0.01, 0);
      for (let k = 0; k < 4; k++) index.push(tip, rings[0][k], rings[0][(k + 1) % 4]);
      // tail
      const t0 = v(-0.38, 0.01, 0.03), t1 = v(-0.38, 0.01, -0.03), t2 = v(-0.6, 0.0, 0.05, 0, 0.6), t3 = v(-0.6, 0.0, -0.05, 0, 0.6), t4 = v(-0.66, 0, 0, 0, 0.6);
      index.push(t0, t2, t4, t0, t4, t1, t1, t4, t3);
      // wings: long and narrow, swept back at the wrist
      for (const s of [1, -1]) {
        const root0 = v(0.16, 0.03, 0.05 * s, 0.02 * s), root1 = v(-0.1, 0.03, 0.05 * s, 0.02 * s);
        const mid0 = v(0.14, 0.04, 0.45 * s, 0.45 * s), mid1 = v(-0.08, 0.035, 0.45 * s, 0.45 * s);
        const wr0 = v(0.06, 0.04, 0.72 * s, 0.72 * s, 0.7), wr1 = v(-0.1, 0.035, 0.7 * s, 0.7 * s, 0.8);
        const tp = v(-0.2, 0.03, 0.98 * s, 1 * s, 1);
        const quads = [[root0, root1, mid0, mid1], [mid0, mid1, wr0, wr1]];
        for (const [a, b, c, d] of quads) index.push(...(s > 0 ? [a, c, b, b, c, d] : [a, b, c, b, d, c]));
        index.push(...(s > 0 ? [wr0, tp, wr1] : [wr0, wr1, tp]));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
      g.setAttribute('aDark', new THREE.Float32BufferAttribute(dark, 1));
      g.setIndex(index);
      g.computeVertexNormals();
      // phase, flap height, fold (0 spread, 1 folded back for the dive)
      g.setAttribute('aPose', new THREE.InstancedBufferAttribute(new Float32Array(BIRDS * 3), 3));
      return placeable(g, BIRDS);
    })();
    const birdMaterial = (() => {
      const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
      m.side = THREE.DoubleSide;
      const w = attribute('aWing', 'float'), dark = attribute('aDark', 'float'), pose = attribute('aPose', 'vec3');
      m.colorNode = mix(vec3(0.93, 0.92, 0.88), vec3(0.06, 0.06, 0.07), dark).mul(mix(float(1), float(0.82), step(0.5, abs(w)).mul(0)));
      m.emissiveNode = vec3(0.06, 0.07, 0.08);
      m.positionNode = Fn(() => {
        const span = abs(w);
        const fold = pose.z;
        // the wing beats down from the shoulder, the hand lagging a little; folded, it sweeps back along the body
        const beat = sin(pose.x.sub(span.mul(0.8))).mul(pose.y).mul(pow(span, 1.3));
        const p = positionGeometry.toVar();
        p.y.addAssign(beat.mul(float(1).sub(fold)));
        p.z.assign(mix(p.z, p.z.mul(0.12), fold));
        p.x.subAssign(span.mul(fold).mul(0.45));
        return placed(p);
      })();
      return m;
    })();
    birds = new THREE.InstancedMesh(birdGeometry, birdMaterial, BIRDS);
    birds.frustumCulled = false;
    birds.name = 'outer-birds';
    birds.visible = false;
    birds.count = 0;
    group.add(birds);
    flock = Array.from({ length: BIRDS }, (_, i) => ({
      state: 'circle', angle: (i / BIRDS) * Math.PI * 2, radius: 7 + (i % 3) * 3.5, height: 8 + (i % 4) * 2.5, speed: 5 + (i % 3) * 0.8,
      p: new THREE.Vector3(), v: new THREE.Vector3(), wait: 2 + i * 1.7, phase: i, t: 0, flap: 0.4, fold: 0,
    }));

    yield;
    // ---------- flying fish, out from under the bow ----------
    flyerGeometry = fishGeometry(SHAPES.flyer, { rings: 10, segments: 8, fins: 0.4 });
    flyerGeometry.setAttribute('aPose', new THREE.InstancedBufferAttribute(new Float32Array(FLYERS * 2), 2));
    placeable(flyerGeometry, FLYERS);
    const flyerMaterial = fishMaterial('flyer', { roughness: 0.25 });
    flyerMaterial.positionNode = Fn(() => {
      const pose = attribute('aPose', 'vec2');
      return placed(swimPose(positionGeometry, pose.x, pose.y, finKind()));
    })();
    flyers = new THREE.InstancedMesh(flyerGeometry, flyerMaterial, FLYERS);
    flyers.frustumCulled = false;
    flyers.name = 'outer-flyers';
    flyers.visible = false;
    flyers.count = 0;
    group.add(flyers);
    flights = Array.from({ length: FLYERS }, () => ({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), t: 0, life: 0, height: 0.6, phase: 0 }));

    yield;
    // ---------- a manta ----------
    manta = (() => {
      // a flat diamond, thick in the middle, the wings tapering to points; a pair of horns, a whip of a tail.
      // aSpan: -1..1 across the wings; aBelly: 1 underneath
      const pos = [], span = [], belly = [], index = [];
      const C = 26, R = 8;
      const lead = (z) => 0.3 - 0.52 * Math.pow(Math.abs(z), 1.25);
      const trail = (z) => -0.32 + 0.12 * Math.abs(z) - 0.05 * Math.pow(Math.abs(z), 3);
      const thick = (z, u) => (0.075 * Math.pow(1 - Math.abs(z), 1.6) + 0.004) * Math.sin(Math.PI * (0.12 + 0.88 * u));
      for (const side of [1, -1]) {
        const start = pos.length / 3;
        for (let j = 0; j <= R; j++) {
          const u = j / R;
          for (let i = 0; i <= C; i++) {
            const z = (i / C) * 2 - 1;
            const x = lead(z) + (trail(z) - lead(z)) * u;
            pos.push(x, side * thick(z, u) * (side > 0 ? 1 : 0.55), z);
            span.push(z);
            belly.push(side > 0 ? 0 : 1);
          }
        }
        for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
          const a = start + j * (C + 1) + i, b = a + 1, c = a + C + 1, d = c + 1;
          index.push(...(side > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d]));
        }
      }
      // horns and tail
      const extra = (pts, bel) => { const s = pos.length / 3; for (const [x, y, z] of pts) { pos.push(x, y, z); span.push(z); belly.push(bel); } return s; };
      for (const s of [1, -1]) {
        const h = extra([[0.3, 0.01, 0.1 * s], [0.42, 0.0, 0.13 * s], [0.4, -0.01, 0.09 * s], [0.3, -0.01, 0.07 * s]], 0);
        index.push(h, h + 1, h + 2, h, h + 2, h + 3, h, h + 2, h + 1, h, h + 3, h + 2);
      }
      const t = extra([[-0.3, 0.01, 0.015], [-0.3, 0.01, -0.015], [-0.95, 0, 0]], 0);
      index.push(t, t + 2, t + 1, t, t + 1, t + 2);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aSpan', new THREE.Float32BufferAttribute(span, 1));
      g.setAttribute('aBelly', new THREE.Float32BufferAttribute(belly, 1));
      g.setIndex(index);
      g.computeVertexNormals();
      const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0 });
      m.side = THREE.DoubleSide;
      const phaseU = uniform(0);
      const z = attribute('aSpan', 'float'), under = attribute('aBelly', 'float');
      // a dark back with the pale chevrons of a reef manta at the shoulders; a white belly, grey at the edges
      const chevron = smoothstep(0.1, 0.0, abs(positionGeometry.x.sub(0.12).add(abs(z).mul(0.5)).sub(0.08))).mul(smoothstep(0.55, 0.25, abs(z))).mul(smoothstep(0.05, 0.2, abs(z)));
      m.colorNode = mix(mix(vec3(0.05, 0.06, 0.07), vec3(0.55, 0.57, 0.56), chevron), mix(vec3(0.9, 0.91, 0.89), vec3(0.35, 0.37, 0.38), smoothstep(0.7, 1.0, abs(z))), under);
      m.positionNode = Fn(() => {
        const s = abs(z);
        const p = positionLocal.toVar();
        // slow, deep wing beats, the tips lagging behind the shoulders
        p.y.addAssign(sin(phaseU.sub(s.mul(1.3))).mul(pow(s, 1.7)).mul(0.36));
        p.x.addAssign(cos(phaseU.sub(s.mul(1.3))).mul(pow(s, 2)).mul(0.04));
        return p;
      })();
      const mesh = new THREE.Mesh(g, m);
      mesh.scale.setScalar(1.8);
      mesh.name = 'outer-manta';
      mesh.visible = false;
      mesh.castShadow = false;
      group.add(mesh);
      return { mesh, phaseU, on: false, from: new THREE.Vector3(), to: new THREE.Vector3(), v: new THREE.Vector3(), roll: 0 };
    })();
    both = [jacks.kernel, bait.kernel];
    built = true;
  }

  // ---------- who comes by ----------
  const r = rng(90210);
  const visit = { wait: 3, who: null, from: new THREE.Vector3(), dir: new THREE.Vector3(), t: 0, length: 0, speed: 1.8, y: -5 };
  let mantaWait = 25;
  const lastEye = new THREE.Vector3(1e9, 0, 0);
  let eyeSpeed = 0, flyWait = 2;
  let ball = null, ballGen = 0, ballKey = null, plunges = 0, flown = 0;
  const ballAt = new THREE.Vector3();
  const tmp = new THREE.Vector3(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
  const fw = new THREE.Vector3(), sd = new THREE.Vector3(), up = new THREE.Vector3();
  // circling birds lean into the turn
  const bank = new THREE.Quaternion().setFromAxisAngle(X, -0.4);

  /** A path past the eye: in from out of sight, by at `near` m, out of sight again. */
  function course(camera, near, half, depth) {
    const a = r() * Math.PI * 2;
    visit.dir.set(Math.cos(a), 0, Math.sin(a));
    const off = near * (r() < 0.5 ? 1 : -1);
    const mid = tmp.set(camera.position.x - visit.dir.z * off, 0, camera.position.z + visit.dir.x * off);
    visit.from.copy(mid).addScaledVector(visit.dir, -half);
    visit.length = half * 2;
    visit.t = 0;
    visit.y = depth;
  }

  function startJacks(camera) {
    const depth = camera.position.y < -1 ? THREE.MathUtils.clamp(camera.position.y - r.range(-1, 2.5), -12, -2.5) : -r.range(2.5, 5);
    course(camera, r.range(4, 10), 46, depth);
    visit.who = 'jacks';
    visit.speed = r.range(1.5, 2.1);
    jacks.anchor.value.copy(visit.from).setY(depth);
    jacks.course.value.copy(visit.dir).multiplyScalar(visit.speed);
    jacks.gen.value++;
    jacks.on = true;
    jacks.mesh.visible = true;
  }

  function startManta(camera) {
    const depth = THREE.MathUtils.clamp(camera.position.y - r.range(0.5, 3), -10, -2.5);
    course(camera, r.range(6, 11), 40, depth);
    visit.who = 'manta';
    visit.speed = r.range(1.0, 1.3);
    manta.mesh.position.copy(visit.from).setY(depth);
    manta.v.copy(visit.dir).multiplyScalar(visit.speed);
    manta.on = true;
    manta.mesh.visible = true;
  }

  function endVisit() {
    if (visit.who === 'jacks') { jacks.on = false; jacks.mesh.visible = false; }
    if (visit.who === 'manta') { manta.on = false; manta.mesh.visible = false; }
    visit.who = null;
    visit.wait = r.range(14, 35);
  }

  function updateVisit(dt, time, camera) {
    if (!visit.who) {
      visit.wait -= dt;
      mantaWait -= dt;
      if (visit.wait > 0) return;
      if (mantaWait <= 0 && camera.position.y < -0.5) { mantaWait = r.range(80, 150); startManta(camera); } else startJacks(camera);
      return;
    }
    visit.t += visit.speed * dt;
    const at = tmp.copy(visit.from).addScaledVector(visit.dir, visit.t);
    at.y = visit.y;
    if (visit.t > visit.length || at.distanceTo(camera.position) > 90) { endVisit(); return; }
    if (visit.who === 'jacks') {
      jacks.anchor.value.copy(at);
      // trevally will not leave a ball of bait alone: they circle it, and it bulges away from them
      if (ball && Math.hypot(at.x - ballAt.x, at.z - ballAt.z) < 25) {
        const a = time * 0.45;
        jacks.anchor.value.set(ballAt.x + Math.cos(a) * 5.5, ballAt.y - 0.6, ballAt.z + Math.sin(a) * 5.5);
        bait.predator.value.copy(jacks.anchor.value);
      }
    } else {
      // the manta glides along its line, banking gently away from anyone too close
      const m = manta.mesh;
      const goal = sd.copy(at).sub(m.position);
      const gap = m.position.distanceTo(camera.position);
      if (gap < 4) goal.add(fw.copy(m.position).sub(camera.position).setY(0).normalize().multiplyScalar(6 * (1 - gap / 4)));
      goal.setLength(visit.speed);
      manta.v.lerp(goal, 1 - Math.exp(-dt * 0.5));
      m.position.addScaledVector(manta.v, dt);
      fw.copy(manta.v).normalize();
      const turn = fw.x * (goal.z) - fw.z * goal.x;
      manta.roll += (THREE.MathUtils.clamp(-turn * 0.6, -0.35, 0.35) - manta.roll) * (1 - Math.exp(-dt * 1.5));
      m.quaternion.setFromUnitVectors(X, fw);
      m.quaternion.multiply(q.setFromAxisAngle(X, manta.roll));
      manta.phaseU.value += dt * 2.1;
    }
  }

  function updateBirds(dt, time, camera) {
    const near = nearestBait(camera.position.x, camera.position.z, 220);
    const key = near ? `${near.x},${near.z}` : null;
    if (key !== ballKey) {
      ballKey = key;
      ball = near;
      if (ball) {
        ballGen++;
        bait.gen.value = ballGen;
        for (const b of flock) { b.state = 'circle'; b.wait = r.range(1, 8); b.p.set(ball.x, b.height, ball.z); }
      }
      bait.on = !!ball;
      bait.mesh.visible = !!ball;
      birds.visible = !!ball;
      birds.count = ball ? BIRDS : 0;
    }
    if (!ball) return;
    ballAt.set(ball.x + Math.sin(time * 0.05 + ball.seed) * 6, -3.2 + Math.sin(time * 0.3) * 0.3, ball.z + Math.cos(time * 0.04 + ball.seed) * 6);
    bait.anchor.value.copy(ballAt);
    bait.course.value.set(Math.cos(time * 0.05 + ball.seed) * 0.3, 0, -Math.sin(time * 0.04 + ball.seed) * 0.24);
    if (visit.who !== 'jacks') bait.predator.value.set(0, 100, 0);
    const pose = birdGeometry.attributes.aPose;
    flock.forEach((b, i) => {
      b.t += dt;
      if (b.state === 'circle') {
        b.angle += (b.speed / b.radius) * dt;
        const tx = ballAt.x + Math.cos(b.angle) * b.radius, tz = ballAt.z + Math.sin(b.angle) * b.radius;
        const ty = b.height + Math.sin(time * 0.4 + i) * 1.2;
        fw.set(tx - b.p.x, ty - b.p.y, tz - b.p.z);
        b.v.lerp(fw.multiplyScalar(1.5), 1 - Math.exp(-dt * 2.5));
        b.flap = Math.sin(time * 0.7 + i * 2) > 0.3 ? 0.45 : 0.08; // beats, then glides
        b.fold = Math.max(0, b.fold - dt * 2);
        b.wait -= dt;
        if (b.wait <= 0) {
          // spotted something: wings back, and down it goes
          b.state = 'dive';
          b.v.set((ballAt.x + r.range(-1.5, 1.5) - b.p.x) * 0.25, -9, (ballAt.z + r.range(-1.5, 1.5) - b.p.z) * 0.25);
        }
      } else if (b.state === 'dive') {
        b.v.y -= 9.8 * dt;
        b.fold = Math.min(1, b.fold + dt * 3);
        b.flap = 0;
        if (b.p.y <= 0) {
          b.state = 'under';
          b.t = 0;
          plunge.value.set(b.p.x, -1.2, b.p.z, time);
          plunges++;
          if (particles) {
            particles.spray(b.p.clone().setY(0.05), 40, { speed: [0.4, 2.4], up: 3.2, size: [0.008, 0.03], spread: 0.25 });
            particles.bubbles(b.p.clone().setY(-0.8), 26, { spread: 0.4, speed: [0.05, 0.6], size: [0.004, 0.02], life: [1, 2.5] });
          }
        }
      } else if (b.state === 'under') {
        b.v.set(0, 0, 0);
        b.p.y = -1.2;
        if (b.t > r.range(1.2, 2)) { b.state = 'sit'; b.t = 0; b.p.y = 0.02; b.fold = 0.3; }
      } else if (b.state === 'sit') {
        b.p.y = 0.02;
        b.fold = Math.min(1, b.fold + dt);
        if (b.t > 3) { b.state = 'circle'; b.v.set(Math.cos(b.angle), 3, Math.sin(b.angle)); b.wait = r.range(5, 14); b.fold = 0.5; }
      }
      if (b.state !== 'under') b.p.addScaledVector(b.v, dt);
      if (b.state === 'circle' && b.p.y < 0.4) b.p.y = 0.4;
      b.phase += dt * (b.state === 'circle' && b.flap > 0.1 ? 9 : 0);
      // body along its flight, banked into the circle
      const speed = b.v.length();
      if (speed > 0.2) fw.copy(b.v).divideScalar(speed); else fw.set(Math.cos(b.angle + 1.57), 0, Math.sin(b.angle + 1.57));
      if (b.state === 'sit') fw.y = 0;
      fw.normalize();
      sd.crossVectors(fw, UP).normalize();
      up.crossVectors(sd, fw);
      m4.makeBasis(fw, up, sd);
      q.setFromRotationMatrix(m4);
      if (b.state === 'circle') q.multiply(bank);
      place(birds, i, b.p, q, b.state === 'under' ? 0 : 0.9, m4);
      pose.array.set([b.phase, b.flap, b.fold], i * 3);
    });
    placedUpload(birds, BIRDS);
    pose.clearUpdateRanges();
    pose.addUpdateRange(0, BIRDS * 3);
    pose.needsUpdate = true;
  }

  function updateFlyers(dt, camera) {
    // a fast boat flushes them: from the water ahead of the bow, out and away to the sides
    if (eyeSpeed > 5 && camera.position.y > 0.2 && camera.position.y < 8 && (flyWait -= dt) <= 0) {
      flyWait = r.range(1.2, 4.5);
      fw.set(camera.position.x - lastEye.x, 0, camera.position.z - lastEye.z).normalize();
      const n = r.int(1, 4);
      const side = r() < 0.5 ? 1 : -1;
      const ahead = r.range(8, 22);
      for (let k = 0, f = 0; k < FLYERS && f < n; k++) {
        const fl = flights[k];
        if (fl.on) continue;
        f++;
        const a = Math.atan2(fw.z, fw.x) + side * r.range(0.8, 1.5); // off across the bow: seen side-on from the boat
        fl.p.set(camera.position.x + fw.x * ahead + r.range(-2, 2), 0, camera.position.z + fw.z * ahead + r.range(-2, 2));
        const speed = r.range(10, 15);
        fl.v.set(Math.cos(a) * speed, 0, Math.sin(a) * speed);
        fl.t = 0;
        fl.life = r.range(1.4, 3.6);
        fl.height = r.range(0.35, 1.2);
        fl.on = true;
        flown++;
        particles?.spray(fl.p.clone().setY(0.05), 10, { speed: [0.3, 1.2], up: 1.2 });
      }
    }
    const pose = flyerGeometry.attributes.aPose;
    let count = 0;
    flights.forEach((fl, i) => {
      if (!fl.on) { place(flyers, i, fl.p, q.identity(), 0, m4); return; }
      count = i + 1;
      fl.t += dt;
      // up out of the water with the tail still beating, then a long glide, sinking, and back in
      const u = fl.t / fl.life;
      const y = fl.height * Math.min(1, fl.t / 0.35) * (1 - Math.pow(Math.max(0, u - 0.6) / 0.4, 2)) - (u > 1 ? (fl.t - fl.life) * 3 : 0);
      fl.p.addScaledVector(fl.v, dt);
      fl.v.multiplyScalar(Math.exp(-dt * 0.15));
      fl.p.y = y;
      if (fl.t > fl.life + 0.1) {
        fl.on = false;
        particles?.spray(fl.p.clone().setY(0.05), 8, { speed: [0.3, 1], up: 0.9 });
      }
      fw.copy(fl.v).normalize();
      fw.y = fl.t < 0.35 ? 0.25 : u > 0.8 ? -0.15 : 0;
      fw.normalize();
      sd.crossVectors(fw, UP).normalize();
      up.crossVectors(sd, fw);
      m4.makeBasis(fw, up, sd);
      q.setFromRotationMatrix(m4);
      place(flyers, i, fl.p, q, 0.4, m4);
      fl.phase += dt * (fl.t < 0.35 ? 30 : 0);
      pose.array.set([fl.phase, fl.t < 0.35 ? 0.13 : 0.01], i * 2);
    });
    flyers.count = count;
    flyers.visible = count > 0;
    if (count) {
      placedUpload(flyers, count);
      pose.clearUpdateRanges();
      pose.addUpdateRange(0, count * 2);
      pose.needsUpdate = true;
    }
  }

  return {
    group,
    build,
    get built() { return built; },
    get jacks() { return jacks; },
    get bait() { return bait; },
    get birds() { return birds; },
    get flyers() { return flyers; },
    get manta() { return manta; },
    /** The compute kernels, for compiling ahead of need. */
    kernels: () => (built ? [jacks.kernel, bait.kernel] : []),
    get ball() { return ball && { x: ballAt.x, y: ballAt.y, z: ballAt.z }; },
    get visitor() { return visit.who; },
    /** Who comes by next, and when (for the tests). */
    hurry() { visit.wait = 0; },
    update(dt, time, camera, senses) {
      if (!built) return;
      group.visible = true;
      dtU.value = Math.min(dt, 1 / 30);
      timeU.value = time;
      player.value.copy(camera.position);
      if (senses) { playerVel.value.copy(senses.player.velocity); calm.value = senses.player.calm; }
      if (dt > 0) {
        eyeSpeed = Math.hypot(camera.position.x - lastEye.x, camera.position.z - lastEye.z) / dt;
        if (eyeSpeed > 60) eyeSpeed = 0;
      }
      updateVisit(dt, time, camera);
      updateBirds(dt, time, camera);
      updateFlyers(dt, camera);
      lastEye.copy(camera.position);
      // in one compute pass, as the reef fish
      if (dt > 0 && (jacks.on || bait.on)) renderer.compute(jacks.on && bait.on ? both : jacks.on ? jacks.kernel : bait.kernel);
    },
    sleep() {
      group.visible = false;
      if (!built) return;
      endVisit();
      visit.wait = 3;
      ballKey = null;
      ball = null;
      bait.on = false;
      bait.mesh.visible = false;
      birds.visible = false;
      for (const fl of flights) fl.on = false;
      flyers.visible = false;
      lastEye.set(1e9, 0, 0);
    },
    stats: () => (built ? {
      visitor: visit.who, ball: !!ball, birds: ball ? BIRDS : 0, plunges, flown,
      flying: flights.filter((f) => f.on).length,
      fish: (jacks.on ? jacks.N : 0) + (bait.on ? bait.N : 0),
    } : {}),
  };
}
