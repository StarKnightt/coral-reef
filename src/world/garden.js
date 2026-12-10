// The reef on a pinnacle's crown. A tower of rock out in open water is where a reef is richest: the crown is
// the reef's own rock and coral edge to edge, colonies of a kind in patches together (stands.js), massive heads,
// tables and branching thickets on the top, fans and sponges down the upper flanks where the current runs past,
// thinning out as the sides fall away into the blue. Nothing on the deep pinnacles, whose tops are below where
// reef-building coral can live.
//
// It is planted here and drawn with the island reefs' own corals and materials (life/outer-reef.js), so it looks
// like the same world and needs no new shaders. The planting is packed as outer-plan.js packs a reef cell's, one
// pseudo-cell per CELL square, for outer-reef.js to cull and draw near to far.
import * as THREE from 'three/webgpu';
import { rng, smooth } from '../core/noise.js';
import { floorAt } from './archipelago.js';
import { standBoost } from './stands.js';
import { KINDS, CELL } from '../life/outer-plan.js';
import { Kit } from './wreck-kit.js';

const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _yaw = new THREE.Quaternion();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _n = new THREE.Vector3(), _up = new THREE.Vector3(), _c = new THREE.Color();
const palettes = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.colors.map((c) => new THREE.Color(c))]));

// what grows on the top, and down the flanks (relative weights, before the stands)
const TOP = { boulder: 1.1, brain: 0.8, table: 0.9, staghorn: 0.9, leather: 0.5, digitate: 0.7, cauliflower: 0.6, fan: 0.15, tubes: 0.25 };
const FLANK = { boulder: 0.6, brain: 0.3, table: 0.25, staghorn: 0.2, leather: 0.4, digitate: 0.3, cauliflower: 0.3, fan: 1.3, tubes: 1.0 };
const NAMES = Object.keys(TOP);

/** The crown's reef, as pseudo-cells for outer-reef.js; and, in a kit with no geometry, the big rocks to swim round. */
export function* garden(f) {
  const kit = new Kit();
  if (f.top < -40) { kit.cells = []; return [kit]; }
  const r = rng(f.id * 4111 + 9);
  const R = Math.min(22, f.r * 0.55);
  const cells = new Map();
  const cellOf = (x, z) => {
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL), key = `${ci},${cj}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = { ci, cj, lo: Infinity, hi: -Infinity, items: {} }));
    return c;
  };
  const put = (kind, x, z, scale, { sink = 0.07, squash = r.range(0.85, 1.15), lift = 0 } = {}) => {
    const K = KINDS[kind], y = floorAt(x, z) + lift;
    // the floor's slope under it, for how it leans
    _n.set(floorAt(x - 0.5, z) - floorAt(x + 0.5, z), 1, floorAt(x, z - 0.5) - floorAt(x, z + 0.5)).normalize();
    _up.copy(UP).lerp(_n, K.tilt).normalize();
    _q.setFromUnitVectors(UP, _up).multiply(_yaw.setFromAxisAngle(UP, r() * Math.PI * 2));
    _m.compose(_p.set(x, y - sink * scale, z), _q, _s.set(scale, scale * squash, scale));
    const c = cellOf(x, z), list = (c.items[kind] ??= []);
    const pal = palettes[kind];
    _c.copy(pal[Math.floor(r() * pal.length)]).offsetHSL(r.range(-0.018, 0.018), r.range(-0.08, 0.08), r.range(-0.05, 0.05));
    list.push(..._m.elements, _c.r, _c.g, _c.b, r() * Math.PI * 2, x, y + K.reach * scale * 0.35, z, K.reach * scale);
    c.lo = Math.min(c.lo, y); c.hi = Math.max(c.hi, y + K.reach * scale);
    return y;
  };
  // the reef's rock first, a framework of knobbly mounds over the whole crown; then the colonies on it
  let n = 0;
  const step = 1.15;
  for (let gz = -R; gz <= R; gz += step) {
    for (let gx = -R; gx <= R; gx += step) {
      const x = f.x + gx + r.range(-0.5, 0.5), z = f.z + gz + r.range(-0.5, 0.5);
      const d = Math.hypot(x - f.x, z - f.z), y = floorAt(x, z), down = f.top - y;
      // thinner toward the edge of the crown and down the sides
      const cover = smooth(R, R * 0.5, d) * smooth(17, 6, down);
      if (cover <= 0.02) continue;
      n++;
      // a lumpy floor of dead coral rock under everything, bigger where the cover is thickest
      if (r() < 0.6 * cover + 0.12) {
        const s = r.range(0.9, 1.6) * (0.7 + cover * 0.6);
        put('rock', x, z, s, { sink: 0.12, squash: r.range(0.6, 0.95) });
        if (s > 1.4) kit.ball(x, y + 0.2, z, s * 0.6);
      }
      if (r() > cover * 0.95) continue;
      // which: stands of one kind together; the top favours heads and tables, the flanks fans and sponges
      const flank = smooth(2.5, 9, down);
      let total = 0;
      const w = NAMES.map((k) => { const v = standBoost(k, x, z, f.id) * (TOP[k] * (1 - flank) + FLANK[k] * flank); total += v; return v; });
      let pick = r() * total, kind = NAMES[0];
      for (let i = 0; i < NAMES.length; i++) if ((pick -= w[i]) <= 0) { kind = NAMES[i]; break; }
      const big = kind === 'table' || kind === 'boulder' || kind === 'staghorn';
      put(kind, x + r.range(-0.2, 0.2), z + r.range(-0.2, 0.2), (big ? r.range(0.7, 1.5) : r.range(0.6, 1.2)) * (1 - flank * 0.25), { lift: 0.15 });
      // small things between: crusts, rubble, an urchin now and then
      if (r() < 0.5) put(r() < 0.6 ? 'crust' : 'rubble', x + r.range(-0.5, 0.5), z + r.range(-0.5, 0.5), r.range(0.7, 1.3));
      if (r() < 0.06) put('urchin', x + r.range(-0.5, 0.5), z + r.range(-0.5, 0.5), r.range(0.8, 1.2));
      if (n % 16 === 0) yield;
    }
  }
  // packed as outer-plan.js packs a cell
  kit.cells = [...cells.values()].map((c) => ({ ci: c.ci, cj: c.cj, lo: c.lo, hi: c.hi, barren: false, kinds: Object.fromEntries(Object.entries(c.items).map(([k, v]) => [k, new Float32Array(v)])) }));
  return [kit];
}
