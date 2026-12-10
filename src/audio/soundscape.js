// Every sound is synthesised here; there are no audio files. The same graph runs live (AudioContext) and
// offline (OfflineAudioContext: the film's soundtrack, scripts/audio.mjs): callers give explicit times, so a
// scene renders the same way twice.
//
//   const sound = createSoundscape(ctx, { seed, tier })
//   sound.update(t, scene)        where you are and the weather, at audio time t (fields: see live.js)
//   sound.schedule(until)         music, breakers, insects, birds, slaps… queued up to audio time `until`
//   sound.events.step(t, ground, hard, { wet, depth }) / landed / breach / surface / splashdown / dive /
//                breath / stroke / crunch / tern / bird / board / thunder(t, { distance, pan, intensity })
//                torch / regulator / abyssCall / abyssClick / abyssNear / abyssSnap / abyssWindup / abyssStrike /
//                abyssHit / abyssRecoil / abyssBlackout / wake (the deep: abyss-sound.js)
//   sound.setLevel('music' | 'effects' | 'master', 0..1), sound.levels, sound.setMuted(bool)
//   sound.stats()                 node counts (permanent, live one-shots, beds running), the music's state
//   sound.setState(t, under, speed, smooth, woodsIn, boat)   the older, simpler call (the film uses it)
//
// Layout: dsp.js (material made once), graph.js (bookkeeping), mixer.js (buses, reverbs, limiter),
// instruments.js + music.js (the score), ambience.js (places), weather-sound.js (rain, wind, thunder),
// foley.js (what you do), live.js (the game → a scene, every frame).
import { rng } from '../core/noise.js';
import { createGraph } from './graph.js';
import { createMixer } from './mixer.js';
import { noise, scatter, waves, clamp, smoothstep } from './dsp.js';
import { createInstruments } from './instruments.js';
import { createMusic } from './music.js';
import { createAmbience } from './ambience.js';
import { createWeatherSound } from './weather-sound.js';
import { createFoley } from './foley.js';
import { createAbyssSound } from './abyss-sound.js';

/** The weather when there is none to read: a fair day with a light trade wind. */
export const CALM = Object.freeze({ rain: 0, cloud: 0.15, storm: 0, wet: 0, sea: 0.1, wind: 3.5, windLocal: 3.5, gust: 0.5, gustiness: 0.3, windPan: 0 });
const WX = Object.keys(CALM);

/** Fills a scene's missing fields so every part can read it without checking. */
function complete(s, out) {
  out.under = clamp(s.under ?? 0);
  out.depth = Math.max(0, s.depth ?? 0);
  out.speed = Math.max(0, s.speed ?? 0);
  out.state = s.state ?? (out.under ? 'under' : 'float');
  out.reef = clamp(s.reef ?? 0); out.deep = clamp(s.deep ?? 0);
  out.shore = s.shore ?? 400; out.shorePan = s.shorePan ?? 0;
  out.land = clamp(s.land ?? 0); out.woods = clamp(s.woods ?? 0); out.open = clamp(s.open ?? 0);
  out.mountain = clamp(s.mountain ?? 0); out.altitude = s.altitude ?? 0; out.kind = s.kind ?? null;
  out.ground = s.ground ?? 'sand'; out.wading = clamp(s.wading ?? 0);
  out.boat = clamp(s.boat ?? 0); out.boatSpeed = Math.max(0, s.boatSpeed ?? 0); out.boatLoad = clamp(s.boatLoad ?? 0);
  out.boatDist = s.boatDist ?? 1e4; out.boatPan = s.boatPan ?? 0; out.boatRunning = clamp(s.boatRunning ?? 0);
  // the deep: how far into the dark (0..1), what is out there with you, and how it is going
  out.abyss = clamp(s.abyss ?? 0); out.threat = clamp(s.threat ?? 0); out.heart = clamp(s.heart ?? 0);
  out.hurt = clamp(s.hurt ?? 0); out.black = clamp(s.black ?? 0);
  out.creatureDist = s.creatureDist ?? 1e4; out.creaturePan = s.creaturePan ?? 0;
  const w = (out.weather ??= {});
  for (const k of WX) { const v = s.weather?.[k]; w[k] = typeof v === 'number' && Number.isFinite(v) ? v : CALM[k]; }
  return out;
}

export function createSoundscape(ctx, { seed = 4, tier = 2, output = null, log = false, tonic = null } = {}) {
  const t0 = performance.now();
  tier = Math.max(0, Math.min(2, Math.round(tier)));
  const g = createGraph(ctx);
  const R = (k) => rng(((seed >>> 0) * 7919 + k * 104729) >>> 0);
  const mix = createMixer(g, { tier, r: R(1), output });
  const W = waves(ctx);
  const rb = R(2);
  const B = {
    white: noise(ctx, 4.1, 'white', rb),
    pink: noise(ctx, 6.7, 'pink', rb),
    brown: noise(ctx, 9.3, 'brown', rb),
    // snapping shrimp, and dry fronds clattering: sparse sharp clicks
    // (fewer of them, none much louder than the rest, and each eased in over a few samples: thick, hard-edged
    // and with the odd one five times the others, they were a crackle like a bad cable, not a reef)
    crackle: scatter(ctx, 7.3, 60, (d, r) => {
      const a = 0.1 + 0.4 * Math.pow(r(), 2.5), dec = 5 + r() * 16;
      for (let i = 0; i < 110; i++) d[i] = (r() * 2 - 1) * a * Math.exp(-i / dec) * Math.min(1, i / 6);
      return 110;
    }, rb, { peak: 0.9, spread: 0.9 }),
    // water at your ears: small round drips and gurgles, each a short rising blip, not a click
    drips: scatter(ctx, 8.9, 9, (d, r) => {
      const sr = ctx.sampleRate, n = Math.round(sr * (0.012 + 0.03 * r()));
      const f0 = 700 + 1900 * r() * r(), rise = 1 + 0.6 * r(), a = 0.12 + 0.3 * r();
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        ph += (2 * Math.PI * f0 * (1 + (rise - 1) * t)) / sr;
        d[i] = Math.sin(ph) * a * Math.sin(Math.PI * t) ** 2;
      }
      return n;
    }, rb, { peak: 0.9, spread: 0.8 }),
  };
  W.noise = B.white;

  // the scene over time: what every scheduler reads at the moment it schedules for
  const timeline = [];
  const sceneAt = (t) => {
    let lo = 0, hi = timeline.length - 1;
    if (hi < 0) return null;
    if (t < timeline[0].t) return timeline[0].s;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (timeline[mid].t <= t) lo = mid; else hi = mid - 1; }
    return timeline[lo].s;
  };
  const musicLog = log ? [] : null;
  const ins = createInstruments(g, mix, W, { tier, r: R(3) });
  const music = createMusic({ ins, r: R(4), sceneAt, tier, log: musicLog, tonic });
  const amb = createAmbience(g, mix, B, W, { r: R(5), tier });
  const wx = createWeatherSound(g, mix, B, W, { r: R(6), tier });
  const fx = createFoley(g, mix, B, W, { r: R(7), tier });
  const abyss = createAbyssSound(g, mix, B, W, { r: R(8), tier });

  const now = complete({}, {});
  let lastT = null, tension = 0, recordAt = -1, lastKey = '';

  // material made after start a piece a frame (reverbs, then footstep and splash banks, then rain), so that
  // neither the gesture that starts the sound nor the first footstep or shower stalls a frame making it
  const tasks = [...mix.tasks, ...fx.tasks, ...wx.tasks], warm = { slices: 0, worst: 0, total: 0, worstIn: '' };
  const work = (budget) => {
    const start = performance.now();
    while (tasks.length) {
      const a = performance.now();
      const name = tasks[0].name;
      if (!tasks[0].step()) tasks.shift();
      const ms = performance.now() - a;
      warm.slices++; warm.total += ms;
      if (ms > warm.worst) { warm.worst = ms; warm.worstIn = name; }
      if (performance.now() - start > budget) break;
    }
  };

  function update(t, s) {
    if (tasks.length) work(3);
    const dt = lastT === null ? 0 : clamp(t - lastT, 0, 0.5);
    lastT = t;
    complete(s ?? {}, now);
    const w = now.weather;
    // a storm's tension builds and ebbs over several seconds, ahead of the rain
    const want = clamp(w.storm * 0.8 + smoothstep(0.6, 0.97, w.cloud) * 0.22 + w.rain * 0.18 + (s?.tension ?? 0));
    tension += (want - tension) * (1 - Math.exp(-dt / (want > tension ? 6 : 10)));
    now.tension = tension;
    mix.setMedium(t, now.under, now.depth);
    amb.update(t, now);
    abyss.update(t, now);
    wx.update(t, now, dt);
    const valley = now.land * now.mountain * (1 - now.woods * 0.6);
    mix.setValley(t, valley * 0.5);
    fx.setValley(valley);
    // keep a copy for the schedulers, a few times a second or whenever the place changes
    const key = `${now.under > 0.5}|${now.state}|${now.land}|${now.boat > 0.5}`;
    if (t - recordAt >= 0.1 || key !== lastKey) {
      recordAt = t; lastKey = key;
      const copy = { ...now, weather: { ...w } };
      if (timeline.length && timeline[timeline.length - 1].t >= t) timeline[timeline.length - 1] = { t, s: copy };
      else timeline.push({ t, s: copy });
    }
  }

  const events = {
    ...fx.events,
    ...abyss.events,
    thunder(t, data = {}) { return wx.thunder(t, data, now.under); },
  };

  const startMs = performance.now() - t0;
  return {
    ctx,
    events,
    update,
    get scene() { return now; },
    schedule(until) {
      // a long way ahead is a recording made in one go (the tour film): everything is needed now
      if (until - ctx.currentTime > 10) work(Infinity);
      if (!timeline.length) update(ctx.currentTime, {});
      music.schedule(until);
      amb.schedule(until, sceneAt);
      abyss.schedule(until, sceneAt);
      // forget the scene long gone, keeping the one in force
      let drop = 0;
      while (drop < timeline.length - 1 && timeline[drop + 1].t < until - 8) drop++;
      if (drop) timeline.splice(0, drop);
    },
    /** The older call: under 0/1, your speed, how far in under the trees (0..1), the boat's speed or -1. */
    setState(t, under, speed = 0, smooth = 0.06, woodsIn = 0, boat = -1) {
      void smooth;
      update(t, {
        under, depth: under ? 2.5 : 0, speed, state: boat >= 0 ? 'boat' : woodsIn > 0 ? 'land' : under ? 'under' : 'float',
        land: woodsIn > 0 && boat < 0 ? 1 : 0, woods: woodsIn, boat: boat >= 0 ? 1 : 0, boatSpeed: Math.max(0, boat),
        reef: 1, deep: 0, shore: woodsIn > 0 ? 25 : 70, kind: 'home', ground: woodsIn > 0.25 ? 'leaves' : 'sand',
      });
    },
    setMuted(m) { mix.setMuted(m, ctx.currentTime); },
    setLevel(name, v) { mix.setLevel(name, v, ctx.currentTime); },
    get levels() { return mix.levels; },
    /** For the tests: where the mix can be tapped (pre-limiter music and world stems). */
    taps: mix.taps,
    music: {
      get palette() { return music.palette; },
      get phase() { return music.phase; },
      get key() { return music.key; },
      get bar() { return music.bar; },
      weights: music.weights,
      log: musicLog,
    },
    stats() {
      return { ...g.stats, tier, timeline: timeline.length, startMs, warmup: { left: tasks.length, ...warm }, palette: music.palette, phase: music.phase, ...music.key };
    },
  };
}
