// Sound material made once in plain JavaScript: noise beds that loop without a seam, textures of scattered
// events (rain drops, snapping shrimp), reverb impulse responses, oscillator tables, and banks of short
// one-shots (footsteps, splashes, bubbles) rendered a few variants at a time. Nothing here touches the audio
// graph except to wrap finished samples in AudioBuffers, so it all costs once and never per frame.

import { rng } from '../core/noise.js';

export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
/** A random stream of its own, seeded from r now: work done later, in any order, still comes out the same. */
export const fork = (r) => rng((r() * 4294967296) >>> 0);

/**
 * Work done a slice at a time: make() returns a generator that yields between slices and returns the
 * result. step() does one slice and says whether more is left; result() finishes it now; then(result) runs
 * once at the end. Big material (reverbs, rain) is made this way across frames after the sound starts.
 */
export function job(make, then = null, name = '') {
  let it = null, res, done = false;
  const step = () => {
    if (done) return false;
    it ??= make();
    const x = it.next();
    if (x.done) { done = true; res = x.value; then?.(res); }
    return !done;
  };
  return { name, step, result() { while (step()); return res; }, get done() { return done; } };
}
const SLICE = 24000;
export const db = (d) => Math.pow(10, d / 20);
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// ------------------------------------------------------------------------------------------- filters
/** RBJ cookbook coefficients, normalised: [b0, b1, b2, a1, a2]. */
export function coefs(type, f, q, sr, gainDb = 0) {
  const w = (2 * Math.PI * clamp(f, 5, sr * 0.49)) / sr, cw = Math.cos(w), sw = Math.sin(w);
  const al = sw / (2 * q), A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'bandpass') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; } // peaking
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** In-place biquad over a[from..to). */
export function biquad(a, type, f, q, sr, from = 0, to = a.length, gainDb = 0) {
  const [b0, b1, b2, a1, a2] = coefs(type, f, q, sr, gainDb);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = from; i < to; i++) {
    const x = a[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; a[i] = y;
  }
  return a;
}

/** In-place biquad whose cutoff follows f(t 0..1) across the span, coefficients refreshed every 16 samples. */
export function sweep(a, type, f, q, sr, from = 0, to = a.length) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, c = null;
  const n = Math.max(1, to - from);
  for (let i = from; i < to; i++) {
    if (((i - from) & 15) === 0) c = coefs(type, f((i - from) / n), q, sr);
    const x = a[i], y = c[0] * x + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; a[i] = y;
  }
  return a;
}

/** One-pole high-pass in place: takes DC and sub-sonic drift out of integrated noise. */
function dcBlock(a, f, sr) {
  const k = Math.exp((-2 * Math.PI * f) / sr);
  let x1 = 0, y1 = 0;
  for (let i = 0; i < a.length; i++) { const y = a[i] - x1 + k * y1; x1 = a[i]; y1 = y; a[i] = y; }
  return a;
}

const rms = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, a.length)); };
const scaleTo = (a, target) => { const k = target / (rms(a) || 1); for (let i = 0; i < a.length; i++) a[i] *= k; return a; };

/** Wraps finished channel data in an AudioBuffer. */
export function toBuffer(ctx, channels) {
  const b = ctx.createBuffer(channels.length, channels[0].length, ctx.sampleRate);
  channels.forEach((d, c) => b.copyToChannel(d, c));
  return b;
}

/**
 * `n + fade` samples in, `n` out: the last `fade` samples are crossfaded (equal power) over the first, so the
 * buffer loops end to start without a seam.
 */
function seamless(x, n, fade) {
  const y = x.subarray(0, n);
  for (let i = 0; i < fade; i++) {
    const k = (i / fade) * Math.PI * 0.5;
    y[i] = x[i] * Math.sin(k) + x[n + i] * Math.cos(k);
  }
  return y;
}

// --------------------------------------------------------------------------------------------- noise
/**
 * A stereo loop of noise, RMS 0.25. colour: white | pink | brown. One channel is made; the other is the same
 * loop started half way round, which is as uncorrelated as a second draw (noise does not resemble itself
 * seconds apart) at half the cost, and it is made while the sound starts.
 */
export function noise(ctx, seconds, colour, r) {
  const sr = ctx.sampleRate, n = Math.round(seconds * sr), fade = Math.round(sr * 0.2);
  const x = new Float32Array(n + fade);
  let b0 = 0, b1 = 0, b2 = 0, last = 0;
  if (colour === 'pink') {
    for (let i = 0; i < x.length; i++) {
      const w = r() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      x[i] = b0 + b1 + b2 + w * 0.1848;
    }
  } else if (colour === 'brown') {
    for (let i = 0; i < x.length; i++) { last = (last + 0.02 * (r() * 2 - 1)) / 1.02; x[i] = last; }
    dcBlock(x, 18, sr);
  } else for (let i = 0; i < x.length; i++) x[i] = r() * 2 - 1;
  const L = scaleTo(seamless(x, n, fade), 0.25), R = new Float32Array(n), h = n >> 1;
  R.set(L.subarray(h)); R.set(L.subarray(0, h), n - h);
  return toBuffer(ctx, [L, R]);
}

/**
 * A stereo loop of scattered events: `rate` a second, each drawn by grain(out, at, r, sr) into one channel at
 * a time (with a little of it in the other, for width). Events near the end wrap round to the start.
 */
export const scatter = (...a) => job(() => scatterSteps(...a)).result();
export function* scatterSteps(ctx, seconds, rate, grain, r, { spread = 0.35, level = 0.25, peak = 0 } = {}) {
  const sr = ctx.sampleRate, n = Math.round(seconds * sr);
  const pad = Math.round(sr * 0.5);
  const L = new Float32Array(n + pad), R = new Float32Array(n + pad);
  const tmp = new Float32Array(pad);
  const count = Math.round(seconds * rate);
  let used = pad, work = 0;
  for (let k = 0; k < count; k++) {
    if (work > SLICE * 4) { work = 0; yield; }
    const at = Math.floor(r() * n);
    tmp.fill(0, 0, used);
    const len = Math.min(pad, grain(tmp, r, sr));
    used = len; work += len;
    const p = r() * 2 - 1, gl = Math.sqrt(0.5 * (1 - p * (1 - spread))), gr = Math.sqrt(0.5 * (1 + p * (1 - spread)));
    for (let i = 0; i < len; i++) { L[at + i] += tmp[i] * gl; R[at + i] += tmp[i] * gr; }
  }
  // fold the overhang back onto the start
  for (let i = 0; i < pad; i++) { L[i] += L[n + i]; R[i] += R[n + i]; }
  const l = L.subarray(0, n), rr = R.subarray(0, n);
  let k = level / (Math.sqrt((rms(l) ** 2 + rms(rr) ** 2) / 2) || 1);
  // sparse events are levelled by their loudest sample: by rms, the fewer there are the louder each one comes
  // out, and a thin scatter of clicks turned into bangs many times over full scale
  if (peak > 0) {
    let top = 0;
    for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(l[i]), Math.abs(rr[i]));
    k = peak / (top || 1);
  }
  for (let i = 0; i < n; i++) { l[i] *= k; rr[i] *= k; }
  return toBuffer(ctx, [l, rr]);
}

// ------------------------------------------------------------------------------------------- reverb
/**
 * A stereo impulse response: sparse early reflections, then a diffuse tail that builds up and dies away
 * faster at the top than at the bottom (rt60 low / high), with the channels decorrelated for width.
 */
export const impulse = (...a) => job(() => impulseSteps(...a)).result();
export function* impulseSteps(ctx, r, { seconds = 3, low = 2.8, high = 1.2, predelay = 0.018, early = 10, build = 0.03, tone = 4500 } = {}) {
  const sr = ctx.sampleRate, n = Math.round(seconds * sr), pre = Math.round(predelay * sr);
  const kLow = Math.exp((-2 * Math.PI * 650) / sr);
  // the decays (60 dB in `low` s under 650 Hz, in `high` s above) and the build-up, as per-sample factors
  const dl = Math.exp(-6.91 / (low * sr)), dh = Math.exp(-6.91 / (high * sr)), db = Math.exp(-1 / (build * sr));
  const out = [];
  for (let c = 0; c < 2; c++) {
    const d = new Float32Array(n);
    let lp = 0, el = 2.2, eh = 1, rest = 1;
    for (let i = pre; i < n;) {
      for (const end = Math.min(n, i + SLICE * 2); i < end; i++) {
        const w = r() * 2 - 1;
        lp = lp * kLow + w * (1 - kLow);
        d[i] = (lp * el + (w - lp) * eh) * (1 - rest);
        el *= dl; eh *= dh; rest *= db;
      }
      yield;
    }
    biquad(d, 'lowpass', tone, 0.6, sr);
    yield;
    for (let k = 0; k < early; k++) {
      const at = pre + Math.round((0.004 + Math.pow(r(), 1.4) * 0.075) * sr);
      if (at < n) d[at] += (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.5) * Math.exp(-k * 0.18) * 0.6;
    }
    const tail = Math.round(sr * 0.08);
    for (let i = 0; i < tail; i++) d[n - 1 - i] *= i / tail;
    out.push(d);
  }
  return toBuffer(ctx, out);
}

// -------------------------------------------------------------------------------- oscillator tables
/** Harmonic recipes for OscillatorNode.setPeriodicWave, made once per context. */
export function waves(ctx) {
  const make = (amp, phaseCos = false) => {
    const n = amp.length;
    const re = new Float32Array(n), im = new Float32Array(n);
    for (let i = 1; i < n; i++) (phaseCos ? re : im)[i] = amp[i];
    return ctx.createPeriodicWave(re, im);
  };
  const H = (count, f) => Array.from({ length: count + 1 }, (_, i) => (i === 0 ? 0 : f(i)));
  return {
    // a warm, hollow saw: soft top, even harmonics held back
    warm: make(H(28, (k) => (1 / Math.pow(k, 1.25)) * (k % 2 ? 1 : 0.62) * Math.exp(-k / 22))),
    // breathy and round, between a sine and a flute
    soft: make([0, 1, 0.2, 0.08, 0.035, 0.012, 0.005]),
    // a reed or a muted horn: odd harmonics
    reed: make(H(18, (k) => (k % 2 ? 1 / k : 0.18 / k) * Math.exp(-k / 12))),
    // a narrow pulse in cosine phase: each cycle is one sharp firing (the boat's engine)
    pulse: make(H(140, (k) => Math.exp(-k / 46) * (1 - 0.35 * (k % 3 === 0))), true),
  };
}

// --------------------------------------------------------------------------------------- one-shots
/** Renders `count` mono variants of `seconds` each through draw(out, r, sr, i); RMS-normalised to `level` peak 0.9. */
export const bank = (...a) => job(() => bankSteps(...a)).result();
export function* bankSteps(ctx, count, seconds, draw, r) {
  const sr = ctx.sampleRate;
  const list = [];
  for (let i = 0; i < count; i++) {
    if (i) yield;
    const d = new Float32Array(Math.round(seconds * sr));
    draw(d, r, sr, i);
    let peak = 0;
    for (let k = 0; k < d.length; k++) peak = Math.max(peak, Math.abs(d[k]));
    const g = peak > 0 ? 0.9 / peak : 0;
    for (let k = 0; k < d.length; k++) d[k] *= g;
    // a few samples of fade at the end, so a cut-off tail never clicks
    const f = Math.min(64, d.length);
    for (let k = 0; k < f; k++) d[d.length - 1 - k] *= k / f;
    list.push(toBuffer(ctx, [d]));
  }
  return list;
}

/** Adds a burst of filtered noise into d: attack/decay in seconds, at sample `at`. */
export function burst(d, r, sr, at, { attack = 0.003, decay = 0.05, level = 1, type = 'bandpass', f = 1500, q = 0.8, to = null }) {
  const n = Math.min(d.length - at, Math.round((attack + decay * 5) * sr));
  if (n <= 0) return;
  const tmp = new Float32Array(n);
  for (let i = 0; i < n; i++) tmp[i] = r() * 2 - 1;
  if (to === null) biquad(tmp, type, f, q, sr);
  else sweep(tmp, type, (u) => f * Math.pow(to / f, u), q, sr);
  const a = Math.max(1, attack * sr);
  for (let i = 0; i < n; i++) {
    const e = i < a ? i / a : Math.exp(-(i - a) / (decay * sr));
    d[at + i] += tmp[i] * e * level;
  }
}

/** Adds a damped sine (a bubble, a plank, a drop) with a pitch glide by `rise` over its life. */
export function ping(d, sr, at, { f = 800, decay = 0.03, level = 1, rise = 1, attack = 0.0015, phase = 0 }) {
  const n = Math.min(d.length - at, Math.round(decay * 6 * sr));
  // a rotating phasor, its step refreshed every 32 samples as the pitch glides; the decay multiplies
  let c = Math.cos(phase), s = Math.sin(phase), cw = 1, sw = 0, e = level;
  const k = Math.exp(-1 / (decay * sr)), a = Math.max(1, attack * sr);
  for (let i = 0; i < n; i++) {
    if ((i & 31) === 0) { const w = (2 * Math.PI * f * Math.pow(rise, i / n)) / sr; cw = Math.cos(w); sw = Math.sin(w); }
    const nc = c * cw - s * sw;
    s = c * sw + s * cw; c = nc;
    d[at + i] += s * e * (i < a ? i / a : 1);
    e *= k;
  }
}
