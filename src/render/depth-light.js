// How daylight dies on the way down, and the light you carry with you.
//
// Down to about 22 m the reef is lit exactly as it always was (optics.js already filters the shallows). Past
// that every metre takes its share by wavelength, red first, then orange and yellow, then green, leaving a
// narrowing blue: twilight by 60-120 m, true dark below about 180 m. The loss is applied to everything a
// material sends (scene.fogNode, optics.js), so every reef, fish, wreck and rock darkens on its own, and the
// same numbers dim the water's own colour, the sky's window overhead and the sunbeams.
//
// The eye opens up as it gets dark (`adapt`, eased the way eyes adapt: slowly into the dark, faster back out),
// and a hand torch comes on by itself when the daylight is nearly gone (with hysteresis, so it does not
// flicker at the threshold; L switches it by hand). It is evaluated in every material through the same fog
// node, as a real dive light throws it: warm white, a defined cone with a hot centre and a soft edge, falling
// off with the square of the distance (softened inside a metre or two) and filtered by the water on its way
// out and back, so the 3-12 m around you is lit in near true colour, it reaches 20-25 m as a dim blue-green
// pool, and outside the beam the dark stays dark but for a little spill close round the diver.
import * as THREE from 'three/webgpu';
import { Fn, If, uniform, float, vec3, exp, max, smoothstep, dot, mix, clamp } from 'three/tsl';
import { WS } from '../world/weather-uniforms.js';

/** Depth (m) where the extra loss begins, and how softly it starts. */
const D0 = 22, SOFT = 12;
/** Per metre, red, green, blue: what clear tropical water takes past the shallows (scaled to stay playable). */
export const DEEP_K = [0.15, 0.075, 0.034];
const ramp = (d) => { const x = Math.max(0, d - D0); return (x * x) / (x + SOFT); };

/** Daylight left at `depth` m, per channel (1 in the shallows). */
export function lightAt(depth, out = [0, 0, 0]) {
  const s = ramp(depth);
  for (let i = 0; i < 3; i++) out[i] = Math.exp(-DEEP_K[i] * s);
  return out;
}
export const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** The same on the GPU. */
export const deepLight = Fn(([depth]) => {
  const x = max(depth.sub(D0), 0);
  return exp(vec3(...DEEP_K).mul(x.mul(x).div(x.add(SOFT))).negate());
});

/** Thin layers where the water's temperature changes: a milky haze, and a shimmer as you pass through. */
export const LAYERS = [{ depth: 52, half: 3.5, density: 0.06 }, { depth: 118, half: 6, density: 0.05 }];

export const D = {
  /** The eye's depth below the surface (m). */
  depth: uniform(0),
  /** Daylight left at the eye (per channel), times the weather's daylight. */
  light: uniform(new THREE.Vector3(1, 1, 1)),
  /** 0 in the shallows, 1 in the dark: how far the look has gone over to the deep. */
  deep: uniform(0),
  /** The torch's output now, 0..1 (switching on, flicker). */
  torch: uniform(0),
  torchPos: uniform(new THREE.Vector3()),
  torchDir: uniform(new THREE.Vector3(0, 0, -1)),
  /** The eye's own gain in the dark (post.js). */
  adapt: uniform(1),
  /** How close the eye is to the middle of a layer, 0..1 (post.js shimmers the view). */
  shimmer: uniform(0),
  /** The light the sky gives the water now, 1 on a clear day (cloud and night take it away): for things
   * lit by nothing else, like the specks in the water. */
  day: uniform(1),
};

const TORCH_POWER = 250;
/** Warm white: the blue-green comes from the water, with distance, not from the lamp. */
const TORCH_COLOR = [1.0, 0.92, 0.81];
/** What the water takes from the beam on its way out (the way back to the eye is the view path). */
const TORCH_ABSORB = [0.02, 0.01, 0.006];

/** The torch's light arriving at p: rgb irradiance and the direction it travels (from the torch). */
export const torchRay = (p) => {
  const v = p.sub(D.torchPos);
  const r2 = dot(v, v).max(1e-4);
  const r = r2.sqrt();
  const l = v.div(r);
  const c = dot(l, D.torchDir);
  // a hot centre, a defined edge some 25 degrees out, and a dim spill beyond it, as a real dive torch throws it
  const cone = smoothstep(0.93, 0.99, c).mul(0.5).add(smoothstep(0.87, 0.915, c).mul(0.42)).add(smoothstep(0.5, 0.88, c).mul(0.08));
  // the square of the distance, with a soft knee close in (a lit patch a metre away is bright, not burnt out)
  const f0 = float(TORCH_POWER).div(r2.add(3));
  const fall = f0.div(f0.div(4).add(1));
  // and a little light thrown about the diver every way (the lamp's own housing, the water lit around it)
  const spill = exp(r.mul(-0.35)).mul(0.07);
  const rgb = vec3(...TORCH_COLOR).mul(exp(vec3(...TORCH_ABSORB).mul(r).negate())).mul(cone.mul(fall).add(spill).mul(D.torch));
  return { rgb, l };
};

/** Torch light at p (rgb), for things that have no facing: particles, the haze in the beam. */
export const torchAt = Fn(([p]) => torchRay(p).rgb);

/**
 * Everything a fogged material needs from the deep: its colour with the daylight lost at its depth, plus the
 * torch on its albedo (diffuse, and a wet glint where `rough` is given). `glow` is light the thing makes
 * itself, kept whatever the depth.
 */
export const deepLit = ({ rgb, glow, albedo, p, n, rough, facing }) => {
  const out = vec3(rgb).toVar();
  // (in the upper water there is nothing to take away)
  If(p.y.lessThan(-D0), () => { out.assign(rgb.sub(glow).mul(deepLight(p.y.negate())).add(glow)); });
  If(D.torch.greaterThan(0.002), () => {
    const t = torchRay(p);
    const ndl = mix(float(1), max(dot(n, t.l.negate()), 0), facing);
    out.addAssign(albedo.mul(t.rgb).mul(ndl).mul(1 / Math.PI));
    // the torch sits next to the eye, so its glint is where the surface faces you
    const sh = clamp(float(1).sub(rough), 0, 1).mul(9).add(1).exp2();
    const spec = ndl.pow(sh).mul(sh.add(8).mul(0.04 / (8 * Math.PI))).mul(facing);
    out.addAssign(t.rgb.mul(spec).mul(ndl));
  });
  return out;
};

// ------------------------------------------------------------------------------------------- the CPU side
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** What the rest of the game reads (audio, the HUD, the deep life, tests): plain numbers, written each frame. */
export const DEEP = {
  depth: 0,
  light: [1, 1, 1],
  /** Luminance of the daylight left at the eye, 0..1. */
  level: 1,
  /** 0 shallow .. 1 dark. */
  deep: 0,
  gain: 1,
  torchOn: false,
  /** The torch's output now, 0..1. */
  torch: 0,
  /** Forced on or off with L; null follows the dark. */
  manual: null,
  /** A creature (or anything) shaking the torch: 0..1. */
  flicker: 0,
  layer: 0,
};

const ON_BELOW = 0.2, OFF_ABOVE = 0.3; // daylight level at which the torch comes on and goes off again
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), aim = new THREE.Vector3();
let switchAge = 10, wobble = 0, autoWas = false, settle = true;
const listeners = [];
/** cb('torch', { on, manual }) when the torch switches (manual: by the L key, not the dark). */
export const onDeep = (cb) => listeners.push(cb);

if (typeof addEventListener === 'function') {
  addEventListener('keydown', (e) => {
    // (L for the lamp: T is the time of day's time-lapse)
    if (e.code !== 'KeyL' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (DEEP.depth < 0.5) return;
    DEEP.manual = !DEEP.torchOn;
  });
}

/** Once a frame, before drawing: the eye's depth, the daylight there, the eye's adaptation and the torch. */
export function updateDepthLight(dt, time, camera, surfaceY = 0) {
  const depth = Math.max(0, surfaceY - camera.position.y);
  DEEP.depth = depth;
  lightAt(depth, DEEP.light);
  // the weather dims what reaches the deep as much as what reaches the reef
  const day = 0.35 * WS.sunVis + 0.65 * WS.skyLight;
  DEEP.level = lum(DEEP.light) * day;
  D.day.value = day;
  D.depth.value = depth;
  D.light.value.set(DEEP.light[0], DEEP.light[1], DEEP.light[2]);
  DEEP.deep = smooth(20, 170, depth);
  D.deep.value = DEEP.deep;

  // the torch: on in the dark, off in the light, with room between so it never chatters
  const auto = depth > 1 && (autoWas ? DEEP.level < OFF_ABOVE : DEEP.level < ON_BELOW);
  if (auto !== autoWas) { autoWas = auto; DEEP.manual = null; }
  if (depth < 0.5) DEEP.manual = null;
  const want = DEEP.manual ?? auto;
  if (want !== DEEP.torchOn) {
    DEEP.torchOn = want;
    switchAge = 0;
    for (const cb of listeners) cb('torch', { on: want, manual: DEEP.manual !== null });
  }
  switchAge += dt;
  // switching on: a stutter as the contact makes, then full; off is at once
  let out = DEEP.torchOn ? (switchAge < 0.05 ? 0.5 : switchAge < 0.09 ? 0.08 : switchAge < 0.16 ? 0.9 : switchAge < 0.2 ? 0.3 : 1) : 0;
  if (DEEP.flicker > 0) {
    wobble += dt * 40;
    const k = Math.sin(wobble * 1.7) * Math.sin(wobble * 0.73 + 1.3);
    out *= 1 - DEEP.flicker * (k > 0.2 ? 0.95 : 0.25);
    DEEP.flicker = Math.max(0, DEEP.flicker - dt * 0.6);
  }
  DEEP.torch = out;
  D.torch.value = out;

  // held in the right hand at the chest, aimed a little behind where you look
  camera.getWorldDirection(fwd);
  right.set(1, 0, 0).applyQuaternion(camera.quaternion);
  up.set(0, 1, 0).applyQuaternion(camera.quaternion);
  D.torchPos.value.copy(camera.position).addScaledVector(right, 0.2).addScaledVector(up, -0.24).addScaledVector(fwd, 0.15);
  aim.copy(camera.position).addScaledVector(fwd, 7).sub(D.torchPos.value).normalize();
  const lag = 1 - Math.exp(-dt * 9);
  if (dt <= 0) D.torchDir.value.copy(aim);
  else D.torchDir.value.lerp(aim, lag).normalize();

  // the eye: wide open in the dark, slowly; back to daylight faster
  // (the weather's own dimming is the post's to open up for: this is the depth's share)
  const target = Math.max(1, Math.min(2.5, Math.pow(1 / Math.max(lum(DEEP.light), 1e-4), 0.4)) * (DEEP.torchOn ? 0.75 : 1));
  const rate = target > DEEP.gain ? 1 / 3.2 : 1 / 1.4;
  if (settle || dt <= 0) { DEEP.gain = target; settle = false; } else DEEP.gain += (target - DEEP.gain) * (1 - Math.exp(-dt * rate));
  D.adapt.value = DEEP.gain;

  // the layers: a shimmer while you are in one
  let sh = 0;
  for (const L of LAYERS) sh = Math.max(sh, 1 - smooth(L.half * 0.3, L.half * 1.6, Math.abs(depth - L.depth)));
  DEEP.layer = sh;
  D.shimmer.value = sh;
  void time;
}

/** Settles the eye at once (teleports, fixed shots, tests). */
export function settleEye() { settle = true; }
