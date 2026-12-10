// The shape of an island: its coastline, how wide its beach is, and the height of the ground, from the reef
// flat up the beach face to the berm, the wooded interior and, on the bigger islands, the hills behind.
// The ground mesh, the planting, the sea's colour and your feet all read it from here.
import { fbm2, smooth } from '../core/noise.js';
import { seabed, coastline, charted, HOME } from './layout.js';
import { oceanFloor, OCEAN_TOP } from './bathymetry.js';

/** The floor round an island, were the island not there: the home reef's out to where it has become the open floor. */
const openFloor = (x, z) => (Math.hypot(x - HOME.x, z - HOME.z) < 215 ? seabed(x, z) : oceanFloor(x, z));

export { coastline };

// (what depends only on the bearing round an island is charted once for each island: layout.js charted)

/** Width of dry beach from the waterline to the foot of the vegetation. */
export const beachWidth = charted((a, isle) => {
  const n = fbm2(Math.cos(a) * 2.2 + 31 + (isle.seed ?? 0), Math.sin(a) * 2.2 - 7, 3);
  // sand piles up where the coast bulges out
  const bulge = (coastline(a, isle) / isle.r - 1) * 1.6;
  const w = (isle.beach ?? 11) * Math.min(1.6, Math.max(0.62, 1 + n * 0.9 + bulge));
  // under a sea cliff there is only a strip of sand and fallen rock
  return isle.high ? Math.max(3, w * (1 - 0.78 * seaCliff(a, isle))) : w;
});

/** Where a high island's coast is cliff: 0 = beach running up into the trees, 1 = a wall straight out of the sand. */
export function seaCliff(a, isle) {
  return isle.high ? cliffChart(a, isle) : 0;
}
const cliffChart = charted((a, isle) => {
  const seed = isle.seed ?? 0;
  return smooth(0.02, 0.24, fbm2(Math.cos(a) * 1.25 + seed * 0.37, Math.sin(a) * 1.25 - seed * 0.11, 2));
});

/** Height of the berm at the top of the beach. */
const berm = charted((a, isle) => 1.3 + fbm2(Math.cos(a) * 3 + 2, Math.sin(a) * 3 + (isle.seed ?? 0), 2) * 0.35);

/** How far the shallow reef flat runs out from the beach before the floor falls away. */
const shelf = charted((a, isle) => (isle.flat ?? 0) * (0.75 + 0.6 * fbm2(Math.cos(a) * 1.3 - 9, Math.sin(a) * 1.3 + (isle.seed ?? 0) * 0.7, 2)));

/**
 * The land behind the beach, k metres in from the top of it: a rise into the trees, rolling ground, and on
 * islands that have them, hills.
 */
function interior(x, z, k, isle) {
  const seed = isle.seed ?? 0;
  let y = 0.55 * smooth(0, 16, k) + fbm2(x * 0.09 + seed, z * 0.09 - seed, 3) * 0.5 * smooth(0, 8, k);
  const hill = isle.hill ?? 0;
  if (isle.high) return y + highAt(x, z, isle);
  if (hill > 0) {
    // hills keep back from the shore, more so on a big island, and each has its own lumps and saddles
    const back = smooth(5, Math.max(22, isle.r * 0.55), k);
    const lumps = 0.62 + 0.9 * fbm2(x * 0.011 + seed * 1.7, z * 0.011 + 40, 3) + 0.22 * fbm2(x * 0.045 - 7, z * 0.045 + seed, 2);
    y += hill * back * Math.max(0.08, lumps);
    // hollows and rises a few strides across, so no ground is quite level under the trees
    y += fbm2(x * 0.31 + 3, z * 0.31 - seed, 2) * 0.22 * smooth(2, 12, k);
  }
  return y;
}

/**
 * The mountain of a high island, read from a chart of it drawn once (3.5 m squares): its shape costs some
 * thirty noise lookups a point, and the ground mesh, every tree and every footstep ask for it.
 */
const STEP = 3.5;
function highAt(x, z, isle) {
  let g = isle.chart;
  if (!g) {
    const half = isle.r * (1 + (isle.ragged ?? 0.42) * 0.95) + STEP * 2;
    const n = Math.ceil((half * 2) / STEP) + 1;
    g = isle.chart = { x0: isle.x - half, z0: isle.z - half, n, data: new Float32Array(n * n) };
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const px = g.x0 + i * STEP, pz = g.z0 + j * STEP;
        const a = Math.atan2(pz - isle.z, px - isle.x);
        const k = coastline(a, isle) - Math.hypot(px - isle.x, pz - isle.z) - beachWidth(a, isle);
        if (k > -STEP * 2) g.data[j * n + i] = highland(px, pz, Math.max(0, k), isle) * smooth(0, 2.5, k);
      }
    }
  }
  const fx = Math.min(g.n - 1.001, Math.max(0, (x - g.x0) / STEP)), fz = Math.min(g.n - 1.001, Math.max(0, (z - g.z0) / STEP));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, q = j * g.n + i, D = g.data;
  return (D[q] * (1 - u) + D[q + 1] * u) * (1 - v) + (D[q + g.n] * (1 - u) + D[q + g.n + 1] * u) * v;
}

/**
 * A high island: sea cliffs along part of the coast, then a mountain of ridges and valleys whose slopes break
 * into benches and crags.
 */
function highland(x, z, k, isle) {
  const seed = isle.seed ?? 0;
  const a = Math.atan2(z - isle.z, x - isle.x);
  // the wall behind the beach, where there is one, ragged along its top
  const wall = seaCliff(a, isle) * isle.cliff * (0.75 + 0.5 * fbm2(x * 0.02 + seed, z * 0.02, 2));
  // buttresses and gullies: the foot of the wall wanders in and out, and the face breaks at a ledge or two
  const kk = Math.max(0, k + 7 * fbm2(x * 0.045 + seed, z * 0.045 - 5, 2) + 2.5 * fbm2(x * 0.17, z * 0.17 + seed, 2));
  const rise = 0.86 * smooth(0.5, 5.5, kk) + 0.14 * smooth(5.5, 45, kk);
  const ledge = 7 + 5 * fbm2(x * 0.012 - seed, z * 0.012, 2);
  const ft = (wall * rise) / ledge, fw = Math.floor(ft);
  let y = (fw + smooth(0.12, 0.88, ft - fw) * 0.75 + (ft - fw) * 0.25) * ledge + fbm2(x * 0.31 + 3, z * 0.31 - seed, 2) * 0.25 * smooth(2, 12, k);
  // the mountain: a broad rise toward the middle, carved by ridges
  const back = smooth(8, isle.r * 0.72, k);
  const fold = fbm2(x * 0.0034 + seed * 1.7, z * 0.0034 + 40, 4);
  const ridge = 1 - Math.min(1, Math.abs(fold) * 2.3);
  const lumps = 0.5 * fbm2(x * 0.011 - 7, z * 0.011 + seed, 3);
  let m = isle.hill * Math.pow(back, 1.25) * Math.max(0.06, 0.2 + 0.8 * ridge * ridge + lumps * (0.35 + 0.65 * back));
  // gentler foothills so the first hundred metres in from the beach is walkable forest
  m += 7 * smooth(10, 70, k) * (0.6 + fbm2(x * 0.017 + seed, z * 0.017 - 3, 3));
  // Benches and crags: in patches the slope breaks into steps, a level shelf then a rock face.
  const step = 11 + 5 * fbm2(x * 0.004 + 9, z * 0.004 - seed, 2);
  const t = m / step, whole = Math.floor(t);
  const stepped = (whole + smooth(0.36, 0.64, t - whole)) * step;
  const craggy = smooth(-0.05, 0.3, fbm2(x * 0.0065 + seed * 0.9, z * 0.0065 + 17, 3)) * smooth(6, 16, m);
  m += (stepped - m) * craggy * 0.9;
  return y + m;
}

/**
 * Ground height at distance d from the centre along angle a. `floor` (optional) is the sea floor height
 * there: underwater the beach runs down until it meets it, then tucks just below it.
 */
export function groundHeight(a, d, isle, floor = null) {
  return spokeHeight(a, d, isle, floor, coastline(a, isle), beachWidth(a, isle), berm(a, isle), shelf(a, isle));
}

/**
 * Heights along one spoke of an island, for building a mesh: the coast, the beach and the berm are the same
 * all the way along it, so they are worked out once.
 */
export function spoke(a, isle) {
  const edge = coastline(a, isle), w = beachWidth(a, isle), H = berm(a, isle), f = shelf(a, isle);
  return { edge, w, height: (d, floor = null) => spokeHeight(a, d, isle, floor, edge, w, H, f) };
}

/** How open the ground is at a point inland (see biomeAt): 1 on a path or in a glade, 0 in thick forest. */
export function trailAt(x, z, isle) {
  const seed = isle.seed ?? 0;
  return 1 - smooth(0.014, 0.05, Math.abs(fbm2(x * 0.017 + seed * 3.1, z * 0.017 - seed * 1.3, 2)));
}

export function openAt(x, z, isle, trail = trailAt(x, z, isle)) {
  const seed = isle.seed ?? 0;
  if (trail >= 1) return 1;
  return Math.max(trail, smooth(0.2, 0.3, fbm2(x * 0.012 + 50 + seed, z * 0.012 - 20, 2)));
}

function spokeHeight(a, d, isle, floor, edge, w, H, f) {
  const s = edge - d;
  if (s < 0) {
    const u = -s;
    // a steep step at the waterline, a gentle run out onto the reef flat, then down under the lagoon floor
    let y;
    if (u < 16) y = -(0.19 * u - 0.0058 * u * u);
    else if (floor !== null) y = -1.556 - 0.3 * (u - 16);
    // the home island's shore runs into the reef's own sea floor: it becomes that floor over a few metres
    if (floor !== null) return y + (floor - y) * smooth(4, 13, u);
    else {
      // an island out on its own: a shallow flat around it, then the slope down to the open floor
      const v = u - 16;
      y = v < f ? -1.556 - 0.022 * v - 0.5 * smooth(0, f, v) : -1.556 - 0.022 * f - 0.5 - 0.42 * (v - f);
      if (y < OCEAN_TOP || Math.hypot(isle.x + Math.cos(a) * d - HOME.x, isle.z + Math.sin(a) * d - HOME.z) < 215) {
        // The slope runs on down until it meets the open floor (bathymetry.js). Past forty metres it is a wall,
        // and toward the edge of the island's reach it steepens further, so that wherever a deep comes close
        // the island stands on the brink of it, and at the reach itself only the open floor is left.
        if (y < -40) y = -40 + (y + 40) * 5.2;
        y -= 8 * Math.max(0, d - ((isle.reach ?? 1e9) - 40));
        y = Math.max(y, openFloor(isle.x + Math.cos(a) * d, isle.z + Math.sin(a) * d));
      }
    }
    return floor === null ? y : Math.max(y, floor - 0.32);
  }
  const x = Math.min(1, s / w);
  // beach cusps: a soft scallop every nine metres or so along the shore
  const cusp = Math.sin(a * edge / 9.2 + (isle.seed ?? 0)) * 0.07 * Math.sin(Math.PI * x);
  let y = H * (1 - Math.pow(1 - x, 1.75)) + cusp;
  if (s > w) y = H + interior(isle.x + Math.cos(a) * d, isle.z + Math.sin(a) * d, s - w, isle);
  return y;
}

/** Everything about the ground at a world point. */
export function groundAt(x, z, isle) {
  const dx = x - isle.x, dz = z - isle.z;
  const d = Math.hypot(dx, dz);
  const a = Math.atan2(dz, dx);
  const edge = coastline(a, isle);
  const w = beachWidth(a, isle);
  return { y: groundHeight(a, d, isle), a, d, s: edge - d, w, edge };
}

/** Just the height of the ground at a world point (sea floor around the island included). */
export function heightAt(x, z, isle) {
  const dx = x - isle.x, dz = z - isle.z;
  return groundHeight(Math.atan2(dz, dx), Math.hypot(dx, dz), isle, isle.kind === 'home' ? seabed(x, z) : null);
}

/**
 * What grows at a world point: how far in from the top of the beach it is (`inland`, negative on the sand),
 * and how open the ground is there. Footpaths wind through every wood and there is the odd glade: `open` is 1
 * in the middle of one, 0 in thick forest. Planting thins out where it is high; the ground shows it too.
 */
export function biomeAt(x, z, isle) {
  const g = groundAt(x, z, isle);
  const seed = isle.seed ?? 0;
  const inland = g.s - g.w;
  const trail = 1 - smooth(0.014, 0.05, Math.abs(fbm2(x * 0.017 + seed * 3.1, z * 0.017 - seed * 1.3, 2)));
  g.inland = inland;
  g.open = inland > 0 ? openAt(x, z, isle) : 1;
  g.trail = inland > 0 ? trail : 0;
  return g;
}

/** World position at angle a, s metres inland from the waterline. */
export function placeAt(a, s, isle) {
  const edge = coastline(a, isle);
  const d = Math.max(0, edge - s);
  return { x: isle.x + Math.cos(a) * d, y: groundHeight(a, d, isle), z: isle.z + Math.sin(a) * d, d, edge };
}

/** Sea floor under the main island's shore, from the reef map (other islets have none: they sit far out). */
export const reefFloor = (x, z) => seabed(x, z);
