// Geometry for trees, in plain arrays with no three.js, so it can be built in a worker and sent as typed arrays.
// Vectors are [x, y, z] arrays. Every vertex carries what the tree material (trees-material.js) reads:
//   position, normal          lighting normal: real for wood, bent out of the crown for leaves
//   uv                        atlas uv for leaves; (around, along) in bark tiles for wood
//   aColor  unorm8 x4         sqrt of the linear albedo, kind / 255 (see KIND)
//   aShade  unorm8 x4         sway (how far the wind moves it), flutter, sun exposure, sky exposure
//   aCard   float x4          camera-facing cards: corner offset across and up (m), normal bend per metre;
//                             wood: the branch's axis (for the bark's relief) and bark kind detail in w

export const KIND = {
  LEAF: 0, // a fixed card or strip cut out of the atlas, lit through from behind
  FACING: 1, // a leaf card that turns to face the eye (middle and far detail)
  CORE: 2, // a solid leafy mass inside a distant crown
  BARK: 3, // fissured bark
  PALM: 4, // a coconut trunk: leaf scars every few centimetres, grey and weathered
  RINGED: 5, // smooth with ring scars (areca, papaya, fan palm)
  BAMBOO: 6, // glossy culm with nodes
  FIBRE: 7, // tree fern trunk, palm boot: matted fibre
  PLAIN: 8, // fruit, nuts, flowers
  SMOOTH: 9, // smooth pale bark (fig, banyan roots, dead wood)
};

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const adds = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Rotates v about a unit axis by angle a (Rodrigues). */
export function rot(v, axis, a) {
  const c = Math.cos(a), s = Math.sin(a), d = dot(axis, v) * (1 - c);
  const x = cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * d, v[1] * c + x[1] * s + axis[1] * d, v[2] * c + x[2] * s + axis[2] * d];
}
/** Any unit vector square to unit v. */
export function perp(v) {
  const a = Math.abs(v[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  return norm(cross(v, a));
}
export const UP = [0, 1, 0];
export const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** One bark tile is this many metres around and along a trunk. */
const BARK_TILE = 0.55, BARK_TILE_ALONG = 1.1;

// Icosahedron (detail 0) and its once-subdivided version, as unit vectors and triangles.
const ICO = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const sub1 = () => {
    const vv = v.slice(), ff = [], mid = new Map();
    const m = (a, b) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (!mid.has(k)) { mid.set(k, vv.length); vv.push(norm(lerp(vv[a], vv[b], 0.5))); }
      return mid.get(k);
    };
    for (const [a, b, c] of f) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); ff.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
    return { v: vv, f: ff };
  };
  return [{ v, f }, sub1()];
})();

export class Geo {
  constructor() {
    this.pos = []; this.nrm = []; this.uv = []; this.col = []; this.shade = []; this.cd = []; this.idx = [];
    this.pad = 0; // how far camera-facing cards reach past their centres
  }

  get count() { return this.pos.length / 3; }

  vertex(p, n, u, v, col, kind, sh, card = null) {
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.col.push(col[0], col[1], col[2], kind);
    this.shade.push(sh[0], sh[1], sh[2], sh[3]);
    if (card) this.cd.push(card[0], card[1], card[2], card[3] ?? 0); else this.cd.push(0, 0, 0, 0);
    return this.count - 1;
  }

  /**
   * A tube along points. radius(t, i) in metres; shade(t) => [sway, flutter, sun, sky]; flare(t, a) optionally
   * scales the radius around the tube (buttresses, fluting). Bark uv tiles a whole number of times around.
   */
  tube(points, radius, sides, col, kind, shade, { flare = null, cap = false, around = null, uvOffset = 0 } = {}) {
    const n = points.length;
    if (n < 2) return;
    let S = null;
    const rings = [];
    let along = uvOffset;
    const r0 = radius(0, 0);
    const tiles = around ?? Math.max(1, Math.round((2 * Math.PI * r0) / BARK_TILE));
    for (let i = 0; i < n; i++) {
      if (i > 0) along += dist(points[i], points[i - 1]);
      const T = norm(sub(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)]));
      if (!S) S = perp(T);
      S = sub(S, mul(T, dot(S, T)));
      if (len(S) < 1e-4) S = perp(T);
      S = norm(S);
      const U = cross(T, S);
      const t = i / (n - 1);
      const r = radius(t, i);
      const sh = shade(t);
      const ring = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const c = Math.cos(a), s = Math.sin(a);
        const nrm = [S[0] * c + U[0] * s, S[1] * c + U[1] * s, S[2] * c + U[2] * s];
        const f = flare ? flare(t, a) : 1;
        const p = adds(points[i], nrm, r * f);
        ring.push(this.vertex(p, nrm, (k / sides) * tiles, along / BARK_TILE_ALONG, col, kind, sh, [T[0], T[1], T[2], 0]));
      }
      rings.push(ring);
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const a = rings[i][k], b = rings[i][k + 1], c = rings[i + 1][k], d = rings[i + 1][k + 1];
        this.idx.push(a, c, b, b, c, d);
      }
    }
    if (cap) {
      const T = norm(sub(points[n - 1], points[n - 2]));
      const tip = this.vertex(adds(points[n - 1], T, radius(1, n - 1) * 0.6), T, 0, along / BARK_TILE_ALONG, col, kind, shade(1), [T[0], T[1], T[2], 0]);
      for (let k = 0; k < sides; k++) this.idx.push(rings[n - 1][k], rings[n - 1][k + 1], tip);
    }
  }

  /**
   * A fixed leaf card: a quad centred on c spanning U (texture across) and V (texture up, from the twig's base
   * at the bottom edge). `fold` lifts the middle along V so the card is a shallow V, not flat.
   * normals: one per corner [bl, br, tr, tl] or one for all.
   */
  card(c, U, V, w, h, region, col, normals, sh, fold = 0, kind = 0) {
    const [u0, v0, du, dv] = region;
    const hw = w / 2, hh = h / 2;
    const N = Array.isArray(normals[0]) ? normals : [normals, normals, normals, normals];
    const n0 = norm(cross(U, V));
    const base = this.count;
    // where the card shrinks to when it fades out: the twig it grows from
    const anchor = adds(c, V, -hh);
    // three columns (left, middle, right) so the card can fold along its middle
    const cols = [-1, 0, 1];
    for (const y of [-1, 1]) {
      for (const x of cols) {
        const p = adds(adds(c, U, x * hw), V, y * hh);
        const q = x === 0 ? adds(p, n0, fold * w * 0.5) : p;
        const nn = x === 0 ? norm(add(N[y < 0 ? 0 : 3], N[y < 0 ? 1 : 2])) : N[y < 0 ? (x < 0 ? 0 : 1) : (x < 0 ? 3 : 2)];
        this.vertex(q, nn, u0 + ((x + 1) / 2) * du, v0 + ((1 - y) / 2) * dv, col, kind, Array.isArray(sh[0]) ? sh[y < 0 ? 0 : 1] : sh, sub(q, anchor));
      }
    }
    // rows: 0..2 bottom (v = bottom of region is the twig's base), 3..5 top
    this.idx.push(base, base + 1, base + 4, base, base + 4, base + 3, base + 1, base + 2, base + 5, base + 1, base + 5, base + 4);
  }

  /** A leaf card facing the eye. bend = how far the normal tips across the card. */
  facing(c, n, size, region, roll, col, sh, bend = 0.7, aspect = 1, kind = 1) {
    const [u0, v0, du, dv] = region;
    const co = Math.cos(roll), s = Math.sin(roll), hx = size / 2, hy = (size * aspect) / 2;
    const base = this.count;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const ox = x * hx * co - y * hy * s, oy = x * hx * s + y * hy * co;
      this.vertex(c, n, u0 + ((x + 1) / 2) * du, v0 + ((1 - y) / 2) * dv, col, kind, sh, [ox, oy, bend / size, 0]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.pad = Math.max(this.pad, Math.max(hx, hy) * 1.42);
  }

  /** A quad strip between two rows of points, uvs per point: [u, v]. shades per point. */
  strip(inner, outer, uvIn, uvOut, normals, col, shades, kind = 0, anchor = 'mid') {
    const base = this.count;
    const n = inner.length;
    const leafy = kind <= KIND.CORE;
    for (let i = 0; i < n; i++) {
      const sh = shades[i];
      // leaves shrink onto their midline (or their inner edge: a frond's leaflets onto the midrib) when fading out
      const a = anchor === 'inner' ? inner[i] : lerp(inner[i], outer[i], 0.5);
      this.vertex(inner[i], normals[i], uvIn[i][0], uvIn[i][1], col, kind, [sh[0] * 0.9, sh[1] * 0.7, sh[2], sh[3]], leafy ? sub(inner[i], a) : null);
      this.vertex(outer[i], normals[i], uvOut[i][0], uvOut[i][1], col, kind, sh, leafy ? sub(outer[i], a) : null);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      this.idx.push(a, c, b, b, c, d);
    }
  }

  /** A solid lump (fruit, nuts, crown cores): an icosahedron scaled to radii, shaded darker underneath. */
  lump(c, radii, col, kind, sh, detail = 0, { region = null, normalFrom = null, under = 0.5 } = {}) {
    const { v, f } = ICO[detail];
    const base = this.count;
    for (const d of v) {
      const p = [c[0] + d[0] * radii[0], c[1] + d[1] * radii[1], c[2] + d[2] * radii[2]];
      const n = normalFrom ? norm(sub(p, normalFrom)) : norm([d[0] / radii[0], d[1] / radii[1], d[2] / radii[2]]);
      const down = Math.max(0, -d[1]);
      const s2 = [sh[0], sh[1], sh[2] * (1 - down * under), sh[3] * (1 - down * under)];
      const anchorOff = kind === KIND.CORE ? sub(p, c) : null;
      if (region) this.vertex(p, n, region[0] + region[2] * (0.25 + 0.25 * (d[0] + 1)), region[1] + region[3] * (0.25 + 0.25 * (d[2] + 1)), col, kind, s2, anchorOff);
      else this.vertex(p, n, 0, 0, col, kind, s2, anchorOff);
    }
    for (const [a, b, cc] of f) this.idx.push(base + a, base + b, base + cc);
  }

  /** Typed arrays, ready to post from a worker. */
  build() {
    const n = this.count;
    const position = new Float32Array(this.pos);
    const normal = new Float32Array(this.nrm);
    const uv = new Float32Array(this.uv);
    const color = new Uint8Array(n * 4), shade = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) color[i * 4 + k] = Math.round(Math.sqrt(Math.min(1, Math.max(0, this.col[i * 4 + k]))) * 255);
      color[i * 4 + 3] = this.col[i * 4 + 3];
      for (let k = 0; k < 4; k++) shade[i * 4 + k] = Math.round(clamp01(this.shade[i * 4 + k]) * 255);
    }
    const card = new Float32Array(this.cd);
    const index = n > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx);
    // bounds of the shape, cards and wind included
    let r2 = 0, top = 0;
    for (let i = 0; i < n; i++) {
      const x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2];
      r2 = Math.max(r2, x * x + z * z);
      top = Math.max(top, y);
    }
    return { position, normal, uv, color, shade, card, index, radius: Math.sqrt(r2) + this.pad, top: top + this.pad, triangles: this.idx.length / 3 };
  }
}

/** Linear colour from '#rrggbb' (sRGB). */
export function lin(hex) {
  const v = parseInt(hex.slice(1), 16);
  const f = (c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return [f((v >> 16) & 255), f((v >> 8) & 255), f(v & 255)];
}

export const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const scalec = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
