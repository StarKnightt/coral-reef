// Where things grow round the other islands. The sea floor is cut into square cells and each cell is planted
// on its own, from nothing but its place in the world and its island's seed, so the same island grows the
// same reef every time you swim back to it, whatever order the cells were built in, and every archipelago
// grows a different one. A cell is planted in two tiers: the corals you see from afar first, then, when you
// are close, the small things (crusts, rubble, urchins, sea stars, clams, sea grass).
//
// The reef follows the island's own profile, measured from the floor height rather than assumed: a shallow
// flat of sand and sea grass with round patch reefs (bommies) on it, each in a halo of bare sand that the
// grazers keep clear; a dense band of coral along its edge where the floor starts to fall away, broken into
// spurs of coral and grooves of sand running out to sea; big colonies and plates down the upper slope; and only
// boulders, sea fans and sponges in the deep, thinning out by fifty metres. Corals grow in stands: where one
// kind has taken hold it crowds out the others, so a reef is thickets, table fields and boulder gardens side by
// side, biggest in the middle of each, not every kind sprinkled evenly everywhere.
import * as THREE from 'three/webgpu';
import { rng, fbm2, smooth } from '../core/noise.js';
import { standBoost } from '../world/stands.js';
import { islandAt, floorAt } from '../world/archipelago.js';
import { detailTexture } from '../render/surface-detail.js';

/** The home reef (world/reef.js), which has its own corals and fish: nothing of ours within r of its middle. */
export const HOME_REEF = { x: -6, z: -14, r: 80 };

/** Cell size in metres. */
export const CELL = 16;
export const cellKey = (ci, cj) => (ci + 4096) * 8192 + (cj + 4096);
/** Floats per planted item: matrix (16), tint (3), phase (1), x, centre height, z, radius. */
export const STRIDE = 24;

// foot: footprint radius at scale 1; reach: bounding radius; tilt: how far it leans with the ground;
// top: [radius, height] of its canopy for whatever passes over it (as play/swimmer.js coralHeights);
// lift: how much of the item stands proud of the floor (sink below it is 0.07 x scale)
export const KINDS = {
  table: { foot: 0.66, reach: 1.1, tilt: 0.25, top: [0.8, 0.5], tier: 0,
    colors: ['#c3b468', '#dc8c46', '#a8a45e', '#cba676', '#94ac64', '#bc8050'] },
  staghorn: { foot: 0.42, reach: 0.9, tilt: 0.5, top: [0.6, 0.55], tier: 0,
    colors: ['#bd9a62', '#d4b274', '#9ca262', '#c8ae80', '#e0c88c', '#a8885a'] },
  boulder: { foot: 0.42, reach: 0.65, tilt: 0.55, top: [0.45, 0.45], tier: 0,
    colors: ['#c8b680', '#9ea274', '#d6b470', '#bc96a4', '#d0c89c', '#a68c5c', '#cc9c64'] },
  brain: { foot: 0.46, reach: 0.65, tilt: 0.6, top: [0.45, 0.4], tier: 0,
    colors: ['#d89a50', '#c0a44c', '#98a25c', '#cc8446', '#bc8a6c'] },
  leather: { foot: 0.36, reach: 0.55, tilt: 0.4, top: [0.35, 0.35], tier: 0,
    colors: ['#c0a45c', '#d0ac6c', '#98a068', '#d0a478', '#b48490'] },
  fan: { foot: 0.28, reach: 1.1, tilt: 0.2, top: [0.35, 1.0], tier: 0,
    colors: ['#d89040', '#dcac4c', '#b45c46', '#a45074', '#ccb460', '#86609c', '#cc8044'] },
  digitate: { foot: 0.25, reach: 0.4, tilt: 0.7, top: [0.28, 0.25], tier: 0,
    colors: ['#cba68c', '#c2a06c', '#e6a8cc', '#a8b464', '#c488d8', '#ecc876', '#8ea6e4', '#c8a060', '#d48cc0'] },
  cauliflower: { foot: 0.23, reach: 0.36, tilt: 0.7, top: [0.26, 0.28], tier: 0,
    colors: ['#ee9cb4', '#e48ca0', '#d4a476', '#f2b486', '#c0ac72', '#de7cae', '#b4a466'] },
  tubes: { foot: 0.2, reach: 0.6, tilt: 0.5, top: [0.2, 0.5], tier: 0,
    colors: ['#9064b8', '#da9e34', '#d06c38', '#5c7cc0', '#c4506c', '#8856a8'] },
  crust: { foot: 0.2, reach: 0.28, tilt: 1.0, tier: 1,
    colors: ['#cc688c', '#d4a042', '#8c9c52', '#ac664a', '#b88abc', '#d2c094', '#6c9678', '#c4523e'] },
  rubble: { foot: 0.1, reach: 0.18, tilt: 1.0, tier: 1,
    colors: ['#bdb599', '#9e9a78', '#a8908e', '#d2cab0', '#8d9064', '#b8a374'] },
  starfish: { foot: 0.16, reach: 0.18, tilt: 1.0, tier: 1, colors: ['#2b54cc', '#2f62d6', '#2a4ac0', '#d6492c'] },
  urchin: { foot: 0.13, reach: 0.22, tilt: 0.8, tier: 1, colors: ['#1c1426', '#241a30', '#2a1c1c', '#1a1a22'] },
  clam: { foot: 0.2, reach: 0.26, tilt: 0.7, tier: 1, colors: ['#2f7fd8', '#23a6b0', '#6a4fc8', '#2a9a6a', '#3a64c8', '#b0a040'] },
  grass: { foot: 0.12, reach: 0.32, tilt: 0.85, tier: 1, colors: ['#6f8a3a', '#7d9440', '#647e36', '#8a9a48', '#5e7a3c'] },
  // the reef's own rock, dead coral cemented over centuries, that the living colonies grow on (drawn first)
  rock: { foot: 1.0, reach: 1.4, tilt: 0.3, top: [0.9, 0.35], tier: 0,
    colors: ['#8a8470', '#7c7a62', '#958772', '#6e7358', '#a09682', '#857565', '#7a7466'] },
};
const KIND_NAMES = Object.keys(KINDS);
const palettes = Object.fromEntries(KIND_NAMES.map((k) => [k, KINDS[k].colors.map((c) => new THREE.Color(c))]));

// what grows where: weights per zone (big colonies, then the medium ones that fill between them)
const BIG = {
  crest: { table: 3.2, staghorn: 3.4, boulder: 1.6, brain: 1.1, leather: 0.8, fan: 0.25 },
  slope: { table: 2.4, staghorn: 2.0, boulder: 2.2, brain: 1.0, leather: 1.0, fan: 1.3, tubes: 0.6 },
  deep: { boulder: 2.2, fan: 2.4, tubes: 1.4, table: 0.8, leather: 0.6 },
  patch: { boulder: 2.2, brain: 1.6, staghorn: 2.0, table: 1.0, leather: 0.6 },
};
const MEDIUM = {
  crest: { digitate: 3.2, cauliflower: 2.6, brain: 0.6, boulder: 0.8, tubes: 0.6, leather: 0.4 },
  slope: { digitate: 2.0, cauliflower: 1.6, tubes: 1.0, boulder: 1.0, fan: 0.6, brain: 0.4 },
  deep: { tubes: 1.0, fan: 1.0, boulder: 0.5 },
  patch: { digitate: 3.0, cauliflower: 2.6, brain: 0.8, tubes: 0.5, boulder: 0.6 },
};

/** How each island differs: which corals do well there, how lush it is, and which fish it keeps. */
const mixes = new Map();
export function islandMix(isle) {
  if (mixes.has(isle.id)) return mixes.get(isle.id);
  const r = rng(isle.seed * 7919 + 13);
  const coral = {};
  for (const k of KIND_NAMES) coral[k] = r.range(0.55, 1.45);
  // one or two kinds dominate, one is scarce
  for (let i = 0, n = r.int(1, 2); i < n; i++) coral[r.pick(['table', 'staghorn', 'digitate', 'cauliflower', 'boulder', 'fan', 'leather'])] *= 2.2;
  coral[r.pick(['leather', 'tubes', 'brain', 'table', 'fan'])] *= 0.2;
  const fish = {
    anthias: r.range(0.4, 1.4), chromis: r.range(0.5, 1.5), fusilier: r.range(0.2, 1.4), snapper: r.range(0.2, 1.3),
    sergeant: r.range(0.3, 1.3), bluetang: r.range(0.3, 1.4), parrot: r.range(0.4, 1.4), butterfly: r.range(0.4, 1.4),
  };
  // and one is missing altogether
  fish[r.pick(['fusilier', 'snapper', 'sergeant', 'anthias'])] = 0;
  const mix = {
    coral, fish,
    lush: r.range(0.8, 1.15),
    // the patch reefs on the flat: how much of it they cover
    patchy: r.range(-0.08, 0.1),
    grass: r.range(0.3, 1),
    hue: r.range(-0.02, 0.02),
    seed: isle.seed,
  };
  mixes.set(isle.id, mix);
  return mix;
}

// ---------- the dark beds the island ground is painted with (world/island.js), read on the CPU ----------
let detail = null;
function texB(u, v) {
  const { data, width: W } = detail;
  const x = u * W - 0.5, y = v * W - 0.5;
  const fx = Math.floor(x), fy = Math.floor(y);
  const tx = x - fx, ty = y - fy;
  const m = W - 1;
  const x0 = fx & m, x1 = (fx + 1) & m, y0 = fy & m, y1 = (fy + 1) & m;
  const a = data[(y0 * W + x0) * 4 + 2], b = data[(y0 * W + x1) * 4 + 2];
  const c = data[(y1 * W + x0) * 4 + 2], d = data[(y1 * W + x1) * 4 + 2];
  return ((a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty) / 255;
}
/** 0..1: where the island's ground shows weed beds and reef rock (the same sum the ground shader makes). */
export function bedAt(x, z) {
  detail ??= detailTexture().image;
  return smooth(0.52, 0.66, texB(x * 0.031 + 0.27, z * 0.031 + 0.27) + texB(x * 0.11, z * 0.11) * 0.35 - 0.12);
}

// ---------- zones ----------
/**
 * The kinds of reef at a point, each 0..1: the flat, the band along its edge, the upper slope, the deep,
 * the patch reefs on the flat and its sea grass. `y` is the floor there.
 */
export function zonesAt(x, z, isle, out = {}) {
  const y = floorAt(x, z);
  const D = -y;
  const dx = x - isle.x, dz = z - isle.z;
  const d = Math.hypot(dx, dz) || 1;
  // how much the floor falls over the next few metres out to sea: nothing on the flat, a lot on the slope
  const drop = y - floorAt(x + (dx / d) * 6, z + (dz / d) * 6);
  const edge = smooth(0.45, 1.9, drop);
  const mix = islandMix(isle);
  const s = mix.seed;
  out.y = y;
  out.crest = edge * smooth(1.3, 2.3, D) * smooth(9.5, 4.5, D);
  out.slope = edge * smooth(4.5, 7.5, D) * smooth(23, 15, D);
  out.deep = edge * smooth(14, 20, D) * smooth(52, 36, D);
  // spurs and grooves: ridges of coral running out to sea across the edge of the flat and down the slope,
  // a dozen metres apart, wandering, with sand between
  const along = Math.atan2(dz, dx) * (isle.r + 40) + fbm2(x * 0.045 + s, z * 0.045 - s, 2) * 14;
  out.spur = smooth(-0.45, 0.2, Math.sin((along / 12) * Math.PI * 2));
  const flat = (1 - edge) * smooth(1.05, 1.7, D);
  out.flat = flat;
  // patch reefs: round heads on the flat, each in a halo of bare sand; and lower, looser patches on the painted
  // beds where a slow noise of this island's own says so
  const bed = D > 1.45 ? bedAt(x, z) : 0;
  const n = fbm2(x * 0.043 + s * 1.37, z * 0.043 - s * 0.71, 3) + mix.patchy;
  const head = bommieAt(x, z, s), headR = nearestR;
  out.patch = flat * Math.max(smooth(1.0, 0.55, head), 0.55 * bed * smooth(0.02, 0.16, n)) * smooth(1.5, 2.0, D);
  out.halo = flat * smooth(2.1, 1.3, head);
  out.skirt = flat * smooth(1.35, 1.0, head) * smooth(0.7, 0.95, head);
  // the rock the reef is built of, standing above the sand: each patch reef a mound, each spur a ridge, never
  // nearer the surface than a metre or so (the corals on top must stay under at low tide)
  const room = Math.max(0, D - 1.25);
  const mound = flat * smooth(1.5, 2.0, D) * Math.min(headR * 0.42, room) * Math.pow(Math.max(0, 1 - head * head), 0.55);
  const ridge = (out.crest + out.slope * 0.8) * smooth(0.3, 0.9, out.spur) * Math.min(1.5, room * 0.7);
  out.rock = Math.max(mound, ridge);
  out.bed = bed;
  const g = fbm2(x * 0.06 - s * 0.53, z * 0.06 + s * 1.91, 3);
  out.grass = flat * (1 - bed) * smooth(-0.05, 0.12, g - (1 - mix.grass) * 0.25) * smooth(1.0, 1.35, D) * (1 - out.halo);
  return out;
}

/**
 * How far (in its own radii) a point is from the nearest patch-reef head on an island's flat: one or none in
 * each square of a coarse grid of the island's own, 7 to 19 m across.
 */
let nearestR = 1;
function bommieAt(x, z, seed) {
  // the point warped first, so a head is lobed and ragged at its edge, not round, and neighbours run together
  // into bigger patches with sand channels between, as on the home reef
  const wx = x + fbm2(x * 0.08 + seed * 0.3, z * 0.08, 2) * 4.5, wz = z + fbm2(x * 0.08, z * 0.08 - seed * 0.3, 2) * 4.5;
  const G = 19, ci = Math.floor(wx / G), cj = Math.floor(wz / G);
  let best = 9;
  nearestR = 1;
  for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
    let h = Math.imul(i * 73856093 ^ j * 19349663 ^ seed * 83492791, 0x9e3779b1) >>> 0;
    const next = () => ((h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0) / 4294967296);
    if (next() > 0.72) continue;
    const bx = (i + 0.2 + next() * 0.6) * G, bz = (j + 0.2 + next() * 0.6) * G, rad = 3.5 + next() * 6;
    const d = Math.hypot(wx - bx, wz - bz) / rad;
    if (d < best) { best = d; nearestR = rad; }
  }
  return best;
}

// ---------- planting a cell ----------
const H = CELL + 1; // heights every metre, edges included
const Z = CELL / 2 + 1; // zones every 2 m
const CAN = CELL * 2; // canopy every half metre (sample centres)
const OCC = CELL * 4; // footprints every quarter metre

const UP = new THREE.Vector3(0, 1, 0);
const _n = new THREE.Vector3(), _up = new THREE.Vector3(), _q = new THREE.Quaternion(), _yaw = new THREE.Quaternion();
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _c = new THREE.Color();
const ZF = ['y', 'crest', 'slope', 'deep', 'flat', 'patch', 'grass', 'bed', 'spur', 'halo', 'skirt', 'rock'];

/** Scratch space while a cell is planted; finished cells keep tight copies. */
const scratch = Object.fromEntries(KIND_NAMES.map((k) => [k, new Float32Array(STRIDE * 2048)]));

/** A kind from `weights` (times this island's `mult`), favouring whatever stand of one kind is at (x, z). */
const boosts = {};
function pickWeighted(r, weights, mult, x, z, seed) {
  let total = 0;
  for (const k in weights) total += weights[k] * mult[k] * (boosts[k] = standBoost(k, x, z, seed));
  let at = r() * total;
  for (const k in weights) { at -= weights[k] * mult[k] * boosts[k]; if (at <= 0) return k; }
  return Object.keys(weights)[0];
}
/** How much the stand of `kind` at the last pick dominates there, 0..1 (its colonies grow biggest in the middle). */
const dominance = (kind) => Math.min(1, (boosts[kind] - 0.12) / 3);

/**
 * Plants one cell, a slice at a time: a generator that yields between slices so the caller can spread the
 * work over frames. Tier 0: heights, zones, corals and the spots fish live at. Tier 1 (`cell.near`): the small
 * things, only ever asked for close to the eye. `density` thins everything (phones).
 */
export function* plantCell(cell, tier, density = 1) {
  const x0 = cell.ci * CELL, z0 = cell.cj * CELL;
  if (tier === 0) {
    // ---------- heights, every metre ----------
    const heights = new Float32Array(H * H);
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < H; i++) {
        const y = floorAt(x0 + i, z0 + j);
        heights[j * H + i] = y;
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
      if (j % 6 === 5) yield;
    }
    cell.heights = heights;
    cell.lo = lo;
    cell.hi = hi;
    cell.canopy = new Float32Array(CAN * CAN);
    for (let j = 0; j < CAN; j++) for (let i = 0; i < CAN; i++) cell.canopy[j * CAN + i] = heightIn(cell, (i + 0.5) * 0.5, (j + 0.5) * 0.5);
    cell.isle = islandAt(x0 + CELL / 2, z0 + CELL / 2);
    if (!cell.isle) {
      // a corner may be on an island when the middle is not
      for (const [a, b] of [[0, 0], [CELL, 0], [0, CELL], [CELL, CELL]]) cell.isle ??= islandAt(x0 + a, z0 + b);
    }
    cell.kinds = {};
    cell.heads = [];
    cell.spots = [];
    // land, open sea, the home reef (which has its own): no reef of ours
    if (!cell.isle || Math.hypot(x0 + CELL / 2 - HOME_REEF.x, z0 + CELL / 2 - HOME_REEF.z) < HOME_REEF.r || lo > -1.0 || hi < -55) { cell.barren = true; return; }

    // ---------- zones, every 2 m ----------
    const zones = {};
    for (const f of ZF) zones[f] = new Float32Array(Z * Z);
    const tmp = {};
    for (let j = 0; j < Z; j++) {
      for (let i = 0; i < Z; i++) {
        zonesAt(x0 + i * 2, z0 + j * 2, cell.isle, tmp);
        for (const f of ZF) zones[f][j * Z + i] = tmp[f];
      }
      if (j % 3 === 2) yield;
    }
    cell.zones = zones;
    // the floor as everything else here meets it is the reef's rock where there is some: corals stand on it,
    // fish keep above it, the swimmer rides over it
    for (let j = 0; j < H; j++) for (let i = 0; i < H; i++) {
      const fx = Math.min(Z - 1.001, i / 2), fz = Math.min(Z - 1.001, j / 2);
      const a = Math.floor(fx), b = Math.floor(fz), u = fx - a, v = fz - b, k = b * Z + a, R = zones.rock;
      heights[j * H + i] += (R[k] * (1 - u) + R[k + 1] * u) * (1 - v) + (R[k + Z] * (1 - u) + R[k + Z + 1] * u) * v;
    }
    for (let j = 0; j < CAN; j++) for (let i = 0; i < CAN; i++) cell.canopy[j * CAN + i] = heightIn(cell, (i + 0.5) * 0.5, (j + 0.5) * 0.5);
    let any = 0;
    for (const f of ['crest', 'slope', 'deep', 'patch', 'grass', 'flat']) for (const v of zones[f]) any = Math.max(any, v);
    if (any < 0.02) { cell.barren = true; return; }
    cell.occ = new Uint8Array(OCC * OCC);
  }
  if (cell.barren) return;

  const mix = islandMix(cell.isle);
  const r = rng(((cell.ci * 73856093) ^ (cell.cj * 19349663) ^ (mix.seed * 83492791) ^ (tier * 2654435761)) >>> 0);
  const counts = {};
  const out = (kind) => (counts[kind] ??= 0);
  const zone = {};
  const zoneAt = (lx, lz) => {
    const fx = Math.min(Z - 1.001, lx / 2), fz = Math.min(Z - 1.001, lz / 2);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * Z + i;
    for (const f of ZF) {
      const a = cell.zones[f];
      zone[f] = (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + Z] * (1 - u) + a[k + Z + 1] * u) * v;
    }
    return zone;
  };
  const occupied = (lx, lz) => cell.occ[Math.min(OCC - 1, Math.floor(lz * 4)) * OCC + Math.min(OCC - 1, Math.floor(lx * 4))];
  const occupy = (lx, lz, radius) => {
    const i0 = Math.max(0, Math.floor((lx - radius) * 4)), i1 = Math.min(OCC - 1, Math.floor((lx + radius) * 4));
    const j0 = Math.max(0, Math.floor((lz - radius) * 4)), j1 = Math.min(OCC - 1, Math.floor((lz + radius) * 4));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if ((i / 4 + 0.125 - lx) ** 2 + (j / 4 + 0.125 - lz) ** 2 < radius * radius) cell.occ[j * OCC + i] = 1;
    }
  };

  /** Puts one item down at cell-local (lx, lz). Returns false if it would break the surface. */
  const plant = (kind, lx, lz, scale, { yaw = r() * Math.PI * 2, sink = 0.07, squash = r.range(0.85, 1.15) } = {}) => {
    const K = KINDS[kind];
    const y = floorAt(x0 + lx, z0 + lz) + (kind === 'rock' ? 0 : zoneAt(lx, lz).rock);
    // nothing breaks the surface, even at low tide
    if (y + (K.top ? K.top[1] : K.reach * 0.75) * scale * squash > -0.32) return false;
    normalIn(cell, lx, lz, _n);
    _up.copy(UP).lerp(_n, K.tilt).normalize();
    _q.setFromUnitVectors(UP, _up);
    _yaw.setFromAxisAngle(UP, yaw);
    _q.multiply(_yaw);
    const x = x0 + lx, z = z0 + lz;
    _m.compose(_p.set(x, y - sink * scale, z), _q, _s.set(scale, scale * squash, scale));
    const n = out(kind);
    if (n >= 2048) return false;
    const a = scratch[kind], o = n * STRIDE;
    a.set(_m.elements, o);
    const pal = palettes[kind];
    _c.copy(pal[Math.floor(r() * pal.length)]);
    _c.offsetHSL(r.range(-0.018, 0.018) + mix.hue, r.range(-0.08, 0.08), r.range(-0.05, 0.05));
    a[o + 16] = _c.r; a[o + 17] = _c.g; a[o + 18] = _c.b;
    a[o + 19] = r() * Math.PI * 2;
    a[o + 20] = x; a[o + 21] = y + K.reach * scale * 0.35; a[o + 22] = z; a[o + 23] = K.reach * scale;
    counts[kind] = n + 1;
    if (K.top) {
      // what passes over it rides over its top
      const rad = K.top[0] * scale, top = y + K.top[1] * scale * squash;
      const i0 = Math.max(0, Math.floor((lx - rad) * 2)), i1 = Math.min(CAN - 1, Math.floor((lx + rad) * 2));
      const j0 = Math.max(0, Math.floor((lz - rad) * 2)), j1 = Math.min(CAN - 1, Math.floor((lz + rad) * 2));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot((i + 0.5) * 0.5 - lx, (j + 0.5) * 0.5 - lz) / (rad + 0.25);
        if (d > 1) continue;
        const k = j * CAN + i;
        cell.canopy[k] = Math.max(cell.canopy[k], top - d * d * K.top[1] * scale * 0.5);
      }
    }
    return true;
  };

  /** Every point of a jittered grid of spacing `step` that falls in this cell, in a fixed order (one shared pair). */
  const pt = [0, 0];
  function* grid(step) {
    const i0 = Math.ceil(x0 / step), i1 = Math.floor((x0 + CELL - 1e-6) / step);
    const j0 = Math.ceil(z0 / step), j1 = Math.floor((z0 + CELL - 1e-6) / step);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        pt[0] = Math.min(CELL - 0.01, Math.max(0.01, i * step - x0 + r.range(-0.36, 0.36) * step));
        pt[1] = Math.min(CELL - 0.01, Math.max(0.01, j * step - z0 + r.range(-0.36, 0.36) * step));
        yield pt;
      }
    }
  }

  const D = density * mix.lush;
  const pick = { table: null, w: 0 };
  const recipe = (table, z) => {
    // the zone this point belongs to most
    let best = 'patch', w = z.patch;
    if (z.crest > w) { w = z.crest; best = 'crest'; }
    if (z.slope > w) { w = z.slope; best = 'slope'; }
    if (z.deep > w) { w = z.deep; best = 'deep'; }
    pick.table = table[best];
    pick.w = w;
    return pick;
  };

  if (tier === 0) {
    // ---------- the rock framework: lumps packed along every ridge and over every mound ----------
    let n = 0;
    for (const [lx, lz] of grid(1.2)) {
      if (++n % 50 === 0) yield;
      const rock = zoneAt(lx, lz).rock;
      if (rock < 0.18) continue;
      const scale = 0.85 + Math.min(1.2, rock * 0.35) + r() * 0.45;
      // set so its top stands a little proud of the framework's surface, its skirt down into the sand
      plant('rock', lx, lz, scale, { sink: -(rock - 0.25 * scale) / scale, squash: r.range(0.7, 1.05) });
    }
    // ---------- big colonies ----------
    n = 0;
    for (const [lx, lz] of grid(1.75)) {
      if (++n % 40 === 0) yield;
      const z = zoneAt(lx, lz);
      const { table, w } = recipe(BIG, z);
      // a few heads stand alone on the open flat: old boulders and brains that reach the surface
      const lone = z.flat * (1 - z.patch) * 0.035 * (1 - z.grass) * (1 - z.halo);
      // on the edge and the slope, thick on the spurs and next to nothing in the grooves
      const spur = 0.1 + 1.05 * z.spur;
      const onRock = 1 + 0.5 * smooth(0.15, 0.8, z.rock);
      const p = Math.max(w * (z.patch > w * 0.99 ? 0.7 : z.crest >= w ? 0.8 * spur : z.slope >= w ? 0.62 * spur : 0.32) * onRock, lone) * D;
      if (r() > p) continue;
      if (occupied(lx, lz)) continue;
      const kind = w * 0.9 > lone ? pickWeighted(r, table, mix.coral, x0 + lx, z0 + lz, mix.seed) : (r() < 0.6 ? 'boulder' : 'brain');
      const stand = w * 0.9 > lone ? dominance(kind) : 0;
      // bigger toward the edge of the flat and down the slope, the odd giant
      // (old massive heads grow huge; a giant table or thicket is wide but not this wide)
      const giant = Math.min(r() < 0.06 ? r.range(1.5, 2.3) : 1, kind === 'boulder' || kind === 'brain' ? 9 : 1.35);
      const scale = (0.75 + Math.pow(r(), 1.6) * 0.75) * (0.78 + 0.25 * (z.crest + z.slope) + 0.3 * z.patch + 0.3 * stand) * giant * (kind === 'boulder' && w < lone ? 1.6 : 1);
      let yaw;
      if (kind === 'fan') yaw = r.range(-0.6, 0.6) + (r() < 0.5 ? 0 : Math.PI) + cell.isle.seed * 0.37; // fans stand across this island's current
      if (!plant(kind, lx, lz, scale, { yaw })) continue;
      occupy(lx, lz, KINDS[kind].foot * scale * 0.85);
      if (scale > 0.95 && kind !== 'fan') {
        const K = KINDS[kind];
        cell.heads.push(x0 + lx, heightIn(cell, lx, lz) + K.top[1] * scale, z0 + lz, K.top[0] * scale);
      }
    }
    // ---------- the colonies that fill between them ----------
    n = 0;
    for (const [lx, lz] of grid(0.82)) {
      if (++n % 60 === 0) yield;
      const z = zoneAt(lx, lz);
      const { table, w } = recipe(MEDIUM, z);
      const spur = 0.15 + 1.0 * z.spur;
      const p = w * (z.crest >= w ? 0.72 * spur : z.patch >= w ? 0.7 : z.slope >= w ? 0.45 * spur : 0.16) * (1 + 0.5 * smooth(0.15, 0.8, z.rock)) * D;
      if (r() > p) continue;
      if (occupied(lx, lz)) continue;
      const kind = pickWeighted(r, table, mix.coral, x0 + lx, z0 + lz, mix.seed);
      const scale = (0.6 + Math.pow(r(), 1.7) * 0.85) * (0.75 + 0.3 * w + 0.25 * dominance(kind));
      let yaw;
      if (kind === 'fan') yaw = r.range(-0.6, 0.6) + (r() < 0.5 ? 0 : Math.PI) + cell.isle.seed * 0.37;
      if (!plant(kind, lx, lz, scale, { yaw })) continue;
      occupy(lx, lz, KINDS[kind].foot * scale * 0.8);
      if (scale > 1.05 && (kind === 'digitate' || kind === 'cauliflower')) {
        const K = KINDS[kind];
        cell.heads.push(x0 + lx, heightIn(cell, lx, lz) + K.top[1] * scale, z0 + lz, K.top[0] * scale);
      }
    }
    // ---------- where schools gather: over the edge of the flat, the patch reefs and the upper slope ----------
    for (let j = 1; j < Z - 1; j += 2) {
      for (let i = 1; i < Z - 1; i += 2) {
        const k = j * Z + i;
        const reef = Math.max(cell.zones.crest[k], cell.zones.slope[k] * 0.9, cell.zones.patch[k] * 0.8);
        if (reef < 0.4) continue;
        const lx = i * 2, lz = j * 2;
        cell.spots.push(x0 + lx, canopyIn(cell, lx, lz), z0 + lz, reef);
      }
    }
  } else {
    // ---------- small things, close up only ----------
    let n = 0;
    for (const [lx, lz] of grid(0.5)) {
      if (++n % 90 === 0) yield;
      const z = zoneAt(lx, lz);
      const reef = Math.max(Math.max(z.crest, z.slope * 0.8, z.patch, z.deep * 0.5) * (z.patch > 0.5 ? 1 : 0.35 + 0.65 * z.spur), z.skirt * 0.9);
      const u = r();
      // encrusting colonies tuck in under the others; rubble lies everywhere coral grows and drifts onto the flat
      if (u < reef * 0.3 * D) { plant('crust', lx, lz, r.range(0.55, 1.6), { sink: 0.02 }); continue; }
      if (u < reef * 0.3 * D + (reef * 0.22 + z.flat * z.bed * 0.12 + z.flat * 0.02) * D) { plant('rubble', lx, lz, r.range(0.4, 1.5), { sink: 0.03 }); continue; }
      if (occupied(lx, lz)) continue;
      const v = r();
      if (v < (z.flat * 0.006 + reef * 0.012) * D) {
        // urchins at the foot of the coral and out on the flat, a few at a time
        const crowd = r.int(1, 3);
        for (let c = 0; c < crowd; c++) {
          const ux = lx + r.range(-0.3, 0.3), uz = lz + r.range(-0.3, 0.3);
          if (ux > 0 && uz > 0 && ux < CELL && uz < CELL) plant('urchin', ux, uz, r.range(0.7, 1.25), { sink: 0.03, squash: r.range(0.8, 1) });
        }
      } else if (v < (z.flat * 0.006 + reef * 0.012 + (z.patch + z.crest) * 0.006 + z.flat * z.bed * 0.004) * D) {
        plant('clam', lx, lz, r.range(0.6, 1.6), { sink: 0.05 });
      } else if (v < (z.flat * 0.006 + reef * 0.012 + (z.patch + z.crest) * 0.006 + z.flat * z.bed * 0.004 + z.flat * 0.004 + z.grass * 0.004) * D) {
        plant('starfish', lx, lz, r.range(0.8, 1.2), { sink: -0.02 });
      }
    }
    // ---------- sea grass meadows on the flat ----------
    n = 0;
    for (const [lx, lz] of grid(0.4)) {
      if (++n % 120 === 0) yield;
      const z = zoneAt(lx, lz);
      if (r() > z.grass * 0.85 * D) continue;
      if (occupied(lx, lz)) continue;
      plant('grass', lx, lz, r.range(0.7, 1.3) * (0.7 + 0.4 * z.grass), { sink: 0.02, squash: r.range(0.75, 1.25) });
    }
  }

  // tight copies of what was planted
  for (const k in counts) {
    if (!counts[k]) continue;
    cell.kinds[k] = scratch[k].slice(0, counts[k] * STRIDE);
  }
  if (tier === 1) cell.near = true;
}

/** Floor height at a cell-local point, from its metre grid. */
export function heightIn(cell, lx, lz) {
  const fx = Math.min(CELL - 1e-4, Math.max(0, lx)), fz = Math.min(CELL - 1e-4, Math.max(0, lz));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * H + i;
  const h = cell.heights;
  return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + H] * (1 - u) + h[k + H + 1] * u) * v;
}

function normalIn(cell, lx, lz, out) {
  const e = 0.5;
  const hx = heightIn(cell, lx + e, lz) - heightIn(cell, lx - e, lz);
  const hz = heightIn(cell, lx, lz + e) - heightIn(cell, lx, lz - e);
  return out.set(-hx, 2 * e, -hz).normalize();
}

/** Top of whatever grows at a cell-local point, or the floor where nothing does. */
export function canopyIn(cell, lx, lz) {
  const fx = Math.min(CAN - 1.001, Math.max(0, lx * 2 - 0.5)), fz = Math.min(CAN - 1.001, Math.max(0, lz * 2 - 0.5));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * CAN + i;
  const c = cell.canopy;
  return (c[k] * (1 - u) + c[k + 1] * u) * (1 - v) + (c[k + CAN] * (1 - u) + c[k + CAN + 1] * u) * v;
}

export const CANOPY_RES = CAN;
