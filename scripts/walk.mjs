// Going ashore, checked by measurement: stand up in the shallows, walk up the beach and into the trees,
// jump, wade back out until afloat, take the boat to another island. Stills go to .world-check/walk.
//   node scripts/walk.mjs [--built] [--seed 7]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1] ?? true; };
const out = path.resolve('.world-check/walk');
fs.mkdirSync(out, { recursive: true });
const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 1600, height: 900, timeout: 300000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });
const seed = opt('seed', null);
await page.goto(`${url}?hud=0${seed ? `&seed=${seed}` : ''}`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });

let failed = 0, n = 0;
const check = (name, ok, detail) => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };
const shot = async (name) => {
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  await page.evaluate(() => window.__reef.advance(1 / 60));
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
};

await page.evaluate(async () => {
  const R = window.__reef;
  R.freeze();
  const A = await import('/src/world/archipelago.js');
  const S = await import('/src/world/isle-shape.js');
  const T = (window.T = { A, S });
  T.run = (seconds, each) => { for (let i = 0, n = Math.round(seconds * 60); i < n; i++) { R.advance(1 / 60); each?.(i / 60); } };
  /** Afloat off an island's shore at angle a, `off` metres out, facing in. */
  T.offshore = (isle, a, off) => {
    const d = S.coastline(a, isle) + off;
    const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
    R.swimmer.setPose([x, 0.4, z], [isle.x, 0.4, isle.z]);
    R.swimmer.release();
  };
  T.go = (input) => { R.swimmer.script = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false, ...input }; };
  T.me = () => ({ state: R.swimmer.state, x: R.swimmer.position.x, y: R.swimmer.position.y, z: R.swimmer.position.z, floor: A.floorAt(R.swimmer.position.x, R.swimmer.position.z) });
  /** The side of an island that faces the home reef. */
  T.facing = (isle) => Math.atan2(-14 - isle.z, -6 - isle.x);
});

// ---------- 1. out of the sea and up the beach ----------
{
  const r = await page.evaluate(() => {
    const isle = T.A.ISLANDS[0];
    const a = T.facing(isle);
    T.offshore(isle, a, 30);
    T.go({});
    T.run(1);
    const start = T.me();
    T.go({ forward: 1 });
    let stoodAt = null, maxStep = 0, last = T.me(), sunk = 0;
    T.run(40, () => {
      const m = T.me();
      if (!stoodAt && m.state === 'land') stoodAt = { depth: -m.floor, y: m.y };
      if (m.state === 'land') { maxStep = Math.max(maxStep, Math.abs(m.y - last.y)); sunk = Math.max(sunk, m.floor + 1.3 - m.y); }
      last = m;
    });
    const end = T.me();
    const g = T.S.biomeAt(end.x, end.z, isle);
    return { start, stoodAt, end, inland: g.inland, eye: end.y - end.floor, maxStep, sunk };
  });
  check('afloat off the beach', r.start.state === 'float', `state ${r.start.state}, floor ${r.start.floor.toFixed(2)} m`);
  check('stands up where the water gets shallow', !!r.stoodAt && r.stoodAt.depth > 0.5 && r.stoodAt.depth < 1.3, `stood in ${r.stoodAt?.depth.toFixed(2)} m of water`);
  check('walks up the beach and in under the trees', r.end.state === 'land' && r.inland > 5, `${r.inland.toFixed(1)} m in from the top of the beach`);
  check('eyes stay at head height, without lurching', Math.abs(r.eye - 1.68) < 0.12 && r.maxStep < 0.12 && r.sunk < 0.05, `eye ${r.eye.toFixed(2)} m above the ground, biggest step in a frame ${(r.maxStep * 100).toFixed(1)} cm`);
  await shot('1-in-the-trees');
}

// ---------- 2. a jump ----------
{
  const r = await page.evaluate(() => {
    T.go({});
    T.run(0.5);
    const y0 = T.me().y;
    T.go({ rise: 1 });
    let top = y0;
    T.run(0.2, () => { top = Math.max(top, T.me().y); });
    T.go({});
    T.run(1.5, () => { top = Math.max(top, T.me().y); });
    return { rise: top - y0, back: Math.abs(T.me().y - y0), grounded: window.__reef.swimmer.grounded };
  });
  check('jumps and comes down again', r.rise > 0.4 && r.rise < 1.6 && r.back < 0.08 && r.grounded, `rose ${r.rise.toFixed(2)} m`);
}

// ---------- 3. trunks stop you ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const m = T.me();
    const trunks = R.island.forest.trunksNear(m.x, m.z, 40, []);
    if (!trunks.length) return { none: true };
    trunks.sort((p, q) => Math.hypot(p.x - m.x, p.z - m.z) - Math.hypot(q.x - m.x, q.z - m.z));
    const t = trunks[0];
    const y = T.A.floorAt(t.x + 3, t.z) + 1.68;
    R.swimmer.setPose([t.x + 3, y, t.z], [t.x, y, t.z]);
    R.swimmer.release();
    T.go({ forward: 1 });
    let nearest = 9;
    T.run(4, () => { const q = T.me(); nearest = Math.min(nearest, Math.hypot(q.x - t.x, q.z - t.z)); });
    return { nearest, r: t.r, count: trunks.length };
  });
  if (r.none) check('walking into a trunk', false, 'the forest reports no trunks near the walker');
  else check('walking into a trunk stops you at its bark', r.nearest >= r.r + 0.25, `nearest ${r.nearest.toFixed(2)} m to a trunk of radius ${r.r.toFixed(2)} m (${r.count} within 40 m)`);
}

// ---------- 4. back into the sea ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const isle = T.A.ISLANDS[0];
    const a = T.facing(isle);
    const at = T.S.placeAt(a, 3, isle);
    R.swimmer.setPose([at.x, at.y + 1.68, at.z], [at.x + Math.cos(a) * 50, 0, at.z + Math.sin(a) * 50]);
    R.swimmer.release();
    T.go({ forward: 1 });
    let floated = null;
    T.run(30, () => { const m = T.me(); if (!floated && m.state === 'float') floated = -m.floor; });
    const afloat = T.me();
    T.go({ forward: 1, rise: -1 });
    T.run(3);
    return { floated, afloat, under: T.me() };
  });
  check('wades out until the water takes you', r.floated > 1.2 && r.floated < 2.2 && r.afloat.state === 'float', `afloat in ${r.floated?.toFixed(2)} m`);
  check('and dives', r.under.state === 'under' && r.under.y < -0.5, `state ${r.under.state}, y ${r.under.y.toFixed(2)}`);
}

// ---------- 4b. out along the jetty ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const isle = T.A.ISLANDS[0];
    const a = Math.atan2(0.78, 0.4);
    const foot = T.S.placeAt(a, T.S.beachWidth(a, isle) * 0.82 + 3, isle);
    R.swimmer.setPose([foot.x, foot.y + 1.68, foot.z], [foot.x + Math.cos(a) * 30, foot.y + 1.68, foot.z + Math.sin(a) * 30]);
    R.swimmer.release();
    T.go({ forward: 1 });
    let over = 0, height = 0;
    const q = R.island.jetty;
    T.run(14, () => {
      const m = T.me();
      // follow the planks: steer for the point on the centre line a few steps ahead of the nearest one
      let best = 0, bd = 1e9;
      for (let i = 0; i < q.length; i += 2) { const d = Math.hypot(q[i] - m.x, q[i + 1] - m.z); if (d < bd) { bd = d; best = i; } }
      const k = Math.min(q.length - 2, best + 4);
      R.swimmer.steer(Math.atan2(-(q[k] - m.x), -(q[k + 1] - m.z)), 0);
      if (m.floor < -0.3 && m.state === 'land') { over++; height = m.y - 1.68; }
    });
    return { over, height, state: T.me().state, deck: R.island.deckAt(T.me().x, T.me().z) };
  });
  check('walks out over the water on the jetty', r.over > 500 && Math.abs(r.height - 1.23) < 0.08, `${(r.over / 60).toFixed(1)} s over water, feet at ${r.height.toFixed(2)} m`);
}

// ---------- 5. the boat ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const target = T.A.ISLANDS.find((i) => i.kind === 'jungle');
    // out in the channel, 300 m off its shore
    const a = T.facing(target) + 1.2, d = T.S.coastline(a, target) + 300;
    const bx = target.x + Math.cos(a) * d, bz = target.z + Math.sin(a) * d;
    R.swimmer.setPose([bx - 5, 0.4, bz + 2], [bx, 0.4, bz]);
    R.swimmer.release();
    R.boat.place(bx, bz);
    T.go({});
    T.run(0.5);
    R.boat.board();
    const aboard = R.boat.riding;
    // steer for the island: the test turns the tiller toward it each frame
    let t = 0, best = 1e9, top = 0;
    const d0 = Math.hypot(target.x - R.boat.position.x, target.z - R.boat.position.z);
    for (; t < 240; t += 1 / 60) {
      const dx = target.x - R.boat.position.x, dz = target.z - R.boat.position.z;
      let turn = Math.atan2(-dz, dx) - R.boat.heading;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      T.go({ forward: 1, boost: true, strafe: Math.max(-1, Math.min(1, -turn * 3)) });
      R.advance(1 / 60);
      top = Math.max(top, R.boat.speed);
      const off = Math.hypot(dx, dz) - T.S.coastline(Math.atan2(-dz, -dx), target);
      best = Math.min(best, off);
      if (R.boat.speed < 0.3 && t > 10) break;
    }
    const stopped = { floor: T.A.floorAt(R.boat.position.x, R.boat.position.z), off: best };
    T.go({});
    R.boat.board();
    T.run(0.5);
    const off = T.me();
    const isle = T.A.islandAt(off.x, off.z);
    T.go({ forward: 1 });
    // head for the island's middle
    R.swimmer.steer(Math.atan2(-(target.x - off.x), -(target.z - off.z)), 0);
    T.run(45);
    const end = T.me();
    return { aboard, d0, t, top, stopped, left: off.state, kind: isle?.kind, end, inland: T.S.biomeAt(end.x, end.z, target).inland, eye: end.y - end.floor };
  });
  check('climbs into the boat', r.aboard, '');
  check('the boat crosses to the jungle island', r.stopped.off < 60 && r.top > 12, `${Math.round(r.d0)} m in ${Math.round(r.t)} s, top speed ${r.top.toFixed(1)} m/s`);
  check('it will not run up the beach', r.stopped.floor < -0.5, `stopped in ${(-r.stopped.floor).toFixed(2)} m of water, ${r.stopped.off.toFixed(0)} m off the shore`);
  check('over the side and ashore on the other island', r.end.state === 'land' && r.inland > 0 && Math.abs(r.eye - 1.68) < 0.15, `${r.inland.toFixed(1)} m in from the beach, on the ${r.kind} island`);
  await shot('5-jungle-island');
  const view = await page.evaluate(() => {
    const R = window.__reef, m = T.me();
    const target = T.A.ISLANDS.find((i) => i.kind === 'jungle');
    R.swimmer.steer(Math.atan2(-(target.x - m.x), -(target.z - m.z)), 0.1);
    T.go({ forward: 1 });
    T.run(40);
    return T.me();
  });
  await shot('6-further-in');
  console.log('        further in:', JSON.stringify(view));
}

for (const p of problems) console.log('PROBLEM', p);
console.log(`${n - failed} of ${n} walking checks pass`);
await bye(failed || problems.length ? 1 : 0);
