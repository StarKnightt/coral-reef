// The weather: one source of truth for the conditions, advanced every frame. The natural course of it is a
// seeded history (weather-climate.js): mostly fair trade-wind days, now and then a shower, a squall or a
// thunderstorm that builds, breaks and clears. From that come the wind and its gusts (weather-wind.js), the sea
// state (waves.js), the light, the haze, the wetness of the ground, lightning and thunder. Every system that
// reacts reads the same uniforms and numbers (weather-uniforms.js).
//
//   const weather = createWeather({ scene, quality });
//   weather.update(dt, time, camera)                    once a frame, after the camera has moved
//   weather.uniforms / weather.state                    the conditions, for shaders / for the CPU
//   weather.windAt(x, z, out)                           local wind with gusts, m/s
//   weather.on('thunder', ({ distance, pan, intensity }) => ...)   also 'lightning', 'rainStart', 'rainStop'
//   weather.set('storm', { hold: Infinity, blend: 0 })  clear | breeze | overcast | rain | storm, or a partial
//                                                       state; set('auto') hands back to the natural course
// ?weather=storm (etc.) starts with that preset held.
//   weather.daylight                                    the time of day (daylight.js): .set('night'), .next()
// ?time=night (etc.) holds a time of day; its light is laid over the weather's here.
import * as THREE from 'three/webgpu';
import { SEED } from '../core/config.js';
import { rng } from '../core/noise.js';
import { uniforms as optics } from '../render/optics.js';
import { W, WS } from './weather-uniforms.js';
import { createClimate } from './weather-climate.js';
import { windAt, gustAtCPU } from './weather-wind.js';
import { setSea, updateLens } from './waves.js';
import { createRain } from './weather-rain.js';
import { createSpray } from './sea-spray.js';
import { createBolt } from './weather-bolt.js';
import { createDaylight } from './daylight.js';
import { createNightSky } from './night-sky.js';

export { W, WS };

export const PRESETS = {
  clear: { cloud: 0.04, rain: 0, storm: 0, windSpeed: 2.2, wet: 0 },
  breeze: { cloud: 0.22, rain: 0, storm: 0, windSpeed: 8.5, wet: 0 },
  overcast: { cloud: 0.88, rain: 0, storm: 0, windSpeed: 6.5, wet: 0.05 },
  rain: { cloud: 0.93, rain: 0.62, storm: 0.1, windSpeed: 9.5, wet: 0.85 },
  storm: { cloud: 1, rain: 1, storm: 1, windSpeed: 17, wet: 1 },
};
const FIELDS = ['cloud', 'rain', 'storm', 'windSpeed', 'windAngle', 'gustiness'];
const SPEED_OF_SOUND = 343;

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const addScaled = (c, f, k) => { c.r += f.r * k; c.g += f.g * k; c.b += f.b * k; return c; };
/** The sea a wind will raise, given time: 0 glassy .. 1 a storm sea. */
const seaFor = (speed) => clamp01((speed - 2.2) / 15.5);
/** Shortest way round from angle a to b. */
const turn = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export function createWeather({ scene = null, renderer = null, quality = {}, seed = SEED } = {}) {
  const climate = createClimate(seed);
  const natural = {}, effective = {};
  const r = rng(seed * 4099 + 11);
  const listeners = new Map();
  const emit = (type, data) => { for (const fn of listeners.get(type) ?? []) fn(data); };

  // ---- the look of a clear day, kept to scale from
  const base = {
    sunLight: optics.sunLight.value.clone(),
    sunDisc: optics.sunDisc.value.clone(),
    waterLagoon: optics.waterLagoon.value.clone(),
    waterOpen: optics.waterOpen.value.clone(),
    waterUp: optics.waterUp.value.clone(),
    waterDown: optics.waterDown.value.clone(),
    airColor: optics.airColor.value.clone(),
    skyFill: optics.airSkyFill.value.clone(),
    groundFill: optics.airGroundFill.value.clone(),
  };
  const STORM_AIR = new THREE.Color(0.25, 0.28, 0.32), GREY_AIR = new THREE.Color(0.55, 0.6, 0.66);
  const FLASH = new THREE.Color(0.75, 0.82, 1.0);
  const grey = new THREE.Color();

  // ---- held presets
  let held = null; // { from, to (partial), t (0..1 in), blend, hold, out (0..1 while handing back) }
  let clock = 0;
  let sea = 0.1, wet = 0, raining = false, lastTime = null, lastCamera = null;

  // ---- lightning: a few flickers per strike, thunder after the sound has travelled
  const pulses = Array.from({ length: 8 }, () => ({ at: -1e9, s: 0 }));
  const thunder = Array.from({ length: 16 }, () => ({ at: -1, distance: 0, intensity: 0, x: 0, z: 0 })); // up to 23 s in flight
  let np = 0, nt = 0, boltGlow = 0, boltUntil = -1;
  const forward = new THREE.Vector3(), right = new THREE.Vector3();

  const rainFx = scene ? createRain({ level: quality.rain ?? 2 }) : null;
  if (rainFx) scene.add(rainFx.mesh);
  const sprayFx = scene ? createSpray({ level: quality.rain ?? 2 }) : null;
  if (sprayFx) scene.add(sprayFx.mesh);
  const bolt = scene && (quality.rain ?? 2) > 0 ? createBolt(r) : null;
  if (bolt) scene.add(bolt.mesh);
  // the time of day, and the stars it brings out
  const daylight = createDaylight();
  const nightSky = scene ? createNightSky({ count: (quality.rain ?? 2) >= 2 ? 18000 : 8000 }) : null;
  if (nightSky) scene.add(nightSky.group);
  const tint = new THREE.Color();

  function strike(camera) {
    // most strikes are far off; now and then one is close
    const d = 450 + 7600 * Math.pow(r(), 1.7);
    const bearing = r() * Math.PI * 2;
    const x = camera.position.x + Math.cos(bearing) * d, z = camera.position.z + Math.sin(bearing) * d;
    const intensity = Math.min(1, 1.5 / (1 + d / 1100));
    const flicks = 2 + Math.floor(r() * 3);
    let t = clock;
    for (let i = 0; i < flicks; i++) {
      const p = pulses[np++ % pulses.length];
      p.at = t;
      p.s = intensity * (i === 0 ? 1 : 0.45 + r() * 0.55);
      t += 0.045 + r() * 0.12;
    }
    W.flashDir.value.set(Math.cos(bearing), 0.12 + 0.2 * (1 - d / 8000), Math.sin(bearing)).normalize();
    if (bolt && d < 6500 && r() < 0.75) {
      bolt.strike(x, z, camera.position);
      boltUntil = t + 0.05;
    }
    const q = thunder[nt++ % thunder.length];
    q.at = clock + d / SPEED_OF_SOUND;
    q.distance = d;
    q.intensity = Math.min(1, 1.3 / (1 + d / 1300));
    q.x = x; q.z = z;
    emit('lightning', { x, z, distance: d, bearing, intensity, delay: d / SPEED_OF_SOUND });
  }

  const lerpField = (f, a, b, k) => (f === 'windAngle' ? a + turn(a, b) * k : a + (b - a) * k);
  function apply(dt) {
    // the natural course, with any held preset laid over it
    climate.at(clock, natural);
    for (const k of FIELDS) effective[k] = natural[k];
    if (!held) return;
    if (held.t < 1) held.t = held.blend > 0 ? Math.min(1, held.t + dt / held.blend) : 1;
    if (held.hold !== Infinity) {
      held.hold -= dt;
      if (held.hold <= 0) held.out = Math.max(0, held.out - dt / 60);
    }
    const kIn = smooth(0, 1, held.t), kOut = smooth(0, 1, held.out);
    for (const f of FIELDS) {
      if (held.to[f] === undefined) continue;
      const v = lerpField(f, held.from[f], held.to[f], kIn);
      effective[f] = lerpField(f, natural[f], v, kOut);
    }
    if (held.out <= 0) held = null;
  }

  const state = WS;
  const api = {
    uniforms: W,
    state,
    windAt,
    /** The natural course of the weather (cloud, rain, storm, windSpeed, windAngle) at weather-clock time t. */
    sample: (t, out = {}) => climate.at(t, out),
    get timeline() { return climate.episodes; },
    /** Seconds since arrival, on the weather's own clock. */
    get clock() { return clock; },
    get held() { return held ? { ...held.to } : null; },
    get rain() { return rainFx; },
    get spray() { return sprayFx; },
    get bolt() { return bolt; },
    daylight,
    get nightSky() { return nightSky; },
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type).delete(fn);
    },
    /**
     * Holds a preset ('clear', 'breeze', 'overcast', 'rain', 'storm') or a partial state ({ rain: 0.5 },
     * { windSpeed: 12, windAngle: 1 }, wet, sea). blend: seconds to ease into it (0 = at once, sea and ground
     * included); hold: seconds before handing back to the natural course. set('auto') hands back now.
     */
    set(p, { hold = Infinity, blend = 0 } = {}) {
      if (p == null || p === 'auto') {
        if (held) { held.hold = 0; if (blend === 0) held = null; }
        return api;
      }
      const v = typeof p === 'string' ? PRESETS[p] : p;
      if (!v) throw new Error(`unknown weather '${p}'`);
      const to = {};
      for (const f of FIELDS) if (v[f] !== undefined) to[f] = v[f];
      if (v.wind !== undefined) {
        if (typeof v.wind === 'number') to.windSpeed = v.wind;
        else { to.windSpeed = Math.hypot(v.wind.x, v.wind.z); to.windAngle = Math.atan2(v.wind.z, v.wind.x); }
      }
      if (to.storm !== undefined && to.gustiness === undefined) to.gustiness = 0.26 + 0.5 * Math.min(1, to.storm * 0.8 + Math.max(0, (to.windSpeed ?? WS.wind.speed) - 7) / 14);
      held = { from: { ...effective }, to, t: blend > 0 ? 0 : 1, blend, hold, out: 1 };
      if (blend === 0) {
        apply(0);
        sea = v.sea ?? seaFor(effective.windSpeed);
        if (v.wet !== undefined) wet = v.wet;
        else if (to.rain !== undefined && to.rain > 0.3) wet = Math.max(wet, 0.7);
        raining = effective.rain > 0.06;
      } else {
        if (v.sea !== undefined) sea = v.sea;
        if (v.wet !== undefined) wet = Math.max(wet, v.wet * 0.5);
      }
      return api;
    },
    /** A lightning strike now, whatever the weather (tests, demos); thunder follows as for any other. */
    strike(camera = lastCamera) {
      if (camera) strike(camera);
      return api;
    },

    update(dt, time, camera) {
      lastCamera = camera;
      dt = Math.max(0, Math.min(dt, 5));
      clock += dt;
      apply(dt);
      const E = effective;

      // ---- wind and the things it builds over minutes
      const speed = Math.max(0, E.windSpeed);
      const wx = Math.cos(E.windAngle) * speed, wz = Math.sin(E.windAngle) * speed;
      sea += (seaFor(speed) - sea) * (1 - Math.exp(-dt / 75));
      // the ground soaks up rain in a minute or so and dries over several (faster in sun and wind)
      if (E.rain > 0.02) wet += (1 - wet) * (1 - Math.exp(-dt * E.rain / 40));
      const sunVis = clamp01(1 - smooth(0.3, 0.92, E.cloud) * 0.92 - E.storm * 0.05);
      wet = clamp01(wet);

      // the time of day: how strong the key light (sun or moon) and the dome are, on top of the cloud's say
      const D = daylight.update(dt);
      const cloudSky = clamp01(1 - 0.42 * smooth(0.35, 1, E.cloud) - 0.28 * E.storm - 0.08 * E.rain);
      const skyLight = cloudSky * D.dome;
      const keyVis = sunVis * D.keyLevel;
      const haze = clamp01(Math.pow(E.rain, 0.85) * 0.9 + 0.1 * smooth(0.6, 1, E.cloud));
      const visibility = clamp01(1 - 0.72 * Math.pow(E.rain, 0.8) - 0.06 * E.cloud);
      const dry = (0.0018 + 0.0035 * keyVis + 0.00012 * speed) * (1 - Math.min(1, E.rain * 20));
      wet -= wet * (1 - Math.exp(-dt * dry));
      wet = clamp01(wet);
      const whitecap = Math.min(0.3, 3 * 3.84e-6 * Math.pow(speed, 3.41)) * smooth(0.05, 0.45, sea);

      // ---- lightning
      if (E.storm > 0.25 && dt > 0) {
        const rate = 0.012 + 0.13 * Math.pow((E.storm - 0.25) / 0.75, 1.5);
        if (r() < rate * dt) strike(camera);
      }
      let flash = 0;
      for (const p of pulses) {
        const age = clock - p.at;
        if (age < -0.012 || age > 0.6) continue;
        flash += p.s * (age < 0 ? 1 + age / 0.012 : Math.exp(-age / 0.05));
      }
      flash = Math.min(1, flash);
      for (const q of thunder) {
        if (q.at < 0 || clock < q.at) continue;
        camera.getWorldDirection(forward);
        right.set(-forward.z, 0, forward.x).normalize();
        const dx = q.x - camera.position.x, dz = q.z - camera.position.z, dd = Math.hypot(dx, dz) || 1;
        emit('thunder', { distance: q.distance, pan: (dx * right.x + dz * right.z) / dd, intensity: q.intensity });
        q.at = -1;
      }
      if (bolt) {
        boltGlow = clock < boltUntil ? flash : 0;
        bolt.glow.value = boltGlow;
        bolt.mesh.visible = boltGlow > 0.01 && camera.position.y > -0.2;
      }

      // ---- rain on and off
      if (!raining && E.rain > 0.06) { raining = true; emit('rainStart', { rain: E.rain }); }
      else if (raining && E.rain < 0.03) { raining = false; emit('rainStop', {}); }

      // ---- the plain numbers
      WS.wind.x = wx; WS.wind.z = wz; WS.wind.speed = speed; WS.wind.angle = E.windAngle;
      WS.gustiness = E.gustiness;
      WS.rain = E.rain; WS.cloud = E.cloud; WS.storm = E.storm; WS.wet = wet; WS.sea = sea; WS.flash = flash;
      WS.sunVis = keyVis; WS.skyLight = skyLight; WS.haze = haze; WS.visibility = visibility;

      // ---- the uniforms
      W.wind.value.set(wx, wz);
      W.windSpeed.value = speed;
      W.gustiness.value = E.gustiness;
      W.rain.value = E.rain; W.cloud.value = E.cloud; W.storm.value = E.storm; W.wet.value = wet; W.flash.value = flash;
      W.sea.value = sea; W.whitecap.value = whitecap; W.sunVis.value = keyVis; W.glitter.value = sunVis; W.skyLight.value = skyLight; W.haze.value = haze;
      // gusts ride the wind a little faster than its mean (they come down from faster air above)
      W.gustOffset.value.x += wx * 1.1 * dt;
      W.gustOffset.value.y += wz * 1.1 * dt;
      W.flutter.value = (W.flutter.value + dt * (4.5 + speed * 0.55)) % (Math.PI * 2000);
      // the cloud layer is high up, where the wind is stronger: sky-plane units per metre at about 1500 m
      W.cloudDrift.value.x += wx * 1.6 * 0.00127 * dt;
      W.cloudDrift.value.y += wz * 1.6 * 0.00127 * dt;
      WS.gust = gustAtCPU(camera.position.x, camera.position.z);
      W.gust.value = WS.gust;

      // ---- light: the sun behind the cloud, the sky dome dimmer and greyer, lightning over everything
      // (by day every factor of the time of day is exactly 1: this is the clear-day light as it always was)
      optics.sunLight.value.copy(base.sunLight).multiplyScalar(keyVis).multiply(D.key);
      optics.sunDisc.value.copy(base.sunDisc).multiplyScalar(sunVis * D.discLevel).multiply(D.key);
      optics.causticStrength.value = Math.pow(sunVis, 1.3) * (1 - smooth(0.25, 0.8, E.rain));
      // the water's own colour is daylight scattered in it: dimmer and a little greener-grey under cloud, and
      // at night only what the moon and the stars put into it
      const under = 0.16 * D.dome + 0.84 * (0.4 * keyVis + 0.6 * skyLight) + flash * 0.25;
      const fade = smooth(0.4, 1, E.cloud) * 0.3;
      for (const k of ['waterLagoon', 'waterOpen', 'waterUp', 'waterDown']) {
        const c = base[k];
        const l = (c.r + c.g + c.b) / 3;
        grey.setRGB(l * 0.85, l * 1.0, l * 1.0);
        optics[k].value.copy(c).lerp(grey, fade).multiplyScalar(under).multiply(D.domeTint);
      }
      optics.airDensity.value = 0.00055 + 0.0055 * Math.pow(E.rain, 1.2) + 0.0005 * smooth(0.5, 1, E.cloud);
      tint.copy(D.domeTint).multiplyScalar(D.dome);
      addScaled(optics.airColor.value.copy(base.airColor).lerp(GREY_AIR, smooth(0.35, 0.95, E.cloud)).lerp(STORM_AIR, E.storm * 0.7)
        .multiplyScalar(0.5 + 0.5 * cloudSky).multiply(tint), FLASH, flash * 0.16);
      addScaled(optics.airSkyFill.value.copy(base.skyFill).lerp(grey.setRGB(0.21, 0.22, 0.24), smooth(0.4, 1, E.cloud) * 0.6)
        .multiplyScalar(cloudSky).multiply(tint), FLASH, flash * 0.3);
      // the ground's bounce is the key light's as much as the sky's
      addScaled(optics.airGroundFill.value.copy(base.groundFill).multiplyScalar((0.4 + 0.6 * cloudSky) * (0.5 * D.dome + 0.5 * D.keyLevel)).multiply(D.domeTint), FLASH, flash * 0.1);

      // ---- the sea and the waterline
      setSea(E.windAngle, speed, sea);
      if (lastTime !== time || dt > 0) updateLens(camera, time);
      lastTime = time;

      rainFx?.update(dt, camera, E.rain, WS.wind, renderer, skyLight);
      sprayFx?.update(camera, speed, sea);
      if (nightSky && renderer) nightSky.update(dt, camera, renderer, daylight.starRotation);
    },
  };

  // start fair (or as the URL asks)
  const asked = new URLSearchParams(location.search).get('weather');
  climate.at(0, natural);
  for (const k of FIELDS) effective[k] = natural[k];
  sea = seaFor(natural.windSpeed);
  if (asked && PRESETS[asked]) api.set(asked);
  return api;
}
