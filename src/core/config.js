// One place for the numbers every system has to agree on: the sun, the water and the page's URL flags.
import * as THREE from 'three/webgpu';

const q = new URLSearchParams(location.search);

export const FLAGS = {
  hud: q.get('hud') !== '0',
  cam: q.get('cam'),
  record: q.has('record'),
  debug: q.has('debug'),
  quality: q.get('q'), // 'low' | 'high' overrides the automatic choice
  show: q.get('show'),
};

export const IS_TOUCH = matchMedia('(pointer: coarse)').matches || q.has('touch');

/** Direction toward the sun: high late morning, from the right and a little behind the first frame. */
export const SUN_DIR = new THREE.Vector3(0.44, 0.87, 0.2).normalize();

export const WATER_LEVEL = 0;

/** Objects on this layer are drawn into the sun's shadow map and nowhere else. */
export const SHADOW_LAYER = 1;

/**
 * Phones and weak GPUs get smaller shadows, fewer beam steps and particles, and a smaller pixel budget: a phone
 * held sideways (844x390 at 3x) draws at about 1.7x, 0.9 megapixels, not the 2x and 1.3 megapixels a 1600x900
 * budget allowed. Never a lower resolution than 1x.
 */
export function pickQuality() {
  if (FLAGS.quality === 'low') return 'low';
  if (FLAGS.quality === 'high') return 'high';
  if (IS_TOUCH) return 'low';
  return 'high';
}

export const QUALITY = {
  high: { shadow: 2048, beamSteps: 28, snow: 5000, school: 1, causticSize: 1024, maxPixels: 2560 * 1440, lodNear: 10, lodMid: 24, density: 1, msaa: 4 },
  low: { shadow: 1024, beamSteps: 14, snow: 1800, school: 0.55, causticSize: 512, maxPixels: 1280 * 720, lodNear: 6, lodMid: 15, density: 0.6, msaa: 4 },
};
