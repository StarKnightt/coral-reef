// The things you do: footsteps by ground and wetness, wading, landing, splashes, bubbles, strokes, the
// parrotfish's crunch, and the odd tern or bird call fired by the game. Short sounds that need many grains
// (sand giving way, dry leaves crackling, a cluster of bubbles) are rendered a few variants at a time into
// buffers the first time they are needed and then played as one source each, a little faster or slower
// every time; the rest are a few nodes.
import { clamp, bankSteps, job, fork, burst, ping } from './dsp.js';

const GROUNDS = {
  sand(d, r, sr) {
    burst(d, r, sr, 0, { attack: 0.004, decay: 0.03, level: 1, type: 'lowpass', f: 170, q: 0.7 });
    burst(d, r, sr, Math.round(sr * 0.008), { attack: 0.018, decay: 0.045, level: 0.22, type: 'bandpass', f: 800 + r() * 500, q: 0.6 });
    const n = 36 + Math.floor(r() * 30);
    for (let k = 0; k < n; k++) {
      const at = Math.round(sr * (0.004 + 0.13 * Math.pow(r(), 1.5)));
      burst(d, r, sr, at, { attack: 0.0004, decay: 0.0015 + r() * 0.004, level: 0.05 + 0.1 * r(), type: 'bandpass', f: 1300 + r() * 3000, q: 1.3 });
    }
  },
  sandWet(d, r, sr) {
    burst(d, r, sr, 0, { attack: 0.004, decay: 0.045, level: 1.2, type: 'lowpass', f: 140, q: 0.8 });
    burst(d, r, sr, Math.round(sr * 0.01), { attack: 0.01, decay: 0.06, level: 0.35, type: 'bandpass', f: 950, to: 360, q: 2.2 });
    for (let k = 0; k < 10; k++) burst(d, r, sr, Math.round(sr * (0.01 + 0.08 * r())), { attack: 0.0005, decay: 0.003, level: 0.05, type: 'bandpass', f: 700 + r() * 1100, q: 1.2 });
  },
  leaves(d, r, sr) {
    burst(d, r, sr, 0, { attack: 0.003, decay: 0.03, level: 1, type: 'lowpass', f: 190, q: 0.7 });
    burst(d, r, sr, Math.round(sr * 0.012), { attack: 0.01, decay: 0.04, level: 0.18, type: 'highpass', f: 2400, q: 0.6 });
    const n = 24 + Math.floor(r() * 26);
    for (let k = 0; k < n; k++) {
      const toe = r() < 0.45;
      const at = Math.round(sr * ((toe ? 0.085 : 0.003) + 0.06 * Math.pow(r(), 1.3)));
      burst(d, r, sr, at, { attack: 0.0003, decay: 0.0008 + r() * 0.0025, level: 0.08 + 0.2 * Math.pow(r(), 2), type: 'bandpass', f: 1800 + r() * 4800, q: 1.6 });
    }
  },
  leavesWet(d, r, sr) {
    burst(d, r, sr, 0, { attack: 0.004, decay: 0.04, level: 1.1, type: 'lowpass', f: 160, q: 0.7 });
    burst(d, r, sr, Math.round(sr * 0.01), { attack: 0.012, decay: 0.05, level: 0.28, type: 'bandpass', f: 760, to: 420, q: 1.6 });
    for (let k = 0; k < 7; k++) burst(d, r, sr, Math.round(sr * (0.01 + 0.12 * r())), { attack: 0.0005, decay: 0.002, level: 0.06, type: 'bandpass', f: 1100 + r() * 1400, q: 1.4 });
  },
  rock(d, r, sr) {
    burst(d, r, sr, 0, { attack: 0.0004, decay: 0.0035, level: 0.7, type: 'bandpass', f: 2600 + r() * 1400, q: 2.2 });
    burst(d, r, sr, 0, { attack: 0.002, decay: 0.022, level: 0.9, type: 'lowpass', f: 260, q: 0.8 });
    for (let k = 0; k < 8; k++) burst(d, r, sr, Math.round(sr * (0.01 + 0.06 * r())), { attack: 0.0003, decay: 0.001, level: 0.08, type: 'highpass', f: 3200, q: 0.8 });
    burst(d, r, sr, Math.round(sr * 0.035), { attack: 0.015, decay: 0.03, level: 0.1, type: 'bandpass', f: 1700, q: 0.8 });
  },
  wood(d, r, sr) {
    const f = 150 + r() * 80;
    burst(d, r, sr, 0, { attack: 0.002, decay: 0.02, level: 0.8, type: 'lowpass', f: 240, q: 0.7 });
    ping(d, sr, 0, { f, decay: 0.05 + r() * 0.03, level: 0.55 });
    ping(d, sr, 0, { f: f * 2.76, decay: 0.018, level: 0.2 });
    burst(d, r, sr, 0, { attack: 0.0004, decay: 0.003, level: 0.3, type: 'bandpass', f: 2000, q: 1.5 });
  },
  water(d, r, sr) {
    burst(d, r, sr, 0, { attack: 0.01, decay: 0.07, level: 0.7, type: 'bandpass', f: 1800, to: 650, q: 0.6 });
    burst(d, r, sr, 0, { attack: 0.006, decay: 0.07, level: 0.55, type: 'lowpass', f: 320, q: 0.7 });
    for (let k = 0; k < 6; k++) ping(d, sr, Math.round(sr * (0.05 + 0.2 * r())), { f: 900 + 1900 * r(), decay: 0.006 + 0.014 * r(), level: 0.1 + 0.2 * r(), rise: 1.3 });
  },
  waterDeep(d, r, sr) {
    burst(d, r, sr, 0, { attack: 0.05, decay: 0.12, level: 0.7, type: 'bandpass', f: 600, to: 1300, q: 0.7 });
    burst(d, r, sr, Math.round(sr * 0.06), { attack: 0.03, decay: 0.12, level: 0.5, type: 'bandpass', f: 1300, to: 480, q: 0.7 });
    burst(d, r, sr, 0, { attack: 0.03, decay: 0.1, level: 0.6, type: 'lowpass', f: 260, q: 0.7 });
    for (let k = 0; k < 3; k++) ping(d, sr, Math.round(sr * (0.15 + 0.2 * r())), { f: 700 + 1200 * r(), decay: 0.01, level: 0.12, rise: 1.25 });
  },
};
const LEVEL = { sand: 0.2, sandWet: 0.22, leaves: 0.2, leavesWet: 0.2, rock: 0.21, wood: 0.24, water: 0.2, waterDeep: 0.22 };

const BUBBLES = {
  small: [8, 0.25], breath: [26, 0.9], dive: [60, 1.3],
};

export function createFoley(g, mix, B, W, { r, tier = 2 }) {
  const ctx = g.ctx;
  const variants = tier === 0 ? 4 : 6;
  // each bank made by a job of its own (a variant a slice, its own random stream): in the warm-up after
  // start, or finished on the spot if it is wanted first
  const NAMES = ['small', 'breath', 'sand', 'leaves', 'water', 'sandWet', 'waterDeep', 'leavesWet', 'wood', 'rock', 'dive'];
  const jobs = Object.fromEntries(NAMES.map((name) => {
    const rr = fork(r);
    return [name, job(() => GROUNDS[name]
      ? bankSteps(ctx, variants, 0.32, GROUNDS[name], rr)
      : bankSteps(ctx, 4, BUBBLES[name][1] + 0.3, (d, q, sr) => {
        const [n, span] = BUBBLES[name];
        for (let i = 0; i < n; i++) {
          ping(d, sr, Math.round(sr * Math.pow(q(), 1.3) * span), { f: 260 + Math.pow(q(), 2) * 1100, decay: 0.008 + q() * 0.025, level: 0.3 + q() * 0.7, rise: 1.3 + q() * 0.5 });
        }
      }, rr), null, name)];
  }));
  const get = (name) => jobs[name].result();

  /** One buffer from a bank: a little faster or slower each time, panned, with sends. */
  function play(t, name, level, { pan = 0, to = mix.air, space = 0.08, valley = 0, rate = 1 } = {}) {
    const list = get(name);
    const k = g.kit();
    const s = k.src(list[Math.floor(r() * list.length)], rate * (0.92 + r() * 0.16));
    const amp = k.gain(level), p = k.pan(pan);
    s.connect(amp).connect(p).connect(to);
    if (space > 0 && mix.space) { const sg = k.gain(space); p.connect(sg).connect(mix.space); }
    if (valley > 0 && mix.valley) { const vg = k.gain(valley); p.connect(vg).connect(mix.valley); }
    s.start(t);
    k.end(s);
  }

  /** Filtered noise with a sweep and an envelope: for splashes and the rush of water. */
  function rush(t, { buffer = B.white, type = 'bandpass', from = 1000, to = from, q = 0.8, level = 0.3, attack = 0.005, length = 0.3, dest = mix.air, pan = 0 }) {
    const k = g.kit();
    const s = k.src(buffer), f = k.filter(type, from, q), amp = k.gain(0), p = k.pan(pan);
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + length);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(level, t + attack);
    amp.gain.exponentialRampToValueAtTime(level * 0.001, t + length);
    s.connect(f).connect(amp).connect(p).connect(dest);
    s.start(t, r() * Math.max(0.1, buffer.duration - length - 0.1));
    s.stop(t + length + 0.05);
    k.end(s);
  }

  let foot = 1;
  let valley = 0;
  const events = {
    /**
     * A footfall. ground: sand | leaves | rock | wood | water (or a bank name); o.wet 0..1 picks the soaked
     * variant, o.depth (m of water) wading.
     */
    step(t, ground = 'sand', hard = 0.6, o = {}) {
      let name = ground;
      if (ground === 'water') name = (o.depth ?? 0) > 0.35 ? 'waterDeep' : 'water';
      else if ((ground === 'sand' || ground === 'leaves') && r() < clamp(((o.wet ?? 0) - 0.25) / 0.5)) name = `${ground}Wet`;
      if (!GROUNDS[name]) name = 'sand';
      foot = -foot;
      play(t, name, LEVEL[name] * hard, { pan: foot * 0.1 + (r() - 0.5) * 0.05, valley: valley * 0.5, space: 0.06 });
    },
    landed(t, ground = 'sand', strength = 1, o = {}) {
      events.step(t, ground, Math.min(1.4, strength * 1.1), o);
      events.step(t + 0.07, ground, Math.min(1.2, strength * 0.8), o);
    },
    bird(t, pan = 0) {
      const k = g.kit();
      const base = 1900 + r() * 1700, level = 0.018 + r() * 0.02;
      const o = k.osc(base, 'sine', t), amp = k.gain(0), p = k.pan(pan);
      o.connect(amp).connect(p).connect(mix.air);
      let at = t;
      for (let i = 0; i < 3 + Math.floor(r() * 3); i++) {
        o.frequency.setValueAtTime(base * (1 + (i % 2) * 0.18), at);
        o.frequency.exponentialRampToValueAtTime(base * (1 + (i % 2) * 0.18) * 1.25, at + 0.07);
        amp.gain.setValueAtTime(0, at); amp.gain.linearRampToValueAtTime(level, at + 0.01); amp.gain.linearRampToValueAtTime(0, at + 0.07);
        at += 0.13;
      }
      o.start(t); o.stop(at + 0.05);
      k.end(o);
    },
    tern(t, pan = 0) {
      const k = g.kit();
      const o = k.osc(2500, W.reed, t), bp = k.filter('bandpass', 2600, 2.5), amp = k.gain(0), p = k.pan(pan);
      o.connect(bp).connect(amp).connect(p).connect(mix.air);
      let at = t;
      for (let i = 0; i < 2 + (r() < 0.5 ? 1 : 0); i++) {
        o.frequency.setValueAtTime(2500, at); o.frequency.linearRampToValueAtTime(2050, at + 0.13);
        amp.gain.setValueAtTime(0, at); amp.gain.linearRampToValueAtTime(0.03, at + 0.02); amp.gain.linearRampToValueAtTime(0, at + 0.14);
        at += 0.19;
      }
      o.start(t); o.stop(at + 0.05);
      k.end(o);
    },
    breach(t, strength = 1) {
      rush(t, { from: 500, to: 3200, q: 0.5, level: 0.42 * strength, attack: 0.03, length: 0.75 });
      rush(t + 0.03, { type: 'highpass', from: 2500, to: 5200, level: 0.16 * strength, attack: 0.05, length: 1.1 });
      rush(t, { buffer: B.brown, type: 'lowpass', from: 600, to: 120, level: 0.45, length: 0.5 });
      play(t + 0.25, 'breath', 0.25 * strength, { rate: 2.2, pan: 0.2 });
      play(t + 0.5, 'small', 0.2, { rate: 2.5, pan: -0.3 });
    },
    surface(t) {
      rush(t, { from: 700, to: 2100, level: 0.16, attack: 0.04, length: 0.5 });
      play(t, 'small', 0.2, { to: mix.under });
    },
    splashdown(t, strength = 1) {
      rush(t, { from: 2600, to: 600, q: 0.5, level: 0.32 * clamp(strength, 0.3, 1), attack: 0.01, length: 0.55 });
      rush(t, { buffer: B.brown, type: 'lowpass', from: 420, to: 90, level: 0.4, length: 0.45 });
    },
    dive(t) {
      rush(t, { buffer: B.brown, type: 'lowpass', from: 900, to: 90, level: 0.6, attack: 0.02, length: 0.9, dest: mix.under });
      rush(t, { type: 'lowpass', from: 3500, to: 250, level: 0.2, attack: 0.02, length: 0.7 });
      play(t + 0.08, 'dive', 0.32, { to: mix.under, space: 0.3 });
    },
    breath(t) {
      play(t, 'breath', 0.3, { to: mix.under, space: 0.25 });
      rush(t, { buffer: B.pink, type: 'lowpass', from: 900, to: 300, level: 0.08, attack: 0.25, length: 1.0, dest: mix.under });
    },
    stroke(t, strength = 1) {
      rush(t, { buffer: B.pink, type: 'bandpass', from: 260, to: 620, q: 0.7, level: 0.07 * strength, attack: 0.22, length: 0.62, pan: r() * 0.4 - 0.2, dest: mix.under });
    },
    // a parrotfish scraping coral: a dull, short scrape heard through water. (It was four hard clicks of bright
    // noise at ten times the level of everything else under water, on every bite: a loud crackle.)
    crunch(t, strength = 1, pan = 0) {
      const k = g.kit();
      const s = k.src(B.pink), f = k.filter('bandpass', 1100, 1.2), lp = k.filter('lowpass', 2600, 0.5), amp = k.gain(0), p = k.pan(pan);
      s.connect(f).connect(lp).connect(amp).connect(p).connect(mix.under);
      for (let i = 0; i < 2; i++) {
        const at = t + i * 0.07 + r() * 0.02;
        f.frequency.setValueAtTime(850 + r() * 700, at);
        amp.gain.setTargetAtTime(0.05 * strength, at, 0.006); amp.gain.setTargetAtTime(0, at + 0.022, 0.02);
      }
      s.start(t, r()); s.stop(t + 0.3);
      k.end(s);
    },
    /** Climbing in or out of the boat: a knock on the planks and a rock of the hull. */
    board(t) {
      play(t, 'wood', 0.3);
      play(t + 0.12, 'wood', 0.2);
      rush(t + 0.05, { buffer: B.brown, type: 'bandpass', from: 220, to: 160, q: 1, level: 0.18, attack: 0.02, length: 0.4 });
    },
  };
  return {
    events,
    tasks: NAMES.map((name) => jobs[name]),
    /** Echo off the valley walls for footsteps up a mountain (0..1). */
    setValley(v) { valley = v; },
  };
}
