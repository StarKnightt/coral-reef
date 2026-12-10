// You, in the water. Momentum and drag make the swimming floaty; the surface is its own state machine:
// under water → a leap when you come up fast → floating with your eyes just above the swell → diving again.
// Keyboard, mouse and touch all end up as the same few numbers in `input`.
import * as THREE from 'three/webgpu';
import { waveHeight } from '../world/waves.js';
import { seabed } from '../world/layout.js';
import { clamp, mix } from '../core/noise.js';

const CENTRE = { x: -6, z: -14 };
const UP = new THREE.Vector3(0, 1, 0);
const FLOAT_EYE = 0.34;
// any lower while floating and the lens slices the water, showing a flat disc under the camera
const CLEAR = 0.15;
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

export function createSwimmer({ camera, element, colonies, coralTop = coralHeights(colonies) }) {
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
    state = from[1] > 0.05 ? 'float' : 'under';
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
    state = from[1] > 0.05 ? 'float' : 'under';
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
  const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyC', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight']);
  addEventListener('keydown', (e) => {
    if (!KEYS.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    keys.add(e.code);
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

  function step(dt, time) {
    stateAge += dt;
    const wy = waveHeight(position.x, position.z, time);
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

    // ---------- the edges of the world ----------
    if (position.y < wy - 0.02) {
      const floor = Math.max(seabed(position.x, position.z) + 0.65, coralTop(position.x, position.z) + 0.36);
      if (position.y < floor) {
        position.y = damp(position.y, Math.min(floor, -0.6), 7, dt);
        if (velocity.y < 0) velocity.y *= Math.exp(-8 * dt);
      }
      if (position.y < -14) { position.y = -14; velocity.y = Math.max(0, velocity.y); }
    }
    const ox = position.x - CENTRE.x, oz = position.z - CENTRE.z;
    const away = Math.hypot(ox, oz);
    const limit = state === 'under' ? 54 : 68;
    if (away > limit) {
      // a gentle current brings you back
      const push = Math.min(4, (away - limit) * 0.8) * dt;
      velocity.x -= (ox / away) * push;
      velocity.z -= (oz / away) * push;
      if (away > limit + 12) { position.x = CENTRE.x + (ox / away) * (limit + 12); position.z = CENTRE.z + (oz / away) * (limit + 12); }
    }

    // exhale now and then
    if (state === 'under') {
      breath -= dt * (input.boost ? 1.5 : 1);
      if (breath <= 0 && position.y < wy - 0.8) {
        breath = 4.5 + Math.random() * 2.5;
        emit('breath', { at: position, forward });
      }
    }
    return effort;
  }

  return {
    input,
    buttons,
    position,
    velocity,
    get state() { return state; },
    get yaw() { return yaw; },
    get pitch() { return pitch; },
    get held() { return held; },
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

      const sub = Math.max(1, Math.ceil(dt / (1 / 60)));
      let effort = 0;
      for (let i = 0; i < sub; i++) effort = step(dt / sub, time - dt + (dt / sub) * (i + 1));

      const under = state === 'under';
      roll = damp(roll, clamp(-turnRate * 0.028, -0.06, 0.06) - input.strafe * 0.022 + (under ? Math.sin(time * 0.53) * 0.006 : 0), 3.5, dt);
      camera.position.copy(position);
      if (under) {
        camera.position.y += Math.sin(time * 1.25) * 0.014 + Math.sin(stroke) * 0.007 * effort;
      }
      apply();

      fovKick = damp(fovKick, mix(0, 5, clamp((velocity.length() - 1.7) / 1.8)), 3, dt);
      const fov = baseFov + fovKick;
      if (Math.abs(camera.fov - fov) > 0.02) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    },
  };
}
