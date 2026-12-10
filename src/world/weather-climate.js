// The weather's history for one visit, as a pure function of time: long fair spells of trade-wind cumulus,
// broken now and then by a disturbance that builds cloud, brings a gust front and rain, perhaps thunder, and
// clears again. Seeded, so a visit has its own sky but every test sees the same one; and a pure function, so
// a test can look an hour ahead without running the world for an hour.
import { rng } from '../core/noise.js';
import { TRADE_ANGLE } from './weather-uniforms.js';

/** Smooth 1D value noise, about -1..1, slope never more than about 1.5 per unit. */
function noise1(seed) {
  const r = rng(seed);
  const N = 512;
  const g = Float32Array.from({ length: N }, () => r() * 2 - 1);
  return (x) => {
    const i = Math.floor(x), f = x - i;
    const a = g[((i % N) + N) % N], b = g[(((i + 1) % N) + N) % N];
    return a + (b - a) * f * f * (3 - 2 * f);
  };
}

/** 0 before a, 1 after b, with zero slope at both ends (smootherstep). */
const ramp = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / Math.max(1e-6, b - a)));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** Up over [a, b], held, down over [c, d]. */
const envelope = (x, a, b, c, d) => Math.min(ramp(a, b, x), 1 - ramp(c, d, x));

const KINDS = {
  // a passing shower from a towering cumulus: grey, a burst of rain, no thunder
  shower: { cloud: [0.6, 0.76], rain: [0.22, 0.42], storm: [0, 0.06], wind: [7, 9.5], veer: [-0.25, 0.25], build: [100, 160], hold: [110, 240], decay: [120, 200] },
  // a squall line: a dark front, a gust ahead of it, heavy rain and some thunder
  squall: { cloud: [0.82, 0.92], rain: [0.55, 0.8], storm: [0.42, 0.65], wind: [10, 13.5], veer: [0.2, 0.5], build: [110, 170], hold: [150, 300], decay: [150, 240] },
  // a proper tropical thunderstorm
  storm: { cloud: [0.94, 1], rain: [0.85, 1], storm: [0.82, 1], wind: [14, 18.5], veer: [0.35, 0.7], build: [140, 220], hold: [260, 460], decay: [180, 300] },
};

/** Builds the seeded timeline. Times are seconds of weather clock (0 = arrival). */
export function createClimate(seed) {
  const r = rng(seed * 7919 + 17);
  const n = Array.from({ length: 8 }, (_, i) => noise1(seed * 131 + i * 977 + 3));
  const episodes = [];
  // arrive in fair weather, and see the first change within a usual visit
  let t = r.range(330, 600);
  for (let i = 0; i < 40; i++) {
    let kind;
    if (i === 0) kind = r() < 0.55 ? 'shower' : 'squall';
    else if (i === 1) kind = 'storm';
    else { const x = r(); kind = x < 0.45 ? 'shower' : x < 0.8 ? 'squall' : 'storm'; }
    const K = KINDS[kind];
    const e = {
      kind, start: t,
      cloud: r.range(...K.cloud), rain: r.range(...K.rain), storm: r.range(...K.storm), wind: r.range(...K.wind),
      veer: r.range(...K.veer) * (kind === 'shower' ? 1 : r.sign() > 0 ? 1 : 0.6), build: r.range(...K.build), hold: r.range(...K.hold), decay: r.range(...K.decay),
    };
    e.end = e.start + e.build + e.hold + e.decay;
    episodes.push(e);
    // a long fair spell before the next one (a shower may come back sooner)
    t = e.end + (kind === 'shower' ? r.range(420, 1100) : r.range(720, 1500));
  }

  /** The natural weather at time t into `out`: cloud, rain, storm, windSpeed, windAngle, gustiness. */
  function at(t, out = {}) {
    // fair-weather background: drifting cumulus, a trade wind that freshens and eases and veers a little
    const cloudBg = 0.1 + 0.2 * (0.5 + 0.5 * n[0](t / 380)) + 0.05 * n[1](t / 90);
    const windBg = 4.6 + 1.6 * n[2](t / 300) + 0.7 * n[3](t / 75);
    let angle = TRADE_ANGLE + 0.32 * n[4](t / 900);
    let cloud = cloudBg, rain = 0, storm = 0, wind = windBg, active = null;
    for (const e of episodes) {
      if (t < e.start - 1) break;
      if (t > e.end + 1) continue;
      active = e;
      const x = t - e.start, b = e.build, h = e.hold, d = e.decay;
      const eC = envelope(x, 0, b, b + h, b + h + d);
      const eW = envelope(x, b * 0.45, b * 1.02, b + h * 0.95, b + h + d * 0.7);
      const eR = envelope(x, b * 0.78, b + h * 0.12, b + h * 0.9, b + h + d * 0.5);
      const eS = envelope(x, b * 0.95, b + h * 0.25, b + h * 0.8, b + h + d * 0.25);
      cloud = Math.max(cloud, cloudBg + (e.cloud - cloudBg) * eC);
      // rain comes in cells: heavier and lighter bursts under the same cloud
      rain = e.rain * eR * (0.74 + 0.26 * n[5](t / 26));
      storm = e.storm * eS * (0.82 + 0.18 * n[6](t / 44));
      // the gust front arrives just ahead of the rain
      const front = Math.exp(-(((x - b) / 40) ** 2)) * (e.kind === 'shower' ? 0.15 : 0.3);
      wind = windBg + (e.wind - windBg) * eW + e.wind * front * ramp(0, b * 0.5, x);
      angle += e.veer * eW;
    }
    out.cloud = Math.min(1, cloud);
    out.rain = Math.min(1, rain);
    out.storm = Math.min(1, storm);
    out.windSpeed = wind;
    out.windAngle = angle;
    out.gustiness = 0.26 + 0.5 * Math.min(1, storm * 0.8 + Math.max(0, wind - 7) / 14);
    out.episode = active;
    return out;
  }

  return { episodes, at };
}
