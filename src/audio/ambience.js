// The places, as sound. Beds run only while they can be heard (graph.bed), and everything that happens
// over time (a wave breaking, a cicada swelling, a bird's song, a slap on the hull) is scheduled ahead on the
// audio clock by automating nodes that already exist, or as a one-shot of a few nodes.
//   under water   a deep hush, slow moving water, snapping shrimp (thick on the reef, thin in the blue), your
//                 own movement, damselfish pops and grunts on the reef, now and then a whale far off in the deep
//   at the surface  water lapping close round you, the slop of a wavelet, the low swell
//   the shore     breakers on the nearest beach: a build, the crash, the fizz of foam, scaled by the sea state,
//                 dulled and lowered with distance, from the beach's side
//   the woods     cicadas that swell and fade in their own time, a cricket, birds of the island's kind (each
//                 bird in a visit has its own song, sings in bouts, and is answered), tree frogs after rain
//   the boat      a single-cylinder diesel that climbs and labours with the throttle, the bow wash, slaps on
//                 the hull in a sea; heard from wherever the boat is when you are not in it
import { clamp, smoothstep, lerp } from './dsp.js';

export function createAmbience(g, mix, B, W, { r, tier = 2 }) {
  const ctx = g.ctx;
  const air = mix.air, under = mix.under;
  let insectsLevel = 0;
  const send = (node, amount) => { if (mix.space && amount > 0) { const s = g.gain(amount, mix.space); node.connect(s); return s; } return null; };

  // ============================================================================== under water
  const hush = g.bed(under, (lv, t) => [g.loop(B.brown, hushLP, t, r, 0.85)]);
  const hushLP = g.filter('lowpass', 240, 0.5, hush.level);

  const flow = g.bed(under, (lv, t) => [g.loop(B.pink, flowBP, t, r, 0.9), ...g.lfo(0.083, 140, flowBP.frequency, t), ...g.lfo(0.131, 0.35, flowAM.gain, t)]);
  const flowAM = g.gain(0.65, flow.level);
  const flowBP = g.filter('bandpass', 380, 0.9, flowAM);

  const shrimp = g.bed(under, (lv, t) => [g.loop(B.crackle, shrimpHP, t, r, 1)]);
  const shrimpHP = g.filter('highpass', 1800, 0.6, g.filter('lowpass', 5200, 0.6, shrimp.level));
  send(shrimp.level, 0.5);

  const swim = g.bed(under, (lv, t) => [g.loop(B.pink, swimLP, t, r, 1.1)]);
  const swimLP = g.filter('lowpass', 420, 0.6, swim.level);

  // ============================================================================== at the surface
  const lap = g.bed(air, (lv, t) => [
    g.loop(B.pink, lapBP, t, r, 1), ...g.lfo(0.21, 260, lapBP.frequency, t), ...g.lfo(0.19, 0.3, lapAM.gain, t), ...g.lfo(0.307, 0.22, lapAM.gain, t),
    g.loop(B.white, slopBP, t, r, 1), ...g.lfo(0.43, 0.5, slopAM.gain, t), ...g.lfo(0.71, 0.3, slopAM.gain, t),
    g.loop(B.brown, swellLP, t, r, 0.8),
    // the small bright trickle and drip of water right at your ears
    g.loop(B.drips, trickleBP, t, r, 0.85), ...g.lfo(0.9, 0.5, trickleAM.gain, t), ...g.lfo(1.37, 0.35, trickleAM.gain, t),
  ]);
  const lapAM = g.gain(0.5, lap.level);
  const lapBP = g.filter('bandpass', 640, 0.7, lapAM);
  const slopAM = g.gain(0.15, lap.level);
  const slopBP = g.filter('bandpass', 2300, 1.1, g.gain(0.7, slopAM));
  const swellLP = g.filter('lowpass', 380, 0.5, g.gain(0.6, lap.level));
  const trickleAM = g.gain(0.5, lap.level);
  const trickleBP = g.filter('bandpass', 1700, 0.5, g.gain(0.6, trickleAM));

  // ============================================================================== the shore
  const surfPan = g.panner(0, air);
  const surf = g.bed(surfPan, (lv, t) => [g.loop(B.brown, roarLP, t, r, 0.9), g.loop(B.pink, hissBP, t, r, 1.05), g.loop(B.white, fizzHP, t, r, 1)], { idle: 5 });
  const roarEnv = g.gain(0.1, surf.level), hissEnv = g.gain(0.05, surf.level), fizzEnv = g.gain(0, surf.level);
  const roarLP = g.filter('lowpass', 700, 0.6, roarEnv);
  const hissBP = g.filter('bandpass', 1500, 0.45, hissEnv);
  const fizzHP = g.filter('highpass', 3800, 0.6, g.gain(0.55, fizzEnv));
  send(surf.level, 0.35);
  let waveAt = 1, surfOn = false;

  // ============================================================================== the woods
  // cicadas: bandpassed noise pulsed by a fast oscillator, each voice swelling on its own
  const insects = g.bed(air, (lv, t) => {
    const out = [];
    cicadas.forEach((c) => { out.push(g.loop(B.white, c.bp, t, r, 1 + c.i * 0.07)); out.push(...g.lfo(c.rate, 0.5, c.am.gain, t)); });
    out.push(cricketOsc(t));
    return out;
  }, { idle: 6 });
  const cicadas = Array.from({ length: tier === 0 ? 2 : 3 }, (_, i) => {
    const pan = g.panner([-0.6, 0.55, -0.1][i], insects.level);
    const swell = g.gain(0, pan);
    const am = g.gain(0.5, swell);
    const bp = g.filter('bandpass', [4300, 5600, 6800][i] * (0.92 + r() * 0.16), 7 + i * 2, am);
    return { i, pan, swell, am, bp, rate: [38, 54, 71][i] * (0.9 + r() * 0.2), next: 1 + r() * 6 };
  });
  const cricketGain = g.gain(0, g.panner(0.35, insects.level));
  const cricketBP = g.filter('bandpass', 4700, 12, cricketGain);
  const cricketOsc = (t) => { const o = ctx.createOscillator(); o.frequency.value = 4700 * (0.96 + r() * 0.08); o.connect(cricketBP); o.start(t); return o; };
  let cricketAt = 2;
  send(insects.level, 0.25);

  // birds: each a few notes on one oscillator, shaped in time; species by island kind
  const birdOut = g.gain(1, air);
  send(birdOut, 0.15);
  const SPECIES = {
    dove: { wave: 'soft', f: [480, 640], lp: 1800 },
    whistler: { wave: 'sine', f: [2100, 3600], lp: 9000 },
    bulbul: { wave: 'soft', f: [1400, 2600], lp: 6000 },
    kingfisher: { wave: 'reed', f: [2300, 3000], lp: 7000 },
    koel: { wave: 'soft', f: [620, 820], lp: 3000 },
    parrot: { wave: 'reed', f: [2000, 2900], lp: 6500, fm: true },
    tern: { wave: 'reed', f: [2200, 2700], lp: 5200 },
    raptor: { wave: 'soft', f: [2600, 3300], lp: 6000 },
  };
  const POOLS = {
    jungle: ['whistler', 'bulbul', 'kingfisher', 'koel', 'dove', 'parrot', 'whistler', 'bulbul'],
    home: ['dove', 'whistler', 'bulbul', 'tern', 'kingfisher'],
    cay: ['dove', 'tern', 'kingfisher', 'whistler', 'dove'],
    sandbank: ['tern'],
    high: ['raptor', 'whistler', 'dove'],
  };
  // a visit's birds: each species a few individuals with their own pitch and song
  const birds = {};
  for (const name of Object.keys(SPECIES)) {
    birds[name] = Array.from({ length: 3 }, () => ({
      name,
      base: lerp(SPECIES[name].f[0], SPECIES[name].f[1], r()),
      song: Array.from({ length: 3 + r.int(0, 4) }, () => ({ step: r.range(-0.25, 0.35), dur: r.range(0.06, 0.22), glide: r.range(-0.3, 0.35) })),
      pan: r() * 1.8 - 0.9,
      dist: r.range(6, 45),
    }));
  }
  function song(t, b, level) {
    const S = SPECIES[b.name];
    const k = g.kit();
    const o = k.osc(b.base, W[S.wave] ?? S.wave, t);
    const amp = k.gain(0), lp = k.filter('lowpass', S.lp * (1 - 0.6 * smoothstep(10, 50, b.dist)), 0.6), p = k.pan(b.pan);
    o.connect(amp).connect(lp).connect(p).connect(birdOut);
    if (mix.space && b.dist > 20) { const s = k.gain(0.4); p.connect(s).connect(mix.space); }
    const f = o.frequency, a = amp.gain;
    let at = t;
    const note = (f0, f1, dur, lv, atk = 0.012) => {
      f.setValueAtTime(f0, at);
      f.exponentialRampToValueAtTime(Math.max(60, f1), at + dur);
      a.setValueAtTime(0, at);
      a.linearRampToValueAtTime(lv, at + atk);
      a.linearRampToValueAtTime(lv * 0.8, at + Math.max(atk * 1.5, dur - 0.02));
      a.linearRampToValueAtTime(0, at + dur);
    };
    const v = level * (1 - 0.7 * smoothstep(8, 50, b.dist));
    if (b.name === 'dove') {
      const pat = [[0.22, 1.0], [0.45, 0.9], [0.18, 0.8], [0.4, 1]];
      for (const [d, l] of pat) { note(b.base * 1.04, b.base * 0.93, d, v * l, 0.05); at += d + 0.12; }
    } else if (b.name === 'koel') {
      const n = 3 + r.int(0, 2);
      for (let i = 0; i < n; i++) { const f0 = b.base * (1 + i * 0.07); note(f0, f0 * 1.3, 0.16, v * 0.8, 0.03); at += 0.2; note(f0 * 1.32, f0 * 1.45, 0.3, v, 0.03); at += 0.55; }
    } else if (b.name === 'kingfisher') {
      const n = 4 + r.int(0, 3);
      for (let i = 0; i < n; i++) { note(b.base * 1.08, b.base * 0.9, 0.07, v * (1 - i * 0.06), 0.005); at += 0.13; }
    } else if (b.name === 'parrot' || b.name === 'tern') {
      const n = b.name === 'tern' ? 2 + r.int(0, 1) : 1 + r.int(0, 2);
      if (b.name === 'parrot') { const m = k.osc(b.base * 0.31, 'sine', t), mg = k.gain(b.base * 0.9); m.connect(mg).connect(o.frequency); m.start(t); m.stop(t + 2); }
      for (let i = 0; i < n; i++) { note(b.base * 1.1, b.base * 0.85, b.name === 'tern' ? 0.13 : 0.18, v, 0.008); at += b.name === 'tern' ? 0.19 : 0.32; }
    } else if (b.name === 'raptor') {
      note(b.base * 1.1, b.base * 0.72, 0.9, v, 0.06); at += 1.1;
      if (r() < 0.6) { note(b.base * 1.05, b.base * 0.7, 0.7, v * 0.8, 0.05); at += 0.8; }
    } else {
      // songbirds: the individual's own phrase, sometimes a trill on the end
      for (const n of b.song) { const f0 = b.base * (1 + n.step); note(f0, f0 * (1 + n.glide), n.dur, v * 0.85, 0.01); at += n.dur + 0.04; }
      if (b.name === 'bulbul' || r() < 0.3) for (let i = 0; i < 6; i++) { note(b.base * 1.3, b.base * 1.2, 0.035, v * 0.5, 0.004); at += 0.05; }
    }
    o.start(t); o.stop(at + 0.05);
    k.end(o);
    return at - t;
  }
  let birdAt = 1.5, bout = null, frogAt = 3;

  function frog(t, pan, level) {
    // a tree frog: a run of short hollow knocks
    const k = g.kit();
    const f0 = 1500 + r() * 900;
    const o = k.osc(f0, 'sine', t), amp = k.gain(0), p = k.pan(pan);
    o.connect(amp).connect(p).connect(birdOut);
    const n = 2 + r.int(0, 5);
    let at = t;
    for (let i = 0; i < n; i++) {
      o.frequency.setValueAtTime(f0 * 0.92, at);
      o.frequency.exponentialRampToValueAtTime(f0, at + 0.02);
      amp.gain.setValueAtTime(0, at);
      amp.gain.linearRampToValueAtTime(level, at + 0.003);
      amp.gain.setTargetAtTime(0, at + 0.005, 0.012);
      at += 0.09 + r() * 0.05;
    }
    o.start(t); o.stop(at + 0.1);
    k.end(o);
  }

  // ============================================================================== the reef's own voices
  function pop(t, level, pan, grunt) {
    const k = g.kit();
    const f0 = grunt ? 95 + r() * 80 : 320 + r() * 380;
    const o = k.osc(f0, 'sine', t), amp = k.gain(0), p = k.pan(pan);
    o.connect(amp).connect(p).connect(under);
    const n = grunt ? 4 + r.int(0, 6) : 2 + r.int(0, 4);
    let at = t;
    for (let i = 0; i < n; i++) {
      amp.gain.setValueAtTime(0, at);
      amp.gain.linearRampToValueAtTime(level, at + 0.004);
      amp.gain.setTargetAtTime(0, at + 0.006, grunt ? 0.02 : 0.008);
      at += grunt ? 0.045 + r() * 0.02 : 0.03 + r() * 0.05;
    }
    o.start(t); o.stop(at + 0.1);
    k.end(o);
  }
  function whale(t, pan, level) {
    const k = g.kit();
    const o = k.osc(140, W.soft, t), lp = k.filter('lowpass', 900, 0.8), amp = k.gain(0), p = k.pan(pan);
    o.connect(lp).connect(amp).connect(p).connect(under);
    if (mix.space) { const s = k.gain(1.2); p.connect(s).connect(mix.space); }
    let at = t;
    const units = 2 + r.int(0, 3);
    for (let i = 0; i < units; i++) {
      const f0 = r.pick([110, 150, 220, 330, 420]) * (0.9 + r() * 0.2), f1 = f0 * r.pick([0.7, 1.4, 1.9, 0.85]), d = 1 + r() * 1.8;
      o.frequency.setValueAtTime(f0, at);
      o.frequency.exponentialRampToValueAtTime(f1, at + d);
      amp.gain.setValueAtTime(0, at);
      amp.gain.linearRampToValueAtTime(level, at + d * 0.3);
      amp.gain.linearRampToValueAtTime(0, at + d);
      at += d + 0.6 + r() * 1.5;
    }
    o.start(t); o.stop(at);
    k.end(o);
  }
  let popAt = 1, whaleAt = 20 + r() * 40;

  // ============================================================================== the boat
  const motorPan = g.panner(0, air);
  const motor = g.bed(motorPan, (lv, t) => {
    const o = ctx.createOscillator();
    o.setPeriodicWave(W.pulse);
    o.frequency.value = 7;
    o.connect(body);
    o.connect(clatterAM.gain);
    // the firing is never quite even: slow noise on its rate
    const jg = ctx.createGain();
    jg.gain.value = 0.5;
    const j = g.loop(B.brown, jg, t, r, 0.6);
    jg.connect(o.frequency);
    motorOsc = o; jitter = jg;
    o.start(t);
    return [o, j, jg, g.loop(B.white, clatterBP, t, r, 1)];
  }, { idle: 2 });
  let motorOsc = null, jitter = null;
  const motorTone = g.filter('lowpass', 400, 0.7, motor.level);
  const body = g.filter('peaking', 105, 2.2, g.filter('peaking', 260, 1.5, motorTone, 4), 8);
  const clatterAM = g.gain(0, g.gain(0.05, motor.level));
  const clatterBP = g.filter('bandpass', 2100, 1.3, clatterAM);

  const hull = g.bed(air, (lv, t) => [g.loop(B.brown, slapBP, t, r, 1), g.loop(B.pink, washBP, t, r, 1.08), g.loop(B.pink, splashBP, t, r, 0.95)]);
  const slapEnv = g.gain(0, hull.level), splashEnv = g.gain(0, hull.level), washLevel = g.gain(0, hull.level);
  const slapBP = g.filter('bandpass', 190, 1.1, slapEnv);
  const splashBP = g.filter('bandpass', 1100, 0.7, g.gain(0.5, splashEnv));
  const washBP = g.filter('bandpass', 1500, 0.55, washLevel);
  let slapAt = 1;

  // ============================================================================== now
  let S = {};
  const sea = () => clamp(S.weather?.sea ?? 0.1);
  const rain = () => clamp(S.weather?.rain ?? 0);

  return {
    /** Beds follow the scene at time t (see live.js for the scene's fields). */
    update(t, s) {
      S = s;
      const u = clamp(s.under ?? 0), a = 1 - u;
      const depth = Math.max(0, s.depth ?? 0), reef = clamp(s.reef ?? 0), deep = clamp(s.deep ?? 0);
      const speed = Math.max(0, s.speed ?? 0);
      // under water
      hush.set(t, u * (0.34 + 0.18 * smoothstep(2, 25, depth)) * (1 - 0.4 * smoothstep(50, 180, depth)), 0.08);
      g.ease(hushLP.frequency, 260 - 90 * smoothstep(3, 30, depth), t, 0.5);
      // (below forty metres or so the reef's chatter falls away: the deep has its own sounds, abyss-sound.js)
      const life = 1 - 0.95 * smoothstep(35, 110, depth);
      flow.set(t, u * (0.2 + 0.12 * deep) * (1 - 0.4 * smoothstep(5, 30, depth)) * (1 - 0.6 * smoothstep(40, 150, depth)), 0.1);
      shrimp.set(t, u * (0.014 + 0.055 * reef) * (1 - 0.5 * smoothstep(6, 30, depth)) * life, 0.4);
      swim.set(t, u * clamp(speed / 3.4) * 0.5, 0.2);
      g.ease(swimLP.frequency, 300 + 260 * clamp(speed / 4), t, 0.2);
      // at the surface: afloat, wading, or sat in the boat
      const afloat = a * (s.state === 'float' ? 1 : s.state === 'boat' ? 0.45 : 0) + a * clamp(s.wading ?? 0) * 0.6;
      lap.set(t, afloat * (0.2 + 0.25 * sea()), 0.15);
      g.ease(lapBP.frequency, 600 + 400 * sea(), t, 1);
      // the shore: louder close in and in a big sea, duller and lower far off; heard from its side
      const d = Math.max(0, s.shore ?? 400);
      const near = 1 / (1 + d / 22);
      const energy = 0.5 + 0.6 * smoothstep(0.05, 0.9, sea());
      const sl = energy * near * (s.land ? 0.9 : 1) * (1 - 0.35 * clamp(s.woods ?? 0)) * (1 - 0.6 * u);
      surfOn = sl > 0.004;
      surf.set(t, surfOn ? sl * 0.85 : 0, 0.5);
      g.ease(roarLP.frequency, 260 + 1500 * smoothstep(250, 5, d), t, 0.6);
      g.ease(hissBP.frequency, 700 + 1100 * smoothstep(200, 5, d), t, 0.6);
      g.ease(surfPan.pan, clamp(s.shorePan ?? 0, -1, 1) * 0.8 * smoothstep(3, 30, d), t, 0.4);
      // the woods: insects only out of the rain and below the heights; fewer on a sandbank
      const kind = s.kind ?? null;
      const woods = clamp(s.woods ?? 0), land = clamp(s.land ?? 0) * a;
      const kindK = kind === 'jungle' ? 1 : kind === 'home' ? 0.75 : kind === 'cay' ? 0.6 : kind === 'sandbank' ? 0.08 : 0.5;
      const dryK = 1 - smoothstep(0.08, 0.5, rain());
      insectsLevel = land * kindK * (0.25 + 0.75 * woods) * dryK * (1 - 0.8 * clamp(s.mountain ?? 0));
      insects.set(t, insectsLevel * 0.55, 0.8);
      // the boat
      const aboard = clamp(s.boat ?? 0);
      const bs = Math.max(0, s.boatSpeed ?? 0), load = clamp(s.boatLoad ?? 0);
      const running = aboard > 0.5 || (s.boatRunning ?? 0) > 0.5 ? 1 : 0;
      const bd = aboard > 0.5 ? 0 : Math.max(0, s.boatDist ?? 1e4);
      const heard = running * (aboard > 0.5 ? 1 : 1 / (1 + bd / 12)) * (1 - 0.75 * u);
      motor.set(t, heard > 0.003 ? heard * (0.2 + 0.18 * load + 0.1 * clamp(bs / 30)) : 0, 0.15);
      if (motorOsc) g.ease(motorOsc.frequency, 6.2 + 15 * Math.pow(clamp(bs / 30), 0.75) + 4 * load, t, 0.35, 0.01);
      g.ease(motorTone.frequency, (aboard > 0.5 ? 320 : 220) + 1300 * load + 500 * clamp(bs / 30) - (aboard > 0.5 ? 0 : 150 * smoothstep(10, 80, bd)), t, 0.25);
      if (jitter) g.ease(jitter.gain, 0.4 + 0.6 * load, t, 0.5);
      g.ease(motorPan.pan, aboard > 0.5 ? 0 : clamp(s.boatPan ?? 0, -1, 1) * 0.85, t, 0.3);
      hull.set(t, aboard * a * 0.6, 0.3);
      g.ease(washLevel.gain, Math.pow(clamp(bs / 26), 1.2) * 0.55, t, 0.4);
      g.ease(washBP.frequency, 900 + 1200 * clamp(bs / 30), t, 0.5);
    },
    /** Waves, insects, birds, frogs, the reef's voices and hull slaps, up to `until`. */
    schedule(until, sceneAt) {
      // ---- breakers
      while (waveAt < until) {
        const s = sceneAt(waveAt) ?? S;
        const sv = clamp(s.weather?.sea ?? 0.1);
        const period = lerp(5.5, 10, r()) * (0.85 + 0.4 * sv);
        if (surfOn) {
          const a = (0.45 + 0.55 * r()) * (0.5 + 0.7 * sv), tw = waveAt;
          const build = 1 + sv * 1.2;
          roarEnv.gain.setTargetAtTime(0.1 + a * 0.35, Math.max(0, tw - build), build / 3);
          roarEnv.gain.setTargetAtTime(0.1 + a, tw, 0.04);
          roarEnv.gain.setTargetAtTime(0.1 + a * 0.12, tw + 0.25, 0.9 + sv);
          hissEnv.gain.setTargetAtTime(0.05 + a * 0.75, tw, 0.035);
          hissEnv.gain.setTargetAtTime(0.05 + a * 0.2, tw + 0.3, 0.8);
          fizzEnv.gain.setTargetAtTime(a * 0.8, tw + 0.25, 0.25);
          fizzEnv.gain.setTargetAtTime(a * 0.05, tw + 1.2, 1.4 + sv);
        }
        waveAt += period;
      }
      // ---- cicadas swell and fade, each on its own cycle; a cricket chirps in runs
      for (const c of cicadas) {
        while (c.next < until) {
          const rise = 2 + r() * 4, hold = 4 + r() * 14, fall = 2 + r() * 6, gap = 3 + r() * 18;
          const lv = 0.35 + r() * 0.65;
          c.swell.gain.setTargetAtTime(lv, c.next, rise / 3);
          c.swell.gain.setTargetAtTime(0, c.next + rise + hold, fall / 3);
          c.next += rise + hold + fall + gap;
        }
      }
      while (cricketAt < until) {
        if (insects.on) {
          const n = 2 + r.int(0, 2);
          for (let i = 0; i < n; i++) {
            const at = cricketAt + i * 0.05;
            cricketGain.gain.setValueAtTime(0, at);
            cricketGain.gain.linearRampToValueAtTime(0.5, at + 0.006);
            cricketGain.gain.linearRampToValueAtTime(0, at + 0.032);
          }
        }
        cricketAt += r() < 0.15 ? 2.5 + r() * 4 : 0.55 + r() * 0.25;
      }
      // ---- birds, in bouts, answered now and then
      while (birdAt < until) {
        const s = sceneAt(birdAt) ?? S;
        const u = clamp(s.under ?? 0);
        const land = clamp(s.land ?? 0), woods = clamp(s.woods ?? 0), wet = clamp(s.weather?.rain ?? 0);
        const nearIsle = s.kind ? smoothstep(250, 30, Math.max(0, s.shore ?? 1e3)) : 0;
        const activity = (1 - u) * (land ? 0.35 + 0.65 * woods : 0.25 * nearIsle) * (1 - smoothstep(0.1, 0.45, wet));
        let gap = 1.5;
        if (activity > 0.02 && s.kind) {
          const pool = POOLS[(s.mountain ?? 0) > 0.5 ? 'high' : s.land ? s.kind : 'cay'] ?? POOLS.cay;
          const pool2 = s.land ? pool : ['tern'];
          if (!bout || bout.left <= 0 || !pool2.includes(bout.b.name)) bout = { b: r.pick(birds[r.pick(pool2)]), left: 1 + r.int(0, 4) };
          const len = song(birdAt, bout.b, 0.03 + 0.03 * r());
          bout.left--;
          if (r() < 0.25) {
            const other = r.pick(birds[bout.b.name].filter((x) => x !== bout.b)) ?? bout.b;
            song(birdAt + len + 0.4 + r() * 1.2, other, 0.025);
          }
          gap = len + (bout.left > 0 ? 1.2 + r() * 2.5 : 3 + r() * 9) / Math.max(0.25, activity);
        }
        birdAt += Math.max(0.8, gap);
      }
      // ---- tree frogs after rain
      while (frogAt < until) {
        const s = sceneAt(frogAt) ?? S;
        const wetGround = clamp(s.weather?.wet ?? 0) * (1 - smoothstep(0.1, 0.4, s.weather?.rain ?? 0));
        const k = clamp(s.land ?? 0) * (1 - clamp(s.under ?? 0)) * wetGround * (0.3 + 0.7 * clamp(s.woods ?? 0));
        if (k > 0.2 && s.kind && s.kind !== 'sandbank') frog(frogAt, r() * 1.6 - 0.8, 0.02 * k * (0.5 + r() * 0.5));
        frogAt += 0.5 + r() * 1.6 / Math.max(0.3, k);
      }
      // ---- the reef's own voices, and a whale in the deep
      while (popAt < until) {
        const s = sceneAt(popAt) ?? S;
        const u = clamp(s.under ?? 0), reef = clamp(s.reef ?? 0);
        if (u > 0.5 && reef > 0.1 && (s.depth ?? 0) < 45 && r() < 0.6) pop(popAt, 0.03 * reef * (0.4 + r() * 0.6), r() * 1.6 - 0.8, r() < 0.3);
        popAt += 0.6 + r() * 3.5;
      }
      while (whaleAt < until) {
        const s = sceneAt(whaleAt) ?? S;
        if (clamp(s.under ?? 0) > 0.5 && clamp(s.deep ?? 0) > 0.5 && (s.depth ?? 0) < 90) whale(whaleAt, r() * 1.4 - 0.7, 0.03);
        whaleAt += 25 + r() * 70;
      }
      // ---- slaps on the hull: more often and harder the faster and rougher
      while (slapAt < until) {
        const s = sceneAt(slapAt) ?? S;
        const aboard = clamp(s.boat ?? 0), bs = clamp((s.boatSpeed ?? 0) / 28), sv = clamp(s.weather?.sea ?? 0.1);
        if (aboard > 0.5) {
          const a = (0.25 + 0.75 * r()) * (0.25 + 0.6 * sv + 0.5 * bs) * 0.6;
          slapEnv.gain.setValueAtTime(0, slapAt);
          slapEnv.gain.linearRampToValueAtTime(a, slapAt + 0.012);
          slapEnv.gain.setTargetAtTime(0, slapAt + 0.02, 0.05 + 0.04 * r());
          splashEnv.gain.setValueAtTime(0, slapAt + 0.01);
          splashEnv.gain.linearRampToValueAtTime(a * (0.3 + bs), slapAt + 0.05);
          splashEnv.gain.setTargetAtTime(0, slapAt + 0.08, 0.12 + 0.2 * bs);
        }
        slapAt += (bs > 0.1 ? lerp(1.1, 0.28, bs) : 1.6 + r() * 2.5) * (1.2 - 0.6 * sv) * (0.7 + r() * 0.6);
      }
    },
  };
}
