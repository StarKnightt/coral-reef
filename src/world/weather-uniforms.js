// The weather as every shader and system sees it: one set of uniforms and a plain-number mirror, both written
// once a frame by weather.js and read by everything that reacts (sea, sky, light, trees, grass, rain, boat).
// A leaf module with no imports of its own, so any material can read it without import cycles.
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';

/** The trade wind's quarter: the way the air moves (toward +x, a little +z), as the islands were planted for. */
export const TRADE_ANGLE = Math.atan2(0.42, 0.9);

export const W = {
  /** Mean wind at the surface, m/s, the way the air is moving (x, z). */
  wind: uniform(new THREE.Vector2(Math.cos(TRADE_ANGLE) * 4.5, Math.sin(TRADE_ANGLE) * 4.5)),
  windSpeed: uniform(4.5),
  /** Gust strength where you are, 0..1 (the field itself moves across the world: see weather-wind.js). */
  gust: uniform(0.5),
  rain: uniform(0),
  cloud: uniform(0.15),
  storm: uniform(0),
  /** How wet the ground is: rises in rain, dries after. */
  wet: uniform(0),
  /** Lightning's light right now, 0..1. */
  flash: uniform(0),

  // ---- for the shaders that react (not part of the public shape, but read freely)
  /** How far the gust field has been carried by the wind, metres. */
  gustOffset: uniform(new THREE.Vector2()),
  /** How much gusts swing the wind about its mean: 0.25 on a fair day, 0.8 in a storm. */
  gustiness: uniform(0.3),
  /** Leaf flutter phase, integrated so a change in the wind never jumps it. */
  flutter: uniform(0),
  /** Sea state 0 (glassy) .. 1 (storm sea). */
  sea: uniform(0.1),
  /** Fraction of the sea in whitecaps, about 0 .. 0.25. */
  whitecap: uniform(0),
  /** How far the cloud layer has drifted, in sky-plane units. */
  cloudDrift: uniform(new THREE.Vector2()),
  /** Direction toward the last lightning strike (for lighting the clouds around it). */
  flashDir: uniform(new THREE.Vector3(0, 0.2, -1).normalize()),
  /** Direct sun getting through the cloud, 0..1. */
  sunVis: uniform(1),
  /** Light from the sky dome compared with a clear day, 0..1. */
  skyLight: uniform(1),
  /** Rain haze 0..1: thickens the air and greys the horizon. */
  haze: uniform(0),

  // ---- the time of day (daylight.js). By day: night 0, dusk 0, daySky 1, sunUp 1, and the sky is as it was.
  /** Toward the real sun, wherever it is (uniforms.sunDir is the key light: the moon at night). */
  sunTrue: uniform(new THREE.Vector3(0.44, 0.87, 0.2).normalize()),
  moonDir: uniform(new THREE.Vector3(0, -1, 0)),
  /** How bright the moon's lit face is drawn, 0 (set, or lost in daylight) .. 1. */
  moonLight: uniform(0),
  /** 0 by day .. 1 once the sky is fully dark. */
  night: uniform(0),
  /** The sky dome's light for the time of day alone, 1 by day (W.skyLight is this times the cloud's). */
  dome: uniform(1),
  /** How much of the key light's disc the cloud lets through, whatever the key's own level (the moon's glitter on the sea). */
  glitter: uniform(1),
  /** Twilight's glow: 0 by day and at night, about 1 around sunset and dawn. */
  dusk: uniform(0),
  /** How much of the day sky's colour is left (1 by day). */
  daySky: uniform(1),
  /** The sun's disc above the horizon, 0..1. */
  sunUp: uniform(1),
  /** World direction to celestial (the stars' frame: y is the pole). */
  starRot: uniform(new THREE.Matrix3()),
  /** The faintest star that shows (magnitude): below -2 none, about 6 on a dark night. */
  starLimit: uniform(-5),
};

/** Plain numbers, the same values as the uniforms, for code on the CPU. */
export const WS = {
  wind: { x: W.wind.value.x, z: W.wind.value.y, speed: 4.5, angle: TRADE_ANGLE },
  gust: 0.5,
  gustiness: 0.3,
  rain: 0,
  cloud: 0.15,
  storm: 0,
  wet: 0,
  sea: 0.1,
  flash: 0,
  sunVis: 1,
  skyLight: 1,
  haze: 0,
  /** 0..1, 1 on a clear day; about 0.25 in a downpour. */
  visibility: 1,
  /** The time of day, hours (daylight.js), and how dark it is, 0 by day .. 1 at night. */
  hour: 12,
  night: 0,
};
