// Every island's trees, as the owner's Isla Tormenta draws its forest: real meshes near (jungle-species.js,
// one atlas, one material lit by the sun and sky with real shadows), the same shapes simplified further out,
// and beyond that pictures of them (impostors, jungle-impostor.js). Where the trees stand is planted exactly as
// before (trees-place.js, with the old shapes' measures from trees-species.js): the same trunks to walk into,
// the same ground shade lists.
//
// The world is cut into 32 m cells. Each shape has a mesh per level of detail; their instance lists are
// refilled when the eye has moved a few metres or turned (cells out of view are skipped). The mid level also
// draws the sun's shadow map on land, so its list keeps every tree whose shadow can fall in the shadow box,
// seen or not. Each tree's level hands over to the next with a dither, in the shader, so nothing pops.
//
//   createForest(islands, { home }) -> { group, update(dt, time, camera), casters(isle), trunksNear(x, z, r, out) }
import * as THREE from 'three/webgpu';
import { TIER } from '../core/config.js';
import { SPECIES, shapeList, makeShape } from './trees-species.js';
import { plantIsland } from './trees-place.js';
import { JUNGLE } from './jungle-species.js';
import { jungleMaterial, impostorMaterial, jungleUniforms } from './jungle-material.js';
import { createImpostors, VIEWS, RING_UP } from './jungle-impostor.js';
import { LAND_SHADOW } from './jungle-shadow.js';

const DETAIL = TIER.treeDetail ?? 1;
const NEAR = TIER.treeNear ?? 30, MID = TIER.treeMid ?? 100;
// the far understory: bushes a tree, and where the real undergrowth (ground-plan.js, shrubs to 72 m) hands over to it
const UNDER_N = TIER.treeDetail >= 2 ? 3 : 2, UNDER_FROM = 66 * (TIER.plantRange ?? 1), UNDER_FADE = 16 * (TIER.plantRange ?? 1), UNDER_TO = 650; // past that a bush is under a pixel
const STEP = 4, PAD = STEP + 1, GRID = 32, HALF_DIAG = GRID * Math.SQRT1_2;
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- the kit (atlas and shapes), built once
let kitPromise = null;
/** The atlas texture and every shape, from a worker (or built here where there is none). */
export function jungleKit() {
  if (kitPromise) return kitPromise;
  const args = { atlasSize: TIER.treeDetail >= 2 ? 2048 : 1024, detail: DETAIL, barkUrl: new URL('./tex/bark.jpg', import.meta.url).href };
  kitPromise = new Promise((resolve, reject) => {
    const inPlace = () => import('./jungle-worker.js').then((m) => m.buildJungle(args)).then(resolve, reject);
    if (typeof Worker === 'undefined') { inPlace(); return; }
    let worker;
    try { worker = new Worker(new URL('./jungle-worker.js', import.meta.url), { type: 'module' }); } catch { inPlace(); return; }
    worker.onmessage = (e) => {
      worker.terminate();
      if (e.data.error) { console.warn('[jungle] worker failed, building here:', e.data.error); inPlace(); } else resolve(e.data);
    };
    worker.onerror = (e) => { e.preventDefault?.(); worker.terminate(); inPlace(); };
    worker.postMessage(args);
  }).then((kit) => {
    const size = kit.levels[0].width;
    const upload = (levels, colorSpace) => {
      const t = new THREE.DataTexture(levels[0].data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
      t.mipmaps = levels;
      t.generateMipmaps = false;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.anisotropy = DETAIL >= 2 ? 4 : 2;
      t.colorSpace = colorSpace;
      t.flipY = false;
      t.needsUpdate = true;
      return t;
    };
    // the painting, and the relief of what is painted (jungle-atlas.js deriveNormals)
    const atlas = upload(kit.levels, THREE.SRGBColorSpace);
    if (kit.normals) atlas.userData.normals = upload(kit.normals, THREE.NoColorSpace);
    return { ...kit, atlas };
  });
  return kitPromise;
}

/** A shape's vertex data as a geometry: instanced (stride floats per instance, attribute name -> offset) or plain. */
export function shapeGeometry(s, cap = 0, layout = null) {
  const g = cap ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
  const attrs = s.attrs ?? (s.attrs = {
    position: new THREE.BufferAttribute(s.position, 3), normal: new THREE.BufferAttribute(s.normal, 3), uv: new THREE.BufferAttribute(s.uv, 2),
    aCol: new THREE.BufferAttribute(s.col, 4), aWind: new THREE.BufferAttribute(s.wind, 4), aLeaf: new THREE.BufferAttribute(s.leaf, 4),
    index: new THREE.BufferAttribute(s.index, 1),
  });
  for (const k of ['position', 'normal', 'uv', 'aCol', 'aWind', 'aLeaf']) g.setAttribute(k, attrs[k]);
  g.setIndex(attrs.index);
  if (cap) {
    const [stride, names] = layout;
    // static: three's WebGPU backend re-uploads dynamic buffers in full every frame
    const data = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * stride), stride);
    names.forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(data, 4, i * 4)));
    g.instanceCount = 0;
    g.userData.data = data;
  }
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

/**
 *   group                      everything, to be added to the scene (hidden by the caller when under water)
 *   update(dt, time, camera)   called every frame
 *   casters(isle)              ground shadows for that island: { discs, lines } (island.js paints them where there are no real shadows)
 *   trunksNear(x, z, radius, out)  fills `out` with { x, z, r } for every trunk within `radius`
 *   setRenderer(renderer)      lets it take the pictures of far trees
 */
export function createForest(islands, { home } = {}) {
  void home;
  const t0 = performance.now();
  const group = new THREE.Group();
  group.name = 'forest';
  group.matrixAutoUpdate = false;

  // ---- planting, exactly as before
  const list = shapeList();
  const shapes = list.map((e) => ({ ...e, meta: makeShape(e).meta }));
  const index = {};
  shapes.forEach((s, i) => (index[s.species] ??= []).push(i));
  const names = Object.keys(SPECIES);
  const speciesId = Object.fromEntries(names.map((n, i) => [n, i]));
  const planted = islands.map((isle) => plantIsland(isle, shapes, index));
  const tPlant = performance.now();
  const shadows = new Map(planted.map((p) => [p.isle, p.casters]));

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

  // a grid over the world: which trees are in each cell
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
  // the tallest tree in each cell (a cell far below the eye's view can still hold a crown in it)
  const cells = [];
  for (let c = 0; c < gw * gh; c++) if (cellStart[c + 1] > cellStart[c]) cells.push(c);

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
  const pool = [];
  const loadMs = performance.now() - t0;

  // ---- meshes, once the kit is here
  let ready = false, renderer = null, impostors = null, farMesh = null;
  const kinds = []; // per jungle shape: { name, v, shapes: [near, mid], near, mid (lists), band, H }
  const TK = new Uint16Array(total); // each tree's jungle shape
  let UND = null, underMesh = null;
  const UOK = new Uint8Array(total);
  const INST = new Float32Array(total * 8); // its instance data, fitted to the old shape's height
  const IMP = new Float32Array(total * 4); // its impostor data: first frame, half width, foot, height
  let kitMs = 0;
  const bandFor = (name) => {
    const lod = SPECIES[name].lod ?? 1;
    const near = NEAR * Math.min(1.3, lod), mid = MID * Math.min(1.3, lod);
    return new THREE.Vector4(near, mid, Math.max(3, near * 0.14), Math.max(6, mid * 0.09));
  };
  const makeList = (geo, mat, name, order) => {
    const mesh = new THREE.Mesh(shapeGeometry(geo, 16, [8, ['iA', 'iB']]), mat);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    mesh.visible = false;
    group.add(mesh);
    return { mesh, geo, cap: 16, n: 0, stage: new Float32Array(16 * 8) };
  };

  jungleKit().then((kit) => {
    const tk = performance.now();
    const mats = [0, 1].map((l) => jungleMaterial(kit.atlas, l));
    const byName = new Map();
    for (const s of kit.shapes) {
      const key = `${s.name}:${s.v}`;
      let k = byName.get(key);
      if (k === undefined) {
        k = kinds.length;
        byName.set(key, k);
        kinds.push({ name: s.name, v: s.v, shapes: [], band: bandFor(s.name) });
      }
      kinds[k].shapes[s.lod] = s;
    }
    for (const K of kinds) {
      K.H = K.shapes[0].bounds.y1;
      K.near = makeList(K.shapes[0], mats[0], `jungle-${K.name}-${K.v}-near`, -30);
      K.mid = makeList(K.shapes[1], mats[1], `jungle-${K.name}-${K.v}-mid`, -20);
      for (const L of [K.near, K.mid]) { L.mesh.userData.band = K.band; L.mesh.receiveShadow = TIER.landShadow > 0; }
    }
    // every tree: its jungle shape, and its size fitted to its old shape's height
    for (let i = 0; i < total; i++) {
      const old = shapes[TS[i]], J = JUNGLE[old.species];
      const n = J.variants[DETAIL];
      const k = byName.get(`${old.species}:${J.pick(old.variant, n)}`);
      TK[i] = k;
      const K = kinds[k];
      const fit = J.byMeta && n > old.variant ? 1 : old.meta.height / Math.max(0.5, K.H);
      const o = i * 8;
      INST.set([T[o], T[o + 1], T[o + 2], T[o + 3], T[o + 4] * fit, T[o + 5] * fit, T[o + 6], T[o + 7]], o);
    }
    // far trees
    if (TIER.impostor > 0) {
      impostors = createImpostors(kinds.map((K) => ({ geometry: shapeGeometry(K.shapes[0]), bounds: K.shapes[0].bounds })), kit.atlas, TIER.impostor);
      for (let i = 0; i < total; i++) {
        const K = kinds[TK[i]], b = K.shapes[0].bounds;
        const y0 = Math.min(0, b.y0) - 0.1, y1 = b.y1 * 1.02 + 0.05;
        IMP.set([impostors.first(TK[i]), b.r * 1.04 + 0.05, y0, y1 - y0], i * 4);
      }
      const g = new THREE.InstancedBufferGeometry();
      // a quad for each ring of pictures: corners x, y -1..1, z the ring (see impostorMaterial)
      const corners = [], idx = [];
      for (let r = 0; r < 3; r++) {
        corners.push(-1, -1, r, 1, -1, r, 1, 1, r, -1, 1, r);
        idx.push(r * 4, r * 4 + 1, r * 4 + 2, r * 4, r * 4 + 2, r * 4 + 3);
      }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(corners), 3));
      g.setIndex(idx);
      const cap = Math.max(16, total);
      const data = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * 12), 12);
      ['iA', 'iB', 'iC'].forEach((n, j) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(data, 4, j * 4)));
      g.instanceCount = 0;
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      farMesh = new THREE.Mesh(g, impostorMaterial({ colour: impostors.colour, normal: impostors.normal, cols: impostors.cols, rows: impostors.rows, views: VIEWS, ringUp: RING_UP }));
      farMesh.name = 'jungle-far';
      farMesh.frustumCulled = false;
      farMesh.matrixAutoUpdate = false;
      farMesh.renderOrder = -10;
      farMesh.visible = false;
      farMesh.userData.band = new THREE.Vector4(NEAR, MID, 4, 10);
      farMesh.userData.data = data;
      farMesh.userData.cap = cap;
      group.add(farMesh);
      // The far understory. The real undergrowth is only planted round the eye, and past it a forest would be
      // bare trunks over soil you can see straight through. So every forest tree stands in a few bushes drawn
      // as pictures, from where the real shrubs end: from the sea the island's edge is a wall of green.
      const bushKinds = ['scaevola', 'hibiscus', 'heliotrope'].flatMap((nm) => kinds.map((K, k) => (K.name === nm ? k : -1)).filter((k) => k >= 0));
      const OPEN = new Set(['coconut', 'casuarina', 'mangrove', 'pandanus', 'scaevola', 'heliotrope', 'hibiscus']);
      if (bushKinds.length && UNDER_N > 0) {
        UND = new Float32Array(total * UNDER_N * 12);
        const hash = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
        for (let i = 0; i < total; i++) {
          const o = i * 8;
          UOK[i] = OPEN.has(kinds[TK[i]].name) ? 0 : 1;
          for (let u = 0; u < UNDER_N; u++) {
            const k = bushKinds[Math.floor(hash(i, u + 1) * bushKinds.length) % bushKinds.length], b = kinds[k].shapes[0].bounds;
            const a = hash(i, u + 7) * TAU, r = 1.6 + 5.2 * hash(i, u + 13);
            const h = 3.2 + 3.6 * hash(i, u + 19), sc = h / Math.max(0.5, b.y1);
            const y0 = Math.min(0, b.y0) - 0.1, y1 = b.y1 * 1.02 + 0.05;
            // sunk a little, so a bush on a slope still meets the ground
            UND.set([T[o] + Math.cos(a) * r, T[o + 1] - 0.12 * h, T[o + 2] + Math.sin(a) * r, a, sc * 1.25, sc, INST[o + 6], INST[o + 7],
              impostors.first(k), b.r * 1.04 + 0.05, y0, y1 - y0], (i * UNDER_N + u) * 12);
          }
        }
        const ug = new THREE.InstancedBufferGeometry();
        ug.setAttribute('position', g.getAttribute('position'));
        ug.setIndex(g.getIndex());
        const udata = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * UNDER_N * 12), 12);
        ['iA', 'iB', 'iC'].forEach((n, j) => ug.setAttribute(n, new THREE.InterleavedBufferAttribute(udata, 4, j * 4)));
        ug.instanceCount = 0;
        ug.boundingSphere = g.boundingSphere;
        underMesh = new THREE.Mesh(ug, farMesh.material);
        underMesh.name = 'jungle-far-understory';
        underMesh.frustumCulled = false;
        underMesh.matrixAutoUpdate = false;
        underMesh.renderOrder = -9;
        underMesh.visible = false;
        underMesh.userData.band = new THREE.Vector4(NEAR, UNDER_FROM, 4, UNDER_FADE);
        underMesh.userData.data = udata;
        group.add(underMesh);
      }
    }
    kitMs = performance.now() - tk;
    ready = true;
    lastNear.set(1e9, 0, 0);
    lastFar.set(1e9, 0, 0);
  }).catch((e) => console.error('[jungle] could not build the trees', e));

  // ---- choosing what is drawn
  const lastNear = new THREE.Vector3(1e9, 0, 0), lastFar = new THREE.Vector3(1e9, 0, 0);
  let yawNear = 0, yawFar = 0, downNear = false, shadeOn = false;
  const lastShade = new THREE.Vector3(), lastEye = new THREE.Vector3(1e9, 0, 0);
  const fwd = new THREE.Vector3();
  let rebuilds = 0, rebuildMs = 0, cpu = 0, cpuMax = 0, frames = 0;

  const push = (L, i) => {
    if (L.n >= L.cap) {
      L.cap *= 2;
      const s = new Float32Array(L.cap * 8);
      s.set(L.stage);
      L.stage = s;
    }
    L.stage.set(INST.subarray(i * 8, i * 8 + 8), L.n * 8);
    L.n++;
  };
  const upload = (L) => {
    const g = L.mesh.geometry;
    if (g.userData.data.array.length < L.n * 8) {
      const old = g;
      L.mesh.geometry = shapeGeometry(L.geo, L.cap, [8, ['iA', 'iB']]);
      old.dispose();
    }
    const data = L.mesh.geometry.userData.data;
    data.array.set(L.stage.subarray(0, L.n * 8));
    data.clearUpdateRanges();
    data.addUpdateRange(0, Math.max(1, L.n) * 8);
    data.needsUpdate = true;
    L.mesh.geometry.instanceCount = L.n;
    L.mesh.visible = L.n > 0;
  };
  const angleOff = (dx, dz, yaw) => {
    let diff = Math.abs(Math.atan2(dz, dx) - yaw) % TAU;
    return diff > Math.PI ? TAU - diff : diff;
  };

  function rebuildNear(eye, yaw, cone, full) {
    const t = performance.now();
    for (const K of kinds) { K.near.n = 0; K.mid.n = 0; }
    const reach = MID * 1.3 + PAD;
    const sc = LAND_SHADOW.centre, castR = LAND_SHADOW.on ? LAND_SHADOW.box * 1.45 + 8 : -1;
    const i0 = Math.max(0, Math.floor((eye.x - reach - gx0) / GRID)), i1 = Math.min(gw - 1, Math.floor((eye.x + reach - gx0) / GRID));
    const j0 = Math.max(0, Math.floor((eye.z - reach - gz0) / GRID)), j1 = Math.min(gh - 1, Math.floor((eye.z + reach - gz0) / GRID));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const c = j * gw + i;
        if (cellStart[c + 1] === cellStart[c]) continue;
        const cx = gx0 + (i + 0.5) * GRID, cz = gz0 + (j + 0.5) * GRID;
        const dx = cx - eye.x, dz = cz - eye.z, dc = Math.hypot(dx, dz);
        if (dc - HALF_DIAG > reach) continue;
        const seen = full || dc < 24 || angleOff(dx, dz, yaw) < cone + Math.atan(HALF_DIAG / dc);
        const castable = castR > 0 && Math.hypot(cx - sc.x, cz - sc.z) < castR + HALF_DIAG;
        if (!seen && !castable) continue;
        for (let q = cellStart[c]; q < cellStart[c + 1]; q++) {
          const it = cellItems[q], o = it * 8;
          const K = kinds[TK[it]], B = K.band;
          let mid = false;
          if (seen) {
            const d = Math.hypot(T[o] - eye.x, T[o + 1] - eye.y, T[o + 2] - eye.z);
            if (d < B.x + PAD) push(K.near, it);
            mid = d > B.x - B.z - PAD && d < B.y + PAD;
          }
          // the mid level draws every tree that can cast into the shadow box into the shadow map
          if (mid || (castable && Math.hypot(T[o] - sc.x, T[o + 2] - sc.z) < castR)) push(K.mid, it);
        }
      }
    }
    for (const K of kinds) { upload(K.near); upload(K.mid); K.mid.mesh.castShadow = castR > 0; }
    jungleUniforms.cast.value.set(sc.x, sc.z, castR);
    rebuilds++;
    rebuildMs += performance.now() - t;
  }

  function rebuildFar(eye, yaw, cone, full) {
    const data = farMesh.userData.data, A = data.array;
    const UA = underMesh ? underMesh.userData.data.array : null, uCut = UNDER_FROM - UNDER_FADE - 2 * PAD - 12;
    let n = 0, un = 0;
    for (const c of cells) {
      const i = c % gw, j = Math.floor(c / gw);
      const cx = gx0 + (i + 0.5) * GRID, cz = gz0 + (j + 0.5) * GRID;
      const dx = cx - eye.x, dz = cz - eye.z, dc = Math.hypot(dx, dz);
      if (dc + HALF_DIAG < NEAR * 0.6) continue;
      if (!full && dc > 30 && angleOff(dx, dz, yaw) > cone + Math.atan(HALF_DIAG / dc)) continue;
      for (let q = cellStart[c]; q < cellStart[c + 1]; q++) {
        const it = cellItems[q], o = it * 8;
        const B = kinds[TK[it]].band;
        const d = Math.hypot(T[o] - eye.x, T[o + 1] - eye.y, T[o + 2] - eye.z);
        if (UA && UOK[it] && d > uCut && d < UNDER_TO) { UA.set(UND.subarray(it * UNDER_N * 12, (it + 1) * UNDER_N * 12), un * 12); un += UNDER_N; }
        if (d < B.y - B.w - 2 * PAD - 12) continue;
        A.set(INST.subarray(o, o + 8), n * 12);
        A.set(IMP.subarray(it * 4, it * 4 + 4), n * 12 + 8);
        n++;
      }
    }
    data.clearUpdateRanges();
    data.addUpdateRange(0, Math.max(1, n) * 12);
    data.needsUpdate = true;
    farMesh.geometry.instanceCount = n;
    farMesh.visible = n > 0 && impostors.done;
    if (underMesh) {
      const ud = underMesh.userData.data;
      ud.clearUpdateRanges();
      ud.addUpdateRange(0, Math.max(1, un) * 12);
      ud.needsUpdate = true;
      underMesh.geometry.instanceCount = un;
      underMesh.visible = un > 0 && impostors.done;
    }
  }

  // the canopy round the eye: how closed in the forest is, for its haze
  let canopy = 0;
  function canopyAt(eye) {
    let cover = 0;
    const r = 22;
    const i0 = Math.max(0, Math.floor((eye.x - r - gx0) / GRID)), i1 = Math.min(gw - 1, Math.floor((eye.x + r - gx0) / GRID));
    const j0 = Math.max(0, Math.floor((eye.z - r - gz0) / GRID)), j1 = Math.min(gh - 1, Math.floor((eye.z + r - gz0) / GRID));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * gw + i;
      for (let q = cellStart[c]; q < cellStart[c + 1]; q++) {
        const o = cellItems[q] * 8;
        const d = Math.hypot(T[o] - eye.x, T[o + 2] - eye.z);
        if (d > r) continue;
        const h = INST[o + 5] * (kinds[TK[cellItems[q]]]?.H ?? 8);
        // a tree counts by how much of the sky over you its crown covers
        if (h > eye.y - T[o + 1] + 2) cover += Math.min(1, (h * h) / 400) * (1 - d / r);
      }
    }
    return Math.min(1, cover / 14);
  }

  return {
    group,
    get ready() { return ready; },
    setRenderer(r) { renderer = r; },
    update(dt, time, camera) {
      if (!ready) return;
      const ts = performance.now();
      const eye = camera.position;
      jungleUniforms.eye.value.copy(eye);
      jungleUniforms.fakeShade.value = LAND_SHADOW.on ? 0 : 1;
      // the pictures of far trees, a few at a time
      if (impostors && !impostors.done && renderer) {
        impostors.step(renderer, 6);
        if (impostors.done) lastFar.set(1e9, 0, 0);
      }
      camera.getWorldDirection(fwd);
      const yaw = Math.atan2(fwd.z, fwd.x);
      const down = fwd.y < -0.6;
      const halfH = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
      const cone = Math.min(Math.PI, halfH + 0.4 + (down ? 0.8 : 0));
      const full = cone >= Math.PI - 1e-3;
      const turned = (a, b) => { const d = Math.abs(a - b) % TAU; return d > Math.PI ? TAU - d : d; };
      const shade = LAND_SHADOW.on ? LAND_SHADOW.centre : null;
      if (eye.distanceToSquared(lastNear) > STEP * STEP || turned(yaw, yawNear) > 0.2 || down !== downNear || !!shade !== shadeOn ||
        (shade && shade.distanceToSquared(lastShade) > 36)) {
        lastNear.copy(eye); yawNear = yaw; downNear = down; shadeOn = !!shade;
        if (shade) lastShade.copy(shade);
        rebuildNear(eye, yaw, cone, full);
        canopy = canopyAt(eye);
      }
      if (farMesh && impostors.done && (eye.distanceToSquared(lastFar) > 12 * 12 || turned(yaw, yawFar) > 0.3)) {
        lastFar.copy(eye); yawFar = yaw;
        rebuildFar(eye, yaw, cone, full);
      }
      // haze under the canopy (eased, so walking in under the trees closes the view gradually; at once after a jump)
      const want = canopy * 0.012;
      const jumped = eye.distanceToSquared(lastEye) > 15 * 15;
      jungleUniforms.haze.value += (want - jungleUniforms.haze.value) * (jumped ? 1 : Math.min(1, dt * 1.5));
      lastEye.copy(eye);
      const spent = performance.now() - ts;
      cpu += spent; cpuMax = Math.max(cpuMax, spent); frames++;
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
      return { trees: total, trunks: nTrunks, load: { plant: tPlant - t0, total: loadMs }, kitMs, shapes: kinds.length, impostors: impostors && { done: impostors.done, w: impostors.width, h: impostors.height }, bySpecies, perIsland: planted.map((p) => p.count) };
    },
    /** Draws and triangles submitted (all drawn: no shape draws another's vertices), main view and shadow map. */
    drawn() {
      let draws = 0, submitted = 0, cast = 0, castDraws = 0;
      group.traverse((o) => {
        if (!o.isMesh || !o.visible || !o.geometry.instanceCount) return;
        const tris = (o.geometry.index.count / 3) * o.geometry.instanceCount;
        draws++; submitted += tris;
        if (o.castShadow) { castDraws++; cast += tris; }
      });
      return { draws, submitted, tris: submitted, castDraws, cast };
    },
    cpuStats() {
      const out = { frames, avgMs: frames ? cpu / frames : 0, maxMs: cpuMax, rebuilds, rebuildMs: rebuilds ? rebuildMs / rebuilds : 0 };
      cpu = 0; frames = 0; rebuilds = 0; rebuildMs = 0; cpuMax = 0;
      return out;
    },
    /** For tools: the nearest tree of a species to (x, z), as { x, y, z, yaw, w, h (scales), height (m) }. */
    nearestTree(name, x, z) {
      let best = -1, bd = Infinity;
      for (let i = 0; i < total; i++) {
        if (!ready || kinds[TK[i]].name !== name) continue;
        const d = (T[i * 8] - x) ** 2 + (T[i * 8 + 2] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0) return null;
      const o = best * 8;
      return { x: INST[o], y: INST[o + 1], z: INST[o + 2], yaw: INST[o + 3], w: INST[o + 4], h: INST[o + 5], height: INST[o + 5] * kinds[TK[best]].H };
    },
    /** For tools: the jungle's own parts. */
    get kinds() { return kinds; },
    get impostors() { return impostors; },
    get canopy() { return canopy; },
  };
}
