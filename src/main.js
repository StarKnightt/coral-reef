import * as THREE from 'three/webgpu';
import { FLAGS, QUALITY, pickQuality } from './core/config.js';
import { createRenderer, pixelRatioFor } from './core/renderer.js';
import { installWorldTaste } from './core/world-taste-hook.js';
import { uniforms, waterFogNode, setCausticTexture } from './render/optics.js';
import { createCaustics } from './render/caustics.js';
import { createLights } from './render/lights.js';
import { createPost } from './render/post.js';
import { createTerrain } from './world/terrain.js';
import { backgroundNode } from './world/sky.js';
import { createSurface } from './world/surface.js';
import { createReef } from './world/reef.js';
import { createAnemones } from './world/anemone.js';
import { createSchools } from './life/schools.js';
import { createTurtle } from './life/turtle.js';
import { createIndividuals } from './life/individuals.js';
import { createSenses } from './life/senses.js';
import { createMarineSnow, createParticlePool } from './fx/particles.js';
import { createIsland } from './world/island.js';
import { waveHeight } from './world/waves.js';
import { CAMERAS } from './world/cameras.js';
import { createSwimmer, coralHeights } from './play/swimmer.js';
import { createBreach } from './play/breach.js';
import { createLiveAudio } from './audio/live.js';
import { createHud } from './ui/hud.js';

// the loading screen is plain HTML and CSS in index.html, so it is up before this script has even arrived
const loader = document.getElementById('loader');
const status = document.getElementById('status');

function fail(error) {
  console.error(error);
  document.body.classList.add('failed');
  // said even with ?hud=0: a blank page would tell nobody anything
  document.documentElement.classList.remove('nohud');
  if (status) {
    status.textContent = String(error?.message) === 'webgpu'
      ? 'This reef needs WebGPU. Try a current Chrome, Edge or Safari.'
      : 'The reef could not start. Reload to try again.';
  }
}

async function main() {
  if (FLAGS.hud) {
    // let it paint before the long build (a hidden tab never gets a frame, hence the timeout too)
    await new Promise((r) => { setTimeout(r, 150); requestAnimationFrame(() => requestAnimationFrame(r)); });
  }
  const qualityName = pickQuality();
  const quality = QUALITY[qualityName];
  const renderer = await createRenderer();
  const canvas = renderer.domElement;
  canvas.id = 'reef';
  document.body.prepend(canvas);

  const scene = new THREE.Scene();
  scene.fogNode = waterFogNode;
  scene.backgroundNode = backgroundNode;
  const camera = new THREE.PerspectiveCamera(62, 1, 0.08, 3000);

  const caustics = createCaustics({ size: quality.causticSize });
  setCausticTexture(caustics.texture);
  const lights = createLights(scene, { shadowSize: quality.shadow });

  const systems = [];
  // the recorder steps the world itself, so a recording starts from the same moment every time
  const world = { time: 8, timeScale: 1, frozen: FLAGS.record };

  scene.add(createTerrain({ segments: qualityName === 'low' ? 300 : 440 }));

  const reef = createReef({ lodNear: quality.lodNear, lodMid: quality.lodMid, density: quality.density });
  scene.add(reef.group);
  systems.push(reef);

  const anemones = createAnemones();
  scene.add(anemones.mesh);

  // what the fish know about you, the turtle and the surface: shared by every animal
  const senses = createSenses();

  const schools = createSchools({ renderer, scale: quality.school, senses });
  scene.add(schools.group);
  systems.push(schools);

  const turtle = createTurtle({ portrait: innerWidth < innerHeight });
  scene.add(turtle.root);
  systems.push(turtle);

  // the tops of the corals, for everything that has to pass over them: you and the fish
  const coralTop = coralHeights(reef.placed);
  const fishes = createIndividuals({ anemoneHomes: anemones.homes, colonies: reef.placed, senses, coralTop });
  scene.add(fishes.group);
  systems.push(fishes);

  scene.add(createMarineSnow(quality.snow));
  const particles = createParticlePool();
  scene.add(particles.sprite);
  systems.push(particles);
  fishes.onBite((at) => { particles.crumbs(at, 16); schools.feed(at); });

  const island = createIsland();
  scene.add(island.group);
  systems.push(island);

  const surface = createSurface();
  scene.add(surface.mesh);
  systems.push(surface);

  const post = createPost({
    renderer, scene, camera, causticTexture: caustics.texture, beamSteps: quality.beamSteps, samples: quality.msaa,
    show: FLAGS.show,
  });

  const swimmer = createSwimmer({ camera, element: canvas, coralTop });
  senses.listen(swimmer);
  const breach = createBreach({ swimmer, particles, post, renderer, camera, world });
  const audio = createLiveAudio({ swimmer, camera, fishes });
  if (FLAGS.hud) createHud({ swimmer, audio });

  let baseFov = 62;
  const resize = () => {
    renderer.setPixelRatio(pixelRatioFor(innerWidth, innerHeight, quality.maxPixels));
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    // keep the reef wide on a phone held upright
    baseFov = camera.aspect < 1 ? 76 : 62;
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  // some phones report the old size on the turn itself; measure again once it has settled
  screen.orientation?.addEventListener?.('change', () => setTimeout(resize, 250));
  resize();

  swimmer.setPose(CAMERAS.hero.position, CAMERAS.hero.target);

  // build the surfacing shader now, while the loading note is still up, not at the moment you break through
  surface.update(0, world.time, camera);
  for (const material of surface.materials) {
    surface.mesh.material = material;
    uniforms.time.value = world.time;
    caustics.render(renderer, world.time);
    post.render();
  }

  const tick = (dt) => {
    world.time += dt;
    uniforms.time.value = world.time;
    // you move first: the fish, the turtle and the culling all react to where you are
    swimmer.update(dt, world.time, baseFov);
    senses.update(dt, world.time, camera, swimmer, turtle);
    for (const s of systems) s.update(dt, world.time, camera);
    breach.update(dt, world.time);
    audio.update(dt, world.time);
    lights.update(camera);
    // sunbeams only exist seen from under the water
    const eyeDepth = waveHeight(camera.position.x, camera.position.z, world.time) - camera.position.y;
    post.beamStrength.value = THREE.MathUtils.smoothstep(eyeDepth, 0.0, 0.6);
    caustics.render(renderer, world.time);
    post.render();
  };

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)) * world.timeScale;
    last = now;
    if (!world.frozen) tick(dt);
  });

  let framesShown = 0;
  const ready = new Promise((resolve) => {
    const wait = () => (++framesShown > 4 ? resolve() : requestAnimationFrame(wait));
    requestAnimationFrame(wait);
  });

  installWorldTaste({
    camera,
    cameras: CAMERAS,
    setView: (c) => swimmer.setPose(c.position, c.target),
    setTimeScale: (s) => { world.timeScale = s; },
    ready,
  });

  // Hooks for the recorder and the test scripts.
  window.__reef = {
    renderer, scene, camera, world, post, swimmer, turtle, fishes, schools, particles, anemones,
    reef, lights, caustics, surface, island, systems, senses, audio, quality: qualityName,
    freeze() { world.frozen = true; },
    advance(dt) { tick(dt); },
    setView(position, target) {
      swimmer.setPose(position, target);
      if (world.frozen) tick(0);
    },
    stats: () => ({ drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles }),
  };

  await ready;
  document.body.classList.add('ready');
  // fade away over the first frame, then leave the page so it costs nothing while you swim
  loader?.classList.add('done');
  setTimeout(() => loader?.remove(), 1200);
  if (FLAGS.debug) console.log('[reef] ready', JSON.stringify({ ...window.__reef.stats(), ...reef.stats() }));
}

main().catch(fail);
