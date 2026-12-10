// The things to find on the sea floor (features.js says where), built only as you come near them and let go
// again when you are far off: the wrecks (wrecks.js), a whale's bones, the chimneys of the vents, rock arches,
// fields of fallen boulders and the reef on each pinnacle's crown (garden.js). Building is spread over frames
// within a small budget, nearest first. It also keeps the swimmer out of them: solids(position, radius) pushes a
// point clear of every hull, wall and rock. And it gives the fish that live on them (life/residents.js) their
// homes while you are near.
import * as THREE from 'three/webgpu';
import { warm } from '../core/warm.js';
import { rng, fbm2, smooth } from '../core/noise.js';
import { floorAt } from './archipelago.js';
import { FEATURES } from './features.js';
import { Kit, rgb, thingMaterial } from './wreck-kit.js';
import { WRECKS } from './wrecks.js';
import { garden } from './garden.js';
import { createOuterReef } from '../life/outer-reef.js';
import { createResidents, residentsOf, RESIDENT_RANGE } from '../life/residents.js';

// ---------------------------------------------------------------- the whale fall

/**
 * A great whale's skull, lying where it settled with its spine behind it at `back` and the snout pointing away
 * along -(ca, sa): a long flat rostrum, broad at its root and grooved down the middle; the braincase behind it,
 * domed and rising to the crest at the back; the bony brows standing out sideways over the eye sockets, which are
 * pressed in under them. One closed surface lofted along it, its flat palate down in the sand.
 */
function* skull(k, f, back, ca, sa, bone, old) {
  const len = 4.6;
  // its frame: x forward along the snout, y up, z across; tilted a little as it lies, the snout dug in
  const yaw = Math.atan2(sa, -ca), tip = floorAt(back[0] - ca * len, back[2] - sa * len);
  k.push(Kit.frame(back[0], back[1] + 0.08, back[2], yaw, Math.atan2(tip - back[1], len) - 0.01, (f.id % 3 - 1) * 0.05));
  // half width along it (u: 0 at the back, 1 at the snout's tip), the brows standing out at u ~ 0.26
  const hw = (u) => (0.16 + 0.78 * Math.pow(1 - u, 0.85) + 0.55 * Math.exp(-(((u - 0.25) / 0.07) ** 2)) - 0.16 * Math.exp(-(((u - 0.36) / 0.04) ** 2))) * smooth(-0.04, 0.09, u) * smooth(1.03, 0.94, u);
  // height of the dome along it: the crest at the back, falling to the flat snout
  const ht = (u) => (0.16 + 0.5 * Math.exp(-(((u - 0.11) / 0.14) ** 2)) + 0.2 * (1 - u)) * smooth(-0.04, 0.07, u) * smooth(1.03, 0.94, u);
  const shape = (u, a) => {
    const t = a * Math.PI * 2, cz = Math.cos(t), sy = Math.sin(t), x = u * len;
    // the eye's socket: the side pressed in under the brow
    const socket = 1 - 0.3 * Math.exp(-(((u - 0.27) / 0.045) ** 2)) * Math.exp(-(((sy + 0.15) / 0.35) ** 2));
    let y = sy > 0 ? ht(u) * Math.pow(sy, 0.75) : (0.05 + 0.12 * ht(u)) * sy;
    // the groove down the snout, the crest's ridge
    if (sy > 0) y -= 0.06 * Math.exp(-((cz / 0.18) ** 2)) * smooth(0.33, 0.45, u) * ht(u) * 4;
    const z = hw(u) * Math.sign(cz) * Math.pow(Math.abs(cz), 0.8) * socket;
    // (a little unevenness: sines, not noise, as this is near a thousand points looked at three times each)
    return [x, y + Math.sin(x * 3.1 + z * 2.3 + f.id) * Math.sin(z * 4.1 - x * 1.7) * 0.02, z];
  };
  // darker, older bone in the sockets and underneath; pale on the crowns
  const shade = (u, a) => {
    const t = a * Math.PI * 2;
    if (Math.exp(-(((u - 0.27) / 0.06) ** 2)) * Math.exp(-(((Math.sin(t) + 0.15) / 0.4) ** 2)) > 0.3) return [old[0] * 0.5, old[1] * 0.45, old[2] * 0.4];
    return Math.sin(t) < -0.2 || Math.sin(u * 23 + f.id) * Math.sin(t * 3 + u * 7) > 0.35 ? old : bone;
  };
  k.set(bone, 0.12, 1);
  // (in quarters, a step each: the seams between them are exact, as each point is worked out from u and a alone)
  for (let q = 0; q < 4; q++) {
    const U = (u) => (q + u) / 4;
    k.sheet((u, a) => shape(U(u), a), 8, 24, null, (u, a) => shade(U(u), a), (u, a) => [U(u) * len, a * 3.2]);
    yield;
  }
  k.solidBox(len * 0.4, 0.2, 0, len * 0.8, 0.6, 1.6);
  k.pop();
}

function* whalefall(f) {
  const r = rng(f.id * 71 + 5), k = new Kit();
  const bone = rgb('#d8d1bd'), old = rgb('#b9ae94');
  const ca = Math.cos(f.yaw), sa = Math.sin(f.yaw);
  // along the spine from the skull (t = 0) to the tail, in a slow curve as it settled
  const spine = (t, lift = 0) => {
    const s = t * 15 - 3, bend = Math.sin(t * 2.4) * 1.6;
    const x = f.x + ca * s - sa * bend, z = f.z + sa * s + ca * bend;
    return [x, floorAt(x, z) + lift, z];
  };
  // patches of the mat of bacteria the bones lie in, white and orange
  for (let i = 0; i < 40; i++) {
    const p = spine(r.range(-0.05, 1.05)), a = r() * Math.PI * 2, d = Math.pow(r(), 0.6) * 2.6;
    const x = p[0] + Math.cos(a) * d, z = p[2] + Math.sin(a) * d, s = r.range(0.2, 0.6);
    k.set(r() < 0.4 ? rgb('#c98d55') : rgb('#ddd6c4'), 0, 1);
    k.rock(x, floorAt(x, z) + 0.01, z, s, 0.05, s * r.range(0.5, 1), i, { detail: 1, rough: 0.4, solid: false });
    if (i % 14 === 13) yield;
  }
  // the skull and the two jaws lying open
  k.as('stone');
  yield* skull(k, f, spine(0), ca, sa, bone, old);
  k.set(bone, 0.15, 1);
  for (const side of [-1, 1]) {
    // each jaw a long bowed bone, flattened, thick at the hinge and thinning to the chin
    const pts = [];
    for (let t = 0; t <= 1; t += 0.1) {
      const s = -2.4 - t * 5.4, w = side * (1.15 + Math.sin(t * Math.PI) * 1.25 + t * 0.4);
      const x = f.x + ca * s - sa * w, z = f.z + sa * s + ca * w;
      pts.push([x, floorAt(x, z) + 0.16 - t * 0.04, z]);
    }
    k.tube(pts, (t) => 0.24 - t * 0.12 + (t < 0.1 ? 0.08 * (1 - t / 0.1) : 0), 7, { cap: true });
    yield;
  }
  // vertebrae, smaller toward the tail, a few dragged out of line
  for (let i = 0; i < 38; i++) {
    const t = 0.05 + (i / 38) * 0.95, sz = 0.42 * (1 - t * 0.75);
    const p = spine(t, sz * 0.8);
    const off = r() < 0.12 ? [r.range(-1.2, 1.2), r.range(-1.2, 1.2)] : [0, 0];
    k.set(i % 5 ? bone : old, 0.15, 1);
    k.box(p[0] + off[0], p[1], p[2] + off[1], sz * 1.3, sz * 1.6, sz * 1.6, { yaw: -f.yaw + r.range(-0.3, 0.3), solid: false });
    if (t < 0.7) k.box(p[0] + off[0], p[1] + sz * 1.2, p[2] + off[1], sz * 0.4, sz * 1.4, sz * 0.2, { yaw: -f.yaw, roll: r.range(-0.6, 0.6), solid: false });
    if (i % 10 === 9) yield;
  }
  yield;
  // the ribs, fallen outward either side
  k.set(bone, 0.15, 1);
  for (let i = 0; i < 13; i++) for (const side of [-1, 1]) {
    if (r() < 0.15) continue;
    const t = 0.12 + i * 0.026, root = spine(t, 0.5), len = 2.6 + Math.sin((i / 13) * Math.PI) * 1.6;
    const pts = [];
    for (let s = 0; s <= 1; s += 0.2) {
      const out = side * s * len, back = s * 0.6;
      const x = root[0] + ca * back - sa * out, z = root[2] + sa * back + ca * out;
      pts.push([x, Math.max(floorAt(x, z) + 0.08, root[1] + Math.sin(s * Math.PI) * 0.5 - s * 0.5), z]);
    }
    k.tube(pts, 0.07, 4);
    if (i % 4 === 3 && side > 0) yield;
  }
  // the flippers' bones
  for (const side of [-1, 1]) {
    const p = spine(0.22, 0.15);
    for (let b = 0; b < 5; b++) {
      const x = p[0] - sa * side * (2 + b * 0.35) + ca * b * 0.2, z = p[2] + ca * side * (2 + b * 0.35) + sa * b * 0.2;
      k.box(x, floorAt(x, z) + 0.1, z, 0.6 - b * 0.06, 0.12, 0.14, { yaw: -f.yaw + side * 0.4, solid: false });
    }
  }
  return [k];
}

// ---------------------------------------------------------------- the vents

function* vents(f) {
  const r = rng(f.id * 37 + 1), k = new Kit();
  const tones = ['#2e2925', '#463a2f', '#6f4a2c', '#8d6d3c', '#3a3633'].map(rgb), crust = rgb('#d4cdbc');
  const mussel = ['#2a2730', '#35302a', '#3d3a44', '#4a3f30'].map(rgb), mat = [rgb('#ddd6c4'), rgb('#c9a24f'), rgb('#e2dccb')];
  k.as('stone');
  for (const [n, c] of f.chimneys.entries()) {
    const base = c.y - c.h, r0 = c.h * 0.16 + 0.4, r1 = Math.max(0.18, c.h * 0.04);
    // a mound of fallen mineral round its foot
    k.set(tones[1], 0.2, 1);
    k.rock(c.x, base - 0.3, c.z, r0 * 2.2, r0 * 0.9, r0 * 2, n + f.id, { detail: 2, rough: 0.4 });
    const pts = [];
    const wob = r.range(0, 9), rings = Math.max(16, Math.round(c.h / 0.18));
    for (let i = 0; i <= rings; i++) { const t = i / rings; pts.push([c.x + fbm2(t * 3, wob) * c.h * 0.12, base + t * c.h, c.z + fbm2(wob, t * 3) * c.h * 0.12]); }
    const radius = (t) => (r0 + (r1 - r0) * Math.pow(t, 0.7)) * (1 + fbm2(t * c.h * 0.8, wob + 4) * 0.8);
    const at = k.count, it = k.ni;
    k.set(tones[0], 0.2, 1);
    // (round it finely enough for knobs a hand across, on a fat chimney too)
    k.tube(pts, radius, Math.min(40, Math.max(14, Math.round((Math.PI * 2 * r0) / 0.3))), { solid: true });
    yield;
    // a crust of mineral, not a smooth pipe: knobbed and ledged where each flow cooled, so it is rough to the eye
    // and the torch; banded in what it laid down, white near the top
    // (a tall one is thousands of vertices, each a few noises: a slice of them a step)
    for (let v = at, end = k.count; v < end; v++) {
      if ((v - at) % 400 === 399) yield;
      const x = k.position[v * 3], y = k.position[v * 3 + 1], z = k.position[v * 3 + 2], h = (y - base) / c.h;
      const rr = radius(Math.min(1, Math.max(0, h)));
      const ledge = Math.max(0, Math.sin(h * c.h * 2.1 + fbm2(x * 2, z * 2, 2) * 3) - 0.6) * 0.35;
      const d = rr * (0.2 * fbm2(x * 1.4 + y * 0.6, z * 1.4 - y * 0.5, 3) + 0.12 * fbm2(x * 4.5 - y * 2, z * 4.5 + y * 1.7, 2) + 0.06 * fbm2(x * 11 + y * 5, z * 11 - y * 4, 2) + ledge) * (h < 0.98 ? 1 : 0.3);
      k.position[v * 3] += k.normal[v * 3] * d; k.position[v * 3 + 1] += k.normal[v * 3 + 1] * d * 0.4; k.position[v * 3 + 2] += k.normal[v * 3 + 2] * d;
      const band = tones[Math.floor((h * 5 + fbm2(h * 9, n, 2) * 3 + 10)) % tones.length];
      const col = h > 0.75 && fbm2(v * 0.07, n, 2) > -0.05 ? crust : band;
      k.color[v * 3] = col[0]; k.color[v * 3 + 1] = col[1]; k.color[v * 3 + 2] = col[2];
    }
    yield;
    k.renormal(at, it);
    yield;
    // the throat at the top: a rim of knobs round a dark hole
    const top = pts[pts.length - 1], rt = radius(1);
    k.set(rgb('#120f0d'), 0, 1);
    k.rock(top[0], top[1] - rt * 0.15, top[2], rt * 0.75, rt * 0.2, rt * 0.75, n * 3 + 1, { detail: 0, rough: 0.2, solid: false });
    k.set(tones[3], 0.1, 1);
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2 + r() * 0.5; k.rock(top[0] + Math.cos(a) * rt * 0.9, top[1] + r.range(-0.05, 0.1), top[2] + Math.sin(a) * rt * 0.9, rt * 0.32, rt * 0.28, rt * 0.3, n * 11 + i, { detail: 0, rough: 0.4, solid: false }); }
    // flanges where the hot water spread sideways
    for (let i = 0; i < (c.h > 6 ? 3 : 1); i++) {
      const t = r.range(0.3, 0.85), p = pts[Math.round(t * rings)];
      k.set(tones[2], 0.3, 1);
      k.rock(p[0] + r.range(-0.3, 0.3), p[1], p[2] + r.range(-0.3, 0.3), radius(t) * r.range(1.15, 1.4), radius(t) * 0.3 + 0.1, radius(t) * r.range(1.1, 1.35), n * 7 + i, { detail: 2, rough: 0.6, solid: false });
    }
    yield;
    // round the foot: white and sulphur-yellow mats of bacteria, mussels packed in a band, and tube worms in
    // thickets (white tubes, red plumes), all where the warm water seeps out
    const big = c.h > 4 ? 1 : 0.4;
    for (let i = 0; i < 10 * big + 3; i++) {
      const a = r() * Math.PI * 2, d = r0 * r.range(1.2, 2.6);
      const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d, s = r.range(0.4, 1.1);
      k.set(r.pick(mat), 0, 1);
      k.rock(x, floorAt(x, z) + 0.01, z, s, 0.04, s * r.range(0.5, 1), n * 13 + i, { detail: 1, rough: 0.4, solid: false });
    }
    for (let i = 0; i < Math.round(150 * big); i++) {
      if (i % 25 === 24) yield;
      const a = r() * Math.PI * 2, d = r0 * r.range(0.85, 1.45) * (1 + 0.25 * Math.sin(a * 3 + n));
      const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d, s = r.range(0.09, 0.15);
      k.set(r.pick(mussel), 0, 1);
      k.rock(x, Math.max(floorAt(x, z), base - 0.3 + (r0 * 1.6 - d) * 0.4) + s * 0.3, z, s, s * 0.45, s * 0.55, n * 97 + i, { detail: 0, rough: 0.25, solid: false, yaw: r() * 6.3 });
    }
    yield;
    for (let cl = 0; cl < Math.round(6 * big) + 1; cl++) {
      const a = r() * Math.PI * 2, d = r0 * r.range(1, 1.9);
      const cx = c.x + Math.cos(a) * d, cz = c.z + Math.sin(a) * d;
      for (let w = 0; w < r.int(8, 15); w++) {
        const x = cx + r.range(-0.25, 0.25), z = cz + r.range(-0.25, 0.25), y = floorAt(x, z) - 0.1, h = r.range(0.4, 1.4) * (0.6 + big * 0.4);
        const lean = [r.range(-0.12, 0.12), r.range(-0.12, 0.12)];
        k.set(rgb('#d9d3c4'), 0, 1);
        k.tube([[x, y, z], [x + lean[0] * 0.5, y + h * 0.55, z + lean[1] * 0.5], [x + lean[0], y + h, z + lean[1]]], (t) => 0.03 - t * 0.008, 5, { cap: true });
        k.set(rgb(r() < 0.8 ? '#b8262a' : '#d0473a'), 0, 1);
        k.rock(x + lean[0], y + h + 0.05, z + lean[1], 0.06, 0.1, 0.06, w + cl * 17, { detail: 0, rough: 0.35, solid: false });
      }
      yield;
    }
  }
  return [k];
}

// ---------------------------------------------------------------- rock

const stone = ['#8b8473', '#7d776a', '#968e7b', '#6f6a5f'].map(rgb);

/** An arch of rock standing over the floor: swim under it. */
function* arch(f) {
  const r = rng(f.id * 19 + 3), k = new Kit();
  const span = f.r * 1.7, h = f.h + 2, ca = Math.cos(f.yaw), sa = Math.sin(f.yaw);
  const foot = (s) => { const x = f.x + ca * s, z = f.z + sa * s; return [x, floorAt(x, z), z]; };
  const a = foot(-span / 2), b = foot(span / 2);
  const pts = [];
  for (let t = 0; t <= 1.0001; t += 1 / 16) {
    const s = -span / 2 - 1 + t * (span + 2), lift = Math.sin(t * Math.PI);
    const x = f.x + ca * s, z = f.z + sa * s;
    pts.push([x + fbm2(t * 4, f.id) * 1.2, a[1] + (b[1] - a[1]) * t - 1.5 + (h + 1.5) * Math.pow(lift, 0.7), z + fbm2(f.id, t * 4) * 1.2]);
  }
  const thick = (t) => 1.7 + (1 - Math.sin(t * Math.PI)) * 1.6 + fbm2(t * 6, f.id + 2) * 1.4;
  k.set(stone[0], 1, 1);
  const at = k.count, it = k.ni;
  k.tube(pts.flatMap((p, i) => (i ? [[(p[0] + pts[i - 1][0]) / 2, (p[1] + pts[i - 1][1]) / 2, (p[2] + pts[i - 1][2]) / 2], p] : [p])), thick, 18, { solid: true });
  // roughen it: push each ring about so it reads as rock, not pipe, then light it as it now is
  for (let v = at; v < k.count; v++) {
    const x = k.position[v * 3], y = k.position[v * 3 + 1], z = k.position[v * 3 + 2];
    const d = fbm2(x * 0.3 + y * 0.2, z * 0.3 - y * 0.25) * 1.5 + fbm2(x * 1.1 - y * 0.7, z * 1.1 + y * 0.9) * 0.45;
    k.position[v * 3] += k.normal[v * 3] * d; k.position[v * 3 + 1] += k.normal[v * 3 + 1] * d; k.position[v * 3 + 2] += k.normal[v * 3 + 2] * d;
    const c = stone[Math.floor(Math.abs(y) * 0.7 + fbm2(x * 0.2, z * 0.2) * 4 + 8) % stone.length];
    k.color[v * 3] = c[0]; k.color[v * 3 + 1] = c[1]; k.color[v * 3 + 2] = c[2];
  }
  k.renormal(at, it);
  yield;
  // fallen pieces round its feet, and the rock it stands out of
  for (const p of [a, b]) {
    k.set(stone[1], 1, 1);
    k.rock(p[0], p[1] - 0.5, p[2], 4.2, 2.6, 3.8, f.id + (p === a ? 1 : 2), { detail: 2, rough: 0.35 });
  }
  for (const p of [a, b]) for (let i = 0; i < 5; i++) {
    const x = p[0] + r.range(-4, 4), z = p[2] + r.range(-4, 4), s = r.range(0.6, 1.8);
    k.set(r.pick(stone), 1, 1);
    k.rock(x, floorAt(x, z) + s * 0.2, z, s * 1.2, s * 0.8, s, f.id * 11 + i, { detail: 1 });
  }
  return [k];
}

/** A field of boulders come down from the wall or pinnacle above. */
function* boulders(f) {
  const r = rng(f.id * 53 + 9), k = new Kit();
  const n = Math.round(f.r * (f.deep ? 1.3 : 1.6));
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), 0.7) * f.r;
    const x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
    // mostly small, now and then one the size of a house
    const s = 0.4 + Math.pow(r(), 3.2) * (f.deep ? 5 : 3.8);
    k.set(r.pick(stone), f.deep ? 0.6 : 1, 1);
    k.rock(x, floorAt(x, z) + s * 0.15, z, s * r.range(0.9, 1.4), s * r.range(0.55, 0.9), s, f.id * 101 + i, { detail: s > 2.2 ? 2 : 1, yaw: r() * 6.3 });
    if (i % 5 === 4) yield;
  }
  return [k];
}

const BUILD = { whalefall, vents, arch, boulders, pinnacle: garden };

// ---------------------------------------------------------------- streaming

const NEAR = 230, FAR = 340, SHOW = 190, BUDGET = 1.2;

export function createThings({ renderer = null, scene = null, quality = {}, reef = null } = {}) {
  const group = new THREE.Group();
  group.name = 'seabed-things';
  const material = thingMaterial();
  const slots = FEATURES.filter((f) => (f.kind === 'wreck' ? WRECKS[f.type] : BUILD[f.kind])).map((f) => ({ f, state: 0, meshes: [], solids: [], job: null, d: Infinity }));
  const queue = [];
  let job = null, built = 0, compiled = false, frameMs = 0, worstMs = 0;
  // the fish, on whatever is built near you
  const residents = createResidents({ renderer, scene });
  group.add(residents.group);
  const housed = [];
  // the corals on the pinnacles' crowns: drawn with the island reefs' own (outer-reef.js), by a drawer of their
  // own made the first time one is near, put in the world once its shaders are built
  let crowns = null, crownsReady = false, crownsDirty = false;
  const crownCells = [], lastEye = new THREE.Vector3(1e9, 0, 0), lastLook = new THREE.Quaternion();
  function drawCrowns(camera) {
    if (!reef || !renderer) return;
    if (!crowns) {
      crowns = createOuterReef({ reef, quality });
      const saved = [];
      crowns.group.traverse((o) => { saved.push([o, o.visible, o.count]); o.visible = true; if (o.isInstancedMesh) o.count = 1; });
      warm(renderer, crowns.group, camera, scene).then(() => {
        for (const [o, visible, count] of saved) { o.visible = visible; if (o.isInstancedMesh) o.count = count; }
        group.add(crowns.group);
        crownsReady = true;
        crownsDirty = true;
      });
    }
    if (!crownsReady) return;
    // refilled when what is near changed, or the eye has moved or turned enough
    if (!crownsDirty && camera.position.distanceToSquared(lastEye) < 1 && camera.quaternion.angleTo(lastLook) < 0.08) return;
    crownsDirty = false;
    lastEye.copy(camera.position);
    lastLook.copy(camera.quaternion);
    crownCells.length = 0;
    for (const s of slots) if (s.state === 2 && s.cells) for (const c of s.cells) crownCells.push(c);
    crowns.rebuild(camera, crownCells);
  }

  function begin(slot) {
    const f = slot.f;
    slot.job = f.kind === 'wreck' ? WRECKS[f.type](f) : BUILD[f.kind](f);
    slot.state = 1;
  }
  /** One finished piece made into a mesh and colliders, over a few slices (a big piece is a lot of copying). */
  function* finish(slot, k) {
    if (k.cells?.length) { slot.cells = k.cells; crownsDirty = true; }
    if (k.ni) yield* meshOf(slot, k);
    for (const s of k.solids) {
      if (s.m) {
        s.inv = s.m.clone().invert().elements;
        // how far its corners reach, for a quick test first
        s.reach = Math.hypot(...s.h) * Math.max(Math.hypot(s.m.elements[0], s.m.elements[1], s.m.elements[2]), 1);
        s.cx = s.m.elements[12]; s.cy = s.m.elements[13]; s.cz = s.m.elements[14];
      } else { s.cx = s.c[0]; s.cy = s.c[1]; s.cz = s.c[2]; s.reach = s.r; }
      slot.solids.push(s);
    }
  }
  /** The piece's mesh, made over a few slices (a big piece is a lot of copying). */
  function* meshOf(slot, k) {
    // a young wreck has had less time to grow over
    const age = Math.min(1, slot.f.age ?? 1);
    if (age < 1) for (let i = 0; i < k.n * 4; i += 4) k.surf[i] *= age;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(k.used('position'), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(k.used('normal'), 3));
    yield;
    g.setAttribute('color', new THREE.BufferAttribute(k.used('color'), 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(k.used('surf'), 4));
    g.setAttribute('aPlate', new THREE.BufferAttribute(k.used('plate'), 2));
    yield;
    g.setIndex(new THREE.BufferAttribute(k.used('index'), 1));
    g.computeBoundingBox();
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    yield;
    const mesh = new THREE.Mesh(g, material);
    mesh.name = `${slot.f.kind}-${slot.f.type ?? slot.f.id}`;
    mesh.receiveShadow = true;
    // only the shallow ones are in the sun's shadow box often enough to be worth casting (and a crown of coral
    // is thousands of little shapes: too many for the shadow pass)
    mesh.castShadow = slot.f.y > -25 && slot.f.kind !== 'pinnacle';
    mesh.matrixAutoUpdate = false;
    mesh.visible = slot.d < SHOW;
    group.add(mesh);
    slot.meshes.push(mesh);
  }
  function release(slot) {
    for (const m of slot.meshes) { group.remove(m); m.geometry.dispose(); }
    slot.meshes.length = 0;
    slot.solids.length = 0;
    slot.state = 0;
    slot.job = null;
    slot.kits = null;
    slot.fin = null;
    if (slot.cells) { slot.cells = null; crownsDirty = true; }
  }

  // how long a step of building has lately been taking: a step is only started if it should end within the budget
  // (the first of a frame always is), so a frame holds one long step at most, not a long step on top of others
  let est = 0.5;
  function work(budget) {
    const t0 = performance.now();
    for (let t = t0; t - t0 < budget && (t === t0 || t - t0 + est < budget); t = performance.now()) {
      if (!job) {
        job = queue.shift();
        if (!job) break;
        if (job.state !== 0) { job = null; continue; }
        begin(job);
      }
      if (job.kits) {
        if (!job.fin) job.fin = finish(job, job.kits.pop());
        if (job.fin.next().done) {
          job.fin = null;
          if (!job.kits.length) { job.state = 2; job.job = job.kits = null; built++; job = null; }
        }
      } else {
        const step = job.job.next();
        if (step.done) job.kits = step.value.slice();
      }
      // (the estimate forgets a slow step only slowly: they come every few steps among quick ones)
      est = Math.max(est * 0.97, performance.now() - t);
    }
    const ms = performance.now() - t0;
    frameMs = ms;
    worstMs = Math.max(worstMs, ms);
  }

  const near = [];
  return {
    group,
    slots,
    update(dt, time, camera) {
      const p = camera.position;
      if (!compiled && renderer && scene) {
        compiled = true;
        const g = new THREE.PlaneGeometry(1, 1);
        g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12).fill(1), 3));
        g.setAttribute('aSurf', new THREE.BufferAttribute(new Float32Array(16).fill(1), 4));
        g.setAttribute('aPlate', new THREE.BufferAttribute(new Float32Array(8).fill(0.5), 2));
        warm(renderer, new THREE.Mesh(g, material), camera, scene);
      }
      queue.length = 0;
      for (const s of slots) {
        const d = Math.hypot(s.f.x - p.x, s.f.z - p.z) - s.f.r;
        s.d = d;
        if (s.state === 0 && d < NEAR) queue.push(s);
        else if (s.state === 2 && d > FAR) release(s);
        if (s.state === 2) { const show = d < SHOW; for (const m of s.meshes) m.visible = show; }
      }
      queue.sort((a, b) => a.d - b.d);
      if (job && job.d > FAR) { release(job); job = null; }
      // who has fish: rehoused only when that changes, which is seldom
      let moved = false;
      for (const h of slots) {
        const want = h.state === 2 && h.d < RESIDENT_RANGE;
        if (want !== !!h.housed) { h.housed = want; moved = true; }
      }
      if (moved) {
        housed.length = 0;
        for (const h of slots) if (h.housed) housed.push({ f: h.f, rows: (h.rows ??= residentsOf(h.f)) });
        residents.house(housed);
      }
      residents.update(time, camera);
      let crowned = crownsDirty;
      for (const s of slots) if (s.cells && s.state === 2) crowned = true;
      if (crowned) drawCrowns(camera);
      if (queue.length || job) work(BUDGET);
      else frameMs = 0;
    },
    /**
     * Pushes `p` (a Vector3) out of anything solid within `radius`; returns how many it touched. `velocity`, if
     * given, loses what was heading into them.
     */
    solids(p, radius, velocity = null) {
      let hits = 0;
      for (const s of slots) {
        if (s.state !== 2 || s.d > 8) continue;
        for (const b of s.solids) {
          const dx = p.x - b.cx, dy = p.y - b.cy, dz = p.z - b.cz;
          const reach = b.reach + radius;
          if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
          if (b.r) {
            const d = Math.hypot(dx, dy, dz);
            if (d >= b.r + radius || d < 1e-6) continue;
            const nx = dx / d, ny = dy / d, nz = dz / d, push = b.r + radius - d;
            p.x += nx * push; p.y += ny * push; p.z += nz * push;
            if (velocity) { const v = velocity.x * nx + velocity.y * ny + velocity.z * nz; if (v < 0) { velocity.x -= nx * v; velocity.y -= ny * v; velocity.z -= nz * v; } }
            hits++;
            continue;
          }
          // into the box's own frame, the nearest point of it, and out along the way back
          const e = b.inv, m = b.m.elements;
          const lx = e[0] * p.x + e[4] * p.y + e[8] * p.z + e[12], ly = e[1] * p.x + e[5] * p.y + e[9] * p.z + e[13], lz = e[2] * p.x + e[6] * p.y + e[10] * p.z + e[14];
          const [hx, hy, hz] = b.h;
          const cx = Math.max(-hx, Math.min(hx, lx)), cy = Math.max(-hy, Math.min(hy, ly)), cz = Math.max(-hz, Math.min(hz, lz));
          let ox = lx - cx, oy = ly - cy, oz = lz - cz, d = Math.hypot(ox, oy, oz), push;
          if (d >= radius) continue;
          if (d < 1e-6) {
            // inside it: out through the nearest face
            const fx = hx - Math.abs(lx), fy = hy - Math.abs(ly), fz = hz - Math.abs(lz);
            if (fx <= fy && fx <= fz) { ox = Math.sign(lx) || 1; oy = 0; oz = 0; push = fx + radius; }
            else if (fy <= fz) { ox = 0; oy = Math.sign(ly) || 1; oz = 0; push = fy + radius; }
            else { ox = 0; oy = 0; oz = Math.sign(lz) || 1; push = fz + radius; }
          } else { ox /= d; oy /= d; oz /= d; push = radius - d; }
          // the way out, back in the world's frame (the box's axes may be scaled: normalise)
          let nx = m[0] * ox + m[4] * oy + m[8] * oz, ny = m[1] * ox + m[5] * oy + m[9] * oz, nz = m[2] * ox + m[6] * oy + m[10] * oz;
          const l = Math.hypot(nx, ny, nz) || 1;
          nx /= l; ny /= l; nz /= l;
          p.x += nx * push; p.y += ny * push; p.z += nz * push;
          if (velocity) { const v = velocity.x * nx + velocity.y * ny + velocity.z * nz; if (v < 0) { velocity.x -= nx * v; velocity.y -= ny * v; velocity.z -= nz * v; } }
          hits++;
        }
      }
      return hits;
    },
    /** The built features near a point (for fish homes, lights, sound). */
    near(x, z, reach) {
      near.length = 0;
      for (const s of slots) if (s.state === 2 && Math.hypot(s.f.x - x, s.f.z - z) - s.f.r < reach) near.push(s.f);
      return near;
    },
    residents,
    stats() {
      let triangles = 0, shown = 0, solids = 0;
      for (const s of slots) {
        solids += s.solids.length;
        for (const m of s.meshes) if (m.visible) { shown++; triangles += m.geometry.index.count / 3; }
      }
      // (crowns: the corals drawn on the pinnacles' crowns, when they are near)
      const crown = crownsReady ? crowns.stats().drawn : 0;
      return { features: slots.length, built: slots.filter((s) => s.state === 2).length, building: job ? `${job.f.kind} ${job.f.type ?? ''}` : null, queued: queue.length, shown, triangles, solids, frameMs, worstMs, total: built, crown };
    },
    resetTiming() { worstMs = 0; },
  };
}
