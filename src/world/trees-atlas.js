// The leaf atlas and the bark tile, painted in code. Pure JavaScript with no three.js, so it can run in a worker:
// paintLeafAtlas() returns the mip chain as RGBA bytes, paintBark() one tileable bark texture.
//
// Atlas channels: r = value (light and dark across a leaf: midrib, veins, the half folded from the light),
// g = yellowing (dry, old or sunlit leaves), b = red (sea almond turning, flowers), a = coverage.
// Every region keeps its share of opaque texels at every mip level (alpha is rescaled per level), so crowns do
// not thin out with distance under alpha to coverage.
import { rng } from '../core/noise.js';

export const ATLAS_SIZE = 2048;

/** Regions in pixels [x, y, w, h]; uv = (x + u * w) / ATLAS_SIZE, v the same way (v = 0 is the first row). */
export const ATLAS_PX = {
  frond: [0, 0, 2048, 256], // a palm frond's leaflets, one side: midrib along v = 0, tip at u = 1
  dead: [0, 256, 1024, 128], // the same, dry and torn
  banana: [1024, 256, 1024, 128], // half a banana blade: midrib along v = 0, torn along the veins
  strap: [0, 384, 1024, 64], // a screw pine leaf along u
  vine: [1024, 384, 1024, 64], // a hanging stem with small leaves along u
  fern: [0, 448, 1024, 192], // one side of a tree fern frond: rachis along v = 0
  fan: [1024, 448, 1024, 192], // a fan palm leaf in polar form: u across the fan, v out from the hastula
  heart: [0, 640, 512, 512], // sea hibiscus: heart leaves on a twig, a few flowers
  broad: [512, 640, 512, 512], // sea almond: a rosette of big leaves, some turning red
  small: [1024, 640, 512, 512], // fig and banyan: many small leaves
  medium: [1536, 640, 512, 512], // a spray of alternate leaves (most canopy trees)
  needles: [0, 1152, 512, 512], // ironwood: drooping jointed twigs
  bamboo: [512, 1152, 512, 512], // a fan of narrow bamboo leaves
  papaya: [1024, 1152, 512, 512], // one palmate papaya leaf, stalk at the bottom
  breadfruit: [1536, 1152, 512, 512], // one deeply lobed breadfruit leaf, stalk at the bottom
  rosette: [0, 1664, 384, 384], // sea lettuce rosettes
  mangrove: [384, 1664, 384, 384], // thick paired leaves at a twig end
  clump: [768, 1664, 384, 384], // a dense round mass of leaves (distant crowns)
  silver: [1152, 1664, 384, 384], // beach heliotrope: silvery rosettes
  fiddle: [1536, 1664, 512, 384], // bird's nest fern / young fern crozier strap
};

export const ATLAS_REGION = Object.fromEntries(Object.entries(ATLAS_PX).map(([k, [x, y, w, h]]) => [k, [x / ATLAS_SIZE, y / ATLAS_SIZE, w / ATLAS_SIZE, h / ATLAS_SIZE]]));

// ---------------------------------------------------------------------------------------------------------
// Leaf outlines: half-width as a fraction of `wid` at t = 0 (base) .. 1 (tip).
const SHAPES = {
  lance: (t) => Math.pow(Math.sin(Math.PI * t), 0.8),
  spoon: (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.7),
  strap: (t) => Math.min(1, t * 8) * Math.pow(1 - t, 0.55),
  leaflet: (t) => Math.min(1, t * 14 + 0.25) * Math.pow(1 - t, 0.8),
  ellipse: (t) => Math.sqrt(Math.max(0, 1 - (2 * t - 1) * (2 * t - 1))) * (1 - 0.25 * t),
  heart: (t) => (t < 0.3 ? 0.62 + 0.38 * Math.sin((t / 0.3) * Math.PI / 2) : Math.pow(Math.max(0, 1 - Math.pow((t - 0.3) / 0.7, 1.6)), 0.62)) * Math.min(1, 0.45 + t * 5),
  obovate: (t) => Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 1.9))), 0.45) * Math.min(1, 0.12 + t * 3),
  needle: () => 1,
};

const LUT = 128;
const LUT_W = new Float32Array(LUT + 2), LUT_B = new Float32Array(LUT + 2);

class Painter {
  constructor(size) {
    this.size = size;
    const n = size * size;
    this.val = new Float32Array(n);
    this.hue = new Float32Array(n);
    this.red = new Float32Array(n);
    this.alpha = new Float32Array(n);
  }

  /** Blends one texel over what is there. */
  put(k, cov, v, h, rd) {
    const a = this.alpha[k];
    const out = cov + a * (1 - cov);
    const keep = a * (1 - cov);
    this.val[k] = (v * cov + this.val[k] * keep) / out;
    this.hue[k] = (h * cov + this.hue[k] * keep) / out;
    this.red[k] = (rd * cov + this.red[k] * keep) / out;
    this.alpha[k] = out;
  }

  /**
   * Calls fn(px, py, u, v) for every texel whose centre is in the rectangle u in [u0, u1] along `ang` from (x, y)
   * and v in [v0, v1] across it, clipped to `clip` [x, y, w, h]. Visits only texels near the rectangle.
   */
  span(x, y, ang, u0, u1, v0, v1, clip, fn) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const cx0 = clip[0], cx1 = clip[0] + clip[2] - 1, cy0 = clip[1], cy1 = clip[1] + clip[3] - 1;
    // the rectangle's corners give the rows to visit
    let ymin = Infinity, ymax = -Infinity;
    for (const [u, v] of [[u0, v0], [u1, v0], [u0, v1], [u1, v1]]) {
      const py = y + u * s + v * c;
      if (py < ymin) ymin = py;
      if (py > ymax) ymax = py;
    }
    const r0 = Math.max(cy0, Math.floor(ymin - 1)), r1 = Math.min(cy1, Math.ceil(ymax + 1));
    for (let py = r0; py <= r1; py++) {
      const dy = py + 0.5 - y;
      // u = dx c + dy s in [u0, u1];  v = -dx s + dy c in [v0, v1]
      let lo = -Infinity, hi = Infinity;
      if (Math.abs(c) > 1e-6) {
        const a = (u0 - dy * s) / c, b = (u1 - dy * s) / c;
        lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
      } else if (dy * s < u0 - 1 || dy * s > u1 + 1) continue;
      if (Math.abs(s) > 1e-6) {
        const a = (dy * c - v1) / s, b = (dy * c - v0) / s;
        lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
      } else if (dy * c < v0 - 1 || dy * c > v1 + 1) continue;
      const p0 = Math.max(cx0, Math.floor(x + lo - 1)), p1 = Math.min(cx1, Math.ceil(x + hi + 1));
      for (let px = p0; px <= p1; px++) {
        const dx = px + 0.5 - x;
        fn(px, py, dx * c + dy * s, -dx * s + dy * c);
      }
    }
  }

  /**
   * One leaf from (x, y) along `ang`, `len` long, `wid` half-width at its widest.
   * o: { val, hue, red, shape, bend, veins (count), tear (0..1), clip, rib }
   */
  leaf(x, y, ang, len, wid, o) {
    const shape = typeof o.shape === 'function' ? o.shape : SHAPES[o.shape ?? 'lance'];
    const val = o.val ?? 0.8, hue = o.hue ?? 0, red = o.red ?? 0;
    const bend = (o.bend ?? 0.1) * len;
    const veins = o.veins ?? 0;
    const rib = o.rib ?? 1;
    const tear = o.tear ?? 0;
    const tearSeed = o.seed ?? 0;
    const size = this.size;
    // the outline and the curve of the midrib, tabulated: evaluating them per texel was most of the time
    for (let i = 0; i <= LUT; i++) {
      LUT_W[i] = wid * shape(i / LUT);
      LUT_B[i] = bend * Math.sin((i / LUT) * Math.PI);
    }
    LUT_W[LUT + 1] = LUT_W[LUT]; LUT_B[LUT + 1] = LUT_B[LUT];
    const ribW = 0.6 + wid * 0.05;
    this.span(x, y, ang, -1, len + 1, -wid - Math.abs(bend) - 2, wid + Math.abs(bend) + 2, o.clip ?? [0, 0, size, size], (px, py, u, v0) => {
      const t = u / len;
      if (t < -0.01 || t > 1.01) return;
      const tc = t < 0 ? 0 : t > 1 ? 1 : t;
      const f = tc * LUT, i = f | 0, fr = f - i;
      const v = v0 - (LUT_B[i] + (LUT_B[i + 1] - LUT_B[i]) * fr);
      const w = LUT_W[i] + (LUT_W[i + 1] - LUT_W[i]) * fr;
      const av = v < 0 ? -v : v;
      const d = av - w;
      let cov = 0.5 - d;
      if (cov <= 0) return;
      if (cov > 1) cov = 1;
      const across = w > 0.5 ? av / w : 0;
      // lighter toward the tip, the half turned from the light a little darker, a pale midrib
      let lv = val * (0.86 + 0.18 * tc) * (v > 0 ? 1 : 0.88) * (0.92 + 0.08 * (1 - across * across));
      if (rib && av < ribW) lv *= 1.12;
      if (veins) {
        // side veins run out from the midrib toward the tip
        const qq = tc * veins + across * 0.35;
        const q = qq - Math.floor(qq);
        const vein = across > 0.08 ? Math.max(0, 1 - Math.abs(q - 0.5) * (wid * 0.9)) : 0;
        lv *= 1 + 0.12 * vein;
        if (tear > 0) {
          // tears along some veins from the edge inward (banana): a gap a texel or two wide
          const k = Math.floor(qq);
          const h = Math.sin(k * 12.9898 + tearSeed * 78.233) * 43758.5453;
          const r = h - Math.floor(h);
          if (r < tear && across > 1 - (r / tear) * 0.95 && Math.abs(q - 0.5) < 0.035 * (1 + wid * 0.01)) return;
        }
      }
      this.put(py * size + px, cov, lv, hue, red);
    });
  }

  /** A stalk or twig: a line of half-width hw. */
  stroke(x0, y0, x1, y1, hw0, hw1, val, hue, clip) {
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 0.5) return;
    const ang = Math.atan2(y1 - y0, x1 - x0);
    const size = this.size;
    this.span(x0, y0, ang, -hw0, len + hw0, -Math.max(hw0, hw1) - 1, Math.max(hw0, hw1) + 1, clip, (px, py, u, v) => {
      const t = Math.min(1, Math.max(0, u / len));
      const hw = hw0 + (hw1 - hw0) * t;
      const cov = Math.min(1, 0.5 - (Math.abs(v) - hw));
      if (cov <= 0 || u < -hw0 || u > len + hw1) return;
      this.put(py * size + px, cov, val * (1 - 0.25 * Math.abs(v) / Math.max(0.5, hw)), hue, 0);
    });
  }

  /** A filled disc (fruit, flowers). */
  disc(x, y, r, val, hue, red, clip) {
    const size = this.size;
    this.span(x, y, 0, -r - 1, r + 1, -r - 1, r + 1, clip, (px, py, u, v) => {
      const d = Math.hypot(u, v);
      const cov = Math.min(1, 0.5 - (d - r));
      if (cov <= 0) return;
      this.put(py * size + px, cov, val * (1.05 - 0.3 * d / r), hue, red);
    });
  }
}

// ---------------------------------------------------------------------------------------------------------
// The regions.

function paintFrond(P, region, r, dead) {
  const [fx, fy, fw, fh] = region;
  const n = dead ? 80 : 150;
  for (let i = 0; i < n; i++) {
    const t = (i + r.range(-0.3, 0.3)) / n;
    const x = fx + 6 + t * (fw - 14);
    const torn = r() < (dead ? 0.4 : 0.07);
    // leaflets are shortest at the base and the tip of the frond
    const lenK = (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 1.0))) * (torn ? r.range(0.35, 0.7) : r.range(0.88, 1.0));
    const ang = Math.PI / 2 - r.range(0.34, 0.5) * (dead ? 0.6 : 1);
    const reach = (fh - 6) * lenK;
    const len = reach / Math.sin(ang);
    P.leaf(x, fy + 3, ang, len, dead ? r.range(2.6, 3.4) : r.range(4.6, 6.0), {
      val: dead ? r.range(0.55, 0.9) : r.range(0.62, 0.94), hue: dead ? r.range(0.5, 1) : (r() < 0.1 ? r.range(0.3, 0.6) : r() * 0.12),
      red: dead ? r() * 0.25 : 0, shape: 'leaflet', bend: dead ? 0.14 : 0.07, clip: region, rib: 1,
    });
  }
  // the midrib
  P.stroke(fx, fy + 2, fx + fw, fy + 2, 4.5, 2.5, 0.95, dead ? 0.85 : 0.55, region);
}

function paintBanana(P, region, r) {
  const [x, y, w, h] = region;
  // half a blade: rounded tip, the base narrowing into the stalk; veins every few texels, torn along some
  P.leaf(x + 2, y + 2, 0, w - 6, h - 6, {
    val: 0.86, hue: 0.06, shape: (t) => Math.min(1, t * 9) * Math.pow(Math.max(0, 1 - Math.pow(t, 6)), 0.5), bend: 0,
    veins: 95, tear: 0.33, seed: 3, clip: region, rib: 0,
  });
  // a dry, brown margin here and there
  for (let i = 0; i < 9; i++) {
    const t = r.range(0.1, 0.95);
    P.leaf(x + t * w - 30, y + h - 8, 0, r.range(30, 90), r.range(2, 5), { val: 0.7, hue: 0.9, red: 0.2, shape: 'lance', clip: region, rib: 0 });
  }
  P.stroke(x, y + 2, x + w, y + 2, 6, 3, 0.95, 0.4, region);
}

function paintStrap(P, region) {
  const [sx, sy, sw, sh] = region;
  P.leaf(sx + 2, sy + sh / 2, 0, sw - 6, sh * 0.42, { val: 0.85, hue: 0.1, shape: 'strap', bend: 0, clip: region });
  // small spines along both edges
  for (let x = sx + 20; x < sx + sw - 30; x += 11) {
    for (const side of [-1, 1]) {
      const t = (x - sx) / sw;
      const half = sh * 0.42 * SHAPES.strap(t);
      P.stroke(x, sy + sh / 2 + side * half, x + 4, sy + sh / 2 + side * (half + 2), 0.8, 0.3, 0.7, 0.5, region);
    }
  }
}

function paintVine(P, region, r) {
  const [x, y, w, h] = region;
  const mid = y + h / 2;
  let py = mid;
  const pts = [];
  for (let px = x; px <= x + w; px += 16) {
    py = mid + Math.sin(px * 0.02) * 3;
    pts.push([px, py]);
  }
  for (let i = 1; i < pts.length; i++) P.stroke(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], 1.6, 1.6, 0.6, 0.6, region);
  for (let px = x + 10; px < x + w - 20; px += r.range(18, 30)) {
    const side = r() < 0.5 ? -1 : 1;
    const ang = side * r.range(0.9, 1.6) + r.range(-0.3, 0.3);
    P.leaf(px, mid, ang, r.range(18, 27), r.range(8, 11), { val: r.range(0.6, 0.95), hue: r() * 0.2, shape: 'heart', clip: region });
  }
}

function paintFern(P, region, r) {
  const [x, y, w, h] = region;
  const n = 34;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const px = x + 8 + t * (w - 24);
    const plen = (h - 10) * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, 0.15 + t))) / Math.sin(1.2);
    const ang = Math.PI / 2 - 0.36;
    const c = Math.cos(ang), s = Math.sin(ang);
    // the pinna's own stalk, then pinnules down both sides of it
    P.stroke(px, y + 3, px + c * plen, y + 3 + s * plen, 1.4, 0.6, 0.75, 0.35, region);
    const m = Math.max(4, Math.round(plen / 9));
    for (let j = 1; j < m; j++) {
      const f = j / m;
      const qx = px + c * plen * f, qy = y + 3 + s * plen * f;
      const pl = 13 * (1 - f * 0.75) * r.range(0.85, 1.1);
      for (const side of [-1, 1]) {
        P.leaf(qx, qy, ang + side * 1.05, pl, pl * 0.32, { val: r.range(0.62, 0.95), hue: r() * 0.15, shape: 'lance', bend: 0.05, clip: region, rib: 0 });
      }
    }
  }
  P.stroke(x, y + 3, x + w, y + 3, 4, 2, 0.6, 0.7, region);
}

function paintFan(P, region, r) {
  const [x, y, w, h] = region;
  // polar layout: columns are segments of the fan, rows run outward from the stalk
  const segs = 46;
  const sw = w / segs;
  for (let i = 0; i < segs; i++) {
    const cx = x + (i + 0.5) * sw;
    // the outer part of each segment splits and hangs; inner part is solid
    const split = r.range(0.48, 0.66) * (h - 4);
    const tipLen = (h - 4) - split;
    P.leaf(cx, y + 1, Math.PI / 2, split + 2, sw * 0.62, { val: (i % 2 ? 0.9 : 0.72) * r.range(0.92, 1.05), hue: r() * 0.12, shape: () => 1, bend: 0, clip: region, rib: 0 });
    for (const side of [-0.25, 0.25]) {
      P.leaf(cx + side * sw, y + split, Math.PI / 2 + r.range(-0.05, 0.05), tipLen * r.range(0.6, 1), sw * 0.27, {
        val: (i % 2 ? 0.86 : 0.7) * r.range(0.9, 1.05), hue: r() < 0.25 ? r.range(0.3, 0.8) : r() * 0.1, shape: 'strap', bend: 0.04, clip: region,
      });
    }
  }
}

/** Twig sprays: leaves alternating along a bending twig, drawn from the bottom middle toward the top. */
function spray(P, region, r, { twigs, leaves, len, wid, shape, val = 0.85, flowers = 0, redFrac = 0, rosette = false, spread = 1.1, drop = 0, pairs = false }) {
  const [x, y, w, h] = region;
  const cx = x + w / 2, by = y + h * 0.96;
  const R = Math.min(w, h) * 0.5;
  const all = [];
  for (let k = 0; k < twigs; k++) {
    const a = -Math.PI / 2 + (twigs === 1 ? 0 : (k / (twigs - 1) - 0.5) * spread) + r.range(-0.15, 0.15);
    const tl = h * r.range(0.6, 0.9) / (twigs === 1 ? 1 : 1.1);
    const sx = cx + r.range(-0.05, 0.05) * w, sy = by;
    const ex = sx + Math.cos(a) * tl, ey = sy + Math.sin(a) * tl;
    P.stroke(sx, sy, ex, ey, 2.4, 1.0, 0.55, 0.5, region);
    for (let j = 0; j < leaves; j++) {
      const f = rosette ? 0.85 + 0.15 * r() : pairs ? 0.55 + 0.45 * Math.floor(j / 2) * 2 / leaves : 0.18 + 0.82 * (j + 0.5) / leaves;
      const px = sx + (ex - sx) * f, py = sy + (ey - sy) * f;
      const side = j % 2 ? 1 : -1;
      const la = rosette ? a + (j / leaves - 0.5) * 2.8 + r.range(-0.15, 0.15) : a + side * r.range(0.55, 1.05) + drop;
      const l = len * r.range(0.75, 1.1) * (rosette ? 1 : 0.7 + 0.4 * f);
      all.push({ px, py, la, l, depth: r() });
    }
  }
  all.sort((p, q) => p.depth - q.depth);
  for (const p of all) {
    // keep every leaf inside the region
    let l = p.l;
    for (let it = 0; it < 6; it++) {
      const ex = p.px + Math.cos(p.la) * l, ey = p.py + Math.sin(p.la) * l;
      if (ex > x + 4 && ex < x + w - 4 && ey > y + 4 && ey < y + h - 4) break;
      l *= 0.8;
    }
    if (l < len * 0.3) continue;
    const red = r() < redFrac ? r.range(0.5, 1) : 0;
    P.leaf(p.px, p.py, p.la, l, wid * r.range(0.85, 1.15) * (l / len), {
      val: val * (0.62 + 0.42 * p.depth) + r.range(-0.05, 0.05), hue: red ? r.range(0.4, 0.8) : (r() < 0.08 ? r.range(0.3, 0.7) : r() * 0.18), red,
      shape, bend: r.range(-0.12, 0.12), veins: l > 60 ? 9 : 0, clip: region,
    });
  }
  for (let i = 0; i < flowers; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R * 0.6;
    const fx = cx + Math.cos(a) * d, fy = y + h * 0.42 + Math.sin(a) * d * 0.8;
    for (let p = 0; p < 5; p++) P.leaf(fx, fy, p * 1.2566 + a, 15, 8, { val: 1, hue: 1, red: 0.05, shape: 'spoon', clip: region, rib: 0 });
    P.disc(fx, fy, 4, 0.5, 1, 0.9, region);
  }
}

/** Sea almond: big leaves crowded in a star at the end of each shoot, a few turning red before they fall. */
function paintAlmond(P, region, r) {
  const [x, y, w, h] = region;
  const stars = [[0.5, 0.5, 1], [0.27, 0.3, 0.62], [0.74, 0.28, 0.6], [0.26, 0.74, 0.55], [0.76, 0.72, 0.58]];
  const leaves = [];
  stars.forEach(([fx, fy, k], si) => {
    const n = 9 + Math.floor(r() * 3);
    const turn = r() * 6.28;
    for (let j = 0; j < n; j++) {
      leaves.push({ x: x + fx * w, y: y + fy * h, a: turn + (j / n) * 6.28 + r.range(-0.15, 0.15), l: w * 0.27 * k * r.range(0.8, 1.05), depth: (si === 0 ? 0.4 : 0) + r() * 0.6 });
    }
  });
  leaves.sort((p, q) => p.depth - q.depth);
  for (const p of leaves) {
    let l = p.l;
    for (let it = 0; it < 6; it++) {
      const ex = p.x + Math.cos(p.a) * l, ey = p.y + Math.sin(p.a) * l;
      if (ex > x + 4 && ex < x + w - 4 && ey > y + 4 && ey < y + h - 4) break;
      l *= 0.82;
    }
    const red = r() < 0.12 ? r.range(0.55, 1) : 0;
    P.leaf(p.x, p.y, p.a, l, l * 0.3, { val: 0.62 + 0.38 * p.depth + r.range(-0.05, 0.05), hue: red ? r.range(0.5, 0.9) : r() * 0.15, red, shape: 'obovate', veins: 10, clip: region });
  }
}

function paintNeedles(P, region, r) {
  const [x, y, w, h] = region;
  for (let i = 0; i < 70; i++) {
    let px = x + r.range(0.08, 0.92) * w, py = y + r.range(0.02, 0.3) * h;
    let a = Math.PI / 2 + r.range(-0.5, 0.5);
    const len = r.range(0.45, 0.95) * h;
    const segs = Math.round(len / 9);
    const val = r.range(0.55, 0.95), hue = r() < 0.15 ? r.range(0.4, 0.9) : r() * 0.2;
    for (let s = 0; s < segs; s++) {
      const nx = px + Math.cos(a) * 9, ny = py + Math.sin(a) * 9;
      if (nx < x + 2 || nx > x + w - 2 || ny > y + h - 2) break;
      P.stroke(px, py, nx, ny, 1.25, 1.1, val * (s % 2 ? 1 : 0.85), hue, region);
      px = nx; py = ny;
      a += (Math.PI / 2 - a) * 0.08 + r.range(-0.06, 0.06);
    }
  }
}

function paintPapaya(P, region, r) {
  const [x, y, w, h] = region;
  const cx = x + w / 2, cy = y + h * 0.62;
  P.stroke(cx, y + h - 2, cx, cy, 5, 4, 0.75, 0.35, region);
  const lobes = 7;
  for (let i = 0; i < lobes; i++) {
    const a = -Math.PI / 2 + (i / (lobes - 1) - 0.5) * 3.9;
    const L = h * 0.46 * (1 - 0.35 * Math.abs(i / (lobes - 1) - 0.5) * 2);
    // each lobe is itself lobed: a central blade and side fingers
    P.leaf(cx, cy, a, L, L * 0.17, { val: r.range(0.7, 0.92), hue: r() * 0.1, shape: 'lance', veins: 7, clip: region });
    for (let j = 1; j <= 3; j++) {
      const f = 0.3 + j * 0.17;
      const qx = cx + Math.cos(a) * L * f, qy = cy + Math.sin(a) * L * f;
      for (const side of [-1, 1]) P.leaf(qx, qy, a + side * 0.75, L * 0.32 * (1 - j * 0.12), L * 0.07, { val: r.range(0.68, 0.9), hue: r() * 0.12, shape: 'lance', clip: region });
    }
  }
}

function paintBreadfruit(P, region, r) {
  const [x, y, w, h] = region;
  const cx = x + w / 2, base = y + h - 6, tip = y + 8;
  const L = base - tip;
  // the blade between the lobes
  P.leaf(cx, base, -Math.PI / 2, L, w * 0.16, { val: 0.82, hue: 0.05, shape: 'lance', bend: 0, veins: 0, clip: region });
  for (let j = 0; j < 4; j++) {
    const f = 0.28 + j * 0.17;
    const qy = base - L * f;
    for (const side of [-1, 1]) {
      const a = -Math.PI / 2 + side * (0.95 - j * 0.12);
      const ll = w * 0.42 * (1 - j * 0.16);
      P.leaf(cx, qy, a, ll, ll * 0.24, { val: r.range(0.72, 0.92), hue: r() * 0.08, shape: 'lance', bend: side * 0.08, veins: 6, clip: region });
    }
  }
  P.stroke(cx, base + 4, cx, tip + 20, 3.4, 1.2, 1.05, 0.5, region);
}

function paintRosette(P, region, r, { n = 9, val = 0.8, silver = false } = {}) {
  const [rx, ry, rw] = region;
  const ro = [];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * rw * 0.28;
    ro.push({ x: rx + rw / 2 + Math.cos(a) * d, y: ry + rw / 2 + Math.sin(a) * d, depth: r() });
  }
  ro.sort((p, q) => p.depth - q.depth);
  for (const o of ro) {
    const m = 9 + Math.floor(r() * 4);
    const turn = r() * Math.PI * 2;
    for (let j = 0; j < m; j++) {
      const a = turn + (j / m) * Math.PI * 2 + r.range(-0.2, 0.2);
      const room = rw * 0.48 - Math.hypot(o.x - rx - rw / 2, o.y - ry - rw / 2);
      const l = Math.min(r.range(rw * 0.16, rw * 0.22), room);
      if (l < rw * 0.06) continue;
      P.leaf(o.x, o.y, a, l, l * (silver ? 0.24 : 0.3), { val: val * (0.6 + 0.45 * o.depth) + r.range(-0.05, 0.08), hue: silver ? 0.15 : r() * 0.2, shape: 'spoon', clip: region });
    }
  }
}

function paintClump(P, region, r) {
  const [x, y, w] = region;
  const cx = x + w / 2, cy = y + w / 2, R = w * 0.46;
  const leaves = [];
  for (let i = 0; i < 260; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), 0.7) * R * 0.85;
    leaves.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, a: a + r.range(-1, 1), depth: 1 - d / R + r.range(-0.2, 0.2) });
  }
  leaves.sort((p, q) => p.depth - q.depth);
  for (const p of leaves) {
    const l = Math.min(r.range(28, 40), R - Math.hypot(p.x - cx, p.y - cy) + 6);
    if (l < 10) continue;
    P.leaf(p.x, p.y, p.a, l, l * 0.3, { val: 0.5 + 0.45 * Math.min(1, Math.max(0, p.depth)) + r.range(-0.06, 0.06), hue: r() * 0.15, shape: 'lance', clip: region });
  }
}

function paintFiddle(P, region, r) {
  const [x, y, w, h] = region;
  // a bird's nest fern: a rosette of glossy straps seen from above, opening from the middle
  const cx = x + w / 2, cy = y + h / 2;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + r.range(-0.1, 0.1);
    const l = Math.min(w, h) * r.range(0.38, 0.48);
    P.leaf(cx, cy, a, l, l * 0.13, { val: r.range(0.75, 0.95), hue: 0.15 + r() * 0.2, shape: 'lance', veins: 18, clip: region });
  }
}

/** Paints the atlas and returns its mip chain: [{ data: Uint8Array, width, height }, ...]. */
export function paintLeafAtlas() {
  const r = rng(4242);
  const P = new Painter(ATLAS_SIZE);
  const R = ATLAS_PX;
  paintFrond(P, R.frond, r, false);
  paintFrond(P, R.dead, r, true);
  paintBanana(P, R.banana, r);
  paintStrap(P, R.strap);
  paintVine(P, R.vine, r);
  paintFern(P, R.fern, r);
  paintFan(P, R.fan, r);
  spray(P, R.heart, r, { twigs: 4, leaves: 6, len: 118, wid: 52, shape: 'heart', flowers: 3, spread: 1.6 });
  paintAlmond(P, R.broad, r);
  spray(P, R.small, r, { twigs: 7, leaves: 16, len: 52, wid: 19, shape: 'ellipse', spread: 1.9 });
  spray(P, R.medium, r, { twigs: 4, leaves: 11, len: 96, wid: 30, shape: 'ellipse', spread: 1.5 });
  paintNeedles(P, R.needles, r);
  spray(P, R.bamboo, r, { twigs: 5, leaves: 7, len: 150, wid: 15, shape: 'lance', spread: 2.3, drop: 0.35 });
  paintPapaya(P, R.papaya, r);
  paintBreadfruit(P, R.breadfruit, r);
  paintRosette(P, R.rosette, r);
  spray(P, R.mangrove, r, { twigs: 5, leaves: 6, len: 74, wid: 25, shape: 'ellipse', spread: 1.5, pairs: true });
  paintClump(P, R.clump, r);
  paintRosette(P, R.silver, r, { n: 8, val: 0.95, silver: true });
  paintFiddle(P, R.fiddle, r);
  return buildMips(P);
}

/** Mips that keep each region's coverage: alpha is rescaled per level so as many texels pass 0.5 as at the top. */
function buildMips(P) {
  const SIZE = P.size;
  const regions = Object.values(ATLAS_PX);
  const n0 = SIZE * SIZE;
  const val = P.val, hue = P.hue, red = P.red, alpha = P.alpha;
  // transparent texels take the region's mean leaf colour, so filtering never pulls in black
  for (const [x0, y0, rw, rh] of regions) {
    let sv = 0, sh = 0, sr = 0, sa = 0;
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
      const k = y * SIZE + x, a = alpha[k];
      sv += val[k] * a; sh += hue[k] * a; sr += red[k] * a; sa += a;
    }
    const mv = sa ? sv / sa : 0.7, mh = sa ? sh / sa : 0, mr = sa ? sr / sa : 0;
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
      const k = y * SIZE + x, a = alpha[k];
      if (a >= 1) continue;
      val[k] = val[k] * a + mv * (1 - a); hue[k] = hue[k] * a + mh * (1 - a); red[k] = red[k] * a + mr * (1 - a);
    }
  }
  const hist = new Uint32Array(257);
  const coverageScale = (a, size, [x0, y0, rw, rh], target) => {
    // the scale s that makes `target` of the texels pass a * s > 0.5, from a histogram of alpha
    hist.fill(0);
    let n = 0;
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) { hist[Math.min(256, Math.round(a[y * size + x] * 256))]++; n++; }
    const want = Math.round(target * n);
    if (want <= 0) return 1;
    let seen = 0;
    for (let b = 256; b > 0; b--) {
      seen += hist[b];
      if (seen >= want) return Math.min(8, Math.max(1, 0.5 / (b / 256) + 1e-3));
    }
    return 8;
  };
  const target = regions.map(([x0, y0, rw, rh]) => {
    let pass = 0;
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) if (alpha[y * SIZE + x] > 0.5) pass++;
    return pass / (rw * rh);
  });
  const pack = (v, h, rd, a, size) => {
    const data = new Uint8Array(size * size * 4);
    for (let k = 0, j = 0; k < size * size; k++, j += 4) {
      data[j] = Math.min(255, v[k] * 255 + 0.5);
      data[j + 1] = Math.min(255, h[k] * 255 + 0.5);
      data[j + 2] = Math.min(255, rd[k] * 255 + 0.5);
      data[j + 3] = Math.min(255, a[k] * 255 + 0.5);
    }
    return { data, width: size, height: size };
  };
  const levels = [pack(val, hue, red, alpha, SIZE)];
  let cur = { val, hue, red, alpha }, w = SIZE, level = 0;
  void n0;
  while (w > 1) {
    const n = w >> 1;
    const next = { val: new Float32Array(n * n), hue: new Float32Array(n * n), red: new Float32Array(n * n), alpha: new Float32Array(n * n) };
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const k0 = (y * 2) * w + x * 2, k1 = k0 + 1, k2 = k0 + w, k3 = k2 + 1;
        const a0 = cur.alpha[k0], a1 = cur.alpha[k1], a2 = cur.alpha[k2], a3 = cur.alpha[k3];
        const sa = a0 + a1 + a2 + a3;
        const k = y * n + x;
        if (sa > 1e-4) {
          next.val[k] = (cur.val[k0] * a0 + cur.val[k1] * a1 + cur.val[k2] * a2 + cur.val[k3] * a3) / sa;
          next.hue[k] = (cur.hue[k0] * a0 + cur.hue[k1] * a1 + cur.hue[k2] * a2 + cur.hue[k3] * a3) / sa;
          next.red[k] = (cur.red[k0] * a0 + cur.red[k1] * a1 + cur.red[k2] * a2 + cur.red[k3] * a3) / sa;
        } else {
          next.val[k] = (cur.val[k0] + cur.val[k1] + cur.val[k2] + cur.val[k3]) / 4;
          next.hue[k] = (cur.hue[k0] + cur.hue[k1] + cur.hue[k2] + cur.hue[k3]) / 4;
          next.red[k] = (cur.red[k0] + cur.red[k1] + cur.red[k2] + cur.red[k3]) / 4;
        }
        next.alpha[k] = sa / 4;
      }
    }
    level++;
    const div = 1 << level;
    regions.forEach((reg, i) => {
      const sreg = reg.map((v) => Math.max(1, Math.round(v / div)));
      if (sreg[2] < 2 || sreg[3] < 2) return;
      const s = coverageScale(next.alpha, n, sreg, target[i]);
      for (let y = sreg[1]; y < sreg[1] + sreg[3]; y++) for (let x = sreg[0]; x < sreg[0] + sreg[2]; x++) {
        const k = y * n + x;
        next.alpha[k] = Math.min(1, next.alpha[k] * s);
      }
    });
    cur = next;
    w = n;
    levels.push(pack(cur.val, cur.hue, cur.red, cur.alpha, w));
  }
  return levels;
}

// ---------------------------------------------------------------------------------------------------------
// Bark: one tileable tile. r = albedo (0.5 mean), g = cavity (1 open bark, 0 deep in a fissure),
// b, a = slope of the bark's height across (around the trunk) and along it, 0.5 = flat.

function hash2(i, j, seed) {
  const h = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
  return h - Math.floor(h);
}

/** Value noise that repeats every px by py lattice cells. */
function pnoise(x, y, px, py, seed) {
  const i = Math.floor(x), j = Math.floor(y);
  const fx = x - i, fy = y - j;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const i0 = ((i % px) + px) % px, i1 = (i0 + 1) % px, j0 = ((j % py) + py) % py, j1 = (j0 + 1) % py;
  const a = hash2(i0, j0, seed), b = hash2(i1, j0, seed), c = hash2(i0, j1, seed), d = hash2(i1, j1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export const BARK_SIZE = 256;

export function paintBark() {
  const S = BARK_SIZE;
  const height = new Float32Array(S * S), alb = new Float32Array(S * S);
  const fbm = (u, v, fx, fy, seed) => {
    let sum = 0, amp = 0.5, norm = 0;
    for (let o = 0; o < 4; o++) {
      sum += amp * pnoise(u * fx, v * fy, fx, fy, seed + o * 13);
      norm += amp; amp *= 0.5; fx *= 2; fy *= 2;
    }
    return sum / norm;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      // a network of fissures: where stretched noise crosses its middle value, long along the trunk
      const d1 = Math.abs(fbm(u, v, 7, 2, 1) - 0.5);
      const d2 = Math.abs(fbm(u, v, 13, 3, 7) - 0.5);
      const plate = Math.min(1, d1 / 0.06);
      const minor = Math.min(1, d2 / 0.035);
      const fine = pnoise(u * 64, v * 24, 64, 24, 5);
      const h = Math.sqrt(plate) * (0.7 + 0.3 * minor) * 0.85 + fine * 0.15;
      height[y * S + x] = h;
      alb[y * S + x] = 0.4 + 0.32 * fbm(u, v, 4, 3, 21) + 0.16 * fine + 0.14 * h;
    }
  }
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = y * S + x;
      const dx = height[y * S + ((x + 1) % S)] - height[y * S + ((x + S - 1) % S)];
      const dy = height[((y + 1) % S) * S + x] - height[((y + S - 1) % S) * S + x];
      data[k * 4] = Math.round(Math.min(1, Math.max(0, alb[k])) * 255);
      data[k * 4 + 1] = Math.round(Math.min(1, Math.max(0, 0.15 + height[k] * 0.95)) * 255);
      data[k * 4 + 2] = Math.round(Math.min(1, Math.max(0, 0.5 + dx * 2.2)) * 255);
      data[k * 4 + 3] = Math.round(Math.min(1, Math.max(0, 0.5 + dy * 2.2)) * 255);
    }
  }
  return { data, width: S, height: S };
}
