// The time of day: where the sun and the moon are, and what light they leave. A tropical island a few degrees
// north of the equator: the sun climbs steeply out of the sea, crosses high in the south and drops fast, so
// twilight is short; the moon runs through its phases a day at a time, rising later each night. The light the
// rest of the world uses is scaled from here (weather.js applies it), so the sea, the sand, the trees and the
// water under you all go dark together.
//
// By day nothing changes from the look the world was built for: at DAY_HOUR the sun is exactly SUN_DIR and
// every factor is exactly 1. The key light (the one DirectionalLight, uniforms.sunDir) follows the sun, and
// once the sun is well down it becomes the moon: cool, dim, and still casting shadows.
//
//   ?time=day | morning | noon | sunset | dusk | night | midnight | dawn | 21.5  holds that time (like ?weather)
//   ?time=cycle                                    lets the clock run even when a script drives the page
// In an ordinary visit the clock runs (a day is about forty minutes, nights go a little faster), and T jumps
// ahead to the next sunset, night, dawn or morning in a few seconds of time-lapse.
import * as THREE from 'three/webgpu';
import { SUN_DIR } from '../core/config.js';
import { SUN_DIR_WATER, uniforms as optics } from '../render/optics.js';
import { W, WS } from './weather-uniforms.js';

const RAD = Math.PI / 180;
/** Latitude, and the sun's declination this season (it stands a little to the south at noon). */
const LAT = 5 * RAD, SUN_DEC = -8 * RAD;
/** The moon's declination this month, and its age (days since new) on the day of arrival. */
const MOON_DEC = -14 * RAD, MOON_AGE0 = 7.1, MONTH = 29.53;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---- the sky's frame: the pole, the meridian and west on the celestial equator, chosen so that the sun at
// declination SUN_DEC passes exactly through SUN_DIR on a morning
const S0 = SUN_DIR.clone();
const FRAME = (() => {
  const Y = new THREE.Vector3(0, 1, 0);
  const r = Math.hypot(S0.x, S0.z), alpha = Math.atan2(S0.z, S0.x);
  const c = (Math.sin(SUN_DEC) - Math.sin(LAT) * S0.y) / Math.cos(LAT);
  for (const sign of [1, -1]) {
    const th = alpha + sign * Math.acos(Math.max(-1, Math.min(1, c / r)));
    const N = new THREE.Vector3(Math.cos(th), 0, Math.sin(th));
    const P = N.clone().multiplyScalar(Math.cos(LAT)).addScaledVector(Y, Math.sin(LAT));
    const Wd = new THREE.Vector3().crossVectors(Y, N).normalize();
    const M = new THREE.Vector3().crossVectors(P, Wd).normalize();
    const h0 = Math.atan2(S0.dot(Wd), S0.dot(M));
    // a morning sun: east of the meridian
    if (h0 < 0) return { P, M, W: Wd, h0 };
  }
  throw new Error('daylight frame');
})();

/** The hour of the day at which the sun stands at SUN_DIR: the look the world was made for. */
export const DAY_HOUR = 12 + FRAME.h0 / (15 * RAD);

export const TIMES = { day: DAY_HOUR, morning: 8.2, noon: 12.3, sunset: 17.95, dusk: 18.45, night: 22.8, midnight: 0.2, dawn: 5.75 };
/** Where T jumps to next, in order round the day. */
const STOPS = [TIMES.sunset, TIMES.night, TIMES.dawn, DAY_HOUR];

/** Direction toward a body at declination dec and hour angle h (0 on the meridian, growing westward). */
function bodyDir(dec, h, out) {
  const cd = Math.cos(dec);
  return out.copy(FRAME.P).multiplyScalar(Math.sin(dec))
    .addScaledVector(FRAME.M, cd * Math.cos(h)).addScaledVector(FRAME.W, cd * Math.sin(h));
}

/** Snell's law for a direction from above (as optics.js does for SUN_DIR). */
function refracted(dir, out) {
  const hx = dir.x, hz = dir.z, s = Math.hypot(hx, hz) || 1e-9;
  const sw = s / 1.333;
  out.set((hx / s) * sw, Math.sqrt(1 - sw * sw), (hz / s) * sw);
  return out.normalize();
}

const wrap24 = (h) => ((h % 24) + 24) % 24;
/** How many game hours pass in one real second at this hour: two minutes an hour by day, more at night. */
const RATE = (h) => {
  const night = h > 19.2 || h < 4.9;
  return 1 / (night ? 80 : 120);
};

function parseTime(v) {
  if (v == null) return null;
  if (v in TIMES) return TIMES[v];
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? wrap24(n) : null;
}

export function createDaylight() {
  const q = new URLSearchParams(location.search);
  const asked = q.get('time');
  const scripted = navigator.webdriver || q.has('record');
  let hour = parseTime(asked) ?? DAY_HOUR;
  // a script measuring the world (or ?time=<a time>) holds the clock; an ordinary visit lets it run
  let held = asked === 'cycle' ? false : asked != null || scripted;
  let day = 0;
  let jump = null; // { to, from, t }: a T press, played as a time-lapse

  const sun = new THREE.Vector3(), moon = new THREE.Vector3(), key = new THREE.Vector3(), keyWater = new THREE.Vector3();
  const sunCol = new THREE.Color(), moonCol = new THREE.Color(0.56, 0.7, 1.0);
  const out = {
    /** The key light: its colour and level as a factor on the clear-day sun (1 = the sun at DAY_HOUR). */
    key: new THREE.Color(1, 1, 1), keyLevel: 1,
    /** How bright the key's disc is for the glitter it lays on the sea (the moon's path is brighter than its light). */
    discLevel: 1,
    /** The sky dome's light, as a factor (and tint) on a clear day's. */
    dome: 1, domeTint: new THREE.Color(1, 1, 1),
    /** 0 by day .. 1 at full night; the key light is the moon when moonKey. */
    night: 0, moonKey: false, elevation: 0, moonAltitude: 0, illumination: 0,
  };
  const STAR = new THREE.Matrix3();

  function compute() {
    const h = (hour - 12) * 15 * RAD;
    if (Math.abs(hour - DAY_HOUR) < 1e-9) sun.copy(S0);
    else bodyDir(SUN_DEC, h, sun);
    // the moon trails the sun by its age: a day's worth of 12.2 degrees for each day since new
    const age = (MOON_AGE0 + day + (hour - DAY_HOUR) / 24) % MONTH;
    const elong = (age / MONTH) * Math.PI * 2;
    bodyDir(MOON_DEC, h - elong, moon);
    const e = Math.asin(sun.y), em = Math.asin(moon.y);
    const illum = (1 - Math.cos(elong)) / 2;
    out.elevation = e / RAD; out.moonAltitude = em / RAD; out.illumination = illum;

    // the sun: dimmer and redder through more air the lower it is
    const sunUp = smooth(-5, 6, e / RAD) * (0.5 + 0.5 * smooth(4, 40, e / RAD));
    const low = smooth(28, 1, e / RAD);
    sunCol.setRGB(1, 1 - 0.4 * low - 0.15 * low * low, 1 - 0.62 * low - 0.2 * low * low);
    // the moon: about a fifth of the sun as the dark-adapted eye sees it at full, falling off fast toward a
    // crescent (moonlit sand is the brightest thing on a clear night after the moon's path on the sea). Below
    // about half full it stays under the level at which the land's shadows are drawn (lights.js), as before.
    const moonUp = smooth(-1, 14, em / RAD) * (1 - smooth(-12, -5, e / RAD));
    const moonLevel = 0.19 * Math.pow(illum, 2.2) * moonUp;
    out.moonKey = e / RAD < -5;
    if (!out.moonKey) { out.key.copy(sunCol); out.keyLevel = sunUp; out.discLevel = sunUp; key.copy(sun); }
    else {
      out.key.copy(moonCol); out.keyLevel = moonLevel; out.discLevel = 0.3 * Math.pow(illum, 1.2) * moonUp;
      // a moon on the horizon would cast endless shadows: the light comes from no lower than 5 degrees
      key.copy(moon);
      if (key.y < Math.sin(5 * RAD)) { const s = Math.hypot(key.x, key.z) || 1; const c = Math.cos(5 * RAD); key.set((key.x / s) * c, Math.sin(5 * RAD), (key.z / s) * c); }
    }
    if (Math.abs(hour - DAY_HOUR) < 1e-9) { out.keyLevel = out.discLevel = 1; out.key.setRGB(1, 1, 1); }

    // the dome: full by day, through twilight to the light of the stars, airglow and whatever moon is up
    const domeSun = Math.pow(smooth(-16, 14, e / RAD), 1.6);
    // (enough with a good moon up to find your way on the forest floor; cloud takes it down again, weather.js)
    const domeNight = 0.026 + 0.13 * Math.pow(illum, 1.1) * smooth(-2, 20, em / RAD);
    // (the twilight's light comes on top of the moon's, so dusk is never darker than the night after it)
    out.dome = Math.abs(hour - DAY_HOUR) < 1e-9 ? 1 : domeSun + domeNight * (1 - domeSun);
    const tw = smooth(-14, -3, e / RAD) * (1 - smooth(2, 16, e / RAD));
    out.night = 1 - smooth(-14, -5, e / RAD);
    // twilight light is warm low down and lilac overhead; night is blue (the eye's own shift as well as the sky's)
    out.domeTint.setRGB(1 + 0.08 * tw - 0.42 * out.night, 1 - 0.1 * tw - 0.24 * out.night, 1 - 0.02 * tw + 0.12 * out.night);

    // ---- the uniforms the sky and the light read
    W.sunTrue.value.copy(sun);
    W.moonDir.value.copy(moon);
    W.night.value = out.night;
    W.dome.value = out.dome;
    W.dusk.value = tw;
    W.daySky.value = Math.abs(hour - DAY_HOUR) < 1e-9 ? 1 : Math.pow(smooth(-10, 12, e / RAD), 1.3);
    W.sunUp.value = smooth(-1.2, 0.6, e / RAD);
    // the moon's disc: its phase is drawn from the sun's direction; this is how bright the lit part is
    // (still there by day, a pale ghost against the blue)
    W.moonLight.value = smooth(-2, 1, em / RAD) * (0.22 + 0.78 * smooth(4, -8, e / RAD));
    // the faintest star you can see: none by day, the brightest in twilight, sixth magnitude on a dark night
    W.starLimit.value = -3 + 9.6 * smooth(-1, -16, e / RAD) - 1.3 * Math.pow(illum, 2) * smooth(0, 25, em / RAD);
    // the sky turns once a sidereal day: the stars run a little ahead of the sun each day
    const theta = h + (day + (hour - DAY_HOUR) / 24) * 0.9856 * RAD + 2.2;
    const ct = Math.cos(theta), st = Math.sin(theta);
    const X = new THREE.Vector3().copy(FRAME.M).multiplyScalar(ct).addScaledVector(FRAME.W, st);
    const Z = new THREE.Vector3().crossVectors(X, FRAME.P);
    // celestial (x, y = pole, z) to world: columns X, P, Z
    STAR.set(X.x, FRAME.P.x, Z.x, X.y, FRAME.P.y, Z.y, X.z, FRAME.P.z, Z.z);
    W.starRot.value.copy(STAR).transpose(); // world to celestial

    // ---- the key light's direction, where every system already reads it (lights.js, optics.js)
    if (Math.abs(hour - DAY_HOUR) >= 1e-9 || jump) {
      SUN_DIR.copy(key);
      SUN_DIR_WATER.copy(refracted(key, keyWater));
      optics.sunDir.value.copy(key);
      optics.sunDirWater.value.copy(keyWater);
    } else {
      SUN_DIR.copy(S0);
      refracted(S0, SUN_DIR_WATER);
      optics.sunDir.value.copy(S0);
      optics.sunDirWater.value.copy(SUN_DIR_WATER);
    }
    WS.hour = hour; WS.night = out.night;
  }

  const api = {
    state: out,
    get hour() { return hour; },
    get held() { return held; },
    get starRotation() { return STAR; },
    /** Holds a time ('night', 'dusk', 21.5, ...), or lets the clock run again with set('cycle'). */
    set(t, { hold = true } = {}) {
      if (t === 'cycle') { held = false; return api; }
      const v = parseTime(t);
      if (v == null) throw new Error(`unknown time '${t}'`);
      hour = v; held = hold; jump = null;
      compute();
      return api;
    },
    /** Time-lapse on to the next sunset, night, dawn or morning (the T key). */
    next() {
      const ahead = (s) => wrap24(s - hour) || 24;
      const to = STOPS.reduce((best, s) => (ahead(s) < ahead(best) ? s : best), STOPS[0]);
      jump = { from: hour, span: ahead(to), t: 0 };
      return api;
    },
    update(dt) {
      if (jump) {
        // about seven seconds, easing in and out
        jump.t = Math.min(1, jump.t + dt / 7);
        const k = jump.t * jump.t * (3 - 2 * jump.t);
        const before = hour;
        hour = wrap24(jump.from + jump.span * k);
        if (hour < before - 12) day++;
        if (jump.t >= 1) jump = null;
      } else if (!held && dt > 0) {
        const before = hour;
        hour = wrap24(hour + dt * RATE(hour));
        if (hour < before - 12) day++;
      }
      compute();
      return out;
    },
  };
  compute();
  addEventListener('keydown', (e) => { if (e.code === 'KeyT' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) api.next(); });
  return api;
}
