// The building blocks of the jungle's plants (jungle-species.js), ported from the owner's Isla Tormenta
// (veg/geometry.js): bark tubes, arching fronds, leafy twigs folded into a diamond, hanging lianas, rosettes.
// Every plant is one mesh using the one atlas (jungle-atlas.js). Per vertex:
//   position, normal, uv
//   aCol  = (r, g, b, 0)               a tint on the atlas texel, with the plant's own shade (crown depth) in it
//   aWind = (bend, flutter, thru, 0)   metres it sways at full wind, leaf flutter, how much light shines through
//   aLeaf = (across, along, age, kind + seed)  where on its leaf (-1..1 margin to margin, 0..1 foot to tip), how
//                                      old the leaf is (0 fresh .. 1 dying), what it is (LEAF below) and a seed
// No three.js here: it runs in a worker.
import { REG, uvIn, BLADE_FOOT, mulberry32 } from './jungle-atlas.js';
export { REG };

export class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new V3(this.x, this.y, this.z); }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  divideScalar(s) { return this.multiplyScalar(1 / s); }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  length() { return Math.hypot(this.x, this.y, this.z); }
  normalize() { const l = this.length() || 1; return this.divideScalar(l); }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  lerp(v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; }
  crossVectors(a, b) {
    const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
    return this.set(x, y, z);
  }
  /** Rotation about a unit axis (Rodrigues). */
  applyAxisAngle(k, a) {
    const c = Math.cos(a), s = Math.sin(a), d = this.dot(k) * (1 - c);
    const x = this.x * c + (k.y * this.z - k.z * this.y) * s + k.x * d;
    const y = this.y * c + (k.z * this.x - k.x * this.z) * s + k.y * d;
    const z = this.z * c + (k.x * this.y - k.y * this.x) * s + k.z * d;
    return this.set(x, y, z);
  }
}
const UP = new V3(0, 1, 0);
const tmpA = new V3(), tmpB = new V3(), tmpC = new V3();

/** What a vertex is part of (aLeaf.w's whole part): the material lights each its own way (jungle-material.js). */
export const LEAF = { wood: 0, card: 1, single: 2, frond: 3, leaflet: 4, strip: 5 };
const NO_LEAF = [0, 0, 0, 0];
/** aLeaf.w for a kind and a seed 0..1. */
export const leafW = (kind, seed) => kind + 0.02 + (seed - Math.floor(seed)) * 0.96;
/** A seed from numbers that differ between leaves (no generator to hand). */
export const seedOf = (a, b = 0, c = 0) => { const v = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return v - Math.floor(v); };

export class GB {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.w = []; this.l = []; this.i = []; }
  v(x, y, z, nx, ny, nz, uv, r, g, b, bend, flut, thru = 0, leaf = NO_LEAF) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(uv[0], uv[1]); this.c.push(r, g, b, 0); this.w.push(bend, flut, thru, 0);
    this.l.push(leaf[0], leaf[1], leaf[2], leaf[3]);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  get tris() { return this.i.length / 3; }
  /** Plain arrays, ready to post from a worker: { position, normal, uv, col, wind, index, bounds }. */
  build() {
    const nv = this.p.length / 3;
    const position = new Float32Array(this.p);
    let y0 = Infinity, y1 = -Infinity, r = 0;
    for (let k = 0; k < nv; k++) {
      const x = position[k * 3], y = position[k * 3 + 1], z = position[k * 3 + 2];
      y0 = Math.min(y0, y); y1 = Math.max(y1, y); r = Math.max(r, Math.hypot(x, z));
    }
    // aWind.w: how high up the plant a vertex is, 0 at its foot, 1 at its top (light when there are no shadows)
    const wind = new Float32Array(this.w);
    for (let k = 0; k < nv; k++) wind[k * 4 + 3] = Math.max(0, Math.min(1, position[k * 3 + 1] / Math.max(0.5, y1)));
    return {
      position, normal: new Float32Array(this.n), uv: new Float32Array(this.uv), col: new Float32Array(this.c), wind, leaf: new Float32Array(this.l),
      index: nv < 65536 ? new Uint16Array(this.i) : new Uint32Array(this.i),
      bounds: { y0, y1, r }, tris: this.i.length / 3,
    };
  }
}

/** The bark photo is dark: lift it to a grey-brown (Isla's). */
export const BARK = [1.45, 1.4, 1.3];

export function randDir(rnd, out = new V3()) {
  const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(a), u, s * Math.sin(a));
}

/**
 * Tube along path points [{x,y,z,r,bend}] with `sides` faces; the texture region tiles every `tile` metres
 * (rings are doubled where a tile restarts, so the atlas region never wraps). opts: ao(p, ny) and moss (tops),
 * mossSide(p, nx, nz), around (how many times the region wraps round), capEnd.
 */
export function tube(gb, path, sides, region, tile, color = [1, 1, 1], opts = {}) {
  const around = opts.around ?? 1;
  // opts.foot: { n, amp, h, phase }: the foot of a trunk swelling out in lobes toward its roots, fading by h metres up
  const foot = opts.foot;
  const ringVerts = (pt, tan, v) => {
    const ref = Math.abs(tan.y) < 0.9 ? UP : tmpC.set(1, 0, 0);
    const nA = new V3().crossVectors(tan, ref).normalize();
    const nB = new V3().crossVectors(tan, nA).normalize();
    const idx = [];
    for (let j = 0; j <= sides; j++) {
      const a = j / sides * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const nx = nA.x * ca + nB.x * sa, ny = nA.y * ca + nB.y * sa, nz = nA.z * ca + nB.z * sa;
      const ao = opts.ao ? opts.ao(pt, ny) : 1;
      const moss = Math.min(1, (opts.moss && ny > 0.2 ? opts.moss * ny : 0) + (opts.mossSide ? opts.mossSide(pt, nx, nz) : 0));
      const u = (j / sides) * around;
      let r = pt.r, mx = nx, my = ny, mz = nz;
      if (foot) {
        const lobe = Math.pow(Math.max(0, Math.cos(foot.n * (a + foot.phase))), 2.2);
        const swell = foot.amp * (0.35 + lobe) * Math.exp(-Math.max(0, pt.y) / foot.h);
        r *= 1 + swell;
        // the swelling foot faces up a little
        const l = Math.hypot(nx, ny + pt.r * swell / foot.h, nz);
        mx = nx / l; my = (ny + pt.r * swell / foot.h) / l; mz = nz / l;
      }
      idx.push(gb.v(pt.x + nx * r, pt.y + ny * r, pt.z + nz * r, mx, my, mz, uvIn(region, u - Math.floor(u - 1e-6), v),
        color[0] * ao * (1 - moss * 0.3), color[1] * ao * (1 + moss * 1.0), color[2] * ao * (1 - moss * 0.8), pt.bend || 0, 0, 0));
    }
    return idx;
  };
  let acc = 0;
  for (let s = 0; s < path.length - 1; s++) {
    const a = path[s], b = path[s + 1];
    const tan = tmpA.set(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = tan.length(); tan.divideScalar(len);
    let v0 = acc / tile, v1 = (acc + len) / tile;
    if (Math.floor(v0) !== Math.floor(v1 - 1e-6)) { v0 = 0; v1 = len / tile; acc = 0; } else { v0 -= Math.floor(v0); v1 = v0 + len / tile; }
    acc += len;
    const t2 = tan.clone();
    const r0 = ringVerts(a, t2, 1 - v0), r1 = ringVerts(b, t2, 1 - Math.min(1, v1));
    for (let j = 0; j < sides; j++) gb.quad(r0[j], r0[j + 1], r1[j + 1], r1[j]);
  }
  if (opts.capEnd) {
    const b = path[path.length - 1], a = path[path.length - 2];
    const tan = tmpA.set(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
    const c = gb.v(b.x, b.y, b.z, tan.x, tan.y, tan.z, uvIn(region, 0.5, 0.5), 0.75, 0.62, 0.45, b.bend || 0, 0);
    const ring = ringVerts(b, tan.clone(), 0.5);
    for (let j = 0; j < sides; j++) gb.tri(c, ring[j], ring[j + 1]);
  }
}

/**
 * A frond or a long leaf: base at `o`, heading yaw, starting pitch (rad, + = up), arching by `droop` rad over
 * its length. Texture: the region's bottom (v=1) at the base, top (v=0) at the tip, u 0..1 across. Returns the tip.
 * The blade is a surface over (across, along): its midrib follows the arch, and across it the blade folds down
 * by `fold` x half width (a ∧; with 5 columns a curved one, cupped like a real leaf). opt:
 *   flat (2 columns), cols (3 or 5), taper, twist, bend0/bendL (sway), flut, color, thru, ao0, nUp (how far the
 *   normals lean to the sky: soft for a crown's fronds, little for a big leaf seen close)
 *   wave, waves: a wavy margin (share of half width, waves along the leaf)
 *   tears, sag, slant: the blade split along its veins into `tears` strips a side, each sagging by up to `sag`
 *     x half width at the margin; the strips run toward the tip by `slant` (share of the length at the margin),
 *     as the veins of a banana do
 *   kind, age, seed (aLeaf)
 */
export function frond(gb, o, yaw, pitch, len, halfW, segs, droop, region, opt = {}) {
  const fold = opt.fold ?? 0.3, bend0 = opt.bend0 ?? 0, bendL = opt.bendL ?? 0.6, flut = opt.flut ?? 0.06;
  const col = opt.color || [1, 1, 1], twist = opt.twist || 0, thru = opt.thru ?? 0.8, ao0 = opt.ao0 ?? 0.75;
  const nUp = opt.nUp ?? 0.45, kind = opt.kind ?? LEAF.frond, age = opt.age ?? 0;
  const seed = opt.seed ?? seedOf(o.x + yaw, o.z + pitch, len);
  const lw = leafW(kind, seed);
  const S = opt.flat ? [-1, 1] : (opt.cols ?? 3) >= 5 ? [-1, -0.5, 0, 0.5, 1] : [-1, 0, 1];
  const dirH = new V3(Math.sin(yaw), 0, Math.cos(yaw));
  const side = new V3(Math.cos(yaw), 0, -Math.sin(yaw));
  // the midrib, finely: position, direction along, across and up at every step
  const N = 48, spine = [];
  {
    const p = new V3(o.x, o.y, o.z);
    for (let k = 0; k <= N; k++) {
      const t = k / N, ang = pitch - droop * Math.pow(t, 1.4);
      const along = new V3(dirH.x * Math.cos(ang), Math.sin(ang), dirH.z * Math.cos(ang));
      const tw = twist * t;
      const across = side.clone().multiplyScalar(Math.cos(tw)).addScaledVector(UP, Math.sin(tw));
      const up = new V3().crossVectors(across, along).normalize();
      if (up.y < 0) up.negate();
      spine.push({ p: p.clone(), along, across, up });
      p.addScaledVector(along, len / N);
    }
  }
  const frame = (t) => {
    const f = Math.min(N - 1e-6, Math.max(0, t * N)), k = Math.floor(f), u = f - k, A = spine[k], B = spine[k + 1];
    return { p: A.p.clone().lerp(B.p, u), across: A.across.clone().lerp(B.across, u), up: A.up.clone().lerp(B.up, u) };
  };
  const wave = opt.wave ?? 0, waves = opt.waves ?? 9, slant = opt.slant ?? 0, sagMax = opt.sag ?? 0;
  const curve = S.length >= 5 ? 1.6 : 1;
  // a point of the blade: across s (-1..1), along t, and how far its strip sags
  const at = (s, t, sag) => {
    const te = Math.min(1, t + slant * Math.abs(s) * (1 - t));
    const F = frame(te);
    const hw = halfW * (opt.taper ? (1 - te * opt.taper) : 1);
    const a = Math.abs(s);
    let h = -fold * hw * Math.pow(a, curve);
    if (wave) h += wave * hw * Math.max(0, a - 0.6) / 0.4 * Math.sin(te * waves * Math.PI * 2 + seed * 40 + (s > 0 ? 1.3 : 0));
    if (sag) h -= sag * hw * Math.pow(Math.max(0, a - 0.3) / 0.7, 1.4);
    return { p: F.p.addScaledVector(F.across, hw * s).addScaledVector(F.up, h), te, up: F.up };
  };
  const vert = (s, t, sag) => {
    const P = at(s, t, sag), e = 0.02;
    // the true normal of the blade here (from its neighbours), leaning toward the sky by nUp
    const ds = at(Math.min(1, s + e), t, sag).p.sub(at(Math.max(-1, s - e), t, sag).p);
    const dt = at(s, Math.min(1, t + e), sag).p.sub(at(s, Math.max(0, t - e), sag).p);
    const n = new V3().crossVectors(ds, dt).normalize();
    if (n.dot(P.up) < 0) n.negate();
    n.multiplyScalar(1 - nUp).addScaledVector(UP, nUp).normalize();
    const ao = ao0 + (1 - ao0) * Math.min(1, P.te * 1.6);
    const b = bend0 + bendL * Math.pow(P.te, 1.3), f = flut * P.te * (0.5 + 0.5 * Math.abs(s)) * (1 + (sag ? 0.8 : 0));
    const u = opt.mirror ? 0.5 - 0.5 * s : 0.5 + 0.5 * s;
    return gb.v(P.p.x, P.p.y, P.p.z, n.x, n.y, n.z, uvIn(region, u, 1 - P.te), col[0] * ao, col[1] * ao, col[2] * ao, b, f, thru, [s, P.te, age, lw]);
  };
  // the rows where a side is torn (none at the foot or the tip), and each strip's sag
  const tears = opt.tears ?? 0, rnd = mulberry32(Math.floor(seed * 1e6));
  const splits = [[], []];
  if (tears && !opt.flat) for (const q of [0, 1]) {
    const rows = new Set();
    for (let k = 0; k < tears; k++) rows.add(1 + Math.floor(rnd() * (segs - 2)));
    splits[q] = [...rows].sort((x, y) => x - y);
  }
  const mid = S.indexOf(0);
  // the midrib (or the middle of a flat card) is shared; each side's strips are their own
  const centre = [];
  if (mid >= 0) for (let r = 0; r <= segs; r++) centre.push(vert(0, r / segs, 0));
  for (const q of [0, 1]) {
    const cols = q ? S.filter((v) => v > 0) : S.filter((v) => v < 0).reverse(); // from the middle out
    if (mid < 0 && q === 1) break;
    const cut = splits[q];
    let r0 = 0;
    for (let j = 0; j <= cut.length; j++) {
      const r1 = j < cut.length ? cut[j] : segs;
      const sag = cut.length ? sagMax * (0.25 + 0.75 * rnd()) : 0;
      const grid = [];
      for (let r = r0; r <= r1; r++) {
        const row = mid >= 0 ? [centre[r]] : [];
        const list = mid >= 0 ? cols : S;
        for (const sv of list) row.push(vert(sv, r / segs, sag));
        grid.push(row);
      }
      for (let r = 0; r < grid.length - 1; r++) {
        for (let c = 0; c < grid[r].length - 1; c++) {
          const a0 = grid[r][c], a1 = grid[r][c + 1], b0 = grid[r + 1][c], b1 = grid[r + 1][c + 1];
          if (q) gb.quad(a0, a1, b1, b0); else gb.quad(a0, b0, b1, a1);
        }
      }
      r0 = r1;
    }
  }
  return spine[N].p.clone();
}

/**
 * A pinnate frond made of real leaflets (a palm's, seen close): the rachis arches from `o` as frond()'s midrib
 * does, and `pairs` pairs of leaflets stand along it, each a narrow blade folded on its own midrib (a ∨),
 * angled toward the tip, hanging below the rachis (the frond a ∧ seen end on) and drooping at its own tip,
 * longest a third of the way out. Further off the same frond is painted on a card (frond()), shaped to agree.
 * opt: pairs, leafLen, leafW (half width), hang, angle (to the rachis at the foot, rad), segs, color (the painted
 *   leaflets' mean colour), age, seed, bend0/bendL, flut, ao0, twist, rachis (its colour and thickness: rachisR),
 *   gaps (share of leaflets missing)
 */
export function leaflets(gb, o, yaw, pitch, len, droop, opt) {
  const segs = opt.segs ?? 3, pairs = opt.pairs ?? 30, bend0 = opt.bend0 ?? 0, bendL = opt.bendL ?? 0.6, flut = opt.flut ?? 0.1;
  const col = opt.color ?? [0.1, 0.2, 0.03], ao0 = opt.ao0 ?? 0.6, hang = opt.hang ?? 0.5, age = opt.age ?? 0;
  const rnd = mulberry32(Math.floor((opt.seed ?? seedOf(o.x + yaw, o.z, len)) * 1e6) + 7);
  const dirH = new V3(Math.sin(yaw), 0, Math.cos(yaw)), side0 = new V3(Math.cos(yaw), 0, -Math.sin(yaw));
  const N = 32, spine = [];
  {
    const p = new V3(o.x, o.y, o.z);
    for (let k = 0; k <= N; k++) {
      const t = k / N, ang = pitch - droop * Math.pow(t, 1.4);
      const along = new V3(dirH.x * Math.cos(ang), Math.sin(ang), dirH.z * Math.cos(ang));
      const tw = (opt.twist ?? 0) * t;
      const across = side0.clone().multiplyScalar(Math.cos(tw)).addScaledVector(UP, Math.sin(tw));
      const up = new V3().crossVectors(across, along).normalize();
      if (up.y < 0) up.negate();
      spine.push({ p: p.clone(), along, across, up, t });
      p.addScaledVector(along, len / N);
    }
  }
  const blank = uvIn(REG.blank, 0.5, 0.5), rc = opt.rachis ?? [0.42, 0.44, 0.2];
  // the rachis: a thin three-sided stem
  tube(gb, spine.filter((q, k) => k % 4 === 0).map((q) => ({ x: q.p.x, y: q.p.y, z: q.p.z, r: (opt.rachisR ?? 0.026) * (1 - 0.8 * q.t) + (opt.rachisR ?? 0.026) * 0.12, bend: bend0 + bendL * Math.pow(q.t, 1.3) })), 3, REG.blank, 100, rc);
  const frame = (t) => spine[Math.min(N, Math.round(t * N))];
  for (let k = 0; k < pairs; k++) {
    const t = 0.05 + 0.93 * (k + 0.5) / pairs, F = frame(t);
    for (const sd of [-1, 1]) {
      if (rnd() < (opt.gaps ?? 0.04)) continue;
      const L = (opt.leafLen ?? 0.8) * Math.pow(Math.sin(Math.PI * (0.08 + 0.86 * t)), 0.6) * (1 - 0.3 * t) * (0.88 + 0.24 * rnd());
      const hw = (opt.leafW ?? 0.022) * (0.85 + 0.3 * rnd()) * (1 - 0.35 * t);
      const fwd = (opt.angle ?? 0.85) + 0.15 * t + (rnd() - 0.5) * 0.15, down = hang * (0.8 + 0.4 * rnd());
      const dir = F.along.clone().multiplyScalar(Math.cos(fwd)).addScaledVector(F.across, sd * Math.sin(fwd));
      dir.multiplyScalar(Math.cos(down)).addScaledVector(F.up, -Math.sin(down)).normalize();
      const w = new V3().crossVectors(dir, F.up).normalize();
      const n = new V3().crossVectors(w, dir).normalize();
      if (n.y < 0) n.negate();
      const lw = leafW(LEAF.leaflet, rnd()), shade = 0.86 + 0.28 * rnd(), droopL = 0.35 + 0.3 * rnd() + 0.3 * t;
      const tipAge = rnd() < 0.15 ? Math.min(1, age + 0.5) : age;
      const rows = [];
      for (let r = 0; r <= segs; r++) {
        const u = r / segs;
        // along the leaflet, sagging toward its tip
        const P = F.p.clone().addScaledVector(dir, L * u).addScaledVector(n, -L * droopL * u * u * 0.5);
        const d = dir.clone().addScaledVector(n, -droopL * u).normalize();
        const nn = new V3().crossVectors(w, d).normalize();
        if (nn.y < 0 && n.y >= 0) nn.negate();
        const h = hw * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.88)), 0.55) * (r === segs ? 0.12 : 1);
        const ao = (ao0 + (1 - ao0) * Math.min(1, t * 1.4)) * (0.9 + 0.1 * u) * shade;
        const b = bend0 + bendL * Math.pow(t, 1.3) + 0.08 * u, f = flut * t * (0.4 + 0.6 * u);
        const row = [];
        for (const c of [-1, 1]) {
          // folded on its midrib (a ∨): too narrow to fold in geometry, so the normals lean out from it
          const nv = nn.clone().addScaledVector(w, -c * 0.45).addScaledVector(UP, 0.25).normalize();
          const p = P.clone().addScaledVector(w, c * h);
          row.push(gb.v(p.x, p.y, p.z, nv.x, nv.y, nv.z, blank, col[0] * ao, col[1] * ao, col[2] * ao, b, f, 0.75, [c, u, tipAge, lw]));
        }
        rows.push(row);
      }
      for (let r = 0; r < segs; r++) gb.quad(rows[r][0], rows[r][1], rows[r + 1][1], rows[r + 1][0]);
    }
  }
  return spine[N].p.clone();
}

/**
 * A leafy twig: a card folded down its middle into a shallow ∧, drawn as a diamond (4 vertices, 2 triangles)
 * to match the painted twig. base: where it joins its branch; dir: along the twig; roll: turn about the twig
 * (the leaf side kept facing up); len: base to tip (the diamond is opt.wid × len wide). The tip sags by
 * opt.droop × len. Normals lean on the clump's sphere (opt.sph) so a crown shades as one rounded mass.
 */
export function spray(gb, base, dir, roll, len, region, opt = {}) {
  const ref = Math.abs(dir.y) > 0.92 ? new V3(1, 0, 0) : UP;
  const s0 = new V3().crossVectors(dir, ref).normalize(), n0 = new V3().crossVectors(s0, dir).normalize();
  const side = s0.clone().multiplyScalar(Math.cos(roll)).addScaledVector(n0, Math.sin(roll));
  const nrm = n0.clone().multiplyScalar(Math.cos(roll)).addScaledVector(s0, -Math.sin(roll));
  if (nrm.y < 0) { nrm.negate(); side.negate(); }
  const w = len * (opt.wid ?? 0.5), fold = opt.fold ?? 0.25, col = opt.color || [1, 1, 1], thru = opt.thru ?? 1;
  const tip = base.clone().addScaledVector(dir, len); tip.y -= len * (opt.droop ?? 0.1);
  const mid = base.clone().lerp(tip, 0.5).addScaledVector(nrm, -fold * w * 0.5);
  const pts = [[base, 0.5, 1, 0.15], [mid.clone().addScaledVector(side, -w / 2), 0, 0.5, 0.75], [tip, 0.5, 0, 1], [mid.clone().addScaledVector(side, w / 2), 1, 0.5, 0.75]];
  const lw = leafW(opt.kind ?? LEAF.card, opt.seed ?? seedOf(base.x + roll, base.y, base.z + len)), age = opt.age ?? 0;
  const ids = pts.map(([p, u, v, f]) => {
    if (opt.flip) u = 1 - u;
    const nn = tmpB.copy(nrm);
    if (opt.sph) nn.multiplyScalar(0.45).add(tmpA.copy(p).sub(opt.sph).normalize().multiplyScalar(0.55)).addScaledVector(UP, 0.15).normalize();
    const ao = opt.ao ? opt.ao(p) : 1;
    return gb.v(p.x, p.y, p.z, nn.x, nn.y, nn.z, uvIn(region, u, v), col[0] * ao, col[1] * ao, col[2] * ao, opt.bend ? opt.bend(p) : 0, (opt.flut ?? 0.06) * f, thru, [u * 2 - 1, 1 - v, age, lw]);
  });
  gb.tri(ids[0], ids[1], ids[2]); gb.tri(ids[0], ids[2], ids[3]);
}

/** A strip of grass blades rising from `o` (see Isla's bladeStrip). */
export function bladeStrip(gb, o, yaw, pitch, len, w, segs, droop, region, opt = {}) {
  const dirH = new V3(Math.sin(yaw), 0, Math.cos(yaw)), side0 = new V3(Math.cos(yaw), 0, -Math.sin(yaw));
  const col = opt.color || [1, 1, 1], ao0 = opt.ao0 ?? 0.62, twist = opt.twist || 0, H = opt.H || 0.6, bend = opt.bend ?? 0.14;
  const p = o.clone(), rows = [], lw = leafW(LEAF.strip, seedOf(o.x + yaw, o.z, len));
  for (let s = 0; s <= segs; s++) {
    const t = s / segs, ang = pitch - droop * Math.pow(t, 1.5);
    const along = new V3(dirH.x * Math.cos(ang), Math.sin(ang), dirH.z * Math.cos(ang));
    const across = side0.clone().applyAxisAngle(along, twist * t);
    const n = new V3().crossVectors(across, along);
    if (n.y < 0) n.negate();
    n.multiplyScalar(0.4).add(UP).normalize();
    const k = BLADE_FOOT + (1 - BLADE_FOOT) * t, hw = w * 0.5 * k, ao = ao0 + (1 - ao0) * Math.pow(t, 0.7);
    const hy = Math.max(0, p.y) / H, b = bend * hy * hy, f = 0.02 * t + 0.001;
    rows.push([-1, 1].map(sd => gb.v(p.x + across.x * hw * sd, p.y + across.y * hw * sd, p.z + across.z * hw * sd, n.x, n.y, n.z,
      uvIn(region, 0.5 + 0.5 * k * sd, 1 - t), col[0] * ao, col[1] * ao, col[2] * ao, b, f, 0.6, [sd, t, 0, lw])));
    p.addScaledVector(along, len / segs);
  }
  for (let s = 0; s < segs; s++) gb.quad(rows[s][0], rows[s][1], rows[s + 1][1], rows[s + 1][0]);
}

/** A thin stalk from a to b: two crossed ribbons r wide, coloured col (a solid texel of the banana leaf). */
export function stalk(gb, a, b, r, col, bendA = 0, bendB = 0.15) {
  const d = b.clone().sub(a).normalize(), ref = Math.abs(d.y) > 0.95 ? new V3(1, 0, 0) : UP;
  const s1 = new V3().crossVectors(d, ref).normalize(), s2 = new V3().crossVectors(d, s1).normalize();
  for (const s of [s1, s2]) {
    const n = new V3().crossVectors(s, d).normalize().addScaledVector(UP, 0.5).normalize();
    const uv = uvIn(REG.banana, 0.5, 0.95);
    const ids = [[a, -1, bendA], [a, 1, bendA], [b, 1, bendB], [b, -1, bendB]].map(([p, sd, bb]) =>
      gb.v(p.x + s.x * r * sd, p.y + s.y * r * sd, p.z + s.z * r * sd, n.x, n.y, n.z, uv, col[0], col[1], col[2], bb, 0, 0.3));
    gb.quad(ids[0], ids[1], ids[2], ids[3]);
  }
}

/** An epiphyte rosette at o: stiff strap leaves arching out and up from a cup (bromeliad, bird's-nest fern). */
export function rosette(gb, rnd, o, len, bend, n = 9) {
  for (let k = 0; k < n; k++) {
    const yaw = k * 2.39996 + rnd() * 0.4, p = 0.3 + 0.7 * rnd();
    const dir = new V3(Math.sin(yaw) * Math.cos(p), Math.sin(p), Math.cos(yaw) * Math.cos(p));
    spray(gb, o, dir, (rnd() - 0.5) * 0.4, len * (0.75 + 0.35 * rnd()), REG.leafB,
      { wid: 0.42, fold: 0.3, droop: 0.3, flut: 0.03, color: [1.05, 1.1, 0.9], bend: () => bend + 0.05, kind: LEAF.single, age: rnd() < 0.3 ? 0.5 + 0.4 * rnd() : 0.1 * rnd(), seed: rnd() });
  }
}

/**
 * A hanging liana: crossed strips from `top` down `len` metres, the vine texture tiling down them every TILE m.
 * strips: 2 (near) or 1 (far).
 */
export function vine(gb, top, rnd, len, strips = 2, sway = 0.3) {
  const TILE = 5.6, STEP = TILE / 4, w = 0.32 + rnd() * 0.12, vw = leafW(LEAF.strip, rnd());
  len = Math.max(1.5, len);
  for (let q = 0; q < strips; q++) {
    const a = rnd() * 3.14 + q * 1.57, dx = Math.cos(a) * w, dz = Math.sin(a) * w;
    const drift = (rnd() - 0.5) * 0.08;
    for (let d = 0; d < len - 1e-3; d += STEP) {
      const d1 = Math.min(len, d + STEP), tile = Math.floor(d / TILE + 1e-6) * TILE;
      const row = (dd, v) => {
        const y = top.y - dd, s = sway + Math.min(1.2, dd * 0.11), ox = drift * dd;
        return [gb.v(top.x - dx + ox, y, top.z - dz, dz, 0.3, -dx, uvIn(REG.vine, 0, v), 0.85, 0.85, 0.85, s, 0.05, 0.5, [-1, v, 0, vw]),
          gb.v(top.x + dx + ox, y, top.z + dz, dz, 0.3, -dx, uvIn(REG.vine, 1, v), 0.85, 0.85, 0.85, s, 0.05, 0.5, [1, v, 0, vw])];
      };
      const r0 = row(d, (d - tile) / TILE), r1 = row(d1, Math.min(1, (d1 - tile) / TILE));
      gb.quad(r0[0], r0[1], r1[1], r1[0]);
    }
  }
}

/** A small rounded lump (fruit, nut, knot): an octahedron with round normals, coloured col, on a solid texel. */
export function lump(gb, c, r, col, bend, region = REG.palmTrunk, ry = r) {
  const pts = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, -1, 0]];
  const ids = pts.map(([x, y, z]) => gb.v(c.x + x * r, c.y + y * ry, c.z + z * r, x, y, z, uvIn(region, 0.5, 0.5), col[0], col[1], col[2], bend, 0, 0));
  const f = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]];
  for (const [a1, b1, c1] of f) gb.tri(ids[a1], ids[c1], ids[b1]);
}

/** A flat card facing `normal`, centred on c (flowers): right and up span it. */
export function card(gb, c, right, up, normal, region, col, bend, flut = 0.03) {
  const ids = [[-1, -1, 0, 1], [1, -1, 1, 1], [1, 1, 1, 0], [-1, 1, 0, 0]].map(([a, b, u, v]) =>
    gb.v(c.x + right.x * a + up.x * b, c.y + right.y * a + up.y * b, c.z + right.z * a + up.z * b, normal.x, normal.y, normal.z, uvIn(region, u, v), col[0], col[1], col[2], bend, flut, 0.6, [a, v, 0, leafW(LEAF.card, 0.5)]));
  gb.quad(ids[0], ids[1], ids[2], ids[3]);
}

/**
 * A crown clump of leafy twigs (Isla's hardwood clumps): n twigs over the outer shell of an ellipsoid at c
 * (radius r, flattened by `flat`), pointing outward and up; fewer underneath so from below there are gaps.
 * opt: regions [a, b], len, ao(p), bend(p), color(k) -> [r,g,b], branchlets (count), under (share kept below).
 */
export function clump(gb, rnd, c, r, n, opt) {
  const flat = opt.flat ?? 0.66, regions = opt.regions, under = opt.under ?? 0.5;
  if (opt.branchlets) {
    for (let b = opt.branchlets; b > 0; b--) {
      const d = randDir(rnd); d.y = d.y * 0.5 + 0.25; d.normalize();
      const start = c.clone().add(new V3(-d.x * 0.3, -0.4 * r / 3, -d.z * 0.3));
      const end = c.clone().add(new V3(d.x * r * 0.8, d.y * r * flat * 0.8, d.z * r * 0.8));
      tube(gb, [{ x: start.x, y: start.y, z: start.z, r: opt.twigR ?? 0.07, bend: opt.bend(start) * 0.6 }, { x: end.x, y: end.y, z: end.z, r: 0.025, bend: opt.bend(end) }], 3, REG.bark, 3, opt.barkCol ?? BARK);
    }
  }
  for (let k = 0; k < n; k++) {
    const d = randDir(rnd);
    if (d.y < -0.3 && rnd() < under) d.y = -d.y;
    const rho = 0.62 + 0.38 * Math.sqrt(rnd());
    const s = c.clone().add(new V3(d.x * r * rho, d.y * r * flat * rho, d.z * r * rho));
    const len = opt.len[0] + rnd() * (opt.len[1] - opt.len[0]);
    const tw = new V3(d.x, d.y / flat, d.z).normalize().add(randDir(rnd, tmpC).multiplyScalar(0.55)).add(new V3(0, opt.lift ?? 0.3, 0)).normalize();
    const base = s.addScaledVector(tw, -len * 0.45);
    spray(gb, base, tw, rnd() * 6.28, len, regions[k % regions.length], {
      sph: c, ao: opt.ao, bend: opt.bend, flut: opt.flut ?? 0.08, droop: (opt.droop ?? 0.06) + rnd() * 0.12, flip: rnd() < 0.5,
      color: opt.color ? opt.color(k, rnd) : undefined, wid: opt.wid, fold: opt.fold,
    });
  }
}
