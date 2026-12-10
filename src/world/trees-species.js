// Every kind of tree and tall plant on the islands, made in code. Each species makes a few seeded shapes; each
// shape has a skeleton (trunk, limbs, twigs, where the leaves sit), cheap to make, and is meshed at three
// levels of detail:
//   0  near   real branching, bark, leaf sprays on fixed cards, so a crown holds up from right underneath it
//   1  mid    trunk and main limbs, leaf clumps on cards that face the eye
//   2  far    a trunk and a handful of big clumps
// The skeleton also gives what the rest of the world needs to know without meshing anything: trunk circles to
// walk into, crown ellipsoids for shade, lines for palm shadows. No three.js here (it runs in a worker too).
import { rng } from '../core/noise.js';
import {
  Geo, KIND, add, sub, mul, adds, dot, cross, len, norm, lerp, dist, rot, perp, UP, smooth, clamp01, lin, mixc, scalec,
} from './trees-geo.js';
import { ATLAS_REGION as REG } from './trees-atlas.js';

const TAU = Math.PI * 2;
const GOLDEN = 2.39996;

function randomUnit(r) {
  const z = r.range(-1, 1), a = r() * TAU, s = Math.sqrt(1 - z * z);
  return [Math.cos(a) * s, z, Math.sin(a) * s];
}

/** Point and tangent at fraction t along a polyline. */
function along(pts, t) {
  const n = pts.length - 1;
  const f = Math.min(n - 1e-6, Math.max(0, t * n));
  const i = Math.floor(f), k = f - i;
  return { p: lerp(pts[i], pts[i + 1], k), d: norm(sub(pts[i + 1], pts[i])), i };
}

/** A curving path: starts along dir, turns toward up (gravity > 0) or down, wanders. */
function path(r, start, dir, length, segs, { gravity = 0, wander = 0, twist = null } = {}) {
  const pts = [start];
  let d = norm(dir), p = start;
  for (let i = 1; i <= segs; i++) {
    d = norm(adds(adds(d, UP, gravity / segs), randomUnit(r), wander / Math.sqrt(segs)));
    if (twist) d = norm(add(d, twist(i / segs)));
    p = adds(p, d, length / segs);
    pts.push(p);
  }
  return pts;
}

// ---------------------------------------------------------------------------------------------------------
// Crowns: where the leaves are, as one ellipsoid per lobe, for shading and for the world.

function crownOf(points, extra = 0) {
  if (!points.length) return { c: [0, 1, 0], r: 1, ry: 1 };
  let c = [0, 0, 0];
  for (const p of points) c = add(c, p);
  c = mul(c, 1 / points.length);
  let r = 0, ry = 0;
  for (const p of points) { r = Math.max(r, Math.hypot(p[0] - c[0], p[2] - c[2])); ry = Math.max(ry, Math.abs(p[1] - c[1])); }
  return { c, r: r + extra, ry: Math.max(ry + extra * 0.7, r * 0.35) };
}

/** Sun and sky exposure of a point in a crown: dark inside and underneath, light on the outer, upper shell. */
function crownLight(p, crown) {
  const q = [(p[0] - crown.c[0]) / crown.r, (p[1] - crown.c[1]) / crown.ry, (p[2] - crown.c[2]) / crown.r];
  const e = Math.min(1.2, len(q));
  const sky = 0.32 + 0.68 * smooth(0.15, 1.0, e) * (0.6 + 0.4 * smooth(-1, 0.7, q[1]));
  const sun = 0.22 + 0.78 * smooth(0.35, 1.0, e) * smooth(-0.95, 0.45, q[1]);
  return [sun, sky];
}

/** Normal for leaves: out of the crown, a little up, blended with the card's own. */
function crownNormal(p, crown, own = null, k = 0.3) {
  const o = norm([(p[0] - crown.c[0]) / crown.r, (p[1] - crown.c[1]) / crown.ry + 0.25, (p[2] - crown.c[2]) / crown.r]);
  if (!own) return o;
  const s = dot(own, o) < 0 ? -1 : 1;
  return norm(adds(o, own, k * s));
}

// ---------------------------------------------------------------------------------------------------------
// Branching: limbs that fork into branches and twigs. Each branch: { pts, rad (per point), level, tips }.

/**
 * Grows a branch and its children. o: { levels, children[level], angle[level], ratio[level], gravity[level],
 * wander, start (where children begin along a branch), segLen, twigsAlong }
 */
function grow(r, sk, start, dir, length, r0, r1, level, o) {
  const segs = Math.max(2, Math.min(9, Math.ceil(length / (o.segLen ?? 1.6))));
  const pts = path(r, start, dir, length, segs, { gravity: o.gravity[level] ?? 0, wander: o.wander ?? 0.2 });
  const rad = pts.map((_, i) => r0 + (r1 - r0) * (i / segs));
  const br = { pts, rad, level };
  sk.branches.push(br);
  if (level >= o.levels) {
    // the end of a twig and a few places back along it carry leaves
    const end = pts[pts.length - 1];
    const d = norm(sub(end, pts[pts.length - 2]));
    sk.tips.push({ p: end, d, level, w: 1 });
    const along2 = o.twigsAlong ?? 2;
    for (let k = 0; k < along2; k++) {
      const t = 0.45 + 0.5 * (k + r()) / along2;
      const a = along(pts, t);
      const side = norm(adds(rot(perp(a.d), a.d, r() * TAU), a.d, 0.6));
      sk.tips.push({ p: a.p, d: side, level, w: 0.75 });
    }
    return br;
  }
  const n = o.children[level];
  const phase = r() * TAU;
  for (let j = 0; j < n; j++) {
    const t = (o.start ?? 0.35) + (1 - (o.start ?? 0.35)) * ((j + r.range(0.1, 0.9)) / n);
    const a = along(pts, t);
    const side = rot(perp(a.d), a.d, phase + j * GOLDEN);
    const ang = (o.angle[level] ?? 0.7) * r.range(0.8, 1.2);
    let cd = norm(adds(mul(a.d, Math.cos(ang)), side, Math.sin(ang)));
    if (o.flatten) cd = norm([cd[0], cd[1] * (1 - (o.flatten[level] ?? 0)), cd[2]]);
    const cl = length * (o.ratio[level] ?? 0.55) * r.range(0.8, 1.15) * (1 - 0.35 * t);
    const cr = Math.max(o.minR ?? 0.012, (r0 + (r1 - r0) * t) * 0.62);
    grow(r, sk, adds(a.p, a.d, -cr * 0.5), cd, cl, cr, Math.max(o.minR ?? 0.012, cr * 0.35), level + 1, o);
  }
  // the end of a branch with children still carries a twig's worth of leaves
  sk.tips.push({ p: pts[pts.length - 1], d: norm(sub(pts[pts.length - 1], pts[pts.length - 2])), level, w: 0.8 });
  return br;
}

/** Wood for a skeleton at a level of detail: which branches, how many sides. */
function meshBranches(G, sk, lod, col, kind, H, { maxLevel = [9, 1, 0], sides = [[10, 7, 5, 4, 3], [6, 4, 3, 3, 3], [4, 3, 3, 3, 3]], minR = [0, 0.04, 0.12] } = {}) {
  for (const b of sk.branches) {
    if (b.level > maxLevel[lod]) continue;
    if (b.rad[0] < minR[lod]) continue;
    const s = sides[lod][Math.min(4, b.level)];
    const pts = lod === 2 && b.pts.length > 3 ? [b.pts[0], b.pts[Math.floor(b.pts.length / 2)], b.pts[b.pts.length - 1]] : b.pts;
    const rad = lod === 2 && b.pts.length > 3 ? [b.rad[0], b.rad[Math.floor(b.rad.length / 2)], b.rad[b.rad.length - 1]] : b.rad;
    G.tube(pts, (t, i) => rad[i], s, col, kind, (t) => {
      const y = lerp(pts[0], pts[pts.length - 1], t)[1];
      const sway = clamp01(Math.pow(Math.max(0, y) / H, 1.6)) * (0.7 + 0.1 * b.level);
      return [sway, b.level >= 2 ? 0.25 * t : 0, 0.55 + 0.25 * clamp01(y / H), 0.55 + 0.3 * clamp01(y / H)];
    }, { cap: b.level > 0 && lod === 0 });
  }
}

/**
 * Leaves for a skeleton's tips. o: { region, size, col, col2, crown, H, hang (twigs droop: needles), lift,
 * perTip, cards (fixed cards per cluster at near detail) }
 */
function meshLeaves(G, r, sk, lod, o) {
  const { crown, H } = o;
  const region = o.region;
  const tips = sk.tips;
  if (lod === 0) {
    for (const tip of tips) {
      const n = Math.max(1, Math.round((o.perTip ?? 1) * tip.w + r() * 0.5));
      for (let k = 0; k < n; k++) {
        const size = o.size * r.range(0.8, 1.15) * (0.75 + 0.25 * tip.w);
        // the spray reaches out from the twig: mostly level, a little up (or hanging, for ironwood)
        let out = norm([tip.d[0] + r.range(-0.4, 0.4), tip.d[1] * 0.4 + (o.lift ?? 0.25), tip.d[2] + r.range(-0.4, 0.4)]);
        if (o.hang) out = norm([tip.d[0] * 0.35, -1, tip.d[2] * 0.35]);
        const across = len(cross(out, UP)) > 0.1 ? norm(cross(out, UP)) : perp(out);
        const at = adds(tip.p, out, -size * 0.08);
        const [sun, sky] = crownLight(adds(at, out, size * 0.5), crown);
        const sway = clamp01(Math.pow(Math.max(0, at[1]) / H, 1.5)) * 0.9 + 0.1;
        const col = mixc(o.col, o.col2, r());
        const cards = o.cards ?? 2;
        for (let c = 0; c < cards; c++) {
          // the first card lies nearly flat, the second stands steeply across it
          const roll = c === 0 ? r.range(-0.45, 0.45) : r.sign() * r.range(0.9, 1.35);
          const U = rot(across, out, roll);
          const n0 = norm(cross(U, out));
          const ctr = adds(at, out, size * 0.5);
          const corners = [adds(adds(ctr, U, -size / 2), out, -size / 2), adds(adds(ctr, U, size / 2), out, -size / 2), adds(adds(ctr, U, size / 2), out, size / 2), adds(adds(ctr, U, -size / 2), out, size / 2)];
          const normals = corners.map((p) => crownNormal(p, crown, n0, 0.35));
          G.card(ctr, U, out, size, size * (o.aspect ?? 1), region, col, normals, [[sway * 0.85, 0.5, sun * 0.9, sky * 0.92], [sway, 1, sun, sky]], (o.fold ?? 0.12) * r.range(0.5, 1.2));
        }
      }
    }
    return;
  }
  // middle and far: clumps that face the eye, one for several tips (fewer, bigger)
  const keep = lod === 1 ? (o.midKeep ?? 0.45) : 0;
  if (lod === 1) {
    for (const tip of tips) {
      if (r() > keep) continue;
      const size = o.size * (o.midScale ?? 1.75) * r.range(0.85, 1.15);
      const out = o.hang ? [0, -1, 0] : norm([tip.d[0], tip.d[1] * 0.3 + 0.2, tip.d[2]]);
      const at = adds(tip.p, out, size * 0.25);
      const [sun, sky] = crownLight(at, crown);
      const sway = clamp01(Math.pow(Math.max(0, at[1]) / H, 1.5)) * 0.9 + 0.1;
      G.facing(at, crownNormal(at, crown), size, o.midRegion ?? region, r() * TAU, mixc(o.col, o.col2, r()), [sway, 0.6, sun, sky], 0.8, o.hang ? 1.3 : 1);
    }
    return;
  }
}

/** Far detail for a broadleaf crown: a dark core and big clumps over its surface. */
function farCrown(G, r, crown, o, n = 12) {
  const { c, r: R, ry } = crown;
  G.lump(c, [R * 0.62, ry * 0.62, R * 0.62], scalec(o.col, 0.55), KIND.CORE, [0.4, 0, 0.35, 0.4], 0, { region: REG.clump, under: 0.6 });
  for (let i = 0; i < n; i++) {
    const d = randomUnit(r);
    d[1] = d[1] * 0.75 + 0.2;
    const nd = norm(d);
    const p = [c[0] + nd[0] * R * 0.72, c[1] + nd[1] * ry * 0.72, c[2] + nd[2] * R * 0.72];
    const [sun, sky] = crownLight(adds(p, nd, R * 0.2), crown);
    const size = Math.max(R, ry) * r.range(0.85, 1.1);
    G.facing(p, crownNormal(p, crown), size, o.farRegion ?? REG.clump, r() * TAU, mixc(o.col, o.col2, r()), [0.5, 0.3, sun, sky], 0.9);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Pieces shared by several species.

/** Plank buttresses: thin curved fins from the trunk out across the ground. */
function buttresses(G, r, { n, h, reach, r0, col, H }) {
  const phase = r() * TAU;
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * TAU + r.range(-0.35, 0.35);
    const dir = [Math.cos(a), 0, Math.sin(a)];
    const side = [-dir[2], 0, dir[0]];
    const R = reach * r.range(0.6, 1.15), hb = h * r.range(0.6, 1.1);
    const wig = r.range(-0.5, 0.5);
    const steps = 7;
    const rows = [];
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      const out = r0 * 0.6 + f * R;
      const top = -0.25 + (hb + 0.25) * Math.pow(1 - f, 2.2) + 0.12 * (1 - f);
      const thick = 0.1 + 0.16 * (1 - f) + r0 * 0.1;
      const centre = adds([dir[0] * out, 0, dir[2] * out], side, Math.sin(f * 3 + wig) * 0.25 * f * R * 0.3);
      rows.push({ c: centre, top, thick });
    }
    // two faces and the top edge
    for (const sgn of [-1, 1]) {
      const inner = [], outer = [], ui = [], uo = [], ns = [], sh = [];
      const nrm = mul(side, sgn);
      for (const row of rows) {
        const p = adds(row.c, side, sgn * row.thick * 0.5);
        inner.push([p[0], -0.35, p[2]]);
        outer.push([p[0], row.top, p[2]]);
        const along = Math.hypot(row.c[0], row.c[2]) / 0.55;
        ui.push([along, 0]); uo.push([along, (row.top + 0.35) / 1.1]);
        ns.push(nrm);
        sh.push([0, 0, 0.45, 0.5 + 0.2 * (row.top / H)]);
      }
      const base = G.count;
      for (let k = 0; k < inner.length; k++) {
        G.vertex(inner[k], ns[k], ui[k][0], ui[k][1], col, KIND.BARK, [0, 0, 0.35, 0.4], [0, 1, 0, 0]);
        G.vertex(outer[k], ns[k], uo[k][0], uo[k][1], col, KIND.BARK, sh[k], [0, 1, 0, 0]);
      }
      for (let k = 0; k < inner.length - 1; k++) {
        const a = base + k * 2, b = a + 1, c = a + 2, d = a + 3;
        if (sgn > 0) G.idx.push(a, c, b, b, c, d); else G.idx.push(a, b, c, b, d, c);
      }
    }
    // the rounded top edge
    const L = [], R2 = [], ul = [], ur = [], nn = [], shs = [];
    for (const row of rows) {
      L.push([row.c[0] - side[0] * row.thick * 0.5, row.top, row.c[2] - side[2] * row.thick * 0.5]);
      R2.push([row.c[0] + side[0] * row.thick * 0.5, row.top, row.c[2] + side[2] * row.thick * 0.5]);
      ul.push([0, row.top]); ur.push([0.3, row.top]);
      nn.push(norm([dir[0] * 0.4, 1, dir[2] * 0.4]));
      shs.push([0, 0, 0.5, 0.6]);
    }
    const base = G.count;
    for (let k = 0; k < L.length; k++) {
      G.vertex(L[k], nn[k], ul[k][0], ul[k][1], col, KIND.BARK, shs[k], [dir[0], 0, dir[2], 0]);
      G.vertex(R2[k], nn[k], ur[k][0], ur[k][1], col, KIND.BARK, shs[k], [dir[0], 0, dir[2], 0]);
    }
    for (let k = 0; k < L.length - 1; k++) {
      const a = base + k * 2, b = a + 1, c = a + 2, d = a + 3;
      G.idx.push(a, c, b, b, c, d);
    }
  }
}

/** A woody liana: from a point on a limb, sagging down to the ground or hanging free. */
function liana(G, r, from, { toGround = true, H, col, lod, leafCol }) {
  const drop = from[1];
  const out = randomUnit(r);
  const end = toGround ? [from[0] + out[0] * drop * 0.35, -0.2, from[2] + out[2] * drop * 0.35] : [from[0] + out[0] * 0.6, from[1] - r.range(3, Math.max(3.5, drop * 0.7)), from[2] + out[2] * 0.6];
  const pts = [];
  const segs = lod === 0 ? 12 : 5;
  const sag = toGround ? r.range(0.5, 1.5) : 0;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = lerp(from, end, t);
    // a rope sags, and twists a little
    p[0] += Math.sin(t * 7 + drop) * 0.12 + out[2] * sag * Math.sin(t * Math.PI);
    p[2] += Math.cos(t * 5 + drop) * 0.12 - out[0] * sag * Math.sin(t * Math.PI);
    if (!toGround) p[1] = from[1] - (from[1] - end[1]) * t;
    pts.push(p);
  }
  const R = toGround ? r.range(0.035, 0.075) : r.range(0.015, 0.03);
  G.tube(pts, (t) => R * (1 - 0.3 * t), lod === 0 ? 5 : 3, col, KIND.SMOOTH, (t) => [0.35 + 0.4 * (toGround ? Math.sin(t * Math.PI) : t), 0.1, 0.4, 0.5], { around: 1 });
  if (lod === 0 && leafCol) {
    // a few leafy runners hanging off it
    for (let k = 0; k < 3; k++) {
      const a = along(pts, r.range(0.05, 0.6));
      const L2 = r.range(1.2, 2.6);
      const top = a.p, bot = adds(a.p, [0, -1, 0], L2);
      const w = 0.16;
      const side = norm([r.range(-1, 1), 0, r.range(-1, 1)]);
      const inner = [adds(top, side, -w), adds(bot, side, -w)];
      const outer = [adds(top, side, w), adds(bot, side, w)];
      const [u0, v0, du, dv] = REG.vine;
      const n = norm(cross(side, UP));
      G.strip(inner, outer, [[u0, v0], [u0 + du * 0.5, v0]], [[u0, v0 + dv], [u0 + du * 0.5, v0 + dv]], [n, n], leafCol, [[0.4, 0.6, 0.4, 0.45], [0.7, 1, 0.35, 0.4]]);
    }
  }
}

/** Bird's nest fern: a shuttlecock of glossy straps sitting in a fork. */
function epiphyte(G, r, at, size, col) {
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + r.range(-0.2, 0.2);
    const d = norm([Math.cos(a), r.range(0.6, 1.1), Math.sin(a)]);
    const side = norm(cross(d, UP));
    const L = size * r.range(0.8, 1.1);
    const pts = [at, adds(adds(at, d, L * 0.5), UP, 0.05), adds(adds(at, d, L), UP, -L * 0.25)];
    const w = size * 0.11;
    const [u0, v0, du, dv] = REG.strap;
    G.strip(pts.map((p) => adds(p, side, -w)), pts.map((p) => adds(p, side, w)),
      pts.map((_, k) => [u0 + du * (0.02 + 0.47 * k), v0 + dv * 0.1]), pts.map((_, k) => [u0 + du * (0.02 + 0.47 * k), v0 + dv * 0.9]),
      pts.map(() => norm(add(cross(side, d), [0, 0.5, 0]))), col, pts.map((_, k) => [0.3, 0.3 * k, 0.5, 0.55]));
  }
}

// ---------------------------------------------------------------------------------------------------------
// Colours (linear).

const C = {
  leaf: lin('#3d6a24'), leaf2: lin('#5a8430'), leafDark: lin('#2c5220'), leafDark2: lin('#46702a'),
  leafBright: lin('#5c8f2e'), leafBright2: lin('#87a83c'), leafBlue: lin('#3f6b3a'), leafBlue2: lin('#5d7f46'),
  needle: lin('#4a6a32'), needle2: lin('#6d8040'), silver: lin('#8aa088'), silver2: lin('#a8b8a0'),
  lettuce: lin('#5a8a2c'), lettuce2: lin('#80a83e'), mangrove: lin('#2f5a24'), mangrove2: lin('#4d7a30'),
  frond: lin('#4a7323'), frond2: lin('#6a8e2c'), frondOld: lin('#97943a'),
  bark: lin('#6b5d4e'), barkDark: lin('#4f4439'), barkGrey: lin('#8c857a'), barkPale: lin('#a39b8c'), barkRed: lin('#7a5a46'),
  palm: lin('#b3a690'), palmGrey: lin('#9c9a92'), fibre: lin('#4a3826'), boot: lin('#6a5a3e'),
  dead: lin('#a8a196'), banana: lin('#6f8a3a'), bananaStem: lin('#7d8a4a'), papayaStem: lin('#9aa088'),
  bamboo: lin('#9aa548'), bambooOld: lin('#b0a060'), crownshaft: lin('#6f8d48'), liana: lin('#5e5240'),
};

const leafSet = {
  canopy: [C.leaf, C.leaf2], dark: [C.leafDark, C.leafDark2], bright: [C.leafBright, C.leafBright2], blue: [C.leafBlue, C.leafBlue2],
};

// ---------------------------------------------------------------------------------------------------------
// The species. Each: make(seed, v) => { meta, build(lod) => Geo }.

/** Broadleaf trees from one recipe: a trunk, limbs, branches and twigs with leaf sprays at their ends. */
function broadleaf(seed, P) {
  const r = rng(seed);
  const H = P.height;
  const sk = { branches: [], tips: [] };
  const extras = { lianas: [], epis: [], fruit: [] };
  const stems = P.stems ?? 1;
  const trunkTops = [];
  for (let s = 0; s < stems; s++) {
    const lean = (P.lean ?? 0.05) + (stems > 1 ? r.range(0.35, 0.8) : 0);
    const la = r() * TAU + s * (TAU / stems);
    const dir = norm([Math.sin(lean) * Math.cos(la), Math.cos(lean), Math.sin(lean) * Math.sin(la)]);
    const bole = H * (P.bole ?? 0.4) * (stems > 1 ? r.range(0.5, 0.8) : 1);
    const start = stems > 1 ? [Math.cos(la) * 0.12, -0.4, Math.sin(la) * 0.12] : [0, -0.4, 0];
    const tPts = path(r, start, dir, bole + 0.4, Math.max(3, Math.round(bole / 1.5)), { gravity: P.trunkGravity ?? 0.15, wander: P.trunkWander ?? 0.12 });
    const r0 = P.trunkR * (stems > 1 ? 0.7 : 1);
    const rTop = r0 * (P.taper ?? 0.72);
    sk.branches.push({ pts: tPts, rad: tPts.map((_, i) => r0 + (rTop - r0) * (i / (tPts.length - 1)) + (i === 0 ? r0 * 0.25 : 0)), level: 0, trunk: true });
    const top = tPts[tPts.length - 1];
    trunkTops.push({ p: top, d: norm(sub(top, tPts[tPts.length - 2])), r: rTop });
    if (P.leader) {
      // monopodial: the trunk carries on to the top with tiers of level branches (sea almond, ironwood)
      const rest = H - bole;
      const lPts = path(r, top, [0, 1, 0], rest * 0.92, Math.max(3, Math.round(rest / 1.5)), { gravity: 0.2, wander: 0.08 });
      sk.branches.push({ pts: lPts, rad: lPts.map((_, i) => rTop * (1 - 0.85 * (i / (lPts.length - 1)))), level: 1 });
      const tiers = P.tiers;
      for (let t = 0; t < tiers; t++) {
        const f = (t + 0.2) / tiers;
        const a = along(lPts, f);
        const per = P.perTier + (r() < 0.5 ? 1 : 0);
        const phase = r() * TAU;
        for (let j = 0; j < per; j++) {
          const az = phase + (j / per) * TAU + r.range(-0.3, 0.3);
          const tilt = P.tierAngle * r.range(0.85, 1.15);
          const d = norm([Math.cos(az) * Math.sin(tilt), Math.cos(tilt), Math.sin(az) * Math.sin(tilt)]);
          const L = P.tierLen * H * (1 - f * 0.65) * r.range(0.8, 1.15);
          grow(r, sk, a.p, d, L, rTop * (1 - 0.7 * f) * 0.65, 0.03, 2, P.branching);
        }
      }
      continue;
    }
    const limbs = P.limbs + (r() < 0.5 ? 1 : 0) - (stems > 1 ? 1 : 0);
    const phase = r() * TAU;
    for (let j = 0; j < limbs; j++) {
      const az = phase + j * (TAU / limbs) + r.range(-0.35, 0.35);
      const ang = P.limbAngle * r.range(0.8, 1.2);
      const d = norm(add(mul([Math.cos(az), 0, Math.sin(az)], Math.sin(ang)), mul(UP, Math.cos(ang))));
      const L = (H - bole) * P.limbLen * r.range(0.8, 1.15);
      grow(r, sk, adds(top, [0, -1, 0], rTop * 0.6 * (j % 2)), d, L, rTop * r.range(0.55, 0.75), rTop * 0.2, 1, P.branching);
    }
  }
  const crown = crownOf(sk.tips.map((t) => t.p), P.size * 0.5);
  // lianas, epiphytes and fruit hang off the limbs
  const limbs1 = sk.branches.filter((b) => b.level === 1 || b.level === 2);
  for (let i = 0; i < (P.lianas ?? 0); i++) {
    const b = r.pick(limbs1);
    if (!b) break;
    extras.lianas.push({ p: along(b.pts, r.range(0.3, 0.8)).p, ground: r() < 0.6 });
  }
  for (let i = 0; i < (P.epiphytes ?? 0); i++) {
    const b = r() < 0.4 ? sk.branches[0] : r.pick(limbs1);
    if (!b) break;
    extras.epis.push({ p: along(b.pts, b.trunk ? r.range(0.5, 1) : r.range(0.05, 0.3)).p, s: r.range(0.6, 1.0) });
  }
  for (let i = 0; i < (P.fruit ?? 0); i++) {
    const t = r.pick(sk.tips);
    extras.fruit.push(adds(t.p, [0, -1, 0], r.range(0.1, 0.3)));
  }
  const trunkR = P.trunkR * (stems > 1 ? 0.7 : 1);
  const trunks = stems > 1 ? sk.branches.filter((b) => b.trunk).map((b) => [b.pts[1][0], b.pts[1][2], trunkR * 1.1]) : [[0, 0, P.buttress ? P.buttress.reach * 0.75 + trunkR : trunkR * 1.25]];
  const leaves = P.leaves;
  return {
    meta: { height: H, crowns: [{ ...crown, k: P.shade ?? 0.85 }], trunks, reach: crown.r, lines: [] },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 31 + lod * 7 + 1);
      if (lod === 0 && P.buttress) buttresses(G, rr, { ...P.buttress, r0: trunkR, col: P.bark, H });
      meshBranches(G, sk, lod, P.bark, P.barkKind ?? KIND.BARK, H, P.wood);
      if (lod < 2) {
        meshLeaves(G, rr, sk, lod, { ...leaves, crown, H });
        if (lod === 0) {
          for (const l of extras.lianas) liana(G, rr, l.p, { toGround: l.ground, H, col: C.liana, lod, leafCol: mixc(C.leaf, C.leafBright, 0.5) });
          for (const e of extras.epis) epiphyte(G, rr, e.p, e.s, lin('#6f9a3a'));
          for (const f of extras.fruit) G.lump(f, [P.fruitSize ?? 0.1, (P.fruitSize ?? 0.1) * 1.1, P.fruitSize ?? 0.1], P.fruitCol ?? lin('#7f9a3a'), KIND.PLAIN, [0.6, 0.2, 0.6, 0.6], 0);
        } else {
          for (const l of extras.lianas) if (l.ground) liana(G, rr, l.p, { toGround: true, H, col: C.liana, lod });
        }
      } else farCrown(G, rr, crown, { col: leaves.col, col2: leaves.col2, farRegion: leaves.farRegion }, P.farCards ?? 12);
      return G;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Palms.

/** Fronds for any feather palm: strips of leaflets either side of a curving midrib. */
function frondStrips(G, r, C0, fronds, { k, crownLow, leafLen = 1, region = REG.frond, rachis = false, rachisCol = null }) {
  for (const f of fronds) {
    const { P, col, isDead, age, droop0 } = f;
    const [u0, v0, du, dv] = isDead ? REG.dead : region;
    for (const side of [-1, 1]) {
      const inner = [], outer = [], uin = [], uout = [], ns = [], sh = [];
      for (let i = 0; i <= k; i++) {
        const t = i / k;
        const T = norm(sub(P[Math.min(k, i + 1)], P[Math.max(0, i - 1)]));
        let S0 = cross(T, UP);
        if (len(S0) < 1e-3) S0 = cross(f.dir, UP);
        S0 = norm(S0);
        const N = norm(cross(S0, T));
        const S = mul(S0, side);
        const droop = droop0 + 0.45 * t;
        const D = norm(adds(mul(S, Math.cos(droop)), N, -Math.sin(droop)));
        const l = f.leafLen * smooth(0.02, 0.2, t) * (1 - 0.62 * t * t);
        inner.push(adds(P[i], S, 0.02));
        outer.push(adds(adds(P[i], D, l), T, l * 0.3));
        const u = u0 + (0.01 + t * 0.98) * du;
        uin.push([u, v0 + dv * 0.004]);
        uout.push([u, v0 + dv * 0.995]);
        ns.push(norm(adds(norm(sub(P[i], crownLow)), UP, 0.3)));
        const sway = 0.5 + 0.5 * Math.pow(t, 1.4) * (isDead ? 0.4 : 0.8 + 0.4 * age);
        const ao = (0.55 + 0.45 * smooth(0, 0.5, t)) * (isDead ? 0.85 : 1 - 0.3 * age);
        sh.push([sway, Math.pow(t, 1.2) * (isDead ? 0.3 : 1), ao, ao]);
      }
      G.strip(inner, outer, uin, uout, ns, col, sh, KIND.LEAF, 'inner');
    }
    if (rachis) G.tube(P, (t) => 0.045 * (1 - 0.8 * t), 3, rachisCol ?? col, KIND.PLAIN, (t) => [0.5 + 0.4 * t, 0.2 * t, 0.6, 0.6], { around: 1 });
  }
  void C0;
}

/** Midrib paths for a crown of feather fronds, with ages (young ones point up, old ones hang). */
function frondPaths(r, C0, { fronds, dead = 0, k, len: L0, bend = 1, up = 1.0, spread = 1.6 }) {
  const out = [];
  const total = fronds + dead;
  for (let f = 0; f < total; f++) {
    const isDead = f >= fronds;
    const age = isDead ? 1 : f / Math.max(1, fronds - 1);
    const phi = f * GOLDEN + r.range(-0.22, 0.22);
    const dir = [Math.cos(phi), 0, Math.sin(phi)];
    const elev = isDead ? r.range(-1.42, -1.12) : up - spread * Math.pow(age, 0.85) + r.range(-0.12, 0.12);
    const L = isDead ? L0 * r.range(0.6, 0.8) : L0 * (0.55 + 0.45 * Math.sin(Math.min(1, 0.2 + age * 1.2) * Math.PI / 2)) * r.range(0.9, 1.08);
    const bendTotal = isDead ? 0.12 : (0.55 + 0.95 * age + r.range(-0.12, 0.12)) * bend;
    const P = [];
    let q = adds(adds(C0, dir, 0.14), UP, 0.06);
    for (let i = 0; i <= k; i++) {
      P.push(q);
      const t = (i + 0.5) / k;
      const ang = elev - bendTotal * Math.pow(t, 1.4);
      q = adds(adds(q, dir, (Math.cos(ang) * L) / k), UP, (Math.sin(ang) * L) / k);
    }
    out.push({ P, dir, isDead, age, L });
  }
  return out;
}

function trunkCurve(r, height, lean, curve, segs) {
  const pts = [[0, -0.6, 0], [0, 0, 0]];
  let p = [0, 0, 0];
  const wob = r.range(-0.1, 0.1);
  const dl = height / segs;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const a = lean * (1 - curve * t);
    p = [p[0] + Math.sin(a) * dl, p[1] + Math.cos(a) * dl, p[2] + Math.sin(t * Math.PI * 1.4) * wob * dl];
    pts.push(p);
  }
  return pts;
}

/** Coconut palm leaning toward +x. */
function coconut(seed, { height, lean, curve = 0.6, fronds = 24, dead = 1, nuts = 8 }) {
  const r = rng(seed);
  const pts = trunkCurve(r, height, lean, curve, 14);
  const n = pts.length;
  const C0 = pts[n - 1];
  const crownLow = adds(C0, UP, -1.1);
  const paths = frondPaths(r, C0, { fronds, dead, k: 7, len: 5.0 });
  const tips = paths.map((f) => f.P[f.P.length - 1]);
  const nutList = [];
  const bunches = nuts > 0 ? 2 + (r() < 0.5 ? 1 : 0) : 0;
  const nutCols = [lin('#6d8a2a'), lin('#9c9a32'), lin('#c09232'), lin('#7a5532')];
  for (let b = 0; b < bunches; b++) {
    const psi = r() * TAU;
    const col = r.pick(nutCols);
    const count = Math.max(2, Math.round(nuts / bunches + r.range(-1, 1)));
    for (let j = 0; j < count; j++) {
      const a = psi + r.range(-0.45, 0.45), out = r.range(0.24, 0.42);
      nutList.push({ p: add(C0, [Math.cos(a) * out, r.range(-0.62, -0.3), Math.sin(a) * out]), s: r.range(0.12, 0.15), col });
    }
  }
  const frondCols = paths.map((f) => (f.isDead ? mixc(lin('#7a5c3c'), lin('#a6875a'), r()) : mixc(mixc(C.frond, C.frond2, r()), C.frondOld, f.age * f.age * 0.3)));
  const H = C0[1];
  const crown = { c: adds(C0, UP, -0.4), r: 4.2, ry: 1.6 };
  const lines = [];
  for (let k = 2; k < n; k += 4) lines.push([...pts[Math.max(1, k - 4)], ...pts[k], 0.17, 0.75]);
  lines.push([...pts[Math.max(1, n - 5)], ...pts[n - 1], 0.17, 0.75]);
  for (let i = 0; i < tips.length; i += 3) lines.push([...C0, ...tips[i], 0.42, 0.5]);
  return {
    meta: { height: H, crowns: [{ ...crown, k: 0.35 }], trunks: [[0, 0, 0.26]], reach: 4.5, lines, palm: true },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 13 + lod);
      const sides = [10, 6, 4][lod];
      const tp = lod === 2 ? [pts[0], pts[4], pts[9], pts[n - 1]] : lod === 1 ? pts.filter((_, i) => i % 2 === 0 || i === n - 1) : pts;
      G.tube(tp, (t) => 0.14 + 0.15 * Math.exp(-t * height / 0.75) + 0.025 * (1 - t), sides, C.palm, KIND.PALM,
        (t) => [Math.pow(t, 1.5) * 0.8, 0, 0.75 + 0.2 * smooth(0, 0.12, t) - 0.2 * smooth(0.85, 1, t), 0.75 + 0.2 * t]);
      // the fibrous boot the fronds spring from
      const Tt = norm(sub(pts[n - 1], pts[n - 2]));
      G.lump(adds(C0, Tt, -0.1), [0.27, 0.42, 0.27], C.boot, KIND.FIBRE, [0.8, 0, 0.55, 0.55], lod === 0 ? 1 : 0);
      if (lod === 0) {
        frondStrips(G, rr, C0, paths.map((f, i) => ({ ...f, col: frondCols[i], leafLen: f.isDead ? 0.62 : 1.0 * rr.range(0.9, 1.1), droop0: f.isDead ? 1.25 : 0.5 + 0.4 * f.age + rr.range(-0.08, 0.08) })), { k: 7, crownLow, rachis: true, rachisCol: lin('#8a8a4a') });
        for (const nut of nutList) G.lump(nut.p, [nut.s, nut.s * 1.1, nut.s], nut.col, KIND.PLAIN, [0.8, 0.1, 0.5, 0.5], 1);
      } else {
        const keep = lod === 1 ? paths.filter((f, i) => !f.isDead || i % 2 === 0) : paths.filter((f, i) => !f.isDead && i % 3 !== 2);
        const kk = lod === 1 ? 3 : 2;
        const reduced = keep.map((f) => {
          const idx = Array.from({ length: kk + 1 }, (_, i) => Math.round((i / kk) * (f.P.length - 1)));
          return { ...f, P: idx.map((i) => f.P[i]), col: frondCols[paths.indexOf(f)], leafLen: f.isDead ? 0.62 : 1.05, droop0: f.isDead ? 1.25 : 0.55 + 0.4 * f.age };
        });
        frondStrips(G, rr, C0, reduced, { k: kk, crownLow });
      }
      return G;
    },
  };
}

/** Areca (betel) palm: a slender ringed stem, a green crownshaft and a small crown of arching fronds. */
function areca(seed, { height, stems = 1 }) {
  const r = rng(seed);
  const parts = [];
  for (let s = 0; s < stems; s++) {
    const h = height * (s === 0 ? 1 : r.range(0.55, 0.85));
    const lean = s === 0 ? r.range(0.02, 0.08) : r.range(0.08, 0.2);
    const pts = trunkCurve(r, h, lean, 0.3, 10).map((p) => rot(p, UP, s * 2.1 + r() * 0.5));
    const base = s === 0 ? [0, 0, 0] : [Math.cos(s * 2.1) * 0.35, 0, Math.sin(s * 2.1) * 0.35];
    const P = pts.map((p) => add(p, base));
    const top = P[P.length - 1];
    const shaftTop = adds(top, UP, 1.0);
    const C0 = shaftTop;
    const paths = frondPaths(r, C0, { fronds: 8, dead: 0, k: 5, len: 2.6, bend: 0.8, up: 1.25, spread: 1.4 });
    parts.push({ P, top, C0, paths, cols: paths.map(() => mixc(C.frond, C.leafBright2, r() * 0.6)) });
  }
  const H = parts[0].C0[1];
  const crown = { c: parts[0].C0, r: 2.2, ry: 1.2 };
  return {
    meta: { height: H, crowns: parts.map((p) => ({ c: p.C0, r: 2.2, ry: 1.2, k: 0.3 })), trunks: parts.map((p) => [p.P[1][0], p.P[1][2], 0.14]), reach: 2.5, lines: parts.flatMap((p) => [[...p.P[1], ...p.top, 0.09, 0.6]]), palm: true },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 17 + lod);
      for (const part of parts) {
        const tp = lod === 0 ? part.P : [part.P[0], part.P[Math.floor(part.P.length / 2)], part.top];
        G.tube(tp, (t) => 0.1 - 0.025 * t + (t < 0.05 ? 0.03 : 0), [8, 5, 3][lod], C.palmGrey, KIND.RINGED, (t) => [Math.pow(t, 1.5) * 0.8, 0, 0.7, 0.75]);
        G.tube([part.top, adds(part.top, UP, 0.5), part.C0], (t) => 0.115 - 0.03 * t * t, [8, 5, 3][lod], C.crownshaft, KIND.SMOOTH, () => [0.85, 0, 0.7, 0.75], { around: 1 });
        if (lod < 2) {
          const kk = lod === 0 ? 5 : 3;
          const fr = part.paths.map((f, i) => {
            const idx = Array.from({ length: kk + 1 }, (_, j) => Math.round((j / kk) * (f.P.length - 1)));
            return { ...f, P: idx.map((j) => f.P[j]), col: part.cols[i], leafLen: 0.55, droop0: 0.75 + 0.3 * f.age };
          });
          frondStrips(G, rr, part.C0, fr, { k: kk, crownLow: adds(part.C0, UP, -0.6), rachis: lod === 0, rachisCol: C.crownshaft });
        } else {
          for (const f of part.paths) G.facing(adds(f.P[3], UP, -0.2), norm(adds(f.dir, UP, 0.5)), 1.6, REG.bamboo, rr() * TAU, part.cols[0], [0.8, 0.5, 0.8, 0.8], 0.8);
        }
      }
      void crown;
      return G;
    },
  };
}

/** Fan palm: a grey ringed trunk and a round crown of pleated fans on long stalks; some keep a skirt of dead fans. */
function fanpalm(seed, { height, leaves = 22, skirt = 0 }) {
  const r = rng(seed);
  const pts = trunkCurve(r, height, r.range(0.02, 0.1), 0.4, 10);
  const top = pts[pts.length - 1];
  const fans = [];
  for (let i = 0; i < leaves + skirt; i++) {
    const dead = i >= leaves;
    const age = dead ? 1 : i / (leaves - 1);
    const phi = i * GOLDEN + r.range(-0.2, 0.2);
    const dir = [Math.cos(phi), 0, Math.sin(phi)];
    const elev = dead ? -1.35 : 1.25 - 1.7 * age + r.range(-0.1, 0.1);
    const pl = dead ? 0.4 : r.range(1.3, 1.9) * (0.7 + 0.3 * age);
    const pd = norm(adds(mul(dir, Math.cos(elev)), UP, Math.sin(elev)));
    const mid = adds(adds(top, pd, pl * 0.5), UP, dead ? 0 : pl * 0.06);
    const end = adds(dead ? adds(top, [0, -1, 0], 0.4) : top, pd, pl);
    fans.push({ dead, age, dir, pd, stalk: [adds(top, pd, 0.1), mid, end], R: dead ? r.range(0.9, 1.1) : r.range(0.95, 1.25), spin: r.range(-0.3, 0.3) });
  }
  const H = top[1] + 1.2;
  const crown = { c: adds(top, UP, 0.4), r: 2.8, ry: 1.8 };
  const lines = [[...pts[1], ...top, 0.2, 0.7]];
  return {
    meta: { height: H, crowns: [{ ...crown, k: 0.6 }], trunks: [[0, 0, 0.24]], reach: 3, lines, palm: true },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 19 + lod);
      const tp = lod === 0 ? pts : [pts[0], pts[5], top];
      G.tube(tp, (t) => 0.2 - 0.04 * t + (t < 0.04 ? 0.06 : 0), [9, 5, 4][lod], C.palmGrey, KIND.RINGED, (t) => [Math.pow(t, 1.5) * 0.7, 0, 0.7, 0.75]);
      G.lump(adds(top, UP, 0.15), [0.3, 0.45, 0.3], C.fibre, KIND.FIBRE, [0.8, 0, 0.5, 0.5], 0);
      const [u0, v0, du, dv] = REG.fan;
      for (const f of fans) {
        if (lod === 2 && (f.dead || rr() < 0.4)) continue;
        if (lod === 1 && f.dead && rr() < 0.5) continue;
        const col = f.dead ? mixc(lin('#8a6a42'), lin('#a88a5a'), rr()) : mixc(mixc(C.leafBlue, C.leafBright, rr() * 0.6), C.frondOld, f.age * 0.25);
        if (lod === 0) G.tube(f.stalk, (t) => 0.035 - 0.015 * t, 3, mixc(col, C.palmGrey, 0.4), KIND.PLAIN, (t) => [0.6 + 0.3 * t, 0.2 * t, 0.6, 0.6], { around: 1 });
        // the fan: a pleated half-disc facing out and up from the end of its stalk
        const c0 = f.stalk[2];
        const out = f.dead ? [0, -1, 0] : norm(adds(f.pd, UP, 0.35 - 0.6 * f.age));
        const across = norm(cross(UP, f.dir));
        const normal = norm(cross(across, out));
        const nSeg = [14, 8, 5][lod], nRing = [4, 2, 1][lod];
        const span = 2.6; // radians across the fan
        const base = G.count;
        for (let j = 0; j <= nRing; j++) {
          const rf = j / nRing;
          for (let i = 0; i <= nSeg; i++) {
            const a = (i / nSeg - 0.5) * span + f.spin * 0.2;
            const dirIn = norm(adds(mul(out, Math.cos(a)), across, Math.sin(a)));
            // pleats: every other spoke a little up, the outer part droops
            const pleat = (i % 2 ? 1 : -1) * 0.05 * f.R * rf * (lod === 2 ? 0 : 1);
            const droop = rf * rf * (0.35 + 0.4 * f.age) * f.R;
            const p = adds(adds(adds(c0, dirIn, f.R * (0.08 + 0.92 * rf)), normal, pleat), f.dead ? [0, 0, 0] : [0, -1, 0], droop);
            const nn = norm(adds(normal, dirIn, 0.25 * rf));
            const sh = f.dead ? [0.2, 0.2, 0.5, 0.5] : [0.6 + 0.4 * rf, 0.3 + 0.7 * rf, (0.6 + 0.4 * rf) * (1 - 0.35 * f.age), 0.7 + 0.3 * rf];
            G.vertex(p, nn, u0 + du * (0.005 + 0.99 * (i / nSeg)), v0 + dv * (0.004 + 0.992 * rf), col, KIND.LEAF, sh, sub(p, c0));
          }
        }
        const w = nSeg + 1;
        for (let j = 0; j < nRing; j++) for (let i = 0; i < nSeg; i++) {
          const a = base + j * w + i, b = a + 1, c = a + w, d = c + 1;
          G.idx.push(a, c, b, b, c, d);
        }
      }
      return G;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Other tall plants.

/** A clump of bananas: soft pseudostems with huge torn paddle leaves, a dry one or two, sometimes a bunch. */
function banana(seed, { stems = 3, height = 3 }) {
  const r = rng(seed);
  const plants = [];
  for (let s = 0; s < stems; s++) {
    const h = height * (s === 0 ? 1 : r.range(0.45, 0.85));
    const a = r() * TAU;
    const base = s === 0 ? [0, 0, 0] : [Math.cos(a) * r.range(0.35, 0.7), 0, Math.sin(a) * r.range(0.35, 0.7)];
    const lean = r.range(0, 0.12);
    const top = add(base, [Math.cos(a) * lean * h, h, Math.sin(a) * lean * h]);
    const leaves = [];
    const n = 6 + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) {
      const dead = i >= n - 1 - (r() < 0.5 ? 1 : 0);
      const age = i / (n - 1);
      const phi = i * GOLDEN + r.range(-0.3, 0.3);
      const dir = [Math.cos(phi), 0, Math.sin(phi)];
      const L = (dead ? 1.4 : r.range(1.6, 2.4)) * (h / 3) ** 0.5;
      const elev = dead ? -1.3 : 1.2 - 1.4 * age + r.range(-0.15, 0.15);
      const pts = [];
      let q = add(top, [0, -0.15 * i * 0.1, 0]);
      const k = 6;
      for (let j = 0; j <= k; j++) {
        pts.push(q);
        const t = (j + 0.5) / k;
        const ang = elev - (dead ? 0.2 : 0.9 + 0.8 * age) * Math.pow(t, 1.3);
        q = adds(adds(q, dir, (Math.cos(ang) * L) / k), UP, (Math.sin(ang) * L) / k);
      }
      leaves.push({ pts, dir, dead, age, w: r.range(0.26, 0.34) * (h / 3) ** 0.5, twist: r.range(-0.4, 0.4) });
    }
    const bunch = s === 0 && r() < 0.5;
    plants.push({ base, top, h, leaves, bunch, a });
  }
  const H = Math.max(...plants.map((p) => p.top[1])) + 1.2;
  const crown = { c: [0, plants[0].top[1], 0], r: 2.2, ry: 1.4 };
  return {
    meta: { height: H, crowns: [{ ...crown, k: 0.55 }], trunks: plants.map((p) => [p.base[0], p.base[2], 0.14]), reach: 2.2, lines: [] },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 23 + lod);
      const [u0, v0, du, dv] = REG.banana;
      for (const pl of plants) {
        G.tube([adds(pl.base, UP, -0.3), lerp(pl.base, pl.top, 0.5), pl.top], (t) => (0.16 - 0.05 * t) * (pl.h / 3) ** 0.5, [8, 5, 3][lod], C.bananaStem, KIND.SMOOTH, (t) => [0.4 * t, 0, 0.6, 0.65], { around: 2 });
        for (const lf of pl.leaves) {
          if (lod === 2 && lf.dead) continue;
          const col = lf.dead ? mixc(lin('#7a6440'), lin('#9a8256'), rr()) : mixc(C.banana, C.leafBright2, rr() * 0.5);
          const k = lod === 0 ? 6 : 3;
          const P = Array.from({ length: k + 1 }, (_, j) => lf.pts[Math.round((j / k) * 6)]);
          for (const side of [-1, 1]) {
            const inner = [], outer = [], ui = [], uo = [], ns = [], sh = [];
            for (let j = 0; j <= k; j++) {
              const t = j / k;
              const T = norm(sub(P[Math.min(k, j + 1)], P[Math.max(0, j - 1)]));
              const S = norm(cross(T, UP));
              const N = norm(cross(S, T));
              // the blade halves hang a little from the midrib, more toward the tip, and twist
              const droop = (lf.dead ? 1.2 : 0.25 + 0.35 * t) + lf.twist * side * 0.3;
              const D = norm(adds(mul(S, side * Math.cos(droop)), N, -Math.sin(droop)));
              const w = lf.w * (lf.dead ? 0.5 : 1) * Math.min(1, t * 6) * Math.sqrt(Math.max(0, 1 - Math.pow(t, 5)));
              inner.push(P[j]);
              outer.push(adds(P[j], D, w));
              ui.push([u0 + du * (0.01 + 0.98 * t), v0 + dv * 0.01]);
              uo.push([u0 + du * (0.01 + 0.98 * t), v0 + dv * 0.99]);
              ns.push(norm(adds(N, D, 0.3)));
              sh.push([0.5 + 0.5 * t, t, 0.85 - 0.25 * lf.age, 0.85 - 0.2 * lf.age]);
            }
            G.strip(inner, outer, ui, uo, ns, col, sh);
          }
        }
        if (pl.bunch && lod < 2) {
          const d = [Math.cos(pl.a), 0, Math.sin(pl.a)];
          const stalk = [pl.top, adds(adds(pl.top, d, 0.4), UP, 0.1), adds(adds(pl.top, d, 0.55), UP, -0.5), adds(adds(pl.top, d, 0.5), UP, -1.2)];
          G.tube(stalk, () => 0.035, 4, C.bananaStem, KIND.SMOOTH, () => [0.5, 0, 0.5, 0.5], { around: 1 });
          for (let h = 0; h < 5; h++) {
            const at = lerp(stalk[2], stalk[3], h / 5);
            for (let f = 0; f < 5; f++) {
              const a = (f / 5) * TAU + h;
              G.lump(add(at, [Math.cos(a) * 0.09, 0.03, Math.sin(a) * 0.09]), [0.035, 0.09, 0.035], lin('#6d8a2a'), KIND.PLAIN, [0.5, 0.1, 0.55, 0.55], 0);
            }
          }
          G.lump(adds(stalk[3], UP, -0.15), [0.08, 0.16, 0.08], lin('#5a2438'), KIND.PLAIN, [0.6, 0.2, 0.5, 0.5], 0);
        }
      }
      return G;
    },
  };
}

/** Papaya: a slender scarred stem, an umbrella of long-stalked palmate leaves, fruit tucked under them. */
function papaya(seed, { height = 4.5, forks = 0 }) {
  const r = rng(seed);
  const stems = [];
  const main = trunkCurve(r, height, r.range(0.03, 0.15), 0.5, 7).map((p) => rot(p, UP, r() * TAU));
  stems.push(main);
  for (let f = 0; f < forks; f++) {
    const from = main[Math.floor(main.length * 0.55)];
    const a = r() * TAU;
    const pts = path(r, from, [Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5], height * 0.45, 4, { gravity: 0.6, wander: 0.05 });
    stems.push(pts);
  }
  const crowns = stems.map((pts) => {
    const top = pts[pts.length - 1];
    const leaves = [];
    const n = 16 + Math.floor(r() * 6);
    for (let i = 0; i < n; i++) {
      const age = i / (n - 1);
      const phi = i * GOLDEN;
      const dir = [Math.cos(phi), 0, Math.sin(phi)];
      const elev = 1.1 - 1.5 * age + r.range(-0.1, 0.1);
      const L = r.range(0.8, 1.1) * (0.7 + 0.3 * age);
      const end = adds(adds(top, dir, Math.cos(elev) * L), UP, Math.sin(elev) * L);
      leaves.push({ dir, end, age, mid: adds(lerp(top, end, 0.5), UP, 0.08), size: r.range(0.6, 0.8) });
    }
    const fruit = [];
    for (let i = 0; i < 4 + Math.floor(r() * 8); i++) {
      const a = r() * TAU, h = r.range(0.25, 0.9);
      fruit.push({ p: add(top, [Math.cos(a) * 0.14, -h, Math.sin(a) * 0.14]), col: mixc(lin('#5f7d22'), lin('#d68a28'), r() < 0.3 ? r() : r() * 0.2) });
    }
    return { top, leaves, fruit };
  });
  const H = Math.max(...crowns.map((c) => c.top[1])) + 0.8;
  return {
    meta: { height: H, crowns: crowns.map((c) => ({ c: c.top, r: 1.3, ry: 0.8, k: 0.5 })), trunks: [[0, 0, 0.13]], reach: 1.5, lines: [] },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 29 + lod);
      stems.forEach((pts, si) => {
        const tp = lod === 0 ? pts : [pts[0], pts[pts.length - 1]];
        G.tube(tp, (t) => (si ? 0.08 : 0.13) * (1 - 0.35 * t), [8, 5, 3][lod], C.papayaStem, KIND.RINGED, (t) => [Math.pow(t, 1.5) * 0.6, 0, 0.65, 0.7]);
      });
      for (const cr of crowns) {
        for (const lf of cr.leaves) {
          if (lod === 2 && rr() < 0.5) continue;
          const col = mixc(C.leafBright, C.leafBright2, rr() * 0.6);
          if (lod === 0) G.tube([cr.top, lf.mid, lf.end], (t) => 0.018 - 0.008 * t, 3, lin('#a8b070'), KIND.PLAIN, (t) => [0.6 + 0.3 * t, 0.3 * t, 0.7, 0.7], { around: 1 });
          // the blade lies roughly flat over the end of its stalk, tipped out
          const out = norm(adds(lf.dir, UP, -0.25 - 0.4 * lf.age));
          const across = norm(cross(UP, lf.dir));
          const V = norm(adds(out, UP, 0.15));
          const n = norm(cross(across, V));
          const c = adds(lf.end, V, lf.size * 0.42);
          if (lod === 2) G.facing(c, UP, lf.size * 1.4, REG.papaya, rr() * TAU, col, [0.8, 0.5, 0.85, 0.85], 0.6);
          else G.card(c, across, V, lf.size, lf.size, REG.papaya, col, norm(adds(n, UP, 0.5)), [[0.8, 0.6, 0.85, 0.85], [0.9, 1, 0.9, 0.9]], 0.1);
        }
        if (lod < 2) for (const f of cr.fruit) G.lump(f.p, [0.08, 0.12, 0.08], f.col, KIND.PLAIN, [0.6, 0, 0.6, 0.6], lod === 0 ? 1 : 0);
      }
      return G;
    },
  };
}

/** Tree fern: a dark fibrous trunk and a crown of lacy arching fronds, fiddleheads uncurling in the middle. */
function treefern(seed, { height = 3.5 }) {
  const r = rng(seed);
  const pts = path(r, [0, -0.3, 0], [r.range(-0.15, 0.15), 1, r.range(-0.15, 0.15)], height + 0.3, 6, { gravity: 0.3, wander: 0.1 });
  const top = pts[pts.length - 1];
  const fronds = [];
  const n = 10 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const age = i / (n - 1);
    const phi = i * GOLDEN + r.range(-0.2, 0.2);
    const dir = [Math.cos(phi), 0, Math.sin(phi)];
    const elev = 0.95 - 0.9 * age + r.range(-0.1, 0.1);
    const L = r.range(2.2, 2.9);
    const P = [];
    let q = top;
    const k = 6;
    for (let j = 0; j <= k; j++) {
      P.push(q);
      const t = (j + 0.5) / k;
      const ang = elev - (1.0 + 0.6 * age) * Math.pow(t, 1.4);
      q = adds(adds(q, dir, (Math.cos(ang) * L) / k), UP, (Math.sin(ang) * L) / k);
    }
    fronds.push({ P, dir, age, isDead: false, L });
  }
  const H = top[1] + 1.2;
  return {
    meta: { height: H, crowns: [{ c: adds(top, UP, 0.2), r: 2.4, ry: 1.0, k: 0.6 }], trunks: [[0, 0, 0.17]], reach: 2.5, lines: [] },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 37 + lod);
      const tp = lod === 0 ? pts : [pts[0], pts[3], top];
      G.tube(tp, (t) => 0.17 - 0.03 * t + (t < 0.1 ? 0.06 * (1 - t / 0.1) : 0), [9, 5, 3][lod], C.fibre, KIND.FIBRE, (t) => [Math.pow(t, 2) * 0.5, 0, 0.55, 0.6]);
      if (lod === 0) {
        // old frond stubs on the upper trunk
        for (let i = 0; i < 14; i++) {
          const a = along(pts, rr.range(0.55, 0.97));
          const d = norm(adds([Math.cos(i * GOLDEN), 0, Math.sin(i * GOLDEN)], UP, -0.4));
          G.tube([adds(a.p, d, 0.1), adds(a.p, d, 0.28)], (t) => 0.035 * (1 - 0.6 * t), 3, lin('#3a2a1c'), KIND.FIBRE, () => [0.3, 0, 0.5, 0.5], { around: 1 });
        }
        // fiddleheads
        for (let i = 0; i < 3; i++) {
          const a = i * 2.1;
          const base = add(top, [Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1]);
          const curl = [];
          for (let j = 0; j <= 6; j++) {
            const t = j / 6;
            const ang = t * 4.2;
            curl.push(add(base, [Math.cos(a) * (0.1 + 0.15 * Math.sin(ang)) * t * 2, 0.25 + 0.15 * Math.sin(ang * 0.8) - 0.1 * t, Math.sin(a) * (0.1 + 0.15 * Math.sin(ang)) * t * 2]));
          }
          G.tube(curl, (t) => 0.03 * (1 - 0.5 * t), 4, lin('#7a6a3a'), KIND.FIBRE, () => [0.6, 0.1, 0.6, 0.6], { around: 1 });
        }
      }
      const kk = [6, 3, 2][lod];
      for (const f of fronds) {
        if (lod === 2 && rr() < 0.35) continue;
        const P = Array.from({ length: kk + 1 }, (_, j) => f.P[Math.round((j / kk) * 6)]);
        const col = mixc(C.leafBright, C.leafBright2, rr() * 0.5);
        const [u0, v0, du, dv] = REG.fern;
        if (lod === 0) G.tube(P, (t) => 0.025 * (1 - 0.7 * t), 3, lin('#5a4a2a'), KIND.PLAIN, (t) => [0.4 + 0.5 * t, 0.3 * t, 0.6, 0.6], { around: 1 });
        for (const side of [-1, 1]) {
          const inner = [], outer = [], ui = [], uo = [], ns = [], sh = [];
          for (let j = 0; j <= kk; j++) {
            const t = j / kk;
            const T = norm(sub(P[Math.min(kk, j + 1)], P[Math.max(0, j - 1)]));
            const S = norm(cross(T, UP));
            const N = norm(cross(S, T));
            const D = norm(adds(mul(S, side * Math.cos(0.3)), N, -Math.sin(0.3)));
            const w = 0.55 * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.95)) * (1 - 0.3 * t);
            inner.push(P[j]); outer.push(adds(adds(P[j], D, w), T, w * 0.2));
            ui.push([u0 + du * (0.01 + 0.98 * t), v0 + dv * 0.02]); uo.push([u0 + du * (0.01 + 0.98 * t), v0 + dv * 0.98]);
            ns.push(norm(adds(N, UP, 0.4)));
            sh.push([0.4 + 0.6 * t, t, 0.8 - 0.25 * f.age, 0.75]);
          }
          G.strip(inner, outer, ui, uo, ns, col, sh);
        }
      }
      return G;
    },
  };
}

/** A bamboo clump: many arching culms with nodes, leafy sprays along their upper halves. */
function bamboo(seed, { culms = 18, height = 11, spread = 0.9 }) {
  const r = rng(seed);
  const list = [];
  for (let i = 0; i < culms; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * spread;
    const base = [Math.cos(a) * d, -0.3, Math.sin(a) * d];
    const h = height * r.range(0.6, 1.05);
    const outward = 0.12 + 0.25 * (d / spread) + r.range(0, 0.15);
    const dir = norm([Math.cos(a) * outward, 1, Math.sin(a) * outward]);
    const pts = path(r, base, dir, h, 8, { gravity: -0.55 - r() * 0.4, wander: 0.04 });
    const dead = r() < 0.1;
    list.push({ pts, r0: r.range(0.04, 0.07), dead, h });
  }
  const tops = list.map((c) => c.pts[c.pts.length - 1]);
  const crown = crownOf(list.flatMap((c) => c.pts.slice(4)), 1.0);
  return {
    meta: { height: Math.max(...tops.map((p) => p[1])) + 0.5, crowns: [{ ...crown, k: 0.7 }], trunks: [[0, 0, spread * 0.9 + 0.2]], reach: crown.r, lines: [] },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 41 + lod);
      list.forEach((cu, ci) => {
        if (lod === 2 && ci % 3) return;
        const col = cu.dead ? C.bambooOld : mixc(C.bamboo, lin('#7d9a3a'), rr());
        const tp = lod === 0 ? cu.pts : [cu.pts[0], cu.pts[3], cu.pts[6], cu.pts[8]];
        G.tube(tp, (t) => cu.r0 * (1 - 0.6 * t), [6, 4, 3][lod], col, KIND.BAMBOO, (t) => [Math.pow(t, 1.3), 0.1 * t, 0.6 + 0.3 * t, 0.65 + 0.3 * t], { around: 1 });
        if (cu.dead) return;
        const H = cu.h;
        const n = lod === 0 ? 7 : lod === 1 ? 3 : 1;
        for (let k = 0; k < n; k++) {
          const t = 0.45 + 0.55 * ((k + rr()) / n);
          const a = along(cu.pts, t);
          const side = norm(adds(rot(perp(a.d), a.d, rr() * TAU), [0, -1, 0], 0.3));
          const size = rr.range(1.0, 1.4) * (lod === 2 ? 2.5 : 1);
          const col2 = mixc(C.leafBright, C.leafBright2, rr() * 0.7);
          const [sun, sky] = crownLight(a.p, crown);
          if (lod === 0) {
            const V = norm(adds(side, a.d, 0.3));
            const U = norm(cross(V, UP));
            G.card(adds(a.p, V, size * 0.45), U, V, size, size, REG.bamboo, col2, crownNormal(a.p, crown, norm(cross(U, V)), 0.3), [[t * 0.9, 0.5, sun, sky], [t, 1, sun, sky]], 0.15);
            G.card(adds(a.p, V, size * 0.45), rot(U, V, 1.2), V, size, size, REG.bamboo, col2, crownNormal(a.p, crown), [[t * 0.9, 0.5, sun, sky], [t, 1, sun, sky]], 0.1);
          } else G.facing(adds(a.p, side, size * 0.3), crownNormal(a.p, crown), size * 1.5, REG.bamboo, rr() * TAU, col2, [t, 0.6, sun, sky], 0.8);
          void H;
        }
      });
      return G;
    },
  };
}

/** Screw pine: stilt roots, a forked stem, spiralling tufts of long strap leaves, sometimes a fruit. */
function pandanus(seed, { height = 5, tufts = 3, leaves = 18 }) {
  const r = rng(seed);
  const lean = [r.range(-0.6, 0.6), 0, r.range(-0.6, 0.6)];
  const knee = add([0, 1.3, 0], mul(lean, 0.2));
  const roots = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + r.range(-0.3, 0.3);
    const rr0 = r.range(0.6, 1.1);
    const foot = [Math.cos(a) * rr0, -0.2, Math.sin(a) * rr0];
    const from = lerp(knee, [0, 0.4, 0], r.range(0, 0.6));
    roots.push([foot, add(lerp(foot, from, 0.55), [Math.cos(a) * 0.15, 0, Math.sin(a) * 0.15]), from]);
  }
  const fork = add(add(knee, [0, height * 0.42, 0]), mul(lean, 0.7));
  const branches = [];
  for (let tf = 0; tf < tufts; tf++) {
    const a = (tf / tufts) * TAU + r.range(-0.5, 0.5);
    const tip = add(fork, [Math.cos(a) * r.range(0.8, 1.6), r.range(0.8, 1.8), Math.sin(a) * r.range(0.8, 1.6)]);
    branches.push({ pts: [fork, add(lerp(fork, tip, 0.5), [0, 0.2, 0]), tip], tip, fruit: r() < 0.3 });
  }
  const H = Math.max(...branches.map((b) => b.tip[1])) + 1.2;
  return {
    meta: { height: H, crowns: [{ c: add(fork, [0, 1.4, 0]), r: 2.4, ry: 1.3, k: 0.6 }], trunks: [[knee[0] * 0.3, knee[2] * 0.3, 0.55]], reach: 2.4, lines: [] },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 43 + lod);
      const wood = lin('#7a6a55');
      if (lod < 2) for (const rt of roots) G.tube(rt, (t) => 0.05 - 0.015 * t, lod === 0 ? 5 : 3, wood, KIND.RINGED, () => [0, 0, 0.5, 0.55], { around: 1 });
      G.tube([knee, lerp(knee, fork, 0.5), fork], (t) => 0.13 - 0.03 * t, [8, 5, 3][lod], wood, KIND.RINGED, (t) => [0.2 * t, 0, 0.6, 0.65]);
      if (lod === 2) G.tube([[0, -0.2, 0], knee], () => 0.12, 3, wood, KIND.RINGED, () => [0, 0, 0.5, 0.5]);
      const strap = REG.strap;
      for (const b of branches) {
        G.tube(b.pts, (t) => 0.09 - 0.03 * t, [5, 4, 3][lod], wood, KIND.RINGED, (t) => [0.2 + 0.3 * t, 0, 0.6, 0.65]);
        const n = lod === 0 ? leaves : lod === 1 ? 9 : 5;
        const k = lod === 0 ? 4 : 2;
        for (let i = 0; i < n; i++) {
          const phi = i * GOLDEN + rr.range(-0.2, 0.2);
          const age = i / n;
          const dir = [Math.cos(phi), 0, Math.sin(phi)];
          const elev = 1.1 - 1.5 * age + rr.range(-0.15, 0.15);
          const L = rr.range(1.3, 1.8) * (lod === 2 ? 1.2 : 1);
          const half = 0.075 * (lod === 2 ? 1.5 : 1);
          const side = norm(cross(dir, UP));
          const inner = [], outer = [], ui = [], uo = [], ns = [], sh = [];
          let q = b.tip;
          for (let j = 0; j <= k; j++) {
            const t = j / k;
            inner.push(adds(adds(q, side, -half), UP, 0.02));
            outer.push(adds(adds(q, side, half), UP, 0.02));
            ui.push([strap[0] + t * strap[2] * 0.99, strap[1]]);
            uo.push([strap[0] + t * strap[2] * 0.99, strap[1] + strap[3]]);
            ns.push(norm(add(sub(q, b.tip), [0, 0.6, 0])));
            sh.push([0.3 + 0.6 * t * t, t, 0.55 + 0.45 * t, 0.6 + 0.4 * t]);
            const ang = elev - 1.3 * t * t;
            q = adds(adds(q, dir, (Math.cos(ang) * L) / k), UP, (Math.sin(ang) * L) / k);
          }
          G.strip(inner, outer, ui, uo, ns, mixc(lin('#577a33'), lin('#7f9a44'), rr() * 0.7), sh);
        }
        if (b.fruit && lod < 2) G.lump(add(b.tip, [0.15, -0.35, 0.1]), [0.17, 0.22, 0.17], lin('#c08a30'), KIND.PLAIN, [0.4, 0, 0.6, 0.6], 1);
      }
      return G;
    },
  };
}

/** Red mangrove: a crown on a hub held up by arching prop roots, a few drop roots from the limbs. */
function mangrove(seed, { height = 6 }) {
  const base = broadleaf(seed, {
    height, trunkR: 0.14, bole: 0.35, limbs: 4, limbAngle: 0.8, limbLen: 0.75, trunkGravity: 0.1,
    branching: { levels: 3, children: [0, 3, 3], angle: [0, 0.7, 0.8], ratio: [0, 0.6, 0.55], gravity: [0, 0.2, 0.3], wander: 0.25, twigsAlong: 2, segLen: 1.2 },
    leaves: { region: REG.mangrove, size: 0.95, col: C.mangrove, col2: C.mangrove2, perTip: 1, lift: 0.3, midRegion: REG.mangrove },
    bark: C.barkRed, size: 1, shade: 0.9, farCards: 9,
  });
  const r = rng(seed * 7 + 3);
  const props = [];
  const hub = [0, height * 0.22, 0];
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * TAU + r.range(-0.2, 0.2);
    const reach = r.range(1.0, 2.0);
    const from = add(hub, [Math.cos(a) * 0.1, r.range(-0.4, 0.8), Math.sin(a) * 0.1]);
    const foot = [Math.cos(a) * reach, -0.3, Math.sin(a) * reach];
    const peak = add(lerp(from, foot, 0.35), [Math.cos(a) * 0.25, r.range(0.2, 0.5), Math.sin(a) * 0.25]);
    const pts = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      // quadratic arch from the hub up and out, then down into the mud
      const p0 = lerp(from, peak, t), p1 = lerp(peak, foot, t);
      pts.push(lerp(p0, p1, t));
    }
    props.push(pts);
  }
  const drops = [];
  for (let i = 0; i < 3; i++) {
    const a = r() * TAU, d = r.range(1.2, 2.2);
    const top = [Math.cos(a) * d, height * r.range(0.45, 0.6), Math.sin(a) * d];
    drops.push([top, add(top, [0.1, -top[1] * 0.5, 0.05]), [top[0] + 0.15, -0.3, top[2] + 0.1]]);
  }
  return {
    meta: { ...base.meta, trunks: [[0, 0, 1.1]] },
    build(lod) {
      const G = base.build(lod);
      const rr = rng(seed * 47 + lod);
      void rr;
      props.forEach((pts, i) => {
        if (lod === 2 && i % 2) return;
        const tp = lod === 0 ? pts : [pts[0], pts[3], pts[6]];
        G.tube(tp, (t) => 0.055 - 0.02 * t, [5, 3, 3][lod], C.barkRed, KIND.SMOOTH, (t) => [0.05 * (1 - t), 0, 0.5, 0.55], { around: 1 });
      });
      if (lod === 0) for (const d of drops) G.tube(d, (t) => 0.03 - 0.005 * t, 4, C.barkRed, KIND.SMOOTH, () => [0.1, 0, 0.5, 0.5], { around: 1 });
      return G;
    },
  };
}

/** Banyan: a fused, fluted trunk, great level limbs held up by pillar roots, curtains of thin aerial roots. */
function banyan(seed, { height = 17, spread = 13 }) {
  const r = rng(seed);
  const sk = { branches: [], tips: [] };
  const H = height;
  // several stems twisted together make the trunk
  const strands = [];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const rad = r.range(0.35, 0.6);
    const pts = [];
    for (let k = 0; k <= 7; k++) {
      const t = k / 7;
      const y = -0.4 + t * H * 0.38;
      const tw = a + t * 1.2;
      const spreadK = 1.0 - 0.45 * Math.sin(t * Math.PI * 0.9);
      pts.push([Math.cos(tw) * rad * spreadK + (k > 5 ? Math.cos(a) * (k - 5) * 0.6 : 0), y, Math.sin(tw) * rad * spreadK + (k > 5 ? Math.sin(a) * (k - 5) * 0.6 : 0)]);
    }
    strands.push(pts);
    sk.branches.push({ pts, rad: pts.map((_, k) => r.range(0.3, 0.42) * (1 - 0.25 * k / 7) + (k === 0 ? 0.15 : 0)), level: 0, trunk: true });
  }
  const top = [0, H * 0.38, 0];
  const pillars = [];
  const limbs = 6;
  const o = { levels: 3, children: [0, 4, 3, 3], angle: [0, 0.75, 0.8, 0.8], ratio: [0, 0.5, 0.55, 0.55], gravity: [0, 0.1, 0.35, 0.4], wander: 0.2, twigsAlong: 2, segLen: 1.5, start: 0.3 };
  for (let j = 0; j < limbs; j++) {
    const az = (j / limbs) * TAU + r.range(-0.3, 0.3);
    const ang = r.range(1.05, 1.35);
    const d = norm([Math.cos(az) * Math.sin(ang), Math.cos(ang), Math.sin(az) * Math.sin(ang)]);
    const L = spread * r.range(0.75, 1.0);
    const br = grow(r, sk, add(top, [Math.cos(az) * 0.4, r.range(-1, 1), Math.sin(az) * 0.4]), d, L, 0.4, 0.12, 1, o);
    // pillar roots drop from the limb to the ground and thicken into new trunks
    for (const t of [0.45, 0.8]) {
      if (r() < 0.25) continue;
      const a = along(br.pts, t);
      pillars.push({ top: a.p, foot: [a.p[0] + r.range(-0.3, 0.3), -0.3, a.p[2] + r.range(-0.3, 0.3)], r: r.range(0.12, 0.22) });
    }
  }
  const crown = crownOf(sk.tips.map((t) => t.p), 1.4);
  const hanging = [];
  const limbs1 = sk.branches.filter((b) => b.level === 1 || b.level === 2);
  for (let i = 0; i < 36; i++) {
    const b = r.pick(limbs1);
    const a = along(b.pts, r.range(0.2, 0.9));
    hanging.push({ top: a.p, len: Math.min(a.p[1] - 0.3, r.range(2, a.p[1])), r: r.range(0.008, 0.02) });
  }
  const trunks = [[0, 0, 1.05], ...pillars.map((p) => [p.foot[0], p.foot[2], p.r + 0.08])];
  return {
    meta: { height: crown.c[1] + crown.ry, crowns: [{ ...crown, k: 0.9 }], trunks, reach: crown.r, lines: [] },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 53 + lod);
      meshBranches(G, sk, lod, C.barkGrey, KIND.SMOOTH, H, { maxLevel: [9, 2, 1], minR: [0, 0.05, 0.15] });
      for (const p of pillars) {
        const mid = lerp(p.top, p.foot, 0.5);
        mid[0] += 0.08;
        G.tube([p.top, mid, p.foot], (t) => p.r * (0.6 + 0.4 * t) + (t > 0.9 ? 0.1 : 0), [7, 4, 3][lod], C.barkGrey, KIND.SMOOTH, (t) => [0.15 * (1 - t), 0, 0.5, 0.55], { around: 2 });
      }
      if (lod === 0) {
        for (const h of hanging) {
          const pts = [h.top, add(h.top, [0.05, -h.len * 0.5, 0.03]), add(h.top, [0.02, -h.len, -0.04])];
          G.tube(pts, (t) => h.r * (1 - 0.4 * t), 3, lin('#8a7a62'), KIND.SMOOTH, (t) => [0.4 + 0.5 * t, 0.3 * t, 0.45, 0.5], { around: 1 });
        }
      }
      if (lod < 2) meshLeaves(G, rr, sk, lod, { region: REG.small, size: 1.25, col: C.leafDark, col2: C.leaf2, crown, H, perTip: 1, lift: 0.3, midRegion: REG.small, midKeep: 0.5 });
      else farCrown(G, rr, crown, { col: C.leafDark, col2: C.leaf2 }, 18);
      return G;
    },
  };
}

/** A dead tree: a broken trunk, a few snapped limbs, bleached wood, now and then a fungus shelf. */
function snag(seed, { height = 12 }) {
  const r = rng(seed);
  const sk = { branches: [], tips: [] };
  const trunk = path(r, [0, -0.3, 0], [r.range(-0.1, 0.1), 1, r.range(-0.1, 0.1)], height, 7, { gravity: 0.1, wander: 0.12 });
  const r0 = r.range(0.25, 0.45);
  sk.branches.push({ pts: trunk, rad: trunk.map((_, i) => r0 * (1 - 0.55 * i / 7) + (i === 0 ? 0.1 : 0)), level: 0, trunk: true });
  const o = { levels: 2, children: [0, 2, 0], angle: [0, 0.8, 0.8], ratio: [0, 0.4, 0.4], gravity: [0, 0.1, 0.1], wander: 0.3, twigsAlong: 0, segLen: 1.2 };
  const n = 2 + Math.floor(r() * 4);
  for (let j = 0; j < n; j++) {
    const a = along(trunk, r.range(0.45, 0.92));
    const az = r() * TAU, ang = r.range(0.6, 1.2);
    grow(r, sk, a.p, [Math.cos(az) * Math.sin(ang), Math.cos(ang), Math.sin(az) * Math.sin(ang)], height * r.range(0.12, 0.3), r0 * 0.4, r0 * 0.15, 1, o);
  }
  const fungi = [];
  for (let i = 0; i < 4; i++) if (r() < 0.6) fungi.push({ ...along(trunk, r.range(0.05, 0.4)), az: r() * TAU });
  return {
    meta: { height, crowns: [], trunks: [[0, 0, r0 * 1.2]], reach: 1.5, lines: [[0, 0, 0, ...trunk[trunk.length - 1], r0, 0.6]] },
    build(lod) {
      const G = new Geo();
      meshBranches(G, sk, lod, C.dead, KIND.SMOOTH, height, { maxLevel: [9, 2, 0] });
      if (lod === 0) for (const f of fungi) G.lump(adds(f.p, [Math.cos(f.az), 0, Math.sin(f.az)], r0 * 0.8), [0.18, 0.05, 0.18], lin('#c8b89a'), KIND.PLAIN, [0, 0, 0.6, 0.6], 0);
      return G;
    },
  };
}

/** Sea lettuce: a mounded shrub of stems with rosettes of fleshy leaves at their ends. No trunk. */
function scaevola(seed, { height = 2, spread = 3 }) {
  const r = rng(seed);
  const sk = { branches: [], tips: [] };
  const o = { levels: 2, children: [0, 3, 3], angle: [0, 0.6, 0.7], ratio: [0, 0.55, 0.5], gravity: [0, 0.6, 0.3], wander: 0.25, twigsAlong: 1, segLen: 0.6, minR: 0.008 };
  const stems = 7 + Math.floor(r() * 4);
  for (let i = 0; i < stems; i++) {
    const a = r() * TAU, tilt = r.range(0.4, 1.1);
    grow(r, sk, [Math.cos(a) * 0.2, -0.1, Math.sin(a) * 0.2], [Math.cos(a) * Math.sin(tilt), Math.cos(tilt), Math.sin(a) * Math.sin(tilt)], Math.hypot(height, spread * 0.5) * r.range(0.6, 0.9), 0.04, 0.015, 1, o);
  }
  const crown = crownOf(sk.tips.map((t) => t.p), 0.4);
  return {
    meta: { height: crown.c[1] + crown.ry, crowns: [{ ...crown, k: 0.7 }], trunks: [[0, 0, 0.35]], reach: crown.r, lines: [], shrub: true },
    build(lod) {
      const G = new Geo();
      const rr = rng(seed * 59 + lod);
      if (lod === 0) meshBranches(G, sk, lod, lin('#7a6e5c'), KIND.SMOOTH, height, { maxLevel: [2, 0, 0] });
      if (lod < 2) meshLeaves(G, rr, sk, lod, { region: REG.rosette, size: 0.8, col: C.lettuce, col2: C.lettuce2, crown, H: height, perTip: 1.3, lift: 0.6, midRegion: REG.rosette, midKeep: 0.55, midScale: 1.6 });
      else farCrown(G, rr, crown, { col: C.lettuce, col2: C.lettuce2, farRegion: REG.rosette }, 7);
      return G;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------

const tw = (levels, children, angle, ratio, gravity, extra = {}) => ({ levels, children, angle, ratio, gravity, wander: 0.22, twigsAlong: 2, segLen: 1.5, ...extra });

/**
 * Species: variants (how many shapes), lod (scales the distances at which detail changes), far (has a far
 * shape), make(seed, variant) => shape.
 */
export const SPECIES = {
  coconut: {
    variants: 6, lod: 1.15, far: true,
    make: (s, v) => coconut(s, [
      { height: 11, lean: 0.62, curve: 0.62, dead: 1, nuts: 9 }, { height: 9.5, lean: 0.78, curve: 0.7, dead: 2, nuts: 9 },
      { height: 12.5, lean: 0.48, curve: 0.5, dead: 1, nuts: 8 }, { height: 13.5, lean: 0.14, curve: 0.3, dead: 2, nuts: 8 },
      { height: 15, lean: 0.08, curve: 0.3, dead: 0, nuts: 7 }, { height: 12, lean: 0.25, curve: 0.4, dead: 2, nuts: 6 },
    ][v]),
  },
  areca: { variants: 3, lod: 0.9, far: true, make: (s, v) => areca(s, [{ height: 9, stems: 1 }, { height: 11, stems: 3 }, { height: 8, stems: 2 }][v]) },
  fanpalm: { variants: 3, lod: 1, far: true, make: (s, v) => fanpalm(s, [{ height: 7, leaves: 22, skirt: 0 }, { height: 10, leaves: 24, skirt: 6 }, { height: 5.5, leaves: 18, skirt: 3 }][v]) },
  canopy: {
    variants: 4, lod: 1.25, far: true,
    make: (s, v) => broadleaf(s, [
      { height: 22, trunkR: 0.45, bole: 0.45, limbs: 5, limbAngle: 0.75, limbLen: 0.95, branching: tw(3, [0, 4, 3, 0], [0, 0.65, 0.7, 0.8], [0, 0.6, 0.6, 0.6], [0, 0.35, 0.25, 0.2], { twigsAlong: 3 }), leaves: { region: REG.medium, size: 1.78, col: C.leaf, col2: C.leaf2, perTip: 1.8 }, bark: C.bark, lianas: 3, epiphytes: 2, size: 1.5 },
      { height: 19, trunkR: 0.38, bole: 0.4, limbs: 4, limbAngle: 0.9, limbLen: 1.05, branching: tw(3, [0, 4, 3, 0], [0, 0.7, 0.75, 0.8], [0, 0.55, 0.6, 0.6], [0, 0.45, 0.3, 0.2], { twigsAlong: 3 }), leaves: { region: REG.small, size: 1.55, col: C.leafDark, col2: C.leafDark2, perTip: 1.8 }, bark: C.barkGrey, barkKind: KIND.SMOOTH, lianas: 1, epiphytes: 1, size: 1.4 },
      { height: 25, trunkR: 0.5, bole: 0.55, limbs: 5, limbAngle: 0.95, limbLen: 1.1, branching: tw(3, [0, 4, 3, 0], [0, 0.6, 0.7, 0.8], [0, 0.6, 0.55, 0.55], [0, 0.25, 0.25, 0.2], { twigsAlong: 3 }), leaves: { region: REG.medium, size: 1.84, col: C.leafBlue, col2: C.leaf2, perTip: 1.8 }, bark: C.barkDark, lianas: 4, epiphytes: 3, buttress: { n: 4, h: 1.2, reach: 1.1 }, size: 1.6 },
      { height: 16, trunkR: 0.32, bole: 0.35, limbs: 4, limbAngle: 0.7, limbLen: 0.9, branching: tw(3, [0, 4, 3, 0], [0, 0.7, 0.7, 0.8], [0, 0.6, 0.6, 0.6], [0, 0.4, 0.35, 0.2], { twigsAlong: 3 }), leaves: { region: REG.medium, size: 1.55, col: C.leaf, col2: C.leafBright2, perTip: 1.8 }, bark: C.bark, size: 1.3 },
    ][v]),
  },
  giant: {
    variants: 2, lod: 1.6, far: true,
    make: (s, v) => broadleaf(s, [
      { height: 36, trunkR: 0.85, bole: 0.62, limbs: 5, limbAngle: 1.05, limbLen: 1.4, taper: 0.62, branching: tw(3, [0, 4, 3, 0], [0, 0.6, 0.65, 0.8], [0, 0.55, 0.55, 0.55], [0, 0.45, 0.3, 0.25], { segLen: 2, twigsAlong: 3 }), leaves: { region: REG.medium, size: 2.18, col: C.leafDark, col2: C.leaf2, perTip: 1.8 }, bark: C.barkPale, barkKind: KIND.SMOOTH, buttress: { n: 6, h: 2.8, reach: 2.6 }, lianas: 6, epiphytes: 4, size: 2, farCards: 16 },
      { height: 31, trunkR: 0.75, bole: 0.58, limbs: 6, limbAngle: 0.95, limbLen: 1.25, taper: 0.65, branching: tw(3, [0, 4, 3, 0], [0, 0.65, 0.7, 0.8], [0, 0.55, 0.55, 0.55], [0, 0.4, 0.3, 0.2], { segLen: 2, twigsAlong: 3 }), leaves: { region: REG.small, size: 1.95, col: C.leaf, col2: C.leafDark2, perTip: 1.8 }, bark: C.barkGrey, buttress: { n: 5, h: 2.2, reach: 2.2 }, lianas: 5, epiphytes: 5, size: 1.9, farCards: 16 },
    ][v]),
  },
  banyan: { variants: 2, lod: 1.5, far: true, make: (s, v) => banyan(s, [{ height: 17, spread: 13 }, { height: 14, spread: 11 }][v]) },
  breadfruit: {
    variants: 3, lod: 1.05, far: true,
    make: (s, v) => broadleaf(s, [
      { height: 14, trunkR: 0.3, bole: 0.3, limbs: 5, limbAngle: 0.65, limbLen: 0.85, branching: tw(2, [0, 3, 3], [0, 0.6, 0.7], [0, 0.55, 0.6], [0, 0.5, 0.4], { twigsAlong: 1 }), leaves: { region: REG.breadfruit, size: 0.85, col: C.leafBright, col2: C.leaf2, perTip: 3, lift: 0.4, fold: 0.2, midRegion: REG.broad }, bark: C.barkGrey, barkKind: KIND.SMOOTH, fruit: 10, fruitSize: 0.12, fruitCol: lin('#86a23a'), size: 0.9 },
      { height: 11, trunkR: 0.26, bole: 0.28, limbs: 4, limbAngle: 0.75, limbLen: 0.9, branching: tw(2, [0, 3, 3], [0, 0.65, 0.7], [0, 0.55, 0.6], [0, 0.5, 0.4], { twigsAlong: 1 }), leaves: { region: REG.breadfruit, size: 0.8, col: C.leafBright, col2: C.leafBright2, perTip: 3, lift: 0.4, fold: 0.2, midRegion: REG.broad }, bark: C.barkGrey, barkKind: KIND.SMOOTH, fruit: 8, fruitSize: 0.11, fruitCol: lin('#86a23a'), size: 0.9 },
      { height: 16, trunkR: 0.34, bole: 0.35, limbs: 5, limbAngle: 0.6, limbLen: 0.85, branching: tw(2, [0, 3, 3], [0, 0.55, 0.7], [0, 0.6, 0.6], [0, 0.55, 0.4], { twigsAlong: 1 }), leaves: { region: REG.breadfruit, size: 0.9, col: C.leaf, col2: C.leafBright2, perTip: 3, lift: 0.4, fold: 0.2, midRegion: REG.broad }, bark: C.barkGrey, barkKind: KIND.SMOOTH, fruit: 12, fruitSize: 0.12, fruitCol: lin('#86a23a'), size: 0.9 },
    ][v]),
  },
  almond: {
    variants: 3, lod: 1.05, far: true,
    make: (s, v) => broadleaf(s, [
      { height: 11, trunkR: 0.3, bole: 0.25, leader: true, tiers: 5, perTier: 4, tierAngle: 1.35, tierLen: 0.55, branching: tw(3, [0, 0, 4, 0], [0, 0, 0.6, 0], [0, 0, 0.5, 0], [0, 0, 0.15, 0.25], { twigsAlong: 2, flatten: [0, 0, 0.6, 0.6] }), leaves: { region: REG.broad, size: 1.35, col: C.leaf, col2: C.leafBright2, perTip: 1, lift: 0.08, cards: 1, fold: 0.05 }, bark: C.barkDark, size: 1.0 },
      { height: 9, trunkR: 0.26, bole: 0.22, leader: true, tiers: 4, perTier: 4, tierAngle: 1.4, tierLen: 0.62, branching: tw(3, [0, 0, 4, 0], [0, 0, 0.6, 0], [0, 0, 0.5, 0], [0, 0, 0.1, 0.2], { twigsAlong: 2, flatten: [0, 0, 0.6, 0.6] }), leaves: { region: REG.broad, size: 1.3, col: C.leafBright, col2: C.leaf2, perTip: 1, lift: 0.08, cards: 1, fold: 0.05 }, bark: C.barkDark, size: 1.0 },
      { height: 14, trunkR: 0.36, bole: 0.3, leader: true, tiers: 6, perTier: 4, tierAngle: 1.3, tierLen: 0.5, branching: tw(3, [0, 0, 4, 0], [0, 0, 0.65, 0], [0, 0, 0.5, 0], [0, 0, 0.15, 0.25], { twigsAlong: 2, flatten: [0, 0, 0.6, 0.6] }), leaves: { region: REG.broad, size: 1.4, col: C.leaf, col2: C.leaf2, perTip: 1, lift: 0.08, cards: 1, fold: 0.05 }, bark: C.barkDark, size: 1.0 },
    ][v]),
  },
  casuarina: {
    variants: 3, lod: 1.2, far: true,
    make: (s, v) => broadleaf(s, [
      { height: 18, trunkR: 0.3, bole: 0.3, leader: true, tiers: 9, perTier: 3, tierAngle: 0.95, tierLen: 0.3, branching: tw(3, [0, 0, 3, 0], [0, 0, 0.5, 0], [0, 0, 0.5, 0], [0, 0, 0.25, 0.1], { twigsAlong: 3 }), leaves: { region: REG.needles, size: 1.2, col: C.needle, col2: C.needle2, perTip: 1, hang: true, cards: 2, fold: 0 }, bark: C.barkGrey, size: 1.0, shade: 0.55 },
      { height: 21, trunkR: 0.34, bole: 0.4, leader: true, tiers: 8, perTier: 3, tierAngle: 0.85, tierLen: 0.28, branching: tw(3, [0, 0, 3, 0], [0, 0, 0.5, 0], [0, 0, 0.5, 0], [0, 0, 0.3, 0.1], { twigsAlong: 3 }), leaves: { region: REG.needles, size: 1.3, col: C.needle, col2: C.needle2, perTip: 1, hang: true, cards: 2, fold: 0 }, bark: C.barkGrey, size: 1.0, shade: 0.55 },
      { height: 14, trunkR: 0.26, bole: 0.25, leader: true, tiers: 7, perTier: 3, tierAngle: 1.05, tierLen: 0.33, branching: tw(3, [0, 0, 3, 0], [0, 0, 0.5, 0], [0, 0, 0.5, 0], [0, 0, 0.2, 0.1], { twigsAlong: 3 }), leaves: { region: REG.needles, size: 1.1, col: C.needle, col2: C.needle2, perTip: 1, hang: true, cards: 2, fold: 0 }, bark: C.barkGrey, size: 1.0, shade: 0.55 },
    ][v]),
  },
  hibiscus: {
    variants: 3, lod: 0.85, far: true,
    make: (s, v) => broadleaf(s, [
      { height: 6, trunkR: 0.16, stems: 3, bole: 0.4, limbs: 3, limbAngle: 0.8, limbLen: 0.9, trunkGravity: -0.2, branching: tw(3, [0, 3, 3, 2], [0, 0.7, 0.75, 0.8], [0, 0.6, 0.55, 0.55], [0, 0.3, 0.2, 0.1], { segLen: 1 }), leaves: { region: REG.heart, size: 1.0, col: C.leafBright, col2: C.leaf2, perTip: 1 }, bark: C.barkGrey, barkKind: KIND.SMOOTH, size: 1, farCards: 10 },
      { height: 7.5, trunkR: 0.2, stems: 2, bole: 0.45, limbs: 3, limbAngle: 0.85, limbLen: 0.95, trunkGravity: -0.3, branching: tw(3, [0, 3, 3, 2], [0, 0.7, 0.75, 0.8], [0, 0.6, 0.55, 0.55], [0, 0.3, 0.2, 0.1], { segLen: 1 }), leaves: { region: REG.heart, size: 1.05, col: C.leaf, col2: C.leafBright2, perTip: 1 }, bark: C.barkGrey, barkKind: KIND.SMOOTH, size: 1, farCards: 10 },
      { height: 5, trunkR: 0.14, stems: 4, bole: 0.35, limbs: 3, limbAngle: 0.9, limbLen: 0.9, trunkGravity: -0.1, branching: tw(2, [0, 3, 3], [0, 0.7, 0.75], [0, 0.6, 0.55], [0, 0.35, 0.2], { segLen: 1 }), leaves: { region: REG.heart, size: 0.95, col: C.leafBright, col2: C.leafBright2, perTip: 1.5 }, bark: C.barkGrey, barkKind: KIND.SMOOTH, size: 1, farCards: 9 },
    ][v]),
  },
  heliotrope: {
    variants: 2, lod: 0.85, far: true,
    make: (s, v) => broadleaf(s, [
      { height: 5, trunkR: 0.18, bole: 0.25, limbs: 4, limbAngle: 0.95, limbLen: 1.0, trunkWander: 0.3, branching: tw(2, [0, 3, 3], [0, 0.75, 0.8], [0, 0.55, 0.55], [0, 0.4, 0.3], { segLen: 0.9, twigsAlong: 1 }), leaves: { region: REG.silver, size: 1.05, col: C.silver, col2: C.silver2, perTip: 1, lift: 0.45, cards: 1, fold: 0.15 }, bark: C.barkPale, size: 1, farCards: 9, farRegion: REG.silver },
      { height: 4, trunkR: 0.15, bole: 0.2, limbs: 3, limbAngle: 1.0, limbLen: 1.1, trunkWander: 0.35, branching: tw(2, [0, 3, 3], [0, 0.75, 0.8], [0, 0.55, 0.55], [0, 0.4, 0.3], { segLen: 0.9, twigsAlong: 1 }), leaves: { region: REG.silver, size: 1.0, col: C.silver, col2: C.silver2, perTip: 1, lift: 0.45, cards: 1, fold: 0.15 }, bark: C.barkPale, size: 1, farCards: 8, farRegion: REG.silver },
    ][v]),
  },
  mangrove: { variants: 2, lod: 0.95, far: true, make: (s, v) => mangrove(s, [{ height: 6 }, { height: 7.5 }][v]) },
  pandanus: { variants: 3, lod: 0.85, far: true, make: (s, v) => pandanus(s, [{ height: 4.5, tufts: 3 }, { height: 5.7, tufts: 4 }, { height: 3.6, tufts: 2 }][v]) },
  banana: { variants: 3, lod: 0.6, far: false, make: (s, v) => banana(s, [{ stems: 3, height: 3 }, { stems: 4, height: 3.6 }, { stems: 2, height: 2.4 }][v]) },
  papaya: { variants: 2, lod: 0.6, far: false, make: (s, v) => papaya(s, [{ height: 4.5, forks: 0 }, { height: 5.5, forks: 1 }][v]) },
  treefern: { variants: 3, lod: 0.6, far: false, make: (s, v) => treefern(s, [{ height: 3.5 }, { height: 5 }, { height: 2.2 }][v]) },
  bamboo: { variants: 2, lod: 0.95, far: true, make: (s, v) => bamboo(s, [{ culms: 20, height: 11, spread: 0.9 }, { culms: 14, height: 9, spread: 0.7 }][v]) },
  // an understorey and cay tree: soft pale leaves, a short, often leaning trunk that forks low (Pisonia)
  pisonia: {
    variants: 3, lod: 0.9, far: true,
    make: (s, v) => broadleaf(s, [
      { height: 7, trunkR: 0.2, bole: 0.35, lean: 0.25, limbs: 4, limbAngle: 0.8, limbLen: 0.95, trunkWander: 0.25, branching: tw(2, [0, 3, 3], [0, 0.7, 0.75], [0, 0.6, 0.55], [0, 0.35, 0.3], { segLen: 1, twigsAlong: 2 }), leaves: { region: REG.fiddle, size: 1.25, col: C.lettuce, col2: C.leafBright2, perTip: 1.6, lift: 0.35, fold: 0.15 }, bark: C.barkPale, barkKind: KIND.SMOOTH, size: 1.1, farCards: 10 },
      { height: 9, trunkR: 0.26, bole: 0.3, lean: 0.4, limbs: 5, limbAngle: 0.85, limbLen: 1.0, trunkWander: 0.3, branching: tw(2, [0, 3, 3], [0, 0.7, 0.75], [0, 0.6, 0.55], [0, 0.3, 0.3], { segLen: 1.1, twigsAlong: 2 }), leaves: { region: REG.fiddle, size: 1.35, col: C.leafBright, col2: C.lettuce2, perTip: 1.6, lift: 0.35, fold: 0.15 }, bark: C.barkGrey, barkKind: KIND.SMOOTH, size: 1.2, farCards: 11 },
      { height: 5, trunkR: 0.14, stems: 2, bole: 0.4, limbs: 3, limbAngle: 0.75, limbLen: 0.9, branching: tw(2, [0, 3, 3], [0, 0.7, 0.8], [0, 0.6, 0.55], [0, 0.4, 0.3], { segLen: 0.9, twigsAlong: 2 }), leaves: { region: REG.fiddle, size: 1.15, col: C.lettuce, col2: C.leaf2, perTip: 1.8, lift: 0.4, fold: 0.15 }, bark: C.barkPale, barkKind: KIND.SMOOTH, size: 1, farCards: 9 },
    ][v]),
  },
  snag: { variants: 3, lod: 0.9, far: true, make: (s, v) => snag(s, [{ height: 12 }, { height: 18 }, { height: 7 }][v]) },
  scaevola: { variants: 3, lod: 0.65, far: true, make: (s, v) => scaevola(s, [{ height: 1.8, spread: 3 }, { height: 2.4, spread: 3.6 }, { height: 1.4, spread: 2.4 }][v]) },
};

/** Every shape, in a fixed order: [{ species, variant, seed }]. */
export function shapeList() {
  const list = [];
  let seed = 1000;
  for (const [species, def] of Object.entries(SPECIES)) {
    for (let v = 0; v < def.variants; v++) list.push({ species, variant: v, seed: (seed += 37) });
  }
  return list;
}

/** Makes one shape (skeleton and metadata, no mesh yet). */
export function makeShape(entry) {
  return SPECIES[entry.species].make(entry.seed, entry.variant);
}

export { C as TREE_COLOURS };
