// Measuring sound nobody has listened to: loudness (ITU-R BS.1770 K-weighted, gated), true peak (4x
// interpolated), clipping, DC, crest factor, stereo correlation, spectral balance and centroid, chroma,
// clicks, gaps of silence and onsets, plus a log-frequency spectrogram drawn to a PNG. Plain functions over
// Float32Arrays at 48 kHz, used in the page by scripts/audio-lab.js.

const db = (x) => 20 * Math.log10(Math.max(1e-12, x));

// ---------------------------------------------------------------------------------- loudness
// K-weighting at 48 kHz (BS.1770-4): a high shelf, then the RLB high-pass
const KW = [
  { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585] },
  { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] },
];
function kWeighted(x) {
  const y = new Float32Array(x.length);
  y.set(x);
  for (const { b, a } of KW) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const v = y[i], o = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o;
    }
  }
  return y;
}
/** Mean square of K-weighted channels in 100 ms steps: the base of every loudness figure. */
function kSteps(channels, rate) {
  const step = Math.round(rate * 0.1);
  const n = Math.floor(channels[0].length / step);
  const ms = new Float64Array(n);
  for (const ch of channels) {
    const k = kWeighted(ch);
    for (let s = 0; s < n; s++) {
      let acc = 0;
      for (let i = s * step, e = i + step; i < e; i++) acc += k[i] * k[i];
      ms[s] += acc / step;
    }
  }
  return ms;
}
const lufsOf = (ms) => -0.691 + 10 * Math.log10(Math.max(1e-12, ms));
/** Integrated loudness (gated), momentary (400 ms) and short-term (3 s) series, in LUFS. */
export function loudness(channels, rate = 48000) {
  const ms = kSteps(channels, rate);
  const block = (w) => {
    const out = [];
    for (let i = 0; i + w <= ms.length; i++) { let a = 0; for (let k = 0; k < w; k++) a += ms[i + k]; out.push(a / w); }
    return out;
  };
  const m = block(4), st = block(30);
  const abs = m.filter((v) => lufsOf(v) > -70);
  if (!abs.length) return { integrated: -Infinity, momentary: m.map(lufsOf), short: st.map(lufsOf) };
  const mean = abs.reduce((a, b) => a + b, 0) / abs.length;
  const rel = abs.filter((v) => lufsOf(v) > lufsOf(mean) - 10);
  const gated = rel.reduce((a, b) => a + b, 0) / Math.max(1, rel.length);
  return { integrated: lufsOf(gated), momentary: m.map(lufsOf), short: st.map(lufsOf) };
}
/** Integrated loudness of one stretch [a, b) in seconds. */
export function loudnessBetween(channels, a, b, rate = 48000) {
  return loudness(channels.map((c) => c.subarray(Math.floor(a * rate), Math.floor(b * rate))), rate).integrated;
}

// ---------------------------------------------------------------------------------- levels
/** True peak by 4x windowed-sinc interpolation around every sample near the sample peak. */
export function truePeak(channels) {
  let peak = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; }
  let tp = peak;
  const T = 16;
  const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
  const win = (x) => 0.5 + 0.5 * Math.cos((Math.PI * x) / (T + 1));
  for (const c of channels) {
    for (let i = T; i < c.length - T; i++) {
      if (Math.abs(c[i]) < peak * 0.7) continue;
      for (const f of [0.25, 0.5, 0.75]) {
        let s = 0;
        for (let k = -T + 1; k <= T; k++) { const x = f - k; s += c[i + k] * sinc(x) * win(x); }
        if (Math.abs(s) > tp) tp = Math.abs(s);
      }
    }
  }
  return { sample: db(peak), true: db(tp) };
}
export function basics(channels) {
  const [L, R] = channels;
  let clips = 0, sl = 0, sr = 0, ll = 0, rr = 0, lr = 0, peak = 0;
  for (let i = 0; i < L.length; i++) {
    const l = L[i], r = R ? R[i] : l;
    if (Math.abs(l) >= 0.999 || Math.abs(r) >= 0.999) clips++;
    sl += l; sr += r; ll += l * l; rr += r * r; lr += l * r;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
  }
  const n = L.length;
  const rms = Math.sqrt((ll + rr) / (2 * n));
  return {
    clips, dc: Math.max(Math.abs(sl / n), Math.abs(sr / n)), rms: db(rms), crest: db(peak) - db(rms),
    correlation: lr / Math.sqrt(Math.max(1e-20, ll * rr)),
  };
}

// ---------------------------------------------------------------------------------- spectra
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
/** Power spectra of the mono sum, frame by frame: { frames: Float32Array[], size, hop, rate }. */
export function spectra(channels, { size = 4096, hop = 2400, rate = 48000 } = {}) {
  const n = channels[0].length;
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  const frames = [];
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let at = 0; at + size <= n; at += hop) {
    for (let i = 0; i < size; i++) {
      let v = 0;
      for (const c of channels) v += c[at + i];
      re[i] = (v / channels.length) * w[i]; im[i] = 0;
    }
    fft(re, im);
    const p = new Float32Array(size / 2);
    for (let k = 0; k < size / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
    frames.push(p);
  }
  return { frames, size, hop, rate };
}
const BANDS = [['sub', 20, 60], ['low', 60, 250], ['mid', 250, 2000], ['presence', 2000, 6000], ['air', 6000, 20000]];
/** Share of energy per band (0..1), the spectral centroid (Hz), and the average spectrum. */
export function balance(S, from = 0, to = S.frames.length) {
  const half = S.size / 2, hz = S.rate / S.size;
  const avg = new Float64Array(half);
  for (let f = from; f < to; f++) for (let k = 0; k < half; k++) avg[k] += S.frames[f][k];
  let total = 0, cen = 0;
  const bands = Object.fromEntries(BANDS.map(([n]) => [n, 0]));
  for (let k = 1; k < half; k++) {
    const f = k * hz;
    if (f < 20 || f > 20000) continue;
    total += avg[k]; cen += avg[k] * f;
    for (const [n, a, b] of BANDS) if (f >= a && f < b) bands[n] += avg[k];
  }
  for (const n in bands) bands[n] /= total || 1;
  return { bands, centroid: cen / (total || 1), avg };
}
/** Pitch-class energy (C = 0) from the peaks of each frame between 80 Hz and 2.5 kHz. */
export function chroma(S, from = 0, to = S.frames.length) {
  const out = new Float64Array(12), hz = S.rate / S.size;
  for (let f = from; f < to; f++) {
    const p = S.frames[f];
    for (let k = Math.ceil(80 / hz); k < 2500 / hz; k++) {
      if (!(p[k] > p[k - 1] && p[k] >= p[k + 1])) continue;
      const midi = 69 + 12 * Math.log2((k * hz) / 440);
      out[((Math.round(midi) % 12) + 12) % 12] += p[k];
    }
  }
  const s = out.reduce((a, b) => a + b, 0) || 1;
  return Array.from(out, (v) => v / s);
}
/** Onsets per minute from positive spectral flux peaks (a cross-check on the score's own log). */
export function onsets(S) {
  const flux = [];
  let prev = null;
  for (const p of S.frames) {
    if (prev) { let f = 0; for (let k = 4; k < p.length / 2; k++) { const d = Math.sqrt(p[k]) - Math.sqrt(prev[k]); if (d > 0) f += d; } flux.push(f); }
    prev = p;
  }
  const sorted = flux.slice().sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)] || 0;
  let n = 0;
  for (let i = 1; i < flux.length - 1; i++) if (flux[i] > flux[i - 1] && flux[i] >= flux[i + 1] && flux[i] > med * 3 + 1e-9) n++;
  return (n / ((S.frames.length * S.hop) / S.rate)) * 60;
}

// ---------------------------------------------------------------------------------- faults
/**
 * Clicks: steps in the low-passed signal (a gain that jumps, a sound cut off mid-cycle, a loop that does not
 * meet itself), which is what a click in a Web Audio graph is. Deliberate crackle (shrimp, rain, leaves) is
 * high and short and averages out under the low-pass; a sound starting is excluded because what follows is
 * louder. Returns their times in seconds.
 */
export function clicks(channels, rate = 48000) {
  const out = [];
  const W = Math.round(rate * 0.05), lag = Math.round(rate * 0.0005);
  const k = Math.exp((-2 * Math.PI * 1500) / rate);
  for (const c of channels) {
    const y = new Float32Array(c.length);
    let a = 0, b = 0;
    for (let i = 0; i < c.length; i++) { a = a * k + c[i] * (1 - k); b = b * k + a * (1 - k); y[i] = b; }
    const d = new Float32Array(c.length);
    for (let i = lag; i < c.length; i++) d[i] = y[i] - y[i - lag];
    let acc = 0;
    for (let i = lag + 1; i < c.length; i++) {
      acc += d[i - 1] * d[i - 1];
      if (i - 1 - W > lag) acc -= d[i - 1 - W] * d[i - 1 - W];
      if (i < W + lag + 1) continue;
      const base = Math.sqrt(Math.max(0, acc) / W), v = Math.abs(d[i]);
      if (v < 0.003 || v < base * 12) continue;
      let before = 0, after = 0;
      for (let j = 96; j < 960; j++) { before += y[i - j] * y[i - j]; if (i + j < c.length) after += y[i + j] * y[i + j]; }
      if (after < before * 2.5) { out.push(i / rate); i += Math.round(rate * 0.02); }
    }
  }
  return out.sort((a, b) => a - b);
}
/** The longest stretch (s) under `floor` dBFS RMS, in 50 ms windows. */
export function longestGap(channels, floor = -60, rate = 48000) {
  const w = Math.round(rate * 0.05);
  let run = 0, best = 0;
  for (let at = 0; at + w <= channels[0].length; at += w) {
    let acc = 0;
    for (const c of channels) for (let i = at; i < at + w; i++) acc += c[i] * c[i];
    const lv = db(Math.sqrt(acc / (w * channels.length)));
    if (lv < floor) { run += 0.05; best = Math.max(best, run); } else run = 0;
  }
  return best;
}
/** RMS level (dBFS) in 10 ms windows: for timing events. */
export function envelope(channels, rate = 48000, ms = 10) {
  const w = Math.round((rate * ms) / 1000);
  const out = [];
  for (let at = 0; at + w <= channels[0].length; at += w) {
    let acc = 0;
    for (const c of channels) for (let i = at; i < at + w; i++) acc += c[i] * c[i];
    out.push(db(Math.sqrt(acc / (w * channels.length))));
  }
  return out;
}

// ---------------------------------------------------------------------------------- pictures
const STOPS = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]];
function heat(v) {
  const x = Math.max(0, Math.min(1, v)) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(x)), f = x - i;
  return STOPS[i].map((c, k) => Math.round(c + (STOPS[i + 1][k] - c) * f));
}
/**
 * A spectrogram (log frequency 30 Hz .. 20 kHz, 80 dB range) with frequency lines and a time scale; marks are
 * { t, label } drawn as ticks along the top. Returns a PNG data URL.
 */
export function spectrogram(S, { title = '', marks = [], height = 300, maxWidth = 2400 } = {}) {
  const cols = S.frames.length, width = Math.min(maxWidth, cols), hz = S.rate / S.size;
  const left = 46, top = 22, bottom = 18;
  const c = document.createElement('canvas');
  c.width = width + left + 8; c.height = height + top + bottom;
  const g = c.getContext('2d');
  g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
  const img = g.createImageData(width, height);
  const fLo = Math.log(30), fHi = Math.log(20000);
  let max = 1e-20;
  for (const p of S.frames) for (let k = 1; k < p.length; k++) if (p[k] > max) max = p[k];
  for (let x = 0; x < width; x++) {
    const f0 = Math.floor((x / width) * cols), f1 = Math.max(f0 + 1, Math.floor(((x + 1) / width) * cols));
    for (let y = 0; y < height; y++) {
      const fa = Math.exp(fLo + ((height - y - 1) / height) * (fHi - fLo)), fb = Math.exp(fLo + ((height - y) / height) * (fHi - fLo));
      const ka = Math.max(1, Math.floor(fa / hz)), kb = Math.max(ka + 1, Math.ceil(fb / hz));
      let v = 0;
      for (let f = f0; f < f1; f++) for (let k = ka; k < kb; k++) v = Math.max(v, S.frames[f][k]);
      const [r, gg, b] = heat((10 * Math.log10(v / max + 1e-12) + 80) / 80);
      const o = (y * width + x) * 4;
      img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, left, top);
  g.font = '11px sans-serif'; g.fillStyle = '#ddd'; g.strokeStyle = 'rgba(255,255,255,0.25)';
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const y = top + height - ((Math.log(f) - fLo) / (fHi - fLo)) * height;
    g.beginPath(); g.moveTo(left, y); g.lineTo(left + width, y); g.stroke();
    g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, 4, y + 4);
  }
  const seconds = (cols * S.hop) / S.rate;
  const every = seconds > 120 ? 30 : seconds > 40 ? 10 : 5;
  for (let s = 0; s <= seconds; s += every) { const x = left + (s / seconds) * width; g.fillText(`${s}s`, x - 8, top + height + 13); }
  g.fillStyle = '#9cf';
  for (const m of marks) { const x = left + (m.t / seconds) * width; g.fillRect(x, top - 4, 1, 4); g.fillText(m.label, x + 2, top - 6); }
  g.fillStyle = '#fff'; g.fillText(title, left, 12);
  return c.toDataURL('image/png');
}

/** 16-bit PCM WAV of two channels, as base64. */
export function wav(L, R, rate = 48000) {
  const n = L.length;
  const bytes = new DataView(new ArrayBuffer(44 + n * 4));
  const text = (at, s) => { for (let i = 0; i < s.length; i++) bytes.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); bytes.setUint32(4, 36 + n * 4, true); text(8, 'WAVE'); text(12, 'fmt ');
  bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 2, true);
  bytes.setUint32(24, rate, true); bytes.setUint32(28, rate * 4, true); bytes.setUint16(32, 4, true); bytes.setUint16(34, 16, true);
  text(36, 'data'); bytes.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    bytes.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
    bytes.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
  }
  const raw = new Uint8Array(bytes.buffer);
  let bin = '';
  for (let i = 0; i < raw.length; i += 32768) bin += String.fromCharCode.apply(null, raw.subarray(i, i + 32768));
  return btoa(bin);
}
