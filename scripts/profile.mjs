// Where a frame goes: CPU time per system, then the frame rate with one part of the picture switched off at a time.
//   REEF_UNCAPPED=1 node scripts/profile.mjs [--size 1920x1080] [--cam hero] [--built] [--query k=v]
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : argv[i + 1] ?? true;
};
const [width, height] = String(opt('size', '1920x1080')).split('x').map(Number);
const cam = opt('cam', 'hero');

const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width, height, timeout: 420000 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
const query = new URLSearchParams('hud=0');
argv.forEach((a, i) => { if (a === '--query') { const [k, v = '1'] = argv[i + 1].split('='); query.set(k, v); } });
await page.goto(`${url}?${query}`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });
await page.evaluate((c) => { window.__worldTaste.setCamera(c); window.__reef.swimmer.release(); }, cam);
await page.waitForTimeout(1500);

// GPU-bound cost of a frame: step the world by hand and wait for the GPU to finish each one
const cost = (frames = 120) => page.evaluate(async (frames) => {
  const R = window.__reef;
  const was = R.world.frozen;
  R.freeze();
  const queue = R.renderer.backend.device.queue;
  for (let i = 0; i < 20; i++) R.advance(1 / 60);
  await queue.onSubmittedWorkDone();
  const times = [];
  for (let i = 0; i < frames; i++) {
    const t = performance.now();
    R.advance(1 / 60);
    await queue.onSubmittedWorkDone();
    times.push(performance.now() - t);
  }
  R.world.frozen = was;
  times.sort((a, b) => a - b);
  return +times[times.length >> 1].toFixed(2);
}, frames);

// ---------- CPU ----------
const cpu = await page.evaluate(() => new Promise((resolve) => {
  const R = window.__reef;
  const parts = { swimmer: R.swimmer, lights: R.lights, post: R.post, caustics: R.caustics };
  R.systems.forEach((s, i) => { parts[s.group?.name ?? s.root?.name ?? s.sprite?.name ?? s.mesh?.name ?? `system${i}`] = s; });
  const spent = {};
  const restore = [];
  for (const [name, part] of Object.entries(parts)) {
    for (const method of ['update', 'render']) {
      if (typeof part[method] !== 'function') continue;
      const original = part[method];
      const key = `${name}.${method}`;
      spent[key] = 0;
      part[method] = function (...a) { const t = performance.now(); const out = original.apply(this, a); spent[key] += performance.now() - t; return out; };
      restore.push(() => { part[method] = original; });
    }
  }
  let frames = 0;
  const wait = () => {
    if (++frames < 240) return requestAnimationFrame(wait);
    restore.forEach((f) => f());
    const out = {};
    for (const [k, v] of Object.entries(spent)) out[k] = +(v / frames).toFixed(3);
    resolve({ ...out, ...R.stats() });
  };
  requestAnimationFrame(wait);
}));
console.log('[profile] CPU ms per frame', JSON.stringify(cpu));

// ---------- the picture, one part off at a time ----------
const base = await cost();
console.log(`[profile] everything on: ${base} ms a frame (median, GPU finished)`);
const toggles = {
  schools: ['R.schools.group.visible = false; R._u = R.schools.update; R.schools.update = () => {}', 'R.schools.group.visible = true; R.schools.update = R._u'],
  'schools drawn (compute kept)': ['R.schools.group.traverse((o) => { if (o.isMesh) o.count = 0; })', 'R.schools.group.traverse((o) => { if (o.isMesh) o.count = o.instanceMatrix.count; })'],
  'single fish': ['R.fishes.group.visible = false', 'R.fishes.group.visible = true'],
  reef: ['R.reef.group.visible = false', 'R.reef.group.visible = true'],
  shadows: ['R.lights.sun.castShadow = false', 'R.lights.sun.castShadow = true'],
  'caustics redraw': ['R._c = R.caustics.render; R.caustics.render = () => {}', 'R.caustics.render = R._c'],
  particles: ['R.particles.sprite.visible = false; R.scene.getObjectByName("snow").visible = false', 'R.particles.sprite.visible = true; R.scene.getObjectByName("snow").visible = true'],
  surface: ['R.surface.mesh.visible = false', 'R.surface.mesh.visible = true'],
  island: ['R.island.group.visible = false', 'R.island.group.visible = true'],
  seabed: ['R.scene.getObjectByName("seabed").visible = false', 'R.scene.getObjectByName("seabed").visible = true'],
  'sunbeams': ['R.post.beamStrength.value = 0; R._bs = Object.getOwnPropertyDescriptor(R.post.beamStrength, "value"); Object.defineProperty(R.post.beamStrength, "value", { get: () => 0, set: () => {}, configurable: true })', 'delete R.post.beamStrength.value; R.post.beamStrength.value = 1'],
  turtle: ['R.turtle.root.visible = false', 'R.turtle.root.visible = true'],
  anemones: ['R.anemones.mesh.visible = false', 'R.anemones.mesh.visible = true'],
};
for (const [name, [off, on]] of Object.entries(toggles)) {
  await page.evaluate((code) => { const R = window.__reef; eval(code); }, off);
  const f = await cost();
  await page.evaluate((code) => { const R = window.__reef; eval(code); }, on);
  console.log(`[profile] without ${name.padEnd(30)} ${f} ms, saves ${(base - f).toFixed(2)} ms`);
}
await bye(0);
