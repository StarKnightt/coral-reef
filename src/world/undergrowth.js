// What grows and lies under the trees and along the beach: grass, sedges, ferns, aroids, gingers and
// heliconias, shrubs, saplings, creepers and wildflowers; leaf litter, fallen fronds, coconuts, logs, rocks,
// driftwood and the wrack line; butterflies and crabs.
//
// It is streamed around the eye. The world is cut into 8 m cells (ground-plan.js); a cell is planted the
// first time the eye comes within range of it (the big, far-seen things first, the small dense layers once
// it is near), a few cells a frame, nearest first, and kept in a cache. Every species is one instanced mesh
// per level of detail. Its instance buffer is refilled only when the set of cells around the eye changes:
// when you cross into a new cell, a newly planted cell arrives, or you turn far enough that other cells
// come into view. Between refills nothing is touched on the CPU; distance fades and wind run on the GPU.
import * as THREE from 'three/webgpu';
import { ISLANDS } from './archipelago.js';
import { SPECIES, SPECIES_INDEX, CELL, NEAR, FAR, plantCell, makeCell } from './ground-plan.js';
import { plantMaterial, solidMaterial, instancedGeometry, STRIDE } from './ground-material.js';
import * as plants from './ground-plants.js';
import * as litter from './ground-litter.js';
import { createLife } from './ground-life.js';
import { jungleKit, shapeGeometry } from './jungle.js';
import { jungleMaterial } from './jungle-material.js';
import { TIER } from '../core/config.js';
import { heightAt } from './isle-shape.js';

/**
 * Plants drawn the way the trees are (the jungle's atlas of painted leaves, jungle-species.js UNDER): leafy
 * twig bushes, ferns of painted fronds, elephant ears. They wait for the jungle's kit (a worker builds it);
 * `cast`: their nearest level casts shadows on land.
 */
const JUNGLE_PLANTS = { shrub: { cast: true }, shrubBeach: { cast: true }, swordFern: { cast: false }, taro: { cast: true } };
let jkit = null, jmat = null, jmatFar = null;
const jungleReady = jungleKit().then((k) => {
  jkit = { atlas: k.atlas, shapes: {} };
  for (const s of k.under) (jkit.shapes[s.name] ??= [])[s.lod] = s;
  jmat = jungleMaterial(k.atlas, 0, { under: true });
  // further off, the leaves' relief is finer than a pixel: the same without it
  jmatFar = jungleMaterial(k.atlas, 0, { under: true, flat: true });
});

const SHAPES = {
  turf: (l) => plants.turf(101, l),
  tallGrass: (l) => plants.tallGrass(102, l),
  beachGrass: (l) => plants.beachGrass(103, l),
  sedge: (l) => plants.sedge(104, l),
  swordFern: (l) => plants.swordFern(105, l),
  nestFern: () => plants.nestFern(106, 0),
  taro: () => plants.taro(107, 0),
  heliconia: () => plants.heliconia(108, 0),
  ginger: () => plants.ginger(109, 0),
  shrub: (l) => plants.shrub(110, l, 'forest'),
  shrubBeach: (l) => plants.shrub(112, l, 'beach'),
  sapling: () => plants.sapling(113, 0),
  seedlings: () => plants.seedlings(114, 0),
  palmling: () => plants.palmling(115, 0),
  creeper: (l) => plants.creeper(116, l ? 1 : 0),
  vine: (l) => plants.hangingVine(129, l),
  flowers: () => plants.flowers(117, 0),
  herbs: () => plants.herbs(118, 0),
  litter: () => litter.litter(119),
  frond: () => litter.frond(120, 0),
  coconuts: () => litter.coconuts(121),
  log: () => litter.log(122, 0),
  branch: () => litter.branch(123),
  root: () => litter.root(127),
  driftwood: () => litter.driftwood(124),
  rock: (l) => litter.rock(125, l, 'grey'),
  outcrop: (l) => litter.outcrop(127, l, 'grey'),
  wrack: () => litter.wrack(128),
};

const HALF_DIAG = CELL * Math.SQRT1_2;
const TAU = Math.PI * 2;
const key = (ci, cj) => (ci + 32768) * 65536 + (cj + 32768);

/** How far out an island's land can reach from its centre (coastline() never strays past this). */
const landBound = (isle) => isle.r * (1 + (isle.ragged ?? 0.42)) + 4;

/**
 *   group                      everything, to be added to the scene (hidden by the caller when under water)
 *   update(dt, time, camera)   called every frame
 *   blockersNear(x, z, radius, out)  fills `out` with { x, z, r } for things too big to walk through (rocks, logs)
 */
const LYING = new Set(['litter', 'frond', 'coconuts', 'log', 'branch', 'root', 'driftwood', 'wrack', 'rock', 'outcrop']);

export function createUndergrowth(islands = ISLANDS) {
  const group = new THREE.Group();
  group.name = 'undergrowth';
  group.matrixAutoUpdate = false;
  const bounds = islands.map((isle) => ({ isle, R: landBound(isle) }));

  // ---------------------------------------------------------------- meshes, made when first needed
  const batches = SPECIES.map(() => []);
  const shapes = new Map();
  const shapeOf = (sp, lod) => {
    const k = sp * 8 + lod;
    const name = SPECIES[sp].name;
    if (JUNGLE_PLANTS[name]) {
      if (!jkit) return null;
      if (!shapes.has(k)) { const list = jkit.shapes[name]; shapes.set(k, { jungle: list[Math.min(lod, list.length - 1)], footprint: null }); }
      return shapes.get(k);
    }
    if (!shapes.has(k)) {
      const kit = SHAPES[SPECIES[sp].name](lod);
      shapes.set(k, { geometry: kit.build(), footprint: kit.footprint ?? null });
    }
    return shapes.get(k);
  };
  const batch = (sp, lod) => {
    let b = batches[sp][lod];
    if (b) return b;
    const S = SPECIES[sp];
    const shape = shapeOf(sp, lod);
    const cap = 64;
    const geometry = shape.jungle ? shapeGeometry(shape.jungle, cap, [STRIDE, ['iA', 'iB', 'iC']]) : instancedGeometry(shape.geometry, cap);
    const mesh = new THREE.Mesh(geometry, shape.jungle ? (lod ? jmatFar : jmat) : S.mat === 'solid' ? solidMaterial() : plantMaterial(LYING.has(S.name) && TIER.landShadow > 0));
    if (shape.jungle) { mesh.receiveShadow = TIER.landShadow > 0; mesh.castShadow = TIER.landShadow > 0 && lod === 0 && JUNGLE_PLANTS[S.name].cast; }
    // what lies on the ground takes the same shade as the ground under it, or it glows in the shadows like confetti
    else if (LYING.has(S.name)) mesh.receiveShadow = TIER.landShadow > 0;
    mesh.name = `ground-${S.name}-${lod}`;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    group.add(mesh);
    b = { mesh, shape, cap, count: 0, data: geometry.userData.data, sp, lod };
    batches[sp][lod] = b;
    return b;
  };
  const grow = (b, need) => {
    let cap = b.cap;
    while (cap < need) cap *= 2;
    const old = b.mesh.geometry;
    const geometry = b.shape.jungle ? shapeGeometry(b.shape.jungle, cap, [STRIDE, ['iA', 'iB', 'iC']]) : instancedGeometry(b.shape.geometry, cap);
    geometry.userData.data.array.set(b.data.array.subarray(0, b.count * STRIDE));
    b.mesh.geometry = geometry;
    old.dispose();
    b.cap = cap;
    b.data = geometry.userData.data;
  };

  // every species and level of detail, the big far-seen ones first: the order they are built in ahead of need
  const WARM = [];
  for (const tier of [0, 1]) SPECIES.forEach((S, sp) => { if (S.tier === tier) for (let l = S.lods.length; l >= 0; l--) WARM.push([sp, l]); });
  let warmed = 0;

  // ---------------------------------------------------------------- cells
  const cache = new Map();
  let frame = 0;
  const isleFor = (x, z) => {
    for (const { isle, R } of bounds) {
      const dx = x - isle.x, dz = z - isle.z;
      if (dx * dx + dz * dz < (R + HALF_DIAG) ** 2) return isle;
    }
    return null;
  };
  const cellAt = (ci, cj) => {
    const k = key(ci, cj);
    let c = cache.get(k);
    if (c === undefined) {
      const isle = isleFor((ci + 0.5) * CELL, (cj + 0.5) * CELL);
      c = isle ? makeCell(ci, cj, isle) : null;
      cache.set(k, c);
    }
    return c;
  };
  const plant = (cell, tier) => {
    while (cell.tier < tier) {
      const t = cell.tier + 1;
      plantCell(cell, t);
      cell.tier = t;
      if (t === 0) {
        // an outcrop's rocks each block on their own
        const list = cell.blockers;
        for (let i = list.length - 1; i >= 0; i--) {
          const b = list[i];
          if (!b.outcrop) continue;
          const fp = shapeOf(SPECIES_INDEX.outcrop, 0).footprint;
          list.splice(i, 1);
          const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
          for (const [x, z, r] of fp) list.push({ x: b.x + (x * c - z * s) * b.s, z: b.z + (x * s + z * c) * b.s, r: r * b.s * 0.95 });
        }
      }
    }
  };
  /** Forget cells that have not been near for a while. */
  const evict = () => {
    if (cache.size < 900) return;
    const old = [...cache.entries()].filter(([, c]) => !c || frame - c.used > 600).sort((a, b) => (a[1]?.used ?? 0) - (b[1]?.used ?? 0));
    for (const [k] of old.slice(0, cache.size - 700)) cache.delete(k);
  };

  // the cells around the eye, nearest first: parallel arrays, reused
  const wanted = [];
  const wantD = new Float32Array(4096);
  const wantNeed = new Int8Array(4096);
  let cursor = 0;
  let lastCi = 1e9, lastCj = 1e9;

  // scratch for sorting the cells by distance without making garbage
  const found = [];
  const foundD = new Float64Array(4096);
  const order = new Int32Array(4096);
  const byDistance = (a, b) => foundD[a] - foundD[b];

  function replan(cx, cz) {
    wanted.length = 0;
    found.length = 0;
    const ci0 = Math.floor((cx - FAR) / CELL), ci1 = Math.floor((cx + FAR) / CELL);
    const cj0 = Math.floor((cz - FAR) / CELL), cj1 = Math.floor((cz + FAR) / CELL);
    for (let cj = cj0; cj <= cj1; cj++) {
      for (let ci = ci0; ci <= ci1; ci++) {
        const x = (ci + 0.5) * CELL, z = (cj + 0.5) * CELL;
        const d = Math.hypot(x - cx, z - cz);
        if (d > FAR + HALF_DIAG) continue;
        const cell = cellAt(ci, cj);
        if (!cell || cell.F === null || found.length >= 4096) continue;
        foundD[found.length] = d;
        order[found.length] = found.length;
        found.push(cell);
      }
    }
    const sorted = order.subarray(0, found.length).sort(byDistance);
    for (let i = 0; i < sorted.length; i++) {
      const k = sorted[i];
      const cell = found[k], d = foundD[k];
      wanted.push(cell);
      wantD[i] = d;
      wantNeed[i] = d < NEAR + HALF_DIAG ? 1 : 0;
      cell.used = frame;
    }
    cursor = 0;
  }

  // ---------------------------------------------------------------- refilling the instance buffers
  const forward = new THREE.Vector3();
  let builtYaw = 0, builtPitchDown = false, dirty = false, urgent = false, sinceBuild = 0;
  const stats = { cells: 0, instances: 0, rebuildMs: 0, plantMs: 0, rebuilds: 0, planted: 0 };

  function rebuild(cam, yaw, cone) {
    const t0 = performance.now();
    for (const list of batches) for (const b of list) if (b) b.count = 0;
    let total = 0;
    for (let w = 0; w < wanted.length; w++) {
      const cell = wanted[w];
      if (cell.tier < 0 || cell.F === null) continue;
      const dx = cell.cx - cam.x, dz = cell.cz - cam.z;
      const dc = Math.hypot(dx, dz);
      if (dc > 16) {
        let diff = Math.abs(Math.atan2(dz, dx) - yaw) % TAU;
        if (diff > Math.PI) diff = TAU - diff;
        if (diff > cone + Math.atan(HALF_DIAG / dc)) continue;
      }
      const dmin = Math.max(0, dc - HALF_DIAG);
      for (let sp = 0; sp < SPECIES.length; sp++) {
        const d = cell.data[sp];
        if (d === null) continue;
        const S = SPECIES[sp];
        if (dmin > S.range) continue;
        let n = d.n;
        const arr = d.arr;
        while (n > 0 && arr[(n - 1) * STRIDE + 11] < dmin) n--;
        if (n === 0) continue;
        let lod = 0;
        while (lod < S.lods.length && dc > S.lods[lod]) lod++;
        if (JUNGLE_PLANTS[S.name] && !jkit) continue;
        const b = batch(sp, lod);
        if (b.count + n > b.cap) grow(b, b.count + n);
        b.data.array.set(n === d.n ? arr : arr.subarray(0, n * STRIDE), b.count * STRIDE);
        b.count += n;
        total += n;
      }
    }
    for (const list of batches) {
      for (const b of list) {
        if (!b) continue;
        b.mesh.visible = b.count > 0;
        b.mesh.geometry.instanceCount = b.count;
        if (b.count === 0) continue;
        b.data.clearUpdateRanges();
        b.data.addUpdateRange(0, b.count * STRIDE);
        b.data.needsUpdate = true;
      }
    }
    stats.instances = total;
    stats.rebuildMs = performance.now() - t0;
    stats.rebuilds++;
  }

  function hideAll() {
    for (const list of batches) for (const b of list) if (b) { b.count = 0; b.mesh.visible = false; b.mesh.geometry.instanceCount = 0; }
  }

  // ---------------------------------------------------------------- life
  const life = createLife();
  group.add(life.group);

  let shown = false;
  const lastCam = new THREE.Vector3(1e9, 0, 0);
  jungleReady.then(() => { dirty = true; urgent = true; });

  function update(dt, time, camera) {
    frame++;
    const cam = camera.position;
    let near = false;
    for (let i = 0; i < bounds.length; i++) {
      const { isle, R } = bounds[i];
      const dx = cam.x - isle.x, dz = cam.z - isle.z;
      if (dx * dx + dz * dz < (R + FAR + 10) ** 2) { near = true; break; }
    }
    if (!near) {
      if (shown) { hideAll(); life.hide(); shown = false; lastCi = 1e9; wanted.length = 0; }
      return;
    }
    const jumped = cam.distanceToSquared(lastCam) > 25 * 25;
    lastCam.copy(cam);
    const ci = Math.floor(cam.x / CELL), cj = Math.floor(cam.z / CELL);
    if (ci !== lastCi || cj !== lastCj || jumped) {
      lastCi = ci; lastCj = cj;
      replan(cam.x, cam.z);
      dirty = true;
      urgent = true;
      evict();
    }

    // plant what is missing, nearest first, within a time budget (a jump, like a teleport, may take longer:
    // that frame is a hitch anyway, and the view should not arrive bare)
    const t0 = performance.now();
    let budget = jumped ? 40 : 2.5;
    while (cursor < wanted.length) {
      const cell = wanted[cursor];
      const need = wantNeed[cursor];
      if (cell.tier >= need) { cursor++; continue; }
      if (wantD[cursor] < 24) budget = Math.max(budget, 6);
      plant(cell, need);
      stats.planted++;
      dirty = true;
      if (wantD[cursor] < 30) urgent = true;
      cursor++;
      if (performance.now() - t0 > budget) break;
    }
    stats.plantMs = performance.now() - t0;
    // build the plants' meshes a few at a time while you approach, so that none is built all at once later
    if (warmed < WARM.length && !jumped) {
      const t1 = performance.now();
      while (warmed < WARM.length && performance.now() - t1 < 1.5) { const [sp, lod] = WARM[warmed++]; if (!JUNGLE_PLANTS[SPECIES[sp].name]) shapeOf(sp, lod); }
    }

    // which way the eye looks, and how wide
    camera.getWorldDirection(forward);
    const yaw = Math.atan2(forward.z, forward.x);
    const pitchDown = forward.y < -0.6;
    const halfH = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
    let turned = Math.abs(yaw - builtYaw) % TAU;
    if (turned > Math.PI) turned = TAU - turned;
    if (turned > 0.26 || pitchDown !== builtPitchDown) { dirty = true; urgent = true; }
    sinceBuild++;
    if (dirty && (urgent || sinceBuild > 8)) {
      const cone = Math.min(Math.PI, halfH + 0.55 + (pitchDown ? 0.9 : 0));
      rebuild(cam, yaw, cone);
      builtYaw = yaw;
      builtPitchDown = pitchDown;
      dirty = false;
      urgent = false;
      sinceBuild = 0;
      life.refill(wanted, cam);
    }
    life.update(dt, time, camera);
    shown = true;
    stats.cells = wanted.length;
  }

  // ---------------------------------------------------------------- what you cannot walk through
  function blockersNear(x, z, radius, out) {
    out.length = 0;
    let land = false;
    for (let i = 0; i < bounds.length; i++) {
      const { isle, R } = bounds[i];
      const dx = x - isle.x, dz = z - isle.z;
      if (dx * dx + dz * dz < (R + radius + 6) ** 2) { land = true; break; }
    }
    if (!land) return out;
    const reach = radius + 4.5;
    const ci0 = Math.floor((x - reach) / CELL), ci1 = Math.floor((x + reach) / CELL);
    const cj0 = Math.floor((z - reach) / CELL), cj1 = Math.floor((z + reach) / CELL);
    for (let cj = cj0; cj <= cj1; cj++) {
      for (let ci = ci0; ci <= ci1; ci++) {
        const cell = cellAt(ci, cj);
        if (!cell || cell.F === null) continue;
        if (cell.tier < 0) plant(cell, 0);
        const list = cell.blockers;
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          const dx = b.x - x, dz = b.z - z, rr = radius + b.r;
          if (dx * dx + dz * dz < rr * rr) out.push(b);
        }
      }
    }
    return out;
  }

  /** For tools: the nearest planted instance of a species to a point, as [x, y, z, yaw, scale]. */
  function nearest(name, x, z) {
    const sp = SPECIES_INDEX[name];
    let best = null, bd = Infinity;
    for (const cell of cache.values()) {
      const d = cell?.data?.[sp];
      if (!d) continue;
      for (let i = 0; i < d.n; i++) {
        const o = i * STRIDE;
        const dd = (d.arr[o] - x) ** 2 + (d.arr[o + 2] - z) ** 2;
        if (dd < bd) { bd = dd; best = [d.arr[o], d.arr[o + 1], d.arr[o + 2], d.arr[o + 3], d.arr[o + 4]]; }
      }
    }
    return best;
  }

  /** For tools: draws and triangles submitted (main view), and draws in the sun's shadow map. */
  const drawn = () => {
    let draws = 0, tris = 0, castDraws = 0;
    for (const m of group.children) {
      if (!m.isMesh || !m.visible || !m.geometry.instanceCount) continue;
      draws++;
      tris += (m.geometry.index.count / 3) * m.geometry.instanceCount;
      if (m.castShadow) castDraws++;
    }
    return { draws, tris, castDraws };
  };
  /**
   * For tools: how the things lying about sit on the ground. Every planted instance of the named species within
   * `radius` of (x, z) is cut in three along its length, and the lowest point of each third measured against the
   * ground under it: a third whose lowest point is clear of the ground is floating there. Per species:
   * { n, float: the worst such gap (m), floating: how many pieces have a third more than `tol` clear, sunk: the
   * deepest a piece's lowest point goes }.
   */
  function grounded(names, x, z, radius, tol = 0.03) {
    const result = {};
    for (const name of names) {
      const sp = SPECIES_INDEX[name];
      const geo = shapeOf(sp, 0)?.geometry;
      if (!geo) continue;
      const pos = geo.getAttribute('position').array;
      let x0 = Infinity, x1 = -Infinity;
      for (let v = 0; v < pos.length; v += 3) { x0 = Math.min(x0, pos[v]); x1 = Math.max(x1, pos[v]); }
      const solid = SPECIES[sp].mat === 'solid';
      const r = { n: 0, float: -Infinity, floating: 0, sunk: Infinity, worstAt: null };
      const low = [0, 0, 0];
      for (const cell of cache.values()) {
        const d = cell?.data?.[sp];
        if (!d) continue;
        const a = d.arr;
        for (let i = 0; i < d.n; i++) {
          const o = i * STRIDE;
          if ((a[o] - x) ** 2 + (a[o + 2] - z) ** 2 > radius * radius) continue;
          const s = a[o + 4], ys = a[o + 5], c = Math.cos(a[o + 3]), sn = Math.sin(a[o + 3]), gx = a[o + 6], gz = a[o + 7];
          low[0] = low[1] = low[2] = Infinity;
          for (let v = 0; v < pos.length; v += 3) {
            const px = pos[v] * s, py = pos[v + 1] * s * ys, pz = pos[v + 2] * (solid ? s * ys : s);
            const qx = px * c - pz * sn, qz = px * sn + pz * c;
            const gap = a[o + 1] + py + gx * qx + gz * qz - heightAt(a[o] + qx, a[o + 2] + qz, cell.isle);
            const k = Math.min(2, Math.floor(((pos[v] - x0) / (x1 - x0 + 1e-9)) * 3));
            if (gap < low[k]) low[k] = gap;
          }
          const worst = Math.max(low[0], low[1], low[2]);
          r.n++;
          if (worst > r.float) { r.float = worst; r.worstAt = [a[o], a[o + 1], a[o + 2]]; }
          if (worst > tol) r.floating++;
          r.sunk = Math.min(r.sunk, low[0], low[1], low[2]);
        }
      }
      result[name] = r;
    }
    return result;
  }
  return { group, update, blockersNear, stats, life, nearest, drawn, grounded };
}
