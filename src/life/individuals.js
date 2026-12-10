// Single fish with habits of their own: clownfish that guard their anemone and duck into it when frightened,
// blue tangs on their rounds, parrotfish crunching coral, butterflyfish that never lose each other.
//
// On top of its habits every fish watches the swimmer (see senses.js). Each has a distance at which it
// bolts, and that distance is not fixed: it grows when you sprint and when you come straight at it, shrinks
// when you hang still, and stays larger for a while in a fish you have already chased. A bolt is a snap
// turn and a burst, out of your path and toward the reef, then a wary return. Hang still long enough and
// the bolder species come over for a look. Everything flinches at a splash, gives the turtle room and
// keeps off its neighbours and the coral.
import * as THREE from 'three/webgpu';
import { Fn, uniform, positionGeometry, float, vec3 } from 'three/tsl';
import { fishGeometry, SHAPES } from './fish-geometry.js';
import { fishMaterial, swimPose, finKind } from './fish-material.js';
import { rng, clamp } from '../core/noise.js';
import { seabed, reefness } from '../world/layout.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1, 0, 0), UP = V(0, 1, 0);
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Temperament:
//   bolt     how close a drifting swimmer may come before the fish bolts (m)
//   dart     how many times its cruising speed the burst reaches
//   curious  the chance, each time it picks somewhere to go, that it goes to look at a still swimmer
//   nerve    how quickly a fright wears off (per second)
const TEMPER = {
  // a blacktip is wary of swimmers and keeps its distance
  shark: { bolt: 2.4, dart: 1.9, curious: 0, nerve: 0.05 },
  bluetang: { bolt: 1.0, dart: 3.0, curious: 0.55, nerve: 0.07 },
  powderblue: { bolt: 1.1, dart: 3.0, curious: 0.3, nerve: 0.06 },
  butterfly: { bolt: 1.45, dart: 2.8, curious: 0, nerve: 0.04 },
  parrot: { bolt: 1.25, dart: 2.4, curious: 0, nerve: 0.05 },
  // clownfish never leave home: what they do about a fright is in their own habits below
  clownfish: { bolt: 0, dart: 2.2, curious: 0, nerve: 0.1 },
};

export function createIndividuals({ anemoneHomes, colonies, senses = null, coralTop = null }) {
  const group = new THREE.Group();
  group.name = 'fish';
  const r = rng(808);
  const fishes = [];
  const listeners = [];

  const phaseU = uniform(0).onObjectUpdate(({ object }) => object.userData.phase ?? 0);
  const ampU = uniform(0.1).onObjectUpdate(({ object }) => object.userData.amp ?? 0.1);
  const bendU = uniform(0).onObjectUpdate(({ object }) => object.userData.bend ?? 0);
  const kinds = new Map();
  const kind = (species, shape = species) => {
    if (!kinds.has(species)) {
      const geometry = fishGeometry(SHAPES[shape], { rings: 30, segments: 22 });
      const material = fishMaterial(species);
      material.positionNode = Fn(() => {
        const pose = swimPose(positionGeometry, phaseU, ampU, finKind());
        // the body curves into a turn, tail trailing on the inside of the arc
        const s = float(0.46).sub(positionGeometry.x).clamp(0, 1.15);
        return pose.add(vec3(0, 0, bendU.mul(s).mul(s)));
      })();
      kinds.set(species, { geometry, material });
    }
    return kinds.get(species);
  };

  function spawn(species, size, position, { shape, maxSpeed = 0.5, accel = 1.2, turn = 4, think, scare = null, overCoral = true }) {
    const k = kind(species, shape);
    const mesh = new THREE.Mesh(k.geometry, k.material);
    mesh.scale.setScalar(size);
    mesh.position.copy(position);
    mesh.castShadow = size > 0.15;
    mesh.receiveShadow = true;
    mesh.userData = { phase: r() * 6, amp: 0.1, bend: 0 };
    group.add(mesh);
    const fish = {
      mesh, size, species, maxSpeed, accel, turn, think, scare, overCoral,
      temper: TEMPER[species],
      velocity: V(r.range(-1, 1), 0, r.range(-1, 1)).setLength(maxSpeed * 0.2),
      target: position.clone(), timer: r() * 2, face: null, state: {}, speedScale: 1,
      // reactions
      fleeing: 0,        // seconds left of the bolt
      burst: 0,          // 0..1, the snap at the start of a bolt
      nerves: 0,         // 0..1, what is left of earlier frights
      lastShock: 0,
      distance: 99,      // to the swimmer, this frame
      yaw: 0, bend: 0,
    };
    fishes.push(fish);
    return fish;
  }

  // ---------- scratch ----------
  const a1 = V(), a2 = V(), a3 = V();
  const ring = V();
  const none = { position: V(0, 100, 0), velocity: V(), course: V(), speed: 0, rush: 0, calm: 0 };

  // ---------- clownfish ----------
  const clowns = (home, count, sizes) => {
    for (let i = 0; i < count; i++) {
      const start = home.position.clone().add(V(r.range(-0.2, 0.2), r.range(0.05, 0.18), r.range(-0.2, 0.2)));
      const boss = i === 0; // the largest stands her ground; the rest take to the tentacles
      spawn('clownfish', sizes[i], start, {
        maxSpeed: 0.42, accel: 2.6, turn: 7, overCoral: false,
        // a fright: down among the tentacles, the smaller the fish the longer it stays
        scare(f, strength) {
          if (boss && strength < 0.8) return;
          f.state.hide = Math.max(f.state.hide ?? 0, r.range(1.2, 2.4) + i * 0.7);
          f.state.peek = 0;
          f.timer = 0;
        },
        think(f, dt, ctx) {
          const s = f.state;
          const player = ctx.player;
          const near = player.position.distanceTo(home.position);
          f.timer -= dt;
          // a sprint straight at the anemone is a fright in itself
          if (!(s.hide > 0) && !(s.peek > 0) && near < 2.6 && player.speed > 1.5 && f.distance < 2.4
            && a1.copy(home.position).sub(player.position).normalize().dot(player.course) > 0.7) f.scare(f, boss ? 0.5 : 1);

          if (s.hide > 0) {
            s.hide -= dt;
            if (f.timer <= 0) {
              f.timer = r.range(0.5, 1.1);
              const a = r() * Math.PI * 2, d = r() * home.radius * 0.35;
              f.target.copy(home.position).add(a1.set(Math.cos(a) * d, -home.radius * r.range(0.3, 0.42), Math.sin(a) * d));
            }
            f.face = null;
            f.speedScale = 1.9;
            if (s.hide <= 0) { s.peek = r.range(1.2, 2.6); f.timer = 0; }
          } else if (s.peek > 0) {
            // then up to the tips to see whether it has gone
            s.peek -= dt;
            if (f.timer <= 0) {
              f.timer = 9;
              a1.copy(player.position).sub(home.position).setY(0).setLength(home.radius * 0.3);
              f.target.copy(home.position).add(a1).add(a2.set(0, 0.01, 0));
            }
            f.face = player.position;
            f.speedScale = 0.6;
            if (s.peek <= 0) f.timer = 0;
          } else if (near < 1.15) {
            // defend the doorstep: dash about just over the tentacles, on your side, and stare
            if (f.timer <= 0) {
              f.timer = r.range(0.4, 1.1);
              a1.copy(player.position).sub(home.position).setY(0).setLength(home.radius * (i ? 0.25 : 0.6));
              f.target.copy(home.position).add(a1).add(a2.set(r.range(-0.1, 0.1), r() < 0.22 ? -0.03 : r.range(0.04, 0.15), r.range(-0.1, 0.1)));
              // the big one rushes you now and then, and thinks better of it
              if (boss && r() < 0.3) {
                s.lunge = 0.38;
                f.target.copy(home.position).lerp(player.position, clamp((home.radius + 0.42) / near, 0, 0.7));
              }
            }
            if (s.lunge > 0) {
              s.lunge -= dt;
              f.face = player.position;
              f.speedScale = 2.6;
              if (s.lunge <= 0) f.timer = 0;
            } else {
              f.face = f.mesh.position.distanceTo(f.target) < 0.09 ? player.position : null;
              f.speedScale = 1.4;
            }
          } else {
            s.lunge = 0;
            if (f.timer <= 0) {
              f.timer = r.range(0.25, 1.4);
              const a = r() * Math.PI * 2, d = r() * home.radius * (i ? 0.7 : 1.05);
              f.target.copy(home.position).add(a1.set(Math.cos(a) * d, r.range(0.04, 0.24), Math.sin(a) * d));
              // now and then it comes out to see who is there, further the longer you have kept still
              if (near < 2.8 && r() < 0.4 + player.calm * 0.3) f.target.lerp(player.position, 0.14 + player.calm * 0.1);
            }
            f.face = near < 2.6 && f.mesh.position.distanceTo(f.target) < 0.07 ? player.position : null;
            f.speedScale = 1;
          }
        },
      });
    }
  };
  clowns(anemoneHomes[0], 2, [0.14, 0.1]);
  clowns(anemoneHomes[1], 3, [0.12, 0.095, 0.07]);

  // ---------- cruisers (tangs, butterflyfish) ----------
  const spot = (cx, cz, radius, lift = [0.25, 1.0], out = V()) => {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * radius;
    const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
    return out.set(x, seabed(x, z) + reefness(x, z) * 0.45 + r.range(...lift), z);
  };

  const cruiser = (species, size, [cx, cz], radius, { shape, maxSpeed = 0.55, lead = null, offset = null } = {}) => {
    const start = spot(cx, cz, radius);
    return spawn(species, size, start, {
      shape, maxSpeed, accel: 0.9, turn: 2.4,
      think(f, dt, ctx) {
        const s = f.state;
        const player = ctx.player;
        f.timer -= dt;
        if (lead) {
          // the partner swims just behind and to one side
          f.target.copy(offset).applyQuaternion(lead.mesh.quaternion).add(lead.mesh.position);
          f.speedScale = clamp(f.mesh.position.distanceTo(f.target) * 3, 0.4, 1.8);
          return;
        }
        if (s.visit > 0) {
          // looking the swimmer over: hold off at arm's length, side on, one eye on you
          s.visit -= dt;
          if (player.calm < 0.35 || f.distance > 7) s.visit = 0;
          f.face = null;
          if (f.mesh.position.distanceTo(f.target) < 0.3 || f.timer <= 0) {
            f.timer = r.range(1.5, 3);
            // a slow turn about the swimmer, at eye level
            s.angle += s.turn * r.range(0.5, 1.1);
            ring.set(Math.cos(s.angle), 0, Math.sin(s.angle)).multiplyScalar(s.reach);
            f.target.copy(player.position).add(ring);
            f.target.y += r.range(-0.3, 0.15);
          }
          f.speedScale = 0.6;
          if (s.visit <= 0) f.timer = 0;
          return;
        }
        if (f.timer <= 0 || f.mesh.position.distanceTo(f.target) < 0.25) {
          f.timer = r.range(2.5, 6);
          spot(cx, cz, radius, undefined, f.target);
          s.graze = r() < 0.35;
          if (s.graze) f.target.y -= 0.18;
          f.speedScale = r.range(0.55, 1.15);
          // a swimmer hanging still is worth a look, if nothing has frightened it lately
          if (player.calm > 0.6 && f.distance < 6 && f.nerves < 0.25 && r() < f.temper.curious) {
            s.visit = r.range(5, 9);
            s.reach = r.range(0.95, 1.5);
            s.turn = r.sign();
            a1.copy(f.mesh.position).sub(player.position);
            s.angle = Math.atan2(a1.z, a1.x);
            f.timer = 0;
          }
        }
      },
    });
  };

  cruiser('bluetang', 0.24, [4.2, 0.5], 3.0);
  cruiser('bluetang', 0.21, [3.6, 1.4], 2.6);
  cruiser('bluetang', 0.23, [-6.5, -8], 3.4);
  cruiser('bluetang', 0.2, [-19, -20], 3.4);
  cruiser('bluetang', 0.22, [13, -20], 3.0);
  for (const [centre, radius] of [[[-3.2, 3.2], 2.6], [[5, -9], 2.8], [[-12, -31], 3.4], [[-19, 9], 3.6]]) {
    const first = cruiser('butterfly', 0.17, centre, radius, { maxSpeed: 0.4 });
    cruiser('butterfly', 0.155, centre, radius, { maxSpeed: 0.6, lead: first, offset: V(-0.19, -0.03, 0.12) });
  }
  for (const [centre, radius, n] of [[[0.5, -2], 5, 2], [[-10, -3], 4, 3], [[0, -19], 4, 3], [[-31, -17], 4.5, 4]]) {
    for (let i = 0; i < n; i++) cruiser('powderblue', r.range(0.17, 0.23), centre, radius, { shape: 'bluetang', maxSpeed: 0.6 });
  }

  // ---------- parrotfish ----------
  const parrot = ([cx, cz], radius, size) => {
    const near = colonies.filter((c) => (c.x - cx) ** 2 + (c.z - cz) ** 2 < radius * radius
      && ['boulder', 'brain', 'digitate', 'cauliflower', 'staghorn'].includes(c.name) && c.scale > 0.7);
    const start = spot(cx, cz, radius, [0.5, 0.9]);
    return spawn('parrot', size, start, {
      maxSpeed: 0.55, accel: 0.8, turn: 2.1,
      // a fright interrupts lunch, and it does not come straight back
      scare(f) {
        f.state.mode = 'leave';
        f.state.meal ??= V();
        f.timer = r.range(3.5, 5.5);
        f.face = null;
      },
      think(f, dt, ctx) {
        const s = f.state;
        f.timer -= dt;
        if (!s.mode || (s.mode === 'leave' && f.timer <= 0)) {
          const c = near.length ? r.pick(near) : { x: cx, y: seabed(cx, cz), z: cz, scale: 1 };
          s.meal = (s.meal ?? V()).set(c.x, c.y + 0.3 * c.scale, c.z);
          const a = r() * Math.PI * 2;
          s.from = (s.from ?? V()).set(Math.cos(a), 0, Math.sin(a));
          s.mode = 'approach';
          s.bites = r.int(3, 6);
        }
        // it has to get its mouth on the coral, so only a fish on its way elsewhere keeps above the reef
        f.overCoral = s.mode === 'leave';
        if (s.mode === 'approach') {
          // arrive with the mouth just short of the coral, head down
          f.target.copy(s.meal).addScaledVector(s.from, size * 0.52);
          f.target.y += size * 0.24;
          f.face = null;
          f.speedScale = 1;
          if (f.mesh.position.distanceTo(f.target) < 0.12) {
            s.mode = 'eat';
            f.timer = 0.5;
            s.bite = 0;
          }
        } else if (s.mode === 'eat') {
          f.face = s.meal;
          s.bite = Math.max(0, s.bite - dt * 3.2);
          f.target.copy(s.meal).addScaledVector(s.from, size * (0.52 - s.bite * 0.14));
          f.target.y += size * (0.24 - s.bite * 0.07);
          f.speedScale = 0.7;
          // with a swimmer bearing down it stops chewing and watches
          const watched = f.distance < 3 && ctx.player.rush > 0.45;
          if (f.timer <= 0 && !watched) {
            if (s.bites-- > 0) {
              s.bite = 1;
              f.timer = r.range(0.55, 1.2);
              for (const cb of listeners) cb(s.meal);
            } else {
              s.mode = 'leave';
              f.timer = r.range(3, 6);
              spot(cx, cz, radius, [0.6, 1.1], f.target);
              f.face = null;
            }
          }
        }
      },
    });
  };
  parrot([-19.5, -21], 3.6, 0.52);
  parrot([-18.5, -22], 3.2, 0.4);
  parrot([4.4, 0.4], 3.2, 0.44);

  // ---------- the reef shark ----------
  // One blacktip on a long beat: out along the drop-off, in over the fan wall and the sand channel, and
  // back out. Everything it passes gets out of its way.
  const BEAT = [[-38, -5.0, 8], [-42, -6.5, -12], [-38, -5.5, -34], [-24, -3.2, -44], [-10, -3.0, -36], [-4, -3.2, -18], [-12, -3.0, -2], [-26, -3.4, 8]]
    .map(([x, y, z]) => V(x, y, z));
  const shark = spawn('shark', 1.55, BEAT[0].clone(), {
    maxSpeed: 0.95, accel: 0.5, turn: 0.85,
    think(f, dt) {
      const s = f.state;
      s.leg ??= 1;
      f.target.copy(BEAT[s.leg]);
      // an easy cruise, with a lazy rise and fall
      f.target.y += Math.sin(ctx.time * 0.21) * 0.35;
      // never into the reef: well clear of whatever is underneath it now
      const p = f.mesh.position;
      f.target.y = Math.max(f.target.y, (coralTop ? coralTop(p.x, p.z) : seabed(p.x, p.z)) + 1.3);
      f.speedScale = 1;
      if (Math.hypot(f.mesh.position.x - f.target.x, f.mesh.position.z - f.target.z) < 2.2) s.leg = (s.leg + 1) % BEAT.length;
    },
  });
  shark.mesh.castShadow = true;

  // ---------- reactions ----------
  const away = V(), aside = V();

  /** Start a bolt directly away from `from`, stepping out of the line of `course` if it has one. */
  function bolt(f, from, course, strength, down = 0) {
    const p = f.mesh.position;
    away.copy(p).sub(from);
    const d = away.length() || 1;
    away.divideScalar(d);
    if (course && course.lengthSq() > 0) {
      // out of the way, not on ahead: drop most of the part of the escape that runs along the swimmer's path
      aside.copy(away).addScaledVector(course, -away.dot(course) * 0.75);
      if (aside.lengthSq() < 0.02) aside.crossVectors(course, UP).multiplyScalar(r.sign());
      away.copy(aside).normalize();
    }
    // level or toward the reef, never up into open water
    away.y = Math.min(away.y, 0.1) * 0.5 - down - 0.12;
    away.x += r.range(-0.3, 0.3);
    away.z += r.range(-0.3, 0.3);
    away.normalize();
    f.target.copy(p).addScaledVector(away, 1.5 + strength * 1.4);
    f.fleeing = 0.7 + strength * 0.9;
    f.burst = Math.max(f.burst, 0.55 + strength * 0.45);
    f.nerves = Math.min(1, f.nerves + 0.3 + strength * 0.3);
    f.face = null;
    f.state.visit = 0;
    // the snap of a fast start: part of the speed arrives at once
    f.velocity.addScaledVector(away, f.maxSpeed * f.temper.dart * 0.55 * strength);
    f.scare?.(f, strength);
  }

  function react(f, dt, ctx) {
    const { player, time } = ctx;
    const p = f.mesh.position;
    f.nerves = Math.max(0, f.nerves - f.temper.nerve * dt);
    f.burst = Math.max(0, f.burst - dt * 1.6);
    f.distance = p.distanceTo(player.position);

    // anything hitting the surface: flinch as the fright arrives
    if (senses) {
      for (const s of senses.shocks) {
        if (s.id === f.lastShock || s.id === 0) continue;
        const d = p.distanceTo(s.at);
        const felt = senses.shockAt(s, d, time);
        if (time - s.start > 3) { f.lastShock = Math.max(f.lastShock, s.id); continue; }
        if (felt < 0.12) continue;
        f.lastShock = s.id;
        if (f.temper.bolt > 0) bolt(f, s.at, null, clamp(felt * 1.6, 0.4, 1), 0.35);
        else f.scare?.(f, 1);
      }
    }

    // the shark coming: out of its way, well before it arrives
    if (f !== shark && senses?.predator.present && f.fleeing < 0.25) {
      const d = p.distanceTo(senses.predator.position);
      if (d < 2.6 + f.size) {
        if (f.temper.bolt > 0) bolt(f, senses.predator.position, senses.predator.course, 0.8, 0.2);
        else f.scare?.(f, 1);
      }
    }

    if (f.temper.bolt > 0) {
      // too close is a matter of how you come: fast, head on, or after an earlier chase, it is further out
      away.copy(p).sub(player.position).divideScalar(Math.max(f.distance, 1e-3));
      const closing = Math.max(0, player.velocity.dot(away));
      const line = f.temper.bolt * (0.62 + player.rush * 0.85) * (1 - player.calm * 0.45) * (1 + f.nerves * 0.6) + closing * 0.5;
      if (f.distance < line && f.fleeing < 0.25) {
        bolt(f, player.position, player.course, clamp(0.45 + player.rush * 0.6 + (1 - f.distance / line) * 0.4, 0, 1));
      }
    }

    if (f.fleeing > 0) {
      f.fleeing -= dt;
      f.speedScale = f.temper.dart * (0.55 + 0.45 * clamp(f.fleeing / 0.8));
      // then it does not go back to what it was doing straight away
      if (f.fleeing <= 0) { f.timer = Math.max(f.timer, 0) + r.range(0.3, 0.9); f.speedScale = 1.25; }
      return f.temper.bolt > 0; // the fish that bolt are busy; clownfish hide as part of their own habits
    }
    return false;
  }

  // ---------- movement ----------
  const desired = V(), forward = V(), look = V(), side = V(), up = V(), push = V();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();

  /** Keep off the turtle, off each other, and from blundering into a swimmer who is no threat. */
  function crowd(dt, player) {
    const turtle = senses?.turtle.present ? senses.turtle.position : null;
    for (let i = 0; i < fishes.length; i++) {
      const a = fishes[i];
      if (!a.mesh.visible) continue;
      const pa = a.mesh.position;
      if (a.temper.bolt > 0 && a.distance < 0.55 + a.size) {
        // sidle round: only a swimmer who closes faster than this gives way gets a bolt out of it
        push.copy(pa).sub(player.position);
        const room = 0.55 + a.size, d = Math.max(a.distance, 1e-3);
        a.velocity.addScaledVector(push, ((room - d) / d) * 6 * dt);
      }
      if (turtle) {
        push.copy(pa).sub(turtle);
        const d = push.length(), room = 0.95 + a.size;
        if (d < room && d > 1e-3) a.velocity.addScaledVector(push, ((room - d) / d) * 5 * dt);
      }
      for (let j = i + 1; j < fishes.length; j++) {
        const b = fishes[j];
        if (!b.mesh.visible) continue;
        const room = (a.size + b.size) * 0.55;
        const dx = pa.x - b.mesh.position.x, dy = pa.y - b.mesh.position.y, dz = pa.z - b.mesh.position.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > room * room || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), k = ((room - d) / d) * 4 * dt;
        a.velocity.x += dx * k; a.velocity.y += dy * k; a.velocity.z += dz * k;
        b.velocity.x -= dx * k; b.velocity.y -= dy * k; b.velocity.z -= dz * k;
      }
    }
  }

  function move(f, dt) {
    const p = f.mesh.position;
    desired.copy(f.target).sub(p);
    const d = desired.length();
    const top = f.maxSpeed * f.speedScale;
    desired.setLength(Math.min(top, d * 2.2));
    desired.sub(f.velocity);
    // a frightened fish gets up to speed in a tail beat or two
    const limit = f.accel * f.speedScale * (1 + f.burst * 3) * dt;
    if (desired.length() > limit) desired.setLength(limit);
    f.velocity.add(desired);
    p.addScaledVector(f.velocity, dt);
    const floor = seabed(p.x, p.z) + f.size * 0.4;
    if (p.y < floor) p.y = floor;
    if (f.overCoral && coralTop) {
      // ride up over the colonies instead of through them
      const top = coralTop(p.x, p.z) + f.size * 0.3;
      if (p.y < top) {
        p.y = damp(p.y, top, 7, dt);
        if (f.velocity.y < 0) f.velocity.y *= Math.exp(-6 * dt);
      }
    }
    if (p.y > -0.25) p.y = -0.25;

    const speed = f.velocity.length();
    if (f.face) look.copy(f.face).sub(p);
    else if (speed > 0.04) look.copy(f.velocity);
    else look.copy(X).applyQuaternion(f.mesh.quaternion);
    look.normalize();
    // fish stay level unless they are feeding
    const maxPitch = f.species === 'parrot' && f.face ? 0.8 : 0.38;
    const flat = Math.hypot(look.x, look.z) || 1e-3;
    look.y = clamp(look.y, -flat * Math.tan(maxPitch), flat * Math.tan(maxPitch));
    forward.copy(look).normalize();
    side.crossVectors(forward, UP).normalize();
    up.crossVectors(side, forward);
    m.makeBasis(forward, up, side);
    q.setFromRotationMatrix(m);
    f.mesh.quaternion.rotateTowards(q, f.turn * (1 + f.burst * 2.5) * dt);

    // how fast it is turning bends the body
    forward.copy(X).applyQuaternion(f.mesh.quaternion);
    const yaw = Math.atan2(-forward.z, forward.x);
    const rate = dt > 0 ? wrap(yaw - f.yaw) / dt : 0;
    f.yaw = yaw;
    f.bend = damp(f.bend, clamp(-rate * 0.075, -0.24, 0.24), 12, dt);

    const data = f.mesh.userData;
    data.phase += dt * Math.min(26, 4.5 + (speed / f.size) * 3.4 + f.burst * 8);
    data.amp = 0.06 + clamp(speed / (f.maxSpeed || 1)) * 0.07 + f.burst * 0.05;
    data.bend = f.bend;
  }

  const ctx = { time: 0, camera: null, player: none };
  return {
    group,
    fishes,
    shark,
    /** cb(position) on every parrotfish bite. */
    onBite(cb) { listeners.push(cb); },
    update(dt, time, camera) {
      if (dt <= 0) return;
      ctx.time = time;
      ctx.camera = camera;
      if (senses) ctx.player = senses.player;
      else none.position.copy(camera.position);
      for (const f of fishes) {
        const far = f.mesh.position.distanceToSquared(camera.position) > 45 * 45;
        f.mesh.visible = !far;
        // the shark keeps to its beat whether or not anyone is there to see it
        if (far && f !== shark) continue;
        if (!react(f, dt, ctx)) f.think(f, dt, ctx);
        // helpers above write into shared scratch vectors, so nothing may hold on to one across fish
      }
      crowd(dt, ctx.player);
      for (const f of fishes) if (f.mesh.visible || f === shark) move(f, dt);
      if (senses) {
        senses.predator.position.copy(shark.mesh.position);
        senses.predator.course.copy(shark.velocity).normalize();
        senses.predator.present = true;
      }
    },
  };
}
