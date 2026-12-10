// The jungle, looked at and measured: screenshots from the standard places (in the forest at eye level, up into
// the canopy, a trunk close by, a footpath, the beach edge, from the sea and from the air) and what the forest
// and the undergrowth cost there (shown against hidden, back to back, several rounds).
//   node scripts/jungle.mjs [--shots DIR] [--cost] [--views floor,up,...] [--query q=low] [--size 1920x1080]
//                           [--rounds 3] [--ms 1500] [--eval "js"]
//
// The cost is the frame time with the display's frame cap off (as REEF_UNCAPPED=1): GPU-bound here, so it is the
// GPU's time plus whatever the CPU could not hide. WebGPU timestamps (scripts/gputime.mjs) were tried first, but
// on this machine the scene pass's timestamps come out at a fraction of its real cost on every frame that does
// not also redraw the sun's shadow map (0.06 ms for 9 M triangles), so shown and hidden read the same.
import fs from 'node:fs';
import path from 'node:path';

process.env.REEF_UNCAPPED = '1';
const { launch, assertGpu, bye } = await import('./gpu.mjs');
const { serve, ROOT } = await import('./serve.mjs');

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const all = (name) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));
const [width, height] = String(opt('size', '1920x1080')).split('x').map(Number);
const shots = opt('shots', null);
const cost = !!opt('cost', false);
const rounds = Number(opt('rounds', 3)), spanMs = Number(opt('ms', 1500));
const only = opt('views', null)?.split(',');

const { url } = await serve({ built: !!opt('built', false) });
const { page } = await launch({ width, height, timeout: Number(opt('timeout', 900000)) });
const problems = [];
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' || (m.type() === 'warning' && /WGSL|shader|pipeline|THREE\./i.test(t))) problems.push(`${m.type()}: ${t}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const query = new URLSearchParams('hud=0');
for (const q of all('query')) { const [k, v = '1'] = q.split('='); query.set(k, v); }
await page.goto(`${url}?${query}`, { waitUntil: 'load', timeout: 60000 });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
await page.waitForFunction(() => window.__reef.island.forest.ready !== false, null, { timeout: 120000 });
const code = opt('eval', null);
if (code) console.log('[eval]', JSON.stringify(await page.evaluate(code)));

// the views, worked out in the page from the islands themselves (seed 7 unless ?seed=)
const views = await page.evaluate(async () => {
  const A = await import('/src/world/archipelago.js');
  const S = await import('/src/world/isle-shape.js');
  const f = (x, z) => A.floorAt(x, z);
  const eye = (x, z, h = 1.7) => [x, f(x, z) + h, z];
  const jungle = A.ISLANDS.filter((i) => i.kind === 'jungle' && !i.high).sort((a, b) => b.r - a.r)[0];
  const high = A.ISLANDS.filter((i) => i.high).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
  const J = jungle;
  // nothing to stand in: no trunk within `r` of a spot
  const clear = (x, z, r) => window.__reef.island.forest.trunksNear(x, z, r, []).length === 0;
  const clearNear = (x, z, r) => {
    for (let k = 0; k < 200; k++) {
      const a = k * 2.39996, d = Math.sqrt(k) * 0.9;
      if (clear(x + Math.cos(a) * d, z + Math.sin(a) * d, r)) return [x + Math.cos(a) * d, z + Math.sin(a) * d];
    }
    return [x, z];
  };
  // a big trunk near the middle of the jungle island, and a clear spot a few metres from it with a clear view
  const trunks = [];
  window.__reef.island.forest.trunksNear(J.x + 11, J.z + 8, 40, trunks);
  trunks.sort((a, b) => b.r - a.r);
  const T = { ...(trunks[0] ?? { x: J.x, z: J.z, r: 0.5 }) };
  let C = [T.x + 5, T.z];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, d = T.r + 3.2;
    const x = T.x + Math.cos(a) * d, z = T.z + Math.sin(a) * d;
    const mid = window.__reef.island.forest.trunksNear(T.x + Math.cos(a) * (d * 0.55), T.z + Math.sin(a) * (d * 0.55), d * 0.3, []).filter((t) => Math.hypot(t.x - T.x, t.z - T.z) > 0.1);
    if (clear(x, z, 1.6) && !mid.length) { C = [x, z]; break; }
  }
  const U = clearNear(300, -600, 2.5);
  // a footpath: the most trodden point on a ring round the middle
  let trail = null, best = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.05) for (const d of [0.3, 0.45, 0.6]) {
    const x = J.x + Math.cos(a) * J.r * d, z = J.z + Math.sin(a) * J.r * d;
    const t = S.trailAt(x, z, J);
    if (t > best) { best = t; trail = { x, z, a }; }
  }
  let ta = trail.a + Math.PI / 2, tx = trail.x, tz = trail.z;
  // look along the path: the direction in which it stays trodden longest
  let bestDir = 0, bestRun = -1;
  for (let k = 0; k < 24; k++) {
    const h = (k / 24) * Math.PI * 2;
    let run = 0;
    for (let s = 2; s < 30; s += 2) run += S.trailAt(tx + Math.cos(h) * s, tz + Math.sin(h) * s, J);
    if (run > bestRun) { bestRun = run; bestDir = h; }
  }
  ta = bestDir;
  // the beach: on the shore toward home, looking inland
  const toHome = Math.atan2(-131 - J.z, 100 - J.x);
  const bw = S.beachWidth(toHome, J);
  const sand = S.placeAt(toHome, bw * 0.35, J);
  // out to sea, away from the middle of the archipelago
  const sea = (isle, d, h) => { const a = Math.atan2(isle.z, isle.x); const R = S.coastline(a, isle); return [isle.x + Math.cos(a) * (R + d), h, isle.z + Math.sin(a) * (R + d)]; };
  const centre = (isle, h) => [isle.x, h, isle.z];
  return {
    floor: [eye(330, -560), [300, f(300, -600) + 1.2, -600]],
    floor2: [eye(270, -640), [300, f(300, -600) + 1.5, -600]],
    up: [eye(U[0], U[1], 1.6), [U[0] + 4, f(U[0], U[1]) + 30, U[1] + 5]],
    close: [eye(C[0], C[1], 1.6), [T.x, f(T.x, T.z) + 4.2, T.z]],
    path: [eye(tx - Math.cos(ta) * 3, tz - Math.sin(ta) * 3), [tx + Math.cos(ta) * 20, f(tx + Math.cos(ta) * 20, tz + Math.sin(ta) * 20) + 1.6, tz + Math.sin(ta) * 20]],
    beach: [[sand.x, sand.y + 1.7, sand.z], [J.x, f(J.x, J.z) * 0.4 + 4, J.z]],
    sea300: [sea(J, 300, 1.6), centre(J, 10)],
    mount300: [sea(high, 300, 1.8), centre(high, 60)],
    mount1500: [sea(high, 1500, 2), centre(high, 70)],
    air: [[high.x + 520, 260, high.z - 640], centre(high, 30)],
    airJ: [[J.x + 160, 140, J.z + 260], centre(J, 0)],
  };
});

const names = Object.keys(views).filter((n) => !only || only.includes(n));
const go = async (name) => {
  const [from, to] = views[name];
  await page.evaluate(([a, b]) => { window.__reef.swimmer.script = null; window.__reef.setView(a, b); }, [from, to]);
  // let the forest and undergrowth catch up with a jump
  await page.waitForTimeout(2500);
};

if (shots) {
  const out = path.resolve(ROOT, String(shots));
  fs.mkdirSync(out, { recursive: true });
  for (const name of names) {
    await go(name);
    await page.evaluate(async () => { await window.__reef.renderer.backend.device?.queue.onSubmittedWorkDone(); });
    await page.screenshot({ path: path.join(out, `${name}.png`) });
    console.log(`[shot] ${path.join(out, `${name}.png`)}`);
  }
}

if (cost) {
  console.log(`[tier] ${await page.evaluate(() => window.__reef.tier)} at ${width}x${height}`);
  const rows = [];
  for (const name of names) {
    await go(name);
    const r = await page.evaluate(async ({ rounds, spanMs }) => {
      const R = window.__reef;
      const F = R.island.forest, U = R.island.undergrowth;
      const set = (on) => { F.group.visible = on; U.group.visible = on; R.island.landShadow?.(on); };
      const frame = () => new Promise((f) => requestAnimationFrame(f));
      R.governor.cap = 0; // a tier's frame-rate cap (mid, low) would hide the cost
      const measure = async () => {
        for (let i = 0; i < 12; i++) await frame();
        const st = { ...R.stats() };
        const t0 = performance.now();
        let n = 0;
        while (performance.now() - t0 < spanMs) { await frame(); n++; }
        return { ms: (performance.now() - t0) / n, draws: st.drawCalls, tris: st.triangles, fd: F.drawn?.(), ud: U.drawn?.() };
      };
      const on = [], off = [];
      for (let k = 0; k < rounds; k++) {
        set(true); on.push(await measure());
        set(false); off.push(await measure());
      }
      set(true);
      const avg = (L, key) => L.reduce((s, x) => s + x[key], 0) / L.length;
      const fd = { ...(on[0].fd ?? {}), under: on[0].ud };
      return {
        shown: avg(on, 'ms'), hidden: avg(off, 'ms'), cost: on.map((x, i) => x.ms - off[i].ms),
        draws: avg(on, 'draws') - avg(off, 'draws'), tris: avg(on, 'tris') - avg(off, 'tris'), totalTris: avg(on, 'tris'), forest: fd,
        under: U.stats?.instances ?? 0,
      };
    }, { rounds, spanMs });
    rows.push([name, r]);
    console.log(`[cost] ${name.padEnd(10)} frame ${r.shown.toFixed(2)} ms, without ${r.hidden.toFixed(2)} => forest+undergrowth ${(r.shown - r.hidden).toFixed(2)} ms (rounds ${r.cost.map((c) => c.toFixed(2)).join(' ')}), ` +
      `${Math.round(r.draws)} draws, ${(r.tris / 1e6).toFixed(2)} M tris (frame ${(r.totalTris / 1e6).toFixed(2)} M); forest ${JSON.stringify(r.forest)}`);
  }
}

if (problems.length) {
  console.log(`\n${problems.length} PROBLEM(S):`);
  for (const p of [...new Set(problems)].slice(0, 12)) console.log(p.slice(0, 1500));
}
await bye(problems.some((p) => p.startsWith('pageerror')) ? 1 : 0);
