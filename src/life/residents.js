// The fish that live on the things on the floor: a school working up and down over a wreck's holds, jacks
// patrolling round the bigger wrecks and the pinnacles, anthias hanging each over its own patch of a crown,
// a few sheltering in every arch. Wrecks and pinnacles out in open water are where the fish are.
//
// None of it is simulated. A school goes round its own loop, every fish keeping its place in it with a little
// play, and an anthias goes round its own small loop over its patch; all of that is worked out in the vertex
// shader from the time. Only a swimmer coming close bends them away. So it costs nothing a frame: homes are
// written once, when a feature is built near you, and given up when you leave it.
//
//   const residents = createResidents({ renderer, scene })
//   residents.house(slots)      after the features near you change (things.js does this)
//   residents.update(time, camera)
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec3, uniform, instancedBufferAttribute, instanceIndex, normalGeometry, normalLocal, positionGeometry,
  cross, normalize, length, sin, cos, hash, smoothstep, sign,
} from 'three/tsl';
import { fishGeometry, SHAPES } from './fish-geometry.js';
import { fishMaterial, swimPose, finKind } from './fish-material.js';
import { rng } from '../core/noise.js';
import { floorAt } from '../world/archipelago.js';
import { warm } from '../core/warm.js';

// pool size, body length (m), cruising speed (m/s), tail beats a second
const KINDS = {
  bait: { cap: 900, size: 0.16, speed: 0.6, beat: 2.6 },
  snapper: { cap: 160, size: 0.3, speed: 0.4, beat: 1.4 },
  jack: { cap: 48, size: 0.7, speed: 1.1, beat: 1.0 },
  anthias: { cap: 240, size: 0.12, speed: 0.1, beat: 1.8 },
};
/** How near (m, from its edge) a feature must be for its fish to be out. */
export const RESIDENT_RANGE = 90;

/**
 * Every fish of a feature, as rows: kind, loop centre x y z, loop radius, phase, turn rate (rad/s, signed),
 * the loop's heading and how round it is (1 a circle, less long and thin), and the fish's place in its school
 * (along, up, across) and length.
 */
export function residentsOf(f) {
  const r = rng(f.id * 7919 + 5), rows = [];
  // a school: one loop, every fish in it keeping a place in a loose shoal of the given size
  const school = (kind, n, cx, cy, cz, R, yaw, round, [sa, su, sx]) => {
    const K = KINDS[kind], w = ((r() < 0.5 ? -1 : 1) * K.speed) / R, phase = r() * 6.283;
    for (let i = 0; i < n; i++) {
      const g = () => (r() + r() + r() - 1.5) / 1.5;
      rows.push([kind, cx, cy, cz, R, phase, w, yaw, round, g() * sa, g() * su, g() * sx, K.size * (0.8 + r() * 0.4)]);
    }
  };
  // fish each over a spot of its own: on small slow loops a little off the rock
  const hover = (kind, n, pick) => {
    const K = KINDS[kind];
    for (let i = 0; i < n; i++) {
      const [x, z] = pick(), R = 0.2 + r() * 0.35;
      rows.push([kind, x, floorAt(x, z) + 0.5 + r() * 1.6, z, R, r() * 6.283, ((r() < 0.5 ? -1 : 1) * K.speed) / R, r() * 6.283, 0.6 + r() * 0.4, 0, 0, 0, K.size * (0.8 + r() * 0.4)]);
    }
  };
  const near = (cx, cz, rad) => () => { const a = r() * 6.283, d = Math.sqrt(r()) * rad; return [cx + Math.cos(a) * d, cz + Math.sin(a) * d]; };
  const { x, y, z } = f;
  if (f.kind === 'wreck') {
    // (along a wreck: its axis is (cos yaw, -sin yaw), as wrecks.js lays it)
    const ax = Math.cos(f.yaw), az = -Math.sin(f.yaw), at = (s) => [x + ax * s, z + az * s];
    if (f.type === 'launch') {
      school('bait', 70, x, y + 2.2, z, 2.6, f.yaw, 0.6, [1.1, 0.4, 0.7]);
      hover('anthias', 16, near(x, z, 3.5));
    } else if (f.type === 'sloop') {
      const [sx, sz] = at(-8);
      school('snapper', 50, sx, y + 3, sz, 6, f.yaw, 0.6, [2.2, 0.6, 1.3]);
      school('bait', 220, x, y + 4, z, 5, f.yaw, 0.5, [2.2, 0.8, 1.4]);
      hover('anthias', 30, near(sx, sz, 6));
    } else if (f.type === 'freighter') {
      // over the holds, up and down the length of her; jacks round the whole ship; snappers in the bow's lee
      school('bait', 420, x, y + 10.5, z, 15, f.yaw, 0.3, [3.6, 1.2, 2.4]);
      school('jack', 16, x, y + 13, z, 26, f.yaw, 0.55, [3, 1.2, 2.5]);
      const [bx, bz] = at(32);
      school('snapper', 60, bx, y + 3.5, bz, 7, f.yaw + 1.2, 0.7, [2.4, 0.7, 1.5]);
      // and inside her: snappers keeping to the shade of the after hold, a shoal in the one the deck fell into,
      // a few small fish in the deckhouse's lower level
      const [hx, hz] = at(-8.5), [gx, gz] = at(2.5), [dx, dz] = at(-24);
      school('snapper', 22, hx, y + 2.6, hz, 2.2, f.yaw, 0.35, [1.4, 0.5, 0.9]);
      school('bait', 90, gx, y + 3.2, gz, 2.4, f.yaw, 0.35, [1.4, 0.6, 1]);
      school('bait', 40, dx, y + 7.6, dz, 1.6, f.yaw, 0.4, [1, 0.3, 0.7]);
    }
    // (the steamer lies far below where any of these live)
  } else if (f.kind === 'pinnacle' && f.top > -40) {
    hover('anthias', 140, near(x, z, Math.min(14, f.r * 0.3)));
    school('jack', 12, x, f.top - 5, z, f.r * 0.75, 0, 0.8, [3, 1.5, 2.4]);
    const a = r() * 6.283;
    school('bait', 320, x + Math.cos(a) * f.r * 0.45, f.top - 2, z + Math.sin(a) * f.r * 0.45, 7, a, 0.6, [2.6, 1, 1.8]);
  } else if (f.kind === 'arch') {
    school('bait', 40, x, y + f.h * 0.5, z, 1.8, f.yaw, 0.5, [0.9, 0.4, 0.6]);
  }
  return rows;
}

export function createResidents({ renderer = null, scene = null } = {}) {
  const group = new THREE.Group();
  group.name = 'residents';
  const timeU = uniform(0);
  const who = uniform(new THREE.Vector3(0, 100, 0));
  const ORDER = Object.entries(KINDS), kinds = [], byName = {};
  // the homes asked for (written once every kind is made), and whether the fish are in the world yet
  let wanted = [], warming = false, drawn = false;

  /** One kind: its pool of homes, its shader and its body (painted and built the first time it is wanted). */
  function make(species, K) {
    // a fish's home is twelve numbers in one buffer (a body has five already, and a pipeline may have eight)
    const homes = new THREE.InstancedInterleavedBuffer(new Float32Array(K.cap * 12), 12);
    const view = (at) => instancedBufferAttribute(new THREE.InterleavedBufferAttribute(homes, 4, at));
    const L = view(0), M = view(4), P = view(8);
    const material = fishMaterial(species);
    material.positionNode = Fn(() => {
      const t = timeU;
      const h = hash(instanceIndex.add(311)), h2 = hash(instanceIndex.add(977));
      // round its loop: the point now, and the way it is going
      const a = M.x.add(t.mul(M.y));
      const ux = cos(M.z), uz = sin(M.z).negate();
      const lx = cos(a).mul(L.w), lz = sin(a).mul(L.w).mul(M.w);
      const tx = sin(a).negate().mul(L.w).mul(sign(M.y)), tz = cos(a).mul(L.w).mul(M.w).mul(sign(M.y));
      const centre = vec3(L.x.add(ux.mul(lx)).sub(uz.mul(lz)), L.y, L.z.add(uz.mul(lx)).add(ux.mul(lz)));
      const forward = normalize(vec3(ux.mul(tx).sub(uz.mul(tz)), sin(t.mul(0.4).add(h.mul(30))).mul(0.12), uz.mul(tx).add(ux.mul(tz))));
      const right = normalize(cross(forward, vec3(0, 1, 0)));
      const up = cross(right, forward);
      // its place in the shoal, with a little play, rising and falling a little
      const play = vec3(sin(t.mul(0.53).add(h.mul(40))), sin(t.mul(0.37).add(h2.mul(40))).mul(0.6), sin(t.mul(0.61).add(h2.mul(53))));
      const at = centre.add(forward.mul(P.x)).add(up.mul(P.y)).add(right.mul(P.z)).add(play.mul(P.w.mul(1.5)));
      // and away from a swimmer who comes close
      const off = at.sub(who), d = length(off).max(1e-3);
      const away = off.div(d).mul(smoothstep(K.size * 30, K.size * 6, d).mul(K.size * 14));
      const beat = t.mul(K.beat * 6.283).add(h.mul(6.283));
      const local = swimPose(positionGeometry, beat, float(0.1), finKind()).mul(P.w);
      const n = normalGeometry;
      normalLocal.assign(forward.mul(n.x).add(up.mul(n.y)).add(right.mul(n.z)));
      return at.add(away).add(forward.mul(local.x)).add(up.mul(local.y)).add(right.mul(local.z));
    })();
    const mesh = new THREE.InstancedMesh(fishGeometry(SHAPES[species], { rings: 10, segments: 8, fins: 0.5 }), material, K.cap);
    mesh.name = `resident-${species}`;
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = false;
    // (the shader places every fish itself; the instance matrices stay as they are, the identity)
    const identity = new THREE.Matrix4();
    for (let i = 0; i < K.cap; i++) mesh.setMatrixAt(i, identity);
    mesh.count = 0;
    mesh.visible = false;
    return { species, K, homes, mesh };
  }

  function write() {
    for (const k of kinds) k.mesh.count = 0;
    for (const { rows } of wanted) for (const row of rows) {
      const k = byName[row[0]];
      const i = k.mesh.count;
      if (i >= k.K.cap) continue;
      for (let j = 0; j < 12; j++) k.homes.array[i * 12 + j] = row[j + 1];
      k.mesh.count++;
    }
    for (const k of kinds) {
      k.homes.needsUpdate = true;
      k.mesh.visible = k.mesh.count > 0;
    }
  }

  return {
    group,
    /** Gives the fish of these features (each { f, rows }) their homes; everyone else goes. */
    house(list) {
      wanted = list.slice();
      if (kinds.length === ORDER.length) write();
    },
    update(time, camera) {
      timeU.value = time;
      who.value.copy(camera.position);
      if (!renderer || (!wanted.length && !kinds.length)) return;
      // the first time any are wanted: one kind made a frame (a texture to paint and a body to build)
      if (kinds.length < ORDER.length) {
        const [species, K] = ORDER[kinds.length];
        const k = make(species, K);
        kinds.push(k);
        byName[species] = k;
        if (kinds.length === ORDER.length) write();
        return;
      }
      // then their shaders are built, off the frame, and only then are they put in the world
      if (!warming) {
        warming = true;
        // (compiling wants them visible; they are not in the world yet, so that shows nothing)
        Promise.all(kinds.map((k) => { k.mesh.visible = true; return warm(renderer, k.mesh, camera, scene); })).then(() => {
          for (const k of kinds) { k.mesh.visible = k.mesh.count > 0; group.add(k.mesh); }
          drawn = true;
        });
      }
    },
    /** How many of each kind have homes now, and whether they are being drawn. */
    stats() {
      const out = Object.fromEntries(ORDER.map(([s]) => [s, 0]));
      for (const { rows } of wanted) for (const row of rows) out[row[0]]++;
      return { ...out, drawn };
    },
  };
}
