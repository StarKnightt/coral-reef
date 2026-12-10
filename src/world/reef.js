// Plants the reef and keeps it cheap. Colonies are placed once, deterministically; every few frames each one
// is given a level of detail by distance and dropped if it is out of view.
import * as THREE from 'three/webgpu';
import { rng, clamp, smooth } from '../core/noise.js';
import { BOMMIES, seabed, seabedNormal, reefness, pathDistance } from './layout.js';
import * as kit from './corals.js';
import { standBoost } from './stands.js';
import { createCoralMaterials } from './coral-materials.js';
import { SHADOW_LAYER } from '../core/config.js';

const SPECIES = {
  staghorn: { variants: 4, material: 'branching', foot: 0.42, reach: 0.9, far: 75, tilt: 0.5,
    colors: ['#bd9a62', '#d4b274', '#9ca262', '#c8ae80', '#e0c88c', '#a8885a'] },
  table: { variants: 3, material: 'branching', foot: 0.66, reach: 1.1, far: 80, tilt: 0.25,
    colors: ['#c3b468', '#dc8c46', '#a8a45e', '#cba676', '#94ac64', '#bc8050'] },
  digitate: { variants: 4, material: 'branching', foot: 0.25, reach: 0.4, far: 52, tilt: 0.7,
    colors: ['#cba68c', '#c2a06c', '#e6a8cc', '#a8b464', '#c488d8', '#ecc876', '#8ea6e4', '#c8a060', '#d48cc0'] },
  cauliflower: { variants: 3, material: 'branching', foot: 0.23, reach: 0.36, far: 52, tilt: 0.7,
    colors: ['#ee9cb4', '#e48ca0', '#d4a476', '#f2b486', '#c0ac72', '#de7cae', '#b4a466'] },
  brain: { variants: 3, material: 'brain', foot: 0.46, reach: 0.65, far: 70, tilt: 0.6,
    colors: ['#d89a50', '#c0a44c', '#98a25c', '#cc8446', '#bc8a6c'] },
  boulder: { variants: 4, material: 'knobby', foot: 0.42, reach: 0.65, far: 75, tilt: 0.55,
    colors: ['#c8b680', '#9ea274', '#d6b470', '#bc96a4', '#d0c89c', '#a68c5c', '#cc9c64'] },
  leather: { variants: 2, material: 'leather', foot: 0.36, reach: 0.55, far: 55, tilt: 0.4,
    colors: ['#c0a45c', '#d0ac6c', '#98a068', '#d0a478', '#b48490'] },
  fan: { variants: 3, material: 'fan', foot: 0.28, reach: 1.1, far: 60, tilt: 0.2,
    colors: ['#d89040', '#dcac4c', '#b45c46', '#a45074', '#ccb460', '#86609c', '#cc8044'] },
  tubes: { variants: 3, material: 'sponge', foot: 0.2, reach: 0.6, far: 48, tilt: 0.5,
    colors: ['#9064b8', '#da9e34', '#d06c38', '#5c7cc0', '#c4506c', '#8856a8'] },
  crust: { variants: 4, material: 'knobby', foot: 0.2, reach: 0.28, far: 34, tilt: 1.0,
    colors: ['#cc688c', '#d4a042', '#8c9c52', '#ac664a', '#b88abc', '#d2c094', '#6c9678', '#c4523e'] },
  rubble: { variants: 3, material: 'knobby', foot: 0.1, reach: 0.18, far: 30, tilt: 1.0,
    colors: ['#bdb599', '#9e9a78', '#a8908e', '#d2cab0', '#8d9064', '#b8a374'] },
  starfish: { variants: 2, material: 'starfish', foot: 0.16, reach: 0.18, far: 24, tilt: 1.0, lods: 1,
    colors: ['#2b54cc', '#2f62d6', '#2a4ac0', '#d6492c'] },
};

const RECIPES = {
  garden: { table: 1.4, staghorn: 1.6, digitate: 3, cauliflower: 2.6, brain: 1, boulder: 1.6, leather: 1.1, tubes: 0.8, fan: 0.5 },
  staghorn: { staghorn: 6, digitate: 2.2, cauliflower: 1.3, table: 0.8, boulder: 1, brain: 0.4 },
  table: { table: 3.6, digitate: 2.6, brain: 0.8, boulder: 1.6, cauliflower: 1.4, staghorn: 0.6, leather: 0.5 },
  fans: { fan: 3, tubes: 2.4, leather: 1.4, cauliflower: 1.6, digitate: 1.2, boulder: 1.4, staghorn: 0.5 },
  anemone: { boulder: 2.2, digitate: 2.4, cauliflower: 2, brain: 1, tubes: 0.6, leather: 0.8 },
  parrot: { boulder: 5, digitate: 1.8, brain: 2, cauliflower: 1, table: 0.4 },
  patch: { boulder: 1.6, digitate: 3.2, cauliflower: 2.4, brain: 0.6, staghorn: 1.2, table: 0.7, leather: 0.5, fan: 0.25, tubes: 0.5 },
};

/** Spots kept clear for anemones (and the creatures that live in them): x, z, radius. */
export const CLEARINGS = [
  [-1.9, 5.05, 0.65],
  [11.4, -18.2, 0.9],
];

const UP = new THREE.Vector3(0, 1, 0);

export function createReef({ lodNear = 11, lodMid = 26, density = 1 } = {}) {
  const materials = createCoralMaterials();
  const r = rng(4096);

  // ---------- geometry ----------
  const species = {};
  let seedBase = 100;
  for (const [name, def] of Object.entries(SPECIES)) {
    const lods = def.lods ?? 3;
    const variants = [];
    for (let v = 0; v < def.variants; v++) {
      const seed = (seedBase += 17);
      variants.push({ geometries: Array.from({ length: lods }, (_, l) => kit[name === 'fan' ? 'seaFan' : name](seed, l)), items: [] });
    }
    species[name] = { ...def, name, lods, variants, palette: def.colors.map((c) => new THREE.Color(c)) };
  }

  // ---------- placement ----------
  const cell = 1.2;
  const hash = new Map();
  const lowHash = new Map();
  const key = (i, j) => i * 4096 + j;
  const fits = (x, z, foot, squeeze, layer = hash) => {
    const ci = Math.floor(x / cell), cj = Math.floor(z / cell);
    for (let i = ci - 1; i <= ci + 1; i++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        for (const o of layer.get(key(i, j)) ?? []) {
          const d = (foot + o.foot) * squeeze;
          if ((x - o.x) ** 2 + (z - o.z) ** 2 < d * d) return false;
        }
      }
    }
    return true;
  };
  const remember = (x, z, foot, layer = hash) => {
    const k = key(Math.floor(x / cell), Math.floor(z / cell));
    if (!layer.has(k)) layer.set(k, []);
    layer.get(k).push({ x, z, foot });
  };
  const low = new Set(['crust', 'rubble']);
  const inClearing = (x, z, foot) => CLEARINGS.some(([cx, cz, cr]) => Math.hypot(x - cx, z - cz) < cr + foot * 0.5);

  const normal = new THREE.Vector3(), up = new THREE.Vector3(), q = new THREE.Quaternion(), yawQ = new THREE.Quaternion();
  const colour = new THREE.Color();
  const placed = [];

  function plant(name, x, z, { scale = 1, yaw = r() * Math.PI * 2, sink = 0.07, colorIndex, lift = 0 } = {}) {
    const s = species[name];
    const y = seabed(x, z);
    seabedNormal(x, z, normal);
    up.copy(UP).lerp(normal, s.tilt).normalize();
    q.setFromUnitVectors(UP, up);
    yawQ.setFromAxisAngle(UP, yaw);
    q.multiply(yawQ);
    const variant = s.variants[Math.floor(r() * s.variants.length)];
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y - sink * scale + lift, z), q, new THREE.Vector3(scale, scale * r.range(0.85, 1.15), scale));
    colour.copy(s.palette[colorIndex ?? Math.floor(r() * s.palette.length)]);
    colour.offsetHSL(r.range(-0.018, 0.018), r.range(-0.08, 0.08), r.range(-0.05, 0.05));
    const item = {
      matrix: Float32Array.from(matrix.elements),
      tint: [colour.r, colour.g, colour.b],
      phase: r() * Math.PI * 2,
      x, y: y + s.reach * scale * 0.35, z,
      radius: s.reach * scale,
    };
    variant.items.push(item);
    placed.push({ name, x, y, z, scale, tint: item.tint });
    return item;
  }

  // a kind from the recipe, favouring whichever has a stand of its own at (x, z) (stands.js)
  const pick = (weights, filter, x, z) => {
    const entries = Object.entries(weights).filter(([n]) => !filter || filter(n)).map(([n, w]) => [n, w * standBoost(n, x, z, 11)]);
    let total = 0;
    for (const [, w] of entries) total += w;
    let at = r() * total;
    for (const [n, w] of entries) { at -= w; if (at <= 0) return n; }
    return entries[0][0];
  };

  const BIG = new Set(['table', 'staghorn', 'boulder', 'brain', 'leather', 'fan']);

  function colonise(recipe, sampler, attempts, { filter, scale: [lo, hi], squeeze, keepPath = 1.15, minReef = 0.3 }) {
    let made = 0;
    for (let i = 0; i < attempts; i++) {
      const [x, z, centrality] = sampler();
      const name = pick(recipe, filter, x, z);
      const s = species[name];
      const scale = lo + (hi - lo) * Math.pow(r(), 1.7) * (0.65 + 0.5 * centrality);
      const foot = s.foot * scale;
      if (pathDistance(x, z) < keepPath + foot * 0.4) continue;
      if (reefness(x, z) < minReef) continue;
      if (inClearing(x, z, foot)) continue;
      // crusts and rubble tuck in under other colonies, so they only keep clear of each other
      const layer = low.has(name) ? lowHash : hash;
      if (!fits(x, z, foot, squeeze, layer)) continue;
      remember(x, z, foot, layer);
      let yaw;
      if (name === 'fan') yaw = r.range(-0.7, 0.7) + (r() < 0.5 ? 0 : Math.PI) + 0.55; // fans stand across one current
      plant(name, x, z, { scale, yaw });
      made++;
    }
    return made;
  }

  // ---------- the first frame, composed by hand ----------
  const hand = (name, x, z, opts) => {
    remember(x, z, species[name].foot * (opts?.scale ?? 1) * 0.8);
    return plant(name, x, z, opts);
  };
  // right bommie: a broad table coral over an orange one, a fan standing behind, brain coral at its foot
  hand('table', 3.15, 2.0, { scale: 1.25, colorIndex: 0, lift: 0.12 });
  hand('table', 4.6, 3.1, { scale: 0.95, colorIndex: 1, lift: 0.05 });
  hand('fan', 4.3, -0.6, { scale: 1.5, yaw: -0.35, colorIndex: 0 });
  hand('fan', 5.3, -1.5, { scale: 1.1, yaw: 0.2, colorIndex: 2 });
  hand('brain', 2.35, 3.7, { scale: 1.0, colorIndex: 0 });
  hand('cauliflower', 2.9, 3.0, { scale: 1.5, colorIndex: 0, lift: 0.06 });
  hand('digitate', 2.1, 2.6, { scale: 1.35, colorIndex: 4 });
  hand('tubes', 3.9, 4.0, { scale: 1.1, colorIndex: 0 });
  hand('staghorn', 3.4, -1.9, { scale: 1.35, colorIndex: 4 });
  // left bommie: the anemone sits in a nest of coral, staghorn behind
  hand('staghorn', -4.4, 1.3, { scale: 1.5, colorIndex: 1 });
  hand('staghorn', -5.2, 3.1, { scale: 1.15, colorIndex: 2 });
  hand('cauliflower', -2.0, 2.2, { scale: 1.3, colorIndex: 5, lift: 0.04 });
  hand('boulder', -3.9, 4.2, { scale: 1.1, colorIndex: 2 });
  hand('brain', -2.9, 3.6, { scale: 0.8, colorIndex: 2 });
  hand('digitate', -2.55, 5.65, { scale: 0.9, colorIndex: 0, lift: 0.03 });
  hand('cauliflower', -1.25, 4.55, { scale: 0.85, colorIndex: 5 });
  hand('tubes', -2.9, 4.75, { scale: 0.85, colorIndex: 1 });
  hand('digitate', 2.75, 5.9, { scale: 1.2, colorIndex: 5, lift: 0.04 });
  hand('cauliflower', 3.6, 5.15, { scale: 1.2, colorIndex: 2, lift: 0.04 });
  hand('brain', 2.45, 5.05, { scale: 0.62, colorIndex: 1 });
  hand('table', -4.8, -0.4, { scale: 0.9, colorIndex: 3, lift: 0.2 });
  hand('leather', -2.3, 1.0, { scale: 1.1, colorIndex: 1 });
  hand('digitate', -3.7, 2.9, { scale: 1.2, colorIndex: 6 });
  // colour where the first frame needs it
  hand('cauliflower', -3.2, 5.7, { scale: 1.25, colorIndex: 3, lift: 0.05 });
  hand('digitate', 1.9, 4.3, { scale: 1.05, colorIndex: 2, lift: 0.04 });
  hand('cauliflower', 2.05, 5.75, { scale: 1.1, colorIndex: 5, lift: 0.04 });
  hand('digitate', -2.2, 3.5, { scale: 1.05, colorIndex: 4, lift: 0.06 });
  hand('fan', -4.6, 2.2, { scale: 0.85, yaw: 0.5, colorIndex: 3 });
  hand('starfish', -1.35, 5.2, { scale: 1.1, colorIndex: 0, sink: -0.02 });
  hand('starfish', 1.25, 1.4, { scale: 0.9, colorIndex: 1, sink: -0.02 });

  // the wall by the drop-off: big gorgonians turned to the current, yellow against the blue
  hand('fan', -29.7, -30.4, { scale: 2.1, yaw: 2.2, colorIndex: 1, lift: 0.05 });
  hand('fan', -30.6, -33.0, { scale: 1.55, yaw: 2.5, colorIndex: 0 });
  hand('fan', -28.9, -28.0, { scale: 1.2, yaw: 1.9, colorIndex: 3 });
  hand('fan', -31.8, -27.4, { scale: 1.8, yaw: 2.1, colorIndex: 6 });

  // ---------- bommies ----------
  for (const b of BOMMIES) {
    const sampler = () => {
      const a = r() * Math.PI * 2, d = Math.pow(r(), 0.62) * b.r * 1.28;
      return [b.x + Math.cos(a) * d, b.z + Math.sin(a) * d, clamp(1 - d / b.r)];
    };
    const area = Math.PI * (b.r * 1.15) ** 2;
    const recipe = RECIPES[b.kind];
    colonise(recipe, sampler, Math.round(area * 5 * density), { filter: (n) => BIG.has(n), scale: [0.6, 1.5], squeeze: 0.72 });
    colonise(recipe, sampler, Math.round(area * 9 * density), { filter: (n) => !BIG.has(n), scale: [0.6, 1.5], squeeze: 0.66 });
    // small colonies fill the cracks, then rubble
    colonise(recipe, sampler, Math.round(area * 10 * density), { filter: (n) => !BIG.has(n) || n === 'boulder', scale: [0.34, 0.65], squeeze: 0.46 });
    colonise({ crust: 1 }, sampler, Math.round(area * 15 * density), { scale: [0.55, 1.7], squeeze: 0.25, keepPath: 0.95, minReef: 0.3 });
    colonise({ rubble: 1 }, sampler, Math.round(area * 3.5 * density), { scale: [0.5, 1.6], squeeze: 0.45, keepPath: 0.7, minReef: 0.2 });
    colonise({ starfish: 1 }, sampler, 2, { scale: [0.7, 1.1], squeeze: 0.3, keepPath: 0.9, minReef: 0.2 });
  }

  // ---------- reef patches between the bommies ----------
  const field = () => [r.range(-34, 36), r.range(-76, 38), r() * 0.5];
  colonise(RECIPES.patch, field, Math.round(11000 * density), { scale: [0.45, 1.15], squeeze: 0.75, minReef: 0.55 });
  colonise({ rubble: 1 }, field, Math.round(9000 * density), { scale: [0.4, 1.4], squeeze: 0.4, keepPath: 0.5, minReef: 0.25 });
  // loose rubble and shells along the edges of the sand channel
  colonise({ rubble: 1 }, () => [r.range(-30, 20), r.range(-45, 14), 0], Math.round(2600 * density), { scale: [0.16, 0.45], squeeze: 0.5, keepPath: 0.1, minReef: 0 });

  // ---------- instanced meshes ----------
  const group = new THREE.Group();
  group.name = 'reef';
  const batches = [];
  for (const s of Object.values(species)) {
    const material = materials[s.material];
    for (const v of s.variants) {
      const n = v.items.length;
      if (!n) continue;
      const casts = s.name !== 'rubble' && s.name !== 'crust' && s.name !== 'fan';
      const meshes = v.geometries.map((geometry, lod) => {
        const tint = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        const phase = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
        geometry.setAttribute('aTint', tint);
        geometry.setAttribute('aSeed', phase);
        const mesh = new THREE.InstancedMesh(geometry, material, n);
        // Not DynamicDrawUsage: three's WebGPU renderer re-uploads every dynamic attribute in full on every
        // frame, which was most of the frame. Static buffers go up only when cull() marks them changed.
        mesh.frustumCulled = false;
        // the nearest level is drawn in full detail but does not cast: its shadow comes from a stand-in below
        mesh.castShadow = lod === 1 && casts;
        mesh.receiveShadow = true;
        mesh.count = 0;
        mesh.visible = false;
        mesh.name = `${s.name}-${lod}`;
        group.add(mesh);
        return mesh;
      });
      // A shadow does not show the difference between a colony's full detail and its middle level, but the
      // shadow pass pays for every triangle. So the nearest colonies cast through a copy of the middle level
      // that only the sun's shadow camera can see.
      let shade = null;
      if (casts && meshes.length > 1) {
        const geometry = v.geometries[1].clone();
        geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
        geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
        shade = new THREE.InstancedMesh(geometry, material, n);
        shade.frustumCulled = false;
        shade.castShadow = true;
        shade.receiveShadow = false;
        shade.layers.set(SHADOW_LAYER);
        shade.count = 0;
        shade.visible = false;
        shade.name = `${s.name}-shade`;
        group.add(shade);
      } else if (casts) meshes[0].castShadow = true;
      batches.push({ species: s, items: v.items, meshes, shade, counts: new Int32Array(meshes.length), signature: new Float64Array(meshes.length), last: new Float64Array(meshes.length).fill(-1) });
    }
  }

  // ---------- culling ----------
  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const lastPosition = new THREE.Vector3(1e9, 0, 0);
  const lastQuaternion = new THREE.Quaternion();
  let lastFov = 0, lastAspect = 0;

  function cull(camera) {
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen, camera.coordinateSystem);
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    // from above, the reef is seen through a wobbling surface: coarser colonies are indistinguishable
    const lift = cy > 0 ? 12 : 0;
    for (const batch of batches) {
      const { items, meshes, counts, signature } = batch;
      counts.fill(0);
      signature.fill(0);
      const far = batch.species.far;
      const top = meshes.length - 1;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const dx = it.x - cx, dy = it.y - cy, dz = it.z - cz;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > far) continue;
        // a margin keeps neighbours that are just off screen, whose shadows you can still see
        sphere.center.set(it.x, it.y, it.z);
        sphere.radius = it.radius + (d < 20 ? 3.5 : 1);
        if (!frustum.intersectsSphere(sphere)) continue;
        const size = smooth(0.15, 0.9, it.radius);
        const lod = Math.min(top, d + lift < lodNear * (0.6 + 0.6 * size) ? 0 : d + lift < lodMid * (0.7 + 0.5 * size) ? 1 : 2);
        const mesh = meshes[lod];
        const k = counts[lod]++;
        mesh.instanceMatrix.array.set(it.matrix, k * 16);
        const tint = mesh.geometry.attributes.aTint.array;
        tint[k * 3] = it.tint[0]; tint[k * 3 + 1] = it.tint[1]; tint[k * 3 + 2] = it.tint[2];
        mesh.geometry.attributes.aSeed.array[k] = it.phase;
        if (lod === 0 && batch.shade) {
          batch.shade.instanceMatrix.array.set(it.matrix, k * 16);
          batch.shade.geometry.attributes.aSeed.array[k] = it.phase;
        }
        signature[lod] += (i + 1) * 1.0000001 + (i * i) % 8191;
      }
      for (let lod = 0; lod < meshes.length; lod++) {
        const mesh = meshes[lod];
        mesh.count = counts[lod];
        mesh.visible = counts[lod] > 0;
        if (lod === 0 && batch.shade) {
          batch.shade.count = counts[0];
          batch.shade.visible = counts[0] > 0;
        }
        // upload only when the set of colonies actually changed
        if (counts[lod] === 0 || signature[lod] === batch.last[lod]) continue;
        batch.last[lod] = signature[lod];
        const changed = [[mesh.instanceMatrix, 16], [mesh.geometry.attributes.aTint, 3], [mesh.geometry.attributes.aSeed, 1]];
        if (lod === 0 && batch.shade) changed.push([batch.shade.instanceMatrix, 16], [batch.shade.geometry.attributes.aSeed, 1]);
        for (const [attr, size] of changed) {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, counts[lod] * size);
          attr.needsUpdate = true;
        }
      }
    }
  }

  return {
    group,
    placed,
    materials,
    stats: () => ({ colonies: placed.length }),
    update(dt, time, camera) {
      camera.updateMatrixWorld();
      const moved = lastPosition.distanceToSquared(camera.position) > 0.09
        || Math.abs(lastQuaternion.dot(camera.quaternion)) < 0.9995
        || lastFov !== camera.fov || lastAspect !== camera.aspect;
      if (!moved) return;
      lastPosition.copy(camera.position);
      lastQuaternion.copy(camera.quaternion);
      lastFov = camera.fov;
      lastAspect = camera.aspect;
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      cull(camera);
    },
  };
}
