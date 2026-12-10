// Life away from the home reef, checked by measurement: a reef and its fish round every other island, fish
// that get out of a swimmer's way and settle again, the animals of the open water, nothing of it at the home
// reef, and no frame that pays too much for building it. Runs on the real GPU, one 60 Hz step at a time.
// Stills go to .world-check/outer.
//   node scripts/outer.mjs [--built]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const out = path.resolve('.world-check/outer');
fs.mkdirSync(out, { recursive: true });
const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 1280, height: 720, timeout: 300000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => {
  const text = m.text();
  if (m.type() === 'error' || (m.type() === 'warning' && /WGSL|shader|pipeline/i.test(text))) problems.push(`${m.type()} ${text}`);
});
await page.goto(`${url}?hud=0`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });

let failed = 0, n = 0;
const check = (name, ok, detail) => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };
const f2 = (v) => +(+v).toFixed(2);
const shot = async (name) => {
  await page.evaluate(() => window.__reef.advance(1 / 60));
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
};
const started = Date.now();

await page.evaluate(async () => {
  const R = window.__reef;
  R.freeze();
  const A = await import('/src/world/archipelago.js');
  const S = await import('/src/world/isle-shape.js');
  const L = await import('/src/world/layout.js');
  const B = await import('/src/life/outer-blue.js');
  const P = await import('/src/life/outer-plan.js');
  const { CAMERAS } = await import('/src/world/cameras.js');
  const T = (window.T = { A, S, L, B, P, CAMERAS });
  /** Nothing of ours is out: not drawn, and no part of it a draw would pick up. */
  T.dark = () => {
    let meshes = 0;
    R.outer.group.traverse((o) => { if (o.isMesh && o.visible && (o.count ?? 1) > 0) meshes++; });
    return { mode: R.outer.mode, visible: R.outer.group.visible, meshes };
  };
  T.run = (seconds, each) => { for (let i = 0, k = Math.round(seconds * 60); i < k; i++) { R.advance(1 / 60); each?.(i / 60); } };
  T.camera = (from, to) => { R.swimmer.script = null; R.swimmer.setPose(from, to); };
  T.swimmer = (from, to, input = null) => {
    R.swimmer.setPose(from, to);
    R.swimmer.release();
    R.swimmer.script = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false, ...input };
  };
  /** Frames until everything is built and its shaders are compiled (that part runs in the background). */
  T.ready = async () => {
    for (let i = 0; i < 1200 && R.outer.state !== 'ready'; i++) {
      R.advance(1 / 60);
      await new Promise((r) => setTimeout(r, 8));
    }
    return R.outer.state;
  };
  /** Over the outer edge of an island's reef flat, where the floor starts to fall away: facing along the shore. */
  T.reefSpot = (isle) => {
    const toHome = Math.atan2(L.HOME.z - isle.z, L.HOME.x - isle.x);
    for (let k = 0; k < 24; k++) {
      const a = toHome + k * 0.26 * (k % 2 ? 1 : -1);
      const coast = S.coastline(a, isle);
      for (let d = coast + 4; d < coast + 220; d += 1.5) {
        const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
        if (A.islandAt(x, z) !== isle) break;
        const y = A.floorAt(x, z);
        if (y < -3.4) return { x, z, a, floor: y };
      }
    }
    return null;
  };
  T.kind = (species) => R.outer.fish.kinds.find((k) => k.def.species === species);
  T.read = async (kind) => {
    const [p, v] = await Promise.all([R.renderer.getArrayBufferAsync(kind.positions.value), R.renderer.getArrayBufferAsync(kind.velocities.value)]);
    return { p: new Float32Array(p), v: new Float32Array(v) };
  };
  /** One group of fish: how high over its home, how frightened, how near a point. */
  T.group = async (kind, g, at) => {
    const { p, v } = await T.read(kind);
    const h = kind.homes[g];
    let y = 0, panic = 0, top = 0, nearest = 99, off = 0;
    for (let i = g * kind.per; i < (g + 1) * kind.per; i++) {
      y += (p[i * 4 + 1] - h.y) / kind.per;
      panic += v[i * 4 + 3] / kind.per;
      top = Math.max(top, v[i * 4 + 3]);
      off += Math.hypot(p[i * 4] - h.x, p[i * 4 + 2] - h.z) / kind.per;
      if (at) nearest = Math.min(nearest, Math.hypot(p[i * 4] - at.x, p[i * 4 + 1] - at.y, p[i * 4 + 2] - at.z));
    }
    return { y, panic, top, nearest, off };
  };
  /** Every fish of ours that is out: any in the air or in the sand? */
  T.fishBounds = async () => {
    let count = 0, above = 0, below = 0, worst = 0;
    for (const kind of R.outer.fish.kinds) {
      if (!kind.active) continue;
      const { p } = await T.read(kind);
      for (let g = 0; g < kind.groups; g++) {
        if (!kind.homes[g].active) continue;
        for (let i = g * kind.per; i < (g + 1) * kind.per; i++) {
          const x = p[i * 4], y = p[i * 4 + 1], z = p[i * 4 + 2];
          if (y < -500) continue; // not out yet
          count++;
          if (y > -0.15) above++;
          const under = A.floorAt(x, z) - y;
          worst = Math.max(worst, under);
          if (under > 0.12) below++;
        }
      }
    }
    return { count, above, below, worst };
  };
  /** Every coral and critter planted: none breaks the surface or is buried. */
  T.coralBounds = () => {
    let count = 0, above = 0, below = 0;
    const which = {};
    for (const cell of R.outer.cells.values()) {
      for (const [kind, data] of Object.entries(cell.kinds ?? {})) {
        for (let o = 0; o < data.length; o += 24) {
          count++;
          const x = data[o + 12], y = data[o + 13], z = data[o + 14];
          const size = Math.hypot(data[o], data[o + 1], data[o + 2]);
          // the colony's highest point: its height (or for the small things, most of their reach) at its scale
          const K = T.P.KINDS[kind];
          const top = y + 0.07 * size + (K.top ? K.top[1] : K.reach * 0.75) * Math.hypot(data[o + 4], data[o + 5], data[o + 6]);
          if (top > -0.1) { above++; which[kind + '^'] = (which[kind + '^'] ?? 0) + 1; }
          // set into the floor a little, as on the home reef, but no deeper
          if (y < A.floorAt(x, z) - 0.08 * size - 0.12) { below++; which[kind] = (which[kind] ?? 0) + 1; }
        }
      }
    }
    return { count, above, below, which };
  };
});

// ---------- the home reef: nothing of ours is built, drawn or run ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const seen = [];
    for (const name of ['hero', 'garden']) {
      T.camera(T.CAMERAS[name].position, T.CAMERAS[name].target);
      T.run(1);
      seen.push(`${name}: ${R.outer.state}, mode ${R.outer.mode}, ${R.outer.cells.size} cells, drawn ${R.outer.group.visible}`);
    }
    return { ok: R.outer.state === 'idle' && R.outer.mode === 'off' && !R.outer.group.visible && R.outer.cells.size === 0, seen, startMs: R.outer.stats().startMs };
  });
  check('nothing is built or drawn at the home reef', r.ok, r.seen.join('; '));
  check('and it costs next to nothing to start up', r.startMs < 4, `${f2(r.startMs)} ms at load`);
}

// ---------- every other island has a reef and fish on it ----------
const islands = await page.evaluate(() => T.A.ISLANDS.filter((i) => i.kind !== 'home').map((i) => i.id));
const visits = [];
for (const id of islands) {
  const r = await page.evaluate(async (id) => {
    const R = window.__reef;
    const isle = T.A.ISLANDS.find((i) => i.id === id);
    const spot = T.reefSpot(isle);
    if (!spot) return { id, kind: isle.kind, none: true };
    const y = Math.max(spot.floor + 1.6, -3.2);
    // facing along the shore
    const along = spot.a + Math.PI / 2;
    T.camera([spot.x, y, spot.z], [spot.x + Math.cos(along) * 10, y - 1.5, spot.z + Math.sin(along) * 10]);
    const state = await T.ready();
    R.outer.resetTiming();
    T.run(4.5);
    const s = R.outer.stats();
    const fish = await T.fishBounds();
    const species = R.outer.fish.kinds.filter((k) => k.homes.some((h) => h.active)).map((k) => k.def.species);
    return { id, kind: isle.kind, state, mode: s.mode, island: s.island, planted: s.planted, drawn: s.drawn, fish: s.fish, groups: s.groups,
      species, coral: T.coralBounds(), bounds: fish, worstMs: s.worstMs, worstPlant: s.worstPlant, avgMs: s.updateMs / Math.max(1, s.frames), meshes: s.meshes };
  }, id);
  visits.push(r);
  if (visits.length <= 3) await shot(`island-${id}`);
  if (visits.length === 1 && !r.none) {
    // and the same reef from the surface, looking down and along it
    await page.evaluate((id) => {
      const isle = T.A.ISLANDS.find((i) => i.id === id);
      const spot = T.reefSpot(isle);
      const along = spot.a + Math.PI / 2;
      T.camera([spot.x, 0.6, spot.z], [spot.x + Math.cos(along) * 7, -3, spot.z + Math.sin(along) * 7]);
      T.run(0.5);
    }, id);
    await shot(`island-${id}-surface`);
  }
}
{
  const lush = visits.filter((v) => !v.none && v.mode === 'reef' && v.island === v.id && v.planted > 300 && v.fish > 100);
  check(`every other island has a reef with fish on it`, lush.length === visits.length,
    visits.map((v) => (v.none ? `${v.id}: no reef spot` : `${v.id} ${v.kind}: ${v.planted} corals, ${v.fish} fish in ${v.groups} groups`)).join('; '));
  const mixes = new Set(visits.filter((v) => v.species).map((v) => v.species.join(',')));
  check('each island keeps its own mix of fish', mixes.size >= Math.min(3, visits.length), `${mixes.size} different mixes over ${visits.length} islands`);
  const coral = visits.reduce((a, v) => ({ count: a.count + (v.coral?.count ?? 0), above: a.above + (v.coral?.above ?? 0), below: a.below + (v.coral?.below ?? 0) }), { count: 0, above: 0, below: 0 });
  const which = {};
  for (const v of visits) for (const [k, c] of Object.entries(v.coral?.which ?? {})) which[k] = (which[k] ?? 0) + c;
  check('no coral breaks the surface or lies buried', coral.count > 0 && coral.above === 0 && coral.below === 0,
    `${coral.above} above, ${coral.below} buried, of ${coral.count}${coral.above + coral.below ? ' ' + JSON.stringify(which) : ''}`);
  const fish = visits.reduce((a, v) => ({ count: a.count + (v.bounds?.count ?? 0), above: a.above + (v.bounds?.above ?? 0), below: a.below + (v.bounds?.below ?? 0), worst: Math.max(a.worst, v.bounds?.worst ?? 0) }), { count: 0, above: 0, below: 0, worst: 0 });
  check('no fish is out of the water or in the sand', fish.count > 0 && fish.above === 0 && fish.below === 0,
    `${fish.above} above, ${fish.below} under the floor (deepest ${f2(fish.worst)} m), of ${fish.count}`);
  const worst = Math.max(...visits.map((v) => v.worstMs ?? 0)), plant = Math.max(...visits.map((v) => v.worstPlant ?? 0));
  const build = await page.evaluate(() => window.__reef.outer.stats());
  check('streaming a reef in never holds up a frame', worst < 8 && build.worstBuild < 8,
    `worst frame ${f2(worst)} ms of updating (planting at most ${f2(plant)} ms), first build ${f2(build.buildMs)} ms over frames, at most ${f2(build.worstBuild)} ms at once`);
}

// ---------- the fish on a coral head dive into it when you come at them, and come out again ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef;
    // a reef we know is lush, a group over a head with water to swim at it through
    const visit = T.A.ISLANDS.find((i) => i.kind !== 'home');
    const spot = T.reefSpot(visit);
    T.camera([spot.x, Math.max(spot.floor + 1.6, -3.2), spot.z], [visit.x, -3, visit.z]);
    T.run(4);
    let pick = null;
    for (const species of ['chromis', 'anthias']) {
      const kind = T.kind(species);
      kind.homes.forEach((h, g) => {
        if (!h.active || h.y > -1.6 || pick) return;
        pick = { kind, g, h };
      });
    }
    if (!pick) return { none: true };
    const { kind, g, h } = pick;
    // 9 m off, level with the top of the coral, still
    const a = Math.atan2(R.camera.position.z - h.z, R.camera.position.x - h.x);
    const from = [h.x + Math.cos(a) * 9, Math.min(h.y + 0.8, -0.8), h.z + Math.sin(a) * 9];
    T.camera(from, [h.x, h.y, h.z]);
    T.run(5);
    const before = await T.group(kind, g, R.camera.position);
    // swim straight at it
    T.swimmer(from, [h.x, h.y + 0.4, h.z], { forward: 0.7 });
    let peak = 0, low = 99, nearest = 99, closest = 99;
    for (let i = 0; i < 80; i++) {
      T.run(0.1);
      const s = await T.group(kind, g, R.camera.position);
      peak = Math.max(peak, s.panic);
      low = Math.min(low, s.y);
      nearest = Math.min(nearest, s.nearest);
      closest = Math.min(closest, Math.hypot(R.camera.position.x - h.x, R.camera.position.z - h.z));
      if (closest < 1.2) break;
    }
    // back off and hang still
    T.camera(from, [h.x, h.y, h.z]);
    T.run(9);
    const after = await T.group(kind, g, R.camera.position);
    // for the picture: a few metres off the head, slightly above, still
    const near = [h.x + Math.cos(a) * 3.2, Math.min(h.y + 1.1, -0.6), h.z + Math.sin(a) * 3.2];
    T.camera(near, [h.x, h.y + 0.2, h.z]);
    T.run(4);
    return { species: kind.def.species, before, peak, low, nearest, closest, after, head: h.r };
  });
  await shot('reef-fish');
  if (r.none) check('fish over a coral head dive into it when approached', false, 'no group over a head found');
  else {
    check(`${r.species} over a coral head take fright and dive into it when approached`, r.peak > 0.35 && r.low < r.before.y - 0.3,
      `mean fright ${f2(r.before.panic)} -> ${f2(r.peak)}, height over the coral ${f2(r.before.y)} -> ${f2(r.low)} m, swimmer got within ${f2(r.closest)} m`);
    check('and come out again once left alone', r.after.panic < 0.15 && r.after.y > r.low + 0.2,
      `fright back to ${f2(r.after.panic)}, height back to ${f2(r.after.y)} m`);
  }
}

// ---------- a school parts round a sprinting swimmer, then settles ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef;
    let pick = null;
    for (const species of ['snapper', 'sergeant', 'fusilier']) {
      const kind = T.kind(species);
      kind.homes.forEach((h, g) => { if (h.active && !pick) pick = { kind, g, h }; });
    }
    if (!pick) return { none: true };
    const { kind, g } = pick;
    const centre = async () => {
      const { p } = await T.read(kind);
      const c = { x: 0, y: 0, z: 0 };
      for (let i = g * kind.per; i < (g + 1) * kind.per; i++) { c.x += p[i * 4] / kind.per; c.y += p[i * 4 + 1] / kind.per; c.z += p[i * 4 + 2] / kind.per; }
      return c;
    };
    let c = await centre();
    T.camera([c.x + 14, c.y, c.z], [c.x, c.y, c.z]);
    T.run(4);
    c = await centre();
    T.swimmer([c.x + 6, c.y, c.z], [c.x - 10, c.y, c.z], { forward: 1, boost: true });
    let peak = 0, nearest = 99, through = 99;
    for (let i = 0; i < 40; i++) {
      T.run(0.1);
      const s = await T.group(kind, g, R.camera.position);
      peak = Math.max(peak, s.top);
      nearest = Math.min(nearest, s.nearest);
      // how close the swimmer came to the middle of the school
      const m = await centre();
      through = Math.min(through, Math.hypot(m.x - R.camera.position.x, m.y - R.camera.position.y, m.z - R.camera.position.z));
    }
    T.camera([c.x + 16, c.y, c.z + 6], [c.x, c.y, c.z]);
    T.run(7);
    const after = await T.group(kind, g, R.camera.position);
    return { species: kind.def.species, peak, nearest, through, after: after.panic };
  });
  if (r.none) check('a school parts round a sprinting swimmer', false, 'no school out');
  else {
    check(`a school of ${r.species} parts round a sprinting swimmer`, r.through < 3 && r.peak > 0.4 && r.nearest > 0.35,
      `swam within ${f2(r.through)} m of its middle; fright up to ${f2(r.peak)}, no fish nearer than ${f2(r.nearest)} m to the swimmer's eye`);
    check('and settles again', r.after < 0.15, `fright down to ${f2(r.after)}`);
  }
}

// ---------- the reef shark comes by, and keeps its distance ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const s = R.outer.shark;
    if (!s) return { none: true };
    s.wait = 0;
    let seen = 0, nearest = 99;
    T.run(40, () => {
      if (!s.on) return;
      seen++;
      nearest = Math.min(nearest, s.mesh.position.distanceTo(R.camera.position));
    });
    return { seen: seen / 60, nearest };
  });
  if (!r.none) check('a reef shark cruises by and keeps its distance', r.seen > 5 && r.nearest > 2.2, `in the water near you for ${f2(r.seen)} s, never nearer than ${f2(r.nearest)} m`);
}

// ---------- what it costs the CPU, hanging still and swimming along a reef ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef;
    const isle = T.A.ISLANDS.find((i) => i.kind !== 'home');
    const spot = T.reefSpot(isle);
    const y = Math.max(spot.floor + 1.6, -3.2), along = spot.a + Math.PI / 2;
    const ahead = (k) => [spot.x + Math.cos(along) * k, y - 0.6, spot.z + Math.sin(along) * k];
    T.camera([spot.x, y, spot.z], ahead(10));
    await T.ready();
    T.run(6);
    R.outer.resetTiming();
    T.run(5);
    let s = R.outer.stats();
    const still = s.updateMs / s.frames;
    R.outer.resetTiming();
    T.swimmer([spot.x, y, spot.z], ahead(60), { forward: 0.6 });
    const from = R.camera.position.clone();
    T.run(10);
    s = R.outer.stats();
    return { still, swim: s.updateMs / s.frames, worst: s.worstMs, metres: R.camera.position.distanceTo(from) };
  });
  check('on a reef it costs the CPU under 0.3 ms a frame', r.still < 0.3 && r.swim < 0.3,
    `${f2(r.still)} ms hanging still, ${f2(r.swim)} ms swimming ${Math.round(r.metres)} m along the reef (worst frame ${f2(r.worst)} ms)`);
}

// ---------- the open water ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef;
    const { A, L, B } = T;
    let blue = null;
    for (let d = 320; d < 1500 && !blue; d += 60) for (let a = 0; a < 6.28 && !blue; a += 0.29) {
      const x = L.HOME.x + Math.cos(a) * d, z = L.HOME.z + Math.sin(a) * d;
      if (A.floorAt(x, z) > -28) continue;
      if (A.ISLANDS.some((i) => Math.hypot(x - i.x, z - i.z) < i.reach + 130)) continue;
      blue = { x, z };
    }
    if (!blue) return { none: true };
    T.camera([blue.x, -5, blue.z], [blue.x + 10, -5, blue.z]);
    await T.ready();
    R.outer.blue.hurry();
    T.run(8);
    const mode = R.outer.mode, visitor = R.outer.blue.visitor;
    const jacks = R.outer.blue.jacks;
    let near = 0;
    if (jacks.on) {
      const p = new Float32Array(await R.renderer.getArrayBufferAsync(jacks.positions.value));
      for (let i = 0; i < jacks.N; i++) if (Math.hypot(p[i * 4] - blue.x, p[i * 4 + 1] + 5, p[i * 4 + 2] - blue.z) < 50) near++;
    }
    // for the picture: wait for them to come close, and look at them
    const c = jacks.anchor.value;
    for (let i = 0; i < 100 && R.outer.blue.visitor === 'jacks' && Math.hypot(c.x - blue.x, c.z - blue.z) > 11; i++) T.run(0.2);
    T.camera([blue.x, -5, blue.z], [c.x, c.y, c.z]);
    return { mode, visitor, near, N: jacks.N, at: [Math.round(blue.x), Math.round(blue.z)] };
  });
  if (r.none) check('open water: a school comes by', false, 'no open water found');
  else check('out in the blue a school of trevally comes by', r.mode === 'blue' && r.visitor === 'jacks' && r.near > r.N * 0.6,
    `mode ${r.mode}, ${r.near} of ${r.N} trevally within 50 m at (${r.at})`);
  await shot('blue-jacks');
}
{
  const r = await page.evaluate(async () => {
    const R = window.__reef;
    const c = R.camera.position;
    const ball = T.B.nearestBait(c.x, c.z, 1500);
    if (!ball) return { none: true };
    // off the side of a boat, 30 m from the birds
    T.camera([ball.x - 30, 1.6, ball.z], [ball.x, 4, ball.z]);
    const plunges = R.outer.blue.stats().plunges ?? 0;
    T.run(14);
    const B = R.outer.blue, at = B.ball;
    let up = 0;
    for (let i = 0; i < B.birds.count; i++) {
      const m = new Float32Array(B.birds.instanceMatrix.array.buffer, i * 64, 16);
      if (m[13] > 3 && Math.hypot(m[12] - at.x, m[14] - at.z) < 30) up++;
    }
    const p = new Float32Array(await R.renderer.getArrayBufferAsync(B.bait.positions.value));
    let tight = 0;
    for (let i = 0; i < B.bait.N; i++) if (Math.hypot(p[i * 4] - at.x, p[i * 4 + 1] - at.y, p[i * 4 + 2] - at.z) < 4) tight++;
    return { up, birds: B.birds.count, dives: B.stats().plunges - plunges, tight, N: B.bait.N, mode: R.outer.mode };
  });
  if (r.none) check('seabirds work a bait ball', false, 'no bait ball within 1.5 km');
  else check('seabirds circle a ball of bait and dive into it', r.up >= 4 && r.dives >= 2 && r.tight > r.N * 0.7,
    `${r.up} of ${r.birds} birds circling overhead, ${r.dives} dives in 14 s, ${r.tight} of ${r.N} bait within 4 m of the ball`);
  await shot('blue-birds');
}
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const B = R.outer.blue;
    const c = R.camera.position.clone();
    const flown = B.stats().flown;
    let most = 0, low = 99;
    // the boat at speed, straight across the blue
    T.run(9, (t) => {
      const x = c.x + 11 * t;
      T.camera([x, 1.3, c.z + 40], [x + 10, 1.0, c.z + 40]);
      most = Math.max(most, B.stats().flying);
      for (let i = 0; i < B.flyers.count; i++) {
        const m = B.flyers.instanceMatrix.array;
        if (m[i * 16] !== 0) low = Math.min(low, m[i * 16 + 13]);
      }
    });
    return { flights: B.stats().flown - flown, most };
  });
  check('flying fish burst from ahead of a fast boat', r.flights >= 2 && r.most >= 1, `${r.flights} took off in 9 s, up to ${r.most} in the air at once`);
  // for the picture: on at speed until one is up and well clear of the water, then look at it
  const pic = await page.evaluate(() => {
    const R = window.__reef, B = R.outer.blue;
    const c = R.camera.position.clone();
    for (let i = 0; i < 1800; i++) {
      const x = c.x + 11 * (i / 60);
      T.camera([x, 1.3, c.z], [x + 10, 1.0, c.z]);
      R.advance(1 / 60);
      const m = B.flyers.instanceMatrix.array;
      for (let k = 0; k < B.flyers.count; k++) {
        const d = Math.hypot(m[k * 16 + 12] - x, m[k * 16 + 14] - c.z);
        if (m[k * 16 + 13] > 0.5 && d > 4 && d < 9) {
          T.camera([x, 1.3, c.z], [m[k * 16 + 12], m[k * 16 + 13] - 0.6, m[k * 16 + 14]]);
          return { frame: i, d };
        }
      }
    }
    return null;
  });
  if (!pic) console.log('       (no flying fish near enough for the picture)');
  await shot('blue-flyers');
}

// ---------- ashore on another island, and back at the home reef: all of it gone again ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef;
    const seen = [];
    let ok = true;
    // up the beach of the first island we find a dry spot on, a few metres in from the waterline
    for (const isle of T.A.ISLANDS) {
      if (isle.kind === 'home') continue;
      const a = Math.atan2(T.L.HOME.z - isle.z, T.L.HOME.x - isle.x);
      const coast = T.S.coastline(a, isle);
      let land = null;
      for (let d = coast; d > coast - 40 && !land; d -= 1) {
        const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
        if (T.A.floorAt(x, z) > 0.6) land = { x, z, y: T.A.floorAt(x, z) };
      }
      if (!land) continue;
      // swim in to it first, so there is something to put away
      const sea = { x: isle.x + Math.cos(a) * (coast + 30), z: isle.z + Math.sin(a) * (coast + 30) };
      T.camera([sea.x, -1.5, sea.z], [land.x, -1.5, land.z]);
      await T.ready();
      T.run(2);
      const before = R.outer.mode;
      R.swimmer.setPose([land.x, land.y + 1.68, land.z], [isle.x, land.y + 1.68, isle.z]);
      T.run(1.5);
      const d = T.dark(), eye = R.camera.position.y - T.A.floorAt(R.camera.position.x, R.camera.position.z);
      ok = ok && before === 'reef' && d.mode === 'off' && !d.visible && eye > 1;
      seen.push(`ashore on ${isle.id}: ${before} -> ${d.mode}, drawn ${d.visible}, eye ${eye.toFixed(2)} m over the ground`);
      break;
    }
    for (const name of ['hero', 'garden']) {
      T.camera(T.CAMERAS[name].position, T.CAMERAS[name].target);
      T.run(1.5);
      const d = T.dark();
      ok = ok && d.mode === 'off' && !d.visible && d.meshes === 0;
      seen.push(`${name}: mode ${d.mode}, drawn ${d.visible}, ${d.meshes} meshes out`);
    }
    return { ok, seen };
  });
  check('ashore, and back at the home reef, none of it is drawn or run', r.ok, r.seen.join('; '));
}

if (problems.length) {
  console.log(`\n${problems.length} PROBLEM(S):`);
  for (const p of [...new Set(problems)].slice(0, 10)) console.log(p.slice(0, 1500));
}
console.log(`\n${n - failed} of ${n} outer-life checks pass (${Math.round((Date.now() - started) / 1000)} s)${problems.length ? `, ${problems.length} page problems` : ''}`);
await bye(failed || problems.length ? 1 : 0);
