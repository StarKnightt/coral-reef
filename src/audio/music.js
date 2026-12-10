// The score: generative, seeded, never the same twice, and following where you are.
//
// Harmony. Every palette shares the visit's tonic and differs in mode, ordered dark to bright:
// phrygian, aeolian, dorian, mixolydian, ionian, lydian. Neighbours on that ladder differ by one note, so the
// music changes colour by walking the ladder one step per chord change toward where you are (the reef is
// lydian, the deep blue aeolian, the jungle dorian, a storm and the abyss phrygian), and every bar is still in one plain
// scale. Chords are diatonic (triads, add9, sus, sevenths, quartal stacks), chosen by weighted root motion,
// common tones, each mode's signature degrees and a memory that keeps it from going round in circles;
// pads are voice-led (the next voicing is the nearest one that covers the guide tones, keeps its spacing and
// avoids semitone rubs). Now and then, in a rest, the tonic moves a fourth or fifth by reinterpreting the
// same notes (D ionian is G lydian), so a long visit drifts through keys without a jolt.
//
// Form. Arcs of music separated by rests of silence: intro (pads), body (melody, figures), cadence (home
// chord, thinning), rest. Intensity rises and falls across an arc. Phrases of 2 to 4 bars carry a melody
// built from a short motif and its variations (sequence, inversion, fragment, answer); old motifs come back.
//
// Following. Each bar reads the scene at its own time: palette weights blend continuous things (tempo,
// brightness, levels, sends) and the strongest palette picks the discrete ones (instruments, figure, bass)
// with hysteresis. A change of place truncates the phrase at the next bar line and the next phrase is in
// the new palette; nothing is ever cut mid-note. Weather: tension (a storm building) pulls toward the storm
// palette (pedal bass, tremolo pads, sparse low swells, more silence); when it clears, one arc of release.
import { clamp, lerp, smoothstep } from './dsp.js';

export const LADDER = ['phrygian', 'aeolian', 'dorian', 'mixolydian', 'ionian', 'lydian'];
const MODES = {
  phrygian: [0, 1, 3, 5, 7, 8, 10], aeolian: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10], ionian: [0, 2, 4, 5, 7, 9, 11], lydian: [0, 2, 4, 6, 7, 9, 11],
};
// how much each mode likes a chord on each degree (its signature chords high)
const FAVOUR = {
  lydian: [3, 2.4, 0.7, 0, 0.9, 1.1, 0.8],
  ionian: [3, 1.1, 0.6, 2, 1.1, 1.7, 0],
  mixolydian: [3, 0.9, 0, 1.8, 0.8, 1, 2.2],
  dorian: [3, 1.3, 1.4, 2.2, 1, 0, 1.6],
  aeolian: [3, 0, 1.4, 1.6, 0.9, 2, 1.8],
  phrygian: [3, 2.4, 1.2, 1.2, 0, 1.6, 1.3],
};
// chord shapes in scale steps from the root
const TYPES = {
  triad: [0, 2, 4], add9: [0, 2, 4, 8], sus2: [0, 1, 4], sus4: [0, 3, 4], seventh: [0, 2, 4, 6],
  ninth: [0, 2, 6, 8], quartal: [0, 3, 6], sixnine: [0, 2, 5, 8],
};
// what each shape needs, in semitones above the root at that step, to be the chord it is meant to be
const NEEDS = {
  triad: { 4: 7 }, add9: { 4: 7, 8: 14 }, sus2: { 1: 2, 4: 7 }, sus4: { 3: 5, 4: 7 }, seventh: { 4: 7 },
  ninth: { 8: 14 }, quartal: { 3: 5, 6: 10 }, sixnine: { 5: 9, 8: 14 },
};
const MOTION = [0.3, 0.8, 0.7, 1, 0.9, 0.95, 0.85]; // root moving 0..6 scale steps up

// ladder: 0 phrygian .. 5 lydian
const PALETTES = {
  reef: { ladder: 5, bpm: 66, chord: [1, 2], types: { add9: 1, sus2: 0.7, sixnine: 0.6, seventh: 0.6, triad: 0.3 }, cut: 1500, pad: 1, bass: 1, padReg: [55, 77], bassStyle: 'long',
    lead: 'bell', leadReg: [74, 88], melody: 0.5, rhythm: 'long', figure: 'glass', figures: 0.45, rest: [2, 5], body: [12, 22], wet: 0.6, echo: 0.35, shimmer: 1, attack: 2.8 },
  deep: { ladder: 1, bpm: 56, chord: [2, 3], types: { sus2: 1, add9: 0.6, triad: 0.5, quartal: 0.6 }, cut: 760, pad: 1.05, bass: 1.1, padReg: [48, 70], bassStyle: 'pedal',
    lead: 'swell', leadReg: [50, 66], melody: 0.22, rhythm: 'long', figure: null, figures: 0, rest: [4, 9], body: [8, 14], wet: 0.85, echo: 0.12, shimmer: 0, attack: 4 },
  surface: { ladder: 4, bpm: 64, chord: [1, 2], types: { sus2: 1, add9: 1, triad: 0.5, sus4: 0.6 }, cut: 2000, pad: 0.9, bass: 0.8, padReg: [55, 76], bassStyle: 'long',
    lead: 'bell', leadReg: [72, 86], melody: 0.35, rhythm: 'long', figure: 'glass', figures: 0.25, rest: [2, 6], body: [8, 16], wet: 0.55, echo: 0.3, shimmer: 0.6, attack: 2.6 },
  beach: { ladder: 4, bpm: 70, chord: [1, 2], types: { add9: 1, triad: 0.8, sixnine: 0.8, sus2: 0.6, seventh: 0.5 }, cut: 2300, pad: 0.85, bass: 1, padReg: [53, 74], bassStyle: 'long',
    lead: 'mallet', leadReg: [67, 84], melody: 0.55, rhythm: 'flow', figure: 'broken', figures: 0.5, rest: [2, 5], body: [12, 22], wet: 0.4, echo: 0.22, shimmer: 0.4, attack: 2.2 },
  jungle: { ladder: 2, bpm: 74, chord: [1, 2], types: { seventh: 1, ninth: 0.8, sus4: 0.7, add9: 0.6, triad: 0.4 }, cut: 1400, pad: 0.85, bass: 1, padReg: [50, 72], bassStyle: 'walk',
    lead: 'flute', leadReg: [62, 79], melody: 0.38, rhythm: 'lilt', figure: 'ostinato', figures: 0.75, rest: [2, 5], body: [12, 24], wet: 0.45, echo: 0.18, shimmer: 0, attack: 2 },
  mountain: { ladder: 5, bpm: 58, chord: [2, 3], types: { quartal: 1.4, sus2: 1, sus4: 0.8, add9: 0.6 }, cut: 2900, pad: 0.9, bass: 0.8, padReg: [55, 81], bassStyle: 'long',
    lead: 'horn', leadReg: [62, 77], melody: 0.3, rhythm: 'long', figure: null, figures: 0, rest: [3, 7], body: [8, 14], wet: 0.75, echo: 0.2, shimmer: 1, attack: 3.2 },
  boat: { ladder: 3, bpm: 80, chord: [1, 1], types: { add9: 1, triad: 0.8, sus2: 0.8, sus4: 0.6, seventh: 0.5 }, cut: 2500, pad: 0.8, bass: 1, padReg: [55, 76], bassStyle: 'pulse',
    lead: 'bell', leadReg: [69, 86], melody: 0.4, rhythm: 'drive', figure: 'pulse', figures: 1, rest: [1, 3], body: [16, 28], wet: 0.4, echo: 0.3, shimmer: 0.5, attack: 1.6 },
  storm: { ladder: 0, bpm: 60, chord: [2, 4], types: { sus2: 1, triad: 0.7, sus4: 0.8, quartal: 0.6 }, cut: 850, pad: 1, bass: 1.15, padReg: [48, 72], bassStyle: 'pedal',
    lead: 'swell', leadReg: [50, 67], melody: 0.14, rhythm: 'long', figure: null, figures: 0, rest: [2, 6], body: [8, 14], wet: 0.7, echo: 0.1, shimmer: 0, attack: 3.6, tremolo: 1 },
  // the abyss: almost nothing. Low pads a little out of tune with each other, the tonic held under them,
  // long silences, a long hall, and now and then one low note
  abyss: { ladder: 0, bpm: 46, chord: [3, 5], types: { quartal: 1.2, sus2: 1, triad: 0.3 }, cut: 480, pad: 0.85, bass: 0.75, padReg: [45, 65], bassStyle: 'pedal',
    lead: 'swell', leadReg: [43, 58], melody: 0.07, rhythm: 'long', figure: null, figures: 0, rest: [6, 12], body: [5, 9], wet: 1.25, echo: 0.05, shimmer: 0, attack: 5.5, rub: 1 },
  clear: { ladder: 5, bpm: 66, chord: [1, 2], types: { add9: 1.2, sixnine: 1, sus2: 0.8 }, cut: 2700, pad: 0.9, bass: 0.9, padReg: [57, 79], bassStyle: 'long',
    lead: 'bell', leadReg: [74, 89], melody: 0.5, rhythm: 'flow', figure: 'rise', figures: 0.7, rest: [0, 1], body: [8, 12], wet: 0.65, echo: 0.35, shimmer: 1, attack: 2.4 },
};
export const PALETTE_NAMES = Object.keys(PALETTES);

const RHYTHMS = {
  long: [[4, 2, 2], [3, 1, 4], [2, 2, 4], [6, 2], [4, 4], [2, 4, 2], [3, 3, 2]],
  flow: [[2, 1, 1, 2, 2], [3, 1, 2, 2], [2, 2, 1, 1, 2], [1, 1, 2, 4], [2, 2, 4], [3, 1, 4]],
  lilt: [[3, 3, 2], [1, 2, 1, 2, 2], [3, 1, 2, 2], [2, 1, 1, 2, 2], [3, 3, 1, 1]],
  drive: [[1, 1, 2, 1, 1, 2], [2, 1, 1, 2, 2], [1, 1, 1, 1, 2, 2], [3, 3, 2], [2, 2, 1, 1, 2]],
};

/** Palette weights from a scene (see live.js for its fields). Sums to 1. */
export function paletteWeights(s, out = {}) {
  const under = clamp(s.under ?? 1), air = 1 - under;
  const boat = air * clamp(s.boat ?? 0), fast = smoothstep(3, 12, s.boatSpeed ?? 0);
  const land = air * clamp(s.land ?? 0) * (1 - clamp(s.boat ?? 0));
  const mountain = clamp(s.mountain ?? 0), woods = clamp(s.woods ?? 0);
  const tension = clamp(s.tension ?? 0);
  const calm = 1 - 0.92 * tension;
  const abyss = clamp(s.abyss ?? 0);
  out.reef = under * (1 - clamp(s.deep ?? 0)) * (1 - abyss) * calm;
  out.deep = under * clamp(s.deep ?? 0) * (1 - abyss) * calm;
  out.abyss = under * abyss * calm;
  out.surface = (air - land - boat + boat * (1 - fast)) * calm;
  out.beach = land * (1 - woods) * (1 - mountain) * calm;
  out.jungle = land * woods * (1 - mountain) * calm;
  out.mountain = land * mountain * calm;
  out.boat = boat * fast * calm;
  out.storm = 0.92 * tension;
  out.clear = 0;
  let sum = 0;
  for (const k of PALETTE_NAMES) { out[k] = Math.max(0, out[k] || 0); sum += out[k]; }
  if (sum <= 0) { out.surface = 1; sum = 1; }
  for (const k of PALETTE_NAMES) out[k] /= sum;
  return out;
}

export function createMusic({ ins, r, sceneAt, tier = 2, log = null, tonic = null }) {
  const cap = [12, 20, 28][tier] ?? 28;
  // the visit's key
  let T = tonic ?? r.pick([2, 3, 4, 5, 7, 9]);
  let L = 4; // ladder position now
  const scale = () => MODES[LADDER[L]];
  const pcOf = (deg) => (T + scale()[((deg % 7) + 7) % 7]) % 12;
  /** MIDI of diatonic index `deg` (0 = the tonic in octave 3). */
  const midiOf = (deg) => 48 + T + scale()[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);
  const scalePcs = () => scale().map((s) => (T + s) % 12);

  // ---- form and time
  let barAt = 0.6, bpm = 66, bar = 0;
  let phase = 'rest', phaseLeft = 2, arcLen = 1, arcPos = 0, arcs = 0, sinceDrift = 0;
  let pal = 'surface', palLeft = 0, release = 0, peakTension = 0;
  const w = {};
  // ---- harmony
  let chord = null, chordLeft = 0, voicing = null, bassNote = null;
  const recent = [];
  // ---- melody
  const motifs = [];
  let phrase = null;
  let riff = null, broken = null;

  const P = (k) => PALETTES[k];
  const blend = (key) => { let v = 0; for (const k of PALETTE_NAMES) v += (w[k] || 0) * (P(k)[key] ?? 0); return v; };

  // ------------------------------------------------------------------------------------- harmony
  function chordOk(root, type, allowRub) {
    const steps = TYPES[type], need = NEEDS[type];
    const base = scale()[root];
    for (const s of steps) {
      const semis = scale()[(root + s) % 7] + 12 * Math.floor((root + s) / 7) - base;
      if (need[s] !== undefined && need[s] !== semis) return false;
      if (!allowRub && s > 0 && semis % 12 === 1) return false;
    }
    // a third, if it has one, must be a real third
    if (steps.includes(2)) { const third = (scale()[(root + 2) % 7] - base + 12) % 12; if (third !== 3 && third !== 4) return false; }
    return true;
  }
  const pcsOf = (c) => TYPES[c.type].map((s) => pcOf(c.root + s));

  function nextChord({ home = false, cadence = false, types, storm = false, pivotTo = null }) {
    const cands = [];
    const fav = FAVOUR[LADDER[L]];
    const prevPcs = chord ? pcsOf(chord) : [];
    for (let root = 0; root < 7; root++) {
      for (const type in types) {
        if (!chordOk(root, type, storm)) continue;
        const c = { root, type };
        const pcs = pcsOf(c);
        let s = (fav[root] || 0.05) * types[type];
        if (chord) {
          s *= MOTION[(root - chord.root + 7) % 7];
          let common = 0;
          for (const p of pcs) if (prevPcs.includes(p)) common++;
          s *= 1 + 0.25 * common;
          if (root === chord.root && type === chord.type) s *= 0.02;
        }
        const seen = recent.findIndex((x) => x.root === root && x.type === type);
        if (seen >= 0) s *= 0.15 + 0.2 * seen;
        if (home || cadence) s *= root === 0 ? 5 : root === 3 ? 1.4 : 0.5;
        // a pivot: a chord whose notes all belong to the next mode as well, so the step to it is seamless
        if (pivotTo !== null) {
          const next = MODES[LADDER[pivotTo]].map((x) => (T + x) % 12);
          s *= pcs.every((p) => next.includes(p)) ? 2.5 : 0.25;
        }
        if (s > 0) cands.push([c, s]);
      }
    }
    if (!cands.length) return { root: 0, type: 'sus2' };
    let total = 0;
    for (const [, s] of cands) total += s;
    let x = r() * total;
    for (const [c, s] of cands) { x -= s; if (x <= 0) return c; }
    return cands[cands.length - 1][0];
  }

  /** The voicing of `pcs` in [lo, hi] nearest the last one, with the guide tones and decent spacing. */
  function voice(pcs, guide, n, lo, hi, prev, rub) {
    const cand = [];
    for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12)) cand.push(m);
    let best = null, bestScore = Infinity;
    const pick = [];
    const center = (lo + hi) / 2;
    const walk = (from) => {
      if (pick.length === n) {
        let s = 0;
        const have = new Set(pick.map((m) => m % 12));
        for (const p of pcs) if (!have.has(p)) s += guide.includes(p) ? 7 : 2.5;
        for (let i = 1; i < n; i++) {
          const gap = pick[i] - pick[i - 1];
          if (gap < 2) s += 14;
          else if (gap === 2 && pick[i] < 60) s += 3;
          if (gap > 9) s += (gap - 9) * 0.6;
          if (pick[i - 1] < 53 && gap < 5) s += 4;
        }
        if (!rub) for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const d = pick[j] - pick[i]; if (d === 1 || d === 13) s += 9; }
        if (prev && prev.length === n) for (let i = 0; i < n; i++) s += Math.abs(pick[i] - prev[i]) * 0.55;
        let mean = 0;
        for (const m of pick) mean += m;
        s += Math.abs(mean / n - center) * (prev ? 0.12 : 0.4);
        if (s < bestScore) { bestScore = s; best = pick.slice(); }
        return;
      }
      for (let i = from; i <= cand.length - (n - pick.length); i++) { pick.push(cand[i]); walk(i + 1); pick.pop(); }
    };
    walk(0);
    return best ?? cand.slice(0, n);
  }

  // ------------------------------------------------------------------------------------- melody
  function makeMotif(style) {
    const cell = r.pick(RHYTHMS[style] ?? RHYTHMS.long).slice();
    const steps = [];
    for (let i = 1; i < cell.length; i++) {
      const x = r();
      let s = x < 0.55 ? r.sign() : x < 0.82 ? 2 * r.sign() : (r() < 0.5 ? 3 : 4) * r.sign();
      // after a leap, step back
      if (i > 1 && Math.abs(steps[i - 2]) >= 3) s = -Math.sign(steps[i - 2]);
      steps.push(s);
    }
    return { cell, steps, style };
  }
  function vary(m, how) {
    if (how === 'invert') return { ...m, steps: m.steps.map((s) => -s) };
    if (how === 'fragment') {
      const k = Math.max(2, Math.ceil(m.cell.length / 2));
      return { ...m, cell: [...m.cell.slice(0, k), ...m.cell.slice(0, k)], steps: [...m.steps.slice(0, k - 1), 1, ...m.steps.slice(0, k - 1)] };
    }
    if (how === 'answer') {
      const steps = m.steps.slice();
      if (steps.length) steps[steps.length - 1] = -Math.sign(steps[steps.length - 1] || 1) * Math.max(1, Math.abs(steps[steps.length - 1]));
      return { ...m, steps };
    }
    if (how === 'augment' && m.cell.reduce((a, b) => a + b, 0) <= 6) return { ...m, cell: m.cell.map((d) => d * 2) };
    return m;
  }

  /** A phrase of `bars` bars: notes as { at (eighths), dur (eighths), deg (diatonic), strong }. */
  function makePhrase(bars, p, role) {
    const len = bars * 8;
    const notes = [];
    let motif;
    if (role === 'statement' || !motifs.length) {
      motif = motifs.length && r() < 0.3 ? r.pick(motifs) : makeMotif(p.rhythm);
      if (!motifs.includes(motif)) { motifs.push(motif); if (motifs.length > 4) motifs.shift(); }
    } else motif = motifs[motifs.length - 1];
    const plan = role === 'statement' ? [motif, vary(motif, 'sequence'), vary(motif, r() < 0.5 ? 'answer' : 'invert')]
      : role === 'answer' ? [vary(motif, 'answer'), vary(motif, r() < 0.5 ? 'invert' : 'augment')]
        : [vary(motif, 'fragment'), vary(motif, 'invert'), vary(motif, 'answer')];
    const [lo, hi] = p.leadReg;
    // start on a chord tone in the middle of the range, in diatonic steps
    const loDeg = Math.ceil(((lo - 48 - T) / 12) * 7), hiDeg = Math.floor(((hi - 48 - T) / 12) * 7);
    let deg = Math.round(lerp(loDeg, hiDeg, 0.35 + r() * 0.3));
    let at = r() < 0.3 ? r.int(1, 2) : 0;
    let shift = 0;
    for (const m of plan) {
      if (at >= len - 4) break;
      deg += shift;
      for (let i = 0; i < m.cell.length && at < len - 2; i++) {
        if (i > 0) deg += m.steps[i - 1] ?? 0;
        if (deg > hiDeg) deg -= 2 * (deg - hiDeg);
        if (deg < loDeg) deg += 2 * (loDeg - deg);
        notes.push({ at, dur: m.cell[i], deg, strong: at % 4 === 0 });
        at += m.cell[i];
      }
      at += r.int(1, 3);
      shift = r.pick([1, -1, 2, -2, 0]);
    }
    // close on a long chord tone
    const last = notes[notes.length - 1];
    if (last) { last.dur = Math.max(last.dur, Math.min(8, len - last.at)); last.strong = true; last.close = true; }
    return { bars, len, notes, start: bar, role };
  }

  // ------------------------------------------------------------------------------------- the bar
  const beat = () => 60 / bpm;
  function snap(deg, classes) {
    // the nearest chord tone, in scale steps (classes: the chord's degrees, 0..6)
    for (const d of [0, 1, -1, 2, -2]) if (classes.includes((((deg + d) % 7) + 7) % 7)) return deg + d;
    return deg;
  }

  function choosePalette(t, s) {
    paletteWeights(s, w);
    const tension = clamp(s.tension ?? 0);
    peakTension = Math.max(peakTension * 0.995, tension);
    if (peakTension > 0.5 && tension < 0.25 && !release) { release = 14; peakTension = 0; }
    if (release > 0) {
      release--;
      const k = smoothstep(0, 6, release);
      for (const n of PALETTE_NAMES) w[n] *= 1 - 0.7 * k;
      w.clear = 0.7 * k;
    }
    let top = pal, topW = w[pal] ?? 0;
    for (const n of PALETTE_NAMES) if (w[n] > topW + 0.14) { top = n; topW = w[n]; }
    const changed = top !== pal;
    pal = top;
    return changed;
  }

  function scheduleBar(t) {
    const s = sceneAt(t) ?? {};
    const changed = choosePalette(t, s);
    const p = P(pal);
    const tension = clamp(s.tension ?? 0);
    // tempo eases toward the place's
    bpm += clamp(blend('bpm') - bpm, -5, 5);
    const B = beat(), barLen = B * 4;

    // ---- form
    if (changed && phrase) phrase.cut = true;
    phaseLeft--;
    if (phaseLeft <= 0) {
      if (phase === 'rest') {
        phase = 'intro'; phaseLeft = r.int(1, 2); arcLen = phaseLeft; arcPos = 0;
        arcs++; sinceDrift++;
      } else if (phase === 'intro') { phase = 'body'; phaseLeft = r.int(p.body[0], p.body[1]); arcLen += phaseLeft; }
      else if (phase === 'body') { phase = 'cadence'; phaseLeft = 2; arcLen += 2; }
      else {
        phase = 'rest';
        const [a, b] = p.rest;
        phaseLeft = Math.max(1, Math.round(r.range(a, b) * (1 + tension * 0.6)));
        phrase = null;
        // a quiet key change by reinterpretation, now and then
        if (sinceDrift >= 3 && r() < 0.35) {
          const up = r() < 0.5;
          const nl = up ? L + 1 : L - 1;
          if (nl >= 0 && nl < LADDER.length) { T = (T + (up ? 5 : 7)) % 12; L = nl; sinceDrift = 0; log?.push({ t, kind: 'key', tonic: T, ladder: L }); }
        }
      }
    }
    arcPos++;
    const pos = clamp(arcPos / Math.max(1, arcLen));
    const intensity = phase === 'rest' ? 0 : phase === 'intro' ? 0.45 : phase === 'cadence' ? 0.4 : 0.6 + 0.4 * Math.sin(Math.PI * pos);

    // ---- harmony: walk the ladder a step per chord change, through a pivot chord
    let target = 0;
    for (const n of PALETTE_NAMES) target += (w[n] || 0) * P(n).ladder;
    target = Math.round(target);
    chordLeft--;
    if (phase !== 'rest' && (chordLeft <= 0 || !chord || (phase === 'cadence' && phaseLeft === 1 && chord.root !== 0))) {
      const storm = pal === 'storm' || !!p.rub;
      // one step of the ladder (one note changes); the first chord in the new mode is one that also sits in
      // the old, so the change is heard as a colour, not a jolt
      let pivotTo = null;
      if (target !== L) { pivotTo = L; L += Math.sign(target - L); }
      const cadence = phase === 'cadence';
      chord = nextChord({ home: phase === 'intro' && arcPos <= 1, cadence, types: p.types, storm, pivotTo });
      recent.unshift(chord); if (recent.length > 5) recent.pop();
      chordLeft = cadence ? phaseLeft : r.int(p.chord[0], p.chord[1]);
      const pcs = pcsOf(chord);
      const guide = TYPES[chord.type].filter((x) => x === 2 || x === 6 || x === 1 || x === 3).map((x) => pcOf(chord.root + x));
      const n = tier === 0 ? 3 : 4;
      voicing = voice(pcs, guide, n, p.padReg[0], p.padReg[1], voicing, storm);
      // bass: the root, near the last bass note, or the tonic held under a storm or the deep
      const want = p.bassStyle === 'pedal' ? T : pcOf(chord.root);
      let b = 36 + ((want - 36) % 12 + 12) % 12;
      if (bassNote !== null && Math.abs(b + 12 - bassNote) < Math.abs(b - bassNote) && b + 12 <= 50) b += 12;
      bassNote = b;
      const dur = chordLeft * barLen;
      // (something close in the dark: the score falls back and leaves it to the sound of it, abyss-sound.js)
      const hush = 1 - 0.7 * clamp(s.threat ?? 0);
      const padVel = 0.024 * blend('pad') * (0.75 + 0.35 * intensity) * (1 - 0.25 * tension) * hush;
      const cut = blend('cut') * (0.7 + 0.5 * intensity);
      const attack = Math.min(blend('attack'), dur * 0.45);
      voicing.forEach((m, i) => {
        ins.pad(t + i * 0.07 + r() * 0.03, m, dur, padVel * (i === voicing.length - 1 ? 1.1 : 1), { cut, attack, release: Math.min(5, 1.6 + dur * 0.35), place: i, shimmer: blend('shimmer'), spread: 9 + (w.abyss || 0) * 15 });
      });
      log?.push({ t, kind: 'chord', bar, root: chord.root, type: chord.type, pcs, tonic: T, ladder: L, palette: pal, voicing: voicing.slice(), scale: scalePcs() });
      const bassVel = 0.042 * blend('bass') * (0.8 + 0.3 * intensity);
      if (p.bassStyle === 'pedal' || p.bassStyle === 'long') {
        ins.bass(t, bassNote, dur, bassVel, { attack: p.bassStyle === 'pedal' ? 1.6 : 0.6 });
        log?.push({ t, kind: 'note', inst: 'bass', midi: bassNote, bar });
      }
    }
    if (phase === 'rest' || !chord) {
      log?.push({ t, kind: 'bar', bar, palette: pal, phase, intensity, tonic: T, ladder: L, scale: scalePcs(), bpm });
      bar++;
      return barLen;
    }
    log?.push({ t, kind: 'bar', bar, palette: pal, phase, intensity, tonic: T, ladder: L, scale: scalePcs(), bpm });
    const classes = TYPES[chord.type].map((x) => (chord.root + x) % 7);
    const note = (inst, at, midi, dur, vel, o = {}) => {
      if (ins.active(at) >= cap * (inst === 'figure' ? 0.7 : 0.9)) return;
      const pan = o.pan ?? (r() * 0.8 - 0.4);
      if (inst === 'bell') ins.bell(at, midi, vel, { pan, decay: o.decay ?? 2.6 + r() });
      else if (inst === 'mallet') ins.mallet(at, midi, vel, { pan, hard: o.hard ?? 0.55 });
      else if (inst === 'flute') ins.lead(at, midi, dur, vel, { pan: pan * 0.5, wave: 'soft', cut: 2400, attack: 0.12 });
      else if (inst === 'horn') ins.lead(at, midi, dur, vel, { pan: pan * 0.5, wave: 'reed', cut: 1300, attack: 0.28, vibrato: 8, breath: 0.05 });
      else if (inst === 'swell') ins.swell(at, midi, dur, vel, { pan: pan * 0.6 });
      else if (inst === 'pluck') ins.pluck(at, midi, vel, { pan, bright: o.bright ?? 0.6 });
      log?.push({ t: at, kind: 'note', inst, midi, vel, bar });
    };
    const human = () => (r() - 0.5) * 0.018;

    // ---- bass figures that move inside the bar (a fifth only where the chord has a true one)
    const bassVel = 0.042 * blend('bass') * (0.8 + 0.3 * intensity);
    const fifth = midiOf(chord.root + 4) - midiOf(chord.root) === 7 ? 7 : 12;
    const walkBass = (at, m, dur, vel) => { ins.bass(at, m, dur, vel, { attack: 0.04, release: 0.45 }); log?.push({ t: at, kind: 'note', inst: 'bass', midi: m, bar }); };
    if (p.bassStyle === 'walk' && bassNote !== null) {
      walkBass(t, bassNote, B * 1.5, bassVel);
      if (r() < 0.55) walkBass(t + 2 * B, bassNote + fifth <= 55 ? bassNote + fifth : bassNote + fifth - 12, B * 1.2, bassVel * 0.8);
    } else if (p.bassStyle === 'pulse' && bassNote !== null) {
      walkBass(t, bassNote, B * 0.9, bassVel);
      walkBass(t + 2 * B, bassNote, B * 0.9, bassVel * 0.85);
    }

    // ---- melody
    const melodyOn = phase === 'body' || (phase === 'cadence' && phrase);
    if (melodyOn && (!phrase || phrase.cut || bar >= phrase.start + phrase.bars)) {
      phrase = null;
      if (r() < blend('melody') * (0.6 + 0.8 * intensity) && phase === 'body') {
        const bars = r() < 0.6 ? 4 : 2;
        const role = !motifs.length || r() < 0.35 ? 'statement' : r() < 0.6 ? 'answer' : 'development';
        phrase = makePhrase(bars, p, role);
        phrase.inst = p.lead;
      } else if (phase === 'body') {
        // a bar or two of breath
        phrase = { bars: r.int(1, 2), len: 0, notes: [], start: bar, role: 'breath' };
      }
    }
    if (phrase && phrase.notes.length) {
      const from = (bar - phrase.start) * 8, to = from + 8;
      for (const n of phrase.notes) {
        if (n.at < from || n.at >= to) continue;
        // strong notes land on chord tones; the weak ones between may pass through the scale
        const deg = n.strong ? snap(n.deg, classes) : n.deg;
        const midi = midiOf(deg);
        const arc = Math.sin(Math.PI * clamp((n.at + 1) / phrase.len));
        const vel = 0.05 * (0.7 + 0.3 * arc) * (n.strong ? 1.08 : 0.92) * (0.75 + 0.35 * intensity) * (1 - 0.3 * tension);
        const dur = n.dur * (B / 2) * (n.close ? 1.2 : 0.92);
        const inst = phrase.inst;
        const v = inst === 'bell' ? vel * 0.9 : inst === 'mallet' ? vel * 1.1 : inst === 'swell' ? vel * 0.9 : vel * 0.75;
        note(inst, t + (n.at - from) * (B / 2) + human(), midi, dur, v);
      }
    }

    // ---- figures
    const fig = p.figure, density = blend('figures') * (0.5 + 0.7 * intensity);
    if (fig && phase !== 'intro') {
      const top = voicing[voicing.length - 1];
      const chordMidis = (lo, hi) => {
        const out = [];
        const pcs = pcsOf(chord);
        for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12)) out.push(m);
        return out;
      };
      if (fig === 'glass') {
        const notes = chordMidis(top + 3, top + 19);
        const k = r() < density ? (r() < 0.25 ? 3 : r.int(1, 2)) : 0;
        if (k === 3) { for (let i = 0; i < 3; i++) note('bell', t + (4 + i) * (B / 2) + human(), notes[Math.min(notes.length - 1, i * 2)], B, 0.022 * (1 - i * 0.15), { decay: 3.5 }); }
        else for (let i = 0; i < k; i++) note('bell', t + r.pick([1, 3, 5, 6, 7]) * (B / 2) + human(), r.pick(notes), B, 0.02 + r() * 0.008, { decay: 3.6 });
      } else if (fig === 'broken' && r() < density + 0.2) {
        if (!broken || r() < 0.2) broken = r.pick([[0, 1, 2, 3, 2, 1, 2, 3], [0, 2, 1, 3, 0, 2, 1, 2], [0, 1, 2, 1, 3, 2, 1, 2], [0, 2, 3, 1, 2, 3, 1, 2]]);
        const notes = chordMidis(57, 74);
        const steps = r() < 0.4 ? 4 : 8;
        for (let i = 0; i < steps; i++) {
          if (r() > 0.85) continue;
          note('mallet', t + i * (B / 2) + human(), notes[broken[i] % notes.length], B / 2, (i === 0 ? 0.03 : 0.022) * (0.8 + 0.3 * intensity), { hard: 0.4, pan: -0.5 + (broken[i] / 3) });
        }
      } else if (fig === 'ostinato') {
        if (!riff || r() < 0.08) riff = { hits: r.pick([[0, 3, 6], [0, 3, 6, 7], [0, 2, 3, 6], [0, 3, 5, 6]]), pitch: [0, 2, 1, 3].sort(() => r() - 0.5) };
        if (r() < density + 0.25) {
          const notes = chordMidis(50, 67);
          riff.hits.forEach((h, i) => note('mallet', t + h * (B / 2) + human(), notes[riff.pitch[i % riff.pitch.length] % notes.length], B / 2, (h === 0 ? 0.034 : 0.026) * (0.8 + 0.3 * intensity), { hard: 0.35, pan: -0.25 + i * 0.15 }));
        }
      } else if (fig === 'pulse') {
        const sp = smoothstep(2, 20, s.boatSpeed ?? 0);
        const root = bassNote + 12, up = root + fifth;
        const pat = [root, root, up, root, root, up, root, root + 12];
        for (let i = 0; i < 8; i++) {
          if (sp < 0.4 && i % 2) continue;
          note('pluck', t + i * (B / 2) + human() * 0.4, pat[i], B / 2, (i % 4 === 0 ? 0.034 : 0.022) * (0.55 + 0.6 * sp), { bright: 0.3 + 0.6 * sp, pan: i % 2 ? 0.3 : -0.3 });
        }
      } else if (fig === 'rise') {
        const notes = chordMidis(67, 93);
        for (let i = 0; i < Math.min(8, notes.length); i++) note('bell', t + i * (B / 2) + human(), notes[i], B, 0.018 * Math.sin(Math.PI * (i + 1) / 9) + 0.008, { decay: 3.2 });
      }
    }
    bar++;
    return barLen;
  }

  return {
    get bar() { return bar; },
    get palette() { return pal; },
    get phase() { return phase; },
    get key() { return { tonic: T, mode: LADDER[L], bpm }; },
    weights: w,
    /** Schedule whole bars that start before `until` (seconds on the audio clock). */
    schedule(until) {
      while (barAt < until) {
        const len = scheduleBar(barAt);
        // the storm's unease and the pad tremolo, set at the bar
        const s = sceneAt(barAt) ?? {};
        ins.setTremolo(barAt, (w.storm || 0) * 0.8 + clamp(s.tension ?? 0) * 0.2, 3.2 + 2 * (w.storm || 0));
        // the instruments' sends follow the place
        const wet = blend('wet'), echo = blend('echo');
        for (const [name, b] of Object.entries(ins.buses)) {
          b.wet.gain.setTargetAtTime(wet * (name === 'bass' ? 0.25 : name === 'swell' ? 1.3 : 1), barAt, 1.5);
          if (name === 'bell' || name === 'mallet' || name === 'pluck' || name === 'lead') b.echo.gain.setTargetAtTime(echo, barAt, 1.5);
        }
        barAt += len;
      }
    },
    /** Where the next bar starts (tests). */
    get next() { return barAt; },
  };
}
