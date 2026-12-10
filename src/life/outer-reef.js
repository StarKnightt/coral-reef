// Draws what outer-plan.js planted. Every kind of coral is the home reef's own: the same geometry (shared,
// not copied) and the same material, so the other islands' reefs look like the same world and cost no new
// shaders. A colony is drawn in its middle level of detail close by and its coarsest further off; only the
// near ones cast shadows. Urchins and giant clams are new shapes in the coral materials; sea grass has a
// material of its own that sways.
//
// Each cell keeps its planting as packed instance data; when the eye has moved or turned enough, the cells in
// view are walked near to far and their items copied into one instance buffer per kind and level. Buffers
// are static and go up only when what is in them changed, and only the part in use.
import * as THREE from 'three/webgpu';
import { Fn, float, vec3, attribute, positionLocal, sin, cos, mix, smoothstep, color } from 'three/tsl';
import { rng, smooth, fbm3 } from '../core/noise.js';
import { Mesher } from '../world/mesher.js';
import { uniforms } from '../render/optics.js';
import { STRIDE, CELL } from './outer-plan.js';
import { SHADOW_LAYER } from '../core/config.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// lods: [home level of detail, base distance it is drawn to]; the last level runs out to `far`.
// near levels are scaled by size as on the home reef: a big colony keeps its detail further out.
const DRAW = {
  // (a table's plate is set with little branchlets that its middle level draws as blunt prisms: the nearest few, within
  // arm's reach, are drawn with the home reef's own close-up level instead)
  table: { material: 'branching', lods: [1, 2], near: 13, far: 64, cast: true, shade: true, cap: [200, 1600], close: { lod: 0, near: 3.4, cap: 16 } },
  staghorn: { material: 'branching', lods: [1, 2], near: 12, far: 58, cast: true, shade: true, cap: [260, 1800] },
  boulder: { material: 'knobby', lods: [1, 2], near: 14, far: 60, cast: true, cap: [260, 1800] },
  brain: { material: 'brain', lods: [1], far: 48, cast: true, cap: [900] },
  leather: { material: 'leather', lods: [1, 2], near: 13, far: 44, cast: true, shade: true, cap: [160, 900] },
  fan: { material: 'fan', lods: [1], far: 52, cap: [900] },
  digitate: { material: 'branching', lods: [1, 2], near: 8, far: 33, cast: true, cap: [400, 3600] },
  cauliflower: { material: 'branching', lods: [1, 2], near: 8, far: 32, cast: true, cap: [400, 3200] },
  tubes: { material: 'sponge', lods: [1], far: 28, cap: [900] },
  crust: { material: 'knobby', lods: [1], far: 17, cap: [2600] },
  rubble: { material: 'knobby', lods: [1], far: 16, cap: [2600] },
  starfish: { material: 'starfish', lods: [0], far: 18, cap: [200] },
  urchin: { material: 'knobby', build: urchinGeometry, far: 18, cap: [600] },
  clam: { material: 'knobby', build: clamGeometry, far: 22, cap: [300] },
  grass: { material: 'grass', build: grassGeometry, far: 25, cap: [5000] },
  rock: { material: 'knobby', build: rockGeometry, far: 66, cast: true, cap: [3000] },
};

/**
 * A lump of the reef's own rock: old coral cemented into limestone, knobbled, roughly flat on top, with a deep
 * skirt so that lumps packed together read as one mass of rock down to the sand.
 */
function rockGeometry() {
  const m = new Mesher();
  m.blob(V(0, -0.45, 0), (d) => {
    const k = 1 + fbm3(d.x * 2.3, d.y * 2.3, d.z * 2.3, 2) * 0.55 + fbm3(d.x * 6, d.y * 6, d.z * 6, 1) * 0.12;
    return (d.y > 0.2 ? 0.82 : 1.06) * k;
  }, 9, 5, (d) => [0.08, 0.45 + 0.55 * Math.max(0, d.y)], -0.92);
  return m.build();
}

/** A long-spined urchin: a small dark test bristling with spines. */
function urchinGeometry() {
  const r = rng(4711);
  const m = new Mesher();
  m.blob(V(0, 0.035, 0), () => 0.045, 8, 5, (d) => [0, 0.55 + 0.45 * Math.max(0, d.y)], -0.35);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < 46; i++) {
    const y = 1 - ((i + 0.5) / 46) * 1.25;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * golden;
    const dir = V(Math.cos(a) * rad, Math.max(-0.2, y), Math.sin(a) * rad).normalize();
    const from = V(0, 0.035, 0).addScaledVector(dir, 0.04);
    const len = r.range(0.09, 0.17) * (0.6 + 0.4 * Math.max(0, dir.y + 0.3));
    m.tube([from, from.clone().addScaledVector(dir, len)], (k) => (k ? 0.0012 : 0.0045), 3, (t) => [0, 0.6 + t * 0.4], { cap: false });
  }
  return m.build();
}

/** A giant clam: a wavy, ribbed shell gaping open on a bright mantle. The shell is pale (tip = 1). */
function clamGeometry() {
  const m = new Mesher();
  const L = 0.2, W = 0.09, Hh = 0.08;
  // mantle: a fleshy, lobed oval between the valves
  m.blob(V(0, Hh * 0.62, 0), (d) => {
    const a = Math.atan2(d.z, d.x);
    const wave = 1 + 0.12 * Math.sin(a * 9);
    return 1 / Math.sqrt((d.x * d.x) / (L * L * 0.9) + (d.z * d.z) / (W * W * 0.55 * wave) + (d.y * d.y) / 0.0004);
  }, 18, 6, (d) => [0, 0.6 + 0.4 * Math.max(0, d.y)], -0.2);
  // two valves: ribbed troughs leaning outward, their scalloped lips just below the mantle
  for (const s of [-1, 1]) {
    const cols = 16, rows = 5;
    const start = m.count, first = m.index.length;
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      for (let i = 0; i <= cols; i++) {
        const u = i / cols;
        const x = (u - 0.5) * 2 * L * Math.sin(Math.PI * (0.08 + 0.84 * v) * 0.5 + Math.PI * 0.25 * (1 - v)) * 1.05;
        const rib = Math.sin(u * Math.PI * 7) * 0.012 * v;
        const z = s * (W * Math.sin(v * Math.PI * 0.62) + rib + 0.004);
        const y = Hh * (1 - Math.cos(v * Math.PI * 0.55)) * 1.4 * (1 - 0.25 * Math.pow(Math.abs(u - 0.5) * 2, 2)) + Math.abs(rib) * 0.4;
        m.vertex(V(x * (0.35 + 0.65 * v), y, z), V(0, 0, s), 1, 0.5 + 0.5 * v);
      }
    }
    const w = cols + 1;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = start + j * w + i, b = a + 1, c = a + w, d = c + 1;
        if (s > 0) m.index.push(a, b, c, b, d, c);
        else m.index.push(a, c, b, b, c, d);
      }
    }
    m.smoothNormals(start, first);
  }
  return m.build();
}

/** A tuft of sea grass: a dozen ribbon blades, curving as they rise. tip = how far up the blade. */
function grassGeometry() {
  const r = rng(9091);
  const m = new Mesher();
  const blades = 12, segs = 4;
  for (let b = 0; b < blades; b++) {
    const a = r() * Math.PI * 2, off = r.range(0, 0.06);
    const base = V(Math.cos(a) * off, 0, Math.sin(a) * off);
    const lean = V(Math.cos(a) * r.range(0.15, 0.5), 1, Math.sin(a) * r.range(0.15, 0.5)).normalize();
    const len = r.range(0.16, 0.38), width = r.range(0.006, 0.01);
    const face = r() * Math.PI;
    const side = V(Math.cos(face), 0, Math.sin(face));
    const start = m.count;
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const p = base.clone().addScaledVector(lean, len * t);
      p.y -= t * t * len * 0.22; // the tip bends over
      const w = width * (1 - 0.6 * t * t);
      const n = V().crossVectors(side, lean).normalize();
      m.vertex(p.clone().addScaledVector(side, -w), n, t, 0.45 + 0.55 * t);
      m.vertex(p.clone().addScaledVector(side, w), n, t, 0.45 + 0.55 * t);
    }
    for (let k = 0; k < segs; k++) {
      const q = start + k * 2;
      m.index.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
    }
  }
  return m.build();
}

/** Sea grass: olive-green ribbons, yellowing to the tips, swaying with the surge. Two-sided. */
function grassMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, metalness: 0 });
  m.side = THREE.DoubleSide;
  const shade = attribute('aShade', 'vec2');
  const tint = attribute('aTint', 'vec3');
  const seed = attribute('aSeed', 'float');
  m.colorNode = Fn(() => {
    const t = shade.x;
    let c = tint.mul(mix(float(0.55), float(1.08), t));
    c = mix(c, vec3(0.62, 0.6, 0.36), smoothstep(0.7, 1.0, t).mul(0.45));
    // epiphytes: a pale dusting along the older blades
    return c.mul(shade.y.mul(0.5).add(0.5));
  })();
  m.emissiveNode = tint.mul(0.05);
  m.positionNode = Fn(() => {
    const t = shade.x;
    const phase = uniforms.time.mul(1.15).add(seed).add(positionLocal.x.mul(3)).add(positionLocal.z.mul(2.3));
    const surge = sin(phase).mul(0.055).add(sin(phase.mul(2.7).add(1.3)).mul(0.012));
    const bend = t.mul(t);
    return positionLocal.add(vec3(surge, surge.abs().mul(-0.2), cos(phase.mul(0.8)).mul(0.03)).mul(bend));
  })();
  return m;
}

/** A geometry drawing `source`'s shape with its own per-instance tint and phase. Never disposed: it shares buffers. */
function borrow(source, capacity) {
  const g = new THREE.BufferGeometry();
  g.setIndex(source.index);
  for (const [name, attr] of Object.entries(source.attributes)) {
    if (name === 'aTint' || name === 'aSeed') continue;
    g.setAttribute(name, attr);
  }
  g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return g;
}

export function createOuterReef({ reef, quality }) {
  const group = new THREE.Group();
  group.name = 'outer-reef';
  const materials = { ...reef.materials, grass: grassMaterial() };
  // the home reef's geometry, by kind and level: the first variant of each
  const home = {};
  for (const mesh of reef.group.children) {
    const [kind, lod] = mesh.name.split('-');
    if (lod === 'shade') continue;
    home[kind] ??= [];
    home[kind][+lod] ??= mesh.geometry;
  }
  const farScale = quality.density < 1 ? 0.82 : 1;
  const batches = [];
  for (const [kind, def] of Object.entries(DRAW)) {
    const sources = def.build ? [def.build()] : def.lods.map((l) => home[kind][l]);
    const meshes = sources.map((source, i) => {
      const capacity = Math.round(def.cap[i] * (quality.density < 1 ? 0.7 : 1));
      const mesh = new THREE.InstancedMesh(borrow(source, capacity), materials[def.material], capacity);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      // as on the home reef: the nearer level casts, the far one does not
      mesh.castShadow = !!def.cast && i === 0 && !def.shade;
      mesh.count = 0;
      mesh.visible = false;
      mesh.name = `outer-${kind}-${i}`;
      mesh.userData.capacity = capacity;
      group.add(mesh);
      return mesh;
    });
    // A shadow does not show a colony's finer detail, but the shadow pass pays for every triangle: the
    // heaviest kinds cast through their coarse level, drawn only for the sun's shadow camera from the same
    // instances as the near ones (same buffers, nothing extra to upload).
    const shadeOf = (near, name) => {
      const g = new THREE.BufferGeometry();
      const coarse = sources[sources.length - 1];
      g.setIndex(coarse.index);
      for (const [name, attr] of Object.entries(coarse.attributes)) if (name !== 'aTint' && name !== 'aSeed') g.setAttribute(name, attr);
      g.setAttribute('aTint', near.geometry.attributes.aTint);
      g.setAttribute('aSeed', near.geometry.attributes.aSeed);
      g.boundingSphere = near.geometry.boundingSphere;
      const shade = new THREE.InstancedMesh(g, materials[def.material], near.userData.capacity);
      shade.instanceMatrix = near.instanceMatrix;
      shade.frustumCulled = false;
      shade.castShadow = true;
      shade.receiveShadow = false;
      shade.layers.set(SHADOW_LAYER);
      shade.count = 0;
      shade.visible = false;
      shade.name = name;
      group.add(shade);
      return shade;
    };
    const shade = def.shade ? shadeOf(meshes[0], `outer-${kind}-shade`) : null;
    // the close-up level, if it has one: its own instances, casting through the coarse level too
    let close = null;
    if (def.close && home[kind][def.close.lod]) {
      const mesh = new THREE.InstancedMesh(borrow(home[kind][def.close.lod], def.close.cap), materials[def.material], def.close.cap);
      Object.assign(mesh, { frustumCulled: false, receiveShadow: true, castShadow: false, count: 0, visible: false, name: `outer-${kind}-close` });
      mesh.userData.capacity = def.close.cap;
      group.add(mesh);
      close = { mesh, shade: shadeOf(mesh, `outer-${kind}-close-shade`), near: def.close.near, n: 0, sig: 0, last: -1 };
    }
    batches.push({ kind, def, meshes, shade, close, far: def.far * farScale, near: (def.near ?? 0) * farScale, counts: new Int32Array(meshes.length), sig: new Float64Array(meshes.length), last: new Float64Array(meshes.length).fill(-1) });
  }

  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const order = [];
  let drawn = 0, capped = 0;

  /** Fills the instance buffers from the cells in view, near to far. */
  function rebuild(camera, cells) {
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen, camera.coordinateSystem);
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const lift = cy > 0 ? 12 : 0;
    order.length = 0;
    const reach = 66;
    for (const cell of cells) {
      if (!cell.kinds || cell.barren) continue;
      const mx = cell.ci * CELL + CELL / 2, mz = cell.cj * CELL + CELL / 2;
      const d = Math.hypot(mx - cx, mz - cz);
      if (d > reach + CELL) continue;
      sphere.center.set(mx, (cell.lo + cell.hi) / 2 + 1, mz);
      sphere.radius = Math.hypot(CELL * 0.71, (cell.hi - cell.lo) / 2 + 2) + 4;
      if (!frustum.intersectsSphere(sphere)) continue;
      // wholly in view: no test per item
      let inside = true;
      for (const plane of frustum.planes) if (plane.distanceToPoint(sphere.center) < sphere.radius) { inside = false; break; }
      cell.inside = inside;
      cell.distance = d;
      order.push(cell);
    }
    order.sort((a, b) => a.distance - b.distance);
    drawn = 0;
    capped = 0;
    for (const b of batches) {
      b.counts.fill(0);
      b.sig.fill(0);
      if (b.close) b.close.n = b.close.sig = 0;
    }
    for (const cell of order) {
      const key = cell.ci * 7919 + cell.cj * 104729;
      for (const b of batches) {
        const data = cell.kinds[b.kind];
        if (!data) continue;
        const { meshes, counts, sig, far, near } = b;
        const top = meshes.length - 1;
        const n = data.length / STRIDE;
        for (let i = 0; i < n; i++) {
          const o = i * STRIDE;
          const x = data[o + 20], y = data[o + 21], z = data[o + 22], radius = data[o + 23];
          const dx = x - cx, dy = y - cy, dz = z - cz;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d > far) continue;
          if (!cell.inside) {
            sphere.center.set(x, y, z);
            sphere.radius = radius + (d < 20 ? 3.5 : 1);
            if (!frustum.intersectsSphere(sphere)) continue;
          }
          const size = 0.6 + 0.6 * smooth(0.15, 0.9, radius);
          const close = b.close;
          if (close && d < close.near * size && close.n < close.mesh.userData.capacity) {
            const k = close.n++, im = close.mesh.instanceMatrix.array, attrs = close.mesh.geometry.attributes;
            for (let e = 0; e < 16; e++) im[k * 16 + e] = data[o + e];
            attrs.aTint.array[k * 3] = data[o + 16]; attrs.aTint.array[k * 3 + 1] = data[o + 17]; attrs.aTint.array[k * 3 + 2] = data[o + 18];
            attrs.aSeed.array[k] = data[o + 19];
            close.sig += (key + i + 1) * 1.0000001 + ((key + i) * (i + 7)) % 8191;
            continue;
          }
          const lod = top === 0 ? 0 : d + lift < near * size ? 0 : 1;
          const mesh = meshes[lod];
          const k = counts[lod];
          if (k >= mesh.userData.capacity) { capped++; continue; }
          counts[lod] = k + 1;
          const im = mesh.instanceMatrix.array, ko = k * 16;
          for (let e = 0; e < 16; e++) im[ko + e] = data[o + e];
          const tint = mesh.geometry.attributes.aTint.array;
          tint[k * 3] = data[o + 16]; tint[k * 3 + 1] = data[o + 17]; tint[k * 3 + 2] = data[o + 18];
          mesh.geometry.attributes.aSeed.array[k] = data[o + 19];
          sig[lod] += (key + i + 1) * 1.0000001 + ((key + i) * (i + 7)) % 8191;
        }
      }
    }
    for (const b of batches) {
      if (b.close) {
        const { mesh, shade, n } = b.close;
        mesh.count = shade.count = n;
        mesh.visible = shade.visible = n > 0;
        drawn += n;
        if (n > 0 && b.close.sig !== b.close.last) {
          b.close.last = b.close.sig;
          for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.geometry.attributes.aTint, 3], [mesh.geometry.attributes.aSeed, 1]]) {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, n * size);
            attr.needsUpdate = true;
          }
        }
      }
      for (let lod = 0; lod < b.meshes.length; lod++) {
        const mesh = b.meshes[lod];
        const n = b.counts[lod];
        mesh.count = n;
        mesh.visible = n > 0;
        if (lod === 0 && b.shade) { b.shade.count = n; b.shade.visible = n > 0; }
        drawn += n;
        if (n === 0 || b.sig[lod] === b.last[lod]) continue;
        b.last[lod] = b.sig[lod];
        for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.geometry.attributes.aTint, 3], [mesh.geometry.attributes.aSeed, 1]]) {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, n * size);
          attr.needsUpdate = true;
        }
      }
    }
  }

  return {
    group,
    batches,
    rebuild,
    /** Nothing drawn (leaving the reefs behind). */
    clear() {
      for (const b of batches) for (const m of [...b.meshes, b.shade, b.close?.mesh, b.close?.shade]) if (m) { m.count = 0; m.visible = false; }
      for (const b of batches) { b.last.fill(-1); if (b.close) b.close.last = -1; }
      drawn = 0;
    },
    stats: () => ({ drawn, capped, meshes: batches.reduce((s, b) => s + b.meshes.filter((m) => m.visible).length, 0) }),
  };
}

