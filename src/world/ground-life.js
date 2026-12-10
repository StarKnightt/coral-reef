// A little life on the island floor: butterflies over the flowers, ghost crabs on the beach, and by night
// fireflies blinking along the edges of the woods.
//
// Butterflies cost nothing on the CPU between refills: each has a home (a flowering plant near the eye) and
// the vertex shader flies it on a looping path around that home, beating and gliding. Crabs are the only
// thing here that runs on the CPU every frame, and only a couple of dozen of them near the eye: they idle,
// shuffle about, run sideways when you come close, and dig in until you have gone.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec3, vec4, float, sin, cos, abs, atan, fract, mix, smoothstep, select, normalize, length, max,
  positionLocal, normalLocal, cameraPosition, cameraViewMatrix, uniformArray, cross, pow, varying,
} from 'three/tsl';
import { uniforms } from '../render/optics.js';
import { W, WS } from './weather-uniforms.js';
import { heightAt } from './isle-shape.js';
import { Kit, lin, mixc, mulc, v3 } from './ground-kit.js';
import { SPECIES_INDEX, CELL } from './ground-plan.js';
import { STRIDE, canopy, haze } from './ground-material.js';

const BUTTERFLIES = 40;
const FIREFLIES = 140;
const FF_RANGE = 30;
const CRABS = 24;
const BF_RANGE = 36;
const CRAB_RANGE = 34;

/** A stable 0..1 from a position, so the same plant always does (or does not) keep a butterfly. */
const pick = (x, z, k) => {
  const s = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

// ------------------------------------------------------------------ butterflies

/** Wingspan 1 along local z, body along +x. aExt.x is the side (-1, 1; 0 for the body). */
function butterflyShape() {
  const K = new Kit();
  const body = lin('#1d1712');
  K.tube([v3(-0.2, 0, 0), v3(0, 0.01, 0), v3(0.17, 0.012, 0)], (t) => 0.026 * (1 - 0.4 * Math.abs(t - 0.45)), 4, body, { ao: () => 1 });
  const wing = (s, root, rim) => {
    const r = K.vert([root[0], 0, root[1] * s], [0, 1, 0], [1, 1, 1], s, 1, 0, 3, 1);
    const inner = rim.map(([x, z]) => K.vert([root[0] + (x - root[0]) * 0.72, 0, (root[1] + (z - root[1]) * 0.72) * s], [0, 1, 0], [0.95, 0.95, 0.95], s, 1, 0, 3, 1));
    const outer = rim.map(([x, z]) => K.vert([x, 0, z * s], [0, 1, 0], [0.16, 0.14, 0.13], s, 1, 0, 3, 1));
    for (let i = 0; i < rim.length - 1; i++) {
      K.tri(r, inner[i], inner[i + 1]);
      K.quad(inner[i], outer[i], outer[i + 1], inner[i + 1]);
    }
  };
  for (const s of [-1, 1]) {
    wing(s, [0.05, 0.02], [[0.02, 0.04], [0.16, 0.12], [0.24, 0.3], [0.2, 0.47], [0.07, 0.5], [-0.03, 0.36], [-0.02, 0.1]]);
    wing(s, [-0.03, 0.02], [[-0.02, 0.08], [-0.05, 0.3], [-0.16, 0.37], [-0.3, 0.27], [-0.3, 0.1], [-0.12, 0.03]]);
  }
  return K.build();
}

const WINGS = ['#ee7d1c', '#f2d23a', '#f4f1e6', '#2f86e0', '#d93a2a', '#f39a2a', '#9fd8f0', '#f7e27a'].map((h) => new THREE.Color(h));

function butterflyMaterial() {
  const bA = attribute('bA', 'vec4');
  const bB = attribute('bB', 'vec4');
  const bC = attribute('bC', 'vec4');
  const aCol = attribute('aCol', 'vec4');
  const aExt = attribute('aExt', 'vec4');
  const ph = bA.w;
  const t = uniforms.time;
  // a looping path around the home plant, at a seeded pace and size
  const tt = t.mul(1.7).add(ph.mul(37));
  const w1 = fract(ph.mul(7.31)).mul(0.25).add(0.3);
  const w2 = fract(ph.mul(3.17)).mul(0.25).add(0.22);
  const a1 = tt.mul(w1).add(ph.mul(6.283));
  const a2 = tt.mul(w2).add(ph.mul(12.57));
  // rain (or a gale) sends them into shelter one by one: down into their plant, wings folded away
  const shy = fract(ph.mul(5.3)).mul(0.18);
  const hide = smoothstep(shy.add(0.04), shy.add(0.16), W.rain).max(smoothstep(9, 13, W.windSpeed));
  const R = bB.x.mul(float(1).sub(hide.mul(0.75)));
  const dx = R.mul(sin(a1).mul(0.7).add(sin(a2.mul(2.3)).mul(0.3)));
  const dz = R.mul(cos(a1.mul(1.13)).mul(0.7).add(cos(a2.mul(1.9)).mul(0.3)));
  const vx = cos(a1).mul(w1.mul(0.7)).add(cos(a2.mul(2.3)).mul(w2.mul(0.69)));
  const vz = sin(a1.mul(1.13)).mul(w1.mul(-0.79)).sub(sin(a2.mul(1.9)).mul(w2.mul(0.57)));
  const heading = atan(vz, vx);
  const beat = t.mul(36).add(ph.mul(50));
  const glide = smoothstep(0.5, 0.85, sin(t.mul(0.7).add(ph.mul(9))));
  const flap = mix(sin(beat).mul(0.95).add(0.4), float(0.22), glide);
  const lift = sin(tt.mul(0.6).add(ph.mul(5))).mul(0.22).add(sin(beat).mul(0.022).mul(float(1).sub(glide)));
  const centre = vec3(bA.x.add(dx), bA.y.add(bB.y.mul(float(1).sub(hide.mul(0.85)))).add(lift).add(bC.x.mul(dx)).add(bC.y.mul(dz)), bA.z.add(dz));
  const hc = cos(heading), hs = sin(heading);
  const side = aExt.x;
  const isWing = abs(side).greaterThan(0.5);
  const fade = smoothstep(BF_RANGE, BF_RANGE * 0.8, length(bA.xz.sub(cameraPosition.xz))).mul(float(1).sub(hide));

  const m = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  m.fog = false;
  m.positionNode = Fn(() => {
    const p = positionLocal;
    const d = abs(p.z);
    const wing = vec3(p.x, d.mul(sin(flap)), side.mul(d).mul(cos(flap)));
    const q = select(isWing, wing, p).mul(bB.w.mul(fade));
    return centre.add(vec3(q.x.mul(hc).sub(q.z.mul(hs)), q.y, q.x.mul(hs).add(q.z.mul(hc))));
  })();
  const nLocal = select(isWing, vec3(0, cos(flap), side.negate().mul(sin(flap))), normalLocal);
  const nWorld = vec3(nLocal.x.mul(hc).sub(nLocal.z.mul(hs)), nLocal.y, nLocal.x.mul(hs).add(nLocal.z.mul(hc)));
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(nWorld, 0)).xyz);
  const pal = uniformArray(WINGS, 'color');
  const albedo = select(aCol.w.greaterThan(0.5), pal.element(bB.z.toInt()).mul(aCol.rgb), aCol.rgb).mul(canopy(bC.z));
  m.colorNode = albedo;
  m.emissiveNode = select(isWing, albedo.mul(uniforms.sunLight).mul(0.06), vec3(0));
  m.outputNode = haze();
  return m;
}

// ------------------------------------------------------------------ crabs

/** A ghost crab, about 9 cm across the carapace, facing +x. Legs carry aExt.x = weight, aExt.w = 10 + phase. */
function crabShape() {
  const K = new Kit();
  const shell = lin('#d9c9a2'), top = lin('#b8a073'), legCol = lin('#e3d6b5'), eye = lin('#17130f');
  K.lump([0, 0.042, 0], [0.034, 0.016, 0.045], (u, h) => mixc(shell, top, h * h), { detail: 1, aoBottom: 0.4 });
  // eyes on stalks
  for (const s of [-1, 1]) {
    K.tube([v3(0.026, 0.05, 0.018 * s), v3(0.034, 0.07, 0.022 * s)], () => 0.0045, 4, shell, { v: 3 });
    K.lump([0.035, 0.073, 0.023 * s], [0.006, 0.009, 0.006], () => eye, { detail: 0 });
  }
  // claws: one bigger than the other
  for (const s of [-1, 1]) {
    const big = s > 0 ? 1.35 : 1;
    K.tube([v3(0.02, 0.04, 0.03 * s), v3(0.05, 0.034, 0.04 * s), v3(0.066, 0.03, 0.026 * s)], () => 0.007 * big, 4, legCol, { v: 3 });
    K.lump([0.074, 0.03, 0.024 * s], [0.014 * big, 0.009 * big, 0.008 * big], (u, h) => mixc(legCol, shell, h), { detail: 0 });
  }
  // four walking legs a side, reaching out and down to the sand
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = 0.016 - i * 0.014;
      const phase = i + (s > 0 ? 0.5 : 0);
      K.tube([v3(x, 0.04, 0.036 * s), v3(x * 1.2 - 0.004, 0.062, 0.07 * s), v3(x * 1.6 - 0.012, 0.004, 0.105 * s)],
        (t) => 0.0055 * (1 - 0.5 * t), 3, mulc(legCol, 0.96 - i * 0.03), { sway: (t) => t, v: 10 + phase });
    }
  }
  return K.build();
}

function crabMaterial() {
  const cA = attribute('cA', 'vec4');
  const cB = attribute('cB', 'vec4');
  const aCol = attribute('aCol', 'vec4');
  const aExt = attribute('aExt', 'vec4');
  const t = uniforms.time;
  const isLeg = aExt.w.greaterThan(9.5);
  const go = cB.y.min(1);
  const stride = t.mul(52).add(aExt.w.sub(10).mul(1.9)).add(cB.w);
  const legLift = select(isLeg, aExt.x.mul(go).mul(max(sin(stride), 0)).mul(0.03), float(0));
  const legReach = select(isLeg, aExt.x.mul(go).mul(cos(stride)).mul(0.018), float(0));
  const yc = cos(cA.w), ys = sin(cA.w);
  const vis = cB.z;
  const m = new THREE.MeshLambertNodeMaterial();
  m.fog = false;
  m.positionNode = Fn(() => {
    const p = positionLocal.add(vec3(legReach, legLift, 0)).mul(cB.x.mul(vis.mul(0.6).add(0.4)));
    const q = vec3(p.x.mul(yc).sub(p.z.mul(ys)), p.y.sub(float(1).sub(vis).mul(0.11)), p.x.mul(ys).add(p.z.mul(yc)));
    return cA.xyz.add(q);
  })();
  const n = normalLocal;
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(n.x.mul(yc).sub(n.z.mul(ys)), n.y, n.x.mul(ys).add(n.z.mul(yc)), 0)).xyz);
  m.colorNode = aCol.rgb.mul(aExt.y);
  m.outputNode = haze();
  return m;
}

// ------------------------------------------------------------------ fireflies

/**
 * Each firefly is one quad turned to the eye in the vertex shader, wandering slowly round its plant and
 * flashing now and then; additive, so they glow without lighting anything. fA = (x, y, z, phase), fB = (roam,
 * blink rate, lift, 0).
 */
function fireflies(capacity) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * 8), 8, 1);
  g.setAttribute('fA', new THREE.InterleavedBufferAttribute(data, 4, 0));
  g.setAttribute('fB', new THREE.InterleavedBufferAttribute(data, 4, 4));
  g.instanceCount = 0;
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  m.fog = false;
  const fA = attribute('fA', 'vec4'), fB = attribute('fB', 'vec4');
  const t = uniforms.time, ph = fA.w;
  const centre = fA.xyz.add(vec3(
    sin(t.mul(0.31).add(ph.mul(6.28))).mul(fB.x),
    sin(t.mul(0.53).add(ph.mul(4.1))).mul(0.35).add(fB.z),
    cos(t.mul(0.27).add(ph.mul(9.3))).mul(fB.x),
  ));
  const toEye = normalize(cameraPosition.sub(centre));
  const side = normalize(cross(vec3(0, 1, 0), toEye));
  const up = cross(toEye, side);
  // a little bigger far off, so a distant one is still a point of light and not lost between pixels
  const size = length(cameraPosition.sub(centre)).mul(0.005).add(0.07);
  const corner = attribute('position', 'vec3');
  m.positionNode = centre.add(side.mul(corner.x).add(up.mul(corner.y)).mul(size));
  const c = varying(corner.xy, 'vFirefly');
  const glow = pow(max(float(1).sub(length(c)), 0), 3);
  // a sharp flash every few seconds, each its own rhythm, and a faint glow between
  const flash = pow(max(sin(t.mul(fB.y).add(ph.mul(20))), 0), 16).mul(7).add(0.12);
  m.colorNode = vec3(0.62, 1.0, 0.28).mul(glow).mul(flash).mul(smoothstep(0.35, 0.9, W.night));
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'ground-fireflies';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.visible = false;
  mesh.renderOrder = 2;
  return { mesh, geometry: g, data };
}

// ------------------------------------------------------------------ the whole lot

function instanced(shape, names, stride, capacity) {
  const g = new THREE.InstancedBufferGeometry();
  for (const name of ['position', 'normal', 'aCol', 'aExt']) g.setAttribute(name, shape.getAttribute(name));
  g.setIndex(shape.getIndex());
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * stride), stride, 1);
  names.forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(data, 4, i * 4)));
  g.instanceCount = 0;
  return { geometry: g, data };
}

export function createLife() {
  const group = new THREE.Group();
  group.name = 'ground-life';
  group.matrixAutoUpdate = false;

  let bf = null, cr = null, ff = null;
  const make = () => {
    if (bf) return;
    ff = fireflies(FIREFLIES);
    group.add(ff.mesh);
    const b = instanced(butterflyShape(), ['bA', 'bB', 'bC'], 12, BUTTERFLIES);
    bf = { ...b, mesh: new THREE.Mesh(b.geometry, butterflyMaterial()) };
    const c = instanced(crabShape(), ['cA', 'cB'], 8, CRABS);
    cr = { ...c, mesh: new THREE.Mesh(c.geometry, crabMaterial()) };
    for (const [o, name] of [[bf, 'ground-butterflies'], [cr, 'ground-crabs']]) {
      o.mesh.name = name;
      o.mesh.frustumCulled = false;
      o.mesh.matrixAutoUpdate = false;
      o.mesh.visible = false;
      group.add(o.mesh);
    }
  };

  // ---------------------------------------------------------------- butterflies: refilled with the plants
  const SP_FLOWERS = SPECIES_INDEX.flowers, SP_CREEPER = SPECIES_INDEX.creeper, SP_SHRUB = SPECIES_INDEX.shrub, SP_HELI = SPECIES_INDEX.heliconia;
  const homes = [];
  const homeD = [];

  function refillButterflies(wanted, cam) {
    homes.length = 0;
    homeD.length = 0;
    const consider = (cell, sp, chance, flowering) => {
      const d = cell.data[sp];
      if (!d) return;
      for (let i = 0; i < d.n; i++) {
        const o = i * STRIDE, a = d.arr;
        if (flowering && a[o + 9] < 0) continue;
        if (pick(a[o], a[o + 2], sp) > chance) continue;
        const dd = Math.hypot(a[o] - cam.x, a[o + 2] - cam.z);
        if (dd > BF_RANGE) continue;
        homes.push(o, a, cell);
        homeD.push(dd);
      }
    };
    for (let w = 0; w < wanted.length; w++) {
      const cell = wanted[w];
      if (Math.hypot(cell.cx - cam.x, cell.cz - cam.z) > BF_RANGE + CELL) break;
      if (cell.tier < 1) continue;
      consider(cell, SP_FLOWERS, 0.2, false);
      consider(cell, SP_CREEPER, 0.07, true);
      consider(cell, SP_SHRUB, 0.12, true);
      consider(cell, SP_HELI, 0.12, false);
    }
    const arr = bf.data.array;
    let n = 0;
    for (let k = 0; k < homeD.length && n < BUTTERFLIES; k++) {
      const o = homes[k * 3], a = homes[k * 3 + 1];
      const x = a[o], y = a[o + 1], z = a[o + 2];
      if (a[o + 10] < 0.35) continue; // not in deep shade
      const h = pick(x, z, 5);
      const j = n * 12;
      arr[j] = x; arr[j + 1] = y; arr[j + 2] = z; arr[j + 3] = pick(x, z, 9);
      arr[j + 4] = 1.4 + 2.2 * h; // how far it roams
      arr[j + 5] = 0.55 + 0.9 * pick(x, z, 11); // how high
      arr[j + 6] = Math.floor(pick(x, z, 13) * WINGS.length);
      arr[j + 7] = 0.09 + 0.06 * pick(x, z, 17); // wingspan
      arr[j + 8] = a[o + 6]; arr[j + 9] = a[o + 7]; arr[j + 10] = a[o + 10]; arr[j + 11] = 0;
      n++;
    }
    bf.geometry.instanceCount = n;
    bf.mesh.visible = n > 0;
    if (n) {
      bf.data.clearUpdateRanges();
      bf.data.addUpdateRange(0, n * 12);
      bf.data.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- fireflies: round the plants of the wood's edge
  const FF_KINDS = ['shrub', 'taro', 'ginger', 'swordFern', 'sedge', 'tallGrass', 'heliconia'].map((n) => SPECIES_INDEX[n]).filter((i) => i >= 0);
  function refillFireflies(wanted, cam) {
    const arr = ff.data.array;
    let n = 0;
    for (let w = 0; w < wanted.length && n < FIREFLIES; w++) {
      const cell = wanted[w];
      if (Math.hypot(cell.cx - cam.x, cell.cz - cam.z) > FF_RANGE + CELL) break;
      if (cell.tier < 0) continue;
      for (const sp of FF_KINDS) {
        const d = cell.data[sp];
        if (!d) continue;
        for (let i = 0; i < d.n && n < FIREFLIES; i++) {
          const o = i * STRIDE, a = d.arr;
          const x = a[o], z = a[o + 2];
          // they keep to the half-light of glades, paths and the wood's edge, not the deep wood or the open sand
          const light = a[o + 10];
          if (light < 0.25 || light > 0.9 || pick(x, z, 23 + sp) > 0.16) continue;
          if (Math.hypot(x - cam.x, z - cam.z) > FF_RANGE) continue;
          const j = n * 8;
          arr[j] = x; arr[j + 1] = a[o + 1]; arr[j + 2] = z; arr[j + 3] = pick(x, z, 29);
          arr[j + 4] = 0.6 + 1.6 * pick(x, z, 31);
          arr[j + 5] = 1.1 + 1.3 * pick(x, z, 37);
          arr[j + 6] = 0.35 + 1.3 * pick(x, z, 41);
          n++;
        }
      }
    }
    ff.geometry.instanceCount = n;
    if (n) {
      ff.data.clearUpdateRanges();
      ff.data.addUpdateRange(0, n * 8);
      ff.data.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- crabs: a few, simulated
  const SP_WRACK = SPECIES_INDEX.wrack;
  const IDLE = 0, SHUFFLE = 1, FLEE = 2, DIG = 3, HIDDEN = 4, EMERGE = 5;
  const crabs = Array.from({ length: CRABS }, () => ({
    on: false, key: 0, isle: null, x: 0, y: 0, z: 0, yaw: 0, s: 1, vis: 1, go: 0, phase: 0,
    state: IDLE, timer: 0, dx: 0, dz: 0, speed: 0,
  }));
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let crabsDirty = false;

  // the wrack within reach of the eye, nearest first: each piece may keep a crab nearby
  const anchors = Array.from({ length: CRABS }, () => ({ key: 0, x: 0, z: 0, along: 0, isle: null, taken: false }));

  function refillCrabs(wanted, cam) {
    let found = 0;
    for (let w = 0; w < wanted.length && found < CRABS; w++) {
      const cell = wanted[w];
      if (Math.hypot(cell.cx - cam.x, cell.cz - cam.z) > CRAB_RANGE + CELL) break;
      const d = cell.data[SP_WRACK];
      if (cell.tier < 1 || !d) continue;
      for (let i = 0; i < d.n && found < CRABS; i++) {
        const o = i * STRIDE, a = d.arr;
        if (pick(a[o], a[o + 2], 21) > 0.55) continue;
        const A = anchors[found++];
        A.key = Math.round(a[o] * 8) * 1e5 + Math.round(a[o + 2] * 8);
        A.x = a[o]; A.z = a[o + 2]; A.along = a[o + 3]; A.isle = cell.isle; A.taken = false;
      }
    }
    // crabs whose wrack is still near stay as they are; the rest are let go
    for (const c of crabs) {
      if (!c.on) continue;
      let keep = false;
      for (let k = 0; k < found; k++) if (anchors[k].key === c.key) { anchors[k].taken = true; keep = true; break; }
      if (!keep) { c.on = false; crabsDirty = true; }
    }
    let slot = 0;
    for (let k = 0; k < found; k++) {
      const A = anchors[k];
      if (A.taken) continue;
      while (slot < CRABS && crabs[slot].on) slot++;
      if (slot === CRABS) break;
      // somewhere on the open sand near the wrack, up or down the beach
      const up = A.along - Math.PI / 2;
      const off = (pick(A.x, A.z, 23) - 0.5) * 3, out = (pick(A.x, A.z, 25) - 0.35) * 3.2;
      const x = A.x + Math.cos(A.along) * off - Math.cos(up) * out;
      const z = A.z + Math.sin(A.along) * off - Math.sin(up) * out;
      const y = heightAt(x, z, A.isle);
      if (y < 0.12) continue;
      const c = crabs[slot];
      c.on = true; c.key = A.key; c.isle = A.isle; c.x = x; c.y = y; c.z = z;
      c.yaw = pick(A.x, A.z, 27) * Math.PI * 2; c.s = 0.8 + 0.5 * pick(A.x, A.z, 29);
      c.vis = 1; c.go = 0; c.phase = pick(A.x, A.z, 31) * 6; c.state = IDLE; c.timer = 1 + 5 * pick(A.x, A.z, 33); c.speed = 0;
      crabsDirty = true;
    }
  }

  const head = (c, dx, dz, speed) => {
    const l = Math.hypot(dx, dz) || 1;
    c.dx = dx / l; c.dz = dz / l; c.speed = speed;
    // crabs run sideways: their local z points the way they go
    c.yaw = Math.atan2(-c.dx, c.dz) + (rnd() < 0.5 ? Math.PI : 0);
  };

  function updateCrabs(dt, cam) {
    let n = 0;
    const arr = cr.data.array;
    for (let i = 0; i < CRABS; i++) {
      const c = crabs[i];
      if (!c.on) continue;
      const ox = c.x, oz = c.z, ovis = c.vis, ogo = c.go;
      const fx = c.x - cam.x, fz = c.z - cam.z;
      const threat = fx * fx + fz * fz < 30 && cam.y - c.y < 4;
      c.timer -= dt;
      switch (c.state) {
        case IDLE:
          if (threat) { head(c, fx + (rnd() - 0.5) * 2, fz + (rnd() - 0.5) * 2, 3 + rnd() * 1.5); c.state = FLEE; c.timer = 0.6 + rnd() * 0.9; }
          else if (c.timer < 0) { const a = rnd() * Math.PI * 2; head(c, Math.cos(a), Math.sin(a), 0.35 + rnd() * 0.3); c.state = SHUFFLE; c.timer = 0.3 + rnd() * 0.8; }
          break;
        case SHUFFLE:
          if (threat) { head(c, fx, fz, 3.4); c.state = FLEE; c.timer = 0.6 + rnd() * 0.9; }
          else if (c.timer < 0) { c.state = IDLE; c.speed = 0; c.timer = 2 + rnd() * 6; }
          break;
        case FLEE:
          if (c.timer < 0) { c.state = DIG; c.speed = 0; }
          break;
        case DIG:
          c.vis = Math.max(0, c.vis - dt * 3.5);
          if (c.vis === 0) { c.state = HIDDEN; c.timer = 4 + rnd() * 6; }
          break;
        case HIDDEN:
          if (c.timer < 0 && fx * fx + fz * fz > 110) c.state = EMERGE;
          break;
        case EMERGE:
          c.vis = Math.min(1, c.vis + dt * 1.2);
          if (c.vis === 1) { c.state = IDLE; c.timer = 1 + rnd() * 4; }
          break;
      }
      if (c.speed > 0) {
        const nx = c.x + c.dx * c.speed * dt, nz = c.z + c.dz * c.speed * dt;
        const ny = heightAt(nx, nz, c.isle);
        if (ny < 0.08 || ny > 3.2) {
          // the sea or the scrub: stop and dig in (or turn back if only shuffling)
          if (c.state === FLEE) { c.state = DIG; } else { c.state = IDLE; c.timer = 1 + rnd() * 3; }
          c.speed = 0;
        } else { c.x = nx; c.z = nz; c.y = ny; }
      }
      c.go = c.speed > 0 ? Math.min(1, c.speed / 1.5 + 0.3) : 0;
      if (c.x !== ox || c.z !== oz || c.vis !== ovis || c.go !== ogo) crabsDirty = true;
      const j = n * 8;
      arr[j] = c.x; arr[j + 1] = c.y; arr[j + 2] = c.z; arr[j + 3] = c.yaw;
      arr[j + 4] = c.s; arr[j + 5] = c.go; arr[j + 6] = c.vis; arr[j + 7] = c.phase;
      n++;
    }
    if (n !== cr.geometry.instanceCount) crabsDirty = true;
    cr.geometry.instanceCount = n;
    cr.mesh.visible = n > 0;
    if (crabsDirty && n) {
      cr.data.clearUpdateRanges();
      cr.data.addUpdateRange(0, n * 8);
      cr.data.needsUpdate = true;
    }
    crabsDirty = false;
  }

  return {
    group,
    refill(wanted, cam) {
      make();
      refillButterflies(wanted, cam);
      refillCrabs(wanted, cam);
      refillFireflies(wanted, cam);
    },
    update(dt, time, camera) {
      if (!cr) return;
      updateCrabs(Math.min(dt, 0.1), camera.position);
      // butterflies by day, fireflies by night
      bf.mesh.visible = bf.geometry.instanceCount > 0 && WS.night < 0.5;
      ff.mesh.visible = ff.geometry.instanceCount > 0 && WS.night > 0.3;
    },
    hide() {
      if (!bf) return;
      bf.mesh.visible = false;
      cr.mesh.visible = false;
      ff.mesh.visible = false;
      bf.geometry.instanceCount = 0;
      ff.geometry.instanceCount = 0;
      for (const c of crabs) c.on = false;
    },
    get counts() { return { butterflies: bf?.geometry.instanceCount ?? 0, crabs: cr?.geometry.instanceCount ?? 0, fireflies: ff?.geometry.instanceCount ?? 0 }; },
  };
}
