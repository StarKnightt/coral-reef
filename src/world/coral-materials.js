// Living surfaces. Each instance brings its own tint (aTint) and phase (aSeed); the geometry says where the
// growing tips are and how buried each point is (aShade).
import * as THREE from 'three/webgpu';
import {
  Fn, float, vec2, vec3, color, attribute, uv, texture, fract, positionWorld, positionLocal, normalWorldGeometry,
  mix, smoothstep, sin, cos, normalize, abs, pow, dot, faceDirection, max, sign, normalWorld, cameraPosition,
} from 'three/tsl';
import { uniforms } from '../render/optics.js';
import { detailTexture, reefDetailTexture, triplanarDetail, detailNormal, toViewNormal } from '../render/surface-detail.js';
import { makeMazeSlopeTexture } from '../render/textures.js';
import { fanLace } from './corals.js';

const tint = () => attribute('aTint', 'vec3');
const shade = () => attribute('aShade', 'vec2');
const seed = () => attribute('aSeed', 'float');
const cream = () => color('#e9dfc2');

const occlusion = (o, floor = 0.3) => o.mul(o).mul(1 - floor * 0.55).add(floor * 0.55);

function base({ roughness = 0.86, side = THREE.FrontSide } = {}) {
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness });
  m.side = side;
  return m;
}

/** Branching corals: speckled with polyps, paler toward the tips. */
function branching() {
  const m = base();
  const wp = positionWorld;
  m.colorNode = Fn(() => {
    const s = shade();
    const patch = triplanarDetail(wp, normalWorldGeometry, float(2.2));
    const polyp = triplanarDetail(wp, normalWorldGeometry, float(5.5));
    let c = tint().mul(patch.b.mul(0.55).add(0.72));
    c = mix(c, cream(), smoothstep(0.62, 0.9, float(1).sub(polyp.g)).mul(0.4));
    c = mix(c, mix(tint(), cream(), 0.78), smoothstep(0.3, 1.0, s.x));
    return c.mul(occlusion(s.y, 0.22));
  })();
  m.normalNode = toViewNormal(detailNormal(wp, normalWorldGeometry, float(5), float(0.18), float(0.55)));
  return m;
}

/** Brain coral: meandering ridges with dark green valleys. */
function brain(mazeSlopes) {
  const m = base({ roughness: 0.8 });
  const wp = positionWorld;
  const SCALE = 1.45;
  const weights = () => {
    const w = pow(abs(normalWorldGeometry), vec3(6));
    return w.div(dot(w, vec3(1)));
  };
  const ridge = () => {
    const w = weights();
    const q = wp.mul(SCALE);
    const t = reefDetailTexture();
    const v = texture(t, q.zy).r.mul(w.x).add(texture(t, q.xz).r.mul(w.y)).add(texture(t, q.xy).r.mul(w.z));
    return smoothstep(0.03, 0.3, v);
  };
  m.colorNode = Fn(() => {
    const s = shade();
    const h = ridge();
    const mottle = triplanarDetail(wp, normalWorldGeometry, float(1.3)).b;
    const fine = triplanarDetail(wp, normalWorldGeometry, float(6)).a;
    const valley = mix(color('#3f6a3c'), tint().mul(0.42), mottle);
    const c = mix(valley, tint().mul(mottle.mul(0.5).add(0.78)), h);
    return c.mul(fine.mul(0.3).add(0.85)).mul(occlusion(s.y, 0.25));
  })();
  m.normalNode = Fn(() => {
    const n = normalWorldGeometry;
    const w = weights();
    const q = wp.mul(SCALE);
    const bend = (p) => texture(mazeSlopes, p).rg.mul(2).sub(1).mul(1.15);
    const x = bend(q.zy), y = bend(q.xz), z = bend(q.xy);
    const tilt = vec3(0, x.y, x.x).mul(w.x).add(vec3(y.x, 0, y.y).mul(w.y)).add(vec3(z.x, z.y, 0).mul(w.z));
    return toViewNormal(normalize(n.sub(tilt)));
  })();
  return m;
}

/** Boulders, rubble and starfish: mottled skin with corallite pits. */
function knobby({ pits = 7, roughness = 0.88 } = {}) {
  const m = base({ roughness });
  const wp = positionWorld;
  m.colorNode = Fn(() => {
    const s = shade();
    const patch = triplanarDetail(wp, normalWorldGeometry, float(0.9));
    const cell = triplanarDetail(wp, normalWorldGeometry, float(pits * 0.5));
    const speck = triplanarDetail(wp, normalWorldGeometry, float(2.7));
    let c = tint().mul(patch.b.mul(0.7).add(0.62)).mul(speck.a.mul(0.42).add(0.8));
    c = mix(c, c.mul(0.42), smoothstep(0.34, 0.1, cell.g).mul(0.85));
    c = mix(c, mix(tint(), cream(), 0.65), smoothstep(0.5, 0.82, float(1).sub(cell.g)).mul(smoothstep(0.32, 0.62, speck.b)).mul(0.7));
    // honeycomb corallites a few centimetres across: dark cups, pale walls
    const honey = triplanarDetail(wp, normalWorldGeometry, float(pits * 0.17));
    const warty = smoothstep(0.35, 0.65, fract(seed().mul(0.618)));
    c = mix(c, c.mul(mix(float(0.48), float(1.35), warty)), smoothstep(0.4, 0.16, honey.g).mul(0.8));
    c = mix(c, mix(tint(), cream(), 0.55).mul(mix(float(1), float(0.45), warty)), smoothstep(0.52, 0.76, honey.g).mul(0.6));
    // blotches of old algae and fresh growth, big enough to read from a few metres away
    const blotch = triplanarDetail(wp.add(vec3(4.7, 1.3, 8.1)), normalWorldGeometry, float(2.1)).b;
    c = mix(c, c.mul(vec3(0.62, 0.72, 0.5)), smoothstep(0.56, 0.72, blotch));
    c = mix(c, mix(tint(), cream(), 0.45), smoothstep(0.42, 0.28, blotch).mul(0.6));
    c = mix(c, color('#8d6c7c'), smoothstep(0.62, 0.74, patch.a).mul(smoothstep(0.55, 0.2, s.y)));
    c = mix(c, mix(tint(), cream(), 0.5), s.x);
    return c.mul(occlusion(s.y, 0.28));
  })();
  const lumpy = detailNormal(wp, normalWorldGeometry, float(1.8), float(0.45), float(0));
  const cupped = detailNormal(wp, lumpy, float(pits * 0.17), float(0), float(0.75));
  m.normalNode = toViewNormal(detailNormal(wp, cupped, float(pits * 0.5), float(0.2), float(0.6)));
  return m;
}

/** Leather corals: velvety polyps, soft and slightly moving. */
function leather() {
  const m = base({ roughness: 0.93, side: THREE.DoubleSide });
  const wp = positionWorld;
  m.colorNode = Fn(() => {
    const s = shade();
    const fuzz = triplanarDetail(wp, normalWorldGeometry, float(4.5));
    let c = tint().mul(triplanarDetail(wp, normalWorldGeometry, float(1.1)).b.mul(0.45).add(0.78));
    c = mix(c, mix(tint(), cream(), 0.6), smoothstep(0.55, 0.85, float(1).sub(fuzz.g)).mul(0.4));
    // broad darker folds and paler growth so a cap never reads as one flat disc
    const broad = triplanarDetail(wp.add(vec3(2.3, 7.1, 4.4)), normalWorldGeometry, float(2.4)).b;
    c = c.mul(mix(float(0.68), float(1.14), smoothstep(0.34, 0.68, broad)));
    c = mix(c, mix(tint(), cream(), 0.45), s.x);
    return c.mul(occlusion(s.y, 0.3));
  })();
  m.normalNode = toViewNormal(detailNormal(wp, normalWorldGeometry, float(7), float(0.22), float(0.42)).mul(faceDirection));
  m.positionNode = Fn(() => {
    const s = shade();
    const phase = uniforms.time.mul(0.8).add(seed()).add(positionLocal.x.mul(2.4)).add(positionLocal.z.mul(1.9));
    return positionLocal.add(vec3(sin(phase), 0, cos(phase.mul(0.83))).mul(s.x.mul(0.018)));
  })();
  return m;
}

/** Sea fans: thin lace that lets light through and rocks with the surge. */
function fan() {
  const m = base({ roughness: 0.8, side: THREE.DoubleSide });
  const lace = texture(fanLace(), uv());
  m.colorNode = Fn(() => {
    const s = shade();
    return mix(tint(), mix(tint(), cream(), 0.45), smoothstep(0.7, 1.0, s.x)).mul(occlusion(s.y, 0.35)).mul(lace.r.mul(lace.r).mul(0.84).add(0.44));
  })();
  // mip levels average the lace thin; boost so distant fans keep their body
  m.opacityNode = lace.a.mul(1.55).min(1);
  m.alphaTest = 0.1;
  m.alphaToCoverage = true;
  // thin enough that sunlight comes through from behind: without it a backlit fan is a black cut-out
  // 0 when the sun and the eye are on the same side of the blade, whichever way its normal points
  const toEye = normalize(cameraPosition.sub(positionWorld));
  const behind = max(sign(dot(normalWorld, toEye)).mul(dot(normalWorld, uniforms.sunDirWater)).negate(), 0);
  m.emissiveNode = tint().mul(lace.r.mul(0.6).add(0.4)).mul(behind.mul(0.34).add(0.1));
  m.positionNode = Fn(() => {
    const s = shade();
    const surge = sin(uniforms.time.mul(1.05).add(seed()).add(positionLocal.x.mul(0.35)));
    const ripple = sin(uniforms.time.mul(2.3).add(seed().mul(3)).add(positionLocal.y.mul(5)));
    const amount = s.x.mul(s.x);
    return positionLocal.add(vec3(surge.mul(0.07).add(ripple.mul(0.008)), 0, surge.mul(0.05)).mul(amount));
  })();
  return m;
}

/** Tube sponges: pitted, with a bright lip and a dark throat. */
function sponge() {
  const m = base({ roughness: 0.9, side: THREE.DoubleSide });
  const wp = positionWorld;
  m.colorNode = Fn(() => {
    const s = shade();
    const pore = triplanarDetail(wp, normalWorldGeometry, float(5));
    let c = tint().mul(triplanarDetail(wp, normalWorldGeometry, float(1.6)).b.mul(0.6).add(0.68));
    c = c.mul(smoothstep(0.05, 0.3, pore.g).mul(0.45).add(0.6));
    c = mix(c, mix(tint(), cream(), 0.4), smoothstep(0.5, 1, s.x));
    return c.mul(occlusion(s.y, 0.15));
  })();
  m.emissiveNode = tint().mul(shade().y).mul(0.05);
  m.normalNode = toViewNormal(detailNormal(wp, normalWorldGeometry, float(3.5), float(0.5), float(0.7)).mul(faceDirection));
  return m;
}

export function createCoralMaterials() {
  const mazeSlopes = makeMazeSlopeTexture(detailTexture());
  return {
    branching: branching(),
    brain: brain(mazeSlopes),
    knobby: knobby(),
    starfish: knobby({ pits: 16, roughness: 0.75 }),
    leather: leather(),
    fan: fan(),
    sponge: sponge(),
  };
}
