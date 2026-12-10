// The tropical sky: on a fair day a pale horizon, deepening blue overhead, a few trade-wind cumulus and one
// sun. The weather (weather-uniforms.js) builds the cloud up into grey overcast and dark storm cloud, dims the
// sun behind it, greys the horizon in rain and lights the cloud from inside when lightning strikes. The same
// function is the sky you see after surfacing, its reflection in the sea and the sky seen through the surface
// from below.
//
// The time of day (daylight.js) adds the rest: the glow of sunset and dawn, with the earth's shadow rising
// opposite under its pink band; then the night: the airglow along the horizon, the soft glow of the Milky Way
// with its dark lanes, the moon in its phase with a halo in thin air, cloud lit grey by it or standing black
// against the stars. The stars themselves are points drawn over the sky (night-sky.js), the countless faint
// ones that make the Milky Way grainy among them; they read starCover() to hide behind the same cloud. By day all of that is multiplied by exactly zero and the sky is as it always was.
import * as THREE from 'three/webgpu';
import {
  Fn, If, float, vec2, vec3, vec4, texture, color, positionWorldDirection, cameraPosition,
  dot, max, mix, smoothstep, pow, normalize, select, exp, cross, length, atan, sqrt, sin, clamp,
} from 'three/tsl';
import { uniforms, waterColor } from '../render/optics.js';
import { detailTexture } from '../render/surface-detail.js';
import { lensLevel } from './waves.js';
import { W } from './weather-uniforms.js';

/** The moon's angular radius: about one and a half times the real one, as the eye judges it. */
const MOON_R = 0.0095; // twice the real moon: the eye makes a low moon look bigger than it is

/**
 * The galaxy in the stars' frame (W.starRot): the pole of its plane and the way to its bright centre. Set so
 * that on the first night the band climbs out of the sea and arches overhead, its core well up in the east
 * while the moon goes down in the west.
 */
export const GAL_POLE = new THREE.Vector3(0.6948, -0.6668, 0.2695).normalize();
export const GAL_CENTRE = (() => {
  const c = new THREE.Vector3(0.5146, 0.7227, 0.4613);
  return c.addScaledVector(GAL_POLE, -c.dot(GAL_POLE)).normalize();
})();
export const GAL_SIDE = new THREE.Vector3().crossVectors(GAL_POLE, GAL_CENTRE).normalize();

/**
 * The galaxy's shape, along it (l, radians from the centre) and across it (b, the sine of the height off its
 * plane): how bright its light is (brightest toward the centre), how wide (widest there), and how much the dust
 * lanes take out of it. Written once for plain numbers (night-sky.js places its faint stars by them) and once
 * as nodes for the glow, with the same numbers.
 */
export const galaxy = {
  core: (l) => Math.exp(-1.4 * l * l) + 0.35 * Math.exp(-0.12 * l * l),
  width: (core) => 0.12 + 0.11 * core,
  // the long rift a little off the middle of the band, wandering, thick and thin; a thinner branch that splits
  // off it and comes back; both only toward the centre, where the band is bright enough to show them
  lanes(l, b) {
    const near = Math.exp(-0.45 * l * l);
    const c1 = 0.008 + 0.022 * Math.sin(1.3 * l + 0.4) + 0.012 * Math.sin(3.7 * l + 1.9) + 0.007 * Math.sin(8.9 * l + 0.3) + 0.004 * Math.sin(17.3 * l + 2.1);
    const w1 = Math.max(0.004, 0.016 + 0.009 * Math.sin(2.6 * l + 0.7) + 0.005 * Math.sin(7.1 * l + 1.3));
    const a1 = Math.exp(-(((b - c1) / w1) ** 2)) * (0.5 + 0.22 * Math.sin(4.1 * l + 2.3)) * (0.55 + 0.45 * Math.sin(6.3 * l + 0.9));
    const c2 = c1 - 0.034 - 0.018 * Math.sin(2.2 * l + 1.2);
    const w2 = 0.008 + 0.004 * Math.sin(5.3 * l);
    const on = Math.min(1, Math.max(0, (Math.sin(1.7 * l + 0.8) - 0.2) / 0.7));
    const a2 = Math.exp(-(((b - c2) / w2) ** 2)) * 0.38 * on * on * (3 - 2 * on);
    return (1 - (1 - a1) * (1 - a2)) * near;
  },
};
const galaxyNode = {
  core: (l) => exp(l.mul(l).mul(-1.4)).add(exp(l.mul(l).mul(-0.12)).mul(0.35)),
  width: (core) => float(0.12).add(core.mul(0.11)),
  lanes(l, b) {
    const near = exp(l.mul(l).mul(-0.45));
    const c1 = float(0.008).add(sin(l.mul(1.3).add(0.4)).mul(0.022)).add(sin(l.mul(3.7).add(1.9)).mul(0.012))
      .add(sin(l.mul(8.9).add(0.3)).mul(0.007)).add(sin(l.mul(17.3).add(2.1)).mul(0.004));
    const w1 = max(float(0.016).add(sin(l.mul(2.6).add(0.7)).mul(0.009)).add(sin(l.mul(7.1).add(1.3)).mul(0.005)), 0.004);
    const d1 = b.sub(c1).div(w1);
    const a1 = exp(d1.mul(d1).negate()).mul(float(0.5).add(sin(l.mul(4.1).add(2.3)).mul(0.22))).mul(float(0.55).add(sin(l.mul(6.3).add(0.9)).mul(0.45)));
    const c2 = c1.sub(0.034).sub(sin(l.mul(2.2).add(1.2)).mul(0.018));
    const w2 = float(0.008).add(sin(l.mul(5.3)).mul(0.004));
    const d2 = b.sub(c2).div(w2);
    const a2 = exp(d2.mul(d2).negate()).mul(0.38).mul(smoothstep(0.2, 0.9, sin(l.mul(1.7).add(0.8))));
    return float(1).sub(float(1).sub(a1).mul(float(1).sub(a2))).mul(near);
  },
};

/**
 * Builds the sky function. `lod` null samples the cloud textures with the usual derivatives; a number (or node)
 * reads that mip level, for use inside branches where derivatives do not exist.
 */
function makeSky(lod) {
  const tex = detailTexture();
  const read = (uvw) => (lod === null ? texture(tex, uvw) : texture(tex, uvw).level(lod));

  const cloudDensity = Fn(([p]) => {
    const drift = W.cloudDrift;
    // each layer drifts a little differently, so the clouds change shape as they go
    const base = read(p.mul(0.055).sub(drift.mul(0.055)).add(vec2(0, 0.31))).b;
    const mid = read(p.mul(0.19).sub(drift.mul(vec2(0.2, 0.26))).add(vec2(0.47, 0))).b;
    const fine = read(p.mul(0.67).sub(drift.mul(vec2(0.8, 0.62))).add(vec2(0, 0.11))).b;
    return base.mul(0.62).add(mid.mul(0.27)).add(fine.mul(0.11));
  });

  /** The night: base sky, airglow, the moon's light in the air, the Milky Way. Read at a fixed mip level. */
  const nightSky = Fn(([dir, h]) => {
    const out = vec3(0).toVar();
    If(W.night.greaterThan(0.001), () => {
      // a clear night is not black: starlight and airglow, a little brighter and greener toward the horizon
      const glowBand = exp(h.mul(-9)).mul(0.75).add(exp(h.sub(0.16).mul(h.sub(0.16)).mul(-60)).mul(0.25));
      out.assign(mix(vec3(0.0042, 0.0055, 0.0088), vec3(0.0016, 0.0022, 0.0042), smoothstep(0.0, 0.7, h)));
      out.addAssign(vec3(0.0016, 0.0026, 0.0018).mul(glowBand));
      // the moon lights the air: the whole dome bluer, and bright about the moon itself
      const mu = max(dot(dir, W.moonDir), 0);
      const lift = W.moonLight.mul(smoothstep(-0.05, 0.25, W.moonDir.y));
      // (a moonlit sky is the day's blue, but dim enough that the eye reads it nearly grey)
      out.addAssign(vec3(0.012, 0.0165, 0.027).mul(lift).mul(float(0.55).add(pow(mu, 3).mul(0.45))).mul(float(0.6).add(exp(h.mul(-4)).mul(0.4))));
      // the aureole: bright right round the disc, falling away fast, a faint wide glow beyond
      out.addAssign(vec3(0.2, 0.22, 0.26).mul(lift).mul(pow(mu, 24000).mul(1.6).add(pow(mu, 2500).mul(0.4)).add(pow(mu, 260).mul(0.07)).add(pow(mu, 30).mul(0.014))));
      // the Milky Way's glow: the light of stars too many and too faint to see one by one (the grain of it is
      // drawn as stars, night-sky.js). A soft band with no edge, brightest, widest and warmest toward the centre,
      // only gently mottled with star clouds, and crossed by thin dust lanes whose edges the noise roughens.
      const c = W.starRot.mul(dir);
      const b = dot(c, vec3(GAL_POLE.x, GAL_POLE.y, GAL_POLE.z));
      const gx = dot(c, vec3(GAL_CENTRE.x, GAL_CENTRE.y, GAL_CENTRE.z)), gy = dot(c, vec3(GAL_SIDE.x, GAL_SIDE.y, GAL_SIDE.z));
      const l = atan(gy, gx);
      const core = galaxyNode.core(l);
      const width = galaxyNode.width(core);
      const bb = b.div(width);
      const band = exp(bb.mul(bb).negate()).mul(0.78).add(exp(bb.mul(bb).mul(-0.16)).mul(0.22));
      const clouds = texture(detailTexture(), vec2(l.mul(1.7), b.mul(4.2))).level(1).b;
      const rough = texture(detailTexture(), vec2(l.mul(7.3), b.mul(26)).add(0.61)).level(0.5).b.sub(0.5);
      const lanes = clamp(galaxyNode.lanes(l, b.add(rough.mul(0.014))).mul(rough.mul(0.8).add(1)), 0, 0.8);
      const lum = band.mul(core.mul(1.25).add(0.25)).mul(clouds.mul(0.42).add(0.72)).mul(float(1).sub(lanes));
      // a cool grey-blue along the arms, warming to a pale cream and buff toward the centre
      const tint = mix(vec3(0.7, 0.79, 0.96), vec3(1.0, 0.86, 0.66), clamp(core.mul(0.75), 0, 1));
      // washed out by moonlight and twilight, lost low down in the thick air
      const dark = smoothstep(2.5, 6, W.starLimit).mul(smoothstep(0.0, 0.22, h));
      out.addAssign(tint.mul(lum).mul(0.015).mul(dark));
    });
    return out;
  });

  /** Twilight: the glow over where the sun went down (or will come up), and the earth's shadow opposite. */
  const twilight = Fn(([dir, h]) => {
    const out = vec3(0).toVar();
    If(W.dusk.greaterThan(0.001), () => {
      const flat = dir.xz.div(max(length(dir.xz), 1e-4));
      const sflat = W.sunTrue.xz.div(max(length(W.sunTrue.xz), 1e-4));
      const toward = dot(flat, sflat).mul(0.5).add(0.5);
      const depth = smoothstep(4, -10, W.sunTrue.y.mul(57.3)); // how far below the horizon the sun has gone
      // overhead: a deep blue that darkens as the sun sinks
      out.assign(mix(vec3(0.07, 0.11, 0.24), vec3(0.012, 0.02, 0.06), depth).mul(smoothstep(-0.05, 0.5, h)));
      // over the sun: orange at the horizon, yellow above, fading through lilac
      const low = exp(h.mul(-7));
      const glow = pow(toward, 2.5).mul(float(1).sub(depth.mul(0.7)));
      out.addAssign(mix(vec3(0.95, 0.42, 0.13), vec3(0.85, 0.62, 0.32), smoothstep(0.0, 0.12, h)).mul(low).mul(glow).mul(0.65));
      out.addAssign(vec3(0.28, 0.16, 0.3).mul(exp(h.mul(-2.5))).mul(pow(toward, 1.2)).mul(0.25));
      // opposite: the belt of pink over the blue-grey shadow of the earth climbing the sky
      const away = pow(float(1).sub(toward), 1.5);
      const shadowTop = depth.mul(0.12).add(0.03);
      const belt = smoothstep(shadowTop, shadowTop.add(0.05), h).mul(smoothstep(shadowTop.add(0.3), shadowTop.add(0.08), h));
      out.addAssign(vec3(0.42, 0.24, 0.3).mul(belt).mul(away).mul(float(1).sub(depth.mul(0.8))).mul(0.45));
      out.assign(mix(out, vec3(0.07, 0.085, 0.13).mul(float(1).sub(depth.mul(0.7))), smoothstep(shadowTop.add(0.02), shadowTop.sub(0.03), h).mul(away).mul(0.7)));
    });
    return out;
  });

  /** The moon's disc: its phase from where the sun really is, darker seas on it, the dark limb faintly lit. */
  const moonDisc = Fn(([dir]) => {
    const out = vec3(0).toVar();
    If(W.moonLight.greaterThan(0.001), () => {
      const m = W.moonDir;
      const along = dot(dir, m);
      If(along.greaterThan(0.9997), () => {
        const e1 = normalize(cross(m, vec3(0, 1, 0.001)));
        const e2 = cross(e1, m);
        const off = dir.sub(m.mul(along));
        const u = vec2(dot(off, e1), dot(off, e2)).div(MOON_R);
        const r2 = dot(u, u);
        If(r2.lessThan(1.06), () => {
          const z = sqrt(max(float(1).sub(r2), 0));
          const n = e1.mul(u.x).add(e2.mul(u.y)).sub(m.mul(z));
          const lit = smoothstep(-0.04, 0.08, dot(n, W.sunTrue));
          // the seas: broad darker patches, fixed on the face
          const seas = smoothstep(0.45, 0.62, texture(detailTexture(), u.mul(0.11).add(vec2(0.31, 0.62))).level(0).b);
          const grain = texture(detailTexture(), u.mul(0.42).add(0.2)).level(0).a;
          const albedo = float(1).sub(seas.mul(0.38)).mul(grain.mul(0.16).add(0.92)).mul(float(0.82).add(z.mul(0.18)));
          const edge = smoothstep(1.06, 0.94, r2);
          // (far brighter than anything it lights: the one thing in the night sky the eye cannot look at for long)
          const face = vec3(1.0, 0.97, 0.9).mul(albedo).mul(lit.mul(9).add(0.03)).mul(edge);
          out.assign(face.mul(W.moonLight));
        });
      });
    });
    return out;
  });

  return Fn(([dirIn]) => {
    const dir = normalize(dirIn);
    const h = max(dir.y, 0);
    const cloud = W.cloud, storm = W.storm;
    const day = W.daySky, night = W.night, dusk = W.dusk;
    // how far past a fair day's scattered cumulus the cover has built (0 on a fair day)
    const overcast = smoothstep(0.3, 0.95, cloud);
    let col = mix(color('#b4d3ee'), color('#6fadf0'), smoothstep(0.0, 0.2, h));
    col = mix(col, color('#2f7ce6'), smoothstep(0.14, 0.62, h));
    col = mix(col, color('#1f63d4'), smoothstep(0.6, 1.0, h));
    col = col.mul(day).add(twilight(dir, h).mul(dusk)).add(nightSky(dir, h).mul(night));
    // the moon sits behind everything else in the sky
    col = col.add(moonDisc(dir));
    // under a deck of cloud the dome itself is grey, a little brighter overhead than at the horizon
    const grey = mix(vec3(0.42, 0.47, 0.53), vec3(0.56, 0.6, 0.66), smoothstep(0.0, 0.6, h)).mul(mix(float(1), float(0.5), storm));
    const greyNight = vec3(0.006, 0.0075, 0.011).add(vec3(0.018, 0.022, 0.03).mul(W.moonLight));
    col = mix(col, grey.mul(W.skyLight.mul(0.5).add(0.5)).mul(day).add(greyNight.mul(night)).add(vec3(0.3, 0.2, 0.22).mul(grey).mul(dusk.mul(0.4))), smoothstep(0.5, 0.95, cloud));

    // cumulus on a layer overhead; as the cover builds they spread, merge and darken
    const plane = dir.xz.div(h.add(0.12)).mul(1.9);
    const d = cloudDensity(plane);
    // (0.585 is a fair day's cover, at cloud 0.18)
    const lo = float(0.585).sub(cloud.sub(0.18).mul(0.5)).clamp(0.3, 0.66);
    const soft = float(0.08).add(overcast.mul(0.12));
    const thin = float(1).sub(smoothstep(0.55, 0.95, dir.y).mul(float(0.8).mul(float(1).sub(overcast))));
    const cover = smoothstep(lo, lo.add(soft), d).mul(smoothstep(0.015, 0.1, dir.y)).mul(thin);
    const toward = cloudDensity(plane.add(uniforms.sunDir.xz.mul(0.22)));
    const shaded = float(1).sub(smoothstep(0.56, 0.72, toward).mul(0.75));
    const lit = shaded.mul(W.sunVis.mul(0.7).add(0.3));
    // thick cloud is dark underneath: the denser the column, the less light comes through it
    const thick = smoothstep(lo, lo.add(0.3), d).mul(overcast);
    const shadowCol = mix(color('#a8bdd8'), vec3(0.2, 0.22, 0.26), storm.mul(0.7).add(overcast.mul(0.3)));
    const litCol = mix(vec3(1.06, 1.05, 1.03), vec3(0.62, 0.65, 0.7), smoothstep(0.5, 1, cloud).mul(0.6).add(storm.mul(0.3)));
    const dayCloud = mix(shadowCol, litCol, lit).mul(float(1).sub(thick.mul(0.55))).mul(W.skyLight.mul(0.55).add(0.45));
    // at sunset the undersides catch the low sun; by night the moon greys them and edges them with silver,
    // and with no moon they are black shapes against the stars
    const sunAz = pow(dot(dir.xz.div(max(length(dir.xz), 1e-4)), W.sunTrue.xz.div(max(length(W.sunTrue.xz), 1e-4))).mul(0.5).add(0.5), 2);
    const duskCloud = mix(vec3(0.16, 0.08, 0.12), vec3(1.0, 0.45, 0.2), sunAz.mul(shaded)).mul(float(1).sub(thick.mul(0.6)));
    const moonMu = max(dot(dir, W.moonDir), 0);
    const silver = pow(moonMu, 24).mul(float(1).sub(smoothstep(0.62, 0.8, d))).mul(0.5);
    // (moonlit, the cloud is grey and a little brighter than the sky behind it; only thick storm cloud goes dark)
    const nightCloud = vec3(0.0018, 0.0021, 0.0028).add(vec3(0.026, 0.029, 0.034).mul(shaded.mul(0.5).add(0.5)).add(vec3(0.3, 0.32, 0.36).mul(silver)).mul(W.moonLight))
      .mul(float(1).sub(thick.mul(0.35)));
    const cloudCol = dayCloud.mul(day).add(duskCloud.mul(dusk.mul(0.7))).add(nightCloud.mul(night));
    col = mix(col, cloudCol, cover.mul(0.96));

    // distant towers sitting on the horizon (on a fair day: thunderheads build there as the weather turns)
    const around = dir.xz.div(max(dot(dir.xz, dir.xz).sqrt(), 1e-4));
    const bank = read(around.mul(0.43).add(vec2(0.2, 0.7))).b;
    const bankFine = read(vec2(around.x.mul(2.1).add(dir.y.mul(9)), around.y.mul(2.1).sub(dir.y.mul(7)))).b;
    const top = smoothstep(0.42, 0.75, bank).mul(float(0.085).add(overcast.mul(0.05))).add(bankFine.sub(0.5).mul(0.06));
    const tower = smoothstep(0.0, 0.012, top.sub(dir.y)).mul(smoothstep(-0.005, 0.02, dir.y));
    const towerCol = mix(color('#c3d5ea'), color('#f4f6f8'), smoothstep(0.0, 0.07, dir.y)).mul(mix(float(1), float(0.55), overcast));
    const towerLate = vec3(0.9, 0.5, 0.36).mul(sunAz.mul(0.8).add(0.2)).mul(dusk.mul(0.6)).add(vec3(0.003, 0.0035, 0.005).add(vec3(0.02, 0.024, 0.032).mul(W.moonLight)).mul(night));
    col = mix(col, towerCol.mul(day).add(towerLate), tower.mul(0.9).mul(float(1).sub(overcast.mul(0.9))));

    // rain: curtains hanging under the cloud toward the horizon, and the air thick with it
    const streak = read(vec2(around.x.mul(3.1).add(around.y.mul(1.7)), dir.y.mul(0.9).add(around.y.mul(0.2)))).b;
    const shafts = read(around.mul(0.9).add(vec2(0.61, 0.23))).b;
    const curtain = W.rain.mul(smoothstep(0.32, 0.0, dir.y)).mul(smoothstep(0.3, 0.75, streak).mul(0.35).add(0.65)).mul(smoothstep(0.25, 0.7, shafts).mul(0.6).add(0.4));
    col = mix(col, uniforms.airColor, curtain.mul(0.75));

    // haze at the very horizon, greyer and higher in rain (at night only the faint airglow lies there)
    const hazeDay = color('#c3dcef').mul(day).add(vec3(0.9, 0.5, 0.3).mul(sunAz).mul(dusk.mul(0.5))).add(vec3(0.005, 0.0068, 0.0105).add(vec3(0.012, 0.018, 0.03).mul(W.moonLight)).mul(night));
    col = mix(col, mix(hazeDay, uniforms.airColor, smoothstep(0.0, 0.5, W.haze)), exp(max(dir.y, 0).mul(mix(float(-34), float(-7), W.haze))).mul(0.75));

    // lightning lights the cloud from inside, brightest around the strike
    const near = pow(max(dot(dir, W.flashDir), 0), 3);
    col = col.add(vec3(0.78, 0.84, 1.0).mul(W.flash).mul(cover.mul(0.7).add(0.3)).mul(near.mul(1.5).add(0.18)));

    const mu = max(dot(dir, uniforms.sunDir), 0);
    const disc = smoothstep(0.99996, 0.999985, mu).mul(45);
    const halo = pow(mu, 900).mul(2.2).add(pow(mu, 40).mul(0.22)).add(pow(mu, 6).mul(0.07));
    // behind thin cloud the sun is a bright smudge, behind thick cloud nothing (and at night the key light is
    // the moon, drawn above: no sun's disc there)
    return col.add(uniforms.sunDisc.mul(disc.add(halo).mul(float(1).sub(cover.mul(0.92)))).mul(W.sunUp));
  });
}

export const skyColor = makeSky(null);
/** The sky, reading the cloud textures at a fixed mip level (inside shader branches). */
export const skyColorLevel = makeSky(1.5);

/**
 * How much of the sky along a direction is hidden by cloud, rain or the grey of an overcast, 0..1, for the stars
 * (read at a coarse mip level: it runs in their vertex shader).
 */
export const starCover = Fn(([dir]) => {
  const tex = detailTexture();
  const read = (uvw) => texture(tex, uvw).level(2);
  const drift = W.cloudDrift;
  const h = max(dir.y, 0);
  const plane = dir.xz.div(h.add(0.12)).mul(1.9);
  const d = read(plane.mul(0.055).sub(drift.mul(0.055)).add(vec2(0, 0.31))).b.mul(0.62)
    .add(read(plane.mul(0.19).sub(drift.mul(vec2(0.2, 0.26))).add(vec2(0.47, 0))).b.mul(0.27))
    .add(read(plane.mul(0.67).sub(drift.mul(vec2(0.8, 0.62))).add(vec2(0, 0.11))).b.mul(0.11));
  const overcast = smoothstep(0.3, 0.95, W.cloud);
  const lo = float(0.585).sub(W.cloud.sub(0.18).mul(0.5)).clamp(0.3, 0.66);
  const thin = float(1).sub(smoothstep(0.55, 0.95, dir.y).mul(float(0.8).mul(float(1).sub(overcast))));
  const cover = smoothstep(lo.sub(0.04), lo.add(0.08).add(overcast.mul(0.12)), d).mul(smoothstep(0.015, 0.1, dir.y)).mul(thin);
  const clear = float(1).sub(cover).mul(float(1).sub(smoothstep(0.5, 0.9, W.cloud))).mul(float(1).sub(W.haze.mul(0.9)));
  return float(1).sub(clear);
});

/** Behind everything: sky above the waterline, endless water below it, split per pixel at the lens. */
export const backgroundNode = Fn(() => {
  const dir = positionWorldDirection;
  const near = cameraPosition.add(dir.mul(0.22));
  const below = near.y.lessThan(lensLevel(near));
  return vec4(select(below, waterColor(dir), skyColor(dir)), 1);
})();

export const SKY_FALLBACK = new THREE.Color('#9cc4ee');
