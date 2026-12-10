// The deep, as sound: what grows as the reef's chatter falls away below forty metres or so.
//   pressure   a low hum you feel more than hear, deeper and closer the further down
//   groans     the sea floor and the water itself: long low groans and creaks from nowhere in particular
//   calls      something like a whale, far off, and not quite like one
//   far        knocks and pings from a long way off that you cannot place
//   breathing  your own regulator, louder in the quiet: the hiss of the inhale and the bubbling exhale,
//              in time with your own bubbles (the swimmer's 'breath')
//   the heart  your heartbeat, once there is something to be afraid of, racing when it comes for you
//   unease     a low cluster that swells with the threat (the score's tension layer, on the music bus)
//   it         its call, its clicking, the rush of it going by, the snap of its jaw, the strike, the blow
//              (muffled, a ringing after), the dark, and the gasp when you come to at the surface
// Everything is synthesised; sparse sounds are one-shots on the audio clock (graph.kit), the hum and the
// unease are beds that only run while heard.
import { clamp, smoothstep } from './dsp.js';

export function createAbyssSound(g, mix, B, W, { r, tier = 2 }) {
  const ctx = g.ctx;
  const under = mix.under;
  const toSpace = (node, k, amount) => { if (mix.space && amount > 0) { const s = k.gain(amount); node.connect(s).connect(mix.space); } };
  // a long dark tail for the far sounds (on the music hall when there is no world reverb)
  const hall = mix.space ?? mix.music.wet;

  // ============================================================================ beds
  const hum = g.bed(under, (lv, t) => [
    g.loop(B.brown, humLP, t, r, 0.55), ...g.lfo(0.047, 0.35, humAM.gain, t),
    humOsc(t), ...g.lfo(0.11, 1.6, humOscF, t),
  ], { idle: 4 });
  const humAM = g.gain(0.65, hum.level);
  const humLP = g.filter('lowpass', 70, 0.9, humAM);
  const humTone = g.gain(0.0, hum.level);
  let humOscF = null;
  const humOsc = (t) => { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 37; humOscF = o.frequency; o.connect(humTone); o.start(t); return o; };

  // the unease: three low voices a semitone and a tritone apart, beating, under a slow filter
  const unease = g.bed(mix.music.in, (lv, t) => {
    const out = [];
    for (const [f, det] of [[55, -9], [58.3, 7], [77.8, -4]]) {
      const o = ctx.createOscillator();
      o.setPeriodicWave(W.warm);
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(uneaseLP);
      o.start(t);
      out.push(o);
    }
    out.push(...g.lfo(0.13, 120, uneaseLP.frequency, t), ...g.lfo(0.07, 0.25, uneaseAM.gain, t));
    return out;
  }, { idle: 5 });
  const uneaseAM = g.gain(0.6, unease.level);
  const uneaseLP = g.filter('lowpass', 260, 2.2, uneaseAM);
  const uneaseSend = g.gain(0.9, mix.music.wet);
  unease.level.connect(uneaseSend);

  // ============================================================================ one-shots
  /** A long low groan: noise through a resonance that slides, far off and wide. */
  function groan(t, pan, level) {
    const k = g.kit();
    const d = 2.5 + r() * 3.5;
    const s = k.src(B.brown, 0.7 + r() * 0.3), bp = k.filter('bandpass', 48 + r() * 25, 9 + r() * 8), amp = k.gain(0), p = k.pan(pan);
    s.connect(bp).connect(amp).connect(p).connect(under);
    toSpace(p, k, 0.8);
    bp.frequency.setValueAtTime(bp.frequency.value, t);
    bp.frequency.linearRampToValueAtTime(bp.frequency.value * (0.75 + r() * 0.6), t + d);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(level, t + d * 0.4);
    amp.gain.linearRampToValueAtTime(level * 0.6, t + d * 0.7);
    amp.gain.linearRampToValueAtTime(0, t + d);
    s.start(t, r() * 4); s.stop(t + d + 0.05);
    k.end(s);
  }
  /** Something like a whale: a slow glide with a second voice a little off it. */
  function call(t, pan, level, { low = 1, rough = 0 } = {}) {
    const k = g.kit();
    const f0 = (r.pick([62, 74, 88, 104]) * low) * (0.95 + r() * 0.1);
    const d = 2.2 + r() * 2.6;
    const o1 = k.osc(f0, W.reed, t), o2 = k.osc(f0 * 1.06, W.soft, t);
    const bp = k.filter('bandpass', f0 * 3.2, 1.8), lp = k.filter('lowpass', 900, 0.7), amp = k.gain(0), p = k.pan(pan);
    o1.connect(bp); o2.connect(bp); bp.connect(lp).connect(amp).connect(p).connect(under);
    toSpace(p, k, 1.2);
    for (const o of [o1, o2]) {
      o.frequency.setValueAtTime(o.frequency.value, t);
      o.frequency.exponentialRampToValueAtTime(o.frequency.value * r.pick([0.62, 0.7, 1.35, 1.5]), t + d);
    }
    if (rough > 0) {
      // a growl in it: the level shaken at a low audio rate
      const am = k.osc(19 + r() * 9, 'sine', t), ag = k.gain(level * rough);
      am.connect(ag).connect(amp.gain);
      am.start(t); am.stop(t + d + 0.1);
    }
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(level, t + d * 0.35);
    amp.gain.setValueAtTime(level, t + d * 0.6);
    amp.gain.linearRampToValueAtTime(0, t + d);
    o1.start(t); o2.start(t); o1.stop(t + d + 0.1); o2.stop(t + d + 0.1);
    k.end(o1);
  }
  /** A far knock or ping, inharmonic, as of metal or stone a long way off. */
  function knock(t, pan, level) {
    const k = g.kit();
    const f = 140 + r() * 260;
    const ratios = [1, 2.76, 5.4];
    const p = k.pan(pan), lp = k.filter('lowpass', 1200, 0.6), amp = k.gain(0);
    lp.connect(amp).connect(p).connect(under);
    toSpace(p, k, 1.4);
    let last = null;
    for (const q of ratios) {
      const o = k.osc(f * q, 'sine', t), og = k.gain(level / q);
      o.connect(og).connect(lp);
      o.start(t); o.stop(t + 2.6);
      last = o;
    }
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(1, t + 0.006);
    amp.gain.setTargetAtTime(0, t + 0.01, 0.35);
    k.end(last);
  }
  /** A rattle of dry clicks, speeding up. */
  function clicks(t, pan, level, n = 9) {
    const k = g.kit();
    const s = k.src(B.white, 1), hp = k.filter('bandpass', 2400 + r() * 900, 2.5), amp = k.gain(0), p = k.pan(pan);
    s.connect(hp).connect(amp).connect(p).connect(under);
    toSpace(p, k, 0.5);
    let at = t, gap = 0.16 + r() * 0.08;
    for (let i = 0; i < n; i++) {
      amp.gain.setValueAtTime(0, at);
      amp.gain.linearRampToValueAtTime(level * (0.6 + 0.4 * r()), at + 0.002);
      amp.gain.setTargetAtTime(0, at + 0.003, 0.006);
      at += gap;
      gap *= 0.86;
    }
    s.start(t, r() * 2); s.stop(at + 0.1);
    k.end(s);
  }
  /** Something big moving past in the water: a low rush that falls in pitch as it goes. */
  function rush(t, pan, level, d = 1.6) {
    const k = g.kit();
    const s = k.src(B.pink, 1), bp = k.filter('bandpass', 520, 0.9), amp = k.gain(0), p = k.pan(pan);
    s.connect(bp).connect(amp).connect(p).connect(under);
    bp.frequency.setValueAtTime(700, t);
    bp.frequency.exponentialRampToValueAtTime(140, t + d);
    p.pan.setValueAtTime(clamp(pan, -1, 1), t);
    p.pan.linearRampToValueAtTime(clamp(-pan, -1, 1), t + d);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(level, t + d * 0.4);
    amp.gain.linearRampToValueAtTime(0, t + d);
    s.start(t, r() * 3); s.stop(t + d + 0.05);
    k.end(s);
  }
  /** A thump: a low sine dropping fast (a heartbeat, a blow). */
  function thump(t, f, level, decay = 0.09, dest = under) {
    const k = g.kit();
    const o = k.osc(f, 'sine', t), amp = k.gain(0);
    o.connect(amp).connect(dest);
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.55, t + decay * 3);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(level, t + 0.008);
    amp.gain.setTargetAtTime(0, t + 0.012, decay);
    o.start(t); o.stop(t + decay * 8);
    k.end(o);
  }
  /** Filtered noise with an envelope: the regulator's hiss, a gasp, a snap. */
  function breath(t, { buffer = B.white, type = 'bandpass', f = 2600, to = f, q = 0.9, level = 0.05, attack = 0.2, hold = 0.6, release = 0.4, pan = 0, dest = under }) {
    const k = g.kit();
    const s = k.src(buffer, 1), bp = k.filter(type, f, q), amp = k.gain(0), p = k.pan(pan);
    s.connect(bp).connect(amp).connect(p).connect(dest);
    bp.frequency.setValueAtTime(f, t);
    bp.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + attack + hold + release);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(level, t + attack);
    amp.gain.setValueAtTime(level, t + attack + hold);
    amp.gain.linearRampToValueAtTime(0, t + attack + hold + release);
    s.start(t, r() * 3); s.stop(t + attack + hold + release + 0.05);
    k.end(s);
  }
  /** The bubbling exhale: a stream of low wet blips. */
  function bubbles(t, level, d = 1.6) {
    const k = g.kit();
    const o = k.osc(180, 'sine', t), amp = k.gain(0), lp = k.filter('lowpass', 700, 0.6);
    o.connect(amp).connect(lp).connect(under);
    let at = t;
    while (at < t + d) {
      const f = 130 + r() * 260;
      o.frequency.setValueAtTime(f, at);
      o.frequency.exponentialRampToValueAtTime(f * (1.6 + r() * 0.6), at + 0.03);
      amp.gain.setValueAtTime(0, at);
      amp.gain.linearRampToValueAtTime(level * (0.5 + 0.5 * r()), at + 0.006);
      amp.gain.setTargetAtTime(0, at + 0.01, 0.018);
      at += 0.035 + r() * 0.07;
    }
    o.start(t); o.stop(at + 0.15);
    k.end(o);
  }

  // ============================================================================ state
  let groanAt = 6, callAt = 14, knockAt = 22, heartAt = 0, lastDepth = 0, panic = 0, dazed = 0, faded = 0;
  const S = { depth: 0, under: 0, threat: 0, heart: 0, abyss: 0, hurt: 0, black: 0, creatureDist: 1e4, creaturePan: 0 };
  // the scene at an audio time (soundscape's history), for the sparse sounds
  let SA = null;
  const at = (x) => SA?.(x) ?? S;

  return {
    update(t, s) {
      S.under = clamp(s.under ?? 0); S.depth = s.depth ?? 0; S.threat = clamp(s.threat ?? 0); S.heart = clamp(s.heart ?? 0);
      S.hurt = clamp(s.hurt ?? 0); S.black = clamp(s.black ?? 0); S.creatureDist = s.creatureDist ?? 1e4; S.creaturePan = s.creaturePan ?? 0;
      const deep = smoothstep(35, 200, S.depth) * S.under;
      S.abyss = deep;
      hum.set(t, deep * 0.28 * (1 - S.black * 0.7), 0.6);
      g.ease(humLP.frequency, 70 - 22 * smoothstep(80, 260, S.depth), t, 1.5);
      g.ease(humTone.gain, 0.06 * smoothstep(120, 260, S.depth), t, 1.5);
      unease.set(t, S.under * Math.pow(S.threat, 1.6) * 0.09 * (1 - S.black), 0.8);
      g.ease(uneaseLP.frequency, 220 + 520 * S.threat, t, 0.8);
      panic = S.heart;
      lastDepth = S.depth;
      // a blow muffles everything for a while; the dark takes it further
      const want = Math.max(S.hurt * 0.85, S.black);
      if (Math.abs(want - dazed) > 0.02 || Math.abs(S.black - faded) > 0.02 || (want === 0 && dazed !== 0)) { dazed = want; faded = S.black; mix.daze?.(t, dazed, faded); }
    },
    /** The sparse sounds, up to audio time `until` (reads the scene at each one's own time). */
    schedule(until, sceneAt) {
      SA = sceneAt;
      while (groanAt < until) {
        const s = at(groanAt), d = s.depth ?? 0;
        if ((s.under ?? 0) > 0.5 && d > 55) groan(groanAt, r() * 1.6 - 0.8, 0.12 * smoothstep(55, 160, d));
        groanAt += 9 + r() * 18;
      }
      while (callAt < until) {
        const s = at(callAt), d = s.depth ?? 0;
        if ((s.under ?? 0) > 0.5 && d > 85 && (s.threat ?? 0) < 0.3) call(callAt, r() * 1.4 - 0.7, 0.05 * smoothstep(85, 180, d), { low: 1 });
        callAt += 24 + r() * 40;
      }
      while (knockAt < until) {
        const s = at(knockAt), d = s.depth ?? 0;
        if ((s.under ?? 0) > 0.5 && d > 110) knock(knockAt, r() * 1.8 - 0.9, 0.03 * smoothstep(110, 220, d));
        knockAt += 14 + r() * 30;
      }
      // the heart: only when there is something to fear; lub-dub, quicker as it gets worse
      if (heartAt < ctx.currentTime) heartAt = ctx.currentTime + 0.05;
      while (heartAt < until) {
        const s = at(heartAt), h = clamp(s.heart ?? 0);
        const bpm = 62 + 95 * h;
        if (h > 0.12 && (s.under ?? 1) > 0.5) {
          const lv = 0.17 * smoothstep(0.12, 0.6, h) * (1 - 0.6 * clamp(s.black ?? 0));
          thump(heartAt, 64, lv, 0.06);
          thump(heartAt + 0.2 * (90 / bpm), 56, lv * 0.7, 0.07);
        }
        heartAt += 60 / bpm;
      }
    },
    events: {
      /** The torch switching. */
      torch(t, on = true) {
        thump(t, on ? 2400 : 1900, 0.04, 0.004, under);
        breath(t + 0.004, { f: 3400, q: 3, level: 0.02, attack: 0.002, hold: 0.004, release: 0.02 });
      },
      /** Your own breath under water, louder the deeper and faster when afraid (the exhale; the inhale follows). */
      regulator(t, depth = 0, fear = 0) {
        const lv = smoothstep(8, 60, depth) * (1 + fear * 0.6);
        if (lv <= 0.01) return;
        bubbles(t, 0.055 * lv, 1.2 + (1 - fear) * 0.8);
        breath(t, { buffer: B.pink, type: 'lowpass', f: 700, to: 300, level: 0.035 * lv, attack: 0.15, hold: 0.7, release: 0.5 });
        // the inhale: the demand valve's click and the hiss through it
        const inAt = t + 2.2 - fear * 0.9;
        thump(inAt, 1800, 0.018 * lv, 0.003);
        breath(inAt + 0.01, { f: 3200, to: 2500, q: 1.4, level: 0.03 * lv * (1 + fear), attack: 0.12, hold: 0.55 - fear * 0.2, release: 0.25 });
      },
      /** It, far off: a call like nothing that should be there. */
      abyssCall(t, { dist = 50, pan = 0 } = {}) {
        const near = 1 - smoothstep(20, 90, dist);
        call(t, pan * 0.8, 0.1 + 0.12 * near, { low: 0.7, rough: 0.5 });
      },
      abyssClick(t, { dist = 20, pan = 0 } = {}) { clicks(t, pan, 0.09 * (1 - smoothstep(10, 50, dist)) + 0.015, 7 + r.int(0, 6)); },
      /** It goes by close. */
      abyssNear(t, { pan = 0 } = {}) { rush(t, pan || (r() < 0.5 ? -0.7 : 0.7), 0.26, 1.8); },
      /** Its jaw, shutting on nothing. */
      abyssSnap(t, { pan = 0 } = {}) {
        breath(t, { f: 900, q: 0.8, level: 0.2, attack: 0.003, hold: 0.01, release: 0.08, pan: pan * 0.6 });
        thump(t, 85, 0.25, 0.06);
        rush(t + 0.05, -pan, 0.12, 1.2);
      },
      /** It goes round behind you: a low swell and the clicking, from where it is. */
      abyssWindup(t, { pan = 0 } = {}) {
        clicks(t, pan, 0.08, 12);
        breath(t, { buffer: B.brown, type: 'lowpass', f: 110, to: 200, q: 2, level: 0.16, attack: 2.2, hold: 0.4, release: 0.4, pan: pan * 0.8 });
      },
      /** It comes. */
      abyssStrike(t, { pan = 0 } = {}) {
        breath(t, { buffer: B.brown, type: 'lowpass', f: 120, to: 420, q: 1.6, level: 0.3, attack: 0.9, hold: 0.1, release: 0.3, pan: pan * 0.8 });
        call(t + 0.4, pan * 0.6, 0.12, { low: 0.55, rough: 1 });
      },
      /** The blow: a dull impact, a crunch, and a ringing in the ears. */
      abyssHit(t) {
        // felt in the body before it is heard: past the muffling the blow itself brings on (taps.world)
        const body = mix.taps.world;
        thump(t, 80, 0.7, 0.14, body);
        // the crunch, and the water knocked out of the way
        breath(t, { buffer: B.white, f: 1500, to: 420, q: 0.6, level: 2.6, attack: 0.003, hold: 0.09, release: 0.4, dest: body });
        breath(t + 0.03, { buffer: B.pink, f: 520, to: 180, q: 0.8, level: 1.4, attack: 0.01, hold: 0.15, release: 0.6, dest: body });
        clicks(t + 0.02, 0, 0.16, 5);
        const k = g.kit();
        const o = k.osc(3700 + r() * 400, 'sine', t), amp = k.gain(0);
        // (in the ears, not in the water: past the muffling of the blow)
        o.connect(amp).connect(mix.taps.world);
        amp.gain.setValueAtTime(0, t + 0.05);
        amp.gain.linearRampToValueAtTime(0.018, t + 0.2);
        amp.gain.setTargetAtTime(0, t + 0.5, 1.2);
        o.start(t); o.stop(t + 6);
        k.end(o);
      },
      abyssRecoil(t) { rush(t, r() < 0.5 ? -0.5 : 0.5, 0.08, 1.4); },
      abyssBlackout(t) { thump(t, 58, 0.2, 0.3); },
      /** Coming to at the surface: a gasp. */
      wake(t) {
        breath(t + 0.2, { buffer: B.pink, f: 1100, to: 700, q: 0.9, level: 0.16, attack: 0.08, hold: 0.25, release: 0.35, dest: mix.air });
        breath(t + 1.4, { buffer: B.pink, f: 900, to: 600, q: 0.9, level: 0.09, attack: 0.2, hold: 0.3, release: 0.6, dest: mix.air });
      },
    },
    get state() { return { ...S, panic }; },
    stats: () => ({ hum: hum.on, unease: unease.on }),
  };
}
