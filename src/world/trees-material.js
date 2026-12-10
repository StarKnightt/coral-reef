// The one shader every tree is drawn with, at three levels of detail. Instances are placed by the shader from
// two vec4s each (iA = base x, y, z, yaw; iB = width scale, height scale, exposure, seed), so a list of trees
// is 32 bytes a tree.
//
// Light is worked out here rather than by the scene's lights: nothing on the islands is in the sun's shadow map,
// so shade comes from (a) the crown's own depth, baked per vertex, and (b) on the island you are on, a map of
// the canopy seen along the sun and from straight above (forest.js), read per vertex: under a closed canopy
// trunks and saplings sit in shade with the odd fleck of sun, leaves seen from below glow where the sun
// comes through them.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, uniform, texture, uv, vec2, vec3, vec4, float, mix, smoothstep, sin, cos, normalize, select,
  varyingProperty, fwidth, positionWorld, cameraPosition, cameraWorldMatrix, dot, max, clamp, fract, abs, cross,
  screenCoordinate, interleavedGradientNoise, pow, output,
} from 'three/tsl';
import { uniforms, airHaze } from '../render/optics.js';
import { W } from './weather-uniforms.js';
import { windHere, pushOf } from './weather-wind.js';
import { detailTexture } from '../render/surface-detail.js';
import { SUN_DIR } from '../core/config.js';

/** Shared by all three materials; forest.js updates them. */
export const treeUniforms = {
  canopyOn: uniform(0), // 0..1: the canopy map below is for the island you are on and is ready
  canopyRect: uniform(new THREE.Vector4(0, 0, 1, 1)), // min x, min z, 1 / size x, 1 / size z
  wind: uniform(1),
};

const SUN_RUN = new THREE.Vector2(SUN_DIR.x / SUN_DIR.y, SUN_DIR.z / SUN_DIR.y);
const PI = Math.PI;
// the open-air light from sky and ground is uniforms.airSkyFill / airGroundFill (optics.js; the weather dims it)

let canopyNode = null;
export function setCanopyTexture(tex) { if (canopyNode) canopyNode.value = tex; }

/**
 * level 0 near, 1 mid, 2 far. Each mesh says in userData.band = Vector4(near end, mid end, sway metres, has far)
 * where its detail changes; the shader cross-fades over a few metres with a screen-space dither.
 */
export function treeMaterial(level, { atlas, bark, placeholder }) {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  m.alphaToCoverage = true;
  m.fog = false;
  m.name = `trees-${level}`;
  if (!canopyNode) canopyNode = texture(placeholder);

  const P0 = attribute('position', 'vec3');
  const N0 = attribute('normal', 'vec3');
  const col = attribute('aColor', 'vec4');
  const sh = attribute('aShade', 'vec4');
  const card = attribute('aCard', 'vec4');
  const iA = attribute('iA', 'vec4');
  const iB = attribute('iB', 'vec4');
  const band = uniform(new THREE.Vector4(30, 100, 0.3, 1)).onObjectUpdate(({ object }) => object.userData.band);
  const right = cameraWorldMatrix.element(0).xyz;
  const up = cameraWorldMatrix.element(1).xyz;
  const t = uniforms.time;

  const vNormal = varyingProperty('vec3', 'vTreeNormal');
  const vAxis = varyingProperty('vec3', 'vTreeAxis');
  const vLight = varyingProperty('vec4', 'vTreeLight'); // sun, sky, fade, kind
  const vTint = varyingProperty('vec3', 'vTreeTint');
  const vFade = varyingProperty('vec2', 'vTreeFade'); // near->mid and mid->far blend, 0..1
  const vBase = varyingProperty('float', 'vTreeBase'); // metres above the tree's foot

  m.positionNode = Fn(() => {
    const kind = col.w.mul(255).round();

    // how far this tree is, for the cross-fades between levels of detail (scaled with its size)
    const d = cameraPosition.xz.sub(iA.xz).length().div(iB.y.mul(0.35).add(0.65));
    const nearEnd = band.x, midEnd = band.y;
    const wN = nearEnd.mul(0.16), wF = midEnd.mul(0.1);
    const sNear = smoothstep(nearEnd.sub(wN), nearEnd, d);
    const sFar = smoothstep(midEnd.sub(wF), midEnd, d);
    let fade;
    if (level === 0) fade = float(1).sub(sNear);
    else if (level === 1) fade = sNear.mul(float(1).sub(sFar));
    else fade = sFar.mul(band.w);
    // leaves of the level going out shrink onto their twigs while those of the coming one grow (no dither
    // pattern on the crowns); wood cross-fades by dither, where both levels' trunks stand in the same place
    const grown = fade.clamp(0, 1).sqrt();
    const shrinks = kind.equal(0).or(kind.equal(2));
    const P = select(shrinks, P0.sub(card.xyz.mul(float(1).sub(grown))), P0);

    const c = cos(iA.w), s = sin(iA.w);
    const rotY = (v) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
    const scale = vec3(iB.x, iB.y, iB.x);
    const wp = rotY(P.mul(scale)).add(iA.xyz).toVar();
    const facing = kind.equal(1);
    wp.addAssign(select(facing, right.mul(card.x).add(up.mul(card.y)).mul(iB.x.mul(grown)), vec3(0)));
    const nW = rotY(N0).toVar();
    // a facing card's normal bends across it, so a clump shades round
    nW.assign(select(facing, normalize(nW.add(right.mul(card.x).add(up.mul(card.y)).mul(card.z).mul(iB.x))), nW));

    // Wind (the weather's, shared with the grass and the sea): the tree leans away from it from its foot and
    // rocks about that lean at its own slow rate, harder as a gust comes through (the gust field moves, so a
    // gust crosses a stand of trees one after another); leaves and frond tips flutter on top. Drag grows with
    // the square of the wind, so a calm barely stirs them and a storm bends palms over and thrashes them.
    const air = windHere(iA.xz);
    const speed = air.xy.length();
    const dirW = air.xy.div(speed.max(0.05));
    const push = pushOf(speed).mul(treeUniforms.wind);
    const g = air.z;
    const ph = iB.w.mul(6.283).add(iA.x.mul(0.031)).add(iA.z.mul(0.027));
    const swing = sin(t.mul(0.61).add(ph)).mul(0.6).add(sin(t.mul(1.37).add(ph.mul(1.7))).mul(0.4));
    const bend = push.mul(g.mul(0.35).add(0.4)).add(swing.mul(g.mul(0.45).add(0.25)).mul(push.pow(0.8)).mul(1.3));
    const sway = sh.x.mul(band.z).mul(bend);
    const flutter = sin(W.flutter.mul(1.4).add(dot(P0, vec3(3.1, 2.3, 2.7))).add(ph.mul(3.0))).mul(sh.y)
      .mul(push.mul(0.9).add(0.3)).mul(g.mul(0.8).add(0.6)).mul(0.04);
    wp.addAssign(vec3(dirW.x, 0, dirW.y).mul(sway).add(nW.mul(level === 2 ? 0 : flutter)));
    // what bends over also comes down: a stem keeps its length, so its top drops as it leans
    wp.y.subAssign(sway.mul(0.08).add(sway.mul(sway).div(P0.y.mul(iB.y).max(1.0).mul(2)).mul(0.7)));

    // gone altogether, or a vertex of another of the species' shapes (one geometry holds them all, aCard.w says
    // whose a vertex is, iB.w which the tree is): every corner to one point, so nothing is drawn
    const other = card.w.notEqual(iB.w.floor());
    wp.assign(select(fade.lessThanEqual(0.001).or(other), vec3(0, -1e5, 0), wp));

    // light: the crown's own depth, and where there is a canopy map, the canopy above and toward the sun
    const rect = treeUniforms.canopyRect;
    const onSun = wp.xz.sub(wp.y.mul(vec2(SUN_RUN.x, SUN_RUN.y)));
    const qs = onSun.sub(rect.xy).mul(rect.zw);
    const qo = wp.xz.sub(rect.xy).mul(rect.zw);
    const inside = smoothstep(0, 0.02, qs.x).mul(smoothstep(1, 0.98, qs.x)).mul(smoothstep(0, 0.02, qs.y)).mul(smoothstep(1, 0.98, qs.y));
    const toEye = cameraPosition.sub(wp).length();
    const weight = treeUniforms.canopyOn.mul(inside).mul(float(1).sub(smoothstep(150, 220, toEye)));
    const ms = canopyNode.sample(qs).level(0);
    const mo = canopyNode.sample(qo).level(0);
    // depth into the canopy along the sun's ray: shaded below the height the ray entered the leaves
    const shadow = ms.r.mul(smoothstep(0.4, 3.0, ms.g.mul(80).sub(wp.y)));
    // sun flecks: gaps in the leaves, the same along each sun ray so they line up on trunk and ground
    const gap = texture(detailTexture(), onSun.mul(0.21)).level(0).b;
    const fleck = smoothstep(0.62, 0.74, gap.add(float(0.95).sub(shadow).mul(0.45)));
    const sunMap = float(1).sub(shadow).max(fleck.mul(0.85));
    const skyMap = float(1).sub(mo.b.mul(smoothstep(-1.0, 3.0, mo.a.mul(80).sub(wp.y))).mul(0.72));
    const ownSun = sh.z.mul(iB.z), ownSky = sh.w.mul(iB.z.mul(0.5).add(0.5));
    const sun = mix(ownSun, sunMap.mul(sh.z.mul(0.4).add(0.6)), weight);
    const sky = mix(ownSky, skyMap.mul(sh.w.mul(0.6).add(0.4)), weight);

    vNormal.assign(nW);
    vAxis.assign(rotY(card.xyz));
    vLight.assign(vec4(sun, sky, fade, kind));
    vFade.assign(vec2(sNear, sFar));
    vBase.assign(P0.y.mul(iB.y));
    // each tree its own shade of green: some yellower, some bluer
    const hue = fract(iB.w.mul(7.13));
    vTint.assign(mix(vec3(0.93, 1.0, 1.08), vec3(1.1, 1.02, 0.84), hue).mul(fract(iB.w.mul(3.7)).mul(0.22).add(0.89)));
    return wp;
  })();

  const st = uv();
  const leaf = texture(atlas, st);
  const barkTex = texture(bark, st);
  m.colorNode = Fn(() => {
    const kind = vLight.w;
    const isLeaf = kind.lessThan(1.5);
    const isCore = kind.greaterThan(1.5).and(kind.lessThan(2.5));
    const leafy = kind.lessThan(2.5);
    const albedo = col.xyz.mul(col.xyz).mul(vTint);

    // ---- leaves: value, yellowing and red from the atlas
    const lv = leaf.r.mul(0.8).add(0.38);
    const leafCol = albedo.mul(lv).toVar();
    leafCol.assign(mix(leafCol, leafCol.mul(vec3(1.5, 1.12, 0.45)), leaf.g.mul(0.75)));
    leafCol.assign(mix(leafCol, vec3(0.3, 0.07, 0.03), leaf.b.mul(0.85)));

    // ---- wood: bark relief and colour by kind
    const N0w = normalize(vNormal).toVar();
    const T = normalize(vAxis.add(vec3(1e-4, 0, 0)));
    const B = normalize(cross(N0w, T));
    const slope = barkTex.ba.mul(2).sub(1);
    const vAlong = st.y;
    const palm = kind.equal(4), ringed = kind.equal(5), bamboo = kind.equal(6), fibre = kind.equal(7), smoothB = kind.equal(9), plain = kind.equal(8);
    // rings: coconut leaf scars every few centimetres; fainter rings on areca, papaya, fan palms; bamboo nodes
    // (wobbled by the bark so the rings are not machined)
    const wob = barkTex.g.mul(0.35).add(barkTex.r.mul(0.15));
    const ringPalm = smoothstep(0.7, 0.93, fract(vAlong.mul(8.0).add(wob))).mul(0.2).add(smoothstep(0.0, 0.1, fract(vAlong.mul(2.1).add(wob))).oneMinus().mul(0.08));
    const ringSoft = smoothstep(0.86, 0.97, fract(vAlong.mul(5.5).add(wob.mul(0.5)))).mul(0.16);
    const node = smoothstep(0.9, 0.97, fract(vAlong.mul(3.2))).mul(smoothstep(1.0, 0.97, fract(vAlong.mul(3.2))));
    const relief = select(kind.equal(3), float(0.75), select(fibre, float(0.9), select(smoothB, float(0.22), select(palm, float(0.3), float(0.12)))));
    const ringBump = select(palm, ringPalm.mul(0.9), select(ringed, ringSoft.mul(0.8), select(bamboo, node.mul(2.5), float(0))));
    const N = normalize(N0w.sub(B.mul(slope.x.mul(relief))).sub(T.mul(slope.y.mul(relief).add(ringBump.mul(0.5))))).toVar();
    const barkVal = barkTex.r.mul(0.7).add(0.65).mul(mix(float(1), barkTex.g, select(kind.equal(3), float(0.85), select(fibre, float(0.9), float(0.35)))));
    const woodCol = albedo.mul(select(plain, float(1), barkVal)).toVar();
    woodCol.mulAssign(select(palm, float(1).sub(ringPalm), select(ringed, float(1).sub(ringSoft), select(bamboo, float(1).sub(node.mul(0.45)), float(1)))));
    // lichen on old bark, in blotches; moss up the foot of the trunk
    const blot = texture(bark, st.mul(vec2(0.27, 0.19)).add(vec2(0.37, 0.11))).r;
    const oldBark = kind.equal(3).or(smoothB);
    woodCol.assign(select(oldBark, mix(woodCol, vec3(0.5, 0.52, 0.44), smoothstep(0.56, 0.72, blot).mul(0.55)), woodCol));
    const moss = smoothstep(2.2, 0.3, vBase.add(barkTex.g.mul(0.8))).mul(smoothstep(0.35, 0.6, blot.add(N0w.y.mul(0.3)).add(0.1)));
    woodCol.assign(select(oldBark.or(kind.equal(5)), mix(woodCol, vec3(0.07, 0.11, 0.03), moss.mul(0.8)), woodCol));
    N.assign(select(leafy.or(plain), N0w, N));

    // ---- light
    const L = uniforms.sunDir;
    const V = normalize(cameraPosition.sub(positionWorld));
    const sunCol = uniforms.sunLight.mul(1 / PI);
    const sun = vLight.x, sky = vLight.y;
    const hemi = mix(uniforms.airGroundFill, uniforms.airSkyFill, N.y.mul(0.5).add(0.5));
    // under a closed canopy the light that is left is green, bounced between leaves
    const fill = mix(vec3(0.085, 0.115, 0.06).mul(W.dome), hemi, sky).mul(sky.mul(0.6).add(0.4));
    const ndl = dot(N, L);
    const wood = woodCol.mul(sunCol.mul(max(ndl, 0)).mul(sun).add(fill));
    // leaves: wrapped diffuse on the side facing the light; seen from the other side, light through the leaf
    const wrap = clamp(ndl.add(0.4).div(1.4), 0, 1);
    const front = leafCol.mul(sunCol.mul(wrap).mul(sun).add(fill));
    const back = dot(N, V).negate();
    const behind = smoothstep(-0.1, 0.35, back);
    const through = clamp(dot(V, L).negate(), 0, 1);
    const glow = leafCol.mul(vec3(1.25, 1.35, 0.55)).mul(sunCol.mul(sun).mul(pow(through, 3).mul(0.7).add(0.24)).add(uniforms.airSkyFill.mul(sky).mul(0.65)));
    const leaves = mix(front, front.mul(0.3).add(glow), select(isCore, float(0), behind));
    // rain darkens bark a lot and leaves a little
    return select(leafy, leaves.mul(float(1).sub(W.wet.mul(0.14))), wood.mul(float(1).sub(W.wet.mul(0.38))));
  })();

  m.opacityNode = Fn(() => {
    const kind = vLight.w;
    const a = leaf.a;
    const cut = a.sub(0.5).div(fwidth(a).max(1e-3)).add(0.5).clamp(0, 1);
    const alpha = select(kind.lessThan(1.5), cut, float(1));
    // cross-fade: the level going out keeps exactly the pixels the coming one leaves, by the same dither
    const dither = interleavedGradientNoise(screenCoordinate.xy);
    const inv = float(1).sub(dither);
    let keep;
    if (level === 0) keep = dither.lessThan(float(1).sub(vFade.x));
    else if (level === 1) keep = inv.lessThan(vFade.x).and(dither.lessThan(float(1).sub(vFade.y)));
    else keep = inv.lessThan(vFade.y);
    return alpha.mul(select(keep.or(kind.lessThan(2.5)), float(1), float(0)));
  })();

  // above the water only, so the water's fog reduces to the aerial haze
  const dist = positionWorld.sub(cameraPosition).length();
  m.outputNode = vec4(airHaze(output.rgb, dist), output.a);
  void abs;
  return m;
}
