// Life round the other islands and out in the blue between them. The home reef has its own (world/reef.js and
// the fish in life/); this is everything else: a reef round every other island, planted afresh from its seed
// (outer-plan.js) and drawn with the home reef's own corals (outer-reef.js), fish that live on it and react
// to you as the home fish do (outer-fish.js), a reef shark on its rounds, and the animals of the open water
// (outer-blue.js).
//
// Only what is near costs anything. The sea floor is cut into cells, planted a slice at a time as you come
// close and forgotten again once you are well past; the fish are a fixed pool, handed to the patches of reef
// around you as you go. At the home reef, on land and far from any island nothing is built, drawn or run.
import * as THREE from 'three/webgpu';
import { ISLANDS, floorAt, islandAt } from '../world/archipelago.js';
import { HOME } from '../world/layout.js';
import { HOME_REEF as REEF } from './outer-plan.js';
import { CELL, cellKey, plantCell, canopyIn, heightIn, islandMix, CANOPY_RES } from './outer-plan.js';
import { createOuterReef } from './outer-reef.js';
import { createOuterFish } from './outer-fish.js';
import { createOuterBlue } from './outer-blue.js';
import { rng, clamp } from '../core/noise.js';
import { warm } from '../core/warm.js';

/** Cells are planted out to this far (m), the small things only this close, and forgotten past `FORGET`. */
const REACH = 74, NEAR = 30, FORGET = REACH + 46;
/** Work done on planting per frame, at most (ms). */
const BUDGET = 1.8;
/** The floor and the coral canopy, a metre a texel, for the fish: a window of the world that wraps round. */
const FLOOR = 256;
/** Fish groups are given homes this far off at most, and let go once you are this far from them (m). */
const OFFER = 26, RELEASE = 36;
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

export function createOuterLife({ renderer, scene, reef, fishes = null, senses = null, particles = null, quality }) {
  const born = performance.now();
  const group = new THREE.Group();
  group.name = 'outer-life';
  group.visible = false;
  // nothing is built until it is first wanted (see build() below)
  let coral = null, fish = null, blue = null, shark = null;

  // ---------- the floor map: r the canopy top, g the bare floor ----------
  const half = (v) => THREE.DataUtils.toHalfFloat(v);
  const floorData = new Uint16Array(FLOOR * FLOOR * 2).fill(half(-40));
  const floorTexture = new THREE.DataTexture(floorData, FLOOR, FLOOR, THREE.RGFormat, THREE.HalfFloatType);
  floorTexture.wrapS = floorTexture.wrapT = THREE.RepeatWrapping;
  floorTexture.magFilter = floorTexture.minFilter = THREE.LinearFilter;
  floorTexture.needsUpdate = true;
  let floorDirty = false, floorAge = 0;
  const wrap = (v) => ((v % FLOOR) + FLOOR) % FLOOR;
  function stampFloor(cell) {
    for (let b = 0; b < CELL; b++) {
      const row = wrap(cell.cj * CELL + b) * FLOOR;
      for (let a = 0; a < CELL; a++) {
        const k = (row + wrap(cell.ci * CELL + a)) * 2;
        const c = cell.canopy, i = a * 2, j = b * 2;
        floorData[k] = half(Math.max(c[j * CANOPY_RES + i], c[j * CANOPY_RES + i + 1], c[(j + 1) * CANOPY_RES + i], c[(j + 1) * CANOPY_RES + i + 1]));
        floorData[k + 1] = half(heightIn(cell, a + 0.5, b + 0.5));
      }
    }
    floorDirty = true;
  }

  // ---------- building it all, the first time it is wanted: a piece a frame, then its shaders ----------
  let state = 'idle', builder = null, buildMs = 0, worstBuild = 0;
  function* build() {
    coral = createOuterReef({ reef, quality });
    group.add(coral.group);
    yield;
    fish = createOuterFish({ floor: floorTexture, floorSize: FLOOR, scale: quality.school });
    group.add(fish.group);
    yield* fish.build();
    // the reef shark: now and then it comes along the slope past you. It is the home reef's own blacktip,
    // a second body sharing its shape and skin.
    if (fishes?.shark) {
      const home = fishes.shark.mesh;
      const mesh = new THREE.Mesh(home.geometry, home.material);
      mesh.scale.copy(home.scale);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.name = 'outer-shark';
      mesh.userData = { phase: 0, amp: 0.1, bend: 0 };
      group.add(mesh);
      shark = { mesh, velocity: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), wait: 16, on: false, yaw: 0, bend: 0, flee: 0, rise: 0 };
    }
    blue = createOuterBlue({ renderer, quality, particles });
    group.add(blue.group);
    yield* blue.build();
  }
  /**
   * Every shader of ours, compiled in the background before anything is shown, with the scene's lights and
   * fog: the node graphs and shader code are what the frame will ask for.
   */
  function compile(camera) {
    const saved = [];
    // (not into the scene pass's own target: compiling against it leaves the pass's output stale in r187;
    // and in turn with everything else being compiled, core/warm.js, with all of it shown just while it starts)
    const draw = warm(renderer, group, camera, scene, {
      before: () => group.traverse((o) => {
        saved.push([o, o.visible, o.count]);
        o.visible = true;
        if (o.isInstancedMesh && !o.count) o.count = 1;
      }),
      after: () => {
        for (const [o, visible, count] of saved) {
          o.visible = visible;
          if (o.isInstancedMesh) o.count = count;
        }
      },
    });
    const kernels = [...fish.kinds.map((k) => k.kernel), ...blue.kernels()];
    return Promise.all([draw, renderer.compileComputeAsync(kernels)]);
  }
  /** Moves the build along within this frame's budget; true once everything is ready. */
  function prepare(camera) {
    if (state === 'ready') return true;
    if (state === 'idle') { state = 'building'; builder = build(); }
    if (state === 'building') {
      const t0 = performance.now();
      while (performance.now() - t0 < BUDGET) {
        const s0 = performance.now();
        const { done } = builder.next();
        worstBuild = Math.max(worstBuild, performance.now() - s0);
        if (done) {
          state = 'compiling';
          compile(camera).then(() => { state = 'ready'; }, (e) => { console.error(e); state = 'ready'; });
          break;
        }
      }
      buildMs += performance.now() - t0;
    }
    return false;
  }

  // ---------- cells ----------
  const cells = new Map();
  const live = []; // cells planted (tier 0 at least)
  let job = null;
  let version = 0;
  const wanted = [];
  const lastWant = new THREE.Vector3(1e9, 0, 0);
  const forward = new THREE.Vector3();

  function forget(key, cell) {
    if (job?.cell === cell) job = null;
    cells.delete(key);
    const at = live.indexOf(cell);
    if (at >= 0) live.splice(at, 1);
    for (const spot of cell.homes ?? []) spot.gone = true;
    version++;
  }

  function want(camera) {
    const cx = camera.position.x, cz = camera.position.z;
    const fl = Math.hypot(forward.x, forward.z) || 1;
    const fx = forward.x / fl, fz = forward.z / fl;
    wanted.length = 0;
    const i0 = Math.floor((cx - REACH) / CELL), i1 = Math.floor((cx + REACH) / CELL);
    const j0 = Math.floor((cz - REACH) / CELL), j1 = Math.floor((cz + REACH) / CELL);
    for (let cj = j0; cj <= j1; cj++) {
      for (let ci = i0; ci <= i1; ci++) {
        const mx = ci * CELL + CELL / 2, mz = cj * CELL + CELL / 2;
        const dx = Math.max(0, Math.abs(mx - cx) - CELL / 2), dz = Math.max(0, Math.abs(mz - cz) - CELL / 2);
        const d = Math.hypot(dx, dz);
        if (d > REACH) continue;
        const ahead = ((mx - cx) * fx + (mz - cz) * fz) / (Math.hypot(mx - cx, mz - cz) || 1);
        wanted.push({ ci, cj, d, score: d - ahead * 12 });
      }
    }
    for (const [key, cell] of cells) {
      const mx = cell.ci * CELL + CELL / 2, mz = cell.cj * CELL + CELL / 2;
      if (Math.hypot(mx - cx, mz - cz) > FORGET) forget(key, cell);
    }
  }

  /** The next piece of planting most worth doing: near and ahead first, the small things last. */
  function nextJob() {
    let best = null, score = Infinity;
    for (const w of wanted) {
      const key = cellKey(w.ci, w.cj);
      const cell = cells.get(key);
      if (!cell) {
        if (w.score < score) { score = w.score; best = { ci: w.ci, cj: w.cj, key, tier: 0 }; }
      } else if (cell.state === 1 && !cell.barren && w.d < NEAR) {
        const s = w.score * 1.25 + 6;
        if (s < score) { score = s; best = { cell, tier: 1 }; }
      }
    }
    if (!best) return null;
    let cell = best.cell;
    if (!cell) {
      cell = { ci: best.ci, cj: best.cj, key: best.key, state: 0 };
      cells.set(best.key, cell);
    }
    return { cell, tier: best.tier, steps: plantCell(cell, best.tier, quality.density) };
  }

  /** Where fish can live in a newly planted cell: its bigger coral heads, and spots along the reef. */
  function homesOf(cell) {
    const out = [];
    const x0 = cell.ci * CELL, z0 = cell.cj * CELL;
    for (let i = 0; i < cell.heads.length; i += 4) {
      const x = cell.heads[i], z = cell.heads[i + 2];
      out.push({ head: true, x, y: cell.heads[i + 1], z, r: cell.heads[i + 3], floor: heightIn(cell, x - x0, z - z0), users: 0 });
    }
    for (let i = 0; i < cell.spots.length; i += 4) {
      const x = cell.spots[i], z = cell.spots[i + 2];
      out.push({ head: false, x, y: cell.spots[i + 1], z, r: 1, floor: heightIn(cell, x - x0, z - z0), reef: cell.spots[i + 3], users: 0 });
    }
    return out;
  }

  /** Where the fry of the shallows can live: a few spots of knee- to chest-deep water in the cell, reef or none. */
  function flatsOf(cell) {
    const out = [];
    if (!cell.isle) return out;
    const x0 = cell.ci * CELL, z0 = cell.cj * CELL;
    const r = rng(((cell.ci * 92837111) ^ (cell.cj * 689287499) ^ 0x51ed27) >>> 0);
    for (let i = 0; i < 3; i++) {
      const x = x0 + r() * CELL, z = z0 + r() * CELL;
      if (Math.hypot(x - REEF.x, z - REEF.z) < REEF.r) continue;
      const floor = floorAt(x, z);
      if (floor > -0.75 || floor < -3.2) continue;
      out.push({ head: false, flat: true, x, y: floor + 0.3, z, r: 1, floor, reef: 0, users: 0 });
    }
    return out;
  }

  let worstPlant = 0, plantedAll = false;
  function plant(budget) {
    const t0 = performance.now();
    plantedAll = false;
    while (performance.now() - t0 < budget) {
      if (!job) job = nextJob();
      if (!job) { plantedAll = true; break; }
      const { done } = job.steps.next();
      if (!done) continue;
      const { cell, tier } = job;
      job = null;
      if (tier === 0) {
        cell.state = 1;
        live.push(cell);
        stampFloor(cell);
        cell.homes = (cell.barren ? [] : homesOf(cell)).concat(flatsOf(cell));
      } else cell.state = 2;
      version++;
    }
    worstPlant = Math.max(worstPlant, performance.now() - t0);
  }

  // ---------- handing out homes to the fish ----------
  const pickR = rng(4242);
  let homeClock = 0, settling = 0;
  const FILTER = {
    resident: (c, def) => c.head && !c.flat && c.r > (def.species === 'anthias' ? 0.38 : 0.22) && c.y < -0.9,
    school: (c, def) => def.shallow ? !!c.flat : !c.head && !c.flat && c.floor < (def.species === 'fusilier' ? -4 : def.species === 'snapper' ? -2.6 : -1.6),
    grazer: (c) => !c.head && !c.flat && c.reef > 0.5,
  };
  function assignHomes(camera, fx, fz) {
    const cx = camera.position.x, cz = camera.position.z;
    const mix = activeIsle ? islandMix(activeIsle) : null;
    for (const kind of fish.kinds) {
      const def = kind.def;
      const weight = mix ? (def.shallow ? 1.1 : mix.fish[def.species] ?? 1) : 0;
      // how much of each species this island keeps
      kind.active = weight > 0 ? Math.max(1, Math.min(kind.groups, Math.round(kind.groups * Math.min(1, weight / 1.1)))) : 0;
      let changes = 0;
      for (let g = 0; g < kind.groups; g++) {
        const h = kind.homes[g];
        const d = h.active ? Math.hypot(h.x - cx, h.z - cz) : Infinity;
        if (g >= kind.active) { if (h.active) release(kind, g); continue; }
        if (h.active && d < RELEASE && !h.spot?.gone) continue;
        if (changes >= 3) continue;
        // somewhere near enough to be seen soon, but not in plain view close by
        let best = null, score = -1;
        for (const cell of live) {
          if (!cell.homes?.length) continue;
          const mx = cell.ci * CELL + CELL / 2 - cx, mz = cell.cj * CELL + CELL / 2 - cz;
          if (mx * mx + mz * mz > (OFFER + CELL) ** 2) continue;
          for (const c of cell.homes) {
            if (c.users >= (c.head ? 2 : 1) || c.taken?.has(kind)) continue;
            if (!FILTER[def.role](c, def)) continue;
            const dx = c.x - cx, dz = c.z - cz, dd = Math.hypot(dx, dz);
            if (dd > OFFER || dd < 4) continue;
            const ahead = (dx * fx + dz * fz) / dd;
            if (settling <= 0 && plantedAll && ahead > 0.3 && dd < 6) continue;
            const s = pickR() + (c.head ? c.r * 0.3 : c.reef * 0.2);
            if (s > score) { score = s; best = c; }
          }
        }
        if (best) {
          if (h.active) release(kind, g);
          best.users++;
          (best.taken ??= new Set()).add(kind);
          fish.setHome(kind, g, best);
          changes++;
        } else if (h.active && (d > RELEASE + 12 || h.spot?.gone)) release(kind, g);
      }
    }
  }
  function release(kind, g) {
    const spot = kind.homes[g].spot;
    if (spot) { spot.users--; spot.taken?.delete(kind); }
    fish.setHome(kind, g, null);
  }
  function releaseAll() {
    for (const kind of fish.kinds) for (let g = 0; g < kind.groups; g++) if (kind.homes[g].active) release(kind, g);
  }

  // ---------- the shark ----------
  const X = new THREE.Vector3(1, 0, 0), UP = new THREE.Vector3(0, 1, 0);
  const sm = new THREE.Matrix4(), sq = new THREE.Quaternion(), sv = new THREE.Vector3(), sf = new THREE.Vector3(), ss = new THREE.Vector3(), su = new THREE.Vector3();
  const sharkR = rng(31337);
  const slopeY = (x, z) => Math.max(floorAt(x, z), api.top(x, z));
  function updateShark(dt, time, camera) {
    if (!shark) return;
    const s = shark;
    const p = s.mesh.position;
    if (!s.on) {
      s.wait -= dt;
      if (s.wait > 0 || !activeIsle || camera.position.y > -0.5) return;
      // a pass along the slope, seaward of you, from out of sight to out of sight
      const isle = activeIsle;
      const ox = camera.position.x - isle.x, oz = camera.position.z - isle.z;
      const od = Math.hypot(ox, oz) || 1;
      const rx = ox / od, rz = oz / od;
      const side = sharkR() < 0.5 ? 1 : -1;
      const tx = -rz * side, tz = rx * side;
      const out = sharkR.range(5, 11);
      const bx = camera.position.x + rx * out, bz = camera.position.z + rz * out;
      s.from.set(bx - tx * 42, 0, bz - tz * 42);
      s.to.set(bx + tx * 42, 0, bz + tz * 42);
      if (floorAt(s.from.x, s.from.z) > -3 || floorAt(s.to.x, s.to.z) > -3) { s.wait = 6; return; }
      p.copy(s.from);
      p.y = Math.min(-2, Math.max(camera.position.y - 1.5, slopeY(p.x, p.z) + 1.6));
      s.velocity.set(tx, 0, tz).multiplyScalar(0.9);
      s.mesh.quaternion.setFromAxisAngle(UP, Math.atan2(-tz, tx));
      s.yaw = Math.atan2(-tz, tx);
      s.rise = sharkR() * 6;
      s.on = true;
      s.mesh.visible = true;
      s.flee = 0;
      return;
    }
    sv.copy(s.to).sub(p);
    sv.y = 0;
    const left = sv.length();
    if (left < 3 || p.distanceTo(camera.position) > 70) {
      s.on = false;
      s.mesh.visible = false;
      s.wait = sharkR.range(45, 90);
      return;
    }
    // along its line with a lazy rise and fall, well clear of the reef
    sv.divideScalar(left);
    const floorY = slopeY(p.x, p.z);
    const wantY = clamp(camera.position.y - 1.2 + Math.sin(time * 0.21 + s.rise) * 0.5, floorY + 1.3, -1.6);
    sv.y = clamp((wantY - p.y) * 0.4, -0.3, 0.3);
    // a swimmer too close is given room, faster
    ss.copy(p).sub(camera.position);
    const gap = ss.length();
    if (gap < 3.4) {
      s.flee = Math.min(1, s.flee + dt * 2);
      ss.y *= 0.3;
      sv.addScaledVector(ss.normalize(), 1.6 * (1 - gap / 3.4) + 0.3);
    } else s.flee = Math.max(0, s.flee - dt * 0.2);
    const speed = 0.95 * (1 + s.flee * 0.9);
    sv.normalize().multiplyScalar(speed);
    s.velocity.lerp(sv, 1 - Math.exp(-dt * (0.6 + s.flee * 2)));
    p.addScaledVector(s.velocity, dt);
    p.y = clamp(p.y, floorY + 0.8, -0.6);
    // face along its course, the body bending into turns
    sf.copy(s.velocity).normalize();
    const flat = Math.hypot(sf.x, sf.z) || 1e-3;
    sf.y = clamp(sf.y, -flat * 0.3, flat * 0.3);
    sf.normalize();
    ss.crossVectors(sf, UP).normalize();
    su.crossVectors(ss, sf);
    sm.makeBasis(sf, su, ss);
    sq.setFromRotationMatrix(sm);
    s.mesh.quaternion.rotateTowards(sq, 0.9 * dt * (1 + s.flee * 2));
    sf.copy(X).applyQuaternion(s.mesh.quaternion);
    const yaw = Math.atan2(-sf.z, sf.x);
    const rate = dt > 0 ? Math.atan2(Math.sin(yaw - s.yaw), Math.cos(yaw - s.yaw)) / dt : 0;
    s.yaw = yaw;
    s.bend = damp(s.bend, clamp(-rate * 0.075, -0.24, 0.24), 12, dt);
    const data = s.mesh.userData;
    const v = s.velocity.length();
    data.phase += dt * Math.min(26, 4.5 + (v / 1.55) * 3.4);
    data.amp = 0.06 + clamp(v / 0.95) * 0.06;
    data.bend = s.bend;
  }

  // ---------- the eye ----------
  const lastPos = new THREE.Vector3(1e9, 0, 0);
  const lastQuat = new THREE.Quaternion();
  let lastFov = 0, lastAspect = 0, lastVersion = -1, lastAbove = false;
  let mode = 'off';
  let activeIsle = null;
  const stats = { mode: 'off', rebuilds: 0, updateMs: 0, frames: 0, worstMs: 0 };

  function nearestIsland(cx, cz) {
    let best = null, gap = Infinity;
    for (const isle of ISLANDS) {
      const g = Math.hypot(cx - isle.x, cz - isle.z) - (isle.reach ?? isle.r * 2.5);
      if (g < gap) { gap = g; best = isle; }
    }
    return [best, gap];
  }

  function sleepReef() {
    coral.clear();
    fish.hide();
    releaseAll();
    if (shark) { shark.on = false; shark.mesh.visible = false; }
    lastVersion = -1;
  }

  const api = {
    group,
    get coral() { return coral; },
    get fish() { return fish; },
    get blue() { return blue; },
    /** idle (nothing built), building, compiling, ready */
    get state() { return state; },
    cells,
    floorTexture,
    get shark() { return shark; },
    get mode() { return mode; },
    get island() { return activeIsle; },
    /** Top of the coral (or the floor) under a point on another island's reef, for whatever swims over it; -99 elsewhere. */
    top(x, z) {
      if (mode !== 'reef') return -99;
      const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
      const cell = cells.get(cellKey(ci, cj));
      if (!cell || !cell.state || cell.barren) return -99;
      return canopyIn(cell, x - ci * CELL, z - cj * CELL);
    },
    /** What there is right now (for the tests and the stats overlay). */
    stats() {
      let planted = 0, fishCount = 0, groups = 0;
      for (const c of live) for (const k in c.kinds) planted += c.kinds[k].length / 24;
      for (const kind of fish?.kinds ?? []) for (const h of kind.homes) if (h.active) { groups++; fishCount += kind.per; }
      return {
        ...stats, ...(coral?.stats() ?? { drawn: 0 }), cells: live.length, planted, fish: fishCount, groups, worstPlant, blue: blue?.stats() ?? {},
        state, buildMs, worstBuild, startMs: startupMs,
        island: activeIsle?.id ?? null, pending: wanted.filter((w) => !cells.get(cellKey(w.ci, w.cj))?.state).length,
      };
    },
    resetTiming() { worstPlant = 0; Object.assign(stats, { updateMs: 0, frames: 0, worstMs: 0 }); },
    /** Off switch (for measuring what all this costs): nothing of it is shown or run while false. */
    enabled: true,
    update(dt, time, camera) {
      if (!api.enabled) {
        if (mode !== 'off') {
          if (mode === 'reef') sleepReef();
          if (mode === 'blue') blue.sleep();
          mode = stats.mode = 'off';
        }
        group.visible = false;
        return;
      }
      const t0 = performance.now();
      const cx = camera.position.x, cz = camera.position.z;
      const [isle, gap] = nearestIsland(cx, cz);
      const floor = floorAt(cx, cz);
      // on land you are out of it; near another island you are on its reef; far out over deep water, in the blue
      const onLand = floor > -1.0 && camera.position.y > floor;
      // the home island's waters have their own reef and fish
      // (the home reef itself, that is: the rest of the home island's shore is ours, like any island's)
      const home = Math.hypot(cx - REEF.x, cz - REEF.z) < REEF.r - 45;
      let next = onLand || home ? 'off' : gap < 70 ? 'reef' : floor < -22 && camera.position.y < 60 ? 'blue' : 'off';
      // everything is built and compiled on the way in, before it is needed
      if ((next !== 'off' || (!onLand && !home && gap < 170)) && !prepare(camera)) next = 'off';
      if (next !== mode) {
        if (mode === 'reef') sleepReef();
        if (mode === 'blue') blue.sleep();
        mode = next;
        stats.mode = mode;
        settling = 2;
      }
      activeIsle = mode === 'reef' ? isle : null;
      group.visible = mode !== 'off';
      if (mode === 'off') return;
      camera.updateMatrixWorld();
      camera.getWorldDirection(forward);
      const fl = Math.hypot(forward.x, forward.z) || 1;
      if (mode === 'blue') {
        blue.update(dt, time, camera, senses);
      } else {
        if (lastWant.distanceToSquared(camera.position) > 4 || !wanted.length) {
          want(camera);
          lastWant.copy(camera.position);
        }
        plant(BUDGET);

        // the corals in view, refreshed when the eye has moved or turned enough, or more has been planted
        const above = camera.position.y > 0;
        const moved = lastPos.distanceToSquared(camera.position) > 1.0 || Math.abs(lastQuat.dot(camera.quaternion)) < 0.9993
          || lastFov !== camera.fov || lastAspect !== camera.aspect || lastVersion !== version || above !== lastAbove;
        if (moved) {
          lastPos.copy(camera.position);
          lastQuat.copy(camera.quaternion);
          lastFov = camera.fov;
          lastAspect = camera.aspect;
          lastVersion = version;
          lastAbove = above;
          camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
          coral.rebuild(camera, live);
          stats.rebuilds++;
        }
        if (floorDirty && (floorAge += dt) > 0.25) {
          floorTexture.needsUpdate = true;
          floorDirty = false;
          floorAge = 0;
        }
        if (plantedAll) settling -= dt;
        if ((homeClock -= dt) <= 0) {
          homeClock = 0.3;
          assignHomes(camera, forward.x / fl, forward.z / fl);
        }
        updateShark(dt, time, camera);
        fish.update(dt, time, senses, camera, renderer, shark?.on ? shark.mesh.position : null);
      }
      const spent = performance.now() - t0;
      stats.updateMs += spent;
      stats.frames++;
      stats.worstMs = Math.max(stats.worstMs, spent);
    },
  };
  const startupMs = performance.now() - born;
  return api;
}
