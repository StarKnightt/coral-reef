// The mix: where every sound goes and the chain at the end that keeps the sum in bounds.
//
//   music voices ─► music.in ─┬───────────────────────────► music muffle ─► duck ─► music level ─┐
//                 music.wet ──┴► hall send ─► hall (long convolver) ─┘                            │
//                 music.echo ─► ping-pong delay ─► muffle (and a little into the hall)            │
//   in the air ───► air.in ─► air muffle (closes under water) ─► air level ─┐                     ├► sum
//   under water ──► under.in ─► under level ───────────────────────────────┼► world ─► fx level ─┘
//   sends ───────► space.in ─► space (short convolver) ─► world             │
//   mountain ────► valley.in ─► slap echo ─► world ──────────────────────────┘
//   sum ─► high-pass 28 Hz ─► low-pass 17 kHz ─► glue compressor ─► limiter ─► trim ─► soft clip ─► mute ─► out
//
// Levels are user settings 0..1 (felt as v²). Tier 0 drops the space reverb, the echo and the valley.
import { impulseSteps, job, fork, db, clamp } from './dsp.js';

const curveOf = (k) => {
  // flat to 0.72, then a smooth knee into 0.97: catches what the limiter's attack lets through
  const n = 4096, c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
    c[i] = Math.sign(x) * (a < k ? a : k + (0.97 - k) * Math.tanh((a - k) / (0.97 - k)));
  }
  return c;
};

/**
 * A convolution reverb set up a piece at a time. Its impulse response is made in slices (dsp.impulseSteps),
 * then shared out over `parts` convolvers, each holding one stretch of it behind a delay as long as the
 * stretch's start. Handing a ConvolverNode its buffer costs the main thread about 4.5 ms per second of stereo
 * response (the FFTs are set up there and then), so a 3.6 s hall in one piece stalls a desktop frame by 17 ms
 * and a phone's by several times that; in pieces it is a few ms a frame. Returns { input, output, task }.
 */
function reverb(g, rr, opts, parts) {
  const ctx = g.ctx, sr = ctx.sampleRate;
  const input = g.gain(1), output = g.gain(1);
  const n = Math.round(opts.seconds * sr), L = Math.ceil(n / parts);
  const convs = [];
  for (let k = 0; k < parts; k++) {
    const c = g.own(ctx.createConvolver());
    c.normalize = false;
    if (k) {
      const d = g.own(ctx.createDelay(opts.seconds + 0.1));
      d.delayTime.value = (k * L) / sr;
      input.connect(d).connect(c);
    } else input.connect(c);
    c.connect(output);
    convs.push(c);
  }
  const task = job(function* () {
    const ir = yield* impulseSteps(ctx, rr, opts);
    const ch = [ir.getChannelData(0), ir.getChannelData(1)];
    // the scale a normalising convolver applies to its whole response (Web Audio spec), applied once here
    let power = 0;
    for (const d of ch) for (let i = 0; i < d.length; i++) power += d[i] * d[i];
    power = Math.max(Math.sqrt(power / (2 * ir.length)), 0.000125);
    const scale = (0.00125 / power) * (44100 / sr);
    for (let k = 0; k < parts; k++) {
      yield;
      const len = Math.min(L, ir.length - k * L);
      const seg = ctx.createBuffer(2, len, sr);
      for (let c = 0; c < 2; c++) {
        const from = ch[c].subarray(k * L, k * L + len), to = seg.getChannelData(c);
        for (let i = 0; i < len; i++) to[i] = from[i] * scale;
      }
      yield;
      convs[k].buffer = seg;
    }
  }, null, opts.name);
  return { input, output, task };
}

/** The make-up gain a DynamicsCompressorNode adds by itself (Web Audio spec): (1 / full-range gain)^0.6. */
function makeup(threshold, ratio) {
  const full = threshold + -threshold / ratio;
  return db(-full * 0.6);
}

export function createMixer(g, { tier = 2, r, output }) {
  const ctx = g.ctx;
  const out = g.gain(1, output ?? ctx.destination);
  const clip = g.own(ctx.createWaveShaper());
  clip.curve = curveOf(0.72);
  clip.oversample = tier > 0 ? '2x' : 'none';
  clip.connect(out);
  const trim = g.gain(1, clip);
  const limiter = g.own(ctx.createDynamicsCompressor());
  limiter.threshold.value = -5; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.14;
  limiter.connect(trim);
  trim.gain.value = 1 / makeup(-5, 20);
  const glueTrim = g.gain(1 / makeup(-22, 1.7), limiter);
  const glue = g.own(ctx.createDynamicsCompressor());
  glue.threshold.value = -22; glue.knee.value = 0; glue.ratio.value = 1.7; glue.attack.value = 0.04; glue.release.value = 0.4;
  glue.connect(glueTrim);
  // nothing below 28 Hz (headphones boom, phones cannot play it) and little above 17 kHz (inaudible to most,
  // and full-band crackle and hiss there make the peaks between samples 3 dB higher than the samples)
  const sum0 = g.filter('highpass', 28, 0.6, g.filter('lowpass', 17000, 0.6, glue));
  // blacking out: everything fades (daze below)
  const sum = g.gain(1, sum0);

  // ---- music
  const musicLevel = g.gain(1, sum);
  const duck = g.gain(1, musicLevel);
  // dazed (a blow, blacking out): everything closes down to a dull murmur
  const dazeMusic = g.filter('lowpass', 20000, 0.5, duck);
  const muffle = g.filter('lowpass', 16000, 0.5, dazeMusic);
  const musicIn = g.gain(1, muffle);
  // the reverbs are made just after start, a slice a frame (soundscape's warm-up), not in the gesture
  const tasks = [];
  const rHall = fork(r), rSpace = fork(r);
  const hall = reverb(g, rHall, tier === 2 ? { name: 'hall', seconds: 3.6, low: 3.6, high: 1.7, predelay: 0.03 }
    : tier === 1 ? { name: 'hall', seconds: 2.8, low: 2.9, high: 1.4, predelay: 0.025 } : { name: 'hall', seconds: 2.0, low: 2.1, high: 1.0, predelay: 0.02 }, tier ? 4 : 2);
  tasks.push(hall.task);
  const hallReturn = g.gain(0.62, muffle);
  hall.output.connect(hallReturn);
  const hallIn = g.gain(1, hall.input);
  const hallSend = g.gain(0.4, hallIn);
  musicIn.connect(hallSend);

  let echoIn = hallIn;
  if (tier > 0) {
    // a dotted-quarter-ish ping-pong, darker each time round
    echoIn = g.gain(1);
    const dl = g.own(ctx.createDelay(2)), dr = g.own(ctx.createDelay(2));
    dl.delayTime.value = 0.68; dr.delayTime.value = 0.68;
    const fb = g.gain(0.36), tone = g.filter('lowpass', 2600, 0.5);
    const merge = g.own(ctx.createChannelMerger(2));
    echoIn.connect(dl);
    dl.connect(dr); dr.connect(tone).connect(fb).connect(dl);
    dl.connect(merge, 0, 0); dr.connect(merge, 0, 1);
    const echoOut = g.gain(0.5, muffle);
    merge.connect(echoOut);
    echoOut.connect(hallIn);
  }

  // ---- the world: ambience and effects
  const fxLevel = g.gain(1, sum);
  const dazeWorld = g.filter('lowpass', 20000, 0.5, fxLevel);
  const world = g.gain(1, dazeWorld);
  const airLevel = g.gain(1, world);
  const airMuffle = g.filter('lowpass', 18000, 0.5, airLevel);
  const airIn = g.gain(1, airMuffle);
  const underLevel = g.gain(0, world);
  const underIn = g.gain(1, underLevel);

  let spaceIn = null, valleyIn = null;
  if (tier > 0) {
    const space = reverb(g, rSpace, { name: 'space', seconds: tier === 2 ? 1.8 : 1.4, low: 1.7, high: 0.7, predelay: 0.012, tone: 3800 }, 2);
    tasks.unshift(space.task);
    space.output.connect(g.gain(0.5, world));
    spaceIn = g.gain(1, space.input);
    // a slap back off the valley walls, then a softer second one
    valleyIn = g.gain(0);
    const d1 = g.own(ctx.createDelay(2));
    d1.delayTime.value = 0.42;
    const fb = g.gain(0.32), tone = g.filter('lowpass', 1800, 0.5);
    valleyIn.connect(d1); d1.connect(tone); tone.connect(fb).connect(d1);
    tone.connect(g.gain(0.7, airIn));
  }

  const levels = { music: 0.8, effects: 0.9, master: 1 };
  let muted = false;
  const apply = (t) => {
    musicLevel.gain.setTargetAtTime(levels.music * levels.music * 1.25, t, 0.08);
    fxLevel.gain.setTargetAtTime(levels.effects * levels.effects * 1.23, t, 0.08);
    out.gain.setTargetAtTime(muted ? 0 : levels.master * levels.master, t, 0.08);
  };
  apply(ctx.currentTime);

  let medium = -1;
  return {
    /** Work left to do after start, a piece at a time. */
    tasks,
    music: { in: musicIn, wet: hallIn, echo: echoIn },
    air: airIn,
    under: underIn,
    /** Reverb sends for the world (null on the lowest tier: connect to nothing). */
    space: spaceIn,
    valley: valleyIn,
    taps: { music: musicLevel, world: fxLevel, out },
    /** Above or below the water: 0..1 below, depth in metres. Air sounds close down to a dull thump below. */
    setMedium(t, under, depth = 0) {
      const u = clamp(under);
      if (Math.abs(u - medium) < 0.004 && u !== 0 && u !== 1) return;
      medium = u;
      const deep = clamp(depth / 12);
      g.ease(airMuffle.frequency, u > 0.5 ? 520 - 260 * deep : 18000, t, u > 0.5 ? 0.045 : 0.07, 0.01);
      g.ease(airLevel.gain, u > 0.5 ? 0.42 * (1 - 0.7 * deep) : 1, t, 0.06, 0.01);
      g.ease(underLevel.gain, u, t, u > 0.5 ? 0.05 : 0.09, 0.01);
      g.ease(muffle.frequency, u > 0.5 ? 1900 - 700 * deep : 16000, t, 0.15, 0.01);
    },
    /** Dazed, 0..1: a blow muffles everything; blacking out (`fade`, 0..1) takes it away too (audio/abyss-sound.js). */
    daze(t, amount, fade = 0) {
      const a = clamp(amount);
      const f = 20000 * Math.pow(280 / 20000, a);
      g.ease(dazeWorld.frequency, f, t, a > 0.3 ? 0.05 : 0.6, 0.01);
      g.ease(dazeMusic.frequency, f, t, a > 0.3 ? 0.05 : 0.6, 0.01);
      g.ease(sum.gain, 1 - 0.85 * clamp(fade), t, fade > 0.1 ? 0.25 : 0.8, 0.01);
    },
    /** Momentarily lower the music (thunder, a big splash): amount 0..1 for about `seconds`. */
    duck(t, amount, seconds = 2) {
      duck.gain.cancelScheduledValues(t);
      duck.gain.setTargetAtTime(1 - amount, t, 0.08);
      duck.gain.setTargetAtTime(1, t + seconds * 0.35, seconds * 0.4);
    },
    setValley(t, v) { if (valleyIn) g.ease(valleyIn.gain, v, t, 0.6); },
    get levels() { return { ...levels }; },
    setLevel(name, v, t = ctx.currentTime) {
      if (!(name in levels)) throw new Error(`no level '${name}' (music, effects, master)`);
      levels[name] = clamp(Number(v) || 0);
      apply(t);
    },
    setMuted(m, t = ctx.currentTime) { muted = !!m; apply(t); },
    get muted() { return muted; },
  };
}
