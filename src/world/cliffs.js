// The rock of the high islands: how it looks, shared by the sea cliffs' own sheet of rock (cliff-face.js), the
// ground wherever it is too steep to hold soil (the crags inland, the wave-cut shelf under the cliffs), and the
// loose rock; and the loose rock itself.
//
// The rock is a pile of lava flows and ash: grey lava beds a metre to three and a half thick, warm brown ash
// between them, a few burnt red. The beds wander up and down across the island and dip a few degrees. On top of
// that: fresh breaks paler than the weathered skin in big patches, cracks, dark seeps down the face, pale
// lichen, soil and green on anything flat enough, and by the sea the wet band with its weed and the black zone
// of lichen above it.
//
// The loose rock: big angular blocks, boulders and cobbles, fractured shapes (a lumpy ball cut by flat planes),
// in talus cones at the foot of the sea cliffs (the big blocks roll furthest, the cobbles stay up against the
// face), boulders out in the surf, outcrops and rubble on the inland crags. Instanced, a draw a kind per island.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, color, texture, positionWorld, normalWorld, mix, smoothstep, abs, floor, fract, normalize,
  max, dot, sin, pow, attribute, instanceIndex, step,
} from 'three/tsl';
import { rng, noise3 } from '../core/noise.js';
import { W } from './weather-uniforms.js';
import { uniforms } from '../render/optics.js';
import { detailTexture, detailNormal, toViewNormal } from '../render/surface-detail.js';
import { seaCliff, spoke, heightAt, groundAt } from './isle-shape.js';
import { TIER } from '../core/config.js';

/** Mean thickness of a bed, metres. */
export const BED = 1.8;

/** The detail texture's blue channel at (u, v) in tiles, read on the CPU just as the GPU reads it. */
function sampleB(u, v) {
  const t = detailTexture(), n = t.image.width, d = t.image.data;
  const x = u * n - 0.5, y = v * n - 0.5;
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const at = (a, b) => d[((((b % n) + n) % n) * n + (((a % n) + n) % n)) * 4 + 2] / 255;
  return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
}
/** How far the beds are lifted at (x, z): they wander, and dip a few degrees one way across the whole island. */
export const bedWarp = (x, z) => (sampleB(x * 0.0045, z * 0.0045) - 0.5) * 9 + (sampleB(x * 0.05, z * 0.05) - 0.5) * 2.2 + (x * 0.6 + z * 0.8) * 0.05;
const warpNode = (wp) => {
  const tex = detailTexture();
  return texture(tex, wp.xz.mul(0.0045)).b.sub(0.5).mul(9).add(texture(tex, wp.xz.mul(0.05)).b.sub(0.5).mul(2.2)).add(wp.x.mul(0.6).add(wp.z.mul(0.8)).mul(0.05));
};

/** A cheap hash of a number to 0..1 (the same on the CPU as on the GPU). */
export const hashf = (n) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };
const hashNode = (n) => fract(sin(n.mul(12.9898)).mul(43758.5453));

/**
 * The bed at lifted height y (y plus bedWarp): its index and how far up it (0..1). The thickness varies, from a
 * metre and a bit to three and a half: the count of beds runs ahead of height unevenly.
 */
export const bedCount = (y) => y / BED + 0.22 * Math.sin(y * 0.55) + 0.09 * Math.sin(y * 1.7 + 1.3);
const bedCountNode = (y) => y.div(BED).add(sin(y.mul(0.55)).mul(0.22)).add(sin(y.mul(1.7).add(1.3)).mul(0.09));
/** Whether bed `idx` is lava (hard, standing out) or ash; and its own shade. */
export const isHard = (idx) => hashf(idx * 7 + 3) > 0.42;
export const bedTone = (idx) => hashf(idx * 13 + 11);

/**
 * The pile the sea cliffs are cut in, bed by bed from 80 m below the sea to 420 m up (in lifted height, as
 * above): lava flows from a metre and a half to seven thick, often two or three one on another, and thin ash
 * between, a third of a metre to a metre and a half. bedAt(y) fills BED_AT = { idx, f (0..1 up the bed), hard,
 * thick, tone }.
 */
const PILE = (() => {
  const r = rng(4242), base = [], thick = [], hard = [], tone = [];
  let y = -80, lava = 0;
  while (y < 420) {
    // after one, two or three flows, an ash bed
    const isLava = lava < 1 || (lava < 3 && r() < 0.55);
    lava = isLava ? lava + 1 : 0;
    const t = isLava ? 1.4 + r() * r() * 5.6 : 0.35 + r() * 1.2;
    base.push(y); thick.push(t); hard.push(isLava ? 1 : 0); tone.push(r());
    y += t;
  }
  const look = new Int16Array(5000); // every 10 cm, the bed there
  for (let i = 0, b = 0; i < 5000; i++) {
    const at = -80 + i * 0.1;
    while (b + 1 < base.length && base[b + 1] <= at) b++;
    look[i] = b;
  }
  return { base, thick, hard, tone, look };
})();
export const BED_AT = { idx: 0, f: 0, hard: 0, thick: 1, tone: 0 };
export function bedAt(y) {
  const P = PILE;
  let b = P.look[Math.min(4999, Math.max(0, Math.floor((y + 80) * 10)))];
  while (b + 1 < P.base.length && P.base[b + 1] <= y) b++;
  while (b > 0 && P.base[b] > y) b--;
  BED_AT.idx = b; BED_AT.thick = P.thick[b]; BED_AT.hard = P.hard[b]; BED_AT.tone = P.tone[b];
  BED_AT.f = Math.min(1, Math.max(0, (y - P.base[b]) / P.thick[b]));
  return BED_AT;
}

/**
 * The rock's colour at world point wp with world normal n. tone (0..1) is the bed's own shade, hard 1 for lava
 * and 0 for ash, ao the occlusion baked into the shape (1 open), along a distance along the face (for the
 * streaks that run down it), drop metres below the top of a sea cliff (where the creepers hang). Node code for
 * use inside an Fn.
 */
export function rockShade(wp, n, { tone, hard, ao = float(1), along, drop = float(99), loose = false, top = float(0) }) {
  const tex = detailTexture();
  const w0 = pow(abs(n), vec3(4));
  const w = w0.div(dot(w0, vec3(1)));
  const tri = (s) => texture(tex, wp.zy.mul(s)).mul(w.x).add(texture(tex, wp.xz.mul(s)).mul(w.y)).add(texture(tex, wp.xy.mul(s)).mul(w.z));
  const big = tri(0.011), mid = tri(0.07), fine = tri(0.5);
  const y = wp.y;
  // grey lava, its rubbly top (`top`, 0..1 up the flow) rusty; ash buff, brown or tan, one bed in seven burnt red
  const lava = mix(mix(color('#7b7770'), color('#9c978f'), mid.b), color('#8f7766'), smoothstep(0.8, 0.95, top).mul(0.7));
  const ashTone = mix(mix(color('#9d9892'), color('#8f8882'), smoothstep(0.3, 0.45, tone)), color('#a19c90'), smoothstep(0.6, 0.7, tone));
  const ash = mix(ashTone, color('#968078'), smoothstep(0.84, 0.9, tone)).mul(mid.b.mul(0.2).add(0.9));
  const c = mix(ash, lava, hard).mul(tone.mul(0.16).add(0.92)).toVar();
  // fresh breaks: paler, cleaner and cooler than the weathered skin, in big patches
  const fresh = smoothstep(0.56, 0.68, big.b.add(mid.a.sub(0.5).mul(0.35)));
  c.assign(mix(c, color('#a6a39d'), fresh.mul(0.5)));
  // grain, and blotches a hand to a metre across
  c.mulAssign(fine.b.mul(0.3).add(0.84).mul(fine.a.mul(0.18).add(0.91)));
  // cracks: thin dark lines, wandering, in some patches more than others
  const crack = smoothstep(0.028, 0.006, tri(0.05).r).mul(smoothstep(0.35, 0.6, mid.g.add(big.a.sub(0.5))));
  c.mulAssign(float(1).sub(crack.mul(0.5)));
  // seeps: dark streaks where water runs down the face, and wet the green-black of the algae on it
  const streak = texture(tex, vec2(along.mul(0.055), y.mul(0.009))).b;
  const face = smoothstep(0.75, 0.35, n.y);
  const seep = smoothstep(0.6, 0.72, streak.add(big.g.sub(0.5).mul(0.25))).mul(face);
  c.assign(mix(c, mix(c.mul(0.45), color('#2f342a'), 0.35), seep.mul(loose ? 0.4 : 0.85)));
  // and moss along the wetter seeps
  c.assign(mix(c, mix(color('#34451f'), color('#4d5f27'), fine.a), seep.mul(smoothstep(0.45, 0.7, mid.g)).mul(loose ? 0 : 0.6)));
  // pale crusts of lichen on the drier upper face, and the odd white streak under a ledge where birds sit
  const lichen = smoothstep(0.7, 0.8, mid.g.mul(0.6).add(fine.b.mul(0.5))).mul(smoothstep(4, 9, y)).mul(float(1).sub(seep));
  c.assign(mix(c, color('#c4c2b6'), lichen.mul(0.45)));
  const guano = smoothstep(0.82, 0.9, texture(tex, vec2(along.mul(0.6).add(5.1), y.mul(0.05))).b).mul(smoothstep(6, 12, y)).mul(face);
  c.assign(mix(c, color('#dedbd0'), guano.mul(loose ? 0 : 0.5)));
  // by the sea: the wet band, weed at its foot, and above it the black zone of lichen with a ragged top
  const rag = mid.b.sub(0.5);
  const black = smoothstep(0.2, 0.6, y).mul(smoothstep(2.0, 1.3, y.add(rag.mul(1.5)).add(streak.mul(0.6))));
  c.assign(mix(c, color('#3a3834').mul(fine.a.mul(0.3).add(0.85)), black.mul(loose ? 0.3 : 0.6)));
  c.mulAssign(float(1).sub(smoothstep(0.95, 0.2, y.add(rag.mul(0.5))).mul(0.45)));
  const weed = smoothstep(0.4, -0.1, y.add(rag.mul(0.6))).mul(smoothstep(0.35, 0.55, fine.b));
  c.assign(mix(c, mix(color('#3f4b23'), color('#66732f'), fine.a), weed.mul(0.8)));
  // soil and green on everything flat enough to hold it; creepers hanging a few metres down from the top
  const flat = smoothstep(0.32, 0.62, n.y.add(mid.b.sub(0.5).mul(0.4)));
  c.assign(mix(c, mix(color('#2f441b'), color('#55692a'), fine.b), flat.mul(smoothstep(1.4, 3, y)).mul(loose ? 0.45 : 0.92)));
  const hang = texture(tex, vec2(along.mul(0.07), 0.37)).b.mul(16).sub(3.5);
  const vine = smoothstep(hang, hang.sub(1.5), drop).mul(smoothstep(0.42, 0.6, texture(tex, vec2(along.mul(0.45), drop.mul(0.08))).b.add(fine.b.mul(0.2))));
  c.assign(mix(c, mix(color('#28401a'), color('#4b6426'), fine.a), vine.mul(0.9)));
  // the hollows and the undersides of the lips, which the sky barely reaches
  c.mulAssign(mix(float(0.62), float(1), ao));
  // rain darkens it; weathered rock is mostly grey whatever it is made of
  c.mulAssign(float(1).sub(W.wet.mul(0.35)));
  c.assign(mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))), 0.18));
  return c;
}

/** The rock's normal: pitted and knobbly at a metre and at a few centimetres, from three sides. */
export const rockNormal = (wp, n) => detailNormal(wp, detailNormal(wp, detailNormal(wp, n, float(0.12), float(0.5), float(0.1)), float(0.45), float(0.75), float(0.25)), float(1.9), float(0.3), float(0.55));

/**
 * The rock on the ground mesh (crags, the shelf under the cliffs): its colour, or with { normal } its world
 * normal, at world point wp with geometric normal n. The beds are worked out here from the height alone.
 */
export function rockLook(wp, n, { normal = false } = {}) {
  const by = bedCountNode(wp.y.add(warpNode(wp)));
  const idx = floor(by), f = fract(by);
  const hard = step(0.42, hashNode(idx.mul(7).add(3)));
  if (normal) {
    // the beds in relief: an ash bed leans back under the lip of the lava over it
    const up = normalize(vec3(0, 1, 0).sub(n.mul(n.y)).add(vec3(0, 1e-4, 0)));
    const lean = smoothstep(0.15, 0.9, f).mul(mix(float(0.5), float(0.15), hard));
    const under = smoothstep(0.12, 0.0, f).mul(0.7);
    const flat = smoothstep(0.55, 0.85, n.y);
    return rockNormal(wp, normalize(n.add(up.mul(lean.sub(under).mul(float(1).sub(flat))))));
  }
  const ax = abs(n.x), az = abs(n.z);
  const along = mix(wp.x, wp.z, smoothstep(0.3, 0.7, ax.div(ax.add(az).add(1e-4))));
  // under each lava lip the ash is in shade
  const ao = float(1).sub(smoothstep(0.62, 1.0, f).mul(float(1).sub(hard)).mul(0.45)).sub(smoothstep(0.04, 0.0, f).mul(0.3));
  return rockShade(wp, n, { tone: hashNode(idx.mul(13).add(11)), hard, ao, along });
}

/**
 * Light the dome alone leaves out: what a sea cliff gets back from the bright sea and sand below it and from
 * its own sunlit buttresses. Without it a face turned from the sun is near black, which no real one is.
 */
const skyBounce = (albedo, n, ao) => albedo.mul(mix(uniforms.airGroundFill.mul(0.6), uniforms.airSkyFill, n.y.mul(0.5).add(0.5))).mul(ao.mul(0.6).add(0.15)).mul(0.9);

/** The sea cliffs' sheet of rock (cliff-face.js): per vertex aRock = (tone, hard, occlusion, metres below the top), aAlong. */
let faceMat = null;
export function faceMaterial() {
  if (faceMat) return faceMat;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  m.name = 'cliff-face';
  const rock = attribute('aRock', 'vec4');
  const along = attribute('aAlong', 'float');
  const n0 = normalWorld;
  // aRock.y: 0..1 up an ash bed, 1..2 up a lava flow
  const albedo = Fn(() => rockShade(positionWorld, n0, { tone: rock.x, hard: step(1, rock.y), top: fract(rock.y), ao: rock.z, along, drop: rock.w }))();
  m.colorNode = albedo;
  m.normalNode = Fn(() => toViewNormal(rockNormal(positionWorld, n0)))();
  // (the underside of a lip sees only the shadowed rock and sand under it: the dome's warm ground colour is too much)
  const occ = mix(float(0.4), float(1), rock.z).mul(mix(float(1), float(0.35), smoothstep(-0.05, -0.7, n0.y)));
  m.aoNode = occ;
  m.emissiveNode = skyBounce(albedo, n0, occ);
  m.roughnessNode = mix(float(0.92), float(0.45), max(W.wet, smoothstep(1.3, 0.3, positionWorld.y)).mul(0.8));
  faceMat = m;
  return m;
}

/** The loose rock: the same rock, each stone its own shade. */
let rockMat = null;
function rockMaterial() {
  if (rockMat) return rockMat;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  m.name = 'rock';
  const n0 = normalWorld;
  const id = float(instanceIndex);
  const under = mix(float(1), float(0.5), smoothstep(-0.1, -0.8, n0.y));
  const albedo = Fn(() => {
    const wp = positionWorld;
    // the underside of a stone sees little but the ground it sits in
    return rockShade(wp, n0, { tone: hashNode(id.add(0.37)), hard: smoothstep(0.25, 0.4, hashNode(id.add(5.1))), ao: under, along: wp.x.add(wp.z), loose: true });
  })();
  m.colorNode = albedo;
  m.emissiveNode = skyBounce(albedo, n0, under);
  m.aoNode = mix(float(1), float(0.4), smoothstep(-0.05, -0.8, n0.y));
  m.normalNode = Fn(() => toViewNormal(rockNormal(positionWorld, n0)))();
  m.roughnessNode = mix(float(0.92), float(0.4), max(W.wet, smoothstep(1.2, 0.3, positionWorld.y)).mul(0.8));
  rockMat = m;
  return m;
}

// ---- the loose rock

/**
 * A fractured stone: a lumpy ball cut by flat planes, smooth where it is worn and flat where it broke, with a
 * flat base to sit on (at y = -0.62: what scripts/land.mjs measures from).
 */
function rockGeometry(seed, { detail = 2, cuts = 5, rough = 0.16, sharp = 0.5 } = {}) {
  const r = rng(seed);
  const src = new THREE.IcosahedronGeometry(1, detail).attributes.position;
  // weld the corners the faces share, so the worn parts shade smooth
  const key = new Map(), verts = [], index = [];
  for (let i = 0; i < src.count; i++) {
    const k = `${Math.round(src.getX(i) * 1e4)},${Math.round(src.getY(i) * 1e4)},${Math.round(src.getZ(i) * 1e4)}`;
    let at = key.get(k);
    if (at === undefined) { at = verts.length / 3; key.set(k, at); verts.push(src.getX(i), src.getY(i), src.getZ(i)); }
    index.push(at);
  }
  const planes = Array.from({ length: cuts }, () => {
    const v = new THREE.Vector3(r() - 0.5, (r() - 0.5) * 1.3, r() - 0.5).normalize();
    return { n: v, d: 0.5 + r() * 0.32 };
  });
  const o = [r() * 50, r() * 50, r() * 50];
  const v = new THREE.Vector3();
  for (let i = 0; i < verts.length; i += 3) {
    v.set(verts[i], verts[i + 1], verts[i + 2]).normalize();
    // squarer toward `sharp`, lumpy all over
    const k = sharp * 0.5;
    v.set(Math.sign(v.x) * Math.abs(v.x) ** (1 - k), Math.sign(v.y) * Math.abs(v.y) ** (1 - k), Math.sign(v.z) * Math.abs(v.z) ** (1 - k));
    v.multiplyScalar(1 + rough * (noise3(v.x * 1.7 + o[0], v.y * 1.7 + o[1], v.z * 1.7 + o[2]) + 0.5 * noise3(v.x * 3.6 + o[1], v.y * 3.6 + o[2], v.z * 3.6 + o[0])));
    for (const { n, d } of planes) {
      const h = v.dot(n);
      if (h > d) v.addScaledVector(n, d - h);
    }
    if (v.y < -0.62) v.y = -0.62 - (v.y + 0.62) * 0.1;
    verts[i] = v.x; verts[i + 1] = v.y; verts[i + 2] = v.z;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const geometries = {};
const SHAPES = {
  block: { seed: 31, detail: 2, cuts: 8, rough: 0.14, sharp: 0.8 },
  boulder: { seed: 57, detail: 2, cuts: 6, rough: 0.26, sharp: 0.4 },
  talus: { seed: 83, detail: 1, cuts: 4, rough: 0.14, sharp: 0.55 },
};
const geometryOf = (kind) => (geometries[kind] ??= rockGeometry(SHAPES[kind].seed, SHAPES[kind]));

/**
 * The loose rock of one high island. Returns { group, update(camera), near(x, z, radius, out) }, near() adding the
 * boulders big enough to stop you to a list of obstacles ({ x, z, r }).
 */
export function createCliffRocks(isle) {
  const r = rng(1301 + Math.round(isle.x));
  const lists = { block: [], boulder: [], talus: [] };
  const solid = [];
  const put = (kind, x, z, s, sy, sz, yaw, tilt, bury = 0.35) => {
    // half buried: the base (at -0.62 of its height) set into the ground by `bury` of the stone's height
    const y = heightAt(x, z, isle) + (0.62 - bury * 1.24) * sy;
    lists[kind].push({ x, y, z, sx: s, sy, sz, yaw, tiltX: (r() - 0.5) * tilt, tiltZ: (r() - 0.5) * tilt });
  };
  // ---- along the sea cliffs, a spoke every metre: a talus cone below every gully, a thinner apron between
  const n = Math.round((Math.PI * 2 * isle.r) / 1.0);
  for (let i = 0; i < n; i++) {
    const a = ((i + r() * 0.5) / n) * Math.PI * 2;
    const c = seaCliff(a, isle);
    if (c < 0.25) continue;
    const line = spoke(a, isle);
    const { edge, w } = line;
    const ca = Math.cos(a), sa = Math.sin(a);
    const at = (k) => line.height(edge - w - k);
    // the foot of the face: where the ground first rears up
    let foot = null, top = null, prev = at(-1);
    for (let k = -0.5; k < 30; k += 0.5) {
      const y = at(k);
      if (y - prev > 0.7) { if (foot == null) foot = k - 0.5; top = k; }
      else if (top != null && k - top > 2) break;
      prev = y;
    }
    if (foot == null || at(top) - at(foot) < 4) continue;
    const high = at(top) - at(foot);
    const P = (k) => ({ x: isle.x + ca * (edge - w - k), z: isle.z + sa * (edge - w - k) });
    const along = a * isle.r;
    // cones where the gullies bring the rock down (cliff-face.js cuts its gullies from the same noise)
    const cone = Math.max(0, 1 - Math.abs(noise3(along / 23 + 7.3, 0.4, 9.1)) / 0.09);
    const many = (0.5 + 2.6 * cone) * Math.min(1.6, high / 18) * (TIER.density ?? 1);
    let count = Math.floor(many * 2.2);
    if (r() < many * 2.2 - count) count++;
    for (let j = 0; j < count; j++) {
      // how far out from the foot: the toe of the cone is a few metres out, further below a big face
      const reach = (1.6 + 2.2 * cone) * Math.min(1.4, 0.5 + high / 30);
      const t = Math.pow(r(), 1.3);
      const p = P(foot + 0.6 - t * reach);
      const x = p.x + (r() - 0.5) * 1.1, z = p.z + (r() - 0.5) * 1.1;
      // the big blocks roll furthest; up against the face it is cobbles
      const size = (0.12 + 0.75 * t * t + r() * r() * 0.5) * (0.7 + 0.5 * cone);
      const kind = size > 0.55 ? (r() < 0.6 ? 'block' : 'boulder') : 'talus';
      put(kind, x, z, size * (0.8 + r() * 0.5), size * (0.55 + r() * 0.35), size * (0.8 + r() * 0.5), r() * 6.28, 0.5, kind === 'talus' ? 0.3 : 0.4);
      if (size > 0.9) solid.push({ x, z, r: size * 0.8 });
    }
    // boulders in the surf and along the strip of shore
    if (r() < (0.1 + c * 0.1) * (1 + cone)) {
      const k = foot - w - 4 + r() * (w + 3);
      const p = P(k);
      const s = 0.6 + r() * r() * 1.9;
      const x = p.x + (r() - 0.5) * 2, z = p.z + (r() - 0.5) * 2;
      put('boulder', x, z, s * (0.9 + r() * 0.4), s * (0.6 + r() * 0.3), s * (0.9 + r() * 0.4), r() * 6.28, 0.3, 0.32);
      if (s > 1.0 && heightAt(x, z, isle) > -0.6) solid.push({ x, z, r: s * 0.85 });
    }
  }
  // ---- outcrops on the inland crags, wherever the ground stands steeper than about fifty degrees: a broken
  // block set into the slope, its rubble below it
  const step = 8;
  for (let x = isle.x - isle.r * 1.1; x < isle.x + isle.r * 1.1; x += step) {
    for (let z = isle.z - isle.r * 1.1; z < isle.z + isle.r * 1.1; z += step) {
      const px = x + (r() - 0.5) * step, pz = z + (r() - 0.5) * step;
      const g = groundAt(px, pz, isle);
      if (g.s - g.w < 14) continue;
      const h = g.y;
      const gx = (heightAt(px + 2, pz, isle) - h) / 2, gz = (heightAt(px, pz + 2, isle) - h) / 2;
      const slope = Math.hypot(gx, gz);
      if (slope < 1.2 || r() > 0.7) continue;
      const down = Math.atan2(-gz, -gx);
      const s = 1.0 + r() * 1.6;
      put('block', px, pz, s * (1 + r() * 0.5), s * (0.6 + r() * 0.4), s * (0.8 + r() * 0.4), -down + Math.PI / 2, 0.4, 0.45);
      for (let j = 0; j < 5; j++) {
        const d = 1.5 + r() * 6, qx = px + Math.cos(down) * d + (r() - 0.5) * 2.5, qz = pz + Math.sin(down) * d + (r() - 0.5) * 2.5;
        const q = 0.15 + r() * r() * (0.4 + d * 0.08);
        put(q > 0.5 ? 'boulder' : 'talus', qx, qz, q, q * (0.55 + r() * 0.3), q * (0.8 + r() * 0.4), r() * 6.28, 0.5, 0.3);
      }
    }
  }

  // ---- the meshes: one per kind; near only for the small stuff
  const group = new THREE.Group();
  group.name = `rocks-${isle.name ?? isle.kind}`;
  const material = rockMaterial();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const meshes = {};
  for (const kind of ['block', 'boulder', 'talus']) {
    const list = lists[kind];
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(geometryOf(kind), material, list.length);
    mesh.name = `rocks-${kind}`;
    list.forEach((o, i) => {
      m4.compose(V(o.x, o.y, o.z), q.setFromEuler(e.set(o.tiltX, o.yaw, o.tiltZ, 'YXZ')), V(o.sx, o.sy, o.sz));
      mesh.setMatrixAt(i, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = kind !== 'talus' && TIER.landShadow > 0;
    mesh.receiveShadow = TIER.landShadow > 0;
    group.add(mesh);
    meshes[kind] = mesh;
  }
  const reach = { block: 1400, boulder: 700, talus: 260 * (TIER.plantRange ?? 1) };
  const counts = Object.fromEntries(Object.entries(lists).map(([k, l]) => [k, l.length]));
  const shown = Object.entries(meshes).map(([kind, mesh]) => [mesh, reach[kind]]); // (made once: update runs every frame)
  return {
    group,
    counts,
    isle,
    /** For tools: every piece, { x, y, z, sx, sy, sz, yaw, tiltX, tiltZ } by kind. */
    pieces: lists,
    update(camera) {
      const away = Math.hypot(camera.position.x - isle.x, camera.position.z - isle.z) - isle.r * 1.2;
      for (const [mesh, far] of shown) mesh.visible = away < far;
    },
    near(x, z, radius, out) {
      for (const s of solid) if (Math.abs(s.x - x) < radius + s.r && Math.abs(s.z - z) < radius + s.r) out.push(s);
      return out;
    },
  };
}
