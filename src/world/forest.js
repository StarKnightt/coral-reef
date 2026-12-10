// The islands' forests: every tree on every island, drawn at three levels of detail.
//
//   near  (tens of metres)   full shapes: bark, branches, leaf sprays, lianas; one draw per species
//   mid   (to ~100 m)        trunk, limbs and leaf clumps; one draw per species
//   far   (beyond)           a few clumps on a trunk, every island at once; one draw per group of alike shapes
//
// Where every tree stands is worked out at load from each island's own seed (trees-place.js), which also gives
// the ground shadows and the trunks you walk into. The shapes and the leaf atlas are built in a worker
// (trees-kit.js); the forest appears when they arrive, a moment after the rest of the world. The near and
// middle lists are rebuilt from a grid when you have moved a few metres; the far layer never changes, its
// shader just steps aside for trees that are closer than that. On the island you are on, a map of the canopy
// (built a slice per frame) lets the shader put the understorey in shade with flecks of sun.
import { TIER } from '../core/config.js';
import * as THREE from 'three/webgpu';
import { FLAGS } from '../core/config.js';
import { SPECIES, shapeList, makeShape } from './trees-species.js';
import { plantIsland, SUN_RUN } from './trees-place.js';
import { buildKitData, farRep } from './trees-kit.js';
import { ATLAS_SIZE, BARK_SIZE } from './trees-atlas.js';
import { treeMaterial, treeUniforms, setCanopyTexture } from './trees-material.js';

/** Base distances (m) where near detail ends and middle detail ends, scaled per species by SPECIES[].lod. */
const NEAR = 30 * TIER.plantRange, MID = 105 * TIER.plantRange;
/** Rebuild the near and middle lists after the eye has moved this far. */
const STEP = 4;
const PAD = STEP + 1;
const GRID = 32;

function geometryFrom(g, capacity) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
  geo.setAttribute('aColor', new THREE.BufferAttribute(g.color, 4, true));
  geo.setAttribute('aShade', new THREE.BufferAttribute(g.shade, 4, true));
  geo.setAttribute('aCard', new THREE.BufferAttribute(g.card, 4));
  geo.setIndex(new THREE.BufferAttribute(g.index, 1));
  // static usage: three's WebGPU backend re-uploads dynamic buffers in full every frame
  geo.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, capacity) * 4), 4));
  geo.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, capacity) * 4), 4));
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return geo;
}

function markRange(attr, count) {
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, Math.max(1, count) * 4);
  attr.needsUpdate = true;
}

/** Loads the kit in a worker, or builds it here where there is none. */
function loadKit(onKit) {
  const inPlace = () => onKit(buildKitData(), 'in place');
  if (typeof Worker === 'undefined') { inPlace(); return; }
  let worker;
  try {
    worker = new Worker(new URL('./trees-worker.js', import.meta.url), { type: 'module' });
  } catch {
    inPlace();
    return;
  }
  worker.onmessage = (e) => {
    worker.terminate();
    if (e.data.error) {
      console.warn('[forest] worker failed, building in place:', e.data.error);
      inPlace();
    } else onKit(e.data.kit, 'worker');
  };
  worker.onerror = (e) => {
    e.preventDefault?.();
    worker.terminate();
    inPlace();
  };
  worker.postMessage({});
}

/**
 * Every island's trees and shrubs.
 *   group                      everything, to be added to the scene (hidden by the caller when under water)
 *   update(dt, time, camera)   called every frame
 *   casters(isle)              ground shadows for that island: { discs: [x, z, r, k][], lines: [x0, z0, x1, z1, half, k][] }
 *   trunksNear(x, z, radius, out)  fills `out` with { x, z, r } for every trunk within `radius` (what you walk into)
 */
export function createForest(islands, { home }) {
  void home;
  const t0 = performance.now();
  const group = new THREE.Group();
  group.name = 'forest';

  // ---- shapes (skeletons only) and planting
  const list = shapeList();
  const shapes = list.map((e) => ({ ...e, meta: makeShape(e).meta }));
  const index = {};
  shapes.forEach((s, i) => (index[s.species] ??= []).push(i));
  const names = Object.keys(SPECIES);
  const speciesId = Object.fromEntries(names.map((n, i) => [n, i]));
  const tShapes = performance.now();
  const planted = islands.map((isle) => plantIsland(isle, shapes, index));
  const tPlant = performance.now();
  const shadows = new Map(planted.map((p) => [p.isle, p.casters]));

  // ---- all trees in one set of arrays
  const total = planted.reduce((n, p) => n + p.count, 0);
  const T = new Float32Array(total * 8);
  const TS = new Uint16Array(total), TP = new Uint8Array(total);
  {
    let k = 0;
    for (const p of planted) {
      T.set(p.data, k * 8);
      for (let i = 0; i < p.count; i++) { TS[k + i] = p.shape[i]; TP[k + i] = speciesId[shapes[p.shape[i]].species]; }
      k += p.count;
    }
  }
  const perSpecies = new Int32Array(names.length);
  for (let i = 0; i < total; i++) perSpecies[TP[i]]++;

  // a grid over the world: which trees are in each 32 m cell
  let gx0 = Infinity, gz0 = Infinity, gx1 = -Infinity, gz1 = -Infinity;
  for (let i = 0; i < total; i++) {
    const x = T[i * 8], z = T[i * 8 + 2];
    if (x < gx0) gx0 = x; if (x > gx1) gx1 = x; if (z < gz0) gz0 = z; if (z > gz1) gz1 = z;
  }
  if (!total) { gx0 = gz0 = 0; gx1 = gz1 = 1; }
  gx0 -= 1; gz0 -= 1;
  const gw = Math.ceil((gx1 - gx0 + 2) / GRID), gh = Math.ceil((gz1 - gz0 + 2) / GRID);
  const cellStart = new Int32Array(gw * gh + 1);
  const cellOf = (x, z) => Math.min(gh - 1, Math.max(0, Math.floor((z - gz0) / GRID))) * gw + Math.min(gw - 1, Math.max(0, Math.floor((x - gx0) / GRID)));
  for (let i = 0; i < total; i++) cellStart[cellOf(T[i * 8], T[i * 8 + 2]) + 1]++;
  for (let c = 0; c < gw * gh; c++) cellStart[c + 1] += cellStart[c];
  const cellItems = new Int32Array(total);
  {
    const fill = cellStart.slice(0, gw * gh);
    for (let i = 0; i < total; i++) cellItems[fill[cellOf(T[i * 8], T[i * 8 + 2])]++] = i;
  }

  // trunks, in a finer grid of their own, for walking
  const TR = [];
  for (const p of planted) for (let k = 0; k < p.trunks.length; k++) TR.push(p.trunks[k]);
  const nTrunks = TR.length / 3;
  const TCELL = 8;
  const tw = Math.ceil((gx1 - gx0 + 2) / TCELL) + 1, th = Math.ceil((gz1 - gz0 + 2) / TCELL) + 1;
  const tStart = new Int32Array(tw * th + 1);
  const tCell = (x, z) => Math.min(th - 1, Math.max(0, Math.floor((z - gz0) / TCELL))) * tw + Math.min(tw - 1, Math.max(0, Math.floor((x - gx0) / TCELL)));
  for (let k = 0; k < nTrunks; k++) tStart[tCell(TR[k * 3], TR[k * 3 + 1]) + 1]++;
  for (let c = 0; c < tw * th; c++) tStart[c + 1] += tStart[c];
  const trunkX = new Float32Array(nTrunks), trunkZ = new Float32Array(nTrunks), trunkR = new Float32Array(nTrunks);
  let maxTrunk = 0;
  {
    const fill = tStart.slice(0, tw * th);
    for (let k = 0; k < nTrunks; k++) {
      const j = fill[tCell(TR[k * 3], TR[k * 3 + 1])]++;
      trunkX[j] = TR[k * 3]; trunkZ[j] = TR[k * 3 + 1]; trunkR[j] = TR[k * 3 + 2];
      maxTrunk = Math.max(maxTrunk, TR[k * 3 + 2]);
    }
  }

  // ---- per-species LOD settings
  const variantsOf = names.map((n) => index[n]);
  const bands = names.map((n) => {
    const def = SPECIES[n];
    const H = variantsOf[speciesId[n]].reduce((h, si) => h + shapes[si].meta.height, 0) / variantsOf[speciesId[n]].length;
    const palmy = shapes[variantsOf[speciesId[n]][0]].meta.palm ? 1.6 : 1;
    const sway = Math.min(0.55, Math.max(0.1, (0.06 + 0.012 * H) * palmy));
    return new THREE.Vector4(NEAR * def.lod, MID * def.lod, sway, def.far ? 1 : 0);
  });
  const reachMax = Math.max(...bands.map((b) => b.y)) * 1.15 + PAD;

  // ---- meshes, once the kit is here
  const lists = []; // per species: { near: {mesh, iA, iB, n}, mid: {...} }
  let ready = false;
  let kitMs = 0;
  const textures = {};
  const placeholder = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  placeholder.needsUpdate = true;

  function onKit(kit, where) {
    const tk = performance.now();
    const atlas = new THREE.DataTexture(kit.atlas[0].data, ATLAS_SIZE, ATLAS_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    atlas.mipmaps = kit.atlas;
    atlas.generateMipmaps = false;
    atlas.magFilter = THREE.LinearFilter;
    atlas.minFilter = THREE.LinearMipmapLinearFilter;
    atlas.anisotropy = 2;
    atlas.colorSpace = THREE.NoColorSpace;
    atlas.needsUpdate = true;
    const bark = new THREE.DataTexture(kit.bark.data, BARK_SIZE, BARK_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    bark.wrapS = bark.wrapT = THREE.RepeatWrapping;
    bark.generateMipmaps = true;
    bark.magFilter = THREE.LinearFilter;
    bark.minFilter = THREE.LinearMipmapLinearFilter;
    bark.anisotropy = 2;
    bark.colorSpace = THREE.NoColorSpace;
    bark.needsUpdate = true;
    textures.atlas = atlas; textures.bark = bark;
    const mats = [0, 1, 2].map((l) => treeMaterial(l, { atlas, bark, placeholder }));

    names.forEach((name, s) => {
      const k = kit.species[name];
      const cap = perSpecies[s];
      const entry = { near: null, mid: null };
      for (const [lvl, key] of [[0, 'near'], [1, 'mid']]) {
        const geo = geometryFrom(k[key], cap);
        const mesh = new THREE.Mesh(geo, mats[lvl]);
        mesh.name = `trees-${name}-${key}`;
        mesh.frustumCulled = false;
        mesh.userData.band = bands[s];
        mesh.renderOrder = lvl === 0 ? -30 : -20;
        mesh.visible = false;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
        entry[key] = { mesh, geo, iA: geo.attributes.iA, iB: geo.attributes.iB, n: 0, perVariant: k[key].perVariant };
      }
      lists[s] = entry;
      // far: every tree of the species on every island, standing in as the representative of its group
      if (!SPECIES[name].far) return;
      const groups = new Map();
      for (let i = 0; i < total; i++) {
        if (TP[i] !== s) continue;
        const si = TS[i];
        const rep = farRep(name, shapes[si].variant);
        if (!groups.has(rep)) groups.set(rep, []);
        groups.get(rep).push(i);
      }
      for (const [rep, items] of groups) {
        const g = k.far[rep];
        if (!g) continue;
        const repMeta = shapes[variantsOf[s][rep]].meta;
        const geo = geometryFrom(g, items.length);
        const A = geo.attributes.iA.array, B = geo.attributes.iB.array;
        items.forEach((i, j) => {
          const meta = shapes[TS[i]].meta;
          const ky = meta.height / repMeta.height, kx = Math.min(1.4, Math.max(0.7, meta.reach / Math.max(0.5, repMeta.reach)));
          A[j * 4] = T[i * 8]; A[j * 4 + 1] = T[i * 8 + 1]; A[j * 4 + 2] = T[i * 8 + 2]; A[j * 4 + 3] = T[i * 8 + 3];
          B[j * 4] = T[i * 8 + 4] * kx; B[j * 4 + 1] = T[i * 8 + 5] * ky; B[j * 4 + 2] = T[i * 8 + 6]; B[j * 4 + 3] = rep + T[i * 8 + 7] * 0.999;
        });
        geo.instanceCount = items.length;
        const mesh = new THREE.Mesh(geo, mats[2]);
        mesh.name = `trees-${name}-far${rep}`;
        mesh.frustumCulled = false;
        mesh.userData.band = bands[s];
        mesh.renderOrder = -10;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
      }
    });
    ready = true;
    last.set(1e9, 0, 0);
    kitMs = performance.now() - tk;
    if (FLAGS.debug) console.log(`[forest] kit ${JSON.stringify(kit.ms)} ms (${where}), meshes ${kitMs.toFixed(1)} ms`);
  }

  // ---- the near and middle lists
  const last = new THREE.Vector3(1e9, 0, 0);
  const counts = { near: new Int32Array(names.length), mid: new Int32Array(names.length) };
  let rebuildMs = 0, rebuilds = 0;
  function rebuild(cx, cz) {
    const ts = performance.now();
    counts.near.fill(0); counts.mid.fill(0);
    const c0 = Math.max(0, Math.floor((cx - reachMax - gx0) / GRID)), c1 = Math.min(gw - 1, Math.floor((cx + reachMax - gx0) / GRID));
    const r0 = Math.max(0, Math.floor((cz - reachMax - gz0) / GRID)), r1 = Math.min(gh - 1, Math.floor((cz + reachMax - gz0) / GRID));
    for (let rz = r0; rz <= r1; rz++) {
      for (let cxI = c0; cxI <= c1; cxI++) {
        const c = rz * gw + cxI;
        for (let q = cellStart[c]; q < cellStart[c + 1]; q++) {
          const i = cellItems[q];
          const o = i * 8;
          const dx = T[o] - cx, dz = T[o + 2] - cz;
          const d = Math.sqrt(dx * dx + dz * dz) / (0.65 + 0.35 * T[o + 5]);
          const s = TP[i];
          const b = bands[s];
          if (d > b.y + PAD) continue;
          const variant = shapes[TS[i]].variant;
          const seed = variant + T[o + 7] * 0.999;
          if (d < b.x + PAD) {
            const L = lists[s].near;
            const j = counts.near[s]++;
            const A = L.iA.array, B = L.iB.array;
            A[j * 4] = T[o]; A[j * 4 + 1] = T[o + 1]; A[j * 4 + 2] = T[o + 2]; A[j * 4 + 3] = T[o + 3];
            B[j * 4] = T[o + 4]; B[j * 4 + 1] = T[o + 5]; B[j * 4 + 2] = T[o + 6]; B[j * 4 + 3] = seed;
          }
          if (d > b.x * 0.84 - PAD) {
            const L = lists[s].mid;
            const j = counts.mid[s]++;
            const A = L.iA.array, B = L.iB.array;
            A[j * 4] = T[o]; A[j * 4 + 1] = T[o + 1]; A[j * 4 + 2] = T[o + 2]; A[j * 4 + 3] = T[o + 3];
            B[j * 4] = T[o + 4]; B[j * 4 + 1] = T[o + 5]; B[j * 4 + 2] = T[o + 6]; B[j * 4 + 3] = seed;
          }
        }
      }
    }
    for (let s = 0; s < names.length; s++) {
      for (const key of ['near', 'mid']) {
        const L = lists[s][key];
        const n = counts[key][s];
        if (n > 0 || L.n > 0) {
          L.geo.instanceCount = n;
          if (n > 0) { markRange(L.iA, n); markRange(L.iB, n); }
        }
        L.n = n;
        L.mesh.visible = n > 0;
      }
    }
    rebuildMs += performance.now() - ts;
    rebuilds++;
  }

  // ---- canopy light maps, one island at a time
  const maps = new Map(); // isle -> { texture, rect, done }
  let job = null, current = null, mapFade = 0;
  function startMap(p) {
    const crowns = p.crowns;
    const n = crowns.length / 6;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = crowns[i * 6], y = crowns[i * 6 + 1], z = crowns[i * 6 + 2], R = crowns[i * 6 + 3];
      for (const [px, pz] of [[x, z], [x - SUN_RUN[0] * y, z - SUN_RUN[1] * y]]) {
        x0 = Math.min(x0, px - R); x1 = Math.max(x1, px + R); z0 = Math.min(z0, pz - R); z1 = Math.max(z1, pz + R);
      }
    }
    if (!n) return null;
    x0 -= 4; z0 -= 4; x1 += 4; z1 += 4;
    const size = Math.max(x1 - x0, z1 - z0);
    const res = Math.min(768, Math.max(64, Math.ceil(size / 1.0)));
    const texel = size / res;
    const sun = new Float32Array(res * res), entry = new Float32Array(res * res), cover = new Float32Array(res * res), top = new Float32Array(res * res);
    const stamp = (cx, cz, R, k, height, ry, cov, hi) => {
      const i0 = Math.max(0, Math.floor((cx - R - x0) / texel)), i1 = Math.min(res - 1, Math.ceil((cx + R - x0) / texel));
      const j0 = Math.max(0, Math.floor((cz - R - z0) / texel)), j1 = Math.min(res - 1, Math.ceil((cz + R - z0) / texel));
      for (let j = j0; j <= j1; j++) {
        const wz = z0 + (j + 0.5) * texel - cz;
        for (let i = i0; i <= i1; i++) {
          const wx = x0 + (i + 0.5) * texel - cx;
          const rho2 = (wx * wx + wz * wz) / (R * R);
          if (rho2 >= 1) continue;
          const rho = Math.sqrt(rho2);
          const e = rho < 0.6 ? 1 : 1 - (rho - 0.6) / 0.4;
          const c = k * e * e * (3 - 2 * e);
          const q = j * res + i;
          cov[q] = 1 - (1 - cov[q]) * (1 - c);
          if (c > 0.05) hi[q] = Math.max(hi[q], height + ry * Math.sqrt(1 - rho2) * 0.85);
        }
      }
    };
    let i = 0, row = 0;
    const data = new Uint8Array(res * res * 4);
    return {
      isle: p.isle,
      /** Works for about `ms` milliseconds; returns the map when it is done. */
      step(ms) {
        const until = performance.now() + ms;
        while (i < n) {
          const end = Math.min(n, i + 16);
          for (; i < end; i++) {
            const x = crowns[i * 6], y = crowns[i * 6 + 1], z = crowns[i * 6 + 2], R = crowns[i * 6 + 3], Ry = crowns[i * 6 + 4], k = crowns[i * 6 + 5];
            stamp(x - SUN_RUN[0] * y, z - SUN_RUN[1] * y, R * 1.05, k, y, Ry, sun, entry);
            stamp(x, z, R, k, y, Ry, cover, top);
          }
          if (performance.now() > until) return null;
        }
        while (row < res) {
          const q1 = Math.min(res, row + 32) * res;
          for (let q = row * res; q < q1; q++) {
            data[q * 4] = Math.round(Math.min(1, sun[q]) * 255);
            data[q * 4 + 1] = Math.round(Math.min(1, entry[q] / 80) * 255);
            data[q * 4 + 2] = Math.round(Math.min(1, cover[q]) * 255);
            data[q * 4 + 3] = Math.round(Math.min(1, top[q] / 80) * 255);
          }
          row = Math.min(res, row + 32);
          if (performance.now() > until) return null;
        }
        const tex = new THREE.DataTexture(data, res, res, THREE.RGBAFormat, THREE.UnsignedByteType);
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.colorSpace = THREE.NoColorSpace;
        tex.needsUpdate = true;
        return { texture: tex, rect: new THREE.Vector4(x0, z0, 1 / size, 1 / size) };
      },
    };
  }
  const plantedOf = new Map(planted.map((p) => [p.isle, p]));
  function islandFor(x, z) {
    let best = null, bd = Infinity;
    for (const isle of islands) {
      const d = Math.hypot(x - isle.x, z - isle.z) - isle.r * 1.4;
      if (d < 90 && d < bd && plantedOf.get(isle)?.count) { bd = d; best = isle; }
    }
    return best;
  }

  const tEnd = performance.now();
  const loadMs = { shapes: tShapes - t0, plant: tPlant - tShapes, rest: tEnd - tPlant };
  if (FLAGS.debug) console.log(`[forest] ${total} trees, ${nTrunks} trunks; shapes ${loadMs.shapes.toFixed(1)} ms, planting ${loadMs.plant.toFixed(1)} ms, grids ${loadMs.rest.toFixed(1)} ms`);
  loadKit(onKit);

  let cpu = 0, frames = 0, cpuMax = 0;
  const pool = [];
  return {
    group,
    get ready() { return ready; },
    update(dt, time, camera) {
      if (!ready) return;
      const ts = performance.now();
      const p = camera.position;
      if ((p.x - last.x) ** 2 + (p.z - last.z) ** 2 > STEP * STEP) {
        last.copy(p);
        rebuild(p.x, p.z);
      }
      // the canopy map of the island you are on, made a slice at a time
      const isle = islandFor(p.x, p.z);
      if (isle !== current) {
        // fade the old one out before swapping
        mapFade = Math.max(0, mapFade - dt * 3);
        if (mapFade <= 0) {
          current = isle;
          const m = isle && maps.get(isle);
          if (m) { setCanopyTexture(m.texture); treeUniforms.canopyRect.value.copy(m.rect); }
          if (isle && !m && (!job || job.isle !== isle)) job = startMap(plantedOf.get(isle));
        }
      } else if (current) {
        if (!maps.has(current) && job && job.isle === current) {
          const out = job.step(1.2);
          if (out) {
            maps.set(current, out);
            job = null;
            setCanopyTexture(out.texture);
            treeUniforms.canopyRect.value.copy(out.rect);
          }
        }
        if (maps.has(current)) mapFade = Math.min(1, mapFade + dt * 2);
      }
      treeUniforms.canopyOn.value = mapFade;
      const spent = performance.now() - ts;
      cpu += spent;
      if (spent > cpuMax) cpuMax = spent;
      frames++;
    },
    casters: (isle) => {
      const c = shadows.get(isle);
      return c && (c.discs.length || c.lines.length) ? c : null;
    },
    trunksNear(x, z, radius, out) {
      let n = 0;
      const reach = radius + maxTrunk;
      const i0 = Math.max(0, Math.floor((x - reach - gx0) / TCELL)), i1 = Math.min(tw - 1, Math.floor((x + reach - gx0) / TCELL));
      const j0 = Math.max(0, Math.floor((z - reach - gz0) / TCELL)), j1 = Math.min(th - 1, Math.floor((z + reach - gz0) / TCELL));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const c = j * tw + i;
          for (let k = tStart[c]; k < tStart[c + 1]; k++) {
            const dx = trunkX[k] - x, dz = trunkZ[k] - z, rr = radius + trunkR[k];
            if (dx * dx + dz * dz > rr * rr) continue;
            // our own objects, never whatever the caller left in `out` (it pushes rocks and walls after us)
            let o = pool[n];
            if (!o) pool[n] = o = { x: 0, z: 0, r: 0 };
            o.x = trunkX[k]; o.z = trunkZ[k]; o.r = trunkR[k];
            out[n++] = o;
          }
        }
      }
      out.length = n;
      return out;
    },
    /** For tests and tuning. */
    stats() {
      const bySpecies = {};
      for (let i = 0; i < total; i++) bySpecies[names[TP[i]]] = (bySpecies[names[TP[i]]] ?? 0) + 1;
      return { trees: total, trunks: nTrunks, load: loadMs, kitMs, bySpecies, perIsland: planted.map((p) => p.count) };
    },
    /** Triangles really drawn (each tree's own shape only, as the shader collapses the rest) and draws. */
    drawn() {
      let tris = 0, submitted = 0, draws = 0;
      group.traverseVisible((o) => {
        if (!o.isMesh || !o.geometry.instanceCount) return;
        draws++;
        submitted += (o.geometry.index.count / 3) * o.geometry.instanceCount;
      });
      for (const L of lists) {
        if (!L) continue;
        for (const key of ['near', 'mid']) {
          const e = L[key];
          for (let j = 0; j < e.n; j++) tris += e.perVariant[Math.floor(e.iB.array[j * 4 + 3])] ?? 0;
        }
      }
      group.traverseVisible((o) => {
        if (o.isMesh && /-far/.test(o.name)) tris += (o.geometry.index.count / 3) * o.geometry.instanceCount;
      });
      return { draws, submitted, tris };
    },
    cpuStats() {
      const out = { frames, avgMs: frames ? cpu / frames : 0, maxMs: cpuMax, rebuilds, rebuildMs: rebuilds ? rebuildMs / rebuilds : 0 };
      cpu = 0; frames = 0; rebuilds = 0; rebuildMs = 0; cpuMax = 0;
      return out;
    },
  };
}
