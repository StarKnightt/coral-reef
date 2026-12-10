// The thing that lives in the dark: its body. Eleven metres of it, pale and wet, the build of an eel with a
// head too big for it: a flat wedge of a skull, wider than the body behind it, flared at the jaw hinges; a long
// hinged jaw that drops open far past where a jaw should stop while the skull tips back above it, so head on
// it is all mouth, upper and lower jaws and a black throat between, ringed with more teeth than fit (needles,
// and fangs too long to close over) and a line of cold lights along the gums; forward-set eyes under heavy
// brows that throw the torch straight back; rows of cold blue lights down its flanks; and a barbel under the
// chin with a lamp at its end. The fins are one thin ribbon above and below that runs out to a point at the
// tail.
//
// One mesh, drawn in world space. The body has no bones: it follows its own head. The brain (abyss.js) steers
// the head; every frame the path the head has swum is resampled into a spine of SPINE points (abyss-body keeps
// that trail), and each vertex finds its place on that spine by how far along the body it is, so the body
// flows through every turn the head made. On top of that runs the swimming wave, and the jaw turns about its
// hinge before any of it. All of that is in the vertex stage; the CPU moves 24 points a frame.
//
// Its light is its own: the photophores, the lure and the eyeshine are emissive and the material says so
// (userData.glows), so the deep's darkening (render/depth-light.js) leaves them alone and only the water
// between hides them with distance.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, uniform, uniformArray, float, vec2, vec3, int, sin, cos, mix, smoothstep, step, clamp, max, abs,
  pow, dot, normalize, cross, length, fract, floor, texture, varying, sign, positionGeometry, normalGeometry, normalLocal,
  positionWorld, normalView, positionViewDirection, frontFacing, cameraPosition,
} from 'three/tsl';
import { uniforms } from '../render/optics.js';
import { exp, uv, instancedBufferAttribute } from 'three/tsl';
import { torchAt } from '../render/depth-light.js';
import { detailTexture } from '../render/surface-detail.js';

/** Snout to tail tip (m). */
export const LENGTH = 11;
/** How thick it is for its length (the profile below is for a slimmer animal). */
const GIRTH = 1.5;
/** Points along the spine the body is bent through. */
export const SPINE = 24;
/** Where the lower jaw hinges: along the body (m from the tail) and height. */
const HINGE_X = LENGTH * 0.874, HINGE_Y = -0.03;
/** Where the eyes sit: along the body, and how high round the head from the lip line (radians). */
const EYE_S = 0.958, EYE_UP = 0.5, EYE_R = 0.075;
/** How far the skull tips back as the jaw drops (a fraction of the jaw's angle). */
const LIFT = 0.38;

// half-height and half-width of the body along its length (s: 0 tail tip .. 1 snout), Catmull-Rom between
// (a slim body, a narrow neck, then the skull: broadest at the jaw hinges, a blunt wedge to the snout)
const PROFILE = [
  [0.0, 0.014, 0.006], [0.06, 0.05, 0.022], [0.2, 0.11, 0.06], [0.4, 0.165, 0.105], [0.6, 0.2, 0.145],
  [0.72, 0.21, 0.165], [0.79, 0.19, 0.155], [0.84, 0.23, 0.24], [0.875, 0.25, 0.345], [0.92, 0.235, 0.33],
  // (the snout closes in a rounded cap: an open ring there read as a hole, a kink as a bullseye)
  [0.955, 0.2, 0.285], [0.977, 0.155, 0.24], [0.99, 0.11, 0.195], [0.996, 0.075, 0.145], [0.999, 0.038, 0.078],
  [1.0, 0.004, 0.006],
];
function profile(s) {
  const P = PROFILE;
  let i = 0;
  while (i < P.length - 2 && s > P[i + 1][0]) i++;
  const a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(P.length - 1, i + 2)];
  const t = Math.min(1, Math.max(0, (s - b[0]) / (c[0] - b[0])));
  const cr = (k) => {
    const p0 = a[k], p1 = b[k], p2 = c[k], p3 = d[k];
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  };
  return [Math.max(0.004, cr(1)) * GIRTH, Math.max(0.003, cr(2)) * GIRTH];
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The cross-section's outline: a slightly boxy ellipse, flatter under the belly, with a heavy brow ridge over
 *  each eye that ends in an overhang just above it. */
function section(s, theta) {
  const [h, w] = profile(s);
  const sy = Math.sin(theta), cz = Math.cos(theta);
  let y = h * Math.sign(sy) * Math.pow(Math.abs(sy), sy < 0 ? 0.8 : 0.92);
  let z = w * Math.sign(cz) * Math.pow(Math.abs(cz), 0.82);
  const up = Math.atan2(sy, Math.abs(cz)); // up from the side, either side
  const brow = 0.07 * smooth(0.9, 0.94, s) * (1 - smooth(0.962, 0.972, s)) * Math.max(0, 1 - ((up - 0.92) / 0.34) ** 2);
  if (brow > 0) { const k = 1 + brow / Math.max(0.05, Math.hypot(y, z)); y *= k; z *= k; }
  return [y, z];
}

// part ids, read by the material
const SKIN = 0, FIN = 1, EYE = 2, TOOTH = 3, BARBEL = 4, BULB = 5;

/** The body's mesh, built once: positions in metres in the body's own frame (x from the tail tip forward). */
function bodyGeometry(r) {
  const pos = [], nor = [], part = [], jaw = [], aux = [], idx = [];
  const vert = (x, y, z, nx, ny, nz, p, j, u, v) => {
    pos.push(x, y, z); nor.push(nx, ny, nz); part.push(p); jaw.push(j); aux.push(u, v);
    return pos.length / 3 - 1;
  };
  const jawAt = (s) => smooth(0.862, 0.892, s);
  // where the lips meet: the seam between the head's upper and lower halves, a little below the middle
  const SEAM = -0.2;

  // ---- the body, as two strips that share the seam line (so the jaw can open between them)
  const RINGS = 150, AROUND = 18;
  for (const lower of [false, true]) {
    const base = pos.length / 3;
    // the upper strip runs over the back from the right lip to the left; the lower under the belly
    const t0 = lower ? Math.PI - SEAM : SEAM, t1 = lower ? 2 * Math.PI + SEAM : Math.PI - SEAM;
    for (let i = 0; i <= RINGS; i++) {
      // rings closer together at the head, where the shape changes fastest
      const u = i / RINGS, s = 1 - Math.pow(1 - u, 1.25);
      const x = s * LENGTH;
      for (let k = 0; k <= AROUND; k++) {
        const th = t0 + ((t1 - t0) * k) / AROUND;
        const [y, z] = section(s, th);
        // normal from the outline's neighbours round and along
        const [y1, z1] = section(s, th + 0.01), [y2, z2] = section(Math.min(1, s + 0.004), th);
        const ax = 0, ay = y1 - y, az = z1 - z; // round
        const bx = (Math.min(1, s + 0.004) - s) * LENGTH, by = y2 - y, bz = z2 - z; // along
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        // facing out
        if (nx * 0 + ny * y + nz * z < 0) { nx = -nx; ny = -ny; nz = -nz; }
        // (the last ring is the snout's point: it faces straight ahead)
        if (s > 0.9995) { nx = 1; ny = 0; nz = 0; }
        const l = Math.hypot(nx, ny, nz) || 1;
        vert(x, y, z, nx / l, ny / l, nz / l, SKIN, lower ? jawAt(s) : -LIFT * jawAt(s), Math.atan2(Math.sin(th), Math.cos(th)), s);
      }
    }
    const W = AROUND + 1;
    for (let i = 0; i < RINGS; i++) {
      for (let k = 0; k < AROUND; k++) {
        const a = base + i * W + k, b = a + W;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }

  // ---- the fins: a ribbon along the back and one under the belly, meeting at the tail
  const fin = (from, to, height, below) => {
    const N = 70, base = pos.length / 3;
    for (let i = 0; i <= N; i++) {
      const s = from + ((to - from) * i) / N;
      const [h] = profile(s);
      const span = Math.pow(Math.sin((Math.PI * (s - to)) / (from - to)), 0.65);
      const ragged = 1 - 0.18 * Math.pow(Math.abs(Math.sin(s * 173.1)), 6);
      const fh = height * span * ragged + 0.01;
      const y0 = below ? -h * 0.96 : h * 0.96, y1 = below ? y0 - fh : y0 + fh;
      const x = s * LENGTH;
      // rays lean back toward the tail
      vert(x, y0, 0, 0, 0, 1, FIN, 0, s * 90, 0);
      vert(x - fh * 0.35, y1, 0, 0, 0, 1, FIN, 0, s * 90, 1);
    }
    for (let i = 0; i < N; i++) { const a = base + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  };
  fin(0.63, 0.0, 0.3, false);
  fin(0.5, 0.0, 0.22, true);
  // pectorals: small ragged fans behind the head
  for (const side of [-1, 1]) {
    const s0 = 0.79, [h, w] = profile(s0), base = pos.length / 3;
    const ox = s0 * LENGTH, oy = -h * 0.35, oz = side * w * 0.95;
    const RAYS = 7;
    vert(ox, oy, oz, 0, 1, 0, FIN, 0, 0, 0);
    for (let k = 0; k <= RAYS; k++) {
      const a = -0.35 + (k / RAYS) * 1.25, L = 0.46 * (0.75 + 0.25 * Math.sin((k / RAYS) * Math.PI));
      vert(ox - Math.cos(a) * L, oy - Math.sin(a) * L * 0.55, oz + side * Math.sin(a + 0.4) * L * 0.45, 0, side, 0, FIN, k * 1.0, 1);
    }
    for (let k = 0; k < RAYS; k++) idx.push(base, base + 1 + k, base + 2 + k);
  }

  // ---- the eyes: small, set high, a little forward
  const sphere = (cx, cy, cz, rad, p, j, along = 0) => {
    const base = pos.length / 3, LAT = 8, LON = 12;
    for (let a = 0; a <= LAT; a++) {
      const phi = (a / LAT) * Math.PI;
      for (let b = 0; b <= LON; b++) {
        const th = (b / LON) * Math.PI * 2;
        const nx = Math.sin(phi) * Math.cos(th), ny = Math.cos(phi), nz = Math.sin(phi) * Math.sin(th);
        vert(cx + nx * rad, cy + ny * rad, cz + nz * rad, nx, ny, nz, p, j, along, 0);
      }
    }
    for (let a = 0; a < LAT; a++) for (let b = 0; b < LON; b++) {
      const i0 = base + a * (LON + 1) + b, i1 = i0 + LON + 1;
      idx.push(i0, i0 + 1, i1, i0 + 1, i1 + 1, i1);
    }
  };
  {
    // (set into the head under the brow, not bulging from it: from the front a bulge read as a frog's)
    for (const side of [-1, 1]) {
      const [y, z] = section(EYE_S, side > 0 ? EYE_UP : Math.PI - EYE_UP), r0 = Math.hypot(y, z), k = 1 - (EYE_R * 0.45) / r0;
      sphere(EYE_S * LENGTH - EYE_R * 0.3, y * k, z * k, EYE_R, EYE, -LIFT);
    }
  }

  // ---- teeth: needles along both lips, longer toward the front, and fangs that cannot close over
  const tooth = (s, side, up, len, rad, j, rake = 0, splay = 0) => {
    const [h, w] = profile(s);
    const sy = Math.sin(SEAM);
    const y0 = h * Math.sign(sy) * Math.pow(Math.abs(sy), 0.8) + (up ? -0.004 : 0.004);
    const z0 = side * w * Math.pow(Math.cos(SEAM), 0.82) * 0.86;
    const x0 = s * LENGTH;
    const dir = up ? 1 : -1;
    const base = pos.length / 3, SIDES = 4, SEG = 3;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG;
      // curved back toward the throat and in toward the middle
      const cx = x0 - (0.35 - rake) * len * t * t, cy = y0 + dir * len * t, cz = z0 - side * (0.25 + splay) * len * t;
      const rr = rad * (1 - t) + 0.0012;
      for (let q = 0; q < SIDES; q++) {
        const a = (q / SIDES) * Math.PI * 2;
        const nx = Math.cos(a), nz = Math.sin(a);
        vert(cx + nx * rr, cy, cz + nz * rr, nx, 0.2 * dir, nz, TOOTH, j, t, 0);
      }
    }
    for (let k = 0; k < SEG; k++) for (let q = 0; q < SIDES; q++) {
      const a = base + k * SIDES + q, b = base + k * SIDES + ((q + 1) % SIDES);
      // (wound to face out whichever way the tooth points)
      if (up) idx.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
      else idx.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
    }
  };
  // (spaced evenly along the lip, not along the body: the lip turns across the snout in its last few
  // centimetres of length, and teeth spaced by length left the front of the mouth bare)
  const lipAt = (() => {
    const N = 400, s0 = 0.88, S = [], A = [0];
    let px = 0, pz = 0;
    for (let i = 0; i <= N; i++) {
      const s = s0 + ((1 - s0) * i) / N, x = s * LENGTH, z = profile(s)[1];
      if (i) A.push(A[i - 1] + Math.hypot(x - px, z - pz));
      S.push(s); px = x; pz = z;
    }
    return (from, f) => {
      const a0 = A[Math.round(((from - s0) / (1 - s0)) * N)], want = a0 + (A[N] - a0) * f;
      let i = 1;
      while (i < N && A[i] < want) i++;
      return S[i - 1] + ((S[i] - S[i - 1]) * (want - A[i - 1])) / Math.max(1e-9, A[i] - A[i - 1]);
    };
  })();
  for (const side of [-1, 1]) {
    const UP = 22, LO = 18;
    // (not a comb: lengths all over the place, some raked, some splayed out, a few broken short or gone)
    const odd = () => {
      const k = r();
      return { len: k < 0.12 ? 0 : k < 0.27 ? 0.4 : 0.7 + 0.75 * r(), rake: (r() - 0.5) * 0.7, splay: (r() - 0.4) * 0.5 };
    };
    // (right round the front of the mouth, so head on they ring it)
    for (let i = 0; i < UP; i++) {
      const s = Math.min(0.9985, lipAt(0.884, (i + 0.5 + (r() - 0.5) * 0.3) / UP));
      const front = smooth(0.89, 0.99, s), o = odd();
      if (o.len) tooth(s, side, false, (0.04 + 0.08 * front) * o.len * GIRTH, (0.009 + 0.006 * front) * GIRTH, -LIFT * jawAt(s), o.rake, o.splay);
    }
    for (let i = 0; i < LO; i++) {
      const s = Math.min(0.998, lipAt(0.888, (i + 0.5 + (r() - 0.5) * 0.3) / LO));
      const front = smooth(0.89, 0.99, s), o = odd();
      if (o.len) tooth(s, side, true, (0.035 + 0.065 * front) * o.len * GIRTH, (0.008 + 0.005 * front) * GIRTH, jawAt(s), o.rake, o.splay);
    }
    // the fangs: hooked back, too long to close over
    tooth(0.972, side, false, 0.26 * GIRTH, 0.018 * GIRTH, -LIFT, -0.25, 0.1);
    tooth(0.951, side, false, 0.17 * GIRTH, 0.014 * GIRTH, -LIFT, -0.15, 0.25);
    tooth(0.977, side, true, 0.19 * GIRTH, 0.015 * GIRTH, 1, -0.2, 0.15);
    tooth(0.935, side, true, 0.12 * GIRTH, 0.012 * GIRTH, jawAt(0.935), -0.1, 0.3);
  }

  // ---- the barbel under the chin, and its lamp
  {
    const s = 0.962, [h] = profile(s);
    const x0 = s * LENGTH - 0.05, y0 = -h * 0.82;
    const N = 12, SIDES = 5, base = pos.length / 3;
    let end = null;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      const cx = x0 + 0.42 * t - 0.55 * t * t, cy = y0 - 1.05 * t + 0.13 * t * t;
      const rr = 0.016 * (1 - t) + 0.005;
      for (let q = 0; q < SIDES; q++) {
        const a = (q / SIDES) * Math.PI * 2;
        vert(cx + Math.cos(a) * rr * 0.4, cy, Math.sin(a) * rr, Math.cos(a), 0, Math.sin(a), BARBEL, 1, t, 0);
      }
      end = [cx, cy];
    }
    for (let k = 0; k < N; k++) for (let q = 0; q < SIDES; q++) {
      const a = base + k * SIDES + q, b = base + k * SIDES + ((q + 1) % SIDES);
      idx.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
    }
    sphere(end[0], end[1] - 0.045, 0, 0.055, BULB, 1, 1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('aJaw', new THREE.Float32BufferAttribute(jaw, 1));
  g.setAttribute('aAux', new THREE.Float32BufferAttribute(aux, 2));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return g;
}

/**
 * The body: its mesh (hidden until placed), the uniforms the brain drives, and the spine it follows.
 *   body.mesh                  add to the scene
 *   body.place(head, forward)  put it somewhere new, lying straight back from the head
 *   body.follow(head)          once a frame after the head has moved: the body flows after it
 *   body.u                     phase, amp, gape, lights, lure (uniforms)
 *   body.pointAt(s, out)       a point on the spine (s: 0 tail .. 1 snout), for the brain and the tests
 */
export function createAbyssBody({ r }) {
  const P = Array.from({ length: SPINE }, () => new THREE.Vector4());
  const T = Array.from({ length: SPINE }, () => new THREE.Vector4(0, 0, -1, 0));
  const UP = Array.from({ length: SPINE }, () => new THREE.Vector4(0, 1, 0, 0));
  const spineP = uniformArray(P, 'vec4'), spineT = uniformArray(T, 'vec4'), spineU = uniformArray(UP, 'vec4');
  const u = {
    /** the swimming wave's phase (radians) and size (m at the tail) */
    phase: uniform(0), amp: uniform(0.2),
    /** the jaw, radians open */
    gape: uniform(0),
    /** the photophores and the lure, 0..1 */
    lights: uniform(1), lure: uniform(1),
  };

  const geometry = bodyGeometry(r);
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  material.side = THREE.DoubleSide;
  material.userData.glows = true;
  const part = attribute('aPart', 'float'), jaw = attribute('aJaw', 'float'), aux = attribute('aAux', 'vec2');
  const isPart = (id) => step(abs(part.sub(id)), 0.5);
  const eyeAxis = varying(vec3(0, 0, 1), 'vAbyssEyeAxis');

  material.positionNode = Fn(() => {
    const p = positionGeometry, n0 = normalGeometry;
    // the jaw turns down about its hinge
    const g = u.gape.mul(jaw);
    const c = cos(g), sn = sin(g);
    const dx = p.x.sub(HINGE_X), dy = p.y.sub(HINGE_Y);
    const lx = dx.mul(c).add(dy.mul(sn)).add(HINGE_X).toVar();
    const ly = dy.mul(c).sub(dx.mul(sn)).add(HINGE_Y).toVar();
    // (and both spread sideways as they open, so head on the mouth is wide, not a slot)
    const lz = p.z.mul(float(1).add(u.gape.mul(max(jaw, jaw.mul(-1 / LIFT)).min(1)).mul(0.3))).toVar();
    const nx = n0.x.mul(c).add(n0.y.mul(sn)), ny = n0.y.mul(c).sub(n0.x.mul(sn));
    // the barbel trails and sways, more toward its lamp
    const hang = isPart(BARBEL).add(isPart(BULB)).mul(aux.x.mul(aux.x));
    const t = uniforms.time;
    lx.addAssign(sin(t.mul(1.1).add(0.6)).mul(0.07).sub(0.04).mul(hang));
    lz.addAssign(sin(t.mul(0.83)).mul(0.11).mul(hang));
    // its place on the spine
    const s = clamp(lx.div(LENGTH), 0, 1);
    const f = float(1).sub(s).mul(SPINE - 1);
    const i0 = floor(f).clamp(0, SPINE - 2).toInt();
    const k = f.sub(floor(f).clamp(0, SPINE - 2)).clamp(0, 1);
    const i1 = i0.add(int(1));
    const C = mix(spineP.element(i0).xyz, spineP.element(i1).xyz, k);
    const Tn = normalize(mix(spineT.element(i0).xyz, spineT.element(i1).xyz, k));
    const Un0 = normalize(mix(spineU.element(i0).xyz, spineU.element(i1).xyz, k));
    const R = normalize(cross(Tn, Un0));
    const Un = cross(R, Tn);
    // the swimming wave: next to nothing at the head (it holds steady and aims), building toward the tail
    const back = float(1).sub(s);
    const K = Math.PI * 2 * 1.3;
    const arg = u.phase.sub(back.mul(K));
    const size = u.amp.mul(back.pow(2.2).mul(0.97).add(smoothstep(0.08, 0.3, back).mul(0.03)));
    const wave = size.mul(sin(arg));
    const slope = size.mul(cos(arg)).mul(K / LENGTH);
    const Tb = normalize(Tn.add(R.mul(slope)));
    const Rb = normalize(R.sub(Tn.mul(slope)));
    normalLocal.assign(normalize(Tb.mul(nx).add(Un.mul(ny)).add(Rb.mul(n0.z))));
    // the eyes look forward and a little out to their side
    eyeAxis.assign(normalize(Tb.add(Rb.mul(sign(p.z).mul(0.3)))));
    return C.add(Rb.mul(lz.add(wave))).add(Un.mul(ly));
  })();

  // ---- skin
  const skin = isPart(SKIN), fin = isPart(FIN), eye = isPart(EYE), tooth = isPart(TOOTH), barbel = isPart(BARBEL), bulb = isPart(BULB);
  const detail = detailTexture();
  const theta = aux.x, along = aux.y;
  const lat = sin(theta); // -1 belly .. 1 back
  const xm = along.mul(LENGTH);
  const mottle = texture(detail, vec2(xm.mul(0.55), theta.mul(0.45))).b;
  const fine = texture(detail, vec2(xm.mul(2.3), theta.mul(1.7))).a;
  const belly = smoothstep(-0.15, -0.8, lat);
  // pale as something that has never seen the sun, bruised darker over the back, the belly whiter
  // (the markings thin out on the snout, where the skin's coordinates crowd to a point)
  const tip = smoothstep(0.998, 0.985, along);
  const blotch = smoothstep(0.45, 0.7, mottle).mul(smoothstep(-0.3, 0.4, lat)).mul(tip);
  const hide0 = mix(vec3(0.36, 0.355, 0.34), vec3(0.5, 0.48, 0.45), belly).mul(fine.mul(0.16).mul(tip).add(0.92));
  const hide1 = mix(hide0, vec3(0.12, 0.11, 0.12), blotch.mul(0.75));
  // old scars: dark ragged lines where something fought back
  const scar = smoothstep(0.93, 0.995, sin(xm.mul(2.1).add(theta.mul(4.1)).add(mottle.mul(7)))).mul(smoothstep(0.55, 0.75, mottle)).mul(step(along, 0.86));
  const hide2 = mix(hide1, vec3(0.08, 0.05, 0.05), scar.mul(0.8));
  // what makes it an animal and not a tube: gill slits behind the jaw, a lateral line of pores down each
  // flank, pleats in the throat that open with the jaw, gums at the roots of the teeth, warts on the head
  const xc = xm.sub(lat.add(0.12).pow(2).mul(0.2)); // (the slits curve back at their ends)
  const gu = xc.sub(LENGTH * 0.782).div(0.085);
  const gy = abs(lat.add(0.12)), gk = floor(gu);
  // (each a little shorter than the one before it, and each narrowing to its ends)
  const reach = float(0.62).sub(gk.mul(0.05));
  const taper = float(1).sub(smoothstep(reach.mul(0.3), reach, gy).mul(0.75));
  const slit = smoothstep(taper.mul(0.3), taper.mul(0.1), abs(fract(gu).sub(0.5))).mul(step(0, gu)).mul(step(gu, 4))
    .mul(smoothstep(reach, reach.sub(0.12), gy));
  const gillRim = smoothstep(0.5, 0.3, abs(fract(gu).sub(0.35))).mul(step(0, gu)).mul(step(gu, 4)).mul(smoothstep(0.7, 0.45, abs(lat.add(0.12))));
  const pores = smoothstep(0.035, 0.012, abs(lat.sub(0.1))).mul(smoothstep(0.3, 0.12, abs(fract(xm.div(0.07)).sub(0.5))))
    .mul(smoothstep(0.08, 0.14, along)).mul(smoothstep(0.79, 0.76, along));
  const pleat = smoothstep(0.55, 0.95, sin(theta.mul(42))).mul(smoothstep(-0.3, -0.55, lat))
    .mul(smoothstep(0.79, 0.83, along)).mul(smoothstep(0.985, 0.95, along));
  const rim = abs(lat.sub(Math.sin(-0.2))); // 0 at the lips
  const gum = smoothstep(0.085, 0.025, rim).mul(smoothstep(0.874, 0.889, along));
  const wart = smoothstep(0.72, 0.86, texture(detail, vec2(xm.mul(4.1), theta.mul(3.3))).a).mul(smoothstep(0.84, 0.9, along)).mul(smoothstep(-0.2, 0.3, lat)).mul(tip);
  const marked = hide2.mul(float(1).add(gillRim.mul(0.18)).sub(pleat.mul(0.4)).sub(wart.mul(0.3)).add(pores.mul(0.35)));
  const hide = mix(mix(marked, vec3(0.3, 0.07, 0.08), gum.mul(0.6)), vec3(0.11, 0.015, 0.02), slit);
  // inside the mouth: ridged flesh, raw red only at the gums, near black over the palate and the floor of the
  // jaw, and black down the throat (head on, a void framed by teeth, not a red tongue)
  const ridge = smoothstep(0.55, 1, sin(xm.mul(36).add(abs(theta).mul(3)).add(mottle.mul(5)))).mul(0.5);
  // (the gullet behind is dark wet flesh in rings: the torch finds it a metre or two in, then it is gone)
  const flesh = mix(vec3(0.2, 0.032, 0.038), vec3(0.016, 0.005, 0.006), smoothstep(0.02, 0.13, rim));
  const gullet = vec3(0.032, 0.011, 0.013).mul(mottle.mul(0.6).add(0.7)).mul(smoothstep(0.74, 0.86, along).mul(0.8).add(0.2));
  const inside = mix(gullet, flesh, smoothstep(0.87, 0.9, along)).mul(float(1).sub(ridge));
  const finCol = vec3(0.3, 0.26, 0.27).mul(float(1).sub(smoothstep(0.75, 1, sin(aux.x.mul(Math.PI)).abs()).mul(0.3)));
  const toothCol = mix(vec3(0.62, 0.58, 0.5), vec3(0.86, 0.85, 0.78), aux.x);
  const outerCol = hide.mul(skin.add(barbel)).add(finCol.mul(fin)).add(vec3(0.03, 0.03, 0.035).mul(eye)).add(toothCol.mul(tooth)).add(vec3(0.5, 0.75, 0.8).mul(bulb));
  material.colorNode = mix(inside, outerCol, select01(frontFacing).max(tooth.add(fin).add(eye).min(1)));
  // (wet: slime pooled in places glints sharper than the rest)
  material.roughnessNode = mottle.mul(0.3).add(0.17).mul(skin.add(barbel)).add(float(0.55).mul(fin)).add(float(0.05).mul(eye)).add(float(0.18).mul(tooth)).add(float(0.3).mul(bulb));
  // fins are thin: you see through them between the rays
  const rays = smoothstep(0.6, 1.0, sin(aux.x.mul(Math.PI * 2)).abs());
  material.opacityNode = float(1).sub(fin.mul(float(0.55).sub(rays.mul(0.25)).add(aux.y.mul(0.2))));
  material.alphaToCoverage = true;

  // ---- its own light
  // photophores: two rows down each flank, pulses running along them toward the tail
  const rowA = abs(lat.add(0.32)), rowB = abs(lat.add(0.72));
  // (not evenly: some missing, some dim, the way a living thing's lights are)
  const idA = floor(xm.div(0.21)), idB = floor(xm.div(0.33).add(0.5));
  const cell = fract(xm.div(0.21)).sub(0.5).mul(0.21);
  const spotA = smoothstep(0.03, 0.012, length(vec2(cell, rowA.mul(0.33)))).mul(step(0.25, fract(sin(idA.mul(12.9898)).mul(43758.5))));
  const cellB = fract(xm.div(0.33).add(0.5)).sub(0.5).mul(0.33);
  const spotB = smoothstep(0.026, 0.01, length(vec2(cellB, rowB.mul(0.3)))).mul(fract(sin(idB.mul(78.233)).mul(24634.6)).mul(0.7).add(0.3));
  const onBody = smoothstep(0.07, 0.12, along).mul(smoothstep(0.86, 0.82, along)).mul(skin).mul(select01(frontFacing));
  const pulse = sin(uniforms.time.mul(1.9).sub(xm.mul(1.6))).mul(0.45).add(0.55);
  const photo = spotA.add(spotB.mul(0.8)).mul(onBody).mul(pulse).mul(u.lights);
  const lamp = bulb.mul(u.lure).mul(sin(uniforms.time.mul(4.3)).mul(0.12).add(0.88)).add(barbel.mul(u.lure).mul(smoothstep(0.7, 1.0, aux.x)).mul(0.15));
  // eyeshine: the eye's back throws the torch straight back to where it came from
  const facing = max(dot(normalize(eyeAxis), normalize(cameraPosition.sub(positionWorld))), 0);
  const back = max(dot(normalView, positionViewDirection), 0);
  const torch = torchAt(positionWorld);
  const shine = torch.dot(vec3(0.33)).mul(pow(back, 3)).mul(smoothstep(0.2, 0.85, facing)).mul(eye).mul(7);
  // and inside the mouth, a line of small cold lights along each gum, lit as the jaw opens wide
  const gumCell = fract(xm.div(0.12)).sub(0.5).mul(0.12);
  const gumLight = smoothstep(0.017, 0.006, length(vec2(gumCell, rim.sub(0.1).mul(0.3))))
    .mul(smoothstep(0.895, 0.91, along)).mul(smoothstep(0.99, 0.975, along)).mul(skin).mul(float(1).sub(select01(frontFacing)))
    .mul(smoothstep(0.3, 0.8, u.gape));
  // and further in, a few down the roof of the throat
  // (few, small and not in step: a living thing's, not a corridor's)
  const thrId = floor(xm.div(0.43).add(theta.mul(0.3)));
  const thrCell = fract(xm.div(0.43).add(theta.mul(0.3))).sub(0.5).mul(0.43);
  const throatLight = smoothstep(0.02, 0.007, length(vec2(thrCell, abs(lat).sub(0.75).mul(0.35))))
    .mul(step(0.45, fract(sin(thrId.mul(91.7).add(sign(theta).mul(3.1))).mul(43758.5))))
    .mul(smoothstep(0.74, 0.78, along)).mul(smoothstep(0.89, 0.86, along)).mul(skin).mul(float(1).sub(select01(frontFacing)))
    .mul(smoothstep(0.3, 0.8, u.gape).mul(0.6).add(u.lights.mul(0.4)));
  // (and the teeth catch it at their roots, so in the dark the mouth's rim of teeth shows against the throat)
  const toothGlow = tooth.mul(float(1).sub(aux.x).pow(2)).mul(smoothstep(0.3, 0.8, u.gape)).mul(0.1);
  // (its lights show the flesh round them a little: in the dark, the throat is a dim red tunnel, not nothing)
  const throatGlow = smoothstep(0.76, 0.86, along).mul(smoothstep(0.93, 0.88, along)).mul(skin).mul(float(1).sub(select01(frontFacing)))
    .mul(float(1).sub(ridge)).mul(smoothstep(0.3, 0.8, u.gape));
  material.emissiveNode = vec3(0.009, 0.0016, 0.0022).mul(throatGlow).add(vec3(0.3, 0.68, 1.0).mul(photo.mul(2.4)))
    .add(vec3(0.35, 0.85, 1.0).mul(gumLight.mul(3.5).add(toothGlow).add(throatLight.mul(2.5))))
    .add(vec3(0.5, 0.95, 1.0).mul(lamp.mul(4)))
    .add(vec3(1.0, 0.82, 0.42).mul(shine));

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'abyss';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  // ---- its lights from far off: the photophores are a few centimetres across, so beyond a few metres
  // they are kept to a point or two of light (sprites at the rows' places), and so is the lure
  const LAMPS = 2 * 15 + 1;
  const lampData = new Float32Array(LAMPS * 4);
  const lampAttr = new THREE.InstancedBufferAttribute(lampData, 4);
  lampAttr.setUsage(THREE.DynamicDrawUsage);
  {
    const m = new THREE.SpriteNodeMaterial();
    m.transparent = true;
    m.depthWrite = false;
    m.blending = THREE.AdditiveBlending;
    m.fog = false;
    const a = instancedBufferAttribute(lampAttr);
    m.positionNode = a.xyz;
    const dist = length(a.xyz.sub(cameraPosition));
    const isLure = step(1.5, a.w);
    const size = max(dist.mul(0.0042), float(0.05)).mul(isLure.mul(0.6).add(1));
    m.scaleNode = vec2(size, size);
    const round = smoothstep(0.5, 0.0, length(uv().sub(0.5))).pow(1.8);
    // (w: 1 + 0.4 s along the body for a photophore, 2 for the lure)
    const pulse = sin(uniforms.time.mul(1.9).sub(a.w.fract().mul(LENGTH * 4))).mul(0.45).add(0.55);
    const on = mix(u.lights.mul(pulse), u.lure.mul(1.6), isLure);
    m.colorNode = mix(vec3(0.3, 0.68, 1.0), vec3(0.5, 0.95, 1.0), isLure).mul(round);
    m.opacityNode = on.mul(exp(dist.mul(uniforms.haze).mul(-1.1))).mul(smoothstep(4, 10, dist)).mul(step(0.5, a.w)).mul(1.5);
    const lamps = new THREE.Sprite(m);
    lamps.count = LAMPS;
    lamps.frustumCulled = false;
    lamps.renderOrder = 6;
    lamps.name = 'abyss-lamps';
    mesh.add(lamps);
  }
  const ls = Array.from({ length: 15 }, (_, k) => 0.18 + (k / 14) * 0.64);

  // ------------------------------------------------------------------ the trail the body follows (CPU)
  const CAP = 600, GAP = 0.05;
  const trail = new Float32Array(CAP * 3);
  let head = 0, count = 0;
  const push = (x, y, z) => {
    head = (head + 1) % CAP;
    trail[head * 3] = x; trail[head * 3 + 1] = y; trail[head * 3 + 2] = z;
    count = Math.min(CAP, count + 1);
  };
  const at = (k, out) => { const i = ((head - k) % CAP + CAP) % CAP; return out.set(trail[i * 3], trail[i * 3 + 1], trail[i * 3 + 2]); };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), tmp = new THREE.Vector3(), up = new THREE.Vector3();
  const pts = Array.from({ length: SPINE }, () => new THREE.Vector3());

  function resample() {
    // walk back along the trail, dropping a spine point every LENGTH / (SPINE - 1) metres
    const step = LENGTH / (SPINE - 1);
    let want = 0, k = 0, got = 0, walked = 0;
    at(0, a);
    pts[0].copy(a);
    got = 1; want = step;
    while (got < SPINE && k < count - 1) {
      at(k + 1, b);
      const d = a.distanceTo(b);
      while (got < SPINE && walked + d >= want) {
        const t = d > 1e-6 ? (want - walked) / d : 0;
        pts[got++].copy(a).lerp(b, t);
        want += step;
      }
      walked += d;
      a.copy(b);
      k++;
    }
    // trail too short (just placed): carry on straight
    for (; got < SPINE; got++) pts[got].copy(pts[got - 1]).add(tmp.copy(pts[got - 1]).sub(pts[Math.max(0, got - 2)]).normalize().multiplyScalar(step));
    for (let i = 0; i < SPINE; i++) {
      P[i].set(pts[i].x, pts[i].y, pts[i].z, 0);
      const f = pts[Math.max(0, i - 1)], bk = pts[Math.min(SPINE - 1, i + 1)];
      tmp.copy(f).sub(bk);
      if (tmp.lengthSq() < 1e-8) tmp.set(T[i].x, T[i].y, T[i].z);
      tmp.normalize();
      T[i].set(tmp.x, tmp.y, tmp.z, 0);
      // up stays near the world's up, leaning a little into turns
      up.set(0, 1, 0).addScaledVector(tmp, -tmp.y);
      if (up.lengthSq() < 1e-4) up.set(1, 0, 0);
      up.normalize();
      UP[i].set(up.x, up.y, up.z, 0);
    }
    lamps();
  }

  const q = new THREE.Vector3(), qt = new THREE.Vector3(), qu = new THREE.Vector3(), qr = new THREE.Vector3();
  function frameAt(s) {
    const f = (1 - s) * (SPINE - 1), i = Math.min(SPINE - 2, Math.floor(f)), k = f - i;
    q.set(P[i].x + (P[i + 1].x - P[i].x) * k, P[i].y + (P[i + 1].y - P[i].y) * k, P[i].z + (P[i + 1].z - P[i].z) * k);
    qt.set(T[i].x + (T[i + 1].x - T[i].x) * k, T[i].y + (T[i + 1].y - T[i].y) * k, T[i].z + (T[i + 1].z - T[i].z) * k).normalize();
    qu.set(UP[i].x + (UP[i + 1].x - UP[i].x) * k, UP[i].y + (UP[i + 1].y - UP[i].y) * k, UP[i].z + (UP[i + 1].z - UP[i].z) * k).normalize();
    qr.crossVectors(qt, qu).normalize();
  }
  // (the body's girth at each lamp, worked out once: this runs every frame it is about)
  const lampHW = ls.map((s) => profile(s));
  const lureH = profile(0.962)[0];
  const put = (i, p, w) => { lampData[i * 4] = p.x; lampData[i * 4 + 1] = p.y; lampData[i * 4 + 2] = p.z; lampData[i * 4 + 3] = w; };
  function lamps() {
    let n = 0;
    for (let side = -1; side <= 1; side += 2) {
      for (let k = 0; k < ls.length; k++) {
        const s = ls[k], hw = lampHW[k];
        frameAt(s);
        put(n++, q.addScaledVector(qr, side * hw[1] * 0.88).addScaledVector(qu, -hw[0] * 0.3), 1 + s * 0.4);
      }
    }
    // the lure, hanging under the chin
    frameAt(0.962);
    put(n++, q.addScaledVector(qu, -lureH * 0.82 - 0.95).addScaledVector(qt, -0.15), 2);
    lampAttr.needsUpdate = true;
  }

  return {
    mesh,
    u,
    material,
    /** Lay the body out straight behind a head at `p`, swimming along `forward`. */
    place(p, forward) {
      count = 0;
      const back = tmp.copy(forward).normalize().multiplyScalar(-GAP);
      const n = Math.ceil((LENGTH + 2) / GAP);
      for (let i = n; i >= 0; i--) push(p.x + back.x * i, p.y + back.y * i, p.z + back.z * i);
      resample();
    },
    /** The head has moved to `p`: lay trail behind it and bend the body along it. */
    follow(p) {
      at(0, a);
      const d = a.distanceTo(p);
      if (d >= GAP) {
        const n = Math.min(400, Math.floor(d / GAP));
        for (let i = 1; i <= n; i++) { b.copy(a).lerp(p, i / n); push(b.x, b.y, b.z); }
      } else {
        // move the newest point with the head, so it never stutters
        trail[head * 3] = p.x; trail[head * 3 + 1] = p.y; trail[head * 3 + 2] = p.z;
      }
      resample();
    },
    /** A point on the spine (s: 0 the tail tip .. 1 the snout). */
    pointAt(s, out) {
      const f = (1 - Math.min(1, Math.max(0, s))) * (SPINE - 1), i = Math.min(SPINE - 2, Math.floor(f)), k = f - i;
      return out.set(P[i].x + (P[i + 1].x - P[i].x) * k, P[i].y + (P[i + 1].y - P[i].y) * k, P[i].z + (P[i + 1].z - P[i].z) * k);
    },
    /** The direction the head points. */
    forward(out) { return out.set(T[0].x, T[0].y, T[0].z); },
  };
}

/** frontFacing as 0/1 (a bool node). */
function select01(b) { return float(b); }
