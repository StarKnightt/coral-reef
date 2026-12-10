// The frame-rate governor (src/core/governor.js), on made-up machines and then on this one.
//   node scripts/governor.mjs [--no-live]
// A made-up machine is a cost model: a frame costs `cpu + gpu * scale²` ms, less what each switched-off rung
// saves, shown on a screen with vsync. The checks are that the governor finds what fits, quickly, without
// hunting, and gives things back when the load goes away.
import { createGovernor, learn, pick } from '../src/core/governor.js';

let pass = 0, fail = 0;
const check = (ok, name, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? ' ok  ' : 'FAIL '} ${name}${detail ? `  ${detail}` : ''}`); };

function machine({ cpu, gpu, refresh = 16.67, fps = 0, minScale = 0.6, saves = [0.6, 2.2, 1.6], sensed = true }) {
  const m = { cpu, gpu, t: 0, late: 0, frames: 0, off: [false, false, false] };
  const rungs = ['shadow rate', 'refraction', 'land shadows'].map((name, i) => ({ name, floor: [0.86, 0.78, 0.7][i], set: (on) => { m.off[i] = !on; } }));
  const g = createGovernor({ quality: { minScale, fps }, rungs, resize() {}, whenDone: sensed ? () => {} : null });
  m.g = g;
  m.cost = () => m.cpu + Math.max(0.3, m.gpu * g.scale * g.scale - m.off.reduce((a, o, i) => a + (o ? saves[i] : 0), 0));
  m.run = (seconds) => {
    const end = m.t + seconds * 1000;
    let late = 0, frames = 0;
    while (m.t < end) {
      const work = m.cost() * (0.97 + 0.06 * Math.abs(Math.sin(m.frames * 12.9898)));
      const slot = Math.max(refresh, g.cap ? 1000 / g.cap : 0);
      const ms = Math.max(slot, Math.ceil(work / refresh - 1e-6) * refresh);
      if (ms > slot * 1.2) late++;
      frames++; m.frames++;
      g.frame(ms);
      if (sensed) g.sense(work);
      m.t += ms;
    }
    return { late: late / frames, frames };
  };
  return m;
}
const S = (g) => `scale ${g.scale.toFixed(2)}, level ${g.level}, cap ${g.cap}, load ${g.load.toFixed(2)}`;

{ // a machine with room to spare is left alone
  const m = machine({ cpu: 1, gpu: 4 });
  m.run(60);
  check(m.g.scale === 1 && m.g.level === 0 && m.g.changes === 0, 'a fast machine is never touched', S(m.g));
}
{ // too slow at full resolution: one step should nearly do it
  const m = machine({ cpu: 2, gpu: 22 });
  const a = m.run(4);
  const changesEarly = m.g.changes;
  const b = m.run(60);
  check(b.late < 0.01, 'a machine 45% over budget settles to no late frames', `${(b.late * 100).toFixed(1)}% late, ${S(m.g)}`);
  check(changesEarly <= 3 && m.g.changes <= 6, 'and gets there in a few steps, then holds', `${changesEarly} changes in 4 s, ${m.g.changes} in 64 s`);
  check(m.g.scale > 0.74, 'without giving up more resolution than it must', S(m.g));
  const before = m.g.changes;
  m.run(300);
  check(m.g.changes - before <= 4, 'it does not hunt up and down over five minutes', `${m.g.changes - before} changes`);
}
{ // much too slow: resolution to each floor, then the rungs in order
  const m = machine({ cpu: 3, gpu: 36 });
  const first = m.run(10);
  check(first.late < 0.3, 'a much slower machine is brought to 60 inside its first few seconds', `${(first.late * 100).toFixed(0)}% of the first 10 s late`);
  const r = m.run(80);
  check(m.g.level >= 1 && r.late < 0.02, 'a much slower machine switches things off and then holds 60', `${(r.late * 100).toFixed(1)}% late, ${S(m.g)}, off: ${m.g.summary().off.join(', ')}`);
  check(m.g.scale >= 0.6 - 1e-9, 'never below the level\'s lowest resolution', S(m.g));
}
{ // hopeless: everything off, lowest resolution, then a steady 30
  const m = machine({ cpu: 6, gpu: 70 });
  m.run(60);
  const r = m.run(30);
  check(m.g.cap === 30 && m.g.level === 3 && r.late < 0.02, 'a machine that cannot make 60 at all is held to a steady 30', `${(r.late * 100).toFixed(1)}% late, ${S(m.g)}`);
}
{ // a heavy place, then a light one: what was taken is given back
  const m = machine({ cpu: 2, gpu: 34 });
  m.run(60);
  const low = { scale: m.g.scale, level: m.g.level };
  m.gpu = 6;
  m.run(60);
  check(m.g.scale === 1 && m.g.level === 0, 'when the load goes away, resolution and every rung come back within a minute', `from scale ${low.scale.toFixed(2)} level ${low.level} to ${S(m.g)}`);
  m.gpu = 34;
  const r = m.run(8);
  check(r.late < 0.25, 'and when it returns, the frame rate is back inside a few seconds', `${(r.late * 100).toFixed(0)}% of 8 s late`);
}
{ // a rung is not given back if what it saved would not fit
  const m = machine({ cpu: 2, gpu: 30 });
  m.run(120);
  const before = m.g.changes;
  const r = m.run(240);
  check(r.late < 0.02 && m.g.changes - before <= 6, 'on the edge between two rungs it stays put rather than flapping', `${(r.late * 100).toFixed(1)}% late, ${m.g.changes - before} changes in 4 min, ${S(m.g)}`);
}
{ // a 120 Hz phone screen capped at 60
  const m = machine({ cpu: 2, gpu: 9, refresh: 8.33, fps: 60, minScale: 0.62 });
  const r = m.run(60);
  check(m.g.scale === 1 && r.late === 0, 'a capped phone with room is left at full resolution', S(m.g));
}
{ // a browser that cannot say when the GPU is done: late frames alone
  const m = machine({ cpu: 2, gpu: 24, sensed: false });
  m.run(30);
  const r = m.run(60);
  check(r.late < 0.06 && m.g.scale < 1, 'without the GPU\'s own timing it still holds the frame rate', `${(r.late * 100).toFixed(1)}% late, ${S(m.g)}`);
}
{ // the level for next time
  const mem = () => { const d = {}; return { getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = v; } }; };
  let s = mem();
  check(pick('high', { store: s }) === 'high', 'first visit: the guess from the hardware');
  learn('high', { seconds: 300, heavy: 200, light: 0 }, s);
  check(pick('high', { store: s }) === 'mid', 'a visit spent struggling on high starts the next on mid');
  learn('mid', { seconds: 300, heavy: 0, light: 290 }, s);
  check(pick('high', { store: s }) === 'mid', 'and it is not sent back up to the level that just proved too much');
  s = mem();
  learn('high', { seconds: 300, heavy: 0, light: 280 }, s);
  check(pick('high', { store: s }) === 'ultra', 'a visit with room to spare on high starts the next on ultra');
  check(pick('mid', { store: s, touch: true }) === 'high', 'but a phone never goes above high');
  s = mem();
  learn('high', { seconds: 20, heavy: 20, light: 0 }, s);
  check(pick('ultra', { store: s }) === 'ultra', 'a visit too short to judge changes nothing');
  learn('high', { seconds: 300, heavy: 40, light: 100 }, s);
  check(pick('ultra', { store: s }) === 'high', 'an ordinary visit keeps its level');
}

if (!process.argv.includes('--no-live')) { // this machine, the real page
  const { launch, bye } = await import('./gpu.mjs');
  const { serve } = await import('./serve.mjs');
  const { url } = await serve({});
  const { page } = await launch({ width: 1280, height: 720 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}?hud=0&governor&creature=off`);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
  await page.waitForTimeout(12000);
  const a = await page.evaluate(() => ({ ...window.__reef.governor.summary(), log: window.__reef.governor.log }));
  check(a.sensed && a.work > 0.5 && a.work < 60, 'live: the GPU reports when each frame is done', JSON.stringify(a));
  check(a.scale === 1 && a.level === 0 && a.log.length === 0, 'live: start-up hitches on a fast machine cost it nothing', a.log.join(' | '));
  // every rung switches and comes back without an error, and the picture survives it
  const b = await page.evaluate(async () => {
    const R = window.__reef, g = R.governor;
    for (const r of g.rungs) r.set(false);
    for (let i = 0; i < 30; i++) await new Promise((q) => requestAnimationFrame(q));
    const off = { every: R.lights.shadowEvery };
    for (const r of g.rungs) r.set(true);
    for (let i = 0; i < 30; i++) await new Promise((q) => requestAnimationFrame(q));
    return { off, on: R.lights.shadowEvery, rungs: g.rungs.map((r) => r.name) };
  });
  check(b.off.every === 4 && b.on === 2 && errors.length === 0, 'live: every rung switches off and on again cleanly', `${b.rungs.join(', ')}${errors.length ? ` · ${errors[0]}` : ''}`);
  console.log(`\n${pass} of ${pass + fail} governor checks pass`);
  await bye(fail ? 1 : 0);
} else {
  console.log(`\n${pass} of ${pass + fail} governor checks pass`);
  process.exit(fail ? 1 : 0);
}
