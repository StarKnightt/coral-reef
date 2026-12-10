// The sea cliffs of a high island as rock rather than ground: a sheet of its own over every steep face along the
// coast, pushed out from the ground's face (isle-shape.js, whose mesh has its spokes 2.65 m apart and could carry
// none of this) into the shapes of bedded lava and ash. Lava beds stand out and split into columns; the ash
// between them weathers back under their lips, so each lava bed is a ledge on top and an overhang below;
// buttresses and gullies run the height of the face; here and there a fault shifts the beds up or down. At the
// foot the sheet comes up out of the sand; at the top it rounds over the brink and tucks under the ground.
//
// It is built in pieces some 23 m along the coast, each at two levels: fine (36 cm between points) near, a
// quarter of that further out. Pieces are made a couple of milliseconds a frame as you come near, nearest first;
// until a piece is ready the ground's own face (shaded as rock) stands in for it. The occlusion of the hollows
// and of the undersides of the lips is worked out from the shape and kept per vertex; the shading is cliffs.js.
import * as THREE from 'three/webgpu';
import { noise3 } from '../core/noise.js';
import { spoke, seaCliff, heightAt, coastline } from './isle-shape.js';
import { bedWarp, bedAt, hashf, faceMaterial } from './cliffs.js';
import { TIER } from '../core/config.js';

const ALONG = 0.27; // metres between spokes along the coast (fine)
const ROW = 0.27; // between rows (fine), in σ = y + LEAN k: height up the face, distance across its shelves
const LEAN = 0.35;
const SPOKES = 80; // spokes a piece
const COARSE = 4; // the far level takes every fourth spoke and row
const MARGIN = COARSE; // spokes past each end, for normals and occlusion that match across the seams
const S0 = -3; // σ of row 0
const FINE = 240; // metres: fine nearer than this
const FAR = 2600; // and nothing past this
const BUDGET = 2; // milliseconds of building a frame

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** A smooth max(a, b): the face never sinks back into the ground's own face. */
const smax = (a, b, k = 0.12) => 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + k * k));

/**
 * One spoke's face: walking in from the top of the sand to where the ground stops rising steeply. Returns its
 * outline in (k = metres in from the sand, y) and σ, and where the foot, the brink and the buried ends lie in σ.
 */
function profileOf(a, isle) {
  const line = spoke(a, isle), { edge, w } = line;
  const H = (k) => line.height(edge - w - k);
  let foot = -1, top = -1, prev = H(-1);
  for (let k = -0.5; k <= 30; k += 0.5) {
    const y = H(k);
    if (y - prev > 0.5) { if (foot < 0) foot = k - 0.5; top = k; }
    else if (top >= 0 && k - top > 2) break;
    prev = y;
  }
  if (foot < 0) { foot = 0; top = 2; }
  const ks = [], ys = [];
  ks.push(foot - 0.8); ys.push(H(foot - 0.8) - 0.6); // under the sand
  for (let k = foot; k <= top + 1e-6; k += 0.25) { ks.push(k); ys.push(H(k)); }
  ks.push(top + 0.6); ys.push(H(top + 0.6) + 0.04); // over the brink
  ks.push(top + 1.6); ys.push(H(top + 1.6) - 0.45); // and under the ground
  const n = ks.length, ss = new Float32Array(n);
  for (let i = 0; i < n; i++) ss[i] = Math.max(i ? ss[i - 1] + 1e-3 : -1e9, ys[i] + LEAN * ks[i]);
  const hf = H(top) - H(foot);
  // outward: square to the coastline, a few metres either way
  const d = 3 / Math.max(50, edge);
  const e0 = coastline(a - d, isle), e1 = coastline(a + d, isle);
  const tx = Math.cos(a + d) * e1 - Math.cos(a - d) * e0, tz = Math.sin(a + d) * e1 - Math.sin(a - d) * e0;
  const tl = Math.hypot(tx, tz) || 1;
  let ox = tz / tl, oz = -tx / tl;
  if (ox * Math.cos(a) + oz * Math.sin(a) < 0) { ox = -ox; oz = -oz; }
  return {
    ca: Math.cos(a), sa: Math.sin(a), edge, w, ox, oz, ks, ys, ss, n,
    sS: ss[0], sF: ss[1], sT: ss[n - 3], sE: ss[n - 1], yTop: H(top),
    // how much of a cliff this is: none where the face is low or the coast is not cliff
    L: smooth(3.5, 8, hf) * smooth(0.08, 0.25, seaCliff(a, isle)),
  };
}

/** Where a fault shifts the beds, and by how much, along the coast: every 12 to 30 m, up to a metre and a half. */
const fault = (u) => (hashf(Math.floor(u / 19 + 0.6 * noise3(u / 40, 0.5, 2.2))) - 0.5) * 3;

/**
 * The face broken into blocks along its joints: cells about a metre across (along the face and up it), each
 * standing out or back a little and tilted its own way, so the face is flat facets with steps between them.
 */
function facets(u, y, size, seed) {
  const cu = u / size, cy = y / (size * 0.8);
  const iu = Math.floor(cu), iy = Math.floor(cy);
  let best = 1e9, out = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const h = hashf((iu + i) * 73.1 + (iy + j) * 19.7 + seed);
      const pu = iu + i + 0.15 + 0.7 * h, py = iy + j + 0.15 + 0.7 * hashf(h * 91.3 + 7);
      const d = (cu - pu) * (cu - pu) + (cy - py) * (cy - py);
      if (d < best) {
        best = d;
        const h2 = hashf(h * 37.7 + 3), h3 = hashf(h * 53.9 + 5);
        out = (h - 0.5) * 0.2 + ((cu - pu) * (h2 - 0.5) + (cy - py) * (h3 - 0.5)) * size * 0.22;
      }
    }
  }
  return out;
}

/** A point of the face: position into P[o..o+2], the rock's bed into out (tone, hard), and the push out from the ground. */
const bed = { tone: 0, hard: 0 };
function facePoint(prof, sig, u, isle, P, o) {
  const { ks, ys, ss, n } = prof;
  let k, y;
  if (sig <= ss[0]) { k = ks[0]; y = ys[0]; }
  else if (sig >= ss[n - 1]) { k = ks[n - 1]; y = ys[n - 1]; }
  else {
    let i = 1;
    while (ss[i] < sig) i++;
    const t = (sig - ss[i - 1]) / (ss[i] - ss[i - 1]);
    k = ks[i - 1] + (ks[i] - ks[i - 1]) * t; y = ys[i - 1] + (ys[i] - ys[i - 1]) * t;
  }
  const s = Math.min(Math.max(sig, ss[0]), ss[n - 1]);
  const r = prof.edge - prof.w - k;
  const x = isle.x + prof.ca * r, z = isle.z + prof.sa * r;
  // buttresses and gullies the height of the face (cliffs.js heaps its talus under the same gullies)
  const g = noise3(u / 26, y / 70, 1.7) * 0.9 + noise3(u / 9, y / 28, 4.1) * 0.4;
  const gully = 1 - smooth(0, 0.09, Math.abs(noise3(u / 23 + 7.3, 0.4 + y / 110, 9.1)));
  const big = 2.6 * (smooth(-0.35, 0.45, g) - 0.35) - 1.6 * gully;
  // the beds: a lava flow stands out, split into columns, its rubbly top worn back; ash weathers back, most
  // of all under the lip of the flow over it
  const yb = y + bedWarp(x, z) + fault(u);
  const B = bedAt(yb), idx = B.idx, f = B.f, hard = B.hard === 1, h2 = hashf(idx * 5 + 1.7);
  let b;
  if (hard) {
    const thick = B.thick;
    b = 0.3 + 0.6 * h2 - 0.3 * smooth(1 - 0.5 / thick, 1, f) - 0.12 * smooth(0.25 / thick, 0, f);
    // columns about a metre across, wider in a thicker flow
    const w = 0.8 + thick * 0.12;
    const cu = u / w + 0.5 * noise3(u / 3.1, idx * 0.71, 5.5), ci = Math.floor(cu), fr = cu - ci;
    b += (hashf(ci * 31 + idx * 57) - 0.5) * 0.45 - 0.14 * smooth(0.14, 0, Math.min(fr, 1 - fr) * w);
    b += 0.6 * facets(u, y, 1.1, idx * 3.3);
  } else {
    const above = bedAt(yb + (1 - f) * B.thick + 0.05).hard === 1;
    b = -0.15 - 0.2 * h2 - (above ? 0.5 * smooth(0.25, 0.95, f) : 0);
    b += facets(u, y, 0.8, idx * 3.3);
  }
  bedAt(yb); // (the bed again, for the caller)
  const fine = 0.2 * noise3(x / 1.7, y / 1.7, z / 1.7) + 0.08 * noise3(x / 0.7 + 3, y / 0.7, z / 0.7);
  const eIn = smooth(prof.sS, prof.sF, s), eFoot = smooth(prof.sF - 0.5, prof.sF + 5, s), eTop = 1 - smooth(prof.sT, prof.sE, s);
  // (it may sink a little behind the ground's face: island.js lets that face down out of the way)
  const inner = smax(0.35 * (0.4 + 0.6 * eIn) + eFoot * (big + b) + fine, -0.25);
  const L = prof.L * eTop;
  const D = -0.45 + L * (0.45 + inner);
  P[o] = x + prof.ox * D; P[o + 1] = y; P[o + 2] = z + prof.oz * D;
  bed.tone = B.tone; bed.hard = hard ? 1 + Math.min(0.99, f) : Math.min(0.99, f);
  return D;
}

/**
 * The sea-cliff faces of one high island. Returns { group, update(camera), plantsIn(x0, z0, x1, z1, ledges, vines) }:
 * plantsIn adds x, y, z for every point on the faces flat enough for a plant to hold on, and x, y, z, yaw, length
 * for where creeper can hang over the brink (building the pieces there now if it has to).
 */
export function createCliffFace(isle) {
  const group = new THREE.Group();
  group.name = `cliff-face-${isle.id}`;
  const material = faceMaterial();
  const total = Math.round((Math.PI * 2 * isle.r) / ALONG / SPOKES) * SPOKES;
  const da = (Math.PI * 2) / total;
  const shadows = TIER.landShadow > 0;
  const pieces = [];
  for (let p = 0; p < total / SPOKES; p++) {
    let cliff = 0;
    for (let s = 0; s <= 8; s++) cliff = Math.max(cliff, seaCliff((p * SPOKES + (s * SPOKES) / 8) * da, isle));
    if (cliff < 0.1) continue;
    const mid = (p + 0.5) * SPOKES * da, edge = coastline(mid, isle);
    pieces.push({
      i0: p * SPOKES,
      profiles: new Array(SPOKES + 2 * MARGIN + 1),
      centre: new THREE.Vector3(isle.x + Math.cos(mid) * (edge - 12), isle.cliff * 0.5, isle.z + Math.sin(mid) * (edge - 12)),
      radius: (SPOKES * ALONG) / 2 + isle.cliff + 10,
      coarse: null, fine: null, ledges: null, near: false,
    });
  }

  const profile = (piece, s) => (piece.profiles[s] ??= profileOf((piece.i0 + s - MARGIN) * da, isle));
  /** The rows a piece needs, as a multiple of COARSE either way. */
  const rows = (piece) => {
    let lo = Infinity, hi = -Infinity;
    for (let s = 0; s < piece.profiles.length; s += COARSE) {
      const p = profile(piece, s);
      lo = Math.min(lo, p.sS); hi = Math.max(hi, p.sE);
    }
    // (with a metre to spare: the spokes between those looked at may start a little lower or end higher)
    return [Math.floor((lo - 1 - S0) / ROW / COARSE) * COARSE, Math.ceil((hi + 1 - S0) / ROW / COARSE) * COARSE];
  };

  /** Builds one level of a piece, a spoke at a time (a generator: the caller decides when to stop for the frame). */
  function* build(piece, step) {
    const [j0, j1] = piece.rows ??= rows(piece);
    const ns = (SPOKES + 2 * MARGIN) / step + 1, nr = (j1 - j0) / step + 1;
    const P = new Float32Array(ns * nr * 3), D = new Float32Array(ns * nr), T = new Float32Array(ns * nr * 2), drop = new Float32Array(ns * nr);
    for (let si = 0; si < ns; si++) {
      const s = si * step, prof = profile(piece, s), u = (piece.i0 + s - MARGIN) * da * isle.r;
      for (let ri = 0; ri < nr; ri++) {
        const v = si * nr + ri, sig = S0 + (j0 + ri * step) * ROW;
        D[v] = facePoint(prof, sig, u, isle, P, v * 3);
        T[v * 2] = bed.tone; T[v * 2 + 1] = bed.hard;
        drop[v] = prof.yTop - P[v * 3 + 1];
      }
      yield;
    }
    return finish(piece, step, P, D, T, drop, ns, nr);
  }

  /** Normals, occlusion and the mesh, from a level's points (margins included). */
  function finish(piece, step, P, D, T, drop, ns, nr) {
    const m = MARGIN / step, out = ns - 2 * m;
    const at = (si, ri) => (si * nr + ri) * 3;
    const position = new Float32Array(out * nr * 3), normal = new Float32Array(out * nr * 3);
    const rock = new Float32Array(out * nr * 4), along = new Float32Array(out * nr);
    const h = new Float32Array(ns * nr);
    // how far out each point stands, along its spoke's outward line
    for (let si = 0; si < ns; si++) {
      const prof = profile(piece, si * step);
      for (let ri = 0; ri < nr; ri++) { const o = at(si, ri); h[si * nr + ri] = (P[o] - isle.x) * prof.ox + (P[o + 2] - isle.z) * prof.oz; }
    }
    const ledges = [];
    for (let si = m; si < ns - m; si++) {
      const prof = profile(piece, si * step);
      for (let ri = 0; ri < nr; ri++) {
        const v = si * nr + ri, o = at(si, ri), w = ((si - m) * nr + ri);
        // normal from the neighbours either side and above and below (a collapsed row looks further)
        const a0 = at(si - 1, ri), a1 = at(si + 1, ri);
        let b0 = at(si, Math.max(0, ri - 1)), b1 = at(si, Math.min(nr - 1, ri + 1));
        for (let k = 2; k < 6 && Math.abs(P[b1 + 1] - P[b0 + 1]) + Math.abs(P[b1] - P[b0]) + Math.abs(P[b1 + 2] - P[b0 + 2]) < 1e-3; k++) {
          b0 = at(si, Math.max(0, ri - k)); b1 = at(si, Math.min(nr - 1, ri + k));
        }
        const tx = P[a1] - P[a0], ty = P[a1 + 1] - P[a0 + 1], tz = P[a1 + 2] - P[a0 + 2];
        const ux = P[b1] - P[b0], uy = P[b1 + 1] - P[b0 + 1], uz = P[b1 + 2] - P[b0 + 2];
        let nx = ty * uz - tz * uy, ny = tz * ux - tx * uz, nz = tx * uy - ty * ux;
        let nl = Math.hypot(nx, ny, nz);
        // (round the coast and up the face crossed gives the inward side: turned about)
        if (nl < 1e-6) { nx = -prof.ox; ny = -0.3; nz = -prof.oz; nl = Math.hypot(nx, ny, nz); }
        nx /= -nl; ny /= -nl; nz /= -nl;
        // occlusion: rock above standing further out (a lip), and hollows across and up the face
        const hv = h[v];
        let over = 0;
        for (let k = 1; k <= 6 / step && ri + k < nr; k++) over = Math.max(over, h[v + k] - hv - 0.1 * k * step * ROW);
        let across = 0, cnt = 0;
        for (const k of [-3, -2, -1, 1, 2, 3]) { const sj = si + Math.round(k / step); if (sj >= 0 && sj < ns && sj !== si) { across += h[sj * nr + ri]; cnt++; } }
        const cavA = cnt ? across / cnt - hv : 0;
        const up = h[Math.min(nr - 1, ri + Math.max(1, 2 / step)) + si * nr], down = h[Math.max(0, ri - Math.max(1, 2 / step)) + si * nr];
        const cavV = (up + down) / 2 - hv;
        const ao = Math.min(1, Math.max(0.15, 1 - 0.75 * smooth(0, 0.9, over) - 0.8 * smooth(0, 0.5, cavA) - 0.5 * smooth(0, 0.4, cavV)));
        position[w * 3] = P[o]; position[w * 3 + 1] = P[o + 1]; position[w * 3 + 2] = P[o + 2];
        normal[w * 3] = nx; normal[w * 3 + 1] = ny; normal[w * 3 + 2] = nz;
        rock[w * 4] = T[v * 2]; rock[w * 4 + 1] = T[v * 2 + 1]; rock[w * 4 + 2] = ao; rock[w * 4 + 3] = drop[v];
        along[w] = (piece.i0 + si * step - MARGIN) * da * isle.r;
        // somewhere a plant could hold on: flat, open to the sky, up off the beach and out on the face
        if (step === 1 && ny > 0.72 && ao > 0.55 && P[o + 1] > 2.5 && D[v] > 0.2 && drop[v] > 0.5) ledges.push(P[o], P[o + 1], P[o + 2]);
      }
    }
    // creeper over the brink, every metre or so, where the face below falls away fast enough for it to hang
    // clear (ground-plants.js hangingVine leans out 0.28 of the way down at its full 3 m; shorter, more)
    const vines = [];
    if (step === 1) {
      for (let si = m; si < ns - m; si += 3) {
        const prof = profile(piece, si * step);
        if (prof.L < 0.5) continue;
        let top = -1;
        for (let ri = nr - 1; ri >= 0; ri--) if (S0 + (piece.rows[0] + ri) * ROW <= prof.sT) { top = ri; break; }
        if (top < 4) continue;
        const o = at(si, top), h0 = h[si * nr + top];
        let len = 0;
        for (let ri = top - 1; ri >= 0; ri--) {
          const down = P[o + 1] - P[at(si, ri) + 1];
          if (down > 3.6) break;
          // (the least it leans, at its full length: a shorter one hangs further out)
          if (h[si * nr + ri] - h0 > 0.23 * down + 0.02) break;
          len = down;
        }
        if (len > 0.9) vines.push(P[o] + prof.ox * 0.05, P[o + 1], P[o + 2] + prof.oz * 0.05, Math.atan2(prof.oz, prof.ox), Math.min(3.6, len));
      }
    }
    const index = [];
    for (let si = 0; si < out - 1; si++) {
      for (let ri = 0; ri < nr - 1; ri++) {
        const a = si * nr + ri, b = a + nr;
        // rows squeezed together under the sand or the ground draw nothing
        const same = (p, q) => Math.abs(position[p * 3] - position[q * 3]) + Math.abs(position[p * 3 + 1] - position[q * 3 + 1]) + Math.abs(position[p * 3 + 2] - position[q * 3 + 2]) < 1e-4;
        if (same(a, a + 1) && same(b, b + 1)) continue;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    g.setAttribute('aRock', new THREE.BufferAttribute(rock, 4));
    g.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
    g.setIndex(position.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.name = step === 1 ? 'cliff-face-fine' : 'cliff-face';
    mesh.matrixAutoUpdate = false;
    // (only the near, fine faces cast: their ledges and buttresses shade the face under them; a far coarse
    // face's shadow is lost in the shadow map's texels and would only cost its draw)
    mesh.receiveShadow = shadows;
    mesh.castShadow = shadows && step === 1;
    mesh.visible = false;
    group.add(mesh);
    if (step === 1) { piece.ledges = Float32Array.from(ledges); piece.vines = Float32Array.from(vines); }
    else {
      piece.centre.copy(g.boundingSphere.center); piece.radius = g.boundingSphere.radius;
      g.computeBoundingBox();
      piece.box = g.boundingBox.clone().expandByScalar(0.6);
    }
    return mesh;
  }

  /** Runs a build to the end now (for a planting that cannot wait). */
  const finishNow = (piece, step) => {
    const mine = task && taskPiece === piece && taskStep === step;
    const it = mine ? task : build(piece, step);
    let r;
    do r = it.next(); while (!r.done);
    if (mine) task = null;
    if (step === 1) piece.fine = r.value; else piece.coarse = r.value;
  };
  const now = (piece) => { if (!piece.fine) finishNow(piece, 1); };

  let task = null, taskPiece = null, taskStep = 0;
  const cam = new THREE.Vector3();
  return {
    group,
    /** For tools: the pieces, with their meshes as far as they are built. */
    pieces,
    update(camera) {
      cam.copy(camera.position);
      // which level each piece shows, and the nearest one still wanting a level built
      let want = null, wantStep = 0, best = Infinity;
      for (const piece of pieces) {
        const d = cam.distanceTo(piece.centre) - piece.radius;
        const fine = d < FINE * (TIER.plantRange ?? 1) ** 0.5;
        if (piece.fine && !fine && d > FINE * 2.5) {
          // long left behind: let the fine level go (it is built again if you come back)
          group.remove(piece.fine);
          piece.fine.geometry.dispose();
          piece.fine = null;
        }
        if (piece.fine) piece.fine.visible = fine;
        if (piece.coarse) piece.coarse.visible = d < FAR && !(fine && piece.fine);
        if (fine && !piece.fine && d - 200 < best) { best = d - 200; want = piece; wantStep = 1; }
        else if (d < FAR && !piece.coarse && d * 0.5 < best) { best = d * 0.5; want = piece; wantStep = COARSE; }
      }
      // a couple of milliseconds of building
      const t0 = performance.now();
      while (performance.now() - t0 < BUDGET) {
        if (!task) {
          if (!want) break;
          task = build(want, wantStep); taskPiece = want; taskStep = wantStep; want = null;
        }
        const r = task.next();
        if (r.done) {
          if (taskStep === 1) taskPiece.fine = r.value; else taskPiece.coarse = r.value;
          task = null;
        }
      }
    },
    plantsIn(x0, z0, x1, z1, out, vineOut) {
      for (const piece of pieces) {
        const c = piece.centre, rad = piece.radius;
        if (c.x + rad < x0 || c.x - rad > x1 || c.z + rad < z0 || c.z - rad > z1) continue;
        // the far level first (it is quick), to know where the piece really lies
        if (!piece.box) finishNow(piece, COARSE);
        const b = piece.box;
        if (b.max.x < x0 || b.min.x > x1 || b.max.z < z0 || b.min.z > z1) continue;
        if (!piece.fine) {
          now(piece);
        }
        const L = piece.ledges;
        for (let i = 0; i < L.length; i += 3) if (L[i] >= x0 && L[i] < x1 && L[i + 2] >= z0 && L[i + 2] < z1) out.push(L[i], L[i + 1], L[i + 2]);
        const H = piece.vines;
        for (let i = 0; i < H.length; i += 5) if (H[i] >= x0 && H[i] < x1 && H[i + 2] >= z0 && H[i + 2] < z1) vineOut.push(H[i], H[i + 1], H[i + 2], H[i + 3], H[i + 4]);
      }
      return out;
    },
  };
}
