// A small geometry builder for everything on the island floor. Plants are real geometry, not alpha cards:
// blades, pinnae and leaves are thin opaque triangles, so the depth test throws away what is hidden and no
// layer of cut-out cards is shaded and thrown away pixel by pixel.
//
// Per vertex:  position, normal (local, before the instance's yaw)
//              aCol = linear albedo rgb + tag (0 plain, 1 accent: flower parts that take the instance's
//                     flower colour and vanish on plants that are not flowering, 2 moss-able wood/stone,
//                     5 a broad leaf, veined: ground-material.js)
//              aExt = sway (metres of give at a full gust, before the instance's scale), occlusion,
//                     leaf u (0 at the stalk .. 1 at the tip), leaf v (-1..1 across, 0 on the midrib; > 1.5
//                     for anything that is not a leaf)
import * as THREE from 'three/webgpu';

export const lin = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
export const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

// tiny vector helpers on plain arrays: the builders run once per shape, clarity over speed
export const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const addS = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const UP = [0, 1, 0];

/** A direction from a heading (around y, 0 = +x) and an elevation above the horizontal. */
export const dirOf = (heading, elev) => [Math.cos(heading) * Math.cos(elev), Math.sin(elev), Math.sin(heading) * Math.cos(elev)];

export class Kit {
  constructor() {
    this.p = []; this.n = []; this.c = []; this.e = []; this.i = [];
  }

  get count() { return this.p.length / 3; }

  vert(p, n, col, sway = 0, ao = 1, u = 0, v = 2, tag = 0) {
    this.p.push(p[0], p[1], p[2]);
    this.n.push(n[0], n[1], n[2]);
    this.c.push(col[0], col[1], col[2], tag);
    this.e.push(sway, ao, u, v);
    return this.count - 1;
  }

  tri(a, b, c) { this.i.push(a, b, c); }

  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }

  /**
   * A grass blade (or any strap) from `base`, setting off along heading `head` at elevation `elev` and
   * curling down by `curl` radians toward the tip. Width tapers to a point. `up` (0..1) bends the normals
   * toward the sky so a tuft shades like a soft surface instead of a fan of flat strips.
   */
  blade(base, { head, elev, length, width, curl = 0.5, segs = 4, colBase, colTip, sway = 0.1, up = 0.6, aoBase = 0.55, twist = 0, taper = 1, tag = 0 }) {
    const side = [-Math.sin(head), 0, Math.cos(head)];
    let p = base.slice();
    const rows = [];
    const step = length / segs;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const ang = elev - curl * Math.pow(t, 1.4);
      const dir = dirOf(head, ang);
      rows.push({ p: p.slice(), dir, t });
      p = addS(p, dir, step);
    }
    const ids = [];
    for (let i = 0; i <= segs; i++) {
      const { p: c, dir, t } = rows[i];
      const tw = twist * t;
      const s = norm(addS(scl(side, Math.cos(tw)), UP, Math.sin(tw) * 0.5));
      let n = norm(cross(s, dir));
      if (n[1] < 0) n = scl(n, -1);
      n = norm(addS(scl(n, 1 - up), UP, up));
      const col = mixc(colBase, colTip, Math.pow(t, 0.8));
      const ao = aoBase + (1 - aoBase) * Math.min(1, t * 1.6);
      const sw = sway * Math.pow(t, 1.6);
      if (i === segs) {
        ids.push([this.vert(c, n, col, sw, ao, 1, 0, tag)]);
      } else {
        const w = width * 0.5 * Math.pow(1 - t, 0.55 * taper) * (i === 0 ? 0.9 : 1);
        ids.push([this.vert(addS(c, s, -w), n, col, sw, ao, t, -1, tag), this.vert(addS(c, s, w), n, col, sw, ao, t, 1, tag)]);
      }
    }
    for (let i = 0; i < segs; i++) {
      const a = ids[i], b = ids[i + 1];
      if (b.length === 1) this.tri(a[0], a[1], b[0]);
      else this.quad(a[0], a[1], b[1], b[0]);
    }
    // where along the blade things can be hung (seed heads, pinnae, umbels)
    const seg = (t) => {
      const f = Math.min(segs - 1e-6, Math.max(0, t * segs));
      const i = Math.floor(f);
      return [i, f - i];
    };
    return {
      at: (t) => {
        const [i, k] = seg(t);
        return add(scl(rows[i].p, 1 - k), scl(rows[i + 1].p, k));
      },
      dirAt: (t) => {
        const [i, k] = seg(t);
        return norm(add(scl(rows[i].dir, 1 - k), scl(rows[i + 1].dir, k)));
      },
    };
  }

  /**
   * A leaf blade along a drooping midrib: `dir` is the stalk-end direction, `normal` roughly the leaf's
   * upper face. profile(t) gives the half width (0..1) along the leaf. `fold` lifts the margins into a V,
   * `droop` bends the midrib down toward the tip (radians over the length). `wave` ripples the margin (share
   * of the half width, `waves` along the leaf); `tears` = [left rows, right rows] splits the blade along its
   * veins there, and each strip between the splits hangs by up to `sag` x the half width (heliconia, banana).
   */
  leaf(base, dir, normal, { length, width, profile, segs = 5, fold = 0.25, droop = 0.4, col, colTip = null, sway = 0.05, ao = 1, aoBase = null, nUp = 0.25, tag = 5, edge = 1, wave = 0, waves = 5, tears = null, sag = 0.3, seed = 0 }) {
    let d = norm(dir);
    let side = norm(cross(d, normal));
    let p = base.slice();
    const rows = [];
    const step = length / segs;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const n = norm(cross(side, d));
      rows.push({ p: p.slice(), d: d.slice(), n, t });
      // the midrib bends about the side axis
      const bend = droop / segs * (0.4 + 1.2 * t);
      const c = Math.cos(bend), s = Math.sin(bend);
      d = norm(addS(scl(d, c), n, -s));
      p = addS(p, rows[i].d, step);
    }
    const mids = [], ws = [];
    for (let i = 0; i <= segs; i++) {
      const { p: c, n, t } = rows[i];
      const cl = colTip ? mixc(col, colTip, t) : col;
      const a = (aoBase ?? ao) + (ao - (aoBase ?? ao)) * t;
      mids.push(this.vert(c, norm(addS(n, UP, nUp)), cl, sway * (0.3 + 0.7 * t), a, t, 0, tag));
      ws.push(width * profile(t));
    }
    // one side's margin, strip by strip: a split row has a vertex for the strip below it and one for the strip above
    const margin = (k) => {
      const cut = tears ? tears[k < 0 ? 0 : 1] : [];
      const out = [];
      let strip = 0, hang = 0;
      for (let i = 0; i <= segs; i++) {
        const { p: c, n, t } = rows[i];
        const w = ws[i];
        const cl = colTip ? mixc(col, colTip, t) : col;
        const a = (aoBase ?? ao) + (ao - (aoBase ?? ao)) * t;
        const sw = sway * (0.3 + 0.7 * t) * 1.15;
        const nn = norm(addS(n, UP, nUp));
        const nm = norm(addS(nn, side, -k * Math.sin(fold) * 0.8));
        const put = (sg) => {
          if (w < 1e-4) return mids[i];
          const ripple = wave * w * Math.sin(t * waves * Math.PI * 2 + seed * 17 + k);
          const lift = Math.sin(fold) * w + ripple - sg * w, o = Math.cos(fold) * w;
          return this.vert(addS(addS(c, side, k * o), n, lift), nm, mulc(cl, edge), sw * (sg ? 1.5 : 1), a, t, k, tag);
        };
        const here = put(hang);
        out.push([here, here]);
        if (cut.includes(i)) {
          strip++;
          hang = sag * (0.3 + 0.7 * Math.abs(Math.sin(strip * 2.7 + seed * 5 + k)));
          out[i][1] = put(hang);
        }
      }
      return out;
    };
    const L = margin(-1), R = margin(1);
    for (let i = 0; i < segs; i++) {
      this.quad(L[i][1], mids[i], mids[i + 1], L[i + 1][0]);
      this.quad(mids[i], R[i][1], R[i + 1][0], mids[i + 1]);
    }
  }

  /** A small flat leaf (pointed ellipse, 6 vertices, 4 triangles), for shrubs and litter. */
  smallLeaf(base, dir, normal, length, width, col, { sway = 0.03, ao = 1, fold = 0.2, nBend = null, tag = 0, curl = 0 } = {}) {
    const d = norm(dir), s = norm(cross(d, normal)), n = norm(cross(s, d));
    const nn = nBend ? norm(addS(scl(n, 0.45), nBend, 0.55)) : n;
    const at = (t, k) => {
      const lift = Math.abs(k) * Math.sin(fold) * width + curl * t * t * length;
      return addS(addS(addS(base, d, t * length), s, k * width), n, lift);
    };
    const tip = mulc(col, 1.08);
    const a = this.vert(base, nn, col, sway * 0.5, ao * 0.85, 0, 0, tag);
    const l1 = this.vert(at(0.3, -0.85), nn, col, sway, ao, 0.3, -1, tag);
    const r1 = this.vert(at(0.3, 0.85), nn, col, sway, ao, 0.3, 1, tag);
    const l2 = this.vert(at(0.68, -0.7), nn, tip, sway, ao, 0.68, -1, tag);
    const r2 = this.vert(at(0.68, 0.7), nn, tip, sway, ao, 0.68, 1, tag);
    const b = this.vert(at(1, 0), nn, tip, sway, ao, 1, 0, tag);
    this.tri(a, l1, r1); this.quad(l1, l2, r2, r1); this.tri(l2, b, r2);
  }

  /** A tube along points; radius(t). For stems, logs, runners, roots. */
  tube(points, radius, sides, col, { sway = () => 0, ao = () => 1, tag = 0, v = 2, colAt = null, flat = 1 } = {}) {
    const n = points.length;
    let S = [1, 0, 0];
    const rings = [];
    for (let i = 0; i < n; i++) {
      const T = norm(sub(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)]));
      S = sub(S, scl(T, dot(S, T)));
      if (len(S) < 1e-3) S = norm(cross(T, Math.abs(T[1]) < 0.9 ? UP : [1, 0, 0]));
      S = norm(S);
      const U = cross(T, S);
      const t = n > 1 ? i / (n - 1) : 0;
      const r = radius(t);
      const ring = [];
      const c = colAt ? colAt(t) : col;
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const nrm = norm(addS(scl(S, Math.cos(a)), U, Math.sin(a)));
        const p = addS(addS(points[i], S, Math.cos(a) * r), U, Math.sin(a) * r * flat);
        ring.push(this.vert(p, nrm, c, sway(t), ao(t) * (0.8 + 0.2 * Math.max(0, nrm[1])), t, v, tag));
      }
      rings.push(ring);
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const k2 = (k + 1) % sides;
        this.quad(rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]);
      }
    }
    return rings;
  }

  /** Close a tube end with a fan (a cut log end, a broken branch). */
  cap(ring, centre, normal, col, tag = 0) {
    const c = this.vert(centre, normal, col, 0, 0.9, 0, 3, tag);
    const ids = ring.map((i) => this.vert([this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], normal, mulc(col, 0.85), 0, 0.85, 1, 3, tag));
    for (let k = 0; k < ids.length; k++) this.tri(c, ids[(k + 1) % ids.length], ids[k]);
  }

  /**
   * A lumpy solid: an icosphere scaled to radii and pushed in and out by `bump(dir)` (a function of the unit
   * direction, so shared corners stay joined). Colours per vertex from colAt(dir, height 0..1).
   */
  lump(centre, radii, colAt, { detail = 1, bump = null, ao = 1, aoBottom = 0.5, tag = 0, sway = 0, flatBottom = -1 } = {}) {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const pos = g.attributes.position;
    const base = this.count;
    const verts = [];
    const key = (x, y, z) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    const shared = new Map();
    // weld, so the normals come out smooth
    const index = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const k = key(x, y, z);
      if (!shared.has(k)) { shared.set(k, verts.length); verts.push([x, y, z]); }
      index.push(shared.get(k));
    }
    const P = verts.map((u) => {
      const b = bump ? bump(u) : 1;
      let y = u[1] * radii[1] * b;
      if (y < flatBottom * radii[1]) y = flatBottom * radii[1] + (y - flatBottom * radii[1]) * 0.15;
      return [centre[0] + u[0] * radii[0] * b, centre[1] + y, centre[2] + u[2] * radii[2] * b];
    });
    const N = verts.map(() => [0, 0, 0]);
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i], b = index[i + 1], c = index[i + 2];
      const fn = cross(sub(P[b], P[a]), sub(P[c], P[a]));
      for (const k of [a, b, c]) { N[k][0] += fn[0]; N[k][1] += fn[1]; N[k][2] += fn[2]; }
    }
    verts.forEach((u, i) => {
      const n = norm(N[i]);
      const h = (u[1] + 1) / 2;
      const down = Math.max(0, -u[1]);
      this.vert(P[i], n, colAt(u, h, n), sway, ao * (1 - down * aoBottom), 0, 3, tag);
    });
    for (let i = 0; i < index.length; i += 3) this.tri(base + index[i], base + index[i + 1], base + index[i + 2]);
    g.dispose();
  }

  /** Append another kit moved by a 4x4 matrix (column-major array, as THREE.Matrix4.elements). */
  append(other, m) {
    const base = this.count;
    for (let i = 0; i < other.count; i++) {
      const x = other.p[i * 3], y = other.p[i * 3 + 1], z = other.p[i * 3 + 2];
      this.p.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
      const nx = other.n[i * 3], ny = other.n[i * 3 + 1], nz = other.n[i * 3 + 2];
      const n = norm([m[0] * nx + m[4] * ny + m[8] * nz, m[1] * nx + m[5] * ny + m[9] * nz, m[2] * nx + m[6] * ny + m[10] * nz]);
      this.n.push(n[0], n[1], n[2]);
    }
    for (const v of other.c) this.c.push(v);
    for (const v of other.e) this.e.push(v);
    for (const i of other.i) this.i.push(i + base);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.c, 4));
    g.setAttribute('aExt', new THREE.Float32BufferAttribute(this.e, 4));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    return g;
  }

  get triangles() { return this.i.length / 3; }
}

/** Seeded random numbers (same generator as core/noise.js, inlined so cells can make thousands cheaply). */
export function rand(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.pick = (arr) => arr[Math.floor(next() * arr.length)];
  next.sign = () => (next() < 0.5 ? -1 : 1);
  return next;
}
