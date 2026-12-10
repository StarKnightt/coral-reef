// Where every tree stands, island by island: a pure function of the island's own fields (seed, size, kind), so
// each archipelago is different and a given seed always grows the same forest.
//
//   jungle    a coastal belt (palms leaning over the sand, a hedge of sea lettuce, screw pines, sea hibiscus,
//             almond, ironwood stands, mangroves on part of the shore), behind it a tall closed canopy over the
//             hills with emergent giants and banyans, an understorey of tree ferns, bananas, bamboo and
//             saplings, thinning along the footpaths and glades
//   cay       the coastal belt and a small wood of palms, almond, breadfruit, hibiscus and screw pine
//   sandbank  a few palms, or nothing
//   home      a Maldivian island: palms, the hedge, a low wood with palms standing through it
import { rng, fbm2, smooth } from '../core/noise.js';
import { coastline, beachWidth, placeAt, biomeAt, groundAt, heightAt } from './isle-shape.js';

const TAU = Math.PI * 2;
const SUN = { x: 0.44, y: 0.87, z: 0.2 }; // must agree with core/config.js SUN_DIR (normalised below)
{
  const l = Math.hypot(SUN.x, SUN.y, SUN.z);
  SUN.x /= l; SUN.y /= l; SUN.z /= l;
}
export const SUN_RUN = [SUN.x / SUN.y, SUN.z / SUN.y];

/** Which layer a species grows in: trees of one layer keep their distance, other layers crowd in under them. */
const LAYER = {
  giant: 0, banyan: 0, canopy: 0, breadfruit: 0, almond: 0, casuarina: 0, mangrove: 0,
  coconut: 1, areca: 1, fanpalm: 1, hibiscus: 1, pisonia: 1, heliotrope: 1, pandanus: 1, snag: 1, bamboo: 1,
  banana: 2, papaya: 2, treefern: 2, scaevola: 2,
};

class Spacing {
  constructor(cell = 4) { this.cell = cell; this.map = new Map(); }
  key(i, j) { return i * 100003 + j; }
  /** Nothing of the same layer within max(r, theirs); nothing at all within their trunk. */
  ok(x, z, r, layer, trunk = 0.4) {
    const c = this.cell;
    const ci = Math.floor(x / c), cj = Math.floor(z / c);
    const reach = Math.ceil((Math.max(r, 7) + 1) / c);
    for (let i = ci - reach; i <= ci + reach; i++) {
      for (let j = cj - reach; j <= cj + reach; j++) {
        const list = this.map.get(this.key(i, j));
        if (!list) continue;
        for (const p of list) {
          const d = Math.hypot(p.x - x, p.z - z);
          if (d < p.trunk + trunk + 0.3) return false;
          const need = p.layer === layer ? Math.max(r, p.r) : layer < p.layer ? p.trunk + r * 0.3 : Math.max(r, p.r) * 0.3;
          if (d < need) return false;
        }
      }
    }
    return true;
  }
  add(x, z, r, layer, trunk = 0.4) {
    const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    let list = this.map.get(k);
    if (!list) this.map.set(k, (list = []));
    list.push({ x, z, r, layer, trunk });
  }
}

/** Picks from weights { name: w } with rng r. */
function pick(r, weights) {
  let total = 0;
  for (const k in weights) total += Math.max(0, weights[k]);
  let at = r() * total;
  for (const k in weights) { at -= Math.max(0, weights[k]); if (at <= 0) return k; }
  return Object.keys(weights)[0];
}

/**
 * Plants one island. shapes: [{ species, variant, meta }], index: species -> [shape index].
 * Returns { items: Float32Array (8 per tree: x, y, z, yaw, sx, sy, exposure, seed), shape: Uint16Array,
 *           count, trunks: Float32Array (x, z, r), casters, crowns: Float32Array (x, y, z, R, Ry, k) }.
 */
export function plantIsland(isle, shapes, index) {
  const r = rng(7919 + (isle.seed ?? 0) * 131 + (isle.id ?? 0) * 17);
  const seed = isle.seed ?? 0;
  const kind = isle.kind;
  const items = [];
  const spacing = new Spacing(4);
  const hill = Math.max(2, isle.hill ?? 2);

  const put = (species, x, z, { variant = null, scale = 1, sy = 1, yaw = r() * TAU, y = null, sink = 0.12, space = null, exposure = 1 } = {}) => {
    const list = index[species];
    if (!list) return false;
    const si = variant !== null ? list[Math.min(list.length - 1, variant)] : list[Math.floor(r() * list.length)];
    const meta = shapes[si].meta;
    const layer = LAYER[species];
    const reach = (space ?? meta.reach * 0.8) * scale;
    const trunk = Math.min(1.5, (meta.trunks[0]?.[2] ?? 0.3) * scale);
    if (!spacing.ok(x, z, reach, layer, trunk)) return false;
    const gy = y ?? groundAt(x, z, isle).y;
    if (isle.high) {
      // a mountain: nothing roots on a rock face, and the forest thins and shrinks toward the tops
      const gx = heightAt(x + 1.6, z, isle) - gy, gz = heightAt(x, z + 1.6, isle) - gy;
      if (gx * gx + gz * gz > 1.35) return false;
      const up = gy / hill;
      if (up > 0.45 && r() < (up - 0.45) * 1.5) return false;
      scale *= 1 - 0.4 * Math.min(1, Math.max(0, up));
    }
    spacing.add(x, z, reach, layer, trunk);
    items.push({ si, x, y: gy - sink * scale, z, yaw, sx: scale, sy: scale * sy, exposure, seed: r(), species });
    return true;
  };

  // ---- the coastal belt, walking round the shore
  const lineR = (a) => Math.max(8, coastline(a, isle) - beachWidth(a, isle));
  const walk = (step, fn) => {
    let a = r() * 0.3;
    const end = a + TAU;
    while (a < end) {
      fn(a);
      a += step() / lineR(a);
    }
  };
  const sandbank = kind === 'sandbank';
  const empty = sandbank && r() < 0.3;
  // a stretch of shore taken by mangroves on some islands
  const mangroveFrom = r() * TAU, mangroveSpan = kind === 'jungle' ? (r() < 0.75 ? r.range(0.5, 1.2) : 0) : kind === 'cay' ? (r() < 0.35 ? r.range(0.4, 0.8) : 0) : 0;
  const inMangroves = (a) => {
    const d = ((a - mangroveFrom) % TAU + TAU) % TAU;
    return d < mangroveSpan;
  };
  // where ironwood grows in stands along the shore
  const ironwood = (x, z) => fbm2(x * 0.013 + seed * 0.7, z * 0.013 - 4) > (kind === 'jungle' ? 0.12 : 0.18);

  if (!empty) {
    if (sandbank) {
      // a few palms on the crown of the bank, a bush or two
      const n = 1 + Math.floor(r() * 6);
      for (let i = 0; i < n * 4 && items.length < n; i++) {
        const a = r() * TAU;
        const at = placeAt(a, beachWidth(a, isle) * r.range(0.75, 1.3), isle);
        put('coconut', at.x, at.z, { variant: Math.floor(r() * 6), scale: r.range(0.75, 1.05), y: at.y, yaw: -a + r.range(-0.8, 0.8) + Math.PI * (r() < 0.5 ? 1 : 0) });
      }
      for (let i = 0; i < 3; i++) {
        if (r() < 0.5) continue;
        const a = r() * TAU;
        const at = placeAt(a, beachWidth(a, isle) * r.range(0.9, 1.5), isle);
        put('scaevola', at.x, at.z, { scale: r.range(0.7, 1.1), y: at.y });
      }
    } else {
      const palmStep = kind === 'jungle' ? [5, 11] : [3.4, 7.5];
      walk(() => r.range(...palmStep), (a) => {
        if (inMangroves(a)) return;
        if (r() < 0.15) return;
        const w = beachWidth(a, isle);
        const at = placeAt(a, w + r.range(-3.5, 2.2), isle);
        // leaning out over the sand toward the light
        put('coconut', at.x, at.z, { variant: Math.floor(r() * 3), scale: r.range(0.85, 1.15), sy: r.range(0.9, 1.12), y: at.y, yaw: -a + r.range(-0.6, 0.6), space: 2.2, sink: 0.15 });
      });
      // mangroves: in the shallows and on the lower beach
      if (mangroveSpan > 0) {
        walk(() => r.range(2.2, 3.6), (a) => {
          if (!inMangroves(a)) return;
          for (let row = 0; row < 3; row++) {
            const w = beachWidth(a, isle);
            const at = placeAt(a, r.range(-4, 1) + row * w * 0.3, isle);
            put('mangrove', at.x, at.z, { scale: r.range(0.75, 1.15), y: Math.max(at.y, -0.6), sink: 0.2, space: 2.4 });
          }
        });
      }
      // the hedge at the top of the beach
      walk(() => r.range(1.8, 2.8), (a) => {
        if (inMangroves(a) || r() < 0.18) return;
        const w = beachWidth(a, isle);
        for (const row of [0, 1]) {
          if (row === 1 && r() < 0.4) continue;
          const at = placeAt(a, w + (row ? r.range(1.5, 4) : r.range(-1.6, 0.8)), isle);
          put('scaevola', at.x, at.z, { scale: row ? r.range(1.0, 1.4) : r.range(0.7, 1.15), sy: r.range(0.75, 1.15), y: at.y, space: 1.3 });
        }
      });
      walk(() => r.range(7, 14), (a) => {
        if (inMangroves(a)) return;
        const at = placeAt(a, beachWidth(a, isle) + r.range(-0.5, 4.5), isle);
        put(r() < 0.6 ? 'heliotrope' : 'pandanus', at.x, at.z, { scale: r.range(0.85, 1.25), y: at.y });
      });
      walk(() => r.range(8, 15), (a) => {
        const at = placeAt(a, beachWidth(a, isle) + r.range(1, 9), isle);
        const sp = ironwood(at.x, at.z) ? 'casuarina' : pick(r, { pandanus: 1, hibiscus: 1.2, almond: 0.9 });
        put(sp, at.x, at.z, { scale: sp === 'casuarina' ? r.range(0.75, 1.05) : r.range(0.8, 1.15), y: at.y });
      });
    }
  }

  // ---- the interior
  const bound = isle.r * (1 + (isle.ragged ?? 0.42));
  const field = (cell, fn) => {
    // a jittered grid over the island, each cell visited once
    const n = Math.ceil((bound * 2) / cell);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const x = isle.x - bound + (i + r()) * cell, z = isle.z - bound + (j + r()) * cell;
        const dx = x - isle.x, dz = z - isle.z;
        if (dx * dx + dz * dz > bound * bound) continue;
        fn(x, z);
      }
    }
  };
  const elevation = (y) => Math.min(1, Math.max(0, (y - 1.4) / hill));

  if (!empty && !sandbank) {
    const jungle = kind === 'jungle';
    // emergent giants and banyans first: nothing else gets to stand where they stand
    if (jungle || kind === 'cay' || kind === 'home') {
      const cell = jungle ? 30 : 60;
      field(cell, (x, z) => {
        const b = biomeAt(x, z, isle);
        if (b.inland < (jungle ? 22 : 12) || b.open > 0.12) return;
        if (!jungle && r() < 0.55) return;
        const sp = jungle ? (r() < 0.62 ? 'giant' : 'banyan') : 'banyan';
        put(sp, x, z, { scale: r.range(0.8, 1.15), y: b.y, sink: 0.3, space: sp === 'giant' ? 9 : 11 });
      });
    }
    // the canopy
    const cell = jungle ? 6.2 : 6.8;
    field(cell, (x, z) => {
      const b = biomeAt(x, z, isle);
      if (b.inland < 3 || b.open > 0.42) return;
      const e = elevation(b.y);
      const coast = smooth(0, jungle ? 45 : 25, b.inland);
      const patch = fbm2(x * 0.02 + seed, z * 0.02 + 11);
      let w;
      if (jungle) {
        w = {
          canopy: 6 * coast, breadfruit: 1.2 * (1 - e) * (1 - coast * 0.5), almond: 1.5 * (1 - coast),
          casuarina: (e > 0.55 && patch > 0.1 ? 3 : 0.15) + (ironwood(x, z) ? 2 * (1 - coast) : 0),
          coconut: 0.9 * (1 - coast) + 0.25, fanpalm: 0.8 * smooth(0.35, 0.8, e), areca: 0.8 * (1 - e) * coast,
          hibiscus: 0.8 * (1 - coast), pandanus: 0.5 * (1 - coast) + 0.3 * smooth(0.6, 1, e),
          snag: 0.2, bamboo: patch > 0.2 ? 1.4 : 0.05,
        };
      } else {
        w = {
          coconut: 3.2, almond: 1.4, breadfruit: 1.1, hibiscus: 1.3, pandanus: 0.8, heliotrope: 0.3 * (1 - coast), pisonia: 1.6 * coast,
          canopy: 1.3 * coast, casuarina: ironwood(x, z) ? 2.5 : 0.1, fanpalm: 0.25, papaya: 0.2, snag: 0.08, areca: 0.3,
        };
      }
      // a footpath's edge: smaller things that like the light
      if (b.open > 0.2) w = { hibiscus: 1, banana: 1.5, papaya: 0.8, bamboo: w.bamboo ?? 0, coconut: (w.coconut ?? 0) * 0.5, pandanus: 0.5 };
      const sp = pick(r, w);
      // stunted on the hilltops and toward the shore, tallest in the sheltered middle
      const grow = (0.72 + 0.38 * coast) * (1 - 0.28 * smooth(0.55, 1, e)) * r.range(0.82, 1.12);
      let variant = null, scale = grow;
      if (sp === 'coconut') { variant = 3 + Math.floor(r() * 3); scale = r.range(0.85, 1.1); }
      if (sp === 'canopy' && !jungle) { variant = r() < 0.6 ? 3 : 1; scale *= 0.72; }
      if (sp === 'casuarina' || sp === 'fanpalm' || sp === 'areca' || sp === 'bamboo' || sp === 'pandanus') scale = r.range(0.8, 1.12);
      const yaw = sp === 'coconut' ? -Math.atan2(z - isle.z, x - isle.x) + r.range(-2.5, 2.5) : r() * TAU;
      put(sp, x, z, { variant, scale, y: b.y, yaw, sink: 0.2, exposure: 0.9 });
    });
    // the understorey
    if (jungle || kind === 'home' || kind === 'cay') {
      field(jungle ? 3.8 : 6.0, (x, z) => {
        const b = biomeAt(x, z, isle);
        if (b.inland < 4) return;
        if (b.open > 0.75) return;
        const e = elevation(b.y);
        const edge = smooth(0.1, 0.35, b.open) * smooth(0.8, 0.5, b.open);
        const hollow = fbm2(x * 0.05 - seed, z * 0.05 + 3);
        const w = jungle ? {
          treefern: 1.2 * (0.4 + e) * (1 - edge * 0.7) + (hollow > 0.1 ? 1 : 0),
          banana: 2.2 * edge + 0.2, papaya: 0.6 * edge, sapling: 1.6 * (1 - edge), areca: 0.6 * (1 - e),
          pisonia: 1.6 * (1 - edge * 0.5),
          bamboo: fbm2(x * 0.02 + seed, z * 0.02 + 11) > 0.25 ? 1.2 : 0, snag: 0.08,
        } : { banana: 0.6 * edge + 0.1, papaya: 0.5 * edge + 0.1, sapling: 0.4, pisonia: 1.0, scaevola: 0.25, hibiscus: 0.3 };
        if (!jungle && r() < 0.5) return;
        const sp = pick(r, w);
        if (sp === 'sapling') {
          // a young canopy tree, waiting for a gap
          put('canopy', x, z, { variant: 3, scale: r.range(0.3, 0.5), y: b.y, space: 2.2, exposure: 0.7 });
          return;
        }
        put(sp, x, z, { scale: r.range(0.78, 1.18), y: b.y, sink: 0.1, exposure: 0.75 });
      });
    }
  }

  // ---- exposure: crowns under taller crowns get less light (used where there is no canopy map)
  const grid = new Map();
  const gk = (x, z) => Math.floor(x / 8) * 100003 + Math.floor(z / 8);
  const crownsOf = (it) => {
    const meta = shapes[it.si].meta;
    const c = Math.cos(it.yaw), s = Math.sin(it.yaw);
    return meta.crowns.map((cr) => {
      const x = cr.c[0] * it.sx, z = cr.c[2] * it.sx;
      return { x: it.x + x * c + z * s, y: it.y + cr.c[1] * it.sy, z: it.z + z * c - x * s, R: cr.r * it.sx, Ry: cr.ry * it.sy, k: cr.k };
    });
  };
  const all = [];
  for (const it of items) {
    it.crowns = crownsOf(it);
    for (const cr of it.crowns) {
      all.push(cr);
      const key = gk(cr.x, cr.z);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(cr);
    }
  }
  for (const it of items) {
    const top = it.crowns[0];
    if (!top) continue;
    let occ = 0;
    const ci = Math.floor(top.x / 8), cj = Math.floor(top.z / 8);
    for (let i = ci - 2; i <= ci + 2; i++) for (let j = cj - 2; j <= cj + 2; j++) {
      for (const o of grid.get(i * 100003 + j) ?? []) {
        if (o === top || o.y < top.y + 1) continue;
        const d = Math.hypot(o.x - top.x, o.z - top.z);
        if (d < o.R) occ += o.k * 0.35 * (1 - d / o.R) * smooth(1, 8, o.y - top.y);
      }
    }
    it.exposure *= Math.max(0.45, 1 - occ);
  }

  // ---- what the rest of the world needs
  const n = items.length;
  const data = new Float32Array(n * 8);
  const shape = new Uint16Array(n);
  const trunks = [];
  const crowns = new Float32Array(all.length * 6);
  const casters = { discs: [], lines: [] };
  all.forEach((c, i) => crowns.set([c.x, c.y, c.z, c.R, c.Ry, c.k], i * 6));
  items.forEach((it, i) => {
    data.set([it.x, it.y, it.z, it.yaw, it.sx, it.sy, it.exposure, it.seed], i * 8);
    shape[i] = it.si;
    const meta = shapes[it.si].meta;
    const c = Math.cos(it.yaw), s = Math.sin(it.yaw);
    const toWorld = (x, y, z) => [it.x + (x * c + z * s) * it.sx, it.y + y * it.sy, it.z + (z * c - x * s) * it.sx];
    for (const [tx, tz, tr] of meta.trunks) {
      const p = toWorld(tx, 0, tz);
      trunks.push(p[0], p[2], tr * it.sx);
    }
    // shade on the ground, where the sun throws it from the crown's height above the tree's foot
    const proj = (p) => [p[0] - SUN_RUN[0] * (p[1] - it.y), p[2] - SUN_RUN[1] * (p[1] - it.y)];
    if (meta.palm) {
      for (const L of meta.lines) {
        const a = proj(toWorld(L[0], L[1], L[2])), b = proj(toWorld(L[3], L[4], L[5]));
        casters.lines.push([a[0], a[1], b[0], b[1], L[6] * it.sx, L[7]]);
      }
    } else if (meta.lines.length) {
      for (const L of meta.lines) {
        const a = proj(toWorld(L[0], L[1], L[2])), b = proj(toWorld(L[3], L[4], L[5]));
        casters.lines.push([a[0], a[1], b[0], b[1], L[6] * it.sx, L[7]]);
      }
    }
    if (!meta.palm && !meta.shrub) {
      for (const cr of it.crowns) {
        const p = proj([cr.x, cr.y, cr.z]);
        casters.discs.push([p[0], p[1], cr.R * 0.95, Math.min(0.88, cr.k)]);
      }
    } else if (meta.shrub && it.crowns[0]) {
      const cr = it.crowns[0];
      const p = proj([cr.x, cr.y, cr.z]);
      casters.discs.push([p[0], p[1], cr.R * 0.8, 0.5]);
    }
  });
  return { isle, count: n, data, shape, trunks: new Float32Array(trunks), casters, crowns, species: items.map((it) => it.species) };
}
