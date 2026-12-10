// The archipelago: the home island behind the reef and a scatter of others around it, different on every
// visit. Each has its own size, outline, beach, reef flat and hills. Everything that needs to know where
// land is (the ground meshes, the planting, the colour of the sea, where you can stand) asks here.
import { rng, smooth } from '../core/noise.js';
import { SEED } from '../core/config.js';
import { ISLAND, HOME, seabed } from './layout.js';
import { heightAt, groundAt } from './isle-shape.js';
import { planOcean, oceanFloor } from './bathymetry.js';

/** How far out the sea floor of the home reef reaches (the terrain mesh); other islands stand clear of it. */
const HOME_REACH = 225;
/** The edge of the world: a current turns you back before this many metres from the home reef. */
export const WORLD_RADIUS = 2700;

const KINDS = {
  // a big wooded island with hills: the ones worth a long walk
  jungle: { r: [120, 210], hill: [9, 26], beach: [9, 14], flat: [28, 70], ragged: [0.34, 0.46] },
  // a high island: a mountain out of the sea, kilometre across, with ridges, benches, crags inland and sea
  // cliffs along part of its coast. Planted as jungle (kind stays 'jungle'; `high` marks it).
  high: { kind: 'jungle', r: [300, 460], hill: [120, 210], beach: [9, 14], flat: [30, 70], ragged: [0.3, 0.4], cliff: [24, 52] },
  // a low palm island
  cay: { r: [55, 105], hill: [1.5, 5], beach: [10, 16], flat: [30, 80], ragged: [0.3, 0.44] },
  // a bar of sand a tide away from not being there, with a few palms at most
  sandbank: { r: [22, 40], hill: [0, 0], beach: [16, 26], flat: [40, 90], ragged: [0.25, 0.4] },
};

function scatter() {
  const r = rng(SEED * 97 + 13);
  const list = [ISLAND];
  const want = ['cay', 'jungle', 'high', 'sandbank', 'jungle', 'cay', 'high', 'cay', 'sandbank'];
  if (r() < 0.6) want.push('jungle');
  if (r() < 0.7) want.push('cay');
  if (r() < 0.5) want.push('sandbank');
  const clear = (isle) => isle.r * (1 + (isle.ragged ?? 0.42) * 0.9) + (isle.flat ?? 0) + 30;
  for (const kind of want) {
    const K = KINDS[kind];
    for (let tries = 0; tries < 400; tries++) {
      const isle = {
        id: list.length, kind: K.kind ?? kind, high: kind === 'high', cliff: K.cliff ? r.range(...K.cliff) : 0, r: Math.round(r.range(...K.r)), seed: Math.floor(r() * 900) + 1,
        hill: r.range(...K.hill), beach: r.range(...K.beach), flat: r.range(...K.flat), ragged: r.range(...K.ragged),
      };
      // nearer ones first: the first island beyond the home one should be a swim, not a voyage
      const reach = HOME_REACH + clear(isle) + (tries / 400) * 900 + r.range(0, 60 + list.length * 45);
      const a = r() * Math.PI * 2;
      isle.x = HOME.x + Math.cos(a) * reach;
      isle.z = HOME.z + Math.sin(a) * reach;
      if (reach + clear(isle) > WORLD_RADIUS - 60) continue;
      if (list.some((o) => o !== ISLAND && Math.hypot(o.x - isle.x, o.z - isle.z) < clear(o) + clear(isle) + 50)) continue;
      // the home island's own skirt is part of the reef's floor
      if (Math.hypot(ISLAND.x - isle.x, ISLAND.z - isle.z) < ISLAND.r * 1.4 + 60 + clear(isle)) continue;
      list.push(isle);
      break;
    }
  }
  return list;
}

export const ISLANDS = scatter();
for (const isle of ISLANDS) isle.reach = isle.r * (1 + (isle.ragged ?? 0.42) * 0.9) + (isle.flat ?? 0) + 120;

/** The open sea floor between the islands, its deeps and pinnacles (bathymetry.js). */
export const OCEAN = planOcean(ISLANDS, { home: HOME, radius: WORLD_RADIUS });
/**
 * The deep places: { x, z, r, depth, kind, name } with the middle, a rough radius and the depth of the floor
 * (a negative y). kind 'trench' (also x0 z0 x1 z1: its axis, w: half its width; `depth` is its far end, d0 the
 * near), 'hole' (a blue hole in a sand plateau) or 'basin'.
 */
export const DEEPS = OCEAN.deeps.map(({ kind, name, x, z, r, depth, x0, z0, x1, z1, w, d0 }) => (
  kind === 'trench' ? { kind, name, x, z, r, depth, x0, z0, x1, z1, w, d0 } : { kind, name, x, z, r, depth }
));

/** The island whose ground (beach, reef flat or slope) covers this point, or null in open water. */
export function islandAt(x, z) {
  for (const isle of ISLANDS) {
    const dx = x - isle.x, dz = z - isle.z;
    if (dx * dx + dz * dz < isle.reach * isle.reach) return isle;
  }
  return null;
}

/** Height of the ground or the sea floor anywhere in the world, sand drifted against the wrecks and all. */
export function floorAt(x, z) {
  const y = bareFloorAt(x, z);
  return DRIFTS.length ? y + driftAt(x, z) : y;
}

/**
 * Sand drifted against the big wrecks (features.js registers them): banked up along each side of the hull,
 * highest against it and more on the side the current comes from, tailing off over a few metres, with a scour
 * hollow round each end where the current speeds up. d: { x, z, yaw, half (length / 2), beam (/ 2), h, spread }.
 */
const DRIFTS = [];
export function addDrift(d) {
  // (once each: features.js may be worked out more than once)
  if (DRIFTS.some((o) => o.x === d.x && o.z === d.z)) return;
  const ux = Math.cos(d.yaw), uz = -Math.sin(d.yaw);
  const reach = Math.hypot(d.half + 8, d.beam + d.spread * 2.5);
  DRIFTS.push({ ...d, ux, uz, reach2: reach * reach, lean: d.lean ?? 0.4 });
}
function driftAt(x, z) {
  let h = 0;
  for (const d of DRIFTS) {
    const dx = x - d.x, dz = z - d.z;
    if (dx * dx + dz * dz > d.reach2) continue;
    const a = dx * d.ux + dz * d.uz, c = dz * d.ux - dx * d.uz, ac = Math.abs(c);
    const along = Math.abs(a) < d.half - 3 ? 1 : Math.max(0, 1 - (Math.abs(a) - (d.half - 3)) / 6) ** 2;
    const out = Math.max(0, ac - d.beam) / d.spread;
    // (inside her, sheltered from the current, only a skin of silt over the floors of the holds)
    const bank = Math.exp(-out * out) * (1 + Math.tanh(c / 3) * d.lean) * (0.85 + 0.15 * Math.sin(a * 0.37 + d.x)) * (0.06 + 0.94 * smooth(d.beam * 0.6, d.beam * 0.95, ac));
    // round the ends, a shallow hollow
    const end = Math.max(0, Math.abs(a) - d.half + 1) / 5, side = ac / (d.beam + d.spread);
    const scour = Math.exp(-((end - 1) ** 2) * 1.5) * Math.exp(-side * side) * (Math.abs(a) > d.half - 1 ? 1 : 0);
    h += d.h * (along * bank - 0.45 * scour);
  }
  return h;
}

/** The floor as it was before anything lay on it (for laying a wreck on it). */
export function bareFloorAt(x, z) {
  // Where islands' slopes overlap the floor is whichever stands higher. Each other island's slope runs down
  // into the open floor at its own edge (isle-shape.js), so that is seamless; the home island's ground is the
  // home reef's own floor, which runs out into the open one (layout.js blends them between 150 and 215 m).
  let y = -Infinity, any = false, home = false;
  for (const isle of ISLANDS) {
    const dx = x - isle.x, dz = z - isle.z;
    if (dx * dx + dz * dz >= isle.reach * isle.reach) continue;
    any = true;
    if (isle.kind === 'home') home = true;
    y = Math.max(y, heightAt(x, z, isle));
  }
  if (any && !home) return y;
  const out = Math.hypot(x - HOME.x, z - HOME.z);
  const base = out < HOME_REACH + 110 ? seabed(x, z) : oceanFloor(x, z);
  return Math.max(base, y);
}

/** Ground details at a point on or near an island (see isle-shape.js), or null out at sea. */
export function landAt(x, z) {
  const isle = islandAt(x, z);
  if (!isle) return null;
  const g = groundAt(x, z, isle);
  g.isle = isle;
  return g;
}
