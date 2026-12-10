// What the fish can sense, worked out once a frame and shared by the schools (on the GPU) and the single fish:
// where the swimmer is and how hard it is coming, how long it has kept still, where the turtle is, and the
// thump of anything hitting the surface.
import * as THREE from 'three/webgpu';
import { clamp } from '../core/noise.js';

const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

/** A flat-out sprint is about this fast (m/s); `rush` is the swimmer's speed measured against it. */
const SPRINT = 3.3;
/** How fast a fright travels outward from a splash, in m/s. */
export const SHOCK_SPEED = 10;
export const SHOCKS = 2;

/** How far a shock of this strength is felt at all. */
export const shockReach = (strength) => 5 + 9 * strength;

export function createSenses() {
  const player = {
    position: new THREE.Vector3(0, 100, 0),
    velocity: new THREE.Vector3(),
    /** unit vector along the velocity, zero when still */
    course: new THREE.Vector3(),
    speed: 0,
    /** 0 drifting, 1 sprinting */
    rush: 0,
    /** 0..1, grows while the swimmer hangs still in the water: fish relax and the bold ones come to look */
    calm: 0,
  };
  const turtle = { position: new THREE.Vector3(0, 100, 0), present: false };
  /** The reef shark on its rounds. It never catches anything, but nothing waits to find that out. */
  const predator = { position: new THREE.Vector3(0, 100, 0), course: new THREE.Vector3(), present: false };
  const shocks = Array.from({ length: SHOCKS }, () => ({ at: new THREE.Vector3(0, 100, 0), start: -100, strength: 0, id: 0 }));
  const last = new THREE.Vector3();
  let have = false, nextShock = 0, shockId = 0, now = 0;

  function shock(at, strength) {
    const s = shocks[nextShock];
    nextShock = (nextShock + 1) % SHOCKS;
    s.at.copy(at);
    s.start = now;
    s.strength = clamp(strength, 0, 1);
    s.id = ++shockId;
  }

  return {
    player,
    turtle,
    predator,
    shocks,
    shock,
    /** How hard a shock is felt at `distance` right now, 0..1, and 0 before its front has arrived. */
    shockAt(s, distance, time) {
      const age = time - s.start - distance / SHOCK_SPEED;
      if (age < 0 || s.strength <= 0) return 0;
      return Math.exp(-age * 3.5) * s.strength * clamp(1 - distance / shockReach(s.strength));
    },
    /** Anything the swimmer does at the surface is felt below. */
    listen(swimmer) {
      swimmer.on((type, data) => {
        if (type === 'breach') shock(data.at, 0.75);
        else if (type === 'splashdown') shock(data.at, clamp(0.45 + data.speed * 0.2, 0.5, 1));
        else if (type === 'dive') shock(data.at, 0.55);
        else if (type === 'surface') shock(data.at, 0.25);
        else if (type === 'teleport') { have = false; player.calm = 0; }
      });
    },
    update(dt, time, camera, swimmer, turtleRef) {
      now = time;
      player.position.copy(camera.position);
      // a fixed shot is an eye, not a body: it has no speed and nobody comes to look at it
      const held = swimmer?.held ?? false;
      if (!have || held || dt <= 0) {
        if (held || !have) player.velocity.set(0, 0, 0);
      } else {
        player.velocity.copy(camera.position).sub(last).divideScalar(dt);
        if (player.velocity.lengthSq() > 64) player.velocity.set(0, 0, 0); // the camera jumped
      }
      last.copy(camera.position);
      have = true;
      player.speed = player.velocity.length();
      player.rush = clamp(player.speed / SPRINT);
      if (player.speed > 1e-3) player.course.copy(player.velocity).divideScalar(player.speed);
      else player.course.set(0, 0, 0);
      // trust takes a few seconds to earn and one kick to lose
      const still = !held && player.speed < 0.3 && camera.position.y < -0.4;
      player.calm = still ? damp(player.calm, 1, 0.3, dt) : damp(player.calm, 0, player.speed > 1 ? 3 : 0.8, dt);
      if (turtleRef) {
        turtle.position.copy(turtleRef.position);
        turtle.present = true;
      }
    },
  };
}
