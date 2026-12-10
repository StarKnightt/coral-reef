// Weather, as sound, from world/weather.js's numbers and events (any of which may be missing: then it is calm).
//   rain     a hiss, a roar in a downpour and textures of drops, each heard through the surface it falls on
//            where you are: the open sea (fizz and plinks), sand (soft and dull), leaves overhead (louder, big
//            drops), the boat's canvas (a drumming thrum), or from under the water (a muffled fizz). Drips go on
//            falling from the canopy after it stops. Level follows rain^0.75.
//   wind     a body of moving air whose colour rises with its speed, a low buffet at strength, a whistle on
//            exposed heights and at speed in the boat, leaves through the canopy and palm fronds on the beach,
//            all riding the local gust; the boat's own speed adds apparent wind
//   thunder  a close strike cracks and tears, then booms and rolls; a distant one is only a long, low,
//            dull roll. Duration, brightness, width and level all follow distance; panned from where it was.
import { clamp, smoothstep, lerp, scatterSteps, job, fork, ping } from './dsp.js';

export function createWeatherSound(g, mix, B, W, { r, tier = 2 }) {
  const ctx = g.ctx;
  /** The drop textures, each made once, a slice at a time: in the warm-up after start, or the first time it rains. */
  const recipes = {
    patter: (r) => scatterSteps(ctx, 6.3, tier ? 320 : 220, (d, rr, sr) => {
      const n = Math.round(sr * (0.0015 + rr() * 0.005)), k = 0.15 + rr() * 0.8, a = 0.06 + 0.94 * Math.pow(rr(), 3);
      let lp = 0;
      for (let i = 0; i < n; i++) { lp += (rr() * 2 - 1 - lp) * k; d[i] = lp * a * Math.exp(-i / (n * 0.3)); }
      return n;
    }, r, { level: 0.25 }),
    plink: (r) => scatterSteps(ctx, 7.9, 90, (d, rr, sr) => {
      ping(d, sr, 0, { f: 900 + 2600 * Math.pow(rr(), 1.5), decay: 0.005 + 0.018 * rr(), level: 0.1 + 0.9 * Math.pow(rr(), 3), rise: 1.12 + 0.3 * rr() });
      return Math.round(sr * 0.13);
    }, r, { level: 0.25 }),
    drip: (r) => scatterSteps(ctx, 9.7, 4.5, (d, rr, sr) => {
      const a = 0.3 + 0.7 * rr();
      for (let i = 0; i < 120; i++) d[i] += (rr() * 2 - 1) * a * Math.exp(-i / 25);
      ping(d, sr, 0, { f: 600 + 900 * rr(), decay: 0.02 + 0.03 * rr(), level: a * 0.6, rise: 1.25 });
      return Math.round(sr * 0.25);
    }, r, { peak: 2.4 }),
  };
  const jobs = Object.fromEntries(Object.keys(recipes).filter((name) => tier || name !== 'plink').map((name) => {
    const rr = fork(r);
    return [name, job(() => recipes[name](rr), null, name)];
  }));
  const tex = (name) => jobs[name]?.result() ?? null;
  const textures = () => ({ patter: tex('patter'), plink: tex('plink'), drip: tex('drip') });

  // ============================================================================ rain
  const rainAir = g.bed(mix.air, (lv, t) => {
    const T = textures();
    // the hiss is pink (even per octave), as a wash of many drops is: white noise is mostly 2-6 kHz and grates
    const out = [g.loop(B.pink, hissSplit, t, r, 1.13), g.loop(B.pink, roarLP, t, r, 0.8), g.loop(T.patter, patterSplit, t, r, 1), g.loop(T.drip, dripLP, t, r, 1)];
    if (T.plink) out.push(g.loop(T.plink, plinkHP, t, r, 1));
    if (tier === 2) out.push(g.loop(T.patter, patterSplit, t, r, 0.83));
    return out;
  }, { idle: 4 });
  const L = rainAir.level;
  const hissSplit = g.gain(1), patterSplit = g.gain(1);
  const surface = (from, ...stages) => {
    // from ─► filters… ─► level ─► rain level
    const level = g.gain(0, L);
    let to = level;
    for (let i = stages.length - 1; i >= 0; i--) { const [type, f, q, gain] = stages[i]; to = g.filter(type, f, q, to, gain); }
    from.connect(to);
    return level;
  };
  const hiss = {
    sea: surface(hissSplit, ['highpass', 600, 0.6], ['peaking', 1800, 0.8, 2], ['lowpass', 5500, 0.6]),
    sand: surface(hissSplit, ['bandpass', 1700, 0.45]),
    leaves: surface(hissSplit, ['highpass', 700, 0.6], ['peaking', 2800, 0.9, 2], ['lowpass', 8000, 0.6]),
    roof: surface(hissSplit, ['lowpass', 1400, 0.6], ['peaking', 300, 1.4, 7]),
  };
  const patter = {
    sea: surface(patterSplit, ['highpass', 900, 0.7], ['lowpass', 5000, 0.6]),
    sand: surface(patterSplit, ['lowpass', 2200, 0.7]),
    leaves: surface(patterSplit, ['peaking', 2600, 0.8, 4], ['highpass', 500, 0.6], ['lowpass', 7500, 0.6]),
    roof: surface(patterSplit, ['lowpass', 1000, 0.7], ['peaking', 240, 2, 12]),
  };
  const roar = g.gain(0, L);
  const roarLP = g.filter('lowpass', 900, 0.5, roar);
  const plinks = g.gain(0, L);
  const plinkHP = g.filter('highpass', 1200, 0.6, plinks);
  const drips = g.gain(0, L);
  const dripLP = g.filter('lowpass', 3200, 0.6, drips);
  if (mix.space) { const s = g.gain(0.25, mix.space); patter.leaves.connect(s); drips.connect(s); }

  const rainUnder = g.bed(mix.under, (lv, t) => [g.loop(B.white, underBP, t, r, 1), g.loop(tex('patter'), underLP, t, r, 0.7)], { idle: 4 });
  const underBP = g.filter('bandpass', 1300, 0.6, rainUnder.level);
  const underLP = g.filter('lowpass', 1500, 0.6, g.gain(0.6, rainUnder.level));

  // ============================================================================ wind
  const windPan = g.panner(0, mix.air);
  const wind = g.bed(windPan, (lv, t) => [
    g.loop(B.pink, bodyBP, t, r, 0.9), g.loop(B.brown, rumbleLP, t, r, 0.7),
    g.loop(B.white, whistleBP, t, r, 1), ...(whistle2 ? [g.loop(B.white, whistle2, t, r, 1.03)] : []),
    g.loop(B.pink, leavesHP, t, r, 1.13), g.loop(B.crackle, palmsBP, t, r, 0.9),
    // turbulence: slow noise on the body and the leaves, a flutter on the leaves
    g.loop(B.brown, turbulence, t, r, 0.12), ...g.lfo(1.3, 0.25, leavesAM.gain, t),
  ], { idle: 4 });
  const turbulence = g.gain(0.6);
  const bodyAM = g.gain(1, wind.level), leavesAM = g.gain(1, wind.level);
  turbulence.connect(bodyAM.gain);
  turbulence.connect(leavesAM.gain);
  const body = g.gain(0, bodyAM), rumble = g.gain(0, wind.level), whistle = g.gain(0, wind.level), leaves = g.gain(0, leavesAM), palms = g.gain(0, wind.level);
  const bodyBP = g.filter('bandpass', 400, 0.65, body);
  const rumbleLP = g.filter('lowpass', 150, 0.6, rumble);
  const whistleBP = g.filter('bandpass', 1100, 16, whistle);
  const whistle2 = tier === 2 ? g.filter('bandpass', 1650, 22, g.gain(0.6, whistle)) : null;
  const leavesHP = g.filter('highpass', 1600, 0.6, g.filter('peaking', 4200, 0.8, leaves, 3));
  const palmsBP = g.filter('bandpass', 2400, 0.8, palms);
  if (mix.space) { const s = g.gain(0.2, mix.space); leaves.connect(s); }

  let gustS = 0.5;
  return {
    tasks: Object.values(jobs),
    update(t, s, dt = 0.016) {
      const w = s.weather ?? {};
      const u = clamp(s.under ?? 0), a = 1 - u;
      const rain = clamp(w.rain ?? 0), R = Math.pow(rain, 0.75), wet = clamp(w.wet ?? 0);
      const land = clamp(s.land ?? 0) * a, woods = clamp(s.woods ?? 0), aboard = clamp(s.boat ?? 0) * a;
      const afloat = a * (s.state === 'float' ? 1 : 0) + a * clamp(s.wading ?? 0) * 0.7;
      const canopy = land * woods * (1 - 0.6 * clamp(s.open ?? 0));
      // ---- rain, by surface
      const wSea = Math.max(afloat, aboard * 0.5, a * (1 - land - aboard) * 0.8);
      const wSand = land * (1 - woods) * (1 - aboard);
      const wLeaves = land * (woods * 0.9 + (s.kind === 'cay' || s.kind === 'home' ? 0.25 : 0.1)) * (1 - aboard);
      const wRoof = aboard;
      const dripK = canopy * clamp(wet - rain * 0.7) * 0.8;
      const anyAir = R * a > 0.002 || dripK > 0.01;
      rainAir.set(t, anyAir ? 1 : 0, 0.5);
      if (rainAir.on) {
        const k = R * a;
        g.ease(hiss.sea.gain, k * wSea * 0.24, t, 0.6);
        g.ease(hiss.sand.gain, k * wSand * 0.3, t, 0.6);
        g.ease(hiss.leaves.gain, k * wLeaves * 0.13, t, 0.6);
        g.ease(hiss.roof.gain, k * wRoof * 0.25, t, 0.6);
        g.ease(patter.sea.gain, k * wSea * 0.12, t, 0.6);
        g.ease(patter.sand.gain, k * wSand * 0.32, t, 0.6);
        g.ease(patter.leaves.gain, k * wLeaves * 0.22, t, 0.6);
        g.ease(patter.roof.gain, k * wRoof * 0.75, t, 0.6);
        g.ease(plinks.gain, k * wSea * 0.11, t, 0.6);
        g.ease(roar.gain, Math.pow(rain, 2) * a * 0.35, t, 0.8);
        g.ease(drips.gain, dripK + k * canopy * 0.2, t, 1.2);
      }
      rainUnder.set(t, R * u * 0.22 * (1 - smoothstep(0.5, 10, s.depth ?? 0)), 0.3);

      // ---- wind: local speed with gusts, apparent wind in the boat, exposure by place
      const speed = Math.max(0, w.windLocal ?? w.wind ?? 0);
      gustS += ((w.gust ?? 0.5) - gustS) * (1 - Math.exp(-dt / 0.4));
      const boatWind = aboard * Math.max(0, s.boatSpeed ?? 0) * 0.85;
      const apparent = Math.sqrt(speed * speed + boatWind * boatWind);
      const height = smoothstep(15, 140, s.altitude ?? 0);
      const exposure = a * (land ? lerp(0.85, 0.35, woods) * (1 - 0.5 * clamp(s.open ?? 0) * woods) + height * 0.7 : 1);
      const strength = Math.pow(smoothstep(1.2, 22, apparent), 1.25);
      const level = exposure * strength;
      const leafLevel = land * Math.pow(smoothstep(1, 16, speed), 1.4) * (woods * 0.8 + 0.15);
      const palmLevel = land * (1 - woods) * (s.kind === 'cay' || s.kind === 'home' || s.kind === 'jungle' ? 1 : 0.2) * Math.pow(smoothstep(3, 16, speed), 1.3);
      const any = level > 0.003 || leafLevel > 0.003 || palmLevel > 0.003;
      wind.set(t, any ? 1 : 0, 0.5);
      if (wind.on) {
        g.ease(body.gain, level * 0.5 * (0.6 + 0.6 * gustS), t, 0.35);
        g.ease(bodyBP.frequency, 260 + apparent * 30 + gustS * 120, t, 0.4);
        g.ease(rumble.gain, exposure * Math.pow(smoothstep(7, 26, apparent), 1.3) * 0.7 * (0.5 + gustS), t, 0.3);
        const whistleK = a * Math.pow(smoothstep(8, 20, apparent), 1.5) * Math.max(height, aboard * 0.6, land ? 0 : 0.25);
        g.ease(whistle.gain, whistleK * 0.18 * (0.3 + gustS), t, 0.5);
        g.ease(whistleBP.frequency, 800 + apparent * 28 + gustS * 260, t, 0.6);
        if (whistle2) g.ease(whistle2.frequency, 1200 + apparent * 40 + gustS * 300, t, 0.7);
        g.ease(leaves.gain, leafLevel * 0.42 * (0.5 + 0.8 * gustS), t, 0.3);
        g.ease(palms.gain, palmLevel * 0.3 * (0.4 + 0.9 * gustS), t, 0.3);
        g.ease(turbulence.gain, 0.3 + 0.5 * clamp(w.gustiness ?? 0.3), t, 1);
        g.ease(windPan.pan, clamp(w.windPan ?? 0, -1, 1) * 0.35, t, 1);
      }
    },

    /** A thunderclap that has reached you (the weather has already waited for the sound to travel). */
    thunder(t, { distance = 2500, pan = 0, intensity = 0.6 } = {}, under = 0) {
      const d = Math.max(100, distance), near = 1 - smoothstep(500, 2600, d), far = smoothstep(1500, 7000, d);
      const level = clamp(intensity, 0, 1) * (0.45 + 0.55 * (1 - far * 0.7)) * (under > 0.5 ? 0.7 : 1) * (1 + 1.3 * far);
      const dur = Math.min(14, 3.2 + d / 650);
      const k = g.kit();
      const out = k.pan(clamp(pan, -1, 1) * (0.3 + 0.55 * near));
      // what is under 40 Hz is felt more than heard, and on headphones it is only boom
      const hp = k.filter('highpass', 40, 0.7);
      out.connect(hp).connect(mix.air);
      if (mix.space) { const sp = k.gain(0.35 + 0.5 * far); out.connect(sp).connect(mix.space); }
      // the roll: brown noise through a closing low-pass, its level a run of rolling bumps
      const src = k.src(B.brown, 0.75 + r() * 0.3);
      const lp = k.filter('lowpass', lerp(1500, 210, smoothstep(400, 6500, d)), 0.7), env = k.gain(0);
      // the roll's weight is in 60-200 Hz, not below: brown noise is mostly sub until it is thinned there
      const thin = k.filter('highpass', 58, 0.6);
      src.connect(thin).connect(lp).connect(env).connect(out);
      const f0 = lp.frequency.value;
      lp.frequency.setValueAtTime(f0, t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(80, f0 * 0.3), t + dur);
      const N = 256, c = new Float32Array(N);
      const bumps = 3 + Math.round(r() * 4 + far * 3);
      for (let b = 0; b < bumps; b++) {
        const at = b === 0 ? (near > 0.3 ? 0.02 : 0.1 + r() * 0.5) : Math.pow(r(), 0.8) * 0.72 * dur;
        const amp = b === 0 ? 1 : 0.3 + 0.6 * r();
        const rise = 0.05 + 0.4 * far + 0.25 * r(), decay = 0.5 + 1.4 * r() + far * 1.6;
        for (let i = 0; i < N; i++) {
          const x = (i / (N - 1)) * dur - at;
          if (x < 0) continue;
          c[i] += (x < rise ? x / rise : Math.exp(-(x - rise) / decay)) * amp;
        }
      }
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        c[i] = Math.tanh(c[i] * 0.9) * level * 1.1 * (u > 0.85 ? (1 - u) / 0.15 : 1);
      }
      c[0] = 0;
      env.gain.setValueCurveAtTime(c, t, dur);
      src.start(t, r() * 5);
      src.stop(t + dur + 0.05);
      // close by: the crack, a tearing run, and a boom under it
      if (near > 0.12) {
        const cs = k.src(B.white, 1), hp = k.filter('highpass', 600 + 900 * near, 0.6), ce = k.gain(0);
        cs.connect(hp).connect(ce).connect(out);
        const M = 128, cc = new Float32Array(M), len = 0.9;
        for (let i = 1; i < M; i++) {
          const x = (i / (M - 1)) * len;
          const tear = x < 0.5 ? (0.35 + 0.65 * r()) * (r() < 0.35 ? 1 : 0.4) : 0.2;
          cc[i] = (x < 0.004 ? 1 : Math.exp(-x / 0.07) + 0.35 * tear * Math.exp(-x / 0.3)) * near * level * 0.9;
        }
        cc[M - 1] = 0;
        ce.gain.setValueCurveAtTime(cc, t, len);
        cs.start(t, r() * 3); cs.stop(t + len + 0.02);
        const o = k.osc(62, 'sine', t), og = k.gain(0);
        o.frequency.exponentialRampToValueAtTime(42, t + 1.8);
        o.connect(og).connect(out);
        og.gain.setValueAtTime(0, t + 0.03);
        og.gain.linearRampToValueAtTime(near * level * 0.22, t + 0.12);
        og.gain.setTargetAtTime(0, t + 0.3, 0.5);
        o.start(t); o.stop(t + 3.2);
      }
      k.end(src);
      mix.duck(t, 0.35 * clamp(intensity) * (0.5 + 0.5 * near), 2.5 + dur * 0.4);
      return dur;
    },
  };
}
