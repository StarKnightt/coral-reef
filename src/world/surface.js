// The sea surface, one mesh for both sides.
//  From below: Snell's window onto the sky, and outside it a wavy mirror that reflects the reef.
//  From above: sky reflection by Fresnel over the refracted reef, sun glitter, turquoise lagoon, deep blue off
//  the drop; foam where the sea meets a beach and on the crests in wind, wakes, rain rings.
// Everything about the sea's state comes from the weather (weather-uniforms.js, waves.js). How much of it is
// drawn comes from the quality level: `water` (0 = blended over the frame, no copy of it; 1 = refraction;
// 2 = finer detail) and `foam` (0 none, 1 shore and whitecaps, 2 lace, wakes, rain rings and streaks).
//
// Detail fades with distance in proportion to its own scale, and what fades is handed to a broader sun glint
// (the slopes it carried become roughness), so the far sea has no repeating ripple pattern and no moire.
import * as THREE from 'three/webgpu';
import {
  Fn, If, float, vec2, vec3, vec4, texture, uniform, positionLocal, positionWorld, cameraPosition, screenUV,
  viewportSharedTexture, viewportDepthTexture, perspectiveDepthToViewZ, positionView, cameraNear, cameraFar,
  normalize, dot, max, min, mix, smoothstep, pow, reflect, refract, length, exp, select, color, clamp, varying,
  floor, fract, hash, cos, luminance, fwidth,
} from 'three/tsl';
import { uniforms, waterColor } from '../render/optics.js';
import { D } from '../render/depth-light.js';
import { makeRippleTexture } from '../render/textures.js';
import { detailTexture } from '../render/surface-detail.js';
import { waveVertexNode, shortSlopesNode, lensLevel, setShoalMap } from './waves.js';
import { skyColor, skyColorLevel } from './sky.js';
import { W } from './weather-uniforms.js';
import { gustAt } from './weather-wind.js';
import { createWakes } from './water-wake.js';
import { seabed, reefness, HOME, DEEP } from './layout.js';
import { ISLANDS, floorAt, WORLD_RADIUS, islandAt } from './archipelago.js';
import { groundAt } from './isle-shape.js';
import { SHELTER, shelterAt } from './shelter.js';

const MAP = { x0: -150, z0: -180, size: 290, res: 448 };

/** A top-down painting of the floor: colour in RGB, depth in A. The mirror under the surface reads it. */
export function makeReefMap() {
  const { x0, z0, size, res } = MAP;
  const data = new Uint8Array(res * res * 4);
  const sand = new THREE.Color('#d8d2ba');
  const reef = [new THREE.Color('#6f7552'), new THREE.Color('#9a8754'), new THREE.Color('#7d6a68'), new THREE.Color('#5c6d4c'), new THREE.Color('#a59a76')];
  const c = new THREE.Color();
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = x0 + (i / res) * size, z = z0 + (j / res) * size;
      const y = seabed(x, z);
      const r = reefness(x, z);
      const k = Math.abs(Math.floor(Math.sin(Math.floor(x * 1.3) * 12.9 + Math.floor(z * 1.3) * 78.2) * 4375.8)) % reef.length;
      c.copy(sand).lerp(reef[k], THREE.MathUtils.smoothstep(r, 0.3, 0.65));
      c.convertLinearToSRGB();
      data.set([c.r * 255, c.g * 255, c.b * 255, THREE.MathUtils.clamp(-y / 30, 0, 1) * 255], (j * res + i) * 4);
    }
  }
  const t = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const SEA = { half: WORLD_RADIUS + 60, res: 512 };

/**
 * How deep the water is over the whole archipelago, coarsely: the reef map above only reaches the home reef,
 * and the pale shallows round every other island have to show from a long way off.
 */
export function makeSeaMap() {
  const { half, res } = SEA;
  const data = new Uint8Array(res * res).fill(255);
  const px = (half * 2) / res;
  const fill = (cx, cz, reach) => {
    const i0 = Math.max(0, Math.floor((cx - reach - (HOME.x - half)) / px)), i1 = Math.min(res - 1, Math.ceil((cx + reach - (HOME.x - half)) / px));
    const j0 = Math.max(0, Math.floor((cz - reach - (HOME.z - half)) / px)), j1 = Math.min(res - 1, Math.ceil((cz + reach - (HOME.z - half)) / px));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const y = floorAt(HOME.x - half + (i + 0.5) * px, HOME.z - half + (j + 0.5) * px);
      data[j * res + i] = Math.min(data[j * res + i], THREE.MathUtils.clamp(y / DEEP, 0, 1) * 255);
    }
  };
  fill(HOME.x, HOME.z, 340);
  for (const isle of ISLANDS) fill(isle.x, isle.z, isle.reach + 40);
  const t = new THREE.DataTexture(data, res, res, THREE.RedFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  setShoalMap(t, data, res, [HOME.x - half, HOME.z - half, half * 2]);
  return t;
}

function polarGrid(rings = 150, segments = 220, inner = 0.04, outer = 2600) {
  const position = new Float32Array((rings + 1) * segments * 3 + 3);
  const index = [];
  for (let r = 0; r <= rings; r++) {
    const radius = inner * Math.pow(outer / inner, r / rings);
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      position.set([Math.cos(a) * radius, 0, Math.sin(a) * radius], (r * segments + s) * 3);
    }
  }
  const centre = (rings + 1) * segments;
  for (let s = 0; s < segments; s++) index.push(centre, (s + 1) % segments, s);
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * segments + s, b = r * segments + ((s + 1) % segments);
      const c = a + segments, d = b + segments;
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setIndex(index);
  return g;
}

export function createSurface({ quality = {} } = {}) {
  const level = quality.water ?? 2;
  const foamLevel = quality.foam ?? 2;
  const ripples = makeRippleTexture(512);
  // the ripples are always seen at a glancing angle: more than a few anisotropic taps is time for nothing
  ripples.anisotropy = level >= 2 ? 4 : 2;
  const reefMap = makeReefMap();
  const seaMap = makeSeaMap();
  const detail = detailTexture();
  const offset = uniform(new THREE.Vector2());
  const drift = uniform(new THREE.Vector2()); // the wind's push on the small ripples, integrated (m)
  const t = uniforms.time;
  const wakes = createWakes();

  // ---------- vertex: the swell, and its slopes where the mesh is fine enough to carry them
  const ringDist = length(positionLocal.xz);
  const calm = float(1).sub(smoothstep(60, 220, ringDist));
  const wv = waveVertexNode(positionLocal.xz.add(offset), t, ringDist);
  const displaced = vec3(positionLocal.x, wv.x.mul(calm), positionLocal.z);
  const vSwell = varying(vec3(wv.y, wv.z, wv.w), 'vSwell'); // dh/dx, dh/dz, crest (-1 trough .. 1 crest)

  const mapUV = (xz) => xz.sub(vec2(MAP.x0, MAP.z0)).div(MAP.size);
  const rot = (p, a) => vec2(p.x.mul(Math.cos(a)).sub(p.y.mul(Math.sin(a))), p.x.mul(Math.sin(a)).add(p.y.mul(Math.cos(a))));
  /** A layer of ripples: tile size in metres, a turn so no two layers line up, its own slow drift. */
  const layer = (p, scale, angle, vel) => {
    const q = rot(p.sub(drift.mul(Math.sqrt(scale) * 0.6)), angle).div(scale).add(vec2(t.mul(vel[0]), t.mul(vel[1])));
    return texture(ripples, q).rg.mul(2).sub(1);
  };
  const cellHash = (id, k) => hash(id.x.add(32768).toUint().mul(73856093).bitXor(id.y.add(32768).toUint().mul(19349663)).add(k));

  /** Rain on the water: one ring per drop, spreading and dying in half a second, and a fleck where it hit. */
  const rainRings = Fn(([xz, tt]) => {
    let sl = vec2(0), fleck = float(0);
    // two grids of drops, the second turned and each row slid along by its own amount: no lattice to see
    for (const [cell, shift, k, turn] of [[0.5, 0.0, 11, 0.0], [0.37, 0.43, 29, 0.66]]) {
      const cs = Math.cos(turn), sn = Math.sin(turn);
      const q = vec2(xz.x.mul(cs).add(xz.y.mul(sn)), xz.y.mul(cs).sub(xz.x.mul(sn))).div(cell).add(shift);
      const row = floor(q.y);
      const g = vec2(q.x.add(hash(row.add(4096).toUint().mul(2654435761).add(k)).mul(7.3)), q.y);
      const id = floor(g);
      const h1 = cellHash(id, k), h2 = cellHash(id, k + 1), h3 = cellHash(id, k + 2), h4 = cellHash(id, k + 3);
      const period = h3.mul(0.5).add(0.55);
      const ph = fract(tt.div(period).add(h4));
      const age = ph.mul(period);
      const on = smoothstep(h1.mul(0.9), h1.mul(0.9).add(0.1), W.rain);
      const to = fract(g).sub(vec2(h1, h2).mul(0.4).add(0.3)).mul(cell);
      const d = length(to);
      const x = d.sub(age.mul(0.26).add(0.01));
      const amp = exp(age.mul(-7)).mul(on);
      const out = to.div(d.max(1e-3)).mul(cos(x.mul(60)).mul(exp(x.div(0.025).pow(2).negate())).mul(amp).mul(0.55));
      sl = sl.add(vec2(out.x.mul(cs).sub(out.y.mul(sn)), out.y.mul(cs).add(out.x.mul(sn))));
      fleck = fleck.add(exp(d.div(0.012).pow(2).negate()).mul(smoothstep(0.07, 0.0, age)).mul(on));
    }
    return vec3(sl, fleck);
  });

  const surfaceColor = (bothSides, copy = level >= 1) => Fn(() => {
    const P = positionWorld;
    const toP = P.sub(cameraPosition);
    const dist = length(toP);
    const I = toP.div(max(dist, 1e-3));

    // ---------- slopes: swell (from the vertices), the lagoon's short waves, ripples in layers by scale
    const air = gustAt(P.xz);
    const speed = W.windSpeed;
    // the ripples are the wind's: glassy in a calm, roughened where a gust is passing (cat's paws)
    const windRip = float(0.3).add(min(speed.div(7), float(1.6)).mul(0.7)).mul(air.x.mul(0.9).add(0.55));
    // each layer fades as a pixel's footprint on the water grows past a tenth of its tile: before it can alias
    // into moire, and with distance and with how glancing the view is, not with distance alone
    const fp = max(fwidth(P.x), fwidth(P.z));
    const keep = (scale) => float(1).sub(smoothstep(scale * 0.06, scale * 0.16, fp));
    const k1 = keep(1.25), k2 = keep(3.7), k3 = keep(9.5);
    let rip = layer(P.xz, 9.5, 0.0, [0.011, 0.007]).mul(k3.mul(0.2))
      .add(layer(P.xz, 3.7, 2.1, [-0.019, 0.016]).mul(k2.mul(0.17)));
    if (level >= 1) rip = rip.add(layer(P.xz, 1.25, 4.0, [0.043, -0.028]).mul(k1.mul(0.12)));
    // broad swells of roughness for the far sea, bigger in a rough one
    const macro = float(0.12).add(W.sea.mul(0.6));
    if (level >= 2) rip = rip.add(layer(P.xz, 33, 0.65, [0.004, -0.003]).mul(keep(33).mul(0.12).mul(macro)));
    rip = rip.add(layer(P.xz, 103, -1.2, [-0.002, 0.0015]).mul(keep(103).mul(0.1).mul(macro)));
    // what the faded layers carried is not gone: it is roughness, a wider, dimmer glint
    const lost = float(1).sub(k3).mul(0.04).add(float(1).sub(k2).mul(0.029)).add(level >= 1 ? float(1).sub(k1).mul(0.0144) : float(0.0144));
    // (far off the ripples lie flatter to the eye, and what is left of them is mostly glint)
    let s = vSwell.xy.add(shortSlopesNode(P.xz, t, fp)).add(rip.mul(windRip).mul(mix(float(1), float(0.55), smoothstep(80, 600, dist))));

    // rain rings near the eye; further off, rain just roughens the water
    const ringFade = float(1).sub(smoothstep(5, 15, dist));
    let fleck = float(0);
    if (foamLevel >= 2) {
      const rr = vec3(0).toVar();
      If(W.rain.greaterThan(0.01).and(dist.lessThan(15)), () => { rr.assign(rainRings(P.xz, t)); });
      s = s.add(rr.xy.mul(ringFade));
      fleck = rr.z.mul(ringFade);
    }
    const lace = texture(detail, P.xz.div(1.9).sub(drift.mul(0.35))).g;
    const foamy = smoothstep(0.1, 0.42, lace);
    // wakes: the boat's track and your ripples
    let wakeFoam = float(0);
    if (foamLevel >= 2) {
      const wk = wakes.at(P.xz, t, foamy);
      s = s.add(wk.xy);
      wakeFoam = wk.z;
    }
    const rough = clamp(lost.mul(16).add(W.rain.mul(0.55)).add(W.sea.mul(0.25)), 0, 1);
    const n = normalize(vec3(s.x.negate(), 1, s.y.negate()));

    // from underneath, the smallest ripples break the window's rim and the mirror into glitter
    const chop = texture(ripples, P.xz.div(0.62).add(vec2(t.mul(-0.07), t.mul(0.055)))).rg.mul(2).sub(1)
      .mul(0.1).mul(float(1).sub(smoothstep(4, 15, dist)));
    const sd = s.add(chop);
    const nBelow = normalize(vec3(sd.x.negate(), 1, sd.y.negate()));

    const near = cameraPosition.add(I.mul(0.22));
    const below = near.y.lessThan(lensLevel(near));

    // ---------- foam: where the sea meets a beach, on wind-driven crests, behind the boat
    // how deep the water is here, from the charts: fine over the home reef, coarse elsewhere
    const muv = mapUV(P.xz);
    const edgeIn = min(min(muv.x, muv.y), min(float(1).sub(muv.x), float(1).sub(muv.y)));
    const onReefMap = smoothstep(0.0, 0.05, edgeIn);
    const seaDepth = texture(seaMap, P.xz.sub(vec2(HOME.x - SEA.half, HOME.z - SEA.half)).div(SEA.half * 2)).r.mul(-DEEP);
    const reefHere = texture(reefMap, muv);
    // (the reef map knows nothing of the home island's beach: the coarse chart does)
    const depthHere = min(mix(seaDepth, reefHere.a.mul(30), onReefMap), seaDepth.add(1));

    // the scene behind the surface (above-water view only, read here where derivatives exist)
    const wobble = s.mul(0.028).div(dist.mul(0.12).add(1));
    let seen = vec3(0), through = float(0), waterDepth = depthHere;
    if (bothSides && copy) {
      const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(screenUV.add(wobble)).x, cameraNear, cameraFar);
      const valid = sceneZ.lessThan(positionView.z); // something really lies behind the surface
      const st = screenUV.add(select(valid, wobble, vec2(0)));
      const behindZ = perspectiveDepthToViewZ(viewportDepthTexture(st).x, cameraNear, cameraFar);
      const ratio = behindZ.div(positionView.z.min(-0.05));
      through = positionView.z.sub(behindZ).max(0).mul(dist.div(positionView.z.negate().max(0.05)));
      seen = viewportSharedTexture(st).rgb;
      // straight down from here to what is under it: the depth buffer where it knows, never more than the chart
      waterDepth = min(P.y.sub(cameraPosition.y.add(I.y.mul(dist).mul(ratio))).max(0), depthHere.add(1.5));
    }

    let foam = float(0);
    // by night the surf on the shore lights up blue-green where it breaks (the plankton in it); 0 by day
    let glowing = float(0);
    if (foamLevel >= 1) {
      // the crests come from the vertices: past where the mesh resolves them, only the noise decides
      const crest = vSwell.z.mul(float(1).sub(smoothstep(45, 120, dist))).mul(0.5).add(0.5);
      const patch = texture(detail, P.xz.div(14).sub(drift.mul(0.06))).b;
      const bubble = texture(ripples, P.xz.div(4.3).sub(drift.mul(0.3))).b;
      // whitecaps: on the crests of the wind sea, more of them the harder it blows, in the gusts first
      // (the sum below is about normal, mean 0.61, sd 0.16: this threshold covers about W.whitecap of the sea)
      const thr = float(0.93).sub(W.whitecap.mul(0.72));
      const cap = smoothstep(thr, thr.add(0.07), clamp(crest, 0, 1).mul(0.6).add(patch.mul(0.22)).add(bubble.mul(0.2)).add(air.x.mul(0.1)))
        .mul(smoothstep(0.002, 0.02, W.whitecap))
        // never a sheet: a whitecap is torn foam, holes and all, however much of the crest it covers
        .mul(smoothstep(0.22, 0.68, lace.mul(0.55).add(bubble.mul(0.55))).mul(0.82).add(0.1));
      // the shore: a line of foam at the water's edge, and in a sea lines of surf running in to it
      const ragged = patch.sub(0.5).mul(0.6);
      // (broken up by the lace, and wider in a sea only a little: over a shoal it is churned water, not a white sheet)
      const edge = smoothstep(W.sea.mul(0.3).add(0.3), 0.0, waterDepth.add(ragged.mul(0.25)))
        .mul(mix(float(1), smoothstep(0.25, 0.7, lace).mul(patch.mul(0.9).add(0.25)).add(0.06), W.sea.mul(0.6).add(0.4)));
      const surfPhase = waterDepth.mul(float(2.3).sub(W.sea)).add(ragged.mul(1.6)).sub(t.mul(0.55));
      const band = smoothstep(0.7, 0.88, fract(surfPhase)).mul(smoothstep(1.0, 0.9, fract(surfPhase)));
      const zone = smoothstep(W.sea.mul(2.6).add(0.9), 0.15, waterDepth).mul(W.sea.mul(0.75).add(0.25)).mul(crest.mul(0.6).add(0.6));
      // only on real shallows (the chart says so): never a ring of foam round a fish near the surface, nor round
      // a jetty's piles (the depth buffer finds them just under the surface where the chart knows the lagoon is deep)
      const shallows = smoothstep(7, 2.5, depthHere).mul(smoothstep(1.6, 0.6, depthHere.sub(waterDepth)));
      const shore = max(edge.mul(0.95), band.mul(zone)).mul(shallows);
      glowing = shore.mul(smoothstep(0.35, 0.75, lace)).mul(W.night);
      foam = max(max(cap, shore), wakeFoam).mul(foamy.mul(0.55).add(0.45));
      if (foamLevel >= 2) {
        // in a gale the foam is drawn out in streaks down the wind
        const dirW = W.wind.div(speed.max(0.1));
        const along = dot(P.xz, dirW), across = dot(P.xz, vec2(dirW.y.negate(), dirW.x));
        const streak = texture(detail, vec2(along.div(41), across.div(2.6))).b;
        foam = max(foam, smoothstep(0.58, 0.8, streak).mul(smoothstep(13, 19, speed)).mul(0.32).mul(foamy).mul(keep(4)));
        foam = foam.add(fleck.mul(0.15));
      }
      // far off, foam is a share of the surface, not a pattern
      foam = clamp(mix(foam, W.whitecap.mul(0.6), smoothstep(250, 900, dist)), 0, 1);
    }

    // the light that foam and the water's own colour are lit by
    const lightLevel = W.sunVis.mul(0.4).add(W.skyLight.mul(0.6));
    const foamCol = uniforms.sunLight.mul(max(dot(n, uniforms.sunDir), 0).mul(0.17)).add(uniforms.airSkyFill.mul(Math.PI * 0.42)).mul(vec3(0.97, 0.99, 1.0));

    const result = vec3(0).toVar();
    const alpha = float(1).toVar();

    // ---------- seen from below
    const fromBelow = () => {
      const nDown = nBelow.negate();
      const cosI = max(dot(I.negate(), nDown), 0);
      const T = refract(I, nDown, float(1.333));
      const tir = float(1).sub(float(1.777).mul(float(1).sub(cosI.mul(cosI))));
      // Fresnel from the water side, reaching total reflection at the critical angle
      const cosT = max(tir, 0).sqrt();
      const fres = select(tir.lessThanEqual(0), float(1), float(0.02).add(pow(float(1).sub(cosT), 5).mul(0.98)));
      const sky = (bothSides ? skyColorLevel : skyColor)(normalize(select(tir.lessThanEqual(0), vec3(0, 1, 0), T)));
      // the window is bright: the whole sky squeezed into a cone, tinted by the water it passes
      const win = sky.mul(vec3(0.8, 0.9, 0.96));
      // the mirror: follow the reflected ray down to the floor
      const R = reflect(I, nDown);
      const run = float(-5.1).sub(P.y).div(min(R.y, -0.03));
      const hit = P.xz.add(R.xz.mul(run));
      const floorC = texture(reefMap, mapUV(hit)).level(clamp(run.mul(0.12), 0, 6));
      const lit = floorC.rgb.mul(vec3(0.34, 0.74, 0.86)).mul(0.7).mul(lightLevel.mul(0.75).add(0.25));
      const veil = float(1).sub(exp(run.mul(-0.12)));
      const mirror = mix(lit, waterColor(vec3(R.x, R.y.negate().mul(0.35), R.z)), veil);
      // facets tipped one way mirror bright sand, the other way open water: the waves show in the mirror
      const band = clamp(dot(sd, vec2(0.62, 0.78)).mul(1.15), -0.24, 0.34).mul(float(1).sub(smoothstep(7, 22, dist).mul(0.85)));
      const under = mix(win, mirror.mul(band.add(0.82)), fres).toVar();
      // glints: facets that happen to throw the sun straight at the eye
      const mu = max(dot(normalize(T), uniforms.sunDir), 0);
      const glint = pow(mu, 320).mul(14).add(pow(mu, 40).mul(0.5)).mul(float(1).sub(fres));
      under.addAssign(uniforms.sunDisc.mul(glint));
      // foam from below: a pale, soft blot where the light comes through the bubbles
      under.assign(mix(under, waterColor(vec3(0, 1, 0)).mul(1.5).add(foamCol.mul(0.25)), foam.mul(0.7)));
      // water between the eye and the surface; deep down, the window is the daylight left there (depth-light.js):
      // a dim glow overhead, then nothing
      const transmit = exp(uniforms.absorb.mul(dist).negate()).mul(D.light);
      const haze = float(1).sub(exp(dist.mul(uniforms.haze).negate()));
      return mix(under.mul(transmit), waterColor(I), haze);
    };

    // deep under, the view from above can never be asked for: skip it, and the framebuffer copy it needs
    if (!bothSides) return vec4(fromBelow(), 1);

    If(below, () => {
      result.assign(fromBelow());
    }).Else(() => {
      // ---------- seen from above
      const V = I.negate();
      const cosV = max(dot(V, n), 0.001);
      // far off, the waves turn their faces to the eye: less mirror, and what they mirror is higher, bluer sky
      const far = smoothstep(18, 320, dist);
      const F = min(float(0.02).add(pow(float(1).sub(cosV), 5).mul(0.98)), mix(float(1), float(0.42), far));
      const refl = reflect(I, n);
      const reflected = skyColorLevel(normalize(vec3(refl.x, refl.y.abs().add(far.mul(0.16)), refl.z))).toVar();
      // under the jetty and the villas it mirrors their dark undersides, not the sky; and the floor seen through it
      // lies in their shade (shelter.js; where the mirrored ray and the sun's ray cross the decks)
      const reach = refl.xz.div(max(refl.y.abs(), 0.06)).mul(SHELTER.height);
      const roofed = shelterAt(P.xz.add(reach.div(max(length(reach).div(14), 1))));
      reflected.assign(mix(reflected, color('#3b342a').mul(lightLevel.mul(0.8).add(0.06)), roofed));
      const shaded = float(1).sub(shelterAt(P.xz.add(uniforms.sunDir.xz.div(max(uniforms.sunDir.y, 0.2)).mul(SHELTER.height.add(waterDepth)))).mul(0.6));

      // column colour: what the water itself sends up, deeper and bluer off the reef
      const lagoon = mix(color('#35d6d2'), color('#13a8c9'), smoothstep(2.5, 7, depthHere));
      const reefShade = smoothstep(0.62, 0.3, dot(reefHere.rgb, vec3(0.33))).mul(smoothstep(9, 6, depthHere)).mul(onReefMap);
      const tinted = mix(lagoon, color('#157f86'), reefShade.mul(0.75));
      // past the reef flat the floor falls away and the sea turns navy
      // (the shallows keep their colour however far off: that pale ring is how you find an island)
      const offshore = max(smoothstep(8, 19, depthHere), smoothstep(110, 330, dist).mul(smoothstep(2.2, 6.5, depthHere)));
      const bodyClear = mix(tinted, color('#06439b'), offshore);
      // under cloud the lagoon loses its sunlit turquoise: duller, greyer, darker
      const dull = smoothstep(0.35, 1, W.cloud).mul(0.6).add(W.storm.mul(0.25));
      const body = vec3(0).toVar();
      // (the floor of a fifth keeps a storm sea from going black; at night there is no daylight in it to keep)
      const lift = lightLevel.mul(0.8).add(float(0.2).mul(float(1).sub(W.night)));
      body.assign(mix(bodyClear, vec3(luminance(bodyClear)).mul(vec3(0.5, 0.78, 0.72)), dull).mul(lift));
      // and in a blow it is one sea, grey-green and opaque, whatever lies under it
      body.assign(mix(body, color('#3a5a55').mul(lift), W.sea.mul(0.92).mul(smoothstep(0.1, 0.7, depthHere))));
      // stirred up by a rough sea, the water gets murkier
      const murk = float(0.07).add(W.sea.mul(1.4)).add(W.rain.mul(0.03));

      // glitter: sharp where the ripples are resolved, a broad glow where they have become roughness
      const H = normalize(uniforms.sunDir.add(V));
      const nh = max(dot(n, H), 0);
      const sharp = mix(float(900), float(70), rough), wide = mix(float(120), float(16), rough);
      const sparkle = pow(nh, sharp).mul(mix(float(60), float(2.5), rough)).add(pow(nh, wide).mul(mix(float(0.5), float(0.32), rough)));

      const aerial = float(1).sub(exp(dist.mul(uniforms.airDensity).negate()));
      // how much of what lies below shows through: less the more water the light crosses, none off the drop
      const path = copy ? through : depthHere.div(max(I.y.negate(), 0.08));
      const clear = exp(path.mul(murk).negate()).mul(float(1).sub(smoothstep(9, 18, depthHere))).mul(float(1).sub(smoothstep(25, 90, dist)));
      const seenShare = clear.mul(float(1).sub(F)).mul(float(1).sub(foam));
      // everything else the surface sends: the water's own colour, the mirrored sky, the sun, foam; hazed by the
      // air between it and the eye (what shows through was hazed already, when it was drawn)
      const own = body.mul(shaded).mul(float(1).sub(clear)).mul(float(1).sub(F)).add(reflected.mul(F)).add(uniforms.sunDisc.mul(sparkle).mul(mix(W.sunVis, W.glitter, W.night)))
        .mul(float(1).sub(foam)).add(foamCol.mul(foam)).add(vec3(0.03, 0.3, 0.4).mul(glowing));
      const hazed = own.mul(float(1).sub(aerial)).add(uniforms.airColor.mul(aerial).mul(float(1).sub(seenShare)));
      if (copy) {
        result.assign(hazed.add(seen.mul(seenShare).mul(shaded)));
      } else {
        // no copy of the frame: the blend lets what is below show through instead
        alpha.assign(float(1).sub(seenShare).max(1e-3));
        result.assign(hazed.div(alpha));
      }
    });
    return vec4(result, alpha);
  })();

  const make = (bothSides, copy = level >= 1) => {
    const m = new THREE.MeshBasicNodeMaterial();
    m.side = THREE.DoubleSide;
    m.transparent = bothSides; // drawn after the reef so it can look through itself
    m.depthWrite = true;
    m.fog = false;
    m.positionNode = displaced;
    const c = surfaceColor(bothSides, copy);
    m.colorNode = c.rgb;
    if (bothSides && !copy) m.opacityNode = c.a;
    return m;
  };
  const full = make(true), deep = make(false);
  // Well inland no water is near enough to see into (what shows through fades out by 90 m), so the copy of the
  // frame the refraction reads would be made for nothing: there the sea is drawn the way the lowest level draws it.
  const dry = level >= 1 ? make(true, false) : full;
  let inland = false, seeInto = true;

  const mesh = new THREE.Mesh(polarGrid(), full);
  mesh.name = 'surface';
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;

  let swimmer = null, boat = null;
  return {
    mesh,
    reefMap,
    wakes,
    materials: [full, deep, dry],
    /** Whether the sea seen from above refracts what is under it (which costs a copy of the frame) at all. */
    canRefract: dry !== full,
    /** The frame-rate governor's switch (core/governor.js): off, the sea is blended over the frame as on a phone. */
    setRefract(on) { seeInto = on; },
    /** Hands over what leaves wakes and ripples (main.js, once both exist). */
    track(who) {
      swimmer = who.swimmer ?? swimmer;
      boat = who.boat ?? boat;
      swimmer?.on?.((type, data) => {
        const at = data?.at;
        if (!at) return;
        if (type === 'breach' || type === 'splashdown') wakes.splash(at.x, at.z, 1);
        else if (type === 'dive') wakes.splash(at.x, at.z, 0.8);
        else if (type === 'surface') wakes.splash(at.x, at.z, 0.6);
        else if (type === 'step' && data.wet && data.depth > 0.05) wakes.splash(at.x, at.z, 0.3);
      });
    },
    update(dt, time, camera) {
      offset.value.set(camera.position.x, camera.position.z);
      mesh.position.set(camera.position.x, 0, camera.position.z);
      // swap well below any wave trough, so the two never disagree on screen
      if (dry !== full) {
        const isle = islandAt(camera.position.x, camera.position.z);
        const s = isle ? groundAt(camera.position.x, camera.position.z, isle).s : -1e3;
        inland = s > (inland ? 100 : 112);
      }
      mesh.material = camera.position.y < -0.9 - W.sea.value * 0.8 ? deep : inland || !seeInto ? dry : full;
      // so far down that the window has gone into the water's own colour, the background draws the same thing
      mesh.visible = camera.position.y > -170;
      const w = W.wind.value, sp = Math.max(0.1, W.windSpeed.value);
      const push = (0.25 + sp * 0.04) * dt;
      drift.value.x += (w.x / sp) * push;
      drift.value.y += (w.y / sp) * push;
      wakes.update(dt, time, swimmer, boat);
    },
  };
}
