// Seeded random numbers and gradient noise on the CPU. Everything placed in the world uses these, so the
// reef is the same on every visit and in every screenshot.

export function rng(seed = 1) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.int = (lo, hi) => Math.floor(next.range(lo, hi + 1));
  next.pick = (arr) => arr[Math.floor(next() * arr.length)];
  next.sign = () => (next() < 0.5 ? -1 : 1);
  /** Roughly normal, mean 0, sd 1. */
  next.gauss = () => (next() + next() + next() + next() - 2) * 1.732;
  return next;
}

const PERM = (() => {
  const r = rng(20250);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  return Uint8Array.from({ length: 512 }, (_, i) => p[i & 255]);
})();

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;

function grad(h, x, y, z) {
  const g = h & 15;
  const u = g < 8 ? x : y;
  const v = g < 4 ? y : g === 12 || g === 14 ? x : z;
  return ((g & 1) === 0 ? u : -u) + ((g & 2) === 0 ? v : -v);
}

// One gradient, picked by the low four bits of the hash. Written out flat because this runs tens of
// millions of times while the world is built: a table of the sixteen directions instead of branches.
const GX = new Float64Array([1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0]);
const GY = new Float64Array([1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1]);
const GZ = new Float64Array([0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 1, 0, -1]);

/** Perlin noise, about -1..1. */
export function noise3(x, y, z) {
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
  const X = fx & 255, Y = fy & 255, Z = fz & 255;
  x -= fx; y -= fy; z -= fz;
  const x1 = x - 1, y1 = y - 1, z1 = z - 1;
  const u = x * x * x * (x * (x * 6 - 15) + 10), v = y * y * y * (y * (y * 6 - 15) + 10), w = z * z * z * (z * (z * 6 - 15) + 10);
  const A = PERM[X] + Y, AA = PERM[A] + Z, AB = PERM[A + 1] + Z;
  const B = PERM[X + 1] + Y, BA = PERM[B] + Z, BB = PERM[B + 1] + Z;
  let h = PERM[AA] & 15;
  const n000 = GX[h] * x + GY[h] * y + GZ[h] * z;
  h = PERM[BA] & 15;
  const n100 = GX[h] * x1 + GY[h] * y + GZ[h] * z;
  h = PERM[AB] & 15;
  const n010 = GX[h] * x + GY[h] * y1 + GZ[h] * z;
  h = PERM[BB] & 15;
  const n110 = GX[h] * x1 + GY[h] * y1 + GZ[h] * z;
  h = PERM[AA + 1] & 15;
  const n001 = GX[h] * x + GY[h] * y + GZ[h] * z1;
  h = PERM[BA + 1] & 15;
  const n101 = GX[h] * x1 + GY[h] * y + GZ[h] * z1;
  h = PERM[AB + 1] & 15;
  const n011 = GX[h] * x + GY[h] * y1 + GZ[h] * z1;
  h = PERM[BB + 1] & 15;
  const n111 = GX[h] * x1 + GY[h] * y1 + GZ[h] * z1;
  const a = n000 + (n100 - n000) * u, b = n010 + (n110 - n010) * u;
  const c = n001 + (n101 - n001) * u, d = n011 + (n111 - n011) * u;
  const lo = a + (b - a) * v, hi = c + (d - c) * v;
  return lo + (hi - lo) * w;
}

export const noise2 = (x, y) => noise3(x, y, 0.37);

export function fbm2(x, y, octaves = 4) {
  let sum = 0, amp = 0.5, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * f, y * f, i * 7.31);
    f *= 2.03; amp *= 0.5;
  }
  return sum;
}

export function fbm3(x, y, z, octaves = 3) {
  let sum = 0, amp = 0.5, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * f + i * 3.1, y * f, z * f);
    f *= 2.03; amp *= 0.5;
  }
  return sum;
}

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const mix = lerp;
