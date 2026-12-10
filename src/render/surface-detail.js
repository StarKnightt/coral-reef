// Shader helpers shared by sand, rock and coral: triplanar reads of the detail texture and normal mapping
// from its slopes, so close-up surfaces have real grain without a single image file.
import {
  Fn, float, vec3, vec4, texture, positionWorld, normalWorldGeometry, cameraViewMatrix, abs, pow, dot, normalize,
} from 'three/tsl';
import { makeDetailTexture, makeDetailSlopeTexture } from './textures.js';

let detail = null;
export function detailTexture() {
  detail ??= makeDetailTexture(512);
  return detail;
}

let slopes = null;
export function detailSlopeTexture() {
  slopes ??= makeDetailSlopeTexture(detailTexture());
  return slopes;
}

// The reef reads these textures mostly from three sides at once. The two sides a surface is not facing count
// for next to nothing, yet they are exactly the ones seen edge-on, where anisotropic filtering takes the most
// samples: at 8x that was about a fifth of the GPU's whole frame under water. So coral and the sea floor read
// copies filtered at 2x. Everything else (the island, the sky, the lens) keeps the 8x originals and looks
// exactly as before; the broad patterns of the open sand use the original too (world/terrain.js).
const REEF_ANISOTROPY = 2;
const reefCopy = (tex) => {
  const t = tex.clone();
  t.anisotropy = REEF_ANISOTROPY;
  t.needsUpdate = true;
  return t;
};

let reefDetail = null;
export function reefDetailTexture() {
  reefDetail ??= reefCopy(detailTexture());
  return reefDetail;
}

let reefSlopes = null;
export function reefDetailSlopeTexture() {
  reefSlopes ??= reefCopy(detailSlopeTexture());
  return reefSlopes;
}

/** vec4 of the detail texture projected from three sides. `scale` is in tiles per metre. */
export const triplanarDetail = Fn(([p, n, scale]) => {
  const tex = reefDetailTexture();
  const w0 = pow(abs(n), vec3(4));
  const w = w0.div(dot(w0, vec3(1)));
  const q = p.mul(scale);
  return texture(tex, q.zy).mul(w.x).add(texture(tex, q.xz).mul(w.y)).add(texture(tex, q.xy).mul(w.z));
});

export const worldDetail = (scale) => triplanarDetail(positionWorld, normalWorldGeometry, float(scale));

/**
 * Tilts a world normal by the detail texture's slopes seen from three sides.
 * `lumps` bends by the soft noise, `cells` by the polyp cells.
 */
export const detailNormal = Fn(([p, n, scale, lumps, cells]) => {
  const tex = reefDetailSlopeTexture();
  const w0 = pow(abs(n), vec3(4));
  const w = w0.div(dot(w0, vec3(1)));
  const q = p.mul(scale);
  const bend = (uvw) => {
    const s = texture(tex, uvw).mul(2).sub(1);
    return s.rg.mul(lumps).add(s.ba.mul(cells));
  };
  const x = bend(q.zy), y = bend(q.xz), z = bend(q.xy);
  const tilt = vec3(float(0), x.y, x.x).mul(w.x).add(vec3(y.x, float(0), y.y).mul(w.y)).add(vec3(z.x, z.y, float(0)).mul(w.z));
  return normalize(n.sub(tilt));
});

/** For material.normalNode, which wants view space. */
export const toViewNormal = (worldNormal) => normalize(cameraViewMatrix.mul(vec4(worldNormal, 0)).xyz);
