// The dhoni. It rides at anchor off the reef until you climb in (F beside it) or call it over (B); then it is
// how you cross the channels between the islands. W and S are the throttle, A and D the tiller, Shift opens
// it up. It will not run up a beach: it settles in the shallows and you wade the rest.
import * as THREE from 'three/webgpu';
import { waveHeight } from '../world/waves.js';
import { floorAt } from '../world/archipelago.js';
import { clamp } from '../core/noise.js';
import { windAt } from '../world/weather-wind.js';

const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
/** Least water the hull needs under it. */
const DRAFT = 0.55;
const REACH = 9;

export function createBoat({ mesh, swimmer, particles = null }) {
  const position = new THREE.Vector3(19, 0, -25);
  const bow = new THREE.Vector3(), side = new THREE.Vector3(), at = new THREE.Vector3();
  let heading = 2.4, speed = 0, lean = 0, called = false, sinceSpray = 0, drift = Math.random() * 6;
  // the weather's hand on the boat: heel away from the wind, a little leeway, and at anchor it lies to the wind
  const wind = { x: 0, z: 0, speed: 0, gust: 0 }, anchor = new THREE.Vector3(), rode = new THREE.Vector2();
  let heel = 0, anchored = false;
  const listeners = [];
  const emit = (type, data) => { for (const l of listeners) l(type, data); };

  const axes = () => {
    bow.set(Math.cos(heading), 0, -Math.sin(heading));
    side.set(Math.sin(heading), 0, Math.cos(heading));
  };
  const near = () => Math.hypot(swimmer.position.x - position.x, swimmer.position.z - position.z) < REACH;
  /** Water deep enough for the hull, d metres ahead (astern if negative)? */
  const afloat = (d) => floorAt(position.x + bow.x * d, position.z + bow.z * d) < -DRAFT;

  const vehicle = {
    speed: 0,
    /** Called by the swimmer every frame while aboard: moves the boat, puts your eyes in it. */
    drive(input, dt, time, eye) {
      anchored = false;
      axes();
      const push = input.forward * (input.forward < 0 ? 3 : input.boost ? 12 : 5.5);
      speed += push * dt;
      speed -= speed * (Math.abs(input.forward) > 0.05 ? 0.36 : 0.75) * dt;
      speed = clamp(speed, -3.5, 34);
      // the tiller bites harder the faster the water runs past it
      const turned = -input.strafe * 0.85 * clamp(Math.abs(speed) / 5, 0.2, 1) * Math.sign(speed + 0.3) * dt;
      heading += turned;
      lean = damp(lean, -input.strafe * clamp(speed / 14) * 0.22, 3, dt);
      advance(dt, time);
      eye.copy(position).addScaledVector(bow, -1.25);
      eye.y = mesh.position.y + 1.95;
      vehicle.speed = Math.abs(speed);
      return turned;
    },
  };

  function advance(dt, time) {
    axes();
    // feel for the bottom ahead of the stem (or behind the stern, backing off)
    const ahead = speed >= 0 ? 3.6 + speed * 0.35 : -3.4;
    if (!afloat(ahead)) {
      if (Math.abs(speed) > 2.5) emit('ground', { speed });
      speed = damp(speed, 0, 9, dt);
      if (!afloat(Math.sign(ahead) * 2.4)) speed = 0;
    }
    position.addScaledVector(bow, speed * dt);
    windAt(position.x, position.z, wind);
    // leeway: the part of the wind across the hull sets it sideways, more the slower it goes
    const across = wind.x * side.x + wind.z * side.z;
    const slow = 1 - clamp(Math.abs(speed) / 12) * 0.7;
    position.x += side.x * across * 0.006 * slow * dt;
    position.z += side.z * across * 0.006 * slow * dt;
    // heel: pressure on the canopy and topsides goes as the square of the wind, and a gust leans it further
    heel = damp(heel, clamp(-across * Math.abs(across) * 0.00028, -0.12, 0.12), 1.6, dt);
    const h = waveHeight(position.x, position.z, time);
    const fast = clamp(Math.abs(speed) / 16);
    mesh.position.set(position.x, h + 0.02 + fast * 0.1, position.z);
    mesh.rotation.set(
      (waveHeight(position.x + side.x, position.z + side.z, time) - waveHeight(position.x - side.x, position.z - side.z, time)) * 0.4 * (1 - fast * 0.6) + lean + heel,
      heading,
      (waveHeight(position.x + bow.x * 2, position.z + bow.z * 2, time) - waveHeight(position.x - bow.x * 2, position.z - bow.z * 2, time)) * 0.2 + fast * 0.07,
    );
    // spray off the bow at speed
    sinceSpray += dt;
    if (particles && Math.abs(speed) > 6 && sinceSpray > 0.07) {
      sinceSpray = 0;
      for (const s of [-1, 1]) {
        at.copy(position).addScaledVector(bow, 2.4).addScaledVector(side, s * 0.7);
        at.y = h + 0.15;
        particles.spray(at, 5, { speed: [0.6, 2.2 + fast * 2], up: 1.2 + fast * 2.2 });
      }
    }
  }

  function board() {
    if (swimmer.held) return;
    if (swimmer.mount) {
      // over the side, the shoreward one if there is a shore
      axes();
      const sign = floorAt(position.x + side.x * 4, position.z + side.z * 4) > floorAt(position.x - side.x * 4, position.z - side.z * 4) ? 1 : -1;
      at.copy(position).addScaledVector(side, sign * 1.9);
      at.y = mesh.position.y + 0.2;
      swimmer.ride(null, at);
      speed *= 0.3;
      emit('leave', { at });
      return;
    }
    if (!near()) { emit('far', {}); return; }
    called = false;
    axes();
    swimmer.steer(heading - Math.PI / 2, 0);
    swimmer.ride(vehicle);
    emit('board', { at: position });
  }

  swimmer.on((type) => {
    if (type === 'board') board();
    else if (type === 'call' && !swimmer.mount && !swimmer.held) { called = true; emit('called', {}); }
    // a touch that asks for the boat when it is out of reach calls it

    else if (type === 'teleport') called = false;
  });

  return {
    position,
    get heading() { return heading; },
    get speed() { return speed; },
    get near() { return near(); },
    get riding() { return swimmer.mount === vehicle; },
    /** On its way to you after a call (the HUD says so while it is). */
    get coming() { return called; },
    on(listener) { listeners.push(listener); },
    board,
    /** Send for the boat: it motors over to wherever you are. */
    call() { if (!swimmer.mount && !swimmer.held) { called = true; emit('called', {}); } },
    /** Put the boat somewhere (tests). */
    place(x, z, h = heading) { position.set(x, 0, z); heading = h; speed = 0; called = false; anchored = false; },
    update(dt, time) {
      if (swimmer.mount === vehicle || dt <= 0) return;
      if (called) {
        // it comes to you under its own power and stops a few strokes off
        anchored = false;
        const dx = swimmer.position.x - position.x, dz = swimmer.position.z - position.z;
        const d = Math.hypot(dx, dz);
        if (d < 6.5) { called = false; }
        else {
          const want = Math.atan2(-dz, dx);
          let turn = want - heading;
          turn = Math.atan2(Math.sin(turn), Math.cos(turn));
          heading += clamp(turn, -1.4 * dt, 1.4 * dt);
          const cruise = Math.min(22, 3 + d * 0.12) * clamp(1.2 - Math.abs(turn));
          speed = damp(speed, cruise, 1.2, dt);
          axes();
          if (!afloat(4 + speed * 0.4)) { called = false; }
        }
      }
      if (!called) {
        speed = damp(speed, 0, 1.2, dt);
        // at rest it swings on its anchor, bow to the wind once there is any, lying back on the rode
        drift += dt;
        const resting = Math.abs(speed) < 0.3;
        if (resting && !anchored) { anchored = true; anchor.copy(position); rode.set(0, 0); }
        if (!resting) anchored = false;
        if (anchored) {
          heading += Math.sin(drift * 0.07) * 0.004 * dt * 60;
          windAt(anchor.x, anchor.z, wind);
          if (wind.speed > 1.5) {
            let turn = Math.atan2(wind.z, -wind.x) - heading; // bow (cos h, -sin h) into the wind
            turn = Math.atan2(Math.sin(turn), Math.cos(turn));
            heading += clamp(turn, -1, 1) * Math.min(1, wind.speed / 12) * 0.25 * dt;
          }
          // a metre or two downwind of where it stopped, never more
          const k = 1 - Math.exp(-dt / 6);
          rode.x += (clamp(wind.x * 0.1, -1.8, 1.8) - rode.x) * k;
          rode.y += (clamp(wind.z * 0.1, -1.8, 1.8) - rode.y) * k;
          position.x = anchor.x + rode.x;
          position.z = anchor.z + rode.y;
        }
      }
      advance(dt, time);
    },
  };
}
