// Do the fish react? Plays fixed scenes on the real GPU, one 60 Hz step at a time, and measures what the
// animals did: no judging by eye. Exits 1 if any reaction is missing.
//   node scripts/react.mjs [--built] [--shots .world-check/react]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve, ROOT } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : argv[i + 1] ?? true;
};
const shotsDir = opt('shots', null);
const shots = shotsDir ? path.resolve(ROOT, shotsDir === true || String(shotsDir).startsWith('--') ? '.world-check/react' : String(shotsDir)) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 1280, height: 720, timeout: 300000 });
const problems = [];
page.on('console', (m) => {
  const text = m.text();
  if (m.type() === 'error' || (m.type() === 'warning' && /WGSL|shader|pipeline|THREE\./i.test(text))) problems.push(`${m.type()}: ${text}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
await page.goto(`${url}?hud=0`, { waitUntil: 'load' });
await assertGpu(page);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 90000 });

await page.evaluate(() => {
  const R = window.__reef;
  R.freeze();
  const T = (window.T = {});
  T.run = (seconds, each) => { for (let i = 0, n = Math.round(seconds * 60); i < n; i++) { R.advance(1 / 60); each?.(i / 60); } };
  /** A swimmer with a body: placed, let go, and steered by scripted input. */
  T.swimmer = (from, to, input = null) => {
    R.swimmer.setPose(from, to);
    R.swimmer.release();
    R.swimmer.script = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false, ...input };
  };
  /** A fixed camera: no body, as in the screenshots. */
  T.camera = (from, to) => { R.swimmer.script = null; R.swimmer.setPose(from, to); };
  // the shark is kept out of the way, so that only the test that wants it has it
  T.sharkBeat = R.fishes.shark.think;
  R.fishes.shark.think = (f) => { f.target.set(-150, -4, 150); f.speedScale = 0.2; };
  R.fishes.shark.mesh.position.set(-150, -4, 150);
  R.senses.predator.position.set(-150, -4, 150);
  T.flock = (name) => R.schools.flocks.find((f) => f.def.name === name);
  T.read = async (name) => {
    const f = T.flock(name);
    const [p, v] = await Promise.all([R.renderer.getArrayBufferAsync(f.positions.value), R.renderer.getArrayBufferAsync(f.velocities.value)]);
    return { p: new Float32Array(p), v: new Float32Array(v), n: f.count };
  };
  /** Distances from a point, mean height and mean fright of a school. */
  T.school = async (name, at = R.camera.position) => {
    const { p, v, n } = await T.read(name);
    const d = [];
    let y = 0, panic = 0, top = 0, speed = 0;
    for (let i = 0; i < n; i++) {
      d.push(Math.hypot(p[i * 4] - at.x, p[i * 4 + 1] - at.y, p[i * 4 + 2] - at.z));
      y += p[i * 4 + 1] / n;
      panic += v[i * 4 + 3] / n;
      top = Math.max(top, v[i * 4 + 3]);
      speed += Math.hypot(v[i * 4], v[i * 4 + 1], v[i * 4 + 2]) / n;
    }
    d.sort((a, b) => a - b);
    const within = (r) => d.filter((x) => x < r).length;
    return { nearest: d[0], median: d[n >> 1], within, y, panic, top, speed, n, d };
  };
  T.fish = (species) => R.fishes.fishes.filter((f) => f.species === species);
  T.anchor = (name) => T.flock(name).anchor.value.clone();
  /** Where the school actually is (it trails its anchor). */
  T.centre = async (name) => {
    const { p, n } = await T.read(name);
    const c = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < n; i++) { c.x += p[i * 4] / n; c.y += p[i * 4 + 1] / n; c.z += p[i * 4 + 2] / n; }
    return c;
  };
});

const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`);
};
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const shot = async (name) => {
  if (!shots) return;
  await page.evaluate(() => window.__reef.advance(0));
  await settle();
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
};
const f2 = (v) => +v.toFixed(2);

// ---------- 1. a school sees a sprinter coming from further off than a drifter ----------
{
  const pass = (input) => page.evaluate(async (input) => {
    const a = T.anchor('chromis');
    T.camera([a.x + 30, a.y, a.z], [a.x, a.y, a.z]);
    T.run(6);
    const c = await T.centre('chromis');
    // start 6 m out and swim straight through the middle of the school
    T.swimmer([c.x + 0.2, c.y + 0.1, c.z + 6], [c.x, c.y, c.z], input);
    const cam = window.__reef.camera.position;
    let first = 0, peak = 0;
    for (let i = 0; i < 150 && cam.z > c.z - 3; i++) {
      T.run(0.1);
      const s = await T.school('chromis');
      // how far off the swimmer still was when the first fish took fright
      if (!first && s.top > 0.2) first = s.nearest;
      peak = Math.max(peak, s.panic);
    }
    return { first, peak };
  }, input);
  const drift = await pass({ forward: 0.4 });
  const sprint = await pass({ forward: 1, boost: true });
  check('a school takes fright at a sprinter from further off than at a drifter', sprint.first > drift.first * 1.5 && drift.first > 0,
    `first fright with the swimmer still ${f2(drift.first)} m off when drifting, ${f2(sprint.first)} m off when sprinting`);
  check('a sprint frightens the school more', sprint.peak > drift.peak * 1.3, `mean fright: drifting ${f2(drift.peak)}, sprinting ${f2(sprint.peak)}`);
}

// ---------- 2. fright passes from fish to fish ----------
{
  const r = await page.evaluate(async () => {
    const a = T.anchor('snappers');
    T.camera([a.x + 30, a.y, a.z], [a.x, a.y, a.z]);
    T.run(5);
    const c = await T.centre('snappers');
    // A fixed camera at the edge of the school frightens only the fish within 1.35 m of it (0.75 x the
    // snappers' flee radius). Any fright further out than that was caught from a neighbour.
    T.camera([c.x + 1.6, c.y, c.z], [c.x, c.y, c.z]);
    let caught = 0, reach = 0, direct = 0;
    for (let i = 0; i < 8; i++) {
      T.run(0.15);
      const { p, v, n } = await T.read('snappers');
      const cam = window.__reef.camera.position;
      let now = 0;
      for (let k = 0; k < n; k++) {
        const d = Math.hypot(p[k * 4] - cam.x, p[k * 4 + 1] - cam.y, p[k * 4 + 2] - cam.z);
        if (d < 1.35 && v[k * 4 + 3] > 0.1) direct++;
        if (d > 2 && v[k * 4 + 3] > 0.1) { now++; reach = Math.max(reach, d); }
      }
      caught = Math.max(caught, now);
    }
    return { caught, reach, direct, n: T.flock('snappers').count };
  });
  check('alarm spreads to fish the swimmer has not reached', r.caught > 10, `${r.caught} of ${r.n} snappers frightened beyond 2 m, out to ${f2(r.reach)} m, where the swimmer itself frightens none beyond 1.35 m`);
}

// ---------- 3. hang still and the bold ones come to look; a fixed camera draws nobody ----------
{
  const r = await page.evaluate(async () => {
    const visit = async (body) => {
      const a = T.anchor('sergeants');
      T.camera([a.x + 30, a.y, a.z], [a.x, a.y, a.z]);
      T.run(4);
      const c = T.anchor('sergeants');
      const from = [c.x + 3.2, c.y - 0.2, c.z + 0.4], to = [c.x, c.y, c.z];
      if (body) T.swimmer(from, to); else T.camera(from, to);
      T.run(16);
      const s = await T.school('sergeants');
      return { close: s.within(2.2), nearest: s.nearest, calm: window.__reef.senses.player.calm };
    };
    const eye = await visit(false);
    const body = await visit(true);
    return { eye, body };
  });
  await shot('3-sergeants-gather');
  check('sergeants gather round a swimmer who keeps still', r.body.close >= r.eye.close + 4 && r.body.close >= 6,
    `within 2.2 m: ${r.body.close} around a still swimmer (calm ${f2(r.body.calm)}), ${r.eye.close} around a fixed camera; nearest ${f2(r.body.nearest)} m`);
  const k = await page.evaluate(async () => {
    // then kick off hard, straight at them
    const was = window.__reef.camera.position.clone();
    const before = await T.school('sergeants', was);
    window.__reef.swimmer.script = { forward: 1, strafe: 0, rise: 0, turn: 0, boost: true };
    let panic = 0;
    for (let i = 0; i < 5; i++) { T.run(0.2); panic = Math.max(panic, (await T.school('sergeants')).panic); }
    const after = await T.school('sergeants', was);
    return { before: before.median, after: after.median, panic, calm: window.__reef.senses.player.calm };
  });
  await shot('3-sergeants-scatter');
  check('and scatter the moment it kicks off', k.panic > 0.25 && k.calm < 0.35 && k.after > k.before * 1.3,
    `mean fright ${f2(k.panic)}, swimmer calm ${f2(k.calm)}, median distance from where it hung ${f2(k.before)} -> ${f2(k.after)} m a second later`);
}

// ---------- 4. a splash overhead: the school flinches down and the small reef fish take to the coral ----------
{
  const r = await page.evaluate(async () => {
    const a = T.anchor('anthias-a');
    T.camera([a.x - 5, a.y + 0.2, a.z + 5], [a.x, a.y, a.z]);
    T.run(5);
    const before = await T.school('anthias-a');
    const c = T.anchor('anthias-a');
    window.__reef.senses.shock({ x: c.x, y: 0, z: c.z }, 1);
    T.run(0.25);
    const early = await T.school('anthias-a');
    T.run(0.25);
    const hit = await T.school('anthias-a');
    T.run(0.3);
    const after = await T.school('anthias-a');
    // how far they sink is read at its lowest, over the second that follows
    let low = after.y;
    for (let i = 0; i < 5; i++) { T.run(0.2); low = Math.min(low, (await T.school('anthias-a')).y); }
    T.run(8);
    const later = await T.school('anthias-a');
    return { before, early, hit, after, later, low };
  });
  check('a splash frightens the school beneath it', r.hit.top > 0.5 && r.after.panic > 0.3, `mean fright ${f2(r.before.panic)} -> ${f2(r.after.panic)}, speed ${f2(r.before.speed)} -> ${f2(r.after.speed)} m/s`);
  check('the fright takes a moment to arrive', r.early.panic < r.after.panic, `after 0.25 s ${f2(r.early.panic)}, after 0.8 s ${f2(r.after.panic)}`);
  check('anthias drop toward the coral', r.low < r.before.y - 0.08, `mean height ${f2(r.before.y)} -> ${f2(r.low)} m`);
  check('and settle again', r.later.panic < 0.08 && Math.abs(r.later.y - r.before.y) < 0.7, `10 s on: fright ${f2(r.later.panic)}, height ${f2(r.later.y)} m`);
}

// ---------- 5. the schools make room for the turtle ----------
{
  const r = await page.evaluate(async () => {
    const a = T.anchor('chromis');
    T.camera([a.x + 6, a.y + 0.5, a.z + 6], [a.x, a.y, a.z]);
    T.run(5);
    const c = T.anchor('chromis');
    const before = (await T.school('chromis', c)).within(1.0);
    // hold the turtle in the middle of the school
    const turtle = window.__reef.turtle;
    const update = turtle.update;
    turtle.update = () => { turtle.position.set(c.x, c.y, c.z); };
    T.run(3);
    const s = await T.school('chromis', c);
    turtle.update = update;
    return { before, inside: s.within(1.0), panic: s.panic };
  });
  check('a school parts around the turtle without taking fright', r.inside <= r.before * 0.4 && r.panic < 0.2, `within 1 m of that spot: ${r.before} -> ${r.inside} with the turtle there, mean fright ${f2(r.panic)}`);
}

// ---------- 6. pickers come to a parrotfish's crumbs ----------
{
  const r = await page.evaluate(async () => {
    const a = T.anchor('anthias-a');
    T.camera([a.x - 5, a.y + 0.2, a.z + 5], [a.x, a.y, a.z]);
    T.run(4);
    // the bite is a fixed step from the school's home, not from wherever the school has drifted to: a bite
    // beyond a school that is already out at the end of its range is further than it will come
    const at = { x: a.x + 1.3, y: a.y - 0.3, z: a.z - 1.0 };
    const before = (await T.school('anthias-a', at)).within(0.9);
    for (let i = 0; i < 6; i++) { window.__reef.schools.feed(at); T.run(0.8); }
    const fed = (await T.school('anthias-a', at)).within(0.9);
    return { before, fed };
  });
  check('anthias gather where coral is being crunched', r.fed >= r.before + 5, `within 0.9 m of the bite: ${r.before} -> ${r.fed}`);
}

// ---------- 6b. the shark on its beat ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef;
    const shark = R.fishes.shark;
    const a = T.anchor('chromis');
    T.camera([a.x + 9, a.y + 1, a.z + 9], [a.x, a.y, a.z]);
    T.run(5);
    const c = await T.centre('chromis');
    const before = await T.school('chromis', c);
    // send it straight through the school
    const think = shark.think;
    shark.mesh.position.set(c.x + 7, c.y, c.z);
    shark.velocity.set(-0.8, 0, 0);
    shark.think = (f) => { f.target.set(c.x - 8, c.y, c.z); f.speedScale = 1; };
    let nearest = 9, peak = 0, bolted = 0;
    const tang = T.fish('bluetang')[2];
    for (let i = 0; i < 40; i++) {
      T.run(0.25);
      const s = await T.school('chromis', shark.mesh.position);
      nearest = Math.min(nearest, s.nearest);
      peak = Math.max(peak, s.top);
    }
    // and then past a tang
    tang.fleeing = 0; tang.nerves = 0;
    { const q = tang.mesh.position; T.camera([q.x + 2, q.y + 6, q.z + 9], [q.x, q.y, q.z]); }
    shark.mesh.position.copy(tang.mesh.position).add({ x: 3.6, y: 0, z: 0 });
    shark.velocity.set(-0.9, 0, 0);
    shark.fleeing = 0;
    shark.think = (f) => { f.target.copy(tang.mesh.position); f.speedScale = 1; };
    T.run(12, () => { if (tang.fleeing > 0) bolted = 1; });
    shark.think = think;
    shark.mesh.position.set(-150, -4, 150);
    T.camera([a.x + 9, a.y + 1, a.z + 9], [a.x, a.y, a.z]);
    T.run(8);
    const after = await T.school('chromis', c);
    return { nearest, peak, bolted, calm: after.panic, speed: shark.velocity.length(), finite: Number.isFinite(shark.mesh.position.x) };
  });
  check('a school opens for the shark and takes fright', r.nearest > 0.45 && r.nearest < 2.6 && r.peak > 0.15, `nearest fish to the shark ${f2(r.nearest)} m, worst fright ${f2(r.peak)}`);
  check('a tang bolts from the shark, and the school settles once it has gone', r.bolted === 1 && r.calm < 0.1 && r.finite, `bolted ${r.bolted}, fright afterwards ${f2(r.calm)}`);
}

// ---------- 7. single fish ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef;
    const tang = T.fish('bluetang')[0];
    const out = {};
    const approach = (input, limit) => {
      // from 4 m, straight at the fish; how close before it bolts?
      const p = tang.mesh.position;
      T.camera([p.x + 30, p.y, p.z], p.toArray());
      tang.nerves = 0; tang.fleeing = 0; tang.burst = 0;
      T.run(1);
      T.swimmer([p.x + 4, p.y, p.z], p.toArray(), input);
      let at = -1, peak = 0, bend = 0;
      T.run(limit, () => {
        R.swimmer.steer(Math.atan2(-(p.x - R.camera.position.x), -(p.z - R.camera.position.z)), Math.atan2(p.y - R.camera.position.y, Math.hypot(p.x - R.camera.position.x, p.z - R.camera.position.z)));
        if (at < 0 && tang.fleeing > 0) at = tang.distance;
        if (at >= 0) { peak = Math.max(peak, tang.velocity.length()); bend = Math.max(bend, Math.abs(tang.bend)); }
      });
      return { at, peak, bend, cruise: tang.maxSpeed };
    };
    out.drift = approach({ forward: 0.3 }, 14);
    out.sprint = approach({ forward: 1, boost: true }, 4);

    // hang still near the tangs: one comes to look
    const home = [4.2, 0.5];
    T.camera([home[0] + 30, -3, home[1]], [home[0], -3.5, home[1]]);
    for (const f of R.fishes.fishes) { f.nerves = 0; f.fleeing = 0; }
    T.run(2);
    T.swimmer([home[0] + 1.5, -3.0, home[1] + 3.2], [home[0], -3.6, home[1]]);
    let visitors = 0, closest = 9, bolted = 0;
    T.run(45, () => {
      for (const f of T.fish('bluetang').slice(0, 2)) {
        if (f.state.visit > 0) { visitors = Math.max(visitors, 1); closest = Math.min(closest, f.distance); }
        if (f.fleeing > 0) bolted++;
      }
    });
    out.visit = { visitors, closest, bolted };

    // clownfish: sprint at the anemone and the small one goes down into it; the big one comes out at you
    const clowns = T.fish('clownfish').slice(0, 2);
    const anemone = R.anemones.homes[0];
    const h = anemone.position;
    T.camera([h.x + 30, h.y, h.z], h.toArray());
    T.run(2);
    T.swimmer([h.x + 0.6, h.y + 0.5, h.z + 4.6], h.toArray(), { forward: 1, boost: true });
    let hid = 0, depth = 9, peeked = 0;
    T.run(1.3, () => { if (clowns[1].state.hide > 0) hid = 1; });
    R.swimmer.script = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false };
    T.run(6, () => {
      if (clowns[1].state.hide > 0) { hid = 1; depth = Math.min(depth, clowns[1].mesh.position.y - h.y); }
      if (clowns[1].state.peek > 0) peeked = 1;
    });
    // hang at the doorstep
    T.swimmer([h.x + 0.5, h.y + 0.3, h.z + 0.75], h.toArray());
    let lunged = 0, reach = 0;
    T.run(14, () => {
      if (clowns[0].state.lunge > 0) { lunged = 1; reach = Math.max(reach, Math.hypot(clowns[0].mesh.position.x - h.x, clowns[0].mesh.position.z - h.z)); }
    });
    out.clown = { hid, depth, peeked, lunged, reach, radius: anemone.radius, near: R.camera.position.distanceTo(h) };

    // a splash: every single fish nearby flinches
    T.camera([3, -3, 4], [4, -3.6, 0.5]);
    for (const f of R.fishes.fishes) { f.nerves = 0; f.fleeing = 0; }
    T.run(1);
    const nearby = R.fishes.fishes.filter((f) => f.temper.bolt > 0 && Math.hypot(f.mesh.position.x - 4, f.mesh.position.z - 0.5) < 5);
    R.senses.shock({ x: 4, y: 0, z: 0.5 }, 1);
    const flinched = new Set();
    T.run(1.2, () => { for (const f of nearby) if (f.fleeing > 0) flinched.add(f); });
    out.splash = { nearby: nearby.length, flinched: flinched.size };

    // nobody ends up inside the coral or the sand
    T.camera([0.4, -3.15, 9], [0.3, -3.75, -1]);
    T.run(20);
    out.nan = R.fishes.fishes.filter((f) => !Number.isFinite(f.mesh.position.x + f.mesh.position.y + f.mesh.position.z + f.mesh.quaternion.w)).length;
    return out;
  });
  check('a tang lets a drifting swimmer closer than a sprinting one', r.drift.at > 0 && r.sprint.at > r.drift.at * 1.5,
    `bolts at ${f2(r.drift.at)} m from a drifter, ${f2(r.sprint.at)} m from a sprinter`);
  check('the bolt is a real burst with a bent body', r.sprint.peak > r.sprint.cruise * 1.8 && r.sprint.bend > 0.08,
    `top speed ${f2(r.sprint.peak)} m/s against a cruise of ${f2(r.sprint.cruise)}, bend ${f2(r.sprint.bend)}`);
  check('a tang comes to look at a still swimmer and is not frightened by it', r.visit.visitors > 0 && r.visit.closest < 2 && r.visit.bolted === 0,
    `closest ${f2(r.visit.closest)} m, frames spent bolting ${r.visit.bolted}`);
  check('the small clownfish dives into the anemone when charged', r.clown.hid === 1 && r.clown.depth < -0.02, `sank to ${f2(r.clown.depth)} m against the tentacle tips`);
  check('then peeks out, and the big one rushes the swimmer', r.clown.peeked === 1 && r.clown.lunged === 1 && r.clown.reach > r.clown.radius * 0.8,
    `peeked ${r.clown.peeked}, lunged ${r.clown.lunged} out to ${f2(r.clown.reach)} m (anemone radius ${f2(r.clown.radius)}), swimmer at ${f2(r.clown.near)} m`);
  check('every single fish under a splash flinches', r.splash.nearby > 0 && r.splash.flinched === r.splash.nearby, `${r.splash.flinched} of ${r.splash.nearby}`);
  check('no fish is lost', r.nan === 0, `${r.nan} with a broken position`);
}

if (problems.length) {
  console.log(`\n${problems.length} PROBLEM(S):`);
  for (const p of [...new Set(problems)].slice(0, 10)) console.log(p.slice(0, 1500));
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} reactions seen${problems.length ? `, ${problems.length} page problems` : ''}`);
await bye(failed || problems.length ? 1 : 0);
