// The score's instruments, all synthesised. Each plays one note from explicit times (so it renders the same
// offline) with a handful of nodes that are released when it has rung out. Every instrument has its own
// permanent bus with sends to the hall reverb and the echo, which the score sets per place.
//   pad      two detuned warm oscillators (a third an octave up on the top tier), a filter that opens with
//            the swell and drifts, long attack and release
//   bass     a sine with its octave above, so it is still heard on a phone speaker
//   bell     two-operator FM: glassy at ratio 4, darker at 2; the brightness falls faster than the note
//   mallet   FM at ratio 1 with a quick index decay: a soft wooden strike, marimba-ish
//   lead     a breathy mono voice that glides from the note before, with late vibrato
//   swell    a slow bowed swell with a sigh at the end: the deep water's voice
//   pluck    a muted pluck with a closing filter: the boat's pulse
import { mtof, clamp } from './dsp.js';

export function createInstruments(g, mix, W, { tier = 2, r }) {
  const ctx = g.ctx;
  const unison = tier > 0 ? 2 : 1;

  function bus(level, wet, echo) {
    const b = g.gain(level, mix.music.in);
    const w = g.gain(wet, mix.music.wet), e = g.gain(echo, mix.music.echo);
    b.connect(w); b.connect(e);
    return { in: b, wet: w, echo: e, level: b };
  }
  const buses = {
    pad: bus(1, 0.5, 0),
    bass: bus(1, 0.12, 0),
    bell: bus(1, 0.55, 0.3),
    mallet: bus(1, 0.35, 0.22),
    lead: bus(1, 0.55, 0.18),
    swell: bus(1, 0.8, 0.1),
    pluck: bus(1, 0.25, 0.25),
  };
  // the pad's own tremolo (a storm's unease), and four voice places across the stereo field
  const padIn = g.gain(1, buses.pad.in);
  const tremDepth = g.gain(0, padIn.gain);
  const trem = ctx.createOscillator();
  trem.frequency.value = 4.2;
  trem.connect(tremDepth);
  trem.start(0);
  g.stats.permanent++;
  const padPlaces = [-0.55, -0.18, 0.2, 0.52, 0].map((p) => g.panner(p, padIn));

  // what is sounding, by end time: the score asks before adding more
  const ends = [];
  const track = (end) => { ends.push(end); return end; };
  const active = (t) => {
    for (let i = ends.length - 1; i >= 0; i--) if (ends[i] < t) ends.splice(i, 1);
    let n = 0;
    for (const e of ends) if (e > t) n++;
    return n;
  };

  function pad(t, midi, dur, vel, { cut = 1600, attack = 2.4, release = 3.2, place = 0, spread = 9, shimmer = 0 } = {}) {
    const k = g.kit(), f = mtof(midi);
    const hold = Math.max(attack, dur);
    const end = t + hold + release;
    const lp = k.filter('lowpass', cut * 0.4, 0.55), amp = k.gain(0);
    lp.connect(amp).connect(padPlaces[place % padPlaces.length]);
    lp.frequency.setValueAtTime(cut * 0.4, t);
    lp.frequency.linearRampToValueAtTime(cut, t + attack);
    lp.frequency.linearRampToValueAtTime(cut * (0.62 + r() * 0.2), t + hold);
    lp.frequency.linearRampToValueAtTime(cut * 0.35, end);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + attack);
    amp.gain.setValueAtTime(vel, t + hold);
    amp.gain.setTargetAtTime(0, t + hold, release / 5);
    let last = null;
    for (let i = 0; i < unison; i++) {
      const o = k.osc(f, W.warm, t);
      const d = unison === 1 ? 0 : (i ? 1 : -1) * spread * (0.5 + r() * 0.3);
      o.detune.setValueAtTime(d, t);
      o.detune.linearRampToValueAtTime(d + (r() * 2 - 1) * 4, end);
      o.connect(lp);
      o.start(t); o.stop(end + 0.05);
      last = o;
    }
    if (shimmer > 0 && tier === 2) {
      const o = k.osc(f * 2, W.soft, t), sg = k.gain(shimmer * 0.22);
      o.detune.value = 3;
      o.connect(sg).connect(lp);
      o.start(t); o.stop(end + 0.05);
    }
    k.end(last);
    return track(end);
  }

  function bass(t, midi, dur, vel, { attack = 0.5, release = 1.6 } = {}) {
    const k = g.kit(), f = mtof(midi);
    const end = t + Math.max(attack, dur) + release;
    const lp = k.filter('lowpass', 420, 0.5), amp = k.gain(0);
    lp.connect(amp).connect(buses.bass.in);
    const o = k.osc(f, 'sine', t);
    const o2 = k.osc(f * 2, W.soft, t), g2 = k.gain(0.32);
    o.connect(lp); o2.connect(g2).connect(lp);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + attack);
    amp.gain.setValueAtTime(vel, t + Math.max(attack, dur));
    amp.gain.setTargetAtTime(0, t + Math.max(attack, dur), release / 5);
    o.start(t); o2.start(t); o.stop(end); o2.stop(end);
    k.end(o2);
    return track(end);
  }

  function fm(t, midi, vel, { pan = 0, decay = 2.4, ratio = 4, index = 1.2, indexDecay = 0.5, attack = 0.004, to }) {
    const k = g.kit(), f = mtof(midi);
    const end = t + decay + 0.05;
    const car = k.osc(f, 'sine', t), mod = k.osc(f * ratio, 'sine', t), dev = k.gain(0);
    const amp = k.gain(0), p = k.pan(pan);
    mod.connect(dev).connect(car.frequency);
    car.connect(amp).connect(p).connect(to);
    dev.gain.setValueAtTime(index * f * ratio, t);
    dev.gain.setTargetAtTime(index * f * ratio * 0.08, t + attack, indexDecay / 3);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + attack);
    amp.gain.exponentialRampToValueAtTime(vel * 0.001, t + decay);
    car.start(t); mod.start(t); car.stop(end); mod.stop(end);
    k.end(mod);
    return track(end);
  }
  const bell = (t, midi, vel, o = {}) => fm(t, midi, vel, { ratio: 4, index: 0.9, decay: 2.8, indexDecay: 0.7, attack: 0.006, ...o, to: buses.bell.in });
  const mallet = (t, midi, vel, o = {}) => fm(t, midi, vel, { ratio: 1, index: 1.6 * (o.hard ?? 0.6), decay: 1.25, indexDecay: 0.09, attack: 0.003, ...o, to: buses.mallet.in });

  let leadFrom = null, leadAt = -10;
  function lead(t, midi, dur, vel, { pan = 0, wave = 'soft', cut = 2600, attack = 0.14, vibrato = 12, breath = 0.12, legato = true } = {}) {
    const k = g.kit(), f = mtof(midi);
    const end = t + dur + 0.6;
    const o = k.osc(f, W[wave] ?? W.soft, t);
    // glide in from the note before when it has only just ended
    if (legato && leadFrom !== null && t - leadAt < 0.4 && leadFrom !== midi) {
      o.frequency.setValueAtTime(mtof(leadFrom), t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.09);
    }
    leadFrom = midi; leadAt = t + dur;
    const vib = k.osc(4.6 + r() * 1.1, 'sine', t), vg = k.gain(0);
    vib.connect(vg).connect(o.detune);
    vg.gain.setValueAtTime(0, t);
    vg.gain.linearRampToValueAtTime(0, t + Math.min(0.35, dur * 0.4));
    vg.gain.linearRampToValueAtTime(vibrato, t + Math.min(0.9, dur * 0.8) + 0.01);
    const lp = k.filter('lowpass', cut * 0.6, 0.6), amp = k.gain(0), p = k.pan(pan);
    o.connect(lp).connect(amp).connect(p).connect(buses.lead.in);
    lp.frequency.setValueAtTime(cut * 0.6, t);
    lp.frequency.linearRampToValueAtTime(cut, t + attack * 1.5);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + attack);
    amp.gain.setValueAtTime(vel * 0.86, t + Math.max(attack, dur));
    amp.gain.setTargetAtTime(0, t + Math.max(attack, dur), 0.12);
    if (breath > 0 && tier === 2 && W.noise) {
      const s = k.src(W.noise), bp = k.filter('bandpass', Math.min(9000, f * 2.2), 1.4), bg = k.gain(0);
      s.connect(bp).connect(bg).connect(lp);
      bg.gain.setValueAtTime(0, t);
      bg.gain.linearRampToValueAtTime(breath * vel * 3, t + 0.05);
      bg.gain.setTargetAtTime(breath * vel * 0.8, t + 0.06, 0.1);
      bg.gain.setTargetAtTime(0, t + Math.max(attack, dur), 0.08);
      s.start(t, r() * 2); s.stop(end);
    }
    o.start(t); vib.start(t); o.stop(end); vib.stop(end);
    k.end(vib);
    return track(end);
  }

  function swell(t, midi, dur, vel, { pan = 0, bend = -1, cut = 900 } = {}) {
    const k = g.kit(), f = mtof(midi);
    const end = t + dur + 2.4;
    const o = k.osc(f * Math.pow(2, bend / 12), W.warm, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 1.4);
    o.frequency.setValueAtTime(f, t + dur);
    o.frequency.exponentialRampToValueAtTime(f * Math.pow(2, -1.6 / 12), t + dur + 2);
    const lp = k.filter('lowpass', 220, 0.8), amp = k.gain(0), p = k.pan(pan);
    o.connect(lp).connect(amp).connect(p).connect(buses.swell.in);
    lp.frequency.setValueAtTime(220, t);
    lp.frequency.linearRampToValueAtTime(cut, t + dur * 0.5 + 0.8);
    lp.frequency.linearRampToValueAtTime(260, end);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + 1.6);
    amp.gain.setValueAtTime(vel, t + dur);
    amp.gain.linearRampToValueAtTime(0, end - 0.05);
    o.start(t); o.stop(end);
    k.end(o);
    return track(end);
  }

  function pluck(t, midi, vel, { pan = 0, decay = 0.32, bright = 1 } = {}) {
    const k = g.kit(), f = mtof(midi);
    const end = t + decay * 3 + 0.05;
    const o = k.osc(f, W.warm, t);
    const lp = k.filter('lowpass', 300 + 2600 * bright, 1.1), amp = k.gain(0), p = k.pan(pan);
    o.connect(lp).connect(amp).connect(p).connect(buses.pluck.in);
    lp.frequency.setTargetAtTime(Math.max(220, f * 1.5), t + 0.004, 0.05 + 0.04 * bright);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(vel, t + 0.004);
    amp.gain.setTargetAtTime(0, t + 0.01, decay / 2.2);
    o.start(t); o.stop(end);
    k.end(o);
    return track(end);
  }

  return {
    buses,
    /** Pad tremolo depth 0..1 (a storm's unease) and its rate. */
    setTremolo(t, depth, rate = 4.2) {
      g.ease(tremDepth.gain, clamp(depth) * 0.45, t, 0.8);
      g.ease(trem.frequency, rate, t, 1);
    },
    active,
    pad, bass, bell, mallet, lead, swell, pluck,
  };
}
