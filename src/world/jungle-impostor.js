// Pictures of the real trees, for drawing them far off (impostors): each shape photographed orthographically
// from VIEWS bearings round it on two rings, level and from RING_UP above, and once from straight above, into
// two atlases: its colour (albedo with its own shade, premultiplied by coverage) and its normals (with how
// much light its leaves let through). The far trees (jungle-material.js impostorMaterial) pick the ring nearest
// the eye's height and the two views either side of its bearing, and light them as the meshes are lit, so a
// tree changes from mesh to picture without changing colour or shape, seen from the beach or from the air.
//
// Each picture is taken with multisampling into a small frame and copied into the atlas (the atlases
// themselves are single-sampled). A few shapes a frame once the shapes exist; until then far trees are not drawn.
import * as THREE from 'three/webgpu';
import { captureMaterial } from './jungle-material.js';

export const VIEWS = 6;
/** The elevated ring's height above the horizon, radians. */
export const RING_UP = (40 * Math.PI) / 180;
export const PER = VIEWS * 2 + 1;

/** A picture's frame on its ring: the ortho half-extents across and up (see impostorMaterial, which matches them). */
export function frameOf(R, y0, y1, ring) {
  const hh = (y1 - y0) / 2;
  if (ring === 2) return { w: R, h: R };
  const e = ring ? RING_UP : 0;
  return { w: R, h: hh * Math.cos(e) + R * Math.sin(e) };
}

/**
 * shapes: [{ geometry (BufferGeometry with position, normal, uv, aCol, aWind), bounds: { y0, y1, r } }].
 * Returns { colour, normal, cols, rows, first(i) -> first cell of shape i, step(renderer, budgetMs) -> done? }.
 */
export function createImpostors(shapes, atlas, frame) {
  const cols = Math.max(1, Math.floor(4096 / frame));
  const rows = Math.ceil((shapes.length * PER) / cols);
  const W = cols * frame, H = rows * frame;
  const target = (w, h, colorSpace, samples, mips) => {
    const rt = new THREE.RenderTarget(w, h, { samples, type: THREE.UnsignedByteType, depthBuffer: samples > 0 });
    const t = rt.texture;
    t.colorSpace = colorSpace;
    t.generateMipmaps = mips;
    t.mipmapsAutoUpdate = false; // made once, when every picture is in (see step)
    t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    return rt;
  };
  const atlases = { albedo: target(W, H, THREE.SRGBColorSpace, 0, true), normal: target(W, H, THREE.NoColorSpace, 0, true) };
  const shots = { albedo: target(frame, frame, THREE.SRGBColorSpace, 4, false), normal: target(frame, frame, THREE.NoColorSpace, 4, false) };
  const scene = new THREE.Scene();
  const mats = { albedo: captureMaterial(atlas, 'albedo'), normal: captureMaterial(atlas, 'normal') };
  const mesh = new THREE.Mesh(shapes[0].geometry, mats.albedo);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const sizes = shapes.map(({ bounds: b }) => ({ R: b.r * 1.04 + 0.05, y0: Math.min(0, b.y0) - 0.1, y1: b.y1 * 1.02 + 0.05 }));
  let next = 0, cleared = false;
  const saved = { col: new THREE.Color() };
  const at = new THREE.Vector2();
  const clear = { albedo: new THREE.Color(0, 0, 0), normal: new THREE.Color(0.5, 0.5, 0.5) };

  function shoot(renderer, i) {
    const s = sizes[i];
    mesh.geometry = shapes[i].geometry;
    const yc = (s.y0 + s.y1) / 2, D = Math.max(s.R, s.y1 - s.y0) + 20;
    for (let k = 0; k < PER; k++) {
      const cell = i * PER + k, ring = Math.min(2, Math.floor(k / VIEWS));
      const f = frameOf(s.R, s.y0, s.y1, ring);
      if (ring < 2) {
        const a = ((k % VIEWS) / VIEWS) * Math.PI * 2, e = ring ? RING_UP : 0;
        cam.position.set(Math.cos(a) * Math.cos(e) * D, yc + Math.sin(e) * D, Math.sin(a) * Math.cos(e) * D);
        cam.up.set(0, 1, 0);
        cam.lookAt(0, yc, 0);
      } else {
        cam.position.set(0, yc + D, 0);
        cam.up.set(0, 0, -1);
        cam.lookAt(0, yc, 0);
      }
      cam.left = -f.w; cam.right = f.w; cam.top = f.h; cam.bottom = -f.h;
      cam.near = 0.1; cam.far = D * 2 + 10;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      at.set((cell % cols) * frame, Math.floor(cell / cols) * frame);
      for (const mode of ['albedo', 'normal']) {
        mesh.material = mats[mode];
        renderer.setRenderTarget(shots[mode]);
        renderer.setClearColor(clear[mode], 0);
        renderer.autoClear = true; // cleared in the same pass: the multisampled frame is not kept between passes
        renderer.render(scene, cam);
        renderer.copyTextureToTexture(shots[mode].texture, atlases[mode].texture, null, at);
      }
    }
  }

  return {
    colour: atlases.albedo.texture,
    normal: atlases.normal.texture,
    targets: { colour: atlases.albedo, normal: atlases.normal },
    cols, rows, width: W, height: H,
    first: (i) => i * PER,
    get done() { return next >= shapes.length; },
    /** Takes pictures for up to `budget` ms; true once every shape has its pictures. */
    step(renderer, budget = 4) {
      if (next >= shapes.length) return true;
      const t0 = performance.now();
      const autoClear = renderer.autoClear;
      const before = renderer.getRenderTarget();
      renderer.getClearColor(saved.col);
      const alpha = renderer.getClearAlpha();
      if (!cleared) {
        for (const mode of ['albedo', 'normal']) {
          renderer.setRenderTarget(atlases[mode]);
          renderer.setClearColor(clear[mode], 0);
          renderer.clear();
        }
        cleared = true;
      }
      while (next < shapes.length && performance.now() - t0 < budget) shoot(renderer, next++);
      renderer.setClearColor(saved.col, alpha);
      renderer.setRenderTarget(before);
      renderer.autoClear = autoClear;
      if (next >= shapes.length) {
        for (const mode of ['albedo', 'normal']) renderer.backend.generateMipmaps(atlases[mode].texture);
        for (const rt of Object.values(shots)) rt.dispose();
      }
      return next >= shapes.length;
    },
    dispose() { for (const rt of [...Object.values(atlases), ...Object.values(shots)]) rt.dispose(); mats.albedo.dispose(); mats.normal.dispose(); },
  };
}
