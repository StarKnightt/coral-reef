// The open sea floor between the islands. The archipelago stands on a drowned limestone platform some thirty
// to fifty metres down, rolling and stepped where old shorelines were; out of it rise pinnacles, and into it
// fall the deeps: a trench a long swim from the home reef, a sheer-sided blue hole and abyssal basins with
// walls that come down in great steps to silt two and three hundred metres below. Canyons cut back into the
// platform from their rims. Everything is laid out once from the world's seed and the islands, keeping clear
// of every island, and then asked for point by point (floorAt in archipelago.js), so it has to be cheap: each
// shape is skipped by a bounding test before any noise is worked out for it.
import { rng, fbm2, smooth, clamp } from '../core/noise.js';
import { SEED } from '../core/config.js';

/** Nothing of the open floor comes up higher than this (the plateau round a blue hole, the pinnacle tops). */
export const OCEAN_TOP = -11;

let plan = null;

/** The deeps, the pinnacles and the canyons, once the islands are known (archipelago.js calls this). */
export function planOcean(islands, { home, radius }) {
  plan = layout(islands, home, radius);
  return plan;
}

/** Height of the open sea floor (no island in it) at a point. */
export function oceanFloor(x, z) {
  const P = plan;
  let y = bank(x, z, P);
  for (let i = 0; i < P.plateaus.length; i++) {
    const p = P.plateaus[i];
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz < p.bound * p.bound) y = Math.max(y, pinnacle(x, z, p, y));
  }
  for (let i = 0; i < P.deeps.length; i++) {
    const d = P.deeps[i];
    const dx = x - d.x, dz = z - d.z;
    if (dx * dx + dz * dz > d.bound * d.bound) continue;
    y = deepCut(x, z, y, d);
  }
  for (let i = 0; i < P.pinnacles.length; i++) {
    const p = P.pinnacles[i];
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz > p.bound * p.bound) continue;
    y = Math.max(y, pinnacle(x, z, p, y));
  }
  return y;
}

/** The plan as it stands (for features.js and the tests). */
export const ocean = () => plan;

// ---------- the platform ----------
const tanh = Math.tanh;
function bank(x, z, P) {
  // broad swells of the platform (~800 m), mounds and swales a hundred metres across
  const n = fbm2(x * 0.0012 + 31.7, z * 0.0012 - 8.3, 3);
  const m = fbm2(x * 0.011 - 4.1, z * 0.011 + 17.9, 2);
  const out = Math.hypot(x - P.home.x, z - P.home.z);
  // and it falls away toward the edge of the world
  let y = -38 + n * 13 + m * 2.2 - 18 * smooth(1300, 2700, out);
  // old shorelines: the platform comes down in low steps, a level bench then a short bluff
  const t = y / 9, k = Math.floor(t), f = t - k;
  y = y * 0.45 + (k + smooth(0.3, 0.7, f)) * 9 * 0.55;
  // nowhere shallower than this (the blue water's animals and the deep sound start there)
  if (y > -33) y = -33 + 4.5 * tanh((y + 33) / 4.5);
  return y;
}

/** Stairs: t with every whole step's middle steep and its ends level. */
const stairs = (t) => {
  const k = Math.floor(t);
  return k + smooth(0.18, 0.82, t - k);
};
/** A wall profile: 0 at the rim, 1 at its foot, coming down in `steps` faces with ledges between. */
function wall(u, steps, phase) {
  const s0 = stairs(phase);
  const stair = (stairs(u * steps + phase) - s0) / (stairs(steps + phase) - s0);
  // steepest at the top: the drop-off edge, then a long face, then the talus
  const curve = 1 - (1 - u) * (1 - u);
  return clamp(stair * 0.62 + curve * 0.38);
}

/** The floor with one deep cut into it (y is the floor so far). */
function deepCut(x, z, y, d) {
  let out = y;
  // canyons cut back into the platform from the rim
  for (let i = 0; i < d.canyons.length; i++) out = Math.min(out, canyon(x, z, out, d.canyons[i]));
  // the rim's warp (below) moves a point less than 1.5 rag: further than that out from the widest the deep gets,
  // it is the canyons or nothing, and none of the noise need be worked out (most of what the bound takes in)
  let far;
  if (d.kind === 'trench') {
    const ax = d.x1 - d.x0, az = d.z1 - d.z0, t0 = clamp(((x - d.x0) * ax + (z - d.z0) * az) / (ax * ax + az * az));
    far = Math.hypot(x - d.x0 - ax * t0, z - d.z0 - az * t0) - d.w * 1.24;
  } else far = Math.hypot(x - d.x, z - d.z) - d.w;
  if (far > d.rag * 1.8 + 2) return out;
  // a ragged rim: buttresses, bays and spurs, by warping the point before measuring
  const wx = x + fbm2(x * 0.0045 + d.seed, z * 0.0045, 3) * d.rag + fbm2(x * 0.028, z * 0.028 + d.seed, 2) * d.rag * 0.22;
  const wz = z + fbm2(x * 0.0045 - 7.7, z * 0.0045 + d.seed * 1.3, 3) * d.rag + fbm2(x * 0.028 + d.seed, z * 0.028, 2) * d.rag * 0.22;
  let t = 0, dist, w = d.w;
  if (d.kind === 'trench') {
    const ax = d.x1 - d.x0, az = d.z1 - d.z0;
    t = clamp(((wx - d.x0) * ax + (wz - d.z0) * az) / (ax * ax + az * az));
    dist = Math.hypot(wx - d.x0 - ax * t, wz - d.z0 - az * t);
    // wider in the middle, narrowing toward the ends
    w *= 0.82 + 0.3 * Math.sin(Math.PI * t) + 0.12 * Math.sin(t * 9 + d.seed);
  } else dist = Math.hypot(wx - d.x, wz - d.z);
  const inside = w - dist;
  if (inside < -2) return out;
  const floor = (d.kind === 'trench' ? d.d0 + (d.d1 - d.d0) * t : d.depth) + fbm2(x * 0.013 + d.seed, z * 0.013, 2) * 5;
  const H = Math.max(4, y - floor);
  const W = H * d.steep + 6;
  const u = inside / W;
  let deep;
  if (u <= 1) deep = y - (H - d.talus) * wall(Math.max(0, u), d.steps, d.phase);
  else {
    // the talus: scree fanned out from the foot of the wall, then the silt of the floor, softly rolling
    const s = (u - 1) * W;
    deep = floor + d.talus * (1 - smooth(0, d.talus * 2.6 + 12, s)) ** 2 + fbm2(x * 0.05, z * 0.05 + d.seed, 2) * 0.8;
  }
  // a blue hole's floor heaps up in the middle: everything that fell in over the ages
  if (d.kind === 'hole') deep += d.mound * (1 - smooth(0, d.w * 0.7, dist));
  // a few metres of overhanging rim are impossible for a height map; a lip of rubble softens it instead
  return Math.min(out, inside < 0 ? y : deep);
}

function canyon(x, z, y, c) {
  const ax = c.x1 - c.x0, az = c.z1 - c.z0, L2 = ax * ax + az * az;
  const t = ((x - c.x0) * ax + (z - c.z0) * az) / L2;
  if (t < -0.05 || t > 1) return y;
  const L = Math.sqrt(L2);
  // across the canyon, measured from a centre line that wanders
  const side = ((x - c.x0) * -az + (z - c.z0) * ax) / L - Math.sin(t * c.wiggle + c.seed) * c.meander * Math.sin(Math.PI * clamp(t));
  const w = c.w * (1 - 0.65 * clamp(t));
  const a = Math.abs(side) / w;
  if (a >= 1) return y;
  const cut = c.cut * (1 - clamp(t)) ** 1.3;
  // steep sides, a narrow floor of sand and fallen rock
  return y - cut * (1 - smooth(0.35, 1, a));
}

function pinnacle(x, z, p, y) {
  const wx = x + fbm2(x * 0.03 + p.seed, z * 0.03, 2) * p.base * 0.3;
  const wz = z + fbm2(x * 0.03, z * 0.03 - p.seed, 2) * p.base * 0.3;
  const d = Math.hypot(wx - p.x, wz - p.z);
  if (d > p.base) return y;
  // a rounded crown, then steep sides broken by ledges, flaring at the foot
  const u = d / p.base;
  const top = p.top + fbm2(x * 0.11, z * 0.11 + p.seed, 2) * 1.2;
  const crown = top - (d < p.crown ? 0.6 * (d / p.crown) ** 2 : 0.6 + (d - p.crown) * p.slope);
  const stepped = top - stairs((top - crown) / p.ledge) * p.ledge;
  const shape = crown * 0.5 + stepped * 0.5;
  // and it settles into the floor round it, in a talus slope rather than a step
  return Math.min(shape, y + (top + 2 - y) * (1 - u * u) ** 0.35 * smooth(1, 0.8, u));
}

// ---------- laying it out ----------
function layout(islands, home, radius) {
  const r = rng(SEED * 613 + 29);
  /** Metres from a point to the nearest island's reach (negative inside one). */
  const gap = (x, z) => {
    let g = Infinity;
    for (const isle of islands) g = Math.min(g, Math.hypot(x - isle.x, z - isle.z) - (isle.reach ?? isle.r * 2.5));
    return g;
  };
  /** Metres from a point to the outer edge of the nearest island's reef flat. */
  const shelfGap = (x, z) => {
    let g = Infinity;
    for (const isle of islands) g = Math.min(g, Math.hypot(x - isle.x, z - isle.z) - (isle.r * (1 + (isle.ragged ?? 0.42) * 0.9) + (isle.flat ?? 0) * 1.3 + 20));
    return g;
  };
  const fromHome = (x, z) => Math.hypot(x - home.x, z - home.z);
  const deeps = [];
  const pinnacles = [];
  const plateaus = [];
  const apart = (x, z, rad) => deeps.every((d) => Math.hypot(x - d.x, z - d.z) > rad + d.r + 60);

  const common = (d) => Object.assign(d, {
    seed: r.range(0, 300), rag: d.w * 0.32, steps: r.int(2, 4), phase: r.range(0, 0.6), canyons: [],
  });

  // ----- the near trench: its rim a long swim from the home reef. The islands crowd round home, so it is
  // allowed in among them: it keeps off their reef flats, not off their slopes, which fall into it as walls.
  // Every world has one: where the islands leave no room for a long wide one near home, it is looked for
  // again narrower, shorter and further out (a gully then brings the deep in toward home, below).
  {
    const passes = [
      { tries: 2600, w: [120, 160], rim: [300, 470], len: [420, 820], keep: 1, near: 1.3 },
      { tries: 2600, w: [90, 130], rim: [260, 620], len: [320, 700], keep: 0.7, near: 1 },
      { tries: 4000, w: [75, 115], rim: [240, 1100], len: [280, 620], keep: 0.5, near: 1 },
    ];
    let best = null;
    for (const P of passes) {
      let score = -Infinity;
      for (let k = 0; k < P.tries; k++) {
        const a = r() * Math.PI * 2, w = r.range(...P.w), rim = r.range(...P.rim), len = r.range(...P.len), turn = r.range(-1.1, 1.1);
        const start = rim + w;
        const x0 = home.x + Math.cos(a) * start, z0 = home.z + Math.sin(a) * start;
        const x1 = x0 + Math.cos(a + turn) * len, z1 = z0 + Math.sin(a + turn) * len;
        if (fromHome(x1, z1) > radius - w - 160) continue;
        let ok = true, room = Infinity;
        for (let s = 0; s <= 16 && ok; s++) {
          const px = x0 + (x1 - x0) * s / 16, pz = z0 + (z1 - z0) * s / 16;
          const g = shelfGap(px, pz) - w * P.keep;
          room = Math.min(room, g);
          if (g < 0 || fromHome(px, pz) < 215 + w * P.near) ok = false;
        }
        if (!ok) continue;
        // long, its near end where you will come on it, and with a little room to either side
        const sc = len - Math.abs(rim - 380) * 0.8 + Math.min(room, 120) * 0.8 + r() * 60;
        if (sc > score) { score = sc; best = { x0, z0, x1, z1, w }; }
      }
      if (best) break;
    }
    if (best) {
      const d0 = -r.range(150, 185), d1 = -r.range(245, 290);
      deeps.push(common({
        kind: 'trench', name: 'the trench', ...best, d0, d1,
        x: (best.x0 + best.x1) / 2, z: (best.z0 + best.z1) / 2, r: Math.hypot(best.x1 - best.x0, best.z1 - best.z0) / 2 + best.w,
        depth: d1, steep: r.range(0.3, 0.4), talus: r.range(10, 18),
      }));
      deeps[0].rag = best.w * 0.22;
    }
  }

  // ----- a blue hole in the platform, nearer home: a dark round shaft with a sand plateau round it -----
  for (let k = 0; k < 600; k++) {
    const a = r() * Math.PI * 2, dist = r.range(230, 480 + k * 3);
    const x = home.x + Math.cos(a) * dist, z = home.z + Math.sin(a) * dist;
    const w = r.range(32, 42);
    if (shelfGap(x, z) < w * 3.2 + 20 || !apart(x, z, w * 3.5) || fromHome(x, z) < 215 + w * 4 || fromHome(x, z) > radius - 300) continue;
    deeps.push(common({ kind: 'hole', name: 'the blue hole', x, z, w, r: w, depth: -r.range(112, 135), steep: 0.1, talus: 6, mound: r.range(8, 14) }));
    deeps[deeps.length - 1].rag = w * 0.12;
    deeps[deeps.length - 1].steps = 2;
    // its plateau: a flat of white sand a dozen metres down, round the hole
    plateaus.push({ kind: 'plateau', x, z, top: -r.range(14, 18), base: w * 4.2, crown: w * 2.6, slope: 0.16, ledge: 3, seed: r.range(0, 99), bound: w * 4.2 * 1.35 });
    break;
  }

  // ----- abyssal basins further out, between the islands: some come right up against an island's reef -----
  for (let k = 0, want = r.int(2, 3); k < 900 && deeps.length < want + 2; k++) {
    const a = r() * Math.PI * 2, dist = r.range(700, radius - 320);
    const x = home.x + Math.cos(a) * dist, z = home.z + Math.sin(a) * dist;
    const w = r.range(170, 300);
    if (shelfGap(x, z) < w + 40 || gap(x, z) < w * 0.6 || !apart(x, z, w) || fromHome(x, z) + w > radius - 80) continue;
    deeps.push(common({ kind: 'basin', name: 'a basin', x, z, w, r: w, depth: -r.range(205, 300), steep: r.range(0.3, 0.5), talus: r.range(12, 24) }));
  }

  // canyons: a few on every trench and basin, cut back into the platform from the rim
  for (const d of deeps) {
    if (d.kind === 'hole') continue;
    const n = d.kind === 'trench' ? r.int(4, 6) : r.int(2, 4);
    for (let i = 0; i < n; i++) {
      let cx, cz, ox, oz;
      if (d.kind === 'trench') {
        const t = r.range(0.1, 0.9), side = r.sign();
        const ax = d.x1 - d.x0, az = d.z1 - d.z0, L = Math.hypot(ax, az);
        ox = (-az / L) * side; oz = (ax / L) * side;
        cx = d.x0 + ax * t + ox * d.w * 0.85; cz = d.z0 + az * t + oz * d.w * 0.85;
      } else {
        const a = r() * Math.PI * 2;
        ox = Math.cos(a); oz = Math.sin(a);
        cx = d.x + ox * d.w * 0.85; cz = d.z + oz * d.w * 0.85;
      }
      const len = r.range(110, 230), bend = r.range(-0.4, 0.4);
      const hx = cx + (ox * Math.cos(bend) - oz * Math.sin(bend)) * len, hz = cz + (ox * Math.sin(bend) + oz * Math.cos(bend)) * len;
      if (gap(hx, hz) < 30) continue;
      d.canyons.push({ x0: cx, z0: cz, x1: hx, z1: hz, w: r.range(14, 26), cut: r.range(22, 48), meander: r.range(6, 18), wiggle: r.range(5, 11), seed: r.range(0, 50) });
    }
    // and from the trench's near end a gully runs back toward home, so the deep begins a short swim from the
    // reef: follow it down and it opens into the trench
    if (d.kind === 'trench') {
      const a = Math.atan2(home.z - d.z0, home.x - d.x0);
      const cx = d.x0 + Math.cos(a) * d.w * 0.3, cz = d.z0 + Math.sin(a) * d.w * 0.3;
      // (as far as 405 m from home, or short of the first reef flat in its way)
      for (let len = fromHome(cx, cz) - 405; len > 30; len -= 15) {
        const hx = cx + Math.cos(a) * len, hz = cz + Math.sin(a) * len;
        if (shelfGap(hx, hz) <= 10) continue;
        d.canyons.push({ x0: cx, z0: cz, x1: hx, z1: hz, w: 22, cut: 52, meander: 9, wiggle: 7, seed: 17 });
        break;
      }
    }
    // how far out from its middle anything of it reaches
    let reach = d.r + d.rag * 1.2 + 40;
    for (const c of d.canyons) reach = Math.max(reach, Math.hypot(c.x1 - d.x, c.z1 - d.z) + c.w + 10);
    d.bound = reach;
  }

  // ----- pinnacles: towers of reef rock out on the platform, one within a long swim of home -----
  for (let k = 0, want = r.int(5, 7); k < 2400 && pinnacles.length < want; k++) {
    // (the first near home if there is room for one; the islands crowd round home in some worlds)
    const first = !pinnacles.length;
    const a = r() * Math.PI * 2, dist = first ? r.range(250, 460 + Math.max(0, k - 300) * 2) : r.range(300, radius - 200);
    const x = home.x + Math.cos(a) * dist, z = home.z + Math.sin(a) * dist;
    const base = r.range(40, 60);
    if (gap(x, z) < base + 40 || [...pinnacles, ...plateaus].some((p) => Math.hypot(p.x - x, p.z - z) < p.base + base + 80)) continue;
    // in the open, or rising out of a basin's floor (a seamount whose top is still a long way down)
    const inDeep = deeps.find((d) => d.kind === 'basin' && Math.hypot(x - d.x, z - d.z) < d.w * 0.45);
    if (!inDeep && !apart(x, z, base)) continue;
    const top = inDeep ? -r.range(70, 110) : -r.range(15, 24);
    const crown = r.range(9, 17), slope = r.range(0.85, 1.45);
    // as wide at the foot as its sides need to come down to the floor round it
    const foot = crown + ((inDeep ? -inDeep.depth : 40) + top) / slope + 10;
    pinnacles.push({ kind: 'pinnacle', x, z, top, base: foot, crown, slope, ledge: 6, seed: r.range(0, 99), bound: foot * 1.35 + 4 });
  }
  return { deeps, pinnacles, plateaus, home, radius };
}
