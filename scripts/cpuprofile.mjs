// Which functions the main thread spends a frame in.
//   REEF_UNCAPPED=1 node scripts/cpuprofile.mjs [--cam hero] [--seconds 4] [--swim]
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : argv[i + 1] ?? true;
};
const { url } = await serve({ built: false });
const { page, context } = await launch({ timeout: 420000 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
// --load profiles the start-up instead of the frames: everything from the first request to the first picture
const loading = argv.includes('--load');
const cdp = await context.newCDPSession(page);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: loading ? 500 : 100 });
if (loading) {
  // once to warm the server's transforms, so the profile is of the page and not of Vite
  await page.goto(`${url}?hud=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });
  await cdp.send('Profiler.start');
}
const t0 = Date.now();
await page.goto(`${url}?hud=0`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });
if (loading) console.log(`[load] ${((Date.now() - t0) / 1000).toFixed(2)} s to the first picture`);
if (!loading) {
  await page.evaluate((c) => { window.__worldTaste.setCamera(c); window.__reef.swimmer.release(); }, opt('cam', 'hero'));
  if (argv.includes('--swim')) await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
}

if (!loading) await cdp.send('Profiler.start');
const frames = loading ? 1 : await page.evaluate((ms) => new Promise((resolve) => {
  let n = 0;
  const start = performance.now();
  const tick = (t) => { n++; if (t - start < ms) requestAnimationFrame(tick); else resolve(n); };
  requestAnimationFrame(tick);
}), Number(opt('seconds', 4)) * 1000);
const { profile } = await cdp.send('Profiler.stop');

const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
const dts = profile.timeDeltas;
profile.samples.forEach((id, i) => { self.set(id, (self.get(id) ?? 0) + dts[i] / 1000); });
// self time per function, and total time under each function
const flat = new Map(), total = new Map();
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const label = (n) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.split('/').pop().split('?')[0]}:${n.callFrame.lineNumber + 1}`;
for (const [id, ms] of self) {
  const n = byId.get(id);
  flat.set(label(n), (flat.get(label(n)) ?? 0) + ms);
  const seen = new Set();
  for (let at = id; at !== undefined; at = parent.get(at)) {
    const l = label(byId.get(at));
    if (seen.has(l)) continue;
    seen.add(l);
    total.set(l, (total.get(l) ?? 0) + ms);
  }
}
const show = (title, map, count) => {
  console.log(`\n${title} (${loading ? 'ms' : `ms per frame, ${frames} frames`})`);
  for (const [k, v] of [...map].sort((a, b) => b[1] - a[1]).slice(0, count)) console.log(`  ${(v / frames).toFixed(3).padStart(7)}  ${k}`);
};
show('self', flat, 28);
show('total', total, 40);
await bye(0);
