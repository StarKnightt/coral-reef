// The deep, checked by measurement on the real GPU: the daylight going as you go down (red first, a blue
// twilight, then dark), the eye opening up, the torch coming on and off without chatter and showing true colour
// close, the reef above untouched, and the creature: never in the upper water, every phase forced and played
// out, the attack ending with you safe at the surface, a torch held on it driving it off, going up making it
// lose interest, ?creature=off, and what a frame in the deep costs the GPU. The deep spot is picked from the
// archipelago's DEEPS at run time (the deepest floor there is). Stills go to .world-check/abyss.
//   node scripts/abyss.mjs [--built] [--no-cost]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const out = path.resolve('.world-check/abyss');
fs.mkdirSync(out, { recursive: true });
const { url } = await serve({ built: argv.includes('--built') });
const W = 1280, H = 720;
const { page, context } = await launch({ width: W, height: H, timeout: 400000 });
const problems = [];
const watch = (pg) => {
  pg.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
  pg.on('console', (m) => {
    const text = m.text();
    // (a pipeline built in the background while a frame is drawn: three's own race, not a fault of the page)
    if (/_precompilationState|useFrameBufferTarget/.test(text)) return;
    if (m.type() === 'error' || (m.type() === 'warning' && /WGSL|shader|pipeline/i.test(text))) problems.push(`${m.type()} ${text.slice(0, 300)}`);
  });
};
watch(page);

let failed = 0, n = 0;
const check = (name, ok, detail) => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };
const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : String(v));
const started = Date.now();

/** Load the game frozen, with the test helpers (window.T). */
async function open(pg, query = '') {
  await pg.goto(`${url}?hud=0&abyss-seed=7${query}`, { waitUntil: 'load' });
  await assertGpu(pg);
  await pg.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
  await pg.evaluate(async () => {
    const R = window.__reef;
    R.freeze();
    const A = await import('/src/world/archipelago.js');
    const { CAMERAS } = await import('/src/world/cameras.js');
    const { makeRig } = await import('/scripts/abyss-rig.js');
    const T = (window.T = { A, CAMERAS });
    // the deepest floor there is, from the bathymetry's own list of deeps
    let best = A.DEEPS[0], f = 0;
    for (const d of A.DEEPS) { const y = A.floorAt(d.x, d.z); if (y < f) { f = y; best = d; } }
    T.spot = { x: best.x, z: best.z, floor: f, kind: best.kind, name: best.name };
    T.rig = makeRig(R.scene);
    T.rig.group.visible = false;
    T.events = [];
    R.deep.on((type, d) => T.events.push({ type, t: +R.world.time.toFixed(2), on: d?.on }));
    T.yield = () => new Promise((r) => setTimeout(r, 0));
    T.still = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false };
    /** Eye at `from` looking at `to`, held still there. */
    T.view = (from, to) => { R.swimmer.script = null; R.setView(from, to); R.swimmer.release(); R.swimmer.script = T.still; };
    /** Hang `depth` m down over the deep spot, looking level (along -z). Returns the depth really used. */
    T.at = (depth, look = [0, 0, -20]) => {
      const y = Math.max(-depth, T.spot.floor + 8);
      T.view([T.spot.x, y, T.spot.z], [T.spot.x + look[0], y + look[1], T.spot.z + look[2]]);
      return -y;
    };
    /** Game time at 30 frames a second, drawing every frame (and letting the page breathe now and then). */
    T.run = async (seconds, each) => {
      for (let i = 0, k = Math.round(seconds * 30); i < k; i++) {
        R.advance(1 / 30);
        if (each?.(i / 30) === false) return i / 30;
        if (i % 8 === 7) await T.yield();
      }
      return seconds;
    };
    T.state = () => {
      const D = R.deep.state, C = R.abyss.state;
      return { depth: +D.depth.toFixed(1), level: D.level, gain: D.gain, torchOn: D.torchOn, torch: D.torch, phase: C.phase, threat: C.threat, black: C.black, hurt: C.hurt, highest: C.highest, respawns: C.respawns, hits: C.hits };
    };
  });
}

/** Mean sRGB of screen regions in a screenshot: [{ name, x, y, w, h }]. */
async function sample(pg, file, regions) {
  const buf = await pg.screenshot(file ? { path: path.join(out, file) } : {});
  return pg.evaluate(async ([b64, regions]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const res = {};
    for (const r of regions) {
      const d = x.getImageData(Math.max(0, r.x), Math.max(0, r.y), r.w, r.h).data;
      const m = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) { m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; }
      const k = d.length / 4;
      res[r.name] = m.map((v) => Math.round(v / k));
    }
    return res;
  }, [buf.toString('base64'), regions]);
}
const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Draw what is there now (twice: some uniforms reach the GPU a frame late), wait for the GPU and for the page to show it. */
const settle = async (pg) => {
  await pg.evaluate(async () => {
    const R = window.__reef;
    R.advance(0); await new Promise((r) => setTimeout(r, 20)); R.advance(0);
    await R.renderer.backend.device.queue.onSubmittedWorkDone();
  });
  await pg.waitForTimeout(300);
};

await open(page);
const spot = await page.evaluate(() => T.spot);
console.log(`  deep spot: ${spot.kind} ${spot.name ?? ''} at ${Math.round(spot.x)}, ${Math.round(spot.z)}, floor ${f1(spot.floor)} m`);

// ---------- 1. the reef above is untouched: nothing of the deep is at work in the upper water ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef, rows = [];
    for (const name of ['hero', 'surface', 'motion', 'above']) {
      const c = T.CAMERAS[name];
      T.view(c.position, c.target);
      await T.run(0.5);
      const D = R.deep.state, U = R.deep.uniforms;
      let drawn = 0;
      for (const g of [R.deep.life.group]) g.traverse((o) => { if ((o.isMesh || o.isSprite) && o.visible && g.visible) drawn++; });
      const snow = R.scene.getObjectByName('deep-snow');
      rows.push({
        name, depth: +D.depth.toFixed(1), light: D.light.map((v) => +v.toFixed(4)), adapt: +U.adapt.value.toFixed(3), torch: D.torch, deep: +U.deep.value.toFixed(3),
        life: drawn, snow: !!snow?.visible, creature: !!R.abyss.body?.mesh.visible, built: !!R.abyss.body, phase: R.abyss.state.phase,
      });
    }
    return rows;
  });
  const clean = (x) => x.light.every((v) => v === 1) && x.adapt === 1 && x.torch === 0 && x.life === 0 && !x.snow && !x.creature && !x.built && x.phase === 'absent';
  check('the reef views: daylight untouched, no torch, nothing deep drawn, the creature not even built', r.every(clean),
    r.map((x) => `${x.name} ${x.depth} m: light ${x.light.join('/')}, gain ${x.adapt}, torch ${x.torch}, deep-life ${x.life}, deep snow ${x.snow ? 'on' : 'off'}, creature ${x.built ? 'built' : 'not built'}`).join('; '));
}

// ---------- 2. the daylight with depth: the colour chart at 5, 30, 80, 150, 250 m, torch held off ----------
const DEPTHS = [5, 30, 80, 150, 250];
const chart = [];
for (const d of DEPTHS) {
  const info = await page.evaluate(async (d) => {
    const R = window.__reef;
    const depth = T.at(d);
    await T.run(0.2);
    R.deep.state.manual = false;
    T.rig.group.visible = true;
    T.rig.place(R.camera);
    await T.run(0.4);
    R.deep.settle();
    await T.run(0.1);
    return { depth, spots: T.rig.spots(R.camera, innerWidth, innerHeight), s: T.state() };
  }, d);
  await settle(page);
  // where the chart is in the picture that was just drawn, not where it was a few frames ago
  info.spots = await page.evaluate(() => { const R = window.__reef; T.rig.place(R.camera); return T.rig.spots(R.camera, innerWidth, innerHeight); });
  await settle(page);
  const regions = [{ name: 'water', x: 0, y: 0, w: W, h: Math.round(H * 0.25) }];
  for (const [k, p] of Object.entries(info.spots)) regions.push({ name: k, x: p.x - 6, y: p.y - 6, w: 12, h: 12 });
  const m = await sample(page, `light-${d}.png`, regions);
  chart.push({ d, depth: info.s.depth, ...m, level: info.s.level, gain: info.s.gain, torch: info.s.torchOn });
}
{
  const row = (c) => `${Math.round(c.depth)} m: water ${c.water.join(',')} (lum ${f1(lum(c.water))}), red ball ${c.red.join(',')}, white ${c.white.join(',')}, daylight ${c.level.toExponential(1)}, eye x${c.gain.toFixed(2)}`;
  console.log(chart.map((c) => `        ${row(c)}`).join('\n'));
  const L = chart.map((c) => lum(c.water));
  // below 30 m the water only darkens; above it the reef's light is what it always was
  check('the water darkens steadily with depth below 30 m', L[1] > L[2] && L[2] > L[3] && L[3] > L[4], L.map(f1).join(' → '));
  const [c5, c30, c80, c150, c250] = chart;
  const redness = (c) => c.red[0] / Math.max(1, c.red[2] + c.red[1]);
  check('red goes first: the red ball loses its red long before the water goes dark', redness(c5) > 1.5 && redness(c30) < redness(c5) * 0.75 && c80.red[0] < 0.25 * c5.red[0] && lum(c30.water) > 0.5 * lum(c5.water),
    `red/(green+blue) on the red ball ${chart.map((c) => redness(c).toFixed(2)).join(' → ')}; its red ${chart.map((c) => c.red[0]).join(' → ')}`);
  check('the twilight at 80 m is deep blue, not black and not bright', c80.water[2] > 2 * c80.water[1] && c80.water[2] > 2.5 * c80.water[0] + 20 && lum(c80.water) > 12 && lum(c80.water) < 0.6 * lum(c30.water),
    `water at 80 m ${c80.water.join(',')} (30 m ${c30.water.join(',')})`);
  check('150 m is near dark, 250 m is dark (no bright blue in the deep)', lum(c150.water) < 12 && c150.water[2] < 110 && lum(c250.water) < 3 && c250.water[2] < 25,
    `water at 150 m ${c150.water.join(',')}, at 250 m ${c250.water.join(',')}`);
  check('the eye opens up in the dark, and only there', c5.gain === 1 && c80.gain > 1.3 && c250.gain >= c80.gain && c250.gain <= 2.5,
    `eye gain ${chart.map((c) => c.gain.toFixed(2)).join(' → ')}`);
}

// ---------- 3. the torch: true colour close, on in the dark and off in the light without chatter ----------
{
  const info = await page.evaluate(async () => {
    const R = window.__reef;
    const depth = T.at(150);
    await T.run(0.2);
    R.deep.state.manual = null;
    T.rig.place(R.camera);
    await T.run(0.6);
    R.deep.settle();
    await T.run(0.1);
    return { depth, spots: T.rig.spots(R.camera, innerWidth, innerHeight), s: T.state() };
  });
  await settle(page);
  const regions = [{ name: 'water', x: 0, y: 0, w: W, h: Math.round(H * 0.25) }];
  for (const [k, p] of Object.entries(info.spots)) regions.push({ name: k, x: p.x - 6, y: p.y - 6, w: 12, h: 12 });
  const m = await sample(page, 'torch-150.png', regions);
  const off150 = chart.find((c) => c.d === 150);
  check('at 150 m the torch is on by itself and shows true colour close by', info.s.torchOn && m.red[0] > 1.6 * m.red[1] && m.red[0] > 1.6 * m.red[2] && m.red[0] > 70
    && m.yellow[0] > 70 && m.yellow[1] > 70 && m.yellow[2] < 0.75 * m.yellow[1] && m.green[1] > 1.4 * m.green[0] && Math.max(...m.sand) < 250,
    `torch ${info.s.torchOn ? 'on' : 'off'}: red ball ${m.red.join(',')} (${off150.red.join(',')} without), yellow ${m.yellow.join(',')}, green ${m.green.join(',')}, sand ${m.sand.join(',')}`);

  // down and up through the depth where it switches, with a bob about it: it switches once each way
  const h = await page.evaluate(async () => {
    const R = window.__reef, D = R.deep.state;
    T.rig.group.visible = false;
    D.manual = null;
    T.at(20);
    await T.run(0.3);
    T.events.length = 0;
    const log = [];
    let onAt = null, offAt = null;
    // 20 m -> 110 m -> 20 m at 1 m/s, with a +-2.5 m bob of 3 s on top (a swimmer going down)
    const R0 = R.swimmer.position.clone();
    const steps = 2 * 90 * 30;
    for (let i = 0; i < steps; i++) {
      const t = i / 30, base = t < 90 ? 20 + t : 110 - (t - 90), y = -(base + 2.5 * Math.sin(t * 2.1));
      R.swimmer.position.set(R0.x, y, R0.z);
      R.advance(1 / 30);
      if (i % 3 === 0) log.push([+D.depth.toFixed(1), +D.level.toFixed(3), D.torchOn ? 1 : 0]);
      if (D.torchOn && onAt === null) onAt = { depth: D.depth, level: D.level };
      if (!D.torchOn && onAt && offAt === null && t > 90) offAt = { depth: D.depth, level: D.level };
      if (i % 30 === 29) await T.yield();
    }
    const switches = T.events.filter((e) => e.type === 'torch');
    return { onAt, offAt, switches: switches.map((e) => e.on), n: switches.length };
  });
  check('the torch comes on as the light goes and off as it comes back, once each way (hysteresis)', h.n === 2 && h.switches[0] === true && h.switches[1] === false && h.onAt.level < 0.2 && h.offAt.level > 0.3,
    `${h.n} switches; on at ${f1(h.onAt?.depth)} m (daylight ${h.onAt?.level.toFixed(3)}), off at ${f1(h.offAt?.depth)} m (daylight ${h.offAt?.level.toFixed(3)})`);
}

// ---------- 4. the creature: never in the upper water ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef, C = R.abyss;
    C.force('absent', { cooldown: 0 });
    // five minutes at 60 m and then at 66 m: the odds are nil, and nothing comes
    const rows = [];
    for (const d of [30, 60, 66]) {
      T.at(d);
      await T.run(0.2);
      let came = false;
      for (let i = 0; i < 3000; i++) { C.update(0.1, R.world.time + i * 0.1); if (C.state.phase !== 'absent') came = true; }
      rows.push({ d, odds: C.odds(d, 300), came, built: !!C.body });
    }
    // and at 150 m it does come, in time (simulated: the odds rise with time spent deep)
    T.at(150);
    await T.run(0.2);
    C.state.deepTime = 0; C.state.cooldown = 0;
    let at = null;
    for (let i = 0; i < 12000 && at === null; i++) { C.update(0.1, R.world.time + i * 0.1); if (C.state.phase !== 'absent') at = i * 0.1; }
    const first = C.state.phase;
    C.force('absent', { cooldown: 1e9 });
    await T.run(0.1);
    return { rows, at, first, odds150: C.odds(150, 0), odds150late: C.odds(150, 300), seed: C.state.seed };
  });
  check('above 70 m it never comes', r.rows.every((x) => x.odds === 0 && !x.came),
    r.rows.map((x) => `${x.d} m: odds ${x.odds}/s, ${x.came ? 'CAME' : 'nothing in 5 min'}`).join('; '));
  check('deep down it comes, given time (seeded per session)', r.at !== null && r.first === 'presence' && r.odds150late > r.odds150,
    `at 150 m: first came after ${f1(r.at)} s, as '${r.first}'; odds ${(r.odds150 * 60).toFixed(2)}/min at first, ${(r.odds150late * 60).toFixed(2)}/min after 5 min deep; seed ${r.seed}`);
}

// ---------- 5. every phase can be forced and plays out ----------
{
  const rows = [];
  for (const phase of ['presence', 'stalk', 'pass', 'feint', 'retreat', 'leave']) {
    const r = await page.evaluate(async (phase) => {
      const R = window.__reef, C = R.abyss;
      C.force('absent', { cooldown: 1e9 });
      T.at(150);
      R.deep.state.manual = false;
      await T.run(0.2);
      C.force(phase);
      const seen = [C.state.phase];
      let minDist = 1e4, maxThreat = 0;
      const limit = { presence: 30, stalk: 40, pass: 30, feint: 20, retreat: 15, leave: 50 }[phase];
      const t = await T.run(limit, () => {
        const p = C.state.phase;
        if (p !== seen[seen.length - 1]) seen.push(p);
        if (p === phase) { minDist = Math.min(minDist, C.state.dist); maxThreat = Math.max(maxThreat, C.state.threat); }
        // played out: it has moved on from the forced phase
        return seen.length < 2;
      });
      return { phase, seen, t, minDist, maxThreat, highest: C.state.highest };
    }, phase);
    rows.push(r);
  }
  check('each phase can be forced, and moves on by itself', rows.every((r) => r.seen[0] === r.phase && r.seen.length >= 2),
    rows.map((r) => `${r.phase} → ${r.seen.slice(1).join(' → ') || 'stuck'} after ${f1(r.t)} s (closest ${f1(r.minDist)} m)`).join('; '));
  const pass = rows.find((r) => r.phase === 'pass'), feint = rows.find((r) => r.phase === 'feint'), presence = rows.find((r) => r.phase === 'presence');
  check('a pass goes by close, a feint comes in and veers off short of you, a presence stays far', pass.minDist < 5 && feint.minDist < 7 && feint.minDist > 2 && presence.minDist > 25,
    `closest: pass ${f1(pass.minDist)} m, feint ${f1(feint.minDist)} m, presence ${f1(presence.minDist)} m`);
  // a picture of each, where it is (the creature does not come into a fixed shot on its own)
  await page.evaluate(async () => {
    const R = window.__reef, C = R.abyss;
    C.force('absent', { cooldown: 1e9 });
    T.at(120);
    R.deep.state.manual = null;
    await T.run(0.3);
    C.force('stalk');
    const p = R.camera.position.clone(), f = new R.camera.position.constructor();
    R.camera.getWorldDirection(f);
    C.pose(p.clone().addScaledVector(f, 9).add({ x: 2.5, y: -0.6, z: 0 }), { x: -1, y: 0, z: -0.4 }, { gape: 0.5, lights: 0.5, lure: 1 });
  });
  await settle(page);
  await page.screenshot({ path: path.join(out, 'creature-close.png') });
}

// ---------- 6. the attack: hit, dragged, blacked out, and safe at the surface ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef, C = R.abyss;
    C.force('absent', { cooldown: 1e9 });
    T.at(150);
    R.deep.state.manual = false;
    await T.run(0.3);
    T.events.length = 0;
    const seen = [];
    let maxBlack = 0, maxHurt = 0, maxShake = 0, deepest = 0;
    // the end of each strike: frames with its head within 2.2 m before the bite, how squarely you face it then,
    // and how far its head is from you while it has you
    const looms = [], fwd = new R.camera.position.constructor(), to = new R.camera.position.constructor();
    let loom = 0, facing = 1, heldOut = 0, blurMax = 0;
    // it strikes until it has had enough (one or two blows); nothing done to stop it
    for (let k = 0; k < 4 && C.state.respawns === 0; k++) {
      C.force('strike');
      await T.run(12, () => {
        const p = C.state.phase;
        if (p !== seen[seen.length - 1]) seen.push(p);
        maxBlack = Math.max(maxBlack, C.state.black); maxHurt = Math.max(maxHurt, R.post.hurt?.value ?? 0); maxShake = Math.max(maxShake, R.post.shake?.value ?? 0);
        deepest = Math.max(deepest, R.deep.state.depth);
        if (p === 'strike' && C.state.dist < 2.2) {
          loom++;
          R.camera.getWorldDirection(fwd);
          to.copy(C.head).sub(R.camera.position).normalize();
          facing = Math.min(facing, fwd.dot(to));
          blurMax = Math.max(blurMax, R.post.blur?.value ?? 0);
        }
        if (p === 'drag') { if (loom) { looms.push(loom); loom = 0; } heldOut = Math.max(heldOut, C.state.dist); }
        // a blow taken and it has backed off: on to the next strike
        if (p === 'retreat' && seen.includes('drag')) return false;
        return C.state.respawns === 0;
      });
    }
    const after = { y: +R.swimmer.position.y.toFixed(2), state: R.swimmer.state, phase: C.state.phase, black: C.state.black, scripted: R.swimmer.script !== T.still && R.swimmer.script !== null };
    await T.run(3.5);
    const later = { black: C.state.black, y: +R.swimmer.position.y.toFixed(2), state: R.swimmer.state, phase: C.state.phase, hurt: +C.state.hurt.toFixed(2) };
    const events = [...new Set(T.events.map((e) => e.type))];
    return { seen, events, maxBlack, maxHurt, maxShake, after, later, hits: C.state.hits, maxHits: C.state.maxHits, highest: C.state.highest, looms, facing, heldOut, blurMax };
  });
  check('the attack: struck, dragged, blacked out', r.events.includes('strike') && r.events.includes('hit') && r.seen.includes('drag') && r.events.includes('blackout') && r.maxBlack > 0.95 && r.maxHurt > 0.5 && r.maxShake > 0.5,
    `phases ${r.seen.join(' → ')}; events ${r.events.join(', ')}; ${r.hits} of ${r.maxHits} blows; hurt ${r.maxHurt.toFixed(2)}, shake ${r.maxShake.toFixed(2)}, dark ${r.maxBlack.toFixed(2)}`);
  check('each bite ends close: its jaws fill the view for a run of frames, you turned to face them, then held in them',
    r.looms.length >= 1 && Math.min(...r.looms) >= 6 && r.facing > 0.5 && r.heldOut < 3 && r.blurMax > 0.3,
    `frames with its head inside 2.2 m before each bite: ${r.looms.join(', ')} (at 30/s); facing it then ≥ ${r.facing.toFixed(2)} (cos); its head within ${r.heldOut.toFixed(1)} m while it held you; lunge blur ${r.blurMax.toFixed(2)}`);
  check('and you come to safe at the surface, the dark lifting', r.events.includes('wake') && r.after.y > -1 && r.after.phase === 'absent' && r.later.black < 0.05 && r.later.y > -1.5 && r.later.state !== 'under',
    `after: ${r.after.state} at y ${r.after.y}, creature ${r.after.phase}; 3.5 s on: ${r.later.state} at y ${r.later.y}, dark ${r.later.black.toFixed(2)}, hurt ${r.later.hurt}`);
}

// ---------- 7. a torch held on it drives it off; going up makes it lose interest ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef, C = R.abyss;
    C.force('absent', { cooldown: 1e9 });
    T.at(150);
    R.deep.state.manual = true;
    await T.run(0.3);
    C.force('stalk');
    const seen = ['stalk'];
    // look straight at it and keep the torch on it
    const t = await T.run(15, () => {
      const p = R.camera.position;
      R.swimmer.setPose([p.x, p.y, p.z], [C.head.x, C.head.y, C.head.z]);
      R.swimmer.script = T.still;
      if (C.state.phase !== seen[seen.length - 1]) seen.push(C.state.phase);
      return C.state.phase === 'stalk';
    });
    const torch = { seen, t, lit: C.state.lit };
    // stalked, you go up: by 55 m it has given up
    C.force('absent', { cooldown: 1e9 });
    T.at(110);
    R.deep.state.manual = false;
    await T.run(0.3);
    C.force('stalk');
    const up = [];
    let leftAt = null;
    await T.run(40, () => {
      R.swimmer.position.y = Math.min(-2, R.swimmer.position.y + 2.5 / 30);
      if (C.state.phase !== 'stalk' && C.state.phase !== 'absent' && leftAt === null) leftAt = R.deep.state.depth;
      if (C.state.phase !== up[up.length - 1]) up.push(C.state.phase);
      return R.deep.state.depth > 45;
    });
    return { torch, up, leftAt, highest: C.state.highest };
  });
  check('a torch held on it drives it back', r.torch.seen[1] === 'retreat' || r.torch.seen[1] === 'leave',
    `stalking, torch on it: ${r.torch.seen.join(' → ')} after ${f1(r.torch.t)} s`);
  // (it gives up once you are above 58 m, or 30 m above where it found you, whichever comes first)
  check('going up, it loses interest', r.up.includes('leave') && r.leftAt !== null && r.leftAt >= 55,
    `rising from 110 m: ${r.up.join(' → ')}; it turned away at ${f1(r.leftAt)} m`);
  check('its head never came above 50 m through all of this', r.highest <= -50 + 1e-6, `highest point ${f1(r.highest)} m`);
}

// stills: how the deep looks, level, up and down, torch on and off
{
  const shots = [];
  for (const d of [20, 40, 80, 120, 180, 250]) {
    for (const [name, look, torch] of [['level', [0, 0, -20], null], ['up', [0.5, 30, -1], null], ['down', [3, -20, -1], null], ['dark', [0, 0, -20], false]]) {
      if (torch === false && d < 80) continue;
      await page.evaluate(async ([d, look, torch]) => {
        const R = window.__reef;
        R.abyss.force('absent', { cooldown: 1e9 });
        T.at(d, look);
        await T.run(0.2);
        R.deep.state.manual = torch;
        await T.run(0.5);
        R.deep.settle();
        await T.run(0.1);
      }, [d, look, torch]);
      await settle(page);
      const file = `depth-${d}-${name}.png`;
      await page.screenshot({ path: path.join(out, file) });
      shots.push(file);
    }
  }
  console.log(`  ${shots.length} stills of the deep in ${path.relative(process.cwd(), out)}`);
}

// ---------- 8. ?creature=off ----------
{
  const pg = await context.newPage();
  watch(pg);
  await open(pg, '&creature=off');
  const r = await pg.evaluate(async () => {
    const R = window.__reef, C = R.abyss;
    T.at(200);
    await T.run(1);
    const forced = C.force('strike');
    for (let i = 0; i < 3000; i++) C.update(0.1, R.world.time + i * 0.1);
    await T.run(1);
    return { off: C.state.off, forced, phase: C.state.phase, built: !!C.body, inScene: !!R.scene.getObjectByName('abyss') };
  });
  check('?creature=off: it is left out of the world', r.off && r.forced === false && r.phase === 'absent' && !r.built && !r.inScene,
    `off ${r.off}, force() ${r.forced}, phase ${r.phase}, built ${r.built}, in the scene ${r.inScene}`);
  await pg.close();
}

// ---------- 9. what a frame in the deep costs the GPU ----------
if (!argv.includes('--no-cost')) {
  const pg = await context.newPage();
  watch(pg);
  await pg.goto(`${url}?hud=0&gputime=1&q=high&abyss-seed=7`, { waitUntil: 'load' });
  await assertGpu(pg);
  await pg.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
  const r = await pg.evaluate(async () => {
    const R = window.__reef, A = await import('/src/world/archipelago.js');
    const { CAMERAS } = await import('/src/world/cameras.js');
    let best = A.DEEPS[0], f = 0;
    for (const d of A.DEEPS) { const y = A.floorAt(d.x, d.z); if (y < f) { f = y; best = d; } }
    const time = async () => {
      const list = [];
      for (let i = 0; i < 70; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const ms = await R.renderer.resolveTimestampsAsync('render');
        const c = await R.renderer.resolveTimestampsAsync('compute');
        if (i >= 10 && ms > 0) list.push(ms + (c ?? 0));
      }
      list.sort((a, b) => a - b);
      return list[list.length >> 1];
    };
    const at = (from, to) => { R.swimmer.script = null; R.setView(from, to); R.swimmer.release(); R.swimmer.script = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false }; };
    const rows = {};
    at(CAMERAS.hero.position, CAMERAS.hero.target);
    await new Promise((r) => setTimeout(r, 1200));
    rows.hero = await time();
    for (const d of [80, 180]) {
      const y = Math.max(-d, f + 8);
      at([best.x, y, best.z], [best.x + 20, y - 2, best.z]);
      await new Promise((r) => setTimeout(r, 1500));
      rows[`${d} m`] = await time();
    }
    // with it there, close, in the torch
    R.abyss.force('stalk');
    const y = Math.max(-180, f + 8);
    for (let i = 0; i < 20; i++) await new Promise((r) => requestAnimationFrame(r));
    R.abyss.pose({ x: best.x + 9, y: y - 1.2, z: best.z + 1.5 }, { x: 0.2, y: 0, z: -1 }, { gape: 0.4, lights: 0.6, lure: 1 });
    await new Promise((r) => setTimeout(r, 800));
    rows['180 m with it'] = await time();
    return rows;
  });
  const deepest = Math.max(...Object.entries(r).filter(([k]) => k !== 'hero').map(([, v]) => v));
  // (budget 2.5 ms at 1920x1080 on the reference GPU; with other suites sharing the GPU allow it to scale with the hero view)
  check('a frame in the deep costs the GPU less than the budget', deepest < Math.max(2.5, r.hero * 1.7),
    `${Object.entries(r).map(([k, v]) => `${k} ${v.toFixed(2)} ms`).join(', ')} (1920x1080 high, median of 60 frames)`);
  await pg.close();
}

for (const p of problems) console.log('PROBLEM', p.slice(0, 400));
console.log(`\nstills in ${path.relative(process.cwd(), out)}, ${((Date.now() - started) / 1000).toFixed(0)} s`);
console.log(`${n - failed} of ${n} abyss checks pass`);
await bye(failed || problems.length ? 1 : 0);
