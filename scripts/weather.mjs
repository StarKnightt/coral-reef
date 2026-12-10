// The weather, checked by measurement: presets, a smooth and believable course over hours, thunder after
// lightning, wind that moves the plants, a GPU sea that matches the CPU one the boat and swimmer ride, rain
// kept out of the underwater view, nothing drawn for the weather when it is fair. Stills of every preset
// from the beach, the boat, above and under the water go to .world-check/weather.
//   node scripts/weather.mjs [--built] [--no-stills]
import fs from 'node:fs';
import path from 'node:path';
import { launch, assertGpu, bye } from './gpu.mjs';
import { serve } from './serve.mjs';

const argv = process.argv.slice(2);
const stills = !argv.includes('--no-stills');
const out = path.resolve('.world-check/weather');
fs.mkdirSync(out, { recursive: true });
const { url } = await serve({ built: argv.includes('--built') });
const { page } = await launch({ width: 1600, height: 900, timeout: 300000 });
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });

let failed = 0, n = 0;
const check = (name, ok, detail) => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };
const shot = async (name) => {
  await page.evaluate(() => window.__reef.renderer.backend.device.queue.onSubmittedWorkDone());
  await page.evaluate(() => window.__reef.advance(1 / 60));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
};
const open = async (query) => {
  await page.goto(`${url}?hud=0&seed=7${query ? `&${query}` : ''}`, { waitUntil: 'load' });
  await assertGpu(page);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
  await page.evaluate(async () => {
    const R = window.__reef;
    R.freeze();
    const A = await import('/src/world/archipelago.js');
    const S = await import('/src/world/isle-shape.js');
    const isle = A.ISLANDS[0];
    const a = Math.atan2(-14 - isle.z, -6 - isle.x);
    const sand = S.placeAt(a, S.beachWidth(a, isle) * 0.5, isle);
    const c = Math.cos(a), s = Math.sin(a);
    const T = (window.T = { A, S, isle, sand });
    T.views = {
      beach: () => [[sand.x, sand.y + 1.68, sand.z], [sand.x + c * 30, 0.6, sand.z + s * 30]],
      boat: () => { const b = R.boat.position; return [[b.x - 10, 2.6, b.z + 11], [b.x, 0.4, b.z]]; },
      above: () => [[-4, 1.35, 6], [34, 0.4, -44]],
      under: () => [[0.4, -3.15, 9], [0.3, -3.75, -1]],
      // the swash at your feet, and the same shore from the air
      foam: () => [[sand.x - c * 1.5, sand.y + 1.7, sand.z - s * 1.5], [sand.x + c * 9, 0, sand.z + s * 9]],
      shore: () => [[sand.x + c * 34, 16, sand.z + s * 34 + 6], [sand.x + c * 4, 0, sand.z + s * 4]],
      // the beach crest and the palms behind it, from a little way out over the sand (no leaves in your face)
      inland: () => [[sand.x + c * 10, sand.y + 3, sand.z + s * 10], [isle.x, sand.y + 2, isle.z]],
    };
    T.view = (name) => { R.swimmer.script = null; R.setView(...T.views[name]()); };
    T.run = (seconds) => { for (let i = 0, k = Math.round(seconds * 60); i < k; i++) R.advance(1 / 60); };
  });
};

// ---------- 1. the URL asks for a storm, and gets one ----------
await open('weather=storm');
{
  const s = await page.evaluate(() => ({ ...window.__reef.weather.state, wind: { ...window.__reef.weather.state.wind } }));
  check('?weather=storm holds a storm from the first frame', s.storm > 0.95 && s.rain > 0.95 && s.wind.speed > 15 && s.sea > 0.8,
    `storm ${s.storm.toFixed(2)}, rain ${s.rain.toFixed(2)}, wind ${s.wind.speed.toFixed(1)} m/s, sea ${s.sea.toFixed(2)}`);
}

// ---------- 2. presets ----------
{
  const r = await page.evaluate(() => {
    const W = window.__reef.weather;
    const want = {
      clear: { cloud: 0.04, rain: 0, storm: 0, wind: 2.2 },
      breeze: { cloud: 0.22, rain: 0, storm: 0, wind: 8.5 },
      overcast: { cloud: 0.88, rain: 0, storm: 0, wind: 6.5 },
      rain: { cloud: 0.93, rain: 0.62, storm: 0.1, wind: 9.5 },
      storm: { cloud: 1, rain: 1, storm: 1, wind: 17 },
    };
    const worst = {};
    for (const [name, w] of Object.entries(want)) {
      W.set(name);
      T.run(0.1);
      const s = W.state;
      worst[name] = Math.max(Math.abs(s.cloud - w.cloud), Math.abs(s.rain - w.rain), Math.abs(s.storm - w.storm), Math.abs(s.wind.speed - w.wind) / 10);
    }
    // a held preset hands back to the natural course when asked, over a minute
    W.set('storm', { hold: 1 });
    T.run(0.2);
    const during = W.state.rain;
    for (let i = 0; i < 70 * 4; i++) W.update(0.25, window.__reef.world.time, window.__reef.camera);
    const nat = W.sample(W.clock);
    return { worst, during, after: W.state.rain, natural: nat.rain, held: W.held };
  });
  const bad = Object.entries(r.worst).filter(([, v]) => v > 0.03);
  check('each preset applies (clear, breeze, overcast, rain, storm)', bad.length === 0,
    Object.entries(r.worst).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', '));
  check('a held preset eases back to the natural course', r.during > 0.95 && Math.abs(r.after - r.natural) < 0.01 && r.held === null,
    `rain ${r.during.toFixed(2)} held, ${r.after.toFixed(2)} after (natural ${r.natural.toFixed(2)})`);
}

// ---------- 3. the natural course: fair to start, storms that come and go, mostly fair ----------
{
  const r = await page.evaluate(() => {
    const W = window.__reef.weather;
    const o = {};
    let fair = 0, k = 0, firstRain = null, stormFrom = null, stormTo = null, wettest = 0;
    for (let t = 0; t <= 3600; t += 1) {
      W.sample(t, o);
      k++;
      if (o.rain < 0.05 && o.storm < 0.1) fair++;
      if (firstRain === null && o.rain > 0.05) firstRain = t;
      if (stormFrom === null && o.storm > 0.5) stormFrom = t;
      if (stormFrom !== null && stormTo === null && o.storm < 0.05) stormTo = t;
      wettest = Math.max(wettest, o.rain);
    }
    let fair3 = 0, k3 = 0;
    for (let t = 0; t <= 3 * 3600; t += 2) { W.sample(t, o); k3++; if (o.rain < 0.05 && o.storm < 0.1) fair3++; }
    return { fair: fair / k, fair3: fair3 / k3, firstRain, stormFrom, stormTo, wettest, episodes: W.timeline.length };
  });
  check('the visit starts fair', r.firstRain > 300, `first rain after ${(r.firstRain / 60).toFixed(1)} min`);
  check('a storm builds and clears within the first hour', r.stormFrom !== null && r.stormTo !== null && r.stormTo < 3600,
    `storm from ${(r.stormFrom / 60).toFixed(0)} to ${(r.stormTo / 60).toFixed(0)} min, rain up to ${r.wettest.toFixed(2)}`);
  check('fair weather dominates', r.fair > 0.65 && r.fair3 > 0.6, `fair ${(r.fair * 100).toFixed(0)} % of the first hour, ${(r.fair3 * 100).toFixed(0)} % of three`);
}

// ---------- 4. three simulated hours through the full update: in range, and smooth ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef, W = R.weather;
    W.set('auto', { blend: 0 });
    const keys = ['cloud', 'rain', 'storm', 'wet', 'sea', 'skyLight', 'visibility', 'gust'];
    const dt = 0.5;
    const rate = Object.fromEntries([...keys, 'wind', 'angle'].map((k) => [k, 0]));
    const range = { ok: true, why: '' };
    let prev = null, strikes = 0;
    const off = W.on('lightning', () => strikes++);
    for (let i = 0; i < (3 * 3600) / dt; i++) {
      W.update(dt, R.world.time, R.camera);
      const s = W.state;
      for (const k of keys) if (!(s[k] >= 0 && s[k] <= 1)) { range.ok = false; range.why = `${k} ${s[k]}`; }
      if (!(s.wind.speed >= 0 && s.wind.speed < 30)) { range.ok = false; range.why = `wind ${s.wind.speed}`; }
      const now = { ...s, wind: s.wind.speed, angle: s.wind.angle };
      if (prev) {
        for (const k of keys) if (k !== 'gust') rate[k] = Math.max(rate[k], Math.abs(now[k] - prev[k]) / dt);
        rate.wind = Math.max(rate.wind, Math.abs(now.wind - prev.wind) / dt);
        rate.angle = Math.max(rate.angle, Math.abs(Math.atan2(Math.sin(now.angle - prev.angle), Math.cos(now.angle - prev.angle))) / dt);
      }
      prev = now;
    }
    off();
    return { range, rate, strikes };
  });
  check('every quantity stays in range over three hours', r.range.ok, r.range.why || 'cloud, rain, storm, wet, sea, light, visibility, gust in 0..1; wind under 30 m/s');
  const L = { cloud: 0.03, rain: 0.05, storm: 0.05, wet: 0.05, sea: 0.02, skyLight: 0.04, visibility: 0.06, wind: 1, angle: 0.04 };
  const over = Object.keys(L).filter((k) => r.rate[k] > L[k]);
  check('and changes smoothly (fastest change per second)', over.length === 0,
    Object.keys(L).map((k) => `${k} ${r.rate[k].toFixed(k === 'wind' ? 2 : 3)}`).join(', ') + (over.length ? `  too fast: ${over}` : ''));
  check('lightning only in the storms', r.strikes > 5 && r.strikes < 600, `${r.strikes} strikes in three hours`);
}

// ---------- 5. thunder follows lightning, as late as the distance says ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef, W = R.weather;
    W.set('storm');
    const flashes = [], claps = [];
    let brightest = 0;
    const a = W.on('lightning', (e) => flashes.push({ at: W.clock, d: e.distance, delay: e.delay }));
    const b = W.on('thunder', (e) => claps.push({ at: W.clock, d: e.distance, loud: e.intensity, pan: e.pan }));
    const dt = 1 / 30;
    for (let i = 0; i < 300 / dt; i++) { W.update(dt, R.world.time, R.camera); brightest = Math.max(brightest, W.state.flash); }
    a(); b();
    let worst = 0, matched = 0, order = true;
    for (const f of flashes) {
      const c = claps.find((q) => q.d === f.d);
      if (!c) continue;
      matched++;
      worst = Math.max(worst, Math.abs(c.at - f.at - f.d / 343));
    }
    const byD = claps.slice().sort((p, q) => p.d - q.d);
    for (let i = 1; i < byD.length; i++) if (byD[i].loud > byD[i - 1].loud + 1e-6) order = false;
    const pans = claps.every((q) => q.pan >= -1 && q.pan <= 1);
    return { flashes: flashes.length, claps: claps.length, matched, worst, order, pans, brightest };
  });
  check('every flash brings its thunder, d / 343 m/s later', r.flashes > 5 && r.matched >= r.flashes - 2 && r.worst < 1 / 30 + 1e-3,
    `${r.flashes} strikes in 5 storm minutes, ${r.matched} claps heard, delay off by at most ${(r.worst * 1000).toFixed(0)} ms`);
  check('nearer thunder is louder, and panned', r.order && r.pans && r.brightest > 0.2, `flash up to ${r.brightest.toFixed(2)}`);
}

// ---------- 6. the wind moves things ----------
{
  // gusts are patches of stronger air carried downwind: the same pattern, further on, a few seconds later
  const g = await page.evaluate(() => {
    const R = window.__reef, W = R.weather;
    W.set({ windSpeed: 15, windAngle: 0.4, gustiness: 0.7, cloud: 0.2, rain: 0, storm: 0 });
    T.run(0.05);
    const line = (dx, dz) => Array.from({ length: 120 }, (_, i) => W.windAt(T.isle.x + i * 2.5 + dx, T.isle.z + dz, {}).speed);
    const before = line(0, 0);
    W.update(4, R.world.time, R.camera);
    // the gusts run with the wind, a little faster than its mean: 1.1 x 15 m/s for 4 s
    const after = line(66 * Math.cos(0.4), 66 * Math.sin(0.4));
    let err = 0;
    for (let i = 0; i < before.length; i++) err = Math.max(err, Math.abs(after[i] - before[i]));
    const lo = Math.min(...before), hi = Math.max(...before);
    return { lo, hi, err };
  });
  check('gusts are fronts that travel downwind', g.hi / g.lo > 1.4 && g.err < 0.6,
    `wind along the island ${g.lo.toFixed(1)}..${g.hi.toFixed(1)} m/s; the pattern 4 s later, 66 m on, matches to ${g.err.toFixed(2)} m/s`);

  // the trees and the grass, as the GPU draws them: how much the picture changes in a quarter second
  const motion = async (setting) => {
    const grab = async () => (await page.screenshot({ clip: { x: 0, y: 100, width: 1600, height: 450 } })).toString('base64');
    await page.evaluate((s) => { const W = window.__reef.weather; W.set(s); T.view('inland'); T.run(1); }, setting);
    const a = await grab();
    await page.evaluate(() => T.run(0.25));
    const b = await grab();
    return page.evaluate(async ([p, q]) => {
      const load = async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height);
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        return x.getImageData(0, 0, img.width, img.height).data;
      };
      const [A, B] = await Promise.all([load(p), load(q)]);
      let diff = 0, lum = 0;
      for (let i = 0; i < A.length; i += 4) {
        const la = A[i] * 0.3 + A[i + 1] * 0.59 + A[i + 2] * 0.11, lb = B[i] * 0.3 + B[i + 1] * 0.59 + B[i + 2] * 0.11;
        diff += Math.abs(la - lb); lum += la;
      }
      return diff / lum;
    }, [a, b]);
  };
  const still = { windSpeed: 1.2, gustiness: 0.26, cloud: 0.2, rain: 0, storm: 0 };
  const gale = { windSpeed: 17, gustiness: 0.75, cloud: 0.2, rain: 0, storm: 0 };
  const calm = await motion(still);
  const blow = await motion(gale);
  check('a gale thrashes the trees and grass that a calm barely stirs', blow > calm * 1.4 && calm > 0,
    `picture change in 0.25 s: calm ${(calm * 100).toFixed(2)} %, gale ${(blow * 100).toFixed(2)} % (same light)`);
  if (stills) {
    // a gust crossing the grass, two frames apart
    await page.evaluate((s) => { window.__reef.weather.set(s); T.view('inland'); T.run(1); }, gale);
    await shot('gust-1');
    await page.evaluate(() => T.run(0.4));
    await shot('gust-2');
  }
}

// ---------- 7. the GPU sea is the sea the boat and the swimmer ride ----------
{
  const r = await page.evaluate(async () => {
    const R = window.__reef, W = R.weather;
    W.set('storm');
    T.run(0.1);
    const P = await import('/scripts/weather-probe.js');
    const Wv = await import('/src/world/waves.js');
    const xz = new Float32Array(512);
    const rnd = (k) => { const s = Math.sin(k * 12.9898) * 43758.5453; return s - Math.floor(s); };
    for (let i = 0; i < 256; i++) {
      // half over the home reef and its shallows, half far out in deep water
      const far = i >= 128;
      xz[i * 2] = far ? 1800 + rnd(i) * 400 : T.isle.x - 150 + rnd(i) * 300;
      xz[i * 2 + 1] = far ? 1500 + rnd(i + 999) * 400 : T.isle.z - 150 + rnd(i + 999) * 300;
    }
    const t = R.world.time + 3.7;
    const gpu = await P.waveHeightsGPU(R.renderer, xz, t);
    let worst = 0, top = 0;
    for (let i = 0; i < 256; i++) {
      const cpu = Wv.waveHeight(xz[i * 2], xz[i * 2 + 1], t);
      worst = Math.max(worst, Math.abs(cpu - gpu[i]));
      top = Math.max(top, Math.abs(cpu));
    }
    const b = R.boat.position;
    const boat = Math.abs(R.island.boat.position.y - Wv.waveHeight(b.x, b.z, R.world.time) - 0.02);
    return { worst, top, boat };
  });
  check('CPU and GPU agree on the storm sea', r.worst < 0.02 && r.top > 0.6, `largest difference ${(r.worst * 100).toFixed(2)} cm, waves up to ${r.top.toFixed(2)} m`);
  check('the boat rides that sea', r.boat < 0.15, `hull ${(r.boat * 100).toFixed(1)} cm off the surface`);
}

// ---------- 8. rain stays out of the underwater view; fair weather draws nothing for the weather ----------
{
  const r = await page.evaluate(() => {
    const R = window.__reef, W = R.weather;
    const draws = () => { R.advance(1 / 60); return R.stats().drawCalls; };
    W.set('storm');
    T.view('under'); draws();
    const under = { rain: W.rain.mesh.visible, draws: draws() };
    T.view('beach'); draws();
    const above = W.rain.mesh.visible;
    W.set('clear');
    T.view('above'); draws();
    const shown = W.rain.mesh.visible || W.bolt?.mesh.visible;
    // two frames each: the shadow map is redrawn every other frame
    const with_ = draws() + draws();
    W.rain.mesh.removeFromParent(); W.bolt?.mesh.removeFromParent();
    const without = draws() + draws();
    R.scene.add(W.rain.mesh); if (W.bolt) R.scene.add(W.bolt.mesh);
    return { under, above, shown, with_, without, caustics: null };
  });
  check('rain is not drawn underwater, and is above', !r.under.rain && r.above, `under: streaks ${r.under.rain ? 'drawn' : 'off'}; on the beach: ${r.above ? 'drawn' : 'off'}`);
  // (the frame's draw count itself wanders by a dozen with fish and streaming; the weather's part is its meshes)
  check('fair weather costs no draws', !r.shown, `rain and lightning meshes hidden; ${r.with_} draws in two frames with them in the scene, ${r.without} without`);
  const c = await page.evaluate(async () => {
    const O = await import('/src/render/optics.js');
    const W = window.__reef.weather;
    W.set('clear'); T.run(0.05); const clear = O.uniforms.causticStrength.value;
    W.set('rain'); T.run(0.05); const rain = O.uniforms.causticStrength.value;
    W.set('storm'); T.run(0.05); const storm = O.uniforms.causticStrength.value;
    return { clear, rain, storm };
  });
  check('caustics fade under cloud and go in heavy rain', c.clear > 0.8 && c.rain < c.clear * 0.3 && c.storm < 0.01,
    `caustic strength clear ${c.clear.toFixed(2)}, rain ${c.rain.toFixed(2)}, storm ${c.storm.toFixed(3)}`);
}

// ---------- stills ----------
if (stills) {
  for (const preset of ['clear', 'breeze', 'overcast', 'rain', 'storm']) {
    for (const view of ['beach', 'boat', 'above', 'under']) {
      await page.evaluate(([p, v]) => { window.__reef.weather.set(p); T.view(v); T.run(0.5); }, [preset, view]);
      await shot(`${preset}-${view}`);
    }
  }
  for (const [preset, view] of [['breeze', 'foam'], ['breeze', 'shore'], ['storm', 'foam'], ['storm', 'shore']]) {
    await page.evaluate(([p, v]) => { window.__reef.weather.set(p); T.view(v); T.run(0.5); }, [preset, view]);
    await shot(`${preset}-${view}`);
  }
  // a lightning strike, caught in its first flicker
  const hit = await page.evaluate(() => {
    const R = window.__reef, W = R.weather;
    W.set('storm');
    T.view('beach'); T.run(0.2);
    for (let i = 0; i < 60; i++) {
      let at = null;
      const off = W.on('lightning', (e) => { at = e; });
      W.strike(R.camera);
      off();
      R.advance(1 / 240);
      if (at && W.bolt?.mesh.visible && at.distance < 3500) {
        // look toward it: the next frame catches the flicker
        const e = R.camera.position;
        R.setView([e.x, e.y, e.z], [at.x, 250, at.z]);
        return at.distance;
      }
      T.run(0.3);
    }
    return null;
  });
  if (hit) await shot('storm-lightning');
  else console.log('    (no strike near enough to catch in a still)');
  // the same two scenes on the low level
  await open('q=low');
  for (const [preset, view] of [['storm', 'beach'], ['clear', 'above']]) {
    await page.evaluate(([p, v]) => { window.__reef.weather.set(p); T.view(v); T.run(0.5); }, [preset, view]);
    await shot(`low-${preset}-${view}`);
  }
}

for (const p of problems) console.log('   ', p);
console.log(`${n - failed} of ${n} weather checks pass${stills ? `; stills in ${path.relative(process.cwd(), out)}` : ''}`);
await bye(failed || problems.length ? 1 : 0);
