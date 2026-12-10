// Skin for every fish: the species painting with scales you can feel under the light, a wet sheen, glassy
// eyes, and fins that are thin membranes stretched over rays: you see through them and they glow when the
// sun is behind them. Plus the swimming wave that runs from head to tail.
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, texture, attribute, positionGeometry, normalView, positionViewDirection, bumpMap,
  sin, dot, abs, pow, mix, smoothstep, sign, step, length, max,
} from 'three/tsl';
import { fishTexture } from './fish-textures.js';
import { uniforms } from '../render/optics.js';

/** Overlapping scales as a height field that tiles: high at each scale's free edge, low where the next one covers it. */
let scaleHeight = null;
function scaleTexture() {
  if (scaleHeight) return scaleHeight;
  const S = 128, rows = 4, cols = 4;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let h = 0;
      // each texel belongs to the scale whose rounded rear edge lies closest behind it
      for (let j = -1; j <= rows; j++) {
        for (let i = -1; i <= cols + 1; i++) {
          const cx = (i + (j & 1) * 0.5) * (S / cols), cy = (j + 0.5) * (S / rows);
          const dx = (x - cx) / (S / cols), dy = (y - cy) / (S / rows);
          // scales point toward the tail (-x): a disc, tilted so it rises toward its free edge
          const r = Math.hypot(dx * 0.9, dy * 0.78);
          if (r < 0.62) h = Math.max(h, (0.62 - r) * 0.5 + (0.5 - dx) * 0.55);
        }
      }
      const k = (y * S + x) * 4;
      data[k] = data[k + 1] = data[k + 2] = Math.max(0, Math.min(255, h * 255));
      data[k + 3] = 255;
    }
  }
  scaleHeight = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  scaleHeight.wrapS = scaleHeight.wrapT = THREE.RepeatWrapping;
  scaleHeight.magFilter = THREE.LinearFilter;
  scaleHeight.minFilter = THREE.LinearMipmapLinearFilter;
  scaleHeight.generateMipmaps = true;
  scaleHeight.anisotropy = 4;
  scaleHeight.needsUpdate = true;
  return scaleHeight;
}

/**
 * scales: how many scales along the body (small fish have few and large, a parrotfish's are huge)
 * iris: the colour of the eye round the pupil
 */
const LOOK = {
  // a shark has skin, not scales you can see, and its fins are solid
  shark: { scales: 90, iris: '#c9c2a4', relief: 0.12, solidFins: true },
  anthias: { scales: 46, iris: '#ff9ad0' },
  chromis: { scales: 40, iris: '#cfeef2' },
  fusilier: { scales: 44, iris: '#e6e9ea' },
  snapper: { scales: 48, iris: '#f6dc74' },
  sergeant: { scales: 40, iris: '#d9dfde' },
  clownfish: { scales: 46, iris: '#e8862a', relief: 0.35 },
  bluetang: { scales: 70, iris: '#35405e', relief: 0.3 },
  powderblue: { scales: 70, iris: '#2a3038', relief: 0.3 },
  parrot: { scales: 20, iris: '#f0b040', relief: 1.3 },
  butterfly: { scales: 40, iris: '#2a2010', relief: 0.6 },
  jack: { scales: 60, iris: '#e8e2b0', relief: 0.5 },
  bait: { scales: 36, iris: '#e0e4e6', relief: 0.5 },
  flyer: { scales: 44, iris: '#d8e0e4', relief: 0.5 },
};

export function fishMaterial(species, { roughness = 0.34 } = {}) {
  const look = LOOK[species] ?? { scales: 32, iris: '#d8d8d0' };
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  material.side = THREE.DoubleSide;
  const tex = fishTexture(species);
  const side = attribute('aSide', 'vec2');
  const fin = attribute('aFin', 'float');
  const ray = attribute('aRay', 'vec2');
  const skin = texture(tex, side);

  const isEye = step(2.5, fin);
  const isFin = smoothstep(0.5, 1.0, fin).mul(float(1).sub(isEye));
  const isBody = float(1).sub(isFin).sub(isEye);

  // ---------- fins ----------
  // rays are the stiff lines; the membrane between them is what you see through
  const onRay = smoothstep(0.35, 0.98, sin(ray.x.mul(Math.PI * 2)).mul(0.5).add(0.5));
  const membrane = float(1).sub(onRay);
  const finColor = look.solidFins ? skin.rgb : skin.rgb.mul(mix(float(1.05), float(0.86), onRay.mul(0.55))).mul(mix(float(1), float(0.9), ray.y));

  // ---------- eyes ----------
  const eyeR = length(ray);
  const pupil = smoothstep(0.66, 0.56, eyeR);
  const eyeColor = mix(vec3(new THREE.Color(look.iris)).mul(mix(float(0.85), float(0.3), smoothstep(0.82, 1.0, eyeR))), vec3(0.008, 0.01, 0.014), pupil);

  material.colorNode = mix(mix(skin.rgb, finColor, isFin), eyeColor, isEye);
  // wet skin; fins a little duller; the eye is glass
  material.roughnessNode = mix(mix(float(roughness), float(0.5), isFin), float(0.06), isEye);

  // a fin thins toward its edge, and the edge is scalloped between the rays
  const edge = smoothstep(float(0.86).add(onRay.mul(0.12)), float(1.0), ray.y);
  if (!look.solidFins) material.opacityNode = float(1).sub(isFin.mul(max(membrane.mul(mix(float(0.1), float(0.42), ray.y)), edge)));
  // MSAA coverage instead of blending: see-through fins with no sorting and no extra pass
  material.alphaToCoverage = !look.solidFins;

  material.normalNode = bumpMap(texture(scaleTexture(), side.mul(vec2(look.scales, look.scales * 0.9))).r, isBody.mul(0.007 * (look.relief ?? 1)));

  const rim = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 3);
  // sunlight comes through a fin from behind
  const lit = look.solidFins ? float(0) : isFin.mul(membrane.mul(0.4).add(0.18));
  const glow = mix(float(0.1), float(0.3), lit);
  material.emissiveNode = material.colorNode.mul(glow).mul(float(1).sub(isEye)).add(vec3(0.06, 0.14, 0.16).mul(rim).mul(float(1).sub(isEye.mul(0.6))));
  return material;
}

/** Bends a point of the fish (local space) by the swim cycle. phase in radians, amp ~0.05..0.14. */
export const swimPose = Fn(([p, phase, amp, kind]) => {
  const s = float(0.46).sub(p.x).clamp(0, 1.15);
  const wave = sin(phase.sub(s.mul(5.4)));
  const body = wave.mul(amp).mul(s.mul(s).add(0.05));
  // pectoral fins scull on their own beat
  const paddle = smoothstep(1.5, 2.0, kind).mul(float(1).sub(step(2.5, kind)));
  const flap = sin(phase.mul(1.35).add(sign(p.z).mul(0.9))).mul(abs(p.z).sub(0.05).max(0)).mul(paddle);
  return vec3(p.x, p.y.add(flap.mul(0.55)), p.z.add(body).add(flap.mul(sign(p.z)).mul(0.45)));
});

export const finKind = () => attribute('aFin', 'float');
export const localPoint = () => positionGeometry;
