// Every fish species side on, close up, in the reef's own light: for judging models and paintings.
//   node scripts/portraits.mjs [--out .world-check/portraits] [--only parrot,clownfish] [--angle 0.5]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve, ROOT } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1]; };
const out = path.resolve(ROOT, String(opt('out', '.world-check/portraits')));
fs.mkdirSync(out, { recursive: true });
const only = opt('only', null)?.split(',');
const angle = Number(opt('angle', 0));

const { url } = await serve({});
const { page } = await launch({ width: 1600, height: 900, timeout: 240000 });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /WGSL|shader|pipeline|THREE\./i.test(m.text()))) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
await page.goto(`${url}?hud=0`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });

const species = await page.evaluate(async ({ angle }) => {
  const R = window.__reef;
  R.freeze();
  const THREE = await import('/node_modules/.vite/deps/three_webgpu.js').catch(() => null) ?? await import('three/webgpu');
  const { fishGeometry, SHAPES } = await import('/src/life/fish-geometry.js');
  const { fishMaterial } = await import('/src/life/fish-material.js');
  const SPECIES = { shark: 'shark', anthias: 'anthias', chromis: 'chromis', fusilier: 'fusilier', snapper: 'snapper', sergeant: 'sergeant', clownfish: 'clownfish', bluetang: 'bluetang', powderblue: 'bluetang', parrot: 'parrot', butterfly: 'butterfly' };
  // out over the sand, away from everything that swims
  const origin = new THREE.Vector3(-2, -2.6, -4);
  R.schools.group.visible = false;
  R.fishes.group.visible = false;
  R.turtle.root.visible = false;
  window.__portraits = {};
  let i = 0;
  for (const [name, shape] of Object.entries(SPECIES)) {
    const mesh = new THREE.Mesh(fishGeometry(SHAPES[shape], { rings: 30, segments: 22 }), fishMaterial(name));
    mesh.position.copy(origin).add(new THREE.Vector3((i % 6) * 1.0, -Math.floor(i / 6) * 0.75, 0));
    mesh.rotation.y = angle;
    mesh.castShadow = mesh.receiveShadow = true;
    R.scene.add(mesh);
    window.__portraits[name] = mesh;
    i++;
  }
  return Object.keys(SPECIES);
}, { angle });

const view = (pos, target) => page.evaluate(({ pos, target }) => window.__reef.setView(pos, target), { pos, target });
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await view([0.5, -2.95, -0.9], [0.5, -2.98, -4]);
await settle(); await page.waitForTimeout(500);
await page.screenshot({ path: path.join(out, 'all.png') });
for (const name of species) {
  if (only && !only.includes(name)) continue;
  const p = await page.evaluate((n) => window.__portraits[n].position.toArray(), name);
  await view([p[0] + 0.12, p[1] + 0.05, p[2] + 0.95], p);
  await settle(); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
}
console.log(`[portraits] ${out}`);
if (problems.length) console.log(`PROBLEMS:\n${[...new Set(problems)].slice(0, 8).join('\n')}`);
await bye(problems.length ? 1 : 0);
