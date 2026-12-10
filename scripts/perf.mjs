// Real frame pacing while swimming, on the real GPU.
//   node scripts/perf.mjs [--size 1920x1080] [--seconds 6] [--built] [--query k=v] [--root ../other-checkout]
// REEF_UNCAPPED=1 lets frames run faster than the display. --root times another checkout (a before-and-after).
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : argv[i + 1] ?? true;
};
const [width, height] = String(opt('size', '1920x1080')).split('x').map(Number);
const seconds = Number(opt('seconds', 6));

const root = opt('root', null);
const { url } = await serve({ built: argv.includes('--built'), ...(root ? { root: path.resolve(root) } : {}) });
const { page } = await launch({ width, height, timeout: 420000 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
const query = new URLSearchParams('hud=0');
argv.forEach((a, i) => { if (a === '--query') { const [k, v = '1'] = argv[i + 1].split('='); query.set(k, v); } });
await page.goto(`${url}?${query}`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });
await page.waitForTimeout(1500);

const measure = () => page.evaluate((ms) => new Promise((resolve) => {
  const times = [];
  let last = performance.now();
  const start = last;
  const tick = (t) => {
    times.push(t - last);
    last = t;
    if (t - start < ms) requestAnimationFrame(tick);
    else {
      times.shift();
      const sorted = [...times].sort((a, b) => a - b);
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      const c = window.__reef.renderer.domElement;
      resolve({ fps: +(1000 / avg).toFixed(1), p50: +sorted[sorted.length >> 1].toFixed(1), p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1), p99: +sorted[Math.floor(sorted.length * 0.99)].toFixed(1), pixels: `${c.width}x${c.height}` });
    }
  };
  requestAnimationFrame(tick);
}), seconds * 1000);

console.log('[perf] still, first frame ', JSON.stringify(await measure()));
await page.keyboard.down('KeyW');
const turning = setInterval(() => page.evaluate(() => { const s = window.__reef.swimmer; s.steer(s.yaw + 0.12, -0.08); }).catch(() => {}), 200);
console.log('[perf] swimming & turning  ', JSON.stringify(await measure()));
console.log('[perf] swimming, further on', JSON.stringify(await measure()));
clearInterval(turning);
await page.keyboard.up('KeyW');
await page.evaluate(() => window.__worldTaste.setCamera('above'));
await page.waitForTimeout(800);
console.log('[perf] above water         ', JSON.stringify(await measure()));
await bye(0);
