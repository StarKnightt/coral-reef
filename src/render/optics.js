// How light behaves in this water. Every material goes through the same three things, so the whole reef
// agrees: sunlight filtered by depth and focused into caustics, a fill from the water around it, and the
// view path (red goes first, then everything melts into water colour that depends on where you look).
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, vec2, vec3, vec4, float, texture, positionWorld, cameraPosition, output, diffuseColor, emissive, roughness,
  normalWorld, exp, mix, smoothstep, clamp, max, min, dot, length, pow, select, abs, If, sin, sqrt,
} from 'three/tsl';
import { SUN_DIR, WATER_LEVEL } from '../core/config.js';
import { lensLevel } from '../world/waves.js';
import { D, LAYERS, deepLight, deepLit, lightAt } from './depth-light.js';

/** The sun's direction under water (Snell: rays bend toward vertical). */
export const SUN_DIR_WATER = (() => {
  const h = new THREE.Vector2(SUN_DIR.x, SUN_DIR.z);
  const sinAir = h.length();
  const sinWater = sinAir / 1.333;
  h.setLength(sinWater);
  return new THREE.Vector3(h.x, Math.sqrt(1 - sinWater * sinWater), h.y).normalize();
})();

const lin = (hex) => new THREE.Color(hex); // Color() converts sRGB hex to linear working space

export const uniforms = {
  time: uniform(0),
  sunDir: uniform(SUN_DIR.clone()),
  sunDirWater: uniform(SUN_DIR_WATER.clone()),
  // linear, intensity included
  sunLight: uniform(new THREE.Color(1.0, 0.94, 0.84).multiplyScalar(4.5)),
  sunDisc: uniform(new THREE.Color(1.0, 0.95, 0.86)),
  // water colours at an endless distance, sampled from the reference photos
  waterLagoon: uniform(lin('#17aec6')),
  waterOpen: uniform(lin('#0566c6')),
  waterUp: uniform(lin('#58d2ee')),
  waterDown: uniform(lin('#0b6d86')),
  absorb: uniform(new THREE.Vector3(0.044, 0.013, 0.009)), // per metre of view path
  haze: uniform(0.021),                                     // how fast the water colour takes over
  causticStrength: uniform(1.0),
  causticTile: uniform(4.6),
  openDir: uniform(new THREE.Vector2(-0.85, -0.53).normalize()), // toward the drop-off
  // the open air: how fast distance turns into haze, and its colour (the weather thickens and greys it)
  airDensity: uniform(0.00055),
  airColor: uniform(new THREE.Color(0.5, 0.68, 0.86)),
  // the island's light from the sky and the ground, as materials that light themselves use it (divided by pi)
  airSkyFill: uniform(new THREE.Color('#b9d4f5').multiplyScalar(1.1 / Math.PI)),
  airGroundFill: uniform(new THREE.Color('#b9ab87').multiplyScalar(1.1 / Math.PI)),
};

/** Aerial haze for materials above the water that skip the scene fog: mixes `rgb` toward the air colour. */
export const airHaze = (rgb, dist) => mix(rgb, uniforms.airColor, float(1).sub(exp(dist.mul(uniforms.airDensity).negate())));

let causticTexture = null;
export function setCausticTexture(t) { causticTexture = t; }

/** Caustic brightness at a world point (mean about 1), with a little colour fringing. */
export const causticAt = Fn(([p]) => {
  const depth = max(float(WATER_LEVEL).sub(p.y), 0);
  // follow the sun ray back up to where it entered the water
  const entry = p.xz.add(uniforms.sunDirWater.xz.div(uniforms.sunDirWater.y).mul(depth));
  const t = uniforms.time;
  // The tile repeats every few metres, which shows from above and on anything flat. So: a broad, gentle warp
  // (neighbouring tiles never line up), and a second net, turned and at another scale, that takes over place
  // by place under a broad mask. Where the two cross they are blended so as to keep the contrast of one.
  const warp = vec2(
    sin(entry.y.mul(0.37).add(sin(entry.x.mul(0.23)).mul(1.3))),
    sin(entry.x.mul(0.31).add(sin(entry.y.mul(0.19)).mul(1.1)).add(1.7)),
  ).mul(0.55);
  const e = entry.add(warp);
  const uvA = e.div(uniforms.causticTile).add(vec2(t.mul(0.006), t.mul(0.004)));
  const fringe = vec2(0.0022, 0.0011);
  const r = texture(causticTexture, uvA.add(fringe)).r;
  const g = texture(causticTexture, uvA).r;
  const b = texture(causticTexture, uvA.sub(fringe)).r;
  const turned = vec2(e.x.mul(0.8).sub(e.y.mul(0.6)), e.x.mul(0.6).add(e.y.mul(0.8)));
  const other = texture(causticTexture, turned.div(uniforms.causticTile.mul(1.37)).add(vec2(0.37, 0.71)).sub(vec2(t.mul(0.004), t.mul(-0.002)))).r;
  const m = smoothstep(-0.5, 0.5, sin(entry.x.mul(0.083).add(sin(entry.y.mul(0.061)).mul(1.6))).add(sin(entry.y.mul(0.071).add(entry.x.mul(0.029)).add(0.9))).mul(0.5)
    .add(sin(entry.x.mul(0.29).add(entry.y.mul(0.17)).add(sin(entry.y.mul(0.23)).mul(1.2))).mul(0.45)));
  // (the net's mean is 1: rays are neither made nor lost, only crowded or spread)
  const keep = float(1).div(sqrt(float(1).sub(m).mul(float(1).sub(m)).add(m.mul(m))));
  const net = vec3(r, g, b).mul(float(1).sub(m)).add(other.mul(m)).sub(1).mul(keep).add(1).max(0);
  const c = net.mul(1.05);
  // (and gone by 30 m: down there the light has lost the shape the waves gave it)
  const fade = smoothstep(0.15, 1.4, depth).mul(float(1).sub(smoothstep(7, 22, depth).mul(0.75))).mul(float(1).sub(smoothstep(20, 32, depth)));
  return mix(vec3(1), c.mul(1.04).add(0.04), fade.mul(uniforms.causticStrength));
});

/** The sun as every lit surface sees it. */
export const sunColorNode = Fn(() => {
  const p = positionWorld;
  const depth = max(float(WATER_LEVEL).sub(p.y), 0);
  // past the reef's depth the light comes from the whole sky overhead, not from the sun: shadows fade out
  const filtered = exp(depth.mul(vec3(-0.032, -0.012, -0.012))).mul(float(1).sub(smoothstep(24, 90, depth).mul(0.6)));
  const under = uniforms.sunLight.mul(filtered).mul(causticAt(p));
  return select(p.y.lessThan(0.03), under, uniforms.sunLight);
})();

/** Water colour seen along a direction in the shallows. */
const shallowWater = (dir) => {
  const flat = dir.xz.div(max(length(dir.xz), 1e-4));
  const open = smoothstep(-0.15, 0.95, dot(flat, uniforms.openDir));
  const horizontal = mix(uniforms.waterLagoon, uniforms.waterOpen, open);
  const up = smoothstep(0.02, 0.75, dir.y);
  const down = smoothstep(0.03, 0.55, dir.y.negate());
  const col = mix(mix(horizontal, uniforms.waterUp, up), uniforms.waterDown, down);
  // forward scattering: the water glows toward the sun
  const toSun = pow(max(dot(dir, uniforms.sunDirWater), 0), 5);
  return col.add(vec3(0.08, 0.2, 0.2).mul(toSun.mul(float(1).sub(D.deep))));
};

/**
 * The water's own colour from the eye, at its depth: the shallows' colour with the daylight lost on the way
 * down (turquoise, then cobalt, a deep indigo, then nothing), brighter looking up toward the light than down
 * into the dark. `reach` is how far down (m) the water that glows back along a downward look lies.
 */
const waterAt = (dir, reach) => {
  const col = shallowWater(dir).toVar();
  // (all of it skipped in the upper water, where it changes nothing: the reef is lit as it always was)
  If(D.depth.greaterThan(20), () => {
    // how far down the glow of a downward look comes from, coming in from 20 m down to 40
    const below = deepLight(D.depth.add(max(dir.y.negate(), 0).mul(reach).mul(smoothstep(20, 40, D.depth))));
    const lift = exp(dir.y.mul(D.deep.mul(1.3)));
    const c = col.mul(below).mul(lift);
    // what little is left down there stays blue, going to blue-black: a trace of green kept with it, no red
    col.assign(mix(c, vec3(c.z.mul(0.02), max(c.y, c.z.mul(0.11)), c.z.mul(0.92)), smoothstep(60, 150, D.depth)));
  });
  return col;
};

/** The haze in the thin layers where the temperature changes, over `path` m of a look from `eyeY` along `dir`. */
const layers = (color, eyeY, dir, path) => {
  const c = vec3(color).toVar();
  // (only from 15 m down, fading in to 30 m: from the reef they are too far below to matter)
  If(D.depth.greaterThan(15), () => {
    const dy = select(abs(dir.y).lessThan(1e-4), float(1e-4), dir.y);
    const near = smoothstep(15, 30, D.depth);
    for (const L of LAYERS) {
      const lo = -(L.depth + L.half), hi = -(L.depth - L.half);
      const t0 = float(lo).sub(eyeY).div(dy), t1 = float(hi).sub(eyeY).div(dy);
      const enter = max(min(t0, t1), 0);
      const inside = max(min(max(t0, t1), path).sub(enter), 0);
      // (seen through the water between: a layer far off is lost in the water's own colour like anything else)
      const haze = float(1).sub(exp(inside.mul(-L.density))).mul(exp(enter.mul(uniforms.haze).negate())).mul(near);
      // milky, lit by what daylight reaches it
      const lit = vec3(0.55, 0.78, 0.86).mul(vec3(...lightAt(L.depth))).mul(0.32).mul(uniforms.waterOpen.z.mul(1.77));
      c.assign(mix(c, lit, haze));
    }
  });
  return c;
};

/** Water colour seen along a direction, all the way out (the background, the view up to the surface). */
export const waterColor = Fn(([dir]) => layers(waterAt(dir, 30), cameraPosition.y, dir, float(1e4)));

/** Applies the water between the eye and a point. Handles the eye or the point being above the surface. */
export const viewThroughWater = Fn(([color, worldPos]) => {
  const toP = worldPos.sub(cameraPosition);
  const dist = length(toP).max(1e-3);
  const dir = toP.div(dist);
  // The lens sits a little in front of the eye; per pixel it is above or below, which draws the waterline.
  const near = cameraPosition.add(dir.mul(0.22));
  const level = lensLevel(near);
  const eyeBelow = near.y.lessThan(level);
  const pointBelow = worldPos.y.lessThan(0.06);
  const eyeY = near.y;
  const fracUp = clamp(level.sub(eyeY).div(max(worldPos.y.sub(eyeY), 1e-3)), 0, 1);
  const fracDown = clamp(level.sub(worldPos.y).div(max(eyeY.sub(worldPos.y), 1e-3)), 0, 1);
  const path = select(
    eyeBelow,
    select(pointBelow, dist, dist.mul(fracUp)),
    select(pointBelow, dist.mul(fracDown), float(0)),
  );
  // (down in the dark nothing is seen but what the torch lights or what makes its own light: there the water
  // takes less of the colour on the way back, so that what the torch finds a few metres off keeps its colour)
  const transmit = exp(uniforms.absorb.mul(path).mul(float(1).sub(D.deep.mul(0.5))).negate());
  const veil = float(1).sub(exp(path.mul(uniforms.haze).negate()));
  // the veil is the water nearest the eye glowing: looking down, from part of the way down the look
  const veiled = color.mul(transmit).mul(float(1).sub(veil)).add(waterAt(dir, min(path, 60).mul(0.5)).mul(veil));
  const under = layers(veiled, eyeY, dir, path);
  // above water: a light blue aerial haze toward the horizon, over the part of the path that is in the air
  // (also for what lies under the water, seen from above: the light still crossed the air to reach the eye)
  const airPath = select(eyeBelow, float(0), dist.sub(path).max(0));
  const air = float(1).sub(exp(airPath.mul(uniforms.airDensity).negate()));
  return mix(under, uniforms.airColor, air);
});

/**
 * For scene.fogNode: every material with fog = true loses the daylight its depth has lost (depth-light.js),
 * takes the torch on its own colour, and is seen through the water. A material whose emissive is light it
 * makes itself (a lure, a photophore) says so with `userData.glows`, and keeps it in the dark. An unlit
 * material that only mirrors the light around it (bubbles) says `userData.ambient`: its colour then dims with
 * the sky's light (cloud, night) as the lit materials do, and the torch still lights it in full.
 */
export const waterFogNode = Fn((builder) => {
  const m = builder.material;
  const facing = builder.geometry?.hasAttribute?.('normal') && !builder.object?.isSprite ? 1 : 0;
  const lit = deepLit({
    rgb: m?.userData?.ambient ? output.rgb.mul(D.day.max(0.03)) : output.rgb,
    glow: m?.userData?.glows ? emissive : vec3(0),
    albedo: diffuseColor.rgb,
    p: positionWorld,
    n: facing ? normalWorld : vec3(0, 1, 0),
    rough: m?.isMeshStandardNodeMaterial ? roughness : float(1),
    facing: float(facing),
  });
  return vec4(viewThroughWater(lit, positionWorld), output.a);
})();
