// What lies on the island floor: leaf litter, fallen palm fronds, coconuts and husks, logs and branches,
// boulders and outcrops, bleached driftwood, and the shells, coral rubble and dried seagrass of the wrack line.
// Like the plants, each shape is a Kit built from a seed (and a level of detail where it matters).
import { noise3 } from '../core/noise.js';
import { Kit, lin, mixc, mulc, v3, add, sub, addS, scl, norm, cross, dirOf, UP, rand, dot } from './ground-kit.js';

const TAU = Math.PI * 2;

/** A patch of dead leaves and the odd twig, flat on the ground. Under every wood. */
export function litter(seed) {
  const r = rand(seed);
  const K = new Kit();
  // old leaves gone brown, tan and grey as they rot, and a good share lately fallen, still yellow, ochre and
  // rust: lighter than the dark humus they lie on (island.js), so the floor reads as covered
  const old = ['#6b5236', '#7d6040', '#8c6d45', '#5e4630', '#9a7a50', '#74603f', '#866f57', '#5a4a36'].map(lin);
  const fresh = ['#a0804a', '#b0904e', '#9a6c3e', '#a89656', '#8c5836', '#9c7a42', '#ae9a6a'].map(lin);
  const n = 64;
  for (let i = 0; i < n; i++) {
    // denser toward the middle, the odd leaf strayed further
    const a = r() * TAU, d = Math.pow(r(), 0.7) * 0.62;
    const P = v3(Math.cos(a) * d, 0.004 + i * 0.0003, Math.sin(a) * d);
    const dir = dirOf(r() * TAU, r.range(-0.06, 0.08));
    const nrm = norm(v3(r.range(-0.2, 0.2), 1, r.range(-0.2, 0.2)));
    const L = r.range(0.06, 0.13) * (r() < 0.15 ? 1.6 : 1);
    const col = r() < 0.3 ? r.pick(fresh) : r.pick(old);
    K.smallLeaf(P, dir, nrm, L, L * r.range(0.28, 0.5), mulc(col, r.range(0.8, 1.05)), { sway: 0, ao: r.range(0.7, 1), fold: r.range(0, 0.3), curl: r.range(0, 0.45) });
  }
  for (let i = 0; i < 3; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * 0.4;
    K.blade(v3(Math.cos(a) * d, 0.012, Math.sin(a) * d), {
      head: r() * TAU, elev: 0.02, length: r.range(0.15, 0.4), width: 0.009, curl: 0.05, segs: 1, colBase: lin('#5a4a3a'), colTip: lin('#6e5d4a'), sway: 0, up: 0.9, aoBase: 0.85,
    });
  }
  return K;
}

/** A fallen palm frond, brown and grey, lying along +x with its leaflets flat on the ground. */
export function frond(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const L = r.range(2.8, 3.8);
  const bend = r.range(-0.25, 0.25);
  const segs = [10, 5][lod];
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    pts.push(v3(t * L, 0.05 * (1 - t) * (1 - t) + 0.015, Math.sin(t * 2.2) * bend * L * 0.25));
  }
  const dry = mixc(lin('#8a7050'), lin('#a89470'), r());
  const grey = lin('#8e877a');
  K.tube(pts, (t) => 0.035 * (1 - t * 0.75), [4, 3][lod], mixc(lin('#6a5238'), dry, 0.5), { ao: () => 0.8, flat: 0.6 });
  const pairs = [42, 18][lod];
  for (let k = 0; k < pairs; k++) {
    const t = 0.18 + (k / pairs) * 0.8;
    const i = Math.min(segs - 1, Math.floor(t * segs));
    const f = t * segs - i;
    const p = add(scl(pts[i], 1 - f), scl(pts[i + 1], f));
    const d = norm(add(pts[i + 1], scl(pts[i], -1)));
    const side = norm(cross(d, UP));
    for (const s of [-1, 1]) {
      if (r() < 0.12) continue;
      const ll = r.range(0.42, 0.7) * Math.sin(Math.PI * (0.15 + t * 0.8));
      const ang = r.range(0.35, 0.65);
      const head = Math.atan2(d[2] * Math.cos(ang) + side[2] * s * Math.sin(ang), d[0] * Math.cos(ang) + side[0] * s * Math.sin(ang));
      const col = mixc(dry, grey, r() * 0.6);
      K.blade(add(p, v3(0, 0.004, 0)), {
        head, elev: r.range(-0.05, 0.05), length: ll, width: [0.03, 0.055][lod], curl: r.range(-0.15, 0.1), segs: lod ? 1 : 2,
        colBase: mulc(col, 0.9), colTip: mulc(col, 1.05), sway: 0.004, up: 0.85, aoBase: 0.85, taper: 0.5, twist: r.range(-0.6, 0.6),
      });
    }
  }
  return K;
}

/** One to four fallen coconuts, husked or green, and the odd split husk. */
export function coconuts(seed) {
  const r = rand(seed);
  const K = new Kit();
  const n = 1 + Math.floor(r() * 4);
  const kinds = [[lin('#5a3c22'), lin('#7e5a34')], [lin('#4f5e22'), lin('#7a8434')], [lin('#7a6a52'), lin('#9a8c72')], [lin('#6b4a2c'), lin('#9a7444')]];
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, d = i ? r.range(0.15, 0.4) : 0;
    const c = v3(Math.cos(a) * d, 0, Math.sin(a) * d);
    const [lo, hi] = r.pick(kinds);
    if (r() < 0.3) {
      // a split husk: a fibrous shell lying open
      K.lump(add(c, v3(0, 0.025, 0)), v3(0.13, 0.07, 0.1), (u, h) => mixc(mulc(lo, 0.8), lin('#b59a70'), h), { detail: 1, flatBottom: -0.3, ao: 0.85 });
    } else {
      const s = r.range(0.9, 1.15);
      K.lump(add(c, v3(0, 0.09 * s, 0)), v3(0.15 * s, 0.12 * s, 0.13 * s), (u, h) => mixc(lo, hi, h * 0.8 + 0.1 * (u[0] + 1)), {
        detail: 1, flatBottom: -0.75, ao: 0.9, bump: (u) => 1 + 0.05 * Math.sin(u[0] * 5 + i) * Math.sin(u[2] * 4 + u[1] * 3),
      });
    }
  }
  return K;
}

/** Bark on a tube, and the moss tag on the upper side. */
const barkCol = (base, r) => (t) => mulc(base, 0.85 + 0.3 * r());

/**
 * A fallen log along +x, length 1 and about 0.07 in radius (the instance stretches it: scale = length,
 * yScale = girth). Knobbly and a little bent; both ends broken, jagged, the end grain showing pale round a
 * rotten heart; a couple of capped branch stubs; bracket fungi along the shaded flank; moss where it faces up
 * (ground-material.js: tag 3 is mossy bark).
 */
export function log(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const segs = [16, 6][lod], sides = [12, 7][lod];
  const R = 0.07;
  const sag = r.range(-0.015, 0.01), kink = r.range(-0.04, 0.04), ph = r() * 10;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    pts.push(v3(t - 0.5, R * 0.72 + sag * Math.sin(Math.PI * t), kink * Math.sin(t * 3.1)));
  }
  // (weathered: greyer and paler than living bark)
  const bark = mixc(lin('#5e5244'), lin('#857563'), r());
  const radius = (t) => R * (1.08 - 0.2 * t) * (1 + 0.06 * Math.sin(t * 17 + seed) + 0.035 * Math.sin(t * 43 + ph));
  const rings = K.tube(pts, radius, sides, bark, { tag: 3, ao: () => 0.9, colAt: barkCol(bark, r) });
  // a triangle facing the way it should (the builders' windings differ)
  const face = (a, b, c, n) => {
    const P = (i) => [K.p[i * 3], K.p[i * 3 + 1], K.p[i * 3 + 2]];
    const x = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    if (x[0] * n[0] + x[1] * n[1] + x[2] * n[2] < 0) K.tri(a, c, b); else K.tri(a, b, c);
  };
  // a broken end: the bark torn back in teeth, the end grain pale round a dark, rotten heart
  const broken = (ring, centre, dx, reach) => {
    for (const i of ring) K.p[i * 3] += dx * (r() < 0.3 ? r.range(0.4, 1) : r.range(0, 0.25)) * reach;
    if (lod) return;
    const n = [dx, 0, 0], rot = r() < 0.6;
    const heart = rot ? lin('#2e2016') : lin('#8a6a48'), grain = mixc(lin('#a88a64'), lin('#c4aa82'), r()), rim = lin('#5c4430');
    const c = K.vert(add(centre, v3(dx * (rot ? -0.01 : 0.004), 0, 0)), n, heart, 0, 0.6, 0, 3, 0);
    const pos = (i) => [K.p[i * 3], K.p[i * 3 + 1], K.p[i * 3 + 2]];
    const mid = ring.map((i) => {
      const p = pos(i);
      const q = [centre[0] + dx * r.range(0, 0.35) * reach, centre[1] + (p[1] - centre[1]) * 0.62, centre[2] + (p[2] - centre[2]) * 0.62];
      return K.vert(q, n, mulc(grain, 0.85 + 0.25 * r()), 0, 0.85, 0.6, 3, 0);
    });
    const out = ring.map((i) => K.vert(pos(i), n, rim, 0, 0.8, 1, 3, 0));
    for (let k = 0; k < ring.length; k++) {
      const k1 = (k + 1) % ring.length;
      face(c, mid[k], mid[k1], n);
      face(mid[k], out[k], out[k1], n); face(mid[k], out[k1], mid[k1], n);
    }
  };
  const first = rings[0].slice(0, sides), last = rings[rings.length - 1].slice(0, sides);
  broken(first, pts[0], -1, 0.03);
  broken(last, pts[segs], 1, 0.05);
  if (lod === 0) {
    // branch stubs: from inside the log out through the bark, flared at the foot, broken off
    for (let k = 0; k < 2; k++) {
      const t = r.range(0.25, 0.8);
      const at = pts[Math.round(t * segs)];
      const dir = norm(v3(r.range(-0.2, 0.5), r.range(0.3, 1), r.sign() * r.range(0.4, 1)));
      const L = radius(t) + r.range(0.05, 0.12);
      const sp = [at, addS(at, dir, radius(t) * 0.85), addS(at, dir, (radius(t) + L) / 2), addS(at, dir, L)];
      const sr = K.tube(sp, (u) => R * 0.22 * (1 - u * 0.45) * (u < 0.34 ? 1 + (0.34 - u) * 1.6 : 1), 6, bark, { tag: 3, ao: () => 0.85 });
      const end = sr[sr.length - 1].slice(0, 6);
      const tip = K.vert(addS(sp[2], dir, R * 0.06), dir, lin('#8a7050'), 0, 0.8, 0, 3, 0);
      const ends = end.map((i) => K.vert([K.p[i * 3], K.p[i * 3 + 1], K.p[i * 3 + 2]], dir, lin('#7a6046'), 0, 0.8, 1, 3, 0));
      for (let q = 0; q < 6; q++) face(tip, ends[q], ends[(q + 1) % 6], dir);
    }
    // bracket fungi in tiers along the shaded flank: shelves, cream to ochre, banded on top, pale beneath (the
    // log is stretched by its length along x, so they are made short in x)
    const side = r.sign();
    const fungus = r.pick([lin('#d9cdb0'), lin('#c79a58'), lin('#e4dccb'), lin('#a8743c')]);
    const t0 = r.range(0.2, 0.6);
    for (let k = Math.floor(r.range(3, 8)); k > 0; k--) {
      const t = Math.min(0.95, t0 + r.range(0, 0.3));
      const at = pts[Math.min(segs, Math.round(t * segs))];
      const up = r.range(-0.15, 0.6), rr = radius(t) * 0.97;
      const out = [0, Math.sin(up) * 0.35, side * Math.cos(up)];
      const c = add(at, v3(r.range(-0.03, 0.03), Math.sin(up) * rr, side * Math.cos(up) * rr));
      const size = R * r.range(0.18, 0.4);
      const n = 8, topN = [], botN = [];
      const topC = K.vert(addS(addS(c, UP, size * 0.3), out, size * 0.15), UP, mulc(fungus, 0.55), 0, 0.85, 0, 3, 0);
      const botC = K.vert(addS(c, UP, -size * 0.06), [0, -1, 0], mulc(lin('#e8e0cc'), 0.8), 0, 0.6, 0, 3, 0);
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI, wob = 1 + 0.12 * Math.sin(i * 2.3 + k);
        const p = add(addS(c, out, Math.sin(a) * size * wob), v3(-Math.cos(a) * size * 0.6, 0, 0));
        const nt = norm(add(scl(UP, 0.8), scl(out, 0.4 * Math.sin(a))));
        topN.push(K.vert(p, nt, mixc(fungus, lin('#efe6d2'), 0.5), 0, 1, 1, 3, 0));
        botN.push(K.vert(p, [0, -1, 0], lin('#d8ccb2'), 0, 0.6, 1, 3, 0));
      }
      for (let i = 0; i < n; i++) { face(topC, topN[i], topN[i + 1], UP); face(botC, botN[i], botN[i + 1], [0, -1, 0]); }
    }
  }
  return K;
}

/** A dead branch, forked, lying along +x (length 1, scaled by the instance). */
export function branch(seed) {
  const r = rand(seed);
  const K = new Kit();
  const col = mixc(lin('#4c4034'), lin('#6e6252'), r());
  const pts = [];
  for (let i = 0; i <= 4; i++) pts.push(v3(i / 4 - 0.5, 0.014, Math.sin(i * 1.3 + seed) * 0.04));
  K.tube(pts, (t) => 0.016 * (1 - 0.5 * t), 4, col, { ao: () => 0.85, tag: 3 });
  for (let k = 0; k < 3; k++) {
    const i = 1 + Math.floor(r() * 3);
    const at = pts[i];
    const head = r.sign() * r.range(0.4, 0.9);
    const L = r.range(0.15, 0.35);
    const end = add(at, v3(Math.cos(head) * L, r.range(0, 0.03), Math.sin(head) * L));
    K.tube([at, add(scl(at, 0.5), scl(end, 0.5)), end], (t) => 0.009 * (1 - 0.6 * t), 3, col, { ao: () => 0.85 });
  }
  return K;
}

/**
 * A surface root: out from the foot of a trunk along +x (0 at the bark, 1 at its end), thick and humped where
 * it leaves the trunk, thinning as it snakes away and sinks back into the ground, a rootlet or two off it.
 * Its thickness is set by yScale (0.08 m at the trunk at yScale 1), its length by scale.
 */
export function root(seed) {
  const r = rand(seed);
  const K = new Kit();
  const bark = mixc(lin('#4a3c30'), lin('#6a5a48'), r());
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    pts.push(v3(t, 0.05 * (1 - t) * (1 - t) + 0.03 * Math.sin(Math.PI * t) - 0.02 * t, Math.sin(t * 4.2 + seed) * 0.05 * t));
  }
  K.tube(pts, (t) => 0.08 * (1 - 0.8 * t) * (1 + 0.06 * Math.sin(t * 19)), 6, bark, { colAt: (t) => mulc(bark, 0.85 + 0.25 * t), ao: (t) => 0.7 + 0.3 * t, tag: 3 });
  for (let k = 0; k < 2; k++) {
    const i = 2 + Math.floor(r() * 4), at = pts[i];
    const head = r.sign() * r.range(0.5, 1.1), L = r.range(0.15, 0.3);
    const end = add(at, v3(Math.cos(head) * L, -0.02, Math.sin(head) * L));
    K.tube([at, add(scl(at, 0.5), scl(end, 0.5)), end], (t) => 0.03 * (1 - i / 10) * (1 - 0.7 * t), 4, bark, { ao: () => 0.85 });
  }
  return K;
}

/** Bleached driftwood: a pale, smooth, twisted trunk with a stump of roots at one end. Length 1 along +x. */
export function driftwood(seed) {
  const r = rand(seed);
  const K = new Kit();
  const pale = mixc(lin('#9c9384'), lin('#c9c1b2'), r());
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    pts.push(v3(t - 0.5, 0.042 + 0.012 * Math.sin(t * 5 + seed), Math.sin(t * 3.1 + seed) * 0.06 + Math.sin(t * 9) * 0.008));
  }
  const rings = K.tube(pts, (t) => 0.042 * (1.3 - 0.6 * t) * (1 + 0.08 * Math.sin(t * 23)), 7, pale, { colAt: (t) => mulc(pale, 0.88 + 0.16 * Math.sin(t * 9 + seed)), ao: () => 0.95, tag: 4 });
  K.cap(rings[rings.length - 1], add(pts[8], v3(0.012, 0, 0)), [1, 0, 0], mulc(pale, 0.85), 4);
  // a stump of roots at the thick end, and a broken limb
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU + r.range(-0.3, 0.3);
    const dir = norm(v3(-0.5, Math.cos(a) * 0.9, Math.sin(a)));
    const L = r.range(0.07, 0.2);
    const end = addS(pts[0], dir, L);
    const mid = add(addS(pts[0], dir, L * 0.5), v3(0, 0, r.range(-0.03, 0.03)));
    K.tube([pts[0], mid, end], (t) => 0.022 * (1 - 0.75 * t), 4, mulc(pale, 0.92), { ao: () => 0.9, tag: 4 });
  }
  const at = pts[5];
  const limb = addS(at, norm(v3(0.5, 0.25, r.sign())), r.range(0.12, 0.22));
  K.tube([at, limb], (t) => 0.018 * (1 - 0.5 * t), 4, pale, { ao: () => 0.92, tag: 4 });
  return K;
}

/**
 * A boulder: an icosphere pushed about by noise and cut by a few planes into facets, settled into the
 * ground. kind: 'grey' (hill rock), 'coral' (pale, pitted limestone), 'dark'.
 */
export function rock(seed, lod, kind = 'grey') {
  const r = rand(seed);
  const K = new Kit();
  const cuts = [];
  for (let i = 0; i < 5; i++) cuts.push({ n: norm(v3(r.range(-1, 1), r.range(-0.4, 1), r.range(-1, 1))), d: r.range(0.72, 0.92) });
  const o = r() * 50;
  const bump = (u) => {
    let b = 1 + 0.2 * noise3(u[0] * 1.6 + o, u[1] * 1.6, u[2] * 1.6) + 0.07 * noise3(u[0] * 4.3, u[1] * 4.3 + o, u[2] * 4.3);
    for (const c of cuts) {
      const k = dot(u, c.n);
      if (k > 0.05) b = Math.min(b, c.d / k + 0.04 * noise3(u[0] * 8, u[1] * 8, u[2] * 8 + o));
    }
    return b;
  };
  const pal = {
    grey: [lin('#5f5a52'), lin('#8c867a'), lin('#4a463f')],
    coral: [lin('#a8a292'), lin('#d0cabb'), lin('#7c776a')],
    dark: [lin('#3e3b37'), lin('#5c5852'), lin('#2c2a27')],
  }[kind];
  const colAt = (u, h, n) => {
    const v = 0.5 + 0.5 * noise3(u[0] * 3 + o, u[1] * 3, u[2] * 3 - o);
    let c = mixc(pal[0], pal[1], v * 0.8 + h * 0.2);
    // dark streaks and pits, and a darker skirt where it meets the ground
    const pit = noise3(u[0] * 9 + o, u[1] * 9, u[2] * 9);
    if (pit > 0.25) c = mixc(c, pal[2], Math.min(1, (pit - 0.25) * 2.5));
    return mulc(c, 0.75 + 0.25 * Math.min(1, h * 1.6));
  };
  K.lump(v3(0, 0.28, 0), v3(0.62, 0.5, 0.55), colAt, { detail: [3, 2][lod], bump, ao: 1, aoBottom: 0.35, tag: 2, flatBottom: -0.55 });
  return K;
}

/** An outcrop: three to five boulders shouldering out of a hillside. Returns the kit and its footprint. */
export function outcrop(seed, lod, kind = 'grey') {
  const r = rand(seed);
  const K = new Kit();
  const parts = [];
  const n = 3 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, d = i ? r.range(0.7, 1.4) : 0;
    const s = i ? r.range(0.45, 0.85) : 1.1;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const sub = rock(seed * 7 + i * 13, lod, kind);
    const yaw = r() * TAU, sy = r.range(0.6, 1.1);
    const c = Math.cos(yaw) * s, sn = Math.sin(yaw) * s;
    K.append(sub, [c, 0, sn, 0, 0, s * sy, 0, 0, -sn, 0, c, 0, x, -0.12 * s, z, 1]);
    parts.push([x, z, 0.55 * s]);
  }
  K.footprint = parts;
  return K;
}

/**
 * A stretch of the wrack line, about 1.6 x 0.6 m along +x: shells, bits of coral, pumice and dried seagrass.
 */
export function wrack(seed) {
  const r = rand(seed);
  const K = new Kit();
  const shellCols = ['#efe6d6', '#e8c9b8', '#d9c09a', '#f4efe6', '#c9a88a', '#e0d2c0', '#b08a6a'].map(lin);
  for (let i = 0; i < 22; i++) {
    const P = v3(r.range(-0.8, 0.8), 0, r.range(-0.28, 0.28) * (1 - Math.abs(r() - 0.5)));
    const s = r.range(0.012, 0.035);
    const col = r.pick(shellCols);
    const long = r() < 0.5;
    K.lump(add(P, v3(0, s * 0.35, 0)), v3(s * (long ? 1.6 : 1), s * 0.6, s), (u, h) => mulc(col, 0.8 + 0.25 * h), { detail: 0, ao: 0.9, flatBottom: -0.5 });
  }
  const coral = lin('#e7e1d3');
  for (let i = 0; i < 4; i++) {
    const P = v3(r.range(-0.7, 0.7), 0.012, r.range(-0.22, 0.22));
    const head = r() * TAU;
    const end = add(P, v3(Math.cos(head) * 0.1, 0.004, Math.sin(head) * 0.1));
    K.tube([P, end], () => 0.009, 4, coral, { ao: () => 0.9 });
    for (let k = 0; k < 2; k++) {
      const h2 = head + r.sign() * r.range(0.5, 1.0);
      const from = add(scl(P, 0.5), scl(end, 0.5));
      K.tube([from, add(from, v3(Math.cos(h2) * 0.05, 0.01, Math.sin(h2) * 0.05))], () => 0.006, 3, coral, { ao: () => 0.9 });
    }
  }
  for (let i = 0; i < 3; i++) {
    const P = v3(r.range(-0.7, 0.7), 0, r.range(-0.2, 0.2));
    const s = r.range(0.02, 0.05);
    K.lump(add(P, v3(0, s * 0.4, 0)), v3(s, s * 0.7, s * 0.9), () => lin('#8f8c84'), { detail: 0, ao: 0.85 });
  }
  // the weed itself: low tangled mats of it, dark where it is still wet and gone gold-brown where it has dried,
  // each a cluster of small clumps with strands lying over and around it, and loose strands between
  const weed = [lin('#3a3020'), lin('#4a3c26'), lin('#2c2a1c'), lin('#6a5530'), lin('#7a6234'), lin('#3e3a22')];
  const mats = [];
  for (let i = 0; i < 4; i++) {
    const M = v3(r.range(-0.7, 0.7), 0, r.range(-0.12, 0.12)), len = r.range(0.12, 0.3), dry = r();
    mats.push(M);
    for (let k = 0; k < 4; k++) {
      const P = add(M, v3(r.range(-len, len), 0, r.range(-0.06, 0.06)));
      const s = r.range(0.022, 0.05);
      const col = mixc(r.pick(weed.slice(0, 3)), r.pick(weed.slice(3)), Math.min(1, dry + r.range(-0.3, 0.3)));
      K.lump(add(P, v3(0, s * 0.12, 0)), v3(s * r.range(1.1, 1.8), s * 0.4, s), (u, h) => mulc(col, 0.7 + 0.45 * h), { detail: 0, ao: 0.8, flatBottom: -0.3 });
    }
  }
  for (let i = 0; i < 70; i++) {
    const onMat = i < 42;
    const P = onMat ? add(r.pick(mats), v3(r.range(-0.3, 0.3), 0.01 + i * 0.0002, r.range(-0.07, 0.07))) : v3(r.range(-0.9, 0.9), 0.004 + i * 0.0002, r.range(-0.2, 0.2) * (1 - 0.5 * r()));
    K.blade(P, { head: r.range(-0.7, 0.7) + (r() < 0.5 ? 0 : Math.PI), elev: r.range(0, 0.03), length: r.range(0.08, 0.28), width: r.range(0.01, 0.022), curl: r.range(-0.2, 0.2), segs: 2, colBase: r.pick(weed), colTip: r.pick(weed), sway: 0, up: 1, aoBase: 0.9 });
  }
  // a stick or two the tide brought in
  for (let i = 0; i < 2; i++) {
    const P = v3(r.range(-0.6, 0.6), 0.012, r.range(-0.15, 0.15)), h = r() * TAU, L = r.range(0.2, 0.5);
    K.tube([P, add(P, v3(Math.cos(h) * L, 0.004, Math.sin(h) * L))], (t) => 0.012 * (1 - 0.4 * t), 4, mixc(lin('#8a8070'), lin('#b5ab98'), r()), { ao: () => 0.9 });
  }
  return K;
}
