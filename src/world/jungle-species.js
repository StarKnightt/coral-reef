// The twenty kinds of tree of the jungle, built the way the owner's Isla Tormenta builds its forest: thick
// bark trunks (buttressed, mossy on the damp side), crowns of hundreds of leafy twigs in rounded clumps,
// lianas, epiphytes, palms with ringed trunks and a skirt of dead fronds, tree ferns, bananas.
//
// Where trees stand comes from trees-place.js and the old shapes' measures (trees-species.js), as before; a
// species here has a few shapes (`variants`, fewer on weaker devices) and each planted tree takes the one its
// old shape maps to, scaled to the old shape's height. Two levels of detail per shape, from the same skeleton:
// 0 near (every twig), 1 mid (fewer, bigger twigs over the same clumps, fewer sides).
import { GB, V3, REG, BARK, LEAF, tube, frond, leaflets, spray, stalk, rosette, vine, lump, card, clump, randDir } from './jungle-geo.js';
import { mulberry32, MEANS } from './jungle-atlas.js';

/** treeDetail (config.js): the worker sets it before building, so a weaker device builds lighter near shapes. */
let DETAIL = 2;
export const setDetail = (d) => { DETAIL = d; };

const TAU = Math.PI * 2;
const v3 = (x, y, z) => new V3(x, y, z);

// leaf tints (multiplying the painted leaves) and bark colours
const T = {
  leaf: [0.95, 1.05, 0.9], dark: [0.78, 0.92, 0.8], blue: [0.82, 0.98, 1.0], bright: [1.08, 1.18, 0.82], lime: [1.18, 1.26, 0.78],
  olive: [1.05, 1.02, 0.72], silver: [1.2, 1.26, 1.2], needle: [0.86, 0.98, 0.82], palm: [1.02, 1.04, 0.92], areca: [1.05, 1.12, 0.85],
  barkGrey: [1.5, 1.5, 1.45], barkPale: [1.75, 1.7, 1.55], barkDark: [1.15, 1.08, 1.0],
};

/** Bark tints and the shade at the foot of a trunk, toward the ground. */
const footShade = (h) => (p) => 0.62 + 0.38 * Math.min(1, p.y / h);

/** Moss: patches up the damp side of the trunk, thickest low down, and a green skirt round the foot (Isla's). */
const mossSide = (seed, top) => (p, nx, nz) => {
  const side = 0.5 + 0.5 * (nx * 0.6 - nz * 0.8);
  const patch = 0.5 + 0.5 * Math.sin(p.y * 1.7 + nx * 2.3 + nz * 1.7 + seed) * Math.cos(p.y * 0.6 - nz * 1.9);
  const v = side * side * (0.05 + 1.1 * patch) * (1 - 0.6 * Math.min(1, p.y / top)) + 0.7 * (1 - Math.min(1, p.y / 1.6));
  const k = Math.max(0, Math.min(1, (v - 0.3) / 0.35));
  return 0.9 * k * k * (3 - 2 * k);
};

/** How many twigs cover a clump of radius r (an ellipsoid flattened by `flat`) about `layers` deep. */
const twigsFor = (r, flat, len, layers) => Math.max(4, Math.round((layers * 4 * Math.PI * r * r * (0.55 + 0.45 * flat)) / (0.5 * len * len)));

/** Buttress fins round the foot of a trunk: pairs of triangles standing out from it. */
function buttresses(gb, rnd, n, h, reach, r0, col) {
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + rnd() * 0.6, ca = Math.cos(a), sa = Math.sin(a);
    const th = 0.1 + 0.06 * reach, px = -sa * th, pz = ca * th;
    const out = reach * (0.75 + 0.5 * rnd()), up = h * (0.7 + 0.5 * rnd());
    for (const s of [-1, 1]) {
      const pts = [[r0 * 0.8, up], [r0 * 0.9, 0], [r0 + out, -0.15], [r0 + out * 0.4, up * 0.25]];
      const m = [0.35, 0.75, 0.25, 0.85].map((v) => v * (0.5 + 0.5 * Math.max(0, ca * 0.6 - sa * 0.8 + 0.4)));
      const ids = pts.map(([rr, y], q) => gb.v(ca * rr + px * s, y, sa * rr + pz * s, -sa * s, 0.2, ca * s, uvA(REG.bark, rr / 3, 1 - (y + 0.2) / 4.5),
        col[0] * 0.85 * (1 - 0.3 * m[q]), col[1] * 0.85 * (1 + m[q]), col[2] * 0.85 * (1 - 0.8 * m[q]), 0, 0));
      if (s > 0) { gb.tri(ids[0], ids[1], ids[3]); gb.tri(ids[1], ids[2], ids[3]); } else { gb.tri(ids[0], ids[3], ids[1]); gb.tri(ids[1], ids[3], ids[2]); }
    }
  }
}
import { uvIn as uvA } from './jungle-atlas.js';

/**
 * A broad-leaved tree (Isla's hardwood, grown to any size): a trunk to `bole` of the height, limbs forking out
 * and up to clumps of leafy twigs, smaller clumps budding off the big ones, a leader up the middle, branchlets
 * showing in the gaps, lianas from the limbs, epiphytes on them.
 *   H height, R crown radius, ry crown half-height, r0 trunk radius, limbs, lean, sprays [regions], tint,
 *   buttress {n, h, reach}, vines, epi, bark colour, flat (clumps' flattening), layered (pagoda tiers)
 */
function broadleaf(o, lod, seed) {
  const rnd = mulberry32(seed), gb = new GB();
  const leafRnd = mulberry32(seed * 7 + lod * 131);
  const H = o.H, R = o.R, ry = o.ry, bark = o.bark ?? BARK;
  const Yc = H - ry * 0.95; // crown centre
  const Ht = Math.max(H * 0.25, Yc - ry * (o.layered ? 1.2 : 0.35)); // where the limbs leave the trunk
  const nT = lod ? 5 : 14, sides = lod ? 5 : 9;
  const lean = o.lean ?? 0.5, la = rnd() * TAU;
  const trunk = [];
  // the rings close together at the foot, where it swells, and the first one under the ground, so on a slope
  // the trunk still goes into it
  for (let k = 0; k <= nT; k++) {
    const t = Math.pow(k / nT, lod ? 1.3 : 1.7), y = k ? t * Ht : -0.35;
    // (a fifth stouter than the tables say: slim boles read as poles between the crowns and the undergrowth)
    const r = 1.2 * o.r0 * (1 - 0.35 * t);
    const w = (o.wander ?? 0.3) * Math.sin(t * 2.4 + seed);
    trunk.push({ x: Math.cos(la) * lean * t * t + w * t, y, z: Math.sin(la) * lean * t * t, r, bend: 0.12 * t * t * (H / 14) });
  }
  tube(gb, trunk, sides, REG.bark, 4.5, bark, {
    ao: footShade(3), mossSide: o.moss === false ? null : mossSide(seed, Ht), around: Math.max(1, Math.round(o.r0 * 2)),
    foot: { n: Math.round(o.buttress ? o.buttress.n : 3 + (Math.abs(seed) % 3)), amp: o.buttress ? 0.7 : 0.45, h: 0.35 + o.r0 * 0.9, phase: rnd() * TAU },
  });
  if (o.buttress) buttresses(gb, rnd, o.buttress.n, o.buttress.h, o.buttress.reach, o.r0, bark);
  const top = trunk[nT];
  const at = (t) => trunk[Math.min(nT, Math.round(t * nT))];

  // limbs and the clumps at their ends
  const clumps = [];
  const nLimb = o.limbs ?? 5;
  const cr = o.clumpR ?? Math.max(1.4, R * 0.36);
  const limb = (from, a, out, rise, rr, tip) => {
    const ca = Math.cos(a), sa = Math.sin(a);
    const p1 = { x: from.x + ca * out * 0.5, y: from.y + rise * 0.6, z: from.z + sa * out * 0.5, r: rr * 0.62, bend: 0.25 };
    const p2 = { x: from.x + ca * out, y: from.y + rise, z: from.z + sa * out, r: rr * 0.3, bend: 0.45 };
    tube(gb, [{ ...from, r: rr, bend: 0.12 }, p1, p2], lod ? 4 : 5, REG.bark, 4, bark, { moss: o.moss === false ? 0 : 0.8 });
    clumps.push({ c: v3(p2.x, p2.y + tip * 0.3, p2.z), r: tip, mid: v3(p1.x, p1.y, p1.z) });
    return p1;
  };
  if (o.layered) {
    // pagoda tiers (Terminalia, casuarina): whorls of near-level branches up a leader
    const tiers = o.layered;
    for (let k = 0; k < tiers; k++) {
      const t = k / Math.max(1, tiers - 1);
      const y = Ht + (H - Ht - ry * 0.25) * t;
      const from = { x: top.x, y, z: top.z };
      const reach = R * (1 - 0.6 * t) * (0.85 + 0.3 * rnd());
      for (let q = 0; q < (o.perTier ?? 4); q++) {
        const a = (q / (o.perTier ?? 4)) * TAU + k * 1.1 + rnd() * 0.5;
        limb(from, a, reach * 0.8, reach * (o.tierRise ?? 0.18), o.r0 * 0.35 * (1 - 0.5 * t), cr * (1 - 0.45 * t));
      }
    }
    tube(gb, [{ x: top.x, y: top.y - 0.2, z: top.z, r: o.r0 * 0.55, bend: 0.12 }, { x: top.x, y: H - 0.5, z: top.z + 0.2, r: o.r0 * 0.15, bend: 0.5 }], lod ? 4 : 5, REG.bark, 4, bark);
    clumps.push({ c: v3(top.x, H - cr * 0.6, top.z), r: cr * 0.6, mid: null });
  } else {
    for (let k = 0; k < nLimb; k++) {
      const a = (k / nLimb) * TAU + rnd() * 0.7;
      const y0 = Ht - rnd() * Ht * 0.12;
      const f = y0 / Math.max(1e-3, top.y);
      const from = { x: top.x * f, y: y0, z: top.z * f };
      const out = (R - cr * 0.6) * (0.75 + 0.3 * rnd());
      const rise = (Yc - y0) + ry * (0.1 + 0.5 * rnd());
      const p1 = limb(from, a, out, rise, o.r0 * 0.55, cr * (0.9 + 0.2 * rnd()));
      if (rnd() < 0.6) clumps.push({ c: v3(p1.x + Math.cos(a) * 0.5, p1.y + cr * 0.35, p1.z + Math.sin(a) * 0.5), r: cr * 0.72, mid: null });
    }
    // the leader, and a clump on top
    tube(gb, [{ x: top.x, y: top.y - 0.2, z: top.z, r: o.r0 * 0.6, bend: 0.12 }, { x: top.x, y: Yc + ry * 0.4, z: top.z + 0.3, r: o.r0 * 0.2, bend: 0.4 }], lod ? 4 : 5, REG.bark, 4, bark);
    clumps.push({ c: v3(top.x, Yc + ry * 0.45, top.z), r: cr * 1.05, mid: null });
  }
  // smaller clumps budding off the big ones: a lumpy, cloud-like outline instead of a few round balls
  for (const cl of clumps.slice()) {
    if (cl.r < cr * 0.85) continue;
    for (let k = rnd() < 0.5 ? 1 : 2; k > 0; k--) {
      const d = randDir(rnd); d.y = Math.abs(d.y) * 0.4 + 0.1; d.normalize();
      clumps.push({ c: cl.c.clone().addScaledVector(d, cl.r * 0.85), r: cl.r * (0.5 + rnd() * 0.15), mid: null });
    }
  }
  const crownC = v3(top.x, Yc, top.z);
  const flat = o.flat ?? 0.66;
  const len0 = o.twig ?? Math.min(3.4, Math.max(1.5, cr * 0.8));
  const len = lod ? len0 * 1.55 : len0;
  for (const cl of clumps) {
    const ao = (p) => {
      const dy = (p.y - crownC.y) / Math.max(3, ry), dr = Math.hypot(p.x - crownC.x, p.z - crownC.z) / Math.max(4, R * 0.7);
      const shell = Math.min(1, p.distanceTo(cl.c) / cl.r);
      return Math.max(0.38, Math.min(1.1, 0.48 + 0.2 * dy + 0.18 * dr + 0.34 * shell));
    };
    const bend = (p) => (0.35 + 0.08 * Math.max(0, p.y - crownC.y + 3)) * Math.min(1.6, H / 16);
    const n = twigsFor(cl.r, flat, len, lod ? 1.45 : 2.0) * (o.fill ?? 1);
    clump(gb, leafRnd, cl.c, cl.r, Math.round(n), {
      regions: o.sprays, len: [len * 0.85, len * 1.15], ao, bend, flat, flut: 0.08, branchlets: lod ? 0 : Math.round(cl.r * 1.2), barkCol: bark,
      color: o.tints ? (k, r) => o.tints(k, r) : () => o.tint ?? T.leaf, wid: o.wid, droop: o.droop, lift: o.lift,
    });
    // lianas from limb midpoints and the outer clumps
    if (o.vines && cl.mid && rnd() < o.vines) vine(gb, cl.mid.clone().add(v3(rnd() - 0.5, -0.2, rnd() - 0.5)), rnd, cl.mid.y * (0.55 + 0.4 * rnd()), lod ? 1 : 2);
  }
  // epiphytes: bromeliads on the limbs, bird's-nest ferns on the trunk
  if (!lod && o.epi) {
    const re = mulberry32(seed + 5);
    let k = 0;
    for (const cl of clumps) if (cl.mid && k++ < o.epi) rosette(gb, re, cl.mid.clone().add(v3(0, 0.25, 0)), 0.65 + re() * 0.25, 0.3);
    for (let q = 0; q < Math.min(3, o.epi); q++) {
      const t = 0.3 + 0.2 * q + re() * 0.1, p = at(t), a = re() * TAU, rr = p.r * 0.9;
      rosette(gb, re, v3(p.x + Math.cos(a) * rr, p.y, p.z + Math.sin(a) * rr), 1.0 + re() * 0.35, 0.05);
    }
  }
  if (o.flowers && !lod) {
    const fr = mulberry32(seed + 9);
    for (const cl of clumps) for (let k = 0; k < o.flowers; k++) {
      const d = randDir(fr); d.y = Math.abs(d.y);
      const c = cl.c.clone().add(v3(d.x * cl.r * 0.95, d.y * cl.r * flat * 0.95, d.z * cl.r * 0.95));
      const n = d.clone().normalize(), s = 0.11 + 0.04 * fr();
      const right = v3(-n.z, 0, n.x).normalize().multiplyScalar(s), up = v3().crossVectors(n, right).normalize().multiplyScalar(s);
      card(gb, c, right, up, n, REG.flower, o.flowerTint ?? [1, 1, 1], 0.5);
    }
  }
  if (o.fruit && !lod) {
    const fr = mulberry32(seed + 11);
    for (const cl of clumps) for (let k = 0; k < o.fruit; k++) {
      const d = randDir(fr); d.y = -Math.abs(d.y) * 0.6;
      lump(gb, cl.c.clone().add(v3(d.x * cl.r * 0.7, d.y * cl.r * 0.7, d.z * cl.r * 0.7)), o.fruitR ?? 0.12, o.fruitCol ?? [0.55, 0.7, 0.3], 0.4);
    }
  }
  // heliotrope: silvery leaves (the shader takes this share of their colour out)
  if (o.silver) for (let k = 0; k < gb.w.length / 4; k++) if (gb.w[k * 4 + 2] > 0.5) gb.c[k * 4 + 3] = 0.55;
  return gb;
}

/** Palms: a curved ringed trunk, a crown of arching fronds, dead fronds hanging under it, nuts. */
function palm(o, lod, seed) {
  const rnd = mulberry32(seed), gb = new GB();
  const H = o.H, nT = lod ? 4 : 14;
  const la = rnd() * TAU, lean = o.lean ?? 1.5;
  const path = [];
  for (let k = 0; k <= nT; k++) {
    const t = Math.pow(k / nT, lod ? 1.2 : 1.5), bow = lean * (t * t * (o.curve ?? 1) + t * (1 - (o.curve ?? 1)));
    path.push({ x: Math.cos(la) * bow, y: k ? H * t : -0.25, z: Math.sin(la) * bow + 0.3 * Math.sin(t * 3) * (o.wiggle ?? 1), r: o.r0 * (1 - 0.15 * t), bend: (o.sway ?? 1.1) * t * t });
  }
  // a palm's foot: a swollen bole, the mass of its roots just showing at the ground
  tube(gb, path, lod ? 4 : 9, REG.palmTrunk, o.ringTile ?? 2.2, o.trunkCol ?? [1.2, 1.18, 1.12], { foot: { n: 7, amp: 0.55, h: 0.3, phase: la } });
  if (!lod) {
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * TAU + rnd() * 0.4, r0 = o.r0 * 1.25, out = 0.12 + rnd() * 0.18, y0 = 0.1 + rnd() * 0.25;
      tube(gb, [{ x: Math.cos(a) * r0 * 0.8, y: y0, z: Math.sin(a) * r0 * 0.8, r: 0.022, bend: 0 }, { x: Math.cos(a) * (r0 + out), y: -0.06, z: Math.sin(a) * (r0 + out), r: 0.016, bend: 0 }],
        3, REG.palmTrunk, 1.0, [0.95, 0.85, 0.72]);
    }
  }
  const top = path[nT];
  if (o.shaft) tube(gb, [{ ...top, r: o.r0 * 1.15 }, { x: top.x, y: top.y + o.shaft, z: top.z, r: o.r0 * 0.95, bend: top.bend }], lod ? 4 : 7, REG.banana, 10, [0.72, 0.95, 0.62]);
  const o0 = v3(top.x, top.y + (o.shaft ?? 0) + 0.1, top.z);
  const n = lod ? Math.ceil(o.fronds * 0.55) : o.fronds;
  // close to, the leaflets are real (DETAIL 2 fuller than 1); further off, the same fronds painted on cards
  const real = !lod && DETAIL >= 1;
  const tint = o.tint ?? T.palm, mean = MEANS.palm ?? [0.1, 0.2, 0.03];
  for (let k = 0; k < n; k++) {
    const kk = lod ? Math.round((k * o.fronds) / n) : k;
    const yaw = kk * 2.39996 + rnd() * 0.3, age = kk / o.fronds;
    const pitch = (o.pitch ?? 0.85) - age * (o.fall ?? 1.0) + rnd() * 0.15;
    const len = o.frondLen * (0.85 + 0.3 * rnd()), twist = (rnd() - 0.5) * 0.4, seed = rnd();
    const leafAge = Math.max(0, age - 0.55) * 1.3;
    if (real) {
      leaflets(gb, o0, yaw, pitch, len, (o.droop ?? 1.2) + age * 0.8, {
        pairs: Math.round((DETAIL >= 2 ? 48 : 38) * Math.min(1.2, len / 4.4)), segs: 2, leafLen: (o.frondW ?? 0.95) * 1.2,
        leafW: (DETAIL >= 2 ? 0.027 : 0.032) * (o.frondW ?? 0.95),
        hang: 0.55, bend0: o.sway ?? 1.1, bendL: 1.4, flut: 0.18, ao0: 0.5, twist, seed, age: leafAge,
        color: [mean[0] * tint[0] * 1.05, mean[1] * tint[1] * 1.05, mean[2] * tint[2] * 1.05],
      });
    } else {
      frond(gb, o0, yaw, pitch, len, o.frondW ?? 0.95, lod ? 2 : 6, (o.droop ?? 1.2) + age * 0.8, REG.palm,
        { fold: 0.42, flat: false, bend0: o.sway ?? 1.1, bendL: 1.4, flut: 0.18, ao0: 0.55, color: tint, twist, seed, age: leafAge });
    }
  }
  const dead = lod ? Math.min(2, o.dead ?? 0) : o.dead ?? 0;
  for (let k = 0; k < dead; k++) {
    frond(gb, v3(o0.x, o0.y - 0.4, o0.z), k * 1.7 + 0.4, -1.1 - rnd() * 0.3, o.frondLen * 0.75 + rnd(), 0.6, lod ? 2 : 3, 0.25, REG.deadFrond,
      { fold: 0.1, flat: !!lod, bend0: o.sway ?? 1.1, bendL: 0.3, flut: 0.02, ao0: 0.6, thru: 0.3 });
  }
  if (!lod && o.nuts) {
    for (let k = 0; k < o.nuts; k++) {
      const a = k * 1.05 + rnd() * 0.4, c = v3(o0.x + Math.cos(a) * 0.32, o0.y - 0.45 - rnd() * 0.25, o0.z + Math.sin(a) * 0.32);
      lump(gb, c, 0.15, o.nutCol ?? [0.55, 0.6, 0.35], o.sway ?? 1.1);
    }
  }
  return { gb, top: o0 };
}

function coconut(v, lod) {
  const o = [
    { H: 11, r0: 0.2, lean: 2.6, curve: 1, fronds: 17, frondLen: 4.6, dead: 4, nuts: 7 },
    { H: 12.5, r0: 0.21, lean: 1.4, curve: 0.8, fronds: 16, frondLen: 4.4, dead: 3, nuts: 6 },
    { H: 14, r0: 0.22, lean: 0.4, curve: 0.5, fronds: 18, frondLen: 4.8, dead: 2, nuts: 8 },
  ][v];
  return palm(o, lod, 23 + v * 17).gb;
}

function areca(v, lod) {
  const gb = new GB();
  const stems = v ? [[0, 0, 11], [0.5, 0.3, 8.5], [-0.4, 0.45, 7.2]] : [[0, 0, 9.5]];
  let parts = [];
  stems.forEach(([x, z, h], k) => {
    const { gb: g } = palm({ H: h, r0: 0.14, lean: 0.5 + k * 0.4, curve: 0.6, fronds: 9, frondLen: 2.8, frondW: 0.75, pitch: 1.05, fall: 1.0, droop: 1.3,
      dead: 1, shaft: 1.0, ringTile: 1.4, trunkCol: [1.35, 1.38, 1.3], tint: T.areca, sway: 0.9, wiggle: 0.3 }, lod, 61 + v * 13 + k * 5);
    parts.push([g, x, z]);
  });
  return merge(gb, parts);
}

function fanpalm(v, lod) {
  const rnd = mulberry32(91 + v * 7), gb = new GB();
  const H = v ? 9 : 6.5;
  const nT = lod ? 3 : 8;
  const path = [];
  for (let k = 0; k <= nT; k++) { const t = k / nT; path.push({ x: 0.4 * t * t, y: H * t, z: 0.1 * Math.sin(t * 3), r: 0.23 * (1 - 0.1 * t) + (t < 0.06 ? (0.06 - t) * 3 : 0), bend: 0.5 * t * t }); }
  tube(gb, path, lod ? 4 : 7, REG.palmTrunk, 1.6, [1.0, 0.98, 0.9]);
  const top = v3(path[nT].x, path[nT].y, path[nT].z);
  const n = lod ? 11 : 22;
  for (let k = 0; k < n; k++) {
    const yaw = k * 2.39996 + rnd() * 0.3, age = k / n;
    const pitch = 1.2 - age * 1.3 + rnd() * 0.2, pl = 1.4 + rnd() * 0.5;
    const dir = v3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const end = top.clone().addScaledVector(dir, pl);
    if (!lod) stalk(gb, top, end, 0.03, [0.5, 0.6, 0.35], 0.5, 0.8);
    const L = 1.6 + rnd() * 0.3;
    frond(gb, end, yaw, pitch * 0.7 - 0.1, L, L * 0.5, 2, 0.5 + rnd() * 0.3, REG.fan, { fold: lod ? 0 : 0.15, flat: !!lod, bend0: 0.8, bendL: 0.6, flut: 0.1, ao0: 0.7, color: T.leaf, twist: (rnd() - 0.5) * 0.6 });
  }
  // a skirt of old dead leaves hanging round the trunk under the crown
  const skirt = v ? (lod ? 4 : 9) : 0;
  for (let k = 0; k < skirt; k++) {
    const yaw = k * 2.39996, L = 1.4 + rnd() * 0.4;
    frond(gb, v3(top.x + Math.sin(yaw) * 0.25, top.y - 0.4 - rnd() * 0.8, top.z + Math.cos(yaw) * 0.25), yaw, -1.35, L, L * 0.42, 2, 0.1, REG.fan,
      { fold: 0, flat: true, bend0: 0.5, bendL: 0.1, flut: 0.01, ao0: 0.5, color: [1.6, 1.15, 0.65], thru: 0.2 });
  }
  return gb;
}

/** Tree fern (Cyathea): fibrous trunk and a crown of lacy arching fronds over a skirt of dead ones (Isla's). */
function treefern(v, lod) {
  const rnd = mulberry32(31 + v * 9), gb = new GB();
  const H = v ? 5.4 : 3.6, nT = lod ? 2 : 5;
  const path = [];
  for (let k = 0; k <= nT; k++) { const t = k / nT; path.push({ x: 0.5 * t * t * (v ? 1 : -0.6), y: H * t, z: 0, r: 0.2 - 0.03 * t + (t > 0.9 ? 0.06 : 0), bend: 0.35 * t * t }); }
  tube(gb, path, lod ? 4 : 6, REG.fernTrunk, 2.0, [1.15, 1.1, 1.05]);
  const top = path[nT], o = v3(top.x, top.y + 0.1, top.z);
  const n = lod ? 8 : 15;
  for (let k = 0; k < n; k++) {
    const yaw = k * 2.39996 + rnd() * 0.25, pitch = 0.95 - (k % 3) * 0.3 - rnd() * 0.2;
    frond(gb, o, yaw, pitch, 2.7 + rnd() * 0.8, 0.5, lod ? 2 : 5, 1.6 + rnd() * 0.5, REG.fern, { fold: lod ? 0 : 0.25, flat: !!lod, bend0: 0.35, bendL: 0.6, flut: 0.08, ao0: 0.6 });
  }
  if (!lod) for (let k = 0; k < 5; k++) {
    frond(gb, v3(o.x, o.y - 0.25, o.z), k * 1.3, -1.25, 1.8 + rnd() * 0.5, 0.32, 2, 0.1, REG.deadFrond, { fold: 0.05, bend0: 0.35, bendL: 0.1, flut: 0, ao0: 0.5, color: [0.75, 0.6, 0.5], thru: 0.2 });
  }
  return gb;
}

/** Banana clump: pseudostems with big paddle leaves, the oldest torn and browning (Isla's, fuller). */
function banana(v, lod) {
  const rnd = mulberry32(41 + v * 3), gb = new GB();
  const stems = v ? [[0, 0, 3.4], [0.6, 0.3, 2.6], [-0.5, 0.45, 3.9], [0.1, -0.6, 2.0]] : [[0, 0, 2.8], [0.55, 0.3, 2.0], [-0.45, 0.4, 3.2]];
  for (const [sx, sz, h] of stems) {
    tube(gb, [{ x: sx, y: -0.1, z: sz, r: 0.15, bend: 0 }, { x: sx, y: h * 0.5, z: sz, r: 0.12, bend: 0.1 }, { x: sx + 0.05, y: h, z: sz, r: 0.09, bend: 0.25 }], lod ? 4 : 6, REG.banana, 10, [0.9, 1, 0.75]);
    const nl = lod ? 4 : 7;
    for (let k = 0; k < nl; k++) {
      // the youngest stands up half rolled; the oldest hang down along the stem, yellowing and shredded
      const yaw = k * 2.39996 + rnd(), old = k >= nl - 2, young = k === 0;
      const pitch = 1.15 - rnd() * 0.45 - (old ? 0.8 : 0) + (young ? 0.25 : 0), len = 2.0 + rnd() * 0.7, droop = 1.4 + rnd() * 0.6 - (young ? 0.6 : 0);
      const age = k === nl - 1 ? 0.5 + 0.4 * rnd() : old ? 0.2 + 0.25 * rnd() : 0.08 * rnd();
      const torn = old ? 7 : k > 1 ? 2 + Math.floor(rnd() * 4) : 0;
      frond(gb, v3(sx, h - 0.1, sz), yaw, pitch, len, 0.4, lod ? 3 : 10, droop, REG.banana, {
        fold: young ? 0.55 : 0.16, cols: lod ? 3 : 5, bend0: 0.25, bendL: 0.9, flut: 0.12, ao0: 0.7, twist: (rnd() - 0.5) * 0.6,
        color: old ? [1.08, 1.02, 0.85] : [1, 1, 1], kind: LEAF.single, age, seed: rnd(), nUp: 0.15,
        wave: lod ? 0 : 0.05, waves: 6, tears: lod ? Math.min(1, torn) : torn, sag: old ? 0.6 : 0.3, slant: 0.22,
      });
    }
  }
  return gb;
}

/** Papaya: a slim scarred trunk, a crown of lobed leaves on long stalks, green fruit under them. */
function papaya(v, lod) {
  const rnd = mulberry32(71), gb = new GB();
  const H = 5;
  const path = [{ x: 0, y: 0, z: 0, r: 0.14, bend: 0 }, { x: 0.1, y: H * 0.5, z: 0.05, r: 0.12, bend: 0.1 }, { x: 0.25, y: H, z: 0.1, r: 0.09, bend: 0.35 }];
  tube(gb, path, lod ? 4 : 6, REG.palmTrunk, 1.2, [1.2, 1.22, 1.05]);
  const top = v3(0.25, H, 0.1);
  const n = lod ? 8 : 15;
  for (let k = 0; k < n; k++) {
    const yaw = k * 2.39996 + rnd() * 0.3, pitch = 0.9 - (k / n) * 1.1;
    const dir = v3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const end = top.clone().addScaledVector(dir, 0.9 + rnd() * 0.4);
    if (!lod) stalk(gb, top, end, 0.02, [0.75, 0.85, 0.5], 0.35, 0.6);
    const L = 0.85 + rnd() * 0.25;
    frond(gb, end, yaw, -0.15 - rnd() * 0.3, L, L * 0.5, 2, 0.4, REG.palmate, { fold: lod ? 0 : 0.12, flat: !!lod, bend0: 0.6, bendL: 0.3, flut: 0.1, ao0: 0.75 });
  }
  if (!lod) for (let k = 0; k < 9; k++) {
    const a = k * 2.2, y = H - 0.35 - (k % 3) * 0.18;
    lump(gb, v3(0.25 + Math.cos(a) * 0.15, y, 0.1 + Math.sin(a) * 0.15), 0.1, k % 4 === 0 ? [1.4, 1.0, 0.35] : [0.62, 0.8, 0.32], 0.35, REG.palmTrunk, 0.15);
  }
  return gb;
}

/** Pandanus: a leaning trunk on prop roots, forking into branches that end in spiral tufts of long straps. */
function pandanus(v, lod) {
  const rnd = mulberry32(101 + v * 5), gb = new GB();
  const H = v ? 5.2 : 4.2, la = rnd() * TAU, lean = 0.9;
  const tip = v3(Math.cos(la) * lean, H * 0.62, Math.sin(la) * lean);
  tube(gb, [{ x: 0, y: 0.9, z: 0, r: 0.16, bend: 0 }, { x: tip.x * 0.5, y: tip.y * 0.5, z: tip.z * 0.5, r: 0.14, bend: 0.1 }, { ...tip, r: 0.12, bend: 0.25 }], lod ? 4 : 6, REG.palmTrunk, 1.0, [1.1, 1.05, 0.95]);
  // prop roots from the lower trunk, splaying into the sand
  const roots = lod ? 3 : 6;
  for (let k = 0; k < roots; k++) {
    const a = (k / roots) * TAU + rnd() * 0.5, out = 0.5 + rnd() * 0.5, y0 = 0.6 + rnd() * 0.8;
    tube(gb, [{ x: 0, y: y0, z: 0, r: 0.06, bend: 0 }, { x: Math.cos(a) * out * 0.6, y: y0 * 0.45, z: Math.sin(a) * out * 0.6, r: 0.055, bend: 0 }, { x: Math.cos(a) * out, y: -0.1, z: Math.sin(a) * out, r: 0.06, bend: 0 }], 4, REG.palmTrunk, 1.0, [0.95, 0.9, 0.8]);
  }
  const tufts = v ? 4 : 3;
  for (let k = 0; k < tufts; k++) {
    const a = (k / tufts) * TAU + rnd(), out = 0.8 + rnd() * 0.8, up = H * 0.38 * (0.7 + 0.5 * rnd());
    const end = v3(tip.x + Math.cos(a) * out, tip.y + up, tip.z + Math.sin(a) * out);
    tube(gb, [{ ...tip, r: 0.09, bend: 0.25 }, { x: end.x, y: end.y, z: end.z, r: 0.06, bend: 0.5 }], lod ? 3 : 5, REG.palmTrunk, 1.0, [1.1, 1.05, 0.95]);
    const nl = lod ? 9 : 22;
    for (let q = 0; q < nl; q++) {
      const yaw = q * 2.39996 + k, pitch = 1.1 - (q / nl) * 1.6;
      frond(gb, end, yaw, pitch, 1.5 + rnd() * 0.5, 0.075, lod ? 2 : 4, 0.9 + rnd() * 0.4, REG.strap, { fold: 0.4, flat: !!lod, bend0: 0.5, bendL: 0.4, flut: 0.05, ao0: 0.65, color: q > nl - 4 ? [1.25, 1.1, 0.75] : [1, 1.02, 0.95], kind: LEAF.single, age: q > nl - 4 ? 0.6 + 0.3 * rnd() : 0.1 * rnd(), seed: rnd(), nUp: 0.3 });
    }
  }
  return gb;
}

/** Mangrove: arching prop roots holding up a short trunk and a dense glossy crown. */
function mangrove(v, lod) {
  const rnd = mulberry32(131), gb = new GB();
  const H = 6, hub = v3(0, 2.0, 0);
  tube(gb, [{ x: 0, y: 1.6, z: 0, r: 0.16, bend: 0 }, { x: 0.2, y: 4.0, z: 0.1, r: 0.12, bend: 0.2 }], lod ? 4 : 6, REG.bark, 4, [1.25, 1.15, 1.05]);
  const roots = lod ? 5 : 11;
  for (let k = 0; k < roots; k++) {
    const a = (k / roots) * TAU + rnd() * 0.4, out = 1.0 + rnd() * 0.9, y0 = 1.3 + rnd() * 1.2;
    tube(gb, [{ x: 0, y: y0, z: 0, r: 0.07, bend: 0 }, { x: Math.cos(a) * out * 0.55, y: y0 + 0.2, z: Math.sin(a) * out * 0.55, r: 0.06, bend: 0 }, { x: Math.cos(a) * out, y: -0.2, z: Math.sin(a) * out, r: 0.06, bend: 0 }],
      lod ? 3 : 4, REG.bark, 3, [1.1, 1.0, 0.92], { ao: (p) => 0.6 + 0.4 * Math.min(1, p.y / 2) });
  }
  void hub;
  const lr = mulberry32(133 + lod);
  for (const [x, y, z, r] of [[0.2, 4.6, 0.1, 1.9], [1.1, 4.0, 0.6, 1.3], [-0.9, 4.1, -0.5, 1.3], [-0.2, 4.0, 1.1, 1.2], [0.6, 4.0, -1.0, 1.2]]) {
    const c = v3(x, y, z), len = lod ? 1.4 : 0.95;
    clump(gb, lr, c, r, twigsFor(r, 0.7, len, lod ? 1.4 : 2), { regions: [REG.bushS1, REG.bushS2], len: [len * 0.85, len * 1.15], flat: 0.7, ao: (p) => 0.45 + 0.35 * Math.min(1, p.distanceTo(c) / r) + 0.2 * Math.min(1, (p.y - 3) / 3), bend: () => 0.25, color: () => T.dark, branchlets: lod ? 0 : 2 });
  }
  void H;
  return gb;
}

/** Bamboo: a clump of jointed culms leaning out and arching over, narrow leaves hanging along their tops. */
function bamboo(v, lod) {
  const rnd = mulberry32(151 + v), gb = new GB(), lr = mulberry32(157 + lod);
  const n = v ? 14 : 20, H = v ? 8.5 : 10.5;
  for (let k = 0; k < n; k++) {
    const a = rnd() * TAU, r0 = 0.15 + 0.55 * Math.sqrt(rnd()), h = H * (0.65 + 0.4 * rnd()), out = 2.2 + 3.4 * rnd();
    const x0 = Math.cos(a) * r0, z0 = Math.sin(a) * r0, segs = lod ? 3 : 6;
    const path = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      path.push({ x: x0 + Math.cos(a) * out * t * t, y: h * t - out * 0.25 * t * t * t, z: z0 + Math.sin(a) * out * t * t, r: 0.065 * (1 - 0.5 * t), bend: 1.2 * t * t });
    }
    tube(gb, path, lod ? 3 : 5, REG.palmTrunk, 0.9, k % 5 === 0 ? [1.5, 1.4, 0.65] : [0.75, 1.15, 0.5]);
    // leaves on the upper culm, in hanging sprays
    const m = lod ? 4 : 9;
    for (let q = 0; q < m; q++) {
      const t = 0.45 + 0.55 * (q / m), p = path[Math.min(segs, Math.round(t * segs))];
      const base = v3(p.x, p.y, p.z), dir = randDir(lr); dir.y = -Math.abs(dir.y) * 0.5 - 0.1; dir.normalize();
      spray(gb, base, dir, lr() * 6.28, lod ? 1.6 : 1.15, q & 1 ? REG.sprayB1 : REG.sprayB2, { bend: () => 1.2 * t * t, flut: 0.1, droop: 0.2, color: T.bright, ao: () => 0.7 + 0.3 * t });
    }
  }
  return gb;
}

/** A dead tree: bare grey bark, broken limbs, lianas hanging off it. */
function snag(v, lod) {
  const rnd = mulberry32(171 + v * 3), gb = new GB();
  const H = v ? 15 : 9, nT = lod ? 4 : 10, r0 = v ? 0.36 : 0.3;
  const path = [];
  for (let k = 0; k <= nT; k++) { const t = k / nT; path.push({ x: 0.5 * t * t, y: H * t, z: 0.2 * Math.sin(t * 2), r: r0 * (1 - 0.55 * t) + (t < 0.1 ? (0.1 - t) * 2 : 0), bend: 0.05 * t }); }
  tube(gb, path, lod ? 5 : 8, REG.bark, 4.5, T.barkGrey, { ao: footShade(2), mossSide: mossSide(v, H) });
  const limbs = v ? 4 : 3;
  for (let k = 0; k < limbs; k++) {
    const t = 0.55 + 0.4 * rnd(), p = path[Math.round(t * nT)], a = rnd() * TAU, L = 1.5 + rnd() * (v ? 4 : 2.5);
    tube(gb, [{ ...p, r: p.r * 0.6 }, { x: p.x + Math.cos(a) * L, y: p.y + L * (0.3 + 0.5 * rnd()), z: p.z + Math.sin(a) * L, r: p.r * 0.2, bend: 0.1 }], lod ? 3 : 5, REG.bark, 4, T.barkGrey);
    if (!lod && rnd() < 0.7) vine(gb, v3(p.x + Math.cos(a) * L * 0.6, p.y + L * 0.3, p.z + Math.sin(a) * L * 0.6), rnd, p.y * 0.8, 2, 0.1);
  }
  if (!lod) for (let k = 0; k < 4; k++) {
    // bracket fungi on the trunk
    const p = path[1 + (k % (nT - 2))], a = rnd() * TAU;
    lump(gb, v3(p.x + Math.cos(a) * p.r, p.y, p.z + Math.sin(a) * p.r), 0.18, [1.6, 1.4, 1.0], 0, REG.palmTrunk, 0.05);
  }
  return gb;
}

/** A beach shrub of glossy, fleshy leaves, leafy down to the sand (Isla's bush, in more clumps). */
function shrub(v, lod, o) {
  const rnd = mulberry32(o.seed + v), gb = new GB(), lr = mulberry32(o.seed * 3 + lod);
  const k = o.size ?? 1;
  const clumps = [[0, 0.95, 0, 0.62], [0.45, 0.62, 0.22, 0.5], [-0.4, 0.58, -0.28, 0.48], [-0.1, 0.45, 0.48, 0.45], [0.22, 0.4, -0.45, 0.4], [0.7, 0.42, -0.3, 0.36], [-0.65, 0.4, 0.35, 0.38]];
  void rnd;
  for (const [x, y, z, r] of clumps) {
    const c = v3(x * k, y * k, z * k), rr = r * k, len = (lod ? 1.05 : 0.72) * Math.min(1.5, k);
    const ao = (q) => 0.42 + 0.3 * Math.min(1, q.distanceTo(c) / rr) + 0.28 * Math.min(1, q.y / (1.4 * k));
    clump(gb, lr, c, rr, twigsFor(rr, 0.8, len, lod ? 1.3 : 2.1), { regions: o.regions, len: [len * 0.85, len * 1.15], flat: 0.8, ao, bend: (q) => 0.1 * q.y, color: () => o.tint, flut: 0.05, under: 0.2 });
  }
  return gb;
}

/** Merges plants built apart (palms in a clump): [gb, dx, dz] each into one. */
function merge(into, parts) {
  for (const [g, dx, dz] of parts) {
    const base = into.p.length / 3;
    for (let k = 0; k < g.p.length; k += 3) into.p.push(g.p[k] + dx, g.p[k + 1], g.p[k + 2] + dz);
    into.n.push(...g.n); into.uv.push(...g.uv); into.c.push(...g.c); into.w.push(...g.w); into.l.push(...g.l);
    for (const i of g.i) into.i.push(i + base);
  }
  return into;
}

/** Banyan: a dome of a crown on a thicket of pillar roots, where the old shape had its trunks. */
function banyan(v, lod, meta) {
  const o = { H: meta.height, R: meta.crowns[0].r * 0.95, ry: meta.crowns[0].ry, r0: 1.0, limbs: 7, lean: 0.2, sprays: [REG.sprayA1, REG.sprayA2, REG.bushS1], tint: T.dark, vines: 0.7, epi: 4, flat: 0.5, bark: T.barkGrey, wander: 0.1 };
  const gb = broadleaf(o, lod, 191 + v);
  const rnd = mulberry32(193 + v);
  for (const [x, z, r] of meta.trunks.slice(1)) {
    const h = meta.crowns[0].c[1] - meta.crowns[0].ry * 0.4;
    tube(gb, [{ x, y: -0.1, z, r: r * 0.7, bend: 0 }, { x: x * 0.95, y: h * 0.5, z: z * 0.95, r: r * 0.55, bend: 0.05 }, { x: x * 0.85, y: h, z: z * 0.85, r: r * 0.4, bend: 0.2 }], lod ? 4 : 6, REG.bark, 4, T.barkGrey, { ao: footShade(2.5) });
  }
  if (!lod) for (let k = 0; k < 14; k++) {
    // aerial roots, still hanging free
    const a = rnd() * TAU, d = 2 + rnd() * o.R * 0.7, y = meta.crowns[0].c[1] - meta.crowns[0].ry * 0.5;
    vine(gb, v3(Math.cos(a) * d, y, Math.sin(a) * d), rnd, y * (0.4 + 0.5 * rnd()), 1, 0.15);
  }
  return gb;
}

// ---------------------------------------------------------------- the table
// variants: how many shapes at each treeDetail (0, 1, 2); build(v, lod, meta of an old shape of this species)
const CANOPY = [
  { H: 22, R: 10, ry: 6.4, r0: 0.5, limbs: 6, fill: 1.2, sprays: [REG.sprayA1, REG.sprayA2], tint: T.leaf, vines: 0.6, epi: 3, buttress: { n: 4, h: 1.6, reach: 1.0 } },
  { H: 19, R: 11.5, ry: 6, r0: 0.42, limbs: 6, fill: 1.2, sprays: [REG.sprayB1, REG.sprayB2], tint: T.dark, vines: 0.4, epi: 2, bark: T.barkGrey },
  { H: 25, R: 15.5, ry: 7.6, r0: 0.62, limbs: 7, fill: 1.15, sprays: [REG.sprayA2, REG.sprayB1], tint: T.blue, vines: 0.8, epi: 4, buttress: { n: 5, h: 2.2, reach: 1.5 }, bark: T.barkDark },
];
const GIANT = [
  { H: 36, R: 23, ry: 10, r0: 1.05, limbs: 8, fill: 1.1, sprays: [REG.sprayA1, REG.sprayA2], tint: T.dark, vines: 0.9, epi: 5, buttress: { n: 6, h: 3.4, reach: 2.4 }, bark: T.barkPale, wander: 0.15, lean: 0.3 },
  { H: 31, R: 19, ry: 9.5, r0: 0.95, limbs: 7, fill: 1.1, sprays: [REG.sprayB1, REG.sprayB2], tint: T.leaf, vines: 0.9, epi: 5, buttress: { n: 5, h: 2.8, reach: 2.0 }, bark: T.barkGrey, wander: 0.2, lean: 0.4 },
];
const almondTints = (k, r) => (r() < 0.14 ? [1.7, 0.75, 0.4] : r() < 0.2 ? [1.4, 1.2, 0.55] : T.leaf);
const heliotropeTint = [1.25, 1.32, 1.22];

export const JUNGLE = {
  coconut: { variants: [1, 2, 3], build: (v, lod) => coconut(v, lod), pick: (ov, n) => Math.min(n - 1, [0, 0, 1, 2, 2, 1][ov] ?? 0) },
  areca: { variants: [1, 2, 2], build: (v, lod) => areca(v, lod), pick: (ov, n) => Math.min(n - 1, ov ? 1 : 0) },
  fanpalm: { variants: [1, 2, 2], build: (v, lod) => fanpalm(v, lod), pick: (ov, n) => Math.min(n - 1, ov === 1 ? 1 : 0) },
  canopy: { variants: [1, 2, 3], build: (v, lod) => broadleaf(CANOPY[v], lod, 211 + v * 7), pick: (ov, n) => [0, 1, 2, 0][ov] % n },
  giant: { variants: [1, 1, 2], build: (v, lod) => broadleaf(GIANT[v], lod, 241 + v * 7), pick: (ov, n) => ov % n },
  banyan: { variants: [1, 1, 2], build: (v, lod, meta) => banyan(v, lod, meta), pick: (ov, n) => ov % n, byMeta: true },
  breadfruit: {
    variants: [1, 1, 2], pick: (ov, n) => ov % n,
    build: (v, lod) => broadleaf({ H: v ? 15 : 12, R: v ? 5.5 : 5, ry: 3.2, r0: 0.34, limbs: 5, sprays: [REG.palmate], tint: T.dark, wid: 1.0, twig: 1.25, fill: 0.9, droop: 0.05, lift: 0.5, fruit: 2, fruitR: 0.13, fruitCol: [0.6, 0.78, 0.32], bark: T.barkGrey, epi: 1 }, lod, 271 + v * 7),
  },
  almond: {
    variants: [1, 1, 2], pick: (ov, n) => ov % n,
    build: (v, lod) => broadleaf({ H: v ? 13 : 10.5, R: v ? 7.5 : 6.5, ry: 3.6, r0: 0.34, layered: v ? 5 : 4, perTier: 4, flat: 0.38, clumpR: 2.0, sprays: [REG.sprayA1, REG.sprayA2], tints: almondTints, bark: T.barkDark, wander: 0.15 }, lod, 301 + v * 7),
  },
  casuarina: {
    variants: [1, 1, 2], pick: (ov, n) => ov % n,
    build: (v, lod) => broadleaf({ H: v ? 21 : 17, R: 5.5, ry: 6, r0: 0.34, layered: v ? 8 : 7, perTier: 3, tierRise: 0.05, flat: 0.75, clumpR: 1.6, twig: 1.9, sprays: [REG.needles], wid: 0.9, droop: 0.5, lift: -0.2, tint: T.needle, bark: T.barkGrey, moss: false, wander: 0.1 }, lod, 331 + v * 7),
  },
  hibiscus: {
    variants: [1, 1, 2], pick: (ov, n) => ov % n,
    build: (v, lod) => broadleaf({ H: v ? 7 : 5.5, R: v ? 5 : 4.2, ry: 2.2, r0: 0.17, limbs: 4, lean: 1.2, wander: 0.6, sprays: [REG.bushS1, REG.bushS2], tint: T.bright, flowers: 2, bark: T.barkGrey, moss: false }, lod, 361 + v * 7),
  },
  heliotrope: {
    variants: [1, 1, 1], pick: () => 0,
    build: (v, lod) => broadleaf({ H: 5, R: 3.8, ry: 2, r0: 0.19, limbs: 4, lean: 0.6, wander: 0.5, sprays: [REG.bushS2, REG.bushS1], tint: heliotropeTint, bark: T.barkPale, moss: false, silver: true }, lod, 391),
  },
  mangrove: { variants: [1, 1, 1], build: (v, lod) => mangrove(v, lod), pick: () => 0 },
  pandanus: { variants: [1, 2, 2], build: (v, lod) => pandanus(v, lod), pick: (ov, n) => Math.min(n - 1, ov === 1 ? 1 : 0) },
  banana: { variants: [1, 2, 2], build: (v, lod) => banana(v, lod), pick: (ov, n) => Math.min(n - 1, ov === 1 ? 1 : 0) },
  papaya: { variants: [1, 1, 1], build: (v, lod) => papaya(v, lod), pick: () => 0 },
  treefern: { variants: [1, 2, 2], build: (v, lod) => treefern(v, lod), pick: (ov, n) => Math.min(n - 1, ov === 1 ? 1 : 0) },
  bamboo: { variants: [1, 1, 2], build: (v, lod) => bamboo(v, lod), pick: (ov, n) => ov % n },
  pisonia: {
    variants: [1, 2, 2], pick: (ov, n) => Math.min(n - 1, ov === 1 ? 1 : 0),
    build: (v, lod) => broadleaf({ H: v ? 9 : 6.5, R: v ? 6 : 4.2, ry: 2.6, r0: v ? 0.3 : 0.22, limbs: 4, lean: 1.4, wander: 0.4, sprays: [REG.sprayA1, REG.sprayA2], tint: T.lime, bark: T.barkPale, wid: 0.6 }, lod, 421 + v * 7),
  },
  snag: { variants: [1, 2, 2], build: (v, lod) => snag(v, lod), pick: (ov, n) => Math.min(n - 1, ov === 1 ? 1 : 0) },
  scaevola: { variants: [1, 1, 1], build: (v, lod) => shrub(v, lod, { seed: 451, size: 1.5, regions: [REG.bushS2, REG.bushS1], tint: [1.05, 1.28, 0.78] }), pick: () => 0 },
};

/** Ground plants drawn with the jungle's material (undergrowth.js): name -> build(lod). Two levels each. */
export const UNDER = {
  shrub: (lod) => shrub(0, lod, { seed: 501, size: 1, regions: [REG.bushS1, REG.bushS2], tint: [0.92, 1.02, 0.9] }),
  shrubBeach: (lod) => shrub(0, lod, { seed: 511, size: 0.9, regions: [REG.bushS2, REG.bushS1], tint: [1.05, 1.22, 0.8] }),
  // (three on a strong device: the nearest with real pinnae, see ground-plan.js)
  swordFern: Object.assign((lod) => groundFern(DETAIL >= 2 ? lod : lod + 1), { levels: () => (DETAIL >= 2 ? 3 : 2) }),
  taro: () => elephantEar(),
};

/** Ground fern: a shuttlecock of arching sword-fern fronds (Isla's). */
function groundFern(style) {
  // style 0: every pinna real, for the few within arm's reach; 1 the fronds painted on folded cards; 2 fewer, flat
  const rnd = mulberry32(61), gb = new GB(), lod = style >= 2 ? 1 : 0;
  const real = style === 0, mean = MEANS.fernG ?? [0.05, 0.12, 0.02];
  for (let k = 0; k < 13; k++) {
    const yaw = k * 2.39996 + rnd() * 0.3, pitch = 1.15 - rnd() * 0.55, len = 0.9 + rnd() * 0.45, droop = 1.4 + rnd() * 0.5, twist = (rnd() - 0.5) * 0.7;
    if (lod && k >= 7) continue;
    const age = rnd() < 0.2 ? 0.4 + 0.4 * rnd() : 0.1 * rnd(), seed = rnd();
    if (real) {
      leaflets(gb, v3(0, 0.02, 0), yaw, pitch, len, droop, {
        pairs: Math.round(24 * len), segs: 2, leafLen: 0.15, leafW: 0.013, hang: 0.18, angle: 1.2, gaps: 0.02,
        bend0: 0, bendL: 0.22, flut: 0.05, ao0: 0.5, twist, seed, age, rachisR: 0.005, rachis: [0.1, 0.13, 0.04],
        color: k % 4 === 3 ? [mean[0] * 1.2, mean[1] * 1.15, mean[2]] : mean,
      });
    } else {
      frond(gb, v3(0, 0.02, 0), yaw, pitch, len, lod ? 0.16 : 0.13, lod ? 2 : 3, droop, k % 4 === 3 ? REG.fernH : REG.fernG,
        { flat: !!lod, fold: 0.3, twist, bend0: 0, bendL: 0.22, flut: 0.05, ao0: 0.5, age, seed, nUp: 0.3 });
    }
  }
  return gb;
}

/** Elephant ear (Alocasia / taro): stalks holding big heart-shaped leaves out and down (Isla's). */
function elephantEar() {
  const rnd = mulberry32(53), gb = new GB();
  for (let k = 0; k < 8; k++) {
    const a = k * 2.39996, out = 0.35 + rnd() * 0.5, h = 0.9 + rnd() * 0.8;
    const tx = Math.cos(a) * out, tz = Math.sin(a) * out;
    stalk(gb, v3(0, 0, 0), v3(tx, h, tz), 0.035, [0.7, 0.8, 0.5], 0, 0.15);
    const size = 0.9 + rnd() * 0.5;
    frond(gb, v3(tx, h + 0.05, tz), Math.atan2(tx, tz), 0.35 - rnd() * 0.3, size, size * 0.42, 5, 0.9, REG.heart,
      { fold: 0.12, cols: 5, bend0: 0.15, bendL: 0.25, flut: 0.07, ao0: 0.8, kind: LEAF.single, age: k === 7 ? 0.7 : rnd() < 0.25 ? 0.35 : 0.05, seed: rnd(), wave: 0.04, waves: 4, nUp: 0.2 });
  }
  return gb;
}
