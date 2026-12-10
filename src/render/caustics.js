// Caustics made the way water makes them: a fine grid of sun rays is refracted through a moving wave field
// and splatted where it lands. Where rays crowd together the floor is bright (area before / area after),
// which gives the thin, folding net of real shallow water. The result tiles, and is sampled by the sun light.
import * as THREE from 'three/webgpu';
import { Fn, uniform, vec2, vec3, vec4, positionGeometry, varying, dFdx, dFdy, abs, cos, float } from 'three/tsl';
import { rng } from '../core/noise.js';
import { uniforms } from './optics.js';
import { D } from './depth-light.js';
import { W } from '../world/weather-uniforms.js';

export function createCaustics({ size = 1024 } = {}) {
  const uTime = uniform(0);

  const target = new THREE.RenderTarget(size, size, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  target.texture.wrapS = target.texture.wrapT = THREE.RepeatWrapping;
  target.texture.anisotropy = 4;

  // Integer wave vectors so the pattern tiles. `bend` is how far a wave's slope moves a ray, relative to
  // its own wavelength: near 1/(2π) it focuses to a line.
  const r = rng(1234);
  const waves = [];
  const spec = [[2, 0.2], [3, 0.27], [4, 0.31], [5, 0.28], [6, 0.22], [7, 0.18], [9, 0.14], [11, 0.1]];
  let angle = 0.4;
  for (const [k, bend] of spec) {
    angle += 2.399963; // golden angle: no two waves line up
    const kx = Math.round(Math.cos(angle) * k), ky = Math.round(Math.sin(angle) * k);
    const kk = Math.hypot(kx, ky) || 1;
    waves.push({ kx, ky, amp: bend / (Math.PI * 2 * kk), kk, w: Math.sqrt(kk) * 1.55, p: r() * Math.PI * 2 });
  }

  const displaced = Fn(([p]) => {
    let off = vec2(0);
    for (const wv of waves) {
      const ph = p.x.mul(wv.kx).add(p.y.mul(wv.ky)).mul(Math.PI * 2).add(uTime.mul(wv.w)).add(wv.p);
      off = off.add(vec2(wv.kx / wv.kk, wv.ky / wv.kk).mul(cos(ph).mul(wv.amp)));
    }
    // a rougher sea focuses the light into a tighter, busier net
    return p.add(off.mul(W.sea.mul(0.3).add(0.95)));
  });

  // The grid reaches past the tile so rays from outside can land inside it.
  const margin = 0.16;
  const cells = size >= 1024 ? 420 : 260;
  const geometry = new THREE.PlaneGeometry(1 + margin * 2, 1 + margin * 2, cells, cells);
  geometry.translate(0.5, 0.5, 0);

  const material = new THREE.NodeMaterial();
  material.side = THREE.DoubleSide;
  material.transparent = true;
  material.blending = THREE.AdditiveBlending;
  material.depthTest = false;
  material.depthWrite = false;
  material.fog = false;

  const source = positionGeometry.xy;
  material.positionNode = vec3(displaced(source), 0);
  const vSource = varying(source);
  material.fragmentNode = Fn(() => {
    const dx = dFdx(vSource), dy = dFdy(vSource);
    const area = abs(dx.x.mul(dy.y).sub(dx.y.mul(dy.x)));
    const intensity = area.mul(float(size * size)).min(9);
    return vec4(vec3(intensity), 1);
  })();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  const black = new THREE.Color(0, 0, 0);
  const previous = new THREE.Color();

  return {
    texture: target.texture,
    render(renderer, time) {
      // under thick cloud or in heavy rain there are no caustics to draw (optics.js fades them out), nor where
      // everything in sight is past the depth they reach
      if (uniforms.causticStrength.value < 0.01 || D.depth.value > 45) return;
      uTime.value = time;
      const prevTarget = renderer.getRenderTarget();
      renderer.getClearColor(previous);
      const prevAlpha = renderer.getClearAlpha();
      renderer.setClearColor(black, 1);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(previous, prevAlpha);
    },
  };
}
