// What is drawn that cannot be seen? For each view: every mesh the renderer submits, biggest first, is hidden in
// turn and the picture compared with the one before. A mesh that changes no pixel was pure waste in that view.
//   node scripts/hidden.mjs [--query q=low] [--top 40] [--view name:x,y,z:tx,ty,tz]...
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const all = (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : []));
const top = Number(all('top')[0] ?? 40);
const query = new URLSearchParams('hud=0');
for (const q of all('query')) { const [k, v = '1'] = q.split('='); query.set(k, v); }
const VIEWS = all('view').length ? all('view') : [
  'reef:0.4,-3.15,9:0.3,-3.75,-1', // under water at the home reef
  'above:-4,1.35,6:34,0.4,-44', // just over the water there, looking at the home island
  'offshore:289,2.2,-385:289,8,-608', // off a jungle island's beach
  'beach:-196,3.2,-302:-239,6,-335',
  'jungle:330,16.5,-560:300,15,-600',
  'open:-300,3,-100:-1039,60,165', // open water, a mountain island far off
];

const { url } = await serve({});
const { page } = await launch({ width: 1280, height: 720 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(`${url}?${query}`);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
await assertGpu(page);
await page.evaluate(async () => {
  const R = window.__reef;
  for (let i = 0; i < 240; i++) { R.advance(1 / 60); if (i % 30 === 0) await new Promise((r) => setTimeout(r, 30)); }
  R.freeze();
});

let wasteTotal = 0, trisTotal = 0;
for (const v of VIEWS) {
  const [name, pos, target] = v.split(':');
  const r = await page.evaluate(async ({ pos, target, top }) => {
    const R = window.__reef;
    R.setView(pos, target);
    for (let i = 0; i < 4; i++) { R.advance(0); await new Promise((r) => setTimeout(r, 40)); }
    const cv = document.createElement('canvas');
    cv.width = 640; cv.height = 360;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const grab = async () => {
      R.advance(0);
      // in the same task as the frame: the canvas's picture is only good until the browser presents it
      ctx.drawImage(R.renderer.domElement, 0, 0, 640, 360);
      await R.renderer.backend.device.queue.onSubmittedWorkDone();
      return ctx.getImageData(0, 0, 640, 360).data;
    };
    const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 6) n++; return n; };
    const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
    const list = [];
    // what the renderer's own frustum test would leave out is not counted
    const cam = R.camera;
    cam.updateMatrixWorld();
    const e = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse).elements;
    // left, right, bottom, top and far planes of the view (rows of the view-projection matrix)
    const planes = [[1, 0], [-1, 0], [1, 1], [-1, 1], [-1, 2]].map(([sgn, r]) => {
      const p = [e[3] + sgn * e[r], e[7] + sgn * e[4 + r], e[11] + sgn * e[8 + r], e[15] + sgn * e[12 + r]];
      const l = Math.hypot(p[0], p[1], p[2]);
      return p.map((x) => x / l);
    });
    const inView = (o) => {
      if (!o.frustumCulled) return true;
      const g = o.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const sp = g.boundingSphere.clone().applyMatrix4(o.matrixWorld), c = sp.center;
      return planes.every((p) => p[0] * c.x + p[1] * c.y + p[2] * c.z + p[3] >= -sp.radius);
    };
    R.scene.traverse((o) => {
      if (!(o.isMesh || o.isPoints || o.isLine) || !shown(o) || !o.geometry) return;
      const g = o.geometry;
      const n = g.index ? g.index.count : g.attributes.position?.count ?? 0;
      const range = Number.isFinite(g.drawRange.count) ? Math.min(n, g.drawRange.count) : n;
      const inst = o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? (g.instanceCount === Infinity ? 1 : g.instanceCount) : 1;
      const tris = (range / 3) * inst;
      if (tris > 0 && inView(o)) list.push({ o, tris, name: o.name || o.parent?.name || o.type, culled: o.frustumCulled });
    });
    list.sort((a, b) => b.tris - a.tris);
    await grab();
    const base = await grab(), noise = diff(base, await grab());
    const culling = true;
    const out = [];
    for (const it of list.slice(0, top)) {
      // by its layers, not .visible: several systems set .visible themselves every frame
      const mask = it.o.layers.mask;
      it.o.layers.mask = 0;
      const px = diff(base, await grab());
      it.o.layers.mask = mask;
      out.push({ name: it.name, tris: it.tris, px, culled: it.culled });
    }
    await grab();
    return { culling, meshes: list.length, tris: list.reduce((s, x) => s + x.tris, 0), noise, out };
  }, { pos: pos.split(',').map(Number), target: target.split(',').map(Number), top });
  if (argv.includes('--shots')) await page.screenshot({ path: `.world-check/hidden-${name}.png` });
  const unseen = r.out.filter((x) => x.px <= r.noise);
  const waste = unseen.reduce((s, x) => s + x.tris, 0);
  wasteTotal += waste; trisTotal += r.tris;
  if (!r.culling) console.log('  (could not reach the renderer\'s frustum: counts include meshes it culls)');
  console.log(`\n${name}: ${r.meshes} meshes, ${(r.tris / 1e6).toFixed(2)} M triangles submitted; unseen among the top ${top}: ${unseen.length} meshes, ${(waste / 1e6).toFixed(2)} M triangles (${Math.round((100 * waste) / r.tris)}%)  [frame-to-frame noise ${r.noise} px]`);
  for (const x of r.out) if (x.px <= r.noise || x.tris > 150000) console.log(`  ${x.px <= r.noise ? 'UNSEEN' : '      '} ${String(Math.round(x.tris / 1000)).padStart(6)} k tris  ${String(x.px).padStart(6)} px  ${x.name}${x.culled ? '' : '  (no frustum cull)'}`);
}
console.log(`\noverall: ${(wasteTotal / 1e6).toFixed(2)} M of ${(trisTotal / 1e6).toFixed(2)} M triangles drawn changed no pixel (${Math.round((100 * wasteTotal) / trisTotal)}%)`);
await bye(0);
