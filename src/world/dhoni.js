// The dhoni: a lagoon boat of planked hull, its tall stem curving up off the bow, a square stern, an awning on
// posts. Lofted from stations (keel, sheer and beam along its length), skinned inside and out, with ribs,
// floorboards, side benches, an engine box, fenders on lines over the side, an anchor and its coil on the
// foredeck. Its own frame: bow along +x, the waterline at y = 0 (play/boat.js floats it there).
import * as THREE from 'three/webgpu';
import { rng, smooth } from '../core/noise.js';
import { BuiltBuilder, KIND, builtMaterial } from './built-kit.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const STERN = -3.3, BOW = 3.2;

// the lines, t = 0 at the transom .. 1 at the stem
const beam = (t) => Math.max(0.03, t < 0.42 ? 0.82 + 0.18 * Math.sin((t / 0.42) * Math.PI / 2) : Math.pow(Math.max(0, Math.cos((Math.min(1, (t - 0.42) / 0.58) * Math.PI) / 2)), 0.8));
const sheer = (t) => (t > 0.45 ? 0.7 + 0.5 * Math.pow((t - 0.45) / 0.55, 2.4) : 0.7 + 0.17 * Math.pow((0.45 - t) / 0.45, 2));
const keel = (t) => -0.5 + 0.15 * smooth(0.3, 0, t) + 0.46 * Math.pow(smooth(0.62, 1, t), 1.5);
/** A point on the hull: f from -1 (sheer, port) through 0 (keel) to 1 (sheer, starboard); `skin` moves it in. */
function hullPoint(t, f, skin = 0) {
  const a = Math.abs(f);
  const B = beam(t) - skin, K = keel(t) + skin * 1.2, S = sheer(t);
  return V(STERN + t * (BOW - STERN), K + (S - K) * Math.pow(a, 1.35), Math.sign(f) * Math.max(0, B) * (1 - Math.pow(1 - a, 1.8)));
}
const tAt = (x) => (x - STERN) / (BOW - STERN);
/** How far out the inside of the hull is at height y, at x. */
function halfWidthAt(x, y) {
  const t = tAt(x), K = keel(t) + 0.05, S = sheer(t);
  const a = Math.pow(Math.min(1, Math.max(0, (y - K) / (S - K))), 1 / 1.35);
  return Math.max(0, beam(t) - 0.04) * (1 - Math.pow(1 - a, 1.8));
}

/** Smooth vertex normals for the triangles added to a builder since index `from`. */
function smoothNormals(B, from) {
  const p = B.position, n = B.normal;
  const touched = new Set();
  const a = V(), b = V(), c = V(), e1 = V(), e2 = V(), f = V();
  for (let k = from; k < B.index.length; k += 3) {
    const [i, j, l] = [B.index[k], B.index[k + 1], B.index[k + 2]];
    for (const v of [i, j, l]) if (!touched.has(v)) { touched.add(v); n[v * 3] = n[v * 3 + 1] = n[v * 3 + 2] = 0; }
    a.fromArray(p, i * 3); b.fromArray(p, j * 3); c.fromArray(p, l * 3);
    f.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
    for (const v of [i, j, l]) { n[v * 3] += f.x; n[v * 3 + 1] += f.y; n[v * 3 + 2] += f.z; }
  }
  for (const v of touched) { f.fromArray(n, v * 3).normalize(); n[v * 3] = f.x; n[v * 3 + 1] = f.y; n[v * 3 + 2] = f.z; }
}

/** The hull as a grid over (t, f), outside or in. */
function skin(B, { rows, cols, inside }) {
  const base = B.count, from = B.index.length;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    for (let j = 0; j <= cols * 2; j++) {
      const f = j / cols - 1;
      const p = hullPoint(t, f, inside ? 0.04 : 0);
      B.vert(p, UP, p.x, f * 1.6, V(1, 0, 0), KIND.HULL, { tone: inside ? 1 : 0, seed: Math.abs(f), ao: inside ? 0.75 : 1 });
    }
  }
  const w = cols * 2 + 1;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols * 2; j++) {
    const q = base + i * w + j;
    if (inside) B.index.push(q, q + 1, q + w, q + 1, q + w + 1, q + w);
    else B.index.push(q, q + w, q + 1, q + 1, q + w, q + w + 1);
  }
  smoothNormals(B, from);
}

/** The transom: the flat stern, outside and in. */
function transom(B, cols) {
  for (const inside of [false, true]) {
    const ring = [];
    for (let j = 0; j <= cols * 2; j++) ring.push(hullPoint(0, j / cols - 1, inside ? 0.04 : 0).add(V(inside ? 0.04 : 0, 0, 0)));
    const c = ring.reduce((s, p) => s.add(p), V()).multiplyScalar(1 / ring.length);
    const n = V(inside ? 1 : -1, 0, 0);
    const o = { tone: inside ? 1 : 0, seed: 0.5, ao: inside ? 0.75 : 1 };
    const mid = B.vert(c, n, c.z, c.y, V(0, 0, 1), KIND.HULL, o);
    const ids = ring.map((p) => B.vert(p, n, p.z, p.y, V(0, 0, 1), KIND.HULL, { ...o, seed: Math.min(1, (p.y + 0.5) / 1.3) }));
    for (let j = 0; j < ids.length - 1; j++) {
      if (inside) B.index.push(mid, ids[j + 1], ids[j]);
      else B.index.push(mid, ids[j], ids[j + 1]);
    }
    // the top of the transom, closing the gap between its two faces
    if (!inside) B.beam(V(STERN + 0.02, sheer(0) + 0.025, -beam(0)), V(STERN + 0.02, sheer(0) + 0.025, beam(0)), 0.08, 0.05, KIND.TIMBER, { seed: 0.3 });
  }
}

function build(fine) {
  const r = rng(905);
  const B = new BuiltBuilder();
  const rows = fine ? 30 : 10, cols = fine ? 9 : 4;
  skin(B, { rows, cols, inside: false });
  transom(B, cols);
  // the stem: up off the forefoot, forward, then curling back at the head
  const stem = [V(3.0, -0.14, 0), V(3.19, 0.3, 0), V(3.23, 0.9, 0), V(3.29, 1.4, 0), V(3.36, 1.85, 0), V(3.29, 2.2, 0), V(3.09, 2.36, 0), V(2.93, 2.3, 0)];
  // (a broad plank on edge, deep fore and aft and narrow across, as a stem is, not a pole)
  const curve = new THREE.CatmullRomCurve3(stem);
  const sp = curve.getPoints(fine ? 20 : 7);
  for (let i = 0; i < sp.length - 1; i++) {
    const k = i / (sp.length - 1);
    B.beam(sp[i], sp[i + 1].clone().addScaledVector(sp[i + 1].clone().sub(sp[i]).normalize(), 0.02), 0.1 - 0.035 * k, 0.24 - 0.13 * k, KIND.TIMBER, { up: V(0, 0, 1), seed: 0.2 + k, tone: 0.3 });
  }
  // the keel along the bottom
  const keelPts = [];
  for (let i = 0; i <= (fine ? 12 : 4); i++) keelPts.push(hullPoint(i / (fine ? 12 : 4) * 0.97, 0).add(V(0, -0.03, 0)));
  B.tube(keelPts, 0.05, KIND.DARK, { sides: 4, seed: 0.7 });
  // rubbing strake and gunwale cap along each sheer
  for (const side of [-1, 1]) {
    const pts = [], cap = [];
    for (let i = 0; i <= (fine ? 20 : 6); i++) {
      const t = i / (fine ? 20 : 6) * 0.985;
      pts.push(hullPoint(t, side * 0.93).add(V(0, 0, side * 0.03)));
      cap.push(hullPoint(t, side).add(V(0, 0.02, -side * 0.02)));
    }
    B.tube(pts, 0.035, KIND.TIMBER, { sides: fine ? 5 : 3, seed: 0.4 });
    B.tube(cap, 0.045, KIND.TIMBER, { sides: fine ? 5 : 3, seed: 0.6 });
  }

  // the awning: posts, beams, an arched roof of canvas over battens
  const roofY = (z) => 2.27 + 0.1 * Math.cos((z / 1.08) * Math.PI / 2);
  const postsX = [-2.6, -1.0, 0.6];
  for (const x of postsX) for (const s of [-1, 1]) {
    const z = s * (halfWidthAt(x, 0.6) - 0.08);
    B.pole(V(x, 0.12, z), V(x, roofY(z) - 0.04, z), 0.045, 0.04, KIND.TIMBER, { sides: fine ? 6 : 4, seed: r(), cap: false });
    if (fine) B.beam(V(x, roofY(0) - 0.1, -1.05), V(x, roofY(0) - 0.1, 1.05), 0.07, 0.08, KIND.TIMBER, { seed: r(), ao: 0.6 });
  }
  {
    const x0 = -2.95, x1 = 0.95, n = fine ? 10 : 3;
    const fromIdx = B.index.length;
    const top = B.count;
    for (let j = 0; j <= n; j++) {
      const z = -1.08 + (2.16 * j) / n;
      for (const x of [x0, x1]) B.vert(V(x, roofY(z), z), UP, x, z, V(1, 0, 0), KIND.CANVAS, { seed: 0.3, ao: 1 });
    }
    for (let j = 0; j < n; j++) { const q = top + j * 2; B.index.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
    // underneath, in shade
    const under = B.count;
    for (let j = 0; j <= n; j++) {
      const z = -1.08 + (2.16 * j) / n;
      for (const x of [x0, x1]) B.vert(V(x, roofY(z) - 0.02, z), V(0, -1, 0), x, z, V(1, 0, 0), KIND.CANVAS, { seed: 0.3, ao: 0.45 });
    }
    for (let j = 0; j < n; j++) { const q = under + j * 2; B.index.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    smoothNormals(B, fromIdx);
    for (const s of [-1, 1]) B.beam(V(x0, roofY(s * 1.08) - 0.03, s * 1.08), V(x1, roofY(s * 1.08) - 0.03, s * 1.08), 0.04, 0.1, KIND.TIMBER, { seed: r() });
    for (const x of [x0, x1]) {
      const pts = [];
      for (let j = 0; j <= 8; j++) { const z = -1.08 + (2.16 * j) / 8; pts.push(V(x, roofY(z) - 0.02, z)); }
      B.tube(pts, 0.03, KIND.TIMBER, { sides: 4, seed: r() });
    }
  }
  if (!fine) return B;

  skin(B, { rows, cols, inside: true });
  // ribs inside, from the floor to the sheer
  for (let x = -2.9; x < 2.4; x += 0.45) {
    const t = tAt(x);
    for (const s of [-1, 1]) {
      const pts = [];
      for (let k = 0; k <= 6; k++) pts.push(hullPoint(t, s * (0.45 + (0.55 * k) / 6), 0.06));
      B.tube(pts, 0.028, KIND.TIMBER, { sides: 4, seed: r(), ao: 0.7 });
    }
  }
  // floorboards, close-laid across the boat
  for (let x = -3.1; x < 2.3; x += 0.155) {
    const w = halfWidthAt(x + 0.07, 0.14) - 0.02;
    if (w < 0.2) continue;
    B.beam(V(x + 0.075, 0.12, -w), V(x + 0.075, 0.12, w), 0.15, 0.03, KIND.WEATHERED, { up: UP, seed: r(), tone: r.range(-0.6, 0.4), ao: 0.8 });
  }
  // benches along both sides under the awning
  for (const s of [-1, 1]) {
    const z = s * (halfWidthAt(-1, 0.45) - 0.2);
    B.beam(V(-2.75, 0.45, z), V(0.75, 0.45, z), 0.34, 0.04, KIND.TIMBER, { up: UP, seed: r() });
    for (const x of [-2.5, -1.4, -0.3, 0.6]) B.box(V(x, 0.29, z), V(0, 0.15, 0), V(0.03, 0, 0), V(0, 0, 0.12), KIND.TIMBER, { seed: r(), ao: 0.6 });
  }
  // the engine box aft, its exhaust up through the awning
  B.box(V(-2.4, 0.38, 0), V(0.42, 0, 0), V(0, 0.25, 0), V(0, 0, 0.36), KIND.PAINT, { seed: r() });
  B.pole(V(-2.62, 0.6, 0.25), V(-2.62, 2.62, 0.25), 0.045, 0.045, KIND.METAL, { sides: 7, seed: r() });
  // a wheel on a post at the stern
  B.pole(V(-3.0, 0.14, 0), V(-3.0, 1.05, 0), 0.05, 0.045, KIND.TIMBER, { sides: 6, seed: r() });
  {
    const ring = [];
    for (let i = 0; i <= 16; i++) { const a = (i / 16) * Math.PI * 2; ring.push(V(-2.93, 1.1 + Math.cos(a) * 0.26, Math.sin(a) * 0.26)); }
    B.tube(ring, 0.022, KIND.TIMBER, { sides: 5, seed: r() });
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; B.pole(V(-2.93, 1.1, 0), V(-2.93, 1.1 + Math.cos(a) * 0.3, Math.sin(a) * 0.3), 0.014, 0.012, KIND.TIMBER, { sides: 4, seed: r() }); }
  }
  // the foredeck, and on it the anchor and its line in a coil
  for (let x = 1.6; x < 2.95; x += 0.14) {
    const y = sheer(tAt(x)) - 0.05;
    const w = Math.max(0.05, beam(tAt(x)) * 0.97 - 0.03);
    B.beam(V(x, y, -w), V(x, y, w), 0.13, 0.035, KIND.WEATHERED, { up: UP, seed: r(), tone: r.range(-0.2, 0.6) });
  }
  {
    const ya = sheer(tAt(2.45)) - 0.015, yc = sheer(tAt(1.95)) - 0.015;
    B.beam(V(2.2, ya + 0.03, -0.12), V(2.75, ya + 0.04, -0.12), 0.035, 0.035, KIND.METAL, { seed: r() });
    const arms = [];
    for (let i = 0; i <= 8; i++) { const a = -0.9 + (1.8 * i) / 8; arms.push(V(2.2 + (1 - Math.cos(a)) * 0.2, ya + 0.03, -0.12 + Math.sin(a) * 0.22)); }
    B.tube(arms, 0.025, KIND.METAL, { sides: 5, seed: r() });
    const coil = [];
    for (let i = 0; i <= 90; i++) { const a = i * 0.32, rr = 0.06 + (i % 30) * 0.0055; coil.push(V(1.95 + Math.cos(a) * rr, yc + 0.02 + Math.floor(i / 30) * 0.03, 0.17 + Math.sin(a) * rr)); }
    B.tube(coil, 0.016, KIND.ROPE, { sides: 4, seed: r() });
  }
  // fenders hung over the side on short lines
  for (const s of [-1, 1]) for (const x of [-1.9, -0.5, 0.9]) {
    const t = tAt(x), top = hullPoint(t, s).add(V(0, 0.03, 0));
    // resting against the topsides, which fall in below the sheer
    const hang = V(x, 0.42, s * (halfWidthAt(x, 0.42) + 0.04 + 0.08));
    B.tube([top.clone().add(V(0, 0, -s * 0.05)), top.clone().add(V(0, 0.04, s * 0.06)), hang.clone().add(V(0, 0.2, 0))], 0.01, KIND.ROPE, { sides: 4, seed: r() });
    B.pole(hang.clone().add(V(0, -0.2, 0)), hang.clone().add(V(0, 0.2, 0)), 0.085, 0.085, KIND.ROPE, { sides: 8, rings: 2, wobble: 0.02, seed: r() });
  }
  return B;
}

/**
 * The boat: a group play/boat.js moves, holding a near and a far version; lod(camera) picks between them.
 */
export function createDhoni() {
  const group = new THREE.Group();
  group.name = 'dhoni';
  const material = builtMaterial({ local: true });
  const near = new THREE.Mesh(build(true).build(), material);
  const far = new THREE.Mesh(build(false).build(), material);
  near.name = 'dhoni-near';
  far.name = 'dhoni-far';
  far.visible = false;
  group.add(near, far);
  const at = V();
  let isNear = true;
  group.userData.lod = (camera) => {
    const d = camera.position.distanceTo(group.getWorldPosition(at));
    isNear = d < (isNear ? 66 : 60);
    near.visible = isNear;
    far.visible = !isNear;
  };
  return group;
}
