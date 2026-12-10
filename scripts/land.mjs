// The land and the night, checked by measurement: the jetty and the villas' decks stand where you walk on them
// and the boat still takes you aboard; the loose rock of the cliffs and what lies on the island floor rest on the
// ground (never floating, at worst half buried); ?time= gives the night, dusk and so on, while the default day
// is exactly the day the world was built for; and what the GPU spends on the jetty, a cliff, the forest floor,
// the strand and the night. Stills go to .world-check/land.
//   node scripts/land.mjs [--built] [--no-stills]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

// a crash (a page that never got ready, say) still leaves a FAIL line saying why, for all.mjs to show
for (const ev of ['uncaughtException', 'unhandledRejection']) process.prependListener(ev, (e) => console.log(` FAIL  the suite stopped: ${String(e?.message ?? e).split('\n')[0]}`));
const argv = process.argv.slice(2);
const stills = !argv.includes('--no-stills');
const out = path.resolve('.world-check/land');
fs.mkdirSync(out, { recursive: true });
const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 1280, height: 720, timeout: 300000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });

let failed = 0, n = 0;
const check = (name, ok, detail = '') => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };

/** Loads the world (frozen at the recording's moment unless `live`) and sets up the views. */
const open = async (query, { live = false } = {}) => {
  await page.goto(`${url}?hud=0&seed=7${live ? '&gputime=1' : '&record'}${query ? `&${query}` : ''}`, { waitUntil: 'load' });
  await assertGpu(page);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 180000 });
  await page.evaluate(async () => {
    const R = window.__reef;
    const A = await import('/src/world/archipelago.js');
    const S = await import('/src/world/isle-shape.js');
    const Wu = await import('/src/world/weather-uniforms.js');
    const C = await import('/src/core/config.js');
    const home = A.ISLANDS[0];
    const eye = (p, isle) => [p.x, S.heightAt(p.x, p.z, isle) + 1.68, p.z];
    const V = {};
    // the jetty from the water beside it, between the piles
    const q = R.island.jetty, mid = Math.floor(q.length / 4) * 2;
    const jx = q[mid], jz = q[mid + 1], kx = q[mid + 2] - jx, kz = q[mid + 3] - jz, kl = Math.hypot(kx, kz);
    V.jetty = [[jx - (kz / kl) * 7, 1.1, jz + (kx / kl) * 7], [jx + (kx / kl) * 4, 0.6, jz + (kz / kl) * 4]];
    // the longest sea cliff of the first high island, from a boat's length off
    const high = A.ISLANDS.filter((i) => i.high);
    {
      const isle = high[0];
      let best = 0, ba = 0;
      for (let i = 0; i < 360; i++) { const a = (i / 360) * Math.PI * 2; const c = S.seaCliff(a, isle); if (c > best) { best = c; ba = a; } }
      const edge = S.coastline(ba, isle), c = Math.cos(ba), s = Math.sin(ba);
      V.cliff = [[isle.x + c * (edge + 140), 2.2, isle.z + s * (edge + 140)], [isle.x + c * (edge - S.beachWidth(ba, isle) * 0.5), 18, isle.z + s * (edge - S.beachWidth(ba, isle) * 0.5)]];
    }
    // the forest floor: standing on a path in the big wood, looking along it
    const jungle = A.ISLANDS.find((i) => i.kind === 'jungle' && !i.high);
    {
      const isle = jungle;
      let fp = null;
      for (let i = 0; i < 6000 && !fp; i++) {
        const a = i * 2.39996, d = isle.r * (0.1 + 0.75 * ((i * 0.618) % 1));
        const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
        const b = S.biomeAt(x, z, isle);
        if (b.inland > 12 && b.trail > 0.9 && Math.min(S.biomeAt(x + 5, z, isle).open, S.biomeAt(x, z + 5, isle).open, S.biomeAt(x - 5, z, isle).open) < 0.35) fp = { x, z };
      }
      fp ??= S.placeAt(0.7, S.beachWidth(0.7, isle) + 25, isle);
      let bh = 0, bt = -1;
      for (let k = 0; k < 24; k++) { const h = (k / 24) * Math.PI * 2; const t = S.biomeAt(fp.x + Math.cos(h) * 5, fp.z + Math.sin(h) * 5, isle).trail; if (t > bt) { bt = t; bh = h; } }
      const tx = fp.x + Math.cos(bh + 0.35) * 6, tz = fp.z + Math.sin(bh + 0.35) * 6;
      V.forest = [eye(fp, isle), [tx, S.heightAt(tx, tz, isle) - 0.2, tz]];
      const p = S.placeAt(0.7, S.beachWidth(0.7, isle) + 25, isle);
      V.jungle = [eye(p, isle), [isle.x, p.y + 1.2, isle.z]];
    }
    // the strand line of a cay, along the beach
    {
      const isle = A.ISLANDS.find((i) => i.kind === 'cay'), a = 0.9, w = S.beachWidth(a, isle);
      const p = S.placeAt(a, w * 0.55, isle), t = S.placeAt(a + 0.12, w * 0.6, isle);
      V.strand = [eye(p, isle), [t.x, t.y + 0.2, t.z]];
    }
    // out on the sea, looking toward wherever the key light is, and up the sky
    {
      const m = Wu.W.moonDir.value, k = Math.hypot(m.x, m.z) || 1, e = [-60, 1.5, -40];
      V.sea = [e, [e[0] + (m.x / k) * 100, e[1] + 14, e[2] + (m.z / k) * 100]];
    }
    window.T = { R, A, S, W: Wu.W, WS: Wu.WS, C, home, high, jungle, V };
    T.view = (name) => { R.swimmer.script = null; R.setView(...T.V[name]); };
    T.settle = () => { for (let i = 0; i < 40; i++) R.advance(0); };
  });
};
const shot = async (name) => {
  if (!stills) return;
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.__reef.advance(0.001)); await page.waitForTimeout(100); }
  await page.screenshot({ path: path.join(out, `${name}.png`) });
};
/**
 * Mean brightness (0..255) of a band of the frame, from `top` to `bottom` (fractions of its height), read from a
 * screenshot (a WebGPU canvas cannot be read back in the page once shown). Saves the still as `name` too.
 */
const level = async (top, bottom, name = null) => {
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.__reef.advance(0.001)); await page.waitForTimeout(100); }
  const buf = await page.screenshot(name && stills ? { path: path.join(out, `${name}.png`) } : {});
  return page.evaluate(async ([b64, top, bottom]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const y0 = Math.floor(img.height * top), y1 = Math.floor(img.height * bottom);
    const d = x.getImageData(0, y0, img.width, y1 - y0).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
    return s / (d.length / 4);
  }, [buf.toString('base64'), top, bottom]);
};

// ---------- 1. the default day is the day the world was built for ----------
await open('');
{
  const r = await page.evaluate(() => {
    const { W, C } = T;
    return {
      night: W.night.value, dome: W.dome.value, daySky: W.daySky.value, sunUp: W.sunUp.value,
      sunDir: C.SUN_DIR.toArray(), want: [0.44, 0.87, 0.2].map((v, i, a) => v / Math.hypot(...a)),
    };
  });
  const sunOff = Math.hypot(...r.sunDir.map((v, i) => v - r.want[i]));
  check('the default day is unchanged: no night, full sky light, the sun where it always was',
    r.night === 0 && r.dome === 1 && r.daySky === 1 && r.sunUp === 1 && sunOff < 1e-6,
    `night ${r.night}, dome ${r.dome}, day sky ${r.daySky}, sun up ${r.sunUp}, sun ${sunOff.toExponential(1)} off`);
}

// ---------- 2. decks and the boat ----------
{
  const r = await page.evaluate(() => {
    const { R } = T;
    const q = R.island.jetty;
    let worst = 0, n = 0;
    // every step along the jetty, on its centre line and near each edge
    for (let i = 0; i + 3 < q.length; i += 2) {
      const x = q[i], z = q[i + 1], dx = q[i + 2] - x, dz = q[i + 3] - z, l = Math.hypot(dx, dz) || 1;
      for (const off of [0, 0.7, -0.7]) {
        const y = R.island.deckAt(x - (dz / l) * off, z + (dx / l) * off);
        worst = Math.max(worst, Math.abs(y - 1.23));
        n++;
      }
    }
    // and off the side, over the water: no deck
    const x = q[q.length / 2 | 0], z = q[(q.length / 2 | 0) + 1];
    const beside = R.island.deckAt(x + 6, z + 6);
    return { worst, n, beside };
  });
  check('the jetty is a deck at 1.23 m all along it, edge to edge', r.worst < 0.02, `${r.n} points, worst ${r.worst.toFixed(3)} m off`);
  check('and the sea beside it is not', r.beside === -Infinity || r.beside < 0.5, `deckAt 6 m off: ${r.beside}`);
  const b = await page.evaluate(() => {
    const { R } = T;
    const p = R.boat.position;
    R.swimmer.setPose([p.x - 2.5, 0.4, p.z + 1], [p.x, 0.4, p.z]);
    R.swimmer.release();
    for (let i = 0; i < 30; i++) R.advance(1 / 60);
    R.boat.board();
    for (let i = 0; i < 30; i++) R.advance(1 / 60);
    const aboard = R.boat.riding;
    const eye = R.camera.position.y - R.boat.position.y;
    R.boat.board();
    for (let i = 0; i < 30; i++) R.advance(1 / 60);
    return { aboard, eye, left: !R.boat.riding };
  });
  check('the boat takes you aboard, eye under its awning, and lets you off', b.aboard && b.left && b.eye > 1.2 && b.eye < 2.3, `aboard ${b.aboard}, eye ${b.eye.toFixed(2)} m over the boat, off again ${b.left}`);
}

// ---------- 3. what lies on the ground rests on it ----------
{
  const names = ['log', 'driftwood', 'branch', 'root', 'frond', 'coconuts', 'litter', 'wrack', 'rock'];
  for (const v of ['strand', 'forest', 'jungle']) {
    await page.evaluate((v) => { T.view(v); T.settle(); }, v);
    const r = await page.evaluate((names) => {
      const c = T.R.camera.position;
      const g = T.R.island.undergrowth.grounded(names, c.x, c.z, 30);
      let pieces = 0, floating = 0, worst = -1, at = '';
      for (const [k, s] of Object.entries(g)) {
        pieces += s.n; floating += s.floating;
        if (s.n && s.float > worst) { worst = s.float; at = k; }
      }
      return { pieces, floating, worst, at };
    }, names);
    check(`${v}: nothing lying about floats`, r.pieces > 50 && r.floating === 0 && r.worst < 0.03,
      `${r.pieces} pieces within 30 m, ${r.floating} with an end clear of the ground; highest lowest point ${(r.worst * 100).toFixed(1)} cm (${r.at})`);
    await shot(`day-${v}`);
  }
  // the loose rock of the cliffs: built for both high islands once you are near them, and seated on the ground
  await page.evaluate(() => { T.view('cliff'); T.settle(); });
  await shot('day-cliff');
  const r = await page.evaluate(async () => {
    const { S, high, R } = T;
    // stand off each high island in turn so its ground (and rock) is built
    for (const isle of high) { R.setView([isle.x + isle.r + 60, 3, isle.z], [isle.x, 10, isle.z]); for (let i = 0; i < 40; i++) R.advance(0); }
    const sets = R.island.rocks;
    let worst = -1, loose = 0;
    const counts = sets.map((s) => s.counts);
    for (const s of sets) {
      const isle = s.isle;
      for (const kind of ['talus', 'boulder']) {
        for (const o of s.pieces[kind]) {
          const gap = o.y - 0.6 * o.sy - S.heightAt(o.x, o.z, isle);
          loose++;
          worst = Math.max(worst, gap);
        }
      }
    }
    return { sets: sets.length, counts, worst, loose };
  });
  check('both high islands have their cliffs\' blocks, boulders and talus', r.sets === 2 && r.counts.every((c) => c.block > 50 && c.talus > 100 && c.boulder > 10), JSON.stringify(r.counts));
  check('fallen rock sits on the ground, never over it', r.worst < 0.03, `${r.loose} boulders and stones, highest bottom ${(r.worst * 100).toFixed(1)} cm over the ground`);
}

// ---------- 4. the time of day from the address ----------
{
  await page.evaluate(() => { T.view('sea'); T.settle(); });
  const dayLevel = await level(0, 1 / 3, 'day-sea');
  const times = {};
  for (const t of ['night', 'dusk', 'dawn', '23.2']) {
    await open(`time=${t}`);
    await page.evaluate(() => { T.view('sea'); T.settle(); });
    times[t] = await page.evaluate(() => ({ night: T.W.night.value, dome: T.W.dome.value, sunUp: T.W.sunUp.value, hour: T.WS.hour }));
    times[t].sky = await level(0, 1 / 3, `time-${t}-sea`);
  }
  const N = times.night;
  check('?time=night is night: the sun down, the dome dark, the sky dim', N.night > 0.95 && N.dome < 0.15 && N.sunUp < 0.05 && N.sky < dayLevel * 0.3,
    `night ${N.night.toFixed(2)}, dome ${N.dome.toFixed(3)}, sky ${N.sky.toFixed(0)} against ${dayLevel.toFixed(0)} by day, hour ${N.hour.toFixed(2)}`);
  check('?time=23.2 sets the clock by the hour', Math.abs(times['23.2'].hour - 23.2) < 0.05 && times['23.2'].night > 0.95, `hour ${times['23.2'].hour.toFixed(2)}`);
  check('dusk and dawn lie between day and night', [times.dusk, times.dawn].every((t) => t.dome > N.dome && t.dome < 1 && t.sky > N.sky * 0.9),
    `dusk dome ${times.dusk.dome.toFixed(2)} sky ${times.dusk.sky.toFixed(0)}, dawn dome ${times.dawn.dome.toFixed(2)} sky ${times.dawn.sky.toFixed(0)}`);
  // the night is dark but you can still find your way: the forest floor not black
  await open('time=night');
  await page.evaluate(() => { T.view('forest'); T.settle(); });
  const floor = await level(0.5, 1, 'night-forest');
  check('by night the forest floor is dark but not black', floor > 2 && floor < 60, `mean ${floor.toFixed(1)} of 255 in the lower half`);
}

// ---------- 5. what it costs the GPU ----------
{
  const cost = async (view) => page.evaluate(async (view) => {
    T.view(view);
    for (let i = 0; i < 30; i++) await new Promise((f) => requestAnimationFrame(f));
    const R = T.R;
    let sum = 0, n = 0;
    for (let i = 0; i < 60; i++) {
      await new Promise((f) => requestAnimationFrame(f));
      const ms = await R.renderer.resolveTimestampsAsync('render');
      if (ms > 0) { sum += ms; n++; }
    }
    return n ? sum / n : NaN;
  }, view);
  const ms = {};
  await open('', { live: true });
  for (const v of ['jetty', 'cliff', 'forest', 'strand']) ms[v] = await cost(v);
  await open('time=night', { live: true });
  ms['night sea'] = await cost('sea');
  ms['night forest'] = await cost('forest');
  // the budget is about 2.5 ms on a fast card when measured alone; six suites sharing the GPU slow each other,
  // so this only catches a gross regression
  const list = Object.entries(ms).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ');
  check('frame cost stays in budget', Object.values(ms).every((v) => v > 0 && v < 6), `${list} ms at 1280x720`);
}

if (problems.length) console.log([...new Set(problems)].slice(0, 8).join('\n'));
check('no page errors', !problems.some((p) => p.startsWith('pageerror')), `${problems.length} messages`);
console.log(`\n${n - failed} of ${n} land checks passed`);
await bye(failed ? 1 : 0);
