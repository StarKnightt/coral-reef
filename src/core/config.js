// One place for the numbers every system has to agree on: the sun, the water and the page's URL flags.
import * as THREE from 'three/webgpu';
import { pick } from './governor.js';

const q = new URLSearchParams(location.search);

export const FLAGS = {
  hud: q.get('hud') !== '0',
  cam: q.get('cam'),
  record: q.has('record'),
  debug: q.has('debug'),
  quality: q.get('q'), // 'low' | 'mid' | 'high' | 'ultra' overrides the automatic choice
  scale: q.get('scale'), // a fixed resolution scale (0.5 .. 1): switches the frame-rate governor off
  show: q.get('show'),
  gpuTime: q.has('gputime'), // time every pass on the GPU itself (scripts/gputime.mjs)
  governor: q.has('governor'), // run the frame-rate governor even under a script (scripts/governor.mjs)
};

/**
 * The number every island grows from. A new one on each visit, so no two visits find the same archipelago;
 * ?seed=1234 brings one back. Scripts driving the page (tests, screenshots, the recorder) get a fixed one,
 * or nothing they measure could be compared.
 */
export const SEED = (() => {
  const asked = Number.parseInt(q.get('seed') ?? '', 10);
  if (Number.isFinite(asked)) return asked >>> 0;
  if (navigator.webdriver || q.has('record')) return 7;
  return (crypto.getRandomValues(new Uint32Array(1))[0] % 999983) + 1;
})();

export const IS_TOUCH = matchMedia('(pointer: coarse)').matches || q.has('touch');

/** Direction toward the sun: high late morning, from the right and a little behind the first frame. */
export const SUN_DIR = new THREE.Vector3(0.44, 0.87, 0.2).normalize();

export const WATER_LEVEL = 0;

/** Objects on this layer are drawn into the sun's shadow map and nowhere else. */
export const SHADOW_LAYER = 1;

/**
 * Four levels of quality. What a level fixes is everything that cannot change once the world is built: shadow
 * and caustic sizes, how many fish and particles, how far plants are drawn. What is left to the frame-rate
 * governor (main.js) is the resolution, between `minScale` and 1 of the level's pixel budget, and the frame
 * rate, capped at `fps` (0 = whatever the screen does) so a phone with a 120 Hz screen does not cook itself.
 *   ultra  a desktop with a strong graphics card, by choice (?q=ultra) or when the machine looks the part
 *   high   desktops and laptops
 *   mid    recent, strong phones and tablets
 *   low    every other phone
 * `mid` and `ultra` start from `high` and change what is listed, so a key added to `high` reaches them too.
 */
const high = { shadow: 2048, beamSteps: 28, snow: 5000, school: 1, causticSize: 1024, maxPixels: 2560 * 1440, lodNear: 10, lodMid: 24, density: 1, msaa: 4 , fps: 0, minScale: 0.6, plantRange: 1 };
const low = { shadow: 1024, beamSteps: 14, snow: 1800, school: 0.55, causticSize: 512, maxPixels: 1280 * 720, lodNear: 6, lodMid: 15, density: 0.6, msaa: 4 , fps: 60, minScale: 0.62, plantRange: 0.62 };
// Weather and water (world/weather.js, world/surface.js). Any number works: 0 is off or cheapest, more is more.
Object.assign(high, {
  rain: 2, // rain streaks: 4200 drops per level (0: no streaks; rain is still haze, wet ground and rings on the sea)
  water: 2, // sea surface: 0 blends over the frame (no copy of it), 1 refracts what is below, 2 more ripple detail
  foam: 2, // foam on the sea: 0 none, 1 shore and whitecaps, 2 adds lace, wakes, rain rings and streaks
});
Object.assign(low, {
  rain: 1, // rain streaks: 4200 drops per level (0: no streaks; rain is still haze, wet ground and rings on the sea)
  water: 0, // sea surface: 0 blends over the frame (no copy of it), 1 refracts what is below, 2 more ripple detail
  foam: 1, // foam on the sea: 0 none, 1 shore and whitecaps, 2 adds lace, wakes, rain rings and streaks
});
// The jungle (world/jungle*.js). landShadow: 0 none (the shade under trees is painted), 1 sun shadows in a box
// round you, 2 a wider and sharper box. treeDetail: 0..2, how many shapes a species has and how full they are.
// impostor: pixels a side of each captured view of a far tree (0: no far trees). treeNear / treeMid: metres out
// to which trees are drawn whole, then simplified, then as impostors.
Object.assign(high, { landShadow: 2, treeDetail: 2, impostor: 160, treeNear: 36, treeMid: 130 });
Object.assign(low, { landShadow: 0, treeDetail: 0, impostor: 96, treeNear: 20, treeMid: 64 });
// Sound (audio/*). audio: 0 a 2 s music hall and no room reverb, echoes or rain plinks, 12 music voices;
// 1 a 2.8 s hall, the rooms and echoes, 20 voices; 2 a 3.6 s hall, fuller pads and rain, 28 voices.
Object.assign(high, { audio: 2 });
Object.assign(low, { audio: 0 });
export const QUALITY = {
  ultra: { ...high, shadow: 4096, beamSteps: 40, snow: 8000, maxPixels: 3840 * 2160, lodNear: 14, lodMid: 32, plantRange: 1.25, impostor: 192, treeNear: 46, treeMid: 170 },
  high,
  mid: { ...high, shadow: 1536, beamSteps: 20, snow: 3000, school: 0.75, causticSize: 512, maxPixels: 1600 * 900, lodNear: 8, lodMid: 19, density: 0.8, fps: 60, minScale: 0.62, plantRange: 0.8 },
  low,
};
// phones on `mid` blend the sea over the frame like `low` (the copy refraction needs is what costs most on a phone),
// with no lace and half the rain
Object.assign(QUALITY.mid, { rain: 1, water: 0, foam: 1 });
Object.assign(QUALITY.mid, { landShadow: 1, treeDetail: 1, impostor: 128, treeNear: 28, treeMid: 96 });
Object.assign(QUALITY.mid, { audio: 1 });

export function pickQuality() {
  if (FLAGS.quality in QUALITY) return FLAGS.quality;
  const cores = navigator.hardwareConcurrency || 4, memory = navigator.deviceMemory || 4;
  // scripts that measure get one fixed level, whatever machine they run on
  const phone = cores >= 8 && memory >= 8 ? 'mid' : 'low';
  if (navigator.webdriver) return IS_TOUCH ? phone : 'high';
  // a guess from the hardware the first time; after that, from how the last visit actually ran (governor.js)
  const guess = IS_TOUCH ? phone : cores >= 12 && memory >= 8 && (window.devicePixelRatio || 1) <= 2 ? 'ultra' : 'high';
  return pick(guess, { touch: IS_TOUCH });
}

/** The level this visit runs at. */
export const TIER_NAME = pickQuality();
export const TIER = QUALITY[TIER_NAME];
