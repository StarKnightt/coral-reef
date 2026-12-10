// How a leaf takes the light, for the jungle's trees (jungle-material.js) and the plants of the floor
// (ground-material.js): wrapped round on the side the sun falls on, glowing yellow-green where it shines
// through from behind, a soft wax highlight, and the sky's light through it too (what makes a canopy glow
// overhead out of the sun). A material sets the three properties per pixel in its colorNode; wood and
// stone set leafThru to 0 and are lit plainly.
import * as THREE from 'three/webgpu';
import { BRDF_Lambert, diffuseColor, normalView, normalWorld, positionViewDirection, dot, clamp, normalize, pow, mix, float, vec3, property } from 'three/tsl';
import { uniforms } from '../render/optics.js';

/** Light through the leaf here, 0..1 (less where it has died). */
export const leafThru = property('float', 'LeafThru');
/** The wax, 0 dull .. 1 glossy (wetter in rain). */
export const leafGloss = property('float', 'LeafGloss');
/** The sun reaching it with no shadow map to say so (the crown's depth). */
export const leafShade = property('float', 'LeafShade');
/** Light through a leaf, as a share of the light on it: green leaves pass yellow-green. */
export const TRANS = vec3(0.62, 0.78, 0.2);

class LeafLight extends THREE.LightingModel {
  direct({ lightDirection, lightColor, reflectedLight }) {
    const thru = leafThru;
    const N = normalView, V = positionViewDirection;
    const ndl = dot(N, lightDirection);
    const wrapK = thru.mul(0.4);
    const wrap = clamp(ndl.add(wrapK).div(wrapK.add(1)), 0, 1);
    const sun = lightColor.mul(leafShade);
    reflectedLight.directDiffuse.addAssign(sun.mul(wrap).mul(BRDF_Lambert({ diffuseColor: diffuseColor.rgb })));
    // through the leaf: the light falling on its far side, most of it looking straight into the sun
    const behind = clamp(ndl.negate(), 0, 1);
    const back = clamp(dot(V, lightDirection).negate(), 0, 1);
    const back2 = back.mul(back);
    const glow = behind.mul(0.55).add(back2.mul(back2).mul(0.75)).add(0.05).mul(thru);
    reflectedLight.directDiffuse.addAssign(sun.mul(diffuseColor.rgb).mul(TRANS).mul(glow));
    // the wax: broad and faint on a dull leaf, tighter and brighter on a glossy one
    const gloss = leafGloss;
    const Hn = normalize(lightDirection.add(V));
    const shin = mix(float(10), float(90), gloss);
    const f1 = float(1).sub(clamp(dot(V, Hn), 0, 1)), f2 = f1.mul(f1);
    const fres = f2.mul(f2).mul(f1).mul(0.96).add(0.04);
    const spec = pow(clamp(dot(N, Hn), 0, 1), shin).mul(shin.add(8).mul(1 / (8 * Math.PI))).mul(fres).mul(clamp(ndl, 0, 1)).mul(gloss.mul(1.6).add(0.1));
    reflectedLight.directSpecular.addAssign(sun.mul(spec));
  }

  indirect(builder) {
    const { ambientOcclusion, irradiance, reflectedLight } = builder.context;
    reflectedLight.indirectDiffuse.addAssign(irradiance.mul(BRDF_Lambert({ diffuseColor })));
    // the sky through the leaf: seen from below, a leaf's far side faces the open sky
    const far = mix(uniforms.airGroundFill, uniforms.airSkyFill, normalWorld.y.mul(-0.5).add(0.5));
    reflectedLight.indirectDiffuse.addAssign(far.mul(diffuseColor.rgb).mul(TRANS).mul(leafThru).mul(1.4));
    reflectedLight.indirectDiffuse.mulAssign(ambientOcclusion);
  }
}

/** A Lambert material lit as a leaf; its colorNode must set leafThru, leafGloss and leafShade. */
export class LeafMaterial extends THREE.MeshLambertNodeMaterial {
  setupLightingModel() { return new LeafLight(); }
}
