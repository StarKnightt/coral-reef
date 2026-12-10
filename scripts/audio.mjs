// The sound, checked by measurement (nobody here can listen): scripted scenes rendered offline through the
// real live audio (scripts/audio-lab.js), measured (scripts/audio-measure.js) and held to thresholds:
// loudness, true peak, clipping, DC, stereo, spectral balance, clicks, the score staying in key and not
// repeating, thunder arriving on time and sounding its distance, rain following the rain, the controls, and
// what it costs (main-thread time per frame, nodes alive over five minutes, render speed).
// WAVs and spectrograms go to .world-check/audio: listen to the WAVs, look at the PNGs.
//   node scripts/audio.mjs [--only reef,storm] [--headed]
import fs from 'node:fs';
import path from 'node:path';
import { launch, bye } from './gpu.mjs';
import { serve, ROOT } from './serve.mjs';

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i < 0 ? null : argv[i + 1]; };
const out = path.resolve(ROOT, '.world-check/audio');
fs.mkdirSync(out, { recursive: true });

const t0 = Date.now();
const { url } = await serve();
const { context } = await launch({ width: 800, height: 600, headed: argv.includes('--headed'), timeout: 240000 });
const problems = [];

const only = opt('only')?.split(',');
// the storm uses the real weather, whose sea state is shared by everything in its page: it gets a page to
// itself, as does the five-minute session; the rest share one
const groups = [['storm'], ['session'], null];
const runs = await Promise.all(groups.map(async (names) => {
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console ${m.text()}`); });
  await page.goto(`${url}scripts/blank.html`);
  const all = await page.evaluate(async () => (await import('/scripts/audio-lab.js')).NAMES);
  const mine = (names ?? all.filter((n) => !groups.flat().includes(n))).filter((n) => !only || only.includes(n));
  if (!mine.length) return { results: [], errors: [] };
  return page.evaluate(async (list) => (await import('/scripts/audio-lab.js')).run(list, { parallel: 4 }), mine);
}));
const results = runs.flatMap((r) => r.results);
for (const r of runs) for (const e of r.errors ?? []) problems.push(`scene ${e}`);
const by = Object.fromEntries(results.map((r) => [r.name, r]));

// ---------------------------------------------------------------------------------- in the game
// the real thing, after the lab so as not to skew its timings: the game loaded, a click, a real AudioContext;
// every audio.update timed, the output listened to (an analyser on the mix), then a storm brought in
let game = null;
if (!only || only.includes('game')) {
  const page = await context.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(`pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' || m.text().startsWith('[audio]')) errs.push(`console ${m.text()}`); });
  await page.goto(`${url}?hud=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
  const before = await page.evaluate(async () => {
    // afloat 40 m off the home island, facing it: where weather is heard (under water it is only a murmur)
    const R = window.__reef, I = await import('/src/world/archipelago.js'), S = await import('/src/world/isle-shape.js');
    const isle = I.ISLANDS[0], a = Math.atan2(-14 - isle.z, -6 - isle.x), d = S.coastline(a, isle) + 40;
    R.swimmer.setPose([isle.x + Math.cos(a) * d, 0.4, isle.z + Math.sin(a) * d], [isle.x, 0.4, isle.z]);
    R.swimmer.release();
    const A = window.__reef.audio, update = A.update;
    window.__A = { costs: [], levels: [] };
    A.update = (dt, time) => { const a = performance.now(); update(dt, time); window.__A.costs.push(performance.now() - a); };
    return A.state;
  });
  await page.mouse.click(400, 300);
  await page.waitForFunction(() => window.__reef.audio.state === 'running', null, { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => {
    const A = window.__reef.audio, an = A.context.createAnalyser();
    an.fftSize = 2048;
    A.sound.taps.out.connect(an);
    const d = new Float32Array(an.fftSize);
    window.__A.timer = setInterval(() => {
      an.getFloatTimeDomainData(d);
      let s = 0; for (const v of d) s += v * v;
      window.__A.levels.push({ t: A.context.currentTime, db: 10 * Math.log10(s / d.length + 1e-12) });
    }, 100);
  });
  await page.waitForTimeout(7000);
  await page.evaluate(() => { window.__A.stormAt = window.__reef.audio.context.currentTime; window.__reef.weather.set('storm', { blend: 2, hold: 30 }); });
  await page.waitForTimeout(9000);
  game = await page.evaluate((before) => {
    const A = window.__reef.audio, W = window.__A;
    clearInterval(W.timer);
    const c = W.costs.slice(60).sort((a, b) => a - b), all = W.costs.slice().sort((a, b) => a - b);
    const mean = (xs) => 10 * Math.log10(xs.reduce((a, x) => a + Math.pow(10, x.db / 10), 0) / Math.max(1, xs.length));
    const calm = W.levels.filter((x) => x.t > W.stormAt - 5 && x.t < W.stormAt), storm = W.levels.filter((x) => x.t > W.stormAt + 4);
    const st = A.stats();
    return {
      before, state: A.state, frames: W.costs.length,
      cost: { avg: c.reduce((a, b) => a + b, 0) / Math.max(1, c.length), p99: c[Math.floor(c.length * 0.99)] ?? 0, max: c[c.length - 1] ?? 0, warmMax: all[all.length - 1] ?? 0 },
      calm: mean(calm), storm: mean(storm), nodes: { permanent: st.permanent, live: st.live, beds: st.beds }, warmup: st.warmup,
      place: { state: A.scene.state, under: A.scene.under, palette: st.palette, tier: st.tier }, rate: A.context.sampleRate, latency: A.context.baseLatency,
    };
  }, before);
  game.errors = errs;
  await page.close();
}

// ---------------------------------------------------------------------------------- files
for (const r of results) {
  fs.writeFileSync(path.join(out, `${r.name}.wav`), Buffer.from(r.wav, 'base64'));
  fs.writeFileSync(path.join(out, `${r.name}.png`), Buffer.from(r.png.split(',')[1], 'base64'));
  delete r.wav; delete r.png;
}
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ islands: runs.find((x) => x.islands)?.islands, results }, null, 1));

// ---------------------------------------------------------------------------------- checks
let failed = 0, n = 0;
const check = (name, ok, detail = '') => { n++; if (!ok) failed++; console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}  ${detail}`); };
const f1 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? String(v) : v.toFixed(1));
const has = (name) => !!by[name];

// every scene: in bounds and clean
const quiet = new Set(['thunder', 'controls']);
for (const r of results) {
  check(`${r.name}: no clipping, true peak under -1 dBTP`, r.clips === 0 && r.peak.true <= -1, `${r.clips} clipped, true peak ${f1(r.peak.true)} dBTP`);
  check(`${r.name}: no DC offset`, r.dc < 0.002, `DC ${r.dc.toExponential(1)}`);
  if (!quiet.has(r.name) && !r.name.startsWith('rain')) check(`${r.name}: loudness in range`, r.lufs > -30 && r.lufs < -14, `${f1(r.lufs)} LUFS, crest ${f1(r.crest)} dB`);
  check(`${r.name}: stereo, and mono-safe`, r.correlation > 0.02 && r.correlation < 0.97, `L/R correlation ${r.correlation.toFixed(2)}`);
  check(`${r.name}: not boomy, not harsh`, r.balance.bands.sub < 0.3 && r.balance.bands.air < 0.2 && r.balance.bands.presence < 0.35,
    `sub ${(r.balance.bands.sub * 100).toFixed(0)}%, low ${(r.balance.bands.low * 100).toFixed(0)}%, mid ${(r.balance.bands.mid * 100).toFixed(0)}%, 2-6k ${(r.balance.bands.presence * 100).toFixed(0)}%, 6k+ ${(r.balance.bands.air * 100).toFixed(0)}%, centroid ${Math.round(r.balance.centroid)} Hz`);
  check(`${r.name}: no clicks`, r.clicks <= Math.ceil(r.seconds / 60) && (!r.music || r.music.clicks === 0), `${r.clicks} in the mix${r.music ? `, ${r.music.clicks} in the music` : ''}`);
  if (!r.name.startsWith('rain') && r.name !== 'controls') check(`${r.name}: never drops out`, r.gap < 1, `longest silence ${f1(r.gap)} s`);
  if (r.log.total > 0) {
    check(`${r.name}: every note in its bar's scale, one note changed at a time`, r.log.inKey === 1 && r.log.worstStep <= 1, `${r.log.total} notes, ${(r.log.inKey * 100).toFixed(1)}% in key, at most ${r.log.worstStep} note changed between bars, keys ${r.log.keys.join(' ')}`);
  }
}

// places: the score follows them, and they sound like where they are
const pal = (name) => by[name]?.log.palettes ?? [];
if (has('reef')) check('reef: the reef palette', pal('reef').includes('reef'), `palettes ${pal('reef').join(', ')}`);
if (has('deep')) check('deep: the deep palette', pal('deep').includes('deep'), `palettes ${pal('deep').join(', ')}`);
if (has('beach')) check('beach: the beach, then the jungle', pal('beach').includes('beach') && pal('beach').includes('jungle'), `palettes ${pal('beach').join(' → ')}`);
if (has('mountain')) check('mountain: the mountain palette', pal('mountain').includes('mountain'), `palettes ${pal('mountain').join(', ')}`);
if (has('boat')) check('boat: the boat palette at speed', pal('boat').includes('boat'), `palettes ${pal('boat').join(' → ')}`);
if (has('abyss')) check('abyss: the abyss palette', pal('abyss').includes('abyss'), `palettes ${pal('abyss').join(', ')}`);
if (has('twilight') && has('abyss') && has('reef')) {
  // the reef's chatter (shrimp, 2-6 kHz) gone by the twilight; the deep low and dark
  const pr = (k) => by[k].worldLow.presence;
  check('down into the deep: the reef falls silent, the deep has sounds of its own', pr('twilight') < pr('reef') * 0.5 && pr('abyss') < pr('reef') * 0.5 && by.abyss.world.lufs > by.reef.world.lufs - 6,
    `world 2-6 kHz share reef ${(pr('reef') * 100).toFixed(2)}%, 80 m ${(pr('twilight') * 100).toFixed(2)}%, 220 m ${(pr('abyss') * 100).toFixed(2)}%; world ${f1(by.reef.world.lufs)} → ${f1(by.twilight.world.lufs)} → ${f1(by.abyss.world.lufs)} LUFS, centroid ${Math.round(by.reef.world.centroid)} → ${Math.round(by.twilight.world.centroid)} → ${Math.round(by.abyss.world.centroid)} Hz`);
}
if (has('attack')) {
  const a = by.attack.attack;
  // (the music tap carries the score's unease layer, which swells with the threat as the pads fall back)
  check('attack: the dread rises, the strike is heard, the blackout takes the sound away', a.musicThreat > a.musicCalm + 2 && a.hit > a.calm + 5 && a.dark < a.threat - 8,
    `mix ${f1(a.calm)} LUFS calm → ${f1(a.threat)} stalked → ${f1(a.hit)} at the hit → ${f1(a.dark)} blacking out → ${f1(a.after)} at the surface; music ${f1(a.musicCalm)} → ${f1(a.musicThreat)}`);
}
if (has('reef') && has('beach')) check('under water is muffled', by.reef.world.centroid < by.beach.world.centroid * 0.6, `world centroid ${Math.round(by.reef.world.centroid)} Hz at the reef, ${Math.round(by.beach.world.centroid)} Hz on the beach walk`);
if (has('crossing')) check('crossing the surface: no lurch in level', by.crossing.jump < 12, `largest step in momentary loudness ${f1(by.crossing.jump)} LU per 100 ms`);
if (has('boat')) check('the motor labours with the throttle', by.boat.boat.full - by.boat.boat.idle > 4, `world ${f1(by.boat.boat.idle)} LUFS idle, ${f1(by.boat.boat.full)} at full speed, ${f1(by.boat.boat.coast)} coasting`);

// weather
if (has('storm')) {
  const [calm, storm, after] = by.storm.segments;
  check('storm: the weather gets loud', storm.world - calm.world > 8, `world ${f1(calm.world)} → ${f1(storm.world)} → ${f1(after.world)} LUFS (${by.storm.weather})`);
  check('storm: the music turns to the storm, then releases', storm.palettes.includes('storm') && pal('storm').includes('clear'), `palettes calm ${calm.palettes.join(',')}, storm ${storm.palettes.join(',')}, after ${after.palettes.join(',')}; all ${pal('storm').join(' → ')}`);
}
if (has('thunder')) {
  const [a, b, c] = by.thunder.thunder;
  check('thunder arrives distance / 343 s after the flash', a.late !== null && Math.abs(a.late) < 0.15 && b.late !== null && Math.abs(b.late) < 0.6 && c.late !== null && c.late > -0.3 && c.late < 2.5,
    by.thunder.thunder.map((x) => `${x.d} m: due ${f1(x.expect)} s, heard ${f1(x.onset)} s`).join('; '));
  check('close thunder cracks, far thunder only rolls, longer and softer', a.hiRise > 10 && a.hiRise > b.hiRise + 5 && a.hiRise > c.hiRise + 6 && c.length > a.length && a.rise > b.rise && b.rise > c.rise && c.rise > 6,
    by.thunder.thunder.map((x) => `${x.d} m: crack +${f1(x.hiRise)} dB over 1.5 kHz, roll +${f1(x.rise)} dB under 400 Hz for ${f1(x.length)} s`).join('; '));
}
if (has('rain-sand-20') && has('rain-sand-100') && has('rain-sand-50')) {
  const l = [20, 50, 100].map((k) => by[`rain-sand-${k}`].rainLevel);
  check('rain grows with the rain', l[0] < l[1] && l[1] < l[2] && l[2] - l[0] > 5 && l[2] - l[0] < 20, `on sand at rain 0.2, 0.5, 1: ${l.map(f1).join(', ')} LUFS`);
}
if (['rain-sea', 'rain-roof', 'rain-under', 'rain-leaves', 'rain-sand-100'].every(has)) {
  const c = (k) => Math.round(by[k].rainCentroid);
  check('rain sounds like what it falls on', c('rain-roof') < c('rain-sea') * 0.6 && c('rain-under') < c('rain-sand-100') && by['rain-leaves'].rainLevel > by['rain-sand-100'].rainLevel,
    `centroid sea ${c('rain-sea')} Hz, sand ${c('rain-sand-100')}, leaves ${c('rain-leaves')}, canvas ${c('rain-roof')}, from under water ${c('rain-under')}; leaves ${f1(by['rain-leaves'].rainLevel)} vs sand ${f1(by['rain-sand-100'].rainLevel)} LUFS`);
}

// controls
if (has('controls')) {
  const c = by.controls.controls;
  check('music level: off is silent, and it comes back', c.musicOff < -80 && c.musicOn > -60 && c.musicBack > -60, `music ${f1(c.musicOn)} → ${f1(c.musicOff)} → ${f1(c.musicBack)} dBFS`);
  check('effects level: off is silent, and it comes back', c.fxOff < -80 && c.fxOn > -60 && c.fxBack > -60, `world ${f1(c.fxOn)} → ${f1(c.fxOff)} → ${f1(c.fxBack)} dBFS`);
  check('mute is silent, and unmute brings it back', c.mixMuted < -80 && c.mixBack > -60, `mix ${f1(c.mixOn)} → ${f1(c.mixMuted)} → ${f1(c.mixBack)} dBFS`);
}

// the score over five minutes, and the cost
if (has('session')) {
  const s = by.session, L = s.log;
  check('session: the score moves through the places', L.palettes.length >= 4, `palettes ${L.palettes.join(', ')}`);
  check('session: the score does not loop', L.chordRepeat <= 4 && L.barRepeat <= 2, `${L.chords} chords: longest run heard twice ${L.chordRepeat} chords; longest run of identical bars ${L.barRepeat}`);
  check('session: silence used on purpose', L.rests.some((x) => x >= 5) && L.phases.split('').filter((p) => p !== 'r').length > L.bars * 0.45, `rests ${L.rests.join(', ')} s; playing ${Math.round(100 * L.phases.split('').filter((p) => p !== 'r').length / L.bars)}% of ${L.bars} bars`);
  check('session: notes at an unhurried rate', L.notesPerMin > 6 && L.notesPerMin < 150, `${f1(L.notesPerMin)} notes a minute`);
  const nodes = s.nodes, early = Math.max(...nodes.filter((x) => x.t <= 120).map((x) => x.live)), late = Math.max(...nodes.filter((x) => x.t >= 240).map((x) => x.live));
  const last = nodes[nodes.length - 1];
  check('session: live nodes stay bounded', late <= early * 1.5 + 40 && last.timeline < 200, `permanent ${last.permanent}, live one-shots and beds: max ${early} in the first 2 min, ${late} in the last; ${last.created} created in all; scene history ${last.timeline}`);
  check('session: main-thread cost of audio.update', s.cost.avg < 0.3 && s.cost.p99 < 2 && s.cost.max < 12, `avg ${s.cost.avg.toFixed(3)} ms, p99 ${s.cost.p99.toFixed(2)} ms, worst ${s.cost.max.toFixed(2)} ms over ${s.cost.n} frames`);
}
if (has('tier0') && has('reef')) check('tier 0: cheaper, and the same loudness', by.tier0.realtime > by.reef.realtime && Math.abs(by.tier0.lufs - by.reef.lufs) < 3, `renders ${f1(by.tier0.realtime)}x real time (tier 2: ${f1(by.reef.realtime)}x), ${f1(by.tier0.lufs)} vs ${f1(by.reef.lufs)} LUFS`);
if (has('reef')) check('starting the sound is quick', by.reef.startMs < 150, `createSoundscape ${f1(by.reef.startMs)} ms`);

if (game) {
  check('in the game: the sound starts on the first click, and plays', game.before === 'none' && game.state === 'running' && game.calm > -45,
    `audio ${game.before} → ${game.state}, output ${f1(game.calm)} dBFS RMS (${game.place.state}, music ${game.place.palette}), ${game.rate} Hz`);
  check('in the game: no audio errors', !game.errors.length, game.errors.slice(0, 3).join(' | ') || 'none');
  check('in the game: main-thread cost of audio.update', game.cost.avg < 0.3 && game.cost.p99 < 2 && game.cost.max < 8,
    `avg ${game.cost.avg.toFixed(3)} ms, p99 ${game.cost.p99.toFixed(2)} ms, worst ${game.cost.max.toFixed(2)} ms after the first second (${game.cost.warmMax.toFixed(1)} ms in it) over ${game.frames} frames; nodes ${game.nodes.permanent} + ${game.nodes.live} live`);
  check('in the game: a storm is heard', game.storm > game.calm + 3, `output ${f1(game.calm)} → ${f1(game.storm)} dBFS RMS as world/weather.js turns to storm`);
}

// ---------------------------------------------------------------------------------- table
console.log('\n  scene            LUFS   music  world  dBTP   crest  corr  centroid  x-real  update avg/max ms  nodes perm/live');
for (const r of results) {
  const last = r.nodes[r.nodes.length - 1] ?? {};
  console.log(`  ${r.name.padEnd(15)} ${f1(r.lufs).padStart(6)} ${(r.music ? f1(r.music.lufs) : '').padStart(6)} ${(r.world ? f1(r.world.lufs) : '').padStart(6)} ${f1(r.peak.true).padStart(6)} ${f1(r.crest).padStart(6)} ${r.correlation.toFixed(2).padStart(5)} ${String(Math.round(r.balance.centroid)).padStart(8)} ${f1(r.realtime).padStart(7)} ${`${r.cost.avg?.toFixed(3)}/${r.cost.max?.toFixed(2)}`.padStart(18)} ${`${last.permanent}/${last.live}`.padStart(15)}`);
}
for (const p of problems) console.log('PROBLEM', p.slice(0, 600));
console.log(`\nWAVs and spectrograms in ${path.relative(ROOT, out)}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(`${n - failed} of ${n} audio checks pass`);
await bye(failed || problems.length ? 1 : 0);
