// Geometry, colliders and the one material for the things lying on the sea floor: wrecks, bones, rocks and
// chimneys. Every vertex carries its own colour (paint, timber, bone, stone), what it is made of and how much
// paint is left on it, how much may grow or settle on it (nothing inside a hold) and how much light reaches it
// (less inside), and where it is on its plate or plank; the material (thingMaterial) draws the rest.
import * as THREE from 'three/webgpu';
import { Fn, attribute, positionWorld, positionView, normalView, normalWorldGeometry, faceDirection, texture, float, vec2, color, mix, smoothstep, step, fract, floor, min, max, exp, fwidth, sin, dot } from 'three/tsl';
import { detailTexture } from '../render/surface-detail.js';
import { fbm3 } from '../core/noise.js';

const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _q = new THREE.Vector3(), _m = new THREE.Matrix4();
/** Unit icosahedra by detail, the starting shape of every stone: corners once each, and faces as corner numbers. */
const ICO = [];
/** Room for one stone's corners as they are pushed about. */
let MOVED = new Float32Array(0);
function icosahedron(detail) {
  const p = new THREE.IcosahedronGeometry(1, detail).attributes.position.array;
  const unique = [], faces = [], seen = new Map();
  for (let i = 0; i < p.length; i += 3) {
    const key = `${p[i].toFixed(4)},${p[i + 1].toFixed(4)},${p[i + 2].toFixed(4)}`;
    if (!seen.has(key)) { seen.set(key, unique.length / 3); unique.push(p[i], p[i + 1], p[i + 2]); }
    faces.push(seen.get(key));
  }
  return { unique, faces };
}

/** Colour as [r, g, b] in linear light, from a hex string or a colour. */
export const rgb = (c) => { const k = new THREE.Color(c); return [k.r, k.g, k.b]; };

/** A typed array grown to at least `size`, keeping what it holds (twice as big each time: little copying). */
const grown = (a, size) => { const b = new a.constructor(Math.max(size, a.length * 2)); b.set(a); return b; };

/** What a surface is made of, for the material (wreck-kit's own code, in `aSurf.z`; plus a half: no seams). */
export const STUFF = { stone: 0, steel: 1, wood: 2, brass: 3, glass: 4 };

export class Kit {
  constructor() {
    // typed arrays with room to spare, `n` vertices and `ni` indices of them used (building a big wreck in plain
    // arrays made garbage enough for collections that held up frames)
    this.n = 0; this.ni = 0;
    this.position = new Float32Array(3072); this.normal = new Float32Array(3072); this.color = new Float32Array(3072);
    this.surf = new Float32Array(4096); this.plate = new Float32Array(2048); this.index = new Uint32Array(6144);
    /** Where on its plate or plank each vertex is, in metres (the material draws the seams, rivets and grain). */
    this.seams = [0, 0];
    /** What the swimmer cannot pass through, in the model's space: boxes { m, h } and spheres { c, r }. */
    this.solids = [];
    this.m = new THREE.Matrix4();
    this.nm = new THREE.Matrix3();
    this.stack = [];
    this.paint = [0.5, 0.5, 0.5];
    this.grow = 1;
    this.light = 1;
    /** What it is made of (STUFF, + 0.5 for a plain piece: a beam, a pipe, a casting) and how much paint is left. */
    this.stuff = 0;
    this.keep = 0;
  }

  get count() { return this.n; }

  /** Work in a frame moved by `m` (a Matrix4) until pop(). */
  push(m) { this.stack.push(this.m.clone()); this.m.multiply(m); this.nm.getNormalMatrix(this.m); return this; }
  pop() { this.m = this.stack.pop(); this.nm.getNormalMatrix(this.m); return this; }
  /** Translate, then turn about y, z and x (yaw, pitch, roll), as a frame to push. */
  static frame(x, y, z, yaw = 0, pitch = 0, roll = 0) {
    return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(roll, yaw, pitch, 'YZX')), new THREE.Vector3(1, 1, 1));
  }

  /** What follows is painted `c`, may grow over by `grow` (0..1) and is lit by `light` (0..1, less inside). */
  set(c, grow = this.grow, light = this.light) {
    this.paint = typeof c === 'string' || c?.isColor ? rgb(c) : c;
    this.grow = grow;
    this.light = light;
    return this;
  }
  /**
   * What follows is made of `stuff` (a STUFF name): plated or planked unless `plain` (a beam, a pipe, a fitting,
   * which has grain or rust but no seams), with `keep` (0..1) of its paint still on.
   */
  as(stuff, { plain = false, keep = 0 } = {}) {
    this.stuff = STUFF[stuff] + (plain ? 0.5 : 0);
    this.keep = keep;
    return this;
  }

  vertex(x, y, z, nx, ny, nz, c = this.paint) {
    if (this.stack.length) {
      // (in a pushed frame; at the bottom of the stack the frame is the model's own, nothing to do)
      _p.set(x, y, z).applyMatrix4(this.m);
      _n.set(nx, ny, nz).applyMatrix3(this.nm);
      x = _p.x; y = _p.y; z = _p.z; nx = _n.x; ny = _n.y; nz = _n.z;
    }
    return this.raw(x, y, z, nx, ny, nz, c, this.seams[0], this.seams[1], this.light);
  }
  /** A vertex as it is, in the model's space (no frame), with its plate place and light. */
  raw(x, y, z, nx, ny, nz, c, pu, pv, light) {
    const l = Math.hypot(nx, ny, nz) || 1, v = this.n;
    if (v * 3 + 3 > this.position.length) {
      this.position = grown(this.position, v * 3 + 3); this.normal = grown(this.normal, v * 3 + 3); this.color = grown(this.color, v * 3 + 3);
      this.surf = grown(this.surf, v * 4 + 4); this.plate = grown(this.plate, v * 2 + 2);
    }
    const P = this.position, N = this.normal, C = this.color, S = this.surf, i3 = v * 3, i4 = v * 4;
    P[i3] = x; P[i3 + 1] = y; P[i3 + 2] = z;
    N[i3] = nx / l; N[i3 + 1] = ny / l; N[i3 + 2] = nz / l;
    C[i3] = c[0]; C[i3 + 1] = c[1]; C[i3 + 2] = c[2];
    S[i4] = this.grow; S[i4 + 1] = light; S[i4 + 2] = this.stuff; S[i4 + 3] = this.keep;
    this.plate[v * 2] = pu; this.plate[v * 2 + 1] = pv;
    return this.n++;
  }
  /** A copy of vertex `v` moved to (x, y, z), facing (nx, ny, nz), lit by `light`. */
  copy(v, x, y, z, nx, ny, nz, light) {
    const S = this.surf, grow = this.grow, stuff = this.stuff, keep = this.keep;
    this.grow = S[v * 4]; this.stuff = S[v * 4 + 2]; this.keep = S[v * 4 + 3];
    const c = _rgb; c[0] = this.color[v * 3]; c[1] = this.color[v * 3 + 1]; c[2] = this.color[v * 3 + 2];
    const i = this.raw(x, y, z, nx, ny, nz, c, this.plate[v * 2], this.plate[v * 2 + 1], light ?? S[v * 4 + 1]);
    this.grow = grow; this.stuff = stuff; this.keep = keep;
    return i;
  }

  /** Vertex v's plate place from where it is and which way it faces (the model's own space, as it now lies). */
  project(v) {
    const P = this.position, N = this.normal, i3 = v * 3;
    const ax = Math.abs(N[i3]), ay = Math.abs(N[i3 + 1]), az = Math.abs(N[i3 + 2]);
    const u = ay >= ax && ay >= az ? P[i3] : ax >= az ? P[i3 + 2] : P[i3], w = ay >= ax && ay >= az ? P[i3 + 2] : P[i3 + 1];
    this.plate[v * 2] = u; this.plate[v * 2 + 1] = w;
  }

  tri(a, b, c) {
    if (this.ni + 3 > this.index.length) this.index = grown(this.index, this.ni + 3);
    const I = this.index;
    I[this.ni++] = a; I[this.ni++] = b; I[this.ni++] = c;
  }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }

  /** A box centred on (x, y, z), sizes sx, sy, sz, turned by yaw/pitch/roll in the current frame. Solid unless told. */
  box(x, y, z, sx, sy, sz, { yaw = 0, pitch = 0, roll = 0, solid = true } = {}) {
    this.push(Kit.frame(x, y, z, yaw, pitch, roll));
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    // a plain piece's grain runs along its length; plating takes its place from the model's own space, so the
    // seams run on from one box to the next along a wall
    const plain = this.stuff % 1 !== 0, long = sx >= sy && sx >= sz ? 0 : sy >= sz ? 1 : 2;
    for (const [axis, sgn] of BOX_FACES) {
      const a = (axis + 1) % 3, b = (axis + 2) % 3;
      // in-plane axes: along the length if it lies in this face, else the face's longer side
      const along = long !== axis ? long : (HALF(a, hx, hy, hz) >= HALF(b, hx, hy, hz) ? a : b), across = along === a ? b : a;
      _f[axis] = sgn; _f[a] = 0; _f[b] = 0;
      const nx = _f[0], ny = _f[1], nz = _f[2];
      const ha = HALF(a, hx, hy, hz), hb = HALF(b, hx, hy, hz), base = this.n;
      for (let c = 0; c < 4; c++) {
        // corners in order round the face, wound so it faces out
        const s = CORNER[c];
        _f[axis] = sgn * HALF(axis, hx, hy, hz); _f[a] = s[0] * ha; _f[b] = s[1] * hb * sgn;
        const v = this.vertex(_f[0], _f[1], _f[2], nx, ny, nz);
        if (plain) { this.plate[v * 2] = _f[along]; this.plate[v * 2 + 1] = _f[across]; } else this.project(v);
      }
      this.quad(base, base + 1, base + 2, base + 3);
    }
    if (solid && Math.max(sx, sy, sz) > 0.6) this.solids.push({ m: this.m.clone(), h: [hx, hy, hz] });
    this.pop();
  }

  /** A box the swimmer cannot pass, in the current frame, with nothing drawn (under a shape drawn some other way). */
  solidBox(x, y, z, sx, sy, sz, { yaw = 0, pitch = 0, roll = 0 } = {}) {
    this.push(Kit.frame(x, y, z, yaw, pitch, roll));
    this.solids.push({ m: this.m.clone(), h: [sx / 2, sy / 2, sz / 2] });
    this.pop();
  }

  /** A solid sphere for the swimmer, in the current frame (nothing drawn). */
  ball(x, y, z, r) {
    _p.set(x, y, z).applyMatrix4(this.m);
    this.solids.push({ c: [_p.x, _p.y, _p.z], r });
  }

  /** A box the swimmer cannot pass, spanning four corners of a patch of surface, `thick` deep behind it. */
  panel(c00, c10, c01, c11, thick = 0.4) {
    _a.fromArray(c10).sub(_q.fromArray(c00)).add(_b.fromArray(c11).sub(_c.fromArray(c01))).multiplyScalar(0.5);
    const lu = _a.length();
    _b.fromArray(c01).sub(_q.fromArray(c00)).add(_c.fromArray(c11).sub(_n.fromArray(c10))).multiplyScalar(0.5);
    const lv = _b.length();
    if (lu < 0.05 || lv < 0.05) return;
    _a.divideScalar(lu); _b.divideScalar(lv);
    _c.crossVectors(_a, _b).normalize();
    _b.crossVectors(_c, _a);
    const m = new THREE.Matrix4().makeBasis(_a, _b, _c);
    m.setPosition((c00[0] + c10[0] + c01[0] + c11[0]) / 4, (c00[1] + c10[1] + c01[1] + c11[1]) / 4, (c00[2] + c10[2] + c01[2] + c11[2]) / 4);
    this.solids.push({ m: this.m.clone().multiply(m), h: [lu / 2 + 0.05, lv / 2 + 0.05, thick / 2] });
  }

  /**
   * A surface from fn(u, v) -> [x, y, z] over nu x nv quads; keep(i, j) leaves quads out (holes, broken edges).
   * paint(u, v) may colour each vertex, plate(u, v) place it on its plate in metres (by default the sheet's own
   * size). Plate and plank have a thickness: `thick` metres behind the face (signed, along its normal), with the
   * edge shown round every hole and wherever `rims` says ([u0, u1, v0, v1]: the sheet's own borders); `tear`
   * (metres, signed) bends the edges of holes out of true, as torn plate and broken plank are; keepAt(u, v) is
   * how much paint is left there. Its front faces along du x dv, or the other way if `flip`.
   */
  sheet(fn, nu, nv, keep = null, paint = null, plate = null, { thick = 0, rims = RIMS, tear = 0, inner = 0.8, keepAt = null, flip = false } = {}) {
    const base = this.count, e = 1e-3, W = nu + 1;
    const kept = KEPT.length >= nu * nv ? KEPT : (KEPT = new Uint8Array(nu * nv * 2));
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) kept[j * nu + i] = !keep || keep(i, j) ? 1 : 0;
    const at = (i, j) => i >= 0 && j >= 0 && i < nu && j < nv && kept[j * nu + i] === 1;
    if (!plate) {
      const lu = dist(fn(0, 0.5), fn(1, 0.5)), lv = dist(fn(0.5, 0), fn(0.5, 1));
      plate = (u, v) => [u * lu, v * lv];
    }
    const keepWas = this.keep;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv;
      const p = fn(u, v);
      const du = _a.fromArray(fn(Math.min(1, u + e), v)).sub(_q.fromArray(fn(Math.max(0, u - e), v)));
      const dv = _b.fromArray(fn(u, Math.min(1, v + e))).sub(_q.fromArray(fn(u, Math.max(0, v - e))));
      _c.crossVectors(du, dv);
      if (_c.lengthSq() < 1e-14) _c.set(0, 1, 0);
      _c.normalize();
      if (flip) _c.negate();
      if (tear) {
        // on the edge of a hole (some quads round it there, some gone): pushed off true, in and along
        const round = at(i - 1, j - 1) + at(i, j - 1) + at(i - 1, j) + at(i, j);
        const inside = (i > 0 && i < nu && j > 0 && j < nv);
        if (round > 0 && round < 4 && inside) {
          const h = hash(i * 7.31 + base, j * 3.17), g = hash(j * 5.71 - base, i * 1.93);
          const s = tear * (0.35 + 0.65 * h);
          p[0] += _c.x * s + (du.x / (2 * e * nu)) * (g - 0.5) * 0.6 + (dv.x / (2 * e * nv)) * (h - 0.5) * 0.6;
          p[1] += _c.y * s + (du.y / (2 * e * nu)) * (g - 0.5) * 0.6 + (dv.y / (2 * e * nv)) * (h - 0.5) * 0.6;
          p[2] += _c.z * s + (du.z / (2 * e * nu)) * (g - 0.5) * 0.6 + (dv.z / (2 * e * nv)) * (h - 0.5) * 0.6;
        }
      }
      this.seams = plate(u, v);
      if (keepAt) this.keep = keepAt(u, v);
      this.vertex(p[0], p[1], p[2], _c.x, _c.y, _c.z, paint ? paint(u, v) : this.paint);
    }
    this.keep = keepWas;
    this.seams = [0, 0];
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      if (!at(i, j)) continue;
      const a = base + j * W + i;
      if (flip) this.quad(a, a + W, a + W + 1, a + 1); else this.quad(a, a + 1, a + W + 1, a + W);
    }
    if (!thick) return;
    // the back of it, a plate's thickness behind (dimmer: it faces the inside), and its edges
    const P = this.position, N = this.normal, back = this.count, verts = W * (nv + 1);
    for (let v = base; v < base + verts; v++) {
      const i3 = v * 3;
      this.copy(v, P[i3] + N[i3] * thick, P[i3 + 1] + N[i3 + 1] * thick, P[i3 + 2] + N[i3 + 2] * thick, -N[i3], -N[i3 + 1], -N[i3 + 2], this.surf[v * 4 + 1] * inner);
    }
    const off = back - base;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      if (!at(i, j)) continue;
      const a = back + j * W + i;
      if (flip) this.quad(a, a + 1, a + W + 1, a + W); else this.quad(a, a + W, a + W + 1, a + 1);
      // an edge wherever the next quad is gone (or the sheet ends, where asked)
      const c00 = base + j * W + i, c10 = c00 + 1, c01 = c00 + W, c11 = c01 + 1;
      if (!at(i, j - 1) && (j > 0 || rims[2])) this.rim(c00, c10, off, c01);
      if (!at(i, j + 1) && (j < nv - 1 || rims[3])) this.rim(c11, c01, off, c00);
      if (!at(i - 1, j) && (i > 0 || rims[0])) this.rim(c01, c00, off, c10);
      if (!at(i + 1, j) && (i < nu - 1 || rims[1])) this.rim(c10, c11, off, c00);
    }
  }
  /** The edge of a sheet between its vertices a and b (front) and a + off, b + off (back), facing away from c. */
  rim(a, b, off, c) {
    const P = this.position, A = a + off, B = b + off;
    // across the edge's length and through the plate: the edge faces along neither, away from the quad's far side
    _a.set(P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]);
    _b.set(P[A * 3] - P[a * 3], P[A * 3 + 1] - P[a * 3 + 1], P[A * 3 + 2] - P[a * 3 + 2]);
    _c.crossVectors(_a, _b).normalize();
    const mx = (P[a * 3] + P[b * 3]) / 2 - P[c * 3], my = (P[a * 3 + 1] + P[b * 3 + 1]) / 2 - P[c * 3 + 1], mz = (P[a * 3 + 2] + P[b * 3 + 2]) / 2 - P[c * 3 + 2];
    const flip = _c.x * mx + _c.y * my + _c.z * mz < 0;
    if (flip) _c.negate();
    const nx = _c.x, ny = _c.y, nz = _c.z;
    const v0 = this.copy(a, P[a * 3], P[a * 3 + 1], P[a * 3 + 2], nx, ny, nz);
    const v1 = this.copy(b, P[b * 3], P[b * 3 + 1], P[b * 3 + 2], nx, ny, nz);
    const v2 = this.copy(B, P[B * 3], P[B * 3 + 1], P[B * 3 + 2], nx, ny, nz);
    const v3 = this.copy(A, P[A * 3], P[A * 3 + 1], P[A * 3 + 2], nx, ny, nz);
    // ((v1 - v0) x (v3 - v0) is the unflipped way)
    if (flip) this.quad(v0, v3, v2, v1); else this.quad(v0, v1, v2, v3);
  }

  /** A tube through points ([x, y, z][]), radius r or r(t), `sides` round; capped at the ends if asked. */
  tube(points, r, sides = 6, { cap = false, solid = false } = {}) {
    const n = points.length, rad = typeof r === 'function' ? r : () => r;
    const P = points.map((p) => new THREE.Vector3(...p));
    const T = P.map((p, i) => new THREE.Vector3().subVectors(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)]).normalize());
    // a frame carried along the tube without twisting
    let N = new THREE.Vector3(0, 1, 0);
    if (Math.abs(N.dot(T[0])) > 0.9) N.set(1, 0, 0);
    N.sub(_q.copy(T[0]).multiplyScalar(N.dot(T[0]))).normalize();
    const base = this.count;
    // (on its plate: along the tube and round it, in metres, so grain runs along a spar and rust round a pipe)
    let run = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) { N.sub(_q.copy(T[i]).multiplyScalar(N.dot(T[i]))); if (N.lengthSq() < 1e-8) N.set(0, 1, 0); N.normalize(); run += P[i].distanceTo(P[i - 1]); }
      const B = _b.crossVectors(T[i], N);
      const ri = rad(i / (n - 1));
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const nx = N.x * ca + B.x * sa, ny = N.y * ca + B.y * sa, nz = N.z * ca + B.z * sa;
        this.seams = [run, a * Math.max(ri, 0.05)];
        this.vertex(P[i].x + nx * ri, P[i].y + ny * ri, P[i].z + nz * ri, nx, ny, nz);
      }
    }
    // (wound so the faces look out: with both sides drawn, a face wound inward is lit from within, and black)
    for (let i = 0; i < n - 1; i++) for (let s = 0; s < sides; s++) {
      const a = base + i * (sides + 1) + s;
      this.quad(a, a + 1, a + sides + 2, a + sides + 1);
    }
    // the ends: a disc of their own, facing along the tube and laid flat on its plate (the side's vertices
    // would bend its light and smear the plate's pattern into a pinwheel)
    if (cap) for (const [i, sgn] of [[0, -1], [n - 1, 1]]) {
      const u0 = (i ? run : 0) + 0.37, ri = rad(i / (n - 1));
      this.seams = [u0, 0];
      const c = this.vertex(P[i].x, P[i].y, P[i].z, T[i].x * sgn, T[i].y * sgn, T[i].z * sgn);
      const ring = base + i * (sides + 1), first = this.count, Q = this.position, M = this.normal;
      for (let s = 0; s < sides; s++) {
        const v = ring + s, a = (s / sides) * Math.PI * 2;
        const j = this.copy(v, Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2], M[c * 3], M[c * 3 + 1], M[c * 3 + 2]);
        this.plate[j * 2] = u0 + Math.cos(a) * ri; this.plate[j * 2 + 1] = Math.sin(a) * ri;
      }
      for (let s = 0; s < sides; s++) {
        const a = first + s, b = first + ((s + 1) % sides);
        if (sgn > 0) this.tri(c, a, b); else this.tri(c, b, a);
      }
    }
    this.seams = [0, 0];
    if (solid) for (let i = 0; i < n; i += 1) {
      const ri = rad(i / (n - 1));
      if (ri > 0.25) this.ball(P[i].x, P[i].y, P[i].z, ri);
    }
  }

  /**
   * A rough stone: an icosahedron pushed about by noise, flat-faceted, sx/sy/sz its half sizes. Solid if big.
   */
  rock(x, y, z, sx, sy, sz, seed, { detail = 1, rough = 0.32, solid = true, yaw = 0 } = {}) {
    const { unique, faces } = ICO[detail] ??= icosahedron(detail);
    const f = 0.9 + (seed % 7) * 0.13, cy = Math.cos(yaw), sn = Math.sin(yaw);
    // each corner pushed about once, however many faces share it
    const moved = MOVED.length >= unique.length ? MOVED : (MOVED = new Float32Array(unique.length));
    for (let i = 0; i < unique.length; i += 3) {
      const ux = unique[i], uy = unique[i + 1], uz = unique[i + 2];
      const d = 1 + rough * fbm3(ux * f + seed * 1.7, uy * f + seed * 0.3, uz * f - seed, 3);
      const lx = ux * sx * d, lz = uz * sz * d;
      moved[i] = x + lx * cy - lz * sn; moved[i + 1] = y + uy * sy * d; moved[i + 2] = z + lx * sn + lz * cy;
    }
    for (let i = 0; i < faces.length; i += 3) {
      _a.fromArray(moved, faces[i] * 3); _b.fromArray(moved, faces[i + 1] * 3); _c.fromArray(moved, faces[i + 2] * 3);
      _n.subVectors(_c, _b).cross(_q.subVectors(_a, _b)).normalize();
      const nx = _n.x, ny = _n.y, nz = _n.z;
      const a = this.vertex(_a.x, _a.y, _a.z, nx, ny, nz), b = this.vertex(_b.x, _b.y, _b.z, nx, ny, nz), c = this.vertex(_c.x, _c.y, _c.z, nx, ny, nz);
      // (each facet on its own plane, the stone's texture laid flat on it)
      this.project(a); this.project(b); this.project(c);
      this.tri(a, b, c);
    }
    if (solid && Math.min(sx, sy, sz) > 0.35) this.ball(x, y, z, Math.min(sx, sy, sz) * 0.95);
  }

  /** Normals worked out afresh from the faces, for vertices from `start` on (after pushing them about). */
  renormal(start = 0, istart = 0) {
    const P = this.position, N = this.normal, I = this.index;
    for (let v = start * 3; v < this.n * 3; v++) N[v] = 0;
    for (let t = istart; t < this.ni; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      if (a < start || b < start || c < start) continue;
      _a.fromArray(P, a * 3); _b.fromArray(P, b * 3); _c.fromArray(P, c * 3);
      _n.subVectors(_c, _b).cross(_q.subVectors(_a, _b));
      N[a * 3] += _n.x; N[a * 3 + 1] += _n.y; N[a * 3 + 2] += _n.z;
      N[b * 3] += _n.x; N[b * 3 + 1] += _n.y; N[b * 3 + 2] += _n.z;
      N[c * 3] += _n.x; N[c * 3 + 1] += _n.y; N[c * 3 + 2] += _n.z;
    }
    for (let v = start; v < this.count; v++) {
      const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1;
      N[v * 3] /= l; N[v * 3 + 1] /= l; N[v * 3 + 2] /= l;
    }
  }

  /** The used part of each array, trimmed (`name`: position, normal, color, surf, plate or index). */
  used(name) {
    if (name === 'index') return this.n > 65535 ? this.index.slice(0, this.ni) : Uint16Array.from(this.index.subarray(0, this.ni));
    return this[name].slice(0, this.n * (name === 'surf' ? 4 : name === 'plate' ? 2 : 3));
  }

  /** The finished geometry. */
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.used('position'), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.used('normal'), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.used('color'), 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(this.used('surf'), 4));
    g.setAttribute('aPlate', new THREE.BufferAttribute(this.used('plate'), 2));
    g.setIndex(new THREE.BufferAttribute(this.used('index'), 1));
    // the sphere from the box: one pass over the vertices, not three
    g.computeBoundingBox();
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    return g;
  }
}

// a box's faces (axis, sign), and the corners of a face in order round it (wound to face out)
const BOX_FACES = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];
const CORNER = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const HALF = (axis, hx, hy, hz) => (axis === 0 ? hx : axis === 1 ? hy : hz);
const _f = [0, 0, 0], _rgb = [0, 0, 0];
const RIMS = [true, true, true, true];
/** Which quads of a sheet are there (room kept between sheets). */
let KEPT = new Uint8Array(4096);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

/** Every vertex moved by `m` (for setting a finished piece in place). */
export function transformKit(kit, m, from = 0, to = kit.n) {
  const e = m.elements, q = new THREE.Matrix3().getNormalMatrix(m).elements, P = kit.position, N = kit.normal;
  for (let i = from * 3; i < Math.min(to, kit.n) * 3; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    P[i] = e[0] * x + e[4] * y + e[8] * z + e[12]; P[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; P[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    const a = N[i], b = N[i + 1], c = N[i + 2];
    const nx = q[0] * a + q[3] * b + q[6] * c, ny = q[1] * a + q[4] * b + q[7] * c, nz = q[2] * a + q[5] * b + q[8] * c, l = Math.hypot(nx, ny, nz) || 1;
    N[i] = nx / l; N[i + 1] = ny / l; N[i + 2] = nz / l;
  }
  if (to < kit.n) return;
  for (const s of kit.solids) {
    if (s.m) s.m = _m.copy(m).multiply(s.m).clone();
    else s.c = _p.fromArray(s.c).applyMatrix4(m).toArray();
  }
}

let material = null;
/**
 * The material for everything built with a Kit. What a surface is made of comes with each vertex (`aSurf`: how
 * much may grow on it, how much light reaches it, its STUFF, how much paint is left) and where it is on its plate
 * or plank in metres (`aPlate`), so the detail is drawn on the surface itself, not projected onto it:
 *  - steel: plates six metres by one and a half, staggered, riveted along every seam and frame; paint flaking off
 *    in crisp-edged patches over rust in layers of orange, brown and black, pitted, and rust weeping down the
 *    sides from every seam;
 *  - wood: planks with their butts staggered, the grain running along them, the seams opened and the edges eaten
 *    by worm, pale and soft; any paint on it flaking off in the same way;
 *  - brass and bronze, gone green in patches; glass; and stone and bone (the rest).
 * Over all of it, the sea's own: a green film and white crust (worm tubes, barnacles, sponge) by depth and age,
 * the green going and the white staying as it gets deeper, and silt on whatever faces up. The relief of all of
 * it (rivets, laps, pits, blisters, grain, gaps, crust) is in metres and bends the normal by its true slope, and
 * the wet paint, metal and glass are smoother, so a torch catches them.
 */
export function thingMaterial() {
  if (material) return material;
  const detail = detailTexture();
  material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  material.name = 'seabed-things';
  const wp = positionWorld;
  const n = normalWorldGeometry.mul(faceDirection);
  const base = attribute('color', 'vec3'), surf = attribute('aSurf', 'vec4'), pm = attribute('aPlate', 'vec2');
  const T = (uv) => texture(detail, uv);
  // what it is made of
  const code = surf.z.add(0.1), stuff = floor(code), plain = step(0.3, code.sub(stuff));
  const steel = step(0.5, stuff).mul(step(stuff, 1.5)), wood = step(1.5, stuff).mul(step(stuff, 2.5));
  const brass = step(2.5, stuff).mul(step(stuff, 3.5)), glass = step(3.5, stuff);
  const stone = float(1).sub(steel).sub(wood).sub(brass).sub(glass);
  const grow = surf.x, keep = surf.w;
  // how big a pixel is here, in metres: detail finer than a few of them is let go rather than left to shimmer
  const px = max(fwidth(pm.x), fwidth(pm.y)).max(fwidth(wp.y).mul(0.7));
  const sharp = (lo, hi) => smoothstep(hi, lo, px);
  // noise laid on the surface, at a few sizes (one texture read each)
  const big = T(pm.mul(0.11)).b, mid = T(pm.mul(0.55).add(0.31)).b, small = T(pm.mul(2.7).add(0.57)).b;
  const cells = T(pm.mul(1.3).add(0.13)).g, fine = T(pm.mul(6.1)).a;

  // ---- plates and planks: which one, and how far to its edge
  const sRow = floor(pm.y.div(1.6)), sX = pm.x.div(6).add(sRow.mul(0.5));
  const sEdgeX = min(fract(sX), float(1).sub(fract(sX))).mul(6), sEdgeY = min(fract(pm.y.div(1.6)), float(1).sub(fract(pm.y.div(1.6)))).mul(1.6);
  const wRow = floor(pm.y.div(0.22)), wX = pm.x.div(4.3).add(fract(wRow.mul(0.37)));
  const wEdgeX = min(fract(wX), float(1).sub(fract(wX))).mul(4.3), wEdgeY = min(fract(pm.y.div(0.22)), float(1).sub(fract(pm.y.div(0.22)))).mul(0.22);
  const cell = mix(vec2(floor(sX), sRow), vec2(floor(wX), wRow), wood);
  const tone = fract(sin(dot(cell, vec2(12.9898, 78.233))).mul(43758.5453));
  const seamed = float(1).sub(plain).mul(steel.add(wood));
  const edge = mix(min(sEdgeX, sEdgeY), min(wEdgeX, wEdgeY), wood).add(float(1).sub(seamed).mul(9));

  // ---- steel
  // rivets: a double row either side of every seam, a single row up every frame (0.75 m), domes 11 mm across
  const rv = (along, off, gap) => { const t = fract(along.div(gap)).sub(0.5).mul(gap); return smoothstep(0.0115, 0.004, vec2(t, off).length()); };
  const frameOff = fract(pm.x.div(0.75)).sub(0.5).abs().sub(0.5).abs().mul(0.75);
  const rivets = max(max(rv(pm.x, sEdgeY.sub(0.045).abs(), 0.09), rv(pm.y, sEdgeX.sub(0.045).abs(), 0.09)), rv(pm.y, frameOff, 0.13))
    .mul(seamed).mul(steel).mul(sharp(0.004, 0.012));
  // the paint: gone in flakes with crisp edges, more of it left where `keep` is high
  // (ragged at every size, so it reads as flaking and not as a camouflage of blobs)
  const flakeAt = big.mul(0.32).add(mid.mul(0.28)).add(small.mul(0.24)).add(fine.mul(0.16)).add(keep.sub(0.5));
  const painted = smoothstep(0.49, 0.515, flakeAt).mul(step(0.01, keep));
  const lip = smoothstep(0.46, 0.49, flakeAt).mul(float(1).sub(painted));
  const pits = smoothstep(0.17, 0.07, cells).mul(smoothstep(0.4, 0.65, mid)).mul(smoothstep(0.3, 0.55, big)).mul(sharp(0.006, 0.02));
  // weeping down the side from the seam above, in streaks
  const side = float(1).sub(n.y.abs()).max(0);
  const across = wp.x.mul(n.z.negate()).add(wp.z.mul(n.x)).div(n.xz.length().max(0.2));
  const streaks = smoothstep(0.52, 0.78, T(vec2(across.mul(1.7), wp.y.mul(0.045))).b);
  const below = exp(float(1).sub(fract(pm.y.div(1.6))).mul(1.6).negate().div(0.7)).mul(seamed).add(0.35);
  const weep = streaks.mul(below).mul(side).mul(float(1).sub(keep.mul(0.3)));

  // ---- wood: pale, soft, grey-brown; the grain along the plank, its edges and seams eaten
  const grain = T(vec2(pm.x.mul(0.16), pm.y.mul(4.2)).add(tone)).r;
  const lines = smoothstep(0.06, 0.0, grain).mul(sharp(0.004, 0.012));
  const eaten = smoothstep(0.55, 0.85, small);
  const gapW = float(0.003).add(eaten.mul(0.014));
  const gap = smoothstep(gapW.add(px), gapW, edge).mul(seamed).mul(wood);
  const worm = smoothstep(0.11, 0.05, cells).mul(smoothstep(0.58, 0.8, mid.add(smoothstep(0.06, 0.0, edge).mul(0.3)))).mul(wood).mul(sharp(0.005, 0.015));
  // seams in steel: a dark line, and the plate edge proud of the one under it
  const seamLine = smoothstep(px.add(0.006), 0.006, edge).mul(steel).mul(seamed);

  // ---- what grows and settles on it
  const up = smoothstep(-0.3, 0.85, n.y);
  const shallow = smoothstep(-45, -12, wp.y), deep = smoothstep(-25, -120, wp.y), under = smoothstep(-12, -60, wp.y);
  const wet = smoothstep(-0.4, -2.5, wp.y);
  // a film of green and olive algae, where there is light, thickest on what faces up and with age
  const film = smoothstep(0.35, 0.75, mid.mul(0.55).add(up.mul(0.3)).add(grow.mul(0.45)).sub(0.15)).mul(grow).mul(shallow).mul(wet).mul(float(1).sub(glass.mul(0.7)));
  // deeper, a crust over nearly everything: hydroids, sponge, sea squirts, worm tubes, grey and buff and pale,
  // the plate and paint showing through it in patches
  const crust = smoothstep(0.42, 0.62, mid.mul(0.45).add(big.mul(0.35)).add(grow.mul(0.3)).add(under.mul(0.2)).sub(0.05)).mul(grow).mul(wet).mul(under.mul(0.6).add(deep.mul(0.15)).add(0.15)).mul(float(1).sub(glass.mul(0.8)));
  // white: worm tubes in squiggles, barnacles and sponge crust in spots; whiter and more of it the deeper
  const tubes = smoothstep(0.035, 0.01, T(pm.mul(2.3).add(0.7)).r).mul(sharp(0.002, 0.006));
  const spots = smoothstep(0.2, 0.08, T(pm.mul(0.9).add(0.21)).g).mul(smoothstep(0.45, 0.65, small));
  const white = max(tubes.mul(smoothstep(0.45, 0.7, big.add(grow.mul(0.2)))), spots.mul(smoothstep(0.5, 0.75, mid.add(deep.mul(0.25))))).mul(grow).mul(wet).mul(deep.mul(0.6).add(0.4));
  // a few muted spots of colour in the light (coralline, small sponges)
  const pick = T(pm.mul(0.083)).b;
  const bright = mix(mix(color('#8c6a66'), color('#9c7a4c'), smoothstep(0.45, 0.55, pick)), color('#6f6078'), smoothstep(0.62, 0.7, pick));
  const specks = smoothstep(0.76, 0.84, T(pm.mul(3.6)).b.add(up.mul(0.06))).mul(grow).mul(shallow).mul(wet).mul(0.35);
  // silt on everything facing up, more the deeper, lying in the hollows first
  const silt = smoothstep(0.35, 0.85, n.y).mul(deep.mul(0.7).add(0.3)).mul(smoothstep(0.3, 0.6, big.add(0.25).sub(edge.min(0.3)))).mul(grow.mul(0.6).add(0.4)).mul(wet);

  material.colorNode = Fn(() => {
    // rust in layers: orange through brown to black scale, pitted, and weeping down from the seams
    const rust = mix(mix(color('#4c3122'), color('#6b4128'), smoothstep(0.3, 0.75, mid)), color('#2b2019'), smoothstep(0.45, 0.8, small).mul(0.6)).toVar();
    rust.assign(mix(rust, color('#8a5230'), smoothstep(0.66, 0.85, fine).mul(smoothstep(0.5, 0.7, mid)).mul(0.5)));
    rust.mulAssign(float(1).sub(pits.mul(0.6)));
    const steelCol = mix(rust, base.mul(tone.mul(0.12).add(0.9)).mul(small.mul(0.2).add(0.8)), painted).toVar();
    steelCol.assign(mix(steelCol, color('#3a1e10'), lip.mul(0.5)));
    steelCol.assign(mix(steelCol, mix(color('#6c3a1c'), color('#43261a'), small), weep.mul(0.6)));
    // bare wood (a painted plank's own, under the paint, is the standard pale grey-brown)
    const woodBare = mix(base, color('#8e846f'), step(0.01, keep)).mul(mix(float(0.82), float(1.08), T(vec2(pm.x.mul(0.6), pm.y.mul(14))).a)).mul(tone.mul(0.16).add(0.9));
    const woodCol = mix(woodBare.mul(float(1).sub(lines.mul(0.18))), base.mul(tone.mul(0.08).add(0.95)), painted).toVar();
    woodCol.assign(mix(woodCol, color('#2a231b'), gap.mul(0.6).max(worm.mul(0.75))));
    const brassCol = mix(base, color('#4c7a66'), smoothstep(0.45, 0.7, mid).mul(0.75));
    const stoneCol = base.mul(mid.mul(0.24).add(0.88)).mul(fine.mul(0.18).add(0.91));
    const c = steelCol.mul(steel).add(woodCol.mul(wood)).add(brassCol.mul(brass)).add(base.mul(glass)).add(stoneCol.mul(stone)).toVar();
    // (the rivets' heads worn bright on top)
    c.mulAssign(float(1).sub(seamLine.mul(0.45)).add(rivets.mul(0.22)));
    c.assign(mix(c, mix(color('#6a7148'), color('#8b8a5e'), small).mul(fine.mul(0.2).add(0.85)), film.mul(0.55)));
    // (buff and grey, with sponge in muted orange, rose and yellow in patches, the colour a torch finds)
    const crustCol = mix(mix(color('#7d7668'), color('#a9a191'), small), mix(mix(color('#a8714a'), color('#a3847c'), smoothstep(0.4, 0.6, pick)), color('#a79a62'), smoothstep(0.66, 0.74, pick)), smoothstep(0.55, 0.7, cells.oneMinus().mul(0.5).add(mid.mul(0.5))).mul(0.7));
    c.assign(mix(c, crustCol.mul(fine.mul(0.25).add(0.82)), crust.mul(0.85)));
    c.assign(mix(c, color('#d7d2c4'), white.mul(0.85)));
    c.assign(mix(c, bright, specks));
    c.assign(mix(c, color('#a9a493').mul(fine.mul(0.12).add(0.92)), silt.mul(0.9)));
    return c.mul(surf.y);
  })();

  // ---- relief, in metres
  const steelH = rivets.mul(0.0055)
    .add(smoothstep(0.075, 0.04, edge).mul(0.0025).mul(seamed))
    .sub(seamLine.mul(0.002))
    .add(float(1).sub(painted).mul(small.mul(0.0035).add(mid.mul(0.002))).sub(pits.mul(0.0035)))
    .add(painted.mul(0.0007));
  const woodH = lines.mul(-0.0016).sub(gap.mul(0.008)).sub(worm.mul(0.005)).add(small.mul(0.003)).add(painted.mul(0.0006));
  const stoneH = smoothstep(0.35, 0.8, mid).mul(0.02).add(small.mul(0.008));
  const brassH = small.mul(0.0015);
  // (knobs of crust a few centimetres across: the texture's fine grain is a texel wide, far too steep to bend by)
  const growH = film.mul(small).mul(0.004).add(white.mul(spots).mul(0.006).mul(sharp(0.003, 0.01))).add(crust.mul(smoothstep(0.5, 0.1, cells).mul(0.005).add(small.mul(0.006))));
  const height = steelH.mul(steel).add(woodH.mul(wood)).add(stoneH.mul(stone)).add(brassH.mul(brass)).mul(float(1).sub(silt.mul(0.8))).add(growH).add(silt.mul(big).mul(0.01));
  material.normalNode = Fn(() => {
    // the surface gradient (Mikkelsen): the normal tilted by the height's true slope across the pixel
    const p = positionView, nv = normalView;
    const dpx = p.dFdx(), dpy = p.dFdy();
    const r1 = dpy.cross(nv), r2 = nv.cross(dpx);
    const det = dpx.dot(r1).mul(faceDirection);
    const grad = det.sign().mul(height.dFdx().mul(r1).add(height.dFdy().mul(r2)));
    return det.abs().mul(nv).sub(grad).normalize();
  })();

  // ---- how smooth: wet paint, metal and glass catch the light; rust, grain and growth do not
  material.roughnessNode = Fn(() => {
    const rough = float(0.9).toVar();
    rough.assign(mix(rough, mix(float(0.42), float(0.7), mid), painted.mul(steel.add(wood.mul(0.6)))));
    rough.assign(mix(rough, mix(float(0.28), float(0.75), smoothstep(0.45, 0.7, mid)), brass));
    rough.assign(mix(rough, float(0.07), glass));
    // (bone and pale stone: smooth where the water has worn them)
    rough.assign(mix(rough, mix(float(0.5), float(0.85), smoothstep(0.4, 0.65, mid)), stone.mul(step(0.55, base.g))));
    rough.assign(mix(rough, float(0.95), max(max(film, white), crust).mul(0.8).max(silt)));
    return rough;
  })();
  material.metalnessNode = brass.mul(float(1).sub(smoothstep(0.45, 0.7, mid))).mul(0.55);
  return material;
}
