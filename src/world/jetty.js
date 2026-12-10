// The water villas and the jetty that strings them together, built the way a jetty is: pairs of round piles
// driven into the lagoon floor, cross-braced, carrying double headstocks, joists and a deck of loose-laid
// planks (gaps, nail heads, the odd warped, replaced or missing board), with lanterns, cleats, bollards with
// rope on them and a ladder at the end; the sea's mark on everything near the waterline (built-kit.js).
// In a few chunks along the jetty, each with a near version and a far one of a few hundred triangles.
import * as THREE from 'three/webgpu';
import { rng } from '../core/noise.js';
import { ISLAND } from './layout.js';
import { floorAt } from './archipelago.js';
import { beachWidth, placeAt } from './isle-shape.js';
import { BuiltBuilder, KIND, builtMaterial, glassMaterial, thatchMaterial } from './built-kit.js';
import { TIER } from '../core/config.js';
import { paintShelter } from './shelter.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const DECK_TOP = 1.23; // the walk test stands you here (scripts/walk.mjs)
const PITCH = 0.162; // plank and gap

/** A level of detail's three builders: the wood and everything else, the glass, the thatch. */
const level = () => ({ b: new BuiltBuilder(), glass: new BuiltBuilder(), thatch: new BuiltBuilder() });

/** A hip roof of palm thatch in overlapping courses, a thick ragged eave and strands hanging off it. */
function thatchRoof(T, { hx, hz, ridge, rise, seed, fine }) {
  const r = rng(seed);
  const at = (sx, sz, t) => V(sx * (hx + (ridge - hx) * t), rise * Math.pow(t, 1.15), sz * (hz + (0.02 - hz) * t));
  const sides = [[[-1, 1], [1, 1]], [[1, 1], [1, -1]], [[1, -1], [-1, -1]], [[-1, -1], [-1, 1]]];
  const courses = fine ? 7 : 1, cols = fine ? 10 : 2;
  for (const [[ax, az], [bx, bz]] of sides) {
    const e0 = at(ax, az, 0), e1 = at(bx, bz, 0);
    const width = e0.distanceTo(e1);
    const along = e1.clone().sub(e0).normalize();
    const slope = at((ax + bx) / 2, (az + bz) / 2, 0.5).sub(at((ax + bx) / 2, (az + bz) / 2, 0)).normalize();
    const out = V().crossVectors(along, slope).normalize();
    if (out.y < 0) out.negate();
    const o = { seed: r(), ao: 1 };
    for (let c = 0; c < courses; c++) {
      const t0 = c / courses, t1 = Math.min(1, (c + 1.35) / courses);
      // each course's lower edge stands proud of the one below it
      const lift = fine ? 0.06 : 0;
      const base = T.count;
      for (let j = 0; j <= 1; j++) {
        const t = j ? t1 : t0;
        const p0 = at(ax, az, t), p1 = at(bx, bz, t);
        for (let i = 0; i <= cols; i++) {
          const k = i / cols;
          const p = p0.clone().lerp(p1, k);
          if (!j) p.addScaledVector(out, lift).y -= lift * 0.6 + (fine ? (r() - 0.5) * 0.04 : 0);
          T.vert(p, out, k * width, (1 - t) * 3.2, slope.clone().negate(), KIND.THATCH, o);
        }
      }
      const w = cols + 1;
      for (let i = 0; i < cols; i++) T.index.push(base + i, base + i + 1, base + w + i + 1, base + i, base + w + i + 1, base + w + i);
    }
    // the eave: the thatch's own thickness, cut ragged
    const n = Math.max(2, Math.round(width * (fine ? 6 : 1)));
    const base = T.count;
    for (let i = 0; i <= n; i++) {
      const p = e0.clone().lerp(e1, i / n).addScaledVector(out, fine ? 0.06 : 0);
      const drop = 0.2 + (fine ? (r() - 0.5) * 0.08 : 0);
      T.vert(p, out, (i / n) * width, 3.25, UP, KIND.THATCH, { seed: o.seed, ao: 0.9 });
      T.vert(p.clone().add(V(0, -drop, 0)).addScaledVector(out, -0.02), out, (i / n) * width, 3.45, UP, KIND.THATCH, { seed: o.seed, ao: 0.75 });
    }
    for (let i = 0; i < n; i++) { const q = base + i * 2; T.index.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    if (fine) {
      // strands hanging off the eave, thin and uneven
      const m = Math.round(width * 22);
      const flat = V(out.x, 0, out.z).normalize();
      for (let i = 0; i < m; i++) {
        const k = (i + r()) / m;
        const top = e0.clone().lerp(e1, k).add(V(0, -0.17, 0)).addScaledVector(out, 0.03);
        const len = 0.12 + r() * r() * 0.32, wd = 0.025 + r() * 0.03;
        const tip = top.clone().add(V(0, -len, 0)).addScaledVector(flat, len * 0.25 + (r() - 0.5) * 0.05);
        const a = top.clone().addScaledVector(along, -wd), b = top.clone().addScaledVector(along, wd);
        const q = T.count, oo = { seed: o.seed, ao: 0.7 };
        T.vert(a, flat, 0, 3.4, UP, KIND.THATCH, oo); T.vert(b, flat, wd * 2, 3.4, UP, KIND.THATCH, oo);
        T.vert(tip, flat, wd, 3.4 + len, UP, KIND.THATCH, oo);
        T.index.push(q, q + 2, q + 1);
      }
    }
  }
}

/**
 * One water villa in its own frame: x across, z out to sea, deck top at 1.43. `world` maps the frame to the
 * world (for the lagoon floor under each pile).
 */
function villa(L, world, seed, fine) {
  const r = rng(seed);
  const { b, glass, thatch } = L;
  const floorY = (x, z) => {
    const p = V(x, 0, z).applyMatrix4(world);
    return Math.min(-0.4, floorAt(p.x, p.z)) - 0.5;
  };
  const piles = [];
  for (const x of [-2.5, 0, 2.5]) for (const z of [-2.2, 0.4, 3.1]) piles.push([x, z]);
  if (!fine) {
    for (const [x, z] of piles) if (Math.abs(x) > 1 && Math.abs(z - 0.45) > 1) b.box(V(x, (floorY(x, z) + 1.3) / 2, z), V(0, (1.3 - floorY(x, z)) / 2, 0), V(0.12, 0, 0), V(0, 0, 0.12), KIND.WEATHERED, { ends: false, ao: 0.6 });
    b.box(V(0, 1.33, 0.45), V(0, 0, 3.15), V(0, 0.1, 0), V(2.93, 0, 0), KIND.SLAB, { seed: r() });
    b.box(V(0, 2.52, -0.75), V(0, 1.1, 0), V(2.25, 0, 0), V(0, 0, 1.7), KIND.CLAD, { seed: r(), bottom: false });
    glass.box(V(0, 2.4, 0.97), V(1.75, 0, 0), V(0, 0.92, 0), V(0, 0, 0.02), KIND.GLASS, { seed: r() });
    for (const x of [-2.7, 2.7]) b.box(V(x, 2.55, 2.95), V(0, 1.15, 0), V(0.07, 0, 0), V(0, 0, 0.07), KIND.TIMBER, { ends: false });
    thatchRoof(thatch, { hx: 3.5, hz: 3.4, ridge: 1.05, rise: 2.5, seed, fine: false });
    shift(thatch, V(0, 3.62, 0.05));
    return;
  }
  // ---- under the deck: piles, braces, bearers, joists
  for (const [x, z] of piles) {
    const y0 = floorY(x, z);
    b.pole(V(x, y0, z), V(x + (r() - 0.5) * 0.04, 1.3, z + (r() - 0.5) * 0.04), 0.15, 0.13, KIND.WEATHERED, { sides: 9, rings: 3, seed: r(), tone: r.range(-0.3, 0.8), ao: 0.85, wobble: 0.035 });
  }
  for (const z of [-2.2, 3.1]) for (const s of [-1, 1]) {
    // X braces on the outside rows, bolted to the faces of the piles
    // (the two boards of an X on either face of the piles, so they cross without meeting)
    for (const [xa, xb] of [[-2.5, 0], [0, 2.5]]) {
      const face = s > 0 ? 1 : -1;
      const zz = z + face * 0.2;
      brace(b, V(xa, s > 0 ? -0.6 : 1.0, zz), V(xb, s > 0 ? 1.0 : -0.6, zz), V(0, 0, face), r);
    }
  }
  for (const z of [-2.2, 0.4, 3.1]) b.beam(V(-2.95, 1.2, z), V(2.95, 1.2, z), 0.16, 0.2, KIND.WEATHERED, { seed: r(), ao: 0.75 });
  for (let x = -2.7; x <= 2.71; x += 0.9) b.beam(V(x, 1.34, -2.72), V(x, 1.34, 3.62), 0.07, 0.1, KIND.WEATHERED, { seed: r(), ao: 0.65 });
  // ---- the deck: boards along x, nailed to every joist
  for (let z = -2.7 + PITCH / 2; z < 3.6; z += PITCH) {
    const lift = (r() - 0.5) * 0.006, tone = r() < 0.08 ? -0.9 : r.range(-0.3, 0.9);
    b.beam(V(-2.93 + (r() - 0.5) * 0.03, 1.41 + lift, z), V(2.93 + (r() - 0.5) * 0.03, 1.41 + lift + (r() - 0.5) * 0.006, z), 0.145, 0.04, KIND.WEATHERED, { seed: r(), tone, roll: (r() - 0.5) * 0.02 });
    for (let x = -2.7; x <= 2.71; x += 0.9) nail(b, V(x, 1.432 + lift, z), r);
  }
  // white fascia boards round the deck's edge
  for (const [a, c] of [[V(-2.95, 1.3, 3.66), V(2.95, 1.3, 3.66)], [V(-2.95, 1.3, -2.76), V(2.95, 1.3, -2.76)], [V(2.96, 1.3, -2.76), V(2.96, 1.3, 3.66)], [V(-2.96, 1.3, -2.76), V(-2.96, 1.3, 3.66)]]) {
    b.beam(a, c, 0.03, 0.2, KIND.PAINT, { seed: r(), up: UP });
  }

  // ---- the hut: board-and-batten walls (boards upright), glass to the sea, shuttered windows, a door
  b.box(V(0, 2.525, -0.75), V(0, 1.095, 0), V(2.25, 0, 0), V(0, 0, 1.7), KIND.CLAD, { seed: r(), bottom: false });
  for (const x of [-2.27, 2.27]) for (const z of [-2.47, 0.97]) b.box(V(x, 2.53, z), V(0, 1.1, 0), V(0.08, 0, 0), V(0, 0, 0.08), KIND.TIMBER, { ends: false, seed: r() });
  // the sliding doors: four panes, white frames, a head and a sill
  glass.box(V(0, 2.42, 0.965), V(1.75, 0, 0), V(0, 0.9, 0), V(0, 0, 0.012), KIND.GLASS, { seed: r() });
  for (const x of [-1.75, -0.875, 0, 0.875, 1.75]) b.box(V(x, 2.42, 0.99), V(0, 0.95, 0), V(0.035, 0, 0), V(0, 0, 0.03), KIND.PAINT, { seed: r(), ends: false });
  b.box(V(0, 3.38, 0.99), V(1.8, 0, 0), V(0, 0.05, 0), V(0, 0, 0.04), KIND.PAINT, { seed: r() });
  b.box(V(0, 1.47, 0.99), V(1.8, 0, 0), V(0, 0.03, 0), V(0, 0, 0.05), KIND.PAINT, { seed: r() });
  for (const side of [-1, 1]) {
    for (const [w, z] of [[0, -1.6], [1, -0.2]]) {
      const x = side * 2.255;
      glass.box(V(x + side * 0.005, 2.55, z), V(0, 0, 0.37), V(0, 0.5, 0), V(0.008, 0, 0), KIND.GLASS, { seed: r() });
      for (const dz of [-0.4, 0.4]) b.box(V(x + side * 0.03, 2.55, z + dz), V(0, 0.55, 0), V(0.025, 0, 0), V(0, 0, 0.03), KIND.PAINT, { ends: false, seed: r() });
      for (const dy of [-0.53, 0.53]) b.box(V(x + side * 0.03, 2.55 + dy, z), V(0, 0, 0.43), V(0, 0.03, 0), V(0.035, 0, 0), KIND.PAINT, { seed: r() });
      // shutters folded back against the wall either side, louvred (the cladding's grooves)
      for (const dz of [-0.6, 0.6]) b.box(V(x + side * (0.045 + w * 0.045), 2.55, z + dz), V(0, 0.52, 0), V(0, 0, 0.185), V(0.02, 0, 0), KIND.DARK, { seed: r() });
    }
  }
  // the door, at the back where the walk comes in, and a lantern by it
  b.box(V(0.6, 2.47, -2.465), V(0, 1.0, 0), V(0.45, 0, 0), V(0, 0, 0.025), KIND.DARK, { seed: r() });
  for (const x of [0.13, 1.07]) b.box(V(x, 2.5, -2.48), V(0, 1.05, 0), V(0.04, 0, 0), V(0, 0, 0.035), KIND.PAINT, { ends: false, seed: r() });
  b.box(V(0.6, 3.52, -2.48), V(0.5, 0, 0), V(0, 0.04, 0), V(0, 0, 0.035), KIND.PAINT, { seed: r() });
  lantern(b, V(-0.2, 2.75, -2.6), r, V(0, 0, 1));

  // ---- the veranda: posts carrying the eaves, a rail, two loungers, a ladder into the lagoon
  const posts = [[-2.7, 2.95], [-0.95, 2.95], [0.95, 2.95], [2.7, 2.95], [-2.7, 0.6], [2.7, 0.6], [-2.7, -2.3], [2.7, -2.3]];
  for (const [x, z] of posts) b.pole(V(x, 1.43, z), V(x, 3.68, z), 0.075, 0.068, KIND.TIMBER, { sides: 7, seed: r(), wobble: 0.04 });
  b.beam(V(-2.85, 3.72, 2.95), V(2.85, 3.72, 2.95), 0.12, 0.16, KIND.TIMBER, { seed: r() });
  for (const x of [-2.7, 2.7]) b.beam(V(x, 3.72, -2.45), V(x, 3.72, 3.05), 0.12, 0.16, KIND.TIMBER, { seed: r() });
  // rafters under the eaves, seen from the deck
  for (let x = -2.4; x <= 2.41; x += 0.6) {
    b.beam(V(x * 0.62, 5.2, 0.3), V(x, 3.6, 3.55), 0.05, 0.08, KIND.TIMBER, { seed: r(), ao: 0.6 });
    b.beam(V(x * 0.62, 5.2, -0.2), V(x, 3.6, -3.45), 0.05, 0.08, KIND.TIMBER, { seed: r(), ao: 0.6 });
  }
  const rail = (a, c) => {
    const n = Math.max(1, Math.round(a.distanceTo(c) / 0.9));
    for (let i = 0; i <= n; i++) { const p = a.clone().lerp(c, i / n); b.box(p.clone().setY(1.9), V(0, 0.47, 0), V(0.035, 0, 0), V(0, 0, 0.035), KIND.TIMBER, { ends: false, seed: r() }); }
    b.beam(a.clone().setY(2.39), c.clone().setY(2.39), 0.11, 0.045, KIND.TIMBER, { seed: r() });
    b.beam(a.clone().setY(1.92), c.clone().setY(1.92), 0.035, 0.06, KIND.TIMBER, { seed: r() });
  };
  rail(V(-2.88, 0, 3.58), V(-0.5, 0, 3.58));
  rail(V(0.5, 0, 3.58), V(2.88, 0, 3.58));
  rail(V(-2.88, 0, 1.05), V(-2.88, 0, 3.58));
  rail(V(2.88, 0, 1.05), V(2.88, 0, 3.58));
  for (const x of [-1.65, 1.65]) lounger(b, V(x, 1.43, 1.95), r);
  ladder(b, V(0, 0, 3.75), V(1, 0, 0), V(0, 0, -1), -0.9, 1.43, 0.62, r);
  lantern(b, V(0, 3.45, 2.85), r, 'hang');

  // ---- the roof, its ridge capped
  const from = thatch.count;
  thatchRoof(thatch, { hx: 3.5, hz: 3.4, ridge: 1.05, rise: 2.5, seed, fine: true });
  shift(thatch, V(0, 3.62, 0.05), from);
  b.beam(V(-1.15, 6.16, 0.05), V(1.15, 6.16, 0.05), 0.2, 0.14, KIND.DARK, { seed: r() });
}

/** A bolt head (a square nut on a washer) standing out from a timber face, `out` the way the face looks. */
function bolt(b, p, out, r) {
  const n = out.clone().normalize();
  const side = Math.abs(n.y) > 0.9 ? V(1, 0, 0) : V().crossVectors(UP, n).normalize();
  const up = V().crossVectors(n, side);
  b.box(p.clone().addScaledVector(n, 0.004), n.clone().multiplyScalar(0.004), up.clone().multiplyScalar(0.03), side.clone().multiplyScalar(0.03), KIND.METAL, { seed: r() });
  b.box(p.clone().addScaledVector(n, 0.014), n.clone().multiplyScalar(0.008), up.clone().multiplyScalar(0.016), side.clone().multiplyScalar(0.016), KIND.METAL, { seed: r() });
}

/**
 * A brace board on a face of two piles, `out` the way that face looks: carried past each pile and bolted
 * through it, as a carpenter would.
 */
function brace(b, a, c, out, r) {
  const d = c.clone().sub(a).normalize();
  const a2 = a.clone().addScaledVector(d, -0.14), c2 = c.clone().addScaledVector(d, 0.14);
  b.beam(a2, c2, 0.15, 0.035, KIND.WEATHERED, { up: out, seed: r(), tone: r.range(-0.3, 0.9), ao: 0.85 });
  const n = out.clone().normalize();
  for (const e of [a, c]) bolt(b, e.clone().addScaledVector(n, 0.0175), n, r);
}

/** Move what was added to a builder since vertex `from`. */
function shift(T, by, from = 0) {
  for (let i = from * 3; i < T.position.length; i += 3) { T.position[i] += by.x; T.position[i + 1] += by.y; T.position[i + 2] += by.z; }
}

/** A nail head, flush with the board (2 mm proud, so it never flickers into it). */
function nail(b, p, r) {
  const s = 0.006 + r() * 0.002, y = p.y + 0.002;
  const o = { tone: 0, seed: r(), ao: 1 };
  for (const dx of [-0.035, 0.035]) {
    const c = p.clone().add(V(dx + (r() - 0.5) * 0.01, 0, (r() - 0.5) * 0.04));
    b.quad(V(c.x - s, y, c.z + s), V(c.x + s, y, c.z + s), V(c.x + s, y, c.z - s), V(c.x - s, y, c.z - s), [0, 0, 1, 0, 1, 1, 0, 1], V(1, 0, 0), KIND.METAL, o);
  }
}

/** A lantern: a little roofed box of glass, lit after dusk; hung on a chain, or on a bracket from `wall`. */
function lantern(b, p, r, mount = null) {
  const o = { seed: r() };
  if (mount === 'hang') b.pole(p.clone().add(V(0, 0.16, 0)), p.clone().add(V(0, 0.42, 0)), 0.008, 0.008, KIND.METAL, { sides: 4, cap: false, ...o });
  else if (mount) b.beam(p.clone().add(V(0, 0.12, 0)).addScaledVector(mount, 0.05), p.clone().add(V(0, 0.12, 0)).addScaledVector(mount, 0.2), 0.025, 0.025, KIND.METAL, o);
  b.box(p.clone(), V(0.07, 0, 0), V(0, 0.11, 0), V(0, 0, 0.07), KIND.LAMP, { ...o, ends: false });
  b.box(p.clone().add(V(0, 0.13, 0)), V(0.095, 0, 0), V(0, 0.022, 0), V(0, 0, 0.095), KIND.METAL, o);
  b.box(p.clone().add(V(0, -0.125, 0)), V(0.085, 0, 0), V(0, 0.016, 0), V(0, 0, 0.085), KIND.METAL, o);
  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.box(p.clone().add(V(dx * 0.072, 0, dz * 0.072)), V(0, 0.115, 0), V(0.008, 0, 0), V(0, 0, 0.008), KIND.METAL, { ...o, ends: false });
}

/** A sun lounger: slatted frame, raised back, cushion. */
function lounger(b, p, r) {
  const o = { seed: r() };
  for (const dx of [-0.3, 0.3]) for (const dz of [-0.85, 0.85]) b.box(p.clone().add(V(dx, 0.13, dz)), V(0, 0.13, 0), V(0.025, 0, 0), V(0, 0, 0.025), KIND.TIMBER, { ...o, ends: false });
  b.box(p.clone().add(V(0, 0.28, 0.2)), V(0, 0, 0.75), V(0, 0.025, 0), V(0.33, 0, 0), KIND.TIMBER, o);
  b.box(p.clone().add(V(0, 0.33, 0.2)), V(0, 0, 0.72), V(0, 0.045, 0), V(0.3, 0, 0), KIND.CLOTH, o);
  const back = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -0.75);
  b.box(p.clone().add(V(0, 0.55, -0.72)), V(0, 0, 0.36).applyQuaternion(back), V(0, 0.05, 0).applyQuaternion(back), V(0.3, 0, 0), KIND.CLOTH, o);
}

/**
 * A ladder down a deck's edge into the water: galvanised rails, rungs every 28 cm, the rails rising as
 * handholds and bent back over the edge onto the deck (`inward`, at height deck).
 */
function ladder(b, at, across, inward, y0, deck, width, r) {
  const o = { seed: r() };
  const top = deck + 0.72;
  for (const s of [-0.5, 0.5]) {
    const foot = at.clone().addScaledVector(across, s * width).setY(y0);
    const bend = foot.clone().setY(top - 0.12), over = foot.clone().addScaledVector(inward, 0.13).setY(top);
    const back = foot.clone().addScaledVector(inward, 0.36);
    b.tube([foot, bend, over, back.clone().setY(top - 0.14), back.clone().setY(deck - 0.02)], 0.022, KIND.METAL, { sides: 6, ...o });
  }
  for (let y = y0 + 0.2; y < deck - 0.1; y += 0.28) b.pole(at.clone().addScaledVector(across, -width / 2).setY(y), at.clone().addScaledVector(across, width / 2).setY(y), 0.018, 0.018, KIND.METAL, { sides: 5, cap: false, ...o });
}

/**
 * The resort: the jetty from the top of the beach out over the lagoon, eight villas off it and a larger pavilion
 * at its end. Returns { group, decks, update(camera) }: decks is what you can walk on (island.js deckAt).
 */
export function createResort() {
  const r = rng(4417);
  // the jetty leaves from the top of the beach, wherever this island's coast has put it
  const a0 = Math.atan2(0.78, 0.4);
  const foot = placeAt(a0, beachWidth(a0, ISLAND) * 0.82, ISLAND);
  const start = V(foot.x, 0, foot.z);
  const out = V(Math.cos(a0), 0, Math.sin(a0));
  const along = V(-out.z, 0, out.x);
  const reach = foot.edge - foot.d + 24;
  const curve = new THREE.QuadraticBezierCurve3(start, start.clone().addScaledVector(out, reach), start.clone().addScaledVector(out, reach + 22).addScaledVector(along, -30));
  // what of this can be walked on, and what is in the way: the walkway, each villa's deck, each hut
  const decks = { path: [], half: 0.9, y: DECK_TOP, pads: [], walls: [] };
  const steps = 34;
  for (let i = 0; i <= steps; i++) { const p = curve.getPoint(i / steps); decks.path.push(p.x, p.z); }

  // three chunks along the jetty, each near and far
  const CHUNKS = 3;
  const chunks = Array.from({ length: CHUNKS }, () => ({ near: level(), far: level() }));
  const chunkOf = (u) => Math.min(CHUNKS - 1, Math.floor(u * CHUNKS));
  const length = curve.getLength();
  const floorY = (p) => Math.min(-0.3, floorAt(p.x, p.z)) - 0.6;

  // ---- the jetty, bent by bent
  const bents = Math.round(length / 2.45);
  const frame = (u) => {
    const p = curve.getPointAt(Math.min(1, Math.max(0, u)));
    const t = curve.getTangentAt(Math.min(1, Math.max(0, u)));
    return { p, t, s: V(t.z, 0, -t.x).normalize() };
  };
  for (let i = 0; i <= bents; i++) {
    const u = i / bents, { p, t, s } = frame(u);
    const { b } = chunks[chunkOf(u)].near;
    const piles = [-0.78, 0.78].map((k) => p.clone().addScaledVector(s, k));
    for (const q of piles) {
      const lean = V((r() - 0.5) * 0.05, 0, (r() - 0.5) * 0.05);
      b.pole(q.clone().setY(floorY(q)), q.clone().add(lean).setY(1.12 + (r() - 0.5) * 0.04), 0.125, 0.11, KIND.WEATHERED, { sides: 8, rings: 3, seed: r(), tone: r.range(-0.4, 0.9), ao: 0.85, wobble: 0.035 });
      // an old lashing here and there, just under the headstock
      if (r() < 0.22) b.lashing(q.clone().add(lean.clone().multiplyScalar(0.8)).setY(0.62 + r() * 0.2), UP, 0.12, 0.09, 3, 0.013, { seed: r(), tone: 0 });
    }
    // double headstocks clamping the pile tops
    for (const k of [-0.16, 0.16]) b.beam(piles[0].clone().addScaledVector(t, k).addScaledVector(s, -0.2).setY(1.04), piles[1].clone().addScaledVector(t, k).addScaledVector(s, 0.2).setY(1.04), 0.06, 0.2, KIND.WEATHERED, { up: UP, seed: r(), tone: r.range(-0.2, 0.8), ao: 0.75 });
    // bolted through the pile
    for (const q of piles) for (const k of [-0.195, 0.195]) bolt(b, q.clone().addScaledVector(t, k).setY(1.04), t.clone().multiplyScalar(Math.sign(k)), r);
    // cross-bracing every other bent, a raking brace along the jetty every third bay
    if (i % 2 === 0) {
      // the two boards of the X on opposite faces of the piles, so they cross clear of each other
      for (const [ka, kb, k] of [[-0.78, 0.78, 1], [0.78, -0.78, -1]]) {
        const a = p.clone().addScaledVector(s, ka).addScaledVector(t, k * 0.165).setY(-0.7);
        const c = p.clone().addScaledVector(s, kb).addScaledVector(t, k * 0.165).setY(0.8);
        brace(b, a, c, t.clone().multiplyScalar(k), r);
      }
    }
    if (i % 3 === 1 && i < bents) {
      const q = frame((i + 1) / bents);
      for (const k of [-0.94, 0.94]) brace(b, p.clone().addScaledVector(s, k).setY(-0.5), q.p.clone().addScaledVector(q.s, k).setY(0.9), s.clone().multiplyScalar(Math.sign(k)), r);
    }
    // lanterns on posts along the outer side, every fourth bent
    if (i % 4 === 2) {
      const base = p.clone().addScaledVector(s, 1.0);
      b.box(base.clone().setY(1.53), V(0, 0.83, 0), s.clone().multiplyScalar(0.05), t.clone().multiplyScalar(0.05), KIND.DARK, { seed: r() });
      lantern(b, base.clone().setY(2.5), r);
    }
  }
  // ---- joists, fascia and planks, bay by bay; the far version is a slab per bay
  for (let i = 0; i < bents; i++) {
    const u0 = i / bents, u1 = (i + 1) / bents;
    const A = frame(u0), B = frame(u1);
    const { b } = chunks[chunkOf((u0 + u1) / 2)].near;
    for (const k of [-0.62, 0, 0.62]) b.beam(A.p.clone().addScaledVector(A.s, k).setY(1.15), B.p.clone().addScaledVector(B.s, k).setY(1.15), 0.08, 0.1, KIND.WEATHERED, { seed: r(), ao: 0.6, ends: false });
    for (const k of [-0.95, 0.95]) b.beam(A.p.clone().addScaledVector(A.s, k).setY(1.12), B.p.clone().addScaledVector(B.s, k).setY(1.12), 0.03, 0.16, KIND.WEATHERED, { seed: r(), tone: r.range(0, 0.9) });
    const far = chunks[chunkOf((u0 + u1) / 2)].far.b;
    const mid = A.p.clone().add(B.p).multiplyScalar(0.5), dir = B.p.clone().sub(A.p);
    const len = dir.length();
    dir.normalize();
    far.box(mid.clone().setY(1.13), dir.clone().multiplyScalar(len / 2 + 0.01), V(0, 0.1, 0), V(dir.z, 0, -dir.x).multiplyScalar(0.95), KIND.SLAB, { seed: (i * 0.1) % 1, ends: false });
    if (i % 2 === 0) for (const k of [-0.78, 0.78]) {
      const q = A.p.clone().addScaledVector(A.s, k);
      far.box(q.clone().setY((floorY(q) + 1.1) / 2), V(0, (1.1 - floorY(q)) / 2, 0), V(0.11, 0, 0), V(0, 0, 0.11), KIND.WEATHERED, { ends: false, ao: 0.7 });
    }
  }
  const planks = Math.floor(length / PITCH);
  for (let i = 0; i < planks; i++) {
    const u = (i + 0.5) / planks;
    const { p, t, s } = frame(u);
    const { b } = chunks[chunkOf(u)].near;
    const metres = u * length;
    // now and then a board gone (never in the first few metres, where you step on), or broken short
    if (metres > 6 && metres < length - 3 && r() < 0.012) continue;
    const short = metres > 6 && r() < 0.02 ? (r() < 0.5 ? -1 : 1) : 0;
    const lift = (r() - 0.5) * 0.008, cup = (r() - 0.5) * 0.008;
    const e0 = -0.93 + (r() - 0.5) * 0.04, e1 = 0.93 + (r() - 0.5) * 0.04;
    const a = short > 0 ? 0.25 + r() * 0.3 : e0, c = short < 0 ? -0.25 - r() * 0.3 : e1;
    const tone = r() < 0.07 ? -0.95 : r.range(-0.2, 1);
    const yaw = (r() - 0.5) * 0.025;
    const ss = s.clone().applyAxisAngle(UP, yaw);
    b.beam(p.clone().addScaledVector(ss, a).setY(DECK_TOP - 0.02 + lift), p.clone().addScaledVector(ss, c).setY(DECK_TOP - 0.02 + lift + cup), 0.145, 0.04, KIND.WEATHERED, { up: UP, seed: r(), tone, roll: (r() - 0.5) * 0.03 });
    for (const k of [-0.62, 0, 0.62]) if (k > a + 0.05 && k < c - 0.05) {
      const at = p.clone().addScaledVector(ss, k).setY(DECK_TOP + lift + cup * ((k - a) / (c - a)));
      const sc = 0.006;
      for (const dx of [-0.04, 0.04]) {
        const n = at.clone().addScaledVector(t, dx).addScaledVector(ss, (r() - 0.5) * 0.02);
        b.quad(n.clone().addScaledVector(t, -sc).addScaledVector(ss, -sc).setY(n.y + 0.002), n.clone().addScaledVector(t, sc).addScaledVector(ss, -sc).setY(n.y + 0.002),
          n.clone().addScaledVector(t, sc).addScaledVector(ss, sc).setY(n.y + 0.002), n.clone().addScaledVector(t, -sc).addScaledVector(ss, sc).setY(n.y + 0.002),
          [0, 0, 1, 0, 1, 1, 0, 1], t, KIND.METAL, { seed: r() });
      }
    }
  }
  // ---- the end: bollards with rope on them, cleats, a ladder down to where the boat comes alongside
  {
    const { p, t, s } = frame(0.985);
    const { b } = chunks[CHUNKS - 1].near;
    for (const k of [-1.05, 1.05]) {
      const q = p.clone().addScaledVector(s, k);
      b.pole(q.clone().setY(floorY(q)), q.clone().setY(1.75), 0.17, 0.16, KIND.WEATHERED, { sides: 10, rings: 4, seed: r(), tone: 0.6 });
      b.lashing(q.clone().setY(1.52), UP, 0.16, 0.16, 4, 0.02, { seed: r() });
    }
    for (const u of [0.86, 0.93]) {
      const f = frame(u);
      for (const k of [-0.83, 0.83]) {
        const c = f.p.clone().addScaledVector(f.s, k).setY(DECK_TOP + 0.025);
        b.box(c, f.t.clone().multiplyScalar(0.1), V(0, 0.025, 0), f.s.clone().multiplyScalar(0.035), KIND.METAL, { seed: r() });
        b.box(c.clone().setY(DECK_TOP + 0.075), f.t.clone().multiplyScalar(0.17), V(0, 0.02, 0), f.s.clone().multiplyScalar(0.025), KIND.METAL, { seed: r() });
      }
    }
    const lf = frame(0.9);
    ladder(b, lf.p.clone().addScaledVector(lf.s, 1.0), lf.t, lf.s.clone().negate(), -1.3, DECK_TOP, 0.5, r);
  }

  // ---- the villas, and the walk out to each
  for (let i = 0; i < 8; i++) {
    const tt = 0.1 + i * 0.1;
    const p = curve.getPoint(tt), tan = curve.getTangent(tt);
    const s = i % 2 ? 1 : -1;
    const side = V().crossVectors(UP, tan).multiplyScalar(s * 5.6);
    const ry = Math.atan2(side.x, side.z);
    const dir = side.clone().normalize(), across = V(dir.z, 0, -dir.x);
    const ch = chunks[chunkOf(tt)];
    // the walk across to the villa: two short bents and planks
    const padAt = p.clone().addScaledVector(side, 0.42);
    for (const k of [-0.8, 0.9]) for (const w of [-0.5, 0.5]) {
      const q = padAt.clone().addScaledVector(dir, k).addScaledVector(across, w);
      ch.near.b.pole(q.clone().setY(floorY(q)), q.clone().setY(1.1), 0.1, 0.09, KIND.WEATHERED, { sides: 7, seed: r(), ao: 0.8 });
    }
    for (const w of [-0.42, 0.42]) ch.near.b.beam(padAt.clone().addScaledVector(dir, -1.8).addScaledVector(across, w).setY(1.12), padAt.clone().addScaledVector(dir, 1.85).addScaledVector(across, w).setY(1.12), 0.07, 0.1, KIND.WEATHERED, { seed: r(), ao: 0.5 });
    for (let k = -1.75; k < 1.8; k += PITCH) {
      const q = padAt.clone().addScaledVector(dir, k);
      ch.near.b.beam(q.clone().addScaledVector(across, -0.55).setY(1.2), q.clone().addScaledVector(across, 0.55).setY(1.2 + (r() - 0.5) * 0.006), 0.145, 0.04, KIND.WEATHERED, { up: UP, seed: r(), tone: r.range(-0.3, 1) });
    }
    ch.far.b.box(padAt.clone().setY(1.15), dir.clone().multiplyScalar(1.8), V(0, 0.07, 0), across.clone().multiplyScalar(0.55), KIND.SLAB, { ends: false });
    const m = new THREE.Matrix4().compose(p.clone().add(side), new THREE.Quaternion().setFromAxisAngle(UP, ry), V(1, 1, 1));
    placeVilla(ch, m, 700 + i);
    decks.pads.push({ x: padAt.x, z: padAt.z, ux: dir.x, uz: dir.z, hu: 1.8, hv: 0.55, y: 1.22 });
    decks.pads.push({ x: p.x + side.x + dir.x * 0.45, z: p.z + side.z + dir.z * 0.45, ux: dir.x, uz: dir.z, hu: 3.15, hv: 2.9, y: 1.43 });
    for (const u of [-1.45, -0.05]) for (const v of [-1.25, 1.25]) {
      decks.walls.push({ x: p.x + side.x + dir.x * u + across.x * v, z: p.z + side.z + dir.z * u + across.z * v, r: 1.0 });
    }
  }
  const end = curve.getPoint(1), tan = curve.getTangent(1);
  placeVilla(chunks[CHUNKS - 1], new THREE.Matrix4().compose(end.clone().addScaledVector(tan, 5), new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(tan.x, tan.z)), V(1.65, 1.65, 1.65)), 799);

  // ---- the meshes
  const wood = builtMaterial(), glass = glassMaterial(), thatch = thatchMaterial();
  const group = new THREE.Group();
  group.name = 'resort';
  const parts = chunks.map((c, i) => {
    const make = (L, name) => {
      const g = new THREE.Group();
      g.name = `resort-${i}-${name}`;
      for (const [B, mat] of [[L.b, wood], [L.glass, glass], [L.thatch, thatch]]) if (B.count) g.add(new THREE.Mesh(B.build(), mat));
      g.children.forEach((mesh) => { mesh.matrixAutoUpdate = false; mesh.updateMatrix(); });
      group.add(g);
      return g;
    };
    const near = make(c.near, 'near'), far = make(c.far, 'far');
    const sphere = near.children[0].geometry.boundingSphere.clone();
    return { near, far, sphere, isNear: true };
  });
  // the near version within this far of a chunk's bounds (a bit further to change back, so it never flickers)
  const reachNear = 75 * Math.min(1, TIER.plantRange ?? 1);
  // the sea under the decks mirrors them and lies in their shade (shelter.js, surface.js)
  paintShelter(decks.path, decks.half + 0.08, decks.pads);
  return {
    group,
    decks,
    curve,
    update(camera) {
      for (const c of parts) {
        const d = camera.position.distanceTo(c.sphere.center) - c.sphere.radius;
        c.isNear = d < (c.isNear ? reachNear + 6 : reachNear);
        c.near.visible = c.isNear;
        c.far.visible = !c.isNear;
      }
    },
  };

  function placeVilla(ch, m, seed) {
    for (const [L, fine] of [[ch.near, true], [ch.far, false]]) {
      const local = level();
      local.roofFrom = 0;
      villa(local, m, seed, fine);
      L.b.merge(local.b, m);
      L.glass.merge(local.glass, m);
      L.thatch.merge(local.thatch, m);
    }
  }
}
