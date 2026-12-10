// What moves through the water leaves its mark on the surface: the boat a foaming track with a Kelvin wake
// spreading from it, you a ring of ripples for every stroke and a splash when you break through. The CPU keeps
// two short lists in uniform arrays (the boat's recent path, and ripple sources with their birth times); the sea
// surface's shader reads them only near where they are (a bounding circle each), so they cost nothing elsewhere.
import * as THREE from 'three/webgpu';
import { Fn, If, Loop, float, vec2, vec3, uniform, uniformArray, length, dot, clamp, exp, smoothstep, cos, min, mix, select } from 'three/tsl';

const TRAIL = 16;
const RINGS = 14;
/** Ripples spread at about this speed (m/s), and live this long (s). */
const RING_SPEED = 0.62, RING_LIFE = 5.5;

export function createWakes() {
  const trail = Array.from({ length: TRAIL }, () => new THREE.Vector4(0, -1e5, -1e4, 0)); // x, z, birth time, speed
  const rings = Array.from({ length: RINGS }, () => new THREE.Vector4(0, -1e5, -1e4, 0)); // x, z, birth time, strength
  const trailNode = uniformArray(trail, 'vec4');
  const ringNode = uniformArray(rings, 'vec4');
  const trailBox = uniform(new THREE.Vector4(0, 0, 0, 0)); // centre x, z, radius, on
  const ringBox = uniform(new THREE.Vector4(0, 0, 0, 0));
  let nextRing = 0, sinceRing = 0, sinceTrail = 0, lastBoat = null, time = 0, trailOn = false;
  const head = new THREE.Vector3(), lastHead = new THREE.Vector3();

  const ring = (x, z, strength) => {
    const r = rings[nextRing++ % RINGS];
    r.set(x, z, time, strength);
  };

  /**
   * TSL: vec3(slope x, slope z, foam) at a world xz, for time t. Zero (and nothing evaluated) away from the
   * boat's track and your ripples.
   */
  const at = Fn(([xz, t, detail]) => {
    const out = vec3(0).toVar();
    If(trailBox.w.greaterThan(0.5).and(length(xz.sub(trailBox.xy)).lessThan(trailBox.z)), () => {
      const best = vec3(1e9, 0, 0).toVar(); // distance, metres along the track, speed
      const away = vec2(0).toVar();
      const born = float(0).toVar();
      const along = float(0).toVar();
      Loop(TRAIL - 1, ({ i }) => {
        const a = trailNode.element(i), b = trailNode.element(i.add(1));
        const ab = b.xy.sub(a.xy);
        const L2 = dot(ab, ab).max(1e-4);
        const u = clamp(dot(xz.sub(a.xy), ab).div(L2), 0, 1);
        const off = xz.sub(a.xy.add(ab.mul(u)));
        const d = length(off);
        const L = L2.sqrt();
        If(d.lessThan(best.x).and(b.y.greaterThan(-1e4)), () => {
          best.assign(vec3(d, along.add(L.mul(u)), mix(a.w, b.w, u)));
          away.assign(off.div(d.max(1e-3)));
          born.assign(mix(a.z, b.z, u));
        });
        along.addAssign(select(b.y.greaterThan(-1e4), L, float(0)));
      });
      const d = best.x, s = best.y, v = best.z;
      const age = t.sub(born).max(0);
      // churned water straight behind the hull, widening and dying away
      const width = s.mul(0.05).add(1.0);
      const churn = exp(d.div(width).pow(2).negate()).mul(exp(age.div(10).negate())).mul(smoothstep(1.2, 5, v));
      // the Kelvin wake: two arms at 19.5 degrees either side of the track, with a few crests in each
      const armD = d.sub(s.mul(0.354)).sub(1.1);
      const arm = exp(armD.div(s.mul(0.035).add(0.55)).pow(2).negate()).mul(exp(age.div(16).negate()))
        .mul(smoothstep(1.5, 6, v)).mul(smoothstep(0.0, 2.5, s));
      const crest = cos(armD.mul(5.5).sub(t.mul(3)));
      const slope = away.mul(arm.mul(crest).mul(min(v.mul(0.03), float(0.4)))).add(away.mul(churn.mul(0.06)));
      const foam = churn.mul(detail.mul(0.55).add(0.55)).mul(0.9).add(arm.mul(smoothstep(5, 14, v)).mul(detail).mul(0.55));
      out.assign(vec3(slope, foam));
    });
    If(ringBox.w.greaterThan(0.5).and(length(xz.sub(ringBox.xy)).lessThan(ringBox.z)), () => {
      const s = vec3(0).toVar();
      Loop(RINGS, ({ i }) => {
        const r = ringNode.element(i);
        const age = t.sub(r.z);
        const to = xz.sub(r.xy);
        const d = length(to);
        const x = d.sub(age.mul(RING_SPEED).add(0.08));
        const live = smoothstep(RING_LIFE, RING_LIFE * 0.5, age).mul(smoothstep(-0.01, 0.05, age));
        const amp = r.w.mul(exp(age.mul(-0.75))).mul(live);
        // a short packet of crests riding out from where it started
        const env = exp(x.div(age.mul(0.12).add(0.12)).pow(2).negate());
        const tilt = cos(x.mul(15)).mul(env).mul(amp).mul(0.22);
        const splash = r.w.mul(exp(age.mul(-1.6))).mul(exp(d.div(age.mul(0.45).add(0.22)).pow(2).negate())).mul(live);
        s.addAssign(vec3(to.div(d.max(1e-3)).mul(tilt), splash.mul(detail.mul(0.6).add(0.5))));
      });
      out.addAssign(s);
    });
    return out;
  });

  return {
    at,
    /** Your ripples and the boat's track, from what they are doing this frame. */
    update(dt, t, swimmer, boat) {
      time = t;
      if (!swimmer) return;
      // ---- your ripples: a ring for each kick while you float, more as you go faster
      head.copy(swimmer.position);
      const speed = dt > 0 ? Math.hypot(head.x - lastHead.x, head.z - lastHead.z) / dt : 0;
      lastHead.copy(head);
      sinceRing += dt;
      const afloat = swimmer.state === 'float' || (swimmer.state === 'land' && head.y - 1.68 < 0.05 && head.y < 1.4);
      if (afloat && speed < 8 && sinceRing > (speed > 0.25 ? 0.42 - Math.min(0.2, speed * 0.08) : 1.6)) {
        sinceRing = 0;
        ring(head.x, head.z, Math.min(1, 0.25 + speed * 0.4));
      }
      let live = 0, cx = 0, cz = 0;
      for (const r of rings) if (t - r.z < RING_LIFE) { live++; cx += r.x; cz += r.y; }
      if (live) {
        cx /= live; cz /= live;
        let reach = 0;
        for (const r of rings) if (t - r.z < RING_LIFE) reach = Math.max(reach, Math.hypot(r.x - cx, r.y - cz) + (t - r.z) * RING_SPEED + 1.2);
        ringBox.value.set(cx, cz, reach, 1);
      } else ringBox.value.w = 0;

      // ---- the boat's track: a point every few metres (further apart at speed), the stern always the newest
      if (!boat) return;
      const bx = boat.position.x, bz = boat.position.z, h = boat.heading;
      const sx = bx - Math.cos(h) * 2.3, sz = bz + Math.sin(h) * 2.3;
      const v = Math.abs(boat.speed);
      sinceTrail += dt;
      if (!lastBoat) lastBoat = { x: sx, z: sz };
      const step = Math.max(2.2, v * 0.45);
      if (Math.hypot(sx - lastBoat.x, sz - lastBoat.z) > step || (v > 0.5 && sinceTrail > 1.5)) {
        for (let i = TRAIL - 1; i > 1; i--) trail[i].copy(trail[i - 1]);
        trail[1].set(lastBoat.x, lastBoat.z, t, v);
        lastBoat.x = sx; lastBoat.z = sz;
        sinceTrail = 0;
      }
      trail[0].set(sx, sz, t, v);
      if (Math.hypot(trail[1].x - sx, trail[1].y - sz) > 60) for (let i = 1; i < TRAIL; i++) trail[i].set(sx, sz, t - 60, 0); // moved by hand
      // the circle that holds the track and its spreading arms, while there is any of it left to see
      let L = 0, reach = 0, on = false;
      for (let i = 0; i < TRAIL; i++) {
        const p = trail[i];
        if (i) L += Math.hypot(p.x - trail[i - 1].x, p.y - trail[i - 1].y);
        if (t - p.z < 40 && p.w > 1.2) on = true;
        reach = Math.max(reach, Math.hypot(p.x - sx, p.y - sz) + L * 0.36 + 4);
      }
      trailOn = on;
      trailBox.value.set(sx, sz, reach, trailOn ? 1 : 0);
    },
    /** A splash where something hit the water: strength 0..1. */
    splash(x, z, strength = 1) { ring(x, z, strength); },
    get active() { return { trail: trailOn, rings: ringBox.value.w > 0.5 }; },
  };
}
