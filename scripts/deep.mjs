// The open sea floor and what lies on it, checked by measurement: the floor is one surface everywhere (no steps
// where the home reef, the islands and the open floor meet), the deeps are as deep as promised and near enough to
// home, the swimmer can go all the way down and cannot swim through a hull, what lies on the floor is the same
// every time and lies on it (not in it, not over it), building it never holds up a frame, and the GPU's cost down
// there stays within budget. Stills go to .world-check/deep.
//   node scripts/deep.mjs [--built] [--seed 7] [--q high]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1] ?? true; };
const out = path.resolve('.world-check/deep');
fs.mkdirSync(out, { recursive: true });
const started = Date.now();
const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 1600, height: 900, timeout: 300000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });
const seed = opt('seed', null);
// (the creature is left out: it would drag the swimmer about mid-measurement; fx/deep.js has its own checks)
await page.goto(`${url}?hud=0&gputime=1&creature=off&q=${opt('q', 'high')}${seed ? `&seed=${seed}` : ''}`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });

let failed = 0, n = 0;
const check = (name, ok, detail) => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };

// ---------- every world, not just the tests' one: outside the tests the seed is new each visit ----------
{
  const { execFileSync } = await import('node:child_process');
  const root = path.resolve('.');
  const sweep = (seed) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    globalThis.location = { search: '?seed=${seed}', href: 'http://x/' };
    Object.defineProperty(globalThis, 'navigator', { value: { webdriver: true, hardwareConcurrency: 8, userAgent: 'node' } });
    globalThis.window = globalThis; globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
    const A = await import('${root}/src/world/archipelago.js'), L = await import('${root}/src/world/layout.js');
    const { FEATURES } = await import('${root}/src/world/features.js');
    const kinds = new Set(FEATURES.map((f) => f.type ?? f.kind));
    let near = Infinity;
    for (let k = 0; k < 120; k++) { const a = (k / 120) * Math.PI * 2; for (let s = 0; s < Math.min(near, 1000); s += 4) if (A.floorAt(L.HOME.x + Math.cos(a) * s, L.HOME.z + Math.sin(a) * s) < -50) { near = s; break; } }
    console.log(JSON.stringify({ near, deepest: Math.min(...A.DEEPS.map((d) => d.depth)), missing: ['launch', 'sloop', 'freighter', 'steamer', 'whalefall', 'vents', 'pinnacle', 'arch'].filter((k) => !kinds.has(k)) }));
  `], { encoding: 'utf8' }));
  const seeds = [1, 2, 3, 11, 42, 99, 1234, 77777, 31337, 500000];
  const runs = seeds.map((s) => ({ s, ...sweep(s) }));
  const short = runs.filter((r) => r.missing.length);
  check('every world has all its wrecks and things to find', !short.length, short.length ? short.map((r) => `seed ${r.s} lacks ${r.missing.join(', ')}`).join('; ') : `${seeds.length} seeds`);
  const far = runs.filter((r) => r.near > 650 || r.deepest > -240);
  check('every world has its deep, starting a swim from home', !far.length, `${runs.map((r) => r.near).sort((a, b) => a - b).join(' ')} m out; deepest ${Math.max(...runs.map((r) => r.deepest)).toFixed(0)} m at worst`);
}
const f2 = (v) => (typeof v === 'number' ? v.toFixed(2) : String(v));
const shot = async (name) => {
  await page.evaluate(() => window.__reef.advance(1 / 60));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
};

await page.evaluate(async () => {
  const R = window.__reef;
  R.freeze();
  const A = await import('/src/world/archipelago.js');
  const L = await import('/src/world/layout.js');
  const F = await import('/src/world/features.js');
  const T = (window.T = { A, L, F });
  T.run = (seconds, each) => { for (let i = 0, k = Math.round(seconds * 60); i < k; i++) { R.advance(1 / 60); each?.(i / 60); } };
  T.look = (from, to) => { R.swimmer.script = null; R.setView(from, to); };
  /** Until the floor's tiles and the things near the eye are built (or a limit). */
  T.settle = async () => {
    for (let i = 0; i < 600; i++) {
      R.advance(1 / 60);
      const s = R.seafloor.stats(), t = R.things.stats();
      if (i > 10 && !s.queued && !t.queued && !t.building) return i;
      if (i % 20 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    return -1;
  };
  /** A point in a feature's own frame (x along it, z across, y up from the floor at its middle). */
  T.local = (f, x, y, z) => { const c = Math.cos(f.yaw), s = Math.sin(f.yaw); return [f.x + x * c + z * s, f.y + y, f.z - x * s + z * c]; };
  T.toLocal = (f, p) => { const c = Math.cos(f.yaw), s = Math.sin(f.yaw), dx = p.x - f.x, dz = p.z - f.z; return { x: dx * c - dz * s, y: p.y - f.y, z: dx * s + dz * c }; };
  /** GPU milliseconds a frame, from timestamp queries, over `frames` real frames. */
  T.gpu = async (frames = 60) => {
    let sum = 0, k = 0;
    for (let i = 0; i < frames; i++) {
      R.advance(1 / 60);
      await new Promise((f) => requestAnimationFrame(f));
      const ms = await R.renderer.resolveTimestampsAsync('render');
      const c = await R.renderer.resolveTimestampsAsync('compute');
      if (ms > 0) { sum += ms + (c ?? 0); k++; }
    }
    return k ? sum / k : NaN;
  };
});

// ---------- the floor is one surface ----------
{
  const r = await page.evaluate(() => {
    const { A, L } = T;
    // along lines out from home in every direction, across the home reef's edge, the islands and the open floor
    let worst = 0, where = null, deepest = 0, samples = 0;
    for (let k = 0; k < 72; k++) {
      const a = (k / 72) * Math.PI * 2;
      let last = null;
      for (let d = 0; d < 2600; d += 0.5) {
        const x = L.HOME.x + Math.cos(a) * d, z = L.HOME.z + Math.sin(a) * d, y = A.floorAt(x, z);
        samples++;
        deepest = Math.min(deepest, y);
        // Walls are steep by design, the blue hole's sheer. A seam is a step that stays a step however finely it
        // is looked at: where the floor moves a lot in half a metre, look again every five centimetres. (The home
        // reef's own floor, inside 150 m, has a sheer drop-off made by hand: that is not a seam.)
        // (and the sea cliffs of the high islands are on land: only the sea floor is looked at)
        if (last !== null && d > 150 && y < -0.5 && last < -0.5 && Math.abs(y - last) > 3) {
          let sub = 0, prev = last;
          for (let s = 1; s <= 10; s++) {
            const q = A.floorAt(L.HOME.x + Math.cos(a) * (d - 0.5 + s * 0.05), L.HOME.z + Math.sin(a) * (d - 0.5 + s * 0.05));
            sub = Math.max(sub, Math.abs(q - prev));
            prev = q;
          }
          if (sub > 0.6 * Math.abs(y - last) && sub > worst) { worst = sub; where = [Math.round(x), Math.round(z)]; }
        }
        last = y;
      }
    }
    return { worst, where, deepest, samples };
  });
  check('the floor has no steps where reef, islands and open floor meet', r.worst < 1, `${r.samples} samples half a metre apart${r.worst ? `, worst step ${f2(r.worst)} m in 5 cm at ${r.where}` : ', walls and all'}`);
  check('and goes down past 250 m', r.deepest < -250, `deepest ${f2(r.deepest)} m`);
}

// ---------- the deeps, as promised to the rest of the world ----------
{
  const r = await page.evaluate(() => {
    const { A, L } = T;
    // how far out from home, the nearest way, before the floor falls off the platform (past 50 m)
    let near = Infinity;
    for (let k = 0; k < 360; k++) {
      const a = (k / 360) * Math.PI * 2;
      for (let s = 0; s < near; s += 4) if (A.floorAt(L.HOME.x + Math.cos(a) * s, L.HOME.z + Math.sin(a) * s) < -50) { near = s; break; }
    }
    const trench = A.DEEPS.find((d) => d.kind === 'trench');
    return { kinds: A.DEEPS.map((d) => `${d.kind} ${Math.round(d.depth)} m`), near, trench: !!trench, fields: A.DEEPS.every((d) => ['x', 'z', 'r', 'depth'].every((k) => Number.isFinite(d[k]))) };
  });
  check('DEEPS lists a trench, a hole and basins, each with x, z, r, depth', r.trench && r.fields && r.kinds.length >= 3, r.kinds.join(', '));
  check('a deep begins within half a kilometre of home', r.near < 500, `past 50 m down ${Math.round(r.near)} m out`);
}

// ---------- what lies on the floor: always the same, and on it ----------
{
  const r = await page.evaluate(async () => {
    const again = await import('/src/world/features.js?again');
    const sig = (list) => list.map((f) => `${f.kind}${f.type ?? ''}:${f.x.toFixed(3)},${f.z.toFixed(3)},${f.y.toFixed(3)}`).join('|');
    const kinds = {};
    for (const f of T.F.FEATURES) kinds[f.type ?? f.kind] = (kinds[f.type ?? f.kind] ?? 0) + 1;
    return { same: sig(T.F.FEATURES) === sig(again.FEATURES), count: T.F.FEATURES.length, kinds };
  });
  check('FEATURES are worked out the same every time', r.same, `${r.count} features: ${Object.entries(r.kinds).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  check('four kinds of wreck, a whale fall and the vents', ['launch', 'sloop', 'freighter', 'steamer', 'whalefall', 'vents'].every((k) => r.kinds[k]), Object.keys(r.kinds).join(' '));
}

// ---------- each wreck: built, resting on the floor, never holding up a frame ----------
// (and the reef on the nearest shallow pinnacle's crown, garden.js)
const wrecks = await page.evaluate(() => [
  ...T.F.FEATURES.filter((f) => f.kind === 'wreck' || f.kind === 'whalefall' || f.kind === 'vents'),
  T.F.FEATURES.find((f) => f.kind === 'pinnacle' && f.top > -30),
].filter(Boolean).map((f) => f.id));
for (const id of wrecks) {
  const r = await page.evaluate(async (id) => {
    const R = window.__reef;
    const f = T.F.FEATURES.find((g) => g.id === id);
    const from = [f.x + f.r * 1.1, f.y + Math.max(4, f.r * 0.3), f.z + f.r * 0.4];
    T.look(from, [f.x, f.y + 2, f.z]);
    R.things.resetTiming();
    await T.settle();
    const slot = R.things.slots.find((s) => s.f === f);
    // how it sits: of its lowest points, none far under the floor, and the hull's lowest not hanging over it
    let under = 0, hang = Infinity, verts = 0;
    for (const m of slot.meshes) {
      const p = m.geometry.attributes.position.array;
      for (let i = 0; i < p.length; i += 30) {
        // (against the floor it was laid on: the sand drifted against it since buries its foot, as it should)
        const y = p[i + 1], floor = T.A.bareFloorAt(p[i], p[i + 2]);
        verts++;
        if (y < floor - 3) under++;
        hang = Math.min(hang, y - floor);
      }
    }
    const st = R.things.stats();
    // (the fish living on it are given their homes and drawn once it is built)
    for (let i = 0; i < 120 && !R.things.residents.stats().drawn; i++) { R.advance(1 / 60); await new Promise((r) => setTimeout(r, 10)); }
    const rs = R.things.residents.stats();
    // (a pinnacle's reef is drawn with the island reefs' corals, not meshes of its own: count what is drawn of it)
    if (f.kind === 'pinnacle') for (let i = 0; i < 60 && !R.things.stats().crown; i++) { R.advance(1 / 60); await new Promise((r) => setTimeout(r, 10)); }
    return { crown: R.things.stats().crown, cells: slot.cells?.length ?? 0, fish: rs.drawn ? rs.bait + rs.snapper + rs.jack + rs.anthias : 0, kind: f.type ?? f.kind, built: slot.state === 2, meshes: slot.meshes.length, tris: slot.meshes.reduce((a, m) => a + m.geometry.index.count / 3, 0), solids: slot.solids.length, under: under / Math.max(1, verts), hang, worst: st.worstMs };
  }, id);
  await shot(`wreck-${r.kind}`);
  if (r.kind === 'pinnacle') check('the pinnacle\'s crown is grown over with reef when you come near', r.built && r.cells > 0 && r.crown > 500, `${r.cells} patches of reef, ${r.crown} corals and rocks drawn, ${r.solids} solid parts`);
  else check(`the ${r.kind} is built near you, and lies on the floor`, r.built && r.meshes > 0 && r.hang < 0.3 && r.under < 0.05,
    `${r.meshes} meshes, ${Math.round(r.tris / 1000)}k triangles, ${r.solids} solid parts; lowest point ${f2(r.hang)} m from the floor, ${(r.under * 100).toFixed(1)}% deep in it`);
  // A frame's building is timed by the wall clock, and with every suite running at once the machine can stop
  // this page for some milliseconds anywhere. So a slow frame is timed again on a second build (gone far
  // enough away for it to be let go, then back): a step that is really too long is slow both times.
  let again = null;
  if (r.worst >= 4) {
    again = await page.evaluate(async (id) => {
      const R = window.__reef;
      const f = T.F.FEATURES.find((g) => g.id === id), slot = R.things.slots.find((s) => s.f === f);
      // somewhere at sea with nothing to build near it
      let away = null;
      for (let a = 0; a < 6.28 && !away; a += 0.4) for (const d of [900, 1400, 1900]) {
        const x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
        if (Math.hypot(x, z) < 2400 && T.F.FEATURES.every((g) => Math.hypot(g.x - x, g.z - z) - g.r > 450)) { away = [x, z]; break; }
      }
      if (!away) return null;
      T.look([away[0], -20, away[1]], [away[0] + 10, -20, away[1]]);
      for (let i = 0; i < 40 && slot.state !== 0; i++) R.advance(1 / 60);
      T.look([f.x + f.r * 1.1, f.y + Math.max(4, f.r * 0.3), f.z + f.r * 0.4], [f.x, f.y + 2, f.z]);
      R.things.resetTiming();
      await T.settle();
      return slot.state === 2 ? R.things.stats().worstMs : null;
    }, id);
  }
  const worst = again === null ? r.worst : Math.min(r.worst, again);
  check(`building the ${r.kind} never holds up a frame`, worst < 4,
    `at most ${f2(worst)} ms of building in a frame${again === null ? '' : ` (${f2(r.worst)} ms the first time it was built, ${f2(again)} ms the second)`}`);
  if (['launch', 'sloop', 'freighter', 'pinnacle'].includes(r.kind)) check(`fish live on the ${r.kind}`, r.fish > 30, `${r.fish} fish drawn round it`);
}

// ---------- the swimmer: all the way down, and not through a hull ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef, S = R.swimmer;
    const t = T.A.DEEPS.find((d) => d.kind === 'trench');
    // the deepest floor near the trench's far end
    let best = null;
    for (let s = 0.75; s <= 1; s += 0.02) for (let w = -t.w; w <= t.w; w += 4) {
      const ax = t.x1 - t.x0, az = t.z1 - t.z0, l = Math.hypot(ax, az);
      const x = t.x0 + ax * s - (az / l) * w, z = t.z0 + az * s + (ax / l) * w, y = T.A.floorAt(x, z);
      if (!best || y < best.y) best = { x, y, z };
    }
    S.setPose([best.x, -20, best.z], [best.x + 1, -30, best.z]);
    S.release();
    S.script = { forward: 0, strafe: 0, rise: -1, turn: 0, boost: true };
    let low = 0;
    T.run(240, () => { low = Math.min(low, S.position.y); });
    const end = { y: S.position.y, state: S.state, floor: T.A.floorAt(S.position.x, S.position.z) };
    S.script = null;
    return { floor: best.y, low, end };
  });
  check('the swimmer can dive to the deepest floor', r.end.state === 'under' && r.low < r.floor + 2.5 && r.low > r.floor, `floor ${f2(r.floor)} m, got down to ${f2(r.low)} m`);
}
{
  const r = await page.evaluate(async () => {
    const R = window.__reef, S = R.swimmer;
    const f = T.F.FEATURES.find((g) => g.type === 'freighter');
    // level with the middle of the hull, 12 m off its side, swimming hard straight at it
    const from = T.local(f, 6, 4, 20), to = T.local(f, 6, 4, -20);
    T.look(from, to);
    await T.settle();
    S.setPose(from, to);
    S.release();
    S.script = { forward: 1, strafe: 0, rise: 0, turn: 0, boost: true };
    let nearest = 99;
    T.run(14, () => { nearest = Math.min(nearest, Math.abs(T.toLocal(f, S.position).z)); });
    S.script = null;
    return { nearest, end: T.toLocal(f, S.position) };
  });
  await shot('freighter-side');
  check('swimming hard into the freighter\'s side does not take you through it', r.nearest > 3.5, `came no nearer its middle than ${f2(r.nearest)} m (beam 12.4 m), ended ${f2(r.end.z)} m across`);
}

// ---------- what the GPU spends down there ----------
{
  const views = await page.evaluate(() => {
    const f = (t) => T.F.FEATURES.find((g) => g.type === t || g.kind === t);
    const fr = f('freighter'), st = f('steamer'), tr = T.A.DEEPS.find((d) => d.kind === 'trench');
    const mid = { x: (tr.x0 + tr.x1) / 2, z: (tr.z0 + tr.z1) / 2 };
    const floor = T.A.floorAt(mid.x, mid.z);
    return {
      wreck: [T.local(fr, 50, 10, 30), T.local(fr, 0, 3, 0)],
      steamer: [T.local(st, 30, 8, 20), T.local(st, 0, 2, 0)],
      trenchFloor: [[mid.x, floor + 4, mid.z], [mid.x + 60, floor + 2, mid.z + 5]],
      trenchEdge: [[tr.x0 - 30, -32, tr.z0 + 30], [mid.x, -120, mid.z]],
    };
  });
  const res = [];
  for (const [name, [from, to]] of Object.entries(views)) {
    const ms = await page.evaluate(async ([from, to]) => {
      T.look(from, to);
      await T.settle();
      T.look(from, to);
      await T.gpu(20);
      return T.gpu(60);
    }, [from, to]);
    res.push([name, ms]);
    await shot(`gpu-${name}`);
  }
  const worst = Math.max(...res.map(([, ms]) => ms));
  check('down there the GPU spends under 2.5 ms a frame (high)', worst < 2.5, res.map(([k, v]) => `${k} ${f2(v)} ms`).join(', '));
}

if (problems.length) {
  console.log(`\n${problems.length} PROBLEM(S):`);
  for (const p of [...new Set(problems)].slice(0, 10)) console.log(p.slice(0, 1500));
}
console.log(`\n${n - failed} of ${n} deep-sea checks pass (${Math.round((Date.now() - started) / 1000)} s)${problems.length ? `, ${problems.length} page problems` : ''}`);
await bye(failed || problems.length ? 1 : 0);
