// The map. Facing -Z from the start: the drop-off into blue water is to the west (left), the island is
// ahead and to the right, and a loop of sand channel winds between coral bommies past each highlight.
import * as THREE from 'three/webgpu';
import { fbm2, smooth, clamp, mix } from '../core/noise.js';

export const SPAWN = { position: new THREE.Vector3(0.4, -3.15, 9), yaw: 0.02, pitch: -0.045 };
export const ISLAND = { x: 88, z: -118, r: 50 };

/** The gentle path: a closed loop, also the turtle's route. */
export const PATH = new THREE.CatmullRomCurve3(
  [
    [0, -3.3, 5], [0.5, -3.5, -5], [5.5, -3.7, -14], [8, -3.9, -24], [2, -4.1, -34], [-9, -4.3, -40],
    [-20, -4.4, -36], [-26.5, -4.3, -25], [-25, -3.8, -13], [-18, -3.3, -2], [-9, -3.1, 8], [-2, -3.2, 12],
  ].map((p) => new THREE.Vector3(...p)),
  true, 'catmullrom', 0.5,
);

const PATH_SAMPLES = PATH.getSpacedPoints(260);

function exactPathDistance(x, z) {
  let best = 1e9;
  for (const p of PATH_SAMPLES) {
    const dx = p.x - x, dz = p.z - z;
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// A 0.5 m lookup grid over the reef: seabed() runs a few hundred thousand times while building.
const GRID = { x0: -64, z0: -78, step: 0.5, w: 185, h: 241 };
const gridDistance = (() => {
  const g = new Float32Array(GRID.w * GRID.h);
  for (let j = 0; j < GRID.h; j++) {
    for (let i = 0; i < GRID.w; i++) g[j * GRID.w + i] = exactPathDistance(GRID.x0 + i * GRID.step, GRID.z0 + j * GRID.step);
  }
  return g;
})();

/** Distance in the ground plane from (x, z) to the path. */
export function pathDistance(x, z) {
  const fx = (x - GRID.x0) / GRID.step, fz = (z - GRID.z0) / GRID.step;
  if (fx < 0 || fz < 0 || fx >= GRID.w - 1 || fz >= GRID.h - 1) return exactPathDistance(x, z);
  const i = Math.floor(fx), j = Math.floor(fz);
  const u = fx - i, v = fz - j, k = j * GRID.w + i;
  const a = gridDistance[k] + (gridDistance[k + 1] - gridDistance[k]) * u;
  const b = gridDistance[k + GRID.w] + (gridDistance[k + GRID.w + 1] - gridDistance[k + GRID.w]) * u;
  return a + (b - a) * v;
}

/**
 * Coral bommies: rock mounds the colonies grow on. `kind` picks the planting recipe.
 * Heights are above the lagoon floor (about -6 m).
 */
export const BOMMIES = [
  // the first frame: a garden right ahead, higher on the right, lower on the left so the blue shows
  { x: -3.6, z: 2.2, r: 3.2, h: 1.55, kind: 'anemone' },
  { x: -2.25, z: 5.0, r: 1.5, h: 1.05, kind: 'anemone' },
  { x: 3.35, z: 5.5, r: 1.7, h: 1.0, kind: 'garden' },
  { x: 4.4, z: 0.2, r: 3.9, h: 2.1, kind: 'garden' },
  { x: -6.8, z: -8.5, r: 4.6, h: 2.0, kind: 'staghorn' },
  { x: 5.6, z: -9.5, r: 3.0, h: 1.7, kind: 'fans' },
  { x: 0.2, z: -19, r: 3.6, h: 1.25, kind: 'table' },
  // the anemone bommie
  { x: 13.0, z: -19.5, r: 3.6, h: 1.9, kind: 'anemone' },
  { x: 14.5, z: -31, r: 5.0, h: 2.7, kind: 'garden' },
  { x: -2.5, z: -28.5, r: 3.2, h: 1.6, kind: 'staghorn' },
  { x: 4.0, z: -43, r: 5.6, h: 2.4, kind: 'table' },
  { x: -13, z: -31, r: 4.2, h: 1.8, kind: 'garden' },
  { x: -14, z: -48, r: 5.0, h: 2.6, kind: 'fans' },
  // the wall by the drop-off
  { x: -31.5, z: -31, r: 5.5, h: 3.0, kind: 'fans' },
  { x: -32.5, z: -17, r: 5.0, h: 2.6, kind: 'garden' },
  { x: -19.5, z: -21, r: 3.8, h: 1.7, kind: 'parrot' },
  { x: -31, z: -3, r: 4.8, h: 2.4, kind: 'staghorn' },
  // the shallow garden on the way back
  { x: -11, z: -3.2, r: 3.4, h: 1.6, kind: 'table' },
  { x: -19, z: 10, r: 4.6, h: 2.1, kind: 'garden' },
  { x: 8.5, z: 11, r: 4.4, h: 1.9, kind: 'staghorn' },
  { x: -6, z: 19, r: 4.2, h: 1.7, kind: 'garden' },
  // small mounds beside the long sandy reaches, so there is always colour close ahead
  { x: 1.1, z: -25.4, r: 1.8, h: 1.15, kind: 'garden' },
  { x: 10.4, z: -36.2, r: 2.6, h: 1.7, kind: 'fans' },
  { x: -4.6, z: -34.6, r: 2.2, h: 1.25, kind: 'table' },
  { x: -6.8, z: -45.4, r: 2.8, h: 1.8, kind: 'fans' },
  { x: -15.8, z: -41.6, r: 2.4, h: 1.5, kind: 'garden' },
  { x: -17.4, z: -30.6, r: 2.0, h: 1.2, kind: 'staghorn' },
  { x: -21.2, z: -11.6, r: 2.3, h: 1.45, kind: 'garden' },
  { x: -27.4, z: -8.4, r: 3.0, h: 2.0, kind: 'fans' },
  { x: -18.2, z: 3.4, r: 1.9, h: 1.15, kind: 'table' },
  { x: -13.8, z: 10.2, r: 2.5, h: 1.5, kind: 'garden' },
  // further out, seen through the haze
  { x: 20, z: -6, r: 5.5, h: 2.3, kind: 'garden' },
  { x: 22, z: -46, r: 6.5, h: 2.8, kind: 'staghorn' },
  { x: 26, z: 18, r: 6.0, h: 2.2, kind: 'table' },
  { x: -2, z: -60, r: 7.0, h: 3.2, kind: 'garden' },
  { x: -24, z: -58, r: 6.0, h: 3.0, kind: 'fans' },
  { x: -23, z: 26, r: 6.5, h: 2.4, kind: 'staghorn' },
  { x: 12, z: 28, r: 5.5, h: 2.0, kind: 'garden' },
];

const DROP_X = -34.5;

/** Height of the sea floor (negative = under water). */
export function seabed(x, z) {
  let y = -6.1 + fbm2(x * 0.045, z * 0.045, 3) * 1.5 + fbm2(x * 0.16 + 40, z * 0.16, 2) * 0.28;

  // sand channel along the path
  const pd = pathDistance(x, z);
  y -= (1 - smooth(0.5, 4.5, pd)) * 0.45;

  // bommies: steep-sided rocky mounds
  let bumps;
  for (const b of BOMMIES) {
    const dx = x - b.x, dz = z - b.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > b.r * b.r * 2.6) continue;
    const rough = 1 + fbm2(x * 0.55 + b.x, z * 0.55 + b.z, 3) * 0.75;
    const t = clamp(1 - Math.sqrt(d2) / (b.r * rough));
    if (t <= 0) continue;
    const shape = smooth(0, 0.72, t);
    // the same for every bommie that reaches this point: work it out once
    if (bumps === undefined) bumps = 0.86 + 0.5 * fbm2(x * 0.9, z * 0.9, 3);
    y += b.h * shape * bumps;
  }

  // lumpy reef ground away from the channel
  const lumps = Math.max(0, fbm2(x * 0.21 + 9, z * 0.21 + 3, 4));
  y += lumps * 1.05 * smooth(1.8, 5.5, pd);

  // west: the reef edge and the drop into open water
  const edge = x + fbm2(z * 0.07, 3.3, 3) * 6;
  const drop = 1 - smooth(DROP_X - 17, DROP_X, edge);
  y = mix(y, -27 + fbm2(x * 0.08, z * 0.08, 3) * 5, drop);

  // far field flattens
  const far = smooth(75, 130, Math.hypot(x + 6, z + 14));
  if (drop < 0.5) y = mix(y, -6.6 + fbm2(x * 0.03, z * 0.03, 2) * 1.2, far);

  // the sea floor climbs to the island's beach
  const di = Math.hypot(x - ISLAND.x, z - ISLAND.z);
  const shore = 1 - smooth(ISLAND.r + 2, ISLAND.r + 34, di);
  y = mix(y, -0.7, shore);
  return y;
}

// three octaves of noise never exceed 0.875 in size, times the 2.2 m it is scaled by
const FRINGE = 0.875 * 2.2;

/** 0 = open sand, 1 = reef rock. Drives ground colour and where things grow. */
export function reefness(x, z) {
  let r = 0;
  // The ragged edge is one noise value shared by every bommie, and it cannot move an edge by more than
  // FRINGE metres: bommies further off than that are skipped, and the noise is only worked out if one is near.
  let ragged;
  for (const b of BOMMIES) {
    const reach = b.r * 1.35 + FRINGE;
    const dx = x - b.x, dz = z - b.z;
    if (dx * dx + dz * dz > reach * reach) continue;
    if (ragged === undefined) ragged = fbm2(x * 0.7, z * 0.7, 3) * 2.2;
    r = Math.max(r, 1 - smooth(b.r * 0.72, b.r * 1.35, Math.hypot(dx, dz) + ragged));
  }
  const pd = pathDistance(x, z);
  const patches = smooth(0.02, 0.2, fbm2(x * 0.12 + 17, z * 0.12 - 4, 4));
  r = Math.max(r, patches * smooth(2.2, 5, pd));
  r *= smooth(0.7, 2.4, pd + fbm2(x * 0.5, z * 0.5, 2) * 1.5);
  const di = Math.hypot(x - ISLAND.x, z - ISLAND.z);
  r *= smooth(ISLAND.r + 8, ISLAND.r + 40, di);
  return clamp(r);
}

export function seabedNormal(x, z, out = new THREE.Vector3(), e = 0.18) {
  const hx = seabed(x + e, z) - seabed(x - e, z);
  const hz = seabed(x, z + e) - seabed(x, z - e);
  return out.set(-hx, 2 * e, -hz).normalize();
}
