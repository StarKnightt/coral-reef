// The frame-rate governor: it holds the frame rate by spending as much of each frame as the machine can
// afford and no more. What it measures is the work itself, not only whether frames were late: every frame it
// asks the GPU to say when it has finished what was just handed to it, and the time from the start of the
// frame to that moment is the frame's whole cost, CPU and GPU together. Against the time a frame may take,
// that is a load between 0 and 1 that is known long before a frame is dropped, and known under vsync too,
// where the frame rate alone says nothing about how much room is left. (Measured: it tracks the GPU's own
// timestamps one for one, plus a constant few ms, across a 16-fold range of pixels.)
//
// With the load it does three things, cheapest loss first:
//   1. resolution, continuously: straight to the scale the load says will fit, not a step at a time
//   2. a ladder of things that can be switched while the world runs (main.js lists them): each rung is tried
//      only when resolution has reached that rung's floor, and what a rung saved is measured when it is taken,
//      so it is given back only when there is room for exactly that much
//   3. a 30 fps cap when nothing else is left, which is also the cooler choice
// What it settles at is remembered between visits (learn/pick below), so the quality level, which fixes
// everything that cannot change once the world is built, is chosen from how this machine actually ran
// rather than from a guess at its hardware.

const KEY = 'reef.perf.v1';
const ORDER = ['low', 'mid', 'high', 'ultra'];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Aim for this much of the frame, step down above `HIGH`, step up when what would be added still fits under `FIT`. */
const AIM = 0.7, HIGH = 0.9, FIT = 0.74;

/**
 * @param quality the level's settings (minScale, fps)
 * @param rungs [{ name, floor, set(on) }] things to switch off, in order; `floor` is the lowest resolution
 *   scale allowed before this rung is taken
 * @param resize called after `scale` changes
 * @param whenDone (callback) calls back when the GPU has finished everything submitted so far, or null if it
 *   cannot be asked: the governor then goes by late frames alone
 */
export function createGovernor({ quality, rungs = [], resize, whenDone = null, on = true, fixedScale = NaN, tier = 'high' }) {
  const g = {
    on: on && !Number.isFinite(fixedScale),
    scale: Number.isFinite(fixedScale) ? clamp(fixedScale, 0.5, 1) : 1,
    cap: quality.fps, // frames a second, 0 = as the screen does
    level: 0, // how many rungs are switched off
    refresh: 0, // the screen's own frame time in ms, learnt from the fastest frames seen
    work: 0, // smoothed ms from the start of a frame to the GPU finishing it
    load: 0, // work as a share of the time a frame may take
    mean: 0, // smoothed ms between frames
    rungs: rungs.map((r) => ({ ...r, saved: 0 })),
    // for the test and the overlay
    changes: 0, log: [],
    stats: { seconds: 0, heavy: 0, light: 0 },
  };
  const floorAt = (level) => (level < g.rungs.length ? g.rungs[level].floor : quality.minScale);
  // the first seconds are shaders compiling and textures arriving, not the pace of the machine
  let hot = 0, cool = 0, settle = 2500, pending = false, sensed = false;
  // a step up that was taken back at once is not tried again for a while, and longer each time
  let ceiling = 1, ceilingFor = 0, barLevel = 0, backoff = 30000, lastUp = null, sinceUp = 1e9;
  let before = 0; // the work just before a rung was taken, to measure what it saved

  const note = (what) => { g.changes++; g.log.push(`${what} → scale ${g.scale.toFixed(2)}, level ${g.level}${g.cap ? `, cap ${g.cap}` : ''}`); if (g.log.length > 40) g.log.shift(); };
  const settleFor = (ms) => { settle = ms; hot = cool = 0; };
  const setScale = (scale, why) => { g.scale = scale; resize(); settleFor(900); note(why); };
  const setLevel = (level, why) => {
    const down = level > g.level;
    const rung = g.rungs[down ? g.level : level];
    if (down) before = g.work; else before = 0;
    g.level = level;
    rung.set(!down);
    settleFor(1200);
    measuring = down ? rung : null;
    note(`${why} ${rung.name}`);
  };
  let measuring = null;

  const target = () => Math.max(g.refresh || 16.7, g.cap ? 1000 / g.cap : 0);

  function down() {
    // was this the step up we just took? then it does not fit: stay under it for a while
    if (lastUp && sinceUp < 12000) {
      if (lastUp.kind === 'scale') { ceiling = lastUp.from; ceilingFor = backoff; } else { barLevel = backoff; }
      backoff = Math.min(600000, backoff * 2);
    }
    lastUp = null;
    // the GPU's share of the work goes with the pixels: go straight to the scale that should fit
    const want = g.scale * Math.sqrt(clamp(AIM / Math.max(g.load, 0.01), 0.45, 0.94));
    // far over (a heavy place swum into, a slow machine's first seconds): everything on the way to that scale
    // goes in one step, rather than a second of stutter for each
    // (judged against a fuller frame than the aim, so that a rung is not thrown away to be a little safer)
    const least = g.scale * Math.sqrt(clamp(0.86 / Math.max(g.load, 0.01), 0.45, 1));
    let jumped = false;
    while (g.level < g.rungs.length && least < floorAt(g.level) - 0.05) {
      g.level++; g.rungs[g.level - 1].set(false); jumped = true; note(`off ${g.rungs[g.level - 1].name}`);
    }
    const floor = floorAt(g.level);
    if (jumped || g.scale > floor + 0.01) return setScale(Math.max(floor, Math.min(g.scale, want)), 'down');
    if (g.level < g.rungs.length) return setLevel(g.level + 1, 'off');
    if (g.cap !== 30 && g.mean > 1000 / 50) { g.cap = 30; settleFor(1500); note('cap'); }
  }

  function up() {
    const t = target();
    // off the 30 fps cap first, if the work would fit in the screen's own frame
    if (g.cap === 30 && quality.fps !== 30 && g.work < FIT * Math.max(g.refresh || 16.7, quality.fps ? 1000 / quality.fps : 0)) {
      g.cap = quality.fps; lastUp = { kind: 'cap' }; sinceUp = 0; settleFor(1500); return note('uncap');
    }
    const limit = ceilingFor > 0 ? ceiling : 1;
    if (g.scale < limit - 0.01) {
      // as far up as should still fit, assuming (on the safe side) that all of the work goes with the pixels
      const want = Math.min(limit, g.scale * Math.sqrt(clamp(FIT / Math.max(g.load, 0.01), 1, 4)));
      if (want > g.scale * 1.04) { lastUp = { kind: 'scale', from: g.scale }; sinceUp = 0; return setScale(want, 'up'); }
      return;
    }
    if (g.level > 0 && barLevel <= 0 && g.scale >= limit - 0.01) {
      const rung = g.rungs[g.level - 1];
      // what it saved when it went, or a guess of a fifth of the frame if it was never measured
      const cost = rung.saved > 0 ? rung.saved * 1.2 : g.work * 0.2;
      if (g.work + cost < FIT * t) { lastUp = { kind: 'level' }; sinceUp = 0; setLevel(g.level - 1, 'on'); }
    }
  }

  /** Called once a frame drawn, at its start, with the time since the one before in ms. */
  g.frame = (ms) => {
    if (!g.on || ms > 250 || !(ms > 0)) return; // a hidden tab, a hitch while something loads: not the device's pace
    // no screen is slower than 60 Hz: a machine that never once makes 60 must not be taken for a 30 Hz screen
    g.refresh = Math.min(16.67, Math.max(4, g.refresh ? Math.min(g.refresh * 1.0005, ms) : ms));
    g.mean += (ms - g.mean) * (g.mean ? 0.06 : 1);
    ceilingFor -= ms; barLevel -= ms; sinceUp += ms;
    const t = target();
    // without the GPU's word for it, the pace of the frames is all there is: late frames mean too much work,
    // frames on time mean it fits (but not by how much, so steps up are small ones)
    if (!sensed) { g.work = g.mean > t * 1.2 ? g.mean : Math.min(g.work || t * 0.6, t * 0.6); }
    g.load = g.work / t;
    g.stats.seconds += ms / 1000;
    if (g.level >= Math.min(2, g.rungs.length) || g.scale < 0.72 || g.cap === 30 && quality.fps !== 30) g.stats.heavy += ms / 1000;
    else if (g.level === 0 && g.scale > 0.99 && g.load < 0.45) g.stats.light += ms / 1000;
    if (settle > 0) { settle -= ms; if (settle <= 0) { g.mean = 0; if (measuring) { measuring.saved = Math.max(0, before - g.work); measuring = null; } } return; }
    const late = g.mean > t * 1.2;
    // nearly full and frames beginning to slip is enough; nearly full with every frame on time is left alone
    if (late || g.load > HIGH && g.mean > t * 1.03) { hot += ms; cool = 0; } else if (g.load < (sensed ? 0.6 : 0.62) && g.mean < t * 1.07) { cool += ms; hot = 0; } else { hot = Math.max(0, hot - ms); cool = Math.max(0, cool - ms); }
    if (hot > (g.load > 1.3 ? 250 : 600)) { hot = 0; down(); } else if (cool > (sensed ? 5000 : 9000)) { cool = 0; up(); }
  };

  /** Called once the frame's work has been handed to the GPU, with the time the frame started (performance.now()). */
  g.submitted = (t0) => {
    if (!g.on || pending || !whenDone) return;
    pending = true;
    whenDone(() => {
      pending = false;
      const ms = performance.now() - t0;
      if (ms > 250) return;
      take(ms);
    });
  };
  // quick to see more work, slower to believe there is less: one light frame is not room to grow
  // (the first real reading replaces whatever the pace of the frames had suggested)
  const take = (ms) => { g.work += (ms - g.work) * (sensed && g.work ? (ms > g.work ? 0.2 : 0.06) : 1); sensed = true; };

  /** For tests: feed the work of a frame directly (ms), as if the GPU had reported it. */
  g.sense = (ms) => take(ms);

  g.set = (scale) => setScale(clamp(scale, 0.5, 1), 'set');
  g.summary = () => ({ tier, scale: +g.scale.toFixed(2), level: g.level, off: g.rungs.slice(0, g.level).map((r) => r.name), cap: g.cap, load: +g.load.toFixed(2), work: +g.work.toFixed(1), frame: +target().toFixed(1), sensed });
  /** Remember how this visit ran, for the choice of level next time. */
  g.learn = () => { if (g.on) learn(tier, g.stats); };
  return g;
}

/** Stores how a visit at `tier` ran. */
export function learn(tier, stats, store = safeStore()) {
  if (!store || stats.seconds < 40) return;
  let rec = read(store);
  const share = (v) => v / stats.seconds;
  const verdict = share(stats.heavy) > 0.5 ? -1 : share(stats.light) > 0.85 ? 1 : 0;
  rec = { tier, verdict, at: Date.now(), barred: rec?.barred ?? {} };
  // a level that proved too much is not gone back up to for a month
  if (verdict < 0) rec.barred[tier] = Date.now();
  try { store.setItem(KEY, JSON.stringify(rec)); } catch { /* private mode, storage full: guess again next time */ }
}

/**
 * The level to run at this visit: last visit's, one lower if it struggled there, one higher if it never
 * came near its limit (and that higher level has not already proved too much); the guess, if nothing is known.
 */
export function pick(guess, { touch = false, store = safeStore(), now = Date.now() } = {}) {
  const rec = store && read(store);
  if (!rec || !ORDER.includes(rec.tier)) return guess;
  const top = touch ? 'high' : 'ultra';
  let i = ORDER.indexOf(rec.tier);
  if (rec.verdict < 0) i--;
  else if (rec.verdict > 0) {
    const next = ORDER[i + 1];
    if (next && !(rec.barred?.[next] > now - 30 * 864e5)) i++;
  }
  return ORDER[clamp(i, 0, ORDER.indexOf(top))];
}

function read(store) {
  try { return JSON.parse(store.getItem(KEY) ?? 'null'); } catch { return null; }
}
function safeStore() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
