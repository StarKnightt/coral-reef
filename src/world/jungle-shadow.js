// The sun's shadow box on land, shared between the lights (render/lights.js, which moves it) and the jungle
// (jungle.js, which keeps the trees that can cast into it in the shadow map). Above the water, on tiers with
// TIER.landShadow, the one sun shadow map covers a wider box round the walker; under water it is the reef's.
import * as THREE from 'three/webgpu';
import { TIER } from '../core/config.js';

export const LAND_SHADOW = {
  /** Half the box's width in metres (0: no shadows on land, the shade under trees is painted). */
  box: [0, 30, 46][TIER.landShadow ?? 0] ?? 0,
  /** True while the box is on land duty (the eye above the water). */
  on: false,
  /** Where the box is (its middle, on the ground ahead of the eye). */
  centre: new THREE.Vector3(),
};
