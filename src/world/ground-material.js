// The materials of the island floor: one for everything that grows (wind, leaf veins, light through leaves,
// flowers in the instance's colour), one for wood, stone, nuts and shells (grain and moss). Both place their
// instances in the vertex shader from three small per-instance vectors instead of a matrix:
//
//   iA = (x, y, z, yaw)                    where it stands; yaw turns local +x toward (cos yaw, sin yaw)
//   iB = (scale, yScale, slope x, slope z)  size, extra height (plants) or girth (solids), ground gradient
//   iC = (hue, accent, light, fade)         hue: -1 lush .. 1 dry; accent: flower colour (0..1, < 0 none) or,
//                                           on solids, moss; light: 0 deep shade .. 1 full sun; fade: the
//                                           distance at which the instance has shrunk away
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec2, vec3, vec4, float, sin, cos, mix, smoothstep, normalize, varying, select, fract, abs, max, dot, length,
  positionLocal, normalLocal, positionWorld, cameraPosition, cameraViewMatrix, output, texture, uniformArray, uniform,
  positionView, positionViewDirection, dFdx, dFdy, cross, sign, fwidth, min,
} from 'three/tsl';
import { LeafMaterial, leafThru, leafGloss, leafShade } from './leaf-light.js';
import { TIER } from '../core/config.js';
import { LAND_SHADOW } from './jungle-shadow.js';
import { uniforms, airHaze } from '../render/optics.js';
import { W } from './weather-uniforms.js';
import { windHere, pushOf } from './weather-wind.js';
import { detailTexture } from '../render/surface-detail.js';

/** The trade wind's quarter (the weather turns the real wind about it: weather-uniforms.js). */
export const WIND = new THREE.Vector2(0.9, 0.42).normalize();

/** Flower colours, picked by the instance's accent: index = floor(accent * 16). */
export const FLOWER = {
  pink: 0, red: 1, scarlet: 2, yellow: 3, white: 4, purple: 5, orange: 6, blush: 7, lilac: 8, crimson: 9, gold: 10, cream: 11,
};
export const FLOWER_COLOURS = ['#d2479e', '#c81f1b', '#e2532a', '#f2c418', '#f4f1e8', '#8a4fc2', '#f28a22', '#f2a2bc', '#b890e2', '#a8123a', '#f6d640', '#f4e8c2',
  '#d2479e', '#d2479e', '#d2479e', '#d2479e'].map((h) => new THREE.Color(h));
export const accentOf = (name) => (FLOWER[name] + 0.5) / 16;

/**
 * The dark-adapted eye at night: on a clear night with a good moon you can see your way across the forest
 * floor though the canopy hides most of the sky. A fill in proportion to the sky's own light, so cloud and a
 * thin moon take it away again; exactly nothing by day.
 */
export const nightEye = (albedo) => albedo.mul(uniforms.airSkyFill).mul(W.night.mul(4.5));

const iA = attribute('iA', 'vec4');
const iB = attribute('iB', 'vec4');
const iC = attribute('iC', 'vec4');
const aCol = attribute('aCol', 'vec4');
const aExt = attribute('aExt', 'vec4');

const yawC = cos(iA.w), yawS = sin(iA.w);
const turn = (v) => vec3(v.x.mul(yawC).sub(v.z.mul(yawS)), v.y, v.x.mul(yawS).add(v.z.mul(yawC)));
const flatDistance = length(iA.xz.sub(cameraPosition.xz));
const fadeScale = smoothstep(iC.w, iC.w.mul(0.8), flatDistance);
const hash = fract(sin(iA.x.mul(12.9898).add(iA.z.mul(78.233))).mul(43758.5453));

/** Shared placement: scale, turn, settle the foot on the slope, then wind and the push of your legs. */
function placement({ solid }) {
  return Fn(() => {
    const s = iB.x;
    const p = positionLocal.mul(solid ? vec3(s, s.mul(iB.y), s.mul(iB.y)) : vec3(s, s.mul(iB.y), s));
    const q = turn(p);
    // the foot follows the ground's slope; a plant's upper parts grow straight up
    const follow = solid ? float(1) : float(1).sub(smoothstep(0.02, 0.9, p.y));
    const onSlope = vec3(q.x, q.y.add(iB.z.mul(q.x).add(iB.w.mul(q.z)).mul(follow)), q.z);
    if (solid) return iA.xyz.add(onSlope.mul(fadeScale));
    const w = iA.xyz.add(onSlope);
    // the weather's wind: gusts are patches of stronger air carried across the island (weather-wind.js), so
    // you can watch one come through the grass; a quicker flutter on top
    const air = windHere(w.xz);
    const speed = length(air.xy);
    const push = pushOf(speed);
    const gust = push.mul(air.z.mul(air.z).mul(1.1).add(0.15));
    const flutter = sin(W.flutter.add(w.x.mul(2.1)).add(w.z.mul(1.7)).add(positionLocal.y.mul(8.0))).mul(push.mul(0.6).add(0.5));
    const sway = aExt.x.mul(s);
    const blow = air.xy.div(speed.max(0.05)).mul(gust.add(flutter.mul(0.2)).mul(sway));
    // plants part around your legs
    const away = w.xz.sub(cameraPosition.xz);
    const dc = length(away).max(0.05);
    const near = smoothstep(0.95, 0.2, dc).mul(smoothstep(2.6, 1.9, cameraPosition.y.sub(iA.y)));
    const legs = away.div(dc).mul(near.mul(sway).mul(3.0));
    // a stem bends, it does not stretch: however hard it blows, the tip stays within reach of its height
    const reach = p.y.max(0).mul(0.85).add(0.02);
    const off0 = blow.add(legs);
    const off = off0.div(length(off0).div(reach).add(1));
    const bent = vec3(onSlope.x.add(off.x), onSlope.y.sub(length(off).mul(0.35)), onSlope.z.add(off.y));
    // flower parts vanish on plants that are not in flower
    const flowerPart = aCol.w.greaterThan(0.5).and(aCol.w.lessThan(1.5));
    const shown = select(flowerPart.and(iC.y.lessThan(0)), float(0), fadeScale);
    return iA.xyz.add(bent.mul(shown));
  })();
}

const worldNormal = varying(normalize(turn(normalLocal)), 'vGroundNormal');
const viewNormal = normalize(cameraViewMatrix.mul(vec4(worldNormal, 0)).xyz);

/** Light under the canopy: shade is cooler and dimmer, and full sun is left as it is. */
export const canopy = (light) => mix(vec3(0.3, 0.36, 0.37), vec3(1), light);

/**
 * Where the sun's real shadows reach round the eye (jungle-shadow.js; island.js keeps these up to date). Inside it
 * the ground and what lies on it are shaded by those, and the painted canopy gloom mostly steps aside.
 */
export const LAND_REAL = { on: uniform(0), box: uniform(Math.max(1, LAND_SHADOW.box)), centre: uniform(new THREE.Vector2()) };
const realHere = () => LAND_REAL.on.mul(float(1).sub(smoothstep(LAND_REAL.box.mul(0.75), LAND_REAL.box.mul(0.97), length(positionWorld.xz.sub(LAND_REAL.centre)))));
/**
 * Where a thing lying on the ground looks up the sun's shadow from: a hand's breadth higher, or the ground (which
 * casts too) shadows the leaves lying a few millimetres over it.
 */
const clearOfGround = () => positionWorld.add(vec3(0, 0.12, 0));
/** canopy() for things lying on the ground that take the real shadows too (as the ground does: island.js). */
const lyingCanopy = (light) => mix(canopy(light), mix(vec3(1), canopy(light), 0.25), realHere());

/** The same blue aerial haze the other island plants use (their fog is off). */
export const haze = () => {
  const dist = positionWorld.sub(cameraPosition).length();
  return vec4(airHaze(output.rgb, dist), output.a);
};

const plants = {};
/**
 * A surface's normal tilted by a height field h (metres) that changes faster than the mesh can follow: from
 * h's screen-space slope, no tangents needed (Mikkelsen's surface-gradient bump). N must face the viewer.
 */
const bumped = (N, h) => {
  const dpx = dFdx(positionView), dpy = dFdy(positionView);
  const r1 = cross(dpy, N), r2 = cross(N, dpx);
  const det = dot(dpx, r1);
  return normalize(abs(det).mul(N).sub(sign(det).mul(dFdx(h).mul(r1).add(dFdy(h).mul(r2)))));
};

/** Broad leaves of the floor plants (Kit.leaf): what aCol.w says of them. */
export const BROAD_LEAF = 5;

/** lying: for leaves and fronds on the ground, which take the real shadows (undergrowth.js). */
export function plantMaterial(lying = false) {
  if (plants[lying]) return plants[lying];
  // (what lies on the ground is lit as the ground is, sky and all, so it sits in the same shade; what stands is
  // lit as a leaf, leaf-light.js)
  const m = lying ? new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.9 }) : new LeafMaterial({ side: THREE.DoubleSide });
  m.fog = false;
  m.positionNode = placement({ solid: false });
  if (lying) m.receivedShadowPositionNode = clearOfGround();
  const pal = uniformArray(FLOWER_COLOURS, 'color');
  const accentPart = aCol.w.greaterThan(0.5).and(aCol.w.lessThan(1.5));
  const v = aExt.w;
  const leafy = v.lessThan(1.3);
  const broad = aCol.w.greaterThan(BROAD_LEAF - 0.5);
  // a broad leaf's lateral veins, running out from the midrib toward the tip: sunk a little into the blade,
  // which bulges between them; faded out where they would be finer than a pixel
  const av = abs(v);
  const q = aExt.z.sub(av.mul(0.14)).mul(34);
  const fq = fract(q);
  const sharp = float(1).sub(smoothstep(0.12, 0.35, fwidth(q))).mul(select(broad, float(1), float(0)));
  const line = float(1).sub(smoothstep(0.0, 0.12, min(fq, float(1).sub(fq)))).mul(sharp);
  if (lying) m.normalNode = viewNormal;
  else {
    const facing = select(dot(viewNormal, positionViewDirection).lessThan(0), viewNormal.negate(), viewNormal);
    const h = sin(fq.mul(Math.PI)).mul(0.0012).mul(sharp);
    // (a weaker device leaves the veins flat: their colour is enough there)
    m.normalNode = TIER.treeDetail >= 1 ? select(broad, bumped(facing, h), facing) : facing;
  }
  const albedo = Fn(() => {
    const flower = pal.element(iC.y.mul(16).floor().clamp(0, 15).toInt()).mul(aCol.rgb);
    const base = aCol.rgb;
    // dry ground yellows the grass, damp shade deepens it
    const hue = iC.x;
    const dried = mix(base, base.mul(vec3(1.32, 1.07, 0.52)), hue.max(0));
    const tinted = mix(dried, base.mul(vec3(0.66, 0.84, 0.9)), hue.negate().max(0));
    const c = select(accentPart, flower, tinted).mul(hash.mul(0.24).add(0.88)).toVar();
    // a paler midrib and darker margins on leaves, paler veins on the broad ones
    const veined = av.lessThan(1.01);
    const midrib = smoothstep(0.14, 0.0, av).mul(0.16);
    const margin = smoothstep(0.62, 1.0, av).mul(0.1);
    c.assign(select(veined, c.mul(float(1).add(midrib).sub(margin).add(lying ? float(0) : line.mul(0.18))), c));
    // wet leaves are a shade darker
    return c.mul(aExt.y).mul(lying ? lyingCanopy(iC.z) : canopy(iC.z)).mul(float(1).sub(W.wet.mul(0.12)));
  })();
  if (lying) {
    m.colorNode = albedo;
    // sunlight through the leaves when you look toward the sun
    const view = normalize(positionWorld.sub(cameraPosition));
    const through = max(dot(view, uniforms.sunDir), 0).pow(4);
    m.emissiveNode = select(leafy, albedo.mul(uniforms.sunLight).mul(through.mul(0.1).add(0.012)).mul(iC.z.mul(0.8).add(0.2)), vec3(0)).add(nightEye(albedo));
  } else {
    m.colorNode = Fn(() => {
      // the canopy's own shade is in the albedo already (canopy(), above), so the light model's is 1
      leafShade.assign(1);
      // (the veins and the midrib hold back the light coming through: dark lines on a glowing leaf)
      const held = float(1).sub(line.mul(0.45)).sub(smoothstep(0.14, 0.0, av).mul(0.5));
      leafThru.assign(select(leafy, select(broad, held.mul(0.8), float(0.5)).mul(iC.z.mul(0.6).add(0.4)), float(0)));
      leafGloss.assign(select(leafy, select(broad, float(0.5), float(0.15)).add(W.wet.mul(0.45)).min(1), float(0.05)));
      return albedo;
    })();
    m.emissiveNode = nightEye(albedo);
  }
  m.outputNode = haze();
  plants[lying] = m;
  return m;
}

let solid = null;
export function solidMaterial() {
  if (solid) return solid;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  m.roughnessNode = mix(float(0.9), float(0.5), W.wet);
  m.fog = false;
  m.positionNode = placement({ solid: true });
  m.receivedShadowPositionNode = clearOfGround();
  const detail = detailTexture();
  const wp = positionWorld;
  const tag = aCol.w;
  const woody = tag.greaterThan(2.5);
  const along = wp.x.mul(yawC).add(wp.z.mul(yawS));
  const around = wp.z.mul(yawC).sub(wp.x.mul(yawS)).add(wp.y);
  const ridgesAt = () => texture(detail, vec2(along.mul(0.22), around.mul(3.1))).r;
  const cracksAt = () => texture(detail, vec2(along.mul(0.6), around.mul(7.0))).a;
  const blotchAt = () => texture(detail, wp.xz.mul(0.37).add(wp.y.mul(0.2))).b;
  const mossy = tag.greaterThan(1.5).and(tag.lessThan(3.5));
  // (on wood in patches with ragged edges, where the cushions thin out; on stone over the top as before)
  const coverAt = (blotch, fuzz) => select(woody,
    smoothstep(0.4, 0.85, worldNormal.y.mul(0.45).add(blotch.sub(0.5).mul(2.6)).add(iC.y.mul(0.3)).add(fuzz.sub(0.5).mul(0.6))).mul(iC.y.max(0).mul(1.6).min(1)),
    smoothstep(0.3, 0.7, worldNormal.y.mul(0.8).add(blotch.sub(0.5).mul(1.4)).add(iC.y.mul(0.35))).mul(iC.y.max(0).mul(1.4).min(1)));
  const fuzzAt = () => texture(detail, wp.xz.mul(9.0).add(wp.y.mul(7.0))).a;
  // bark in relief: its furrows and cracks sunk in, moss standing proud of it in soft cushions
  if (TIER.treeDetail >= 1) m.normalNode = Fn(() => {
    const ridges = ridgesAt(), cracks = cracksAt();
    const fuzz = fuzzAt();
    const moss = select(mossy, coverAt(blotchAt(), fuzz), float(0));
    const h = select(woody, smoothstep(0.15, 0.85, ridges).mul(0.0025).add(cracks.mul(0.0012)), float(0)).mul(float(1).sub(moss))
      .add(moss.mul(0.012).add(fuzz.mul(0.003).mul(moss)));
    return bumped(viewNormal, h);
  })();
  else m.normalNode = viewNormal;
  m.colorNode = Fn(() => {
    const grain = texture(detail, wp.xz.mul(1.9).add(wp.y.mul(1.3))).a;
    const fine = texture(detail, vec2(wp.x.add(wp.z), wp.y).mul(4.1)).a;
    const blotch = blotchAt();
    // hue: > 0 pales and warms (coral limestone, weathered wood), < 0 darkens
    const tint = mix(vec3(1), vec3(1.55, 1.5, 1.36), iC.x.max(0)).mul(float(1).add(iC.x.min(0).mul(0.35)));
    const c = aCol.rgb.mul(grain.mul(0.3).add(fine.mul(0.16)).add(0.77)).mul(tint).mul(hash.mul(0.16).add(0.92)).toVar();
    // bark and weathered wood: ridges and cracks running along the trunk (logs lie along their local x)
    const ridges = ridgesAt(), cracks = cracksAt();
    c.assign(select(woody, c.mul(smoothstep(0.15, 0.85, ridges).mul(0.45).add(0.62)).mul(cracks.mul(0.35).add(0.8)), c));
    // moss on what faces up (stone and bark only), in patches, as much as the instance asks for: deep in the
    // cushions, bright yellow-green at their tips, lichen grey-green at the thin edges
    const fuzz = fuzzAt();
    const cover = coverAt(blotch, fuzz);
    const cushions = texture(detail, wp.xz.mul(2.3).add(wp.y.mul(1.7))).b;
    const moss = mix(vec3(0.04, 0.07, 0.012), vec3(0.2, 0.28, 0.05), smoothstep(0.2, 0.8, fuzz).mul(0.7).add(grain.mul(0.3)).mul(cover.mul(0.5).add(0.5)))
      .mul(cushions.mul(0.6).add(0.65));
    const edge = smoothstep(0.0, 0.35, cover).mul(smoothstep(0.7, 0.3, cover));
    c.assign(select(mossy, mix(mix(c, vec3(0.16, 0.17, 0.12), edge.mul(0.35)), moss, smoothstep(0.15, 0.6, cover)), c));
    // stone and wood darken when wet
    return c.mul(aExt.y).mul(lyingCanopy(iC.z)).mul(float(1).sub(W.wet.mul(0.34)));
  })();
  m.outputNode = haze();
  solid = m;
  return m;
}

/** Interleaved per-instance data: 12 floats each. */
export const STRIDE = 12;

/** A geometry that draws `shape` once per instance from an interleaved buffer of the layout above. */
export function instancedGeometry(shape, capacity) {
  const g = new THREE.InstancedBufferGeometry();
  for (const name of ['position', 'normal', 'aCol', 'aExt']) g.setAttribute(name, shape.getAttribute(name));
  g.setIndex(shape.getIndex());
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE, 1);
  g.setAttribute('iA', new THREE.InterleavedBufferAttribute(data, 4, 0));
  g.setAttribute('iB', new THREE.InterleavedBufferAttribute(data, 4, 4));
  g.setAttribute('iC', new THREE.InterleavedBufferAttribute(data, 4, 8));
  g.instanceCount = 0;
  g.userData.data = data;
  return g;
}
