// The sea's swell, once for the GPU and once for the CPU (buoyancy, the boat, the waterline, splashes). Both read
// the same amplitudes, written once a frame from the weather (setSea), so the boat always sits on the waves you
// see.
//   - the lagoon's own short waves, always there, livelier as the wind freshens (they are the chop in a storm)
//   - a wind sea: six long-crested trains 60 degrees apart, each weighted by how well it lines up with the wind
//     (cos^2, which keeps the total the same as the wind turns), growing with the sea state
//   - a long swell from the open ocean that comes up with stormy weather
// The wind sea and swell feel the bottom: over the reef flats and toward a beach they shrink (a coarse chart of
// depth, read the same way on both sides).
import * as THREE from 'three/webgpu';
import { Fn, float, vec2, vec3, vec4, sin, cos, dot, uniform, texture, smoothstep } from 'three/tsl';

const G = 9.81;
const train = ([angle, len, amp, p]) => {
  const k = (Math.PI * 2) / len;
  return { x: Math.cos(angle), z: Math.sin(angle), k, amp, w: Math.sqrt(G * k), p, len };
};
const deg = Math.PI / 180;
// the calm lagoon (dir as an angle, wavelength m, amplitude m, phase)
const CALM = [
  [Math.atan2(0.28, 0.96), 13.0, 0.055, 0.0],
  [Math.atan2(0.98, 0.2), 7.1, 0.036, 1.7],
  [Math.atan2(0.69, -0.72), 3.7, 0.018, 4.2],
  [Math.atan2(-0.51, 0.86), 2.15, 0.009, 2.6],
].map(train);
// the wind sea, amplitude per unit of weight (set each frame)
const SEA = [
  [0 * deg, 23, 1, 0.9], [60 * deg, 18.5, 1, 2.3], [120 * deg, 28, 1, 4.1],
  [180 * deg, 20.5, 1, 0.7], [240 * deg, 31, 1, 5.2], [300 * deg, 16.5, 1, 3.3],
].map(train);
const SWELL = train([Math.atan2(0.42, 0.9) + 0.5, 62, 1, 1.4]);

// Real waves are not sines: the crests are peaked and the troughs long and flat, more so the steeper the wave
// (the second term of a Stokes wave, a second harmonic of height k a^2 / 2 locked to the first). It is drawn
// stronger than life, as a calm-day sine sea reads as rolling oil. One shape, the same on the GPU and the CPU.
const PEAK = 1.3;

/** Amplitudes in use: wind-sea trains 0-3, 4-5 + swell + the lagoon's scale. Mirrored in the uniforms. */
const amp = new Float32Array(8);
amp[7] = 1;
const ampA = uniform(new THREE.Vector4(0, 0, 0, 0));
const ampB = uniform(new THREE.Vector4(0, 0, 0, 1));

// ---- depth under the sea, for shoaling
let shoalData = null, shoalRes = 1, shoalRect = [0, 0, 1];
const shoalTex = texture(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
const shoalRectU = uniform(new THREE.Vector3(0, 0, 1)); // min x, min z, 1 / size

/**
 * surface.js hands over its chart of the sea's depth (R = depth / 30 m, 0 on land), so both sides shoal alike.
 * `rect` = [min x, min z, size].
 */
export function setShoalMap(tex, data, res, rect) {
  shoalTex.value = tex;
  shoalData = data;
  shoalRes = res;
  shoalRect = rect;
  shoalRectU.value.set(rect[0], rect[1], 1 / rect[2]);
}

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
/** How much of the wind sea reaches here: 0.25 at the water's edge, all of it past 6 m deep. */
const shoalOf = (depth) => 0.25 + 0.75 * smooth(0.6, 6.5, depth);

function shoalCPU(x, z) {
  if (!shoalData) return 1;
  const u = (x - shoalRect[0]) / shoalRect[2], v = (z - shoalRect[1]) / shoalRect[2];
  const n = shoalRes;
  const fx = Math.min(n - 1, Math.max(0, u * n - 0.5)), fy = Math.min(n - 1, Math.max(0, v * n - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(n - 1, x0 + 1), y1 = Math.min(n - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  const d = shoalData;
  const a = d[y0 * n + x0] + (d[y0 * n + x1] - d[y0 * n + x0]) * tx;
  const b = d[y1 * n + x0] + (d[y1 * n + x1] - d[y1 * n + x0]) * tx;
  return shoalOf(((a + (b - a) * ty) / 255) * 30);
}

const shoalNode = Fn(([xz]) => {
  const d = shoalTex.sample(xz.sub(shoalRectU.xy).mul(shoalRectU.z)).level(0).r.mul(30);
  return float(0.25).add(smoothstep(0.6, 6.5, d).mul(0.75));
});

/**
 * Sets the sea from the weather. windAngle: the way the wind blows (radians, x = cos, z = sin); windSpeed m/s;
 * sea 0..1 (lags the wind: weather.js builds it up and lets it down over minutes).
 */
export function setSea(windAngle, windSpeed, sea) {
  // (a calm day's sea is as it always was; it is the blow that builds: half as high again by a full storm)
  const total = 0.62 * Math.pow(Math.max(0, sea), 1.3) * (1 + 0.55 * sea * sea);
  for (let i = 0; i < 6; i++) {
    const c = Math.cos(i * 60 * deg - windAngle);
    amp[i] = c > 0 ? (total * c * c) / 1.5 : 0;
  }
  amp[6] = 0.24 * Math.pow(Math.max(0, sea), 1.5) * (1 + 0.75 * sea * sea);
  amp[7] = 0.62 + 0.38 * Math.min(1.7, windSpeed / 6) + 0.7 * sea;
  ampA.value.set(amp[0], amp[1], amp[2], amp[3]);
  ampB.value.set(amp[4], amp[5], amp[6], amp[7]);
}
setSea(Math.atan2(0.42, 0.9), 4.5, 0.1);

/** The amplitudes in use (tests): 6 wind-sea trains, the swell, the lagoon scale. */
export const seaAmplitudes = () => Array.from(amp);

// ------------------------------------------------------------------------------------------------ CPU

export function waveHeight(x, z, t) {
  let h = 0;
  for (const w of CALM) h += w.amp * Math.sin((x * w.x + z * w.z) * w.k + t * w.w + w.p);
  h *= amp[7];
  let s = 0;
  for (let i = 0; i < 6; i++) {
    if (amp[i] === 0) continue;
    const w = SEA[i];
    const ph = (x * w.x + z * w.z) * w.k + t * w.w + w.p;
    s += amp[i] * (Math.sin(ph) - PEAK * w.k * amp[i] * Math.cos(2 * ph));
  }
  if (amp[6] > 0) {
    const ph = (x * SWELL.x + z * SWELL.z) * SWELL.k + t * SWELL.w + SWELL.p;
    s += amp[6] * (Math.sin(ph) - PEAK * SWELL.k * amp[6] * Math.cos(2 * ph));
  }
  return s === 0 ? h : h + s * shoalCPU(x, z);
}

/** Height and slopes at a point (the shoaling is taken as constant over the few metres that matters). */
export function waveGrad(x, z, t, out = { h: 0, dx: 0, dz: 0 }) {
  let h = 0, dx = 0, dz = 0;
  const add = (w, a, peak = 0) => {
    const ph = (x * w.x + z * w.z) * w.k + t * w.w + w.p;
    const q = peak * w.k * a;
    h += a * (Math.sin(ph) - q * Math.cos(2 * ph));
    const c = a * w.k * (Math.cos(ph) + 2 * q * Math.sin(2 * ph));
    dx += c * w.x;
    dz += c * w.z;
  };
  for (const w of CALM) add(w, w.amp * amp[7]);
  const ch = h, cdx = dx, cdz = dz;
  h = dx = dz = 0;
  for (let i = 0; i < 6; i++) if (amp[i] > 0) add(SEA[i], amp[i], PEAK);
  if (amp[6] > 0) add(SWELL, amp[6], PEAK);
  const s = h === 0 && dx === 0 ? 1 : shoalCPU(x, z);
  out.h = ch + h * s; out.dx = cdx + dx * s; out.dz = cdz + dz * s;
  return out;
}

// ------------------------------------------------------------------------------------------------ GPU

const phase = (xz, t, w) => dot(xz, vec2(w.x, w.z)).mul(w.k).add(t.mul(w.w)).add(w.p);
const seaAmpNode = (i) => (i < 4 ? ampA : ampB)['xyzw'[i % 4]];

/** Height only. xz: vec2, t: float. */
export const waveHeightNode = Fn(([xz, t]) => {
  let h = float(0);
  for (const w of CALM) h = h.add(sin(phase(xz, t, w)).mul(w.amp));
  h = h.mul(ampB.w);
  let s = float(0);
  const one = (w, a) => { const ph = phase(xz, t, w); s = s.add(sin(ph).sub(cos(ph.mul(2)).mul(a).mul(PEAK * w.k)).mul(a)); };
  SEA.forEach((w, i) => one(w, seaAmpNode(i)));
  one(SWELL, ampB.z);
  return h.add(s.mul(shoalNode(xz)));
});

/** vec3(height, dh/dx, dh/dz), everything. */
export const waveNode = Fn(([xz, t]) => {
  let c = vec3(0);
  for (const w of CALM) {
    const ph = phase(xz, t, w);
    c = c.add(vec3(sin(ph).mul(w.amp), cos(ph).mul(w.amp * w.k * w.x), cos(ph).mul(w.amp * w.k * w.z)));
  }
  c = c.mul(ampB.w);
  let s = vec3(0);
  const add = (w, a) => {
    const ph = phase(xz, t, w);
    const q = a.mul(PEAK * w.k), slope = cos(ph).add(sin(ph.mul(2)).mul(q).mul(2));
    s = s.add(vec3(sin(ph).sub(cos(ph.mul(2)).mul(q)), slope.mul(w.k * w.x), slope.mul(w.k * w.z)).mul(a));
  };
  SEA.forEach((w, i) => add(w, seaAmpNode(i)));
  add(SWELL, ampB.z);
  return c.add(s.mul(shoalNode(xz)));
});

/**
 * For the surface's vertex shader: height, and the slopes of the long waves only, each faded out where the mesh
 * (whose rings get further apart with distance) samples it too coarsely to show it without moire.
 * Returns vec4(height, dh/dx, dh/dz, wind-sea height / its amplitude: -1..1, for whitecaps on the crests).
 */
export const waveVertexNode = Fn(([xz, t, dist]) => {
  let h = float(0), d = vec2(0);
  // the lagoon's two longer trains here, the two short ones per pixel (shortSlopesNode)
  for (const w of CALM.slice(0, 2)) {
    const ph = phase(xz, t, w);
    h = h.add(sin(ph).mul(w.amp));
    const keep = float(1).sub(smoothstep(w.len * 2.6, w.len * 4.2, dist));
    d = d.add(vec2(w.x, w.z).mul(cos(ph).mul(w.amp * w.k).mul(keep)));
  }
  for (const w of CALM.slice(2)) h = h.add(sin(phase(xz, t, w)).mul(w.amp));
  h = h.mul(ampB.w);
  d = d.mul(ampB.w);
  let s = float(0), sd = vec2(0);
  const add = (w, a) => {
    const ph = phase(xz, t, w);
    const q = a.mul(PEAK * w.k);
    s = s.add(sin(ph).sub(cos(ph.mul(2)).mul(q)).mul(a));
    const keep = float(1).sub(smoothstep(w.len * 2.8, w.len * 4.6, dist));
    sd = sd.add(vec2(w.x, w.z).mul(cos(ph).add(sin(ph.mul(2)).mul(q).mul(2)).mul(a).mul(w.k).mul(keep)));
  };
  SEA.forEach((w, i) => add(w, seaAmpNode(i)));
  add(SWELL, ampB.z);
  const sh = shoalNode(xz);
  const total = ampA.x.add(ampA.y).add(ampA.z).add(ampA.w).add(ampB.x).add(ampB.y).mul(0.6).add(1e-3);
  return vec4(h.add(s.mul(sh)), d.add(sd.mul(sh)), s.div(total));
});

/** Slopes of the lagoon's two shortest trains, per pixel, faded before they alias (fp: a pixel's footprint, m). */
export const shortSlopesNode = Fn(([xz, t, fp]) => {
  let d = vec2(0);
  for (const w of CALM.slice(2)) {
    const ph = phase(xz, t, w);
    const keep = float(1).sub(smoothstep(w.len * 0.12, w.len * 0.35, fp));
    d = d.add(vec2(w.x, w.z).mul(cos(ph).mul(w.amp * w.k).mul(keep)));
  }
  return d.mul(ampB.w);
});

// ---------------------------------------------------------------------------- the waterline at the lens
// Every pixel asks "is the lens here under the water?" (sky or sea behind, water fog or air). The lens is
// within 0.22 m of the eye, so the surface there is its height and slope at the eye, worked out once a frame
// on the CPU (exact where it matters), instead of the whole wave sum in every pixel of every material.
const eyeWave = uniform(new THREE.Vector4()); // eye x, eye z, height, unused
const eyeSlope = uniform(new THREE.Vector2());
const g = { h: 0, dx: 0, dz: 0 };

/** Call once a frame, after the camera has moved. */
export function updateLens(camera, t) {
  const p = camera.position;
  waveGrad(p.x, p.z, t, g);
  eyeWave.value.set(p.x, p.z, g.h, 0);
  eyeSlope.value.set(g.dx, g.dz);
}

/** TSL: the water's height under a point near the eye. */
export const lensLevel = (p) => eyeWave.z.add(dot(p.xz.sub(eyeWave.xy), eyeSlope));
/** The surface's height at the eye, as used this frame. */
export const eyeLevelNode = eyeWave.z;
/** The same, on the CPU. */
export const eyeLevel = () => eyeWave.value.z;
