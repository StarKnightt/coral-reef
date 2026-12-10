// The stars and the odd shooting star. A catalogue made up once from a seed but with the sky's real numbers:
// many times more faint stars than bright ones (each magnitude about three times as many as the one before),
// the faint ones crowding toward the Milky Way, colours from the temperatures of real stars (most a little
// warm of white, a few blue-white, a few orange). Each star is a point a pixel or two across, drawn over the
// sky with the stars' turning frame (daylight.js); near the horizon the thicker air dims and reddens them and
// they twinkle hard, overhead they hardly do. Cloud, rain and moonlight hide them as they hide the real ones.
// Under them the haze: several times as many stars again, each too faint to pick out, laid along the Milky Way
// by its own shape (sky.js: denser toward the centre, missing in the dust lanes), so the band reads grainy
// with stars rather than as a smooth cloud.
//
// Two draws (and none at all by day, or with the eye under water).
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, uniform, varying, vec3, vec4, float, exp, pow, sin, max, min, mix, smoothstep, dot, select, normalize,
  cameraPosition, cameraViewMatrix, cameraProjectionMatrix, cross,
} from 'three/tsl';
import { rng, fbm3 } from '../core/noise.js';
import { uniforms as optics } from '../render/optics.js';
import { W, WS } from './weather-uniforms.js';
import { starCover, GAL_POLE, GAL_CENTRE, GAL_SIDE, galaxy } from './sky.js';

/** Stars sit on a sphere this far out: beyond every island, inside the camera's far plane. */
const R = 3800;

/** A star's colour from its temperature (a fit to the black body), in linear light, of unit luminance. */
function kelvin(T) {
  const t = T / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  const c = new THREE.Color().setRGB(Math.min(255, Math.max(0, r)) / 255, Math.min(255, Math.max(0, g)) / 255, Math.min(255, Math.max(0, b)) / 255, THREE.SRGBColorSpace);
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return c.multiplyScalar(1 / Math.max(1e-3, l));
}

function catalogue(count, seed) {
  const r = rng(seed);
  const star = new Float32Array(count * 4), tint = new Float32Array(count * 4);
  // magnitudes from -1.5 to 7 with N(<m) growing as 10^(0.5 m)
  const A = Math.pow(10, -0.75), B = Math.pow(10, 3.5);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const m = 2 * Math.log10(A + r() * (B - A));
    // faint stars crowd toward the galactic plane; the bright ones are near us and lie anywhere
    for (;;) {
      const z = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z);
      v.set(s * Math.cos(a), z, s * Math.sin(a));
      const b = Math.asin(Math.abs(v.dot(GAL_POLE)));
      const crowd = 1 + 2.4 * Math.exp(-((b / 0.3) ** 2)) * Math.min(1, Math.max(0, (m - 2.5) / 3));
      if (r() * 3.4 < crowd) break;
    }
    star.set([v.x, v.y, v.z, m], i * 4);
    // B-V colour index: mostly 0.3..1.2, the brightest more often hot and blue
    const bv = Math.min(1.9, Math.max(-0.3, 0.62 + r.gauss() * 0.38 - (m < 2 ? 0.25 : 0)));
    const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
    const c = kelvin(T);
    // the eye sees little colour in faint stars
    const sat = 0.35 + 0.5 * Math.min(1, Math.max(0, (3.5 - m) / 4));
    tint.set([1 + (c.r - 1) * sat, 1 + (c.g - 1) * sat, 1 + (c.b - 1) * sat, r()], i * 4);
  }
  return { star, tint };
}

/**
 * The Milky Way's unresolved stars: placed along the band in proportion to its glow (sky.js), thinned in the
 * dust lanes, a little warm toward the centre and cool out along the arms. w is each one's share of light.
 */
function haze(count, seed) {
  const r = rng(seed);
  const star = new Float32Array(count * 4), tint = new Float32Array(count * 4);
  const v = new THREE.Vector3();
  const peak = (galaxy.core(0) * 1.25 + 0.25) * galaxy.width(galaxy.core(0));
  for (let i = 0; i < count; i++) {
    let l, b, core;
    for (;;) {
      l = (r() * 2 - 1) * Math.PI;
      core = galaxy.core(l);
      // as many along each stretch as its glow has light: brightness times width
      if (r() * peak > (core * 1.25 + 0.25) * galaxy.width(core)) continue;
      // across: mostly the band's own fall-off, a few in its wide faint skirt
      b = r.gauss() * galaxy.width(core) * (r() < 0.82 ? 0.71 : 1.8);
      if (Math.abs(b) > 0.95 || r() < galaxy.lanes(l, b) * 1.15) continue;
      const cb = Math.sqrt(1 - b * b);
      v.copy(GAL_CENTRE).multiplyScalar(Math.cos(l) * cb).addScaledVector(GAL_SIDE, Math.sin(l) * cb).addScaledVector(GAL_POLE, b);
      // gathered into star clouds, thick in some places and thin in others (in 3D, so there is no seam)
      const cloud = 0.3 + Math.min(1, Math.max(0, (fbm3(v.x * 4.5, v.y * 4.5, v.z * 4.5) + 0.22) / 0.5));
      if (r() * 1.3 > cloud) continue;
      break;
    }
    // most barely there, a few just bright enough to catch: the grain
    const u = r();
    star.set([v.x, v.y, v.z, 0.22 + 0.78 * u * u * u], i * 4);
    const warm = Math.min(1, core * 0.75) * 0.8 + r.range(-0.15, 0.15);
    tint.set([0.82 + 0.2 * warm, 0.86 + 0.02 * warm, 1.0 - 0.3 * warm, 0], i * 4);
  }
  return { star, tint };
}

export function createNightSky({ count = 7000, seed = 4242 } = {}) {
  const group = new THREE.Group();
  group.name = 'night-sky';

  // ---- the stars
  const { star, tint } = catalogue(count, seed);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('iStar', new THREE.InstancedBufferAttribute(star, 4));
  g.setAttribute('iTint', new THREE.InstancedBufferAttribute(tint, 4));
  g.instanceCount = count;
  const toWorld = uniform(new THREE.Matrix3());
  const pixel = uniform(new THREE.Vector2(1 / 960, 1 / 540)); // 2 / drawing buffer size
  const iStar = attribute('iStar', 'vec4'), iTint = attribute('iTint', 'vec4');
  const corner = attribute('position', 'vec3').xy;

  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  mat.fog = false;
  const dirW = toWorld.mul(iStar.xyz);
  const sinAlt = dirW.y;
  // the thicker air low down: dimmer (a quarter of a magnitude per air mass), redder, and twinkling hard
  const airmass = float(1).div(max(sinAlt, 0).add(0.035)).min(30);
  const low = smoothstep(0.4, 0.02, sinAlt);
  const t = optics.time;
  const twinkle = sin(t.mul(float(7.3).add(iTint.w.mul(9))).add(iTint.w.mul(40))).mul(0.6)
    .add(sin(t.mul(float(13.1).add(iTint.w.mul(5))).add(iTint.w.mul(91))).mul(0.4)).mul(float(0.06).add(low.mul(0.55)));
  const mag = iStar.w.add(airmass.sub(1).mul(0.22)).add(twinkle);
  const shown = smoothstep(W.starLimit.add(0.6), W.starLimit.sub(0.5), mag)
    .mul(smoothstep(-0.01, 0.04, sinAlt)).mul(float(1).sub(starCover(dirW)));
  // a first-magnitude star at full brightness peaks well above the sky; a sixth just shows on a dark night
  // (the eye squeezes six magnitudes, a factor of 250, into much less: the faint ones are lifted)
  const flux = pow(float(10), mag.sub(1).mul(-0.24)).mul(2.2).mul(shown);
  const colour = iTint.xyz.mul(mix(vec3(1), vec3(1.0, 0.82, 0.62), low.mul(0.8)));
  const vFlux = varying(colour.mul(flux), 'vStarFlux');
  const sizePx = float(1.25).add(min(max(float(1.6).sub(mag.mul(0.38)), 0), 1.7));
  mat.vertexNode = Fn(() => {
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(cameraPosition.add(dirW.mul(R)), 1)));
    const placed = vec4(clip.xy.add(corner.mul(pixel).mul(sizePx).mul(clip.w)), clip.zw);
    // a star that is not shown is put off screen: no pixels shaded for it
    return select(shown.greaterThan(0.002), placed, vec4(2, 2, 2, 1));
  })();
  mat.colorNode = Fn(() => {
    const k = exp(dot(corner, corner).mul(-3.4));
    return vFlux.mul(k);
  })();
  mat.opacityNode = float(1);
  const stars = new THREE.Mesh(g, mat);
  stars.name = 'stars';
  stars.frustumCulled = false;
  stars.renderOrder = -1;
  stars.matrixAutoUpdate = false;
  group.add(stars);

  // ---- the haze of faint stars in the Milky Way: tiny soft points, each a small share of the band's light
  const hazeCount = count * 6;
  const H = haze(hazeCount, seed + 7);
  const hg = new THREE.InstancedBufferGeometry();
  hg.setAttribute('position', g.getAttribute('position'));
  hg.setIndex(g.getIndex());
  hg.setAttribute('iStar', new THREE.InstancedBufferAttribute(H.star, 4));
  hg.setAttribute('iTint', new THREE.InstancedBufferAttribute(H.tint, 4));
  hg.instanceCount = hazeCount;
  const hmat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  hmat.fog = false;
  // like the glow it lies over: lost to moonlight and twilight, and low down in the thick air
  const hShown = smoothstep(2.5, 6, W.starLimit).mul(smoothstep(0.0, 0.22, sinAlt)).mul(float(1).sub(starCover(dirW)));
  const hFlux = varying(iTint.xyz.mul(iStar.w).mul(hShown).mul(0.046).mul(mix(vec3(1), vec3(1.0, 0.85, 0.7), low.mul(0.6))), 'vHazeFlux');
  hmat.vertexNode = Fn(() => {
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(cameraPosition.add(dirW.mul(R)), 1)));
    const placed = vec4(clip.xy.add(corner.mul(pixel).mul(1.6).mul(clip.w)), clip.zw);
    return select(hShown.greaterThan(0.01), placed, vec4(2, 2, 2, 1));
  })();
  hmat.colorNode = Fn(() => hFlux.mul(exp(dot(corner, corner).mul(-3.4))))();
  hmat.opacityNode = float(1);
  const dust = new THREE.Mesh(hg, hmat);
  dust.name = 'star-haze';
  dust.frustumCulled = false;
  dust.renderOrder = -1;
  dust.matrixAutoUpdate = false;
  group.add(dust);

  // ---- a shooting star: one streak at a time, head bright, tail fading
  const mg = new THREE.BufferGeometry();
  mg.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, 1, 0, 1, -1, 0], 3));
  mg.setIndex([0, 2, 1, 0, 3, 2]);
  const head = uniform(new THREE.Vector3(0, 1, 0)), tail = uniform(new THREE.Vector3(0, 1, 0));
  const glow = uniform(0), pxAngle = uniform(0.001);
  const along = attribute('position', 'vec3').x, side = attribute('position', 'vec3').y;
  const mmat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  mmat.fog = false;
  mmat.positionNode = Fn(() => {
    const d = normalize(mix(tail, head, along));
    const across = normalize(cross(head.sub(tail), d));
    return cameraPosition.add(d.mul(R)).add(across.mul(side).mul(pxAngle.mul(R).mul(float(1.1).add(along.mul(0.8)))));
  })();
  mmat.colorNode = vec3(0.85, 0.92, 1.0).mul(glow).mul(pow(along, 2.2)).mul(exp(side.mul(side).mul(-2.5))).mul(float(1).sub(starCover(head)));
  mmat.opacityNode = float(1);
  const meteor = new THREE.Mesh(mg, mmat);
  meteor.name = 'meteor';
  meteor.frustumCulled = false;
  meteor.visible = false;
  group.add(meteor);

  const r = rng(seed + 1);
  const fall = { t: -1, life: 1, from: new THREE.Vector3(), to: new THREE.Vector3(), wait: 12 };
  const size = new THREE.Vector2(), axis = new THREE.Vector3(), tmp = new THREE.Vector3();
  const q = new THREE.Quaternion();

  return {
    group,
    stars,
    meteor,
    /** Puts a shooting star across the sky now (tools). */
    shoot() { fall.wait = 0; },
    update(dt, camera, renderer, rotation) {
      const dark = W.night.value > 0.02 && W.starLimit.value > -1.5;
      group.visible = dark && camera.position.y > -0.4;
      if (!group.visible) return;
      toWorld.value.copy(rotation);
      renderer.getDrawingBufferSize(size);
      pixel.value.set(2 / Math.max(1, size.x), 2 / Math.max(1, size.y));
      pxAngle.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, size.y);
      // shooting stars: one every half minute or so on a dark night
      if (fall.t < 0) {
        fall.wait -= dt;
        if (fall.wait <= 0 && W.starLimit.value > 3.5 && WS.cloud < 0.7) {
          const az = r() * Math.PI * 2, alt = 0.35 + r() * 0.8;
          fall.from.set(Math.cos(az) * Math.cos(alt), Math.sin(alt), Math.sin(az) * Math.cos(alt));
          // mostly downward, at a slant
          axis.set(Math.cos(az + Math.PI / 2), 0, Math.sin(az + Math.PI / 2)).applyAxisAngle(tmp.copy(fall.from), r.range(-0.9, 0.9));
          q.setFromAxisAngle(axis, r.range(0.1, 0.3));
          fall.to.copy(fall.from).applyQuaternion(q);
          if (fall.to.y > fall.from.y) { tmp.copy(fall.to); fall.to.copy(fall.from); fall.from.copy(tmp); }
          fall.t = 0;
          fall.life = r.range(0.35, 0.9);
          fall.peak = r.range(0.5, 2.2);
          fall.wait = r.range(10, 50);
        }
      }
      if (fall.t >= 0) {
        fall.t += dt;
        const k = fall.t / fall.life;
        if (k >= 1) { fall.t = -1; meteor.visible = false; }
        else {
          meteor.visible = true;
          // the head runs along the path; the tail lags a third of it behind
          head.value.copy(fall.from).lerp(fall.to, Math.min(1, k * 1.1)).normalize();
          tail.value.copy(fall.from).lerp(fall.to, Math.max(0, k * 1.1 - 0.35)).normalize();
          glow.value = fall.peak * Math.sin(Math.PI * Math.min(1, k)) * Math.min(1, (W.starLimit.value - 3.5) / 2);
        }
      }
    },
  };
}
