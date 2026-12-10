// What stands over the water and hides the sky from it: the decks of the jetty and the villas, painted once into
// a small top-down map (jetty.js paints it). The sea (surface.js) mirrors their dark undersides there instead of
// the sky, and the floor seen through the water lies in their shade.
import * as THREE from 'three/webgpu';
import { texture, uniform, min, max, step } from 'three/tsl';

const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
blank.needsUpdate = true;

export const SHELTER = {
  map: texture(blank),
  min: uniform(new THREE.Vector2(0, 0)),
  size: uniform(new THREE.Vector2(1, 1)),
  /** The decks' height over the sea, metres. */
  height: uniform(1.2),
};

/** How much deck lies over a world point (xz, a vec2 node): 0 open sky .. 1 under the boards. */
export function shelterAt(xz) {
  const uv = xz.sub(SHELTER.min).div(SHELTER.size);
  const inside = step(0, min(uv.x, uv.y)).mul(step(max(uv.x, uv.y), 1));
  return SHELTER.map.sample(uv.clamp(0, 1)).r.mul(inside);
}

/**
 * Paints the map: `path` [x0, z0, x1, z1, ...] with half width `half`, and rectangles { x, z, ux, uz, hu, hv }
 * (centre, unit axis, half sizes along and across it). Soft by a cell at the edges.
 */
export function paintShelter(path, half, rects, cell = 0.25) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const grow = (x, z, r) => { x0 = Math.min(x0, x - r); z0 = Math.min(z0, z - r); x1 = Math.max(x1, x + r); z1 = Math.max(z1, z + r); };
  for (let i = 0; i < path.length; i += 2) grow(path[i], path[i + 1], half + 1);
  for (const q of rects) grow(q.x, q.z, Math.hypot(q.hu, q.hv) + 1);
  const w = Math.min(1024, Math.ceil((x1 - x0) / cell)), h = Math.min(1024, Math.ceil((z1 - z0) / cell));
  const sx = (x1 - x0) / w, sz = (z1 - z0) / h;
  const data = new Uint8Array(w * h * 4);
  const cover = (x, z) => {
    let c = 0;
    for (let i = 0; i + 3 < path.length; i += 2) {
      const ax = path[i], az = path[i + 1], bx = path[i + 2], bz = path[i + 3];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      c = Math.max(c, Math.min(1, Math.max(0, (half - d) / cell + 0.5)));
    }
    for (const q of rects) {
      const u = Math.abs((x - q.x) * q.ux + (z - q.z) * q.uz), v = Math.abs(-(x - q.x) * q.uz + (z - q.z) * q.ux);
      c = Math.max(c, Math.min(1, Math.max(0, (Math.min(q.hu - u, q.hv - v)) / cell + 0.5)));
    }
    return c;
  };
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) data[(j * w + i) * 4] = Math.round(255 * cover(x0 + (i + 0.5) * sx, z0 + (j + 0.5) * sz));
  }
  const t = new THREE.DataTexture(data, w, h);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  SHELTER.map.value = t;
  SHELTER.min.value.set(x0, z0);
  SHELTER.size.value.set(x1 - x0, z1 - z0);
}
