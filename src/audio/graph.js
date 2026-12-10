// Small helpers over the Web Audio graph, with the bookkeeping that keeps it bounded: every node made for
// good is counted once, every one-shot's nodes are counted until its last source ends (then disconnected),
// and a bed only runs its sources while it can be heard. stats() is what the tests read.

export function createGraph(ctx) {
  const stats = { permanent: 0, live: 0, voices: 0, created: 0, beds: 0 };
  const own = (n) => { stats.permanent++; return n; };

  function gain(v = 1, to = null) {
    const n = own(ctx.createGain());
    n.gain.value = v;
    if (to) n.connect(to);
    return n;
  }
  function filter(type, f, q = 0.707, to = null, gainDb = 0) {
    const n = own(ctx.createBiquadFilter());
    n.type = type;
    n.frequency.value = f;
    n.Q.value = q;
    if (gainDb) n.gain.value = gainDb;
    if (to) n.connect(to);
    return n;
  }
  function panner(p = 0, to = null) {
    const n = own(ctx.createStereoPanner());
    n.pan.value = p;
    if (to) n.connect(to);
    return n;
  }

  /**
   * Nodes for one sound that plays and is gone. k(node) records a node and returns it; k.end(source) counts
   * them live until `source` (the last to stop) has ended, then disconnects them all.
   */
  function kit() {
    const nodes = [];
    const k = (n) => { nodes.push(n); return n; };
    k.osc = (f, wave, t) => {
      const o = k(ctx.createOscillator());
      if (typeof wave === 'string') o.type = wave; else if (wave) o.setPeriodicWave(wave);
      o.frequency.setValueAtTime(f, t);
      return o;
    };
    k.gain = (v = 0) => { const n = k(ctx.createGain()); n.gain.value = v; return n; };
    k.filter = (type, f, q = 0.707) => { const n = k(ctx.createBiquadFilter()); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    k.pan = (p) => { const n = k(ctx.createStereoPanner()); n.pan.value = Math.max(-1, Math.min(1, p)); return n; };
    k.src = (buffer, rate = 1) => { const s = k(ctx.createBufferSource()); s.buffer = buffer; s.playbackRate.value = rate; return s; };
    k.end = (source) => {
      const n = nodes.length;
      stats.live += n; stats.voices++; stats.created += n;
      source.onended = () => {
        stats.live -= n; stats.voices--;
        for (const x of nodes) { try { x.disconnect(); } catch { /* already */ } }
        nodes.length = 0;
      };
    };
    return k;
  }

  /**
   * A bed: `start(into, t)` makes its sources (and anything else it needs fresh) and returns them; they run
   * while the level is above zero and are stopped after `idle` seconds of silence, to be made again when
   * wanted. `level` is the bed's own gain; set(t, v, tc) eases it, skipping changes too small to hear.
   */
  function bed(to, start, { idle = 3 } = {}) {
    const level = gain(0, to);
    let running = null, quiet = -1, last = 0;
    return {
      level,
      get on() { return !!running; },
      set(t, v, tc = 0.3) {
        if (v > 0.0004) {
          if (!running) {
            const nodes = start(level, t);
            running = nodes;
            stats.beds++; stats.live += nodes.length; stats.created += nodes.length;
            level.gain.cancelScheduledValues(t);
            level.gain.setValueAtTime(0, t);
            last = 0;
          }
          quiet = -1;
        } else if (running && quiet < 0) quiet = t;
        if (Math.abs(v - last) > Math.max(0.0003, last * 0.025) || (v === 0 && last !== 0)) {
          level.gain.setTargetAtTime(v, t, tc);
          last = v;
        }
        if (running && quiet >= 0 && t - quiet > idle) {
          const nodes = running;
          running = null;
          stats.beds--;
          let src = null;
          for (const n of nodes) if (n.stop) { n.stop(t + 0.05); src = n; }
          const done = () => { stats.live -= nodes.length; for (const n of nodes) { try { n.disconnect(); } catch { /* already */ } } };
          if (src) src.onended = done; else done();
        }
      },
    };
  }

  /** A looping source on `buffer` into `to`, from a random point, at `rate`. */
  function loop(buffer, to, t, r, rate = 1) {
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(to);
    s.start(t, r() * buffer.duration * 0.95);
    return s;
  }
  /** A free-running oscillator into an AudioParam (or node), `depth` deep. Returns [osc, gain]. */
  function lfo(f, depth, param, t, type = 'sine') {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.value = depth;
    o.connect(g).connect(param);
    o.start(t);
    return [o, g];
  }

  /** Eases an AudioParam to v, skipping changes smaller than `eps` (relative) since the last one sent. */
  const sent = new WeakMap();
  function ease(param, v, t, tc, eps = 0.02) {
    const last = sent.get(param);
    if (last !== undefined && Math.abs(v - last) <= Math.max(1e-4, Math.abs(last) * eps)) return;
    sent.set(param, v);
    param.setTargetAtTime(v, t, tc);
  }

  return { ctx, stats, own, gain, filter, panner, kit, bed, loop, lfo, ease };
}
