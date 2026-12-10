// How the jungle is drawn. One material for every tree and big plant (jungle.js, undergrowth.js), lit by the
// scene's sun and sky like the ground, so it takes the sun's shadows (lights.js) and casts them; one for the
// far trees, flat pictures of the real ones (impostors, see jungle-impostor.js), lit from the normals captured
// with them; two plain ones the pictures are taken with.
//
// Instances are placed by the shader from two vec4s: iA = (x, y, z, yaw), iB = (width scale, height scale,
// exposure, seed). Leaves are cut-outs (alpha to coverage under MSAA, an alpha test in the shadow map), lit
// wrapped round (a twig card stands for a clump of leaves) and glowing where the sun shines through them.
//
// A leaf is lit as a leaf, the way the reef's corals are lit as what they are: both its faces (its underside
// paler and dull), the relief of its veins and midrib (the atlas's normals, jungle-atlas.js deriveNormals, near
// only), a soft wax highlight, and the sun through it from behind, yellow-green. Each leaf has its own shade,
// and the old ones yellow from the tip, brown at the margin and spot (aLeaf, jungle-geo.js).
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, uniform, texture, uv, vec2, vec3, vec4, float, mix, smoothstep, sin, cos, normalize, select, varyingProperty,
  positionWorld, cameraPosition, cameraViewMatrix, dot, max, clamp, fract, abs, pow, output, screenCoordinate, interleavedGradientNoise,
  positionViewDirection, luminance, exp, atan, floor, int,
  hash, length, step, uniformArray, dFdx, dFdy, cross, inverseSqrt, sign, positionView, If,
} from 'three/tsl';
import { uniforms, airHaze } from '../render/optics.js';
import { W } from './weather-uniforms.js';
import { FLOWER_COLOURS } from './ground-material.js';
import { windHere, pushOf } from './weather-wind.js';
import { LeafMaterial, leafThru, leafGloss, leafShade, TRANS } from './leaf-light.js';

/** Shared by every jungle material; jungle.js sets them each frame. */
export const jungleUniforms = {
  eye: uniform(new THREE.Vector3()), // the viewer (in the shadow pass `cameraPosition` is the sun's camera)
  fakeShade: uniform(0), // 1 where there are no real shadows: the crown's depth and the tree's exposure stand in
  wind: uniform(1),
  haze: uniform(0), // extra haze in the forest, per metre (the canopy round you closes in the view)
  hazeColor: uniform(new THREE.Color(0.16, 0.2, 0.13)),
  cast: uniform(new THREE.Vector3(0, 0, -1)), // the land shadow box: centre x, z and the reach of trees that cast into it
};
const U = jungleUniforms;

const iA = attribute('iA', 'vec4');
const iB = attribute('iB', 'vec4');
const aCol = attribute('aCol', 'vec4');
const aWind = attribute('aWind', 'vec4');

const vNW = varyingProperty('vec3', 'vJungleNormal');
const vInfo = varyingProperty('vec4', 'vJungleInfo'); // thru, shade (sun reaching it with no shadow map), fade, silver
const vTint = varyingProperty('vec3', 'vJungleTint');
const vBloom = varyingProperty('vec4', 'vJungleBloom'); // where on the plant (in bloom-sized cells), its flower colour
const vBloomUp = varyingProperty('float', 'vJungleBloomUp');
const vSky = varyingProperty('float', 'vJungleSky'); // how much of the sky it sees (the canopy over it hides the rest)

/** Per tree: its own shade of green, some yellower, some bluer. */
const tintOf = (seed) => mix(vec3(0.93, 1.0, 1.08), vec3(1.1, 1.02, 0.84), fract(seed.mul(7.13))).mul(fract(seed.mul(3.7)).mul(0.22).add(0.89));

/**
 * The weather's wind on a tree standing at `foot` (shared with the grass and the sea, weather-wind.js): it leans
 * away from the wind and rocks about that lean at its own rate, harder in a gust; leaves flutter on top. Drag
 * grows with the square of the wind. Returns vec4(offset xyz, sway metres).
 */
export const treeWind = Fn(([foot, seed, P0, bendM, flutM, nW]) => {
  const t = uniforms.time;
  const air = windHere(foot);
  const speed = air.xy.length();
  const dirW = air.xy.div(speed.max(0.05));
  const push = pushOf(speed).mul(U.wind);
  const g = air.z;
  const ph = seed.mul(6.283).add(foot.x.mul(0.031)).add(foot.y.mul(0.027));
  const swing = sin(t.mul(0.61).add(ph)).mul(0.6).add(sin(t.mul(1.37).add(ph.mul(1.7))).mul(0.4));
  const bend = push.mul(g.mul(0.35).add(0.4)).add(swing.mul(g.mul(0.45).add(0.25)).mul(push.pow(0.8)).mul(1.3));
  const sway = bendM.mul(bend).mul(0.55);
  const flutter = sin(W.flutter.mul(1.4).add(dot(P0, vec3(3.1, 2.3, 2.7))).add(ph.mul(3.0))).mul(flutM)
    .mul(push.mul(0.9).add(0.3)).mul(g.mul(0.8).add(0.6));
  const off = vec3(dirW.x, 0, dirW.y).mul(sway).add(nW.mul(flutter));
  // what bends over also comes down
  off.y.subAssign(sway.mul(sway).div(P0.y.max(1.0).mul(2)).mul(0.7));
  return vec4(off, sway);
});

const aLeaf = attribute('aLeaf', 'vec4');
const vLeaf = varyingProperty('vec4', 'vJungleLeaf'); // across, along, age, kind + seed (jungle-geo.js)

/** A leaf's kind (0 wood, 1 a twig card of many leaves, 2 a single big leaf, 3 a frond, 4 a leaflet, 5 a strip) and seed. */
const kindOf = (w) => floor(w);

/**
 * Each leaf's own colour, from its aLeaf: a shade of its own, and age: yellowing from the tip and along the
 * margin, a brown margin and tip, rust spots. The same in the near and far levels and the far trees' pictures,
 * so nothing changes colour as it changes level. Returns vec4(albedo, dead) (dead: 0 green .. 1 brown).
 */
export const leafColour = Fn(([albedo, L]) => {
  const kind = kindOf(L.w), seed = fract(L.w), age = L.z;
  const leafy = step(0.5, kind), single = step(1.5, kind);
  // a leaf's own shade: some lighter and yellower, some deeper and bluer
  const own = fract(seed.mul(7.31)), warm = fract(seed.mul(13.7)).sub(0.5);
  const c = albedo.mul(mix(vec3(1), vec3(warm.mul(0.1).add(1), 1, warm.mul(-0.22).add(1)).mul(own.mul(0.26).add(0.86)), leafy)).toVar();
  const edge = abs(L.x), along = L.y;
  // a real leaflet's midrib, paler (a painted one has its own)
  c.mulAssign(float(1).add(smoothstep(0.3, 0.05, edge).mul(0.22).mul(step(3.5, kind)).mul(step(kind, 4.5))));
  const dead = float(0).toVar();
  // (most leaves are young, and a whole leaf is the one age: they skip the rest together)
  If(age.mul(single).greaterThan(0.01), () => {
    // a ragged line round the dying part, not a smooth band
    const rag = sin(along.mul(31).add(seed.mul(57))).mul(0.5).add(sin(along.mul(73).add(edge.mul(9)).add(seed.mul(23))).mul(0.25));
    const reach = max(edge.mul(0.85), along.sub(0.25).div(0.75));
    const yellow = smoothstep(float(1).sub(age.mul(0.9)), float(1.05).sub(age.mul(0.5)), reach.add(rag.mul(0.06)));
    const brown = smoothstep(float(1.02).sub(age.mul(0.22)), float(1.04).sub(age.mul(0.12)), reach.add(rag.mul(0.05))).mul(step(0.2, age));
    // small rust flecks on the old big leaves, drawn out along the veins
    const g = vec2(L.x.mul(9), along.mul(38)).add(seed.mul(41));
    const cell = floor(g);
    const pick = hash(cell.x.add(64).toUint().mul(73856093).bitXor(cell.y.add(64).toUint().mul(19349663)));
    const inCell = length(fract(g).sub(0.5).mul(vec2(1, 1.8)));
    const spot = step(float(1).sub(age.mul(age).mul(0.3)), pick).mul(smoothstep(0.3, 0.12, inCell)).mul(step(0.3, age)).mul(step(kind, 2.5));
    const lum = luminance(c);
    c.assign(mix(c, vec3(lum.mul(1.25), lum.mul(1.12), lum.mul(0.32)), yellow.mul(0.85)));
    dead.assign(max(brown, spot.mul(0.75)));
    c.assign(mix(c, vec3(0.2, 0.12, 0.05).mul(lum.mul(1.6).add(0.4)), dead));
  });
  return vec4(c, dead);
});


/** The forest's extra haze (the canopy round you closes the view in, greenish under leaves) and the air's. */
export const jungleHaze = (rgb) => {
  const dist = positionWorld.sub(cameraPosition).length();
  const wood = float(1).sub(exp(dist.mul(U.haze).negate()));
  return airHaze(mix(rgb, U.hazeColor, wood), dist);
};

/**
 * A tree or plant mesh's material. level 0 near, 1 mid: each mesh says where its level ends in
 * userData.band = Vector4(near end, mid end, near fade width, far fade width) and the levels cross-fade by a
 * screen-space dither. The mid level also casts the sun's shadows on land: in the shadow map every tree in its
 * list within reach of the shadow box is drawn whole (jungle.js adds the near trees that can cast to it; in
 * the view they are folded away, the near level shows them).
 * opts.under: a ground plant (undergrowth.js), placed by its iA/iB/iC instead (see ground-material.js).
 * opts.flat: without the leaves' and bark's relief (a far level, where it is finer than a pixel).
 */
export function jungleMaterial(atlas, level, opts = {}) {
  const m = new LeafMaterial({ side: THREE.DoubleSide });
  // the relief of the leaves and bark: the near level only (further off it is under a pixel)
  const normals = level === 0 && !opts.flat ? atlas.userData?.normals ?? null : null;
  m.name = `jungle-${opts.under ? 'under' : 'tree'}-${level}`;
  m.fog = false;
  m.alphaTest = 0.5;
  m.alphaToCoverage = true;
  const P0 = attribute('position', 'vec3');
  const N0 = attribute('normal', 'vec3');
  const band = uniform(new THREE.Vector4(30, 100, 4, 0)).onObjectUpdate(({ object }) => object.userData.band);

  const place = (shadow) => Fn(() => {
    let foot, yaw, scale, seed, expo;
    let shrink = float(1), slope = vec2(0);
    if (opts.under) {
      const iC = attribute('iC', 'vec4');
      foot = iA; yaw = iA.w; scale = vec3(iB.x, iB.x.mul(iB.y), iB.x);
      seed = fract(iA.x.mul(0.137).add(iA.z.mul(0.071))); expo = iC.z;
      // shrinking away toward the end of the species' range (ground-plan.js), the foot set on the slope
      shrink = smoothstep(iC.w, iC.w.mul(0.8), U.eye.xz.sub(iA.xz).length());
      slope = iB.zw;
    } else {
      foot = iA; yaw = iA.w; scale = vec3(iB.x, iB.y, iB.x); seed = iB.w; expo = iB.z;
    }
    const c = cos(yaw), s = sin(yaw);
    const rotY = (v) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
    const local = rotY(P0.mul(scale).mul(shrink)).toVar();
    if (opts.under) local.y.addAssign(dot(slope, local.xz).mul(float(1).sub(smoothstep(0.02, 0.9, local.y))));
    const wp = local.add(foot.xyz).toVar();
    const nW = rotY(N0).toVar();
    const w = treeWind(foot.xz, seed, P0.mul(scale), aWind.x.mul(scale.y.sqrt()), aWind.y, nW);
    wp.addAssign(w.xyz);

    // how far this tree is from the viewer, for the hand-over between levels of detail (band: near end, mid
    // end, and the width of each hand-over); level 2 casts shadows only, and always whole
    const d = U.eye.sub(foot.xyz).length();
    let fade;
    if (opts.under) fade = shrink;
    else if (shadow) fade = select(U.cast.xy.sub(foot.xz).length().lessThan(U.cast.z), float(1), float(0));
    else if (level === 0) fade = float(1).sub(smoothstep(band.x.sub(band.z), band.x, d));
    else fade = smoothstep(band.x.sub(band.z), band.x, d).mul(float(1).sub(smoothstep(band.y.sub(band.w), band.y, d)));
    // gone altogether: every corner to one point, so nothing is drawn
    wp.assign(select(fade.lessThanEqual(0.002), vec3(0, -1e5, 0), wp));

    // with no shadow map: the sun reaches the top of a tree, less of its lower parts, and less of a tree that
    // stands among others (exposure, from the planting)
    const up = aWind.w;
    const own = mix(expo.mul(0.55).add(0.2), float(1), up.mul(up).mul(expo.mul(0.5).add(0.5)));
    // the sky: open over a crown, hidden by the canopy lower down a tree that stands among others
    vSky.assign(mix(expo.mul(0.35).add(0.5), float(1), up.mul(up)));
    vNW.assign(nW);
    vLeaf.assign(aLeaf);
    vInfo.assign(vec4(aWind.z, mix(float(1), own, U.fakeShade), fade, aCol.w));
    vTint.assign(mix(vec3(1), tintOf(seed), aWind.z.mul(0.8).add(0.2)));
    if (opts.under && !shadow) {
      // the planting's own colour for this plant (ground-plan.js): yellowed where the ground is dry, deeper in
      // damp shade; and its flowers, if it has any: a scatter of blooms over the upper, outer leaves
      const iC = attribute('iC', 'vec4');
      const hue = iC.x;
      vTint.mulAssign(mix(mix(vec3(1), vec3(1.26, 1.06, 0.6), hue.max(0)), vec3(0.72, 0.88, 0.92), hue.negate().max(0)));
      vBloom.assign(vec4(P0.mul(9), select(iC.y.greaterThanEqual(0).and(aWind.z.greaterThan(0.3)), iC.y, float(-1))));
      vBloomUp.assign(P0.y);
    }
    return wp;
  })();
  m.positionNode = place(false);
  if (level === 1 && !opts.under) {
    m.castShadowPositionNode = place(true);
    m.maskShadowNode = float(1).greaterThan(0); // the hand-over dither is the view's, not the sun's
  }
  // a leaf is seen from either side, and lit on the side you see; wood is a solid, seen from outside
  const nView = normalize(cameraViewMatrix.mul(vec4(vNW, 0)).xyz);
  const underside = step(0.5, kindOf(vLeaf.w)).mul(step(dot(nView, positionViewDirection), 0));
  const tex = texture(atlas, uv());
  const relief = normals ? texture(normals, uv()) : null;
  m.normalNode = Fn(() => {
    const N = nView.mul(underside.mul(-2).add(1)).toVar();
    if (relief) {
      // the atlas's normals, in the frame its uv makes on the surface (worked out from screen derivatives:
      // no tangents to store)
      const tn = relief.xyz.mul(2).sub(1);
      const p = positionView, t = uv();
      const dp1 = dFdx(p), dp2 = dFdy(p), duv1 = dFdx(t), duv2 = dFdy(t);
      const dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
      const T = dp2perp.mul(duv1.x).add(dp1perp.mul(duv2.x));
      const B = dp2perp.mul(duv1.y).add(dp1perp.mul(duv2.y));
      const k = inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-24)).mul(sign(dot(dp1, dp2perp)));
      N.assign(normalize(T.mul(k.mul(tn.x)).add(B.mul(k.mul(tn.y))).add(N.mul(tn.z))));
    }
    return N;
  })();
  m.aoNode = vSky;

  const pal = uniformArray(FLOWER_COLOURS, 'color');
  m.colorNode = Fn(() => {
    const albedo = tex.rgb.mul(aCol.rgb).mul(vTint).toVar();
    albedo.assign(mix(albedo, vec3(luminance(albedo)), vInfo.w));
    const own = leafColour(albedo, vLeaf);
    albedo.assign(own.rgb);
    // the underside: paler, greyer, duller
    albedo.assign(mix(albedo, mix(albedo, vec3(luminance(albedo)).mul(vec3(0.95, 1.12, 1.0)), 0.35).mul(1.18), underside));
    const leaf = step(0.5, kindOf(vLeaf.w));
    const wax = relief ? relief.a : leaf.mul(0.42);
    leafGloss.assign(wax.mul(float(1).sub(own.a)).mul(float(1).sub(underside.mul(0.65))).add(W.wet.mul(0.4).mul(leaf)).min(1));
    leafThru.assign(vInfo.x.mul(float(1).sub(own.a.mul(0.6))));
    leafShade.assign(vInfo.y);
    if (opts.under) {
      const cell = floor(vBloom.xyz);
      const pick = hash(cell.x.add(64).toUint().mul(73856093).bitXor(cell.y.add(64).toUint().mul(19349663)).bitXor(cell.z.add(64).toUint().mul(83492791)));
      const inCell = length(fract(vBloom.xyz).sub(0.5));
      const bloom = step(0.86, pick).mul(smoothstep(0.5, 0.3, inCell)).mul(smoothstep(0.35, 0.6, vBloomUp)).mul(step(0, vBloom.w));
      const petal = pal.element(vBloom.w.mul(16).floor().clamp(0, 15).toInt());
      albedo.assign(mix(albedo, petal.mul(0.92), bloom));
    }
    // rain darkens bark a lot and leaves a little
    albedo.mulAssign(float(1).sub(W.wet.mul(mix(float(0.38), float(0.14), vInfo.x))));
    return vec4(albedo, tex.a);
  })();
  // the hand-over between levels: each keeps the pixels the other leaves, by the same dither
  if (!opts.under) {
    const dither = interleavedGradientNoise(screenCoordinate.xy);
    m.maskNode = level === 0 ? dither.lessThan(vInfo.z) : float(1).sub(dither).lessThan(vInfo.z);
  }
  m.outputNode = vec4(jungleHaze(output.rgb), output.a);
  return m;
}

/**
 * The far trees: three quads per tree, one for each ring of pictures (jungle-impostor.js): standing and
 * turned to the eye (the level ring), tilted back toward it (the ring from above), and lying over the crown
 * (the view from straight above). The eye's height above the tree picks the ring, dithered between the two
 * nearest; on its quad the two views either side of the eye's bearing are blended. Lit from the captured
 * normals by the same sun and sky as the meshes.
 * info: { colour, normal (textures), cols, rows, views, ringUp } and per instance iC = (first frame, half
 * width, y0, height), the frame being the one the pictures were taken in (jungle-impostor.js frameOf).
 */
export function impostorMaterial(info) {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  m.name = 'jungle-far';
  m.fog = false;
  m.alphaTest = 0.5;
  m.alphaToCoverage = true;
  const iC = attribute('iC', 'vec4');
  const corner = attribute('position', 'vec3'); // x, y -1..1 across and up the picture, z the ring (0 level, 1 up, 2 top)
  const band = uniform(new THREE.Vector4(30, 100, 4, 0)).onObjectUpdate(({ object }) => object.userData.band);
  const VIEWS = info.views, UP = info.ringUp;
  const vUV = varyingProperty('vec4', 'vFarUV'); // atlas uv of the two views
  const vMix = varyingProperty('vec4', 'vFarMix'); // blend between them, the eye's ring position, this quad's ring, fade
  const vYaw = varyingProperty('vec2', 'vFarYaw'); // cos, sin of the tree's yaw

  m.positionNode = Fn(() => {
    const yaw = iA.w, sx = iB.x, sy = iB.y;
    const W = iC.y.mul(sx), y0 = iC.z.mul(sy), hh = iC.w.mul(sy);
    const ring = corner.z;
    const toEye = U.eye.sub(iA.xyz);
    const flat = toEye.xz.length().max(1e-3);
    const fwd = vec2(toEye.x, toEye.z).div(flat);
    const right = vec3(fwd.y, 0, fwd.x.negate());
    // the eye's height above the crown, as a position among the rings: 0 level, 1 the ring above, 2 overhead
    const e = atan(toEye.y.sub(y0.add(hh.mul(0.6))), flat);
    const rp = clamp(select(e.lessThan(UP), e.max(0).div(UP), e.sub(UP).div(Math.PI / 2 - UP).add(1)), 0, 2);
    const c = cos(yaw), s = sin(yaw);
    // the level and raised rings: across the eye's line and up the picture, tilted back by the ring's height
    const el = ring.mul(UP), ce = cos(el), se = sin(el);
    const Hr = hh.mul(0.5).mul(ce).add(W.mul(se));
    const up = vec3(fwd.x.mul(se).negate(), ce, fwd.y.mul(se).negate());
    const side = iA.xyz.add(vec3(0, y0.add(hh.mul(0.5)), 0)).add(right.mul(corner.x.mul(W))).add(up.mul(corner.y.mul(Hr)));
    // the top: lying over the crown, turned with the tree (the picture was taken in the tree's own axes)
    const lx = corner.x.mul(W), lz = corner.y.mul(W).negate();
    const top = iA.xyz.add(vec3(lx.mul(c).add(lz.mul(s)), y0.add(hh.mul(0.78)), lz.mul(c).sub(lx.mul(s))));
    const wp = select(ring.greaterThan(1.5), top, side).toVar();
    // which views: the eye's bearing in the tree's own frame
    const bearing = atan(fwd.y, fwd.x).add(yaw);
    const f = fract(bearing.div(Math.PI * 2)).mul(VIEWS);
    const k0 = floor(f), k1 = k0.add(1).mod(VIEWS);
    const isTop = ring.greaterThan(1.5);
    const base = iC.x.add(ring.min(2).mul(VIEWS));
    const cell = (k) => {
      const idx = base.add(select(isTop, float(0), k));
      return vec2(idx.mod(info.cols), floor(idx.div(info.cols)));
    };
    const st = vec2(corner.x.mul(0.5).add(0.5), float(0.5).sub(corner.y.mul(0.5))); // the first row of a picture is its top
    const size = vec2(info.cols, info.rows);
    vUV.assign(vec4(cell(k0).add(st).div(size), cell(k1).add(st).div(size)));
    // fade in past the meshes' end; a quad whose ring is not near the eye's is not drawn at all
    const d = U.eye.sub(iA.xyz).length();
    const fade = smoothstep(band.y.sub(band.w), band.y, d).mul(select(abs(rp.sub(ring)).lessThan(1), float(1), float(0)));
    vMix.assign(vec4(select(isTop, float(0), f.sub(k0)), rp, ring, fade));
    vYaw.assign(vec2(c, s));
    wp.assign(select(fade.lessThanEqual(0.002), vec3(0, -1e5, 0), wp));
    return wp;
  })();

  const colTex = info.colour, nrmTex = info.normal;
  m.colorNode = Fn(() => {
    const col = mix(texture(colTex, vUV.xy), texture(colTex, vUV.zw), vMix.x);
    const nn = mix(texture(nrmTex, vUV.xy), texture(nrmTex, vUV.zw), vMix.x);
    const a = col.a;
    const albedo = col.rgb.div(a.max(1e-3)).toVar();
    // the captured normal is in the tree's frame: turn it with the tree
    const nl = nn.xyz.mul(2).sub(1);
    const N = normalize(vec3(nl.x.mul(vYaw.x).add(nl.z.mul(vYaw.y)), nl.y, nl.z.mul(vYaw.x).sub(nl.x.mul(vYaw.y))));
    const thru = clamp(nn.a, 0, 1);
    const L = uniforms.sunDir;
    const V = normalize(cameraPosition.sub(positionWorld));
    const ndl = dot(N, L);
    const wrap = clamp(ndl.add(thru.mul(0.5)).div(thru.mul(0.5).add(1)), 0, 1);
    const sun = uniforms.sunLight.mul(1 / Math.PI);
    const hemi = mix(uniforms.airGroundFill, uniforms.airSkyFill, N.y.mul(0.5).add(0.5));
    // light through the leaves, from the sun and the sky, as the meshes have it (leaf-light.js)
    const back = clamp(dot(V, L).negate(), 0, 1), behind = clamp(ndl.negate(), 0, 1);
    const glow = behind.mul(0.55).add(pow(back, 4).mul(0.75)).add(0.05).mul(thru).mul(Math.PI);
    const far = mix(uniforms.airGroundFill, uniforms.airSkyFill, N.y.mul(-0.5).add(0.5)).mul(thru).mul(1.4);
    albedo.mulAssign(float(1).sub(W.wet.mul(0.14)));
    const rgb = albedo.mul(sun.mul(wrap.add(glow.mul(TRANS))).add(hemi).add(far.mul(TRANS)));
    return vec4(rgb, a);
  })();
  // which ring this pixel shows (dithered between the two nearest the eye), and the hand-over from the meshes
  // (the same dither as theirs, so the two together cover every pixel once)
  const dither = interleavedGradientNoise(screenCoordinate.xy);
  const pick = interleavedGradientNoise(screenCoordinate.xy.add(vec2(41, 23)));
  const rp = vMix.y, chosen = floor(rp).add(select(pick.lessThan(fract(rp)), float(1), float(0)));
  m.maskNode = abs(chosen.sub(vMix.z)).lessThan(0.5).and(dither.lessThan(vMix.w));
  m.outputNode = vec4(jungleHaze(output.rgb), output.a);
  void int; void max;
  return m;
}

/** What the pictures of a tree are taken with: its albedo (with its own shade) and alpha, or its normal and thru. */
export function captureMaterial(atlas, mode) {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  m.name = `jungle-capture-${mode}`;
  m.fog = false;
  m.alphaTest = 0.5;
  m.toneMapped = false;
  const tex = texture(atlas, uv());
  const vN = varyingProperty('vec3', 'vCapN');
  m.positionNode = Fn(() => { vN.assign(attribute('normal', 'vec3')); vLeaf.assign(aLeaf); return attribute('position', 'vec3'); })();
  if (mode === 'albedo') {
    m.colorNode = Fn(() => {
      const albedo = tex.rgb.mul(aCol.rgb).toVar();
      albedo.assign(mix(albedo, vec3(luminance(albedo)), aCol.w));
      // each leaf's own shade and age, as the meshes have them
      return vec4(leafColour(albedo, vLeaf).rgb, tex.a);
    })();
  } else {
    m.colorNode = vec4(normalize(vN).mul(0.5).add(0.5), tex.a);
    // thru goes out in the alpha of the second target (see jungle-impostor.js): drawn as a separate pass
    m.outputNode = vec4(normalize(vN).mul(0.5).add(0.5), attribute('aWind', 'vec4').z);
  }
  return m;
}
