// The sound lab, run inside a page by scripts/audio.mjs: scripted scenes played through the real live audio
// (src/audio/live.js, with its sensing of the real archipelago) into an OfflineAudioContext, stepped like the
// game loop with suspend/resume, then measured (scripts/audio-measure.js). Four channels come out of each
// render: the final mix (L, R), and before the limiter the music and the world (ambience + effects), each
// summed to mono. The swimmer, camera, boat and weather are stand-ins moved by each scene's script; the
// storm scene uses the real world/weather.js when it loads.
import { Vector3, PerspectiveCamera } from 'three/webgpu';
import { createLiveAudio } from '/src/audio/live.js';
import { ISLANDS, DEEPS, floorAt, islandAt } from '/src/world/archipelago.js';
import { coastline } from '/src/world/isle-shape.js';
import { HOME } from '/src/world/layout.js';
import { waveHeight } from '/src/world/waves.js';
import * as M from '/scripts/audio-measure.js';

const RATE = 48000;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------------- stand-ins
function mockWeather() {
  const listeners = new Map();
  const state = { wind: { x: 3.5, z: 0, speed: 3.5, angle: 0 }, gust: 0.5, gustiness: 0.3, rain: 0, cloud: 0.15, storm: 0, wet: 0, sea: 0.1, visibility: 1 };
  let clock = 0;
  const pending = [];
  const emit = (type, data) => { for (const fn of listeners.get(type) ?? []) fn(data); };
  const api = {
    state, mock: true,
    windAt(x, z, out = {}) {
      const g = 0.5 + 0.45 * Math.sin(clock * 0.41 + x * 0.013) * Math.sin(clock * 0.17 + z * 0.011 + 1.3);
      const k = 1 + state.gustiness * (g * 1.5 - 0.55);
      out.x = state.wind.x * k; out.z = state.wind.z * k; out.speed = state.wind.speed * k; out.gust = g;
      return out;
    },
    on(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); return () => listeners.get(type).delete(fn); },
    set(v) {
      for (const k of ['rain', 'cloud', 'storm', 'wet', 'sea', 'gustiness']) if (v[k] !== undefined) state[k] = v[k];
      if (v.wind !== undefined) { state.wind.speed = v.wind; state.wind.x = Math.cos(state.wind.angle) * v.wind; state.wind.z = Math.sin(state.wind.angle) * v.wind; }
    },
    /** Lightning now, at `distance` m; its thunder arrives distance / 343 s later, as the real weather does it. */
    strike(distance, pan = 0) {
      const intensity = Math.min(1, 1.3 / (1 + distance / 1300));
      emit('lightning', { distance, bearing: 0, intensity, delay: distance / 343 });
      pending.push({ at: clock + distance / 343, data: { distance, pan, intensity } });
    },
    update(dt) {
      clock += dt;
      for (let i = pending.length - 1; i >= 0; i--) if (clock >= pending[i].at) { emit('thunder', pending[i].data); pending.splice(i, 1); }
    },
  };
  return api;
}

/** A stand-in for fx/deep.js: what the creature (life/abyss.js) is doing, and its events. */
function mockDeep() {
  const listeners = [];
  const state = { phase: 'absent', threat: 0, heart: 0, hurt: 0, black: 0, dist: 1e4, pan: 0 };
  return {
    creature: { state },
    on(cb) { listeners.push(cb); },
    emit(type, data = {}) { for (const fn of listeners) fn(type, data); },
    set(v) { Object.assign(state, v); },
  };
}

function makeWorld(weather) {
  const listeners = [];
  const swimmer = {
    position: new Vector3(), velocity: new Vector3(), state: 'under', wading: 0, mount: null,
    on(fn) { listeners.push(fn); },
    emit(type, data = {}) { for (const fn of listeners) fn(type, data); },
  };
  const camera = new PerspectiveCamera(62, 1.6, 0.1, 4500);
  const boatListeners = [];
  const boat = {
    position: new Vector3(1e4, 0, 1e4), speed: 0, coming: false,
    get riding() { return !!swimmer.mount; },
    on(fn) { boatListeners.push(fn); },
    emit(type) { for (const fn of boatListeners) fn(type, {}); },
  };
  const w = { swimmer, camera, boat, weather, deep: mockDeep(), time: 8, odo: 0, yaw: 0 };
  /** Put the eye at x, y, z looking along yaw (0 = -z); speed for the swimmer's velocity. */
  w.pose = (x, y, z, yaw, speed = 0) => {
    const dx = x - swimmer.position.x, dz = z - swimmer.position.z;
    camera.position.set(x, y, z);
    camera.rotation.set(0, yaw, 0);
    camera.updateMatrixWorld();
    swimmer.velocity.set(-Math.sin(yaw) * speed, 0, -Math.cos(yaw) * speed);
    swimmer.position.set(x, y, z);
    w.yaw = yaw;
    return Math.hypot(dx, dz);
  };
  /** Afloat, under (depth m), ashore (eyes 1.68 m up) at x, z: sets the state, wading and the eye. */
  w.at = (x, z, how, yaw, speed = 0, depth = 3) => {
    const wy = waveHeight(x, z, w.time);
    const floor = floorAt(x, z);
    swimmer.mount = null;
    if (how === 'under') { swimmer.state = 'under'; swimmer.wading = 0; return w.pose(x, Math.max(floor + 0.6, wy - depth), z, yaw, speed); }
    if (how === 'float') { swimmer.state = 'float'; swimmer.wading = 0; return w.pose(x, wy + 0.28, z, yaw, speed); }
    swimmer.state = 'land';
    swimmer.wading = Math.max(0, Math.min(1, (wy - floor) / 1.1));
    const moved = w.pose(x, Math.max(floor, wy - 0.9) + 1.68, z, yaw, speed);
    // a footfall every 0.82 m (1.55 running), as the swimmer does
    w.odo += moved;
    if (w.odo > (speed > 3 ? 1.55 : 0.82)) { w.odo = 0; swimmer.emit('step', { wet: floor < wy + 0.05, depth: Math.max(0, wy - floor), run: speed > 3 }); }
    return moved;
  };
  /** In the boat at x, z, going `speed`. */
  w.aboard = (x, z, yaw, speed) => {
    const vehicle = swimmer.mount ?? { speed: 0 };
    vehicle.speed = speed;
    swimmer.mount = vehicle;
    swimmer.state = 'boat';
    boat.speed = speed;
    boat.position.set(x, 0, z);
    return w.pose(x, waveHeight(x, z, w.time) + 1.95, z, yaw, 0);
  };
  return w;
}

// ---------------------------------------------------------------------------------- places
const yawToward = (x0, z0, x1, z1) => Math.atan2(-(x1 - x0), -(z1 - z0));
const JUNGLE = ISLANDS.find((i) => i.kind === 'jungle' && !i.high) ?? ISLANDS[1];
const HIGH = ISLANDS.find((i) => i.high) ?? JUNGLE;
const CAY = ISLANDS.find((i) => i.kind === 'cay') ?? ISLANDS[0];
const HOMEISLE = ISLANDS[0];
const facing = (isle) => Math.atan2(HOME.z - isle.z, HOME.x - isle.x);
/** A point at angle a, `off` m out from the waterline (negative: inland). */
const shore = (isle, a, off) => { const d = coastline(a, isle) + off; return { x: isle.x + Math.cos(a) * d, z: isle.z + Math.sin(a) * d }; };
const DEEP = (() => {
  for (let r = 700; r < 2200; r += 50) for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2, x = HOME.x + Math.cos(a) * r, z = HOME.z + Math.sin(a) * r;
    if (!islandAt(x, z) && floorAt(x, z) < -28 && !islandAt(x + Math.cos(a) * 80, z + Math.sin(a) * 80)) return { x, z, a };
  }
  return { x: HOME.x + 1500, z: HOME.z, a: 0 };
})();
const PEAK = (() => {
  let best = { x: HIGH.x, z: HIGH.z, y: -1 };
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    for (let d = 20; d < HIGH.r; d += 15) {
      const x = HIGH.x + Math.cos(a) * d, z = HIGH.z + Math.sin(a) * d, y = floorAt(x, z);
      if (y > best.y && y < 160) best = { x, z, y };
    }
  }
  return best;
})();

// ---------------------------------------------------------------------------------- scenes
// step(w, t, dt): move the stand-ins for time t. Optional: weather ('mock' | 'real'), controls(audio, t),
// marks (labels on the spectrogram).
const SCENES = {
  reef: {
    seconds: 60, note: 'under water at the home reef, swimming slowly round it, breathing out now and then',
    step(w, t) {
      const a = t * 0.05, x = HOME.x + Math.cos(a) * 22, z = HOME.z + Math.sin(a) * 22;
      w.at(x, z, 'under', yawToward(x, z, x - Math.sin(a), z + Math.cos(a)), 1.1 + 0.4 * Math.sin(t * 0.3), 3.5 + Math.sin(t * 0.11));
      if (Math.abs(t % 7 - 3) < 1 / 60) w.swimmer.emit('breath', {});
    },
  },
  deep: {
    seconds: 45, note: 'in the open blue far from any island, 9 m down over 30 m of water',
    step(w, t) {
      const x = DEEP.x + Math.cos(DEEP.a) * t * 0.9, z = DEEP.z + Math.sin(DEEP.a) * t * 0.9;
      w.at(x, z, 'under', yawToward(DEEP.x, DEEP.z, x + Math.cos(DEEP.a), z + Math.sin(DEEP.a)), 0.9, 9);
    },
  },
  crossing: {
    seconds: 32, note: 'afloat, dive, swim, breach, afloat, dive, surface gently: the water surface crossed four times',
    marks: [{ t: 6, label: 'dive' }, { t: 14, label: 'breach' }, { t: 21, label: 'dive' }, { t: 27, label: 'surface' }],
    step(w, t) {
      const a = facing(HOMEISLE), p = shore(HOMEISLE, a, 55 - t * 0.6), yaw = yawToward(p.x, p.z, HOMEISLE.x, HOMEISLE.z);
      const depth = t < 6 ? 0 : t < 14 ? Math.min(3, (t - 6) * 2) : t < 15.2 ? 3 - (t - 14) * 2.5 : t < 21 ? 0 : t < 27 ? Math.min(2.5, (t - 21) * 2) : 0;
      const was = w.swimmer.state;
      w.at(p.x, p.z, depth > 0.05 ? 'under' : 'float', yaw, depth > 0 ? 1.3 : 0.3, depth);
      if (was !== 'under' && w.swimmer.state === 'under') w.swimmer.emit('dive', {});
      if (was === 'under' && w.swimmer.state !== 'under') w.swimmer.emit(t < 20 ? 'breach' : 'surface', { speed: t < 20 ? 2.6 : 0.3 });
    },
  },
  beach: {
    seconds: 70, note: 'swim in to a jungle island, stand up in the shallows, walk up the beach and in under the trees',
    marks: [{ t: 0, label: 'afloat' }],
    step(w, t) {
      const a = facing(JUNGLE);
      const off = t < 14 ? 22 - t * 1.25 : 22 - 14 * 1.25 - (t - 14) * 1.4;
      const p = shore(JUNGLE, a, off), yaw = yawToward(p.x, p.z, JUNGLE.x, JUNGLE.z);
      const floor = floorAt(p.x, p.z);
      w.at(p.x, p.z, floor > -1.1 ? 'land' : 'float', yaw, floor > -1.1 ? 1.4 : 1.2);
      w.weather.set({ wind: 5.5, cloud: 0.3 });
    },
  },
  mountain: {
    seconds: 45, note: `walking slowly round a height on the high island (${Math.round(PEAK.y)} m up) in a fresh breeze`,
    step(w, t) {
      const a = t * 0.04, x = PEAK.x + Math.cos(a) * 14, z = PEAK.z + Math.sin(a) * 14;
      w.at(x, z, 'land', yawToward(x, z, x - Math.sin(a), z + Math.cos(a)), 0.9);
      w.weather.set({ wind: 9.5, gustiness: 0.5, cloud: 0.3 });
    },
  },
  boat: {
    seconds: 55, note: 'in the boat: idle, throttle open to full speed, cruise, throttle off, coast',
    marks: [{ t: 3, label: 'throttle' }, { t: 38, label: 'off' }],
    step(w, t) {
      const v = t < 3 ? 0 : t < 18 ? 30 * smooth(3, 18, t) : t < 38 ? 30 : t < 46 ? lerp(30, 8, smooth(38, 46, t)) : lerp(8, 2, smooth(46, 55, t));
      w.odoBoat = (w.odoBoat ?? 0) + v / 30;
      const x = DEEP.x + Math.cos(DEEP.a) * w.odoBoat, z = DEEP.z + Math.sin(DEEP.a) * w.odoBoat;
      w.aboard(x, z, yawToward(x, z, x + Math.cos(DEEP.a), z + Math.sin(DEEP.a)), v);
      w.weather.set({ wind: 8, sea: 0.35 });
    },
  },
  storm: {
    seconds: 170, weather: 'real', note: 'standing at the top of a beach as a thunderstorm builds over 70 s, holds, and clears from 110 s',
    marks: [{ t: 0, label: 'storm called' }, { t: 70, label: 'full' }, { t: 110, label: 'clearing' }],
    setup(w) { w.weather.set?.('storm', { blend: 70, hold: 110 }); },
    step(w, t) {
      const a = facing(CAY) + 0.4, p = shore(CAY, a, -(CAY.beach ?? 12) - 1 - Math.sin(t * 0.05) * 2);
      w.at(p.x, p.z, 'land', yawToward(p.x, p.z, CAY.x, CAY.z) + Math.PI, Math.abs(Math.cos(t * 0.05)) * 0.2);
      if (w.weather.mock) {
        const k = smooth(0, 70, t) * (1 - smooth(110, 170, t));
        w.weather.set({ storm: k, rain: k, cloud: 0.15 + 0.85 * smooth(0, 50, t) * (1 - smooth(120, 170, t)), wind: 3.5 + 13.5 * k, sea: 0.1 + 0.8 * k, wet: Math.min(1, t / 60), gustiness: 0.3 + 0.4 * k });
        if (k > 0.3 && Math.abs(t % 13 - 5) < 1 / 60) w.weather.strike(600 + ((t * 977) % 5000), Math.sin(t));
      }
    },
  },
  thunder: {
    seconds: 60, note: 'three strikes, at 600 m, 2.5 km and 6.5 km (thunder after distance / 343 s), no rain', quiet: true,
    strikes: [{ at: 1, d: 600, pan: -0.6 }, { at: 12, d: 2500, pan: 0.4 }, { at: 25, d: 6500, pan: 0 }],
    step(w, t, dt) {
      const a = facing(CAY), p = shore(CAY, a, -4);
      w.at(p.x, p.z, 'land', yawToward(p.x, p.z, CAY.x, CAY.z) + Math.PI, 0);
      w.weather.set({ cloud: 0.9, wind: 6 });
      for (const s of this.strikes) if (Math.abs(t - s.at) < dt / 2) w.weather.strike(s.d, s.pan);
    },
  },
  controls: {
    seconds: 30, note: 'music to 0 at 14 s and back at 17; effects to 0 at 20 and back at 23; mute at 25, unmute at 27',
    step(w, t) { SCENES.reef.step(w, t + 20); },
    controls(audio, t, dt) {
      const at = (s) => Math.abs(t - s) < dt / 2;
      if (at(14)) audio.setLevel('music', 0);
      if (at(17)) audio.setLevel('music', 0.8);
      if (at(20)) audio.setLevel('effects', 0);
      if (at(23)) audio.setLevel('effects', 0.9);
      if (at(25)) audio.toggle();
      if (at(27)) audio.toggle();
    },
  },
  session: {
    seconds: 300, channels: 2, step60: true, note: 'five minutes: the reef, up, the boat to the jungle island, ashore into the trees as a shower passes, back out, a swim',
    marks: [{ t: 0, label: 'reef' }, { t: 50, label: 'up' }, { t: 58, label: 'boat' }, { t: 120, label: 'ashore' }, { t: 150, label: 'shower' }, { t: 215, label: 'back' }, { t: 262, label: 'dive' }],
    step(w, t) {
      const a = facing(JUNGLE);
      const landing = shore(JUNGLE, a, 30);
      if (t < 50) SCENES.reef.step(w, t);
      else if (t < 58) { const p = w.camera.position; w.at(p.x, p.z, 'float', w.yaw, 0.3); if (t - 50 < 1 / 60) w.swimmer.emit('breach', { speed: 2.4 }); }
      else if (t < 120) {
        const p0 = w.boatFrom ??= { x: w.camera.position.x, z: w.camera.position.z };
        const k = smooth(58, 116, t), x = lerp(p0.x, landing.x, k), z = lerp(p0.z, landing.z, k);
        const speed = Math.hypot(landing.x - p0.x, landing.z - p0.z) / 58 * 1.6 * Math.sin(Math.PI * k);
        w.aboard(x, z, yawToward(p0.x, p0.z, landing.x, landing.z), speed);
        if (t - 58 < 1 / 60) w.boat.emit('board');
      } else if (t < 215) {
        if (t - 120 < 1 / 60) { w.boat.emit('leave'); w.boat.speed = 0; }
        const off = t < 128 ? lerp(30, 8, (t - 120) / 8) : 8 - (t - 128) * 1.2;
        const p = shore(JUNGLE, a, Math.max(-75, off));
        const floor = floorAt(p.x, p.z);
        w.at(p.x, p.z, floor > -1.1 ? 'land' : 'float', yawToward(p.x, p.z, JUNGLE.x, JUNGLE.z), 1.3);
      } else if (t < 262) {
        const p = shore(JUNGLE, a, -75 + (t - 215) * 1.6);
        const floor = floorAt(p.x, p.z);
        w.at(p.x, p.z, floor > -1.1 ? 'land' : 'float', yawToward(JUNGLE.x, JUNGLE.z, p.x, p.z), 1.4);
      } else {
        const p = shore(JUNGLE, a, -75 + 47 * 1.6 + (t - 262) * 1.2);
        w.at(p.x, p.z, 'under', yawToward(JUNGLE.x, JUNGLE.z, p.x, p.z), 1.2, Math.min(4, (t - 262) * 1.5));
        if (t - 262 < 1 / 60) w.swimmer.emit('dive', {});
      }
      const shower = smooth(150, 168, t) * (1 - smooth(200, 218, t));
      w.weather.set({ rain: 0.6 * shower, cloud: 0.2 + 0.7 * smooth(140, 165, t) * (1 - smooth(210, 240, t)), storm: 0.3 * shower, wind: 4 + 6 * shower, wet: Math.min(1, Math.max(w.weather.state.wet - 0.002, shower)), sea: 0.15 + 0.2 * shower });
      if (Math.abs(t - 182) < 1 / 120) w.weather.strike(3200, 0.5);
    },
  },
  tier0: { seconds: 30, tier: 0, note: 'the reef again on the lowest tier (phones)', step(w, t) { SCENES.reef.step(w, t); } },
  // the deep (audio/abyss-sound.js): the reef's chatter gone, the pressure, far calls, your own breathing
  twilight: {
    seconds: 50, note: 'drifting at 80 m in the twilight over deep water, breathing out every 6 s',
    step(w, t) { abyssAt(w, t, 80); if (Math.abs(t % 6 - 2) < 1 / 60) w.swimmer.emit('breath', {}); },
  },
  abyss: {
    seconds: 70, note: 'hanging at 220 m in the dark, breathing out every 6.5 s',
    step(w, t) { abyssAt(w, t, 220); if (Math.abs(t % 6.5 - 2) < 1 / 60) w.swimmer.emit('breath', {}); },
  },
  attack: {
    seconds: 56, note: 'at 150 m: quiet; then something calls, circles clicking, goes by close, goes round behind, strikes; the blackout; coming to at the surface',
    marks: [{ t: 16, label: 'call' }, { t: 23, label: 'stalk' }, { t: 29, label: 'pass' }, { t: 34, label: 'windup' }, { t: 37, label: 'strike' }, { t: 38.2, label: 'hit' }, { t: 39.3, label: 'dark' }, { t: 41, label: 'surface' }],
    step(w, t, dt) {
      const at = (x) => Math.abs(t - x) < dt / 2;
      const D = w.deep;
      if (t < 41) {
        abyssAt(w, t, 150);
        if (Math.abs(t % 5.5 - 2) < 1 / 60) w.swimmer.emit('breath', {});
      } else {
        const p = w.camera.position;
        w.at(p.x, p.z, 'float', w.yaw, 0);
      }
      const phase = t < 16 ? 'absent' : t < 23 ? 'presence' : t < 29 ? 'stalk' : t < 31 ? 'pass' : t < 34 ? 'stalk' : t < 37 ? 'windup' : t < 38.2 ? 'strike' : t < 39.3 ? 'drag' : t < 41 ? 'blackout' : 'absent';
      const threat = { absent: 0, presence: 0.2, stalk: 0.5, pass: 0.7, windup: 0.85, strike: 1, drag: 1, blackout: 1 }[phase];
      const s = D.creature.state;
      s.phase = phase;
      s.threat += (threat - s.threat) * (1 - Math.exp(-dt / 1.2));
      s.heart = t < 41 ? Math.min(1, s.heart + (s.threat > s.heart ? dt * 0.4 : -dt * 0.1)) : Math.max(0, s.heart - dt * 0.12);
      s.dist = { presence: 55, stalk: 22, pass: 5, windup: 17, strike: 6, drag: 1 }[phase] ?? 1e4;
      s.pan = Math.sin(t * 0.3);
      s.hurt = t >= 38.2 ? Math.max(0, 1 - (t - 38.2) / 6) : 0;
      s.black = t >= 39.3 && t < 41 ? Math.min(1, (t - 39.3) / 0.8) : t >= 41 ? Math.max(0, 1 - (t - 41) / 2.8) : 0;
      if (at(16)) D.emit('call', { dist: 55, pan: -0.5 });
      if (at(20)) D.emit('call', { dist: 50, pan: 0.4 });
      if (at(24) || at(27)) D.emit('click', { dist: 22, pan: 0.6 });
      if (at(29.5)) D.emit('near', { pan: -0.7 });
      if (at(34)) D.emit('windup', { pan: 0.8 });
      if (at(37)) D.emit('strike', { pan: 0.3 });
      if (at(38.2)) D.emit('hit', {});
      if (at(39.3)) D.emit('blackout', {});
      if (at(41)) { D.emit('respawn', {}); D.emit('wake', {}); }
    },
  },
};
/** Hanging `depth` m down over the deepest water there is, turning slowly. */
function abyssAt(w, t, depth) {
  let best = DEEPS[0], f = 0;
  for (const d of DEEPS) { const y = floorAt(d.x, d.z); if (y < f) { f = y; best = d; } }
  const x = best.x + Math.cos(t * 0.02) * 6, z = best.z + Math.sin(t * 0.02) * 6;
  w.at(x, z, 'under', t * 0.05, 0.4, Math.min(depth, -floorAt(x, z) - 4));
}
// rain heard on each surface, and at three strengths on sand
for (const [name, rain, how] of [['rain-sand-20', 0.2, 'sand'], ['rain-sand-50', 0.5, 'sand'], ['rain-sand-100', 1, 'sand'], ['rain-leaves', 1, 'leaves'], ['rain-sea', 1, 'sea'], ['rain-roof', 1, 'roof'], ['rain-under', 1, 'under']]) {
  SCENES[name] = {
    seconds: 14, quiet: true, rain: true, note: `rain ${rain} heard ${how === 'roof' ? 'under the boat\'s canvas' : how === 'under' ? 'from 2 m under the sea' : `on ${how}`}`,
    step(w, t) {
      const a = facing(CAY);
      w.weather.set({ rain, cloud: 0.9, wind: 3.5, wet: 1, sea: 0.1 });
      if (how === 'sand') { const p = shore(CAY, a, -5); w.at(p.x, p.z, 'land', 0, 0); }
      else if (how === 'leaves') { const p = shore(JUNGLE, facing(JUNGLE), -40); w.at(p.x, p.z, 'land', 0, 0); }
      else if (how === 'sea') { const p = shore(CAY, a, 60); w.at(p.x, p.z, 'float', 0, 0); }
      else if (how === 'roof') { const p = shore(CAY, a, 60); w.aboard(p.x, p.z, 0, 0); }
      else { const p = shore(CAY, a, 60); w.at(p.x, p.z, 'under', 0, 0, 2); }
      void t;
    },
  };
}
export const NAMES = Object.keys(SCENES);

// ---------------------------------------------------------------------------------- one render
async function render(name) {
  const S = SCENES[name];
  const channels = S.channels ?? 4, seconds = S.seconds;
  const ctx = new OfflineAudioContext(channels, Math.ceil(seconds * RATE), RATE);
  ctx.destination.channelCount = channels;
  ctx.destination.channelInterpretation = 'discrete';
  const merger = ctx.createChannelMerger(channels);
  merger.connect(ctx.destination);
  const out = ctx.createGain(), split = ctx.createChannelSplitter(2);
  out.connect(split); split.connect(merger, 0, 0); split.connect(merger, 1, 1);

  let weather = mockWeather(), weatherKind = 'stand-in';
  if (S.weather === 'real') {
    try {
      const { createWeather } = await import('/src/world/weather.js');
      weather = createWeather({ scene: null, quality: { rain: 0 } });
      weatherKind = 'world/weather.js';
    } catch (e) { weatherKind = `stand-in (world/weather.js failed: ${e.message})`; }
  }
  const w = makeWorld(weather);
  // created nodes, counted at the context, as a check on the soundscape's own bookkeeping
  let created = 0;
  for (const m of ['createGain', 'createBiquadFilter', 'createOscillator', 'createBufferSource', 'createStereoPanner', 'createConvolver', 'createDelay', 'createDynamicsCompressor', 'createWaveShaper', 'createChannelMerger']) {
    const f = ctx[m].bind(ctx);
    ctx[m] = (...a) => { created++; return f(...a); };
  }
  S.setup?.(w);
  S.step(w, 0, 0);
  if (!weather.mock) weather.update(0, w.time, w.camera);
  const audio = createLiveAudio({ swimmer: w.swimmer, camera: w.camera, weather, boat: w.boat, deep: w.deep, quality: { audio: S.tier ?? 2 }, context: () => ctx, output: () => out, seed: 7 });
  audio.start();
  if (S.quiet) audio.setLevel('music', 0);
  if (channels >= 4) {
    for (const [tap, ch] of [[audio.sound.taps.music, 2], [audio.sound.taps.world, 3]]) {
      const mono = ctx.createGain();
      mono.channelCount = 1; mono.channelCountMode = 'explicit'; mono.channelInterpretation = 'speakers';
      tap.connect(mono).connect(merger, 0, ch);
    }
  }
  const step = S.step60 ? 1 / 60 : 1 / 30;
  const costs = [], nodes = [], places = [];
  const n = Math.floor((seconds - 0.05) / step);
  for (let i = 1; i <= n; i++) {
    ctx.suspend(i * step).then(() => {
      const t = i * step;
      w.time = 8 + t;
      try {
        S.step(w, t, step);
        S.controls?.(audio, t, step);
        if (weather.mock) weather.update(step); else weather.update(step, w.time, w.camera);
        const a = performance.now();
        audio.update(step, w.time);
        const ms = performance.now() - a;
        costs.push(ms);
        if (ms > (render.worst?.[name]?.ms ?? 0)) (render.worst ??= {})[name] = { ms, t: +t.toFixed(2) };
        if (i % Math.round(1 / step) === 0) {
          const st = audio.stats();
          nodes.push({ t: Math.round(t), permanent: st.permanent, live: st.live, beds: st.beds, voices: st.voices, created, timeline: st.timeline });
          const sc = audio.scene;
          places.push({ t: Math.round(t), palette: st.palette, phase: st.phase, under: sc.under, depth: Math.round(sc.depth), abyss: +sc.abyss.toFixed(2), state: sc.state, land: sc.land, woods: +sc.woods.toFixed(2), reef: +sc.reef.toFixed(2), deep: +sc.deep.toFixed(2), shore: Math.round(sc.shore), mountain: +sc.mountain.toFixed(2), rain: +sc.weather.rain.toFixed(2), storm: +sc.weather.storm.toFixed(2), tension: +(audio.sound.scene.tension ?? 0).toFixed(2), wind: +sc.weather.windLocal.toFixed(1) });
        }
      } catch (e) { (render.errors ??= []).push(`${name} @${t.toFixed(2)}: ${e.stack ?? e}`); }
      ctx.resume();
    });
  }
  const t0 = performance.now();
  const buf = await ctx.startRendering();
  const renderMs = performance.now() - t0;
  const mix = [buf.getChannelData(0), buf.getChannelData(1)];
  return { name, S, buf, mix, music: channels >= 4 ? [buf.getChannelData(2)] : null, world: channels >= 4 ? [buf.getChannelData(3)] : null, costs, nodes, places, renderMs, weatherKind, audio, startMs: audio.stats().startMs, created };
}

// ---------------------------------------------------------------------------------- measures
function measure(R) {
  const { S, mix } = R;
  const big = S.seconds > 120;
  const spec = M.spectra(mix, big ? { size: 2048, hop: 4800 } : {});
  const L = M.loudness(mix);
  const out = {
    name: R.name, note: S.note, seconds: S.seconds, weather: R.weatherKind,
    lufs: L.integrated, short: L.short.filter((_, i) => i % 10 === 0).map((v) => +v.toFixed(1)),
    peak: M.truePeak(mix), ...M.basics(mix),
    balance: (({ bands, centroid }) => ({ bands, centroid }))(M.balance(spec)),
    ...(() => { const c = M.clicks(mix); return { clicks: c.length, clickAt: c.slice(0, 12).map((x) => +x.toFixed(3)) }; })(), gap: M.longestGap(mix),
    renderMs: R.renderMs, realtime: (S.seconds * 1000) / R.renderMs,
    cost: (() => { const c = R.costs.slice().sort((a, b) => a - b); return { avg: c.reduce((a, b) => a + b, 0) / c.length, p99: c[Math.floor(c.length * 0.99)], max: c[c.length - 1], at: render.worst?.[R.name]?.t, n: c.length }; })(),
    nodes: R.nodes, places: R.places, startMs: R.startMs, created: R.created, warmup: R.audio.stats().warmup,
  };
  // the largest jump in momentary loudness from one 100 ms step to the next
  let jump = 0;
  for (let i = 1; i < L.momentary.length; i++) if (L.momentary[i] > -60 && L.momentary[i - 1] > -60) jump = Math.max(jump, Math.abs(L.momentary[i] - L.momentary[i - 1]));
  out.jump = jump;
  if (R.music) {
    const ms = M.spectra([R.music[0]]);
    out.music = { lufs: M.loudness([R.music[0]]).integrated, clicks: M.clicks([R.music[0]]).length, chroma: M.chroma(ms), onsets: M.onsets(ms), gap: M.longestGap([R.music[0]], -55), centroid: M.balance(ms).centroid };
    out.world = { lufs: M.loudness([R.world[0]]).integrated, centroid: M.balance(M.spectra([R.world[0]])).centroid, clicks: M.clicks([R.world[0]]).length };
  }
  const log = R.audio.sound.music.log ?? [];
  out.log = summarise(log, S.seconds);
  out.marks = [...(S.marks ?? []), ...paletteMarks(log)];
  out.png = M.spectrogram(spec, { title: `${R.name}: ${S.note}`, marks: out.marks });
  out.wav = M.wav(mix[0], mix[1]);
  if (S.strikes) out.thunder = thunderTimes(R, S.strikes);
  if (R.name === 'controls') out.controls = controlLevels(R);
  if (R.name === 'boat') out.boat = { idle: M.loudnessBetween(R.world, 0.5, 3), full: M.loudnessBetween(R.world, 22, 36), coast: M.loudnessBetween(R.world, 48, 55) };
  if (R.name === 'storm' || R.name === 'session') out.segments = segments(R);
  if (S.rain) out.rainLevel = M.loudnessBetween(R.world, 4, 14);
  if (R.name === 'attack') {
    out.attack = {
      calm: M.loudnessBetween(R.mix, 8, 15.5), threat: M.loudnessBetween(R.mix, 31, 36.5), hit: M.loudnessBetween(R.mix, 38.1, 39), after: M.loudnessBetween(R.mix, 46, 55),
      musicCalm: M.loudnessBetween(R.music, 8, 15.5), musicThreat: M.loudnessBetween(R.music, 31, 36.5),
      dark: M.loudnessBetween(R.mix, 40.1, 41),
    };
  }
  if (R.name === 'abyss' || R.name === 'twilight' || R.name === 'reef') out.worldLow = M.balance(M.spectra([R.world[0]])).bands;
  if (S.rain) out.rainCentroid = M.balance(M.spectra([R.world[0].subarray(4 * RATE)])).centroid;
  return out;
}
function paletteMarks(log) {
  const marks = [];
  let last = null;
  for (const e of log) if (e.kind === 'bar' && e.palette !== last && e.phase !== 'rest') { marks.push({ t: e.t, label: e.palette }); last = e.palette; }
  return marks;
}
/** What the score did: notes per minute, chords, scales and whether every note sat in its bar's scale. */
function summarise(log, seconds) {
  const bars = log.filter((e) => e.kind === 'bar'), notes = log.filter((e) => e.kind === 'note'), chords = log.filter((e) => e.kind === 'chord');
  const scaleAt = (t) => { let s = null; for (const b of bars) { if (b.t <= t + 1e-6) s = b.scale; else break; } return s; };
  let inKey = 0, total = 0;
  const pcs = new Array(12).fill(0);
  const outOfKey = [];
  // a note belongs to the bar that wrote it (one played a few ms early is still in its own bar's scale)
  const byBar = new Map(bars.map((b) => [b.bar, b.scale]));
  for (const n of notes) {
    const s = byBar.get(n.bar) ?? scaleAt(n.t);
    total++;
    if (s && s.includes(n.midi % 12)) inKey++; else if (outOfKey.length < 5) outOfKey.push(n);
    pcs[n.midi % 12]++;
  }
  for (const c of chords) for (const m of c.voicing) { total++; const s = byBar.get(c.bar) ?? scaleAt(c.t); if (s && s.includes(m % 12)) inKey++; else if (outOfKey.length < 5) outOfKey.push({ ...c, m }); pcs[m % 12]++; }
  // successive bars: their scales differ by at most one note (a step of the ladder or a key reinterpreted)
  let worstStep = 0;
  for (let i = 1; i < bars.length; i++) { const a = new Set(bars[i - 1].scale), d = bars[i].scale.filter((p) => !a.has(p)).length; worstStep = Math.max(worstStep, d); }
  // the longest run of chords that comes round again
  const sym = chords.map((c) => `${(c.pcs[0])}${c.type}`);
  let repeat = 0;
  for (let i = 0; i < sym.length; i++) for (let j = i + 1; j < sym.length; j++) { let k = 0; while (j + k < sym.length && sym[i + k] === sym[j + k] && i + k < j) k++; repeat = Math.max(repeat, k); }
  // bars (chord + melody) that repeat exactly, in a row
  const sig = bars.map((b) => `${b.palette}|${b.phase}|` + notes.filter((n) => n.bar === b.bar && n.inst !== 'bass').map((n) => `${n.midi}@${(n.t - b.t).toFixed(2)}`).join(','));
  let barRepeat = 0;
  for (let i = 0; i < sig.length; i++) for (let j = i + 1; j < sig.length; j++) { let k = 0; while (j + k < sig.length && sig[i + k] === sig[j + k] && sig[i + k].split('|')[2] && i + k < j) k++; barRepeat = Math.max(barRepeat, k); }
  const rests = [];
  let restFrom = null;
  for (const b of bars) { if (b.phase === 'rest' && restFrom === null) restFrom = b.t; if (b.phase !== 'rest' && restFrom !== null) { rests.push(b.t - restFrom); restFrom = null; } }
  return {
    notesPerMin: (notes.length / seconds) * 60, chords: chords.length, bars: bars.length,
    inKey: total ? inKey / total : 1, total, outOfKey, worstStep, chordRepeat: repeat, barRepeat,
    palettes: [...new Set(bars.filter((b) => b.phase !== 'rest').map((b) => b.palette))], keys: [...new Set(bars.map((b) => `${b.tonic}/${b.ladder}`))],
    rests: rests.map((r) => +r.toFixed(1)), pcs, chordList: chords.slice(0, 40).map((c) => ({ t: +c.t.toFixed(1), root: c.pcs[0], type: c.type, mode: c.ladder, pal: c.palette })),
    phases: bars.map((b) => b.phase[0]).join(''),
  };
}
/**
 * When each thunder was heard against when it should be: the first time the band under 400 Hz (where all
 * thunder is, near or far) rises 8 dB over its median in the two seconds before, and stays up for 0.2 s.
 * Its colour is the centroid of what was added to the spectrum, the background before it taken away.
 */
function thunderTimes(R, strikes) {
  const x = R.world[0], low = new Float32Array(x.length), k = Math.exp((-2 * Math.PI * 400) / RATE);
  let a = 0, b = 0;
  for (let i = 0; i < x.length; i++) { a = a * k + x[i] * (1 - k); b = b * k + a * (1 - k); low[i] = b; }
  const env = M.envelope([low], RATE, 10);
  return strikes.map((s) => {
    const expect = s.at + s.d / 343;
    const i0 = Math.max(0, Math.round((expect - 2.5) * 100)), before = env.slice(i0, i0 + 200).filter(Number.isFinite).sort((p, q) => p - q);
    const base = before.length ? before[before.length >> 1] : -90;
    let onset = null, peak = -200, peakAt = null, endAt = null;
    for (let i = i0 + 200; i < Math.min(env.length - 20, i0 + 2000); i++) {
      if (onset === null && env.slice(i, i + 20).every((v) => v > base + 8)) onset = i / 100;
      if (onset !== null && env[i] > peak) { peak = env[i]; peakAt = i / 100; }
    }
    // it lasts until the last moment, in the 16 s after it starts, that the band is still 6 dB up (over 100 ms)
    if (onset !== null) {
      for (let i = Math.round(onset * 100); i < Math.min(env.length - 10, Math.round(onset * 100) + 1600); i++) {
        let e = 0;
        for (let j = 0; j < 10; j++) e += Math.pow(10, env[i + j] / 10);
        if (10 * Math.log10(e / 10) > base + 6) endAt = (i + 10) / 100;
      }
    }
    // a crack: what the band over 1.5 kHz gains in the 0.4 s after the onset, over the background
    const hiRms = (a0, b0) => {
      const xs = x.subarray(Math.max(0, Math.round(a0 * RATE)), Math.round(b0 * RATE));
      let lpv = 0, acc = 0;
      const kk = Math.exp((-2 * Math.PI * 1500) / RATE);
      for (let i = 0; i < xs.length; i++) { lpv = lpv * kk + xs[i] * (1 - kk); const h = xs[i] - lpv; acc += h * h; }
      return 10 * Math.log10(acc / Math.max(1, xs.length) + 1e-20);
    };
    const hiRise = onset === null ? null : hiRms(onset, onset + 0.4) - hiRms(Math.max(0, expect - 6), expect - 0.5);
    let centroid = 0;
    if (onset !== null) {
      const seg = M.spectra([x.subarray(Math.round(onset * RATE), Math.round(Math.min(endAt, onset + 6) * RATE))]);
      const bg = M.spectra([x.subarray(Math.round((expect - 2.5) * RATE), Math.round((expect - 0.5) * RATE))]);
      if (seg.frames.length && bg.frames.length) {
        const A = M.balance(seg).avg, Bk = M.balance(bg).avg, na = seg.frames.length, nb = bg.frames.length, hz = RATE / seg.size;
        let tot = 0, cen = 0;
        for (let k = 1; k < A.length; k++) { const v = Math.max(0, A[k] / na - Bk[k] / nb); tot += v; cen += v * k * hz; }
        centroid = cen / (tot || 1);
      }
    }
    return { d: s.d, expect, onset, late: onset === null ? null : onset - expect, peak, rise: peak - base, hiRise, length: endAt && onset ? endAt - onset : null, centroid };
  });
}
function controlLevels(R) {
  const rms = (ch, a, b) => M.basics([ch.subarray(a * RATE, b * RATE), ch.subarray(a * RATE, b * RATE)]).rms;
  return {
    musicOn: rms(R.music[0], 11, 14), musicOff: rms(R.music[0], 14.6, 17), musicBack: rms(R.music[0], 17.6, 20),
    fxOn: rms(R.world[0], 18, 20), fxOff: rms(R.world[0], 20.6, 23), fxBack: rms(R.world[0], 23.5, 25),
    mixOn: rms(R.mix[0], 23.5, 25), mixMuted: rms(R.mix[0], 25.6, 27), mixBack: rms(R.mix[0], 27.6, 30),
  };
}
function segments(R) {
  const span = R.name === 'storm' ? [[5, 30, 'calm'], [75, 105, 'storm'], [150, 170, 'after']] : [[10, 45, 'reef'], [70, 110, 'boat'], [130, 150, 'jungle'], [170, 200, 'shower'], [270, 298, 'dive']];
  return span.map(([a, b, label]) => ({
    label,
    lufs: M.loudnessBetween(R.mix, a, b),
    music: R.music ? M.loudnessBetween(R.music, a, b) : null,
    world: R.world ? M.loudnessBetween(R.world, a, b) : null,
    palettes: [...new Set(R.places.filter((p) => p.t >= a && p.t < b).map((p) => p.palette))],
  }));
}

/** Render and measure the named scenes, a few at a time (each offline context renders on its own thread). */
export async function run(names = NAMES, { parallel = 4 } = {}) {
  const results = [];
  const queue = names.slice();
  render.errors = [];
  const worker = async () => {
    while (queue.length) {
      const name = queue.shift();
      const R = await render(name);
      const m = measure(R);
      m.scenes = R.places.length;
      results.push(m);
      R.buf = null;
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  return { results, errors: render.errors, islands: { jungle: JUNGLE.id, high: HIGH.id, peak: Math.round(PEAK.y), cay: CAY.id, deep: { x: Math.round(DEEP.x), z: Math.round(DEEP.z), floor: Math.round(floorAt(DEEP.x, DEEP.z)) } } };
}
