// Live sound: starts on your first click, key or touch (browsers require it), then turns the game into a scene
// for the soundscape every frame: above or below the water and how deep, where you are (the reef, the deep
// blue, a beach, under the trees, up a mountain, in the boat), the nearest shore, the boat, and the weather.
// Anything missing (no weather yet, no boat) reads as calm and absent.
//
//   const audio = createLiveAudio({ swimmer, camera, fishes, weather, boat, island, quality })
//   audio.toggle() / audio.muted          sound on and off (M, the speaker button); remembered
//   audio.state                           'none' until the first gesture, then the AudioContext's state
//   audio.setLevel('music' | 'effects' | 'master', 0..1) / audio.levels   remembered
//   audio.update(dt, time)                once a frame
//   audio.stats() / audio.scene / audio.sound   for tests
//
// The scene's fields (all optional; see soundscape.js):
//   under 0/1, depth (m below the surface), speed (m/s), state ('under' | 'float' | 'land' | 'boat'), wading,
//   reef / deep (0..1: over coral, over the open deep), shore (m to the nearest waterline), shorePan (-1..1),
//   land, woods (0..1 in under the trees), open (a glade or path), mountain (0..1 up a high island), altitude,
//   kind (the island's), ground ('sand' | 'leaves' | 'rock' | 'wood'), boat (aboard 0/1), boatSpeed,
//   boatLoad (0..1), boatDist, boatPan, boatRunning, weather { rain, cloud, storm, wet, sea, wind, windLocal,
//   gust, gustiness, windPan }, abyss (0..1 into the dark), threat, heart, hurt, black (0..1: the creature, life/
//   abyss.js), creatureDist, creaturePan.
import { createSoundscape } from './soundscape.js';
import { waveHeight } from '../world/waves.js';
import { clamp, smooth } from '../core/noise.js';
import { landAt, floorAt, islandAt, ISLANDS } from '../world/archipelago.js';
import { biomeAt, coastline } from '../world/isle-shape.js';
import { HOME } from '../world/layout.js';
import { SEED } from '../core/config.js';

const KEY = 'coral-reef:';
const loadStored = (k, d) => { try { const v = localStorage.getItem(KEY + k); return v === null ? d : v; } catch { return d; } };
const saveStored = (k, v) => { try { localStorage.setItem(KEY + k, String(v)); } catch { /* private mode */ } };

export function createLiveAudio({ swimmer, camera, fishes = null, weather = null, boat = null, island = null, deep = null, quality = null, context = null, output = null, seed = SEED } = {}) {
  let ctx = null, sound = null;
  // the player's settings are remembered between visits; a context handed in (a test, the film) starts clean
  const load = context ? (k, d) => d : loadStored, save = context ? () => {} : saveStored;
  let muted = load('muted', '0') === '1';
  const levels = { music: Number(load('music', 0.8)), effects: Number(load('effects', 0.9)), master: Number(load('master', 1)) };
  for (const k in levels) if (!Number.isFinite(levels[k])) levels[k] = k === 'master' ? 1 : 0.8;
  const tier = clamp(Math.round(quality?.audio ?? 2), 0, 2);
  // the others may arrive later (main.js builds them in its own order): look them up when needed
  const W = () => weather ?? globalThis.window?.__reef?.weather ?? null;
  const BOAT = () => boat ?? globalThis.window?.__reef?.boat ?? null;
  const ISLE = () => island ?? globalThis.window?.__reef?.island ?? null;
  const DEEP = () => deep ?? globalThis.window?.__reef?.deep ?? null;

  function start() {
    if (muted) return;
    if (ctx) {
      if (!context && ctx.state === 'suspended' && !hidden()) ctx.resume();
      return;
    }
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!context && !AC) return;
    ctx = context ? context() : new AC({ latencyHint: 'balanced' });
    sound = createSoundscape(ctx, { seed, tier, output: output?.(ctx) ?? null, log: !!context });
    for (const k in levels) sound.setLevel(k, levels[k]);
    sense(0, 0, true);
    sound.update(ctx.currentTime, scene);
    if (!context) ctx.resume?.();
    hookWeather();
  }
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  // an offline context (the tests) reports 'suspended' while it waits for us between steps
  const running = () => !!sound && (context ? true : ctx.state === 'running');

  // ---------------------------------------------------------------------------------- the scene
  const scene = {
    under: 1, depth: 3, speed: 0, state: 'under', wading: 0, reef: 1, deep: 0, shore: 60, shorePan: 0,
    land: 0, woods: 0, open: 0, mountain: 0, altitude: 0, kind: 'home', ground: 'sand',
    boat: 0, boatSpeed: 0, boatLoad: 0, boatDist: 1e4, boatPan: 0, boatRunning: 0,
    weather: { rain: 0, cloud: 0.15, storm: 0, wet: 0, sea: 0.1, wind: 3.5, windLocal: 3.5, gust: 0.5, gustiness: 0.3, windPan: 0 },
    abyss: 0, threat: 0, heart: 0, hurt: 0, black: 0, creatureDist: 1e4, creaturePan: 0,
  };
  const fwd = { x: 0, y: 0, z: -1 }, wind = {};
  let placeIn = 0, lastBoatSpeed = 0, load01 = 0;
  /** -1 (left) .. 1 (right) of a world point, seen from the camera. */
  function panTo(x, z) {
    const p = camera.position;
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz) || 1;
    // the camera's right on the ground: (-forward.z, forward.x)
    const rx = -fwd.z, rz = fwd.x, rl = Math.hypot(rx, rz) || 1;
    return clamp((dx * rx + dz * rz) / (d * rl), -1, 1);
  }

  function place() {
    const p = camera.position;
    const isle = islandAt(p.x, p.z);
    const floor = floorAt(p.x, p.z);
    // the nearest waterline: along the radial of the island you are on or near, else the nearest island's
    let best = isle, bestD = Infinity, bestA = 0;
    for (const i of isle ? [isle] : ISLANDS) {
      const a = Math.atan2(p.z - i.z, p.x - i.x), d = Math.hypot(p.x - i.x, p.z - i.z) - coastline(a, i);
      if (Math.abs(d) < Math.abs(bestD)) { best = i; bestD = d; bestA = a; }
    }
    if (best) {
      scene.shore = Math.abs(bestD);
      const c = coastline(bestA, best);
      scene.shorePan = panTo(best.x + Math.cos(bestA) * c, best.z + Math.sin(bestA) * c);
    } else { scene.shore = 1e4; scene.shorePan = 0; }
    scene.kind = isle ? isle.kind : best && scene.shore < 400 ? best.kind : null;
    // over coral: the home reef, or the shallow skirt of another island; the deep: open water far down
    const homeD = Math.hypot(p.x - HOME.x, p.z - HOME.z);
    const shallow = smooth(-26, -12, floor) * (1 - smooth(-1.2, 0.3, floor));
    scene.reef = Math.max(1 - smooth(140, 260, homeD), isle && isle.kind !== 'home' ? shallow * 0.85 : 0);
    scene.deep = smooth(-14, -24, floor) * (1 - scene.reef) * (isle ? smooth(20, 80, -bestD) : 1);
    // ashore: how far in under the trees, how open, how high
    const onLand = swimmer.state === 'land';
    scene.land = onLand ? 1 : 0;
    if (onLand && isle) {
      const b = biomeAt(p.x, p.z, isle);
      scene.woods = clamp((b.inland + 2) / 14);
      scene.open = b.open ?? 0;
      scene.altitude = Math.max(0, b.y);
      scene.mountain = isle.high ? smooth(30, 110, b.y) : 0;
      const deck = ISLE()?.deckAt?.(p.x, p.z) ?? -Infinity;
      const feet = (swimmer.position?.y ?? p.y) - 1.68;
      scene.ground = deck > -1e6 && Math.abs(feet - deck) < 0.5 ? 'wood'
        : isle.high && b.y > 70 && b.inland > 0 && (b.open ?? 0) > 0.4 ? 'rock'
          : b.inland < 0 ? 'sand' : 'leaves';
      scene.wetSand = b.s < 4;
    } else {
      scene.woods = 0; scene.open = 0; scene.altitude = 0; scene.mountain = 0; scene.wetSand = false;
      scene.ground = 'sand';
    }
  }

  function sense(dt, time, now = false) {
    const p = camera.position;
    // where the camera looks, on the ground (its world matrix is from the frame before: near enough)
    const e = camera.matrixWorld?.elements;
    if (e) { fwd.x = -e[8]; fwd.z = -e[10]; }
    const wy = waveHeight(p.x, p.z, time);
    scene.under = p.y < wy ? 1 : 0;
    scene.depth = Math.max(0, wy - p.y);
    scene.speed = swimmer.velocity?.length?.() ?? 0;
    scene.state = swimmer.state ?? (scene.under ? 'under' : 'float');
    scene.wading = swimmer.wading ?? 0;
    placeIn -= dt;
    if (placeIn <= 0 || now) { placeIn = 0.25; place(); }
    // the boat: aboard, or heard from where it is when it is under way
    const B = BOAT();
    const riding = !!(swimmer.mount && (B ? B.riding !== false : true));
    const bs = Math.abs(B?.speed ?? swimmer.mount?.speed ?? 0);
    scene.boat = riding ? 1 : 0;
    scene.boatSpeed = bs;
    const accel = dt > 0 ? (bs - lastBoatSpeed) / dt : 0;
    lastBoatSpeed = bs;
    load01 += (clamp(0.2 * clamp(bs / 25) + Math.max(0, accel) / 4) - load01) * (1 - Math.exp(-dt / 0.5));
    scene.boatLoad = riding ? load01 : 0;
    if (B?.position) {
      scene.boatDist = Math.hypot(B.position.x - p.x, B.position.z - p.z);
      scene.boatPan = panTo(B.position.x, B.position.z);
      scene.boatRunning = riding || B.coming || bs > 0.4 ? 1 : 0;
    } else { scene.boatDist = 1e4; scene.boatRunning = riding ? 1 : 0; }
    // the deep, and what is down there with you (fx/deep.js, life/abyss.js)
    const dp = DEEP(), c = dp?.creature?.state;
    scene.abyss = clamp((scene.depth - 40) / 140) * scene.under;
    scene.threat = c ? c.threat : 0;
    scene.heart = c ? c.heart : 0;
    scene.hurt = c ? c.hurt : 0;
    scene.black = c ? c.black : 0;
    scene.creatureDist = c && c.phase !== 'absent' ? c.dist : 1e4;
    scene.creaturePan = c ? c.pan : 0;
    // the weather, read defensively
    const wx = W(), st = wx?.state, w = scene.weather;
    if (st) {
      w.rain = st.rain ?? 0; w.cloud = st.cloud ?? 0.15; w.storm = st.storm ?? 0; w.wet = st.wet ?? 0; w.sea = st.sea ?? 0.1;
      w.wind = st.wind?.speed ?? 3.5; w.gustiness = st.gustiness ?? 0.3;
      if (typeof wx.windAt === 'function') { wx.windAt(p.x, p.z, wind); w.windLocal = wind.speed ?? w.wind; w.gust = wind.gust ?? 0.5; }
      else { w.windLocal = w.wind; w.gust = st.gust ?? 0.5; }
      // the wind comes from upwind: pan toward where it blows from
      const sx = st.wind?.x ?? 0, sz = st.wind?.z ?? 0;
      w.windPan = sx || sz ? panTo(p.x - sx * 100, p.z - sz * 100) : 0;
    }
  }

  // ---------------------------------------------------------------------------------- events
  let hooked = false, deepHooked = false;
  function hookWeather() {
    const wx = W();
    if (hooked || !wx?.on) return;
    hooked = true;
    try {
      wx.on('thunder', (d) => { if (!muted && running()) sound.events.thunder(ctx.currentTime + 0.02, d ?? {}); });
    } catch { /* an older weather without events */ }
  }
  /** The torch, and everything the creature does. */
  const ABYSS = { call: 'abyssCall', click: 'abyssClick', near: 'abyssNear', snap: 'abyssSnap', windup: 'abyssWindup', strike: 'abyssStrike', hit: 'abyssHit', recoil: 'abyssRecoil', blackout: 'abyssBlackout', wake: 'wake' };
  function hookDeep() {
    const dp = DEEP();
    if (deepHooked || !dp?.on) return;
    deepHooked = true;
    dp.on((type, data = {}) => {
      if (muted || !running()) return;
      const t = ctx.currentTime + 0.01, E = sound.events;
      if (type === 'torch') E.torch?.(t, data.on);
      else if (ABYSS[type]) E[ABYSS[type]]?.(t, data);
    });
  }

  swimmer?.on?.((type, data = {}) => {
    if (type === 'gesture') start();
    if (muted || !running()) return;
    const t = ctx.currentTime + 0.01;
    const E = sound.events;
    const wet = scene.weather.wet;
    const ground = () => (data.wet ? 'water' : scene.ground);
    const opts = { wet: Math.max(wet, scene.ground === 'sand' && scene.wetSand ? 0.8 : 0), depth: data.depth ?? 0 };
    if (type === 'breach') E.breach(t, clamp(data.speed / 3, 0.5, 1));
    else if (type === 'surface') E.surface(t);
    else if (type === 'splashdown') E.splashdown(t, data.speed / 2.5);
    else if (type === 'dive') E.dive(t);
    else if (type === 'breath') { E.breath(t); E.regulator?.(t, scene.depth, scene.heart); }
    else if (type === 'step') E.step(t, ground(), data.run ? 0.9 : 0.6, opts);
    else if (type === 'landed') E.landed(t, ground(), clamp(data.speed / 5, 0.5, 1.3), opts);
  });
  BOAT()?.on?.((type) => {
    if (muted || !running()) return;
    if (type === 'board' || type === 'leave') sound.events.board(ctx.currentTime + 0.01);
  });
  const resume = () => { if (!context && ctx?.state === 'suspended' && !muted && !hidden()) ctx.resume(); };
  if (typeof addEventListener === 'function' && !context) {
    // browsers that only unlock audio on pointer or key release
    for (const name of ['pointerup', 'keydown', 'touchend']) addEventListener(name, resume);
    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (document.hidden) ctx.suspend?.();
      else resume();
    });
  }

  const bites = [];
  fishes?.onBite?.((at) => bites.push(at.clone()));

  let kick = 0, suspendTimer = null, faulted = false;
  return {
    get muted() { return muted; },
    /** 'none' until the first gesture, then the AudioContext's own state (tests read it). */
    get state() { return ctx ? ctx.state : 'none'; },
    toggle() {
      muted = !muted;
      save('muted', muted ? '1' : '0');
      clearTimeout(suspendTimer);
      if (!muted) {
        start();
        resume();
      }
      sound?.setMuted(muted);
      // silent is free: once faded, the whole graph stops
      if (muted && ctx) suspendTimer = setTimeout(() => { if (muted && ctx.state === 'running' && !context) ctx.suspend(); }, 300);
      return muted;
    },
    /** Music, effects or everything, 0..1 (felt as the square). Remembered between visits. */
    setLevel(name, v) {
      if (!(name in levels)) throw new Error(`no level '${name}' (music, effects, master)`);
      levels[name] = clamp(Number(v) || 0);
      save(name, levels[name]);
      sound?.setLevel(name, levels[name]);
      return levels[name];
    },
    get levels() { return { ...levels }; },
    get scene() { return scene; },
    get sound() { return sound; },
    get context() { return ctx; },
    start,
    stats: () => (sound ? sound.stats() : null),
    update(dt, time) {
      if (!running()) {
        bites.length = 0;
        return;
      }
      if (!hooked) hookWeather();
      if (!deepHooked) hookDeep();
      const t = ctx.currentTime;
      // sound must never take the frame down with it: a fault is reported once and the frame goes on
      try {
        sense(dt, time);
        sound.update(t, scene);
        sound.schedule(t + 1.6);
      } catch (e) {
        if (!faulted) { faulted = true; console.error('[audio]', e); }
        return;
      }
      if (scene.under && scene.speed > 0.7) {
        kick -= dt;
        if (kick <= 0) {
          kick = 1.15 - clamp(scene.speed / 4) * 0.5;
          sound.events.stroke(t, clamp(scene.speed / 2));
        }
      }
      for (const at of bites) {
        const d = at.distanceTo(camera.position);
        if (d < 7 && scene.under) sound.events.crunch(t + 0.02, 1 / (1 + d * d * 0.2), panTo(at.x, at.z) * 0.7);
      }
      bites.length = 0;
    },
  };
}
