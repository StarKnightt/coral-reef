// Things to find on the sea floor: wrecks, arches, boulder fields, a whale fall and the vents at the bottom of
// the trench. Where each one lies is worked out here once, from the seed and the shape of the floor, as plain
// data (FEATURES) that anything may read: the lights, the sound, the fish. The models themselves are built only
// when you come near (seabed-things.js).
import { rng } from '../core/noise.js';
import { SEED } from '../core/config.js';
import { HOME, offshore } from './layout.js';
// (everything is placed on the floor as it was, before sand drifted against the wrecks: the same however often
// this is worked out)
import { ISLANDS, DEEPS, OCEAN, bareFloorAt as floorAt, islandAt, addDrift } from './archipelago.js';

const r = rng(SEED * 409 + 71);
const fromHome = (x, z) => Math.hypot(x - HOME.x, z - HOME.z);
const nearIsland = (x, z) => ISLANDS.some((i) => i.kind !== 'home' && Math.hypot(x - i.x, z - i.z) < i.reach);

/** How much the floor tilts over `span` metres round a point (rise over run, the worst of four directions). */
function tilt(x, z, span) {
  const y = floorAt(x, z);
  let worst = 0;
  for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) worst = Math.max(worst, Math.abs(floorAt(x + dx * span, z + dz * span) - y) / span);
  return worst;
}

/** A point along an island's shore, out to sea until the floor is `depth` deep (or null). */
function onSlope(isle, a, depth) {
  for (let d = isle.r * 0.6; d < isle.reach; d += 1.5) {
    const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
    if (floorAt(x, z) < depth) return { x, z, d };
  }
  return null;
}

const list = [];
const add = (f) => {
  f.y ??= floorAt(f.x, f.z);
  f.id = list.length;
  list.push(f);
  return f;
};

// ---------- a small boat, shallow, a short swim from the home reef: the first thing you are likely to find ----------
{
  let best = null, score = -Infinity;
  for (let k = 0; k < 600; k++) {
    // behind the opening view (which looks north) and off to either side, not where the scripted shots look
    const a = Math.PI * 0.5 + r.range(-1.25, 1.25), d = r.range(135, 200);
    const x = HOME.x + Math.cos(a) * d, z = HOME.z + Math.sin(a) * d;
    const y = floorAt(x, z);
    if (y > -8 || y < -15 || offshore(x, z) < 45 || nearIsland(x, z)) continue;
    const sc = -tilt(x, z, 6) * 40 - Math.abs(y + 11) - Math.abs(d - 160) * 0.05 + r();
    if (sc > score) { score = sc; best = { x, z }; }
  }
  if (best) add({ kind: 'wreck', type: 'launch', name: 'a sunken launch', ...best, r: 7, yaw: r() * Math.PI * 2, roll: r.range(0.35, 0.6), age: 0.6 });
}

// ---------- an old wooden sailing ship, broken on the reef slope of the nearest island ----------
{
  const isles = ISLANDS.filter((i) => i.kind !== 'home' && i.kind !== 'sandbank').sort((a, b) => fromHome(a.x, a.z) - fromHome(b.x, b.z));
  for (const isle of isles) {
    const toHome = Math.atan2(HOME.z - isle.z, HOME.x - isle.x);
    let spot = null;
    for (let k = 0; k < 24 && !spot; k++) {
      const a = toHome + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.13;
      const hi = onSlope(isle, a, -11), lo = onSlope(isle, a, -24);
      if (!hi || !lo || lo.d - hi.d > 45) continue;
      // keep clear of the home reef's own planting
      if (fromHome(hi.x, hi.z) < 140) continue;
      spot = { a, hi, lo };
    }
    if (!spot) continue;
    const { a, hi, lo } = spot;
    // she struck the crest and slid back down the slope: the stern above, the bow broken off below it
    const x = (hi.x + lo.x) / 2, z = (hi.z + lo.z) / 2;
    // (yaw as everywhere here: the model's +x turned by yaw about +y, so +x points down the slope)
    add({ kind: 'wreck', type: 'sloop', name: 'the old ship', x, z, r: 24, yaw: -a, age: 1, isle: isle.id, stern: { x: hi.x, z: hi.z }, bow: { x: lo.x, z: lo.z } });
    break;
  }
}

// ---------- a steel freighter, upright on the platform forty to sixty metres down ----------
{
  const trench = DEEPS.find((d) => d.kind === 'trench');
  let best = null, score = -Infinity;
  for (let k = 0; k < 900; k++) {
    const a = r() * Math.PI * 2, d = r.range(420, 1300);
    const x = HOME.x + Math.cos(a) * d, z = HOME.z + Math.sin(a) * d;
    if (islandAt(x, z) || nearIsland(x, z)) continue;
    const y = floorAt(x, z);
    if (y > -40 || y < -60) continue;
    const t = tilt(x, z, 30);
    if (t > 0.12) continue;
    // a little nearer home and near the trench is better: there is more to come on together
    const toTrench = trench ? Math.hypot(x - trench.x, z - trench.z) - trench.r : 400;
    const sc = -t * 60 - d * 0.004 - Math.abs(toTrench - 140) * 0.01 - Math.abs(y + 48) * 0.15 + r() * 0.5;
    if (sc > score) { score = sc; best = { x, z }; }
  }
  if (best) add({ kind: 'wreck', type: 'freighter', name: 'the freighter', ...best, r: 46, yaw: r() * Math.PI * 2, roll: r.range(-0.08, 0.08), age: 0.7 });
}

// ---------- in the trench: a steamer on its floor, the bones of a whale, and the vents at its deep end ----------
{
  const T = DEEPS.find((d) => d.kind === 'trench');
  if (T) {
    const at = (t, side = 0) => {
      const ax = T.x1 - T.x0, az = T.z1 - T.z0, L = Math.hypot(ax, az);
      return { x: T.x0 + ax * t - (az / L) * side, z: T.z0 + az * t + (ax / L) * side };
    };
    /** The lowest point across the trench near t: the middle of its floor, whatever the rim's wanderings. */
    const floorOf = (t) => {
      let best = null;
      for (let s = -T.w; s <= T.w; s += 6) {
        const p = at(t, s), y = floorAt(p.x, p.z);
        if (!best || y < best.y - 0.5) best = { ...p, y };
      }
      return best;
    };
    const steamer = floorOf(r.range(0.3, 0.42));
    const axisYaw = Math.atan2(-(T.z1 - T.z0), T.x1 - T.x0);
    add({ kind: 'wreck', type: 'steamer', name: 'the steamer', x: steamer.x, z: steamer.z, r: 40, yaw: axisYaw + r.range(-0.5, 0.5), roll: r.range(0.2, 0.36), age: 1.2 });
    const whale = floorOf(r.range(0.58, 0.68));
    add({ kind: 'whalefall', name: 'a whale fall', x: whale.x, z: whale.z, r: 12, yaw: r() * Math.PI * 2 });
    const vent = floorOf(r.range(0.86, 0.94));
    const chimneys = [];
    for (let i = 0, n = r.int(5, 8); i < n; i++) {
      const a = r() * Math.PI * 2, d = i === 0 ? 0 : r.range(4, 22);
      const x = vent.x + Math.cos(a) * d, z = vent.z + Math.sin(a) * d, h = i === 0 ? r.range(9, 13) : r.range(2.5, 8);
      chimneys.push({ x, y: floorAt(x, z) + h, z, h });
    }
    add({ kind: 'vents', name: 'the vents', x: vent.x, z: vent.z, r: 28, yaw: 0, chimneys });
  }
}

// ---------- pinnacles, the blue hole ----------
for (const p of OCEAN.pinnacles) add({ kind: 'pinnacle', name: 'a pinnacle', x: p.x, z: p.z, y: p.top, r: p.base, yaw: 0, top: p.top, floor: floorAt(p.x + p.base, p.z) });
for (const d of DEEPS.filter((d) => d.kind === 'hole')) add({ kind: 'hole', name: d.name, x: d.x, z: d.z, y: floorAt(d.x + d.r * 1.6, d.z), r: d.r, yaw: 0, depth: d.depth });

// ---------- arches and swim-throughs: on pinnacle flanks and out on the platform ----------
{
  const pins = OCEAN.pinnacles.filter((p) => p.top > -40);
  for (let i = 0; i < pins.length && i < 3; i++) {
    const p = pins[i];
    // on the pinnacle's shoulder, on the side toward home
    const a = Math.atan2(HOME.z - p.z, HOME.x - p.x) + r.range(-0.8, 0.8);
    const d = p.crown + r.range(4, 9);
    const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
    add({ kind: 'arch', name: 'an arch', x, z, r: r.range(5, 8), yaw: a + Math.PI / 2, h: r.range(4, 7) });
  }
}

// ---------- boulder fields: at the foot of walls and pinnacles, where rock has come down ----------
for (const f of list.filter((f) => f.kind === 'pinnacle' && f.top > -40)) {
  const a = r() * Math.PI * 2, d = f.r * 0.85;
  const x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
  add({ kind: 'boulders', name: 'fallen rock', x, z, r: r.range(14, 24), yaw: a });
}
for (const d of DEEPS.filter((d) => d.kind !== 'hole')) {
  for (let i = 0; i < (d.kind === 'trench' ? 4 : 2); i++) {
    // at the foot of the wall: walk in from the rim along a line until the floor stops falling
    const a = r() * Math.PI * 2;
    const cx = d.kind === 'trench' ? d.x0 + (d.x1 - d.x0) * r.range(0.1, 0.9) : d.x, cz = d.kind === 'trench' ? d.z0 + (d.z1 - d.z0) * r.range(0.1, 0.9) : d.z;
    let foot = null;
    for (let s = 0; s < d.r; s += 4) {
      const x = cx + Math.cos(a) * s, z = cz + Math.sin(a) * s;
      if (floorAt(x, z) > d.depth + 40) { foot = { x: cx + Math.cos(a) * Math.max(0, s - 18), z: cz + Math.sin(a) * Math.max(0, s - 18) }; break; }
    }
    if (foot) add({ kind: 'boulders', name: 'fallen rock', ...foot, r: r.range(18, 30), yaw: a, deep: true });
  }
}

// ---------- the sand banked against the big wrecks since they came down (the floor, archipelago.js) ----------
for (const f of list) {
  if (f.type === 'freighter') addDrift({ x: f.x, z: f.z, yaw: f.yaw, half: 39, beam: 5.9, h: 1.3, spread: 3.6, lean: 0.45 });
  if (f.type === 'steamer') addDrift({ x: f.x, z: f.z, yaw: f.yaw, half: 30, beam: 4.4, h: 1.1, spread: 3.2, lean: 0.35 });
}

/**
 * Everything there is to find: { id, kind, name, x, y, z, r, yaw, ... }. y is the floor at the middle (a
 * pinnacle's: its top). kind 'wreck' (type 'launch' shallow by home, 'sloop' broken on an island's slope,
 * 'freighter' upright on the platform, 'steamer' on the trench floor), 'whalefall', 'vents' (with `chimneys`:
 * [{ x, y, z, h }], y the top of each), 'pinnacle', 'hole', 'arch', 'boulders'.
 */
export const FEATURES = list;

/** The features within `reach` of a point (reach added to each one's own radius), nearest first. */
export function featuresNear(x, z, reach, out = []) {
  out.length = 0;
  for (const f of list) {
    const d = Math.hypot(f.x - x, f.z - z) - f.r;
    if (d < reach) out.push(f);
  }
  return out.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
}
