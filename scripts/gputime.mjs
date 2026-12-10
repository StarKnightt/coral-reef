// What the GPU itself spends on a frame, pass by pass, from WebGPU timestamp queries: not capped by the
// display, not mixed up with the browser's own work.
//   node scripts/gputime.mjs [--size 1920x1080] [--cam hero] [--view name:x,y,z:tx,ty,tz] [--built] [--eval "js run in the page first"] [--query k=v]
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1] ?? true; };
const [width, height] = String(opt('size', '1920x1080')).split('x').map(Number);
const cams = String(opt('cam', 'hero')).split(',');

const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width, height, timeout: 300000 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
const query = new URLSearchParams('hud=0&gputime=1');
argv.forEach((a, i) => { if (a === '--query') { const [k, v = '1'] = argv[i + 1].split('='); query.set(k, v); } });
await page.goto(`${url}?${query}`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });
const code = opt('eval', null);
if (code) await page.evaluate(code);

// --view name:x,y,z:tx,ty,tz measures from any fixed viewpoint (as scripts/shoot.mjs)
const views = new Map();
argv.forEach((a, i) => {
  if (a !== '--view') return;
  const [name, from, to] = argv[i + 1].split(':');
  views.set(name, [from.split(',').map(Number), to.split(',').map(Number)]);
});
for (const cam of [...(views.size && opt('cam', null) === null ? [] : cams), ...views.keys()]) {
  if (views.has(cam)) await page.evaluate(([from, to]) => { window.__reef.swimmer.script = null; window.__reef.setView(from, to); }, views.get(cam));
  else await page.evaluate((c) => { window.__worldTaste.setCamera(c); window.__reef.swimmer.release(); }, cam);
  await page.waitForTimeout(1200);
  const r = await page.evaluate(async () => {
    const R = window.__reef;
    const pools = R.renderer.backend.timestampQueryPool;
    const sum = { render: 0, compute: 0 }, per = new Map();
    let n = 0;
    for (let i = 0; i < 90; i++) {
      await new Promise((f) => requestAnimationFrame(f));
      const render = await R.renderer.resolveTimestampsAsync('render');
      const compute = await R.renderer.resolveTimestampsAsync('compute');
      if (!(render > 0)) continue;
      n++;
      sum.render += render;
      sum.compute += compute ?? 0;
      for (const type of ['render', 'compute']) {
        const seen = new Map();
        for (const [uid, ms] of pools[type]?.timestamps ?? []) {
          const [name, frame] = uid.split(':f');
          // several frames may resolve together: keep the newest of each pass
          if (!seen.has(name) || seen.get(name)[0] < +frame) seen.set(name, [+frame, ms]);
        }
        for (const [name, [, ms]] of seen) per.set(`${type} ${name}`, (per.get(`${type} ${name}`) ?? 0) + ms);
      }
    }
    const st = R.stats();
    return { n, draws: st.drawCalls, tris: st.triangles, render: sum.render / n, compute: sum.compute / n, per: [...per].map(([k, v]) => [k, v / n]).sort((a, b) => b[1] - a[1]) };
  });
  console.log(`[gpu time] ${cam} at ${width}x${height}: render ${r.render.toFixed(2)} ms + compute ${r.compute.toFixed(2)} ms a frame (${r.n} frames), ${r.draws} draws, ${(r.tris / 1e6).toFixed(2)} M triangles`);
  for (const [k, v] of r.per.slice(0, 14)) console.log(`   ${v.toFixed(3).padStart(7)} ms  ${k}`);
}
await bye(0);
