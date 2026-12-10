// What lives below the light. Above about seventy metres it is never there. Below, the longer you stay and
// the deeper you go, the likelier it comes; when it does, it comes the way such things do:
//
//   presence  far off, a string of cold lights crossing at the edge of what the water lets you see; a call
//             you cannot place; the little living lights round you go out, one by one
//   stalk     circling at the edge of the torch, its lights mostly out, the lure bobbing in the dark; now and
//             then the eyes catch the beam
//   pass      it comes by close, fast, mouth a little open, and is gone
//   feint     it comes straight at you out of the dark and turns away at the last moment
//   windup    it goes behind you, below, and puts its lights out; you can hear it come round (and see the
//             plankton flare where it moves), and if you turn the torch on it in time it will not come
//   strike    out of the dark, fast; it takes you and drags you, and lets go
//   retreat   back off into the dark (a torch held on it does this, and so does a hit)
//   leave     away and down, the lights fading
//
// Nothing has health: a hit shakes and drags you, the torch stutters, sight closes in at the edges and the
// heart races; a second (sometimes the first) puts the lights out, and you come to at the surface, by the
// boat if it is near. Ascending makes it lose interest. Every encounter's dice are from one seed a visit.
//
//   const abyss = createAbyss({ scene, camera, swimmer, post, boat, deep: DEEP })
//   abyss.update(dt, time)        once a frame (costs nothing while it is not there)
//   abyss.force('presence' | 'stalk' | 'pass' | 'feint' | 'windup' | 'strike' | 'leave' | 'absent')
//   abyss.on(cb)                  cb(type, data): 'call', 'near', 'snap', 'strike', 'hit', 'blackout', 'wake', ...
//   abyss.state                   phase, threat (0..1), heart (0..1), dist, pan, lit, hits ...
// ?creature=off leaves it out of the world.
import * as THREE from 'three/webgpu';
import { rng } from '../core/noise.js';
import { floorAt } from '../world/archipelago.js';
import { createAbyssBody, LENGTH } from './abyss-body.js';

const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Never above this (m below the surface): neither it, nor an encounter starting. */
export const ABYSS_TOP = 70;
/** It does not follow you up past here. */
const GIVE_UP = 58;
/** The highest its head ever goes (y). */
const CEILING = -50;

export const PHASES = ['absent', 'presence', 'stalk', 'pass', 'feint', 'windup', 'strike', 'drag', 'blackout', 'retreat', 'leave'];
/** How much each phase weighs on you (sound, music, the heart). */
const THREAT = { presence: 0.22, stalk: 0.42, pass: 0.62, feint: 0.72, windup: 0.85, strike: 1, drag: 1, blackout: 0.8, retreat: 0.45, leave: 0.2 };
const LIT_AT = [1, 0.66];

export function createAbyss({ scene, camera, swimmer, post = null, boat = null, deep, seed = null }) {
  const query = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const off = query.get('creature') === 'off';
  const s0 = seed ?? (Number(query.get('abyss-seed')) || ((Math.random() * 2 ** 31) >>> 0));
  const r = rng(s0);
  const listeners = [];
  const emit = (type, data = {}) => { for (const l of listeners) l(type, data); };

  const state = {
    phase: 'absent', since: 0, encounter: 0,
    /** how tense the moment is (sound, music) and how hard the heart works, 0..1 */
    threat: 0, heart: 0,
    /** to its head, m; -1..1 left/right of the view; whether it is behind you */
    dist: 1e4, pan: 0, behind: 0, below: 0,
    /** seconds of torch on it, lately */
    lit: 0, hits: 0, maxHits: 2, retreats: 0,
    /** seconds spent deep (feeds the odds), and the wait before it can come again */
    deepTime: 0, cooldown: 25,
    hurt: 0, black: 0, shake: 0,
    /** the lunge's smear (post's motion blur), 0..1 */
    blur: 0,
    respawns: 0, highest: -1e4, seed: s0, off,
  };

  let body = null;
  const head = new THREE.Vector3(0, -300, 0), dir = new THREE.Vector3(0, 0, -1), vel = new THREE.Vector3();
  const target = new THREE.Vector3(), want = new THREE.Vector3(), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const eye = new THREE.Vector3(), look = new THREE.Vector3(), right = new THREE.Vector3();
  const passFrom = new THREE.Vector3(), passTo = new THREE.Vector3(), passMid = new THREE.Vector3(), grip = new THREE.Vector3();
  const side = new THREE.Vector3(), top = new THREE.Vector3(), held = new THREE.Vector3(), seen = new THREE.Vector3();
  let gripSide = 1;
  let speed = 0, wantSpeed = 0, turnRate = 1, phaseT = 0, timer = 0, orbit = 1, orbitR = 24, orbitY = 0, probe = 0;
  let gape = 0, wantGape = 0, lights = 1, wantLights = 1, lure = 1, wantLure = 1, lureBlink = 0;
  let warm = 0, fresh = false, strikeMiss = 0, veered = false, startDepth = 0, dragLeft = 0, blackLeft = 0, wakeLeft = 0, nextCall = 0, nearSaid = false;
  const LOCK = { forward: 0, strafe: 0, rise: 0, turn: 0, boost: false };

  function build() {
    if (body || off) return;
    body = createAbyssBody({ r: rng(s0 + 11) });
    scene.add(body.mesh);
    body.place(head, dir);
    // drawn once far out of sight, so its shaders are built before it is first needed (they build in the
    // background, and a thing whose shaders are not ready yet is simply not drawn)
    warm = 1.5;
  }

  function set(phase) {
    if (phase === state.phase) return;
    const was = state.phase;
    state.phase = phase;
    state.since = 0;
    phaseT = 0;
    fresh = true;
    emit('phase', { phase, was });
  }

  /** Start an encounter: it comes in far off, at about your depth, off to one side or behind. */
  function arrive(phase = 'presence') {
    build();
    if (!body) return;
    state.encounter++;
    state.hits = 0; state.retreats = 0; state.lit = 0;
    state.maxHits = r() < 0.3 ? 1 : 2;
    startDepth = deep.depth;
    const far = phase === 'presence' ? r.range(55, 68) : phase === 'stalk' ? r.range(26, 32) : r.range(30, 40);
    camera.getWorldDirection(look);
    const a = Math.atan2(look.z, look.x) + (r() < 0.5 ? 1 : -1) * r.range(0.9, 2.6);
    head.set(camera.position.x + Math.cos(a) * far, 0, camera.position.z + Math.sin(a) * far);
    head.y = safeY(head.x, head.z, camera.position.y + r.range(-12, 4));
    // swimming across, not toward
    dir.set(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(r() < 0.5 ? 1 : -1);
    orbit = Math.sign(dir.x * -Math.sin(a) + dir.z * Math.cos(a)) || 1;
    body.place(head, dir);
    speed = 3;
    lights = wantLights = phase === 'presence' ? 1 : 0.15;
    lure = wantLure = 1;
    gape = wantGape = 0;
    orbitR = far;
    orbitY = head.y - camera.position.y;
    set(phase);
    nextCall = phase === 'presence' ? 1.5 : 6;
    emit('arrive', { phase });
  }

  /** A height that keeps it clear of the floor and below its ceiling. */
  function safeY(x, z, y) {
    const floor = floorAt(x, z);
    return Math.min(CEILING, Math.max(floor + 2.5, y));
  }

  function lightOn() {
    // is the torch on it? its head, or a third of the way down the body
    if (!deep.torchOn || !body) return false;
    for (const s of LIT_AT) {
      body.pointAt(s, tmp);
      tmp2.copy(tmp).sub(camera.position);
      const d = tmp2.length();
      if (d > 24) continue;
      camera.getWorldDirection(look);
      if (tmp2.dot(look) / d > 0.9) return true;
    }
    return false;
  }

  function steer(dt) {
    want.copy(target).sub(head);
    const d = want.length();
    if (d > 1e-3) want.divideScalar(d);
    // turn toward it no faster than it can
    const ang = Math.acos(clamp(dir.dot(want), -1, 1));
    if (ang > 1e-4) {
      const k = Math.min(1, (turnRate * dt) / ang);
      dir.lerp(want, k).normalize();
    }
    speed = damp(speed, wantSpeed, wantSpeed > speed ? 1.6 : 1.2, dt);
    vel.copy(dir).multiplyScalar(speed);
    head.addScaledVector(vel, dt);
    // never into the floor, never up into the light
    const floor = floorAt(head.x, head.z);
    if (head.y < floor + 2) { head.y = damp(head.y, floor + 2.2, 6, dt); dir.y = Math.max(dir.y, 0.15); dir.normalize(); }
    if (head.y > CEILING) { head.y = CEILING; dir.y = Math.min(dir.y, -0.1); dir.normalize(); }
  }

  /** Circle the eye at radius R, height dy relative to it. */
  function circle(R, dy, ahead = 0.4) {
    const ex = camera.position.x, ez = camera.position.z;
    const a = Math.atan2(head.z - ez, head.x - ex) + orbit * ahead;
    target.set(ex + Math.cos(a) * R, 0, ez + Math.sin(a) * R);
    target.y = safeY(target.x, target.z, camera.position.y + dy);
  }

  /** Turn the eye toward its jaws, or toward `at` (the swimmer eases round). */
  function faceIt(at = head) {
    if (!swimmer.steer) return;
    const dx = at.x - camera.position.x, dy = at.y - camera.position.y, dz = at.z - camera.position.z;
    const y0 = swimmer.yaw ?? 0;
    let yaw = Math.atan2(-dx, -dz);
    yaw = y0 + Math.atan2(Math.sin(yaw - y0), Math.cos(yaw - y0));
    swimmer.steer(yaw, clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.2, 1.2));
  }

  /** Off a feint: to one side and down, past you. */
  function veer() {
    veered = true;
    timer = 0;
    tmp.copy(eye).sub(head).setY(0).normalize();
    tmp2.set(-tmp.z, 0, tmp.x).multiplyScalar(orbit);
    passTo.copy(head).addScaledVector(tmp, 8).addScaledVector(tmp2, 18);
    passTo.y = safeY(passTo.x, passTo.z, eye.y - 5);
  }

  function retreat() {
    state.retreats++;
    set(state.retreats >= 3 ? 'leave' : 'retreat');
    emit('recoil', {});
  }

  function hit() {
    state.hits++;
    state.hurt = 1;
    state.shake = 1;
    deep.flicker = 1;
    dragLeft = 1.1;
    state.blur = 1;
    grip.copy(camera.position).sub(head);
    gripSide = r() < 0.5 ? -1 : 1;
    set('drag');
    emit('hit', { n: state.hits });
  }

  function respawn() {
    // at the surface: beside the boat if it is anywhere near, else straight up
    const p = camera.position;
    let x = p.x, z = p.z, tx = p.x + 10, tz = p.z;
    const B = boat?.position;
    if (B && Math.hypot(B.x - p.x, B.z - p.z) < 700) {
      const a = Math.atan2(p.z - B.z, p.x - B.x);
      x = B.x + Math.cos(a) * 4; z = B.z + Math.sin(a) * 4;
      tx = B.x; tz = B.z;
    } else {
      camera.getWorldDirection(look);
      tx = x + look.x * 20; tz = z + look.z * 20;
    }
    swimmer.setPose([x, 0.35, z], [tx, 0.6, tz]);
    state.respawns++;
    emit('respawn', { x, z });
  }

  // --------------------------------------------------------------------------------- the frame
  function update(dt, time) {
    if (off || dt <= 0) { if (body) applyBody(0); return; }
    const depth = deep.depth;
    state.deepTime = depth > 50 ? state.deepTime + dt : Math.max(0, state.deepTime - dt * 0.5);
    state.since += dt;
    phaseT += dt;

    // the hurt and the blackout fade on their own
    state.hurt = Math.max(0, state.hurt - dt * (state.phase === 'blackout' ? 0 : 0.22));
    state.shake = Math.max(0, state.shake - dt * 1.6);
    state.blur = Math.max(0, state.blur - dt * 2.5);

    if (state.phase === 'absent') {
      state.cooldown -= dt;
      state.threat = damp(state.threat, 0, 0.5, dt);
      state.heart = damp(state.heart, state.hurt * 0.6, 0.4, dt);
      // first time this deep: make it now, out of sight, so it is ready
      if (depth > ABYSS_TOP - 20 && !body) build();
      if (depth > ABYSS_TOP && state.cooldown <= 0) {
        const odds = Math.pow((depth - ABYSS_TOP) / 110, 1.3) * (0.3 + Math.min(1.5, state.deepTime / 90)) / 55;
        if (r() < odds * dt) arrive('presence');
      }
      if (body) {
        body.mesh.visible = warm > 0;
        if (warm > 0) {
          warm -= dt;
          head.copy(camera.position).y -= 900;
          body.place(head, dir);
        }
      }
      return finish(dt);
    }
    if (!body) return finish(dt);

    // where it is from you
    eye.copy(camera.position);
    tmp.copy(head).sub(eye);
    state.dist = tmp.length();
    camera.getWorldDirection(look);
    right.set(-look.z, 0, look.x).normalize();
    state.pan = clamp(tmp.dot(right) / Math.max(1, state.dist), -1, 1);
    state.behind = clamp(-tmp.dot(look) / Math.max(1, state.dist));
    state.below = clamp(-(tmp.y) / Math.max(1, state.dist));
    state.highest = Math.max(state.highest, head.y);
    const lit = lightOn();
    state.lit = lit ? state.lit + dt : Math.max(0, state.lit - dt * 0.6);

    // gone up out of its reach: it loses interest (a strike already under way finishes)
    const p = state.phase;
    const busy = p === 'strike' || p === 'drag' || p === 'blackout';
    if (!busy && p !== 'leave' && (depth < GIVE_UP || depth < startDepth - 30)) set('leave');

    turnRate = 0.9; wantGape = 0.05; wantLights = 0.15; wantLure = 1;
    const first = fresh;
    fresh = false;
    switch (state.phase) {
      case 'presence': {
        if (first) timer = r.range(14, 22);
        circle(orbitR, orbitY, 0.25);
        wantSpeed = 3.2; wantLights = 1;
        nextCall -= dt;
        if (nextCall <= 0) { emit('call', { dist: state.dist, pan: state.pan }); nextCall = r.range(7, 13); }
        if (state.lit > 1.5) retreat();
        else if (state.since > timer) set(r() < 0.8 ? 'stalk' : 'leave');
        break;
      }
      case 'stalk': {
        // in and out of the edge of the torch
        if (first) { orbitR = state.dist; timer = r.range(16, 30); probe = r.range(4, 8); }
        probe -= dt;
        const R = probe < 0 && probe > -2.5 ? 13 : 21;
        if (probe < -2.5) probe = r.range(5, 9);
        orbitR = damp(orbitR, R, 0.6, dt);
        orbitY = damp(orbitY, -3, 0.3, dt);
        circle(orbitR, orbitY, 0.35);
        wantSpeed = 3.6; wantLights = 0.12;
        lureBlink += dt;
        wantLure = (lureBlink % 5) < 2.2 ? 1 : 0;
        nextCall -= dt;
        if (nextCall <= 0) { emit('click', { dist: state.dist, pan: state.pan }); nextCall = r.range(5, 10); }
        if (state.lit > 1.5) retreat();
        else if (state.since > timer) {
          const press = clamp(0.25 + state.encounter * 0.05 + state.deepTime / 400 - state.retreats * 0.1, 0.1, 0.6);
          const k = r();
          set(k < press ? 'windup' : k < press + 0.3 ? 'pass' : k < press + 0.5 ? 'feint' : 'leave');
        }
        break;
      }
      case 'pass': {
        if (first) {
          // a line across your view, a few metres off
          camera.getWorldDirection(look);
          tmp.set(-look.z, 0, look.x).normalize();
          // it comes in from the side it is on, and crosses to the other
          const side = tmp2.copy(head).sub(eye).dot(tmp) > 0 ? -1 : 1;
          // (close: three to four metres off, so its length sweeps the whole view and the torch finds it)
          const off2 = r.range(3, 5.5), along = 22;
          const mid = tmp2.copy(eye).addScaledVector(look, r.range(2.9, 4.1)).addScaledVector(tmp, side * off2 * 0.3);
          passFrom.copy(mid).addScaledVector(tmp, -side * along);
          passTo.copy(mid).addScaledVector(tmp, side * along);
          passMid.copy(mid);
          // start from where it is: head for the line's near end, then along it, through its closest point
          // (steered through that, not just at the far end: it cannot turn tight enough to find the line)
          timer = 0;
        }
        if (timer === 0 && head.distanceTo(passFrom) < 6) timer = 1;
        if (timer === 1 && (head.distanceTo(passMid) < 2.5 || tmp.copy(head).sub(passMid).dot(tmp2.copy(passTo).sub(passFrom)) > 0)) timer = 2;
        target.copy(timer === 0 ? passFrom : timer === 1 ? passMid : passTo);
        target.y = safeY(target.x, target.z, eye.y + (timer ? -0.3 : -0.8));
        wantSpeed = timer ? 7.5 : 5; turnRate = 1.3; wantLights = 0.5;
        wantGape = state.dist < 9 ? 0.45 : 0.1;
        if (state.dist < 7 && !nearSaid) { nearSaid = true; emit('near', { pan: state.pan, dist: state.dist }); }
        if (timer === 2 && head.distanceTo(passTo) < 5) set('stalk');
        if (state.since > 22) set('stalk');
        if (state.lit > 1.2) retreat();
        break;
      }
      case 'feint': {
        if (first) veered = false;
        if (!veered) {
          target.copy(eye);
          wantSpeed = 8.5; turnRate = 1.6; wantGape = state.dist < 10 ? 0.9 : 0.2; wantLights = 0;
          // (it turns while still a body's length off: at that speed it would be on you before the turn told)
          if (state.dist < 4.5 + speed * 0.45) { veer(); emit('snap', { pan: state.pan, dist: state.dist }); }
        } else {
          target.copy(passTo);
          wantSpeed = 7; turnRate = 3.2; wantGape = 0.15;
          timer += dt;
          if (timer > 2.2) set('stalk');
        }
        if (!veered && state.lit > 0.9 && state.dist > 6) { veer(); emit('recoil', {}); }
        if (state.since > 14) set('stalk');
        break;
      }
      case 'windup': {
        // round behind you, below, lights out; then it comes
        if (first) { timer = r.range(2.6, 3.6); emit('windup', { pan: state.pan }); }
        camera.getWorldDirection(look);
        target.copy(eye).addScaledVector(look, -17).add(tmp.set(0, -6, 0));
        target.y = safeY(target.x, target.z, target.y);
        wantSpeed = 5.5; turnRate = 1.6; wantLights = 0; wantLure = 0;
        if (state.lit > 0.5) retreat();
        else if (state.since > timer + 3) set('strike');
        else if (state.since > timer && state.dist > 9) set('strike');
        break;
      }
      case 'strike': {
        if (first) { strikeMiss = 0; emit('strike', { pan: state.pan, dist: state.dist }); }
        // where you will be
        target.copy(eye).addScaledVector(swimmer.velocity ?? tmp.set(0, 0, 0), Math.min(1, state.dist / 13));
        turnRate = state.dist > 6 ? 2.2 : 0.8;
        // the last few metres: it slows as the jaws flare, so they fill your sight for a long moment before
        // they close (13 m/s to the end would be two frames of it)
        wantSpeed = Math.min(13, Math.max(3.4, state.dist * 2.2));
        if (state.dist < 7) speed = Math.min(speed, wantSpeed);
        wantGape = state.dist < 8 ? 0.85 : 0.3; wantLights = state.dist < 6 ? 0.6 : 0; wantLure = 0;
        // you turn to it as it comes (anyone would), and the water it pushes ahead of it shakes you
        if (state.dist < 6.5) faceIt(tmp.copy(head).addScaledVector(dir, -0.7));
        state.shake = Math.max(state.shake, smooth(5, 1.2, state.dist) * 0.45);
        state.blur = Math.max(state.blur, smooth(6, 1.4, state.dist) * 0.7);
        const mouth = tmp.copy(head).addScaledVector(dir, -0.6);
        if (mouth.distanceTo(eye) < 1.0) hit();
        else if (state.lit > 0.35 && state.dist > 5) retreat();
        else {
          // gone past
          tmp.copy(eye).sub(head);
          if (tmp.dot(dir) < -1 && state.dist > 3) strikeMiss += dt;
          if (strikeMiss > 0.6 || state.since > 6) set('retreat');
        }
        break;
      }
      case 'drag': {
        // it has you: carried along in its jaws, shaken, then let go
        target.copy(head).addScaledVector(dir, 10).add(tmp.set(Math.sin(time * 7) * 3, -1.5, Math.cos(time * 5) * 3));
        wantSpeed = 5.5; turnRate = 2.4; wantGape = 0.55; wantLights = 0.3;
        dragLeft -= dt;
        // you go where it goes, held in its jaws: first between them, looking down its throat; then caught at
        // the corner of the mouth, looking back along its flank as it thrashes
        side.crossVectors(dir, tmp.set(0, 1, 0));
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
        side.normalize();
        top.crossVectors(side, dir).normalize();
        const flank = smooth(0.45, 0.75, state.since);
        held.copy(head).addScaledVector(dir, -0.75 - flank * 0.6).addScaledVector(top, 0.04 + flank * 0.05).addScaledVector(side, gripSide * flank * 1.45);
        // (down the throat, then at its body, wherever the thrashing has thrown it)
        seen.copy(head).addScaledVector(dir, -3.5).lerp(body.pointAt(0.5, tmp2), flank);
        // (eased in from where the bite found you)
        tmp.copy(head).add(grip).lerp(held, smooth(0, 0.18, state.since));
        const pull = 1 - Math.exp(-dt * 22);
        const dx = (tmp.x - camera.position.x) * pull, dy = (tmp.y - camera.position.y) * pull, dz = (tmp.z - camera.position.z) * pull;
        swimmer.position.x += dx; swimmer.position.y += dy; swimmer.position.z += dz;
        camera.position.x += dx; camera.position.y += dy; camera.position.z += dz;
        swimmer.script = LOCK;
        // turned to look where it is taking you
        faceIt(seen);
        state.shake = Math.max(state.shake, 0.6);
        // (the last bite: a moment of it, close and lit, before the dark comes in)
        if (state.hits >= state.maxHits && state.since > 0.45) state.black = Math.min(1, state.black + dt * 1.6);
        if (dragLeft <= 0) {
          swimmer.script = null;
          // flung loose
          swimmer.velocity?.copy?.(dir).multiplyScalar(2.5).add(tmp.set(r.range(-1, 1), r.range(-0.5, 1), r.range(-1, 1)));
          if (state.hits >= state.maxHits) { set('blackout'); blackLeft = 1.6; swimmer.script = LOCK; emit('blackout', {}); }
          else set('retreat');
        }
        break;
      }
      case 'blackout': {
        state.black = Math.min(1, state.black + dt * 2);
        target.copy(head).addScaledVector(dir, 20).add(tmp.set(0, -8, 0));
        wantSpeed = 4; wantLights = 0;
        blackLeft -= dt;
        if (blackLeft <= 0) {
          respawn();
          wakeLeft = 2.8;
          state.cooldown = r.range(160, 260);
          state.hurt = 0.55;
          swimmer.script = null;
          hide();
          set('absent');
          emit('wake', {});
          return finish(dt);
        }
        break;
      }
      case 'retreat': {
        tmp.copy(head).sub(eye).normalize();
        target.copy(eye).addScaledVector(tmp, 36).add(tmp2.set(-tmp.z, 0, tmp.x).multiplyScalar(orbit * 10));
        target.y = safeY(target.x, target.z, eye.y - 8);
        wantSpeed = 6; turnRate = 1.8; wantGape = 0.1; wantLights = 0.05;
        if (state.dist > 30 || state.since > 9) set(state.retreats >= 3 || r() < 0.25 ? 'leave' : 'stalk');
        break;
      }
      case 'leave': {
        tmp.copy(head).sub(eye).setY(0).normalize();
        target.copy(eye).addScaledVector(tmp, 140);
        target.y = safeY(target.x, target.z, eye.y - 30);
        wantSpeed = 4.5; turnRate = 1; wantLights = state.since < 4 ? 0.6 : 0; wantLure = 0;
        if (state.dist > 85 || state.since > 40) {
          hide();
          state.cooldown = r.range(90, 200);
          set('absent');
          return finish(dt);
        }
        break;
      }
      default: break;
    }

    steer(dt);
    gape = damp(gape, wantGape, wantGape > gape ? 7 : 3, dt);
    lights = damp(lights, wantLights, 1.8, dt);
    lure = damp(lure, wantLure, 4, dt);
    applyBody(dt);

    // how it feels
    const near = 1 - smooth(6, 45, state.dist);
    const T = THREAT[state.phase] ?? 0;
    state.threat = damp(state.threat, clamp(T * (0.6 + 0.4 * near) + near * 0.15), T > state.threat ? 1.5 : 0.35, dt);
    if (state.phase === 'stalk' && state.dist < 15 && !nearSaid) { nearSaid = true; emit('near', { pan: state.pan, dist: state.dist }); }
    if (state.dist > 20) nearSaid = false;
    return finish(dt);
  }

  function applyBody(dt) {
    if (!body) return;
    body.follow(head);
    body.u.phase.value += dt * (2.4 + speed * 1.25);
    // (the tail's swing, m: about a twentieth of its length at speed, as an eel's; thrashing in the drag)
    body.u.amp.value = (0.28 + Math.min(0.3, speed * 0.032)) * (state.phase === 'drag' ? 1.7 : 1);
    body.u.gape.value = gape;
    body.u.lights.value = lights;
    body.u.lure.value = lure;
    body.mesh.visible = state.phase !== 'absent' && state.dist < 110;
  }

  function hide() {
    if (body) body.mesh.visible = false;
    head.set(0, -1e3, 0);
    state.dist = 1e4;
    nearSaid = false;
  }

  function finish(dt) {
    // waking at the surface: the dark lifts
    if (wakeLeft > 0) {
      wakeLeft -= dt;
      state.black = clamp(wakeLeft / 2.8) ** 1.5;
    } else if (state.phase !== 'drag' && state.phase !== 'blackout') state.black = Math.max(0, state.black - dt);
    state.heart = damp(state.heart, clamp(state.threat * 1.1 + state.hurt * 0.5), state.threat > state.heart ? 1.2 : 0.25, dt);
    if (post) {
      if (post.hurt) post.hurt.value = Math.max(state.hurt * (state.phase === 'drag' ? 1 : 0.85), 0);
      if (post.black) post.black.value = state.black;
      if (post.shake) post.shake.value = state.shake;
      if (post.blur) post.blur.value = state.blur;
    }
  }

  return {
    state,
    update,
    on(cb) { listeners.push(cb); },
    /** The head, the way it points, and its body (or null before it first comes). */
    get head() { return head; },
    get dir() { return dir; },
    get body() { return body; },
    /** Make it happen now (tests, and to see it): any phase from PHASES; 'absent' sends it away at once. */
    force(phase, { cooldown = 0 } = {}) {
      if (off) return false;
      if (phase === 'absent') {
        hide(); swimmer.script = null; state.black = 0; state.cooldown = cooldown; set('absent'); return true;
      }
      if (state.phase === 'absent') arrive(phase === 'presence' ? 'presence' : 'stalk');
      if (!body) return false;
      if (phase === 'strike') {
        // from behind and below, close enough to come at once
        camera.getWorldDirection(look);
        head.copy(camera.position).addScaledVector(look, -14).add(tmp.set(0, -4, 0));
        head.y = safeY(head.x, head.z, head.y);
        dir.copy(camera.position).sub(head).normalize();
        body.place(head, dir);
        speed = 8;
      }
      set(phase);
      return true;
    },
    /** Stills and tests: put it somewhere, pointing somewhere, with its jaw and lights as given. */
    pose(at, forward, { gape: g = gape, lights: l = lights, lure: u = lure } = {}) {
      if (!body) return false;
      head.copy(at);
      dir.copy(forward).normalize();
      body.place(head, dir);
      gape = wantGape = g; lights = wantLights = l; lure = wantLure = u;
      applyBody(0);
      return true;
    },
    /** For the tests: the seed, and the odds of it coming now (per second). */
    odds(depth = deep.depth, deepTime = state.deepTime) {
      return depth <= ABYSS_TOP ? 0 : Math.pow((depth - ABYSS_TOP) / 110, 1.3) * (0.3 + Math.min(1.5, deepTime / 90)) / 55;
    },
    LENGTH,
  };
}
