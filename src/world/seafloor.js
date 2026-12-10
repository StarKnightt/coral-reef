// The open sea floor, drawn round wherever you are: square tiles in a quadtree, a metre apart under you and
// coarser with distance (8 m at the edge of what the water lets you see). The home reef's floor (terrain.js)
// and the islands' ground (island.js) are their own meshes; this one leaves out whatever they already draw and
// sits a hair behind them in depth where the two overlap, so the shallows are theirs and everything from about
// twenty metres down, the walls, the deeps and the platform between the islands, is this. Tiles are built a
// slice at a time within a few milliseconds a frame, nearest and coarsest first, and forgotten when far.
import * as THREE from 'three/webgpu';
import { warm } from '../core/warm.js';
import { Fn, attribute, positionWorld, normalWorldGeometry } from 'three/tsl';
import { floorAt, islandAt, ISLANDS } from './archipelago.js';
import { HOME_FLOOR } from './terrain.js';
import { detailTexture, toViewNormal } from '../render/surface-detail.js';
import { rockinessAt, deepFloorColor, deepFloorNormal } from './seafloor-material.js';

/** Quads along a tile's side, at every level. */
const N = 32;
/** Level 0 tiles are 32 m (a metre a quad); each level up doubles. */
const TOP = 3;
const sizeOf = (level) => N * (1 << level);
/** Work on tiles per frame, at most (ms). */
const BUDGET = 1.4;
/** Tiles kept built beyond the ones in use, before the least recently used go. */
const KEEP = 140;
/** A tile is split into four finer ones while the eye is closer to it than this many of its own widths. */
const SPLIT = 1.15;
const keyOf = (level, i, j) => (level * 8192 + (i + 4096)) * 8192 + (j + 4096);
// A tile's four edges as vertex indices by place along them (0..N), and the row of vertices just inside
// each: -z, +z, -x, +x.
const EDGE = [(s, n) => s, (s, n) => (n - 1) * n + s, (s, n) => s * n, (s, n) => s * n + n - 1];
const INNER = [(s, n) => n + s, (s, n) => (n - 2) * n + s, (s, n) => s * n + 1, (s, n) => s * n + n - 2];

const inSquare = (x, z) => Math.abs(x - HOME_FLOOR.x) < HOME_FLOOR.half && Math.abs(z - HOME_FLOOR.z) < HOME_FLOOR.half;
/**
 * Another mesh draws the floor at this vertex: the home reef's square (except where another island's slopes
 * reach into it: terrain.js leaves those out), an island's shallows, dry land.
 */
function owned(x, z, y) {
  if (y > -0.3) return true;
  const isle = islandAt(x, z);
  if (inSquare(x, z) && (!isle || isle.kind === 'home')) return true;
  return y > -21 && isle !== null;
}
/** Whether a square of the world is wholly the home reef's: in its square, and clear of every other island. */
function homeOnly(x0, z0, size) {
  const hx = HOME_FLOOR.x, hz = HOME_FLOOR.z, H = HOME_FLOOR.half;
  if (!(x0 > hx - H && x0 + size < hx + H && z0 > hz - H && z0 + size < hz + H)) return false;
  for (const isle of ISLANDS) {
    if (isle.kind === 'home') continue;
    const dx = Math.max(0, x0 - isle.x, isle.x - (x0 + size)), dz = Math.max(0, z0 - isle.z, isle.z - (z0 + size));
    if (dx * dx + dz * dz < isle.reach * isle.reach) return false;
  }
  return true;
}

export function createSeafloor({ renderer = null, scene = null, quality }) {
  const group = new THREE.Group();
  group.name = 'seafloor';
  group.visible = false;
  // phones start a level up (2 m) and see less far
  const finest = quality.density < 1 ? 1 : 0;
  const range = quality.density < 1 ? 230 : 300;

  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0 });
  // behind the reef's and the islands' own ground wherever they overlap it
  material.polygonOffset = true;
  material.polygonOffsetFactor = 1;
  material.polygonOffsetUnits = 4;
  const detail = detailTexture();
  const cavity = attribute('aCavity', 'float');
  material.colorNode = Fn(() => deepFloorColor(positionWorld, normalWorldGeometry, cavity, rockinessAt(positionWorld, normalWorldGeometry, detail)))();
  material.normalNode = Fn(() => toViewNormal(deepFloorNormal(positionWorld, normalWorldGeometry, rockinessAt(positionWorld, normalWorldGeometry, detail))))();

  const tiles = new Map();
  const estimate = new Map(); // a guess at a tile's height before it is built: key -> floor at its middle
  const queue = [];
  let job = null, built = 0, frameMs = 0, worstMs = 0;

  function tileOf(level, i, j) {
    const key = keyOf(level, i, j);
    let t = tiles.get(key);
    if (!t) {
      const size = sizeOf(level);
      t = { key, level, i, j, size, x0: i * size, z0: j * size, state: 0, mesh: null, used: 0, lo: 0, hi: 0 };
      // wholly the home reef's: nothing of ours there, and nothing to work out
      if (homeOnly(t.x0, t.z0, size)) t.state = 2;
      tiles.set(key, t);
    }
    return t;
  }

  function guess(t) {
    let y = estimate.get(t.key);
    if (y === undefined) {
      y = floorAt(t.x0 + t.size / 2, t.z0 + t.size / 2);
      estimate.set(t.key, y);
    }
    return y;
  }

  /** Builds a tile's mesh, a few rows at a time. */
  function* build(t) {
    const n = N + 1, step = t.size / N;
    // heights with one extra ring round the edge, so normals and shading match the neighbours'
    const W = n + 2;
    const h = new Float32Array(W * W);
    for (let j = 0; j < W; j++) {
      for (let i = 0; i < W; i++) h[j * W + i] = floorAt(t.x0 + (i - 1) * step, t.z0 + (j - 1) * step);
      if (j % 5 === 4) yield;
    }
    const own = new Uint8Array(n * n);
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const y = h[(j + 1) * W + i + 1];
      own[j * n + i] = owned(t.x0 + i * step, t.z0 + j * step, y) ? 1 : 0;
      lo = Math.min(lo, y); hi = Math.max(hi, y);
    }
    yield;
    let drawn = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * n + i;
      if (!(own[a] && own[a + 1] && own[a + n] && own[a + n + 1])) drawn++;
    }
    t.lo = lo; t.hi = hi;
    if (!drawn) { t.state = 2; return; }
    // vertices: the grid, then a short skirt below each edge, a safety net for the moments a neighbour is
    // more than one level coarser (while finer tiles are still being built)
    const skirt = step + 0.5;
    const count = n * n + 4 * n;
    const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), cav = new Float32Array(count);
    const H = (i, j) => h[(j + 1) * W + i + 1];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, y = H(i, j);
      position[k * 3] = t.x0 + i * step; position[k * 3 + 1] = y; position[k * 3 + 2] = t.z0 + j * step;
      const nx = H(i - 1, j) - H(i + 1, j), nz = H(i, j - 1) - H(i, j + 1), ny = 2 * step;
      const l = Math.hypot(nx, ny, nz);
      normal[k * 3] = nx / l; normal[k * 3 + 1] = ny / l; normal[k * 3 + 2] = nz / l;
      // how far this point sits below its neighbours (hollows, the feet of walls), as shade
      let ring = 0;
      for (const [r, w] of [[1, 0.5], [3, 0.5]]) {
        const ii = (d) => Math.max(-1, Math.min(n, i + d)), jj = (d) => Math.max(-1, Math.min(n, j + d));
        ring += ((H(ii(-r), j) + H(ii(r), j) + H(i, jj(-r)) + H(i, jj(r))) / 4 - y) * w;
      }
      cav[k] = 1 - Math.min(0.6, Math.max(0, ring / (step * 0.5 + 1)) * 0.9);
    }
    yield;
    let v = n * n;
    for (let e = 0; e < 4; e++) {
      for (let s = 0; s < n; s++, v++) {
        const k = EDGE[e](s, n);
        position[v * 3] = position[k * 3]; position[v * 3 + 1] = position[k * 3 + 1] - skirt; position[v * 3 + 2] = position[k * 3 + 2];
        normal[v * 3] = normal[k * 3]; normal[v * 3 + 1] = normal[k * 3 + 1]; normal[v * 3 + 2] = normal[k * 3 + 2];
        cav[v] = cav[k] * 0.8;
      }
    }
    t.own = own;
    t.stitch = -1;
    const index = new THREE.BufferAttribute(new Uint32Array(N * N * 6 + 4 * N * 12), 1);
    index.setUsage(THREE.DynamicDrawUsage);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    g.setAttribute('aCavity', new THREE.BufferAttribute(cav, 1));
    g.setIndex(index);
    const box = new THREE.Box3(new THREE.Vector3(t.x0, lo - skirt, t.z0), new THREE.Vector3(t.x0 + t.size, hi, t.z0 + t.size));
    g.boundingBox = box;
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(g, material);
    mesh.name = `seafloor-${t.level}`;
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.visible = false;
    group.add(mesh);
    t.mesh = mesh;
    t.state = 2;
    t.position = position;
    restitch(t, 0);
    built++;
  }

  /**
   * The tile's triangles, its edges matched to the neighbours: along an edge whose neighbour is a level
   * coarser, every other vertex is left out, so the edge is the neighbour's own straight segments and no crack
   * opens between them. The ring of quads round the edge is zipped between the edge and the row inside it.
   */
  function restitch(t, mask) {
    if (t.stitch === mask) return;
    t.stitch = mask;
    const n = N + 1, own = t.own, P = t.position;
    const attr = t.mesh.geometry.index, index = attr.array;
    let q = 0;
    const tri = (a, b, c) => {
      if (own[a] && own[b] && own[c]) return;
      // facing up whatever order the zip met them in
      const ux = P[b * 3] - P[a * 3], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vz = P[c * 3 + 2] - P[a * 3 + 2];
      if (uz * vx - ux * vz < 0) { index[q++] = a; index[q++] = c; index[q++] = b; } else { index[q++] = a; index[q++] = b; index[q++] = c; }
    };
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
      const a = j * n + i;
      if (own[a] && own[a + 1] && own[a + n] && own[a + n + 1]) continue;
      index[q++] = a; index[q++] = a + n; index[q++] = a + 1;
      index[q++] = a + 1; index[q++] = a + n; index[q++] = a + n + 1;
    }
    for (let e = 0; e < 4; e++) {
      const coarse = (mask >> e) & 1;
      // the edge's vertices (every other one when stitched) and the row inside, both by place along the edge
      let b = 0, k = 1;
      const bLast = N, kLast = N - 1, inc = coarse ? 2 : 1;
      while (b < bLast || k < kLast) {
        const nb = b + inc, nk = k + 1;
        if (k >= kLast || (b < bLast && nb <= nk)) { tri(EDGE[e](b, n), EDGE[e](nb, n), INNER[e](k, n)); b = nb; }
        else { tri(EDGE[e](b, n), INNER[e](nk, n), INNER[e](k, n)); k = nk; }
      }
      // the skirt, both ways round (a crack can be looked into from either side)
      const base = n * n + e * n;
      for (let s = 0; s < N; s++) {
        const a = EDGE[e](s, n), c = base + s;
        if (own[a] && own[EDGE[e](s + 1, n)]) continue;
        const b = EDGE[e](s + 1, n);
        index[q++] = a; index[q++] = c; index[q++] = b; index[q++] = b; index[q++] = c; index[q++] = c + 1;
        index[q++] = a; index[q++] = b; index[q++] = c; index[q++] = b; index[q++] = c + 1; index[q++] = c;
      }
    }
    t.mesh.geometry.setDrawRange(0, q);
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, q);
    attr.needsUpdate = true;
  }

  // ---------- choosing the tiles ----------
  const eye = new THREE.Vector3();
  const show = [];
  let stamp = 0;
  /** Distance from the eye to a tile's box (its height guessed until it is built). */
  function distance(t) {
    const dx = Math.max(0, t.x0 - eye.x, eye.x - (t.x0 + t.size));
    const dz = Math.max(0, t.z0 - eye.z, eye.z - (t.z0 + t.size));
    let lo = t.lo, hi = t.hi;
    if (t.state !== 2) { const y = guess(t); lo = y - t.size * 0.3; hi = y + t.size * 0.15; }
    const dy = Math.max(0, lo - eye.y, eye.y - hi);
    return Math.hypot(dx, dy, dz);
  }
  /** Tiles drawn as four children this time round, and tiles that must be (to keep neighbours within a level). */
  const split = new Set(), force = new Set();
  /** The tiles to draw for this part of the tree; false while some of it is not built yet. */
  function select(t, out) {
    t.used = stamp;
    const d = distance(t);
    if (t.level > finest && (d < t.size * SPLIT || force.has(t.key))) {
      const mark = out.length;
      let ready = true;
      for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
        if (!select(tileOf(t.level - 1, t.i * 2 + a, t.j * 2 + b), out)) ready = false;
      }
      if (ready) { split.add(t.key); return true; }
      // a child is still being built: draw this coarser tile in their place meanwhile, if it is ready
      out.length = mark;
      if (t.state === 2) { if (t.mesh) out.push(t); return true; }
      want(t, d);
      return false;
    }
    if (t.state === 2) { if (t.mesh) out.push(t); return true; }
    want(t, d);
    return false;
  }
  /** Level of the tile drawn over a point (the top level where nothing finer is). */
  function levelAt(x, z) {
    let level = TOP;
    while (level > 0 && split.has(keyOf(level, Math.floor(x / sizeOf(level)), Math.floor(z / sizeOf(level))))) level--;
    return level;
  }
  const SIDES = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  /** Points just outside a tile's edge e, k of four along it. */
  const outside = (t, e, k) => {
    const [ox, oz] = SIDES[e], f = (k + 0.5) / 4;
    return [ox ? (ox < 0 ? t.x0 - 0.5 : t.x0 + t.size + 0.5) : t.x0 + t.size * f, oz ? (oz < 0 ? t.z0 - 0.5 : t.z0 + t.size + 0.5) : t.z0 + t.size * f];
  };
  function want(t, d) {
    if (t.state === 1) return;
    t.state = 1;
    // coarse first (they stand in for the fine), then nearest
    queue.push({ t, score: d - t.level * 200 });
  }

  const lastEye = new THREE.Vector3(1e9, 0, 0);
  let compiled = !renderer;
  function choose(camera) {
    stamp++;
    eye.copy(camera.position);
    const S = sizeOf(TOP);
    const i0 = Math.floor((eye.x - range) / S), i1 = Math.floor((eye.x + range) / S);
    const j0 = Math.floor((eye.z - range) / S), j1 = Math.floor((eye.z + range) / S);
    for (const t of show) if (t.mesh) t.mesh.visible = false;
    force.clear();
    // a tile next to one more than a level finer is split too, until no two neighbours are further apart
    for (let pass = 0; pass < 5; pass++) {
      show.length = 0;
      split.clear();
      // what was waiting is asked for afresh: it may no longer be wanted, or wanted sooner
      for (const e of queue) if (e.t.state === 1 && e.t !== job?.t) e.t.state = 0;
      queue.length = 0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const t = tileOf(TOP, i, j);
        const dx = Math.max(0, t.x0 - eye.x, eye.x - (t.x0 + S)), dz = Math.max(0, t.z0 - eye.z, eye.z - (t.z0 + S));
        if (Math.hypot(dx, dz) > range) continue;
        select(t, show);
      }
      let changed = false;
      for (const t of show) {
        if (t.level <= finest + 1 || force.has(t.key)) continue;
        for (let e = 0; e < 4 && !force.has(t.key); e++) for (let k = 0; k < 4; k++) {
          const [x, z] = outside(t, e, k);
          if (levelAt(x, z) < t.level - 1) { force.add(t.key); changed = true; break; }
        }
      }
      if (!changed) break;
    }
    for (const t of show) {
      let mask = 0;
      for (let e = 0; e < 4; e++) {
        const [x, z] = outside(t, e, 1);
        if (levelAt(x, z) === t.level + 1) mask |= 1 << e;
      }
      restitch(t, mask);
      t.mesh.visible = true;
    }
    queue.sort((a, b) => a.score - b.score);
  }

  function work(budget) {
    const t0 = performance.now();
    while (performance.now() - t0 < budget) {
      if (!job) {
        const next = queue.shift();
        if (!next) break;
        if (next.t.state !== 1) continue;
        job = { t: next.t, steps: build(next.t) };
      }
      if (job.steps.next().done) job = null;
    }
    const spent = performance.now() - t0;
    frameMs = spent;
    worstMs = Math.max(worstMs, spent);
  }

  function forget() {
    if (tiles.size < KEEP + show.length + 40) return;
    const old = [...tiles.values()].filter((t) => t.used < stamp - 30 && t.state !== 1 && t !== job?.t).sort((a, b) => a.used - b.used);
    for (const t of old.slice(0, old.length - KEEP)) {
      if (t.mesh) { group.remove(t.mesh); t.mesh.geometry.dispose(); }
      tiles.delete(t.key);
      estimate.delete(t.key);
    }
  }

  return {
    group,
    material,
    tiles,
    update(dt, time, camera) {
      const y = camera.position.y;
      // drawn from under the water only; kept ready while you are on the surface above it
      group.visible = y < 0.5;
      if (y > 8) return;
      if (!compiled && renderer && scene) {
        // its shader is made in the background, before the first tile needs it
        compiled = true;
        const probe = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).setAttribute('aCavity', new THREE.BufferAttribute(new Float32Array(4).fill(1), 1)), material);
        warm(renderer, probe, camera, scene);
      }
      if (lastEye.distanceToSquared(camera.position) > 1 || queue.length || job) {
        lastEye.copy(camera.position);
        choose(camera);
      }
      work(BUDGET);
      if (stamp % 60 === 0) forget();
    },
    /** What there is right now, for the tests. */
    stats() {
      let triangles = 0;
      for (const t of show) triangles += t.mesh.geometry.drawRange.count / 3;
      return { tiles: tiles.size, shown: show.length, triangles, queued: queue.length, built, frameMs, worstMs };
    },
    resetTiming() { worstMs = 0; },
  };
}
