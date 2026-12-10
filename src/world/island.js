// What you see when you surface: a low island with a white beach sloping into the lagoon, a dense wall of
// sea lettuce, screw pines and broadleaf canopy with coconut palms leaning out over the sand, water villas on
// stilts along a jetty, a dhoni riding at anchor and terns overhead. Far islets on the horizon, cheaper.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, color, attribute, fract, positionWorld, positionLocal, cameraPosition, mix, smoothstep, texture,
  abs, length, sin, cos, select, uniformArray, max, dot, step, screenCoordinate, normalWorldGeometry, normalize,
} from 'three/tsl';
import { rng, smooth } from '../core/noise.js';
import { uniforms } from '../render/optics.js';
import { W } from './weather-uniforms.js';
import { detailTexture, detailSlopeTexture, toViewNormal } from '../render/surface-detail.js';
import { ISLAND, HOME } from './layout.js';
import { ISLANDS } from './archipelago.js';
import { waveHeightNode } from './waves.js';
import { beachWidth, groundHeight, placeAt, reefFloor, spoke, openAt, trailAt, seaCliff } from './isle-shape.js';
import { createForest } from './jungle.js';
import { jungleUniforms } from './jungle-material.js';
import { LAND_SHADOW } from './jungle-shadow.js';
import { TIER } from '../core/config.js';
import { createUndergrowth } from './undergrowth.js';
import { setTreeSource, setCliffSource } from './ground-plan.js';
import { LAND_REAL, nightEye } from './ground-material.js';
import { PlantBuilder, plantMaterial, lin } from './foliage.js';
import { createResort } from './jetty.js';
import { createDhoni } from './dhoni.js';
import { rockLook, createCliffRocks } from './cliffs.js';
import { createCliffFace } from './cliff-face.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/**
 * The ground as rings that follow the coast: fine across the beach and the waterline, a stride or so apart
 * inland, where you walk on it, and coarse down the slope into the channel. aBeach = (metres inland from
 * the waterline, beach width there); aOpen = how open the ground is (paths and glades, see biomeAt).
 */
function islandGround(isle, { shadow = null }) {
  const home = isle.kind === 'home';
  const floor = home ? reefFloor : null;
  const span = isle.r * 2 * Math.PI;
  const segments = Math.min(1024, Math.max(160, Math.round(span / (home ? 1.0 : 1.5) / 32) * 32));
  const under = home
    ? [-22, -20, -18.2, -16.5, -14.8, -13.2, -11.6, -10, -8.4, -6.6, -5.1, -3.9, -2.9, -2.1, -1.45, -0.9, -0.42]
    : [-205, -170, -140, -116, -96, -80, -66, -54, -44, -35, -28, -22, -17.5, -14, -11, -8.6, -6.6, -5.1, -3.9, -2.9, -2.1, -1.45, -0.9, -0.42];
  const beach = [0, 0.035, 0.075, 0.12, 0.17, 0.23, 0.3, 0.38, 0.47, 0.56, 0.66, 0.76, 0.86, 0.94, 1];
  // (on a high island closer, and further in: the sea cliffs rise within the first dozen metres behind the sand)
  const inland = isle.high ? [0.5, 1.1, 1.7, 2.4, 3.1, 3.9, 4.7, 5.6, 6.6, 7.7, 8.9, 10.2, 11.6, 13.2] : [0.9, 2, 3.4, 5.2, 7.6];
  // the same number of rings on every spoke, so where the coast runs further out they are a little wider apart
  const deepest = isle.r * (1 + (isle.ragged ?? 0.42) * 0.9);
  const core = Math.max(4, Math.ceil(deepest / (isle.high ? 3.6 : 2)));
  // on a high island the rings are closest together behind the shore, where the sea cliffs are
  const inward = isle.high ? (t) => 0.4 * t + 0.6 * t * t : (t) => t;
  const rings = under.length + beach.length + inland.length + core;
  const position = new Float32Array(segments * rings * 3);
  const info = new Float32Array(segments * rings * 2);
  const open = new Float32Array(segments * rings * 2);
  let k = 0;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const line = spoke(a, isle);
    const { edge, w } = line;
    const ss = [...under, ...beach.map((f) => f * w), ...inland.map((x) => w + x)];
    const last = Math.max(0, edge - w - inland[inland.length - 1]);
    const ds = ss.map((v) => edge - v);
    for (let c = 1; c <= core; c++) ds.push(last * (1 - inward(c / core)));
    const k0 = k;
    for (const d of ds) {
      const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
      position[k * 3] = x;
      position[k * 3 + 1] = line.height(d, floor ? floor(x, z) : null);
      position[k * 3 + 2] = z;
      info[k * 2] = edge - d;
      info[k * 2 + 1] = w;
      const trail = edge - d > w ? trailAt(x, z, isle) : 0;
      open[k * 2] = edge - d > w ? openAt(x, z, isle, trail) : 1;
      open[k * 2 + 1] = trail;
      k++;
    }
    // Where a sea cliff's own rock stands over the face (cliff-face.js), the ground's face is let down out of its
    // way: lowered, it lies further back, and nowhere pokes out through the rock in front of it.
    const cliff = isle.high ? Math.min(1, Math.max(0, (seaCliff(a, isle) - 0.1) / 0.2)) : 0;
    if (cliff > 0) {
      const last = under.length + beach.length + inland.length - 1;
      const y = (r) => position[(k0 + r) * 3 + 1];
      const lower = [];
      for (let r = under.length + beach.length; r < last; r++) {
        const up = (y(r) - y(r - 1)) / Math.max(0.05, ds[r - 1] - ds[r]), on = (y(r + 1) - y(r)) / Math.max(0.05, ds[r] - ds[r + 1]);
        if (up > 0.9 && on > 0.9) lower.push(r);
      }
      for (const r of lower) position[(k0 + r) * 3 + 1] -= 3 * cliff;
    }
  }
  const index = new Uint32Array(segments * (rings - 1) * 6);
  let t = 0;
  // Below about twenty metres the open sea floor's own mesh takes over (seafloor.js): it follows the walls and
  // the deeps far more closely than rings this far apart can. Those quads are left empty here (collapsed to a
  // point, so every spoke keeps its place in the list and the sectors below can still be cut from it).
  const deep = (k) => position[k * 3 + 1] < -24;
  for (let i = 0; i < segments; i++) {
    const i2 = (i + 1) % segments;
    for (let j = 0; j < rings - 1; j++) {
      const a = i * rings + j, b = i2 * rings + j;
      if (!home && deep(a) && deep(a + 1) && deep(b) && deep(b + 1)) index.fill(a, t, t + 6);
      else index.set([a, a + 1, b, b, a + 1, b + 1], t);
      t += 6;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('aBeach', new THREE.BufferAttribute(info, 2));
  g.setAttribute('aOpen', new THREE.BufferAttribute(open, 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  // Cut into sectors like a cake, each its own mesh over the same vertices, so the renderer can leave out the
  // parts of an island that are behind you or off to the side. And each has a coarse set of triangles for when
  // the island is far off: every fourth spoke and second ring, and none of the sea bed that the water hides.
  const material = shadow ? groundMaterial(shadow, home) : (isletGround ??= groundMaterial(null));
  const SECTORS = isle.high ? 16 : 8, per = segments / SECTORS;
  const shallow = Math.max(0, under.findIndex((d) => d >= -3.9));
  const ringsFar = [];
  for (let j = shallow; j < rings - 1; j += 2) ringsFar.push(j);
  ringsFar.push(rings - 1);
  const meshes = [];
  const piece = (indices) => {
    const pg = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'aBeach', 'aOpen']) pg.setAttribute(name, g.getAttribute(name));
    pg.setIndex(new THREE.BufferAttribute(indices, 1));
    return pg;
  };
  // the far island: one mesh, one draw
  {
    const far = new Uint32Array((segments / 4) * (ringsFar.length - 1) * 6);
    let f = 0;
    for (let i = 0; i < segments; i += 4) {
      const i2 = (i + 4) % segments;
      for (let n = 0; n < ringsFar.length - 1; n++) {
        const a = i * rings + ringsFar[n], a1 = i * rings + ringsFar[n + 1], b = i2 * rings + ringsFar[n], b1 = i2 * rings + ringsFar[n + 1];
        far.set([a, a1, b, b, a1, b1], f);
        f += 6;
      }
    }
    const coarse = piece(far);
    coarse.boundingSphere = g.boundingSphere;
    const mesh = new THREE.Mesh(coarse, material);
    mesh.name = 'island-ground';
    mesh.matrixAutoUpdate = false;
    mesh.userData.far = true;
    meshes.push(mesh);
  }
  for (let q = 0; q < SECTORS; q++) {
    const full = piece(index.subarray(q * per * (rings - 1) * 6, (q + 1) * per * (rings - 1) * 6));
    // the sector's own bounds, from its own vertices
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (let i = q * per; i <= (q + 1) * per; i++) for (let j = 0; j < rings; j++) {
      const o = ((i % segments) * rings + j) * 3;
      box.expandByPoint(v.set(position[o], position[o + 1], position[o + 2]));
    }
    full.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(full, material);
    mesh.name = 'island-ground';
    mesh.matrixAutoUpdate = false;
    meshes.push(mesh);
  }
  return meshes;
}

let isletGround = null;
/** The real land shadows' box, for the ground to hand its painted shade over to them (see jungle-shadow.js). */
// (shared with what lies on the ground: ground-material.js)
function groundMaterial(shadow, home = false) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 });
  const wp = positionWorld;
  const beach = attribute('aBeach', 'vec2');
  const detail = detailTexture();
  // the swash rides the same waves as the sea surface, damped with distance from the eye just as it is
  const calm = float(1).sub(smoothstep(60, 220, length(wp.xz.sub(cameraPosition.xz))));
  const edge = wp.y.sub(waveHeightNode(wp.xz, uniforms.time).mul(calm));
  m.colorNode = Fn(() => {
    const grain = texture(detail, wp.xz.mul(0.35)).a;
    const fine = texture(detail, wp.xz.mul(1.3)).a;
    const patch = texture(detail, wp.xz.mul(0.05)).b;
    const s = beach.x, w = beach.y;
    const rocky = float(0).toVar();
    // dry sand: pale coral sand, warmer in drifts, flecked with shell grit and darker grains
    const grit = texture(detail, wp.xz.mul(5.3)).a;
    const dry = mix(color('#dccfb2'), color('#efe6d0'), smoothstep(0.3, 0.75, patch)).mul(grain.mul(0.1).add(fine.mul(0.08)).add(0.87)).toVar();
    dry.assign(mix(dry, color('#b9a98a'), smoothstep(0.66, 0.84, grit).mul(0.42)));
    dry.assign(mix(dry, color('#fffdf6'), smoothstep(0.2, 0.08, grit).mul(0.45)));
    // the wet band the swash keeps dark, with a ragged top
    const wetTop = float(0.27).add(texture(detail, wp.xz.mul(0.09)).b.sub(0.5).mul(0.24));
    const wet = mix(color('#c3b28b'), color('#d2c3a0'), patch);
    const c = mix(wet, dry, smoothstep(wetTop.sub(0.12), wetTop.add(0.03), wp.y)).toVar();
    // the high-tide wrack line: a broken band of dry weed, twigs and shell grit
    const wrackY = float(0.68).add(texture(detail, wp.xz.mul(0.04).add(0.3)).b.sub(0.5).mul(0.4));
    const wrack = smoothstep(0.14, 0.0, abs(wp.y.sub(wrackY))).mul(smoothstep(0.42, 0.66, texture(detail, wp.xz.mul(0.11)).b));
    c.assign(mix(c, color('#b3a387'), wrack.mul(0.35)));
    // leaf litter and husks toward the vegetation, dark soil under it
    const toVeg = s.sub(w);
    const spots = smoothstep(0.58, 0.76, texture(detail, wp.xz.mul(0.7)).b).mul(smoothstep(-5, -0.5, toVeg));
    c.assign(mix(c, color('#86704e'), spots.mul(0.55)));
    // Under the trees: dark soil showing through a mat of fallen leaves, greener where the canopy opens,
    // mossy on the hills, and worn pale along the footpaths.
    const openTrail = attribute('aOpen', 'vec2');
    const open = openTrail.x;
    const litter = texture(detail, wp.xz.mul(0.55));
    // (dark humus: what lies on it, ground-litter.js, is lighter)
    const soil = mix(color('#2b2419'), color('#433727'), patch);
    const leaves = mix(mix(color('#6b5230'), color('#8a6c3a'), litter.a), color('#4f4a26'), smoothstep(0.45, 0.7, litter.b));
    const floor = mix(soil, leaves, smoothstep(0.42, 0.62, texture(detail, wp.xz.mul(1.9)).a.mul(0.6).add(litter.b.mul(0.55)))).toVar();
    // the mat itself, close to: two layers of leaf-sized cells drawn out along different ways, each leaf its own
    // shade, dark in the gaps where they overlap and soil shows (the loose leaves of ground-litter.js lie on it)
    const lc = vec2(wp.x.mul(0.8).add(wp.z.mul(0.6)), wp.z.mul(0.8).sub(wp.x.mul(0.6)));
    const leafA = texture(detail, lc.mul(vec2(2.3, 4.6)));
    const leafB = texture(detail, lc.mul(vec2(4.4, 2.2)).add(0.37));
    const gaps = smoothstep(0.42, 0.62, max(leafA.g, leafB.g).sub(litter.b.mul(0.25)));
    const shadeLeaf = mix(leafA.b, leafB.a, 0.5);
    const mat = mix(color('#3f3123'), color('#6a553b'), shadeLeaf).mul(mix(float(1), float(0.5), gaps));
    const close = smoothstep(float(30 * TIER.plantRange), float(8), length(wp.xz.sub(cameraPosition.xz)));
    floor.assign(mix(floor, mat, close.mul(0.65)));
    // crumbs of darker and paler earth, so bare soil is not one flat brown
    floor.assign(mix(floor, color('#2c2519'), smoothstep(0.62, 0.8, texture(detail, wp.xz.mul(4.1)).a).mul(0.4)));
    const ragged = texture(detail, wp.xz.mul(0.16)).b.sub(0.5);
    const moss = smoothstep(4, 11, wp.y.add(ragged.mul(6))).mul(smoothstep(0.42, 0.6, texture(detail, wp.xz.mul(0.07).add(0.4)).b));
    floor.assign(mix(floor, mix(color('#3f5a24'), color('#587630'), fine), moss.mul(0.7)));
    // glades and the verges of paths are grass; the middle of a path is trodden earth and sand
    // (in patches where the light gets in: elsewhere along a path through the wood the litter carries on)
    const grassy = smoothstep(0.25, 0.7, open.add(ragged.mul(0.5))).mul(mix(smoothstep(0.38, 0.62, texture(detail, wp.xz.mul(0.09).add(0.73)).b), float(1), smoothstep(0.6, 0.9, open)));
    floor.assign(mix(floor, mix(color('#3f5a20'), color('#5f7a2e'), grain), grassy.mul(0.85)));
    const trod = smoothstep(0.78, 0.97, openTrail.y.add(ragged.mul(0.16))).mul(smoothstep(0.2, 0.45, texture(detail, wp.xz.mul(0.33)).a.add(0.2)));
    // (packed earth, not sand: the leaves are only worn off it)
    floor.assign(mix(floor, mix(color('#4d3d2b'), color('#6b5840'), fine), trod.mul(0.65)));
    // Far off, the undergrowth is not drawn plant by plant (undergrowth.js plants round the eye): the floor
    // takes its colour, so a distant forest shows a green understory between its trunks, not bare soil.
    const farFloor = smoothstep(float(50 * TIER.plantRange), float(95 * TIER.plantRange), length(wp.xz.sub(cameraPosition.xz)));
    floor.assign(mix(floor, mix(color('#1f3a14'), color('#35561f'), litter.a), farFloor.mul(0.9).mul(float(1).sub(trod.mul(0.8)))));
    // high ground is open: wind-cropped grass and fern, not leaf litter
    floor.assign(mix(floor, mix(color('#4f6b28'), color('#7d8f3c'), grain), smoothstep(28, 70, wp.y.add(ragged.mul(30))).mul(0.85)));
    floor.mulAssign(fine.mul(0.3).add(0.82));
    c.assign(mix(c, floor, smoothstep(-0.8, 1.4, toVeg.add(texture(detail, wp.xz.mul(0.21)).b.sub(0.5).mul(2.6)))));
    // Rock wherever the ground is too steep to hold soil: sea cliffs, crags and the risers between benches
    // (cliffs.js: bedded, jointed, stained, green on its ledges). Under a sea cliff the narrow shore is a
    // wave-cut platform of the same rock, with sand lying in its hollows.
    const n0 = normalWorldGeometry;
    const steep = float(1).sub(n0.y);
    const platform = smoothstep(6.5, 4.2, w).mul(smoothstep(-9, -3, s)).mul(smoothstep(w.add(0.5), w.sub(0.5), s)).mul(smoothstep(0.38, 0.55, patch));
    rocky.assign(max(smoothstep(0.27, 0.4, steep.add(patch.sub(0.5).mul(0.1))).mul(smoothstep(0.3, 1.2, wp.y)), platform.mul(0.9)));
    c.assign(mix(c, rockLook(wp, n0), rocky));
    // Shade: what the trees cast on the sand (painted once, see shadowMap), and under the canopy a general
    // gloom broken by flecks of sun that drift as the leaves move.
    const fleck = smoothstep(0.56, 0.72, texture(detail, wp.xz.mul(0.19).add(vec2(uniforms.time.mul(0.003), uniforms.time.mul(-0.002)))).b);
    const gloom = smoothstep(1, 9, toVeg).mul(float(1).sub(rocky.mul(0.85))).mul(float(1).sub(grassy.mul(0.8))).mul(float(1).sub(fleck.mul(0.85))).mul(0.62);
    const cast = shadow ? texture(shadow.texture, wp.xz.sub(vec2(shadow.min[0], shadow.min[1])).div(shadow.size)).r : float(0);
    // where the sun's real shadows reach (TIER.landShadow, jungle-shadow.js) they do the casting, and the gloom
    // is kept only for the sky the canopy hides
    const real = LAND_REAL.on.mul(float(1).sub(smoothstep(LAND_REAL.box.mul(0.75), LAND_REAL.box.mul(0.97), length(wp.xz.sub(LAND_REAL.centre)))));
    // (the painted shade is a plan of the canopy: it says nothing true about a cliff face, so rock keeps none of it)
    c.assign(c.mul(mix(vec3(1), vec3(0.4, 0.45, 0.55), max(cast.mul(float(1).sub(rocky)).mul(float(1).sub(real)), gloom.mul(float(1).sub(real.mul(0.8)))))));
    // under water it settles to the colour of the reef flat's sand
    c.assign(mix(c, color('#d8cfb2'), smoothstep(-0.12, -0.9, wp.y)));
    // out on the reef flat: weed beds and low coral heads as dark mottled patches, rubble between them
    const bed = smoothstep(0.52, 0.66, texture(detail, wp.xz.mul(0.031).add(0.27)).b.add(texture(detail, wp.xz.mul(0.11)).b.mul(0.35)).sub(0.12));
    const heads = smoothstep(0.5, 0.75, texture(detail, wp.xz.mul(0.6)).g);
    const reefy = mix(mix(color('#6f7552'), color('#8a7a52'), heads), color('#5c6d4c'), smoothstep(0.4, 0.7, texture(detail, wp.xz.mul(0.23)).a));
    if (!home) c.assign(mix(c, reefy.mul(fine.mul(0.5).add(0.7)), bed.mul(smoothstep(-0.9, -1.5, wp.y)).mul(0.85)));
    // rain darkens everything above the waterline; it dries out again afterwards
    c.assign(c.mul(mix(float(1), float(0.62), W.wet.mul(smoothstep(-0.05, 0.25, wp.y)))));
    // foam lace riding the edge of each wave
    const lace = smoothstep(0.38, 0.64, texture(detail, wp.xz.mul(0.85).add(vec2(uniforms.time.mul(0.011), 0))).b);
    const foam = smoothstep(-0.06, -0.01, edge).mul(smoothstep(0.075, 0.012, edge)).mul(lace.mul(0.65).add(0.35));
    c.assign(mix(c, vec3(1.0, 1.0, 0.97), foam.mul(0.9)));
    return c;
  })();
  // (above the water only: the sea has its own night)
  m.emissiveNode = nightEye(m.colorNode).mul(smoothstep(-0.3, 0.1, positionWorld.y));
  m.roughnessNode = mix(mix(float(0.4), float(0.96), smoothstep(0.08, 0.32, edge)), float(0.32), W.wet.mul(0.75));
  // Relief the light can catch: wind ripples in patches on the dry sand, lumps and crumbs in the earth under
  // the trees, knobs and cracks on rock. None of it is geometry; it costs a few texture reads.
  m.normalNode = Fn(() => {
    const n0 = normalWorldGeometry;
    const slopes = detailSlopeTexture();
    const inland = smoothstep(-0.8, 1.4, beach.x.sub(beach.y));
    const steep = smoothstep(0.27, 0.4, float(1).sub(n0.y)).mul(smoothstep(0.3, 1.2, wp.y));
    const patch = texture(detail, wp.xz.mul(0.05)).b;
    const platform = smoothstep(6.5, 4.2, beach.y).mul(smoothstep(-9, -3, beach.x)).mul(smoothstep(beach.y.add(0.5), beach.y.sub(0.5), beach.x)).mul(smoothstep(0.38, 0.55, patch));
    const rockN = max(steep, platform.mul(0.9));
    const dryness = smoothstep(0.25, 0.6, wp.y);
    // ripples a hand's width apart, wandering, only where the wind has had the sand to itself
    const wander = texture(detail, wp.xz.mul(0.11)).b.mul(11);
    const phase = wp.x.mul(0.55).add(wp.z.mul(0.83)).mul(46).add(wander);
    const rippled = smoothstep(0.4, 0.62, texture(detail, wp.xz.mul(0.037).add(0.4)).b).mul(dryness).mul(float(1).sub(inland));
    const ripple = cos(phase).mul(0.3).mul(rippled);
    const a = texture(slopes, wp.xz.mul(0.9)).rg.mul(2).sub(1), b = texture(slopes, wp.xz.mul(4.7)).rg.mul(2).sub(1);
    const lumps = mix(float(0.16), float(0.34), inland).mul(float(1).sub(steep));
    const tilt = a.mul(lumps).add(b.mul(lumps.mul(0.7))).add(vec2(ripple.mul(0.55), ripple.mul(0.83)));
    const soft = normalize(n0.sub(vec3(tilt.x, 0, tilt.y)));
    const hard = rockLook(wp, n0, { normal: true });
    return toViewNormal(normalize(mix(soft, hard, rockN)));
  })();
  if (home) {
    // Out past the shallows the reef's own sea floor takes over (terrain.js): this mesh thins out to nothing
    // through a screen-door fade, so there is no line where one ends and the other begins.
    const noise = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189));
    m.opacityNode = step(noise, smoothstep(-20, -13.5, beach.x));
    m.alphaTest = 0.5;
  }
  return m;
}

/** Ground shade under the trees, from the casters forest.js lists, rasterised once into a small texture. */
function shadowMap(casters, isle, res = isle.r > 110 ? 1024 : 640) {
  const size = (isle.r * 1.5 + 12) * 2;
  const min = [isle.x - size / 2, isle.z - size / 2];
  const px = size / res;
  const light = new Float32Array(res * res).fill(1);
  const stamp = (x0, z0, x1, z1, reach, cov) => {
    const i0 = Math.max(0, Math.floor((Math.min(x0, x1) - reach - min[0]) / px)), i1 = Math.min(res - 1, Math.ceil((Math.max(x0, x1) + reach - min[0]) / px));
    const j0 = Math.max(0, Math.floor((Math.min(z0, z1) - reach - min[1]) / px)), j1 = Math.min(res - 1, Math.ceil((Math.max(z0, z1) + reach - min[1]) / px));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const v = cov(min[0] + (i + 0.5) * px, min[1] + (j + 0.5) * px);
      if (v > 0) light[j * res + i] *= 1 - v;
    }
  };
  for (const [x, z, R, k] of casters.discs) stamp(x, z, x, z, R, (u, w) => k * smooth(R, R * 0.5, Math.hypot(u - x, w - z)));
  for (const [x0, z0, x1, z1, half, k] of casters.lines) {
    const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1;
    stamp(x0, z0, x1, z1, half, (u, w) => {
      const t = Math.min(1, Math.max(0, ((u - x0) * dx + (w - z0) * dz) / L2));
      return k * smooth(half, half * 0.35, Math.hypot(u - x0 - dx * t, w - z0 - dz * t));
    });
  }
  const data = new Uint8Array(res * res);
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    let sum = 0, n = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= res || jj >= res) continue;
      sum += light[jj * res + ii]; n++;
    }
    data[j * res + i] = Math.round((1 - sum / n) * 255);
  }
  const t = new THREE.DataTexture(data, res, res, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return { texture: t, min, size };
}

/** Bleached driftwood and fallen coconuts along the top of the beach, as one mesh. */
function beachLitter(isle, toward) {
  const r = rng(808);
  const B = new PlantBuilder();
  const wood = [lin('#b9ae9c'), lin('#a29684'), lin('#8d806c')];
  for (let i = 0; i < 16; i++) {
    let a = r() * Math.PI * 2;
    if (Math.cos(a) * toward.x + Math.sin(a) * toward.y < -0.2 && r() < 0.7) a += Math.PI;
    const w = beachWidth(a, isle);
    const at = placeAt(a, w * r.range(0.42, 0.85), isle);
    const len = r.range(1.2, 3.8), rad = r.range(0.05, 0.13), yaw = r() * Math.PI;
    const dir = V(Math.cos(yaw), 0, Math.sin(yaw));
    const pts = [];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4 - 0.5;
      const p = V(at.x, 0, at.z).addScaledVector(dir, t * len).add(V(0, 0, Math.sin(t * 3 + i) * 0.12));
      p.y = groundHeight(Math.atan2(p.z - isle.z, p.x - isle.x), Math.hypot(p.x - isle.x, p.z - isle.z), isle) + rad * 0.55;
      pts.push(p);
    }
    B.tube(pts, (t) => rad * (1.15 - 0.5 * t), 5, r.pick(wood), () => [0, 0.85]);
    if (r() < 0.5) {
      const from = pts[2], branch = from.clone().add(V(Math.cos(yaw + 0.9) * len * 0.3, 0.05, Math.sin(yaw + 0.9) * len * 0.3));
      B.tube([from, from.clone().lerp(branch, 0.5).add(V(0, 0.08, 0)), branch], () => rad * 0.45, 4, r.pick(wood), () => [0, 0.85]);
    }
  }
  const husks = [lin('#6b4a2c'), lin('#8a6a3c'), lin('#5d6a2a')];
  for (let i = 0; i < 40; i++) {
    const a = r() * Math.PI * 2;
    if (Math.cos(a) * toward.x + Math.sin(a) * toward.y < -0.3) continue;
    const at = placeAt(a, beachWidth(a, isle) * r.range(0.6, 1.05), isle);
    const s = r.range(0.1, 0.15);
    B.lump(V(at.x, at.y + s * 0.6, at.z), V(s, s * 0.9, s * 1.1), r.pick(husks), 0.8, { detail: 0, aoBottom: 0.5 });
  }
  const mesh = new THREE.Mesh(B.build(), plantMaterial());
  mesh.name = 'beach-litter';
  return mesh;
}

/** Height of the jetty or a villa deck under a point, or -Infinity where there is none. */
function deckAt(decks, x, z) {
  let y = -Infinity;
  for (const p of decks.pads) {
    const dx = x - p.x, dz = z - p.z;
    if (Math.abs(dx * p.ux + dz * p.uz) < p.hu && Math.abs(dx * p.uz - dz * p.ux) < p.hv) y = Math.max(y, p.y);
  }
  if (y > -Infinity) return y;
  const q = decks.path;
  for (let i = 0; i < q.length - 2; i += 2) {
    const ax = q[i], az = q[i + 1], bx = q[i + 2] - ax, bz = q[i + 3] - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz)));
    const dx = x - ax - bx * t, dz = z - az - bz * t;
    if (dx * dx + dz * dz < decks.half * decks.half) return decks.y;
  }
  return y;
}

/**
 * White terns wheeling over the lagoon and the island. One mesh for the whole flock: each vertex knows its
 * bird, and the vertex shader flaps the wings and puts the bird where update() says it is.
 */
function terns(count = 7) {
  const r = rng(77);
  const position = [], normal = [], bird = [], wing = [], index = [];
  const body = new THREE.SphereGeometry(1, 10, 8);
  body.scale(0.2, 0.05, 0.055);
  const wingPts = [0.12, 0, 0, -0.1, 0, 0, 0.04, 0, 0.3, -0.07, 0, 0.3, -0.12, 0, 0.62];
  for (let b = 0; b < count; b++) {
    let base = position.length / 3;
    const bp = body.attributes.position, bn = body.attributes.normal;
    for (let i = 0; i < bp.count; i++) {
      position.push(bp.getX(i), bp.getY(i), bp.getZ(i));
      normal.push(bn.getX(i), bn.getY(i), bn.getZ(i));
      bird.push(b); wing.push(0);
    }
    for (const i of body.index.array) index.push(base + i);
    for (const side of [1, -1]) {
      base = position.length / 3;
      for (let i = 0; i < 5; i++) {
        position.push(wingPts[i * 3], 0, wingPts[i * 3 + 2] * side);
        normal.push(0, 1, 0);
        bird.push(b); wing.push(1);
      }
      const tris = [0, 2, 1, 1, 2, 3, 2, 4, 3];
      for (let k = 0; k < tris.length; k += 3) {
        if (side > 0) index.push(base + tris[k], base + tris[k + 1], base + tris[k + 2]);
        else index.push(base + tris[k], base + tris[k + 2], base + tris[k + 1]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aBird', new THREE.Float32BufferAttribute(bird, 1));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  g.setIndex(index);

  const poses = Array.from({ length: count }, () => new THREE.Vector4()); // x, y, z, heading
  const moves = Array.from({ length: count }, () => new THREE.Vector4()); // bank, wing lift
  const poseNode = uniformArray(poses, 'vec4'), moveNode = uniformArray(moves, 'vec4');
  const white = new THREE.MeshStandardNodeMaterial({ color: '#f4f6f8', roughness: 0.7, side: THREE.DoubleSide });
  white.emissiveNode = color('#8fa4bc').mul(W.dome.mul(0.35));
  white.positionNode = Fn(() => {
    const id = attribute('aBird', 'float').toInt();
    const pose = poseNode.element(id), move = moveNode.element(id);
    const p = positionLocal;
    // a wing turns about the body's long axis
    const lift = move.y;
    const flapped = select(attribute('aWing', 'float').greaterThan(0.5), vec3(p.x, p.z.abs().mul(sin(lift)), p.z.mul(cos(lift))), p);
    // bank about the long axis, then turn to the heading (Euler order YXZ, as Object3D would)
    const cb = cos(move.x), sb = sin(move.x);
    const q = vec3(flapped.x, flapped.y.mul(cb).sub(flapped.z.mul(sb)), flapped.y.mul(sb).add(flapped.z.mul(cb)));
    const ch = cos(pose.w), sh = sin(pose.w);
    return vec3(q.x.mul(ch).add(q.z.mul(sh)), q.y, q.z.mul(ch).sub(q.x.mul(sh))).add(pose.xyz);
  })();
  const flock = new THREE.Mesh(g, white);
  flock.name = 'terns';
  flock.frustumCulled = false; // the birds are placed in the shader
  const birds = Array.from({ length: count }, (_, i) => ({
    centre: i < 3 ? V(r.range(-14, 10), 0, r.range(-26, 4)) : V(ISLAND.x + r.range(-40, 10), 0, ISLAND.z + r.range(10, 55)),
    radius: r.range(7, 20), height: r.range(7, 17), speed: r.range(3.5, 6) * r.sign(), phase: r() * 6,
  }));
  return {
    group: flock,
    update(time) {
      birds.forEach((b, i) => {
        const a = b.phase + (time * b.speed) / b.radius;
        poses[i].set(b.centre.x + Math.cos(a) * b.radius, b.height + Math.sin(a * 2.3) * 1.2, b.centre.z + Math.sin(a) * b.radius, -a - (b.speed > 0 ? Math.PI / 2 : -Math.PI / 2));
        const beat = Math.sin(time * 7 + b.phase * 3);
        const gliding = Math.sin(time * 0.6 + b.phase) > 0.2;
        moves[i].set(-0.25 * Math.sign(b.speed), gliding ? 0.14 : beat * 0.65, 0, 0);
      });
    },
  };
}

export function createIsland() {
  const group = new THREE.Group();
  group.name = 'island';
  // the ground is also the sea floor round each island, so it stays when you go under; the rest does not
  const ground = new THREE.Group();
  ground.name = 'island-grounds';
  const above = new THREE.Group();
  above.name = 'island-above';
  group.add(ground, above);

  let decks = null, resort = null;
  // the loose rock of the high islands (cliffs.js), built with each one's ground
  const rocks = new THREE.Group();
  rocks.name = 'island-rocks';
  group.add(rocks);
  const rockSets = [];
  // and the rock of their sea cliffs (cliff-face.js), built a piece at a time as you come near
  const faceSets = [];
  const forest = createForest(ISLANDS, { home: HOME });
  // what lies under each tree depends on the tree (ground-plan.js)
  setTreeSource((x, z, r, out) => forest.trunksNear(x, z, r, out));
  // and on the sea cliffs, on their ledges and over their brink
  setCliffSource((x0, z0, x1, z1, ledges, vines) => { for (const face of faceSets) face.plantsIn(x0, z0, x1, z1, ledges, vines); });
  const undergrowth = createUndergrowth(ISLANDS);
  above.add(forest.group, undergrowth.group);
  const pending = [];
  for (const isle of ISLANDS) {
    const home = isle.kind === 'home';
    const toward = new THREE.Vector2(HOME.x - isle.x, HOME.z - isle.z).normalize();
    // The home island's ground is built before the first picture. The others wait: you start under water at
    // the reef, where none of them can be seen, and each is built in the frames that follow (or at once, if
    // you are somehow already near it): see update().
    const build = () => {
      const casters = forest.casters(isle);
      const shadow = casters ? shadowMap(casters, isle) : null;
      for (const land of islandGround(isle, { shadow })) {
        land.userData.isle = isle;
        land.castShadow = land.receiveShadow = false;
        land.updateMatrix();
        ground.add(land);
      }
      if (isle.high) {
        const set = createCliffRocks(isle);
        rocks.add(set.group);
        rockSets.push(set);
        const face = createCliffFace(isle);
        above.add(face.group);
        faceSets.push(face);
      }
    };
    if (home) build(); else pending.push({ isle, build });
    if (home) {
      resort = createResort();
      decks = resort.decks;
      above.add(beachLitter(isle, toward), resort.group);
    }
  }

  const boat = createDhoni();
  const birds = terns();
  // the ground, the litter and the villas stand still (the forest and the undergrowth look after their own)
  for (const o of [ground, ...above.children.filter((c) => c !== forest.group && c !== undergrowth.group)]) {
    o.traverse((c) => { c.castShadow = false; c.receiveShadow = false; c.updateMatrix(); c.matrixAutoUpdate = false; });
  }
  // with real sun shadows on land the ground takes them and casts its own (cliffs, ridges) while you are above water
  const landShadows = TIER.landShadow > 0, landBox = LAND_SHADOW.box;
  // the jetty and the villas shade the shallows under them (the sea floor takes the shadow, and you see it
  // through the water); the cliffs' loose rock sets its own (cliffs.js)
  if (landShadows) resort.group.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } });
  // the forest's own haze is daylight among the trees: at night it goes as dark as the rest
  const forestHaze = jungleUniforms.hazeColor.value.clone();
  above.add(boat, birds.group);

  return {
    group,
    boat,
    forest,
    undergrowth,
    /** For tools: the loose rock of the high islands built so far (cliffs.js). */
    rocks: rockSets,
    /** For tools: the sea cliffs' faces of the high islands built so far (cliff-face.js). */
    faces: faceSets,
    /** The jetty's centre line: x, z, x, z ... from the beach outward. */
    get jetty() { return decks.path; },
    /** Height of a deck you could be standing on here (the jetty, a villa's veranda), or -Infinity. */
    deckAt: (x, z) => (Math.hypot(x - ISLAND.x, z - ISLAND.z) < ISLAND.r * 1.5 + 90 ? deckAt(decks, x, z) : -Infinity),
    /** Adds the huts on the jetty near a point to a list of things in your way. */
    wallsNear(x, z, radius, out) {
      for (const w of decks.walls) if (Math.hypot(w.x - x, w.z - z) < radius + w.r) out.push(w);
      for (const set of rockSets) set.near(x, z, radius, out);
      return out;
    },
    /** For tools (scripts/jungle.mjs): the real sun shadows on land, on or off. */
    landShadow(on) { LAND_SHADOW.box = on ? landBox : 0; },
    update(dt, time, camera) {
      const t = time;
      // from under the surface nothing above it can be seen (the surface is opaque from below)
      above.visible = camera.position.y > -1.6;
      // and from under it, an island's ground further off than the water lets you see is not drawn at all
      // the islands still to be built: the nearest first, one a frame; any you are close to, now
      if (pending.length) {
        const far = (p) => Math.hypot(camera.position.x - p.isle.x, camera.position.z - p.isle.z) - p.isle.reach;
        pending.sort((a, b) => far(b) - far(a));
        do pending.pop().build(); while (pending.length && far(pending[pending.length - 1]) < 500);
      }
      for (const land of ground.children) {
        const isle = land.userData.isle;
        const away = Math.hypot(camera.position.x - isle.x, camera.position.z - isle.z) - isle.reach;
        // far off, the one coarse mesh (never from under water: it leaves the sea bed out); near, the sectors
        const far = above.visible && away > (isle.groundFar ? 300 : 340);
        if (land.userData.far) isle.groundFar = far;
        land.visible = land.userData.far ? far : !far && (above.visible || away < 140);
      }
      if (landShadows) {
        for (const land of ground.children) land.castShadow = land.receiveShadow = LAND_SHADOW.on;
        LAND_REAL.on.value = LAND_SHADOW.on ? 1 : 0;
        LAND_REAL.centre.value.set(LAND_SHADOW.centre.x, LAND_SHADOW.centre.z);
      }
      for (const set of rockSets) set.update(camera);
      if (!above.visible) return;
      for (const face of faceSets) face.update(camera);
      jungleUniforms.hazeColor.value.copy(forestHaze).multiplyScalar(W.dome.value);
      resort.update(camera);
      boat.userData.lod(camera);
      forest.update(dt, time, camera);
      undergrowth.update(dt, time, camera);
      birds.update(t);
    },
  };
}
