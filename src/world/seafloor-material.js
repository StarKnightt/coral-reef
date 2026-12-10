// What the open sea floor is made of, as it goes down. Pale coral sand on the platform, patched with rubble
// and algal turf where the island reefs' beds reach out; finer and greyer with depth until, past a hundred
// metres or so, it is silt: smooth, pocked by burrows, dusted on every ledge. Anything too steep to hold sand is
// rock, limestone laid down in beds, with sponges and crusts on it where there is light enough for them and
// bare grey stone below. Shared by the open floor's mesh (seafloor.js) and the deep edge of the home reef's
// (terrain.js), so the two are one floor where they meet.
import { float, vec2, vec3, color, texture, mix, smoothstep, normalize, abs, cos, max, length } from 'three/tsl';
import { detailTexture, detailSlopeTexture } from '../render/surface-detail.js';
import { OCEAN } from './archipelago.js';

/**
 * How much of the floor here is a pinnacle's reef (garden.js plants its corals): its crown is rubble and turf
 * between the colonies, not white sand. The pinnacles are fixed for the session, so they are built into the shader.
 */
const crownCover = (wp) => {
  let cover = float(0);
  for (const p of OCEAN.pinnacles) {
    if (p.top < -40) continue;
    const R = Math.min(22, p.base * 0.55);
    const near = smoothstep(R, R * 0.45, length(wp.xz.sub(vec2(p.x, p.z))));
    cover = max(cover, near.mul(smoothstep(p.top - 18, p.top - 7, wp.y)));
  }
  return cover;
};

/** How rocky a fragment is: too steep for sand, plus outcrops on the flats (fewer where silt has buried them). */
export const rockinessAt = (wp, n, detail) => {
  const ragged = texture(detail, wp.xz.mul(0.071)).b.sub(0.5);
  const slope = float(1).sub(n.y);
  const silt = smoothstep(-45, -120, wp.y);
  const outcrop = smoothstep(0.72, 0.82, texture(detail, wp.xz.mul(0.013).add(0.41)).b).mul(float(1).sub(silt.mul(0.8)));
  return max(smoothstep(0.22, 0.4, slope.add(ragged.mul(0.18))), outcrop.mul(0.85));
};

/** The floor's colour: sand or silt, rock where it is steep, all of it as albedo (the water does the rest). */
export const deepFloorColor = (wp, n, cavity, rock) => {
  const detail = detailTexture();
  // ---------- sand down to silt ----------
  const big = texture(detail, wp.xz.mul(0.031)).b;
  const mid = texture(detail, wp.xz.mul(0.27)).b;
  const grain = texture(detail, wp.xz.mul(1.3)).a;
  const silt = smoothstep(-42, -130, wp.y).toVar();
  const sand = mix(color('#d3c9ac'), color('#e2dac2'), smoothstep(0.3, 0.75, big)).mul(grain.mul(0.16).add(0.9)).toVar();
  // where the island reefs' beds reach out: rubble and algal turf, as the island ground paints them
  const bed = smoothstep(0.52, 0.66, texture(detail, wp.xz.mul(0.031).add(0.27)).b.add(texture(detail, wp.xz.mul(0.11)).b.mul(0.35)).sub(0.12));
  const reefy = mix(color('#6f7552'), color('#8a7a52'), smoothstep(0.5, 0.75, mid));
  sand.assign(mix(sand, reefy.mul(grain.mul(0.5).add(0.7)), max(bed.mul(smoothstep(-48, -28, wp.y)).mul(0.8), crownCover(wp).mul(0.92))));
  // silt: paler, greyer, smooth; burrows and the mounds thrown up beside them
  const pock = smoothstep(0.8, 0.92, float(1).sub(texture(detail, wp.xz.mul(0.83)).g));
  const deepTone = mix(color('#b9b4a2'), color('#a8a596'), smoothstep(-110, -240, wp.y));
  const mud = mix(deepTone, deepTone.mul(1.08), smoothstep(0.35, 0.7, big)).mul(grain.mul(0.08).add(0.95)).mul(float(1).sub(pock.mul(0.3)));
  // dark flecks: detritus fallen from above, gathering in the hollows
  const fleck = smoothstep(0.86, 0.95, texture(detail, wp.xz.mul(2.1).add(0.13)).g).mul(0.25);
  const soft = mix(sand, mud.mul(float(1).sub(fleck)), silt);

  // ---------- rock: limestone in beds, crusted with life where the light still reaches ----------
  const stone = vec3(0).toVar();
  const rocky = rock.toVar();
  // seen from three sides, so a ledge's top is as grainy as the face below it
  const w0 = abs(n).mul(abs(n)).mul(abs(n));
  const w = w0.div(w0.x.add(w0.y).add(w0.z));
  const side = (scale) => texture(detail, wp.zy.mul(scale)).mul(w.x).add(texture(detail, wp.xz.mul(scale)).mul(w.y)).add(texture(detail, wp.xy.mul(scale)).mul(w.z));
  // bedding planes: bands by height, thick and thin, wandering a little across the face; mostly a change of
  // tone, with the odd darker seam
  const warp = texture(detail, wp.xz.mul(0.017)).b.mul(0.35);
  const beds = texture(detail, vec2(wp.x.mul(0.0023).add(wp.z.mul(0.0017)), wp.y.mul(0.036).add(warp))).b;
  const s1 = side(0.23), s2 = side(1.1);
  // big stains and blotches across the beds: the rock is not one colour from bed to bed
  const blot = texture(detail, wp.xz.mul(0.0061).add(wp.y.mul(0.004))).b;
  const base = mix(mix(color('#87816f'), color('#9a937f'), smoothstep(0.35, 0.65, beds)), color('#6b665a'), smoothstep(0.8, 0.9, beds).mul(0.35))
    .mul(mix(float(0.86), float(1.1), smoothstep(0.3, 0.7, blot)));
  // weathered blocks: joints and pits break the face up across the beds
  stone.assign(base.mul(s1.b.mul(0.5).add(0.72)).mul(s2.a.mul(0.34).add(0.82)).mul(smoothstep(0.08, 0.3, s1.g).mul(0.3).add(0.7)));
  // encrusting sponges and coralline crusts in patches, thinning out with depth
  const life = smoothstep(-160, -30, wp.y);
  const patch = smoothstep(0.6, 0.72, s1.g.oneMinus());
  const hue = s2.b;
  const crust = mix(mix(color('#c26a36'), color('#c9a540'), smoothstep(0.35, 0.55, hue)), color('#7d4f8c'), smoothstep(0.62, 0.75, hue));
  stone.assign(mix(stone, crust, patch.mul(life).mul(0.75)));
  // silt settles on every ledge and upward face
  const dust = smoothstep(0.35, 0.75, n.y).mul(smoothstep(-30, -90, wp.y).mul(0.6).add(0.25));
  stone.assign(mix(stone, deepTone, dust));
  const c = mix(soft, stone, rocky);
  // crevices, overhang feet and the base of walls hold shadow
  return c.mul(mix(float(1), cavity, 0.85));
};

/** The floor's normal: bedding ledges and knobs on rock, soft lumps and (shallow) current ripples on sand. */
export const deepFloorNormal = (wp, n0, rock) => {
  const detail = detailTexture();
  const slopes = detailSlopeTexture();
  // sand and silt: lumps, burrow mounds, and long current ripples on the platform only
  const a = texture(slopes, wp.xz.mul(0.37)).rg.mul(2).sub(1);
  const b = texture(slopes, wp.xz.mul(2.3)).rg.mul(2).sub(1);
  const deep = smoothstep(-45, -100, wp.y);
  const wander = texture(detail, wp.xz.mul(0.045)).b.mul(9);
  const phase = wp.x.mul(0.36).add(wp.z.mul(0.93)).mul(7.5).add(wander);
  const ripple = cos(phase).mul(0.14).mul(float(1).sub(deep)).mul(smoothstep(0.35, 0.6, texture(detail, wp.xz.mul(0.02).add(0.5)).b));
  const tiltSoft = a.mul(0.22).add(b.mul(mix(float(0.16), float(0.07), deep))).add(vec2(ripple.mul(0.36), ripple.mul(0.93)));
  const soft = normalize(n0.sub(vec3(tiltSoft.x, 0, tiltSoft.y)));
  // rock: knobs from the side, and ledges where the beds stand out
  const ax = abs(n0.x), az = abs(n0.z);
  const sx = texture(slopes, wp.zy.mul(0.45)).rg.mul(2).sub(1), sz = texture(slopes, wp.xy.mul(0.45)).rg.mul(2).sub(1);
  const fx = texture(slopes, wp.zy.mul(1.9)).rg.mul(2).sub(1), fz = texture(slopes, wp.xy.mul(1.9)).rg.mul(2).sub(1);
  const bump = sx.mul(0.55).add(fx.mul(0.3)).mul(ax).add(sz.mul(0.55).add(fz.mul(0.3)).mul(az)).div(ax.add(az).add(1e-3));
  const ledge = texture(detail, vec2(wp.x.mul(0.0023).add(wp.z.mul(0.0017)), wp.y.mul(0.036).add(texture(detail, wp.xz.mul(0.017)).b.mul(0.35)))).b;
  const hard = normalize(n0.add(vec3(bump.x.mul(ax.add(0.2)), smoothstep(0.55, 0.75, ledge).sub(0.35).mul(0.9).add(bump.y.mul(0.5)), bump.x.mul(az.add(0.2)))));
  return normalize(mix(soft, hard, rock));
};
