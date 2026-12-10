// You, in the water and out of it. Momentum and drag make the swimming floaty; the surface is its own state
// machine: under water → a leap when you come up fast → floating with your eyes just above the swell → diving
// again. Where the water is too shallow to float you stand up and walk: up the beach, into the trees, over
// the hills, and back into the sea on the other side. Keyboard, mouse and touch all end up as the same few
// numbers in `input`.
import * as THREE from 'three/webgpu';
import { waveHeight } from '../world/waves.js';
import { HOME } from '../world/layout.js';
import { floorAt, WORLD_RADIUS } from '../world/archipelago.js';
import { clamp, mix } from '../core/noise.js';

const UP = new THREE.Vector3(0, 1, 0);
const FLOAT_EYE = 0.34;
// any lower while floating and the lens slices the water, showing a flat disc under the camera
const CLEAR = 0.15;
/** Eye height standing. */
const STAND = 1.68;
/** Water shallower than this and you stand; deeper than WADE and you are afloat again. */
const SHALLOW = 1.0, WADE = 1.3;
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

/** Tops of the corals as a height grid, so you glide over them instead of through them. */
export function coralHeights(colonies) {
  const step = 0.35, x0 = -48, z0 = -72, w = 258, h = 320;
  const grid = new Float32Array(w * h).fill(-99);
  const shape = { staghorn: [0.6, 0.55], table: [0.8, 0.5], boulder: [0.45, 0.45], brain: [0.45, 0.4], fan: [0.35, 1.0], tubes: [0.2, 0.5], leather: [0.35, 0.35], digitate: [0.28, 0.25], cauliflower: [0.26, 0.28] };
  for (const c of colonies) {
    const s = shape[c.name];
    if (!s) continue;
    const radius = s[0] * c.scale, top = c.y + s[1] * c.scale;
    const i0 = Math.max(0, Math.floor((c.x - radius - x0) / step)), i1 = Math.min(w - 1, Math.ceil((c.x + radius - x0) / step));
    const j0 = Math.max(0, Math.floor((c.z - radius - z0) / step)), j1 = Math.min(h - 1, Math.ceil((c.z + radius - z0) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(x0 + i * step - c.x, z0 + j * step - c.z) / (radius + step * 0.5);
        if (d > 1) continue;
        const k = j * w + i;
        grid[k] = Math.max(grid[k], top - d * d * s[1] * c.scale * 0.5);
      }
    }
  }
  return (x, z) => {
    const fx = (x - x0) / step, fz = (z - z0) / step;
    if (fx < 0 || fz < 0 || fx >= w - 1 || fz >= h - 1) return -99;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * w + i;
    const a = Math.max(grid[k], -8) * (1 - u) + Math.max(grid[k + 1], -8) * u;
    const b = Math.max(grid[k + w], -8) * (1 - u) + Math.max(grid[k + w + 1], -8) * u;
    return a * (1 - v) + b * v;
  };
}

/**
 * `obstacles(x, z, radius, out)` fills `out` with { x, z, r } circles you cannot walk through (tree trunks,
 * boulders). `platform(x, z)` is the height of any deck there (-Infinity for none). `solids(position, radius,
 * velocity)` pushes a swimmer out of anything solid under water (things.js). All optional.
 */
export function createSwimmer({ camera, element, colonies, coralTop = coralHeights(colonies), obstacles = null, platform = null, solids = null }) {
  /** The ground under a walker: the island, or a deck they are already up on (or one small step below). */
  const footing = (x, z, feet) => {
    const ground = floorAt(x, z);
    if (!platform) return ground;
    const deck = platform(x, z);
    return deck > ground && feet > deck - 0.6 ? deck : ground;
  };
  const input = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false };
  const keys = new Set();
  const stick = { x: 0, y: 0 };
  const buttons = { up: false, down: false };
  const listeners = [];
  const emit = (type, data = {}) => { for (const l of listeners) l(type, data); };

  const position = camera.position.clone();
  const velocity = new THREE.Vector3();
  const wish = new THREE.Vector3(), forward = new THREE.Vector3(), right = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  let yaw = 0, pitch = 0, wantYaw = 0, wantPitch = 0, roll = 0;
  let state = 'under';
  let held = true; // fixed shot: nothing moves until the player does something
  let stroke = 0, breath = 3.5, sinceLook = 10, levelling = 0, fovKick = 0, stateAge = 10;
  // on foot
  let grounded = true, stride = 0, bob = 0, wading = 0, mount = null;
  const blocks = [];
  const stateAt = (from) => {
    if (from[1] <= 0.05) return 'under';
    return floorAt(from[0], from[2]) > -SHALLOW ? 'land' : 'float';
  };

  function lookFrom(from, to) {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
    wantYaw = yaw = Math.atan2(-dx, -dz);
    wantPitch = pitch = Math.atan2(dy, Math.hypot(dx, dz));
  }

  /** Place the swimmer and hold still (fixed cameras, the recorder). */
  function setPose(from, to) {
    position.set(...from);
    camera.position.copy(position);
    velocity.set(0, 0, 0);
    lookFrom(from, to);
    roll = 0;
    held = true;
    mount = null;
    state = stateAt(from);
    apply(0);
    emit('teleport', { under: state === 'under' });
  }

  /** Move a held camera along a scripted shot, frame by frame (the recorder). */
  function drive(from, to, bank = 0) {
    position.set(...from);
    camera.position.copy(position);
    lookFrom(from, to);
    roll = bank;
    held = true;
    state = stateAt(from);
    apply(0);
  }

  /** Give a driven camera back to the swimming physics, keeping its momentum. */
  function handover(momentum) {
    velocity.set(...momentum);
    state = 'under';
    stateAge = 10;
    levelling = 0;
    held = false;
  }

  let script = null;

  function apply() {
    euler.set(pitch, yaw, roll);
    camera.quaternion.setFromEuler(euler);
  }

  function release() {
    if (!held) return;
    held = false;
    emit('start');
  }

  function look(dx, dy) {
    release();
    wantYaw -= dx;
    wantPitch = clamp(wantPitch - dy, -1.45, 1.45);
    sinceLook = 0;
  }

  // ---------- keyboard and mouse ----------
  const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyC', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight', 'KeyF', 'KeyB']);
  addEventListener('keydown', (e) => {
    if (!KEYS.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (!e.repeat && (e.code === 'KeyF' || e.code === 'KeyB')) emit(e.code === 'KeyF' ? 'board' : 'call');
    else keys.add(e.code);
    release();
    emit('gesture');
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  let dragging = false;
  element.addEventListener('mousedown', () => {
    emit('gesture');
    release();
    dragging = true;
    // pointer lock can be refused (embedded pages, headless); dragging still looks around
    try { element.requestPointerLock?.()?.catch?.(() => {}); } catch { /* fine */ }
  });
  addEventListener('mouseup', () => { dragging = false; });
  addEventListener('mousemove', (e) => {
    const locked = document.pointerLockElement === element;
    if (!locked && !dragging) return;
    // some browsers report a huge jump on the first locked event
    if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
    const k = locked ? 0.0021 : 0.0036;
    look(e.movementX * k, e.movementY * k);
  });

  // ---------- touch: left side steers, right side looks ----------
  const touches = new Map();
  element.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    // no mouse events made up from the touch afterwards: they would ask for pointer lock on a phone
    e.preventDefault();
    emit('gesture');
    release();
    const role = e.clientX < innerWidth * 0.45 && ![...touches.values()].some((t) => t.role === 'stick') ? 'stick' : 'look';
    touches.set(e.pointerId, { role, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    element.setPointerCapture?.(e.pointerId);
    if (role === 'stick') emit('stick', { x0: e.clientX, y0: e.clientY, x: 0, y: 0, active: true });
  });
  element.addEventListener('pointermove', (e) => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    if (t.role === 'look') {
      look((e.clientX - t.x) * 0.0052, (e.clientY - t.y) * 0.0052);
    } else {
      const radius = 56;
      let dx = (e.clientX - t.x0) / radius, dy = (e.clientY - t.y0) / radius;
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
      stick.x = dx;
      stick.y = -dy;
      emit('stick', { x0: t.x0, y0: t.y0, x: dx * radius, y: dy * radius, active: true });
    }
    t.x = e.clientX;
    t.y = e.clientY;
  });
  const lift = (e) => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    touches.delete(e.pointerId);
    if (t.role === 'stick') {
      stick.x = stick.y = 0;
      emit('stick', { active: false });
    }
  };
  element.addEventListener('pointerup', lift);
  element.addEventListener('pointercancel', lift);
  element.addEventListener('contextmenu', (e) => e.preventDefault());

  const key = (...codes) => (codes.some((c) => keys.has(c)) ? 1 : 0);

  function readInput() {
    input.forward = clamp(key('KeyW', 'ArrowUp') - key('KeyS', 'ArrowDown') + stick.y, -1, 1);
    input.strafe = clamp(key('KeyD') - key('KeyA') + stick.x, -1, 1);
    input.rise = clamp(key('Space', 'KeyE') - key('KeyC', 'KeyQ') + (buttons.up ? 1 : 0) - (buttons.down ? 1 : 0), -1, 1);
    input.turn = key('ArrowRight') - key('ArrowLeft');
    input.boost = !!key('ShiftLeft', 'ShiftRight') || Math.hypot(stick.x, stick.y) > 0.98;
    if (script) Object.assign(input, script);
  }

  function setState(next) {
    state = next;
    stateAge = 0;
  }

  /** On foot: up the beach, through the shallows, under the trees. */
  function walk(dt, wy) {
    const ground = footing(position.x, position.z, position.y - STAND);
    const depth = Math.max(0, wy - ground);
    forward.set(0, 0, -1).applyEuler(euler.set(0, yaw, 0));
    right.set(1, 0, 0).applyEuler(euler.set(0, yaw, 0));
    wish.set(0, 0, 0).addScaledVector(forward, input.forward).addScaledVector(right, input.strafe * 0.85);
    if (wish.lengthSq() > 1) wish.normalize();
    const effort = wish.length();
    // water to the knees slows you; to the chest it nearly stops you
    wading = clamp(depth / 1.1);
    const speed = (input.boost ? 6.6 : 3.3) * mix(1, 0.42, wading);
    const grip = grounded ? 11 : 1.6;
    velocity.x = damp(velocity.x, wish.x * speed, grip, dt);
    velocity.z = damp(velocity.z, wish.z * speed, grip, dt);
    velocity.y -= 19 * dt;
    if (grounded && input.rise > 0.1 && wading < 0.6) {
      velocity.y = 5.4;
      grounded = false;
      emit('jump', { at: position });
    }
    const x0 = position.x, z0 = position.z;
    position.addScaledVector(velocity, dt);

    // trunks and boulders
    if (obstacles) {
      obstacles(position.x, position.z, 1.6, blocks);
      for (const b of blocks) {
        const dx = position.x - b.x, dz = position.z - b.z;
        const reach = b.r + 0.32;
        const d2 = dx * dx + dz * dz;
        if (d2 >= reach * reach || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        position.x = b.x + (dx / d) * reach;
        position.z = b.z + (dz / d) * reach;
      }
    }

    // A rock face is not a path: ground that rises faster than about 50 degrees turns you along it.
    if (grounded) {
      const f0 = footing(x0, z0, position.y - STAND);
      const tooSteep = (x, z) => footing(x, z, position.y - STAND) - f0 > Math.hypot(x - x0, z - z0) * 1.2 + 0.04;
      if (tooSteep(position.x, position.z)) {
        if (!tooSteep(position.x, z0)) position.z = z0;
        else if (!tooSteep(x0, position.z)) position.x = x0;
        else { position.x = x0; position.z = z0; }
      }
    }

    const feet = position.y - STAND;
    const floor = footing(position.x, position.z, feet);
    if (feet <= floor + 0.02 || (grounded && feet < floor + 0.45 && velocity.y <= 0)) {
      // feet on the ground: follow it, easing over small steps so the view does not rattle
      if (!grounded) emit('landed', { at: position, speed: -velocity.y, wet: floor < wy });
      grounded = true;
      velocity.y = 0;
      // (standing up out of the water is a push up through it, not a jolt: there the eye rises at most 2.4 m/s)
      const eased = damp(position.y, floor + STAND, 22, dt);
      position.y = wading > 0.25 && eased > position.y ? Math.min(eased, position.y + 2.4 * dt) : eased;
      if (position.y < floor + STAND - (wading > 0.25 ? 0.6 : 0.3)) position.y = floor + STAND - (wading > 0.25 ? 0.6 : 0.3);
    } else grounded = false;

    // footfalls
    const moved = Math.hypot(position.x - x0, position.z - z0);
    if (grounded) {
      stride += moved;
      if (stride > (input.boost ? 1.55 : 0.82)) {
        stride = 0;
        emit('step', { at: position, wet: floor < wy + 0.05, depth: Math.max(0, wy - floor), run: input.boost });
      }
      bob += moved * (input.boost ? 4.2 : 7.2);
    }

    // too deep to stand: afloat again
    if (wy - floor > WADE) {
      setState('float');
      position.y = Math.max(position.y, wy + CLEAR);
      emit('surface', { at: position, speed: 0.2 });
    }
    return effort;
  }

  function step(dt, time) {
    stateAge += dt;
    const wy = waveHeight(position.x, position.z, time);
    if (state === 'land') {
      const effort = walk(dt, wy);
      edge(dt);
      return effort;
    }
    forward.set(0, 0, -1).applyEuler(euler.set(pitch, yaw, 0));
    right.set(1, 0, 0).applyEuler(euler.set(0, yaw, 0));
    const surface = state === 'float';
    if (surface) forward.y = 0, forward.normalize();
    wish.set(0, 0, 0)
      .addScaledVector(forward, input.forward)
      .addScaledVector(right, input.strafe * 0.8)
      .addScaledVector(UP, input.rise);
    if (wish.lengthSq() > 1) wish.normalize();
    const effort = wish.length();

    // a flutter kick: thrust pulses as you swim
    stroke += dt * (effort > 0.05 ? (input.boost ? 9.5 : 6.2) : 1.2);
    const thrust = (input.boost ? 6.4 : 3.3) * (1 + 0.16 * Math.sin(stroke) * effort);
    const diving = surface && (input.rise < -0.1 || (pitch < -0.34 && input.forward > 0.2));

    if (state === 'air') {
      velocity.y -= 5.6 * dt;
      velocity.x *= 1 - 0.15 * dt;
      velocity.z *= 1 - 0.15 * dt;
    } else {
      velocity.addScaledVector(wish, thrust * dt);
      const drag = effort > 0.05 ? 1.7 : 1.25;
      velocity.x -= velocity.x * drag * dt;
      velocity.z -= velocity.z * drag * dt;
      if (!surface) velocity.y -= velocity.y * drag * dt;
    }

    if (surface) {
      // buoyancy holds the eyes just clear of the swell
      velocity.y += ((wy + FLOAT_EYE - position.y) * 13 - velocity.y * 4.2) * dt;
      if (diving && stateAge > 0.4) {
        setState('under');
        velocity.y = -1.35;
        velocity.addScaledVector(forward, 0.4);
        emit('dive', { at: position, speed: 1.4 });
      }
    }

    position.addScaledVector(velocity, dt);

    // ---------- the surface ----------
    if (state === 'under') {
      if (position.y > wy - 0.1 && velocity.y > 0.04 && stateAge > 0.35) {
        if (velocity.y > 0.7) {
          velocity.y = Math.min(3.5, velocity.y * 1.2 + 1.5);
          position.y = wy + 0.03;
          setState('air');
          emit('breach', { at: position, speed: velocity.y });
        } else {
          position.y = wy + CLEAR;
          setState('float');
          emit('surface', { at: position, speed: velocity.y });
        }
        levelling = 1.8;
      } else if (position.y > wy - 0.2 && velocity.y <= 0.04) {
        // never hang with the lens half in the water
        velocity.y -= 0.9 * dt;
      }
    } else if (state === 'air') {
      if (position.y < wy + FLOAT_EYE * 0.75 && velocity.y < 0) {
        emit('splashdown', { at: position, speed: -velocity.y });
        velocity.y *= 0.28;
        if (input.rise < -0.1) setState('under');
        else setState('float');
      }
    }

    if (state === 'float' && position.y < wy + CLEAR) {
      position.y = wy + CLEAR;
      velocity.y = Math.max(0, velocity.y);
    }

    // ---------- the floor, and the shore ----------
    const ground = floorAt(position.x, position.z);
    if (wy - ground < SHALLOW && state !== 'air') {
      // the water has run out: stand up
      if (state === 'under') emit('surface', { at: position, speed: 0.3 });
      setState('land');
      grounded = false;
      velocity.y = Math.max(velocity.y, 0);
      position.y = Math.max(position.y, Math.min(wy + CLEAR, ground + STAND));
      emit('ashore', { at: position });
    } else if (state === 'air' && position.y - STAND < ground && velocity.y < 0) {
      // a leap that comes down on the beach
      setState('land');
      grounded = false;
    } else if (position.y < wy - 0.02) {
      // (-99 is the coral maps' "nothing here": now that the floor goes far deeper than that, it must not be one)
      const top = coralTop(position.x, position.z);
      const floor = Math.max(ground + 0.65, top > -98 ? top + 0.36 : -Infinity);
      if (position.y < floor) {
        position.y = damp(position.y, Math.min(floor, -0.6), 7, dt);
        if (velocity.y < 0) velocity.y *= Math.exp(-8 * dt);
      }
      // wrecks, arches, rocks: whatever stands on the floor that you cannot swim through
      if (solids) solids(position, 0.42, velocity);
    }
    edge(dt);

    // exhale now and then
    if (state === 'under') {
      breath -= dt * (input.boost ? 1.5 : 1);
      if (breath <= 0 && position.y < wy - 0.8) {
        // (quicker when afraid: fx/deep.js sets breathRate)
        breath = (4.5 + Math.random() * 2.5) / Math.max(1, api.breathRate);
        emit('breath', { at: position, forward });
      }
    }
    return effort;
  }

  /** The edge of the world: a current (or, on foot, nothing at all: no land lies that far out) turns you back. */
  function edge(dt) {
    const ox = position.x - HOME.x, oz = position.z - HOME.z;
    const away = Math.hypot(ox, oz);
    if (away <= WORLD_RADIUS) return;
    const push = Math.min(6, (away - WORLD_RADIUS) * 0.8) * dt;
    velocity.x -= (ox / away) * push;
    velocity.z -= (oz / away) * push;
    if (away > WORLD_RADIUS + 20) { position.x = HOME.x + (ox / away) * (WORLD_RADIUS + 20); position.z = HOME.z + (oz / away) * (WORLD_RADIUS + 20); }
  }

  const api = {
    /** How much faster than at rest you breathe (1 calm; fx/deep.js raises it when something is after you). */
    breathRate: 1,
    input,
    buttons,
    position,
    velocity,
    get state() { return state; },
    get yaw() { return yaw; },
    get pitch() { return pitch; },
    get held() { return held; },
    get grounded() { return grounded; },
    get wading() { return wading; },
    get mount() { return mount; },
    set obstacles(fn) { obstacles = fn; },
    /**
     * Ride something (the boat). While mounted the vehicle moves you: each frame it is given the input and
     * the time step and returns where your eyes are and how far it turned. Null to get off, at `at`.
     */
    ride(vehicle, at = null) {
      mount = vehicle;
      if (!vehicle && at) {
        position.copy(at);
        velocity.set(0, 0, 0);
        setState(floorAt(at.x, at.z) > -SHALLOW ? 'land' : 'float');
        grounded = false;
      }
      if (vehicle) { state = 'boat'; velocity.set(0, 0, 0); }
    },
    on(listener) { listeners.push(listener); },
    setPose,
    drive,
    handover,
    /** Scripted input (the recorder); null gives the controls back. */
    set script(next) { script = next; },
    release,
    /** Scripted steering for the recorder and tests. */
    steer(nextYaw, nextPitch) {
      wantYaw = nextYaw;
      wantPitch = nextPitch;
      release();
    },
    update(dt, time, baseFov) {
      readInput();
      if (held || dt <= 0) return;
      sinceLook += dt;
      wantYaw -= input.turn * 1.7 * dt;

      // after breaking the surface, the view eases toward the horizon unless you are looking around
      if (levelling > 0) {
        levelling -= dt;
        if (sinceLook > 0.45) wantPitch = damp(wantPitch, 0.04, 2.2, dt);
      }

      const lastYaw = yaw;
      yaw = damp(yaw, wantYaw, 16, dt);
      pitch = damp(pitch, wantPitch, 16, dt);
      const turnRate = (yaw - lastYaw) / dt;

      if (mount) {
        // the vehicle carries you; you only look around
        const turned = mount.drive(input, dt, time, position);
        yaw += turned;
        wantYaw += turned;
        roll = damp(roll, 0, 3.5, dt);
        camera.position.copy(position);
        apply();
        fovKick = damp(fovKick, mix(0, 6, clamp((mount.speed - 6) / 10)), 3, dt);
        const f = baseFov + fovKick;
        if (Math.abs(camera.fov - f) > 0.02) { camera.fov = f; camera.updateProjectionMatrix(); }
        return;
      }

      const sub = Math.max(1, Math.ceil(dt / (1 / 60)));
      let effort = 0;
      for (let i = 0; i < sub; i++) effort = step(dt / sub, time - dt + (dt / sub) * (i + 1));

      const under = state === 'under';
      const afoot = state === 'land';
      roll = damp(roll, clamp(-turnRate * 0.028, -0.06, 0.06) - input.strafe * (afoot ? 0.006 : 0.022) + (under ? Math.sin(time * 0.53) * 0.006 : 0), 3.5, dt);
      camera.position.copy(position);
      if (under) {
        camera.position.y += Math.sin(time * 1.25) * 0.014 + Math.sin(stroke) * 0.007 * effort;
      } else if (afoot && grounded) {
        // the lift and sway of a walk
        const going = clamp(Math.hypot(velocity.x, velocity.z) / 3.3);
        camera.position.y += Math.abs(Math.sin(bob)) * 0.045 * going - 0.02 * going;
        camera.position.addScaledVector(right, Math.cos(bob) * 0.018 * going);
      }
      apply();

      const pace = afoot ? (Math.hypot(velocity.x, velocity.z) - 4.2) / 2.2 : (velocity.length() - 1.7) / 1.8;
      fovKick = damp(fovKick, mix(0, 5, clamp(pace)), 3, dt);
      const fov = baseFov + fovKick;
      if (Math.abs(camera.fov - fov) > 0.02) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    },
  };
  return api;
}
