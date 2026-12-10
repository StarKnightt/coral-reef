// Gusts that travel. One small tileable noise texture is laid over the world and carried along by the wind
// (W.gustOffset is the wind integrated over time), so a gust is a patch of stronger air you can watch come
// across the sea, the grass and the canopy, not one sine that every plant obeys at once.
// The CPU reads the very same texels with the same bilinear filter, so windAt() agrees with the shaders.
import * as THREE from 'three/webgpu';
import { Fn, texture, vec2, vec3, float, smoothstep } from 'three/tsl';
import { rng } from '../core/noise.js';
import { W, WS } from './weather-uniforms.js';

const RES = 128;
/** Metres one tile of the gust field covers: patches come out about 20-30 m across. */
export const GUST_TILE = 190;

/** Tileable value noise on an n x n lattice, smoothstep-interpolated. */
function lattice(seed, n) {
  const r = rng(seed);
  const g = Float32Array.from({ length: n * n }, () => r());
  return (u, v) => {
    const x = u * n, y = v * n;
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const a = xf * xf * (3 - 2 * xf), b = yf * yf * (3 - 2 * yf);
    const x0 = ((xi % n) + n) % n, y0 = ((yi % n) + n) % n, x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
    const top = g[y0 * n + x0] + (g[y0 * n + x1] - g[y0 * n + x0]) * a;
    const bot = g[y1 * n + x0] + (g[y1 * n + x1] - g[y1 * n + x0]) * a;
    return top + (bot - top) * b;
  };
}

/** R: broad gust patches. G: finer turbulence inside them. Built in about a millisecond. */
function makeGustData() {
  const a = lattice(501, 6), b = lattice(502, 12), c = lattice(503, 24), d = lattice(504, 48);
  const data = new Uint8Array(RES * RES * 4);
  for (let j = 0; j < RES; j++) {
    for (let i = 0; i < RES; i++) {
      const u = i / RES, v = j / RES;
      const broad = a(u, v) * 0.6 + b(u, v) * 0.3 + c(u, v) * 0.1;
      const fine = c(u, v) * 0.55 + d(u, v) * 0.45;
      const k = (j * RES + i) * 4;
      // stretch the broad field's contrast so patches have edges
      data[k] = Math.max(0, Math.min(255, ((broad - 0.5) * 1.7 + 0.5) * 255));
      data[k + 1] = fine * 255;
      data[k + 2] = 0;
      data[k + 3] = 255;
    }
  }
  return data;
}

const DATA = makeGustData();
export const gustTexture = (() => {
  const t = new THREE.DataTexture(DATA, RES, RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
})();

/** Bilinear read of the gust texture with wrapping, exactly as the GPU filters it. Returns R and G in 0..1. */
function sample(u, v, out) {
  const x = u * RES - 0.5, y = v * RES - 0.5;
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const x0 = ((xi % RES) + RES) % RES, y0 = ((yi % RES) + RES) % RES, x1 = (x0 + 1) % RES, y1 = (y0 + 1) % RES;
  for (let c = 0; c < 2; c++) {
    const p00 = DATA[(y0 * RES + x0) * 4 + c], p10 = DATA[(y0 * RES + x1) * 4 + c];
    const p01 = DATA[(y1 * RES + x0) * 4 + c], p11 = DATA[(y1 * RES + x1) * 4 + c];
    out[c] = ((p00 + (p10 - p00) * fx) * (1 - fy) + (p01 + (p11 - p01) * fx) * fy) / 255;
  }
  return out;
}

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const rg = [0, 0];

/** The gust value 0..1 at a world point, on the CPU. */
export function gustAtCPU(x, z) {
  sample((x - W.gustOffset.value.x) / GUST_TILE, (z - W.gustOffset.value.y) / GUST_TILE, rg);
  return smooth(0.3, 0.74, rg[0] + (rg[1] - 0.5) * 0.35);
}

/** Local wind at a world point: out.x, out.z (m/s), out.speed and out.gust (0..1). */
export function windAt(x, z, out = {}) {
  const g = gustAtCPU(x, z);
  const k = 1 + WS.gustiness * (g * 1.5 - 0.55);
  out.x = WS.wind.x * k;
  out.z = WS.wind.z * k;
  out.speed = WS.wind.speed * k;
  out.gust = g;
  return out;
}

const gustNode = texture(gustTexture);

/** TSL: vec2(gust 0..1, fine turbulence -0.5..0.5) at a world xz. One texture read, level 0 (vertex-safe). */
export const gustAt = Fn(([xz]) => {
  const s = gustNode.sample(xz.sub(W.gustOffset).div(GUST_TILE)).level(0);
  return vec2(smoothstep(0.3, 0.74, s.r.add(s.g.sub(0.5).mul(0.35))), s.g.sub(0.5));
});

/**
 * TSL: the local wind at a world xz as vec3(x, z, gust): the mean wind scaled by the gust there.
 * Shaders that bend things multiply by their own stiffness.
 */
export const windHere = Fn(([xz]) => {
  const g = gustAt(xz);
  const k = float(1).add(W.gustiness.mul(g.x.mul(1.5).sub(0.55)));
  return vec3(W.wind.mul(k), g.x);
});

/**
 * How hard the wind pushes on a plant compared with the fair trade wind (about 1 at 6 m/s): drag grows with the
 * square of the speed but stems give, so it saturates: about 0.1 in a near calm, 2 at 12 m/s, 3 in a storm.
 */
export const pushOf = (speed) => {
  const q = speed.mul(speed).div(36);
  return q.div(q.mul(0.25).add(1));
};
export const pushOfCPU = (speed) => { const q = (speed * speed) / 36; return q / (1 + q * 0.25); };
