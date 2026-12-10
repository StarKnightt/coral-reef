// The living plants of the island floor, as geometry: grasses, sedges, ferns, aroids, gingers and heliconias,
// shrubs, saplings and seedlings, sprouting coconuts, beach morning glory and wildflowers. Each shape takes a
// seed and a level of detail (0 close, 1 middle distance, 2 far) and returns a Kit. The far levels keep the
// silhouette of the near ones (same blades, same leaves, fewer and bigger) so the switch does not show.
import { Kit, lin, mixc, mulc, v3, add, addS, scl, norm, cross, dirOf, UP, rand } from './ground-kit.js';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------- grasses

/** Short turf: fine blades scattered over a disc, leaning every way. Paths, glades, open ground. */
export function turf(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const all = [];
  for (let i = 0; i < 100; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * 0.32;
    all.push({
      base: v3(Math.cos(a) * d, 0, Math.sin(a) * d), head: r() * TAU, elev: r.range(0.95, 1.42), length: r.range(0.13, 0.3) * (1 - d * 0.7),
      curl: r.range(0.3, 1.1), dry: r() < 0.08, shade: r.range(0.8, 1.15), twist: r.range(-0.6, 0.6),
    });
  }
  const n = [100, 60, 18][lod], segs = [2, 1, 1][lod], wid = [0.012, 0.018, 0.034][lod];
  const base = lin('#263611'), tip = lin('#7e9b3b'), dryTip = lin('#b9a862'), dryBase = lin('#5f5730');
  for (const b of all.slice(0, n)) {
    K.blade(b.base, {
      head: b.head, elev: b.elev, length: b.length, width: wid, curl: lod ? b.curl * 0.5 : b.curl, segs,
      colBase: mulc(b.dry ? dryBase : base, b.shade), colTip: mulc(b.dry ? dryTip : tip, b.shade), sway: 0.05, up: 0.62, twist: b.twist,
    });
  }
  return K;
}

/** Tall clumping grass: arching blades from a tight crown and a few feathery seed heads. Glades, edges. */
export function tallGrass(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const blades = [];
  for (let i = 0; i < 44; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * 0.07;
    const outward = r.range(0.85, 1.4);
    blades.push({
      base: v3(Math.cos(a) * d, 0, Math.sin(a) * d), head: a + r.range(-0.4, 0.4), elev: r.range(1.0, 1.45) / Math.max(1, outward * 0.85),
      length: r.range(0.55, 1.05), curl: r.range(0.6, 1.5), dry: r() < 0.1, shade: r.range(0.85, 1.1), twist: r.range(-0.8, 0.8),
    });
  }
  const n = [44, 18, 8][lod], segs = [4, 2, 1][lod], wid = [0.015, 0.026, 0.045][lod];
  const base = lin('#33461a'), tip = lin('#9db556'), dryTip = lin('#cbb978'), dryBase = lin('#76693a');
  for (const b of blades.slice(0, n)) {
    K.blade(b.base, {
      head: b.head, elev: b.elev, length: b.length, width: wid, curl: b.curl, segs, twist: b.twist,
      colBase: mulc(b.dry ? dryBase : base, b.shade), colTip: mulc(b.dry ? dryTip : tip, b.shade), sway: 0.16, up: 0.5,
    });
  }
  // seed heads: thin stalks with a loose plume of spikelets
  const stalks = [6, 3, 0][lod];
  const straw = lin('#a8a070'), spike = lin('#b59c7c');
  for (let s = 0; s < stalks; s++) {
    const a = r() * TAU;
    const head = a, elev = r.range(1.28, 1.5), length = r.range(0.95, 1.35);
    const tipAt = K.blade(v3(Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03), {
      head, elev, length, width: [0.006, 0.01][lod], curl: 0.35, segs: [4, 2][lod], colBase: lin('#56602c'), colTip: straw, sway: 0.24, up: 0.3,
    });
    const nsp = [12, 5][lod];
    for (let k = 0; k < nsp; k++) {
      const t = 1 - (k / nsp) * 0.3;
      K.blade(tipAt.at(t), {
        head: head + r.range(-1.6, 1.6), elev: r.range(-0.4, 0.6), length: r.range(0.05, 0.11) * (lod ? 1.5 : 1), width: [0.012, 0.022][lod],
        curl: 0.5, segs: 1, colBase: spike, colTip: mixc(spike, straw, 0.5), sway: 0.25 * t, up: 0.3, aoBase: 0.95,
      });
    }
  }
  return K;
}

/** Beach grass: stiff grey-green blades fanning low over the sand, some dead and straw-coloured. */
export function beachGrass(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const blades = [];
  for (let i = 0; i < 38; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * 0.09;
    const dead = r() < 0.18;
    blades.push({
      base: v3(Math.cos(a) * d, 0, Math.sin(a) * d), head: a + r.range(-0.5, 0.5), elev: dead ? r.range(0.12, 0.45) : r.range(0.55, 1.35),
      length: r.range(0.2, 0.46), curl: r.range(0.1, 0.4), dead, shade: r.range(0.88, 1.1),
    });
  }
  const n = [38, 15, 7][lod], segs = [3, 2, 1][lod], wid = [0.009, 0.017, 0.03][lod];
  const base = lin('#4b5a32'), tip = lin('#a9b287'), deadB = lin('#8f7d55'), deadT = lin('#d6c597');
  for (const b of blades.slice(0, n)) {
    K.blade(b.base, {
      head: b.head, elev: b.elev, length: b.length, width: wid, curl: b.curl, segs,
      colBase: mulc(b.dead ? deadB : base, b.shade), colTip: mulc(b.dead ? deadT : tip, b.shade), sway: b.dead ? 0.01 : 0.05, up: 0.5, taper: 0.7,
    });
  }
  for (let s = 0; s < [3, 2, 0][lod]; s++) {
    const a = r() * TAU;
    const tip = K.blade(v3(0, 0, 0), {
      head: a, elev: r.range(1.2, 1.45), length: r.range(0.35, 0.5), width: [0.005, 0.009][lod], curl: 0.2, segs: 2,
      colBase: lin('#6c7244'), colTip: lin('#c8b98a'), sway: 0.08, up: 0.3,
    });
    // a spike of seeds at the top
    K.blade(tip.at(0.82), { head: a, elev: 1.4, length: 0.09, width: [0.016, 0.026][lod], curl: 0.1, segs: 1, colBase: lin('#b7a77a'), colTip: lin('#d9cba0'), sway: 0.09, up: 0.3, aoBase: 1 });
  }
  return K;
}

/** Sedges: triangular stems with an umbrella of bracts and brown spikelets, over a tuft of leaves. */
export function sedge(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const leafB = lin('#30461d'), leafT = lin('#7c9a3e');
  const nl = [14, 7, 4][lod], segs = [3, 2, 1][lod];
  for (let i = 0; i < nl; i++) {
    const a = r() * TAU;
    K.blade(v3(Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03), {
      head: a, elev: r.range(0.9, 1.4), length: r.range(0.25, 0.45), width: [0.01, 0.018, 0.03][lod], curl: r.range(0.5, 1.1), segs,
      colBase: leafB, colTip: leafT, sway: 0.06, up: 0.5,
    });
  }
  const ns = [7, 4, 2][lod];
  for (let i = 0; i < ns; i++) {
    const a = r() * TAU;
    const tip = K.blade(v3(Math.cos(a) * 0.02, 0, Math.sin(a) * 0.02), {
      head: a, elev: r.range(1.38, 1.55), length: r.range(0.32, 0.6), width: [0.006, 0.01, 0.016][lod], curl: 0.15, segs: [3, 2, 1][lod],
      colBase: lin('#3c5420'), colTip: lin('#6c8a36'), sway: 0.1, up: 0.25,
    });
    const top = tip.at(1);
    const nb = [4, 3, 2][lod];
    for (let k = 0; k < nb; k++) {
      K.blade(top, {
        head: a + (k / nb) * TAU + r.range(-0.3, 0.3), elev: r.range(-0.05, 0.35), length: r.range(0.08, 0.18), width: [0.008, 0.014, 0.024][lod],
        curl: 0.5, segs: lod ? 1 : 2, colBase: lin('#4d6a26'), colTip: lin('#86a443'), sway: 0.1, up: 0.5, aoBase: 1,
      });
    }
    if (lod < 2) {
      for (let k = 0; k < (lod ? 2 : 5); k++) {
        K.blade(top, {
          head: r() * TAU, elev: r.range(0.5, 1.3), length: r.range(0.025, 0.045), width: lod ? 0.028 : 0.018, curl: 0, segs: 1,
          colBase: lin('#5a4a2a'), colTip: lin('#8a7444'), sway: 0.1, up: 0.3, aoBase: 0.9,
        });
      }
    }
  }
  return K;
}

// ---------------------------------------------------------------- ferns

/** Sword fern: a fountain of narrow arching fronds with rows of pinnae. */
export function swordFern(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const fronds = [];
  const nf = 16;
  for (let i = 0; i < nf; i++) {
    const age = r();
    fronds.push({
      head: (i / nf) * TAU + r.range(-0.25, 0.25), elev: 1.4 - age * 0.55 + r.range(-0.08, 0.08), length: r.range(0.55, 0.92) * (0.85 + age * 0.25),
      curl: 0.7 + age * 1.0, age, shade: r.range(0.88, 1.1),
    });
  }
  const n = [16, 12, 8][lod], pairs = [26, 11, 0][lod], segs = [10, 5, 3][lod];
  const young = lin('#6f9a34'), old = lin('#3b6322'), rach = lin('#4a5a2a');
  for (const f of fronds.slice(0, n)) {
    const col = mulc(mixc(young, old, f.age), f.shade);
    if (pairs === 0) {
      K.blade(v3(0, 0, 0), { head: f.head, elev: f.elev, length: f.length, width: 0.15, curl: f.curl, segs, colBase: mulc(col, 0.7), colTip: col, sway: 0.12, up: 0.55, taper: 0.6 });
      continue;
    }
    // the rachis, as a thin strip
    const spine = K.blade(v3(0, 0, 0), { head: f.head, elev: f.elev, length: f.length, width: 0.007, curl: f.curl, segs, colBase: rach, colTip: col, sway: 0.12, up: 0.4 });
    for (let k = 0; k < pairs; k++) {
      const t = 0.1 + (k + 0.5) / pairs * 0.88;
      const p = spine.at(t), d = spine.dirAt(t);
      const side = norm(cross(d, UP));
      const fnrm = norm(cross(side, d));
      const pl = 0.075 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.95)), 0.55) * (1.05 - 0.35 * t) * (lod ? 1.15 : 1);
      const pw = (lod ? 0.022 : 0.011);
      for (const sgn of [-1, 1]) {
        const dir = norm(add(add(scl(side, sgn), scl(d, 0.5)), scl(fnrm, -0.12)));
        const a = K.vert(addS(p, d, -pw), fnrm, mulc(col, 0.92), 0.12 * t, 0.6 + 0.4 * t, t, 1.25);
        const b = K.vert(addS(p, d, pw), fnrm, mulc(col, 0.92), 0.12 * t, 0.6 + 0.4 * t, t, 1.25);
        const c = K.vert(addS(p, dir, pl), fnrm, mulc(col, 1.08), 0.13 * t, 0.7 + 0.3 * t, t, 1.25);
        K.tri(a, b, c);
      }
    }
  }
  return K;
}

/** Bird's nest fern: a funnel of broad, glossy, apple-green straps around a brown heart. */
export function nestFern(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const n = [16, 11, 7][lod], segs = [6, 3, 2][lod];
  const leaves = [];
  for (let i = 0; i < 16; i++) leaves.push({ head: i * 2.39996 + r.range(-0.2, 0.2), age: r(), len: r.range(0.55, 0.95), wid: r.range(0.085, 0.13), shade: r.range(0.9, 1.08) });
  leaves.sort((a, b) => a.age - b.age);
  for (const l of leaves.slice(0, n)) {
    const elev = 1.25 - l.age * 0.7;
    const dir = dirOf(l.head, elev);
    const base = v3(Math.cos(l.head) * 0.05, 0.03, Math.sin(l.head) * 0.05);
    const side = norm(cross(dir, UP));
    K.leaf(base, dir, norm(cross(side, dir)), {
      length: l.len, width: l.wid * (lod === 2 ? 1.1 : 1), segs, fold: 0.38, droop: 0.4 + l.age * 0.9,
      profile: (t) => Math.min(1, t * 5) * Math.pow(Math.max(0, 1 - t * t * t), 0.7),
      col: mulc(lin('#4f7d22'), l.shade), colTip: mulc(lin('#8fbd44'), l.shade), edge: 1.12, sway: 0.06, aoBase: 0.45, ao: 1, nUp: 0.4,
    });
  }
  K.lump(v3(0, 0.05, 0), v3(0.09, 0.07, 0.09), () => lin('#4a3522'), { detail: 0, ao: 0.6 });
  return K;
}

// ---------------------------------------------------------------- broad-leaved herbs

/** A heart-shaped aroid leaf (taro, elephant ear) hanging from the top of its stalk. */
function aroidLeaf(K, P, head, pitch, L, { col, vein, k = 16, fold = 0.3, droop = 0.35, sway = 0.08 }) {
  const F = dirOf(head, -pitch);
  const S = norm(cross(F, UP));
  const N = norm(cross(S, F));
  const radius = (phi) => {
    const c = Math.cos(phi), ap = Math.abs(phi);
    let rr = 0.4 + 0.27 * Math.pow(Math.max(0, c), 1.6) + 0.05 * Math.exp(-((phi / 0.16) ** 2));
    rr += 0.08 * Math.exp(-(((ap - 2.45) / 0.45) ** 2));
    rr *= 1 - 0.82 * Math.exp(-(((ap - Math.PI) / 0.3) ** 2));
    return rr * L;
  };
  const at = (phi, f) => {
    const rr = radius(phi) * f;
    const a = Math.cos(phi) * rr, b = Math.sin(phi) * rr;
    const off = fold * Math.abs(b) * 0.45 - droop * Math.max(0, a) * Math.max(0, a) / L + 0.12 * Math.max(0, -a);
    return { p: addS(addS(addS(P, F, a), S, b), N, off), a, b };
  };
  const nAt = (b) => norm(addS(addS(N, S, -Math.sign(b) * fold * 0.4), UP, 0.25));
  const c = K.vert(P, norm(add(N, scl(UP, 0.25))), mulc(col, 1.05), sway * 0.4, 0.95, 0.3, 0);
  const inner = [], outer = [];
  for (let i = 0; i < k; i++) {
    const phi = -Math.PI + ((i + 0.5) / k) * TAU;
    const a = at(phi, 0.5), o = at(phi, 1);
    const ua = (x) => Math.min(1, Math.max(0, x / (L * 0.67) * 0.7 + 0.3));
    const vb = (b) => Math.max(-1, Math.min(1, b / (0.42 * L)));
    inner.push(K.vert(a.p, nAt(a.b), mulc(col, 1.0), sway * 0.7, 0.95, ua(a.a), vb(a.b)));
    outer.push(K.vert(o.p, nAt(o.b), mulc(vein, 1), sway, 1, ua(o.a), vb(o.b)));
  }
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    // leave the sinus open between the two lobes
    if (i === k - 1) continue;
    K.tri(c, inner[j], inner[i]);
    K.quad(inner[i], inner[j], outer[j], outer[i]);
  }
}

/** Taro / elephant ear: a few huge heart-shaped leaves on long stalks. Damp shade, stream banks, hollows. */
export function taro(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const n = [5, 5, 3][lod];
  const stalkCol = r() < 0.4 ? lin('#5c5a48') : lin('#6f8a44');
  for (let i = 0; i < n; i++) {
    const head = (i / n) * TAU + r.range(-0.4, 0.4);
    const big = i < 3 ? 1 : 0.7;
    const elev = r.range(1.05, 1.35);
    const plen = r.range(0.55, 0.95) * big;
    const tip = dirOf(head, elev);
    const P = add(scl(tip, plen), v3(0, 0, 0));
    const mid = add(scl(tip, plen * 0.5), v3(0, 0.04, 0));
    if (lod < 2) K.tube([v3(0, -0.02, 0), mid, P], (t) => 0.018 - 0.008 * t, lod ? 3 : 4, stalkCol, { sway: (t) => t * 0.05, ao: (t) => 0.6 + 0.4 * t });
    else K.blade(v3(0, 0, 0), { head, elev, length: plen, width: 0.03, curl: 0, segs: 1, colBase: stalkCol, colTip: stalkCol, sway: 0.05, up: 0.2 });
    aroidLeaf(K, P, head + r.range(-0.3, 0.3), r.range(0.35, 0.85), r.range(0.42, 0.62) * big, {
      col: mulc(lin('#2c5719'), r.range(0.9, 1.1)), vein: mulc(lin('#3c6e24'), r.range(0.92, 1.08)), k: [16, 10, 6][lod], fold: r.range(0.2, 0.5), droop: r.range(0.2, 0.5),
    });
  }
  return K;
}

/** Heliconia: tall paddle leaves on long stalks and erect zigzag spikes of red, yellow-tipped bracts. */
export function heliconia(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const n = [6, 5, 4][lod], segs = [12, 4, 3][lod];
  for (let i = 0; i < n; i++) {
    const head = (i / n) * TAU + r.range(-0.4, 0.4);
    const elev = r.range(1.3, 1.5);
    const stalk = r.range(0.6, 1.1);
    const base = v3(Math.cos(head) * 0.06, 0, Math.sin(head) * 0.06);
    const top = add(base, scl(dirOf(head, elev), stalk));
    if (lod < 2) K.tube([base, add(base, scl(dirOf(head, elev), stalk * 0.5)), top], (t) => 0.022 - 0.01 * t, lod ? 3 : 4, lin('#55743a'), { sway: (t) => t * 0.06, ao: (t) => 0.55 + 0.4 * t });
    const ldir = dirOf(head + r.range(-0.2, 0.2), r.range(0.75, 1.15));
    const side = norm(cross(ldir, UP));
    // the older leaves are torn along their veins by the wind, and some yellow from the tip
    const old = r(), cuts = (k) => (lod ? [] : Array.from({ length: Math.floor(old * k) }, () => 2 + Math.floor(r() * (segs - 3))));
    const yellow = old > 0.8 ? (old - 0.8) * 4 : 0;
    K.leaf(top, ldir, norm(cross(side, ldir)), {
      length: r.range(0.85, 1.35), width: r.range(0.15, 0.21), segs, fold: 0.18, droop: r.range(0.6, 1.3),
      profile: (t) => Math.pow(Math.min(1, t * 6), 0.5) * Math.pow(Math.max(0, 1 - Math.pow(t, 4)), 0.55),
      col: mulc(lin('#2f5c1e'), r.range(0.92, 1.08)), colTip: mixc(mulc(lin('#4c8530'), r.range(0.92, 1.08)), lin('#9a8a2e'), yellow), sway: 0.14, aoBase: 0.7, nUp: 0.2,
      wave: lod ? 0 : 0.06, waves: 5, tears: [cuts(4), cuts(4)], sag: 0.35, seed: r(), edge: 1 - yellow * 0.15,
    });
  }
  // the inflorescences
  const nfl = [2, 1, 1][lod];
  for (let f = 0; f < nfl; f++) {
    const a = r() * TAU;
    const h = r.range(0.9, 1.45);
    const base = v3(Math.cos(a) * 0.08, 0, Math.sin(a) * 0.08);
    const lean = v3(Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12);
    const top = add(add(base, v3(0, h, 0)), lean);
    if (lod < 2) K.tube([base, add(base, v3(0, h * 0.5, 0)), top], () => 0.014, 3, lin('#5e7a3c'), { sway: (t) => t * 0.05, tag: 0 });
    const nb = [8, 5, 3][lod];
    const facing = r() * TAU;
    for (let b = 0; b < nb; b++) {
      const t = b / nb;
      const at = add(top, v3(0, t * 0.35, 0));
      const sgn = b % 2 ? 1 : -1;
      const out = dirOf(facing + (sgn > 0 ? 0 : Math.PI), 0.35);
      const L = 0.16 * (1 - t * 0.45) * (lod ? 1.2 : 1);
      const side = norm(cross(out, UP));
      // a boat-shaped bract: keel, lip and tip
      const p0 = at, p1 = addS(addS(at, out, L), UP, L * 0.45), pl = addS(addS(at, out, L * 0.5), UP, L * 0.42);
      const nk = norm(add(side, scl(UP, 0.2)));
      const i0 = K.vert(p0, nk, [0.7, 0.7, 0.7], 0.06, 0.8, 0, 2, 1);
      const i1 = K.vert(addS(p0, side, 0.02), nk, [1, 1, 1], 0.06, 0.95, 0, 2, 1);
      const i2 = K.vert(addS(p0, side, -0.02), scl(nk, -1), [1, 1, 1], 0.06, 0.95, 0, 2, 1);
      const i3 = K.vert(pl, nk, [1.05, 1.05, 1.05], 0.07, 1, 0, 2, 1);
      const i4 = K.vert(p1, nk, lin('#d9c23a'), 0.08, 1, 0, 2, 0);
      K.tri(i0, i1, i3); K.tri(i0, i3, i2); K.tri(i1, i4, i3); K.tri(i2, i3, i4);
    }
  }
  return K;
}

/** Ginger: a clump of reed-like stems with two ranks of narrow leaves, some topped with a red flower spike. */
export function ginger(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const ns = [6, 4, 3][lod];
  const stemCol = lin('#4e7330'), leafA = lin('#2f5d1f'), leafB = lin('#4f8a2e');
  for (let s = 0; s < ns; s++) {
    const a = r() * TAU, d = r() * 0.14;
    const base = v3(Math.cos(a) * d, 0, Math.sin(a) * d);
    const h = r.range(0.9, 1.65);
    const lean = v3(Math.cos(a) * h * 0.12, 0, Math.sin(a) * h * 0.12);
    const top = add(add(base, v3(0, h, 0)), lean);
    const stemAt = (t) => add(add(base, v3(0, h * t, 0)), scl(lean, t * t));
    if (lod < 2) K.tube([base, stemAt(0.5), top], (t) => 0.016 - 0.007 * t, 3, stemCol, { sway: (t) => t * 0.08, ao: (t) => 0.55 + 0.45 * t });
    else K.blade(base, { head: a, elev: 1.5, length: h, width: 0.03, curl: 0, segs: 1, colBase: stemCol, colTip: stemCol, sway: 0.08, up: 0.2 });
    const plane = r() * Math.PI;
    const nl = [8, 5, 3][lod];
    for (let k = 0; k < nl; k++) {
      const t = 0.35 + (k / nl) * 0.65;
      const head = plane + (k % 2 ? Math.PI : 0) + r.range(-0.25, 0.25);
      const dir = dirOf(head, r.range(0.25, 0.75));
      const side = norm(cross(dir, UP));
      K.leaf(stemAt(t), dir, norm(cross(side, dir)), {
        length: r.range(0.28, 0.46), width: r.range(0.045, 0.065) * (lod ? 1.3 : 1), segs: [4, 2, 2][lod], fold: 0.25, droop: r.range(0.5, 1.0),
        profile: (u) => Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.95 + 0.04)), 0.7), col: mixc(leafA, leafB, r()), sway: 0.08 + 0.06 * t, aoBase: 0.75,
      });
    }
    if (s < 2 && lod < 2) {
      // a red spike of overlapping bracts
      const nb = lod ? 4 : 9;
      for (let k = 0; k < nb; k++) {
        const t = k / nb;
        const at = add(top, v3(0, t * 0.16, 0));
        const ang = k * 2.4;
        const out = dirOf(ang, 0.9);
        const L = 0.07 * (1 - t * 0.5) * (lod ? 1.4 : 1);
        const side = norm(cross(out, UP));
        const i0 = K.vert(addS(at, side, -L * 0.45), out, [0.75, 0.75, 0.75], 0.1, 0.8, 0, 2, 1);
        const i1 = K.vert(addS(at, side, L * 0.45), out, [0.75, 0.75, 0.75], 0.1, 0.8, 0, 2, 1);
        const i2 = K.vert(addS(addS(at, out, L * 0.4), UP, L), out, [1.05, 1.05, 1.05], 0.11, 1, 0, 2, 1);
        K.tri(i0, i1, i2);
      }
    }
  }
  return K;
}

// ---------------------------------------------------------------- shrubs, saplings, seedlings

/**
 * A shrub: a dark leafy core wrapped in hundreds of small leaves whose normals follow the bush's round
 * shape, a few woody stems at its foot, and (on flowering plants) small flowers on the outside.
 * kind 'forest' = glossy dark broadleaf (Psychotria, Ixora-like); 'beach' = small grey-green leaves
 * (Pemphis, Suriana); 'bright' = fresh yellow-green (Scaevola, Premna).
 */
export function shrub(seed, lod, kind = 'forest') {
  const r = rand(seed);
  const K = new Kit();
  const S = {
    forest: { H: 1.05, R: 0.64, leaf: 0.115, wid: 0.038, n: 540, a: lin('#2e5a1d'), b: lin('#5f8f30'), core: lin('#1f3d15'), flowers: 22 },
    beach: { H: 0.8, R: 0.72, leaf: 0.06, wid: 0.02, n: 700, a: lin('#4e6a3e'), b: lin('#86a06a'), core: lin('#34472a'), flowers: 26 },
    bright: { H: 0.95, R: 0.68, leaf: 0.12, wid: 0.045, n: 460, a: lin('#4a7a24'), b: lin('#86ad3e'), core: lin('#2d4d18'), flowers: 18 },
  }[kind];
  const c = v3(0, S.H * 0.52, 0);
  // the core: a few dark lobes so nothing shows through the gaps between leaves
  const lobes = [];
  for (let i = 0; i < 3; i++) {
    const a = r() * TAU;
    lobes.push(add(c, v3(Math.cos(a) * S.R * 0.25, r.range(-0.08, 0.12) * S.H, Math.sin(a) * S.R * 0.25)));
  }
  for (const l of lobes) {
    K.lump(l, v3(S.R * 0.62, S.H * 0.38, S.R * 0.62), (u, h) => mulc(S.core, 0.7 + 0.4 * h), { detail: lod < 2 ? 1 : 0, ao: 0.55, aoBottom: 0.6, bump: (u) => 1 + 0.12 * Math.sin(u[0] * 6 + seed) * Math.sin(u[2] * 5 + u[1] * 4) });
  }
  // woody stems
  if (lod < 2) {
    for (let i = 0; i < 4; i++) {
      const a = r() * TAU;
      const end = add(c, v3(Math.cos(a) * S.R * 0.4, r.range(-0.1, 0.1), Math.sin(a) * S.R * 0.4));
      K.tube([v3(Math.cos(a) * 0.03, -0.03, Math.sin(a) * 0.03), add(scl(end, 0.5), v3(0, -0.05, 0)), end], (t) => 0.018 - 0.008 * t, 3, lin('#4e4234'), { ao: () => 0.5 });
    }
  }
  const n = Math.round(S.n * [1, 0.24, 0.07][lod]);
  const grow = [1, 1.9, 3.4][lod];
  for (let i = 0; i < n; i++) {
    let d = norm(v3(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)));
    d = norm(v3(d[0], d[1] * 0.85 + 0.28, d[2]));
    const depth = 0.78 + 0.26 * Math.sqrt(r());
    const p = add(c, v3(d[0] * S.R * depth, d[1] * S.H * 0.52 * depth, d[2] * S.R * depth));
    if (p[1] < 0.05) continue;
    const rnd = norm(v3(r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)));
    const tangent = norm(add(cross(d, rnd), scl(d, 0.45)));
    const nrm = norm(add(d, v3(0, 0.5, 0)));
    const h = p[1] / S.H;
    const ao = (0.42 + 0.58 * depth * depth) * (0.62 + 0.38 * Math.min(1, h)) * (0.8 + 0.2 * Math.max(0, d[1]));
    const col = mixc(S.a, S.b, Math.min(1, r() * 0.7 + Math.max(0, d[1]) * 0.35));
    K.smallLeaf(p, tangent, nrm, S.leaf * grow * r.range(0.8, 1.2), S.wid * grow * r.range(0.8, 1.2), col, { sway: 0.025 + 0.025 * h, ao: Math.min(1, ao), fold: 0.3, nBend: d });
  }
  // flowers, shown only on plants that are in flower
  const nf = Math.round(S.flowers * [1, 0.5, 0][lod]);
  for (let i = 0; i < nf; i++) {
    let d = norm(v3(r.range(-1, 1), r.range(-0.1, 1), r.range(-1, 1)));
    const p = add(c, v3(d[0] * S.R * 1.02, d[1] * S.H * 0.53, d[2] * S.R * 1.02));
    const side = norm(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : UP));
    const up2 = cross(side, d);
    const size = (kind === 'beach' ? 0.018 : 0.03) * (lod ? 1.5 : 1);
    const ctr = K.vert(addS(p, d, 0.006), d, [0.55, 0.55, 0.55], 0.04, 0.9, 0, 2, 1);
    const ring = [];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * TAU;
      ring.push(K.vert(addS(addS(p, side, Math.cos(a) * size), up2, Math.sin(a) * size), d, [1, 1, 1], 0.04, 1, 0, 2, 1));
    }
    for (let k = 0; k < 5; k++) K.tri(ctr, ring[k], ring[(k + 1) % 5]);
  }
  return K;
}

/** A sapling: a thin stem with large alternate leaves held out flat toward the light. */
export function sapling(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const h = r.range(1.3, 2.1);
  const lean = v3(r.range(-0.15, 0.15), 0, r.range(-0.15, 0.15));
  const at = (t) => add(v3(0, h * t, 0), scl(lean, t * t * h));
  if (lod < 2) K.tube([v3(0, -0.02, 0), at(0.35), at(0.7), at(1)], (t) => 0.02 - 0.014 * t, lod ? 3 : 4, lin('#5a4c3a'), { sway: (t) => t * t * 0.12, ao: () => 0.7 });
  else K.blade(v3(0, 0, 0), { head: 0, elev: 1.5, length: h, width: 0.025, curl: 0, segs: 1, colBase: lin('#5a4c3a'), colTip: lin('#5a4c3a'), sway: 0.1, up: 0.1 });
  const n = [22, 11, 6][lod];
  const leafA = lin('#2b5a1d'), leafB = lin('#5a8f30');
  for (let i = 0; i < n; i++) {
    const t = 0.42 + (i / n) * 0.58;
    const p = at(t);
    const head = i * 2.39996;
    const dir = dirOf(head, r.range(-0.15, 0.35));
    const grow = [1, 1.5, 2.1][lod];
    const L = r.range(0.14, 0.24) * (1.15 - t * 0.4) * grow;
    K.smallLeaf(addS(p, dir, 0.03), dir, UP, L, L * 0.34, mixc(leafA, leafB, r() * 0.6 + t * 0.3), { sway: 0.05 + 0.1 * t, ao: 0.7 + 0.3 * t, fold: 0.18, curl: -0.25 });
  }
  return K;
}

/**
 * Creeper hanging over the brink of a sea cliff: strands down the face (local -y), leaning out along +x by 0.28
 * of the way down (cliff-face.js only hangs it where the face below falls away at least that fast), with heart
 * leaves along them turned out to the light. 3 m long at yScale 1.
 */
export function hangingVine(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const strands = [16, 10, 6][lod], step = [0.1, 0.17, 0.3][lod], grow = [1, 1.4, 2][lod];
  const stem = lin('#4b4528'), leafA = lin('#2a561c'), leafB = lin('#4b7a29'), old = lin('#7a6f34');
  const heart = (P, face, size, col) => {
    const down0 = [0, -1, 0];
    const side = norm(cross(face, down0)), down = cross(side, face);
    const at = (u, w) => addS(addS(P, down, u * size), side, w * size * 0.6);
    const c = K.vert(at(0.45, 0), face, mulc(col, 1.05), 0.02, 1, 0.5, 0);
    const ring = [[-0.05, 0], [0.1, -0.75], [0.45, -1], [0.85, -0.55], [1.15, 0], [0.85, 0.55], [0.45, 1], [0.1, 0.75]]
      .map(([u, w]) => K.vert(at(u, w), face, col, 0.03, 1, u, Math.max(-1, Math.min(1, w))));
    for (let k = 0; k < ring.length; k++) K.tri(c, ring[k], ring[(k + 1) % ring.length]);
  };
  for (let i = 0; i < strands; i++) {
    const z0 = r.range(-0.8, 0.8), L = r.range(1.4, 3) * (r() < 0.3 ? 1.25 : 1);
    const wob = r() * 6;
    const pt = (t) => v3(0.05 + 0.28 * t + 0.05 * Math.sin(t * 1.7 + wob), -t, z0 + 0.1 * Math.sin(t * 0.8 + wob));
    if (lod < 2) {
      for (let t = 0; t < L; t += step) {
        const a = pt(t), b = pt(Math.min(L, t + step)), w = 0.005 * grow;
        K.quad(K.vert(addS(a, [0, 0, 1], -w), [1, 0, 0], stem, 0.01, 0.8, 0, 2), K.vert(addS(a, [0, 0, 1], w), [1, 0, 0], stem, 0.01, 0.8, 0, 2),
          K.vert(addS(b, [0, 0, 1], w), [1, 0, 0], stem, 0.01, 0.8, 0, 2), K.vert(addS(b, [0, 0, 1], -w), [1, 0, 0], stem, 0.01, 0.8, 0, 2));
      }
    }
    for (let t = r() * step; t < L; t += step * r.range(0.7, 1.2)) {
      const size = r.range(0.09, 0.15) * (1 - 0.3 * (t / L)) * grow;
      const face = norm(v3(1, r.range(0, 0.6), r.range(-0.7, 0.7)));
      const col = r() < 0.12 ? old : mixc(leafA, leafB, r());
      heart(add(pt(t), v3(0.02, 0, r.range(-0.06, 0.06))), face, size, col);
    }
  }
  return K;
}

/** A scatter of seedlings: a few leaves on a tiny stem each. Light gaps on the forest floor. */
export function seedlings(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const n = [8, 4, 2][lod];
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * 0.45;
    const base = v3(Math.cos(a) * d, 0, Math.sin(a) * d);
    const h = r.range(0.07, 0.3);
    const tip = K.blade(base, { head: r() * TAU, elev: r.range(1.35, 1.55), length: h, width: 0.005, curl: 0.15, segs: 1, colBase: lin('#5a5a30'), colTip: lin('#4b7a2a'), sway: 0.02, up: 0.2 });
    const top = tip.at(1);
    const nl = 2 + Math.floor(r() * 4);
    const turn = r() * TAU;
    const col = mixc(lin('#2f5a1e'), lin('#5a8434'), r());
    for (let k = 0; k < nl; k++) {
      const dir = dirOf(turn + (k / nl) * TAU, r.range(0.1, 0.5));
      const L = r.range(0.035, 0.08) * (lod ? 1.4 : 1);
      K.smallLeaf(top, dir, UP, L, L * 0.42, col, { sway: 0.03, ao: 0.9, fold: 0.25 });
    }
  }
  return K;
}

/** A sprouting coconut: the husked nut on its side and a few young, undivided, split-tipped leaves. */
export function palmling(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  K.lump(v3(0, 0.07, 0), v3(0.15, 0.115, 0.12), (u, h) => mixc(lin('#5a3c22'), lin('#8a6a40'), h * 0.6 + 0.2 * (u[0] + 1) / 2), {
    detail: lod ? 0 : 1, ao: 0.85, bump: (u) => 1 + 0.04 * Math.sin(u[0] * 9) * Math.sin(u[2] * 7 + u[1] * 5),
  });
  const n = [5, 4, 3][lod];
  const base = v3(0.08, 0.15, 0);
  for (let i = 0; i < n; i++) {
    const head = i * 2.39996 + r.range(-0.3, 0.3);
    const elev = 1.45 - (i / n) * 0.6 + r.range(-0.1, 0.1);
    const L = r.range(0.4, 0.85) * (1 - i * 0.08);
    const col = mixc(lin('#3f6e22'), lin('#7aa23c'), r() * 0.5 + 0.2);
    // two halves joined along the fold, parting toward the tip: the split leaf of a young palm
    for (const s of [-1, 1]) {
      K.blade(base, {
        head: head + s * 0.07, elev, length: L, width: [0.09, 0.12, 0.16][lod], curl: r.range(0.6, 1.1), segs: [5, 3, 2][lod], colBase: mulc(col, 0.7), colTip: col, sway: 0.12, up: 0.3, twist: s * 0.5, taper: 0.6,
      });
    }
  }
  return K;
}

// ---------------------------------------------------------------- creepers and flowers

/** Beach morning glory (goat's-foot): runners over the sand with notched leaves and pink trumpets. Runs toward +x. */
export function creeper(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const nr = [7, 5, 4][lod];
  const runner = lin('#6e4436'), leafA = lin('#2e6420'), leafB = lin('#4f8a2c');
  const goatFoot = (P, dir, L, col) => {
    const side = norm(cross(dir, UP));
    const nrm = norm(add(cross(side, dir), scl(UP, 0.4)));
    const at = (u, w) => addS(addS(P, dir, u * L), side, w * L * 0.55);
    const c = K.vert(at(0.5, 0), nrm, mulc(col, 1.05), 0.02, 1, 0.5, 0);
    const ring = [[0, 0], [0.3, -0.8], [0.75, -0.95], [1.02, -0.45], [0.86, 0], [1.02, 0.45], [0.75, 0.95], [0.3, 0.8]]
      .map(([u, w]) => K.vert(at(u, w), nrm, col, 0.025, 1, u, Math.max(-1, Math.min(1, w))));
    for (let k = 0; k < ring.length; k++) K.tri(c, ring[k], ring[(k + 1) % ring.length]);
  };
  const flower = (P, face, size) => {
    const side = norm(cross(face, Math.abs(face[1]) > 0.95 ? [1, 0, 0] : UP));
    const up2 = cross(side, face);
    const throat = K.vert(P, face, [0.35, 0.3, 0.4], 0.02, 0.8, 0, 2, 1);
    const rim = [], lip = [];
    const k = lod ? 5 : 6;
    for (let i = 0; i < k; i++) {
      const a = (i / k) * TAU;
      const o = add(scl(side, Math.cos(a)), scl(up2, Math.sin(a)));
      rim.push(K.vert(addS(addS(P, face, size * 0.7), o, size * 0.55), face, [0.8, 0.8, 0.8], 0.02, 1, 0, 2, 1));
      lip.push(K.vert(addS(addS(P, face, size * 0.85), o, size), face, [1.05, 1.05, 1.05], 0.02, 1, 0, 2, 1));
    }
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      K.tri(throat, rim[i], rim[j]);
      K.quad(rim[i], lip[i], lip[j], rim[j]);
    }
  };
  for (let i = 0; i < nr; i++) {
    let head = r.range(-1.25, 1.25);
    const L = r.range(1.1, 3.2);
    const step = [0.11, 0.2, 0.32][lod];
    let p = v3(r.range(-0.1, 0.1), 0.012, r.range(-0.1, 0.1));
    const pts = [p];
    const leaves = [];
    let sgn = 1;
    for (let s = step; s < L; s += step) {
      head += r.range(-0.28, 0.28);
      p = add(p, v3(Math.cos(head) * step, 0, Math.sin(head) * step));
      pts.push(p);
      sgn = -sgn;
      leaves.push({ p, head, sgn, t: s / L });
    }
    if (pts.length < 2) continue;
    // the runner: a flat strip on the ground
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const d = norm(add(b, scl(a, -1)));
      const side = norm(cross(d, UP));
      const w = 0.006 * (lod ? 2 : 1);
      const i0 = K.vert(addS(a, side, -w), UP, runner, 0, 0.8, 0, 2);
      const i1 = K.vert(addS(a, side, w), UP, runner, 0, 0.8, 0, 2);
      const i2 = K.vert(addS(b, side, w), UP, runner, 0, 0.8, 0, 2);
      const i3 = K.vert(addS(b, side, -w), UP, runner, 0, 0.8, 0, 2);
      K.quad(i0, i1, i2, i3);
    }
    leaves.forEach((l, k) => {
      const grow = [1, 1.45, 1.9][lod];
      const size = r.range(0.05, 0.085) * (1 - 0.35 * l.t) * grow;
      const dir = dirOf(l.head + l.sgn * r.range(0.6, 1.3), r.range(0.3, 0.75));
      const lift = r.range(0.025, 0.09);
      const P = add(l.p, v3(0, lift, 0));
      // the stalk
      if (lod === 0) {
        const s0 = K.vert(l.p, UP, runner, 0, 0.8, 0, 2), s1 = K.vert(add(l.p, v3(0.004, 0, 0.004)), UP, runner, 0, 0.8, 0, 2), s2 = K.vert(P, UP, mixc(runner, leafA, 0.5), 0.01, 0.9, 0, 2);
        K.tri(s0, s1, s2);
      }
      goatFoot(P, dir, size, mixc(leafA, leafB, r()));
      if (k % [5, 6, 9][lod] === 2 && lod < 2) {
        const face = norm(v3(r.range(-0.4, 0.4), 1, r.range(-0.4, 0.4)));
        flower(add(l.p, v3(r.range(-0.03, 0.03), lift + 0.04, r.range(-0.03, 0.03))), face, 0.034 * (lod ? 1.3 : 1));
      }
    });
  }
  return K;
}

/** Wildflowers of a sunny glade: daisy heads on wiry stems over a few leaves. The petals take the instance's colour. */
export function flowers(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const n = [12, 7, 4][lod];
  const stem = lin('#4f6a2c');
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * 0.38;
    const base = v3(Math.cos(a) * d, 0, Math.sin(a) * d);
    const h = r.range(0.12, 0.42);
    const tip = K.blade(base, { head: r() * TAU, elev: r.range(1.3, 1.55), length: h, width: [0.005, 0.009, 0.014][lod], curl: 0.25, segs: lod ? 1 : 2, colBase: stem, colTip: stem, sway: 0.06, up: 0.2 });
    if (lod < 2) {
      for (let k = 0; k < 2; k++) {
        const t = r.range(0.1, 0.5);
        const dir = dirOf(r() * TAU, r.range(0.2, 0.6));
        K.smallLeaf(tip.at(t), dir, UP, r.range(0.03, 0.06), 0.014, lin('#3f6d24'), { sway: 0.03, fold: 0.3 });
      }
    }
    const top = tip.at(1);
    const face = norm(v3(r.range(-0.5, 0.5), 1, r.range(-0.5, 0.5)));
    const side = norm(cross(face, UP[1] > 0.99 && Math.abs(face[1]) > 0.99 ? [1, 0, 0] : UP));
    const up2 = cross(side, face);
    const size = r.range(0.014, 0.026) * (lod ? 1.5 : 1);
    const np = [8, 6, 5][lod];
    const ctr = K.vert(addS(top, face, 0.004), face, lin('#c9a21e'), 0.07, 1, 0, 2, 0);
    const disc = [];
    for (let k = 0; k < np; k++) {
      const ang = (k / np) * TAU;
      const o = add(scl(side, Math.cos(ang)), scl(up2, Math.sin(ang)));
      disc.push(K.vert(addS(top, o, size * 0.3), face, lin('#a8801a'), 0.07, 0.95, 0, 2, 0));
      const pa = K.vert(addS(top, o, size * 0.28), face, [0.9, 0.9, 0.9], 0.07, 1, 0, 2, 1);
      const pb = K.vert(addS(addS(top, o, size), add(scl(side, -Math.sin(ang)), scl(up2, Math.cos(ang))), size * 0.22), face, [1, 1, 1], 0.07, 1, 0, 2, 1);
      const pc = K.vert(addS(addS(top, o, size), add(scl(side, -Math.sin(ang)), scl(up2, Math.cos(ang))), -size * 0.22), face, [1, 1, 1], 0.07, 1, 0, 2, 1);
      K.tri(pa, pc, pb);
    }
    for (let k = 0; k < np; k++) K.tri(ctr, disc[k], disc[(k + 1) % np]);
  }
  return K;
}

/** Low herbs: small rounded leaves a hand's height off the ground, in a loose mat. Shade and damp. */
export function herbs(seed, lod) {
  const r = rand(seed);
  const K = new Kit();
  const n = [22, 10, 5][lod];
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, d = Math.sqrt(r()) * 0.42;
    const P = v3(Math.cos(a) * d, r.range(0.02, 0.1), Math.sin(a) * d);
    const col = mixc(lin('#2d561c'), lin('#5d8f33'), r());
    const nl = 2 + Math.floor(r() * 3);
    const turn = r() * TAU;
    for (let k = 0; k < nl; k++) {
      const dir = dirOf(turn + (k / nl) * TAU + r.range(-0.3, 0.3), r.range(0.05, 0.45));
      const L = r.range(0.04, 0.085) * (lod ? 1.5 : 1);
      K.smallLeaf(P, dir, UP, L, L * 0.5, col, { sway: 0.015, ao: 0.85, fold: 0.15 });
    }
  }
  return K;
}
