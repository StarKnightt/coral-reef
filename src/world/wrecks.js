// The wrecks: a launch a short swim from home, an old wooden ship broken on an island's reef slope, a steel
// freighter upright on the platform and a steamer on the floor of the trench. Each is built in its own space
// (x along the hull with the bow at +x, y up from the keel, z across) as one or more pieces, each set down on the
// floor where it lies. Builders are generators that yield between parts, so a wreck comes together over frames.
//
// Close up they are built as things are built: plate and plank have a thickness, shown wherever they are holed
// or broken off; the frames stand inside the plating and the beams under the decks; what is made of steel, wood,
// bronze or glass says so (wreck-kit.js draws seams, rivets, rust, grain and paint from that). The shallow ones
// are grown over with the reef's own corals and sponges (drawn by outer-reef.js, as a pinnacle's crown is).
import * as THREE from 'three/webgpu';
import { rng, fbm2, smooth } from '../core/noise.js';
import { floorAt, bareFloorAt } from './archipelago.js';
import { Kit, rgb, transformKit } from './wreck-kit.js';
import { KINDS, CELL } from '../life/outer-plan.js';

const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A hull: its sides, keel or bottom, transom and deck, with holes, rot and broken ends.
 * o: L, B, D (length, beam, depth at the side), sheer, kind 'steel' | 'wood', rake (of the stem), u0..u1 (the
 * part of the length this piece is: a broken ship is built a piece at a time), holes [[side, u, v, ru, rv]],
 * rot (0..1: planks gone), hatches [[x0, x1, halfWidth as a fraction of the beam]], paint(u, v, side) -> rgb,
 * keep(u, v, side) -> paint left (0..1), deck rgb, deckKeep(x, w) optional, plank (thickness, m). Returns the
 * shape, for anything built on it.
 */
function* hull(k, o, seed) {
  const { L, B, D, sheer = 0, sag = 0, kind = 'steel', rake = 0, u0 = 0, u1 = 1, holes = [], rot = 0, hatches = [], collapse = null } = o;
  const half = L / 2, steel = kind === 'steel';
  const plank = o.plank ?? (steel ? 0.045 : 0.07);
  const T = (u) => u * 2 - 1;
  const plan = steel
    ? (t) => (t > 0.42 ? 1 - Math.pow((t - 0.42) / 0.58, 1.7) : t < -0.62 ? 1 - Math.pow((-t - 0.62) / 0.38, 2) * 0.55 : 1)
    : (t) => (t > 0 ? Math.pow(Math.max(0, 1 - Math.pow(t, 2.1)), 0.55) : 1 - 0.45 * Math.pow(-t, 3));
  // across a section: a flat bottom and a round bilge for steel, a round V into the keel for wood, both
  // narrowing to a V toward the bow
  const sec = (v, t) => {
    const s = steel ? (v >= 0.2 ? 1 : 0.4 + 0.6 * Math.sqrt(1 - ((0.2 - v) / 0.2) ** 2)) : Math.pow(Math.sin(Math.min(1, v / 0.62) * Math.PI / 2), 0.75) * (1 - 0.08 * smooth(0.62, 1, v));
    return s + (Math.min(1, Math.pow(v, 0.7)) - s) * smooth(0.45, 0.95, t);
  };
  const X = (u, v) => -half + u * L + rake * v * smooth(0.86, 1, u);
  // the deck rises to the ends; an old hull sags in the middle
  const deckY = (u) => D + sheer * T(u) ** 2 - sag * Math.sin(u * Math.PI);
  const hw = (u, v) => (B / 2) * plan(T(u)) * sec(v, T(u));
  const shape = { X, deckY, hw, L, B, D, half };
  // (steel finely along its length, for the frames standing out through the plating; wood a quad a strake)
  const strakes = Math.max(4, Math.round((D * 1.25) / 0.22));
  const nu = Math.max(4, Math.ceil(((u1 - u0) * L) / (steel ? 0.375 : 0.9))), nv = steel ? Math.ceil(D / 0.6) : strakes;
  const U = (i) => u0 + (u1 - u0) * i;
  // a broken end: the planks run out raggedly
  const broken = (u, j, side) => (u0 > 0 && u < u0 + 0.05 * (1 + fbm2(j * 0.7 + side, seed) * 2)) || (u1 < 1 && u > u1 - 0.05 * (1 + fbm2(j * 0.7 - side, seed + 3) * 2));
  const holed = (side, u, v) => holes.some(([s, hu, hv, ru, rv]) => s === side && ((u - hu) / ru) ** 2 + ((v - hv) / rv) ** 2 < 1 + fbm2(u * 37 + side * 5, v * 9 + seed) * 1.4);
  // plating pushed in round every hole, where whatever made it struck
  const dent = (side, u, v) => {
    let d = 0;
    for (const [s, hu, hv, ru, rv] of holes) if (s === side) d += Math.exp(-(((u - hu) / (ru * 2)) ** 2 + ((v - hv) / (rv * 2)) ** 2));
    return Math.min(0.35, d * 0.22);
  };
  // the paint left on it: less under every hole, where rust has run down from the torn edge
  const kept = (u, v, side) => {
    let q = o.keep ? o.keep(u, v, side) : 0;
    for (const [s, hu, hv, ru] of holes) if (s === side && v < hv && Math.abs(u - hu) < ru * 1.3) q *= 0.25 + 0.75 * smooth(0, ru * 1.3, Math.abs(u - hu));
    return q;
  };
  // on its plates (metres): along from the stern, and up from the keel (wood: a strake a quad)
  const plating = (u, v) => { const uu = U(u); return steel ? [uu * L, v * deckY(uu)] : [uu * L, v * nv * 0.22]; };
  // old steel plating sags in between the frames it is riveted to, so the frames show through it as ribs, more
  // the older the ship (the look of a hull that has lain long on the bottom), and not at all on the bilge's curve
  const hungry = (uu, v) => (steel ? (o.hungry ?? 0.04) * Math.sin(((uu * L) / 0.75) * Math.PI) ** 2 * smooth(0.12, 0.3, v) * smooth(1, 0.9, v) : 0);
  k.as(kind);
  for (const side of [-1, 1]) {
    const fn = (u, v) => { const uu = U(u); return [X(uu, v), v * deckY(uu), side * (hw(uu, v) * (1 - dent(side, uu, v)) - hungry(uu, v))]; };
    const keep = (i, j) => {
      const u = U((i + 0.5) / nu), v = (j + 0.5) / nv;
      if (holed(side, u, v) || broken(u, j, side)) return false;
      // planks go in long runs, a strake or two at a time
      return !(rot && fbm2(u * L * 0.045 + side * 31, j * 0.55 + seed) > 0.32 - rot * 0.4);
    };
    // in runs along the length, a few hundred corners each; faced outward on both sides, the thickness inside
    const runs = Math.ceil(nu / Math.max(4, Math.floor(260 / (nv + 1)))), per = Math.ceil(nu / runs);
    for (let i0 = 0; i0 < nu; i0 += per) {
      const n = Math.min(per, nu - i0);
      const sub = (u) => (i0 + u * n) / nu;
      k.sheet((u, v) => fn(sub(u), v), n, nv, (i, j) => keep(i0 + i, j), (u, v) => o.paint(U(sub(u)), v, side), (u, v) => plating(sub(u), v), {
        thick: -plank, tear: steel ? -0.3 : -0.06, flip: side < 0, rims: [i0 === 0, i0 + n >= nu, true, true], inner: steel ? 0.7 : 0.8,
        keepAt: (u, v) => kept(U(sub(u)), v, side),
      });
      yield;
    }
    // what the swimmer meets: the side in panels a few metres long, low and high, none where a hole is
    const nc = Math.max(1, Math.ceil(((u1 - u0) * L) / 3.5));
    for (let i = 0; i < nc; i++) for (const [v0, v1] of [[0, 0.5], [0.5, 1]]) {
      const a = i / nc, b = (i + 1) / nc;
      if (holed(side, U((a + b) / 2), (v0 + v1) / 2)) continue;
      k.panel(fn(a, v0), fn(b, v0), fn(a, v1), fn(b, v1), 0.5);
    }
    yield;
  }
  if (steel) k.sheet((u, w) => { const uu = U(u); return [X(uu, 0), 0, (w * 2 - 1) * hw(uu, 0)]; }, nu, 4, null, (u) => o.paint(U(u), 0, 1), (u, w) => [U(u) * L, (w * 2 - 1) * B]);
  else {
    // the keel, the backbone the planking is fastened to
    k.set(o.paint(0.5, 0.02, 1)).as('wood', { plain: true });
    k.box(((u0 + u1) / 2) * L - half, -0.06, 0, (u1 - u0) * L * 0.97, Math.max(0.16, D * 0.12), Math.max(0.12, B * 0.05));
  }
  // the transom, raked back
  k.as(kind);
  if (u0 === 0) k.sheet((w, v) => [X(0, v) - (steel ? 0 : 0.9 * v * D / 4.8), v * deckY(0), (w * 2 - 1) * hw(0, v)], 6, nv,
    (i, j) => !(o.windows && j >= nv - 7 && j < nv - 2 && i % 2 === 1), (w, v) => o.paint(0, v, 1), (w, v) => [(w * 2 - 1) * hw(0, v), v * (steel ? D : nv * 0.22)],
    { thick: plank, keepAt: (w, v) => kept(0, v, 1) });
  yield;
  // the deck, its hatches open: planks or plate with a thickness, faced up
  const inHatch = (x, w) => hatches.some(([a, b, hwf]) => x > a && x < b && Math.abs(w) < hwf) || (collapse && x > collapse[0] && x < collapse[1] && Math.abs(w) < 0.8 + fbm2(x * 0.7, w * 3) * 0.5);
  const deckKeep = (x, w, i, j) => !inHatch(x, w) && (!o.deckKeep || o.deckKeep(x, w, i, j));
  const du = Math.ceil(((u1 - u0) * L) / (steel ? 1.2 : 0.8)), dw = steel ? 10 : 12;
  k.set(o.deck).as(kind, { keep: o.deckPaint ?? (steel ? 0.12 : 0) });
  k.sheet((u, w) => { const uu = U(u); return [X(uu, 1), deckY(uu) - 0.02, (w * 2 - 1) * hw(uu, 1) * 0.995]; }, du, dw, (i, j) => {
    const uu = U((i + 0.5) / du), w = ((j + 0.5) / dw) * 2 - 1;
    return deckKeep(X(uu, 1), w, i, j) && !broken(uu, j, 0);
  }, null, (u, w) => { const uu = U(u); return [uu * L, (w * 2 - 1) * hw(uu, 1) + (steel ? 10 : 0)]; }, { thick: steel ? -0.04 : -0.06, tear: steel ? -0.12 : -0.04, flip: true, rims: [true, true, false, false] });
  // the deck as the swimmer meets it: strips either side of the hatches, the middle where there is none
  const nd = Math.max(1, Math.ceil(((u1 - u0) * L) / 3));
  for (let i = 0; i < nd; i++) for (const [w0, w1] of [[-1, -0.34], [-0.34, 0.34], [0.34, 1]]) {
    const a = U(i / nd), b = U((i + 1) / nd), x = X((a + b) / 2, 1);
    if (!deckKeep(x, (w0 + w1) / 2, 0, 0)) continue;
    const p = (u, w) => [X(u, 1), deckY(u), w * hw(u, 1)];
    k.panel(p(a, w0), p(b, w0), p(a, w1), p(b, w1), 0.4);
  }
  return shape;
}

/** The frames of a hull, standing inside the plating from the keel up (some broken off short). */
function* ribs(k, s, x0, x1, gap, seed, paint, { inset = 0.13, radius = 0.1, broken = 0.25, stuff = 'wood', sides = 4 } = {}) {
  const r = rng(seed);
  k.set(paint, 0.8, 0.85).as(stuff, { plain: true });
  for (let x = x0, n = 0; x <= x1; x += gap, n++) {
    if (n % 12 === 11) yield;
    const u = (x + s.half) / s.L;
    for (const side of [-1, 1]) {
      const top = r() < broken ? r.range(0.35, 0.8) : 1.04;
      const pts = [];
      for (let v = 0; v <= top + 1e-6; v += top / 7) pts.push([x, v * s.deckY(u), side * Math.max(0.05, s.hw(u, v) - inset)]);
      k.tube(pts, radius, sides);
    }
  }
}

/** A flight of steps from (x, y, z) rising `rise` over `run` along +x (or -x if run < 0), `width` across. */
function stairs(k, x, y, z, rise, run, width) {
  const n = Math.max(3, Math.round(rise / 0.22)), len = Math.hypot(rise, run), pitch = Math.atan2(rise, Math.abs(run)) * Math.sign(run);
  for (const s of [-1, 1]) k.box(x + run / 2, y + rise / 2, z + s * width / 2, len, 0.2, 0.04, { pitch, solid: false });
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    k.box(x + run * t, y + rise * t, z, Math.abs(run) / n * 1.1, 0.03, width - 0.06, { solid: false });
  }
  k.tube([[x, y + 0.9, z + width / 2], [x + run, y + rise + 0.9, z + width / 2]], 0.025, 5);
}

/** A ladder up a wall from y0 to y1 at (x, z), its rungs along z, standing `off` out from the wall along x. */
function ladder(k, x, y0, y1, z, off = 0.12) {
  for (const s of [-1, 1]) k.box(x + off, (y0 + y1) / 2, z + s * 0.22, 0.05, y1 - y0, 0.07, { solid: false });
  for (let y = y0 + 0.3; y < y1 - 0.1; y += 0.3) k.tube([[x + off, y, z - 0.22], [x + off, y, z + 0.22]], 0.016, 4);
}

/** A pipe along the points with brackets now and then. */
function pipe(k, pts, radius = 0.06) {
  k.tube(pts, radius, 6);
  for (let i = 1; i < pts.length - 1; i++) k.box(pts[i][0], pts[i][1], pts[i][2], radius * 3, radius * 3, radius * 3, { solid: false });
}

/** A screw of `blades` blades round the x axis at (x, y, z), radius R, of `stuff` (bronze, mostly). */
function propeller(k, x, y, z, R, blades, r) {
  k.tube([[x - R * 0.3, y, z], [x + R * 0.3, y, z]], R * 0.18, 8, { cap: true });
  const turn = r() * 6.28;
  for (let b = 0; b < blades; b++) {
    const a = turn + (b / blades) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    // each blade a twisted, rounded sheet: wide toward its tip, pitched round the shaft
    k.sheet((s, w) => {
      const rr = R * (0.15 + 0.85 * s), chord = R * 0.55 * Math.sin(Math.PI * (0.25 + 0.7 * s)) * (w * 2 - 1);
      const pitch = 0.9 - s * 0.5, along = chord * Math.cos(pitch), round = chord * Math.sin(pitch);
      return [x + along, y + ca * rr - sa * round, z + sa * rr + ca * round];
    }, 5, 3, null, null, null, { thick: R * 0.05 });
  }
}

/**
 * A deckhouse: levels of walls with windows and doors, each roofed; inside, a frame up the walls at every bay
 * and beams under the roofs, a stair up through each roof, pipes, what has fallen, silt on the floors.
 * o: x0, x1, w (half width), y, levels, paint, roof, keep, and `ruin` (0..1): how far it has gone, bays fallen
 * out or broken off short and holes in the roofs.
 */
function* house(k, o, r) {
  let y = o.y;
  const ruin = o.ruin ?? 0, inside = mixRgb(o.paint, [0.2, 0.17, 0.14], 0.35);
  for (const [li, lv] of o.levels.entries()) {
    const x0 = o.x0 + (lv.inset ?? 0), x1 = o.x1 - (lv.insetAft ?? lv.inset ?? 0), w = o.w - (lv.insetSide ?? 0), h = lv.h;
    const last = li === o.levels.length - 1;
    k.set(o.paint, 1, 1).as('steel', { keep: o.keep ?? 0.45 });
    // the four walls in bays: plain, windowed, or a doorway; on a ruin some gone, some broken off short
    const walls = [[x0, -w, x1, -w], [x1, w, x0, w], [x1, -w, x1, w], [x0, w, x0, -w]];
    const frames = [];
    for (const [side, [ax, az, bx, bz]] of walls.entries()) {
      const len = Math.hypot(bx - ax, bz - az), bays = Math.max(1, Math.round(len / 1.5)), bw = len / bays;
      const yaw = -Math.atan2(bz - az, bx - ax), ux = (bx - ax) / len, uz = (bz - az) / len;
      for (let b = 0; b < bays; b++) {
        const t = (b + 0.5) / bays, cx = ax + (bx - ax) * t, cz = az + (bz - az) * t;
        const door = lv.doors?.some(([s, at]) => s === side && b === Math.min(bays - 1, Math.floor(at * bays)));
        const fate = r();
        if (b > 0) frames.push([ax + ux * bw * b, az + uz * bw * b, yaw, -uz, ux]);
        if (!door && fate < ruin * 0.25) continue;
        const short = !door && fate < ruin * 0.6 ? r.range(0.3, 0.75) : 1;
        const win = !door && short === 1 && (lv.glass ? true : b % 2 === 1);
        // (each bay leans a little off true: nothing on a wreck is square any more)
        const lean = ruin * r.range(-0.06, 0.06);
        const box = (y0, y1) => k.box(cx, y + y0 + (y1 - y0) / 2, cz, bw + 0.02, y1 - y0, 0.16, { yaw, roll: lean });
        if (door) {
          box(h * 0.8, h);
          // the door itself, hanging open on its hinge or fallen in
          k.as('steel', { keep: 0.35 });
          const swing = r() < 0.3 ? null : r.range(0.6, 1.9) * (r() < 0.5 ? -1 : 1);
          const hx = cx - ux * bw * 0.42, hz = cz - uz * bw * 0.42;
          if (swing === null) k.box(cx - uz * 0.7, y + 0.06, cz + ux * 0.7, bw * 0.8, 0.05, h * 0.75, { yaw, solid: false });
          else { const a = yaw + swing; k.box(hx + Math.cos(a) * bw * 0.4, y + h * 0.4, hz - Math.sin(a) * bw * 0.4, bw * 0.8, h * 0.76, 0.05, { yaw: a, solid: false }); }
          k.as('steel', { keep: o.keep ?? 0.45 });
        } else if (win) {
          box(0, h * (lv.glass ? 0.38 : 0.5)); box(h * 0.82, h);
          k.box(cx, y + h * 0.66, cz, 0.08, h * 0.3, 0.12, { yaw, solid: false });
          // a pane left here and there, the rest long gone
          if (r() < 0.3) { k.set(rgb('#26302d'), 0.1, 1).as('glass'); k.box(cx + ux * bw * 0.22, y + h * 0.66, cz + uz * bw * 0.22, bw * 0.4, h * 0.28, 0.02, { yaw, solid: false }); k.set(o.paint, 1, 1).as('steel', { keep: o.keep ?? 0.45 }); }
        } else box(0, h * short);
      }
      yield;
    }
    // inside: a frame up the wall at every bay's edge, beams under the roof
    k.set(inside, 0.3, 0.7).as('steel', { plain: true, keep: 0.4 });
    for (const [fx, fz, yaw, nx, nz] of frames) k.box(fx + nx * 0.14, y + h / 2, fz + nz * 0.14, 0.07, h, 0.14, { yaw, solid: false });
    for (let x = x0 + 0.7; x < x1 - 0.3; x += 0.75) k.box(x, y + h - 0.06, 0, 0.08, 0.14, 2 * w - 0.2, { solid: false });
    yield;
    // a pipe along under the roof and down the wall
    k.set(rgb('#5a4b40'), 0.3, 0.7);
    pipe(k, [[x0 + 0.4, y + 0.2, w - 0.35], [x0 + 0.4, y + h - 0.3, w - 0.35], [(x0 + x1) / 2, y + h - 0.3, w - 0.35], [x1 - 0.5, y + h - 0.3, w - 0.35]], 0.05);
    // a stair up through a hatch in the roof, at the after end
    const stair = last ? null : { x: x0 + 0.5, z: -w + 0.75, run: Math.min(3.2, h * 1.15) };
    if (stair) { k.set(inside, 0.3, 0.7); stairs(k, stair.x, y, stair.z, h, stair.run, 0.8); }
    yield;
    // a wall across the middle of a long level, with a doorway through it
    if (x1 - x0 > 8) {
      const xm = (x0 + x1) / 2 + 0.5;
      k.set(inside, 0.3, 0.7).as('steel', { keep: 0.4 });
      for (const s of [-1, 1]) k.box(xm, y + h / 2, s * (w + 0.5) / 2, 0.1, h, w - 0.5);
      k.box(xm, y + h * 0.9, 0, 0.1, h * 0.2, 1.05, { solid: false });
    }
    // what has fallen: plates down from the roof, a locker on its side, a table and its bench, all silted
    k.set(inside, 0.6, 0.65).as('steel', { plain: true, keep: 0.3 });
    const lx = r.range(x0 + 2, x1 - 1.5);
    // (flat where it fell, half in the silt)
    k.box(lx, y + 0.1, r.range(-w + 1.2, w - 1.2), r.range(1, 1.8), 0.04, r.range(0.8, 1.4), { yaw: r.range(-1, 1), pitch: r.range(-0.05, 0.05), roll: r.range(0.02, 0.08), solid: false });
    k.box(r.range(x0 + 1.5, x1 - 1.5), y + 0.25, w - 0.6, 1.7, 0.5, 0.45, { yaw: r.range(-0.3, 0.3), solid: false });
    if (li === 0) {
      const tx = r.range(x0 + 2.5, x1 - 2.5), tz = r.range(-0.5, 0.5);
      k.box(tx, y + 0.74, tz, 1.6, 0.05, 0.8, { roll: 0.05, solid: false });
      for (const [a, b] of [[-0.7, -0.3], [0.7, -0.3], [-0.7, 0.3], [0.7, 0.3]]) k.box(tx + a, y + 0.36, tz + b, 0.05, 0.72, 0.05, { solid: false });
      k.box(tx + 0.3, y + 0.2, tz + 0.9, 1.4, 0.05, 0.35, { roll: 1.2, solid: false });
    }
    // silt drifted over the floor, deepest against the walls
    k.set(rgb('#8f8877'), 1, 0.75).as('stone');
    const sx = Math.max(4, Math.round((x1 - x0) / 0.6)), sz = Math.max(4, Math.round(w / 0.4));
    k.sheet((u, v) => {
      const x = x0 + 0.1 + (x1 - x0 - 0.2) * u, z = (v * 2 - 1) * (w - 0.1);
      const wall = Math.max(smooth(0.25, 0, u), smooth(0.75, 1, u), smooth(0.2, 0, v), smooth(0.8, 1, v));
      return [x, y + 0.01 + Math.max(0, fbm2(x * 0.5, z * 0.5 + li)) * 0.12 + wall * 0.22, z];
    }, sx, sz, (i, j) => !(stair && x0 + (i / sx) * (x1 - x0) < stair.x + 0.3 && ((j / sz) * 2 - 1) * w < stair.z + 0.5), null, null, { flip: true });
    yield;
    // the roof (the next level's floor): sagging between the walls, holed where it has rotted through, open over
    // the stair; plate with a thickness and torn round the holes
    k.set(o.roof ?? o.paint, 1, 1).as('steel', { keep: 0.25 });
    const arch = lv.arch ?? 0, sag = 0.06 + ruin * 0.18, seed = r() * 50;
    const nu = Math.max(4, Math.round((x1 - x0) / 0.5)), nv = Math.max(4, Math.round(w / 0.3));
    const rx = (u) => x0 - 0.15 + (x1 - x0 + 0.3) * u, rz = (v) => (v * 2 - 1) * (w + 0.12);
    k.sheet((u, v) => [rx(u), y + h + 0.05 + Math.sin(v * Math.PI) * arch - sag * Math.sin(u * Math.PI) * Math.sin(v * Math.PI), rz(v)], nu, nv,
      (i, j) => fbm2(i * 0.6 + seed, j * 0.6) < 0.45 - ruin && !(stair && rx((i + 0.5) / nu) > stair.x + stair.run - 1.2 && rx((i + 0.5) / nu) < stair.x + stair.run + 0.2 && Math.abs(rz((j + 0.5) / nv) - stair.z) < 0.6),
      null, null, { thick: -0.06, tear: -0.1, flip: true });
    // its edge, so it has a thickness where you see it from the side
    for (const s of [-1, 1]) k.box((x0 + x1) / 2, y + h + 0.0, s * (w + 0.1), x1 - x0 + 0.3, 0.1, 0.06, { solid: false });
    k.solidBox((x0 + x1) / 2, y + h + arch * 0.5, 0, x1 - x0, Math.max(0.2, arch), 2 * w);
    if (lv.wings) for (const s of [-1, 1]) k.box(x1 - 1.2, y + h * 0.82, s * (w + 1.6), 2.2, 0.18, 3.2, { roll: s * ruin * 0.2 });
    y += h + 0.2;
    yield;
  }
  return y;
}

/** Guard rails along a deck edge, bent and gone in places. */
function rails(k, pts, r, paint, stuff = 'steel') {
  k.set(paint, 0.9, 1).as(stuff, { plain: true, keep: 0.3 });
  for (let i = 0; i < pts.length - 1; i++) {
    if (r() < 0.3) continue;
    const [a, b] = [pts[i], pts[i + 1]];
    const sag = r() < 0.2 ? -r.range(0.2, 0.6) : 0;
    k.box(a[0], a[1] + 0.5, a[2], 0.07, 1, 0.07, { solid: false });
    k.tube([[a[0], a[1] + 1, a[2]], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 1 + sag, (a[2] + b[2]) / 2], [b[0], b[1] + 1, b[2]]], 0.045, 5);
  }
}

/** A mast: a pole with a crosstree, and a cargo boom off it (raised, or come down across the deck). */
function mast(k, x, y, h, r, paint, { boom = true, fallen = false, lean = 0 } = {}) {
  k.set(paint, 1, 1).as('steel', { plain: true, keep: 0.3 });
  k.push(Kit.frame(x, y, 0, 0, lean, r.range(-0.05, 0.05)));
  k.tube([[0, 0, 0], [0, h * 0.6, 0], [0, h, 0]], (t) => 0.34 - t * 0.14, 10, { cap: true, solid: true });
  k.box(0, h * 0.72, 0, 0.3, 0.25, 3.4, { solid: false });
  if (boom) {
    const a = r.range(-0.4, 0.4), len = h * 0.85;
    const end = fallen ? [len * 0.95, -0.2, Math.sin(a) * 3] : [Math.cos(0.6) * len, 1.4 + Math.sin(0.6) * len, Math.sin(a) * 2];
    k.tube([[0, 1.4, 0], [end[0] / 2, (1.4 + end[1]) / 2, end[2] / 2], end], 0.17, 8, { solid: true });
  }
  k.pop();
}

/** Lays a finished piece on the floor at (x, z), turned by yaw and its own roll, pitched to the slope under it. */
function* seat(k, x, z, yaw, { roll = 0, sink = 0.4, length = 10, pitch = null, centre = 0, settle = 0.97 }) {
  const ca = Math.cos(yaw), sa = -Math.sin(yaw);
  // (on the floor as it was: the sand drifted against it since, archipelago.js addDrift, came after)
  const fore = bareFloorAt(x + ca * length * 0.4, z + sa * length * 0.4), aft = bareFloorAt(x - ca * length * 0.4, z - sa * length * 0.4);
  const p = pitch ?? Math.atan2(fore - aft, length * 0.8);
  // (a piece of a hull is turned about its own middle, `centre` along its length)
  const R = Kit.frame(0, 0, 0, yaw, p, roll).multiply(new THREE.Matrix4().makeTranslation(-centre, 0, 0));
  // as low as it will go: resting on the highest points of the floor under it, then settled in a little
  const v = new THREE.Vector3(), need = [];
  const step = Math.max(1, Math.floor(k.count / 300)) * 3;
  // (the floor of a deep is costly to ask for: a hundred points at a time)
  for (let i = 0, n = 0; i < k.n * 3; i += step) {
    v.fromArray(k.position, i).applyMatrix4(R);
    need.push(bareFloorAt(x + v.x, z + v.z) - v.y);
    if (++n % 40 === 0) yield;
  }
  need.sort((a, b) => a - b);
  yield;
  // (`settle`: how much of it may lie below the floor's bumps, more on a slope, where it has slid and dug in)
  const y = need[Math.floor(need.length * settle)] - sink;
  // (moved where it lies in parts, a big hull being tens of thousands of corners; the solids with the last)
  const M = new THREE.Matrix4().makeTranslation(x, y, z).multiply(R);
  for (let i = 0; ; i += 12000) {
    transformKit(k, M, i, i + 12000);
    if (i + 12000 >= k.n) break;
    yield;
  }
  return { y, pitch: p };
}

// ---------------------------------------------------------------- what grows on them

const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _yaw = new THREE.Quaternion(), _up = new THREE.Vector3();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const palettes = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, (v.colors ?? ['#888888']).map((c) => new THREE.Color(c))]));

/**
 * The reef's own corals and sponges grown on a wreck lying in the light: colonies on its plates and planks where
 * light reaches and there is room (not inside, not under), picked by area. What faces up gets heads, branching
 * and plate corals; what faces sideways fans, sponges, soft corals and crusts. menu: { up: { kind: weight },
 * side: { ... } }; `size` scales them (a young wreck's are small). Returns pseudo-cells, packed as garden.js
 * packs a pinnacle's crown, for outer-reef.js to draw.
 */
function* colonize(k, f, count, menu, size = 1) {
  const r = rng(f.id * 4049 + 3), P = k.position, S = k.surf, I = k.index, tris = k.ni / 3;
  // where it may grow, by area: steel or wood, lit, open to the water
  const acc = new Float32Array(tris);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  let total = 0;
  for (let t = 0; t < tris; t++) {
    if (t % 20000 === 19999) yield;
    const i = I[t * 3], stuff = S[i * 4 + 2];
    if (S[i * 4] > 0.5 && S[i * 4 + 1] > 0.85 && stuff > 0.9 && stuff < 2.9) {
      const j = I[t * 3 + 1] * 3, l = I[t * 3 + 2] * 3, o = i * 3;
      const ux = P[j] - P[o], uy = P[j + 1] - P[o + 1], uz = P[j + 2] - P[o + 2], vx = P[l] - P[o], vy = P[l + 1] - P[o + 1], vz = P[l + 2] - P[o + 2];
      total += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    acc[t] = total;
  }
  yield;
  const cells = new Map();
  const pick = (w) => { let s = 0; for (const k in w) s += w[k]; let x = r() * s; for (const k in w) if ((x -= w[k]) <= 0) return k; return Object.keys(w)[0]; };
  for (let i = 0; i < count && total > 0; i++) {
    if (i % 20 === 19) yield;
    // the triangle under a point picked by area
    const want = r() * total;
    let lo = 0, hi = tris - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (acc[m] < want) lo = m + 1; else hi = m; }
    const t = lo * 3;
    a.fromArray(P, I[t] * 3); b.fromArray(P, I[t + 1] * 3); c.fromArray(P, I[t + 2] * 3);
    // which way it faces: the vertices' own normal (faced outward), not the winding
    n.fromArray(k.normal, I[t] * 3);
    const facing = n.y > 0.5 ? 'up' : n.y > -0.25 ? 'side' : null;
    if (!facing) continue;
    const u = r(), v = r() * (1 - u);
    const p = a.multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v);
    const kind = pick(menu[facing]), K = KINDS[kind];
    const scale = r.range(0.4, 0.85) * size * (K.reach > 0.8 ? 0.6 : 1);
    _up.copy(UP).lerp(n, Math.max(K.tilt, facing === 'side' ? 0.55 : 0)).normalize();
    _q.setFromUnitVectors(UP, _up).multiply(_yaw.setFromAxisAngle(UP, r() * Math.PI * 2));
    _m.compose(_p.copy(p).addScaledVector(n, -0.04 * scale), _q, _s.set(scale, scale * r.range(0.85, 1.15), scale));
    const ci = Math.floor(p.x / CELL), cj = Math.floor(p.z / CELL), key = `${ci},${cj}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { ci, cj, lo: Infinity, hi: -Infinity, items: {} }));
    const pal = palettes[kind];
    _c.copy(pal[Math.floor(r() * pal.length)]).offsetHSL(r.range(-0.018, 0.018), r.range(-0.08, 0.05), r.range(-0.05, 0.03));
    (cell.items[kind] ??= []).push(..._m.elements, _c.r, _c.g, _c.b, r() * Math.PI * 2, p.x, p.y + K.reach * scale * 0.35, p.z, K.reach * scale);
    cell.lo = Math.min(cell.lo, p.y - 0.5); cell.hi = Math.max(cell.hi, p.y + K.reach * scale);
  }
  return [...cells.values()].map((c) => ({ ci: c.ci, cj: c.cj, lo: c.lo, hi: c.hi, barren: false, kinds: Object.fromEntries(Object.entries(c.items).map(([k, v]) => [k, new Float32Array(v)])) }));
}

/**
 * What has grown on a wreck too deep for coral, as shapes standing off it: pale crusts and sponges, anemones,
 * and on steel rusticles hanging from every overhang. `count` tries, on faces picked at random.
 */
function* encrust(k, f, count) {
  const r = rng(f.id * 59 + 17);
  const P = k.position, I = k.index, tris = k.ni / 3;
  const n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const pale = ['#cfc9b8', '#bdb49e', '#d6cdbb', '#aea48f'].map(rgb), rust = rgb('#7a4426');
  k.as('stone');
  count = Math.round(count * Math.min(1, f.age ?? 1));
  for (let t = 0; t < count; t++) {
    if (t % 30 === 29) yield;
    const i = r.int(0, tris - 1) * 3;
    a.fromArray(P, I[i] * 3); b.fromArray(P, I[i + 1] * 3); c.fromArray(P, I[i + 2] * 3);
    n.fromArray(k.normal, I[i] * 3);
    const u = r(), v = r() * (1 - u);
    const p = a.clone().multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v);
    if (n.y < 0.3) {
      // under an overhang on steel: a rusticle; on the sides, a flat crust now and then
      if (n.y < -0.3 && r() < 0.6) {
        k.set(rust, 0.2, 1).as('steel', { plain: true });
        const len = r.range(0.3, 1.4);
        k.tube([[p.x, p.y, p.z], [p.x + r.range(-0.05, 0.05), p.y - len * 0.6, p.z], [p.x, p.y - len, p.z]], (q) => 0.09 * (1 - q * 0.8), 5, { cap: true });
        k.as('stone');
      } else if (n.y > -0.3 && r() < 0.4) {
        k.set(r.pick(pale), 0.3, 1);
        const s = r.range(0.12, 0.35);
        k.rock(p.x + n.x * 0.02, p.y + n.y * 0.02, p.z + n.z * 0.02, s, s * 0.4, s, t, { detail: 0, rough: 0.3, solid: false });
      }
      continue;
    }
    const pick = r();
    if (pick < 0.5) {
      k.set(r.pick(pale), 0.3, 1);
      const s = r.range(0.08, 0.28);
      k.rock(p.x, p.y + s * 0.15, p.z, s, s * r.range(0.35, 0.7), s * r.range(0.7, 1), t, { detail: s > 0.2 ? 1 : 0, rough: 0.4, solid: false });
    } else if (pick < 0.8) {
      // glass sponges and stalked sponges, pale
      const col = r.pick(pale);
      for (let j = 0, m = r.int(1, 3); j < m; j++) {
        const x = p.x + r.range(-0.15, 0.15), z = p.z + r.range(-0.15, 0.15), h = r.range(0.15, 0.45);
        k.set(col, 0.2, 1);
        k.tube([[x, p.y - 0.05, z], [x + r.range(-0.05, 0.05), p.y + h, z + r.range(-0.05, 0.05)]], (q) => 0.04 + q * 0.03, 6, { cap: true });
      }
    } else {
      // a pale anemone on a stalk
      k.set(r.pick(pale), 0.1, 1);
      k.tube([[p.x, p.y, p.z], [p.x, p.y + 0.25, p.z]], 0.06, 6);
      k.rock(p.x, p.y + 0.3, p.z, 0.14, 0.08, 0.14, t, { detail: 0, rough: 0.5, solid: false });
    }
  }
}

/** The wreckage strewn round a ship on the floor: plates, beams, crates, drums, a length of chain. */
function* debris(k, f, L, B, count, r) {
  const ca = Math.cos(f.yaw), sa = -Math.sin(f.yaw);
  const steel = [rgb('#4b3d33'), rgb('#5a4a3e'), rgb('#3f3a36')];
  for (let i = 0; i < count; i++) {
    if (i % 12 === 11) yield;
    // mostly along the hull, thinning outward, more off one side (the way she settled)
    const along = r.range(-0.7, 0.7) * L, out = (r() < 0.7 ? 1 : -1) * (B * 0.7 + Math.pow(r(), 1.1) * B * 3);
    const x = f.x + ca * along - sa * out, z = f.z + sa * along + ca * out, y = floorAt(x, z);
    const pick = r(), yaw = r() * Math.PI * 2;
    k.set(r.pick(steel), 0.8, 1).as('steel', { plain: true, keep: 0.1 });
    if (pick < 0.4) { k.as('steel', { keep: 0.15 }); k.box(x, y + 0.05, z, r.range(1, 3.5), 0.06, r.range(0.8, 2.2), { yaw, pitch: r.range(-0.25, 0.25), roll: r.range(-0.2, 0.2) }); }
    else if (pick < 0.6) k.box(x, y + 0.15, z, r.range(2, 5), 0.3, 0.3, { yaw, roll: r.range(-0.2, 0.2) });
    else if (pick < 0.72) { const s = r.range(0.6, 1.2); k.set(rgb('#6b5e4c')).as('wood'); k.box(x, y + s * 0.3, z, s, s * 0.7, s * 0.8, { yaw, roll: r.range(-0.3, 0.3) }); }
    else if (pick < 0.94) { const h = 0.9; k.tube([[x, y + 0.3, z], [x + Math.cos(yaw) * h, y + 0.3, z + Math.sin(yaw) * h]], 0.3, 10, { cap: true }); }
    else {
      // chain, in a loose heap of links
      const pts = [];
      for (let j = 0; j < 14; j++) { const px = x + Math.cos(yaw + j * 0.5) * j * 0.35, pz = z + Math.sin(yaw + j * 0.5) * j * 0.35; pts.push([px, floorAt(px, pz) + 0.08, pz]); }
      k.tube(pts, 0.08, 5);
    }
  }
}

// ---------------------------------------------------------------- the launch

/**
 * A small motor launch, carvel planked and painted, gone down by the stern a short swim from home: half buried
 * and lying over on her side, her wheelhouse's roof fallen in, young corals and sponges on her.
 */
function* launch(f) {
  const r = rng(f.id * 131 + 7), k = new Kit();
  // (paint long faded and chalky, flaking off the planks: antifouling below, a stripe at the sheer)
  const white = rgb('#bdb7a7'), stripe = rgb('#34405a'), bottom = rgb('#7a4434');
  const paint = (u, v) => (v < 0.3 ? bottom : v > 0.82 && v < 0.92 ? stripe : white);
  const L = 7.6, B = 2.5, D = 1.35;
  k.set(white, 1, 1);
  const s = yield* hull(k, { L, B, D, sheer: 0.18, kind: 'wood', rake: 0.6, plank: 0.045, rot: 0.06, holes: [[1, 0.62, 0.45, 0.07, 0.22]], paint,
    keep: (u, v) => (v < 0.3 ? 0.45 : 0.6), deck: rgb('#c0baa9'), deckPaint: 0.5,
    // a short foredeck, with its hatch; the rest of her open, the wheelhouse over the forward part
    deckKeep: (x, w) => x > 1.95 && !(x > 2.5 && x < 3.1 && Math.abs(w) < 0.3) }, f.id);
  const at = (x) => (x + s.half) / L;
  // the frames inside the planking, the stem up from the keel, the sternpost, the rubbing strake along the sheer
  yield* ribs(k, s, -3.4, 3.3, 0.42, f.id + 3, rgb('#8a7c66'), { inset: 0.05, radius: 0.035, broken: 0.12, sides: 5 });
  k.set(rgb('#8a7c66'), 0.9, 1).as('wood', { plain: true });
  const stem = []; for (let v = 0; v <= 1.0001; v += 0.125) stem.push([s.X(1, v) + 0.03, v * s.deckY(1) + 0.02, 0]);
  k.tube(stem, 0.07, 6, { cap: true });
  k.box(s.X(0, 0.5) - 0.05, D * 0.5, 0, 0.12, D, 0.14, { pitch: 0.18 });
  for (const side of [-1, 1]) {
    const strake = []; for (let u = 0.02; u <= 0.98; u += 0.06) strake.push([s.X(u, 1), s.deckY(u) - 0.03, side * (s.hw(u, 1) + 0.035)]);
    k.set(stripe, 0.9, 1).as('wood', { plain: true, keep: 0.35 });
    k.tube(strake, 0.045, 6, { cap: true });
  }
  yield;
  // inside: the floorboards (some gone, some lifted), the risers and two thwarts across her
  k.set(rgb('#9c9080'), 0.8, 0.95).as('wood', { plain: true });
  for (let z = -0.55; z <= 0.56; z += 0.16) {
    if (r() < 0.25) continue;
    const lift = r() < 0.2 ? r.range(0.05, 0.25) : 0;
    k.box(-1.6 + r.range(-0.1, 0.1), 0.36 + lift, z, 3.4, 0.025, 0.14, { roll: lift * 1.5, yaw: r.range(-0.03, 0.03), solid: false });
  }
  for (const side of [-1, 1]) { const pts = []; for (let x = -3.3; x <= 1.9; x += 0.5) pts.push([x, 0.78, side * (s.hw(at(x), 0.58) - 0.06)]); k.tube(pts, 0.03, 4); }
  for (const x of [-2.6, -0.2]) { if (x === -0.2 && r() < 0.3) continue; k.box(x, 0.82, 0, 0.24, 0.035, 2 * s.hw(at(x), 0.6) - 0.08, { roll: r.range(-0.05, 0.05), solid: false }); }
  yield;
  // the engine on its beds: block, head, rocker cover, flywheel housing, exhaust, a gearbox, the shaft out aft
  k.set(rgb('#8a7c66'), 0.6, 0.9).as('wood', { plain: true });
  for (const z of [-0.24, 0.24]) k.box(-1.2, 0.32, z, 1.6, 0.14, 0.12, { solid: false });
  k.set(rgb('#4d5a50'), 0.5, 0.9).as('steel', { plain: true, keep: 0.4 });
  k.box(-1.05, 0.62, 0, 0.95, 0.46, 0.44);
  k.box(-1.05, 0.9, 0, 0.85, 0.1, 0.36, { solid: false });
  k.tube([[-1.45, 1.0, 0], [-0.65, 1.0, 0]], 0.1, 8, { cap: true });
  k.tube([[-1.62, 0.6, 0], [-1.5, 0.6, 0]], 0.3, 12, { cap: true });
  k.set(rgb('#5a4638'), 0.5, 0.9);
  k.tube([[-0.7, 0.8, 0.24], [-1.2, 0.8, 0.3], [-1.6, 0.85, 0.32], [-2.2, 0.6, 0.4], [-2.9, 0.45, 0.45]], 0.045, 6);
  k.set(rgb('#4d5a50'), 0.5, 0.9);
  k.box(-1.85, 0.52, 0, 0.4, 0.32, 0.3, { solid: false });
  k.tube([[-1.7, 0.6, 0.27], [-1.4, 0.6, 0.27]], 0.06, 6, { cap: true });
  k.set(rgb('#6e6152'), 0.7, 1).as('steel', { plain: true });
  k.tube([[-2.05, 0.5, 0], [-3.0, 0.22, 0], [-3.75, 0.02, 0]], 0.04, 6);
  // the screw, in bronze, and the rudder hung off the transom on its pintles
  k.set(rgb('#8a6a34'), 0.4, 1).as('brass', { plain: true });
  propeller(k, -3.82, 0.0, 0, 0.24, 3, r);
  for (const y of [0.15, 0.6]) k.tube([[s.X(0, 0) - 0.1, y, -0.05], [s.X(0, 0) - 0.1, y, 0.05]], 0.03, 6, { cap: true });
  k.set(bottom, 0.9, 1).as('wood', { keep: 0.3 });
  k.push(Kit.frame(s.X(0, 0) - 0.32, 0.38, 0, 0.35));
  k.box(-0.18, 0, 0, 0.42, 0.74, 0.045);
  k.pop();
  yield;
  // the wheelhouse over the forward end of the well: corner posts and rails, half-height side panels, a frame
  // for the windscreen with one pane left, the wheel on its stand; its roof come down, one edge still on a rail
  const wx0 = 0.35, wx1 = 1.9, top = D + 1.05, ww = (x) => s.hw(at(x), 1) * 0.88;
  k.set(white, 1, 1).as('wood', { plain: true, keep: 0.45 });
  const posts = [[wx0, -1], [wx0, 1], [wx1, -1], [wx1, 1]];
  for (const [x, side] of posts) {
    if (x === wx0 && side === 1) { k.box(x, D + 0.3, side * ww(x), 0.07, 0.6, 0.07, { solid: false }); continue; }
    k.box(x, (D + top) / 2, side * ww(x), 0.07, top - D, 0.07, { roll: side * 0.03, solid: false });
  }
  k.box((wx0 + wx1) / 2, top, -ww(wx1), wx1 - wx0, 0.07, 0.08, { solid: false });
  k.box(wx1, top, 0, 0.08, 0.07, 2 * ww(wx1), { solid: false });
  // the windscreen: mullions and sills, a pane in one of them, cracked across
  for (const z of [-0.33, 0.33]) k.box(wx1 + 0.02, (D + 0.5 + top) / 2, z * ww(wx1) * 2.2, 0.05, top - D - 0.5, 0.05, { solid: false });
  k.box(wx1 + 0.02, D + 0.5, 0, 0.07, 0.06, 2 * ww(wx1), { solid: false });
  k.set(rgb('#2a3532'), 0.15, 1).as('glass');
  k.sheet((u, v) => [wx1 + 0.02, D + 0.53 + v * (top - D - 0.58), -ww(wx1) * 0.66 + u * ww(wx1) * 0.62], 4, 4, (i, j) => !(i + j > 5), null, null, { thick: 0.012 });
  // half-height side panels, planked and painted, one stove in
  k.set(white, 1, 1).as('wood', { keep: 0.5 });
  for (const side of [-1, 1]) {
    k.sheet((u, v) => { const x = wx0 + (wx1 - wx0) * u; return [x, D + v * 0.5, side * ww(x)]; }, 6, 3,
      (i, j) => !(side > 0 && i >= 2 && i <= 3 && j >= 1), null, (u, v) => [u * (wx1 - wx0), v * 0.66], { thick: -side * 0.03, tear: -side * 0.03, flip: side < 0 });
  }
  // the wheel on its stand
  k.set(rgb('#8a7c66'), 0.7, 1).as('wood', { plain: true });
  k.box(wx1 - 0.3, D * 0.75, -0.35, 0.3, D * 0.7, 0.36, { solid: false });
  k.set(rgb('#8a6a34'), 0.4, 1).as('brass', { plain: true });
  const hub = [wx1 - 0.5, D + 0.32, -0.35];
  k.tube([[hub[0] + 0.15, hub[1], hub[2]], [hub[0] - 0.04, hub[1], hub[2]]], 0.04, 8, { cap: true });
  k.set(rgb('#7b6a52'), 0.5, 1).as('wood', { plain: true });
  const ring = []; for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI * 2; ring.push([hub[0] - 0.02, hub[1] + Math.cos(a) * 0.26, hub[2] + Math.sin(a) * 0.26]); }
  k.tube(ring, 0.022, 5);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.3; k.tube([[hub[0] - 0.02, hub[1], hub[2]], [hub[0] - 0.02, hub[1] + Math.cos(a) * 0.34, hub[2] + Math.sin(a) * 0.34]], 0.016, 4); }
  // the roof: hinged down from the port rail, its far edge on the floor of the well, sagged and broken through
  k.set(white, 1, 1).as('wood', { keep: 0.45 });
  const roof = (u, v) => {
    const x = wx0 - 0.15 + (wx1 - wx0 + 0.3) * u;
    // from the rail at the top (v = 0) down to the floor (v = 1), bowed in the middle
    const z = -ww(x) - 0.05 + v * (2 * ww(x) * 0.8), y = top - v * (top - 0.55) + Math.sin(v * Math.PI) * 0.12 - Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.1;
    return [x, y, z];
  };
  k.sheet(roof, 8, 6, (i, j) => !(j >= 3 && i >= 5) && fbm2(i * 0.7 + f.id, j * 0.7) < 0.32, null, (u, v) => [u * 1.9, v * 1.6], { thick: 0.04, tear: 0.04 });
  k.panel(roof(0, 0), roof(1, 0), roof(0, 1), roof(1, 1), 0.2);
  // its beams, two still across, one down
  k.set(white, 0.9, 1).as('wood', { plain: true, keep: 0.3 });
  k.box(wx0 + 0.5, top - 0.03, 0, 0.06, 0.07, 2 * ww(wx0 + 0.5), { roll: 0.04, solid: false });
  k.box(wx0 + 1.1, 0.75, 0.15, 0.06, 0.07, 1.6, { roll: 0.5, yaw: 0.2, solid: false });
  yield;
  // the foredeck: the hatch's coaming, a samson post and a bronze cleat, a short grab rail
  k.set(rgb('#a69d8b'), 1, 1).as('wood', { plain: true, keep: 0.3 });
  const fy = (x) => s.deckY(at(x));
  for (const z of [-0.33, 0.33]) k.box(2.8, fy(2.8) + 0.05, z, 0.7, 0.12, 0.05, { solid: false });
  for (const x of [2.47, 3.13]) k.box(x, fy(x) + 0.05, 0, 0.05, 0.12, 0.7, { solid: false });
  k.box(3.45, fy(3.45) + 0.18, 0, 0.12, 0.36, 0.12, { solid: false });
  k.set(rgb('#8a6a34'), 0.4, 1).as('brass', { plain: true });
  k.box(3.45, fy(3.45) + 0.3, 0, 0.04, 0.04, 0.3, { solid: false });
  for (const side of [-1, 1]) {
    const pts = []; for (let x = 2.1; x < 3.6; x += 0.5) pts.push([x, fy(x), side * s.hw(at(x), 1) * 0.86]);
    rails(k, pts.map(([x, y, z]) => [x, y - 0.6, z]), r, rgb('#8a6a34'), 'brass');
  }
  yield;
  // half buried, lying over on her side
  yield* seat(k, f.x, f.z, f.yaw, { roll: f.roll, length: L, sink: 0.3 });
  yield;
  // young colonies on her, what faces up and her sides
  k.cells = yield* colonize(k, f, 170, {
    up: { digitate: 2.4, cauliflower: 2, brain: 0.8, boulder: 0.8, leather: 1, tubes: 0.8, crust: 2.2, table: 0.25, staghorn: 0.5 },
    side: { fan: 1.2, tubes: 1.2, crust: 2.5, leather: 0.6, cauliflower: 0.5 },
  }, 0.75 + 0.4 * Math.min(1, f.age ?? 1));
  // what she shed round her: her anchor and some chain, a lifebuoy, a fuel can, loose boards
  const field = new Kit();
  yield* strewn(field, f, L, B, r);
  return [k, field];
}

/** The small things round a small boat on the sand. */
function* strewn(k, f, L, B, r) {
  const ca = Math.cos(f.yaw), sa = -Math.sin(f.yaw);
  const spot = (along, out) => { const x = f.x + ca * along - sa * out, z = f.z + sa * along + ca * out; return [x, floorAt(x, z), z]; };
  // the anchor, off her bow, a stock across its shank and two arms with flukes, its chain run back to her
  const [ax, ay, az] = spot(L * 0.75, B * 0.6);
  k.set(rgb('#4a3f37'), 0.8, 1).as('steel', { plain: true });
  k.push(Kit.frame(ax, ay + 0.06, az, r() * 6.3, 0, 1.35));
  k.tube([[0, 0, 0], [0.9, 0, 0]], 0.035, 6, { cap: true });
  k.tube([[0.85, 0, -0.35], [0.85, 0, 0.35]], 0.025, 6, { cap: true });
  for (const s of [-1, 1]) {
    k.tube([[0, 0, 0], [-0.02, 0, s * 0.18], [0.12, 0, s * 0.34]], 0.03, 6, { cap: true });
    k.box(0.16, 0, s * 0.32, 0.18, 0.025, 0.12, { yaw: s * 0.5, solid: false });
  }
  k.pop();
  const chain = []; for (let t = 0; t <= 1; t += 0.05) { const p = spot(L * (0.75 - t * 0.3), B * (0.6 - t * 0.5) + Math.sin(t * 9) * 0.25); chain.push([p[0], p[1] + 0.04, p[2]]); }
  k.tube(chain, 0.035, 5);
  yield;
  // a lifebuoy, half sunk in the sand
  const [lx, ly, lz] = spot(-L * 0.3, -B * 1.3);
  k.set(rgb('#b8b0a0'), 0.9, 1).as('stone');
  const ring = []; for (let i = 0; i <= 16; i++) { const a = (i / 16) * Math.PI * 2; ring.push([lx + Math.cos(a) * 0.3, ly + 0.02 + Math.sin(a) * 0.04, lz + Math.sin(a) * 0.3]); }
  k.tube(ring, 0.075, 8);
  // a small oil drum on its side, loose boards
  const [cx, cy, cz] = spot(-L * 0.5, B * 0.9), a = r() * 6.3;
  k.set(rgb('#4f5a4c'), 0.8, 1).as('steel', { plain: true, keep: 0.35 });
  k.tube([[cx, cy + 0.16, cz], [cx + Math.cos(a) * 0.55, cy + 0.14, cz + Math.sin(a) * 0.55]], 0.2, 12, { cap: true });
  k.set(rgb('#9a8e7a'), 0.9, 1).as('wood', { plain: true });
  for (let i = 0; i < 5; i++) {
    const [x, y, z] = spot(r.range(-0.8, 0.8) * L, (r() < 0.6 ? 1 : -1) * r.range(0.8, 2.2) * B);
    k.box(x, y + 0.03, z, r.range(0.8, 2.2), 0.03, 0.14, { yaw: r() * 6.3, pitch: r.range(-0.08, 0.08), solid: false });
  }
}

// ---------------------------------------------------------------- the old wooden ship

function* sloop(f) {
  const r = rng(f.id * 977 + 3);
  const L = 30, B = 8.4, D = 4.8;
  // (old timber, long under water: grey-brown, pale and soft)
  const planks = [rgb('#7f7360'), rgb('#746855'), rgb('#887b66'), rgb('#6f6452')];
  const wale = rgb('#564b3d');
  const paint = (u, v) => (Math.abs(v - 0.64) < 0.035 || Math.abs(v - 0.8) < 0.03 ? wale : planks[Math.floor(v * 14 + Math.floor(u * 6) * 0.5) % planks.length]);
  const deck = rgb('#8c806b'), beam = rgb('#6c604f');
  const pieces = [];
  const menu = {
    up: { boulder: 1.4, brain: 1, digitate: 1.2, cauliflower: 1, leather: 1, tubes: 1, crust: 2, table: 0.4, fan: 0.3 },
    side: { fan: 1.6, tubes: 1.4, crust: 2.4, leather: 0.6 },
  };
  // the stern, where she struck: most of it holds together, the after cabin over it
  {
    const k = new Kit();
    k.set(planks[0], 1, 1);
    const s = yield* hull(k, { L, B, D, sheer: 0.9, kind: 'wood', u0: 0, u1: 0.46, rot: 0.3, windows: true, paint, deck, plank: 0.09,
      holes: [[-1, 0.3, 0.35, 0.08, 0.3], [1, 0.38, 0.55, 0.06, 0.2]], hatches: [[-4, -2, 0.25]],
      deckKeep: (x, w, i, j) => fbm2(i * 0.09, j * 0.75 + f.id) < 0.17 }, f.id);
    yield;
    yield* ribs(k, s, -14.2, -0.6, 0.62, f.id + 1, beam);
    // the raised deck aft: the sides carried on up past the main deck, their planking rotted through in runs,
    // and what is left of the deck over them sagging between its beams, a corner of it fallen in
    const q1 = 0.19, up = 1.7, seed = f.id * 3.1;
    k.as('wood');
    for (const side of [-1, 1]) {
      const wall = (u, v) => { const uu = u * q1; return [s.X(uu, 1), s.deckY(uu) + v * up, side * s.hw(uu, 1) * (1 - 0.05 * v)]; };
      k.sheet(wall, 12, 8, (i, j) => fbm2(i * 0.35 + side * 7 + seed, j * 0.55) < 0.3 - j * 0.04, (u, v) => planks[(Math.floor(v * 8) + side) & 3], (u, v) => [u * q1 * L, v * 8 * 0.22],
        { thick: -0.08, tear: -0.05, flip: side < 0 });
      k.panel(wall(0, 0), wall(1, 0), wall(0, 1), wall(1, 1), 0.3);
      yield;
    }
    yield;
    k.set(deck, 1, 1);
    const qd = (u, w) => { const uu = u * q1; return [s.X(uu, 1), s.deckY(uu) + up - 0.25 * Math.sin(u * Math.PI) * (1 - w * w) - (u > 0.7 && w > 0.3 ? (u - 0.7) * (w - 0.3) * 6 : 0), w * s.hw(uu, 1) * 0.93]; };
    // (planked fore and aft)
    k.sheet((u, v) => qd(u, v * 2 - 1), 12, 10, (i, j) => fbm2(i * 0.12 + seed, j * 0.8) < 0.22, null,
      (u, v) => [u * q1 * L, (v * 2 - 1) * s.hw(0.1, 1)], { thick: -0.07, tear: -0.05, flip: true });
    k.solidBox(s.X(q1 / 2, 1), s.deckY(0.08) + up - 0.1, 0, q1 * L, 0.3, s.hw(0.1, 1) * 1.8);
    // its beams, and the stanchions under them
    k.set(beam, 0.8, 0.9).as('wood', { plain: true });
    for (let u = 0.02; u < q1; u += 0.035) {
      const p = qd(u / q1, 0);
      k.box(p[0], p[1] - 0.15, 0, 0.2, 0.2, 2 * s.hw(u, 1) * 0.9, { solid: false, roll: r.range(-0.04, 0.04) });
      if (r() < 0.6) k.tube([[p[0], s.deckY(u), r.range(-1, 1)], [p[0], p[1] - 0.2, r.range(-1, 1)]], 0.09, 6);
    }
    // deck beams standing where the deck has gone
    for (let x = -9; x < -1; x += 1.3) k.box(x, s.deckY((x + 15) / 30) - 0.25, 0, 0.25, 0.25, 2 * s.hw((x + 15) / 30, 1) * 0.96, { solid: false });
    // the rudder hanging from the stern post
    k.set(planks[1], 1, 1).as('wood');
    k.box(-15.6, 2, 0, 1.1, 3.6, 0.24, { yaw: 0.4 });
    yield;
    pieces.push({ k, at: f.stern, roll: r.range(0.15, 0.3), length: 14, sink: 0.9, centre: -8 });
  }
  // the bow, broken off and rolled down the slope
  {
    const k = new Kit();
    k.set(planks[0], 1, 1);
    const s = yield* hull(k, { L, B, D, sheer: 0.9, kind: 'wood', rake: 1.6, u0: 0.58, u1: 1, rot: 0.45, paint, deck, plank: 0.09,
      holes: [[1, 0.72, 0.4, 0.07, 0.35], [-1, 0.8, 0.6, 0.05, 0.3]], deckKeep: (x, w, i, j) => fbm2(i * 0.09, j * 0.75 - f.id) < 0.1 }, f.id + 9);
    yield;
    yield* ribs(k, s, 2.8, 13, 0.62, f.id + 5, beam);
    // the bowsprit, broken
    k.set(rgb('#6a5e4c'), 1, 1).as('wood', { plain: true });
    k.tube([[14.5, D + 1.2, 0], [18.5, D + 2.6, 0.2]], (t) => 0.26 - t * 0.08, 8, { cap: true, solid: true });
    yield;
    pieces.push({ k, at: f.bow, roll: (r() < 0.5 ? 1 : -1) * r.range(0.9, 1.3), length: 13, sink: 1.1, centre: 9 });
  }
  // between them: the keel and frames sticking out of the sand, ballast stones, the mast come down
  {
    const k = new Kit();
    const ax = f.bow.x - f.stern.x, az = f.bow.z - f.stern.z, len = Math.hypot(ax, az), ux = ax / len, uz = az / len;
    const at = (t, side) => { const x = f.stern.x + ax * t - uz * side, z = f.stern.z + az * t + ux * side; return [x, floorAt(x, z), z]; };
    k.set(rgb('#655a4a'), 0.9, 1).as('wood', { plain: true });
    const keel = []; for (let t = 0.25; t <= 0.75; t += 0.05) { const p = at(t, Math.sin(t * 9) * 0.5); keel.push([p[0], p[1] + 0.05, p[2]]); }
    k.tube(keel, 0.22, 6);
    for (let t = 0.3; t < 0.7; t += 0.045) for (const side of [-1, 1]) {
      if (r() < 0.3) continue;
      const a = at(t, side * 0.4), b = at(t + r.range(-0.02, 0.02), side * r.range(2.2, 3.4));
      k.tube([[a[0], a[1] - 0.3, a[2]], [(a[0] + b[0]) / 2, Math.max(a[1], b[1]) + r.range(0.6, 1.4), (a[2] + b[2]) / 2], [b[0], b[1] + r.range(0.2, 1.2), b[2]]], 0.1, 5);
    }
    yield;
    k.set(rgb('#5e5a54'), 0.9, 1).as('stone');
    for (let i = 0; i < 40; i++) {
      const p = at(r.range(0.35, 0.6), r.range(-2.5, 2.5)), s = r.range(0.2, 0.45);
      k.rock(p[0], p[1], p[2], s * 1.3, s * 0.8, s, i, { detail: 0, solid: false });
      if (i % 10 === 9) yield;
    }
    // the mast, fallen down the slope beside the hull
    k.set(rgb('#6a5e4c'), 1, 1).as('wood', { plain: true });
    const m0 = at(0.2, 5.5), m1 = at(0.95, 7.5), mast = [];
    for (let t = 0; t <= 1; t += 0.1) { const x = m0[0] + (m1[0] - m0[0]) * t, z = m0[2] + (m1[2] - m0[2]) * t; mast.push([x, floorAt(x, z) + 0.2, z]); }
    k.tube(mast, (t) => 0.36 - t * 0.14, 10, { cap: true, solid: true });
    yield;
    pieces.push({ k, placed: true });
  }
  const cells = [];
  for (const p of pieces) {
    if (p.placed) continue;
    yield* seat(p.k, p.at.x, p.at.z, f.yaw, { roll: p.roll, length: p.length, sink: p.sink, centre: p.centre, settle: 0.86 });
    yield;
    cells.push(...(yield* colonize(p.k, f, 110, menu, 0.9)));
  }
  pieces[0].k.cells = cells;
  return pieces.map((p) => p.k);
}

// ---------------------------------------------------------------- steel ships

/**
 * A cargo steamer: hull, holds with their hatches, bulkheads and ladders, a deckhouse to swim through, a
 * funnel, masts and booms.
 */
function* steelShip(f, o) {
  const r = rng(f.id * 313 + 11), k = new Kit();
  const { L, B, D } = o;
  const top = rgb(o.hullTop), low = rgb(o.hullLow), band = rgb(o.band ?? '#262422');
  // topsides, a dark band at the waterline, antifouling below; the paint best kept on the band and below it
  const paint = (u, v) => (v < 0.4 ? low : v < 0.47 ? band : top);
  const keep = (u, v) => (v < 0.4 ? 0.45 : v < 0.47 ? 0.8 : 0.28);
  k.set(top, 1, 1);
  const s = yield* hull(k, { L, B, D, sheer: o.sheer, sag: o.sag, kind: 'steel', rake: o.rake, holes: o.holes, collapse: o.collapse, hatches: o.hatches.map(([a, b]) => [a, b, 0.62]), paint, keep, deck: rgb(o.deck) }, f.id);
  yield;
  // the frames inside the plating, seen through every hole and in the holds
  yield* ribs(k, s, -s.half + 3, s.half - 5, 0.9, f.id + 4, rgb('#4a3a30'), { inset: 0.3, radius: 0.12, broken: 0.08, stuff: 'steel', sides: 5 });
  yield;
  // where the deck fell in: its plates hang down into the hold, one end still caught
  if (o.collapse) {
    k.set(rgb(o.deck), 0.6, 0.85).as('steel', { keep: 0.1 });
    const [a, b] = o.collapse, cu = ((a + b) / 2 + s.half) / L, y = s.deckY(cu);
    for (let i = 0; i < 4; i++) {
      const x = a + (b - a) * (i + 0.5) / 4;
      k.box(x, y - 1.6 - r() * 1.2, r.range(-2.5, 2.5), (b - a) / 4 * 1.1, 0.06, r.range(2.5, 4), { pitch: r.range(-0.6, 0.6), roll: r.range(-0.9, 0.9) });
    }
  }
  // the deck's beams under it, across her at every third frame, cut short at the hatches
  k.set(rgb('#4f4239'), 0.25, 0.6).as('steel', { plain: true, keep: 0.2 });
  const h0 = o.bulkheads[0], h1 = o.bulkheads[o.bulkheads.length - 1];
  for (let x = h0 + 1.1; x < h1; x += 2.25) {
    const u = (x + s.half) / L, y = s.deckY(u) - 0.22, half = s.hw(u, 1) * 0.97;
    const hatch = o.hatches.find(([a, b]) => x > a - 0.3 && x < b + 0.3);
    if (!hatch) k.box(x, y, 0, 0.12, 0.3, 2 * half, { solid: false });
    else for (const side of [-1, 1]) { const inner = s.hw(u, 1) * 0.62; k.box(x, y, side * (half + inner) / 2, 0.12, 0.3, half - inner, { solid: false }); }
  }
  yield;
  // inside: bulkheads between the holds (one torn through), stiffened, a ladder up each
  for (const [n, x] of o.bulkheads.entries()) {
    const u = (x + s.half) / L, dy = s.deckY(u);
    k.set(rgb('#4f4239'), 0.25, 0.55).as('steel', { keep: 0.35 });
    k.sheet((w, v) => [x, v * dy, (w * 2 - 1) * s.hw(u, v) * 0.99], 8, 7,
      (i, j) => !(n === o.torn && Math.hypot((i - 3.5) / 2.2, (j - 2.5) / 2) < 1 + fbm2(i, j + f.id) * 0.8), null, (w, v) => [(w * 2 - 1) * s.hw(u, 0.5) + 20, v * dy], { thick: 0.03, tear: 0.2 });
    if (n !== o.torn) k.solidBox(x, dy * 0.5, 0, 0.3, dy * 0.95, 2 * s.hw(u, 0.5) * 0.92);
    else for (const side of [-1, 1]) k.solidBox(x, dy * 0.5, side * s.hw(u, 0.5) * 0.7, 0.3, dy * 0.95, s.hw(u, 0.5) * 0.55);
    k.as('steel', { plain: true, keep: 0.3 });
    for (let z = -s.hw(u, 0.5) + 0.7; z < s.hw(u, 0.5) - 0.5; z += 0.75) {
      if (n === o.torn && Math.abs(z) < 2.4) continue;
      k.box(x - 0.08, dy * 0.5 + 0.5, z, 0.12, dy - 1.6, 0.05, { solid: false });
    }
    ladder(k, x, 1.1, dy - 0.1, s.hw(u, 0.5) * 0.5 * (n % 2 ? 1 : -1), n === 0 ? 0.14 : -0.14);
    yield;
  }
  // the floor of the holds, silt drifted over it against the sides and bulkheads
  k.set(rgb('#4f4239'), 0.25, 0.55).as('steel', { keep: 0.15 });
  k.sheet((u, w) => { const x = h0 + (h1 - h0) * u, uu = (x + s.half) / L; return [x, 1.1, (w * 2 - 1) * s.hw(uu, 0.15) * 0.98]; }, Math.ceil((h1 - h0) / 2), 6, null, null, (u, w) => [h0 + (h1 - h0) * u, (w * 2 - 1) * B / 2], { flip: true });
  k.solidBox((h0 + h1) / 2, 0.6, 0, h1 - h0, 1.1, B * 0.7);
  k.set(rgb('#8f8877'), 1, 0.72).as('stone');
  for (let n = 0; n < o.bulkheads.length - 1; n++) {
    const a = o.bulkheads[n] + 0.2, b = o.bulkheads[n + 1] - 0.2;
    k.sheet((u, w) => {
      const x = a + (b - a) * u, uu = (x + s.half) / L, z = (w * 2 - 1) * s.hw(uu, 0.15) * 0.95;
      const wall = Math.max(smooth(0.3, 0, w), smooth(0.7, 1, w), smooth(0.12, 0, u) * 0.7, smooth(0.88, 1, u) * 0.7);
      return [x, 1.12 + wall * 0.7 + Math.max(0, fbm2(x * 0.3, z * 0.3 + n)) * 0.25, z];
    }, Math.max(4, Math.round((b - a) / 0.8)), 10, null, null, null, { flip: true });
    yield;
  }
  // pipes along the holds' sides, under the deck
  k.set(rgb('#5a4b40'), 0.3, 0.6).as('steel', { plain: true, keep: 0.2 });
  for (const side of [-1, 1]) {
    const pts = []; for (let x = h0 + 0.5; x < h1 - 0.4; x += 3.5) { const u = (x + s.half) / L; pts.push([x, s.deckY(u) - 0.9, side * (s.hw(u, 0.8) - 0.55)]); }
    pipe(k, pts, 0.08);
  }
  // hatch coamings, and the covers lying where they fell
  k.set(rgb(o.deck), 1, 1).as('steel', { keep: 0.2 });
  for (const [a, b] of o.hatches) {
    const u = ((a + b) / 2 + s.half) / L, y = s.deckY(u), w = s.hw(u, 1) * 0.62;
    for (const side of [-1, 1]) k.box((a + b) / 2, y + 0.45, side * w, b - a, 0.9, 0.2);
    for (const x of [a, b]) k.box(x, y + 0.45, 0, 0.2, 0.9, 2 * w);
    if (r() < 0.6) k.box(r.range(a, b), y + 1.1, r.range(-1, 1) * w, r.range(1.5, 2.6), 0.25, w * 0.9, { yaw: r.range(-0.6, 0.6), roll: r.range(-0.3, 0.3) });
  }
  yield;
  // what was left in the holds: crates, drums, a coil of wire, a beam come down from a hatch
  for (let i = 0; i < o.cargo; i++) {
    const [a, b] = o.hatches[r.int(0, o.hatches.length - 1)];
    const x = r.range(a + 1, b - 1), z = r.range(-2.5, 2.5), pick = i % 3;
    if (pick === 0) {
      k.set(rgb('#6b5e4c'), 0.4, 0.6).as('wood');
      const sx = r.range(1, 2.4), sy = r.range(0.8, 1.6);
      k.box(x, 1.1 + sy / 2 + (r() < 0.3 ? sy : 0), z, sx, sy, r.range(1, 2.2), { yaw: r.range(-0.3, 0.3) });
    } else if (pick === 1) {
      k.set(rgb('#4d4038'), 0.4, 0.6).as('steel', { plain: true, keep: 0.3 });
      for (let d = 0; d < 6; d++) {
        const dx = x + (d % 3) * 0.62, dz = z + Math.floor(d / 3) * 0.62;
        if (r() < 0.25) k.tube([[dx, 1.45, dz - 0.45], [dx, 1.45, dz + 0.45]], 0.3, 10, { cap: true });
        else k.tube([[dx, 1.12, dz], [dx, 2.02, dz]], 0.3, 10, { cap: true });
      }
    } else {
      k.set(rgb('#3f3631'), 0.4, 0.6).as('steel', { plain: true });
      const coil = []; for (let t = 0; t <= 4 * Math.PI * 2; t += 0.45) coil.push([x + Math.cos(t) * 0.55, 1.2 + t * 0.012, z + Math.sin(t) * 0.55]);
      k.tube(coil, 0.05, 4);
      k.box(x + 1.2, 1.5, z - 1, 4, 0.3, 0.25, { yaw: r.range(-0.6, 0.6), pitch: 0.18, solid: false });
    }
    if (i % 2) yield;
  }
  yield;
  // the forecastle
  const fx = o.forecastle, fu = (fx + s.half) / L, fy = s.deckY(fu);
  k.set(rgb(o.deck), 1, 1).as('steel', { keep: 0.15 });
  k.sheet((u, w) => { const x = fx + (s.half - fx) * u * 0.97, uu = (x + s.half) / L; return [x, s.deckY(uu) + 2.3, (w * 2 - 1) * s.hw(uu, 1) * 0.995]; }, 10, 6, null, null, (u, w) => [fx + (s.half - fx) * u, (w * 2 - 1) * B / 2], { thick: -0.04, flip: true });
  k.box(fx, fy + 1.15, 0, 0.25, 2.3, 2 * s.hw(fu, 1) * 0.98);
  k.box(fx + 0.1, fy + 0.95, s.hw(fu, 1) * 0.35, 0.3, 1.9, 1.2, { solid: false });
  for (const side of [-1, 1]) {
    const pts = []; for (let x = fx; x < s.half - 1; x += 1.6) { const u = (x + s.half) / L; pts.push([x, s.deckY(u) + 2.3, side * s.hw(u, 1) * 0.98]); }
    k.set(top, 1, 1).as('steel', { keep: 0.3 });
    k.sheet((u, v) => { const x = fx + (s.half - fx - 0.2) * u, uu = (x + s.half) / L; return [x, s.deckY(uu) + v * 2.3, side * s.hw(uu, 1) * 0.995]; }, 10, 3, null, null,
      (u, v) => [fx + (s.half - fx) * u, D + v * 2.3], { thick: -0.04, flip: side < 0 });
    rails(k, pts, r, rgb('#5d5650'));
  }
  // a windlass and bollards up there
  k.set(rgb('#3f3a36'), 1, 1).as('steel', { plain: true, keep: 0.2 });
  k.box(fx + 4, fy + 2.8, 0, 1.2, 0.8, 2.6);
  for (const side of [-1, 1]) k.tube([[fx + 4, fy + 2.8, side * 1.6], [fx + 4, fy + 2.8, side * 2.1]], 0.35, 10, { cap: true });
  // rails along the main deck
  for (const side of [-1, 1]) {
    const pts = []; for (let x = o.house[1]; x < fx; x += 1.6) { const u = (x + s.half) / L; pts.push([x, s.deckY(u), side * s.hw(u, 1) * 0.98]); }
    rails(k, pts, r, rgb('#5d5650'));
  }
  yield;
  // the deckhouse, its funnel and the masts
  const [hx0, hx1] = o.house, hu = ((hx0 + hx1) / 2 + s.half) / L;
  const roof = yield* house(k, { x0: hx0, x1: hx1, w: s.hw(hu, 1) * o.houseWidth, y: s.deckY(hu), paint: rgb(o.housePaint), roof: rgb('#6b5f52'), ruin: o.ruin ?? 0.3, levels: o.levels }, r);
  yield;
  if (!o.funnelDown) {
    k.set(rgb(o.funnel), 1, 1).as('steel', { keep: 0.3 });
    k.push(new THREE.Matrix4().makeTranslation(o.funnelAt, roof, 0).multiply(new THREE.Matrix4().makeScale(1.35, 1, 1)));
    k.tube([[0, -0.2, 0], [-0.3, o.funnelH * 0.5, 0], [-0.6, o.funnelH, 0]], 1.15, 16, { solid: true });
    k.pop();
  }
  for (const m of o.masts) mast(k, m.x, s.deckY((m.x + s.half) / L), m.h, r, rgb('#4e4741'), m);
  // the rudder, and the screw in bronze
  k.set(rgb('#5a4536'), 1, 1).as('steel', { plain: true, keep: 0.4 });
  k.box(-s.half - 0.6, D * 0.32, 0, 2.2, D * 0.55, 0.35);
  k.tube([[-s.half + 2, 1.3, 0], [-s.half - 0.2, 1.3, 0]], 0.3, 10, { cap: true });
  k.set(rgb('#7c6232'), 0.6, 1).as('brass', { plain: true });
  propeller(k, -s.half + 0.4, 1.3, 0, 1.25, 4, r);
  yield;
  const pieces = [k];
  yield* seat(k, f.x, f.z, f.yaw, { roll: f.roll, length: L, sink: o.sink });
  yield;
  if (o.corals) k.cells = yield* colonize(k, f, o.corals, {
    up: { tubes: 1.6, crust: 2.2, boulder: 0.8, leather: 0.8, fan: 0.6, brain: 0.3 },
    side: { fan: 2, tubes: 1.6, crust: 2.2, leather: 0.5 },
  }, 0.8);
  if (o.growth) yield* encrust(k, f, o.growth);
  const field = new Kit();
  yield* debris(field, f, L, B, o.debris, r);
  pieces.push(field);
  if (o.funnelDown) {
    // the funnel came down when she hit the bottom, and lies beside her
    const fk = new Kit();
    fk.set(rgb(o.funnel), 0.9, 1).as('steel', { keep: 0.3 });
    fk.push(new THREE.Matrix4().makeScale(1.3, 1, 1));
    fk.tube([[0, 0, 0], [0, o.funnelH * 0.5, 0.2], [0, o.funnelH, 0]], 1.05, 16, { solid: true });
    fk.pop();
    const side = f.roll > 0 ? -1 : 1, ca = Math.cos(f.yaw), sa = -Math.sin(f.yaw);
    const x = f.x + ca * 4 - sa * side * (B * 0.5 + 4), z = f.z + sa * 4 + ca * side * (B * 0.5 + 4);
    yield* seat(fk, x, z, f.yaw + 1.2, { roll: 0, pitch: -Math.PI / 2 + 0.05, length: o.funnelH, sink: 0.5 });
    pieces.push(fk);
  }
  return pieces;
}

function* freighter(f) {
  return yield* steelShip(f, {
    L: 78, B: 12.4, D: 7.2, sheer: 0.8, sag: 0.35, rake: 3.2, sink: 0.9, collapse: [6.4, 9.6], corals: 260, debris: 70,
    hullTop: '#56595a', hullLow: '#7a4434', deck: '#5b4d43', housePaint: '#a39d8f', funnel: '#2f2d2c',
    holes: [[1, 0.78, 0.3, 0.05, 0.28], [-1, 0.43, 0.55, 0.03, 0.2], [-1, 0.6, 0.25, 0.025, 0.15]],
    hatches: [[-12, -5], [-1, 6], [10, 17], [20.5, 26]], bulkheads: [-14, -3, 8, 18.5, 28], torn: 2, cargo: 9,
    forecastle: 29, house: [-31, -15.5], houseWidth: 0.86, funnelAt: -26, funnelH: 5.5,
    levels: [{ h: 2.7, doors: [[0, 0.5], [1, 0.5], [2, 0.5]] }, { h: 2.6, inset: 1, doors: [[2, 0.3]] }, { h: 2.5, inset: 2, insetAft: 5, insetSide: 0.8, glass: true, wings: true }],
    masts: [{ x: -3, h: 13 }, { x: 18.5, h: 12, fallen: true }],
  });
}

function* steamer(f) {
  return yield* steelShip(f, {
    L: 60, B: 9.2, D: 6.4, sheer: 1.1, sag: 0.6, rake: 0.6, sink: 1.4, collapse: [-8, -6.5], growth: 500, debris: 45,
    hullTop: '#4c4744', hullLow: '#5e463a', deck: '#504840', housePaint: '#8b8476', funnel: '#55473a', funnelDown: true,
    holes: [[1, 0.52, 0.35, 0.05, 0.5], [-1, 0.5, 0.3, 0.04, 0.4], [1, 0.82, 0.6, 0.03, 0.2]],
    hatches: [[-20, -15], [-12, -8], [9, 13], [16, 21]], bulkheads: [-22, -6.5, 7, 23], torn: 1, cargo: 5,
    forecastle: 24, house: [-5.5, 6], houseWidth: 0.8, funnelAt: 0, funnelH: 7.5,
    levels: [{ h: 2.6, doors: [[0, 0.3], [1, 0.7], [3, 0.5]] }, { h: 2.4, inset: 1.5, insetSide: 0.6, glass: true }],
    masts: [{ x: -13.5, h: 5, boom: false }, { x: 14.5, h: 15, lean: -0.12 }],
  });
}

/** The builders by wreck type: each a generator yielding between parts, returning the finished Kits. */
export const WRECKS = { launch, sloop, freighter, steamer };
