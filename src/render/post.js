// Scene (4x MSAA) → sunbeams marched through the water at half resolution → bloom on real light only →
// tone mapping → a light grade. No grain, no vignette, no aberration.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, pass, rtt, uniform, uv, vec2, vec3, vec4, float, texture, screenCoordinate, interleavedGradientNoise,
  getViewPosition, length, normalize, max, min, exp, dot, pow, smoothstep, mix, renderOutput, luminance, floor, fract, abs, hash,
  step,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { uniforms } from './optics.js';
import { D, LAYERS } from './depth-light.js';
import { WS } from '../world/weather-uniforms.js';
import { detailTexture, detailSlopeTexture } from './surface-detail.js';

export function createPost({ renderer, scene, camera, causticTexture, beamSteps = 28, samples = 4, show = null }) {
  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples });
  const color = scenePass.getTextureNode('output');
  const depth = scenePass.getTextureNode('depth');

  // The quad that runs post has its own camera, so the scene camera is passed in by hand.
  const projectionInverse = uniform(new THREE.Matrix4());
  const cameraWorld = uniform(new THREE.Matrix4());
  const eye = uniform(new THREE.Vector3());
  const beamStrength = uniform(1);
  // what is used: the above, less under cloud and in rain (set in render())
  const beamGate = uniform(1);
  // the eye opening up under a dark sky, so a storm is dim but still readable
  const exposure = uniform(1);
  // being hit in the dark: the edges of sight closing in, dark red; and blacking out altogether
  const hurt = uniform(0), black = uniform(0);
  // a blow: the view jolts and judders (0..1), in screen space so it never fights the swimmer's own camera
  const shake = uniform(0);
  // something lunging at you out of the dark: the view smears outward from the middle (0..1)
  const blur = uniform(0);
  const detail = detailTexture();
  const torchSteps = Math.max(8, Math.round(beamSteps * 0.6));

  const MAX_DIST = 30;
  const beamNode = Fn(() => {
    const st = uv();
    const d = depth.sample(st).x;
    const viewPos = getViewPosition(st, d, projectionInverse);
    const dist = length(viewPos);
    const dir = normalize(cameraWorld.mul(vec4(viewPos, 0)).xyz);
    const reach = min(dist, MAX_DIST);
    const step = reach.div(beamSteps);
    const jitter = interleavedGradientNoise(screenCoordinate.xy);
    const slant = uniforms.sunDirWater.xz.div(uniforms.sunDirWater.y);
    const t = uniforms.time;
    const sum = float(0).toVar();
    // no march at all when the eye is out of the water
    If(beamGate.greaterThan(0.001), () => {
      Loop(beamSteps, ({ i }) => {
        const s = float(i).add(jitter).mul(step);
        const p = eye.add(dir.mul(s));
        const under = smoothstep(0.0, 0.35, p.y.negate());
        // follow the sun ray up to the surface: every point on one ray gets the same value, hence shafts
        const entry = p.xz.add(slant.mul(p.y.negate().max(0)));
        const a = texture(causticTexture, entry.div(17.0).add(vec2(t.mul(0.0042), t.mul(0.0023)))).level(float(2.2)).g;
        const b = texture(detail, entry.div(23.0).add(vec2(t.mul(-0.0031), t.mul(0.0047)))).level(float(1)).b;
        const shaft = smoothstep(0.95, 2.1, a.mul(b.mul(2.1)));
        const fade = exp(p.y.min(0).mul(0.17)).mul(exp(s.mul(-0.07))).mul(smoothstep(0.4, 3.0, s));
        sum.addAssign(shaft.mul(fade).mul(under).mul(step));
      });
    });
    // light scatters mostly forward, so shafts are strongest looking toward the sun
    const mu = dot(dir, uniforms.sunDirWater);
    const g = 0.55;
    const phase = float(1 - g * g).div(pow(float(1 + g * g).sub(mu.mul(2 * g)), 1.5)).mul(0.24).add(0.1);
    // the torch's beam in the water: what the water (and a haze layer, more so) sends back along the look
    const torch = float(0).toVar();
    If(D.torch.greaterThan(0.002), () => {
      const reachT = min(dist, 24);
      const stepT = reachT.div(torchSteps);
      Loop(torchSteps, ({ i }) => {
        const s = float(i).add(jitter).mul(stepT);
        const p = eye.add(dir.mul(s));
        const v = p.sub(D.torchPos);
        const r2 = dot(v, v).max(0.02);
        const r = r2.sqrt();
        const c = dot(v.div(r), D.torchDir);
        // (the cone as the torch throws it on surfaces, depth-light.js, without the spill)
        const cone = smoothstep(0.93, 0.99, c).mul(0.5).add(smoothstep(0.87, 0.915, c).mul(0.42));
        let dens = float(1);
        for (const L of LAYERS) dens = dens.add(smoothstep(L.half * 1.3, L.half * 0.4, abs(p.y.add(L.depth))).mul(1.2));
        // (the water right at the lens adds little: a faint beam, never a fog over what it lights)
        torch.addAssign(cone.mul(exp(r.add(s).mul(-0.07))).mul(dens).div(r2.add(1.5)).mul(stepT));
      });
    });
    return vec4(sum.mul(phase), torch, 0, 1);
  })();

  const beams = rtt(beamNode);
  beams.setResolutionScale(0.5);

  const beamTexel = uniform(new THREE.Vector2(1 / 960, 1 / 540));

  // Water on the lens just after surfacing: a sheet draining downward, then a few drops that slide and dry.
  const wetness = uniform(0);
  const wetTime = uniform(10);
  const slopeTex = detailSlopeTexture();
  const lens = Fn(() => {
    const p = uv();
    const t = wetTime;
    // smooth, broad lumps of water stretched downward, read from a blurred mip so there is no grain
    const run = texture(slopeTex, p.mul(vec2(2.3, 0.2)).add(vec2(0, t.mul(-0.34)))).level(float(2.8)).rg.mul(2).sub(1);
    // the draining edge is uneven across the lens and soft
    const uneven = texture(slopeTex, vec2(p.x.mul(0.8), t.mul(0.07))).level(float(3.5)).r.sub(0.5);
    const front = t.mul(t).mul(2.6).add(t.mul(0.5)).sub(0.12).add(uneven.mul(0.5));
    const sheet = smoothstep(front.sub(0.05), front.add(0.3), p.y);
    let offset = run.mul(vec2(0.022, 0.006)).mul(sheet);
    // the thick lip of the sheet bends the picture most
    const lip = smoothstep(0.16, 0.0, abs(p.y.sub(front.add(0.08))));
    offset = offset.add(vec2(run.x.mul(0.01), lip.mul(-0.012)).mul(lip));

    const grid = vec2(15, 8.5);
    const g = p.mul(grid).add(vec2(run.x.mul(0.1), t.mul(-0.22))).add(vec2(0, 40));
    const cell = floor(g);
    const id = cell.x.add(cell.y.mul(61));
    const centre = vec2(hash(id), hash(id.add(19))).mul(0.5).add(0.25);
    const d = fract(g).sub(centre);
    const radius = hash(id.add(43)).mul(hash(id.add(97))).mul(0.17).add(0.045);
    // no two drops are round: wobble the outline, and let them hang a little long
    const wobble = texture(slopeTex, g.mul(0.37)).level(float(2)).rg.mul(2).sub(1);
    const r = length(d.add(wobble.mul(radius.mul(0.45))).mul(vec2(1.12, 0.82)));
    const alive = step(0.84, hash(id.add(71))).mul(smoothstep(0.0, 0.4, hash(id.add(5)).mul(1.3).add(0.5).sub(t)));
    const drop = smoothstep(radius, radius.mul(0.55), r).mul(alive).mul(float(1).sub(sheet));
    // a drop is a tiny lens: it shows the scene behind it flipped and shrunk
    offset = offset.add(d.div(grid).mul(-1.6).mul(drop));
    const glint = smoothstep(0.35, 0.0, length(d.add(vec2(radius.mul(0.35), radius.mul(0.4))).div(radius))).mul(drop);
    const edge = smoothstep(radius.mul(0.65), radius, r).mul(drop);
    return vec4(offset.mul(wetness), lip.mul(0.05).add(glint.mul(0.22)).mul(wetness), edge.mul(wetness).mul(0.45));
  });

  const composite = Fn(() => {
    const water = lens();
    // (a shake: a jolt that rattles, zoomed in a hair so the frame's edge never shows)
    const jolt = vec2(fract(uniforms.time.mul(23.7)).sub(0.5), fract(uniforms.time.mul(17.3).add(0.4)).sub(0.5)).mul(shake.mul(shake).mul(0.045));
    const st = uv().sub(0.5).mul(float(1).sub(shake.mul(0.05))).add(0.5).add(jolt).add(water.xy);
    // a small tent blur removes the march jitter without smearing the shafts
    let bt = beams.sample(st).rg.mul(4);
    for (const [x, y, w] of [[1.5, 0, 2], [-1.5, 0, 2], [0, 1.5, 2], [0, -1.5, 2], [1.5, 1.5, 1], [-1.5, 1.5, 1], [1.5, -1.5, 1], [-1.5, -1.5, 1]]) {
      bt = bt.add(beams.sample(st.add(beamTexel.mul(vec2(x, y)))).rg.mul(w));
    }
    bt = bt.div(16);
    const b = bt.x;
    // passing through a layer where the temperature changes, the view wavers as through heat
    const st2 = st.add(texture(slopeTex, st.mul(vec2(3.1, 2.3)).add(vec2(uniforms.time.mul(0.05), uniforms.time.mul(-0.07)))).level(float(1.5)).rg.sub(0.5).mul(D.shimmer.mul(0.007)));
    const base = color.sample(st2).toVar();
    // (a few taps toward the middle: paid for only while it lasts)
    If(blur.greaterThan(0.01), () => {
      const k = st2.sub(0.5).mul(blur.mul(-0.04));
      base.addAssign(color.sample(st2.add(k.mul(0.33))).level(0).add(color.sample(st2.add(k.mul(0.66))).level(0)).add(color.sample(st2.add(k)).level(0)));
      base.mulAssign(0.25);
    });
    const light = vec3(0.55, 0.93, 0.95).mul(b).mul(0.13).mul(beamGate);
    const beam = vec3(0.86, 0.86, 0.8).mul(bt.y).mul(D.torch).mul(0.008);
    return vec4(base.rgb.add(light).add(beam).mul(float(1).sub(water.w.mul(0.22))).add(water.z).mul(exposure).mul(D.adapt), base.a);
  })();

  const lit = rtt(composite);
  const glow = bloom(lit, 0.22, 0.5, 2.4); // only the sun and its glints are this bright
  const mapped = renderOutput(lit.add(glow));

  const saturation = uniform(1.07);
  const contrast = uniform(1.03);
  const graded = Fn(() => {
    const c = mapped.rgb.toVar();
    c.assign(c.sub(0.5).mul(contrast).add(0.5));
    c.assign(mix(vec3(luminance(c)), c, saturation));
    // hurt: sight closes in from the edges, darkened and reddened, with a pulse; black: gone
    If(hurt.add(black).greaterThan(0.001), () => {
      const q = uv().sub(0.5).mul(vec2(1.6, 1.25));
      const ragged = texture(slopeTex, uv().mul(vec2(2.2, 1.6))).level(float(2)).r.sub(0.5).mul(0.25);
      const r = length(q).add(ragged);
      // (not so far in that what has you is lost in it: the middle half of the view stays clear)
      const edge = smoothstep(mix(float(0.95), float(0.5), hurt), mix(float(1.3), float(1.05), hurt), r);
      c.assign(mix(c, c.mul(vec3(0.5, 0.05, 0.04)).add(vec3(0.045, 0, 0.002)), edge.mul(hurt.min(1)).mul(0.88)));
      c.assign(c.mul(float(1).sub(black)));
    });
    return vec4(c.max(0), 1);
  })();

  pipeline.outputColorTransform = false;
  // ?show=caustics|beams looks at one stage on its own (debugging only)
  if (show === 'caustics') pipeline.outputNode = vec4(texture(causticTexture, uv().mul(vec2(1.78, 1))).rgb.mul(0.5), 1);
  else if (show === 'beams') pipeline.outputNode = vec4(vec3(beams.sample(uv()).r.mul(0.13)), 1);
  else pipeline.outputNode = graded;

  const size = new THREE.Vector2();
  return {
    pipeline,
    scenePass,
    bloom: glow,
    beamStrength,
    exposure,
    hurt,
    shake,
    blur,
    black,
    wetness,
    wetTime,
    saturation,
    contrast,
    render() {
      // (and none past 40 m: no sunbeam reaches that far, and the march is skipped)
      const deep = Math.min(1, Math.max(0, (D.depth.value - 22) / 18));
      beamGate.value = beamStrength.value * Math.pow(WS.sunVis, 1.5) * (1 - 0.8 * Math.min(1, WS.rain * 1.5)) * (1 - deep * deep * (3 - 2 * deep));
      const level = 0.35 * WS.sunVis + 0.65 * WS.skyLight;
      // (fading out with depth: down where no sky reaches, day and night are the same dark, and the depth's own
      // eye adaptation, depth-light.js, is all the opening up there is)
      const sky = Math.min(1, Math.max(0, (D.depth.value - 30) / 90));
      const want = 1 + (Math.min(1.6, 1 / (0.45 + 0.55 * level)) - 1) * (1 - sky);
      exposure.value += (want - exposure.value) * Math.min(1, 1 / 45 + Math.abs(want - exposure.value) * 0.02);
      camera.updateMatrixWorld();
      projectionInverse.value.copy(camera.projectionMatrixInverse);
      cameraWorld.value.copy(camera.matrixWorld);
      eye.value.setFromMatrixPosition(camera.matrixWorld);
      renderer.getDrawingBufferSize(size);
      beamTexel.value.set(2 / size.x, 2 / size.y);
      pipeline.render();
    },
  };
}
